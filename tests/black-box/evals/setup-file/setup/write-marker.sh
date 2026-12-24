#!/usr/bin/env bash
set -e
cat "$(dirname "$0")/../data/marker.txt" > /opt/malm-setup-marker
