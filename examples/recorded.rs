//! One real-time PCM stream, one in-memory subscriber, no server or network.
use resa::{
    asr::{self, Persian, Recognizer},
    subtitle::{Feed, Piece, vtt},
};
use std::{
    env,
    io::{self, Read},
    path::Path,
    time::{Duration, Instant},
};
use tokio::sync::mpsc;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let start = Instant::now();
    let path = env::var("RESA_MODELS").unwrap_or_else(|_| "models".into());
    let model = asr::load(Path::new(&path))?;
    let mut engine = Persian::new(&model)?;
    let feed = Feed::new("recorded");
    let (_, mut viewer) = feed.subscribe();
    let (tx, mut rx) = mpsc::channel(8);
    let load = start.elapsed();
    let reader = std::thread::spawn(move || -> io::Result<()> {
        let mut source = io::stdin().lock();
        loop {
            let mut buf = [0; 6400];
            let mut n = 0;
            while n < buf.len() {
                let k = source.read(&mut buf[n..])?;
                if k == 0 {
                    break;
                }
                n += k;
            }
            if n == 0 {
                return Ok(());
            }
            if n % 4 != 0 {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "truncated sample",
                ));
            }
            let data: Vec<_> = buf[..n]
                .chunks_exact(4)
                .map(|b| f32::from_le_bytes(b.try_into().unwrap()).clamp(-1., 1.))
                .collect();
            if tx.blocking_send((Instant::now(), data)).is_err() {
                return Ok(());
            }
        }
    });
    let mut samples = 0u64;
    let mut skipped = 0;
    let mut depth = 0;
    let mut sum = 0;
    let mut frames = 0;
    let mut epoch = 1;
    let mut reset = false;
    let mut anchor = 0;
    let mut compute = Duration::ZERO;
    let mut partial = 0;
    let mut finals = 0;
    let mut first = None;
    let mut flush = || {
        while let Ok(event) = viewer.try_recv() {
            first.get_or_insert(start.elapsed());
            if event.is_final {
                finals += 1;
            } else {
                partial += 1;
            }
            println!("{}\t{}", start.elapsed().as_millis(), event.wire);
        }
    };
    while let Some((queued, data)) = rx.blocking_recv() {
        samples += data.len() as u64;
        frames += 1;
        depth = depth.max(rx.len());
        sum += rx.len();
        if queued.elapsed() > Duration::from_millis(850) {
            skipped += 1;
            reset = true;
            continue;
        }
        if reset {
            engine = Persian::new(&model)?;
            epoch += 1;
            anchor = (samples - data.len() as u64) as i64 / 16;
            reset = false;
        }
        let t = Instant::now();
        engine.push(&data, &mut |mut p: Piece| {
            p.start += anchor;
            p.end += anchor;
            feed.publish(epoch, p);
        });
        compute += t.elapsed();
        flush();
    }
    reader.join().map_err(|_| "reader panicked")??;
    if frames == 0 {
        return Err("missing audio".into());
    }
    let t = Instant::now();
    engine.finish(&mut |mut p| {
        p.start += anchor;
        p.end += anchor;
        feed.publish(epoch, p)
    });
    compute += t.elapsed();
    flush();
    if let Some(file) = env::args_os().nth(1) {
        std::fs::write(file, vtt(&feed.snapshot()))?;
    }
    let duration = samples as f64 / 16000.;
    eprintln!(
        "load_ms={} first_ms={:?} elapsed_s={:.3} input_s={duration:.3} frames={frames} skipped={skipped} mean_pending={:.3} peak_pending={depth} partial={partial} finals={finals} compute_s={:.4}",
        load.as_millis(),
        first.map(|x| x.as_millis()),
        start.elapsed().as_secs_f64(),
        sum as f64 / frames as f64,
        compute.as_secs_f64()
    );
    Ok(())
}
