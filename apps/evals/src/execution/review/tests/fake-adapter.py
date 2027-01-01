"""Stands in for the reviewer: its prompt is a shell script, and the script's output is the result."""

import json
import subprocess
from pathlib import Path

request = json.loads(Path('/request/request.json').read_text())
done = subprocess.run(['bash', '-c', request['prompt']], stdin=subprocess.DEVNULL,
                      stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
print(json.dumps({'status': 'completed', 'output': done.stdout, 'usage': {}, 'logs': [], 'error': None}))
