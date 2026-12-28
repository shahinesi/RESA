//! Local-only WebSocket subscriber load harness.
use futures_util::{SinkExt, StreamExt};
use std::time::{Duration, Instant};
#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let mut args = std::env::args().skip(1);
    let id = args
        .next()
        .ok_or_else(|| anyhow::anyhow!("expected channel, client count, seconds"))?;
    let n = args.next().unwrap_or_default().parse::<usize>()?;
    let seconds = args.next().unwrap_or_default().parse::<u64>()?;
    anyhow::ensure!((1..=1000).contains(&n) && (1..=3600).contains(&seconds));
    let mut jobs = tokio::task::JoinSet::new();
    let start = Instant::now();
    for _ in 0..n {
        let url = format!("ws://127.0.0.1:8080/api/v1/channels/{id}/live");
        jobs.spawn(async move {
            let (mut socket, _) = tokio::time::timeout(
                Duration::from_secs(5),
                tokio_tungstenite::connect_async(url),
            )
            .await??;
            let mut count = 0u64;
            let timer = tokio::time::sleep(Duration::from_secs(seconds));
            tokio::pin!(timer);
            loop {
                tokio::select! {
                _=&mut timer=>break,
                event=socket.next()=>match event{
                Some(Ok(m)) if m.is_text()=>count+=1,
                Some(Ok(m)) if m.is_ping()=>socket.flush().await?,
                Some(Ok(m)) if m.is_pong()=>{},
                _=>anyhow::bail!("connection closed")
                }
                }
            }
            Ok::<_, anyhow::Error>(count)
        });
    }
    let (mut total, mut failed) = (0, 0);
    while let Some(r) = jobs.join_next().await {
        match r? {
            Ok(count) => total += count,
            Err(_) => failed += 1,
        }
    }
    println!(
        "requested={n} failed={failed} events={total} events_per_second={}",
        total as f64 / start.elapsed().as_secs_f64()
    );
    anyhow::ensure!(failed == 0, "one or more clients failed");
    Ok(())
}
