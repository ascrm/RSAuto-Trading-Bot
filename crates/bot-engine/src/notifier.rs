use reqwest::Client;
use serde_json::json;
use std::time::Duration;
use tracing::warn;
use url::Url;

#[derive(Clone)]
pub struct AlertNotifier {
    client: Client,
    webhook_url: String,
}

impl AlertNotifier {
    pub fn new(webhook_url: String, proxy: Option<&str>) -> Self {
        let mut b = Client::builder()
            .timeout(Duration::from_secs(8))
            .connect_timeout(Duration::from_secs(5));
        if let Some(px) = proxy.map(str::trim).filter(|s| !s.is_empty()) {
            if let Ok(p) = reqwest::Proxy::all(px) {
                b = b.proxy(p);
            }
        }
        let client = b.build().unwrap_or_else(|_| Client::new());
        Self {
            client,
            webhook_url: webhook_url.trim().to_string(),
        }
    }

    pub fn is_configured(&self) -> bool {
        !self.webhook_url.is_empty()
    }

    pub async fn send(&self, title: &str, text: &str) -> bool {
        if self.webhook_url.is_empty() {
            return false;
        }
        let body = format!("[{title}] {text}");
        let lower = self.webhook_url.to_ascii_lowercase();
        let (post_url, payload) = if lower.contains("feishu") || lower.contains("larksuite") {
            (
                self.webhook_url.clone(),
                json!({"msg_type": "text", "content": {"text": body}}),
            )
        } else if lower.contains("dingtalk") {
            (
                self.webhook_url.clone(),
                json!({"msgtype": "text", "text": {"content": body}}),
            )
        } else if lower.contains("api.telegram.org") {
            let mut chat_id = String::new();
            let mut clean_url = self.webhook_url.clone();
            if let Ok(mut parsed) = Url::parse(&self.webhook_url) {
                for (k, v) in parsed.query_pairs() {
                    if k == "chat_id" {
                        chat_id = v.into_owned();
                    }
                }
                parsed.set_query(None);
                clean_url = parsed.to_string();
            }
            (clean_url, json!({"text": body, "chat_id": chat_id}))
        } else {
            (
                self.webhook_url.clone(),
                json!({"title": title, "text": body}),
            )
        };

        match self.client.post(&post_url).json(&payload).send().await {
            Ok(r) if r.status().is_success() => true,
            Ok(r) => {
                warn!(status = r.status().as_u16(), "Webhook 告警发送返回非 2xx");
                false
            }
            Err(e) => {
                warn!(error = %e, "Webhook 告警发送失败");
                false
            }
        }
    }
}
