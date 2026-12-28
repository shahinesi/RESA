"""Check event integrity and project delayed playback from a paced local recording."""
import argparse
import json
import re
import statistics
from pathlib import Path


def analyze(folder):
    events = []
    ids = set()
    last = {}
    seq = 0
    finalized = set()
    with (folder/'events.tsv').open() as stream:
        for line in stream:
            time, body = line.rstrip().split('\t', 1)
            cue = json.loads(body)
            key = (cue['epoch'], cue['segment_id'])
            if cue['sequence'] != seq+1 or cue['event_id'] in ids or key in finalized:
                raise ValueError(f"invalid revision at {time} ms")
            seq += 1
            ids.add(cue['event_id'])
            if cue['is_final']:
                if cue['start_ms'] < last.get(cue['epoch'], 0) or cue['end_ms'] <= cue['start_ms']:
                    raise ValueError(f"unordered timestamps at {time} ms")
                last[cue['epoch']] = cue['end_ms']
                finalized.add(key)
            events.append((int(time), cue))
    raw = (folder/'worker.log').read_text()
    result = {k:float(v) for k,v in re.findall(r'(\w+)=(?:Some\()?([0-9.]+)', raw)}
    result.update(events=len(events), unique_finals=len(finalized), epochs=len(last))
    if not events or len(finalized) != result.get('finals'):
        raise ValueError("incomplete capture")
    for final in [False, True]:
        lags = sorted(t-c['end_ms'] for t,c in events if c['is_final']==final and c['text'])
        if lags:
            result['final_lag' if final else 'partial_lag'] = {
                'median_ms':statistics.median(lags), 'p95_ms':lags[(len(lags)*95-1)//100]}
    # Evaluate an ideal local player with the same 33-event client retention as the app.
    # A real client also has WebSocket, scheduling, rendition and live-edge offsets.
    for delay in (0, 5, 10, 15, 20, 30, 60, 120):
        ready = 0
        cursor = 0
        saved = []
        epoch = None
        for _, cue in events:
            if not cue['is_final']:
                continue
            deadline = cue['start_ms'] + delay*1000
            while cursor < len(events) and events[cursor][0] <= deadline:
                event = events[cursor][1]
                if event['epoch'] != epoch:
                    saved.clear()
                    epoch = event['epoch']
                saved = [c for c in saved if c['segment_id'] != event['segment_id']]
                if event['text']:
                    saved.append(event)
                saved = saved[-33:]
                cursor += 1
            ready += int(cue in saved)
        result[f'ready_at_{delay}s'] = ready
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('folder', type=Path)
    print(json.dumps(analyze(parser.parse_args().folder), indent=2))
