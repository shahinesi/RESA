use crate::asr::Language;
use crate::subtitle::Feed;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
};
use url::Url;
#[derive(Debug, thiserror::Error)]
pub enum ConfigError {
    #[error("invalid TOML")]
    Format,
    #[error("unsafe, duplicate or incomplete channel at index {0}")]
    Invalid(usize),
}
#[derive(Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Verified,
    Unavailable,
    RequiresAuthorization,
    Unsupported,
    Unverified,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Spec {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<SourceInfo>,
    pub id: String,
    pub name: String,
    pub category: String,
    pub reference: String,
    pub protocol: String,
    pub enabled: bool,
    pub availability: Status,
    pub authorization: Status,
    pub compatibility: Status,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub playback: Option<String>,
    #[serde(skip_serializing)]
    pub evidence: Option<String>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SourceInfo {
    #[serde(default)]
    pub language: Language,
    pub broadcaster: String,
    pub checked_on: String,
    pub audio: Status,
    pub notes: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct File {
    channels: Vec<Spec>,
}
pub type Registry = Arc<BTreeMap<String, Arc<Channel>>>;
fn public_url(raw: &str) -> bool {
    Url::parse(raw).is_ok_and(|u| {
        u.scheme() == "https"
            && u.domain().is_some_and(|d| {
                d.contains('.') && !d.ends_with(".local") && !d.ends_with(".localhost")
            })
            && u.username().is_empty()
            && u.password().is_none()
            && u.port().is_none()
            && u.query().is_none()
            && u.fragment().is_none()
    })
}
pub fn parse(input: &str) -> Result<Registry, ConfigError> {
    let file: File = toml::from_str(input).map_err(|_| ConfigError::Format)?;
    let mut map = BTreeMap::new();
    for (i, s) in file.channels.into_iter().enumerate() {
        let valid = !s.id.is_empty()
            && s.id.len() <= 48
            && s.id
                .bytes()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
            && !s.name.trim().is_empty()
            && !s.category.trim().is_empty()
            && public_url(&s.reference)
            && !map.contains_key(&s.id)
            && s.enabled == s.playback.is_some()
            && (!s.enabled
                || (s.protocol == "hls"
                    && [s.availability, s.authorization, s.compatibility]
                        .iter()
                        .all(|x| *x == Status::Verified)
                    && s.playback.as_deref().is_some_and(public_url)
                    && s.evidence.as_deref().is_some_and(|v| !v.trim().is_empty())));
        if !valid {
            return Err(ConfigError::Invalid(i));
        }
        map.insert(s.id.clone(), Arc::new(Channel::new(s)));
    }
    Ok(Arc::new(map))
}
/// Configuration wins for playback. Catalog metadata stays with known IDs.
pub fn with_overrides(catalog: Registry, config: Registry) -> Registry {
    let mut channels = (*catalog).clone();
    for (id, channel) in config.iter() {
        let mut spec = channel.spec.clone();
        if spec.source.is_none() {
            spec.source = channels.get(id).and_then(|entry| entry.spec.source.clone());
        }
        channels.insert(id.clone(), Arc::new(Channel::new(spec)));
    }
    Arc::new(channels)
}

/// Fixed startup admission keeps model and FFmpeg use within the local budget.
pub fn admit(channels: &Registry, limit: usize) -> Vec<Arc<Channel>> {
    let mut active = Vec::new();
    for ch in channels.values().filter(|ch| ch.spec.enabled) {
        if active.len() < limit {
            active.push(ch.clone());
        } else {
            ch.metrics().phase = "capacity";
        }
    }
    active
}
#[derive(Default, Serialize)]
pub struct Metrics {
    pub phase: &'static str,
    pub session: Option<String>,
    pub buffer_seconds: usize,
    pub source_error: Option<&'static str>,
    pub reconnects: u64,
    pub model_ms: u64,
    pub caption_error: Option<&'static str>,
    pub audio_ms: u64,
    pub inference_us: u64,
    pub queue_ms: u64,
    pub queue_peak: usize,
    pub queue_depth: usize,
    pub skipped_frames: u64,
    pub replayed_frames: u64,
    pub late_frames: u64,
    pub enqueue_timeouts: u64,
    #[serde(skip)]
    pub recovery_started: Option<std::time::Instant>,
    pub recovered_in_ms: Option<u64>,
    pub retry_after_ms: u64,
    pub ingest_ms: u64,
    pub subtitle_us: u64,
    pub last_frame_unix_ms: u64,
    pub last_playlist_attempt_unix_ms: u64,
    pub last_segment_attempt_unix_ms: u64,
    pub last_input_unix_ms: u64,
    pub last_input_pts: Option<i64>,
    pub last_final_unix_ms: u64,
    pub ffmpeg_pid: Option<u32>,
    pub resets: u64,
}
pub struct Channel {
    pub spec: Spec,
    pub feed: Feed,
    pub stats: Mutex<Metrics>,
    started: AtomicBool,
    pub sent: AtomicU64,
    pub dropped: AtomicU64,
}
impl Channel {
    pub fn new(spec: Spec) -> Self {
        let phase = if spec.enabled { "starting" } else { "disabled" };
        Self {
            feed: Feed::new(&spec.id),
            spec,
            stats: Mutex::new(Metrics {
                phase,
                ..Default::default()
            }),
            started: false.into(),
            sent: 0.into(),
            dropped: 0.into(),
        }
    }
    pub fn language(&self) -> Language {
        self.spec
            .source
            .as_ref()
            .map(|s| s.language)
            .unwrap_or_default()
    }
    pub fn on_demand(&self) -> bool {
        self.spec
            .playback
            .as_deref()
            .is_some_and(|p| p.starts_with("/live-tv/"))
    }
    pub fn claim(&self) -> bool {
        self.spec.enabled && !self.started.swap(true, Ordering::AcqRel)
    }
    pub(crate) fn release(&self) {
        self.started.store(false, Ordering::Release);
    }
    pub fn metrics(&self) -> std::sync::MutexGuard<'_, Metrics> {
        self.stats.lock().unwrap_or_else(|e| e.into_inner())
    }
}
