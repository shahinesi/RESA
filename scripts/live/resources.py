"""One-viewer Mac samples. Pass the server PID and the isolated Chrome launcher PID."""
import json
import subprocess
import sys
import time
from urllib.request import urlopen

roots = list(map(int, sys.argv[1:3]))
for _ in range(int(sys.argv[3])):
    status = json.load(urlopen("http://127.0.0.1:8080/api/v1/channels/tv1/status", timeout=3))
    processes = {}
    for line in subprocess.check_output(["ps", "-A", "-o", "pid=,ppid=,%cpu=,rss=,comm="], text=True).splitlines():
        pid, parent, cpu, rss, exe = line.split(None, 4)
        processes[int(pid)] = int(parent), float(cpu), int(rss), exe

    def group(root, viewer=False):
        selected = {root}
        while True:
            children = {pid for pid, row in processes.items() if row[0] in selected}
            if children <= selected:
                break
            selected.update(children)
        if viewer:
            selected.discard(root)  # exclude the test harness
        rows = [processes[k] for k in selected if k in processes]
        return dict(n=len(rows), cpu=round(sum(r[1] for r in rows), 1),
                    rssMiB=round(sum(r[2] for r in rows)/1024, 1))

    print(json.dumps(dict(time=time.time(), server=group(roots[0]), viewer=group(roots[1],True),
                          live=status['state'], clients=status['clients'],
                          seconds=status['metrics']['buffer_seconds'], age=status['audio_age_ms'],
                          audio=status['metrics']['audio_ms'], rtf=status['rtf'])),flush=True)
    time.sleep(2)
