//! Loopback-only, demand-driven producer for the native Mac player.
use crate::{
    pipeline::{self, now_ms},
    registry::{Channel, Registry, Status},
};
use std::{path::PathBuf, process::Stdio, sync::Arc, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines},
    process::{Child, ChildStdout, Command},
    sync::{Mutex, Semaphore},
    time::{Instant, sleep, timeout},
};
use tokio_util::sync::CancellationToken;

struct Browser {
    child: Child,
    replies: Lines<BufReader<ChildStdout>>,
}

impl Browser {
    fn launch() -> anyhow::Result<Self> {
        let mut child = Command::new("node")
            .arg("scripts/live/source.cjs")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()?;
        let replies = BufReader::new(child.stdout.take().unwrap()).lines();
        Ok(Self { child, replies })
    }
    async fn send(&mut self, message: &str) -> anyhow::Result<()> {
        self.child
            .stdin
            .as_mut()
            .unwrap()
            .write_all(message.as_bytes())
            .await?;
        Ok(())
    }
    async fn close(mut self) {
        self.child.stdin.take();
        if timeout(Duration::from_secs(5), self.child.wait())
            .await
            .is_err()
        {
            let _ = self.child.kill().await;
        }
    }
}

pub struct Pool {
    capacity: Semaphore,
    idle: Mutex<Vec<Browser>>,
}
impl Pool {
    pub fn new(limit: usize) -> Self {
        Self {
            capacity: Semaphore::new(limit),
            idle: Mutex::new(Vec::new()),
        }
    }
    async fn get(&self) -> anyhow::Result<Browser> {
        while let Some(mut browser) = self.idle.lock().await.pop() {
            if browser.child.try_wait()?.is_none() {
                return Ok(browser);
            }
        }
        Browser::launch()
    }
    pub async fn shutdown(&self) {
        let browsers = std::mem::take(&mut *self.idle.lock().await);
        let mut closing = tokio::task::JoinSet::new();
        for browser in browsers {
            closing.spawn(browser.close());
        }
        while closing.join_next().await.is_some() {}
    }
}

pub fn catalog(registry: Registry) -> Registry {
    let pages: Vec<serde_json::Value> =
        serde_json::from_str(include_str!("../scripts/live/pages.json")).unwrap();
    Arc::new(
        registry
            .iter()
            .map(|(id, c)| {
                let mut spec = c.spec.clone();
                spec.enabled = pages.iter().any(|page| page["id"] == *id);
                spec.playback = spec.enabled.then(|| format!("/live-tv/{id}/index.m3u8"));
                spec.protocol = "hls".into();
                spec.authorization = Status::RequiresAuthorization;
                spec.compatibility = Status::Unverified;
                spec.evidence = None;
                let channel = Channel::new(spec);
                channel.metrics().phase = "idle";
                (id.clone(), Arc::new(channel))
            })
            .collect(),
    )
}

/// Restrict network deployments to the operator's reviewed channel list.
pub fn select_catalog(registry: Registry, selection: &str) -> anyhow::Result<Registry> {
    let ids: std::collections::BTreeSet<_> = selection
        .split(',')
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .collect();
    for id in &ids {
        anyhow::ensure!(
            registry.get(*id).is_some_and(|c| c.spec.enabled),
            "unknown or unavailable RESA_LIVE_CHANNELS entry: {id}"
        );
    }
    Ok(Arc::new(
        registry
            .iter()
            .map(|(id, ch)| {
                if ids.contains(id.as_str()) {
                    (id.clone(), ch.clone())
                } else {
                    let mut spec = ch.spec.clone();
                    spec.enabled = false;
                    spec.playback = None;
                    (id.clone(), Arc::new(Channel::new(spec)))
                }
            })
            .collect(),
    ))
}

async fn idle(ch: &Channel) {
    loop {
        sleep(Duration::from_millis(500)).await;
        if ch.feed.clients() == 0 {
            // Keep the pipeline through a transient socket reconnect.
            sleep(Duration::from_secs(3)).await;
            if ch.feed.clients() == 0 {
                return;
            }
        }
    }
}

/// A single owner of both producer and recognizer, regardless of subscriber count.
pub async fn watch(
    ch: Arc<Channel>,
    root: PathBuf,
    models: PathBuf,
    pool: Arc<Pool>,
    stop: CancellationToken,
) {
    let mut failures = 0;
    while !stop.is_cancelled() {
        if ch.feed.clients() == 0 {
            failures = 0;
            tokio::select! {
                _ = stop.cancelled() => break,
                _ = sleep(Duration::from_millis(400)) => continue,
            }
        }
        ch.metrics().phase = "queued";
        let permit = tokio::select! {
            _ = stop.cancelled() => break,
            _ = idle(&ch) => {ch.metrics().phase = "idle"; continue},
            permit = pool.capacity.acquire() => permit.expect("live semaphore"),
        };
        if ch.feed.clients() == 0 {
            ch.metrics().phase = "idle";
            continue;
        }
        let started = Instant::now();
        ch.metrics().phase = if failures == 0 {
            "connecting"
        } else {
            "backoff"
        };
        let session = stop.child_token();
        let run = produce(
            &pool,
            &ch,
            root.join(&ch.spec.id),
            models.clone(),
            session.clone(),
            failures,
        );
        tokio::pin!(run);
        let result = tokio::select! {
            result = &mut run => result,
            _ = idle(&ch) => { session.cancel(); run.await },
        };
        drop(permit);
        clear_session(&ch);
        if stop.is_cancelled() {
            break;
        }
        if ch.feed.clients() == 0 {
            ch.metrics().phase = "idle";
            continue;
        }
        if started.elapsed() > Duration::from_secs(120) {
            failures = 0
        }
        failures += 1;
        let code = result.unwrap_or(-1);
        let restricted = code == 3;
        let ended = code == 4;
        let cooldown = ended || failures >= 3;
        let delay = if cooldown {
            Duration::from_secs(60)
        } else {
            pipeline::backoff(failures - 1, now_ms())
        };
        {
            let mut s = ch.metrics();
            s.phase = if restricted { "restricted" } else { "backoff" };
            s.source_error = Some(match code {
                -1 => "producer_start",
                2 => "player_timeout",
                3 => "access_restricted",
                4 => "ended_manifest",
                5 => "invalid_manifest",
                6 => "stalled_player",
                7 => "identity_mismatch",
                _ => "publisher_stopped",
            });
            s.reconnects += 1;
            s.retry_after_ms = if s.phase == "backoff" {
                delay.as_millis() as u64
            } else {
                0
            };
            tracing::warn!(channel=%ch.spec.id, phase=s.phase, reason=s.source_error, "publisher stopped");
        }
        if restricted {
            while ch.feed.clients() > 0 && !stop.is_cancelled() {
                sleep(Duration::from_millis(250)).await;
            }
            failures = 0;
        } else {
            tokio::select! {
                _ = stop.cancelled() => break,
                _ = idle(&ch) => {ch.metrics().phase = "idle";},
                _ = sleep(delay) => { if cooldown { failures = 0; } },
            }
        }
    }
}

// Called only after the audio worker has drained. Keep lifetime counters and
// the epoch monotonic, but never report the previous programme's timestamps
// as evidence for a new session (which can start with silence).
fn clear_session(ch: &Channel) {
    ch.feed.clear();
    let mut s = ch.metrics();
    s.caption_error = None;
    s.last_final_unix_ms = 0;
    s.last_input_unix_ms = 0;
    s.last_frame_unix_ms = 0;
    s.last_playlist_attempt_unix_ms = 0;
    s.last_segment_attempt_unix_ms = 0;
    s.last_input_pts = None;
    s.recovery_started = None;
    s.recovered_in_ms = None;
}

async fn produce(
    pool: &Pool,
    ch: &Arc<Channel>,
    dir: PathBuf,
    models: PathBuf,
    stop: CancellationToken,
    attempt: u32,
) -> anyhow::Result<i32> {
    let temp = tempfile::Builder::new()
        .prefix("session-")
        .tempdir_in(&dir)?;
    let path = temp.path().join("index.m3u8");
    let id = if ch.spec.id == "ifilm-fa" && attempt == 1 {
        "ifilm-direct"
    } else {
        &ch.spec.id
    };
    let mut browser = pool.get().await?;
    if let Err(error) = browser
        .send(&format!("{}\n", serde_json::json!([id, temp.path()])))
        .await
    {
        browser.close().await;
        return Err(error);
    }
    let mut finished = false;
    let mut worker = None;
    let mut verified = false;
    let mut last_update = Instant::now();
    let mut modified = None;
    let mut code = 1;
    loop {
        tokio::select! {
            _ = stop.cancelled() => break,
            reply = browser.replies.next_line() => {
                match reply {
                    Ok(Some(line)) if line == "ready" => verified = true,
                    Ok(Some(line)) if line.starts_with("done ") => {
                        code = line[5..].parse().unwrap_or(1);
                        finished = true;
                        break
                    },
                    _ => break,
                }
            },
            _ = sleep(Duration::from_millis(500)) => {
                if last_update.elapsed() > Duration::from_secs(if worker.is_some() {20} else {120}) {
                    break
                }
                if !verified { continue }
                let stamp = std::fs::metadata(&path).and_then(|m| m.modified()).ok();
                if stamp == modified || stamp.is_none() { continue }
                let Ok(seconds) = pipeline::check_local_tv_playlist(&path) else { continue };
                if seconds < 4 { continue }
                modified = stamp;
                last_update = Instant::now();
                {
                    let mut s = ch.metrics();
                    s.source_error = None;
                    s.buffer_seconds = seconds;
                    s.session = temp.path().file_name().map(|name|name.to_string_lossy().to_string());
                }
                if worker.is_none() {
                    worker = Some(tokio::spawn(pipeline::supervise(ch.clone(), models.clone(),
                        stop.child_token(), Some(path.to_string_lossy().into_owned()))));
                }
            },
        }
    }
    stop.cancel();
    {
        let mut s = ch.metrics();
        s.phase = "backoff";
        s.session = None;
        s.buffer_seconds = 0;
    }
    if !finished && browser.send("stop\n").await.is_ok() {
        let stopped = async {
            while let Ok(Some(line)) = browser.replies.next_line().await {
                if line.starts_with("done ") {
                    return true;
                }
            }
            false
        };
        finished = timeout(Duration::from_secs(4), stopped)
            .await
            .unwrap_or(false);
    }
    if finished {
        pool.idle.lock().await.push(browser);
    } else {
        browser.close().await;
    }
    if let Some(worker) = worker {
        let _ = worker.await;
    }
    Ok(code)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::subtitle::Piece;

    #[test]
    fn network_selection_is_explicit_and_validated() {
        let channels =
            catalog(crate::registry::parse(include_str!("../configs/catalog.toml")).unwrap());
        let selected = select_catalog(channels.clone(), "tv1, tv3").unwrap();
        assert!(selected["tv1"].on_demand());
        assert!(!selected["tv2"].spec.enabled);
        assert!(selected["tv2"].spec.playback.is_none());
        assert!(
            select_catalog(channels.clone(), "")
                .unwrap()
                .values()
                .all(|c| !c.spec.enabled)
        );
        assert!(select_catalog(channels, "unknown").is_err());
    }

    #[test]
    fn new_session_cannot_inherit_old_caption_or_audio_activity() {
        let channels =
            catalog(crate::registry::parse(include_str!("../configs/catalog.toml")).unwrap());
        let ch = &channels["tv1"];
        ch.feed.publish(1, Piece::new("سلام", 100, 500, true));
        {
            let mut s = ch.metrics();
            s.resets = 1;
            s.audio_ms = 5000;
            s.last_input_pts = Some(1600);
            s.last_input_unix_ms = 11;
            s.last_frame_unix_ms = 12;
            s.last_final_unix_ms = 13;
        }
        clear_session(ch);
        assert!(ch.feed.snapshot().is_empty());
        let s = ch.metrics();
        assert_eq!((s.resets, s.audio_ms), (1, 5000));
        assert_eq!(s.last_input_pts, None);
        assert_eq!(s.last_input_unix_ms, 0);
        assert_eq!(s.last_frame_unix_ms, 0);
        assert_eq!(s.last_final_unix_ms, 0);
    }
}
