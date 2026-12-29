mod input;
use crate::{
    asr::{self, Recognizer},
    registry::Channel,
};
pub use input::{DEMO_CHANNELS, LOCAL_TV, RECORDING};
use std::{
    path::PathBuf,
    process::Stdio,
    sync::Arc,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, BufReader},
    process::Command,
    sync::mpsc,
    time::{sleep, timeout},
};
use tokio_util::sync::CancellationToken;

const N: usize = 1600;
struct Frame {
    data: Box<[f32; N]>,
    pts: i64,
    source: u64,
    queued: Instant,
}
pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
pub fn backoff(attempt: u32, jitter: u64) -> Duration {
    Duration::from_millis((1000u64 << attempt.min(5)).min(30000) + jitter % 1000)
}
pub fn frame_pts(line: &str) -> Option<i64> {
    if !line.starts_with("[Parsed_ashowinfo_")
        || !line.split_whitespace().any(|v| v == "nb_samples:1600")
    {
        return None;
    }
    line.split_whitespace()
        .find_map(|s| s.strip_prefix("pts:")?.parse().ok())
}

// FFmpeg reports requests before opening them. Audio PTS progress is the
// separate success signal. The URI itself is never exposed.
fn observe_hls(line: &str, ch: &Channel) {
    if !line.starts_with("[hls @") {
        return;
    }
    let Some((_, rest)) = line.split_once("Opening '") else {
        return;
    };
    let Some((uri, _)) = rest.split_once("' for reading") else {
        return;
    };
    let path = uri.split(['?', '#']).next().unwrap_or("");
    if path.ends_with(".m3u8") {
        ch.metrics().last_playlist_attempt_unix_ms = now_ms();
    } else if [".ts", ".m4s", ".aac", ".mp4"]
        .iter()
        .any(|suffix| path.ends_with(suffix))
    {
        ch.metrics().last_segment_attempt_unix_ms = now_ms();
    }
}

async fn ingest(
    ch: &Channel,
    source: u64,
    tx: &mpsc::Sender<Frame>,
    stop: &CancellationToken,
) -> anyhow::Result<()> {
    let media = ch
        .spec
        .playback
        .as_deref()
        .ok_or_else(|| anyhow::anyhow!("source unavailable"))?;
    let mut child = Command::new("ffmpeg")
        .args(input::args(media))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()?;
    ch.metrics().ffmpeg_pid = child.id();
    let mut audio = child.stdout.take().unwrap();
    let mut log = BufReader::new(child.stderr.take().unwrap());
    let mut bytes = [0u8; N * 4];
    let mut line = Vec::with_capacity(512);
    let connecting = Instant::now();
    let mut first = true;
    let pump = async {
        loop {
            let read = async {
                let pts = loop {
                    line.clear();
                    let n = (&mut log).take(16384).read_until(b'\n', &mut line).await?;
                    anyhow::ensure!(n > 0 && n < 16384, "metadata ended or too long");
                    let text = String::from_utf8_lossy(&line);
                    if let Some(pts) = frame_pts(&text) {
                        break pts;
                    }
                    observe_hls(&text, ch);
                };
                audio.read_exact(&mut bytes).await?;
                Ok::<i64, anyhow::Error>(pts)
            };
            let pts = timeout(Duration::from_secs(15), read).await??;
            {
                let mut stats = ch.metrics();
                if stats.last_input_pts != Some(pts) {
                    stats.last_input_unix_ms = now_ms();
                    stats.last_input_pts = Some(pts);
                }
            }
            if first {
                ch.metrics().ingest_ms = connecting.elapsed().as_millis() as u64;
                first = false;
            }
            let mut data = Box::new([0.; N]);
            for (sample, raw) in data.iter_mut().zip(bytes.chunks_exact(4)) {
                let x = f32::from_le_bytes(raw.try_into().unwrap());
                *sample = if x.is_finite() { x.clamp(-1., 1.) } else { 0. };
            }
            let frame = Frame {
                data,
                pts,
                source,
                queued: Instant::now(),
            };
            timeout(Duration::from_millis(400), tx.send(frame))
                .await?
                .map_err(|_| anyhow::anyhow!("worker stopped"))?;
            let mut stats = ch.metrics();
            stats.queue_depth = tx.max_capacity() - tx.capacity();
            stats.queue_peak = stats.queue_peak.max(stats.queue_depth);
        }
        #[allow(unreachable_code)]
        Ok::<(), anyhow::Error>(())
    };
    let result = tokio::select! {r=pump=>r,_=stop.cancelled()=>Ok(()),_=tx.closed()=>Err(anyhow::anyhow!("worker offline"))};
    let _ = child.kill().await;
    let _ = child.wait().await;
    ch.metrics().ffmpeg_pid = None;
    result
}
// On a short reconnect HLS commonly repeats the last one or two segments.
// Larger backwards jumps may indicate a new presentation clock.
fn replayed(previous: Option<(u64, i64)>, frame: &Frame) -> bool {
    previous.is_some_and(|(source, next)| {
        let behind = next.saturating_sub(frame.pts);
        source != frame.source && (N as i64..=30 * 16_000).contains(&behind)
    })
}
fn queue_limits(ch: &Channel) -> (usize, u64) {
    if DEMO_CHANNELS
        .iter()
        .any(|entry| Some(entry.2) == ch.spec.playback.as_deref())
    {
        return (50, 5000);
    }
    match ch.spec.playback.as_deref() {
        Some(LOCAL_TV) => (100, 10_000),
        Some(RECORDING) => (50, 5_000),
        _ => (8, 850),
    }
}
fn decode(
    ch: Arc<Channel>,
    dir: PathBuf,
    mut rx: mpsc::Receiver<Frame>,
    ready: tokio::sync::oneshot::Sender<()>,
) -> anyhow::Result<()> {
    let loading = Instant::now();
    let model = asr::load(&dir)?;
    let mut engine = asr::Persian::new(&model)?;
    ch.metrics().model_ms = loading.elapsed().as_millis() as u64;
    let _ = ready.send(());
    let mut anchor = 0;
    let mut previous = None;
    let mut epoch = 0;
    // The local delayed player can absorb inference bursts. Dropping a late
    // frame resets recognizer state.
    let (_, max_wait_ms) = queue_limits(&ch);
    while let Some(frame) = rx.blocking_recv() {
        let wait = frame.queued.elapsed().as_millis() as u64;
        if replayed(previous, &frame) {
            ch.metrics().skipped_frames += 1;
            continue;
        }
        if wait > max_wait_ms {
            ch.metrics().skipped_frames += 1;
            previous = None;
            continue;
        }
        if previous.is_none_or(|(src, pts): (u64, i64)| {
            // A replaced local FFmpeg process can resume exactly where it
            // stopped. Keep the pending audio when timestamps are contiguous.
            (src != frame.source && ch.spec.playback.as_deref() != Some(LOCAL_TV))
                || pts.abs_diff(frame.pts) > 800
        }) {
            if epoch > 0 {
                engine = asr::Persian::new(&model)?;
            }
            let mut stats = ch.metrics();
            stats.resets += 1;
            epoch = stats.resets;
            anchor = frame.pts / 16;
        }
        previous = Some((frame.source, frame.pts.saturating_add(N as i64)));
        let begin = Instant::now();
        let mut subtitle_us = 0;
        let mut final_at = None;
        engine.push(frame.data.as_slice(), &mut |mut p| {
            let t = Instant::now();
            p.start += anchor;
            p.end += anchor;
            if p.complete && !p.text.is_empty() {
                final_at = Some(now_ms());
            }
            ch.feed.publish(epoch, p);
            subtitle_us += t.elapsed().as_micros() as u64;
        });
        let mut stats = ch.metrics();
        stats.audio_ms += 100;
        stats.inference_us += (begin.elapsed().as_micros() as u64).saturating_sub(subtitle_us);
        stats.subtitle_us += subtitle_us;
        if let Some(at) = final_at {
            stats.last_final_unix_ms = at;
        }
        stats.queue_ms = wait;
        stats.queue_depth = rx.len();
        stats.last_frame_unix_ms = now_ms();
        if stats.ffmpeg_pid.is_some() && stats.phase == "connecting" {
            stats.phase = "live";
        }
    }
    if epoch != 0 {
        engine.finish(&mut |mut p| {
            p.start += anchor;
            p.end += anchor;
            ch.feed.publish(epoch, p);
        });
    }
    Ok(())
}
pub async fn supervise(ch: Arc<Channel>, dir: PathBuf, stop: CancellationToken) {
    if !ch.claim() {
        return;
    }
    let mut failures = 0;
    while !stop.is_cancelled() {
        ch.metrics().phase = "loading";
        let (capacity, _) = queue_limits(&ch);
        let (tx, rx) = mpsc::channel(capacity);
        let (notify, started) = tokio::sync::oneshot::channel();
        let (owner, path) = (ch.clone(), dir.clone());
        let worker = tokio::task::spawn_blocking(move || decode(owner, path, rx, notify));
        if started.await.is_ok() {
            let mut source = 0;
            while !stop.is_cancelled() && !tx.is_closed() {
                source += 1;
                ch.metrics().phase = "connecting";
                let begin = Instant::now();
                let _ = ingest(&ch, source, &tx, &stop).await;
                if stop.is_cancelled() || tx.is_closed() {
                    break;
                }
                if begin.elapsed() > Duration::from_secs(60) {
                    failures = 0;
                }
                retry(&ch, &mut failures, &stop, "source").await;
            }
        }
        drop(tx);
        if !matches!(worker.await, Ok(Ok(()))) && !stop.is_cancelled() {
            retry(&ch, &mut failures, &stop, "recognizer").await;
        }
    }
    ch.metrics().phase = "stopped";
}
async fn retry(ch: &Channel, failures: &mut u32, stop: &CancellationToken, component: &str) {
    let seed = ch
        .spec
        .id
        .bytes()
        .fold(now_ms(), |h, b| h.wrapping_mul(31).wrapping_add(b as u64));
    let delay = backoff(*failures, seed);
    *failures = failures.saturating_add(1);
    {
        let mut s = ch.metrics();
        s.phase = "backoff";
        s.reconnects += 1;
    }
    tracing::warn!(channel=%ch.spec.id,component,delay_ms=delay.as_millis() as u64,"retry");
    tokio::select! {_=sleep(delay)=>{},_=stop.cancelled()=>{}}
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restart_skips_a_repeated_media_window() {
        let frame = Frame {
            data: Box::new([0.; N]),
            pts: 16_000,
            source: 2,
            queued: Instant::now(),
        };
        assert!(replayed(Some((1, 32_000)), &frame));
        assert!(!replayed(Some((1, 16_000)), &frame));
        assert!(!replayed(Some((1, 1_000_000)), &frame));
    }
}
