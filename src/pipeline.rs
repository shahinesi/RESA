mod input;
use crate::{
    asr::{self, Recognizer},
    registry::Channel,
};
pub use input::{DEMO_CHANNELS, FILM, LOCAL_TV, RECORDING};
use std::{
    io::Read,
    path::{Path, PathBuf},
    process::Stdio,
    sync::Arc,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::{
    io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, BufReader},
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

// Drain stderr independently of PCM. FFmpeg buffers and writes the two
// pipes independently, so waiting on one while leaving the other full can
// deadlock the child. Keep timestamps in FIFO order with bounded storage.
async fn read_timestamps<R, F>(
    stderr: R,
    timestamps: mpsc::Sender<i64>,
    observe: F,
) -> anyhow::Result<()>
where
    R: AsyncRead + Unpin,
    F: Fn(&str),
{
    let mut log = BufReader::new(stderr);
    let mut line = Vec::with_capacity(512);
    loop {
        line.clear();
        let n = (&mut log).take(16384).read_until(b'\n', &mut line).await?;
        anyhow::ensure!(n > 0 && n < 16384, "metadata ended or too long");
        let text = String::from_utf8_lossy(&line);
        if let Some(pts) = frame_pts(&text) {
            timestamps
                .send(pts)
                .await
                .map_err(|_| anyhow::anyhow!("PCM reader stopped"))?;
        } else {
            observe(&text);
        }
    }
}

async fn read_audio<R: AsyncRead + Unpin>(
    mut audio: R,
    frames: mpsc::Sender<Box<[u8; N * 4]>>,
) -> anyhow::Result<()> {
    loop {
        let mut bytes = Box::new([0; N * 4]);
        timeout(
            Duration::from_secs(15),
            audio.read_exact(bytes.as_mut_slice()),
        )
        .await
        .map_err(|_| anyhow::anyhow!("PCM pipe stalled"))??;
        frames
            .send(bytes)
            .await
            .map_err(|_| anyhow::anyhow!("PCM consumer stopped"))?;
    }
}

fn fresh(modified: SystemTime, now: SystemTime) -> bool {
    now.duration_since(modified).unwrap_or_default() < Duration::from_secs(30)
}

pub fn check_local_tv_playlist(path: &Path) -> anyhow::Result<usize> {
    let file = std::fs::File::open(path)?;
    let metadata = file.metadata()?;
    anyhow::ensure!(
        fresh(metadata.modified()?, SystemTime::now()),
        "local TV feed is stale"
    );
    let mut playlist = String::new();
    file.take(262_145).read_to_string(&mut playlist)?;
    anyhow::ensure!(
        ongoing_hls(&playlist),
        "local TV needs an updating HLS media playlist"
    );
    let mut seconds = 0.0;
    for duration in playlist
        .lines()
        .filter_map(|line| line.strip_prefix("#EXTINF:"))
    {
        let value: f64 = duration.split(',').next().unwrap_or("").trim().parse()?;
        anyhow::ensure!(value.is_finite() && value > 0., "invalid segment duration");
        seconds += value;
    }
    Ok(seconds.floor() as usize)
}

fn ongoing_hls(playlist: &str) -> bool {
    playlist.len() <= 262_144
        && playlist.lines().next() == Some("#EXTM3U")
        && playlist.lines().any(|line| line.starts_with("#EXTINF:"))
        && !playlist.lines().any(|line| line.trim() == "#EXT-X-ENDLIST")
}

// The local producer publishes two-second HLS segments in bursts.
fn enqueue_timeout(media: &str) -> Duration {
    if input::local_tv(media) {
        Duration::from_secs(2)
    } else {
        Duration::from_millis(400)
    }
}

async fn ingest(
    ch: &Channel,
    source: u64,
    tx: &mpsc::Sender<Frame>,
    stop: &CancellationToken,
    local_playlist: Option<&str>,
) -> anyhow::Result<()> {
    let media = ch
        .spec
        .playback
        .as_deref()
        .ok_or_else(|| anyhow::anyhow!("source unavailable"))?;
    if input::local_tv(media) {
        let path = local_playlist.ok_or_else(|| anyhow::anyhow!("missing local TV input"))?;
        check_local_tv_playlist(Path::new(path))?;
    }
    let args = input::args(media, local_playlist)
        .ok_or_else(|| anyhow::anyhow!("missing local TV input"))?;
    // A stopped local producer can leave a perfectly readable old playlist.
    if media.starts_with('/') && media != RECORDING && !input::local_tv(media) {
        let path = args
            .windows(2)
            .find(|a| a[0] == "-i")
            .map(|a| a[1])
            .ok_or_else(|| anyhow::anyhow!("missing local input"))?;
        anyhow::ensure!(
            fresh(std::fs::metadata(path)?.modified()?, SystemTime::now()),
            "stale playlist"
        );
    }
    let mut child = Command::new("ffmpeg")
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()?;
    ch.metrics().ffmpeg_pid = child.id();
    tracing::info!(channel=%ch.spec.id, pid=?child.id(), source, "ingest started");
    let audio = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    // The rolling HLS input can deliver several segments at startup.
    // Drain both OS pipes even while the recognizer queue is busy.
    let (pts_tx, mut pts_rx) = mpsc::channel(256);
    let (audio_tx, mut audio_rx) = mpsc::channel(256);
    let metadata = read_timestamps(stderr, pts_tx, |line| observe_hls(line, ch));
    let pcm = read_audio(audio, audio_tx);
    let connecting = Instant::now();
    let mut first = true;
    let mut progress = Instant::now();
    let pump = async {
        loop {
            let bytes = audio_rx
                .recv()
                .await
                .ok_or_else(|| anyhow::anyhow!("PCM reader stopped"))?;
            let pts = timeout(Duration::from_secs(15), pts_rx.recv())
                .await
                .map_err(|_| anyhow::anyhow!("timestamp pipe stalled"))?
                .ok_or_else(|| anyhow::anyhow!("metadata reader stopped"))?;
            {
                let mut stats = ch.metrics();
                if stats.last_input_pts != Some(pts) {
                    progress = Instant::now();
                    stats.last_input_unix_ms = now_ms();
                    stats.last_input_pts = Some(pts);
                }
            }
            anyhow::ensure!(
                progress.elapsed() < Duration::from_secs(15),
                "stalled media clock"
            );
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
            timeout(enqueue_timeout(media), tx.send(frame))
                .await
                .map_err(|_| {
                    ch.metrics().enqueue_timeouts += 1;
                    anyhow::anyhow!("PCM queue backpressure timed out")
                })?
                .map_err(|_| anyhow::anyhow!("worker stopped"))?;
            let mut stats = ch.metrics();
            stats.queue_depth = tx.max_capacity() - tx.capacity();
            stats.queue_peak = stats.queue_peak.max(stats.queue_depth);
        }
        #[allow(unreachable_code)]
        Ok::<(), anyhow::Error>(())
    };
    let result = tokio::select! {
        r=pump=>r,
        r=metadata=>r,
        r=pcm=>r,
        _=stop.cancelled()=>Ok(()),
        _=tx.closed()=>Err(anyhow::anyhow!("worker offline"))
    };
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
        Some(media) if input::local_tv(media) => (100, 10_000),
        Some(RECORDING | FILM) => (50, 5_000),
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
    let language = ch.language();
    let model = asr::load_language(&dir, language);
    let session = model.as_ref().ok().and_then(|m| {
        asr::Speech::for_language(m, language)
            .ok()
            .map(|engine| (m, engine))
    });
    let Some((model, mut engine)) = session else {
        if !ch.on_demand() {
            anyhow::bail!("could not initialize TinyASR for {}", language.code());
        }
        // Missing optional weights must not block the picture, show another
        // language or record unrecognized audio as ASR input.
        tracing::warn!(channel=%ch.spec.id, model=language.model_file(), "caption model unavailable");
        ch.metrics().caption_error = Some("model_unavailable");
        let _ = ready.send(());
        while rx.blocking_recv().is_some() {
            let mut s = ch.metrics();
            s.queue_depth = rx.len();
            if s.ffmpeg_pid.is_some() && s.phase == "connecting" {
                s.phase = "live";
            }
        }
        return Ok(());
    };
    ch.metrics().caption_error = None;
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
            let mut stats = ch.metrics();
            stats.skipped_frames += 1;
            stats.replayed_frames += 1;
            continue;
        }
        if wait > max_wait_ms {
            let mut stats = ch.metrics();
            stats.skipped_frames += 1;
            stats.late_frames += 1;
            previous = None;
            continue;
        }
        if previous.is_none_or(|(src, pts): (u64, i64)| {
            // A replaced local FFmpeg process can resume exactly where it
            // stopped. Keep the pending audio when timestamps are contiguous.
            (src != frame.source && !ch.spec.playback.as_deref().is_some_and(input::local_tv))
                || pts.abs_diff(frame.pts) > 800
        }) {
            if epoch > 0 {
                engine = asr::Speech::for_language(model, language)?;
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
            if let Some(at) = stats.recovery_started.take() {
                stats.recovered_in_ms = Some(at.elapsed().as_millis() as u64);
            }
            tracing::info!(channel=%ch.spec.id,recovery_ms=?stats.recovered_in_ms,"audio processing live");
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
pub async fn supervise(
    ch: Arc<Channel>,
    dir: PathBuf,
    stop: CancellationToken,
    local_playlist: Option<String>,
) {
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
                {
                    let mut stats = ch.metrics();
                    stats.phase = "connecting";
                    stats.retry_after_ms = 0;
                }
                let begin = Instant::now();
                if let Err(error) = ingest(&ch, source, &tx, &stop, local_playlist.as_deref()).await
                {
                    tracing::warn!(channel=%ch.spec.id,reason=%error,"ingest ended");
                }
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
    let mut stats = ch.metrics();
    ch.release();
    stats.phase = "stopped";
    stats.queue_depth = 0;
    stats.retry_after_ms = 0;
    tracing::info!(channel=%ch.spec.id,"worker stopped");
}
fn retry_delay(failures: &mut u32, seed: u64) -> Duration {
    if *failures >= 5 {
        *failures = 0;
        Duration::from_secs(60) + Duration::from_millis(seed % 1000)
    } else {
        let delay = backoff(*failures, seed);
        *failures += 1;
        delay
    }
}
async fn retry(ch: &Channel, failures: &mut u32, stop: &CancellationToken, component: &str) {
    let seed = ch
        .spec
        .id
        .bytes()
        .fold(now_ms(), |h, b| h.wrapping_mul(31).wrapping_add(b as u64));
    let delay = retry_delay(failures, seed);
    {
        let mut s = ch.metrics();
        s.phase = "backoff";
        s.reconnects += 1;
        s.recovery_started.get_or_insert_with(Instant::now);
        s.retry_after_ms = delay.as_millis() as u64;
    }
    tracing::warn!(channel=%ch.spec.id,component,delay_ms=delay.as_millis() as u64,"retry");
    tokio::select! {_=sleep(delay)=>{},_=stop.cancelled()=>{}}
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn pcm_and_metadata_are_drained_independently() {
        use tokio::io::{AsyncWriteExt, duplex};
        let (mut pcm_writer, pcm_reader) = duplex(32);
        let (mut log_writer, log_reader) = duplex(32);
        let (pts_tx, mut pts_rx) = mpsc::channel(128);
        let (audio_tx, mut audio_rx) = mpsc::channel(2);
        let writer = async move {
            for frame in 0..3 {
                // A small pipe forces the producer to finish writing PCM
                // before it can emit the corresponding metadata.
                pcm_writer
                    .write_all(&vec![frame as u8; N * 4])
                    .await
                    .unwrap();
                log_writer
                    .write_all(
                        format!("[Parsed_ashowinfo_0] pts:{} nb_samples:1600\n", frame * N)
                            .as_bytes(),
                    )
                    .await
                    .unwrap();
            }
        };
        let metadata = async move {
            let _ = read_timestamps(log_reader, pts_tx, |_| {}).await;
        };
        let audio = async move {
            let _ = read_audio(pcm_reader, audio_tx).await;
        };
        let reader = async {
            for frame in 0..3 {
                let bytes = audio_rx.recv().await.unwrap();
                let pts = pts_rx.recv().await.unwrap();
                assert_eq!(pts, (frame * N) as i64);
                assert!(bytes.iter().all(|&b| b == frame as u8));
            }
        };
        timeout(Duration::from_secs(3), async {
            tokio::join!(writer, metadata, audio, reader);
        })
        .await
        .expect("independent pipe drains must not deadlock");
    }
    #[test]
    fn repeated_ingest_failures_cool_down_before_retrying() {
        let mut failures = 0;
        for seconds in [1, 2, 4, 8, 16, 60, 1] {
            assert_eq!(retry_delay(&mut failures, 0), Duration::from_secs(seconds));
        }
    }
    #[test]
    fn allow_one_segment_of_backpressure_only_on_delayed_local_tv() {
        assert_eq!(
            enqueue_timeout("/live-tv/presstv/index.m3u8"),
            Duration::from_secs(2)
        );
        assert_eq!(enqueue_timeout(LOCAL_TV), Duration::from_secs(2));
        assert_eq!(
            enqueue_timeout("https://example.org/live.m3u8"),
            Duration::from_millis(400)
        );
    }

    #[test]
    fn missing_language_pack_leaves_video_available_without_fake_asr_progress() {
        let local = crate::live::catalog(
            crate::registry::parse(include_str!("../configs/catalog.toml")).unwrap(),
        );
        let ch = &local["presstv"];
        ch.metrics().ffmpeg_pid = Some(1);
        ch.metrics().phase = "connecting";
        let dir = tempfile::tempdir().unwrap();
        let (tx, rx) = mpsc::channel(1);
        let (notify, mut ready) = tokio::sync::oneshot::channel();
        tx.try_send(Frame {
            data: Box::new([0.; N]),
            pts: 0,
            source: 1,
            queued: Instant::now(),
        })
        .unwrap();
        drop(tx);
        decode(ch.clone(), dir.path().to_owned(), rx, notify).unwrap();
        assert!(ready.try_recv().is_ok());
        let stats = ch.metrics();
        assert_eq!(stats.phase, "live");
        assert_eq!(stats.caption_error, Some("model_unavailable"));
        assert_eq!(stats.audio_ms, 0);
        assert!(ch.feed.snapshot().is_empty());
    }
    #[test]
    fn rejects_stale_rolling_playlists() {
        let now = SystemTime::now();
        assert!(fresh(now - Duration::from_secs(5), now));
        assert!(!fresh(now - Duration::from_secs(30), now));
        assert!(
            input::args(FILM, None)
                .unwrap()
                .contains(&"target/product/daniel/index.m3u8")
        );
    }
    #[test]
    fn local_tv_rejects_a_finished_playlist() {
        let playlist = "#EXTM3U\n#EXTINF:2,\nsegment.ts\n";
        assert!(ongoing_hls(playlist));
        assert!(!ongoing_hls(&format!("{playlist}#EXT-X-ENDLIST\n")));
    }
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
