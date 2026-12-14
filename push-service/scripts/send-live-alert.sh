#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="${SCRIPT_DIR}/../.env"

if [ ! -f "$ENV_FILE" ]; then
  echo "Errore: file .env non trovato in ${ENV_FILE}" >&2
  exit 1
fi

set -a
# shellcheck source=/dev/null
source "$ENV_FILE"
set +a

DRY_RUN=false
if [ "${1:-}" = "--dry-run" ]; then
  DRY_RUN=true
  shift
fi

TITLE="${1:-}"
BODY="${2:-}"
TOPIC="${3:-live}"

if [ -z "$TITLE" ] || [ -z "$BODY" ]; then
  echo "Uso: $0 [--dry-run] \"Titolo\" \"Messaggio\" [live|news|episodes|all]" >&2
  exit 1
fi

if [ -z "${PUSH_ADMIN_TOKEN:-}" ]; then
  echo "Errore: PUSH_ADMIN_TOKEN non impostato in .env" >&2
  exit 1
fi

PAYLOAD="$(node -e "console.log(JSON.stringify({ title: process.argv[1], body: process.argv[2], topic: process.argv[3], data: { type: process.argv[3] === 'live' ? 'live' : 'news' }, dryRun: process.argv[4] === 'true' }))" "$TITLE" "$BODY" "$TOPIC" "$DRY_RUN")"

curl -fsS -X POST "http://127.0.0.1:${PORT:-4100}/admin/broadcast" \
  -H "Authorization: Bearer ${PUSH_ADMIN_TOKEN}" \
  -H "Content-Type: application/json" \
  -d "$PAYLOAD"
echo
