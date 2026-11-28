// Nimbo V2 — gerenciador de downloads da nuvem (TorBox, Real-Debrid, AllDebrid, Premiumize), nativo para PS5 (PS5 React).
import {useEffect, useState, Component} from 'react';
import {AppRegistry, View, Text, Image, FocusScope, ScrollView, VirtualList, Screens, Screen, useIsScreenActive, useFocus, Sound, BackHandler, Keyboard, Notifications, Svg, Circle, Line, Path, Platform, FileSystem} from '@ps5-react/core';
import {useRef} from 'react';
import icon from './sce_sys/icon0.png';
import {useInterfaceSounds} from './sounds.js';
import {config, queue, ui, useStore, toast} from './src/store.js';
import {Background, Speed, Hints, Ring, Bar, Pill, Button, Cover, Toast, hue, hsl, Flag, releaseInfo, TYPE_COLOR, ButtonGlyph} from './src/ui.jsx';
import {ItemSheet, FolderSheet, ConnectSheet, ServicesSheet, ServiceBadge, ConfirmSheet, Sheet, LangSheet, PasswordsSheet, NotesSheet, FILE_MODES, fileMode, nextFileMode, modeFields} from './src/sheets.jsx';
import {PROVIDERS, provider, linkedProviders, listAll as listClouds, jobOf, itemKey} from './src/debrid/index.js';
import {QR} from './src/qr.jsx';
import {Files, Storage} from './src/manage.jsx';
import {startPhone, phoneInfo} from './src/phone.js';
import {log, flushLog} from './src/log.js';
import {drives} from './src/drives.js';
import {startEngine, jobAction, taskAction, clearFinished, fmt, fmtSpeed, fmtEta, applyRateLimit, friendlyError, enqueueTorbox, defaultOpts, installStatus, dirname} from './src/engine.js';
import {BackgroundMusic, MUSIC_CREDIT} from './src/music.jsx';
import {startLightBar, resetLightBar, testLightBar} from './src/lightbar.js';
import {APP_VERSION, REPO_URL, checkUpdate, installUpdate, updateRunning, installDir, fetchNotes} from './src/update.js';
import {engineBusy, extractLabel} from './src/engine.js';

// v2.0.1: música mais baixa também para quem já tinha a configuração salva
if (!config.get().volumeV2) config.set({musicVolume: 0.3, volumeV2: true});
import * as torbox from './src/torbox.js';
import {t, tn, LANGS, systemLang, fmtDate} from './src/i18n.js';
if (!config.get().lang) config.set({lang: systemLang()});

const TABS = [['home', 'Painel'], ['cloud', 'Nuvem'], ['downloads', 'Downloads'], ['files', 'Arquivos'], ['storage', 'Armazenamento'], ['settings', 'Ajustes'], ['about', 'Sobre']];

/* ---------- dados da nuvem compartilhados entre telas ---------- */
let cloudLoading = false;
export function loadCloud() {
  // Só na prévia do PC: sem conta conectada, usa fake-cloud.json da pasta de dados (para ver capas,
  // Painel e janelas sem serviço). No PS5 nunca entra aqui.
  if (!linkedProviders().length && Platform.OS !== 'ps5') {
    try { const p = `${FileSystem.dataDir}/fake-cloud.json`; if (FileSystem.exists(p)) ui.set({cloud: JSON.parse(FileSystem.readFile(p))}); } catch (_) { /* sem dados de teste */ }
    return;
  }
  if (cloudLoading || !linkedProviders().length) return;
  cloudLoading = true;
  listClouds().then(({items, errors}) => ui.set({cloud: items, cloudErrors: errors, cloudError: ''}), e => ui.set({cloudError: e.message}))
    .finally(() => { cloudLoading = false; });
}

// Touchpad desligado: deslizar o dedo movia o cursor sem querer. O host entrega cada toque por
// esta função global; trocada por uma vazia, o toque é ignorado (o clique do touchpad continua
// sendo um botão, sem uso no app).
globalThis.__ps5ReactTouch = () => {};

/* ---------- Painel ---------- */
// Linha de etapas: bolinha numerada + nome. Feita = verde com ✓; atual = cor da tarefa, maior,
// com "agora"; futura = apagada. Traço entre elas fica verde quando a etapa anterior terminou.
function Steps({steps, current, color}) {
  return (
    <View className="flex-row items-center gap-3">
      {steps.map((s, i) => {
        const done = i < current, now = i === current;
        const dot = now ? 34 : 28;
        return (
          <View key={s} className="flex-row items-center gap-3">
            <View className="flex-row items-center gap-2">
              <View className="items-center justify-center" style={{width: dot, height: dot, borderRadius: dot / 2,
                backgroundColor: done ? '#57d9a3' : now ? color : 'transparent', borderWidth: done || now ? 0 : 2, borderColor: '#4a5f80'}}>
                {done ? <Svg width={18} height={18} viewBox="0 0 26 26" style={{width: 18, height: 18}}><Path d="M6 13 L11 18 L20 8" stroke="#0b2a1c" strokeWidth="3.4" strokeLinecap="round" fill="none" /></Svg>
                  : <Text className="font-heavy text-cap" style={{color: now ? '#1a1300' : '#6f84a3'}}>{String(i + 1)}</Text>}
              </View>
              <View>
                <Text className={now ? 'font-heavy text-lead text-cloud' : done ? 'font-semi text-body text-ok' : 'font-semi text-body text-mist'}>{t(s)}</Text>
                {now ? <Text className="font-heavy text-xs2" style={{color}}>{t('agora')}</Text> : null}
              </View>
            </View>
            {i < steps.length - 1 ? <View style={{width: 36, height: 3, borderRadius: 2, backgroundColor: done ? '#57d9a3' : '#33476a'}} /> : null}
          </View>
        );
      })}
    </View>
  );
}

function Hero({onOpenCloud, onConnectPhone, onConnect, spot, onOpenItem}) {
  const linked = useStore(config, () => linkedProviders().length > 0);
  const jobs = useStore(queue, q => q.jobs);
  const tasks = useStore(queue, q => q.tasks);
  const speed = useStore(ui, s => s.speed);
  const job = jobs.find(j => j.state === 'downloading');
  const task = tasks.find(t => t.state === 'running');
  const waiting = jobs.filter(j => j.state === 'queued').length;

  if (job || task) {
    const isJob = !!job;
    const value = isJob ? (job.size ? job.written / job.size : 0) : (task.total ? task.written / task.total : 0);
    const name = isJob ? job.name : task.name;
    const eta = isJob && speed > 0 && job.size ? (job.size - job.written) / speed : 0;
    // Etapas: a atual em destaque; as anteriores marcadas como feitas.
    const inst = !isJob && task.type === 'install';
    const steps = isJob ? ['Baixar'].concat(job.extract ? ['Extrair'] : [], job.install ? ['Instalar'] : [], ['Pronto']) :
      task.type === 'extract' ? ['Baixar', 'Extrair'].concat(task.install ? ['Instalar'] : [], ['Pronto']) :
      inst ? (task.auto ? ['Baixar', 'Extrair', 'Instalar', 'Pronto'] : ['Instalar', 'Pronto']) : [task.type === 'move' ? 'Mover' : 'Copiar', 'Pronto'];
    const step = isJob ? 0 : task.type === 'extract' ? 1 : inst ? steps.indexOf('Instalar') : 0;
    const color = isJob ? '#ffc857' : inst ? '#57d9a3' : '#63b3ed';
    const pct = Math.floor(value * 100);
    return (
      <View className="flex-row gap-10 items-center rounded-3xl bg-glass border-2 border-line px-10 py-5">
        <Ring size={210} value={value} color={color} thick={16}>
          {/* Número grande e "%" menor ao lado: cabe folgado mesmo em 100. */}
          <View className="flex-row items-end">
            <Text className="font-heavy text-cloud" style={{fontSize: pct >= 100 ? 50 : 58, lineHeight: 64}}>{String(pct)}</Text>
            <Text className="font-heavy text-h2 text-mist" style={{marginBottom: 8, marginLeft: 2}}>%</Text>
          </View>
        </Ring>
        <View className="flex-1 gap-3">
          <Text className="font-semi text-body text-mist">{isJob ? (waiting ? t('Baixando agora · mais {n} na fila', {n: waiting}) : t('Baixando agora')) :
            t(task.type === 'extract' ? 'Extraindo agora' : inst ? 'Instalando agora' : 'Copiando agora')}</Text>
          <Text className="font-heavy text-h1 text-cloud" numberOfLines={2}>{name}</Text>
          <View className="flex-row flex-wrap gap-x-6 gap-y-1">
            {isJob ? <Text className="font-heavy text-lead text-sun">{fmtSpeed(speed)}</Text> : null}
            {eta ? <Text className="font-semi text-lead text-cloud">{/* "falta 1 min", "faltam 11 min" / "faltam 2 h": concorda com o número. */}{t(/^1 /.test(fmtEta(eta)) ? 'falta {a}' : 'faltam {a}', {a: fmtEta(eta)})}</Text> : null}
            {inst && installStatus(task.status) ? <Text className="font-heavy text-lead text-ok">{t(installStatus(task.status))}</Text> : null}
            <Text className="font-semi text-lead text-mist">{isJob ? t('{a} de {b}', {a: fmt(job.written), b: fmt(job.size)}) : (task.total ? t('{a} de {b}', {a: fmt(task.written), b: fmt(task.total)}) : task.written ? t('{a} extraídos', {a: fmt(task.written)}) : t('Lendo o arquivo…'))}</Text>
          </View>
          <Steps steps={steps} current={step} color={color} />
          <View className="flex-row gap-3 mt-2">
            {isJob ? <Button focusKey="hero-main" small label={t('Pausar')} onPress={() => jobAction(job.id, 'pause')} /> :
              <Button focusKey="hero-main" small label={t(inst ? 'Parar de acompanhar' : 'Cancelar')} onPress={() => taskAction(task.id, 'cancel')} />}
          </View>
        </View>
      </View>
    );
  }
  const done = jobs.filter(j => j.state === 'done').length;
  if (spot) {
    // Parado com algo pronto: o topo vira o próximo item, com "Baixar" já focado (um aperto e começa).
    const info = releaseInfo(spot.name, spot.files);
    const start = () => {
      if (spot.needsFiles || !(spot.files || []).length) { onOpenItem(spot); return; }   // RD/AD: a lista de arquivos vem ao abrir
      const c = config.get();
      const n = enqueueTorbox(spot, spot.files, c.defaultDest, defaultOpts(c));
      toast(n ? tn(n, '{n} arquivo na fila', '{n} arquivos na fila') : t('Esses arquivos já estão na fila'), n ? 'ok' : 'info');
    };
    return (
      <View className="flex-row gap-8 items-center rounded-3xl bg-glass border-2 border-line px-8 py-5">
        <Cover name={spot.name} files={spot.files} w={300} h={170} radius={16} />
        <View className="flex-1 gap-2">
          <Text className="font-semi text-body text-mist">{t('Pronto para baixar')}</Text>
          <Text className="font-heavy text-h1 text-cloud" numberOfLines={2}>{info.title}</Text>
          <Text className="font-semi text-lead text-mist">{[fmt(spot.size), ...info.tags].join(' · ')}</Text>
          <View className="flex-row gap-3 mt-2">
            <Button focusKey="hero-main" primary label={t('Baixar')} onPress={start} />
            <Button label={t('Ver detalhes')} onPress={() => onOpenItem(spot)} />
            <Button label={t('Abrir a nuvem')} onPress={onOpenCloud} />
          </View>
        </View>
      </View>
    );
  }
  return (
    <View className="flex-row gap-10 items-center rounded-3xl bg-glass border-2 border-line px-10 py-5">
      <Ring size={210} value={0} thick={16}>
        <Image source={icon} style={{width: 104, height: 104, borderRadius: 24}} />
      </Ring>
      <View className="flex-1 gap-3">
        <Text className="font-semi text-body text-mist">{t('Tudo em dia')}</Text>
        <Text className="font-heavy text-h1 text-cloud">{t('Nenhum download em andamento')}</Text>
        <Text className="font-semi text-lead text-mist">{done ? tn(done, '{n} concluído recentemente', '{n} concluídos recentemente') : t('Escolha algo da sua nuvem para baixar')}</Text>
        <View className="flex-row gap-3 mt-2">
          {linked ? <Button focusKey="hero-main" primary label={t('Abrir a nuvem')} onPress={onOpenCloud} />
            : <Button focusKey="hero-main" primary label={t('Conectar um serviço')} onPress={onConnect} />}
          <Button label={t('Usar pelo celular')} onPress={onConnectPhone} />
        </View>
      </View>
    </View>
  );
}

function UpNext() {
  const jobs = useStore(queue, q => q.jobs);
  const tasks = useStore(queue, q => q.tasks);
  const next = jobs.filter(j => ['queued', 'paused'].includes(j.state)).slice(0, 4);
  return (
    <View className="flex-1 gap-2 rounded-3xl bg-glass border-2 border-line px-6 py-4">
      <View className="flex-row items-center gap-3">
        <View className="flex-1"><Text className="font-heavy text-lead text-cloud">{t('A seguir')}</Text></View>
      </View>
      {next.length ? next.map((j, i) => (
        <View key={j.id} className="flex-row items-center gap-3">
          <View className="w-[26px] h-[26px] rounded-full items-center justify-center bg-shade"><Text className="font-heavy text-cap text-sun">{String(i + 1)}</Text></View>
          <View className="flex-1"><Text className="font-semi text-body text-cloud" numberOfLines={1}>{j.name}</Text></View>
          <Text className="font-semi text-cap text-mist">{fmt(j.size)}</Text>
          <Pill text={j.state === 'queued' ? 'Na fila' : 'Pausado'} tone="muted" />
        </View>
      )) : <Text className="font-body text-body text-mist">{t('A fila está vazia.')}</Text>}
    </View>
  );
}

function Drives() {
  const [list, setList] = useState(drives());
  useEffect(() => { const t = setInterval(() => setList(drives()), 10000); return () => clearInterval(t); }, []);
  // Quanto a fila ainda vai ocupar em cada unidade (o que falta baixar), para avisar antes de faltar espaço.
  const jobs = useStore(queue, q => q.jobs);
  const need = d => jobs.filter(j => ['queued', 'downloading', 'paused'].includes(j.state) && (j.path === d.path || String(j.path).startsWith(`${d.path}/`)))
    .reduce((n, j) => n + Math.max(0, (j.size || 0) - (j.written || 0)), 0);
  return (
    <View className="flex-1 gap-2 rounded-3xl bg-glass border-2 border-line px-6 py-4">
      <Text className="font-heavy text-lead text-cloud">{t('Unidades')}</Text>
      {list.map(d => (
        <View key={d.path} className="gap-2">
          <View className="flex-row justify-between">
            <Text className="font-semi text-body text-cloud">{t(d.label)}</Text>
            <Text className="font-semi text-body text-mist">{t(`${fmt(d.free)} livres de ${fmt(d.total)}`)}</Text>
          </View>
          <Bar value={(d.total - d.free) / d.total} color={d.free / d.total < 0.1 || need(d) > d.free ? 'bad' : 'sky'} h={12} />
          {need(d) ? <Text className={need(d) > d.free ? 'font-heavy text-cap text-bad' : 'font-semi text-cap text-mist'}>
            {need(d) > d.free ? t('A fila precisa de {a} e só há {b} livres', {a: fmt(need(d)), b: fmt(d.free)}) : t('A fila ainda vai ocupar {a}', {a: fmt(need(d))})}</Text> : null}
        </View>
      ))}
    </View>
  );
}

function CloudCard({item, onOpen, focusKey}) {
  const jobs = useStore(queue, q => q.jobs);
  const mine = jobs.filter(j => jobOf(j, item));
  const done = mine.length && mine.filter(j => j.state === 'done').length === (item.fileCount || item.files.length);
  const busy = mine.some(j => j.state !== 'done');
  return (
    <View focusKey={focusKey} onPress={() => onOpen(item)}
      className="w-[220px] rounded-2xl bg-haze border-[3px] border-transparent focused:border-sun focused:scale-105 transition-transform duration-150">
      <Cover name={item.name} files={item.files} w={214} h={132} radius={13} />
      {/* A capa já traz o título limpo; aqui só tamanho e situação. */}
      <View className="px-3 py-2 gap-1">
        <View className="flex-row gap-2 items-center">
          <Text className="font-semi text-cap text-mist">{fmt(item.size)}</Text>
          {done ? <Pill text={t('Já baixado')} tone="ok" /> : mine.some(j => j.state === 'downloading') ? <Pill text={t('Baixando')} tone="warn" /> : busy ? <Pill text={t('Na fila')} tone="run" /> :
            item.ready ? <Pill text={t('Pronto')} tone="ok" /> : <Pill text={`${Math.round(item.progress * 100)}%`} tone="warn" />}
        </View>
      </View>
    </View>
  );
}

function Home({openItem, goCloud, goDownloads, connectPhone, openConnect}) {
  const cloud = useStore(ui, s => s.cloud);
  const jobs = useStore(queue, q => q.jobs);
  const tasks = useStore(queue, q => q.tasks);
  // O que dá para fazer agora: pronto na nuvem e ainda não baixado nem na fila.
  const todo = (cloud || []).filter(it => it.ready && !jobs.some(j => jobOf(j, it)));
  const working = jobs.some(j => j.state === 'downloading') || tasks.some(x => x.state === 'running');
  const spot = !working && todo.length ? todo[0] : null;   // o mais recente vai para o destaque
  const rest = spot ? todo.slice(1) : todo;
  const failed = jobs.filter(j => j.state === 'error').length + tasks.filter(x => x.state === 'error').length;
  return (
    <ScrollView className="flex-1 px-10">
      <View className="gap-4 pb-24">
        {failed ? (
          <View className="flex-row items-center gap-4 rounded-2xl px-5 py-3 border-2 border-bad" style={{backgroundColor: 'rgba(255,122,122,0.10)'}}>
            <View className="flex-1"><Text className="font-heavy text-body text-cloud">{tn(failed, '{n} item precisa de atenção', '{n} itens precisam de atenção')}</Text></View>
            <Button small label={t('Ver em Downloads')} onPress={goDownloads} />
          </View>
        ) : null}
        <Hero onOpenCloud={goCloud} onConnectPhone={connectPhone} onConnect={openConnect} spot={spot} onOpenItem={openItem} />
        <View className="flex-row gap-6">
          <UpNext />
          <Drives />
        </View>
        {rest.length ? (
          <View className="gap-3">
            <View className="flex-row items-center gap-4">
              <View className="flex-1"><Text className="font-heavy text-lead text-cloud">{spot ? tn(rest.length, 'Mais {n} pronto para baixar', 'Mais {n} prontos para baixar') : tn(rest.length, '{n} pronto para baixar', '{n} prontos para baixar')}</Text></View>
              {rest.length > 5 ? <Button small label={t('Ver na Nuvem')} onPress={goCloud} /> : null}
            </View>
            <View className="flex-row gap-5">
              {rest.slice(0, 5).map(it => <CloudCard key={`${it.kind}:${it.id}`} focusKey={`card:${it.kind}:${it.id}`} item={it} onOpen={openItem} />)}
            </View>
          </View>
        ) : !spot && cloud && cloud.length ? <Text className="font-semi text-body text-mist">{t('Tudo o que está pronto na nuvem já foi baixado.')}</Text> : null}
      </View>
    </ScrollView>
  );
}

/* Se uma tela quebrar, mostra o erro em vez de ficar em branco. */
class Guard extends Component {
  constructor(props) { super(props); this.state = {error: null}; }
  static getDerivedStateFromError(error) { return {error}; }
  componentDidCatch(error) { console.log('[nimbo] tela quebrou:', error && error.stack || error); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <View className="px-10 gap-3 items-start">
        <Text className="font-heavy text-h2 text-bad">{t('Algo deu errado nesta tela')}</Text>
        <Text className="font-semi text-body text-mist">{t(String(this.state.error && this.state.error.message || this.state.error))}</Text>
        <Button primary label={t('Tentar de novo')} onPress={() => this.setState({error: null})} />
      </View>
    );
  }
}

/* ---------- Nuvem ---------- */
const KIND_LABEL = {torrents: 'Torrent', webdl: 'Web', usenet: 'Usenet'};
// Nuvem: lista + painel de 520 (tela 1920, margens de 40, 24 entre eles).
const CLOUD_PANEL_W = 520, CLOUD_LIST_W = 1840 - CLOUD_PANEL_W - 24;
// Busca da Nuvem: teclado do PS5; sem diferenciar maiúsculas nem acentos.
const fold = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
async function searchCloud() {
  const r = await Keyboard.open({title: t('Buscar na nuvem'), text: ui.get().cloudQuery || '', type: 'basic', maxLength: 100});
  if (r.status === 'done') ui.set({cloudQuery: (r.text || '').trim()});
}
const FILTERS = [['all', 'Todos'], ['ready', 'Prontos'], ['busy', 'Ainda na nuvem']];
const SORTS = [['recent', 'Mais recentes'], ['name', 'Nome'], ['size', 'Maiores']];

function Chip({label, on, onPress, focusKey}) {
  return (
    <View focusKey={focusKey} onPress={onPress}
      className={on ? 'px-4 h-[38px] justify-center rounded-full bg-sun border-2 border-transparent focused:border-cloud' : 'px-4 h-[38px] justify-center rounded-full bg-glass border-2 border-line focused:border-sun'}>
      <Text className={on ? 'font-heavy text-cap text-night' : 'font-heavy text-cap text-cloud'}>{t(label)}</Text>
    </View>
  );
}

function SearchGlyph() {
  return (
    <Svg width={30} height={30} viewBox="0 0 28 28" style={{width: 30, height: 30}}>
      <Circle cx="12" cy="12" r="7" stroke="#f2f5f9" strokeWidth="2.6" fill="none" />
      <Line x1="17.5" y1="17.5" x2="23" y2="23" stroke="#f2f5f9" strokeWidth="2.8" strokeLinecap="round" />
    </Svg>
  );
}

function Cloud({openItem, openConnect}) {
  const [limit, setLimit] = useState(40);
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState('recent');
  const linkedIds = useStore(config, () => linkedProviders().map(p => p.id).join(','));
  const linked = linkedIds ? linkedIds.split(',').map(provider) : [];
  const multi = linked.length > 1;
  const partial = useStore(ui, s => s.cloudErrors || {});
  const cloud = useStore(ui, s => s.cloud);
  const error = useStore(ui, s => s.cloudError);
  const query = useStore(ui, s => s.cloudQuery || '');
  const jobs = useStore(queue, q => q.jobs);
  if (!linked.length && !(Platform.OS !== 'ps5' && cloud)) return (
    <View className="px-10 gap-4 items-start">
      <Text className="font-heavy text-h1 text-cloud">{t('Conecte um serviço para ver sua nuvem')}</Text>
      <Text className="font-semi text-lead text-mist">{t('TorBox, Real-Debrid, AllDebrid ou Premiumize. Pode usar mais de um: a Nuvem junta todos.')}</Text>
      <Text className="font-semi text-lead text-mist">{t('O resto do app (Arquivos, Armazenamento, links diretos pelo celular) já funciona sem conta.')}</Text>
      <Button primary focusKey="cloud-connect" label={t('Conectar um serviço')} onPress={openConnect} />
    </View>
  );
  if (error) return (
    <View className="px-10 gap-4 items-start">
      <Text className="font-heavy text-h2 text-bad">{t('Não deu para carregar a nuvem')}</Text>
      <Text className="font-semi text-lead text-mist">{t(error)}</Text>
      <Button primary focusKey="cloud-retry" label={t('Tentar de novo')} onPress={() => { ui.set({cloudError: '', cloud: null}); loadCloud(); }} />
    </View>
  );
  if (!cloud) return <View className="px-10"><Text className="font-semi text-lead text-mist">{t('Carregando sua nuvem…')}</Text></View>;
  if (!cloud.length) return <View className="px-10"><Text className="font-semi text-lead text-mist">{t('Sua nuvem está vazia. Mande um link pelo celular.')}</Text></View>;
  const q = fold(query);
  let list = cloud.filter(it => (!q || fold(it.name).includes(q) || it.files.some(f => fold(f.short).includes(q))) &&
    (filter === 'all' || (filter === 'ready' ? it.ready : filter === 'busy' ? !it.ready : (it.provider || 'torbox') === filter)));
  if (sort === 'name') list = list.slice().sort((a, b) => fold(a.name).localeCompare(fold(b.name)));
  if (sort === 'size') list = list.slice().sort((a, b) => b.size - a.size);
  const shown = list.slice(0, limit);
  const nextSort = () => setSort(SORTS[(SORTS.findIndex(x => x[0] === sort) + 1) % SORTS.length][0]);
  // Contagem em cada filtro: dá para ver quanto está pronto sem trocar de filtro.
  const count = id => (id === 'all' ? cloud.length : id === 'ready' ? cloud.filter(x => x.ready).length : id === 'busy' ? cloud.filter(x => !x.ready).length : cloud.filter(x => (x.provider || 'torbox') === id).length);
  return (
    <View className="flex-1 px-10 flex-row gap-6">
      <View className="gap-3" style={{width: CLOUD_LIST_W}}>
        <View className="flex-row items-center gap-2">
          <View focusKey="cloud-search" onPress={searchCloud}
            className="flex-row items-center gap-2 pl-3 pr-4 h-[42px] rounded-full bg-haze2 border-[3px] border-transparent focused:border-sun">
            <SearchGlyph />
            <Text className={query ? 'font-heavy text-cap text-cloud' : 'font-heavy text-cap text-mist'}>{query ? `“${query}”` : t('Buscar')}</Text>
          </View>
          {query ? <Chip label={t('Limpar busca')} onPress={() => ui.set({cloudQuery: ''})} /> : null}
          <View className="w-[8px]" />
          {FILTERS.concat(multi ? linked.map(p => [p.id, p.name]) : []).map(([id, label]) => <Chip key={id} focusKey={`chip:${id}`} label={`${t(label)}  ${count(id)}`} on={filter === id} onPress={() => { setFilter(id); setLimit(40); }} />)}
          <View className="flex-1" />
          <Chip label={t(`Ordem: ${SORTS.find(x => x[0] === sort)[1]}`)} onPress={nextSort} />
        </View>
        {Object.keys(partial).map(pid => <Text key={pid} className="font-semi text-cap text-bad">{`${provider(pid).name}: ${t(partial[pid])}`}</Text>)}
        {!list.length ? <Text className="font-semi text-lead text-mist mt-4">{query ? t('Nada encontrado para “{q}”.', {q: query}) : t('Nenhum item neste filtro.')}</Text> : null}
        <ScrollView className="flex-1">
          <View className="pb-24">
            {/* VirtualList: só as linhas perto da tela ficam montadas (no máximo 128 <Svg> ao mesmo tempo).
                Largura explícita: sem ela cada linha ficava do tamanho do próprio nome. */}
            <VirtualList data={shown} keyExtractor={itemKey} itemHeight={76} rowGap={6}
              onEndReached={() => { if (list.length > limit) setLimit(n => n + 40); }} renderItem={({item: it}) => {
              const info = releaseInfo(it.name, it.files);
              const [label, tone] = cloudState(it, jobs);
              return (
                <View key={itemKey(it)} onPress={() => openItem(it)} onFocus={() => ui.set({cloudFocus: itemKey(it)})} style={{width: CLOUD_LIST_W}}
                  className="flex-row items-center gap-5 rounded-2xl bg-glass pl-3 pr-5 h-[76px] border-[3px] border-line focused:border-sun">
                  <Cover name={it.name} files={it.files} w={96} h={54} radius={10} />
                  <View className="flex-1 min-w-0"><Text className="font-heavy text-lead text-cloud" numberOfLines={1}>{info.title}</Text></View>
                  {multi ? <ServiceBadge p={provider(it.provider)} /> : null}
                  <View className="w-[90px]"><Text className="font-semi text-cap" style={{color: TYPE_COLOR[info.kind] || TYPE_COLOR.other}}>{t(info.label)}</Text></View>
                  <View className="w-[76px] items-end"><Text className="font-heavy text-cap text-cloud">{fmt(it.size)}</Text></View>
                  <View className="w-[80px] items-end"><Text className="font-semi text-cap text-mist">{tn(it.fileCount || it.files.length || 1, '{n} arquivo', '{n} arquivos')}</Text></View>
                  <View className="w-[140px] items-end"><Pill text={label} tone={tone} /></View>
                </View>
              );
            }} />
          </View>
        </ScrollView>
      </View>
      <CloudPanel list={shown} multi={multi} />
    </View>
  );
}

// Situação de um item da nuvem, num selo só: o que já foi feito no PS5 vence o estado na nuvem.
function cloudState(it, jobs) {
  const mine = jobs.filter(j => jobOf(j, it));
  if (mine.length && mine.filter(j => j.state === 'done').length === (it.fileCount || it.files.length)) return ['Baixado', 'ok'];
  if (mine.some(j => j.state === 'downloading')) return ['Baixando', 'warn'];
  if (mine.some(j => j.state !== 'done')) return ['Na fila', 'run'];
  if (it.ready) return ['Pronto', 'ok'];
  return [t('{n}% na nuvem', {n: Math.round((it.progress || 0) * 100)}), 'warn'];
}

// Painel da direita: o item com o cursor (ui.cloudFocus) com a capa grande. Fica fora da Nuvem:
// quando o cursor anda, só ele redesenha.
function CloudPanel({list, multi}) {
  const key = useStore(ui, s => s.cloudFocus || '');
  const jobs = useStore(queue, q => q.jobs);
  const it = list.find(x => itemKey(x) === key) || list[0];
  if (!it) return <View style={{width: CLOUD_PANEL_W}} />;
  const info = releaseInfo(it.name, it.files);
  const [label, tone] = cloudState(it, jobs);
  const files = it.fileCount || it.files.length || 1;
  const via = KIND_LABEL[it.kind];
  return (
    <View className="gap-4 rounded-3xl bg-glass border-2 border-line p-6 self-start" style={{width: CLOUD_PANEL_W}}>
      <Cover name={it.name} files={it.files} w={CLOUD_PANEL_W - 52} h={Math.round((CLOUD_PANEL_W - 52) * 9 / 16)} radius={18} noTitle />
      <View className="gap-1">
        <Text className="font-heavy text-h2 text-cloud" numberOfLines={2}>{info.title}</Text>
        <Text className="font-semi text-cap text-mist" numberOfLines={2}>{it.name}</Text>
      </View>
      <View className="flex-row items-center gap-3">
        <Pill text={label} tone={tone} />
        {multi ? <ServiceBadge p={provider(it.provider)} /> : null}
      </View>
      <View className="gap-1">
        <Text className="font-heavy text-lead text-cloud">{tn(files, '{s} em {n} arquivo', '{s} em {n} arquivos', {s: fmt(it.size)})}</Text>
        <Text className="font-semi text-body text-mist">{via ? t('No {p}, chegou via {k}', {p: provider(it.provider).name, k: via}) : t('No {p}', {p: provider(it.provider).name})}</Text>
      </View>
      {!it.ready ? (
        <View className="gap-2">
          <Bar value={it.progress || 0} color="sun" h={12} />
          <Text className="font-semi text-cap text-mist">{t('O serviço ainda está baixando; dá para pedir para baixar no PS5 quando ficar pronto.')}</Text>
        </View>
      ) : null}
      <View className="h-[2px] bg-rim" />
      <View className="gap-3">
        <PanelHint glyph="cross" text={it.ready ? 'Escolher arquivos e baixar' : 'Baixar quando ficar pronto'} />
        <PanelHint glyph="square" text="Buscar" />
        <PanelHint glyph="triangle" text="Atualizar nuvem" />
      </View>
    </View>
  );
}
function PanelHint({glyph, text}) {
  return <View className="flex-row items-center gap-3"><ButtonGlyph name={glyph} /><Text className="font-heavy text-body text-cloud">{t(text)}</Text></View>;
}

/* ---------- Downloads ---------- */
const STATE = {queued: ['Na fila', 'muted'], downloading: ['Baixando', 'warn'], paused: ['Pausado', 'muted'], done: ['Concluído', 'ok'], error: ['Erro', 'bad']};
const TSTATE = {queued: ['Na fila', 'muted'], running: ['Em andamento', 'run'], done: ['Concluído', 'ok'], error: ['Erro', 'bad'], canceled: ['Cancelado', 'muted']};
const TTYPE = {extract: 'Extrair', copy: 'Copiar', move: 'Mover', install: 'Instalar'};
function JobRow({j, speed, goFiles}) {
  const v = j.size ? j.written / j.size : j.state === 'done' ? 1 : 0;
  const [label, tone] = STATE[j.state];
  return (
    <View className="gap-2 rounded-2xl bg-glass border-2 border-line px-5 py-4">
      <View className="flex-row items-center gap-3">
        <View className="flex-1"><Text className="font-heavy text-lead text-cloud" numberOfLines={1}>{j.name}</Text></View>
        <Pill text={label} tone={tone} />
      </View>
      <Bar value={v} color={j.state === 'done' ? 'ok' : j.state === 'error' ? 'bad' : j.state === 'downloading' ? 'sun' : 'rim'} />
      <View className="flex-row items-center gap-4">
        <View className="flex-1"><Text className="font-semi text-cap text-mist" numberOfLines={1}>
          {(j.error && t(friendlyError(j.error))) || `${t('{a} de {b}', {a: fmt(j.written), b: fmt(j.size)})}${j.state === 'downloading' && speed ? ` · ${fmtSpeed(speed)}` : ''} · ${j.path}`}
        </Text></View>
        {j.state === 'downloading' ? <Button small label={t('Pausar')} onPress={() => jobAction(j.id, 'pause')} /> : null}
        {['paused', 'error'].includes(j.state) ? <Button small label={t('Retomar')} onPress={() => jobAction(j.id, 'resume')} /> : null}
        {j.state === 'queued' ? <Button small label={t('Baixar primeiro')} onPress={() => jobAction(j.id, 'first')} /> : null}
        {j.state !== 'done' ? <Button small label={t('Cancelar')} onPress={() => jobAction(j.id, 'cancel')} /> : null}
        {/* Concluído também precisa de botão: o cursor só anda por eles, e sem nada focável a tela parava de rolar. */}
        {j.state === 'done' && goFiles ? <Button small label={t('Abrir pasta')} onPress={() => goFiles(dirname(j.path))} /> : null}
        {j.state === 'done' ? <Button small label={t('Remover')} onPress={() => jobAction(j.id, 'remove')} /> : null}
      </View>
    </View>
  );
}

// Pasta para abrir no Arquivos: onde ficou o resultado (pasta extraída, cópia) ou onde está o .pkg.
function taskFolder(tk) {
  const r = tk.type === 'install' ? tk.src : tk.result || tk.dest || tk.src;
  try { const st = FileSystem.stat(r); if (st && st.isDirectory) return r; } catch (_) { /* some */ }
  return dirname(r);
}
function TaskRow({t: tk, goFiles}) {
  const [label, tone] = TSTATE[tk.state];
  const v = tk.state === 'done' ? 1 : tk.total ? tk.written / tk.total : 0;
  return (
    <View className="gap-2 rounded-2xl bg-glass border-2 border-line px-5 py-4">
      <View className="flex-row items-center gap-3">
        <View className="flex-1"><Text className="font-heavy text-lead text-cloud" numberOfLines={1}>{`${t(TTYPE[tk.type])}: ${tk.name}`}</Text></View>
        {tk.auto ? <Pill text={t('automático')} /> : null}
        <Pill text={label} tone={tone} />
      </View>
      <Bar value={v} color={tk.state === 'error' ? 'bad' : tk.type === 'install' ? 'ok' : 'sky'} />
      <View className="flex-row items-center gap-4">
        <View className="flex-1"><Text className="font-semi text-cap text-mist" numberOfLines={1}>{t((tk.error && (tk.type === 'install' ? tk.error : friendlyError(tk.error))) || (tk.type === 'install' && tk.state === 'running' && installStatus(tk.status)) || tk.result || tk.dest)}{tk.error && tk.errorCode ? ` (${tk.errorCode})` : ''}</Text></View>
        {tk.state === 'running' || tk.state === 'queued' ? <Button small label={t(tk.type === 'install' && tk.state === 'running' ? 'Parar de acompanhar' : 'Cancelar')} onPress={() => taskAction(tk.id, 'cancel')} /> : null}
        {tk.state === 'error' ? <Button small label={t('Tentar de novo')} onPress={() => taskAction(tk.id, 'retry')} /> : null}
        {tk.state === 'done' && goFiles ? <Button small label={t('Abrir pasta')} onPress={() => goFiles(taskFolder(tk))} /> : null}
        {tk.state === 'error' || tk.state === 'done' || tk.state === 'canceled' ? <Button small label={t('Remover')} onPress={() => taskAction(tk.id, 'remove')} /> : null}
      </View>
    </View>
  );
}

function Downloads({goFiles}) {
  const q = useStore(queue);
  const speed = useStore(ui, s => s.speed);
  const active = q.jobs.filter(j => j.state !== 'done' && j.state !== 'error');
  const done = q.jobs.filter(j => j.state === 'done').slice(-6).reverse();
  const badJobs = q.jobs.filter(j => j.state === 'error');
  const badTasks = q.tasks.filter(t => t.state === 'error');
  const retryAll = () => { badJobs.forEach(j => jobAction(j.id, 'resume')); badTasks.forEach(t => taskAction(t.id, 'retry')); };
  // Tira da lista tudo o que falhou: download com erro é cancelado (apaga o pedaço baixado),
  // extração/cópia com erro só sai da fila (os arquivos já extraídos ficam).
  const clearFailed = () => { badJobs.forEach(j => jobAction(j.id, 'cancel')); badTasks.forEach(t => taskAction(t.id, 'remove')); };
  return (
    <ScrollView className="flex-1 px-10">
      <View className="gap-3 pb-24">
        {badJobs.length + badTasks.length ? (
          <View className="gap-3 rounded-3xl px-5 py-4 border-2 border-bad" style={{backgroundColor: 'rgba(255,122,122,0.10)'}}>
            <View className="flex-row items-center gap-3">
              <View className="flex-1"><Text className="font-heavy text-h2 text-cloud">{t(`Precisa de atenção (${badJobs.length + badTasks.length})`)}</Text></View>
              <Button small primary label={t('Tentar todos de novo')} onPress={retryAll} />
              <Button small label={t('Limpar falhas')} onPress={clearFailed} />
            </View>
            {badJobs.map(j => <JobRow key={j.id} j={j} goFiles={goFiles} />)}
            {badTasks.map(t => <TaskRow key={t.id} t={t} goFiles={goFiles} />)}
          </View>
        ) : null}
        <View className="flex-row items-center justify-between">
          <Text className="font-heavy text-h2 text-cloud">{t('Baixando')}</Text>
          <Button small label={t('Limpar concluídos')} onPress={clearFinished} />
        </View>
        {active.length ? active.map(j => <JobRow key={j.id} j={j} speed={speed} goFiles={goFiles} />) :
          <Text className="font-semi text-body text-mist">{t('Nada baixando agora.')}</Text>}
        {q.watches.length ? <Text className="font-semi text-body text-sky">{t(`Aguardando ficar pronto na nuvem: ${q.watches.map(w => w.name).join(', ')}`)}</Text> : null}
        <Text className="font-heavy text-h2 text-cloud mt-4">{t('Extraindo e copiando')}</Text>
        {q.tasks.some(t => t.state !== 'error') ? q.tasks.filter(t => t.state !== 'error').reverse().map(t => <TaskRow key={t.id} t={t} goFiles={goFiles} />) :
          <Text className="font-semi text-body text-mist">{t('Nenhuma tarefa.')}</Text>}
        {done.length ? <Text className="font-heavy text-h2 text-cloud mt-4">{t('Concluídos')}</Text> : null}
        {done.map(j => <JobRow key={j.id} j={j} goFiles={goFiles} />)}
      </View>
    </ScrollView>
  );
}

// Fecha o app gravando antes o que ainda estava esperando para ir ao disco.
function quit() { resetLightBar(); config.flush(); queue.flush(); flushLog(); if (BackHandler.exitApp) BackHandler.exitApp(); }

/* ---------- Sobre ---------- */
// Procura atualização ao abrir e a cada 6 h e avisa da versão nova. "Atualizar sozinho" vem desligado:
// só quem ligar instala em segundo plano (sem downloads nem extrações rodando); vale ao reabrir o app.
let autoBusy = false;
let updateWait = null;   // inscrição na fila enquanto espera ela esvaziar para instalar
function autoCheckUpdate(force) {
  const c = config.get();
  if (autoBusy || c.autoUpdate === false) return;
  if (!force && Date.now() - (c.updateCheckedAt || 0) < 6 * 3600 * 1000 && !(ui.get().update && ui.get().update.available)) return;
  autoBusy = true;
  const done = () => { autoBusy = false; };
  const pending = info => info && info.available && config.get().updateInstalled !== info.version;
  (ui.get().update && pending(ui.get().update) ? Promise.resolve(ui.get().update) : checkUpdate()).then(info => {
    ui.set({update: info});
    if (!pending(info)) return done();
    // Avisa uma vez por versão (faixa no topo + notificação do PS5), se o aviso estiver ligado.
    if (config.get().updateNotify !== false && config.get().updateNotified !== info.version) {
      config.set({updateNotified: info.version});
      try { Notifications.show(t('Atualização disponível'), t(`Nimbo ${info.version} está pronto para instalar.`)); } catch (_) { /* desktop */ }
    }
    log('update', `versão ${info.version} disponível (instalada: ${APP_VERSION})`);
    if (config.get().autoInstall !== true || !installDir()) return done();
    const busyQueue = q => q.jobs.some(j => ['queued', 'downloading'].includes(j.state)) || q.tasks.some(t => ['queued', 'running'].includes(t.state));
    if (engineBusy() || busyQueue(queue.get())) {
      // Fila ocupada: espera ela esvaziar e instala logo em seguida (antes: nova tentativa a cada 10 min).
      if (!updateWait) {
        updateWait = queue.subscribe(q => {
          if (busyQueue(q)) return;
          updateWait(); updateWait = null;
          setTimeout(() => autoCheckUpdate(true), 3000);   // folga para o motor soltar a vaga
        });
      }
      return done();
    }
    // Avisa que começou (antes só havia aviso no fim); a faixa do topo mostra o andamento.
    if (config.get().updateNotify !== false) {
      try { Notifications.show(t('Atualizando o Nimbo'), t('Instalando a versão {v}…', {v: info.version})); } catch (_) { /* desktop */ }
    }
    log('update', `instalando ${info.version} sozinho`);
    installUpdate(info, () => {}).then(() => { log('update', `${info.version} instalada`); ui.set({updateReady: info.version}); done(); },
      e => { log('update', 'falhou:', e); toast(e.message, 'bad'); done(); });
  }, done);
}

// Faixa no topo: versão nova disponível (com aviso ligado) ou já instalada em segundo plano.
function UpdateBanner({onOpen}) {
  const ready = useStore(ui, s => s.updateReady || '');
  const info = useStore(ui, s => s.update || null);
  const notify = useStore(config, c => c.updateNotify !== false);
  const installed = useStore(config, c => c.updateInstalled || '');
  const dismissed = useStore(ui, s => s.updateDismissed || '');
  const avail = info && info.available && installed !== info.version && dismissed !== info.version ? info.version : '';
  const updating = useStore(ui, s => s.updating || null);
  if (updating) {
    // Instalação em andamento (automática ou pelo Sobre): etapa e progresso.
    const f = updating.frac || 0;
    const phase = f < 0.6 ? 'Baixando' : f < 0.8 ? 'Abrindo o pacote' : 'Instalando';
    return (
      <View className="flex-row items-center gap-4 mx-10 mb-2 rounded-2xl bg-haze2 px-5 py-2 border-2 border-sky">
        <View className="flex-1 gap-1">
          <Text className="font-heavy text-body text-cloud">{t('Atualizando para {v} · {p} · {n}%', {v: updating.version || '', p: t(phase), n: Math.round(f * 100)})}</Text>
          <Bar value={f} h={6} color="sky" />
        </View>
        <Button small focusKey="banner-open" label={t('Ver')} onPress={onOpen} />
      </View>
    );
  }
  if (!ready && !(notify && avail)) return null;
  if (!ready) {
    return (
      <View className="flex-row items-center gap-4 mx-10 mb-2 rounded-2xl bg-haze2 px-5 py-2 border-2 border-sun">
        <View className="flex-1"><Text className="font-heavy text-body text-cloud">{t(`Nimbo ${avail} disponível.`)}</Text></View>
        <Button small primary focusKey="banner-open" label={t('Ver atualização')} onPress={onOpen} />
        <Button small label={t('Depois')} onPress={() => ui.set({updateDismissed: avail})} />
      </View>
    );
  }
  return (
    <View className="flex-row items-center gap-4 mx-10 mb-2 rounded-2xl bg-haze2 px-5 py-2 border-2 border-ok">
      <View className="flex-1"><Text className="font-heavy text-body text-cloud">{t(`Nimbo ${ready} instalado. Feche e abra o app para usar a versão nova.`)}</Text></View>
      <Button small primary focusKey="banner-close" label={t('Fechar o app')} onPress={() => quit()} />
      <Button small label={t('Depois')} onPress={() => ui.set({updateReady: ''})} />
    </View>
  );
}

function About({openNotes}) {
  const info = useStore(ui, s => s.update || null);
  const auto = useStore(config, c => c.autoUpdate !== false);
  const autoInstall = useStore(config, c => c.autoInstall === true);
  const checkedAt = useStore(config, c => c.updateCheckedAt || 0);
  const notify = useStore(config, c => c.updateNotify !== false);
  const lastError = useStore(config, c => c.updateError || '');
  const [state, setState] = useState({phase: 'idle', text: '', frac: 0});
  const phone = phoneInfo();
  const check = () => {
    setState({phase: 'checking', text: 'Procurando no GitHub…', frac: 0});
    checkUpdate().then(i => {
      ui.set({update: i});
      setState({phase: 'idle', text: i.available ? '' : `Você já tem a versão mais recente (${i.version || APP_VERSION}).`, frac: 0});
    }, e => setState({phase: 'idle', text: e.message, frac: 0}));
  };
  const install = () => {
    setState({phase: 'installing', text: 'Preparando…', frac: 0});
    installUpdate(info, (text, frac) => setState({phase: 'installing', text, frac}))
      .then(() => setState({phase: 'done', text: `Nimbo ${info.version} instalado. Feche e abra o app para usar a versão nova.`, frac: 1}),
        e => setState({phase: 'idle', text: e.message, frac: 0}));
  };
  // Atualização automática já rodando em segundo plano: mostra o andamento dela em vez do botão.
  useEffect(() => { if (updateRunning() && info) install(); }, []);
  const busy = state.phase === 'checking' || state.phase === 'installing';
  return (
    <ScrollView className="flex-1 px-10">
      <View className="flex-row gap-6 pb-24">
        <View className="flex-1 gap-4 rounded-3xl bg-glass border-2 border-line px-8 py-6">
          <View className="flex-row items-center gap-5">
            <Image source={icon} style={{width: 132, height: 132, borderRadius: 30}} />
            <View className="gap-1">
              <Text className="font-heavy text-h1 text-cloud">{t('Nimbo Downloader')}</Text>
              <Text className="font-semi text-lead text-mist">{t(`Versão ${APP_VERSION} · para PS5 com etaHEN`)}</Text>
            </View>
          </View>
          <View className="h-[2px] bg-rim" />
          <Text className="font-heavy text-h2 text-cloud">{t('Atualizações')}</Text>
          {info && info.available && state.phase !== 'done' ? (
            <View className="gap-3 rounded-2xl bg-haze2 px-5 py-4 border-2 border-sun">
              <Text className="font-heavy text-lead text-cloud">{t(`Versão ${info.version} disponível${info.asset && info.asset.size ? ` · ${fmt(info.asset.size)}` : ''}`)}</Text>
              {info.notes ? <Text className="font-body text-body text-mist" numberOfLines={4}>{info.notes.replace(/[#*`_]/g, '')}</Text> : null}
              {!busy ? (
                <View className="flex-row gap-3">
                  <Button primary focusKey="about-update" label={t(`Atualizar para ${info.version}`)} onPress={install} />
                  {info.notes ? <Button label={t('O que há de novo')} onPress={() => openNotes(t(`Novidades da versão ${info.version}`), info.notes)} /> : null}
                </View>
              ) : null}
            </View>
          ) : null}
          {state.phase === 'installing' ? (
            <View className="gap-2">
              <Text className="font-semi text-body text-cloud" numberOfLines={1}>{t(state.text)}</Text>
              <Bar value={state.frac} color="sun" h={14} />
              <Text className="font-semi text-cap text-mist">{t('Não feche o app até terminar.')}</Text>
            </View>
          ) : state.text ? <Text className={state.phase === 'done' ? 'font-heavy text-lead text-ok' : 'font-semi text-body text-mist'}>{t(state.text)}</Text> : null}
          {checkedAt && !busy ? (
            <Text className={lastError ? 'font-semi text-cap text-bad' : 'font-semi text-cap text-mist'}>
              {t('Última procura: {d}', {d: fmtDate(checkedAt)})}{lastError && !state.text ? ` · ${t(lastError)}` : ''}
            </Text>
          ) : null}
          <View className="flex-row flex-wrap gap-3">
            {state.phase === 'done'
              ? <Button primary focusKey="about-close" label={t('Fechar o app')} onPress={() => quit()} />
              : <Button focusKey="about-check" label={state.phase === 'checking' ? 'Procurando…' : 'Procurar atualização'} onPress={busy ? () => {} : check} />}
            <Button label={t(`Atualizar sozinho: ${auto && autoInstall ? 'Ligado' : 'Desligado'}`)} onPress={() => config.set({autoUpdate: true, autoInstall: !(auto && autoInstall)})} />
            <Button label={t(`Avisar versão nova: ${notify ? 'Ligado' : 'Desligado'}`)} onPress={() => config.set({updateNotify: !notify, autoUpdate: true})} />
          </View>
          {!installDir() ? <Text className="font-semi text-cap text-mist">{t('A atualização pelo app precisa do Nimbo instalado em /data/homebrew (ShadowMount+).')}</Text> : null}
        </View>
        <View className="w-[360px] gap-4 rounded-3xl bg-glass border-2 border-line px-6 py-6 items-center">
          <Text className="font-heavy text-lead text-cloud">{t('Projeto no GitHub')}</Text>
          <View className="rounded-2xl bg-cloud p-3"><QR text={REPO_URL} size={220} /></View>
          <Text className="font-semi text-cap text-mist">{t('github.com/searonff/nimbo-ps5')}</Text>
          <View className="h-[2px] bg-rim self-stretch" />
          <Text className="font-semi text-cap text-mist">{t('Endereço do PS5')}</Text>
          <Text className="font-heavy text-lead text-cloud">{phone.address ? `${phone.address}${phone.port ? `:${phone.port}` : ''}` : 'Sem rede'}</Text>
          <Text className="font-body text-xs2 text-mist">{t('PS5 React, de half144 e colaboradores · fonte Nunito (OFL) · licença GPLv3')}</Text>
          <Text className="font-body text-xs2 text-mist">{t('Música: {m} · sons: Google Material Design (CC BY 4.0)', {m: t(MUSIC_CREDIT)})}</Text>
        </View>
      </View>
    </ScrollView>
  );
}

/* ---------- Ajustes ---------- */
function Row({label, value, onPress, focusKey}) {
  return (
    <View focusKey={focusKey} onPress={onPress} className="flex-row items-center gap-4 rounded-2xl bg-glass px-5 h-[50px] border-[3px] border-line focused:border-sun">
      <View className="flex-1 min-w-0"><Text className="font-semi text-body text-cloud" numberOfLines={1}>{t(label)}</Text></View>
      {/* Valor longo (pasta de destino) corta com reticências em vez de empurrar o rótulo. */}
      <View className="shrink max-w-[480px]"><Text className="font-heavy text-body text-sun" numberOfLines={1}>{t(value)}</Text></View>
    </View>
  );
}
function LangRow({onPress}) {
  const code = useStore(config, c => c.lang || 'pt');
  const [, name, flag] = LANGS.find(l => l[0] === code) || LANGS[0];
  return (
    <View focusKey="set-lang" onPress={onPress} className="flex-row items-center justify-between rounded-2xl bg-glass px-5 h-[50px] border-[3px] border-line focused:border-sun">
      <Text className="font-semi text-body text-cloud">{t('Idioma')}</Text>
      <View className="flex-row items-center gap-3"><Flag code={flag} w={38} /><Text className="font-heavy text-body text-sun">{name}</Text></View>
    </View>
  );
}
function Settings({openConnect, pickFolder, confirm, openLang, openPasswords}) {
  const c = useStore(config);
  const flip = k => () => { config.set({[k]: !c[k]}); if (k === 'speedLimitOn') setTimeout(applyRateLimit, 0); };
  const onOff = v => (v ? 'Ligado' : 'Desligado');
  const cycle = (k, list) => () => { const i = list.indexOf(c[k]); config.set({[k]: list[(i + 1) % list.length]}); setTimeout(applyRateLimit, 0); };
  // Conta de cada serviço conectado (e-mail/usuário e plano).
  const linkedIds = linkedProviders().map(p => p.id).join(',');
  const [accounts, setAccounts] = useState({});
  useEffect(() => {
    for (const p of linkedProviders()) p.account().then(a => setAccounts(x => ({...x, [p.id]: a})), e => setAccounts(x => ({...x, [p.id]: e.message})));
  }, [linkedIds]);
  return (
    <ScrollView className="flex-1 px-10">
      {/* Duas colunas: tudo cabe na tela sem rolar. Esquerda: geral, contas e som; direita: downloads e extração. */}
      <View className="flex-row gap-6 pb-24 items-start">
        <View className="flex-1 gap-2">
            <Text className="font-heavy text-lead text-cloud">{t('Geral')}</Text>
            <LangRow onPress={openLang} />
            <Row label={t('Pedir PIN no celular')} value={onOff(!!c.phoneAskPin)} onPress={flip('phoneAskPin')} />
            <Text className="font-heavy text-lead text-cloud mt-2">{t('Serviços de nuvem')}</Text>
            {PROVIDERS.map(p => (
              <Row key={p.id} label={p.linked() ? `${p.name}: ${t(accounts[p.id] || 'Conectado')}` : `${p.name}: não conectado`}
                value={p.linked() ? 'Desconectar' : 'Conectar'}
                onPress={() => (p.linked()
                  ? confirm(`Desconectar ${p.name}`, `Sair da conta do ${p.name} neste PS5? Os itens dele somem da Nuvem até você conectar de novo.`, 'Desconectar', () => { p.logout(); ui.set({cloud: (ui.get().cloud || []).filter(x => (x.provider || 'torbox') !== p.id)}); })
                  : openConnect(p.id))} />
            ))}
            <Text className="font-heavy text-lead text-cloud mt-2">{t('Som')}</Text>
            <Row label={t('Música de fundo')} value={onOff(c.music)} onPress={flip('music')} />
            <Row label={t('Volume da música')} value={`${Math.round(c.musicVolume * 100)}%`} onPress={() => config.set({musicVolume: Math.round((c.musicVolume || 0) * 10) >= 10 ? 0.1 : (Math.round((c.musicVolume || 0) * 10) + 1) / 10})} />
            <Row label={t('Sons da interface')} value={onOff(c.sfx)} onPress={flip('sfx')} />
        </View>
        <View className="flex-1 gap-2">
            <Text className="font-heavy text-lead text-cloud">{t('Downloads')}</Text>
            <Row label={t('Pasta padrão')} value={c.defaultDest} onPress={() => pickFolder(c.defaultDest, p => config.set({defaultDest: p}))} />
            <Row label={t('Conexões por download')} value={String(c.connections)} onPress={cycle('connections', [4, 8, 16, 32])} />
            <Row label={t('Limitar velocidade')} value={c.speedLimitOn ? 'Ligado' : 'Desligado'} onPress={flip('speedLimitOn')} />
            {c.speedLimitOn ? <Row label={t('Velocidade máxima')} value={t(`${c.speedLimitMB} MB/s`)} onPress={cycle('speedLimitMB', [1, 2, 5, 10, 20, 50])} /> : null}
            <Row label={t('Impedir o modo de repouso')} value={onOff(c.keepAwake)} onPress={flip('keepAwake')} />
            <Row label={t('Luz do controle mostra o andamento')} value={onOff(c.lightBar !== false)} onPress={() => { const on = c.lightBar === false; config.set({lightBar: on}); if (on) testLightBar(); }} />
            <Row label={t('Apagar da nuvem depois de baixar')} value={onOff(c.deleteFromCloud)} onPress={flip('deleteFromCloud')} />
            <Text className="font-heavy text-lead text-cloud mt-2">{t('Extração')}</Text>
            <Row label={t('Extrair automaticamente')} value={onOff(c.autoExtract)} onPress={flip('autoExtract')} />
            <Row label={t('Apagar o compactado depois')} value={onOff(c.deleteArchive)} onPress={flip('deleteArchive')} />
            {/* Três estados: HD externo (padrão) → mesma pasta do download → pasta escolhida → HD externo. */}
            <Row label={t('Extrair em')} value={extractLabel(c.extractDest === undefined ? 'auto' : c.extractDest)}
              onPress={() => { const v = c.extractDest === undefined ? 'auto' : c.extractDest;
                if (v === 'auto') config.set({extractDest: ''});
                else if (!v) pickFolder(c.defaultDest, p => config.set({extractDest: p}));
                else config.set({extractDest: 'auto'}); }} />
            <Row label={t('Arquivos extraídos')} value={t(FILE_MODES.find(x => x[0] === fileMode(c))[1])} onPress={() => config.set(modeFields(nextFileMode(fileMode(c))))} />
            <Row label={t('Instalar os .pkg ao terminar')} value={onOff(c.installPkgs)} onPress={flip('installPkgs')} />
            <Row focusKey="set-passwords" label={t('Senhas de arquivos')} value={c.passwords.length ? tn(c.passwords.length, '{n} salva', '{n} salvas') : t('Adicionar')} onPress={() => openPasswords()} />
          <Text className="font-semi text-cap text-mist mt-4">{`Nimbo Downloader ${APP_VERSION} · PS5 React`}</Text>
        </View>
      </View>
    </ScrollView>
  );
}

/* ---------- celular ---------- */
function PhoneSheet({onClose}) {
  const [info, setInfo] = useState(phoneInfo());
  useEffect(() => { const t = setInterval(() => setInfo(phoneInfo()), 1000); return () => clearInterval(t); }, []);
  const askPin = useStore(config, c => !!c.phoneAskPin);
  const url = info.address && info.port ? `http://${info.address}:${info.port}` : '';
  return (
    <Sheet title={t('Usar pelo celular')} onClose={onClose} width={820}>
      {url ? (
        <View className="flex-row gap-7 items-center">
          <QR text={url} size={250} />
          <View className="flex-1 gap-3">
            <Text className="font-semi text-body text-mist">{t('Aponte a câmera do celular (mesmo Wi-Fi do PS5) ou abra:')}</Text>
            {/* Focável: a janela precisa de algo com o cursor para o ○ fechar. */}
            <View onPress={() => {}} className="self-start rounded-xl px-2 border-2 border-transparent focused:border-rim"><Text className="font-heavy text-lead text-cloud">{url}</Text></View>
            {askPin ? <Text className="font-semi text-body text-mist">{t('PIN')}</Text> : null}
            {askPin ? <Text className="font-heavy text-hero text-sun">{info.pin}</Text>
              : <Text className="font-semi text-body text-mist">{t('Sem senha na rede local: abre direto. Para pedir PIN, veja Ajustes.')}</Text>}
            <Text className="font-semi text-cap text-mist">{t('Pelo celular dá para mandar links, ver a fila e baixar da nuvem.')}</Text>
          </View>
        </View>
      ) : <View onPress={() => {}} className="rounded-xl px-2 border-2 border-transparent focused:border-rim"><Text className="font-semi text-body text-mist">{t(info.state === 'failed' ? 'Não consegui abrir a porta do celular.' : 'Ligando o servidor do celular…')}</Text></View>}
    </Sheet>
  );
}

/* ---------- casca do app ---------- */
// Cada tela avisa quando está de fato no palco; a casca usa isso para detectar troca presa.
let liveScreen = 0;
function LiveMark({id}) {
  const live = useIsScreenActive();
  useEffect(() => { if (live) liveScreen = id; }, [live]);
  return null;
}

// Deslize com direção: sai rápido para um lado, entra desacelerando pelo outro.
// Só translate (barato no renderizador de CPU; opacity na tela inteira custava quadros) e curto:
// a saída quase some e a entrada chega rápido, então a troca responde já no primeiro quadro.
const ENTER_T = {type: 'tween', duration: 0.2, ease: [0.22, 1, 0.36, 1]};
const LEAVE_T = {type: 'tween', duration: 0.07, ease: 'easeIn'};
const SLIDE_RIGHT = {hidden: {x: 56}, shown: {x: 0, transition: ENTER_T}, gone: {x: -40, transition: LEAVE_T}};
const SLIDE_LEFT = {hidden: {x: -56}, shown: {x: 0, transition: ENTER_T}, gone: {x: 40, transition: LEAVE_T}};

function App() {
  useStore(config, c => c.lang);   // trocar o idioma redesenha tudo
  const c = useStore(config);
  const [{tab, dir}, setNav] = useState({tab: 0, dir: 1});
  const filesSel = useStore(ui, s => !!s.filesSel);
  const filesUp = useStore(ui, s => !!s.filesUp);
  // Troca de aba com direção: R1/direita entra pela direita, L1/esquerda entra pela esquerda.
  const setTab = next => setNav(cur => {
    const to = typeof next === 'function' ? next(cur.tab) : next;
    if (to === cur.tab) return cur;
    return {tab: to, dir: to > cur.tab ? 1 : -1};
  });
  const tabFocused = useRef(false);
  // Subir do conteúdo leva o cursor para a aba que estiver geometricamente acima dele, e focar
  // uma aba troca de tela. Por isso, vindo de fora da barra, o cursor é posto na aba atual;
  // só goTab/voltar (que avisam em expectTab) podem cair direto em outra aba.
  const tabBlurAt = useRef(0);
  const expectTab = useRef(-1);
  // Contorno: a primeira troca de aba às vezes não anima até a tela ser redesenhada; um redesenho
  // logo depois da troca destrava a animação de saída.
  const [, kick] = useState(0);
  // Várias trocas seguidas (R1 R1 R1) logo ao abrir deixavam a tela antiga presa: a animação de
  // saída do <Screens> não terminava e a nova nunca entrava. A tela só segue a aba quando as trocas
  // param por um instante, então uma rajada vira uma troca só. A barra de abas responde na hora.
  const [shownTab, setShownTab] = useState(0);
  useEffect(() => { const t = setTimeout(() => setShownTab(tab), 40); return () => clearTimeout(t); }, [tab]);
  useEffect(() => { const t = setTimeout(() => kick(k => k + 1), 40); return () => clearTimeout(t); }, [shownTab]);
  // Rede de segurança: se mesmo assim a tela nova não entrar em 1,2 s, recria o <Screens>
  // (ele nasce já mostrando a aba certa). As outras telas perdem o estado guardado, só isso.
  const [screensKey, setScreensKey] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => { if (liveScreen !== shownTab) setScreensKey(k => k + 1); }, 1200);
    return () => clearTimeout(t);
  }, [shownTab, screensKey]);
  const [sheet, setSheet] = useState(null);
  const {focus} = useFocus();
  useInterfaceSounds();

  useEffect(() => {
    startEngine();
    startLightBar();
    startPhone();
    loadCloud();
    // Ao abrir, procura sempre (ignora o intervalo de 6 h): sem isso, quem abriu o app pouco
    // antes de sair uma versão só ficava sabendo horas depois.
    setTimeout(() => autoCheckUpdate(true), 8000);
    // Primeira abertura depois de atualizar: mostra as novidades desta versão (texto da release).
    const seen = config.get().seenVersion;
    if (seen !== APP_VERSION) {
      config.set({seenVersion: APP_VERSION});
      // Mostra também para quem vem de versão sem seenVersion (2.2.2 ou anterior); só não
      // mostra numa instalação nova, sem ajustes salvos.
      if (seen || config.get().hadSettings) setTimeout(() => fetchNotes(APP_VERSION).then(notes => {
        if (notes) setSheet(cur => cur || {type: 'notes', title: t(`Novidades da versão ${APP_VERSION}`), notes});
      }, () => {}), 2500);
    }
    if (config.get().restoredFromBackup) setTimeout(() => toast(t("Login e ajustes restaurados da cópia de segurança"), "ok"), 1500);
    const upd = setInterval(() => autoCheckUpdate(), 6 * 3600 * 1000);
    // a chave chegou pelo celular (ou outro login): recarrega a nuvem
    let lastRefresh = 0;
    ui.subscribe && ui.subscribe(st => { if (st.cloudRefresh && st.cloudRefresh !== lastRefresh) { lastRefresh = st.cloudRefresh; loadCloud(); } });
    const cloudTimer = setInterval(loadCloud, 60000);
    return () => { clearInterval(cloudTimer); clearInterval(upd); };
  }, []);

  const openItem = item => setSheet({type: 'item', item});
  const pickFolder = (start, onPick) => setSheet({type: 'folder', start, onPick, back: sheet});
  // Sem serviço escolhido: abre a lista; com um, vai direto para o login dele.
  const openConnect = id => setSheet(typeof id === 'string' ? {type: 'connect', provider: id} : {type: 'services'});
  const confirm = (title, text, ok, onOk) => setSheet({type: 'confirm', title, text, ok, onOk});
  const close = () => setSheet(null);
  // Ir para uma aba por um botão: o cursor vai junto (para não cair na aba antiga e
  // desfazer a troca) e entra no conteúdo quando a tela nova termina de chegar.
  const goTab = to => {
    setNav(cur => (cur.tab === to ? cur : {tab: to, dir: to > cur.tab ? 1 : -1}));
    expectTab.current = to;
    focus(`tab:${TABS[to][0]}`);
    setTimeout(() => focus('content'), 520);
  };
  const switchTab = step => {
    const to = (tab + step + TABS.length) % TABS.length;
    setNav({tab: to, dir: step});
    // O cursor acompanha a aba quando está na barra de cima: um indicador só.
    if (tabFocused.current) focus(`tab:${TABS[to][0]}`);
    return true;
  };
  const tint = null;

  return (
    <View className="w-screen h-screen bg-night">
      <Background tint={tint} />
      <FocusScope autoFocus onAction={a => (a === 'l1' ? switchTab(-1) : a === 'r1' ? switchTab(1) : a === 'triangle' ? (loadCloud(), toast(t('Atualizando a nuvem…')), true) : a === 'square' && tab === 1 ? (searchCloud(), true) : false)}
        onBack={() => { if (tab !== 0) { setNav({tab: 0, dir: -1}); expectTab.current = 0; focus(`tab:${TABS[0][0]}`); return true; } quit(); return true; }}>
        <View className="flex-row items-center gap-6 px-10 h-[84px]">
          <Image source={icon} style={{width: 54, height: 54, borderRadius: 14}} />
          <Text className="font-heavy text-h2 text-cloud">{t('Nimbo')}</Text>
          <View className="flex-row items-center gap-1 ml-3">
            <Text className="font-heavy text-xs2 text-mist px-2 py-1 rounded-md border border-mist">{t('L1')}</Text>
            {TABS.map(([id, label], i) => (
              <View key={id} focusKey={`tab:${id}`} selected={i === tab}
                onFocus={() => {
                  const fromTabs = tabFocused.current || Date.now() - tabBlurAt.current < 120;
                  tabFocused.current = true;
                  if (!fromTabs && i !== tab && expectTab.current !== i) { focus(`tab:${TABS[tab][0]}`); return; }
                  expectTab.current = -1;
                  setTab(i);
                }}
                onBlur={() => { tabFocused.current = false; tabBlurAt.current = Date.now(); }}
                onPress={() => focus('content')}
                className="px-3 h-[44px] justify-center rounded-full border-2 border-transparent focused:border-sun focused:bg-haze2">
                <Text className={i === tab ? 'font-heavy text-lead text-cloud' : 'font-heavy text-lead text-mist'}>{t(label)}</Text>
                {i === tab ? <View className="absolute left-3 right-3 bottom-[3px] h-[3px] rounded-full bg-sun" /> : null}
              </View>
            ))}
            <Text className="font-heavy text-xs2 text-mist px-2 py-1 rounded-md border border-mist">{t('R1')}</Text>
          </View>
          <View className="flex-1" />
          <Speed />
        </View>
        <UpdateBanner onOpen={() => goTab(6)} />
        {(
          <View className="flex-1">
          <Screens key={screensKey} preload active={shownTab} variants={dir > 0 ? SLIDE_RIGHT : SLIDE_LEFT} focusKey="content" onBack={() => { focus(`tab:${TABS[tab][0]}`); return true; }}>
            <Screen id={0}><LiveMark id={0} /><Guard><Home openItem={openItem} goCloud={() => goTab(1)} goDownloads={() => goTab(2)} connectPhone={() => setSheet({type: 'phone'})} openConnect={openConnect} /></Guard></Screen>
            <Screen id={1}><LiveMark id={1} /><Guard><Cloud openItem={openItem} openConnect={openConnect} /></Guard></Screen>
            <Screen id={2}><LiveMark id={2} /><Guard><Downloads goFiles={p => { ui.set({filesOpen: p}); goTab(3); }} /></Guard></Screen>
            <Screen id={3}><LiveMark id={3} /><Guard><Files pickFolder={pickFolder} confirm={confirm} /></Guard></Screen>
            <Screen id={4}><LiveMark id={4} /><Guard><Storage confirm={confirm} /></Guard></Screen>
            <Screen id={5}><LiveMark id={5} /><Guard><Settings openConnect={openConnect} pickFolder={pickFolder} confirm={confirm} openLang={() => setSheet({type: 'lang'})} openPasswords={() => setSheet({type: 'passwords'})} /></Guard></Screen>
            <Screen id={6}><LiveMark id={6} /><Guard><About openNotes={(title, notes) => setSheet({type: 'notes', title, notes})} /></Guard></Screen>
          </Screens>
          </View>
        )}
      </FocusScope>
      <BackgroundMusic />
      <Hints items={[[['cross'], tab === 3 && filesSel ? 'Marcar / desmarcar' : 'Selecionar'],
        ...(tab === 1 ? [[['square'], 'Buscar']] : tab === 3 && !filesSel ? [[['square'], 'Selecionar vários']] : []),
        ...(tab <= 1 ? [[['triangle'], 'Atualizar nuvem']] : tab === 3 ? [[['triangle'], filesSel ? 'Ações' : 'Filtrar']] : []),
        [['L1', 'R1'], 'Trocar aba'], [['circle'], tab === 3 && filesSel ? 'Sair da seleção' : tab === 3 && filesUp ? 'Pasta acima' : 'Voltar']]} />
      <Toast />
      {sheet && sheet.type === 'item' ? <ItemSheet item={sheet.item} onClose={close} onPickFolder={(s, cb) => setSheet({...sheet, folder: {start: s, cb}})} /> : null}
      {sheet && sheet.folder ? <FolderSheet start={sheet.folder.start} onPick={p => sheet.folder.cb(p)} onClose={() => setSheet({...sheet, folder: null})} /> : null}
      {sheet && sheet.type === 'folder' ? <FolderSheet start={sheet.start} onPick={sheet.onPick} onClose={close} /> : null}
      {sheet && sheet.type === 'services' ? <ServicesSheet onPick={id => setSheet({type: 'connect', provider: id})} onClose={close} /> : null}
      {sheet && sheet.type === 'connect' ? <ConnectSheet providerId={sheet.provider} onClose={ok => { close(); if (ok) { ui.set({cloud: null}); loadCloud(); } }} /> : null}
      {sheet && sheet.type === 'confirm' ? <ConfirmSheet {...sheet} onClose={close} /> : null}
      {sheet && sheet.type === 'phone' ? <PhoneSheet onClose={close} /> : null}
      {sheet && sheet.type === 'passwords' ? <PasswordsSheet onClose={() => { close(); setTimeout(() => focus('set-passwords'), 0); }} /> : null}
      {sheet && sheet.type === 'notes' ? <NotesSheet title={sheet.title} notes={sheet.notes} onClose={close} /> : null}
      {sheet && sheet.type === 'lang' ? <LangSheet onClose={() => { close(); setTimeout(() => focus('set-lang'), 0); }} /> : null}
    </View>
  );
}

AppRegistry.registerComponent('nimbo', () => App);
