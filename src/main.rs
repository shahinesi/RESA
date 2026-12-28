#![forbid(unsafe_code)]
use resa::{api, pipeline, registry};
use std::{env, path::PathBuf};
use tokio_util::sync::CancellationToken;
use tower_http::services::ServeDir;
fn setting(k: &str, default: &str) -> String {
    env::var(k).unwrap_or_else(|_| default.into())
}
#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt().json().init();
    let file = std::fs::read_to_string(setting("RESA_CONFIG", "configs/channels.example.toml"))?;
    let registry = registry::parse(&file)?;
    let listener = tokio::net::TcpListener::bind(setting("RESA_BIND", "127.0.0.1:8080")).await?;
    let stop = CancellationToken::new();
    let mut jobs = tokio::task::JoinSet::new();
    for c in registry.values().filter(|c| c.spec.enabled) {
        jobs.spawn(pipeline::supervise(
            c.clone(),
            PathBuf::from(setting("RESA_MODELS", "models")),
            stop.clone(),
        ));
    }
    let app = api::router(registry, stop.clone())
        .fallback_service(ServeDir::new(setting("RESA_WEB", "apps/web/dist")));
    tracing::info!(address=%listener.local_addr()?,"listening");
    let signal = stop.clone();
    let result = axum::serve(listener, app)
        .with_graceful_shutdown(async move {
            #[cfg(unix)]
            {
                use tokio::signal::unix::{SignalKind, signal as watch};
                let mut term = watch(SignalKind::terminate()).expect("SIGTERM");
                tokio::select! {_=tokio::signal::ctrl_c()=>{},_=term.recv()=>{}}
            }
            #[cfg(not(unix))]
            let _ = tokio::signal::ctrl_c().await;
            signal.cancel();
        })
        .await;
    stop.cancel();
    while let Some(done) = jobs.join_next().await {
        done?;
    }
    result?;
    Ok(())
}
