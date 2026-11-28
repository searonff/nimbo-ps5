// Registro do app: últimas linhas na memória (lidas pela rota /api/log do servidor do celular)
// e cópia em arquivo, para diagnosticar falhas sem precisar ver a tela do PS5.
// Grava em lote a cada 2 s com appendFile (sem sync), para não travar a tela nem a música.
import {DeviceInfo, FileSystem, Platform} from '@ps5-react/core';

const MAX_LINES = 2000;
const DIR = Platform.OS === 'ps5' ? '/data/nimbo-settings' : FileSystem.dataDir;
export const LOG_FILE = `${DIR}/nimbo.log`;
const MAX_FILE = 2 * 1024 * 1024;   // passou disso, o arquivo antigo vira nimbo.old.log

const lines = [];
let pending = [];
let timer = null;

function fmt(v) {
  if (v instanceof Error) return `${v.name}: ${v.message}`;
  if (v && typeof v === 'object') { try { return JSON.stringify(v); } catch (_) { return String(v); } }
  return String(v);
}

function flush() {
  timer = null;
  if (!pending.length) return;
  const text = pending.join('\n') + '\n';
  pending = [];
  try {
    const st = FileSystem.stat(LOG_FILE);
    if (st && st.size > MAX_FILE) FileSystem.rename(LOG_FILE, `${DIR}/nimbo.old.log`);
  } catch (_) { /* segue gravando no mesmo */ }
  try { FileSystem.mkdir(DIR, {recursive: true}); FileSystem.appendFile(LOG_FILE, text); } catch (_) { /* sem disco: fica só na memória */ }
}

// "dd/mm HH:MM:SS" na hora do console (fuso pelo DeviceInfo.utcOffset), a partir de Date.now():
// o QuickJS do SDK não tem objetos Date. Antes era UTC e parecia horário errado.
const p2 = n => String(n).padStart(2, '0');
function offsetMin(ms) { try { return DeviceInfo.utcOffset ? DeviceInfo.utcOffset(ms) || 0 : 0; } catch (_) { return 0; } }
function stamp(ms) {
  const local = ms + offsetMin(ms) * 60000;
  const s = Math.floor(local / 1000);
  // Dias desde 1970 → dia/mês (algoritmo civil de Howard Hinnant).
  const z = Math.floor(s / 86400) + 719468;
  const doe = z - Math.floor(z / 146097) * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  return `${p2(d)}/${p2(m)} ${p2(Math.floor(s / 3600) % 24)}:${p2(Math.floor(s / 60) % 60)}:${p2(s % 60)}`;
}

export function log(tag, ...args) {
  const line = `${stamp(Date.now())} [${tag}] ${args.map(fmt).join(' ')}`;
  lines.push(line);
  if (lines.length > MAX_LINES) lines.splice(0, lines.length - MAX_LINES);
  pending.push(line);
  if (!timer) timer = setTimeout(flush, 2000);
}

// Últimas `n` linhas (todas, sem n), uma por linha.
export function logText(n) {
  const k = n > 0 ? Math.min(n, lines.length) : lines.length;
  return lines.slice(lines.length - k).join('\n') + '\n';
}

export function flushLog() { if (timer) { clearTimeout(timer); flush(); } }

// console.log/warn/error também entram no registro (o console do PS5 não é visível).
for (const level of ['log', 'warn', 'error']) {
  try {
    const orig = console[level];
    console[level] = (...args) => {
      log(level === 'log' ? 'console' : level, ...args);
      try { if (orig) orig.apply(console, args); } catch (_) { /* sem console */ }
    };
  } catch (_) { /* console somente leitura */ }
}

log('app', `Nimbo iniciado · ${Platform.OS}`);
