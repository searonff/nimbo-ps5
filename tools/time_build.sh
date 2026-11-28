#!/usr/bin/env bash
# Mede cada linha da compilação do pacote: tempo desde o início.
cd ~/ps5-react && . .venv/bin/activate && export CC=clang CXX=clang++
S=$(date +%s%N)
python3 -u tools/cli.py build --app-dir /mnt/c/Users/felip/nimbo-ps5/nimbo 2>&1 | while IFS= read -r l; do
  printf '%6d %s\n' $(( ($(date +%s%N) - S) / 1000000 )) "$l"
done > ~/build_timed.log
tail -3 ~/build_timed.log
