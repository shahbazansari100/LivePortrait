#!/usr/bin/env bash
# macOS / Linux launcher. Uses Python 3 or Node if present, otherwise opens index.html directly.
cd "$(dirname "$0")/.." || exit 1
if command -v python3 >/dev/null 2>&1; then exec python3 server/server.py "${1:-8000}"
elif command -v node >/dev/null 2>&1; then exec node server/server.js "${1:-8000}"
else
  echo "No Python/Node found - opening index.html directly (it works without a server)."
  (command -v open >/dev/null && open index.html) || (command -v xdg-open >/dev/null && xdg-open index.html)
fi
