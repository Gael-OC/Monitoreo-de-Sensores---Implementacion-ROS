#!/usr/bin/env bash
# ============================================================================
# Actualiza un gateway v2 de forma segura: respalda SQLite, actualiza venv,
# reinicia solo los servicios v2 y verifica /salud.
#
# Uso:
#   sudo ./scripts/actualizar.sh
# ============================================================================
set -euo pipefail

if [[ $EUID -ne 0 ]]; then
  echo "Ejecuta con sudo: sudo $0" >&2
  exit 1
fi

RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
USUARIO="$(stat -c '%U' "$RAIZ")"
PUERTO_WEB="$(awk -F= '/^PUERTO_WEB=/{print $2}' "$RAIZ/config/local.env" | tr -d '[:space:]')"
PUERTO_WEB="${PUERTO_WEB:-8000}"

echo "==> [1/4] Respaldando datos antes de actualizar…"
sudo -u "$USUARIO" "$RAIZ/scripts/respaldar.sh" --tolerar-sin-atlas  # Que la nube falle no impide actualizar.

echo "==> [2/4] Actualizando dependencias Python…"
sudo -u "$USUARIO" "$RAIZ/.venv/bin/pip" install -q -r "$RAIZ/servidor/requisitos.txt"

echo "==> [3/4] Reiniciando servicios v2…"
systemctl daemon-reload
systemctl restart microalgas-recolector.service microalgas-panel.service
sleep 3

echo "==> [4/4] Verificando /salud…"
curl --fail --silent --show-error "http://127.0.0.1:${PUERTO_WEB}/salud"
echo
echo "Actualización completada."
