# syntax=mirror.gcr.io/docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
FROM mirror.gcr.io/library/node:22.23.5-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS node
FROM mirror.gcr.io/library/python:3.12.16-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64

COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
ENV MALM_HOME=/opt/malm HOME=/tmp PYTHONDONTWRITEBYTECODE=1
WORKDIR /opt/malm/eval
RUN apt-get update && apt-get install -y --no-install-recommends tini=0.19.0-1+b3 \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN node /usr/local/lib/node_modules/npm/bin/npm-cli.js ci --omit=dev --ignore-scripts --no-audit --no-fund \
    && rm -rf /tmp/.npm /usr/local/lib/node_modules/npm \
    && python -m venv /opt/malm/runtime/harbor-0.22.0/.venv \
    && /opt/malm/runtime/harbor-0.22.0/.venv/bin/pip install --no-cache-dir harbor==0.22.0 e2b==2.67.1 dockerfile-parse==2.0.1 \
    && /opt/malm/runtime/harbor-0.22.0/.venv/bin/pip install --no-cache-dir 'harbor[daytona,modal,runloop,vercel,novita,blaxel,beam,islo,tensorlake,cwsandbox,wandb,langsmith,hf-sandbox,opensandbox]==0.22.0' \
    && find /opt/malm/runtime/harbor-0.22.0/.venv -type f -name '.env*' -delete

ARG MALM_EVAL_RELEASE_SHA256
LABEL org.malm.eval.release="${MALM_EVAL_RELEASE_SHA256}"
COPY build-manifest.json build-manifest.sha256 ./
COPY dist/ dist/
RUN python - <<'PY'
import hashlib
import json
import os
from pathlib import Path

manifest = Path("build-manifest.json").read_bytes()
assert hashlib.sha256(manifest).hexdigest() == os.environ["MALM_EVAL_RELEASE_SHA256"]
for name, expected in json.loads(manifest)["files"].items():
    path = Path(name)
    assert not path.is_absolute() and ".." not in path.parts and not path.is_symlink()
    assert path.stat().st_size == expected["bytes"]
    with path.open("rb") as body:
        assert hashlib.file_digest(body, "sha256").hexdigest() == expected["sha256"]
PY

RUN chmod -R a+rX,a-w dist build-manifest.json build-manifest.sha256 package.json package-lock.json

USER 2000:2000
RUN node --input-type=module - <<'JS'
import { readFile } from 'node:fs/promises';
const manifest = JSON.parse(await readFile('build-manifest.json', 'utf8'));
for (const path of Object.keys(manifest.files)) {
  await readFile(path);
}
JS
CMD ["/usr/bin/tini", "-g", "--", "/usr/bin/sleep", "infinity"]
