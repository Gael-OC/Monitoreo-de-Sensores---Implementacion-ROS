#!/usr/bin/env bash
# ============================================================================
# Activa la actualización automática (ver scripts/autoactualizar.sh).
#
#   sudo ./scripts/instalar_autoactualizacion.sh            activar
#   sudo ./scripts/instalar_autoactualizacion.sh --quitar   desactivar
#
# El usuario del proyecto solo recibe permiso para reiniciar los dos servicios.
# ============================================================================
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Ejecuta con sudo: sudo $0" >&2; exit 1; }

RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
USUARIO="$(stat -c '%U' "$RAIZ")"
PERMISO=/etc/sudoers.d/microalgas-autoactualizar
UNIDAD=microalgas-autoactualizar

if [[ "${1:-}" == --quitar ]]; then
  systemctl disable --now "$UNIDAD.timer" 2>/dev/null || true
  rm -f "$PERMISO" "/etc/systemd/system/$UNIDAD.service" "/etc/systemd/system/$UNIDAD.timer"
  systemctl daemon-reload
  echo "Actualización automática desactivada."
  exit 0
fi

TMP="$(mktemp)"; trap 'rm -f "$TMP"' EXIT
echo "$USUARIO ALL=(root) NOPASSWD: /usr/bin/systemctl restart microalgas-recolector.service microalgas-panel.service" > "$TMP"
visudo -cqf "$TMP"
install -o root -g root -m 0440 "$TMP" "$PERMISO"

for tipo in service timer; do
  sed -e "s|__USUARIO__|$USUARIO|g" -e "s|__RUTA_APP__|$RAIZ|g" \
    "$RAIZ/servicios/$UNIDAD.$tipo" > "/etc/systemd/system/$UNIDAD.$tipo"
  chmod 0644 "/etc/systemd/system/$UNIDAD.$tipo"
done
systemctl daemon-reload
systemctl enable --now "$UNIDAD.timer"
echo "Listo. Los cambios de main que pasen las pruebas se instalan solos en unos minutos."
echo "Ver qué hizo: journalctl -u $UNIDAD -n 40"
