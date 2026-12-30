use crate::asr::Language;
use serde::Serialize;
use std::{
    collections::VecDeque,
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};
use tokio::sync::broadcast;
pub fn normalize(s: &str) -> String {
    normalize_for(s, Language::Fa)
}
fn normalize_for(s: &str, language: Language) -> String {
    let mut out = String::with_capacity(s.len());
    let mut space = false;
    for c in s.chars() {
        if c.is_whitespace() {
            space = !out.is_empty();
            continue;
        }
        if c.is_control() {
            continue;
        }
        let attached = "،؛؟.!:،,)]»".contains(c)
            || (language != Language::Fa && matches!(c, '?' | ';'))
            || (language == Language::Es && out.ends_with(['¿', '¡']));
        if space && !attached {
            out.push(' ')
        }
        space = false;
        out.push(match c {
            'ي' if language == Language::Fa => 'ی',
            'ك' if language == Language::Fa => 'ک',
            other => other,
        });
    }
    out
}
pub struct Piece {
    pub language: Language,
    pub text: String,
    pub start: i64,
    pub end: i64,
    pub complete: bool,
}
impl Piece {
    pub fn new(text: &str, start: i64, end: i64, complete: bool) -> Self {
        Self::for_language(Language::Fa, text, start, end, complete)
    }
    pub(crate) fn for_language(
        language: Language,
        text: &str,
        start: i64,
        end: i64,
        complete: bool,
    ) -> Self {
        Self {
            language,
            text: normalize_for(text, language),
            start,
            end,
            complete,
        }
    }
}
#[derive(Serialize, Debug)]
pub struct Event {
    pub language: Language,
    pub version: u8,
    pub event_id: String,
    pub channel_id: Arc<str>,
    pub event_type: &'static str,
    pub text: String,
    pub start_ms: i64,
    pub end_ms: i64,
    pub is_final: bool,
    pub sequence: u64,
    pub segment_id: u64,
    pub epoch: u64,
    #[serde(skip)]
    pub wire: String,
}
type Item = Arc<Event>;
#[derive(Default)]
struct State {
    history: VecDeque<Item>,
    open: Option<Item>,
    epoch: u64,
    sequence: u64,
    segment: u64,
    last_end: i64,
}
impl State {
    fn snapshot(&self) -> Vec<Item> {
        self.history
            .iter()
            .chain(self.open.iter())
            .cloned()
            .collect()
    }
}
pub struct Feed {
    id: Arc<str>,
    boot: u128,
    state: Mutex<State>,
    tx: broadcast::Sender<Item>,
}
impl Feed {
    pub fn new(id: &str) -> Self {
        Self {
            id: id.into(),
            boot: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos(),
            state: Mutex::default(),
            tx: broadcast::channel(64).0,
        }
    }
    pub(crate) fn clear(&self) {
        let mut s = self.state.lock().unwrap();
        s.history.clear();
        s.open = None;
    }
    pub fn snapshot(&self) -> Vec<Item> {
        self.state.lock().unwrap().snapshot()
    }
    pub fn subscribe(&self) -> (Vec<Item>, broadcast::Receiver<Item>) {
        let s = self.state.lock().unwrap();
        (s.snapshot(), self.tx.subscribe())
    }
    pub fn clients(&self) -> usize {
        self.tx.receiver_count()
    }
    pub fn publish(&self, epoch: u64, p: Piece) {
        let mut s = self.state.lock().unwrap();
        if epoch < s.epoch {
            return;
        }
        if epoch != s.epoch {
            s.epoch = epoch;
            s.last_end = i64::MIN;
            s.open = None;
            s.history.clear();
        }
        let start = p.start.max(s.last_end);
        let clear = p.text.is_empty() && !p.complete;
        if clear && s.open.is_none() {
            return;
        }
        if !clear && (p.text.is_empty() || p.end <= start) {
            return;
        }
        if !p.complete
            && s.open
                .as_ref()
                .is_some_and(|e| e.text == p.text && e.start_ms == start && e.end_ms == p.end)
        {
            return;
        }
        s.sequence += 1;
        let mut event = Event {
            language: p.language,
            version: 1,
            event_id: format!("{}-{}-{}", self.id, self.boot, s.sequence),
            channel_id: self.id.clone(),
            event_type: if p.complete { "final" } else { "partial" },
            text: p.text,
            start_ms: start,
            end_ms: p.end.max(start),
            is_final: p.complete,
            sequence: s.sequence,
            segment_id: s.segment + 1,
            epoch,
            wire: String::new(),
        };
        event.wire = serde_json::to_string(&event).expect("serializable event");
        let e = Arc::new(event);
        if p.complete {
            s.last_end = e.end_ms;
            s.segment += 1;
            s.open = None;
            if s.history.len() == 32 {
                s.history.pop_front();
            }
            s.history.push_back(e.clone());
        } else if clear {
            s.open = None
        } else {
            s.open = Some(e.clone())
        }
        let _ = self.tx.send(e);
    }
}
fn stamp(ms: i64) -> String {
    let n = ms.max(0);
    format!(
        "{:02}:{:02}:{:02}.{:03}",
        n / 3600000,
        n / 60000 % 60,
        n / 1000 % 60,
        n % 1000
    )
}
pub fn vtt(events: &[Item]) -> String {
    let mut out = String::from("WEBVTT\n\n");
    for e in events.iter().filter(|e| e.is_final && e.end_ms > 0) {
        let text = e
            .text
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;");
        out.push_str(&format!(
            "{}\n{} --> {}\n{}\n\n",
            e.event_id,
            stamp(e.start_ms),
            stamp(e.end_ms),
            text
        ));
    }
    out
}
