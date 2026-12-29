use axum::{body::Body, http::Request};
use futures_util::StreamExt;
use resa::{api, registry, subtitle::Piece};
use tokio_util::sync::CancellationToken;
use tower::ServiceExt;
fn sample() -> registry::Registry {
    registry::parse(include_str!("../configs/channels.example.toml")).unwrap()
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
