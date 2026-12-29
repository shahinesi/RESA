#![forbid(unsafe_code)]
use resa::{api, pipeline, registry};
use std::{env, path::PathBuf, sync::Arc};
use tokio_util::sync::CancellationToken;
use tower_http::services::ServeDir;
fn setting(k: &str, default: &str) -> String {
    env::var(k).unwrap_or_else(|_| default.into())
}
#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt().json().init();
    let recorded = env::args_os().nth(1).is_some_and(|arg| arg == "--mana");
    let (registry, bind) = if recorded {
        // Opt-in local benchmark. Never parse recording paths from the public registry.
        anyhow::ensure!(
            std::path::Path::new("target/phase31/stream/index.m3u8").is_file(),
            "start scripts/rolling_hls.py first"
        );
        let spec = registry::Spec {
            id: "mana".into(),
            name: "گفتار ضبط‌شدهٔ مانا".into(),
            category: "آزمایش محلی".into(),
            reference: "https://github.com/MahtaFetrat/ManaTTS-Persian-Speech-Dataset".into(),
            protocol: "hls".into(),
            enabled: true,
            availability: registry::Status::Verified,
            authorization: registry::Status::Verified,
            compatibility: registry::Status::Unverified,
            playback: Some(pipeline::RECORDING.into()),
            evidence: Some("Local CC0 ManaTTS recording only".into()),
        };
        let channels = std::collections::BTreeMap::from([(
            spec.id.clone(),
            Arc::new(registry::Channel::new(spec)),
        )]);
        (Arc::new(channels), "127.0.0.1:8080".to_owned())
    } else {
        let file =
            std::fs::read_to_string(setting("RESA_CONFIG", "configs/channels.example.toml"))?;
        (
            registry::parse(&file)?,
            setting("RESA_BIND", "127.0.0.1:8080"),
        )
    };
    let listener = tokio::net::TcpListener::bind(bind).await?;
    let stop = CancellationToken::new();
    let mut jobs = tokio::task::JoinSet::new();
    for c in registry.values().filter(|c| c.spec.enabled) {
        jobs.spawn(pipeline::supervise(
            c.clone(),
            PathBuf::from(setting("RESA_MODELS", "models")),
            stop.clone(),
        ));
    }
    let mut app = api::router(registry, stop.clone());
    if recorded {
        app = app.nest_service("/mana", ServeDir::new("target/phase31/stream"));
    }
    let app = app.fallback_service(ServeDir::new(setting("RESA_WEB", "apps/web/dist")));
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
