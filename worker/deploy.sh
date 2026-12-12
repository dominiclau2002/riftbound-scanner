#!/usr/bin/env bash
# Deploys the relay Worker (spec 12: Telegram relay; spec 16: daily sync trigger) and sets its secrets from ../.env.
# Secret values go through stdin only; nothing is printed.
set -euo pipefail
cd "$(dirname "$0")"
W="npx -y wrangler@4"
ENV_FILE=../.env
get() { grep "^$1=" "$ENV_FILE" | head -1 | cut -d= -f2- | tr -d '"\r'; }
for k in WEBAPP_URL RELAY_SECRET GH_DISPATCH_TOKEN; do
  [ -n "$(get "$k")" ] || { echo "Missing $k in $ENV_FILE"; exit 2; }
done
$W whoami 2>/dev/null | grep -qi "associated with" || $W login
$W deploy
for k in WEBAPP_URL RELAY_SECRET GH_DISPATCH_TOKEN; do
  get "$k" | $W secret put "$k" >/dev/null && echo "secret $k set"
done
echo "Done. Worker URL is the https://...workers.dev line above."
