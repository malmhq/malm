# The build toolchains a source install runs inside the sandbox. They stay in the
# one shared runtime image so no evaluation builds an image of its own. Both are
# pinned to their multi-arch manifest lists.
FROM mirror.gcr.io/library/golang:1.27-bookworm@sha256:d4287285014a0f2664e06158c254c19ac707abbdc2120e66cf6a5b6b6d29ed8f AS go
FROM mirror.gcr.io/library/rust:1.85.1-bookworm@sha256:e51d0265072d2d9d5d320f6a44dde6b9ef13653b035098febd68cce8fa7c0bc4 AS rust

# The base every agent and reviewer runtime image starts from, so they share its layers.
FROM mirror.gcr.io/library/node:22.23.5-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS runtime-base

# build-essential and pkg-config are what a Rust crate or a native npm module
# needs to compile in the trial sandbox; Debian slim carries neither.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git ripgrep tini=0.19.0-1+b3 python3 python3-venv python3-pip build-essential pkg-config \
    && rm -rf /var/lib/apt/lists/* \
    && test "$(id -u node):$(id -g node)" = "1000:1000" \
    && usermod --login malm --home /home/malm --move-home node \
    && groupmod --new-name malm node \
    && mkdir -p /workspace/outputs \
    && chown -R malm:malm /workspace \
    && mkdir -p /logs/agent \
    && chown malm:malm /logs/agent

COPY --from=go /usr/local/go /usr/local/go
COPY --from=rust /usr/local/rustup /usr/local/rustup
COPY --from=rust /usr/local/cargo /usr/local/cargo
ENV PATH="/usr/local/go/bin:/usr/local/cargo/bin:${PATH}" \
    GOROOT=/usr/local/go \
    GOPATH=/opt/malm/go \
    RUSTUP_HOME=/usr/local/rustup \
    CARGO_HOME=/usr/local/cargo \
    GOTOOLCHAIN=local \
    CGO_ENABLED=0
