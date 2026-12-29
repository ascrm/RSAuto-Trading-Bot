use regex::Regex;
use std::io;
use std::path::Path;
use std::sync::OnceLock;
use tracing_appender::non_blocking::WorkerGuard;
use tracing_subscriber::fmt::writer::MakeWriterExt;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;
use tracing_subscriber::{EnvFilter, Layer};

struct RedactRegexes {
    url_cred: Regex,
    param_secret: Regex,
    bearer: Regex,
    sk_key: Regex,
    tg_bot: Regex,
}

fn regexes() -> Option<&'static RedactRegexes> {
    static RE: OnceLock<Option<RedactRegexes>> = OnceLock::new();
    RE.get_or_init(|| {
        Some(RedactRegexes {
            url_cred: Regex::new(r"([a-zA-Z][a-zA-Z0-9+.-]*://)[^/@\s]+@").ok()?,
            param_secret: Regex::new(
                r"(?i)(signature|listenKey|listen_key|api_secret|password|access_token|token)=([^&\s]+)",
            )
            .ok()?,
            bearer: Regex::new(r"(?i)\bBearer\s+[A-Za-z0-9._~+/=-]+").ok()?,
            sk_key: Regex::new(r"\bsk-[A-Za-z0-9_-]{12,}").ok()?,
            tg_bot: Regex::new(r#"(/bot)\d+:[^/\s'"\\]+"#).ok()?,
        })
    })
    .as_ref()
}

pub fn redact_text(text: &str) -> String {
    let Some(r) = regexes() else {
        return text.to_string();
    };
    let s = r.url_cred.replace_all(text, "${1}***@");
    let s = r.param_secret.replace_all(&s, "${1}=***");
    let s = r.bearer.replace_all(&s, "Bearer ***");
    let s = r.sk_key.replace_all(&s, "sk-***");
    r.tg_bot.replace_all(&s, "${1}***").into_owned()
}

struct RedactingWriter<W> {
    inner: W,
}

impl<W: io::Write> io::Write for RedactingWriter<W> {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        let text = String::from_utf8_lossy(buf);
        let masked = redact_text(&text);
        self.inner.write_all(masked.as_bytes())?;
        Ok(buf.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        self.inner.flush()
    }
}

struct RedactingMakeWriter<M> {
    inner: M,
}

impl<'a, M> tracing_subscriber::fmt::MakeWriter<'a> for RedactingMakeWriter<M>
where
    M: tracing_subscriber::fmt::MakeWriter<'a>,
{
    type Writer = RedactingWriter<M::Writer>;

    fn make_writer(&'a self) -> Self::Writer {
        RedactingWriter {
            inner: self.inner.make_writer(),
        }
    }
}

pub fn setup_logging(service_name: &str, log_dir: &Path) -> Option<WorkerGuard> {
    let _ = std::fs::create_dir_all(log_dir);
    let file_appender = tracing_appender::rolling::daily(log_dir, format!("{service_name}.log"));
    let (non_blocking, guard) = tracing_appender::non_blocking(file_appender);

    let env_filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("info,sqlx=warn,hyper=warn,reqwest=warn"));

    let file_layer = tracing_subscriber::fmt::layer()
        .json()
        .with_writer(RedactingMakeWriter {
            inner: non_blocking,
        })
        .with_ansi(false)
        .with_filter(env_filter.clone());

    let stdout_layer = tracing_subscriber::fmt::layer()
        .with_writer(RedactingMakeWriter {
            inner: io::stdout.with_max_level(tracing::Level::INFO),
        })
        .with_target(true)
        .with_filter(env_filter);

    let _ = tracing_subscriber::registry()
        .with(file_layer)
        .with(stdout_layer)
        .try_init();

    Some(guard)
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::redact_text;

    #[test]
    fn redacts_all_secret_patterns() {
        let input = "auth=Bearer eyJhbGciOiJIUzI1NiJ9.abc.def key=sk-1234567890abcdef12 \
                     url=https://user:pass@proxy.local:8080/p?api_secret=mysec&signature=deadbeef \
                     tg=https://api.telegram.org/bot123456:AAH_SecretToken/sendMessage \
                     lk=listenKey=abc999 token=tok123 access_token=at456";
        let out = redact_text(input);
        assert!(!out.contains("eyJhbGciOiJIUzI1NiJ9"));
        assert!(!out.contains("sk-1234567890abcdef12"));
        assert!(!out.contains("user:pass"));
        assert!(!out.contains("mysec"));
        assert!(!out.contains("deadbeef"));
        assert!(!out.contains("AAH_SecretToken"));
        assert!(!out.contains("abc999"));
        assert!(!out.contains("tok123"));
        assert!(!out.contains("at456"));
        assert!(out.contains("Bearer ***"));
        assert!(out.contains("sk-***"));
        assert!(out.contains("https://***@proxy.local:8080"));
        assert!(out.contains("/bot***/sendMessage"));
    }
}
