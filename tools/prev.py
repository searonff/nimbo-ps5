#!/usr/bin/env python3
"""Prévia rápida do Nimbo (roda no WSL, com o venv do SDK ativo; use tools/prev.sh).

  prev.sh up                 deixa a prévia aberta com o código atual. Mudou só JS: gera só o
                             app.bundle.js (~1 s) e reabre o binário, sem cmake. Mudou fonte,
                             tamanho de fonte, imagem ou som: compilação completa (~1 min).
  prev.sh full               força a compilação completa
  prev.sh shot NOME [NOME2]  print da tela em .preview/NOME.png (no Windows); vários nomes = um por vez
  prev.sh go "passos"        passos de input-script (docs/ANIMATION.md): "r1,wait:500,down*3,confirm"
  prev.sh focus CHAVE        põe o foco num elemento pelo focusKey (ex.: tab:settings, sheet-go)
  prev.sh snap               elementos focáveis na tela (com focusKey)
  prev.sh logs | stop        saída do app desde a última chamada | fecha a prévia
  prev.sh <qualquer outro>   repassado ao tools/ps5_drive.py do SDK (press, wait, type...)
  prev.sh A + B + C          vários comandos numa chamada só (ex.: up + focus tab:settings + shot ajustes)

Por que é rápido: o bundle.mjs do SDK regera fontes, sons e imagens toda vez (~19 s de CPU) e o
cmake recompila os assets (~16 s), mas o binário da prévia lê o app.bundle.js ao abrir. Aqui o
bundle para depois do esbuild e um carimbo (tamanhos de fonte + assets) diz quando precisa do resto.
"""
import os
from pathlib import Path
import subprocess
import sys
import time

SDK = Path(os.environ.get("PS5_REACT_SDK", Path.home() / "ps5-react"))
sys.path.insert(0, str(SDK / "tools"))
import ps5_drive  # noqa: E402
from common import ROOT  # noqa: E402

SRC = Path("/mnt/c/Users/felip/nimbo-ps5/nimbo")       # o app no Windows
APP = Path.home() / "nimbo-fast" / "nimbo"               # cópia no ext4 (mesmo nome: mesma pasta .build/nimbo)
SHOTS = Path("/mnt/c/Users/felip/nimbo-ps5/.preview")
BUILD = ROOT / ".build" / "nimbo"
GEN = BUILD / "generated" / "1920x1080"
BIN = BUILD / "desktop" / "ps5-react-preview"
STAMP = BUILD / "fast-stamp.json"
FAST = SDK / "tools" / "_bundle_fast.mjs"

# Acrescentado ao bundle.mjs do SDK (cortado logo após o esbuild): carimbo do que o bake usaria.
STAMP_JS = r"""
// --- Nimbo: carimbo dos assets (tools/prev.py) ---
{
  const {statSync} = await import('node:fs');
  const st = p => { try { const s = statSync(p); return `${s.size}:${Math.round(s.mtimeMs)}`; } catch { return '-'; } };
  const plain = (k, v) => (v instanceof Map ? [...v.entries()] : v instanceof Set ? [...v] : v);
  const sizes = analyzeFontSizes(readFileSync(bundlePath, 'utf8'));
  // esbuild carrega em paralelo: a ordem dos mapas varia, então tudo vai ordenado.
  const list = m => [...m].map(([n, p]) => [n, st(p)]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const stamp = JSON.stringify({sizes, images: list(images), fonts: list(fonts), sounds: [...sounds.keys()].sort(),
    config: st(resolve(demoDir, 'assets.config.js'))}, plain);
  const [stampPath, mode] = process.argv.slice(7);
  if (mode === 'write') writeFileSync(stampPath, stamp);
  else if (!existsSync(stampPath) || readFileSync(stampPath, 'utf8') !== stamp) { console.log('ASSETS_CHANGED'); process.exit(3); }
}
"""


def sync():
    APP.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(["rsync", "-a", "--delete", f"{SRC}/", f"{APP}/"], check=True)


def make_fast_bundler():
    src = (SDK / "tools" / "bundle.mjs").read_text()
    cut = src.index("console.log(`Bundled demo")
    end = src.index("\n", cut) + 1
    text = src[:end] + STAMP_JS
    if not FAST.exists() or FAST.read_text() != text:
        FAST.write_text(text)


def stop_and_wait():
    """Fecha a prévia e espera o processo sair: ao fechar ele apaga o socket, e se isso acontece
    depois que a nova já abriu, os comandos seguintes não acham a prévia."""
    pid = None
    try: pid = int(ps5_drive.PID.read_text())
    except (OSError, ValueError): pass
    ps5_drive.stop()
    for _ in range(50):
        if not pid or not Path(f"/proc/{pid}").exists(): break
        time.sleep(0.1)
    Path(ps5_drive.SOCKET).unlink(missing_ok=True)


def fast_bundle(mode="check"):
    GEN.mkdir(parents=True, exist_ok=True)
    r = subprocess.run(["node", str(FAST), str(ROOT / ".deps/embeddedReact"), str(APP), str(GEN), "1920", "1080",
                        str(STAMP), mode], capture_output=True, text=True)
    if r.returncode not in (0, 3):
        sys.exit(r.stdout + r.stderr)
    return r.returncode


def full():
    t = time.time()
    stop_and_wait()
    ps5_drive.start(APP)
    fast_bundle("write")
    print(f"compilação completa: {time.time() - t:.0f} s")


def up():
    t = time.time()
    sync()
    make_fast_bundler()
    if not BIN.exists() or fast_bundle() == 3:
        print("fontes/imagens/sons mudaram: compilação completa")
        return full()
    # Reabre só o binário: ps5_drive.start sem o desktop() (bundle completo + cmake).
    ps5_drive.desktop = lambda app, resolution=None: ([BIN, GEN / "app.bundle.js"], GEN)
    stop_and_wait()
    ps5_drive.start(APP)
    print(f"prévia pronta em {time.time() - t:.1f} s")


def shot(names):
    SHOTS.mkdir(exist_ok=True)
    from PIL import Image
    for name in names:
        bmp = Path(f"/tmp/nimbo-{name}.bmp")
        ps5_drive.send(f"shot {bmp}")
        Image.open(bmp).save(SHOTS / f"{name}.png")
        print(f"C:\\Users\\felip\\nimbo-ps5\\.preview\\{name}.png")


def main():
    # Vários comandos numa chamada (cada `wsl` custa ~1,5 s): prev.sh up + focus tab:settings + shot ajustes
    args = sys.argv[1:] or ["up"]
    groups, cur = [], []
    for a in args:
        if a == "+": groups.append(cur); cur = []
        else: cur.append(a)
    groups.append(cur)
    for g in groups:
        if g: run(g[0], g[1:])


def run(cmd, rest):
    if cmd == "up": return up()
    if cmd == "full": sync(); make_fast_bundler(); return full()
    if cmd == "stamp": sync(); make_fast_bundler(); return fast_bundle("write")   # regrava o carimbo
    if cmd == "shot": return shot(rest or ["tela"])
    if cmd == "go":
        # O script volta na hora; espera os passos rodarem (waits + ~120 ms por ação) antes do próximo comando.
        steps = " ".join(rest).replace(",", " ").split()
        ms = 300
        for s in steps:
            if s.startswith("wait:"): ms += int(s[5:])
            else: ms += 120 * (int(s.split("*")[1]) if "*" in s else 1)
        ps5_drive.send("script " + ",".join(steps))
        ps5_drive.send(f"wait {ms}", timeout=ms / 1000 + 30)
        return
    if cmd == "snap": cmd = "snapshot"
    subprocess.run([sys.executable, str(SDK / "tools" / "ps5_drive.py"), cmd, *rest])


if __name__ == "__main__":
    main()
