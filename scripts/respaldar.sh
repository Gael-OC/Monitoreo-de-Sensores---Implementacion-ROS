#!/usr/bin/env bash
# ============================================================================
# Respaldo seguro de SQLite y colecciones v2 de MongoDB Atlas (SHA-256).
#
# Uso:
#   ./scripts/respaldar.sh
# ============================================================================
set -euo pipefail
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
cd "$RAIZ"
exec "$RAIZ/.venv/bin/python" -m servidor.mantenimiento respaldar "$@"
