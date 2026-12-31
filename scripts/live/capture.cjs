// Executed in the publisher page by Playwright. Keep the function self-contained.
function startCapture() {
  const video = document.querySelector('video')
  if (!video || video.mediaKeys || video.paused || !video.videoWidth) throw Error()
  video.muted = false
  video.volume = 1
  const recorder = new MediaRecorder(video.captureStream(), {
    mimeType:'video/webm;codecs=vp8,opus', videoBitsPerSecond:1800000
  })
  if (!recorder.stream.getAudioTracks().length || !recorder.stream.getVideoTracks().length) throw Error()
  let queue = Promise.resolve(), pending = 0, failed = false
  const fail = () => {
    if (failed) return
    failed = true
    void window.captureFailed().catch(()=>{})
    if (recorder.state !== 'inactive') recorder.stop()
  }
  // A stopped recorder otherwise leaves the encoder waiting on stdin while
  // the source video continues playing. Notify the owner so it can recover.
  recorder.onstop = fail
  recorder.onerror = fail
  recorder.ondataavailable = e => {
    if (failed) return
    if (++pending > 8) { fail(); return }
    queue = queue.then(async () => {
      const bytes = new Uint8Array(await e.data.arrayBuffer())
      let encoded = ''
      for (let i=0; i<bytes.length; i+=16384)
        encoded += String.fromCharCode(...bytes.subarray(i,i+16384))
      await window.sendLive(btoa(encoded))
    }).catch(fail).finally(()=>{ pending-- })
  }
  recorder.start(500)
}

module.exports = {startCapture}
