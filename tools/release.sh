#!/usr/bin/env bash
# Pacote de uma versão nova: wsl -d Ubuntu-24.04 -- bash /mnt/c/Users/felip/nimbo-ps5/tools/release.sh 2.3.2 [--full]
# Compila com tools/build_fast.py e gera dist/NimboDownloader-PS5-vX.Y.Z.zip no projeto.
set -e
V="$1"; shift || true
[ -n "$V" ] || { echo "uso: release.sh X.Y.Z [--full]"; exit 1; }
cd ~/ps5-react && . .venv/bin/activate && export CC=clang CXX=clang++
S=$(date +%s)
python3 /mnt/c/Users/felip/nimbo-ps5/tools/build_fast.py "$@" > ~/build_$V.log 2>&1 || { tail -40 ~/build_$V.log; exit 1; }
grep -E "PASS|pacote em" ~/build_$V.log
bash /mnt/c/Users/felip/nimbo-ps5/tools/zip_release.sh "$V"
echo "total: $(( $(date +%s) - S )) s"
