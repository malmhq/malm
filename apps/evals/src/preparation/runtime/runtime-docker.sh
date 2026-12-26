#!/usr/bin/env bash
# Docker for an eval with environment.docker: built into the provider's template, so no
# trial installs it. Runs on E2B (Debian 12) and SlashInfra (Debian 13). Malm's pins are
# installed even when the machine already ships Docker, as in runtime-base.sh.
set -euo pipefail

DOCKER_VERSION=29.10.2
CONTAINERD_VERSION=2.4.3
COMPOSE_VERSION=5.8.1
# Docker's apt signing key, from https://download.docker.com/linux/debian/gpg.
DOCKER_GPG_SHA256=1500c1f56fa9e26b9b8f42452a553675796ade0807cdce11975eb98170b3a570

export DEBIAN_FRONTEND=noninteractive
install -m 0755 -d /etc/apt/keyrings
curl -fsSL --retry 3 https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
echo "$DOCKER_GPG_SHA256  /etc/apt/keyrings/docker.asc" | sha256sum -c -
. /etc/os-release
suffix="-1~debian.$VERSION_ID~$VERSION_CODENAME"
# A base that ships Docker may already list this repository with another key path.
rm -f /etc/apt/sources.list.d/docker.list /etc/apt/sources.list.d/docker.sources
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian $VERSION_CODENAME stable" \
  >/etc/apt/sources.list.d/docker.list
apt-get update
apt-get install -y --no-install-recommends --allow-downgrades \
  "docker-ce=5:$DOCKER_VERSION$suffix" "docker-ce-cli=5:$DOCKER_VERSION$suffix" \
  "containerd.io=$CONTAINERD_VERSION$suffix" "docker-compose-plugin=$COMPOSE_VERSION$suffix"
rm -rf /var/lib/apt/lists/*

# Fail the build here, not in a trial, if a pin did not win over a preinstalled version.
docker --version | grep -F "version $DOCKER_VERSION,"
docker compose version | grep -F "v$COMPOSE_VERSION"
