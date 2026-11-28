#!/usr/bin/env python3
"""Carregador falso na porta 9021, para testar na prévia a instalação em lista do Nimbo.

Faz o papel do pkg-installer.elf (PKI2): recebe a lista, responde "ready" e escreve os arquivos de
status de cada pacote como o instalador de verdade, um pacote por vez. Caminhos /download0/... viram
a pasta de dados da prévia. Nome do pacote decide o resultado:
  contém "falha"  -> fail com código 0x80b21401
  contém "trava"  -> para de escrever no meio (testa o limite de 45 s do Nimbo)
  contém "lento"  -> instala em ~40 s (para testar fechar e reabrir o Nimbo no meio)
  resto           -> instala em ~8 s (none, transferring, promoting, playable)
uso (WSL): python3 tools/fake_loader.py
"""
import os
import socket
import threading
import time

ROOT = os.path.expanduser('~/ps5-react/.build/nimbo/sandbox')


def real(p):
    return ROOT + p if p.startswith('/download0') else p


def put(path, state, done, total, code, step, cid, reason=''):
    path = real(path)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + '.tmp', 'w') as f:
        f.write(f'{state} {done} {total} {code:08x} {step}|{cid}|{reason}\n')
    os.replace(path + '.tmp', path)


def run(items):
    for path, name, status in items:
        put(status, 'wait', 0, 0, 0, '-', '')
    for path, name, status in items:
        cid = 'UP0000-TEST00000_00-FAKELOADER000000'
        low = name.lower()
        put(status, 'run', 0, 0, 0, 'starting', cid)
        time.sleep(1)
        if 'falha' in low:
            put(status, 'fail', 0, 0, 0x80b21401, '-', cid, 'The console refused the package.')
            continue
        total = 100_000_000
        steps = 40 if 'lento' in low else 8
        for k in range(steps):
            step = 'none' if k == 0 else 'promoting' if k == steps - 1 else 'transferring'
            put(status, 'run', total * k // steps, total if k else 0, 0, step, cid)
            if 'trava' in low and k == 3:
                print('travado de propósito:', name, flush=True)
                return
            time.sleep(1)
        put(status, 'ok', total, total, 0, 'playable', cid)
        print('ok:', name, flush=True)


def serve():
    s = socket.socket()
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.bind(('127.0.0.1', 9021))
    s.listen(4)
    print('carregador falso na 9021', flush=True)
    while True:
        c, _ = s.accept()
        c.settimeout(2)
        data = b''
        try:
            while True:
                chunk = c.recv(65536)
                if not chunk:
                    break
                data += chunk
                if b'PKI2\n' in data:
                    tail = data[data.index(b'PKI2\n'):].decode('utf-8', 'replace').split('\n')
                    if len(tail) > 2 and tail[1].isdigit() and len(tail) >= 2 + 3 * int(tail[1]) + 1:
                        break
        except socket.timeout:
            pass
        if b'PKI2\n' not in data:
            c.close()
            continue
        lines = data[data.index(b'PKI2\n'):].decode('utf-8', 'replace').split('\n')
        n = int(lines[1])
        items = [tuple(lines[2 + 3 * i: 5 + 3 * i]) for i in range(n)]
        print('lista:', [x[1] for x in items], flush=True)
        try:
            c.sendall(b'ready\n')
        except OSError:
            pass
        c.close()
        threading.Thread(target=run, args=(items,), daemon=True).start()


if __name__ == '__main__':
    serve()
