use axum::{body::Body, http::Request};
use futures_util::StreamExt;
use resa::{api, registry, subtitle::Piece};
use tokio_tungstenite::tungstenite::{client::IntoClientRequest, http::HeaderValue};
use tokio_util::sync::CancellationToken;
use tower::ServiceExt;
fn sample() -> registry::Registry {
    registry::parse(include_str!("../configs/channels.example.toml")).unwrap()
}
#[tokio::test]
async fn live_socket_requires_the_configured_origin() {
    let channels = resa::live::catalog(sample());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let origin = format!("http://{addr}");
    let app = api::router_with_origin(channels, CancellationToken::new(), Some(origin.clone()));
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    for (header, expected) in [
        (None, false),
        (Some("https://example.com"), false),
        (Some(origin.as_str()), true),
    ] {
        let mut request = format!("ws://{addr}/api/v1/channels/tv1/live")
            .into_client_request()
            .unwrap();
        if let Some(value) = header {
            request
                .headers_mut()
                .insert("origin", HeaderValue::from_str(value).unwrap());
        }
        let result = tokio_tungstenite::connect_async(request).await;
        if expected {
            let (mut socket, _) = result.unwrap();
            socket.close(None).await.unwrap();
        } else {
            assert!(result.is_err());
        }
    }
    server.abort();
}
#[tokio::test]
async fn api_codes() {
    let app = api::router(sample(), CancellationToken::new());
    for (path, code) in [
        ("health", 200),
        ("ready", 503),
        ("channels", 200),
        ("channels/unknown", 404),
        ("channels/tv1/status", 200),
        ("channels/tv1/subtitles", 200),
        ("channels/tv1/subtitles?format=invalid", 400),
    ] {
        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri(format!("/api/v1/{path}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status().as_u16(), code, "{path}");
    }
}
#[tokio::test]
async fn socket_replays_then_streams() {
    let r = sample();
    let ch = r["tv1"].clone();
    let other = r["tv3"].clone();
    other.feed.publish(1, Piece::new("شبکه سه", 100, 500, true));
    ch.feed.publish(1, Piece::new("سلام", 100, 500, true));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let app = api::router(r, CancellationToken::new());
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let (mut ws, _) =
        tokio_tungstenite::connect_async(format!("ws://{addr}/api/v1/channels/tv1/live"))
            .await
            .unwrap();
    for seq in 1..=2 {
        let msg = tokio::time::timeout(std::time::Duration::from_secs(3), ws.next())
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        let v: serde_json::Value = serde_json::from_str(msg.to_text().unwrap()).unwrap();
        assert_eq!(v["sequence"], seq);
        assert_eq!(v["replay"] == true, seq == 1);
        if seq == 1 {
            ch.feed.publish(1, Piece::new("جهان", 600, 800, false));
        }
    }
    ws.close(None).await.unwrap();
    tokio::time::timeout(std::time::Duration::from_secs(3), async {
        while ch.feed.clients() != 0 {
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    let (mut second, _) =
        tokio_tungstenite::connect_async(format!("ws://{addr}/api/v1/channels/tv3/live"))
            .await
            .unwrap();
    let message = tokio::time::timeout(std::time::Duration::from_secs(3), second.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    let cue: serde_json::Value = serde_json::from_str(message.to_text().unwrap()).unwrap();
    assert_eq!(cue["channel_id"], "tv3");
    assert_eq!(cue["text"], "شبکه سه");
    assert_eq!(ch.feed.clients(), 0);
    second.close(None).await.unwrap();
    server.abort();
}

#[tokio::test]
async fn stale_audio_degrades_a_running_channel() {
    let registry = sample();
    let channel = registry["tv1"].clone();
    let app = api::router(registry, CancellationToken::new());
    for (age, expected) in [(0, "live"), (6000, "degraded")] {
        {
            let mut stats = channel.metrics();
            stats.phase = "live";
            stats.ffmpeg_pid = Some(1);
            stats.last_input_unix_ms = resa::pipeline::now_ms() - age;
            stats.last_frame_unix_ms = resa::pipeline::now_ms();
        }
        let request = Request::builder()
            .uri("/api/v1/channels/tv1/status")
            .body(Body::empty())
            .unwrap();
        let reply = app.clone().oneshot(request).await.unwrap();
        let bytes = axum::body::to_bytes(reply.into_body(), 8192).await.unwrap();
        let status: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(status["state"], expected);
        assert!(status["metrics"].get("recovery_started").is_none());
    }
}

#[tokio::test]
async fn state_poll_excludes_disabled_channels_and_source_urls() {
    let mut list = (*sample()).clone();
    let mut spec = list["tv1"].spec.clone();
    spec.enabled = true;
    list.insert(
        "tv1".into(),
        std::sync::Arc::new(registry::Channel::new(spec)),
    );
    let app = api::router(std::sync::Arc::new(list), CancellationToken::new());
    let req = Request::builder()
        .uri("/api/v1/channels?view=states")
        .body(Body::empty())
        .unwrap();
    let reply = app.oneshot(req).await.unwrap();
    let data = axum::body::to_bytes(reply.into_body(), 1024).await.unwrap();
    assert_eq!(
        serde_json::from_slice::<serde_json::Value>(&data).unwrap(),
        serde_json::json!({"tv1":"connecting"})
    );
}

#[tokio::test]
async fn local_sessions_are_distinct_from_public_authorization() {
    let source = registry::parse(include_str!("../configs/catalog.toml")).unwrap();
    let local = resa::live::catalog(source.clone());
    assert_eq!(local.len(), 68);
    assert!(local.values().all(|c| c.on_demand() && c.spec.enabled));
    let read = |r: registry::Registry, path: &'static str| async move {
        let reply = api::router(r, CancellationToken::new())
            .oneshot(Request::builder().uri(path).body(Body::empty()).unwrap())
            .await
            .unwrap();
        let data = axum::body::to_bytes(reply.into_body(), 8192).await.unwrap();
        serde_json::from_slice::<serde_json::Value>(&data).unwrap()
    };
    let path = "/api/v1/channels/tv1";
    let public = read(source, path).await;
    assert_eq!(public["status"], "PENDING_AUTHORIZATION");
    assert_eq!(public["live"], false);
    let channel = &local["tv1"];
    let idle = read(local.clone(), path).await;
    assert_eq!(idle["status"], "NOT_VERIFIED");
    assert_eq!(idle["channel"]["on_demand"], true);
    assert!(idle["channel"]["playback"].is_null());
    for (phase, expected) in [
        ("connecting", "CONNECTING"),
        ("backoff", "RECONNECTING"),
        ("unavailable", "UNAVAILABLE"),
        ("restricted", "RESTRICTED"),
    ] {
        channel.metrics().phase = phase;
        let info = read(local.clone(), path).await;
        assert_eq!(info["status"], expected);
        assert_eq!(info["redistribution"], "PENDING_AUTHORIZATION");
        assert_eq!(info["live"], false);
    }
    {
        let mut s = channel.metrics();
        s.phase = "live";
        s.ffmpeg_pid = Some(1);
        s.session = Some("session-A".into());
        s.last_input_unix_ms = resa::pipeline::now_ms();
        s.last_frame_unix_ms = s.last_input_unix_ms;
    }
    let status = read(local.clone(), "/api/v1/channels/tv1/status").await;
    assert_eq!(status["status"], "LIVE");
    assert_eq!(status["redistribution"], "PENDING_AUTHORIZATION");
    assert_eq!(status["playback"], "/live-tv/tv1/session-A/index.m3u8");
    assert!(read(local.clone(), "/api/v1/channels/tv2/status").await["playback"].is_null());
}
