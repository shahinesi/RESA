use super::{pipeline::*, registry::*, subtitle::*};
use proptest::prelude::*;
#[test]
fn persian() {
    assert_eq!(normalize("  علي   مي‌گويد  ،\n سلام ! "), "علی می‌گوید، سلام!");
    assert_eq!(normalize("كتاب‌ها ۱۲.۵"), "کتاب‌ها ۱۲.۵");
}
proptest! {
 #[test] fn stable(s in ".{0,150}") {let t=normalize(&s);prop_assert_eq!(normalize(&t),t);}
}
#[test]
fn revisions() {
    let f = Feed::new("a");
    f.publish(1, Piece::new("یک", 100, 300, false));
    f.publish(1, Piece::new("یک دو", 100, 500, false));
    assert_eq!(f.snapshot().len(), 1);
    f.publish(1, Piece::new("یک دو", 100, 500, true));
    f.publish(1, Piece::new("یک دو", 100, 500, true));
    f.publish(1, Piece::new("تکرار", 50, 60, true));
    f.publish(1, Piece::new("یک دو", 600, 900, true));
    let s = f.snapshot();
    assert_eq!(s.len(), 2);
    assert_eq!((s[0].sequence, s[0].segment_id, s[1].sequence), (3, 1, 4));
    assert!(s[0].end_ms <= s[1].start_ms);
    assert!(vtt(&s).contains("00:00:00.100 --> 00:00:00.500"));
}
#[test]
fn lag_is_bounded() {
    let f = Feed::new("a");
    let (_, mut rx) = f.subscribe();
    for i in 0..200 {
        f.publish(1, Piece::new("الف", i * 10, i * 10 + 5, true));
    }
    assert!(matches!(
        rx.try_recv(),
        Err(tokio::sync::broadcast::error::TryRecvError::Lagged(_))
    ));
    assert_eq!(f.snapshot().len(), 32);
}
#[test]
fn registry_and_lifecycle() {
    let raw = include_str!("../configs/channels.example.toml");
    assert!(parse(&format!("{raw}\n{raw}")).is_err());
    assert!(parse(&raw.replace("false", "true")).is_err());
    let r = parse(raw).unwrap();
    assert!(!r["tv1"].claim());
    let mut spec = r["tv1"].spec.clone();
    spec.enabled = true;
    let worker = Channel::new(spec);
    assert!(worker.claim());
    assert!(!worker.claim());
    assert!(backoff(2, 0) > backoff(1, 0));
    assert!(backoff(100, 999) <= std::time::Duration::from_secs(31));
}
#[test]
fn pts_parser() {
    assert_eq!(
        frame_pts("[Parsed_ashowinfo_3 @ a] n:2 pts:3200 pts_time:0.2 nb_samples:1600"),
        Some(3200)
    );
    assert_eq!(frame_pts("pts:123"), None);
}

#[test]
fn epoch_isolation_and_clear() {
    let feed = Feed::new("news");
    feed.publish(1, Piece::new("قبل", 400, 600, true));
    feed.publish(2, Piece::new("امروز", 0, 200, false));
    feed.publish(1, Piece::new("قدیمی", 700, 800, true));
    assert_eq!(feed.snapshot().len(), 1);
    feed.publish(2, Piece::new("", 0, 0, false));
    assert!(feed.snapshot().is_empty());
}
#[tokio::test]
async fn cancelled_worker_stops_before_loading() {
    let registry = parse(include_str!("../configs/channels.example.toml")).unwrap();
    let mut spec = registry["tv1"].spec.clone();
    spec.enabled = true;
    let channel = std::sync::Arc::new(Channel::new(spec));
    let stop = tokio_util::sync::CancellationToken::new();
    stop.cancel();
    supervise(channel.clone(), std::path::PathBuf::new(), stop, None).await;
    assert_eq!(channel.metrics().phase, "stopped");
}

#[test]
fn catalog_overlay_and_worker_limit() {
    use crate::registry::{admit, with_overrides};
    let catalog = parse(include_str!("../configs/catalog.toml")).unwrap();
    assert!(
        catalog
            .values()
            .all(|ch| !ch.spec.enabled && ch.spec.source.is_some())
    );
    let file = |id: &str| {
        format!(
            r#"
[[channels]]
id = "{id}"
name = "شبکه"
category = "عمومی"
reference = "https://example.org/live"
protocol = "hls"
enabled = true
availability = "verified"
authorization = "verified"
compatibility = "verified"
playback = "https://example.org/live.m3u8"
evidence = "review-123"
"#
        )
    };
    let config = format!("{}{}", file("tv1"), file("tv3"));
    let channels = with_overrides(catalog, parse(&config).unwrap());
    assert_eq!(channels.len(), 68);
    assert!(channels["tv1"].spec.source.is_some());
    let admitted = admit(&channels, 1);
    assert_eq!(admitted.len(), 1);
    assert_eq!(admitted[0].spec.id, "tv1");
    assert_eq!(channels["tv3"].metrics().phase, "capacity");
    assert!(admitted[0].claim());
    assert!(!admitted[0].claim());
    assert!(parse(&config.replace("live.m3u8", "live.m3u8?token=redacted")).is_err());
}

#[test]
fn config_errors_do_not_echo_operator_input() {
    let err = parse("password = 'private_value'").err().unwrap();
    assert!(!format!("{err:?}").contains("private_value"));
}

#[test]
fn official_pages_are_unique_and_not_playback_grants() {
    let list = parse(include_str!("../configs/catalog.toml")).unwrap();
    let mut pages = std::collections::HashSet::new();
    for station in list.values() {
        let spec = &station.spec;
        assert!(pages.insert(&spec.reference));
        let expected = match spec.id.as_str() {
            "tv1" => Some("https://www.tv1.ir/live"),
            "tv2" => Some("https://www.tv2.ir/live"),
            "ifilm-fa" => Some("https://fa.ifilmtv.ir/Home/Live"),
            _ => None,
        };
        if let Some(page) = expected {
            assert_eq!(spec.reference, page);
        } else {
            assert!(spec.reference.starts_with("https://sepehrtv.ir/live/"));
        }
        assert!(spec.playback.is_none() && !spec.enabled);
        assert!(spec.authorization == crate::registry::Status::RequiresAuthorization);
    }
}

#[test]
fn language_routing_is_explicit_and_preserves_persian_defaults() {
    use crate::asr::Language::*;
    let raw = include_str!("../configs/catalog.toml");
    let channels = crate::live::catalog(parse(raw).unwrap());
    for (id, ch) in channels.iter() {
        let expected = match id.as_str() {
            "presstv" | "ifilmen" => En,
            "alalam" | "alalam-syria" | "alkosar" | "ifilmarabic" => Ar,
            "hispan" => Es,
            _ => Fa,
        };
        assert_eq!(ch.language(), expected, "{id}");
        assert_eq!(serde_json::to_value(expected).unwrap(), expected.code());
    }
    assert_eq!(Ar.model_file(), "ar.tzf");
    assert_eq!(Es.model_file(), En.model_file());
    assert_eq!(Fa.model_file(), "fa.tzf");
    assert!(parse(&raw.replacen("language = \"en\"", "language = \"../file\"", 1)).is_err());
}

#[test]
fn native_script_and_language_survive_final_and_replay() {
    use crate::asr::Language::*;
    for (language, text, expected) in [
        (Fa, "علي و كتاب", "علی و کتاب"),
        (Ar, "علي و كتاب", "علي و كتاب"),
        (En, "It's live !", "It's live!"),
        (Es, "¿ Cómo está ?", "¿Cómo está?"),
    ] {
        let feed = Feed::new("test");
        feed.publish(1, Piece::for_language(language, text, 0, 1000, true));
        let (snapshot, _) = feed.subscribe();
        let event = &snapshot[0];
        let wire: serde_json::Value = serde_json::from_str(&event.wire).unwrap();
        assert_eq!(wire["text"], expected);
        assert_eq!(wire["language"], language.code());
        assert_eq!(wire, serde_json::to_value(event).unwrap());
    }
}
