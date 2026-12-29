type TimedText = {
  start_ms: number
  end_ms: number
  arrival: number
  is_final: boolean
  replay?: boolean
  text: string
}

const wrapMs = 2 ** 33 / 90

// Offset is absent on native HLS when the player cannot expose its media origin.
export function ageMs(cue: TimedText, playerMs: number, offset: number | undefined,
                      arrivalNow: number, delay: number): number {
  if (offset === undefined) return arrivalNow - cue.arrival - Math.max(0, delay)
  const delta = playerMs + offset - cue.start_ms - delay
  return delta - Math.round(delta / wrapMs) * wrapMs
}

// A word boundary can be estimated slightly early. Let the previous phrase
// finish, using existing silence first and limiting the cost to short cues.
export function handoffMs(cues: TimedText[], i: number): number {
  const cue = cues[i], previous = cues[i-1]
  if (!previous?.is_final || !cue.is_final) return 0
  return Math.max(0, Math.min(350, previous.end_ms + 350 - cue.start_ms,
    (cue.end_ms - cue.start_ms) / 2))
}

export function visibleText(cues: TimedText[], playerMs: number, offset: number | undefined,
                            now: number, delay: number, finalOnly: boolean): string {
  for (let i = cues.length - 1; i >= 0; i--) {
    const cue = cues[i]
    if (offset === undefined && cue.replay) continue
    if (finalOnly && !cue.is_final) continue
    const age = ageMs(cue, playerMs, offset, now, delay)
    const duration = offset === undefined ? 4400 : Math.max(1800, cue.end_ms - cue.start_ms + 1200)
    if (age < (offset === undefined ? 0 : handoffMs(cues,i))) continue
    if (age >= duration) return ''
    return cue.is_final ? cue.text : cue.text.split(' ').slice(-14).join(' ')
  }
  return ''
}


// Arrival time tracks the server, which can be a full playlist ahead of the viewer.
export function waitingForClock(bufferSeconds: number, offset: number | undefined): boolean {
  return bufferSeconds > 0 && offset === undefined
}

export function canAnnounce(cue: TimedText, offset: number | undefined): boolean {
  return cue.is_final && (offset !== undefined || !cue.replay)
}
