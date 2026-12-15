#!/usr/bin/env bash
# Installs the reviewer runtime on Debian 12 or 13, as root: Node, the Python
# adapter environment and one agent CLI. Downloads honor HTTPS_PROXY.
# Usage: review-install.sh <claude|codex|opencode> '<npm install args>' '<after-install commands>'
set -euo pipefail

kind=$1
npm_args=$2
after=${3:-}
node_version=22.23.5

if [ -n "${HTTPS_PROXY:-}" ]; then export https_proxy=$HTTPS_PROXY; fi
if [ -n "${HTTP_PROXY:-}" ]; then export http_proxy=$HTTP_PROXY; fi
export DEBIAN_FRONTEND=noninteractive

case "$(uname -m)" in
  x86_64)
    node_arch=x64
    node_sha256=cdeb8670a0c81f51b4dc4ac61919f9b1ad917b304bf8221eb939570663d240f8
    ;;
  aarch64)
    node_arch=arm64
    node_sha256=2babb9eb5264860d540849f4b064a6fbdebcdc323657d9d382ce23d313fd5e09
    ;;
  *) echo "Unsupported architecture: $(uname -m)" >&2; exit 1 ;;
esac

apt-get update
apt-get install -y --no-install-recommends ca-certificates curl git ripgrep xz-utils python3 python3-venv
rm -rf /var/lib/apt/lists/*

tarball=$(mktemp)
curl -fsSL -o "$tarball" "https://nodejs.org/dist/v${node_version}/node-v${node_version}-linux-${node_arch}.tar.xz"
echo "${node_sha256}  ${tarball}" | sha256sum -c -
tar -xJf "$tarball" -C /usr/local --strip-components=1 --exclude='*.md' --exclude=LICENSE
rm -f "$tarball"

# E2B's base image already owns uid and gid 1000, so malm takes the next free ids.
id malm >/dev/null 2>&1 || useradd --create-home --shell /bin/bash malm

python3 -m venv /opt/malm/venv
/opt/malm/venv/bin/pip install --no-cache-dir harbor-rewardkit==0.2.3

prefix=/opt/malm/agents/$kind
# shellcheck disable=SC2086 # npm_args is a flag list
npm install --global --prefix "$prefix" $npm_args
rm -rf /root/.npm
if [ -n "$after" ]; then (cd "$prefix" && bash -c "$after"); fi
ln -sf "$prefix/bin/$kind" "/usr/local/bin/$kind"
"/usr/local/bin/$kind" --version

# The build context's files arrive private to root; the reviewer runs as malm.
chmod -R a+rX /opt/malm
mkdir -p /review/home /review/logs /workspace
chown -R malm:malm /review /workspace
