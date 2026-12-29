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
