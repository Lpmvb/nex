use std::sync::Arc;
use tokio_rustls::rustls::{self, pki_types::ServerName};
use tokio_rustls::TlsConnector;

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    let host = args.get(1).cloned().unwrap_or_default();
    let port: u16 = args.get(2).and_then(|p| p.parse().ok()).unwrap_or(443);
    let ip: Option<String> = args.get(3).cloned();
    let addr = format!("{}:{}", ip.clone().unwrap_or_else(|| host.clone()), port);
    let tcp = tokio::net::TcpStream::connect(&addr).await.expect("tcp");
    tcp.set_nodelay(true).ok();
    let mut roots = rustls::RootCertStore::empty();
    roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let config = rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_root_certificates(roots)
        .with_no_client_auth();
    let connector = TlsConnector::from(Arc::new(config));
    let name = ServerName::try_from(host.clone()).unwrap();
    match connector.connect(name, tcp).await {
        Ok(s) => println!("OK {host}:{port} alpn={:?}", s.get_ref().1.alpn_protocol()),
        Err(e) => println!("ERR {host}:{port}: {e}"),
    }
}
