#!/bin/zsh
# Arranca el puente sin que la Mac se duerma (requiere corriente y tapa abierta).
cd "$(dirname "$0")" || exit 1
if [[ ! -x .venv/bin/python ]]; then
  echo "Falta el entorno. Corre una vez: python3 -m venv .venv && .venv/bin/pip install -r requirements.txt"
  exit 1
fi
exec caffeinate -dis .venv/bin/python run.py "$@"
