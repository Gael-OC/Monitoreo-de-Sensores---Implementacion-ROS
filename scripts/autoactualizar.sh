#!/usr/bin/env bash
# ============================================================================
# Instala solo los cambios nuevos de main que pasaron las pruebas en GitHub.
# Lo ejecuta microalgas-autoactualizar.timer cada 3 minutos, sin ser root.
#
#   - Si solo cambió el panel o la documentación, no reinicia nada.
#   - Si cambió el servidor, copia la base, reinicia y comprueba que responda.
#   - Si no responde, vuelve a la versión anterior y no reintenta ese cambio.
#   - Mientras alguien calibra, espera.
#
# Pausar:    touch datos/autoactualizar.pausa   (borrar el archivo para seguir)
# Ver qué hizo:  journalctl -u microalgas-autoactualizar -n 40
# ============================================================================
set -euo pipefail

RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
cd "$RAIZ"
PY="$RAIZ/.venv/bin/python"
EN_CURSO=datos/autoactualizar.en_curso   # Versión buena, mientras se instala otra
FALLIDA=datos/autoactualizar.fallida     # Versión que no funcionó: no se reintenta
SERVICIOS=(microalgas-recolector.service microalgas-panel.service)
ESPERA="${ESPERA_VERIFICAR:-20}"

url_panel() {
  local puerto
  puerto="$(awk -F= '/^PUERTO_WEB=/{print $2}' config/local.env 2>/dev/null | tr -d '[:space:]')"
  echo "http://127.0.0.1:${puerto:-8000}"
}

# exito | fallo | espera
resultado_pruebas() {
  local repo
  repo="$(git remote get-url origin | sed -E 's#^.*github\.com[:/]##; s#\.git$##')"
  curl -fsS -m 20 "https://api.github.com/repos/$repo/actions/workflows/pruebas.yml/runs?branch=main&event=push&head_sha=$1" 2>/dev/null \
    | "$PY" -c '
import json, sys
try:
    r = json.load(sys.stdin)["workflow_runs"][0]
    print("espera" if r["status"] != "completed" else "exito" if r["conclusion"] == "success" else "fallo")
except Exception:
    print("espera")'
}

alguien_calibra() {
  curl -fsS -m 10 "$(url_panel)/api/v1/nodos" 2>/dev/null | "$PY" -c '
import json, sys
try:
    sys.exit(0 if any(n.get("calibrando") for n in json.load(sys.stdin)["nodos"]) else 1)
except Exception:
    sys.exit(1)'
}

copiar_base() {
  (umask 077; "$PY" -c '
import sqlite3
from pathlib import Path
from servidor.configuracion import cargar_configuracion
origen = Path(cargar_configuracion().ruta_sqlite)
if origen.is_file():
    destino = sqlite3.connect("datos/antes_de_actualizar.sqlite3")
    sqlite3.connect(origen).backup(destino)
    destino.close()')
}

reiniciar() { sudo -n /usr/bin/systemctl restart "${SERVICIOS[@]}"; }

# Los dos servicios siguen en pie (con el mismo proceso) y las páginas responden.
funciona() {
  local s antes despues
  sleep 5
  antes="$(for s in "${SERVICIOS[@]}"; do systemctl show -p MainPID --value "$s"; done)"
  sleep "$ESPERA"
  despues="$(for s in "${SERVICIOS[@]}"; do systemctl show -p MainPID --value "$s"; done)"
  [[ "$antes" == "$despues" ]] || return 1
  for s in "${SERVICIOS[@]}"; do systemctl is-active --quiet "$s" || return 1; done
  for s in /salud /api/v1/nodos / /pared; do
    curl -fsS -m 10 -o /dev/null "$(url_panel)$s" || return 1
  done
}

dependencias() { "$PY" -m pip install -q -r servidor/requisitos.txt; }

instalar() {  # $1 = versión anterior
  if ! git diff --quiet "$1" HEAD -- servidor/requisitos.txt; then dependencias || return 1; fi
  reiniciar && funciona
}

volver_atras() {  # $1 = versión anterior
  local mala; mala="$(git rev-parse HEAD)"
  echo "La versión ${mala:0:7} no funcionó. Vuelvo a ${1:0:7}."
  echo "$mala" > "$FALLIDA"
  git reset -q --hard "$1"
  if ! git diff --quiet "$1" "$mala" -- servidor/requisitos.txt; then dependencias || true; fi
  reiniciar || true
  if funciona; then echo "La versión anterior está funcionando."
  else echo "ATENCIÓN: la versión anterior tampoco responde. Revisar a mano."; fi
  rm -f "$EN_CURSO"
  exit 1
}

principal() {
  local actual nueva previa cambios
  mkdir -p datos
  if [[ -e datos/autoactualizar.pausa ]]; then echo "En pausa."; return 0; fi

  # Se cortó la luz a mitad de una instalación: terminarla o deshacerla.
  if [[ -s "$EN_CURSO" ]]; then
    previa="$(cat "$EN_CURSO")"
    [[ -z "$(git status --porcelain --untracked-files=no)" ]] || git reset -q --hard HEAD
    echo "Retomo una instalación interrumpida."
    instalar "$previa" || volver_atras "$previa"
    rm -f "$EN_CURSO"
    return 0
  fi

  [[ "$(git branch --show-current)" == main ]] || { echo "La carpeta no está en main: no toco nada."; return 0; }
  git fetch -q origin main || { echo "Sin conexión con GitHub."; return 0; }
  actual="$(git rev-parse HEAD)"
  nueva="$(git rev-parse FETCH_HEAD)"
  [[ "$actual" != "$nueva" ]] || return 0
  [[ "$(cat "$FALLIDA" 2>/dev/null)" != "$nueva" ]] || return 0
  if [[ -n "$(git status --porcelain --untracked-files=no)" ]] || ! git merge-base --is-ancestor "$actual" "$nueva"; then
    echo "Hay cambios hechos a mano en esta carpeta: no actualizo hasta que se resuelvan."
    return 1
  fi

  case "$(resultado_pruebas "$nueva")" in
    exito) ;;
    fallo) echo "${nueva:0:7} no pasó las pruebas en GitHub: no se instala."; return 0 ;;
    *) echo "${nueva:0:7}: espero el resultado de las pruebas."; return 0 ;;
  esac

  cambios="$(git diff --name-only "$actual" "$nueva")"
  if grep -q '^servicios/' <<< "$cambios"; then
    echo "AVISO: cambió servicios/. Para aplicarlo hay que ejecutar a mano: sudo ./scripts/instalar_gateway.sh"
  fi
  # Lo que usan los servicios es servidor/, menos el panel, que se lee en cada visita.
  if ! grep '^servidor/' <<< "$cambios" | grep -qv '^servidor/panel/'; then
    git merge -q --ff-only "$nueva"
    echo "Instalada ${nueva:0:7} sin reiniciar."
    return 0
  fi

  if alguien_calibra; then echo "Alguien está calibrando: espero."; return 0; fi
  copiar_base || { echo "No pude copiar la base: no actualizo."; return 1; }
  echo "$actual" > "$EN_CURSO"
  git merge -q --ff-only "$nueva" || { rm -f "$EN_CURSO"; return 1; }
  instalar "$actual" || volver_atras "$actual"
  rm -f "$EN_CURSO"
  echo "Instalada ${nueva:0:7} y funcionando."
}

principal "$@"; exit
