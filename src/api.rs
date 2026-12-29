use crate::{
    pipeline::now_ms,
    registry::{Channel, Registry},
    subtitle::vtt,
};
use axum::{
    Json, Router,
    extract::{
        Path, Query, State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    sync::{Arc, atomic::Ordering},
    time::Duration,
};
use tokio::time::timeout;
use tokio_util::sync::CancellationToken;

#[derive(Clone)]
struct App {
    channels: Registry,
    stop: CancellationToken,
}
pub fn router(channels: Registry, stop: CancellationToken) -> Router {
    Router::new()
        .route("/api/v1/health", get(|| async { Json(json!({"ok":true})) }))
        .route("/api/v1/ready", get(ready))
        .route("/api/v1/channels", get(list))
        .route("/api/v1/channels/{id}", get(detail))
        .route("/api/v1/channels/{id}/status", get(status))
        .route("/api/v1/channels/{id}/subtitles", get(history))
        .route("/api/v1/channels/{id}/live", get(live))
        .with_state(App { channels, stop })
}
type Error = (StatusCode, Json<Value>);
fn lookup(app: &App, id: &str) -> Result<Arc<Channel>, Error> {
    app.channels.get(id).cloned().ok_or_else(|| {
        (
            StatusCode::NOT_FOUND,
            Json(json!({"error":"unknown_channel"})),
        )
    })
}
fn health(ch: &Channel, s: &crate::registry::Metrics, now: u64) -> &'static str {
    match s.phase {
        "capacity" => "capacity",
        "disabled" if ch.spec.compatibility == crate::registry::Status::Unsupported => {
            "unsupported"
        }
        "disabled" if ch.spec.availability == crate::registry::Status::Verified => "available",
        "disabled" | "stopped" => "offline",
        "backoff" => "reconnecting",
        "live"
            if s.ffmpeg_pid.is_some()
                && now.saturating_sub(s.last_input_unix_ms) < 5000
                && now.saturating_sub(s.last_frame_unix_ms) < 5000 =>
        {
            "live"
        }
        "live" => "degraded",
        _ => "connecting",
    }
}
fn healthy(ch: &Channel) -> bool {
    health(ch, &ch.metrics(), now_ms()) == "live"
}
async fn ready(State(app): State<App>) -> impl IntoResponse {
    let ok = !app.stop.is_cancelled() && app.channels.values().any(|c| healthy(c));
    (
        if ok {
            StatusCode::OK
        } else {
            StatusCode::SERVICE_UNAVAILABLE
        },
        Json(json!({"ready":ok})),
    )
}
fn describe(c: &Channel) -> Value {
    let state = health(c, &c.metrics(), now_ms());
    json!({"channel":c.spec,"live":state == "live","state":state})
}
#[derive(Deserialize)]
struct Listing {
    view: Option<String>,
}
async fn list(State(a): State<App>, Query(q): Query<Listing>) -> Json<Value> {
    if q.view.as_deref() == Some("states") {
        let now = now_ms();
        let states: serde_json::Map<String, Value> = a
            .channels
            .values()
            .filter(|c| c.spec.enabled)
            .map(|c| (c.spec.id.clone(), json!(health(c, &c.metrics(), now))))
            .collect();
        return Json(Value::Object(states));
    }
    Json(Value::Array(
        a.channels.values().map(|c| describe(c)).collect(),
    ))
}
async fn detail(State(a): State<App>, Path(id): Path<String>) -> Result<Json<Value>, Error> {
    let c = lookup(&a, &id)?;
    Ok(Json(describe(&c)))
}
async fn status(State(a): State<App>, Path(id): Path<String>) -> Result<Json<Value>, Error> {
    let c = lookup(&a, &id)?;
    let s = c.metrics();
    let now = now_ms();
    let age = |timestamp| (timestamp != 0).then(|| now.saturating_sub(timestamp));
    Ok(Json(json!({"metrics":*s,"state":health(&c,&s,now),
        "playlist_attempt_age_ms":age(s.last_playlist_attempt_unix_ms),
        "segment_attempt_age_ms":age(s.last_segment_attempt_unix_ms),
        "audio_age_ms":age(s.last_input_unix_ms),
        "recognition_age_ms":age(s.last_frame_unix_ms),
        "final_age_ms":age(s.last_final_unix_ms),"clients":c.feed.clients(),"messages_sent":c.sent.load(Ordering::Relaxed),"slow_disconnects":c.dropped.load(Ordering::Relaxed),
 "rtf":if s.audio_ms==0{None}else{Some(s.inference_us as f64/(s.audio_ms as f64*1000.))}})))
}
#[derive(Deserialize)]
struct Format {
    format: Option<String>,
}
async fn history(
    State(a): State<App>,
    Path(id): Path<String>,
    Query(q): Query<Format>,
) -> Result<Response, Error> {
    let h = lookup(&a, &id)?.feed.snapshot();
    match q.format.as_deref() {
        Some("vtt") => Ok(([("content-type", "text/vtt; charset=utf-8")], vtt(&h)).into_response()),
        None | Some("json") => Ok(Json(h).into_response()),
        _ => Err((
            StatusCode::BAD_REQUEST,
            Json(json!({"error":"unknown_format"})),
        )),
    }
}
async fn live(
    State(a): State<App>,
    Path(id): Path<String>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Result<Response, Error> {
    let c = lookup(&a, &id)?;
    if let Some(origin) = headers.get("origin") {
        let host = headers
            .get("host")
            .and_then(|h| h.to_str().ok())
            .unwrap_or_default();
        let origin = origin.to_str().unwrap_or_default();
        if host.is_empty()
            || (origin != format!("https://{host}") && origin != format!("http://{host}"))
        {
            return Err((StatusCode::FORBIDDEN, Json(json!({"error":"origin"}))));
        }
    }
    Ok(ws
        .max_message_size(1024)
        .max_frame_size(1024)
        .on_upgrade(move |sock| stream(sock, c, a.stop)))
}
async fn send(sock: &mut WebSocket, c: &Channel, msg: Message) -> bool {
    match timeout(Duration::from_secs(2), sock.send(msg)).await {
        Ok(Ok(())) => true,
        Err(_) => {
            c.dropped.fetch_add(1, Ordering::Relaxed);
            false
        }
        _ => false,
    }
}
async fn stream(mut sock: WebSocket, c: Arc<Channel>, stop: CancellationToken) {
    let (snapshot, mut rx) = c.feed.subscribe();
    let mut replay = snapshot.into_iter();
    let mut heartbeat = tokio::time::interval(Duration::from_secs(20));
    heartbeat.tick().await;
    let mut pending = false;
    loop {
        let historical = replay.len() > 0;
        let event = if let Some(e) = replay.next() {
            e
        } else {
            tokio::select! {
            _=stop.cancelled()=>break,
            _=heartbeat.tick()=>{
            if pending||!send(&mut sock,&c,Message::Ping(Default::default())).await{break}
            pending=true;continue
            },
            v=sock.recv()=>match v{
            Some(Ok(Message::Pong(_)))=>{pending=false;continue},
            Some(Ok(Message::Ping(_)))=>continue,
            _=>break
            },
            v=rx.recv()=>match v{Ok(e)=>e,Err(_)=>{c.dropped.fetch_add(1,Ordering::Relaxed);break}}
            }
        };
        let wire = if historical {
            let mut value = json!(&event);
            value["replay"] = true.into();
            value.to_string()
        } else {
            event.wire.clone()
        };
        if stop.is_cancelled() || !send(&mut sock, &c, Message::Text(wire.into())).await {
            break;
        }
        c.sent.fetch_add(1, Ordering::Relaxed);
    }
}
