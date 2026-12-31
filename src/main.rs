#![forbid(unsafe_code)]
use anyhow::Context;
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
    let mut args = env::args().skip(1);
    let mode = args.next();
    anyhow::ensure!(
        matches!(
            mode.as_deref(),
            None | Some("--live" | "--local-film" | "--local-demo" | "--local-tv" | "--mana")
        ),
        "unknown mode"
    );
    let live = mode.as_deref() == Some("--live");
    let live_origin = if live {
        env::var("RESA_LIVE_ORIGIN")
            .ok()
            .map(|value| {
                let url = url::Url::parse(&value).context("invalid RESA_LIVE_ORIGIN")?;
                anyhow::ensure!(
                    matches!(url.scheme(), "http" | "https")
                        && url.host_str().is_some()
                        && url.username().is_empty()
                        && url.password().is_none()
                        && url.path() == "/"
                        && url.query().is_none()
                        && url.fragment().is_none()
                        && url.origin().ascii_serialization() == value,
                    "RESA_LIVE_ORIGIN must be an origin without a trailing slash"
                );
                anyhow::ensure!(
                    url.scheme() == "https"
                        || matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]")),
                    "non-loopback origin requires HTTPS"
                );
                Ok::<_, anyhow::Error>(value)
            })
            .transpose()?
    } else {
        None
    };
    let film = mode.as_deref() == Some("--local-film");
    let demo = film || mode.as_deref() == Some("--local-demo");
    let tv = mode.as_deref() == Some("--local-tv");
    let recorded = mode.as_deref() == Some("--mana");
    let local_tv = if tv {
        let dir = PathBuf::from(args.next().unwrap_or_else(|| "target/live/hls".into()));
        anyhow::ensure!(args.next().is_none(), "usage: resa --local-tv [HLS_DIR]");
        let dir = dir
            .canonicalize()
            .context("local TV feed directory is missing")?;
        pipeline::check_local_tv_playlist(&dir.join("index.m3u8"))?;
        Some(dir)
    } else {
        None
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
    } else if live {
        {
            let bind = setting("RESA_LIVE_BIND", "127.0.0.1:8080");
            let loopback = bind.parse::<std::net::SocketAddr>()?.ip().is_loopback();
            anyhow::ensure!(
                loopback || live_origin.is_some(),
                "non-loopback live bind requires RESA_LIVE_ORIGIN"
            );
            let channels = resa::live::catalog(catalog()?);
            let selected = match env::var("RESA_LIVE_CHANNELS") {
                Ok(selection) => resa::live::select_catalog(channels, &selection)?,
                Err(_) if loopback => channels,
                Err(_) => anyhow::bail!("non-loopback live bind requires RESA_LIVE_CHANNELS"),
            };
            (selected, bind)
        }
    } else if tv {
        let mut channels = (*catalog()?).clone();
        let mut spec = channels
            .get("tv1")
            .context("local TV mode needs tv1 in the catalog")?
            .spec
            .clone();
        // Keep the public catalog visible without starting any other ingest workers.
        for channel in channels.values_mut().filter(|channel| channel.spec.enabled) {
            let mut other = channel.spec.clone();
            other.enabled = false;
            other.playback = None;
            *channel = Arc::new(registry::Channel::new(other));
        }
        spec.protocol = "hls".into();
        spec.enabled = true;
        spec.availability = registry::Status::Verified;
        spec.authorization = registry::Status::Unverified;
        spec.compatibility = registry::Status::Unverified;
        spec.playback = Some(pipeline::LOCAL_TV.into());
        spec.evidence = None;
        channels.insert(spec.id.clone(), Arc::new(registry::Channel::new(spec)));
        (Arc::new(channels), "127.0.0.1:8080".to_owned())
    } else if recorded {
        // Opt-in local benchmark. Never parse recording paths from the public registry.
        anyhow::ensure!(
            std::path::Path::new("target/phase31/stream/index.m3u8").is_file(),
            "start the local HLS source first"
        );
        let spec = registry::Spec {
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
    let local_playlist = local_tv
        .as_ref()
        .map(|dir| dir.join("index.m3u8").into_os_string().into_string())
        .transpose()
        .map_err(|_| anyhow::anyhow!("local TV playlist path must be UTF-8"))?;
    let models = PathBuf::from(setting("RESA_MODELS", "models"));
    let root = live.then(tempfile::tempdir).transpose()?;
    let mut app = api::router_with_origin(registry.clone(), stop.clone(), live_origin);
    let mut live_pool = None;
    if let Some(root) = &root {
        anyhow::ensure!(
            limit > 0 && limit <= tokio::sync::Semaphore::MAX_PERMITS,
            "invalid live channel limit"
        );
        for name in ["fa.tzf", "silero_vad.onnx"] {
            anyhow::ensure!(models.join(name).is_file(), "missing model {name}");
        }
        if !listener.local_addr()?.ip().is_loopback() {
            for channel in registry.values().filter(|c| c.spec.enabled) {
                let name = channel.language().model_file();
                anyhow::ensure!(
                    models.join(name).is_file(),
                    "missing selected channel model {name}"
                );
            }
        }
        anyhow::ensure!(
            std::path::Path::new("scripts/live/node_modules/playwright-core/package.json")
                .is_file(),
            "run npm --prefix scripts/live ci --ignore-scripts first"
        );
        let capacity = Arc::new(resa::live::Pool::new(limit));
        live_pool = Some(capacity.clone());
        for c in registry.values().filter(|c| c.spec.enabled) {
            std::fs::create_dir(root.path().join(&c.spec.id))?;
            jobs.spawn(resa::live::watch(
                c.clone(),
                root.path().to_owned(),
                models.clone(),
                capacity.clone(),
                stop.clone(),
            ));
        }
        app = app.nest_service("/live-tv", ServeDir::new(root.path()));
    } else {
        for c in registry::admit(&registry, limit) {
            jobs.spawn(pipeline::supervise(
                c,
                models.clone(),
                stop.clone(),
                local_playlist.clone(),
            ));
        }
    }
    if let Some(dir) = local_tv {
        app = app.nest_service("/tv", ServeDir::new(dir));
    }
    if recorded {
        app = app.nest_service("/mana", ServeDir::new("target/phase31/stream"));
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
    if let Some(pool) = live_pool {
        pool.shutdown().await;
    }
    result?;
    Ok(())
}
