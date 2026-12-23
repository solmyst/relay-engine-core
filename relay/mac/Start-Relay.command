#!/bin/zsh
set -eu
umask 077
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "${0:A:h}/../.."
export T3CODE_HOME="${T3CODE_HOME:-$PWD/../work/private-host}"
ip=$(tailscale ip -4 | head -1)
[[ "$ip" == 100.* ]] || { echo "Connect Tailscale first."; exit 1; }
if curl --noproxy '*' --max-time 3 -fsS "http://$ip:43873/" >/dev/null 2>&1; then
  echo "Port 43873 already responds. Use Pair-Relay.command to connect to your running Relay host."
  exit 0
fi
echo "Keep this window open. Run Pair-Relay.command to add a device."
exec node apps/server/src/bin.ts --host "$ip" --port 43873 --no-browser
