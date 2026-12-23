#!/bin/zsh
set -eu
umask 077
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "${0:A:h}/../.."
export T3CODE_HOME="${T3CODE_HOME:-$PWD/../work/private-host}"
echo "Scan only on your own device connected to Tailscale. This grants control of the coding host."
node apps/server/src/bin.ts pair --label "Relay device" --ttl 5m
echo "Use a fresh code for each device. Close this window after pairing."
