// Entre páginas: conteúdo (personagens e roteiro) e a rodada do casal, que fica no servidor para os dois verem igual.
import { api } from '../api.js';
import { emit } from '../store.js';

export const ep = {
  loaded: false,
  loadedAt: 0,
  personagens: [],
  byId: new Map(),
  roteiro: null,
  s: null,          // estado do servidor (ver lib/entre-paginas: cycle, weeks, wheel, next, complete…)
  busy: false,      // giro em andamento: a tela não se refaz no meio da animação
};

export const names = () => ep.roteiro?.participantes || ['Matheus', 'Rafa'];
export const person = (id) => ep.byId.get(id) || null;

let contentPromise = null;
function loadContent() {
  if (!contentPromise) {
    contentPromise = api('GET', '/api/ep/conteudo').then((c) => {
      ep.personagens = c.personagens;
      ep.byId = new Map(c.personagens.map((p) => [p.id, p]));
      ep.roteiro = c.roteiro;
    }).catch((e) => { contentPromise = null; throw e; });
  }
  return contentPromise;
}

// Aplica um estado novo; devolve o anterior (para avisar o que mudou no outro aparelho).
function apply(s, { quiet = false } = {}) {
  const before = ep.s;
  const changed = !before || before.rev !== s.rev;
  ep.s = s;
  ep.loaded = true;
  ep.loadedAt = Date.now();
  if (changed && !quiet) emit();
  return before;
}

export async function loadEp() {
  const [, s] = await Promise.all([loadContent(), api('GET', '/api/ep')]);
  return apply(s);
}

// Atualização em segundo plano (o outro celular pode ter girado ou concluído a semana).
let refreshing = null;
export function refreshEp() {
  if (ep.busy || !ep.loaded) return Promise.resolve(null);
  if (!refreshing) {
    refreshing = api('GET', '/api/ep').then((s) => (ep.busy ? null : { before: apply(s), after: s })).finally(() => { refreshing = null; });
  }
  return refreshing;
}

// Giro: o servidor sorteia e devolve o setor da roleta; repetir devolve o mesmo resultado.
export async function spin(slot) {
  const w = ep.s.wheel;
  const r = await api('POST', '/api/ep/giro', { cycle: w.cycle, week: w.week, slot });
  return r; // { result, state } — o estado é aplicado depois da animação
}
// Sortear de novo para um dos dois: replace = o nome que a tela mostra (se o outro aparelho já trocou, volta o salvo).
// Primeiro a roleta do novo giro (guardada no servidor: os dois aparelhos veem os mesmos nomes), depois o giro.
export async function redrawWheel(slot, replace) {
  const w = openWeek();
  return api('POST', '/api/ep/de-novo/roleta', { cycle: w.cycle, week: w.week, slot, replace });
}
export async function redraw(slot, replace) {
  const w = openWeek();
  return api('POST', '/api/ep/de-novo', { cycle: w.cycle, week: w.week, slot, replace });
}
export function applyState(s) { apply(s); }

export async function conclude(memory) {
  const open = openWeek();
  const r = await api('POST', '/api/ep/concluir', { cycle: open.cycle, week: open.week, memory });
  apply(r.state);
  return r;
}

export async function startCycle() {
  const r = await api('POST', '/api/ep/ciclo', { from: ep.s.cycle });
  apply(r.state);
  return r;
}

// ---------- Leituras do estado ----------
export const weeksOf = (cycle) => (ep.s?.weeks || []).filter((w) => w.cycle === cycle);
export const openWeek = () => (ep.s?.weeks || []).find((w) => w.cycle === ep.s.cycle && !w.doneAt) || null;
export const doneWeeks = (cycle = ep.s?.cycle) => weeksOf(cycle).filter((w) => w.doneAt);
// Situação de cada personagem no ciclo atual: 'semana' (na semana aberta), 'estudado' ou 'disponivel'.
export function statusOf(id) {
  for (const w of weeksOf(ep.s?.cycle)) if (w.picks.includes(id)) return w.doneAt ? 'estudado' : 'semana';
  return 'disponivel';
}
export function weekOf(id, cycle = ep.s?.cycle) {
  return weeksOf(cycle).find((w) => w.picks.includes(id)) || null;
}
// Quem ainda pode sair no ciclo atual (fora da semana aberta e das concluídas).
export function availableIds() {
  const used = new Set(weeksOf(ep.s?.cycle).flatMap((w) => w.picks).filter(Boolean));
  return ep.personagens.map((p) => p.id).filter((id) => !used.has(id));
}
