#!/usr/bin/env bash
# The shared trial runtime: system packages, Node, Go, Rust and the `malm` user.
# Runs as root on Debian 12 (the local image) and Debian 13 (provider VMs). Malm's
# pins are installed even when the machine already ships other versions, and the
# standard proxy variables (HTTPS_PROXY) reach apt, curl and npm unchanged.
set -euo pipefail

NODE_VERSION=22.23.5
GO_VERSION=1.27.5
RUST_VERSION=1.85.1

case "$(uname -m)" in
  x86_64)
    node_arch=x64 node_sha=cdeb8670a0c81f51b4dc4ac61919f9b1ad917b304bf8221eb939570663d240f8
    go_arch=amd64 go_sha=174b28eaedab04ef98bf14ee72d24122d14f66fcde618c76028b61d9f88fff91
    rust_arch=x86_64 rust_sha=912c76f602f5f630138fca2388b2688c2c1aabcf823d71890b2b9155f743792e
    ;;
  aarch64 | arm64)
    node_arch=arm64 node_sha=2babb9eb5264860d540849f4b064a6fbdebcdc323657d9d382ce23d313fd5e09
    go_arch=arm64 go_sha=6646f0fca41f88090aef3ebbfc2b93a80b33c329f16f8a140302809eea0ebbdb
    rust_arch=aarch64 rust_sha=6945d648b19f62052ee619b05e79e8ab8a2e18b5d5310c6c0899d552669ee61b
    ;;
  *)
    echo "Unsupported architecture: $(uname -m)" >&2
    exit 1
    ;;
esac

export DEBIAN_FRONTEND=noninteractive
# build-essential and pkg-config are what a Rust crate or a native npm module
# needs to compile in the trial sandbox.
apt-get update
apt-get install -y --no-install-recommends ca-certificates curl xz-utils git ripgrep tini \
  python3 python3-venv python3-pip build-essential pkg-config
rm -rf /var/lib/apt/lists/*

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# Download, verify the sha256, extract into /usr/local.
install_tarball() { # url sha256 extract-arguments...
  local url="$1" sha="$2"
  shift 2
  curl -fsSL --retry 3 -o "$work/archive" "$url"
  echo "$sha  $work/archive" | sha256sum -c -
  tar -xf "$work/archive" "$@"
}

install_tarball "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-${node_arch}.tar.xz" \
  "$node_sha" -C /usr/local --strip-components=1 --no-same-owner
install_tarball "https://go.dev/dl/go${GO_VERSION}.linux-${go_arch}.tar.gz" \
  "$go_sha" -C /usr/local --no-same-owner --anchored --exclude=go/test --exclude=go/api --exclude=go/doc
mkdir "$work/rust"
install_tarball "https://static.rust-lang.org/dist/rust-${RUST_VERSION}-${rust_arch}-unknown-linux-gnu.tar.xz" \
  "$rust_sha" -C "$work/rust" --strip-components=1
"$work/rust/install.sh" --prefix=/usr/local \
  --without=rust-docs,rust-docs-json-preview,rust-analyzer-preview,rls-preview,llvm-tools-preview,llvm-bitcode-linker-preview \
  --disable-ldconfig

# Reuse uid 1000 when it is free; a VM image may already give it to another user.
if ! id malm >/dev/null 2>&1; then
  uid_option=(--uid 1000)
  ! getent passwd 1000 >/dev/null || uid_option=()
  useradd --create-home --shell /bin/bash "${uid_option[@]}" malm
fi
mkdir -p /workspace /logs/agent /opt/malm/go /opt/malm/cargo
chown -R malm:malm /workspace /logs/agent /opt/malm/go /opt/malm/cargo

# Fail the build here, not in a trial, if a pin did not win over a preinstalled version.
[ "$(/usr/local/bin/node --version)" = "v${NODE_VERSION}" ]
/usr/local/go/bin/go version | grep -Fq "go${GO_VERSION} "
/usr/local/bin/rustc --version | grep -Fq "rustc ${RUST_VERSION} "
