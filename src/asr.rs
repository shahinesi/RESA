use crate::subtitle::Piece;
use std::path::Path;
use tinyasr::{Event, Models, Session, Word};
#[derive(Debug, thiserror::Error)]
pub enum RecognitionError {
    #[error("model load failed: {0}")]
    Model(&'static str),
    #[error("Persian session failed: {0}")]
    Session(String),
}
pub trait Recognizer {
    fn push(&mut self, pcm: &[f32], emit: &mut dyn FnMut(Piece));
    fn finish(&mut self, emit: &mut dyn FnMut(Piece));
}
pub fn load(dir: &Path) -> Result<Models, RecognitionError> {
    let mut model = Models::load_file(dir.join("fa.tzf"), dir.join("silero_vad.onnx"))
        .map_err(RecognitionError::Model)?;
    model.set_threads(1);
    Ok(model)
}
pub struct Persian<'m> {
    inner: Session<'m>,
}
impl<'m> Persian<'m> {
    pub fn new(model: &'m Models) -> Result<Self, RecognitionError> {
        Ok(Self {
            inner: Session::new(model, "fa", Default::default())
                .map_err(RecognitionError::Session)?,
        })
    }
}
fn convert(events: Vec<Event>, emit: &mut dyn FnMut(Piece)) {
    for event in events {
        let (words, done) = match event {
            Event::Partial { mut open, tail } => {
                open.extend(tail);
                (open, false)
            }
            Event::Commit(words) => (words, true),
            Event::Eou { .. } => continue,
            // Only produced by the optional whole-session paragraph formatter, never loaded here.
            Event::Replace(_) => continue,
        };
        if words.is_empty() && !done {
            emit(Piece::new("", 0, 0, false));
        }
        for group in words.chunks(if done { 10 } else { usize::MAX }) {
            let mut text = String::new();
            for Word { text: w, join, .. } in group {
                if !*join && !text.is_empty() {
                    text.push(' ')
                }
                text.push_str(w);
            }
            let start = (group[0].start * 1000.).round() as i64;
            let end = (group[group.len() - 1].end * 1000.).round() as i64;
            emit(Piece::new(&text, start, end.max(start + 1), done));
        }
    }
}
impl Recognizer for Persian<'_> {
    fn push(&mut self, pcm: &[f32], emit: &mut dyn FnMut(Piece)) {
        convert(self.inner.push(pcm), emit)
    }
    fn finish(&mut self, emit: &mut dyn FnMut(Piece)) {
        convert(self.inner.finish(), emit)
    }
}
