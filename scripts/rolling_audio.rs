#[path = "../src/pipeline/input.rs"]
mod input;
fn main() {
    let mut cmd = std::process::Command::new("ffmpeg");
    let mut args = input::args(input::RECORDING);
    let out = args.pop().unwrap();
    let status = cmd
        .args(args)
        .args(["-frames:a", "380", out])
        .status()
        .unwrap();
    assert!(status.success());
}
