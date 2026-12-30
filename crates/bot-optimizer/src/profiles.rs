use bot_domain::error::{BotError, BotResult};
use bot_engine::{canonical_json_bytes, verify_profile_signature};
use bot_storage::{now_ms, SqliteRepository};
use chrono::Utc;
use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha2::Sha256;
use std::path::{Path, PathBuf};
use uuid::Uuid;

type HmacSha256 = Hmac<Sha256>;

fn is_valid_profile_id(id: &str) -> bool {
    let len = id.len();
    (3..=80).contains(&len)
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn signing_secret(data_dir: &Path) -> String {
    if let Ok(s) = std::env::var("PROFILE_SIGNING_SECRET") {
        if !s.trim().is_empty() {
            return s.trim().to_string();
        }
    }
    let kp = data_dir.join(".profile_hmac.key");
    if let Ok(existing) = std::fs::read_to_string(&kp) {
        if !existing.trim().is_empty() {
            return existing.trim().to_string();
        }
    }
    let sec = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    let _ = std::fs::create_dir_all(data_dir);
    let _ = std::fs::write(&kp, &sec);
    sec
}

pub fn sign_profile(profile: &Value, data_dir: &Path) -> BotResult<String> {
    let mut unsigned = profile.clone();
    if let Some(obj) = unsigned.as_object_mut() {
        obj.remove("sha256");
        obj.remove("status");
        obj.remove("activatedAtTs");
        obj.remove("integrityOk");
    }
    let payload = canonical_json_bytes(&unsigned);
    let secret = signing_secret(data_dir);
    let mut mac = HmacSha256::new_from_slice(secret.as_bytes())
        .map_err(|e| BotError::Internal(format!("HMAC init failed: {e}")))?;
    mac.update(&payload);
    Ok(format!("hmac:{}", hex::encode(mac.finalize().into_bytes())))
}

#[derive(Clone)]
pub struct StrategyProfileStore {
    repo: SqliteRepository,
    data_dir: PathBuf,
}

impl StrategyProfileStore {
    pub fn new(repo: SqliteRepository, data_dir: PathBuf) -> Self {
        Self { repo, data_dir }
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn issue_direct_profile(
        &self,
        strategy: &str,
        timeframe: &str,
        name: &str,
        params_json: &Value,
        source: &str,
        session_id: &str,
        trial_id: &str,
        note: &str,
        metrics: &Value,
        recommended_risk: Option<&Value>,
        assumed_slippage_rate: f64,
    ) -> BotResult<Value> {
        let now_str = Utc::now().format("%Y%m%d_%H%M%S").to_string();
        let rand_hex = &Uuid::new_v4().simple().to_string()[..6];
        let profile_id = format!("{strategy}_{now_str}_{rand_hex}");
        let eff_slip = if assumed_slippage_rate > 0.0 {
            assumed_slippage_rate
        } else {
            0.0005
        };
        let display_name = {
            let trimmed = name.trim();
            if !trimmed.is_empty() {
                trimmed.chars().take(60).collect::<String>()
            } else {
                note.trim().chars().take(60).collect::<String>()
            }
        };
        let mut holdout_summary = json!({
            "name": display_name,
            "source": source,
            "note": note,
            "metrics": metrics,
            "stress": {},
        });
        if let Some(rr) = recommended_risk {
            if let Some(hs) = holdout_summary.as_object_mut() {
                hs.insert("recommendedRisk".to_string(), rr.clone());
            }
        }
        let mut prof = json!({
            "profileId": profile_id,
            "strategy": strategy,
            "version": 1,
            "status": "CANDIDATE",
            "sessionId": session_id,
            "trialId": trial_id,
            "datasetFingerprint": format!("direct_{source}"),
            "params": params_json,
            "oosBaseline": {
                "timeframe": timeframe,
                "expectancyR": metrics["expectancyR"].as_f64().unwrap_or(0.10),
                "stdR": metrics["stdR"].as_f64().unwrap_or(1.2),
                "profitFactor": metrics["profitFactor"].as_f64().unwrap_or(1.1),
                "winRatePct": metrics["winRatePct"].as_f64().unwrap_or(40.0),
                "maxConsecutiveLosses": metrics["maxConsecutiveLosses"].as_i64().unwrap_or(6),
                "oosMaxDrawdownPct": metrics["maxDrawdownPct"].as_f64().unwrap_or(0.0),
                "assumedSlippageRate": eff_slip,
            },
            "holdoutSummary": holdout_summary,
            "createdAtTs": now_ms(),
            "activatedAtTs": Value::Null,
        });
        let sig = sign_profile(&prof, &self.data_dir)?;
        if let Some(obj) = prof.as_object_mut() {
            obj.insert("sha256".to_string(), json!(sig));
        }
        self.repo.insert_strategy_profile(&prof).await?;
        if let Some(obj) = prof.as_object_mut() {
            obj.insert("integrityOk".to_string(), json!(true));
        }
        Ok(prof)
    }

    pub async fn list_profiles(&self) -> BotResult<Vec<Value>> {
        let mut list = self.repo.list_strategy_profiles(None).await?;
        for p in &mut list {
            let ok = verify_profile_signature(p, &self.data_dir);
            if let Some(obj) = p.as_object_mut() {
                obj.insert("integrityOk".to_string(), json!(ok));
                if !ok {
                    obj.insert("status".to_string(), json!("TAMPERED"));
                }
            }
        }
        Ok(list)
    }

    pub async fn load_and_verify(&self, profile_id: &str) -> BotResult<Value> {
        if !is_valid_profile_id(profile_id) {
            return Err(BotError::bad_request(
                "INVALID_PROFILE_ID",
                "参数包 ID 格式非法",
            ));
        }
        let mut prof = self
            .repo
            .get_strategy_profile(profile_id)
            .await?
            .ok_or_else(|| BotError::not_found("PROFILE_NOT_FOUND", "参数包不存在"))?;
        if !verify_profile_signature(&prof, &self.data_dir) {
            return Err(BotError::forbidden(
                "PROFILE_TAMPERED",
                "参数包 HMAC/SHA256 签名校验失败，禁止激活",
            ));
        }
        if let Some(obj) = prof.as_object_mut() {
            obj.insert("integrityOk".to_string(), json!(true));
        }
        Ok(prof)
    }

    pub async fn activate_profile(&self, profile_id: &str) -> BotResult<Value> {
        let prof = self.load_and_verify(profile_id).await?;
        let strategy = prof["strategy"].as_str().unwrap_or("s1_donchian");
        self.repo.mark_profile_active(profile_id, strategy).await?;
        self.load_and_verify(profile_id).await
    }

    pub async fn delete_profile(&self, profile_id: &str) -> BotResult<bool> {
        if !is_valid_profile_id(profile_id) {
            return Err(BotError::bad_request(
                "INVALID_PROFILE_ID",
                "参数包 ID 格式非法",
            ));
        }
        let Some(prof) = self.repo.get_strategy_profile(profile_id).await? else {
            return Ok(false);
        };
        if prof["status"].as_str() == Some("ACTIVE") {
            return Err(BotError::bad_request(
                "PROFILE_ACTIVE",
                "当前运行中的方案不能删除，请先切换到其他方案",
            ));
        }
        self.repo.delete_strategy_profile(profile_id).await
    }
}
