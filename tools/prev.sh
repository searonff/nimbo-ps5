#!/usr/bin/env bash
# Prévia rápida: wsl -d Ubuntu-24.04 -- bash /mnt/c/Users/felip/nimbo-ps5/tools/prev.sh up
# Comandos em tools/prev.py.
set -e
cd ~/ps5-react && . .venv/bin/activate && export CC=clang CXX=clang++
exec python3 /mnt/c/Users/felip/nimbo-ps5/tools/prev.py "$@"
