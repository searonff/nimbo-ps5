// Motor: fila de downloads (TorBox ou link direto), extração automática e cópias.
// Um trabalho pesado por vez: o PS5 React recomenda não extrair enquanto baixa.
import {Archives, Downloads, FileSystem, Notifications, Packages, Payloads, Platform, Power} from '@ps5-react/core';
import {config, queue, ui, nextId, toast} from './store.js';
import * as torbox from './torbox.js';
import {provider} from './debrid/index.js';
import {removeSafely, fsBusy, drives} from './drives.js';
import {log} from './log.js';
import {t} from './i18n.js';

/* ---------- caminhos ---------- */
export function sanitize(name) {
  let s = String(name).replace(/[<>:"\\|?*\x00-\x1f]/g, '_').replace(/[ .]+$/, '');
  return s || '_';
}
export function relPath(name) {
  return String(name).split(/[\\/]+/).filter(p => p && p !== '.' && p !== '..').map(sanitize).join('/') || 'download';
}
export const dirname = p => p.slice(0, p.lastIndexOf('/')) || '/';
export const basename = p => p.slice(p.lastIndexOf('/') + 1);
export function unique(path) {
  if (!FileSystem.exists(path) && !FileSystem.exists(`${path}.part`)) return path;
  const dir = dirname(path), base = basename(path);
  const dot = base.lastIndexOf('.') > 0 ? base.lastIndexOf('.') : base.length;
  for (let i = 1; i < 1000; i++) {
    const c = `${dir}/${base.slice(0, dot)} (${i})${base.slice(dot)}`;
    if (!FileSystem.exists(c) && !FileSystem.exists(`${c}.part`)) return c;
  }
  return path;
}

/* ---------- arquivos compactados em partes ---------- */
const RAR_PART = /^(.*)\.part(\d+)\.rar$/i;
const OLD_RAR = /^(.*)\.([rs])(\d\d)$/i;
const SPLIT = /^(.*)\.(\d{3})$/;
const SINGLE = /\.(rar|zip|7z|tar|tgz|tar\.gz|tar\.xz|txz)$/i;

export function archiveKind(name) {
  let m;
  if ((m = RAR_PART.exec(name))) return Number(m[2]) === 1 ? 'first' : 'part';
  if (OLD_RAR.test(name)) return 'part';
  if ((m = SPLIT.exec(name))) return Number(m[2]) === 1 ? 'first' : 'part';
  if (SINGLE.test(name)) return 'first';
  return '';
}

export function firstVolume(path) {
  const dir = dirname(path), name = basename(path);
  let m;
  if ((m = RAR_PART.exec(name))) return `${dir}/${m[1]}.part${'1'.padStart(m[2].length, '0')}.rar`;
  if ((m = OLD_RAR.exec(name))) return `${dir}/${m[1]}.rar`;
  if ((m = SPLIT.exec(name))) return `${dir}/${m[1]}.001`;
  if (SINGLE.test(name)) return path;
  return null;
}

export function volumes(first) {
  const dir = dirname(first), name = basename(first);
  let entries = [];
  try { entries = FileSystem.readDir(dir).map(e => e.name); } catch (_) { return [first]; }
  let m, pick = [];
  if ((m = RAR_PART.exec(name))) {
    pick = entries.map(n => [RAR_PART.exec(n), n]).filter(([x]) => x && x[1] === m[1]).map(([x, n]) => [Number(x[2]), n]);
  } else if ((m = SPLIT.exec(name))) {
    pick = entries.map(n => [SPLIT.exec(n), n]).filter(([x]) => x && x[1] === m[1]).map(([x, n]) => [Number(x[2]), n]);
  } else if (/\.rar$/i.test(name)) {
    const stem = name.slice(0, -4);
    pick = [[-1, name]].concat(entries.map(n => [OLD_RAR.exec(n), n]).filter(([x]) => x && x[1] === stem)
      .map(([x, n]) => [(x[2].toLowerCase() === 's' ? 100 : 0) + Number(x[3]), n]));
  } else return [first];
  return pick.sort((a, b) => a[0] - b[0]).map(([, n]) => `${dir}/${n}`);
}

export function stripArchive(name) {
  let m;
  if ((m = RAR_PART.exec(name))) return m[1];
  if ((m = SPLIT.exec(name))) name = m[1];
  return name.replace(/\.(tar\.gz|tar\.xz|rar|zip|7z|tar|tgz|txz)$/i, '') || 'extraido';
}

/* ---------- fila ---------- */
const jobs = () => queue.get().jobs;
const tasks = () => queue.get().tasks;
// Mensagens técnicas viram texto que dá para entender (e agir) na TV.
const FRIENDLY_ERRORS = [
  [/destination already exists|already exists/i, 'Já existe um arquivo com esse nome no destino.'],
  [/no space|enospc|disk full/i, 'Sem espaço livre no destino.'],
  [/timed? ?out|connection|network|resolve|socket|ECONN/i, 'A conexão caiu. Aperte Retomar para continuar de onde parou.'],
  [/permission|EACCES|EPERM|read-only/i, 'Sem permissão para gravar nesta pasta. Escolha outra.'],
  [/HTTP 4\d\d|forbidden|expired/i, 'O link expirou. Aperte Retomar para gerar outro.'],
  [/unsupported or incomplete|incomplete archive|corrupt|truncated|unexpected end/i, 'O compactado está incompleto ou corrompido (falta alguma parte?).'],
  [/password|encrypted|senha/i, 'Senha errada ou faltando. Cadastre em Ajustes > Senhas e tente de novo.'],
  [/maxBytes must be/i, 'Erro de uma versão antiga do app. Aperte Tentar de novo.'],
];
// Também usado na tela, para erros salvos por versões antigas.
export function friendlyError(msg) {
  const hit = FRIENDLY_ERRORS.find(([re]) => re.test(String(msg || '')));
  return hit ? hit[1] : msg;
}
function friendly(patch) {
  if (!patch.error) return patch;
  const hit = FRIENDLY_ERRORS.find(([re]) => re.test(patch.error));
  return hit ? {...patch, error: hit[1]} : patch;
}
// Mudança de estado vai para o registro com o erro original (antes de virar texto amigável).
function logState(kind, id, patch) {
  if (!patch.state) return;
  const item = (kind === 'job' ? jobs() : tasks()).find(x => x.id === id);
  if (item && item.state === patch.state && !patch.error) return;
  log(kind === 'job' ? 'download' : (item && item.type) || 'tarefa', `#${id} ${patch.state}`, item ? item.name : '', patch.error ? `· ${patch.error}` : '');
}
function patchJob(id, patch) { logState('job', id, patch); patch = friendly(patch); queue.set(q => ({...q, jobs: q.jobs.map(j => (j.id === id ? {...j, ...patch} : j))})); }
function patchTask(id, patch, {raw} = {}) {
  logState('task', id, patch);
  if (!raw) patch = friendly(patch);
  queue.set(q => ({...q, tasks: q.tasks.map(t => (t.id === id ? {...t, ...patch} : t))}));
}

// Progresso chega muitas vezes por segundo; repassar cada um redesenha o app inteiro e
// atrasa a música. Guarda o último valor e aplica no máximo uma vez por segundo (em step).
const live = new Map();   // id -> {kind: 'job'|'task', patch}
let liveAt = 0;
function liveProgress(kind, id, patch) { live.set(id, {kind, patch}); }
function flushProgress(force) {
  if (!live.size || (!force && Date.now() - liveAt < 1000)) return;
  liveAt = Date.now();
  const all = [...live.entries()];
  live.clear();
  queue.set(q => ({
    ...q,
    jobs: q.jobs.map(j => { const e = all.find(([id, x]) => id === j.id && x.kind === 'job'); return e ? {...j, ...e[1].patch} : j; }),
    tasks: q.tasks.map(t => { const e = all.find(([id, x]) => id === t.id && x.kind === 'task'); return e ? {...t, ...e[1].patch} : t; }),
  }));
}
// Ao terminar, aplica o último progresso e esquece o item (nada atrasado sobrescreve o estado final).
function endProgress(id) { const e = live.get(id); live.delete(id); if (e) (e.kind === 'job' ? patchJob : patchTask)(id, e.patch); }

// Opções de cada download, vindas dos Ajustes (a janela de download pode trocar qualquer uma).
// extractDest: pasta onde extrair ('' = a mesma do download, 'auto' = HD externo, padrão). pkgOnly: depois de extrair, deixa só
// os .pkg soltos na pasta e apaga o resto. install: instala os .pkg ao terminar.
export function defaultOpts(c = config.get()) {
  return {extract: !!c.autoExtract, deleteArchive: !!c.deleteArchive, flatten: !!c.flatten,
    extractDest: c.extractDest === undefined ? 'auto' : c.extractDest, pkgOnly: !!c.pkgOnly, install: !!c.installPkgs};
}
// Campos das opções guardados no item da fila.
function optFields(o) {
  return {extract: !!o.extract, deleteArchive: !!o.deleteArchive, flatten: !!o.flatten,
    extractDest: o.extractDest || '', pkgOnly: !!o.pkgOnly, install: !!o.install};
}

export function enqueueTorbox(item, files, dest, opts) {
  FileSystem.mkdir(dest, {recursive: true});
  let added = 0;
  const current = jobs();
  const fresh = [];
  for (const f of files) {
    const prov = item.provider || 'torbox';
    if (current.some(j => (j.provider || 'torbox') === prov && j.tbKind === item.kind && j.itemId === item.id && j.fileId === f.id && j.state !== 'done')) continue;
    const path = unique(`${dest}/${relPath(f.name)}`);
    fresh.push({
      id: nextId(), type: prov === 'torbox' ? 'torbox' : 'debrid', provider: prov, link: f.link || '',
      tbKind: item.kind, itemId: item.id, fileId: f.id, itemName: item.name,
      name: basename(path), path, root: dest, size: f.size || 0, written: 0, state: 'queued', error: '',
      ...optFields(opts), created: Date.now(),
    });
    added++;
  }
  queue.set(q => ({...q, jobs: q.jobs.concat(fresh)}));
  return added;
}

export function enqueueDirect(url, dest, opts, givenName) {
  FileSystem.mkdir(dest, {recursive: true});
  let name = givenName || (() => { try { return decodeURIComponent(url.split(/[?#]/)[0].split('/').pop() || 'download'); } catch (_) { return 'download'; } })();
  const path = unique(`${dest}/${sanitize(name)}`);
  const id = nextId();   // fora do queue.set: lá dentro o contador novo era sobrescrito pelo q antigo
  queue.set(q => ({...q, jobs: q.jobs.concat([{
    id, type: 'direct', url, name: basename(path), path, root: dest, size: 0, written: 0, state: 'queued', error: '',
    ...optFields(opts), created: Date.now(),
  }])}));
}

// 'auto' (padrão): primeiro disco estendido, senão o primeiro USB, na pasta Nimbo. Sem nenhum, '' (junto do download).
export function externalDrive() { const d = drives(); return d.find(x => x.type === 'ext') || d.find(x => x.type === 'usb') || null; }
export function resolveExtractDest(v) {
  if (v !== 'auto') return v || '';
  const d = externalDrive();
  return d ? `${d.path}/Nimbo` : '';
}

// Texto do destino da extração para Ajustes e a janela de download.
export function extractLabel(v) {
  if (v === 'auto') { const d = externalDrive(); return d ? t('HD externo: {p}', {p: `${d.path}/Nimbo`}) : t('HD externo (nenhum conectado agora)'); }
  return v || t('Mesma pasta do download');
}

export function enqueueExtract(first, {deleteArchive, auto, flatten, extractDest, pkgOnly, install, root}) {
  if (tasks().some(t => t.type === 'extract' && t.src === first && ['queued', 'running', 'done'].includes(t.state))) return;
  const target = resolveExtractDest(extractDest);
  if (extractDest === 'auto' && !target) toast('Nenhum HD externo conectado: extraio junto do download.', 'info');
  const id = nextId();   // fora do queue.set: lá dentro o contador novo era sobrescrito pelo q antigo
  queue.set(q => ({...q, tasks: q.tasks.concat([{
    id, type: 'extract', src: first, name: basename(first), dest: target || dirname(first), state: 'queued',
    written: 0, total: 0, error: '', deleteArchive, auto: !!auto, flatten: !!flatten, pkgOnly: !!pkgOnly,
    install: !!install, root: root || '', created: Date.now(),
  }])}));
}

// Instalação de .pkg pelo serviço do console (Packages.install manda um payload ao carregador
// da porta 9021: etaHEN, ou o elfldr que o onionHEN pede). Uma por vez, na vaga de disco.
export const isPkg = name => /\.f?pkg$/i.test(String(name));
// Papel do pacote pelo nome (o app não lê binário): 0 jogo, 1 atualização, 2 DLC.
// v1.00 / v01.00 é a versão do jogo base, não atualização.
export function pkgRank(name) {
  const n = String(name).replace(/[_.\-]+/g, ' ');
  if (/\b(dlc|addons?|add ons?|addcont|season pass)\b/i.test(n) || /\[addon\]/i.test(String(name))) return 2;
  if (/\b(update|upd|patch|ud)\b/i.test(n)) return 1;
  const a = /\bA(\d{4}) V\d{4}\b/i.exec(n);   // sufixo de versão das cenas: A0100 = jogo, A0105 = patch
  if (a) return a[1] === '0100' ? 0 : 1;
  const v = /v ?0?(\d{1,2}) (\d{2,3})\b/i.exec(n);   // "v1.07", "Sonv_1.07"; v1.00 / v1.000 = jogo
  if (v && !(Number(v[1]) === 1 && Number(v[2]) === 0)) return 1;
  return 0;
}
export const byPkgRank = (a, b) => pkgRank(a) - pkgRank(b);
export function enqueueInstall(path, {auto} = {}) {
  if (tasks().some(t => t.type === 'install' && t.src === path && ['queued', 'running'].includes(t.state))) return false;
  const id = nextId();   // fora do queue.set: lá dentro o contador novo era sobrescrito pelo q antigo
  queue.set(q => ({...q, tasks: q.tasks.concat([{
    id, type: 'install', src: path, name: basename(path), dest: dirname(path), state: 'queued',
    written: 0, total: 0, status: '', error: '', auto: !!auto, created: Date.now(),
  }])}));
  return true;
}

function fsChanged() { try { ui.set({fsTick: (ui.get().fsTick || 0) + 1}); } catch (_) { /* sem tela */ } }

// Tira todos os arquivos de dentro de `dir` (em qualquer nível) e os põe soltos em `target`;
// nome repetido ganha " (1)", nada é sobrescrito. As pastas que ficarem vazias são apagadas.
// Cede a vez a cada 40 arquivos para não travar a tela e a música. Devolve quantos moveu.
export async function flattenInto(dir, target, out) {
  const files = [], dirs = [];
  const walk = d => {
    let list = [];
    try { list = FileSystem.readDir(d); } catch (_) { return; }
    for (const e of list) {
      const full = `${d}/${e.name}`;
      if (e.isDirectory) { dirs.push(full); walk(full); } else files.push(full);
    }
  };
  walk(dir);
  let moved = 0;
  for (const f of files) {
    if (dirname(f) === target) continue;   // já está solto no destino
    try { const to = unique(`${target}/${basename(f)}`); FileSystem.rename(f, to); moved++; if (out) out.push(to); } catch (_) { /* fica onde está */ }
    if (moved % 40 === 0) await new Promise(r => setTimeout(r, 0));
  }
  // Apaga de baixo para cima só as pastas vazias (a de origem também, se não for o próprio destino).
  for (const d of dirs.reverse().concat(dir === target ? [] : [dir])) {
    try { if (!FileSystem.readDir(d).length) await removeSafely(d); } catch (_) { /* deixa */ }
  }
  fsChanged();
  return moved;
}

export function enqueueCopy(src, destDir, move) {
  const id = nextId();   // fora do queue.set: lá dentro o contador novo era sobrescrito pelo q antigo
  queue.set(q => ({...q, tasks: q.tasks.concat([{
    id, type: move ? 'move' : 'copy', src, name: basename(src), dest: destDir, state: 'queued',
    written: 0, total: 0, error: '', created: Date.now(),
  }])}));
}

export function watchItem(kind, id, name, dest, opts, prov = 'torbox') {
  queue.set(q => ({...q, watches: q.watches.filter(w => !((w.provider || 'torbox') === prov && w.kind === kind && w.id === id))
    .concat([{provider: prov, kind, id, name, dest, ...opts, since: Date.now()}])}));
}

/* ---------- execução ---------- */
// Duas vagas: um download (cj) e uma tarefa de disco (ct: extrair, copiar, mover). Por padrão
// só uma roda por vez (o PS5 React recomenda não extrair enquanto baixa); com "Extrair durante
// o download" ligado, uma extração pode rodar junto com o download seguinte.
let cj = null;   // {id, handle, pausing?, cancelling?}
let ct = null;   // {id, handle}
let held = false;     // atualização do app em andamento: não começa nada novo
export function engineBusy() { return !!(cj || ct); }
export function holdEngine(on) { held = on; }
let lastWritten = 0, lastAt = 0;

export function jobAction(id, action) {
  const job = jobs().find(j => j.id === id);
  if (!job) return;
  if (action === 'pause') {
    if (cj && cj.id === id) { cj.pausing = true; if (cj.handle) cj.handle.cancel(); }
    else if (job.state === 'queued') patchJob(id, {state: 'paused'});
  } else if (action === 'resume') {
    if (job.state === 'paused' || job.state === 'error') patchJob(id, {state: 'queued', error: ''});
  } else if (action === 'cancel') {
    if (cj && cj.id === id) { cj.cancelling = true; if (cj.handle) cj.handle.cancel(); return; }
    discardPartial(job);
    queue.set(q => ({...q, jobs: q.jobs.filter(j => j.id !== id)}));
  } else if (action === 'remove') {
    queue.set(q => ({...q, jobs: q.jobs.filter(j => j.id !== id)}));
  } else if (action === 'first') {
    queue.set(q => ({...q, jobs: [job].concat(q.jobs.filter(j => j.id !== id))}));
  }
}

export function taskAction(id, action) {
  const task = tasks().find(t => t.id === id);
  if (!task) return;
  if (action === 'cancel' && ct && ct.kind === 'batch' && ct.ids.includes(id)) {
    ct.ids = ct.ids.filter(x => x !== id);
    if (!ct.ids.length) ct = null;
    endProgress(id);
    patchTask(id, {state: 'canceled', error: 'Parei de acompanhar; o instalador e o console seguem sozinhos.'});
    return;
  }
  if (action === 'cancel' && ct && ct.id === id) { ct.handle.cancel(); return; }
  if (action === 'cancel' && task.state === 'queued') patchTask(id, {state: 'canceled'});
  if (action === 'retry') patchTask(id, {state: 'queued', error: ''});
  if (action === 'remove' && task.state !== 'running') queue.set(q => ({...q, tasks: q.tasks.filter(t => t.id !== id)}));
}

export function clearFinished() {
  queue.set(q => ({...q, jobs: q.jobs.filter(j => j.state !== 'done'),
    tasks: q.tasks.filter(t => !['done', 'canceled'].includes(t.state))}));
}

// Apaga o pedaço baixado e, depois, as pastas que ficaram vazias por causa dele (a pasta do
// torrent, por exemplo), subindo até a pasta de destino escolhida — que nunca é apagada.
function discardPartial(job) {
  const removals = [];
  for (const s of ['.part', '.resume']) {
    try { if (FileSystem.exists(job.path + s)) removals.push(removeSafely(job.path + s, {background: true}).catch(() => {})); } catch (_) { /* nada */ }
  }
  Promise.all(removals).then(() => pruneEmpty(dirname(job.path), job.root || config.get().defaultDest)).catch(() => {});
}

async function pruneEmpty(dir, root) {
  root = String(root || '').replace(/\/+$/, '');
  // Nunca apaga a própria raiz; /data ou /mnt/usb0 como raiz valem (só as subpastas somem).
  if (!root || root.split('/').length < 2 || /^\/(mnt|user|system\w*)?$/.test(root)) return;
  while (dir.startsWith(`${root}/`) && dir !== root) {
    let entries;
    try { entries = FileSystem.readDir(dir); } catch (_) { return; }
    if (entries.length) return;
    // outro item da fila ainda vai gravar aqui: deixa a pasta
    if (jobs().some(j => j.state !== 'done' && j.path.startsWith(`${dir}/`))) return;
    try { await removeSafely(dir); } catch (_) { return; }
    dir = dirname(dir);
  }
}

function permalink(job) {
  const id = {torrents: 'torrent_id', usenet: 'usenet_id', webdl: 'web_id'}[job.tbKind];
  const base = config.get().apiBase || 'https://api.torbox.app/v1/api';
  return `${base}/${job.tbKind}/requestdl?token=${encodeURIComponent(config.get().apiKey)}` +
    `&${id}=${job.itemId}&file_id=${job.fileId}&zip_link=false&redirect=true`;
}

async function startJob(job) {
  FileSystem.mkdir(dirname(job.path), {recursive: true});
  // outro download terminou com o mesmo nome depois que este entrou na fila: escolhe outro nome
  if (FileSystem.exists(job.path) && !FileSystem.exists(`${job.path}.part`)) {
    const path = unique(job.path);
    patchJob(job.id, {path, name: basename(path)});
    job = {...job, path, name: basename(path)};
  }
  const free = (() => { try { return FileSystem.diskUsage(dirname(job.path)).free; } catch (_) { return -1; } })();
  // Uma extração rodando junto ainda vai gravar (total - written) no disco: reserva esse espaço também.
  const ext = ct ? tasks().find(t => t.id === ct.id && t.type === 'extract') : null;
  const reserved = ext && ext.total > 0 ? Math.max(0, ext.total - (ext.written || 0)) : 0;
  if (job.size > 0 && free >= 0 && free < job.size - job.written + reserved + 64 * 1024 * 1024) {
    // com extração rodando, espera ela terminar em vez de dar erro
    if (reserved && free >= job.size - job.written + 64 * 1024 * 1024) return;
    patchJob(job.id, {state: 'error', error: `Espaço insuficiente: precisa ${fmt(job.size)}, livre ${fmt(free)}`});
    return;
  }
  let url = job.type === 'torbox' ? permalink(job) : job.url;
  if (job.type === 'debrid') {
    // Real-Debrid, AllDebrid e Premiumize geram o link direto na hora (eles expiram).
    const slot = {kind: 'job', id: job.id, handle: null};
    cj = slot;
    patchJob(job.id, {state: 'downloading', error: ''});
    let r;
    try { r = await provider(job.provider).resolve(job); } catch (e) { cj = null; throw e; }
    if (slot.cancelling) { cj = null; queue.set(q => ({...q, jobs: q.jobs.filter(j => j.id !== job.id)})); return; }
    if (slot.pausing) { cj = null; patchJob(job.id, {state: 'paused'}); return; }
    url = r.url;
    if (r.size && !job.size) { job = {...job, size: r.size}; patchJob(job.id, {size: r.size}); }
  }
  const handle = Downloads.enqueue({
    url,
    destination: job.path,
    connections: config.get().connections,
    resume: true,
    rejectHtml: true,
    ...(job.type !== 'direct' && job.size > 0 ? {expectedBytes: job.size} : {}),
  });
  cj = {kind: 'job', id: job.id, handle};
  lastWritten = job.written; lastAt = Date.now();
  patchJob(job.id, {state: 'downloading', error: '', started: Date.now()});
  const unsub = handle.subscribe(p => {
    const patch = {written: p.written || 0};
    if (p.total) patch.size = p.total;
    liveProgress('job', job.id, patch);
  });
  handle.done.then(() => {
    unsub();
    endProgress(job.id);
    cj = null;
    patchJob(job.id, {state: 'done', finished: Date.now()});
    const fresh = jobs().find(j => j.id === job.id);
    Notifications.show('Download concluído', fresh.name);
    toast(`Download concluído: ${fresh.name}`, 'ok');
    afterDownload(fresh);
  }, error => {
    unsub();
    endProgress(job.id);
    const c = cj; cj = null;
    if (c && c.cancelling) {
      discardPartial(job);
      queue.set(q => ({...q, jobs: q.jobs.filter(j => j.id !== job.id)}));
    } else if (c && c.pausing) {
      patchJob(job.id, {state: 'paused'});
    } else {
      const msg = friendlyDownloadError(error);
      patchJob(job.id, {state: 'error', error: msg});
      Notifications.show('Falha no download', job.name);
    }
  });
}

function friendlyDownloadError(error) {
  const m = String(error && error.message || error);
  if (/space|ENOSPC/i.test(m)) return 'Sem espaço no destino.';
  if (/already exists/i.test(m)) return 'Já existe um arquivo com esse nome no destino. Tente de novo.';
  if (/denied|expired|403|401/i.test(m)) return 'O serviço recusou o link (pode ter expirado). Aperte Retomar.';
  if (/html/i.test(m)) return 'O servidor mandou uma página em vez do arquivo.';
  if (/expected|size/i.test(m)) return 'O tamanho do arquivo não bate com o da nuvem. Tente de novo.';
  if (/resolve|connect|network|timed out/i.test(m)) return 'Sem conexão. Confira a internet do PS5.';
  return m;
}

function afterDownload(job) {
  // apaga da nuvem quando todos os arquivos daquele item terminaram
  if ((job.type === 'torbox' || job.type === 'debrid') && config.get().deleteFromCloud) {
    const prov = job.provider || 'torbox';
    const pending = jobs().some(j => (j.provider || 'torbox') === prov && j.tbKind === job.tbKind && j.itemId === job.itemId && j.state !== 'done');
    if (!pending) provider(prov).remove({provider: prov, kind: job.tbKind, id: job.itemId, name: job.itemName}).catch(() => {});
  }
  // .pkg baixado direto (sem compactado): instala se pedido.
  if (job.install && isPkg(job.path)) { enqueueInstall(job.path, {auto: true}); return; }
  if (!job.extract) return;
  const first = firstVolume(job.path);
  if (!first) return;
  const waiting = jobs().some(j => j.state !== 'done' && firstVolume(j.path) === first);
  if (waiting || !FileSystem.exists(first)) return;
  enqueueExtract(first, {...optFields(job), auto: true, root: job.root});
}

function passwordError(m) { return /password|passphrase|decrypt|encrypt/i.test(m); }

// Só os PKGs: tira os .pkg da pasta extraída (em qualquer nível), põe soltos em `target` e apaga
// a pasta extraída com o resto. Só mexe no que veio desta extração: o que já estava em `target`
// fica intacto. Sem nenhum .pkg, não apaga nada. Devolve os caminhos finais dos .pkg.
async function keepOnlyPkgs(dir, target) {
  const found = [];
  const walk = d => {
    let list = [];
    try { list = FileSystem.readDir(d); } catch (_) { return; }
    for (const e of list) {
      const full = `${d}/${e.name}`;
      if (e.isDirectory) walk(full); else if (isPkg(e.name)) found.push(full);
    }
  };
  walk(dir);
  if (!found.length) return [];
  const out = [];
  for (const f of found) {
    const to = unique(`${target}/${basename(f)}`);
    try { FileSystem.rename(f, to); out.push(to); } catch (_) { /* fica na pasta extraída, que então não é apagada */ }
  }
  if (out.length === found.length && dir !== target) await removeSafely(dir).catch(() => {});
  fsChanged();
  return out;
}

// Compactado dentro de compactado (release de cena: X.rar trazendo Y.rar + Y.r00…): sem .pkg na camada
// de fora, extrai os conjuntos de partes que vieram dentro, na mesma pasta, até 2 níveis.
function findArchives(dir, depth = 0) {
  let list = [];
  try { list = FileSystem.readDir(dir); } catch (_) { return []; }
  return list.flatMap(e => (e.isDirectory ? (depth < 3 ? findArchives(`${dir}/${e.name}`, depth + 1) : [])
    : archiveKind(e.name) === 'first' ? [`${dir}/${e.name}`] : []));
}

// Uma extração com as senhas salvas. true = deu certo; AbortError sobe (cancelar a tarefa).
async function runArchive(task, sources, destination) {
  for (const password of [''].concat(config.get().passwords || [])) {
    const handle = Archives.extract({sources, destination, maxBytes: 1024 ** 4, ...(password ? {password} : {})});
    ct = {kind: 'task', id: task.id, handle};
    const unsub = handle.subscribe(p => liveProgress('task', task.id, {written: p.written || 0, total: p.total || 0}));
    try {
      await handle.done;
      unsub(); endProgress(task.id); ct = null;
      return true;
    } catch (error) {
      unsub(); endProgress(task.id); ct = null;
      if (error && error.name === 'AbortError') throw error;
      const m = String(error && error.message || error);
      log('extract', `#${task.id} camada interna falhou: ${m}`);
      if (!passwordError(m)) return false;
    }
  }
  return false;
}

async function extractInner(task, dir) {
  for (let level = 0; level < 2; level++) {
    if (findPkgs(dir).length) return;
    const firsts = findArchives(dir);
    if (!firsts.length) return;
    for (const first of firsts) {
      const sources = volumes(first);
      const need = sources.reduce((n, x) => { const st = FileSystem.stat(x); return n + (st ? st.size : 0); }, 0);
      try {
        const {free} = FileSystem.diskUsage(dir);
        if (free < need) {
          log('extract', `#${task.id} sem espaço para a camada interna: precisa ${fmt(need)}, livre ${fmt(free)}`);
          toast(`Sem espaço para extrair o compactado de dentro: precisa ${fmt(need)}, livre ${fmt(free)}`, 'bad');
          return;
        }
      } catch (_) { /* sem como medir: tenta assim mesmo */ }
      const out = unique(`${dirname(first)}/${sanitize(stripArchive(basename(first)))}`);
      log('extract', `#${task.id} camada interna: ${first} (${sources.length} partes, ${fmt(need)})`);
      patchTask(task.id, {step: 'inner'});
      toast(`Extraindo o compactado de dentro: ${basename(first)}`, 'info');
      if (!(await runArchive(task, sources, out))) return;
      // As partes de dentro são só intermediárias: com "Apagar o compactado", vão embora.
      if (task.deleteArchive) for (const x of sources) await removeSafely(x).catch(() => {});
    }
  }
}

async function runExtract(task) {
  const sources = volumes(task.src);
  try { FileSystem.mkdir(task.dest, {recursive: true}); } catch (_) { /* o extrator avisa se não der */ }
  const dest = unique(`${task.dest}/${sanitize(stripArchive(basename(task.src)))}`);
  const passwords = [''].concat(config.get().passwords || []);
  patchTask(task.id, {state: 'running', step: 'extract', written: 0, error: ''});
  let lastError = '';
  for (const password of passwords) {
    const handle = Archives.extract({sources, destination: dest, maxBytes: 1024 ** 4, ...(password ? {password} : {})});
    ct = {kind: 'task', id: task.id, handle};
    const unsub = handle.subscribe(p => liveProgress('task', task.id, {written: p.written || 0, total: p.total || 0}));
    try {
      await handle.done;
      unsub(); endProgress(task.id); ct = null;
      await extractInner(task, dest);
      if (task.deleteArchive) {
        // Sem o compactado, a pasta do torrent que o download criou (ex.: "X.7z/X.7z") fica vazia: apaga.
        const gone = sources.map(s => removeSafely(s, {background: true}).catch(() => {}));
        Promise.all(gone).then(() => pruneEmpty(dirname(task.src), task.root || config.get().defaultDest)).catch(() => {});
      }
      let result = dest, pkgs = [];
      if (task.pkgOnly) {
        pkgs = await keepOnlyPkgs(dest, task.dest);
        if (pkgs.length) result = task.dest;
        else toast('Nenhum .pkg no compactado: mantive todos os arquivos.', 'info');
      }
      // sem subpastas: tudo solto na pasta escolhida
      if (!pkgs.length && task.flatten) {
        const moved = [];
        await flattenInto(dest, task.dest, moved); result = task.dest;
        if (task.install) pkgs = moved.filter(isPkg);
      } else if (task.install && !pkgs.length) pkgs = findPkgs(dest);
      patchTask(task.id, {state: 'done', result, pkgs, finished: Date.now()});
      Notifications.show('Extração concluída', basename(dest));
      toast(task.pkgOnly && pkgs.length ? `Extraído: ${pkgs.length} .pkg em ${task.dest}` : `Extraído: ${basename(dest)}`, 'ok');
      if (task.install) for (const p of pkgs.slice().sort((a, b) => pkgRank(basename(a)) - pkgRank(basename(b)))) enqueueInstall(p, {auto: true});
      return;
    } catch (error) {
      unsub(); endProgress(task.id); ct = null;
      lastError = String(error && error.message || error);
      if (error && error.name === 'AbortError') { patchTask(task.id, {state: 'canceled'}); return; }
      if (!passwordError(lastError)) break;
    }
  }
  let msg = lastError;
  if (passwordError(lastError)) {
    msg = (config.get().passwords || []).length ? 'Nenhuma das senhas cadastradas funcionou.' :
      'Arquivo com senha: cadastre a senha em Ajustes e tente de novo.';
    if (/not supported|unsupported/i.test(lastError)) msg = 'Este tipo de arquivo com senha ainda não é suportado.';
  } else if (/missing|truncat|volume/i.test(lastError)) msg = 'Arquivo incompleto ou faltando partes.';
  patchTask(task.id, {state: 'error', error: msg});
  Notifications.show('Falha ao extrair', task.name);
}

// .pkg dentro de uma pasta (sem descer mais que 3 níveis), para instalar o que veio de uma extração.
function findPkgs(dir, depth = 0) {
  let list = [];
  try { list = FileSystem.readDir(dir); } catch (_) { return []; }
  return list.flatMap(e => (e.isDirectory ? (depth < 3 ? findPkgs(`${dir}/${e.name}`, depth + 1) : []) : isPkg(e.name) ? [`${dir}/${e.name}`] : []));
}

const INSTALL_STATUS = {wait: 'Na fila do instalador', starting: 'Começando', checking: 'Conferindo', none: 'Esperando o console',
  transferring: 'Copiando para o console', promoting: 'Finalizando', playable: 'Pronto para jogar'};
export const installStatus = s => INSTALL_STATUS[s] || '';

// Erros do pkg-installer chegam como "<motivo> (0x<código>)": o motivo vira texto em português
// (chave de tradução) e o código vai em errorCode, mostrado ao lado na fila.
const installCode = m => (/\((0x[0-9a-f]{8})\)/i.exec(m) || [])[1] || '';
function friendlyInstallError(m) {
  const msg = /pkg-installer\.elf (could not be opened|is missing)/i.test(m) ? 'O instalador do Nimbo não está na pasta do app. Reinstale o Nimbo.'
    : /port 9021|did not answer|could not be sent|ECONNREFUSED/i.test(m) ? 'O carregador de payloads (porta 9021) não respondeu. Ative o etaHEN ou o elfldr e tente de novo.'
    : /space|ENOSPC/i.test(m) ? 'Sem espaço no console para instalar.'
    : /already/i.test(m) ? 'Este jogo (ou esta versão) já está instalado.'
    : /not a PS4 or PS5 package/i.test(m) ? 'O arquivo não é um pacote de PS4/PS5 (pode estar incompleto).'
    : /path is not allowed/i.test(m) ? 'O .pkg precisa estar em /data, /mnt/usb ou /mnt/ext.'
    : /could not be opened/i.test(m) ? 'Não consegui abrir o .pkg.'
    : /refused the package/i.test(m) ? 'O console recusou o pacote (PKG fake precisa do kstuff ativo).'
    : /did not start installing/i.test(m) ? 'O console não começou a instalar. Atualização ou DLC precisa do jogo instalado antes.'
    : /stopped answering/i.test(m) ? 'O instalador parou de responder. Confira em Downloads do PS5.'
    : /preview|desktop|not supported/i.test(m) ? 'A instalação só funciona no PS5.'
    : '';
  return msg || m;
}
const stripPkg = n => String(n).replace(/\.f?pkg$/i, '');

/* ---------- instalação em lista, em segundo plano ----------
   O Nimbo manda ao carregador (9021) o próprio pkg-installer.elf com a lista de .pkg da fila (jogo,
   depois atualização, depois DLC). O instalador roda por conta própria e grava o andamento de cada
   pacote num arquivo em INSTALL_DIR; o Nimbo só lê esses arquivos. Assim fechar o app não para a
   instalação (antes o instalador morria sem o socket e o console cancelava) e reabrir não reinstala. */
// Na prévia do PC não há /data: a pasta fica nos dados do app (o carregador falso de tools/ escreve lá).
const INSTALL_DIR = Platform.OS === 'ps5' ? '/data/nimbo-settings/installs' : `${FileSystem.dataDir}/fake-installs`;
const statusPath = id => `${INSTALL_DIR}/${id}.txt`;
let lastPoll = 0;

function readInstallStatus(id) {
  try {
    const st = FileSystem.stat(statusPath(id));
    if (!st) return null;
    const line = FileSystem.readFile(statusPath(id)).split('\n')[0];
    const m = /^(\w+) (\d+) (\d+) ([0-9a-f]{8}) ([^|]*)\|([^|]*)\|(.*)$/.exec(line);
    if (!m) return {state: 'run', at: st.modified};
    return {state: m[1], done: Number(m[2]), total: Number(m[3]), code: m[4], step: m[5], cid: m[6], reason: m[7], at: st.modified};
  } catch (_) { return null; }
}

function startInstallBatch() {
  const queued = tasks().filter(t => t.state === 'queued' && t.type === 'install')
    .map((t, k) => [t, k]).sort((a, b) => pkgRank(a[0].name) - pkgRank(b[0].name) || a[1] - b[1]).map(x => x[0]);
  const items = [];
  let size = 16;
  for (const t of queued) {
    if (!FileSystem.exists(t.src)) { patchTask(t.id, {state: 'error', error: 'O arquivo .pkg não existe mais.'}); continue; }
    const entry = `${t.src}\n${stripPkg(t.name).replace(/\n/g, ' ')}\n${statusPath(t.id)}\n`;
    if (items.length >= 32 || size + entry.length > 3900) break;   // o pedido ao carregador vai até 4 KiB
    items.push([t, entry]); size += entry.length;
  }
  if (!items.length) return;
  try { FileSystem.mkdir(INSTALL_DIR, {recursive: true}); } catch (_) { /* o instalador avisa */ }
  for (const [t] of items) { try { FileSystem.remove(statusPath(t.id)); } catch (_) { /* não havia */ } }
  const request = `PKI2\n${items.length}\n${items.map(x => x[1]).join('')}`;
  log('install', `lista com ${items.length}: ${items.map(([t]) => `#${t.id} ${t.name}`).join(', ')}`);
  const r = Payloads.send(`${FileSystem.appDir}/pkg-installer.elf`, {port: 9021, request, answer: true});
  if (!r || !r.ok) {
    const raw = String((r && r.error) || 'loader');
    log('install', `carregador recusou a lista: ${raw}`);
    for (const [t] of items) patchTask(t.id, {state: 'error', error: friendlyInstallError(raw), errorRaw: raw}, {raw: true});
    return;
  }
  const now = Date.now();
  for (const [t] of items) patchTask(t.id, {state: 'running', written: 0, total: 0, status: 'wait', error: '', batchAt: now});
  ct = {kind: 'batch', ids: items.map(([t]) => t.id), sentAt: now};
}

function pollInstallBatch() {
  const now = Date.now();
  if (now - lastPoll < 1000) return;
  lastPoll = now;
  let newest = 0;
  const left = [];
  for (const id of ct.ids) {
    const task = tasks().find(t => t.id === id);
    if (!task || task.state !== 'running') continue;
    const s = readInstallStatus(id);
    if (!s) { left.push(id); continue; }
    newest = Math.max(newest, s.at || 0);
    if (s.state === 'ok') {
      endProgress(id);
      patchTask(id, {state: 'done', status: 'playable', result: task.src, finished: now});
      Notifications.show('Instalação concluída', task.name);
      toast(`Instalado: ${task.name}`, 'ok');
    } else if (s.state === 'fail') {
      endProgress(id);
      log('install', `#${id} falhou: ${s.reason} (0x${s.code})`);
      patchTask(id, {state: 'error', error: friendlyInstallError(s.reason || 'The install failed.'), errorCode: s.code !== '00000000' ? `0x${s.code}` : '', errorRaw: s.reason}, {raw: true});
      Notifications.show('Falha ao instalar', task.name);
    } else {
      if (s.state === 'run' && s.step !== task.lastStep) { log('install', `#${id} status=${s.step} ${s.done}/${s.total} ${s.cid}`); patchTask(id, {lastStep: s.step}); }
      liveProgress('task', id, {written: s.done || 0, total: s.total || 0, status: s.state === 'wait' ? 'wait' : s.step});
      left.push(id);
    }
  }
  ct.ids = left;
  if (!left.length) { ct = null; return; }
  // O instalador regrava o arquivo do pacote atual a cada segundo. 45 s sem nada novo: ele parou
  // (console reiniciado, carregador fechado). Os que sobraram viram erro, com "Tentar de novo".
  if (now - Math.max(newest, ct.sentAt) > 45000) {
    log('install', `instalador sem notícias há 45 s: ${left.map(id => `#${id}`).join(', ')}`);
    for (const id of left) { endProgress(id); patchTask(id, {state: 'error', error: 'O instalador parou de responder (o console reiniciou?). Tente de novo.'}); }
    ct = null;
  }
}

async function runInstall(task) {
  if (!FileSystem.exists(task.src)) { patchTask(task.id, {state: 'error', error: 'O arquivo .pkg não existe mais.'}); return; }
  const st = FileSystem.stat(task.src);
  log('install', `#${task.id} começando: ${task.src} (${st ? fmt(st.size) : '?'})`);
  patchTask(task.id, {state: 'running', written: 0, total: 0, status: '', error: ''});
  let handle;
  try { handle = Packages.install({path: task.src, name: stripPkg(task.name)}); } catch (e) {
    const raw = String(e && e.message || e);
    log('install', `#${task.id} recusado ao chamar Packages.install: ${raw}`);
    patchTask(task.id, {state: 'error', error: friendlyInstallError(raw), errorCode: installCode(raw), errorRaw: raw}, {raw: true}); return;
  }
  ct = {kind: 'task', id: task.id, handle};
  let lastStatus = '';
  const unsub = handle.subscribe(p => {
    if (p.status !== lastStatus) { lastStatus = p.status; log('install', `#${task.id} status=${p.status || '-'} ${p.written || 0}/${p.total || 0}${p.contentId ? ` ${p.contentId}` : ''}`); }
    liveProgress('task', task.id, {written: p.written || 0, total: p.total || 0, status: p.status || ''});
  });
  try {
    await handle.done;
    unsub(); endProgress(task.id); ct = null;
    patchTask(task.id, {state: 'done', status: 'playable', result: task.src, finished: Date.now()});
    Notifications.show('Instalação concluída', task.name);
    toast(`Instalado: ${task.name}`, 'ok');
  } catch (error) {
    unsub(); endProgress(task.id); ct = null;
    if (error && error.name === 'AbortError') {
      patchTask(task.id, {state: 'canceled', error: 'Parei de acompanhar; o console pode terminar a instalação sozinho.'});
      return;
    }
    const raw = String(error && error.message || error);
    let snap = null;
    try { snap = handle.snapshot ? handle.snapshot() : null; } catch (_) { /* sem snapshot */ }
    log('install', `#${task.id} falhou: ${raw}`, snap ? `· snapshot ${JSON.stringify(snap)}` : '');
    patchTask(task.id, {state: 'error', error: friendlyInstallError(raw), errorCode: installCode(raw), errorRaw: raw}, {raw: true});
    Notifications.show('Falha ao instalar', task.name);
  }
}

async function runCopy(task) {
  const target = unique(`${task.dest}/${basename(task.src)}`);
  patchTask(task.id, {state: 'running', written: 0, error: ''});
  if (task.type === 'move') {
    try { FileSystem.rename(task.src, target); patchTask(task.id, {state: 'done', result: target}); return; } catch (_) { /* outro disco: copia */ }
  }
  const handle = FileSystem.copyAsync(task.src, target, {verify: true, resume: true});
  ct = {kind: 'task', id: task.id, handle};
  const unsub = handle.subscribe(p => liveProgress('task', task.id, {written: p.written || 0, total: p.total || 0}));
  try {
    await handle.done;
    unsub(); endProgress(task.id);
    if (task.type === 'move') await removeSafely(task.src);
    patchTask(task.id, {state: 'done', result: target});
    toast(`${task.type === 'move' ? 'Movido' : 'Copiado'}: ${task.name}`, 'ok');
  } catch (error) {
    patchTask(task.id, {state: error && error.name === 'AbortError' ? 'canceled' : 'error', error: String(error && error.message || error)});
  } finally {
    unsub(); endProgress(task.id); ct = null;
  }
}

/* ---------- laço principal ---------- */
// Um erro inesperado não pode deixar o item preso em "rodando" nem travar a fila.
function guard(promise, patch, slot) {
  Promise.resolve(promise).catch(error => {
    if (slot === 'job') cj = null; else ct = null;
    log('erro', `inesperado na vaga ${slot}:`, error, error && error.stack ? error.stack : '');
    patch({state: 'error', error: String(error && error.message || error) || 'Erro inesperado'});
  });
}
let awake = false;
function setAwake(on) {
  if (on !== awake) { awake = on; try { Power.keepAwake(on && config.get().keepAwake); } catch (_) { /* desktop */ } }
}

function step() {
  flushProgress();
  if (ct && ct.kind === 'batch') pollInstallBatch();
  // velocidade
  if (cj) {
    const job = jobs().find(j => j.id === cj.id);
    const now = Date.now();
    if (job && now - lastAt >= 900) {
      const inst = (job.written - lastWritten) * 1000 / (now - lastAt);
      ui.set({speed: ui.get().speed ? ui.get().speed * 0.6 + inst * 0.4 : inst});
      lastWritten = job.written; lastAt = now;
    }
  } else if (ui.get().speed) ui.set({speed: 0});

  if (cj || ct) { setAwake(true); return; }
  if (held || fsBusy()) return;   // disco preso numa exclusão (ou o app se atualizando): começa depois
  // Uma coisa por vez. O SDK pede para não extrair durante download: o limite de memória do
  // descompactador (64 MiB) supõe que nada grande roda junto.
  let task = tasks().find(t => t.state === 'queued');
  // Entre as instalações na fila, jogo antes de atualização e de DLC (que dependem dele): sem o
  // jogo instalado, o console aceita o patch e fica parado em "none" para sempre.
  if (task && task.type === 'install') {
    task = tasks().filter(t => t.state === 'queued' && t.type === 'install')
      .reduce((best, t) => (pkgRank(t.name) < pkgRank(best.name) ? t : best), task);
  }
  if (task) {
    setAwake(true);
    if (task.type === 'install') { startInstallBatch(); return; }
    const run = task.type === 'extract' ? runExtract : runCopy;
    guard(run(task), p => patchTask(task.id, p), 'task');
    return;
  }
  const job = jobs().find(j => j.state === 'queued');
  if (job) { setAwake(true); guard(startJob(job), p => patchJob(job.id, p), 'job'); return; }
  setAwake(false);
}

let watchBusy = false;
async function checkWatches() {
  const ws = queue.get().watches;
  if (!ws.length || watchBusy) return;
  watchBusy = true;
  try {
    const provs = [...new Set(ws.map(w => w.provider || 'torbox'))];
    for (const pid of provs) {
      const p = provider(pid);
      if (!p.linked()) continue;
      const list = await p.list().catch(() => []);
      for (const w of ws.filter(x => (x.provider || 'torbox') === pid)) {
        let item = list.find(i => i.kind === w.kind && String(i.id) === String(w.id)) ||
          (w.name ? list.find(i => i.ready && i.name === w.name) : null);   // Premiumize troca o id ao terminar
        if (!item || !item.ready) continue;
        if (item.needsFiles) item = await p.details(item).catch(() => null);
        if (!item || !item.files.length) continue;
        enqueueTorbox(item, item.files, w.dest, w);
        queue.set(q => ({...q, watches: q.watches.filter(x => x !== w && !((x.provider || 'torbox') === pid && x.kind === w.kind && x.id === w.id))}));
        Notifications.show(`Pronto no ${p.name}`, item.name);
        toast(`Pronto no ${p.name}, baixando: ${item.name}`, 'ok');
      }
    }
  } finally { watchBusy = false; }
}

export function applyRateLimit() {
  const {speedLimitOn, speedLimitMB} = config.get();
  try { Downloads.setRateLimit(speedLimitOn ? Math.round(speedLimitMB * 1024 * 1024) : 0); } catch (_) { /* host antigo */ }
}

export function startEngine() {
  // o app foi fechado no meio de algo: volta para a fila
  queue.set(q => ({
    ...q,
    jobs: q.jobs.map(j => (j.state === 'downloading' ? {...j, state: 'queued'} : j)),
    // Instalação da lista (batchAt) segue sozinha com o app fechado: volta a ser acompanhada pelos arquivos.
    // A antiga (sem lista) não volta sozinha: o console pode ter terminado (ou ainda estar) instalando.
    tasks: q.tasks.map(t => (t.state !== 'running' ? t : t.type === 'install'
      ? (t.batchAt ? t : {...t, state: 'error', error: 'O app fechou durante a instalação. Confira na tela inicial ou tente de novo.'})
      : {...t, state: 'queued'})),
  }));
  const resumed = queue.get().tasks.filter(t => t.state === 'running' && t.type === 'install' && t.batchAt);
  if (resumed.length) {
    ct = {kind: 'batch', ids: resumed.map(t => t.id), sentAt: Date.now()};
    log('install', `acompanhando de novo ${resumed.length} instalação(ões) da lista`);
  }
  applyRateLimit();
  setInterval(step, 500);
  setInterval(checkWatches, 20000);
}

export function fmt(bytes) {
  if (bytes == null || bytes < 0) return '?';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0, b = bytes;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return `${i ? b.toFixed(b >= 100 ? 0 : 1) : b} ${u[i]}`;
}
export const fmtSpeed = b => `${fmt(b || 0)}/s`;
export function fmtEta(s) {
  if (!(s > 0) || !isFinite(s)) return '';
  s = Math.round(s);
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
}
