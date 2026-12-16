# The base every agent and reviewer runtime image starts from. Only COPY, RUN, ENV,
# WORKDIR and USER follow the base image: a provider replays them on its own machine
# and ignores FROM, so runtime-base.sh does the work on every platform.
FROM mirror.gcr.io/library/debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e AS runtime-base

COPY runtime-base.sh /tmp/malm/runtime-base.sh
RUN bash /tmp/malm/runtime-base.sh
ENV PATH="/usr/local/go/bin:${PATH}" \
    GOROOT=/usr/local/go \
    GOPATH=/opt/malm/go \
    CARGO_HOME=/opt/malm/cargo \
    GOTOOLCHAIN=local \
    CGO_ENABLED=0
