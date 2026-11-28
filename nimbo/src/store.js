// Estado do app com persistência em JSON no armazenamento do próprio app.
//
// Excluir o app pelo menu do PS5 apaga a área de dados dele (dataDir), mesmo com a pasta
// em /data/homebrew intacta. Por isso cada arquivo também é copiado para BACKUP_DIR, que o
// sistema não mexe; se o app abrir sem dados, restaura de lá (logins, ajustes e fila).
import {useEffect, useState} from 'react';
import {FileSystem, Platform} from '@ps5-react/core';

const BACKUP_DIR = Platform.OS === 'ps5' ? '/data/nimbo-settings' : `${FileSystem.dataDir}/fake-backup`;

function readJson(path) {
  try { if (FileSystem.exists(path)) return JSON.parse(FileSystem.readFile(path)); } catch (_) { /* corrompido */ }
  return null;
}

function load(file, fallback) {
  const own = readJson(`${FileSystem.dataDir}/${file}`);
  // hadSettings: já existia um arquivo (o app já tinha sido usado). Não é gravado.
  if (own) return {...fallback, ...own, hadSettings: true};
  const saved = readJson(`${BACKUP_DIR}/${file}`);
  if (saved) return {...fallback, ...saved, restoredFromBackup: true, hadSettings: true};
  return fallback;
}

function writeSafe(path, text, sync = true) {
  FileSystem.writeFile(`${path}.tmp`, text, {sync});
  FileSystem.rename(`${path}.tmp`, path);
}

// delay: espera antes de gravar (junta várias mudanças numa gravação só).
// sync: força a gravação física no disco; desligado na fila, que muda o tempo todo e
// não pode travar a tela (e a música) enquanto o disco está ocupado extraindo.
function createStore(file, initial, persist = true, {delay = 400, sync = true} = {}) {
  let value = file ? load(file, initial) : initial;
  const listeners = new Set();
  let saveTimer = null;
  // Ao abrir, grava uma vez: cria a cópia de segurança (ou repõe os dados restaurados).
  if (file && persist) saveTimer = setTimeout(() => save(), 1500);
  const save = () => {
    saveTimer = null;
    const {restoredFromBackup, hadSettings, ...data} = value || {};
    void restoredFromBackup; void hadSettings;
    const text = JSON.stringify(data);
    try { writeSafe(`${FileSystem.dataDir}/${file}`, text, sync); } catch (_) { /* sem espaço: tenta na próxima mudança */ }
    try { FileSystem.mkdir(BACKUP_DIR, {recursive: true}); writeSafe(`${BACKUP_DIR}/${file}`, text, sync); } catch (_) { /* cópia é só reserva */ }
  };
  return {
    get: () => value,
    set(patch) {
      value = typeof patch === 'function' ? patch(value) : {...value, ...patch};
      listeners.forEach(fn => fn(value));
      if (file && persist && !saveTimer) saveTimer = setTimeout(save, delay);
    },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    flush() { if (saveTimer) { clearTimeout(saveTimer); save(); } },
  };
}

export function useStore(store, select = v => v) {
  const [state, setState] = useState(() => select(store.get()));
  useEffect(() => store.subscribe(v => setState(select(v))), [store]);
  return state;
}

export const config = createStore('config.json', {
  apiKey: '',
  apiBase: '',
  defaultDest: '/data/Nimbo',
  passwords: [],
  autoExtract: true,
  deleteArchive: false,
  deleteFromCloud: false,
  keepAwake: true,
  music: true,
  musicVolume: 0.3,
  sfx: true,
  speedLimitOn: false,
  speedLimitMB: 5,
  connections: 8,
  phonePin: '',
  phoneSession: '',
});

// 2.3.3: download no SSD interno e extração no HD externo viram o padrão. Uma vez só: pasta de download
// fora do SSD volta para /data/Nimbo (quem quiser outra escolhe de novo em Ajustes).
if (!config.get().ssdDefault233) {
  const c = config.get();
  const patch = {ssdDefault233: true};
  if (Platform.OS === 'ps5' && c.defaultDest && !/^\/data(\/|$)/.test(c.defaultDest)) patch.defaultDest = '/data/Nimbo';
  config.set(patch);
}

// fila de downloads e tarefas (extrair, copiar, mover)
export const queue = createStore('queue.json', {jobs: [], tasks: [], watches: [], nextId: 1}, true, {delay: 3000, sync: false});

// estado volátil da interface (não persiste)
export const ui = createStore(null, {cloud: null, cloudError: '', toast: null, speed: 0});

// Número novo para a fila. Chamar FORA de queue.set(q => ...): lá dentro o nextId gravado aqui é
// sobrescrito pelo q antigo. Nunca devolve um número já usado por algum item.
export function nextId() {
  const q = queue.get();
  let id = q.nextId || 1;
  for (const x of q.jobs) if (x.id >= id) id = x.id + 1;
  for (const x of q.tasks) if (x.id >= id) id = x.id + 1;
  queue.set({nextId: id + 1});
  return id;
}

// Versões até a 2.3.1 repetiam números (o contador não andava): renumera os repetidos ao abrir,
// senão mexer em um item mexia no outro.
(function fixIds() {
  const q = queue.get();
  const seen = new Set();
  let next = Math.max(q.nextId || 1, ...q.jobs.map(x => x.id + 1), ...q.tasks.map(x => x.id + 1));
  let changed = false;
  const fix = x => { if (!seen.has(x.id)) { seen.add(x.id); return x; } changed = true; return {...x, id: next++}; };
  const jobs = q.jobs.map(fix), tasks = q.tasks.map(fix);
  if (changed || next !== q.nextId) queue.set({jobs, tasks, nextId: next});
})();

export function toast(text, kind = 'info') {
  ui.set({toast: {text, kind, at: Date.now()}});
}
