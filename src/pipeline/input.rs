// This literal is unreachable from the HTTPS-only TOML registry.
// Only the loopback ManaTTS benchmark constructs a channel with this path.
pub const RECORDING: &str = "/mana/index.m3u8";

pub fn args(media: &str) -> Vec<&str> {
    let mut args = vec![
        "-nostdin",
        "-hide_banner",
        "-nostats",
        "-loglevel",
        "info",
        "-protocol_whitelist",
    ];
    let input = if media == RECORDING {
        args.push("file");
        "target/phase31/stream/index.m3u8"
    } else {
        args.extend([
            "https,tls,tcp,crypto",
            "-tls_verify",
            "1",
            "-rw_timeout",
            "10000000",
        ]);
        media
    };
    args.extend([
        "-live_start_index",
        "-2",
        "-re",
        "-copyts",
        "-i",
        input,
        "-map",
        "0:a:0",
        "-vn",
        "-sn",
        "-dn",
        "-threads",
        "1",
        "-af",
        concat!(
            "aresample=16000,aformat=sample_fmts=flt:channel_layouts=mono,",
            "asettb=1/16000,asetnsamples=n=1600:p=1,ashowinfo"
        ),
        "-c:a",
        "pcm_f32le",
        "-f",
        "f32le",
        "pipe:1",
    ]);
    args
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn recording_is_exact_and_file_only() {
        let a = args(RECORDING);
        assert!(a.windows(2).any(|v| v == ["-protocol_whitelist", "file"]));
        assert!(
            a.windows(2)
                .any(|v| v == ["-i", "target/phase31/stream/index.m3u8"])
        );
        for other in [
            "/mana/index.m3u8?x",
            "file:///tmp/test",
            "/mana/../index.m3u8",
            "https://example.org/mana/index.m3u8",
        ] {
            let a = args(other);
            assert!(
                a.windows(2)
                    .any(|v| v == ["-protocol_whitelist", "https,tls,tcp,crypto"])
            );
            assert!(a.windows(2).any(|v| v == ["-tls_verify", "1"]));
            assert!(a.windows(2).any(|v| v == ["-i", other]));
        }
    }
}
