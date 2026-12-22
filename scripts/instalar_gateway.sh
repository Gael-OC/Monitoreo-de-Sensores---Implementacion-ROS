#!/usr/bin/env bash
# ============================================================================
# Instala Microalgas v2 en un PC Ubuntu o Raspberry Pi desde cero.
#
# Uso:
#   sudo ./scripts/instalar_gateway.sh [usuario] [ip_red_sensores]
#
# Qué hace:
#   1. Instala mosquitto, python3-venv y dependencias del sistema.
#   2. Crea .venv e instala servidor/requisitos.txt.
#   3. Prepara config/local.env (sin sobrescribir si ya existe).
#   4. Instala unidades systemd microalgas-recolector y microalgas-panel.
# ============================================================================
set -euo pipefail

if [[ $EUID -ne 0 ]]; then
  echo "Ejecuta con sudo: sudo $0 [usuario] [ip_red_sensores]" >&2
  exit 1
fi

USUARIO="${1:-${SUDO_USER:-$USER}}"
IP_SENSORES="${2:-10.42.0.1}"
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"

echo "==> [1/4] Instalando paquetes base (mosquitto, python3-venv)…"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq mosquitto mosquitto-clients python3-venv

echo "==> [2/4] Configurando entorno virtual Python en $RAIZ/.venv…"
if [[ ! -d "$RAIZ/.venv" ]]; then
  sudo -u "$USUARIO" python3 -m venv "$RAIZ/.venv"
fi
sudo -u "$USUARIO" "$RAIZ/.venv/bin/pip" install -q -r "$RAIZ/servidor/requisitos.txt"

echo "==> [3/4] Preparando config/local.env y Mosquitto…"
if [[ ! -f "$RAIZ/config/local.env" ]]; then
  cp "$RAIZ/config/ejemplo.env" "$RAIZ/config/local.env"
  chown "$USUARIO:$USUARIO" "$RAIZ/config/local.env"
  chmod 0600 "$RAIZ/config/local.env"
  echo "    Creado config/local.env (edita claves y MONGO_URI antes de arrancar)."
fi
mkdir -p "$RAIZ/datos"
chown "$USUARIO:$USUARIO" "$RAIZ/datos"

CONF_MOSQ="/etc/mosquitto/conf.d/microalgas.conf"
if [[ ! -f "$CONF_MOSQ" ]]; then
  sed "s/10\.42\.0\.1/${IP_SENSORES}/g" "$RAIZ/config/mosquitto/microalgas.conf" > "$CONF_MOSQ"
  chmod 0644 "$CONF_MOSQ"
  echo "    Creado $CONF_MOSQ (crea usuarios con mosquitto_passwd si aún no existen)."
fi

# Permite que Mosquitto escuche en IPs que aún no existen (hotspot o Tailscale
# levantándose). Sin esto, el broker completo falla si falta una de ellas.
echo 'net.ipv4.ip_nonlocal_bind=1' > /etc/sysctl.d/90-microalgas.conf
sysctl -q -p /etc/sysctl.d/90-microalgas.conf

IP_TAILSCALE="$(tailscale ip -4 2>/dev/null | head -n 1 || true)"
if [[ -z "$IP_TAILSCALE" ]]; then
  echo "    Sin Tailscale activo: los ESP32 solo podrán entrar por la red local."
  echo "    Después de 'sudo tailscale up', vuelve a ejecutar este instalador."
elif ! grep -qxF "listener 1883 ${IP_TAILSCALE}" "$CONF_MOSQ"; then
  echo "listener 1883 ${IP_TAILSCALE}" >> "$CONF_MOSQ"
  echo "    Mosquitto también escuchará en Tailscale (${IP_TAILSCALE})."
fi

echo "==> [4/4] Instalando servicios systemd v2…"
HOST_WEB="$(awk -F= '/^HOST_WEB=/{print $2}' "$RAIZ/config/local.env" | tr -d '[:space:]')"
PUERTO_WEB="$(awk -F= '/^PUERTO_WEB=/{print $2}' "$RAIZ/config/local.env" | tr -d '[:space:]')"
HOST_WEB="${HOST_WEB:-127.0.0.1}"
PUERTO_WEB="${PUERTO_WEB:-8000}"

for tpl in microalgas-recolector.service microalgas-panel.service \
           microalgas-respaldo.service microalgas-respaldo.timer \
           microalgas-avisos.service microalgas-avisos.timer; do
  sed \
    -e "s|__USUARIO__|${USUARIO}|g" \
    -e "s|__RUTA_APP__|${RAIZ}|g" \
    -e "s|__HOST_WEB__|${HOST_WEB}|g" \
    -e "s|__PUERTO_WEB__|${PUERTO_WEB}|g" \
    "$RAIZ/servicios/$tpl" > "/etc/systemd/system/$tpl"
  chmod 0644 "/etc/systemd/system/$tpl"
done

systemctl daemon-reload
mkdir -p /etc/systemd/system/mosquitto.service.d
cat > /etc/systemd/system/mosquitto.service.d/esperar-red.conf <<'EOF'
[Unit]
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
Restart=always
RestartSec=5
EOF
chmod 644 /etc/systemd/system/mosquitto.service.d/esperar-red.conf
systemctl daemon-reload
systemctl enable mosquitto.service microalgas-recolector.service microalgas-panel.service
systemctl enable --now microalgas-respaldo.timer microalgas-avisos.timer
echo "Instalación lista. Revisa config/local.env y luego ejecuta:"
echo "  sudo systemctl restart mosquitto microalgas-recolector microalgas-panel"
