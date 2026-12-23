#!/bin/zsh
set -eu
umask 077
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "${0:A:h}/../.."
export T3CODE_HOME="${T3CODE_HOME:-$PWD/../work/private-host}"
exec node apps/server/src/orchestration-v2/relay/manage.mjs "$@"
