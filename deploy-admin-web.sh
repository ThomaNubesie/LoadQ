#!/usr/bin/env bash
# Deploy the LoadQ ops site (admin.loadq.ca — the loading-sheet tablet, switches,
# board, flyers) from THIS repo's admin-web/.
#
#   ./deploy-admin-web.sh                 build + DRAFT deploy (its own URL; production untouched)
#   ./deploy-admin-web.sh --promote <id>  publish an already-verified draft to admin.loadq.ca
#
# Never straight to production. A draft is built, checked route by route on its
# own URL, and only then promoted — by restoring that exact deploy, so what goes
# live is byte-for-byte what was tested. admin.loadq.ca is the list writers'
# tablet: a bad publish stops the line (it went down for ~3 min once, 2026-09-14).
#
# The Netlify site (loadq-admin) is NOT connected to GitHub; pushes do not deploy.
# Auth: $NETLIFY_AUTH_TOKEN, else the token saved by `netlify login`. Never hardcoded.
#
# Traps this script exists to avoid (all seen for real — see Kolis DEPLOY-NOTES):
#   * Run the CLI from INSIDE admin-web/. From the repo root it detects the Expo
#     mobile app and ships a stub handler that 502s every route, while saying "live".
#   * Pin netlify-cli 27.14.2 (needs Node >= 22.13 → ~/node22). @17 ships a function
#     that returns nothing; newer CLIs resolve `publish` from the wrong directory.
#   * netlify.toml publish must be ".next" (relative to base), not "admin-web/.next".
#   * A green CLI proves nothing: check the function count and the routes.
set -euo pipefail
cd "$(dirname "$0")"

SITE_ID="74c65dc0-8ee8-4884-a688-eb42d5eb3ea5"   # loadq-admin → admin.loadq.ca
PROD_URL="https://admin.loadq.ca"
API="https://api.netlify.com/api/v1"
# Routes a working build must answer (the tablet first).
CHECK_PATHS=(/ /sheet /sheet/incident /settings /board/ottawa-universal-grocery /login /card /traffic /admin/traffic)

if [ -z "${NETLIFY_AUTH_TOKEN:-}" ]; then
  NETLIFY_AUTH_TOKEN="$(python3 - <<'PY'
import json, os
cfg = os.path.expanduser('~/Library/Preferences/netlify/config.json')
try:
    d = json.load(open(cfg))
    print(next((i['auth']['token'] for i in d.get('users', {}).values()
                if (i.get('auth') or {}).get('token')), ''))
except Exception:
    print('')
PY
)"
fi
[ -n "$NETLIFY_AUTH_TOKEN" ] || { echo "No Netlify token. Run 'netlify login' or set NETLIFY_AUTH_TOKEN." >&2; exit 1; }
export NETLIFY_AUTH_TOKEN
auth=(-H "Authorization: Bearer $NETLIFY_AUTH_TOKEN")

# ------------------------------------------------------------------ promote ---
if [ "${1:-}" = "--promote" ]; then
  DEPLOY_ID="${2:?usage: --promote <draft deploy id>}"
  echo "Publishing draft $DEPLOY_ID to $PROD_URL …"
  curl -sf -X POST "${auth[@]}" "$API/sites/$SITE_ID/deploys/$DEPLOY_ID/restore" >/dev/null
  # verify-deploy.sh rolls back to the last answering deploy if production is down
  exec ./verify-deploy.sh "$SITE_ID" "$PROD_URL" "${CHECK_PATHS[@]}"
fi

# -------------------------------------------------------------------- draft ---
NODE22="$HOME/node22/bin"
if [ -x "$NODE22/node" ]; then export PATH="$NODE22:$PATH"; fi
node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a==22&&b>=13)?0:1)' \
  || { echo "Node >= 22.13 required for netlify-cli 27.14.2 (have $(node -v)); install ~/node22." >&2; exit 1; }

grep -qE '^\s*publish\s*=\s*"\.next"' netlify.toml \
  || { echo "netlify.toml publish must be \".next\" (relative to base = admin-web)." >&2; exit 1; }
[ -L admin-web/node_modules ] && { echo "admin-web/node_modules is a symlink — the function would ship without 'next'. Run a real npm ci." >&2; exit 1; }

NETLIFY_CLI_VERSION="${NETLIFY_CLI_VERSION:-27.14.2}"
export npm_config_cache="${npm_config_cache:-$HOME/.npm-fresh}"   # ~/.npm has root-owned files on this Mac

# a stale .netlify tree lets a broken bundle survive a fix (the CDN dedupes by hash)
rm -rf admin-web/.netlify/functions admin-web/.netlify/functions-internal

MSG="$(git log -1 --format='%h %s' 2>/dev/null | cut -c1-80) [$(git branch --show-current 2>/dev/null)]"
echo "Building + DRAFT deploy of admin-web with netlify-cli@${NETLIFY_CLI_VERSION} (production untouched)…"
OUT="$(mktemp)"
( cd admin-web && npx --yes "netlify-cli@${NETLIFY_CLI_VERSION}" deploy --build --skip-functions-cache \
    --site "$SITE_ID" --message "$MSG" --json ) | tee "$OUT"

DEPLOY_ID="$(python3 -c 'import json,sys; t=open(sys.argv[1]).read(); print(json.loads(t[t.index("{"):])["deploy_id"])' "$OUT" 2>/dev/null || true)"
DRAFT_URL="$(python3 -c 'import json,sys; t=open(sys.argv[1]).read(); print(json.loads(t[t.index("{"):])["deploy_url"])' "$OUT" 2>/dev/null || true)"
rm -f "$OUT"
[ -n "$DEPLOY_ID" ] && [ -n "$DRAFT_URL" ] || { echo "❌ Could not read the draft deploy id/url from the CLI output." >&2; exit 1; }

# A healthy admin-web deploy carries the Next server function. 0 = every route dead.
FN="$(curl -s "${auth[@]}" "$API/deploys/$DEPLOY_ID" | python3 -c 'import sys,json; d=json.load(sys.stdin); print(len(d.get("available_functions") or []), d.get("framework") or "?")')"
echo "Draft $DEPLOY_ID: functions/framework = $FN"
case "$FN" in 0\ *) echo "❌ Draft shipped ZERO functions — do not promote." >&2; exit 1;; esac

fail=0
for p in "${CHECK_PATHS[@]}"; do
  c="$(curl -s -o /dev/null -w '%{http_code}' --max-time 40 "$DRAFT_URL$p" || echo 000)"
  printf "   %-36s %s\n" "$p" "$c"
  case "$c" in 2??|3??) ;; *) fail=1;; esac
done
[ "$fail" = 0 ] || { echo "❌ Draft is not healthy — do not promote." >&2; exit 1; }

echo
echo "✅ Draft is healthy: $DRAFT_URL"
echo "   Test it (tablet: $DRAFT_URL/sheet). When happy:"
echo "   ./deploy-admin-web.sh --promote $DEPLOY_ID"
