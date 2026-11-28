#!/bin/bash
# uso: nimbolog.sh IP[:porta] [linhas]
H=${1:-127.0.0.1:8090}; case $H in *:*) ;; *) H=$H:8090;; esac
N=${2:-300}; J=$(mktemp)
PIN=$(curl -s -m 5 "http://$H/" | grep -o "AP='[0-9]*'" | grep -o '[0-9]\+')
[ -z "$PIN" ] && { echo "sem PIN na página (Pedir PIN ligado?)"; exit 1; }
curl -s -m 5 -c "$J" -H 'X-JBH: 1' -H 'Content-Type: application/json' -d "{\"pin\":\"$PIN\"}" "http://$H/auth" >/dev/null
curl -s -m 10 -b "$J" -H 'X-JBH: 1' "http://$H/api/log?n=$N"
rm -f "$J"
