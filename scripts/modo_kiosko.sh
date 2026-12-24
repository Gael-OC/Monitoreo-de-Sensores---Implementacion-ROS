#!/usr/bin/env bash
# ============================================================================
# Muestra el modo pared a pantalla completa en la tele de la Raspberry Pi.
# Espera a que el panel responda y, si el navegador se cierra, lo vuelve a abrir.
#
# Uso (sin sudo, en la sesión gráfica; ver docs/INSTALACION_RASPBERRY_PI.md §10):
#   ./scripts/modo_kiosko.sh
#
# Para volver al escritorio:
#   pkill -f modo_kiosko.sh; pkill chromium
# ============================================================================
set -u
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
PUERTO="$(awk -F= '/^PUERTO_WEB=/{print $2}' "$RAIZ/config/local.env" 2>/dev/null | tr -d '[:space:]')"
URL="http://127.0.0.1:${PUERTO:-8000}/pared"
# Perfil propio de la tele: así recuerda los edificios y nodos elegidos en «Viendo» aunque se reinicie.
PERFIL="$HOME/.config/microalgas-tele"

# Una sola copia a la vez.
exec 9> "${XDG_RUNTIME_DIR:-/tmp}/microalgas-tele.lock"
flock -n 9 || exit 0

until command -v chromium >/dev/null; do sleep 5; done
while true; do
  until curl -fsS -m 5 -o /dev/null "$URL"; do sleep 2; done
  chromium --kiosk --user-data-dir="$PERFIL" --ozone-platform=wayland --password-store=basic \
    --noerrdialogs --disable-infobars --no-first-run --disable-session-crashed-bubble --hide-crash-restore-bubble \
    --disable-features=Translate "$URL" 9>&-
  sleep 3
done
