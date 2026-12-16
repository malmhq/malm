#!/usr/bin/env bash
# Installs the reviewer's own runtime on Debian 12 or 13, as root: Node when the
# base has none, a pinned Python with the adapter's library, the malm user and the opencode
# submission tools. The agent CLI is installed by its own install script.
# Usage: review-install.sh [opencode-ai@<version>]
set -euo pipefail

package=${1:-}
node_version=22.23.5
python_version=3.12.16
python_release=20261211

if [ -n "${HTTPS_PROXY:-}" ]; then export https_proxy=$HTTPS_PROXY; fi
if [ -n "${HTTP_PROXY:-}" ]; then export http_proxy=$HTTP_PROXY; fi
export DEBIAN_FRONTEND=noninteractive

case "$(uname -m)" in
  x86_64)
    node_arch=x64
    node_sha256=cdeb8670a0c81f51b4dc4ac61919f9b1ad917b304bf8221eb939570663d240f8
    python_arch=x86_64
    python_sha256=cd332a11067f6b347839bc5f88a350b0bc00437a1e1db7629d66e03a7d4fba56
    ;;
  aarch64 | arm64)
    node_arch=arm64
    node_sha256=2babb9eb5264860d540849f4b064a6fbdebcdc323657d9d382ce23d313fd5e09
    python_arch=aarch64
    python_sha256=f6ef16a71467610f47734e0621aaf4e7d3ea14e8000ca62999e43a02e25065a0
    ;;
  *) echo "Unsupported architecture: $(uname -m)" >&2; exit 1 ;;
esac

apt-get update
apt-get install -y --no-install-recommends ca-certificates curl git ripgrep xz-utils
rm -rf /var/lib/apt/lists/*

# Fetch a checksummed archive and unpack it: <url> <sha256> <tar flags...>
unpack() {
  local archive
  archive=$(mktemp)
  curl -fsSL -o "$archive" "$1"
  echo "$2  $archive" | sha256sum -c -
  tar -xf "$archive" "${@:3}"
  rm -f "$archive"
}

if ! command -v node >/dev/null; then
  unpack "https://nodejs.org/dist/v${node_version}/node-v${node_version}-linux-${node_arch}.tar.xz" "$node_sha256" \
    -C /usr/local --strip-components=1 --exclude='*.md' --exclude=LICENSE
fi

# The adapter's library needs Python 3.12 or newer, which Debian 12 lacks.
mkdir -p /opt/malm
unpack "https://github.com/astral-sh/python-build-standalone/releases/download/${python_release}/cpython-${python_version}+${python_release}-${python_arch}-unknown-linux-gnu-install_only_stripped.tar.gz" "$python_sha256" \
  -C /opt/malm
ln -sf /opt/malm/python/bin/python3 /usr/local/bin/python
ln -sf /opt/malm/python/bin/python3 /usr/local/bin/python3

# E2B's base image already owns uid and gid 1000, so malm takes the next free ids.
id malm >/dev/null 2>&1 || useradd --create-home --shell /bin/bash malm

python -m pip install --no-cache-dir harbor-rewardkit==0.2.3

# An opencode reviewer resolves its submission tool from a preinstalled, locked tree.
case "$package" in
  opencode-ai@*)
    mkdir -p /opt/malm/reviewer-tools
    printf '%s\n' \
      '{"private":true,' \
      "\"dependencies\":{\"zod\":\"4.6.7\",\"@opencode-ai/plugin\":\"${package#*@}\"}," \
      '"overrides":{"@opencode-ai/plugin":{"zod":"$zod"}}}' \
      > /opt/malm/reviewer-tools/package.json
    (cd /opt/malm/reviewer-tools && npm install --no-audit --no-fund)
    rm -rf /root/.npm
    ;;
esac

mkdir -p /review/home /review/logs /workspace
chown -R malm:malm /review /workspace
