export type Cue = {
  event_id: string; version: number; channel_id: string; language?: string; segment_id: number; epoch: number
  is_final: boolean; text: string; start_ms: number; end_ms: number; sequence: number
  replay?: boolean; arrival: number
}

// One instance per channel selection. A recognizer restart can reset wire
// sequence and segment numbers while the viewer is still 30 seconds behind.
export class CaptionQueue {
  items: Cue[] = []
  private session = ''
  private lastSeq = 0
  private lastEpoch = 0
  private retainedUntil = -Infinity

  accept(c: Cue, delayed: boolean): 'reset' | 'update' | 'ignore' {
    const session = c.event_id.slice(0,c.event_id.lastIndexOf('-'))
    if (session === this.session && (c.epoch < this.lastEpoch || c.sequence <= this.lastSeq)) {
      return 'ignore'
    }
    let reset = false
    if (session !== this.session || c.epoch !== this.lastEpoch) {
      this.items = this.items.filter(old => old.is_final)
      const end = this.items.at(-1)?.end_ms
      // Only carry finals across a short overlap on the same media clock.
      if (!delayed || (end !== undefined && (c.start_ms < end-15000 || c.start_ms > end+90000))) {
        this.items = []
        reset = true
      }
      this.retainedUntil = this.items.at(-1)?.end_ms ?? -Infinity
      this.session = session
      this.lastEpoch = c.epoch
    }
    this.lastSeq = c.sequence
    // At most one draft is open. Segment IDs can be reused after a restart.
    if (this.items.at(-1)?.is_final === false) this.items.pop()
    // A replayed phrase can end a fraction later after re-decoding. Do not
    // replace an already queued final with essentially the same interval.
    const overlap = this.retainedUntil - c.start_ms
    const repeated = c.end_ms <= this.retainedUntil ||
      (overlap > (c.end_ms-c.start_ms)/2 && c.end_ms-this.retainedUntil <= 350)
    if (c.text && !repeated) this.items.push(c)
    if (this.items.length > (delayed ? 128 : 33)) this.items.shift()
    return reset ? 'reset' : 'update'
  }
}
