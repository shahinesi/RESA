//! Compare native streaming with bounded full-context re-decoding on the same PCM.
use std::{
    env,
    io::{self, Read},
    path::Path,
    time::{Duration, Instant},
};
use tinyasr::{Event, Models, SAMPLE_RATE, Session, Transcription, Word};

fn report(kind: &str, at: usize, words: &[Word]) {
    if words.is_empty() {
        return;
    }
    let mut text = String::new();
    for word in words {
        if !text.is_empty() && !word.join {
            text.push(' ')
        }
        text.push_str(&word.text);
    }
    println!(
        "{}\t{}\t{:.3}\t{:.3}\t{}",
        kind,
        at / 16,
        words[0].start,
        words.last().unwrap().end,
        text.replace(['\r', '\n', '\t'], " ")
    );
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let root = env::var("RESA_MODELS").unwrap_or_else(|_| "models".into());
    let dir = Path::new(&root);
    let window = env::args()
        .nth(1)
        .unwrap_or_else(|| "0".into())
        .parse::<usize>()?;
    if ![0, 30, 60, 120].contains(&window) {
        return Err("use 0 (stream), 30, 60 or 120".into());
    }
    let trace = env::var_os("RESA_EOF_TRACE").is_some();
    let started = Instant::now();
    let mut model = Models::load_file(dir.join("fa.tzf"), dir.join("silero_vad.onnx"))?;
    model.set_threads(1);
    let mut live = Session::new(&model, "fa", Default::default())?;
    let load = started.elapsed();
    eprintln!("load_ms={:.3}", load.as_secs_f64() * 1000.);
    let mut pcm = vec![
        0u8;
        if window == 0 {
            6400
        } else {
            window * SAMPLE_RATE as usize * 4
        }
    ];
    let mut input = io::stdin().lock();
    let mut total = 0;
    let mut elapsed = Duration::ZERO;
    let mut samples = Vec::<f32>::with_capacity(pcm.len() / 4);
    loop {
        let mut n = 0;
        while n < pcm.len() {
            let read = input.read(&mut pcm[n..])?;
            if read == 0 {
                break;
            }
            n += read;
        }
        if n == 0 {
            break;
        }
        if n % 4 != 0 {
            return Err("incomplete f32 sample".into());
        }
        samples.clear();
        samples.extend(
            pcm[..n]
                .chunks_exact(4)
                .map(|b| f32::from_le_bytes(b.try_into().unwrap())),
        );
        total += samples.len();
        let t = Instant::now();
        if window == 0 {
            let events = live.push(&samples);
            elapsed += t.elapsed();
            for e in events {
                match e {
                    Event::Partial { mut open, tail } => {
                        open.extend(tail);
                        if trace && open.is_empty() {
                            println!("clear")
                        }
                        report("partial", total, &open)
                    }
                    Event::Commit(words) => report("final", total, &words),
                    _ => {}
                }
            }
        } else {
            let mut file = Transcription::new(&model, "fa", tinyasr::DEFAULT_BEAM)?;
            file.push(&samples);
            file.finish();
            let chunks: Vec<_> = file.collect();
            elapsed += t.elapsed();
            for mut group in chunks {
                let offset = (total - samples.len()) as f32 / SAMPLE_RATE as f32;
                for w in &mut group {
                    w.start += offset;
                    w.end += offset
                }
                report("final", total, &group);
            }
        }
    }
    if total == 0 {
        return Err("no PCM input".into());
    }
    if window == 0 {
        let t = Instant::now();
        if trace {
            println!("eof")
        }
        let events = live.finish();
        elapsed += t.elapsed();
        for event in events {
            if let Event::Commit(words) = event {
                report("final", total, &words)
            }
        }
    }
    let seconds = total as f64 / SAMPLE_RATE as f64;
    eprintln!(
        "audio_s={seconds:.4} compute_s={:.6} rtf={:.6}",
        elapsed.as_secs_f64(),
        elapsed.as_secs_f64() / seconds
    );
    Ok(())
}
