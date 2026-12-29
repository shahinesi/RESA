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
    let mode = env::args().nth(1);
    let film = mode.as_deref() == Some("--local-film");
    let demo = film || mode.as_deref() == Some("--local-demo");
    let tv = mode.as_deref() == Some("--local-tv");
    let recorded = mode.as_deref() == Some("--mana");
    let dir = if tv {
        "target/live/hls"
    } else {
        "target/phase31/stream"
    };
    let catalog = || -> anyhow::Result<_> {
        let path = setting("RESA_CATALOG", "configs/catalog.toml");
        Ok(registry::parse(&std::fs::read_to_string(path)?)?)
    };
    let (registry, bind) = if demo {
        let mut channels = (*catalog()?).clone();
        for (id, name, playback) in pipeline::DEMO_CHANNELS {
            let is_film = film && id == "demo-a";
            if film
                && !is_film
                && !std::path::Path::new("target/phase4/media/demo-b/index.m3u8").is_file()
            {
                continue;
            }
            let mut spec = registry::Spec {
                source: None,
                id: id.into(),
                name: name.into(),
                category: "بازپخش آزمایشی".into(),
                reference: "https://github.com/MahtaFetrat/ManaTTS-Persian-Speech-Dataset".into(),
                protocol: "hls".into(),
                enabled: true,
                availability: registry::Status::Unverified,
                authorization: registry::Status::Verified,
                compatibility: registry::Status::Unverified,
                playback: Some(playback.into()),
                evidence: Some("CC0 ManaTTS local fixture".into()),
            };
            if is_film {
                spec.name = "دانیال از زبان فارسی می‌گوید".into();
                spec.reference = "https://commons.wikimedia.org/wiki/File:WIKITONGUES-_Daniel_speaking_Farsi.webm".into();
                spec.playback = Some(pipeline::FILM.into());
                spec.evidence = Some("Wikitongues / Tushar Rakheja, CC BY-SA 4.0".into());
            }
            channels.insert(id.into(), Arc::new(registry::Channel::new(spec)));
        }
        (Arc::new(channels), "127.0.0.1:8080".to_owned())
    } else if recorded || tv {
        // Opt-in local benchmark. Never parse recording paths from the public registry.
        anyhow::ensure!(
            std::path::Path::new(dir).join("index.m3u8").is_file(),
            "start the local HLS source first"
        );
        let mut spec = registry::Spec {
            source: None,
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
        if tv {
            spec.id = "tv1".into();
            spec.name = "شبکه یک".into();
            spec.category = "پخش زنده".into();
            spec.reference = "https://sepehrtv.ir/live/tv1".into();
            spec.playback = Some(pipeline::LOCAL_TV.into());
            spec.authorization = registry::Status::Unverified;
            spec.evidence = None;
        }
        let channels = std::collections::BTreeMap::from([(
            spec.id.clone(),
            Arc::new(registry::Channel::new(spec)),
        )]);
        (Arc::new(channels), "127.0.0.1:8080".to_owned())
    } else {
        let catalog = catalog()?;
        let channels = match env::var_os("RESA_CONFIG") {
            Some(path) => {
                registry::with_overrides(catalog, registry::parse(&std::fs::read_to_string(path)?)?)
            }
            None => catalog,
        };
        (channels, setting("RESA_BIND", "127.0.0.1:8080"))
    };
    let limit: usize = setting("RESA_MAX_ACTIVE_CHANNELS", "1").parse()?;
    let listener = tokio::net::TcpListener::bind(bind).await?;
    let stop = CancellationToken::new();
    let mut jobs = tokio::task::JoinSet::new();
    for c in registry::admit(&registry, limit) {
        jobs.spawn(pipeline::supervise(
            c,
            PathBuf::from(setting("RESA_MODELS", "models")),
            stop.clone(),
        ));
    }
    let mut app = api::router(registry, stop.clone());
    if recorded || tv {
        app = app.nest_service(if tv { "/tv" } else { "/mana" }, ServeDir::new(dir));
    }
    if demo {
        for (id, _, _) in pipeline::DEMO_CHANNELS {
            if film && id == "demo-a" {
                app = app.nest_service("/demo/film", ServeDir::new("target/product/daniel"));
                continue;
            }
            app = app.nest_service(
                &format!("/demo/{id}"),
                ServeDir::new(format!("target/phase4/media/{id}")),
            );
        }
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
        if let Err(error) = done {
            tracing::error!(%error, "channel task stopped");
        }
    }
    result?;
    Ok(())
}
