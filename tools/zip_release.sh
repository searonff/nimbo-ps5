#!/usr/bin/env bash
# Zipa dist/PPSA48921 do SDK como NimboDownloader-PS5-vX.Y.Z.zip e copia para dist/ do projeto.
set -e
V="$1"
cd ~/ps5-react/dist && rm -f "NimboDownloader-PS5-v$V.zip"
python3 -c "import shutil,sys;shutil.make_archive(sys.argv[1],'zip','.','PPSA48921')" "NimboDownloader-PS5-v$V"
mkdir -p /mnt/c/Users/felip/nimbo-ps5/dist && cp "NimboDownloader-PS5-v$V.zip" /mnt/c/Users/felip/nimbo-ps5/dist/
ls -la "/mnt/c/Users/felip/nimbo-ps5/dist/NimboDownloader-PS5-v$V.zip"
