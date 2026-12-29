use base64::Engine;
use bot_domain::error::{BotError, BotResult};
use rustls::pki_types::ServerName;
use rustls::{ClientConfig, RootCertStore};
use std::pin::Pin;
use std::sync::Arc;
use std::task::{Context, Poll};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, ReadBuf};
use tokio::net::TcpStream;
use tokio_rustls::client::TlsStream;
use tokio_rustls::TlsConnector;
use tokio_socks::tcp::Socks5Stream;
use tokio_tungstenite::{client_async, tungstenite::Message, WebSocketStream};
use url::Url;

pub enum MaybeTlsStream {
    Plain(TcpStream),
    Socks(Socks5Stream<TcpStream>),
}

impl AsyncRead for MaybeTlsStream {
    fn poll_read(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        match self.get_mut() {
            Self::Plain(s) => Pin::new(s).poll_read(cx, buf),
            Self::Socks(s) => Pin::new(s).poll_read(cx, buf),
        }
    }
}

impl AsyncWrite for MaybeTlsStream {
    fn poll_write(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<std::io::Result<usize>> {
        match self.get_mut() {
            Self::Plain(s) => Pin::new(s).poll_write(cx, buf),
            Self::Socks(s) => Pin::new(s).poll_write(cx, buf),
        }
    }

    fn poll_flush(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        match self.get_mut() {
            Self::Plain(s) => Pin::new(s).poll_flush(cx),
            Self::Socks(s) => Pin::new(s).poll_flush(cx),
        }
    }

    fn poll_shutdown(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        match self.get_mut() {
            Self::Plain(s) => Pin::new(s).poll_shutdown(cx),
            Self::Socks(s) => Pin::new(s).poll_shutdown(cx),
        }
    }
}

pub enum WsTransport {
    Plain(MaybeTlsStream),
    Tls(Box<TlsStream<MaybeTlsStream>>),
}

impl AsyncRead for WsTransport {
    fn poll_read(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        match self.get_mut() {
            Self::Plain(s) => Pin::new(s).poll_read(cx, buf),
            Self::Tls(s) => Pin::new(s.as_mut()).poll_read(cx, buf),
        }
    }
}

impl AsyncWrite for WsTransport {
    fn poll_write(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<std::io::Result<usize>> {
        match self.get_mut() {
            Self::Plain(s) => Pin::new(s).poll_write(cx, buf),
            Self::Tls(s) => Pin::new(s.as_mut()).poll_write(cx, buf),
        }
    }

    fn poll_flush(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        match self.get_mut() {
            Self::Plain(s) => Pin::new(s).poll_flush(cx),
            Self::Tls(s) => Pin::new(s.as_mut()).poll_flush(cx),
        }
    }

    fn poll_shutdown(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        match self.get_mut() {
            Self::Plain(s) => Pin::new(s).poll_shutdown(cx),
            Self::Tls(s) => Pin::new(s.as_mut()).poll_shutdown(cx),
        }
    }
}

pub type ProxiedWsStream = WebSocketStream<WsTransport>;

#[allow(deprecated)]
fn build_tls_connector() -> BotResult<TlsConnector> {
    let mut root_store = RootCertStore::empty();
    root_store.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    let cfg =
        ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
            .with_safe_default_protocol_versions()
            .map_err(|e| BotError::Http(format!("TLS 配置失败: {e}")))?
            .with_root_certificates(root_store)
            .with_no_client_auth();
    Ok(TlsConnector::from(Arc::new(cfg)))
}

/// Establish a TCP tunnel through direct / HTTP CONNECT / SOCKS5 proxy.
pub async fn connect_tunnel(
    target_host: &str,
    target_port: u16,
    proxy_url: Option<&str>,
) -> BotResult<MaybeTlsStream> {
    let Some(raw_proxy) = proxy_url.map(str::trim).filter(|s| !s.is_empty()) else {
        let addr = format!("{target_host}:{target_port}");
        let stream = TcpStream::connect(&addr)
            .await
            .map_err(|e| BotError::Http(format!("直连 {addr} 失败: {e}")))?;
        let _ = stream.set_nodelay(true);
        return Ok(MaybeTlsStream::Plain(stream));
    };

    let parsed =
        Url::parse(raw_proxy).map_err(|e| BotError::Http(format!("代理 URL 无效: {e}")))?;
    let scheme = parsed.scheme().to_ascii_lowercase();
    let p_host = parsed
        .host_str()
        .ok_or_else(|| BotError::Http("代理缺少主机名".to_string()))?;
    let p_port = parsed.port().unwrap_or(match scheme.as_str() {
        "socks5" | "socks5h" => 1080,
        "https" => 443,
        _ => 8080,
    });
    let proxy_addr = format!("{p_host}:{p_port}");

    if scheme == "socks5" || scheme == "socks5h" {
        let user = parsed.username();
        let pass = parsed.password().unwrap_or("");
        let target = (target_host, target_port);
        let stream = if !user.is_empty() {
            Socks5Stream::connect_with_password(proxy_addr.as_str(), target, user, pass).await
        } else {
            Socks5Stream::connect(proxy_addr.as_str(), target).await
        }
        .map_err(|e| BotError::Http(format!("SOCKS5 代理隧道失败: {e}")))?;
        return Ok(MaybeTlsStream::Socks(stream));
    }

    let mut stream = TcpStream::connect(&proxy_addr)
        .await
        .map_err(|e| BotError::Http(format!("连接 HTTP 代理失败: {e}")))?;
    let _ = stream.set_nodelay(true);

    let user = parsed.username();
    let basic_auth = if !user.is_empty() {
        let pass = parsed.password().unwrap_or("");
        Some(base64::engine::general_purpose::STANDARD.encode(format!("{user}:{pass}")))
    } else {
        None
    };
    http_connect_handshake(&mut stream, target_host, target_port, basic_auth.as_deref()).await?;
    Ok(MaybeTlsStream::Plain(stream))
}

pub(crate) async fn http_connect_handshake<S>(
    stream: &mut S,
    target_host: &str,
    target_port: u16,
    basic_auth: Option<&str>,
) -> BotResult<()>
where
    S: AsyncRead + AsyncWrite + Unpin,
{
    let mut req = format!(
        "CONNECT {target_host}:{target_port} HTTP/1.1\r\nHost: {target_host}:{target_port}\r\n"
    );
    if let Some(cred) = basic_auth {
        req.push_str(&format!("Proxy-Authorization: Basic {cred}\r\n"));
    }
    req.push_str("\r\n");

    stream
        .write_all(req.as_bytes())
        .await
        .map_err(|e| BotError::Http(format!("发送 CONNECT 握手失败: {e}")))?;
    stream
        .flush()
        .await
        .map_err(|e| BotError::Http(format!("刷新 CONNECT 握手失败: {e}")))?;

    let mut buf = Vec::with_capacity(512);
    let mut tmp = [0u8; 256];
    loop {
        let n = stream
            .read(&mut tmp)
            .await
            .map_err(|e| BotError::Http(format!("读取代理响应失败: {e}")))?;
        if n == 0 {
            return Err(BotError::Http("HTTP 代理意外关闭连接".to_string()));
        }
        buf.extend_from_slice(&tmp[..n]);
        if buf.windows(4).any(|w| w == b"\r\n\r\n") {
            break;
        }
        if buf.len() > 8192 {
            return Err(BotError::Http("HTTP 代理响应头过大".to_string()));
        }
    }
    let header_text = String::from_utf8_lossy(&buf);
    let first_line = header_text.lines().next().unwrap_or("");
    if !first_line.contains(" 200") {
        return Err(BotError::Http(format!(
            "HTTP 代理 CONNECT 拒绝: {first_line}"
        )));
    }
    Ok(())
}

pub async fn connect_proxied_ws(
    ws_url: &str,
    proxy_url: Option<&str>,
) -> BotResult<ProxiedWsStream> {
    let url = Url::parse(ws_url).map_err(|e| BotError::Http(format!("WS URL 无效: {e}")))?;
    let host = url
        .host_str()
        .ok_or_else(|| BotError::Http("WS URL 缺少主机名".to_string()))?
        .to_string();
    let is_tls = url.scheme().eq_ignore_ascii_case("wss");
    let port = url.port().unwrap_or(if is_tls { 443 } else { 80 });

    let tunnel = connect_tunnel(&host, port, proxy_url).await?;
    let transport = if is_tls {
        let connector = build_tls_connector()?;
        let server_name = ServerName::try_from(host.clone())
            .map_err(|e| BotError::Http(format!("TLS SNI 域名无效: {e}")))?;
        let tls_stream = connector
            .connect(server_name, tunnel)
            .await
            .map_err(|e| BotError::Http(format!("WS TLS 握手失败: {e}")))?;
        WsTransport::Tls(Box::new(tls_stream))
    } else {
        WsTransport::Plain(tunnel)
    };

    let (ws, _) = client_async(ws_url, transport)
        .await
        .map_err(|e| BotError::Http(format!("WS 协议升级失败: {e}")))?;
    Ok(ws)
}

pub fn ws_text(s: String) -> Message {
    Message::Text(s.into())
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn http_connect_tunnel_loopback_works() {
        let (mut client, mut proxy) = tokio::io::duplex(4096);
        let cred = base64::engine::general_purpose::STANDARD.encode("alice:s3cr3t");
        let expected_auth = format!("Proxy-Authorization: Basic {cred}\r\n");

        let server_task = tokio::spawn(async move {
            let mut hdr = Vec::with_capacity(256);
            let mut tmp = [0u8; 128];
            while !hdr.windows(4).any(|w| w == b"\r\n\r\n") {
                let n = proxy.read(&mut tmp).await.unwrap();
                assert!(n > 0);
                hdr.extend_from_slice(&tmp[..n]);
            }
            let req = String::from_utf8_lossy(&hdr);
            assert!(req.starts_with("CONNECT fstream.binance.com:443 HTTP/1.1\r\n"));
            assert!(req.contains("Host: fstream.binance.com:443\r\n"));
            assert!(req.contains(&expected_auth));
            proxy
                .write_all(b"HTTP/1.1 200 Connection Established\r\n\r\n")
                .await
                .unwrap();
            proxy.flush().await.unwrap();

            // Verify bidirectional payload forwarding after handshake
            let mut ping = [0u8; 4];
            proxy.read_exact(&mut ping).await.unwrap();
            assert_eq!(&ping, b"PING");
            proxy.write_all(b"PONG").await.unwrap();
            proxy.flush().await.unwrap();
        });

        http_connect_handshake(&mut client, "fstream.binance.com", 443, Some(&cred))
            .await
            .unwrap();
        client.write_all(b"PING").await.unwrap();
        client.flush().await.unwrap();
        let mut resp = [0u8; 4];
        client.read_exact(&mut resp).await.unwrap();
        assert_eq!(&resp, b"PONG");
        server_task.await.unwrap();
    }
}
