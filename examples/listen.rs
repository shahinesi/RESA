//! Feed a local recording at the same chunk size as the live recognizer.
use resa::asr::{Persian, Recognizer, load};
use std::{io::Read, path::Path, time::Instant};
fn main() -> anyhow::Result<()> {
    let path = std::env::var("RESA_MODELS").unwrap_or_else(|_| "models".into());
    let t = Instant::now();
    let models = load(Path::new(&path))?;
    let mut engine = Persian::new(&models)?;
    let loading = t.elapsed();
    let mut input = std::io::stdin().lock();
    let mut data = [0u8; 6400];
    let mut pcm = [0f32; 1600];
    let mut samples = 0;
    let mut elapsed = std::time::Duration::ZERO;
    let mut emit = |p: resa::subtitle::Piece| {
        if p.complete {
            println!("{}", p.text)
        }
    };
    loop {
        let mut n = 0;
        while n < data.len() {
            let r = input.read(&mut data[n..])?;
            if r == 0 {
                break;
            }
            n += r;
        }
        if n == 0 {
            break;
        }
        anyhow::ensure!(n % 4 == 0, "incomplete PCM sample");
        for (a, b) in pcm.iter_mut().zip(data[..n].chunks_exact(4)) {
            *a = f32::from_le_bytes(b.try_into()?);
        }
        samples += n / 4;
        let t = Instant::now();
        engine.push(&pcm[..n / 4], &mut emit);
        elapsed += t.elapsed();
    }
    anyhow::ensure!(samples > 0, "empty audio");
    let t = Instant::now();
    engine.finish(&mut emit);
    elapsed += t.elapsed();
    let seconds = samples as f64 / 16000.;
    eprintln!(
        "load_ms={} audio_s={seconds} decode_s={} rtf={}",
        loading.as_millis(),
        elapsed.as_secs_f64(),
        elapsed.as_secs_f64() / seconds
    );
    Ok(())
}
