#!/usr/bin/env bash
# Docker for an eval with environment.docker: built into the provider's template, so no
# trial installs it. SlashInfra's base ships it already; E2B's Debian base does not.
set -euo pipefail

if ! docker compose version >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL --retry 3 https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
  . /etc/os-release
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian $VERSION_CODENAME stable" \
    >/etc/apt/sources.list.d/docker.list
  apt-get update
  # shortcut: unpinned, like the providers' own Docker; pin when a release breaks a trial.
  apt-get install -y --no-install-recommends docker-ce docker-ce-cli containerd.io docker-compose-plugin
  rm -rf /var/lib/apt/lists/*
fi
docker compose version
