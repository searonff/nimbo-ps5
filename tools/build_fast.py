#!/usr/bin/env python3
"""Pacote do PS5 mais rápido (roda no WSL com o venv do SDK; use tools/release.sh).

Chama o build_ps5.py do SDK sem editar o arquivo, trocando três funções dele:
  - bundle: se fontes, imagens e sons não mudaram (mesmo carimbo da prévia, tools/prev.py),
    gera só o app.bundle.js. O bake completo leva ~15 s e regera o sounds.generated.c
    com bytes diferentes, o que ainda custava ~7 s de recompilação.
  - run: comandos que dão sempre o mesmo resultado (teste e helper de filesystem, ferramentas
    do host, payloads) são pulados quando o comando e os arquivos de entrada não mudaram.
  - verify: sha256 de arquivo grande já conferido (mesmo tamanho e data) não é refeito.
Compila a cópia do app em ~/nimbo-fast/nimbo (ext4, a mesma da prévia), não o /mnt/c.
`--full` ignora os caches.
"""
import hashlib
import json
import os
from pathlib import Path
import sys
import time

SDK = Path(os.environ.get("PS5_REACT_SDK", Path.home() / "ps5-react"))
sys.path.insert(0, str(SDK / "tools"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import prev  # noqa: E402  (sync, carimbo e bundler rápido da prévia)
import common  # noqa: E402
import build_ps5  # noqa: E402

FULL = "--full" in sys.argv
CACHE = prev.BUILD / "fast-build.json"
try:
    cache = {} if FULL else json.loads(CACHE.read_text())
except (OSError, ValueError):
    cache = {}
saved = {"run": 0, "verify": 0}


def save():
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    CACHE.write_text(json.dumps(cache))


def file_bytes(path):
    p = Path(str(path))
    try:
        return p.read_bytes() if p.is_file() and p.stat().st_size < 64 * 1024 * 1024 else b""
    except OSError:
        return b""


# ---------- verify ----------
orig_verify = common.verify


def fast_verify(path, expected):
    st = Path(path).stat()
    key = f"verify:{path}"
    sig = f"{st.st_size}:{st.st_mtime_ns}:{expected}"
    if cache.get(key) == sig:
        saved["verify"] += 1
        return
    orig_verify(path, expected)
    cache[key] = sig


# ---------- run ----------
orig_run = common.run
SCRIPTS = ("test_filesystem_access.py", "build_filesystem_helper.py")


def cacheable(cmd):
    """(chave, saída) quando o comando é determinístico e tem uma saída para conferir."""
    words = [str(x) for x in cmd]
    if len(words) > 1 and words[0] == "python3" and Path(words[1]).name in SCRIPTS:
        # Dependem só do SDK fixado (LOCK) e do próprio script; a saída é a pasta do 3º argumento.
        out = Path(words[3])
        h = hashlib.sha256("\x1f".join(words).encode() + file_bytes(words[1]) + json.dumps(common.LOCK, sort_keys=True).encode())
        return h.hexdigest(), out
    tool = Path(words[0]).name
    if (tool == "clang++" or tool.startswith("prospero-clang")) and "-o" in words and "-c" not in words:
        out = Path(words[words.index("-o") + 1])
        h = hashlib.sha256("\x1f".join(words).encode())
        for w in words[1:]:
            if w != str(out):
                h.update(file_bytes(w))
        return h.hexdigest(), out
    return None, None


def fast_run(command, env=None, log=None, cwd=None):
    key, out = (None, None) if FULL else cacheable(command)
    if key and out.exists() and cache.get(f"run:{out}") == key:
        saved["run"] += 1
        return
    orig_run(command, env=env, log=log, cwd=cwd)
    key, out = cacheable(command)
    if key:
        cache[f"run:{out}"] = key
        save()


# ---------- bundle ----------
orig_bundle = common.bundle


def fast_bundle(app, er):
    app_dir, config = common.app_config(app)
    gen = prev.GEN
    layouts = common.layouts(config)
    only_1080 = len(layouts) == 1 and tuple(layouts[0][:2]) == (1920, 1080)
    have = all((gen / f).exists() for f in ("assets.generated.c", "sounds.generated.c", "app.bundle.js"))
    if not FULL and only_1080 and have:
        prev.make_fast_bundler()
        if prev.fast_bundle("check") == 0:
            output = common.ROOT / ".build" / app_dir.name / "generated"
            common.generated_config(config, output)
            from text_fonts import text_fonts
            text_fonts(config, output / "fonts")
            print("→ bundle rápido: assets sem mudança, só o app.bundle.js", flush=True)
            return app_dir, config, output
    result = orig_bundle(app, er)
    if only_1080:
        prev.make_fast_bundler()
        prev.fast_bundle("write")
    return result


def main():
    t = time.time()
    prev.sync()
    build_ps5.run = fast_run
    build_ps5.verify = fast_verify
    build_ps5.bundle = fast_bundle
    sys.argv = [str(SDK / "tools/build_ps5.py"), "--app-dir", str(prev.APP)]
    os.chdir(SDK)
    try:
        build_ps5.main()
    finally:
        save()
    print(f"pacote em {time.time() - t:.0f} s (pulados: {saved['run']} comandos, {saved['verify']} conferências)")


if __name__ == "__main__":
    main()
