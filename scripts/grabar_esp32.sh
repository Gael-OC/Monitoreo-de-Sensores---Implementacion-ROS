#!/usr/bin/env bash
# ============================================================================
# Compila, respalda (con verificación SHA-256) y graba un ESP32 con un perfil.
#
# Uso:
#   ./scripts/grabar_esp32.sh <perfil> <ruta_usb_by_path> [mac_esperada]
#
# Ejemplo (multiparámetro):
#   ./scripts/grabar_esp32.sh esp32_clasico_multiparam \
#     /dev/serial/by-path/pci-0000:00:14.0-usb-0:3:1.0-port0 A842E3484AC0
#
# Perfiles válidos:
#   esp32_clasico_multiparam | esp32_clasico_analogico | esp32_s3_analogico
# ============================================================================
set -euo pipefail

if [[ $# -lt 2 ]]; then
  echo "Uso: $0 <perfil> <ruta_usb_by_path> [mac_esperada]" >&2
  exit 1
fi

PERFIL="$1"
PUERTO="$2"
MAC_ESPERADA="${3:-}"
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
DIR_FW="$RAIZ/firmware"
DIR_BUILD="$DIR_FW/build_${PERFIL}"

case "$PERFIL" in
  esp32_clasico_multiparam|esp32_clasico_analogico) TARGET="esp32"; POS_ARRANQUE=0x1000; POS_OTADATA=0x170000 ;;
  esp32_s3_analogico) TARGET="esp32s3"; POS_ARRANQUE=0x0; POS_OTADATA=0x370000 ;;
  *) echo "Perfil desconocido: $PERFIL" >&2; exit 1 ;;
esac

if [[ ! -e "$PUERTO" ]]; then
  echo "No existe el puerto serie: $PUERTO" >&2
  exit 1
fi
if [[ ! -f "$DIR_FW/credenciales_local.h" ]]; then
  echo "Falta $DIR_FW/credenciales_local.h (cópialo desde credenciales_ejemplo.h)" >&2
  exit 1
fi
if ! command -v idf.py >/dev/null 2>&1; then
  echo "Carga primero ESP-IDF: source ~/esp/v5.5.2/esp-idf/export.sh" >&2
  exit 1
fi

echo "==> 1/5 Verificando identidad física de la placa en $PUERTO…"
INFO_MAC="$(python3 -m esptool --chip "$TARGET" --port "$PUERTO" read_mac)"
echo "$INFO_MAC"
MAC_REAL="$(echo "$INFO_MAC" | awk '/MAC:/ {print toupper($2)}' | tail -n 1 | tr -d ':')"
if [[ -n "$MAC_ESPERADA" ]]; then
  MAC_LIMPIA="$(echo "$MAC_ESPERADA" | tr '[:lower:]' '[:upper:]' | tr -d ':')"
  if [[ "$MAC_REAL" != "$MAC_LIMPIA" ]]; then
    echo "ABORTADO: MAC esperada=$MAC_LIMPIA, MAC real=$MAC_REAL" >&2
    exit 1
  fi
fi

echo "==> 2/5 Respaldando flash actual (4 MB) con verificación…"
MARCA="$(date -u +%Y%m%dT%H%M%SZ)"
RESPALDO="$RAIZ/respaldos/esp32-${MAC_REAL}-${MARCA}"
mkdir -p "$RESPALDO"
chmod 700 "$RESPALDO"
# esptool puede quedarse pegado leyendo ciertos datos. Por eso se lee por tramos: el que
# falla se divide, y el sector que siga fallando se lee con el método lento del chip.
# La placa queda detenida (no_reset) para que nada cambie entre un tramo y otro.
VELOCIDAD=460800
TRAMO="$RESPALDO/tramo.bin"
leer_tramo() { # posición, tamaño
  local modo=() limite=$(( 12 + $2 / 16384 ))
  if (( $2 <= 4096 )); then modo=(--no-stub); limite=30; fi
  if timeout "$limite" python3 -m esptool --chip "$TARGET" --port "$PUERTO" --baud "$VELOCIDAD" \
       --after no_reset "${modo[@]}" read_flash --no-progress "$1" "$2" "$TRAMO" >/dev/null 2>&1 \
     && [[ "$(stat -c %s "$TRAMO")" == "$2" ]]; then
    cat "$TRAMO" >> "$RESPALDO/flash_completa.bin"
    return
  fi
  if (( $2 <= 4096 )); then
    printf 'ABORTADO: no se pudo leer 0x%x. No se escribió nada en la placa.\n' "$1" >&2
    exit 1
  fi
  leer_tramo "$1" $(( $2 / 2 ))
  leer_tramo $(( $1 + $2 / 2 )) $(( $2 / 2 ))
}
: > "$RESPALDO/flash_completa.bin"
for (( POS = 0; POS < 0x400000; POS += 0x80000 )); do
  leer_tramo "$POS" $(( 0x80000 ))
  echo "    $(( (POS + 0x80000) * 100 / 0x400000 )) %"
done
rm -f "$TRAMO"
python3 -m esptool --chip "$TARGET" --port "$PUERTO" --baud "$VELOCIDAD" --after no_reset \
  verify_flash 0x0 "$RESPALDO/flash_completa.bin" \
  || { echo "ABORTADO: el respaldo no coincide con la placa. No se escribió nada en ella." >&2; exit 1; }
sha256sum "$RESPALDO/flash_completa.bin" > "$RESPALDO/SHA256SUMS"
echo "Respaldo guardado en: $RESPALDO"

echo "==> 3/5 Compilando $PERFIL ($TARGET)…"
cd "$DIR_FW"
SDKCFG="$DIR_BUILD/sdkconfig"
# Si cambiaron los valores por defecto, el sdkconfig guardado queda obsoleto.
for DEFECTOS in "$DIR_FW/sdkconfig.defaults" "$DIR_FW/sdkconfig.defaults.$TARGET"; do
  if [[ -f "$SDKCFG" && "$DEFECTOS" -nt "$SDKCFG" ]]; then
    rm -f "$SDKCFG"
  fi
done
if [[ ! -f "$SDKCFG" ]]; then
  mkdir -p "$DIR_BUILD"
  idf.py -B "$DIR_BUILD" -DSDKCONFIG="$SDKCFG" -DPERFIL="$PERFIL" set-target "$TARGET"
fi
# Forzar recompilación de main.c por si credenciales_local.h se agregó después
# de la primera compilación (__has_include no queda en .d cuando faltaba antes).
rm -f "$DIR_BUILD/esp-idf/principal/CMakeFiles/__idf_principal.dir/main.c.obj"
idf.py -B "$DIR_BUILD" -DSDKCONFIG="$SDKCFG" -DPERFIL="$PERFIL" build
# Evitar SIGPIPE con set -o pipefail usando archivo temporal para strings.
STRINGS_TMP="$(mktemp)"
trap 'rm -f "$STRINGS_TMP"' EXIT
strings "$DIR_BUILD/microalgas_v2.bin" > "$STRINGS_TMP"
if grep -qE "CAMBIAR_|nodo_cambiar" "$STRINGS_TMP"; then
  echo "ABORTADO: el binario contiene credenciales de ejemplo (CAMBIAR_/nodo_cambiar)." >&2
  exit 1
fi
rm -f "$STRINGS_TMP"

# En el S3 se respeta la configuración de flash que ya trae su bootloader.
if [[ "$TARGET" == "esp32s3" ]]; then
  FLASH_MODO=keep; FLASH_TAM=keep; FLASH_FREC=keep
else
  FLASH_MODO=dio; FLASH_TAM=4MB; FLASH_FREC=40m
fi

echo "==> 4/5 Grabando arranque, particiones y aplicación (sin tocar NVS, calibraciones ni cola de horas)…"
python3 -m esptool --chip "$TARGET" --port "$PUERTO" --baud "$VELOCIDAD" \
  write_flash --flash_mode "$FLASH_MODO" --flash_size "$FLASH_TAM" --flash_freq "$FLASH_FREC" \
  "$POS_ARRANQUE" "$DIR_BUILD/bootloader/bootloader.bin" \
  0x8000 "$DIR_BUILD/partition_table/partition-table.bin" \
  "$POS_OTADATA" "$DIR_BUILD/ota_data_initial.bin" \
  0x10000 "$DIR_BUILD/microalgas_v2.bin"

echo "==> 5/5 Verificando digests escritos en flash…"
python3 -m esptool --chip "$TARGET" --port "$PUERTO" --baud "$VELOCIDAD" \
  verify_flash --diff yes \
  "$POS_ARRANQUE" "$DIR_BUILD/bootloader/bootloader.bin" \
  0x8000 "$DIR_BUILD/partition_table/partition-table.bin" \
  "$POS_OTADATA" "$DIR_BUILD/ota_data_initial.bin" \
  0x10000 "$DIR_BUILD/microalgas_v2.bin"

echo "Listo: placa $MAC_REAL actualizada con $PERFIL. Reversa en $RESPALDO/flash_completa.bin"
