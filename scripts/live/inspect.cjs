const { spawnSync } = require('node:child_process')

// Inspect only the responses the publisher's own browser session consumed.
// Never copy a signed URI, cookies, or API response into a report or child argv.
function probe(bytes) {
  const options = { input: bytes, timeout: 8000, maxBuffer: 1024 * 1024 }
  const input = ['-v', 'error', '-protocol_whitelist', 'pipe', '-f', 'mpegts', '-i', 'pipe:0']
  const result = spawnSync('ffprobe', [...input, '-show_entries',
    'stream=codec_type,codec_name,width,height,sample_rate,channels', '-of', 'json'], options)
  if (result.status !== 0) return { probe: false }
  const { streams } = JSON.parse(result.stdout)
  const decode = spawnSync('ffmpeg', ['-nostdin', ...input, '-map', '0:v:0', '-t', '1',
    '-f', 'null', '-', '-map', '0:a:0', '-t', '1', '-ar', '16000', '-ac', '1',
    '-f', 'f32le', 'pipe:1'], options)
  return { streams, probe: true, ffmpeg: decode.status === 0, pcmBytes: decode.stdout?.length || 0 }
}

function inspectManifest(text) {
  const lines = text.trim().split(/\r?\n/)
  if (lines[0] !== '#EXTM3U') return { invalid: true }
  if (lines.some(l => /^#EXT-X-(?:SESSION-)?KEY:/.test(l) && !l.includes('METHOD=NONE'))) return { encrypted: true }
  if (lines.includes('#EXT-X-ENDLIST') || lines.includes('#EXT-X-PLAYLIST-TYPE:VOD')) return { ended: true }
  const uris = lines.filter(l => l && !l.startsWith('#'))
  const variants = lines.filter(l => l.startsWith('#EXT-X-STREAM-INF:')).length
  if (variants && variants === uris.length) return { variants }
  const times = lines.filter(l => l.startsWith('#EXTINF:')).map(l => parseFloat(l.slice(8)))
  const seq = lines.find(l => l.startsWith('#EXT-X-MEDIA-SEQUENCE:'))
  const sequence = Number(seq?.split(':')[1])
  if (!Number.isSafeInteger(sequence) || !times.length || times.length !== uris.length ||
      !times.every(t => Number.isFinite(t) && t > 0)) return { invalid: true }
  return { sequence, seconds: times.reduce((a,b) => a+b, 0), segments: times.length }
}

function observe(page, evidence, sample = false) {
  const first = new Map()
  let checking = false
  page.on('response', async response => {
    try {
      const url = new URL(response.url())
      const type = (response.headers()['content-type'] || '').split(';')[0]
      const status = response.status()
      if (url.hostname === 'sepehrapi.sepehrtv.ir' && url.pathname === '/v4/channels/get')
        evidence.channelApi = status
      if (/mpegurl|\.m3u8|\.mpd|dash\+xml/i.test(type + url.pathname)) {
        if ([401,403,451].includes(status)) evidence.restricted = status
        if (status >= 300 && status < 400) { evidence.redirect = status; return }
        evidence.manifest = status
        evidence.mime = type
        evidence.cdn = url.hostname
        evidence.parameters = Boolean(url.search)
        evidence.referer = Boolean(response.request().headers().referer)
        if (!response.ok()) return
        const body = await response.text()
        if (body.length > 1024 * 1024) return
        if (/\.mpd|dash\+xml/i.test(type + url.pathname)) {
          evidence.dash = /<MPD\b[^>]*type=["']dynamic["']/.test(body)
          if (/<ContentProtection\b/.test(body)) evidence.encrypted = true
          return
        }
        const parsed = inspectManifest(body)
        Object.assign(evidence, parsed)
        if (parsed.sequence !== undefined) {
          const key = url.pathname
          if (url.pathname.includes("/azarbayjansd/")) evidence.westAzerbaijanTV = true
          if (!first.has(key)) first.set(key, parsed.sequence)
          if (parsed.sequence > first.get(key)) {
            first.set(key, parsed.sequence)
            evidence.advanced = true
            evidence.lastAdvance = Date.now()
          }
        }
      } else if (sample && !checking && !evidence.probe && !evidence.encrypted &&
          status === 200 && (/video\/mp2t/i.test(type) || /\.ts$/i.test(url.pathname))) {
        checking = true
        try {
          const bytes = await response.body()
          if (bytes.length <= 16 * 1024 * 1024 && bytes[0] === 0x47)
            Object.assign(evidence, probe(bytes))
        } finally { checking = false }
      }
    } catch { /* Response discarded on navigation or page close. */ }
  })
}
module.exports = { observe, inspectManifest }
