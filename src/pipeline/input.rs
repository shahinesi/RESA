// This literal is unreachable from the HTTPS-only TOML registry.
// Only the loopback ManaTTS benchmark constructs a channel with this path.
pub const RECORDING: &str = "/mana/index.m3u8";

pub const FILM: &str = "/demo/film/index.m3u8";

pub const LOCAL_TV: &str = "/tv/index.m3u8";

pub(crate) fn local_tv(media: &str) -> bool {
    media == LOCAL_TV
        || media
            .strip_prefix("/live-tv/")
            .and_then(|s| s.strip_suffix("/index.m3u8"))
            .is_some_and(|id| {
                !id.is_empty()
                    && id
                        .bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
            })
}

pub const DEMO_CHANNELS: [(&str, &str, &str); 2] = [
    (
        "demo-a",
        "آزمایش الف · بازپخش مانا",
        "/demo/demo-a/index.m3u8",
    ),
    (
        "demo-b",
        "آزمایش ب · بازپخش مانا",
        "/demo/demo-b/index.m3u8",
    ),
];
pub fn args<'a>(media: &'a str, local_playlist: Option<&'a str>) -> Option<Vec<&'a str>> {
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
    } else if media == FILM {
        args.push("file");
        "target/product/daniel/index.m3u8"
    } else if local_tv(media) {
        args.push("file");
        local_playlist?
    } else if media == DEMO_CHANNELS[0].2 {
        args.push("file");
        "target/phase4/media/demo-a/index.m3u8"
    } else if media == DEMO_CHANNELS[1].2 {
        args.push("file");
        "target/phase4/media/demo-b/index.m3u8"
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
    if local_tv(media) {
        // Six two-second segments. Read the overlap immediately and then
        // continue at the same four-second distance from the live edge.
        args.extend([
            "-live_start_index",
            "-6",
            "-re",
            "-readrate_initial_burst",
            "8",
        ]);
    } else {
        args.extend(["-live_start_index", "-2", "-re"]);
    }
    args.extend([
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
    Some(args)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn recording_is_exact_and_file_only() {
        let a = args(RECORDING, None).unwrap();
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
            let a = args(other, None).unwrap();
            assert!(
                a.windows(2)
                    .any(|v| v == ["-protocol_whitelist", "https,tls,tcp,crypto"])
            );
            assert!(a.windows(2).any(|v| v == ["-tls_verify", "1"]));
            assert!(a.windows(2).any(|v| v == ["-i", other]));
        }
    }

    #[test]
    fn local_tv_uses_only_the_supplied_file() {
        assert!(args(LOCAL_TV, None).is_none());
        let path = "/trusted input/index.m3u8";
        let args = args(LOCAL_TV, Some(path)).unwrap();
        assert!(
            args.windows(2)
                .any(|v| v == ["-protocol_whitelist", "file"])
        );
        assert!(args.windows(2).any(|v| v == ["-i", path]));
    }
}
