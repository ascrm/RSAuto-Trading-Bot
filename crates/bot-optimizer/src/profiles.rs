use bot_core::S1Params;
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
    pub async fn issue_candidate_profile(
        &self,
        strategy: &str,
        session_id: &str,
        trial_id: &str,
        dataset_fingerprint: &str,
        timeframe: &str,
        params: &S1Params,
        oos_metrics: &Value,
        holdout_metrics: &Value,
        holdout_stress: &Value,
        assumed_slippage_rate: f64,
    ) -> BotResult<Value> {
        self.issue_candidate_profile_with_risk(
            strategy,
            session_id,
            trial_id,
            dataset_fingerprint,
            timeframe,
            params,
            oos_metrics,
            holdout_metrics,
            holdout_stress,
            assumed_slippage_rate,
            None,
        )
        .await
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn issue_candidate_profile_with_risk(
        &self,
        strategy: &str,
        session_id: &str,
        trial_id: &str,
        dataset_fingerprint: &str,
        timeframe: &str,
        params: &S1Params,
        oos_metrics: &Value,
        holdout_metrics: &Value,
        holdout_stress: &Value,
        assumed_slippage_rate: f64,
        recommended_risk: Option<&Value>,
    ) -> BotResult<Value> {
        let now_str = Utc::now().format("%Y%m%d_%H%M%S").to_string();
        let rand_hex = &Uuid::new_v4().simple().to_string()[..6];
        let profile_id = format!("{strategy}_{now_str}_{rand_hex}");
        let eff_slip = if assumed_slippage_rate > 0.0 {
            assumed_slippage_rate
        } else {
            0.0005
        };
        let mut prof = json!({
            "profileId": profile_id,
            "strategy": strategy,
            "version": 1,
            "status": "CANDIDATE",
            "sessionId": session_id,
            "trialId": trial_id,
            "datasetFingerprint": dataset_fingerprint,
            "params": params,
            "oosBaseline": {
                "timeframe": timeframe,
                "expectancyR": oos_metrics["expectancyR"].as_f64().unwrap_or(0.0),
                "stdR": oos_metrics["stdR"].as_f64().unwrap_or(1.0),
                "profitFactor": oos_metrics["profitFactor"].as_f64().unwrap_or(1.0),
                "winRatePct": oos_metrics["winRatePct"].as_f64().unwrap_or(0.0),
                "maxConsecutiveLosses": oos_metrics["maxConsecutiveLosses"].as_i64().unwrap_or(5),
                "oosMaxDrawdownPct": oos_metrics["maxDrawdownPct"].as_f64().unwrap_or(0.0),
                "assumedSlippageRate": eff_slip,
            },
            "holdoutSummary": {
                "metrics": holdout_metrics,
                "stress": holdout_stress,
            },
            "createdAtTs": now_ms(),
            "activatedAtTs": Value::Null,
        });
        if let Some(rr) = recommended_risk {
            if let Some(obj) = prof.as_object_mut() {
                obj.insert("recommendedRisk".to_string(), rr.clone());
            }
        }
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
}
