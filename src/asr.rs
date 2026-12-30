use crate::subtitle::Piece;
use serde::{Deserialize, Serialize};
use std::path::Path;

use tinyasr::{Event, Models, Session, Word};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Language {
    #[default]
    Fa,
    En,
    Ar,
    Es,
}

impl Language {
    pub fn code(self) -> &'static str {
        match self {
            Self::Fa => "fa",
            Self::En => "en",
            Self::Ar => "ar",
            Self::Es => "es",
        }
    }
    pub fn model_file(self) -> &'static str {
        match self {
            Self::Fa => "fa.tzf",
            Self::En | Self::Es => "en-es-it-pt.tzf",
            Self::Ar => "ar.tzf",
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum RecognitionError {
    #[error("model load failed: {0}")]
    Model(&'static str),
    #[error("TinyASR session failed: {0}")]
    Session(String),
}
pub trait Recognizer {
    fn push(&mut self, pcm: &[f32], emit: &mut dyn FnMut(Piece));
    fn finish(&mut self, emit: &mut dyn FnMut(Piece));
}
pub fn load(dir: &Path) -> Result<Models, RecognitionError> {
    load_language(dir, Language::Fa)
}

pub fn load_language(dir: &Path, language: Language) -> Result<Models, RecognitionError> {
    let mut model = Models::load_file(dir.join(language.model_file()), dir.join("silero_vad.onnx"))
        .map_err(RecognitionError::Model)?;
    model.set_threads(1);
    Ok(model)
}
pub type Persian<'m> = Speech<'m>;
pub struct Speech<'m> {
    inner: Session<'m>,
    language: Language,
}
impl<'m> Speech<'m> {
    pub fn new(model: &'m Models) -> Result<Self, RecognitionError> {
        Self::for_language(model, Language::Fa)
    }
    pub fn for_language(model: &'m Models, language: Language) -> Result<Self, RecognitionError> {
        Ok(Self {
            language,
            inner: Session::new(model, language.code(), Default::default())
                .map_err(RecognitionError::Session)?,
        })
    }
}
// Prefer complete sentences, then pauses and clauses. Never separate a
// joined suffix or punctuation from the word that owns it.
fn connector(text: &str) -> bool {
    matches!(
        text,
        "و" | "به"
            | "در"
            | "از"
            | "با"
            | "یا"
            | "که"
            | "میان"
            | "برای"
            | "تا"
            | "روی"
            | "بر"
    )
}

fn phrase_len(words: &[Word]) -> usize {
    let mut best = None;
    let mut count = 0;
    for (i, w) in words.iter().enumerate() {
        if !w.join {
            count += 1;
        }
        let Some(next) = words.get(i + 1) else {
            return words.len();
        };
        if next.join {
            continue;
        }
        let pause = next.start - w.end;
        if w.text.ends_with(['.', '!', '؟', '?', '…']) {
            return i + 1;
        }
        let tail = words[i + 1..].iter().filter(|w| !w.join).take(3).count();
        let clause = w.text.ends_with(['،', ',', '؛', ':']);
        if count >= 3 && tail >= 2 && !connector(&w.text) {
            if pause >= 0.5 {
                return i + 1;
            }
            if clause || pause >= 0.18 {
                best = Some(i + 1);
            }
        }
        if count >= 12 || w.end - words[0].start >= 5.5 {
            if let Some(n) = best {
                return n;
            }
            // Move a trailing connector or two-word ending into a full phrase.
            let mut n = i + 1;
            while n > 1
                && (words[n].join
                    || words[n..].iter().filter(|w| !w.join).take(3).count() < 3
                    || connector(&words[n - 1].text))
            {
                n -= 1;
            }
            return if n >= 3 { n } else { i + 1 };
        }
    }
    words.len()
}

fn convert(language: Language, events: Vec<Event>, emit: &mut dyn FnMut(Piece)) {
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
            emit(Piece::for_language(language, "", 0, 0, false));
        }
        let mut rest = words.as_slice();
        while !rest.is_empty() {
            let n = if done { phrase_len(rest) } else { rest.len() };
            let (group, tail) = rest.split_at(n);
            rest = tail;
            let mut text = String::new();
            for Word { text: w, join, .. } in group {
                if !*join && !text.is_empty() {
                    text.push(' ')
                }
                text.push_str(w);
            }
            let start = (group[0].start * 1000.).round() as i64;
            let end = (group.iter().map(|w| w.end).fold(0.0, f32::max) * 1000.).round() as i64;
            emit(Piece::for_language(
                language,
                &text,
                start,
                end.max(start + 1),
                done,
            ));
        }
    }
}
impl Recognizer for Speech<'_> {
    fn push(&mut self, pcm: &[f32], emit: &mut dyn FnMut(Piece)) {
        convert(self.language, self.inner.push(pcm), emit)
    }
    fn finish(&mut self, emit: &mut dyn FnMut(Piece)) {
        convert(self.language, self.inner.finish(), emit)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn words(s: &str) -> Vec<Word> {
        s.split_whitespace()
            .enumerate()
            .map(|(i, w)| Word {
                text: w.to_owned(),
                start: i as f32 * 0.3,
                end: i as f32 * 0.3 + 0.25,
                join: false,
            })
            .collect()
    }
    #[test]
    fn splits_at_sentence_and_keeps_attached_marks() {
        let mut line = words("سلام خوبید ؟ من خوبم");
        line[2].join = true;
        let mut result = Vec::new();
        convert(Language::Fa, vec![Event::Commit(line)], &mut |p| {
            result.push(p.text)
        });
        assert_eq!(result, ["سلام خوبید؟", "من خوبم"]);
    }
    #[test]
    fn long_phrase_uses_clause_and_preserves_a_short_ending() {
        let line = words("یک دو سه چهار، پنج شش هفت هشت نه ده یازده دوازده سیزده چهارده");
        assert_eq!(phrase_len(&line), 4);
        assert_eq!(phrase_len(&line[4..]), 10);
        let mut paused = words("امروز صبح آمدیم شب برگشتیم");
        for word in &mut paused[3..] {
            word.start += 0.6;
            word.end += 0.6;
        }
        assert_eq!(phrase_len(&paused), 3);
        let mut line = words("با راننده تصادف کردند نمردند.");
        line[4].start += 0.8;
        assert_eq!(phrase_len(&line), 5);
        let long =
            words("داستان زندگی او در بیش از دویست هزار نسخه چاپ و میان دانش‌آموزان توزیع شد.");
        assert_eq!(phrase_len(&long), 10);
    }
}
