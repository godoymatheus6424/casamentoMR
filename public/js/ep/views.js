// Entre páginas: telas (roleta, histórias da semana, roteiro, personagens e histórico).
// Todo texto vindo dos dados ou do casal passa pelo html`` (escape); as lembranças são sempre texto simples.
import { html, icon, raw, norm, fmtDate, toast, openModal, confirmDialog, todayISO } from '../ui.js';
import { ep, names, person, spin, redraw, redrawWheel, applyState, conclude, startCycle, loadEp, openWeek, doneWeeks, weeksOf, statusOf, weekOf, availableIds } from './data.js';
import { wheelBox, wheelMotion, fitLabels } from './wheel.js';

// redo: { slot, id, sample } enquanto a tela mostra a roleta de "sortear de novo" (nada muda até girar).
const ui = { q: '', filter: 'todos', surprise: -1, draft: '', redo: null };
const pad2 = (n) => String(n).padStart(2, '0');
// "a vez do Matheus", "a vez da Rafa" (mesma ordem de roteiro.participantes).
const ARTIGO = ['do', 'da'];
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MEMORY_MAX = 1500;

function live(msg) {
  const el = document.getElementById('ep-live');
  if (!el) return;
  el.textContent = '';
  requestAnimationFrame(() => { el.textContent = msg; });
}
const cycleLabel = () => (ep.s.cycle > 1 ? `Ciclo ${ep.s.cycle} · ` : '');
const pairNames = (w) => w.picks.map((id) => person(id)?.nome).filter(Boolean).join(' e ');

// ---------------------------------------------------------------------------
// Peças
// ---------------------------------------------------------------------------
const extLink = (url, label, aria) => html`<a class="ep-link" href="${url}" target="_blank" rel="noopener noreferrer" aria-label="${aria}">${label}${icon('external')}</a>`;

// Cartão de um personagem. inModal: o título vira h3 (a janela já tem o h2).
// redo: índice de quem pode sortear de novo (botão no pé do cartão).
function card(id, { tag = 'Para pesquisar', who = null, inModal = false, redo = null } = {}) {
  const p = person(id);
  if (!p) return '';
  const name = inModal ? html`<h3 class="ep-card-name">${p.nome}</h3>` : html`<h2 class="ep-card-name">${p.nome}</h2>`;
  return html`<article class="ep-card ${who != null ? `who-${who}` : ''}">
    <p class="ep-eyebrow">${icon('book')}<span>${tag}</span></p>
    <div class="ep-card-title">${name}${p.identificacao ? html`<p class="ep-card-id">${p.identificacao}</p>` : ''}</div>
    <div class="ep-links">
      ${extLink(p.bibliaUrl, p.leitura, `${p.leitura}: abrir o capítulo na Bíblia, na Biblioteca On-line (abre em nova guia)`)}
      ${extLink(p.perspicazUrl, 'Perspicaz', `${p.nome} no Estudo Perspicaz das Escrituras (abre em nova guia)`)}
    </div>
    <p class="ep-card-q">${p.pergunta}</p>
    ${redo != null ? html`<div class="ep-card-foot"><button type="button" class="ep-redo" data-act="redo" data-slot="${redo}" data-id="${p.id}" aria-label="Sortear de novo para ${names()[redo]}. ${p.nome} volta para a roleta.">${icon('repeat')}<span>Sortear de novo</span></button></div>` : ''}
  </article>`;
}

function head({ eyebrow, eyeIcon = 'calendar', title, lead, aside = '' }) {
  return html`<header class="ep-head">
    <p class="ep-eyebrow">${icon(eyeIcon)}<span>${eyebrow}</span></p>
    <div class="ep-head-row"><h1 class="ep-title">${title}</h1>${aside}</div>
    ${lead ? html`<p class="ep-lead">${lead}</p>` : ''}
  </header>`;
}

const STEPS = [
  ['No dia do estudo', 'Façam dois giros, um para cada um. Copiem o resultado para a conversa de vocês.'],
  ['Durante a semana', 'Leiam o trecho da Bíblia e pesquisem o personagem no Perspicaz. Separem um versículo e uma descoberta para compartilhar.'],
  ['No próximo encontro', 'Um conta a história e o outro faz uma pergunta. Depois, troquem de papel. Guardem uma ideia dos dois relatos e girem de novo.'],
];
const steps = () => html`<ol class="ep-steps">${STEPS.map(([t, d], i) => html`<li><span class="ep-num" aria-hidden="true">${i + 1}</span><div><h3>${t}</h3><p>${d}</p></div></li>`)}</ol>`;

// ---------------------------------------------------------------------------
// Roleta e semana em andamento
// ---------------------------------------------------------------------------
function roleta() {
  if (ep.s.complete) return cycleDone();
  if (redoOn()) return redoHero();
  if (!ep.s.wheel) return weekStories();
  return wheelHero();
}

// "Sortear de novo" só com a semana aberta e o nome da tela ainda salvo (o outro aparelho pode ter mudado).
const canRedo = () => availableIds().length > 0;
function redoOn() {
  const r = ui.redo;
  if (!r) return false;
  const w = openWeek();
  if (!w || w.picks[r.slot] !== r.id) { ui.redo = null; return false; }
  return true;
}

function wheelHero() {
  const w = ep.s.wheel;
  const slot = w.slot;
  const [first, second] = names();
  const open = openWeek();
  const already = slot === 1 && open?.picks[0] ? person(open.picks[0]) : null;
  const labels = w.sample.map((id) => person(id)?.nome || id);
  return html`<section class="ep-hero" data-slot="${slot}">
    <div class="ep-hero-text">
      <p class="ep-eyebrow">${icon('calendar')}<span>${cycleLabel()}Semana ${pad2(w.week)} · Giro ${slot + 1} de 2</span></p>
      <h1 class="ep-title">${slot === 0 ? raw('Quem vamos <em>conhecer?</em>') : html`Agora é a vez <em>${ARTIGO[1]} ${second}.</em>`}</h1>
      <p class="ep-lead">${slot === 0 ? 'Um personagem bíblico para cada um. Uma semana para descobrir o que vale a pena contar.' : 'Mais um giro e vocês já podem começar a pesquisa.'}</p>
      ${already ? html`<button type="button" class="ep-first" data-act="person" data-id="${already.id}" aria-label="${first} vai conhecer ${already.nome}. Ver leitura e pergunta">
        <span class="ep-first-ic">${icon('book')}</span><span class="ep-first-txt"><small>${first} vai conhecer</small><strong>${already.nome}</strong></span>${icon('chevron')}
      </button>
      ${canRedo() ? html`<button type="button" class="ep-redo ep-redo-first" data-act="redo" data-slot="0" data-id="${already.id}" aria-label="Sortear de novo para ${first}. ${already.nome} volta para a roleta.">${icon('repeat')}<span>Sortear de novo para ${first}</span></button>` : ''}` : ''}
    </div>
    <div class="ep-hero-wheel">
      ${wheelBox(labels)}
      <p class="ep-sr">${labels.length === 1 ? `Só falta ${labels[0]} na roleta.` : `Nomes nesta roleta: ${labels.join(', ')}.`}</p>
    </div>
    <div class="ep-hero-actions" data-actions>
      <button type="button" class="btn btn-primary ep-spin" id="ep-spin" data-act="spin">${icon('wheel')}<span>Girar para ${names()[slot]}</span></button>
      <button type="button" class="link-btn ep-how" data-act="how">Como funciona?</button>
    </div>
  </section>`;
}

// Roleta do "sortear de novo": os nomes vêm do servidor (a mesma amostra que ele vai usar no giro).
function redoHero() {
  const { slot, id, sample } = ui.redo;
  const w = openWeek();
  const who = names()[slot];
  const cur = person(id);
  const labels = sample.map((x) => person(x)?.nome || x);
  return html`<section class="ep-hero ep-redo-hero" data-slot="${slot}">
    <div class="ep-hero-text">
      <p class="ep-eyebrow">${icon('repeat')}<span>${cycleLabel()}Semana ${pad2(w.week)} · Novo sorteio</span></p>
      <h1 class="ep-title">Outro nome <em>para ${who}?</em></h1>
      <p class="ep-lead">${cur?.nome || 'O nome atual'} volta para a roleta e pode sair em outra semana. Os nomes que ainda não saíram têm a mesma chance.</p>
    </div>
    <div class="ep-hero-wheel">
      ${wheelBox(labels)}
      <p class="ep-sr">${labels.length === 1 ? `Só sobrou ${labels[0]} na roleta.` : `Nomes nesta roleta: ${labels.join(', ')}.`}</p>
    </div>
    <div class="ep-hero-actions" data-actions>
      <button type="button" class="btn btn-primary ep-spin" id="ep-spin" data-act="redo-spin">${icon('wheel')}<span>Girar de novo para ${who}</span></button>
      <button type="button" class="link-btn ep-how" data-act="redo-cancel">Manter ${cur?.nome || 'o sorteio'}</button>
    </div>
  </section>`;
}

async function startRedo(btn, rerender) {
  const slot = Number(btn.dataset.slot);
  const id = btn.dataset.id;
  if (ep.busy || btn.disabled || !(slot === 0 || slot === 1)) return;
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  try {
    const r = await redrawWheel(slot, id);
    ui.redo = { slot, id, sample: r.sample };
    rerender();
    window.scrollTo(0, 0);
    live(`Novo sorteio para ${names()[slot]}. ${person(id)?.nome || ''} volta para a roleta quando vocês girarem.`);
    requestAnimationFrame(() => document.getElementById('ep-spin')?.focus({ preventScroll: true }));
  } catch (e) {
    toast(e.message || 'Não foi possível abrir o novo sorteio.', e.code === 'ep_empty' ? undefined : 'error');
    if (e.code === 'ep_changed') { await loadEp().catch(() => {}); rerender(); }
    else { btn.disabled = false; btn.removeAttribute('aria-busy'); }
  }
}
function cancelRedo(rerender) {
  const r = ui.redo;
  ui.redo = null;
  rerender();
  live(r ? `${person(r.id)?.nome || 'O sorteio'} continua com ${names()[r.slot]}.` : '');
  requestAnimationFrame(() => {
    const back = r && document.querySelector(`[data-act="redo"][data-slot="${r.slot}"]`);
    (back || document.getElementById('ep-spin') || document.getElementById('ep-copy'))?.focus({ preventScroll: true });
  });
}

function weekStories() {
  const w = openWeek();
  if (!w) return html`<div class="ep-loading"><span class="spinner"></span></div>`;
  return html`<section class="ep-stories">
    ${head({
      eyebrow: `${cycleLabel()}Semana ${pad2(w.week)} · ${fmtDate(w.startedOn)}`,
      title: raw('As histórias <em>da semana</em>'),
      lead: raw('Leiam o relato e consultem o <i>Estudo Perspicaz das Escrituras</i>. Cada um pode guardar o detalhe favorito para contar ao outro.'),
      aside: html`<button type="button" class="btn btn-ghost ep-copy" id="ep-copy" data-act="copy">${icon('copy')}<span>Copiar sorteio</span></button>`,
    })}
    <div class="ep-cards">${w.picks.map((id, k) => card(id, { tag: `${names()[k]} vai estudar`, who: k, redo: canRedo() ? k : null }))}</div>
    <div class="ep-actions">
      <a class="btn btn-primary" href="#/entre-paginas/roteiro">${icon('book')}<span>Abrir roteiro</span></a>
      <button type="button" class="btn btn-ghost" id="ep-conclude" data-act="conclude">${icon('check')}<span>Concluir semana</span></button>
    </div>
    <p class="ep-hint">Quando os dois já tiverem contado suas histórias, concluam a semana para liberar a próxima roleta. Sem pressa: ela só muda quando vocês concluírem.</p>
  </section>`;
}

function cycleDone() {
  const s = ep.s;
  return html`<section class="ep-page ep-done">
    ${head({
      eyebrow: `${cycleLabel()}${s.weeksPerCycle} semanas`, eyeIcon: 'heart',
      title: raw(`${s.total} histórias <em>para recordar</em>`),
      lead: 'Vocês chegaram ao fim da roleta! Que descoberta mais marcou cada um? Guardem uma cópia do histórico antes de começar um novo ciclo.',
    })}
    <div class="ep-actions">
      <a class="btn btn-primary" href="#/entre-paginas/historico">${icon('clock')}<span>Rever o histórico</span></a>
      <button type="button" class="btn btn-ghost" data-act="export-txt">${icon('download')}<span>Baixar (TXT)</span></button>
      <button type="button" class="btn btn-ghost" data-act="export-json">${icon('download')}<span>Baixar (JSON)</span></button>
    </div>
    <div class="ep-paper ep-newcycle">
      <h2>Começar outro ciclo</h2>
      <p>Os ${s.total} personagens voltam para a roleta. Tudo o que vocês guardaram continua no histórico.</p>
      <button type="button" class="btn btn-ghost" data-act="new-cycle">${icon('repeat')}<span>Começar o ciclo ${s.cycle + 1}</span></button>
    </div>
  </section>`;
}

// Janela da aba: ao fechar, o foco volta para o botão que a abriu (teclado e leitor de tela não se perdem).
function modal(opts) {
  const opener = document.activeElement;
  const m = openModal({
    ...opts,
    onClose() {
      opts.onClose?.();
      const a = document.activeElement;
      const lost = !a || a === document.body || m.overlay.contains(a);
      if (lost && opener?.isConnected && opener !== document.body) opener.focus({ preventScroll: true });
    },
  });
  // O foco entra na janela já na abertura (um Enter não aciona de novo o botão de trás).
  m.box.setAttribute('tabindex', '-1');
  if (!m.overlay.contains(document.activeElement)) m.box.focus({ preventScroll: true });
  return m;
}

function how() {
  modal({
    title: 'Como funciona?',
    body: html`${steps()}
      <p class="ep-note">O sorteio considera todos os nomes que ainda não saíram. Para os nomes caberem, a roleta mostra até 12 deles por vez, escolhidos ao acaso, e cada nome disponível tem a mesma chance. Ninguém se repete nas ${ep.s.weeksPerCycle} semanas do ciclo.</p>
      <p class="ep-note">Querem outro nome para um dos dois? Enquanto a semana estiver aberta, toquem em “Sortear de novo”: o nome atual volta para a roleta e pode sair em outra semana.</p>
      <p class="ep-note">Fica tudo guardado aqui no site, para vocês dois: o que um sortear aparece no celular do outro.</p>`,
    footer: html`<span class="spacer"></span><a class="btn btn-primary" href="#/entre-paginas/roteiro">${icon('book')}<span>Ver o roteiro</span></a>`,
  });
}

function openPerson(id) {
  const p = person(id);
  if (!p) return;
  const st = statusOf(id);
  const w = weekOf(id);
  const who = w ? w.picks.indexOf(id) : -1;
  const tag = st === 'semana' ? `Nesta semana · ${names()[who]}`
    : st === 'estudado' ? `Semana ${pad2(w.week)} · ${names()[who]}`
      : 'Para pesquisar';
  modal({ title: 'Uma pista para o estudo', body: card(id, { tag, inModal: true, who: who >= 0 ? who : null }) });
}

// Giro: começa a rodar no toque, o servidor sorteia, a roda pousa no setor sorteado.
// Serve para o giro da semana e para o "sortear de novo" (ui.redo).
async function doSpin(el, rerender) {
  const redo = ui.redo && redoOn() ? ui.redo : null;
  const w = ep.s?.wheel;
  if (ep.busy || (!redo && !w)) return;
  const shown = redo ? redo.sample : w.sample;
  const box = el.querySelector('[data-wheel]');
  const btn = el.querySelector('#ep-spin');
  if (!box || !btn) return;
  ep.busy = true;
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  btn.querySelector('span').textContent = 'Sorteando…';
  el.querySelectorAll('[data-act="how"], [data-act="redo-cancel"], [data-act="redo"]').forEach((b) => b.setAttribute('disabled', ''));
  live('Sorteando…');
  const motion = wheelMotion(box);
  motion.start();
  const t0 = performance.now();
  let r;
  try {
    r = await (redo ? redraw(redo.slot, redo.id) : spin(w.slot));
  } catch (e) {
    await motion.abort();
    ep.busy = false;
    live('O giro não foi salvo.');
    if (e.code === 'ep_changed' || e.code === 'ep_empty') {
      ui.redo = null;
      toast(e.message);
      await loadEp().catch(() => {});
    } else {
      toast(e.message ? `${e.message} Nada foi sorteado; tente de novo.` : 'Não foi possível girar. Tente de novo.', 'error');
    }
    rerender();
    document.getElementById('ep-spin')?.focus({ preventScroll: true });
    return;
  }
  const res = r.result;
  try {
    // A roda precisa estar na mesma roleta do resultado (outra só se o servidor tiver trocado a amostra).
    if (res.sample.join() !== shown.join()) motion.relabel(res.sample.map((id) => person(id)?.nome || id));
    const spun = performance.now() - t0;
    if (!reduced() && spun < 700) await sleep(700 - spun);
    await motion.land(res.index, res.sample.length);
    motion.highlight(res.index);
    const p = person(res.id);
    const who = names()[res.slot];
    const msg = `${who} vai conhecer ${p?.nome || ''}.`;
    live(res.already ? `${redo ? 'Esse novo sorteio já tinha sido feito no outro aparelho.' : 'Esse giro já estava feito.'} ${msg}` : msg);
    const actions = el.querySelector('[data-actions]');
    if (actions) {
      actions.innerHTML = String(html`<div class="ep-reveal"><small>${who} vai conhecer</small><strong>${p?.nome || ''}</strong>${p?.identificacao ? html`<span>${p.identificacao}</span>` : ''}</div>`);
    }
    await sleep(reduced() ? 900 : 1800);
  } finally {
    ep.busy = false;
    ui.redo = null;
    applyState(r.state);
    rerender();
    requestAnimationFrame(() => document.getElementById(r.state.wheel ? 'ep-spin' : 'ep-copy')?.focus({ preventScroll: true }));
  }
}

// ---------- Copiar sorteio (texto simples para o WhatsApp; nada é enviado sozinho) ----------
function drawText(w) {
  const lines = [`Entre páginas · Semana ${w.week}${w.cycle > 1 ? ` (ciclo ${w.cycle})` : ''}`, names().join(' e '), ''];
  w.picks.forEach((id, k) => {
    const p = person(id);
    if (!p) return;
    lines.push(`${names()[k]}: ${p.nome}${p.identificacao ? ` (${p.identificacao})` : ''}`);
    lines.push(`Leitura: ${p.leitura}`, p.bibliaUrl);
    lines.push(`Perspicaz: ${p.perspicazUrl}`);
    lines.push(`Pergunta: ${p.pergunta}`, '');
  });
  lines.push('Para o nosso estudo: tragam um versículo, uma descoberta e algo que aprenderam sobre Jeová.');
  return lines.join('\n');
}
async function copyToClipboard(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* tenta do outro jeito */ }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;';
  document.body.append(ta);
  let ok = false;
  try { ta.select(); ta.setSelectionRange(0, text.length); ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}
async function copyDraw() {
  const w = openWeek();
  if (!w) return;
  const text = drawText(w);
  if (await copyToClipboard(text)) { toast('Sorteio copiado. É só colar na conversa!'); live('Sorteio copiado.'); return; }
  modal({
    title: 'Copiar sorteio',
    body: html`<p class="ep-note">O navegador não deixou copiar sozinho. Selecione o texto abaixo e copie.</p><textarea class="ep-copy-text" readonly rows="12" aria-label="Texto do sorteio">${text}</textarea>`,
    onMount(m) { const ta = m.body.querySelector('textarea'); ta.focus(); ta.select(); },
  });
}

// ---------- Concluir a semana ----------
let concluding = false;
function concludeDialog(rerender) {
  const w = openWeek();
  if (!w || concluding) return;
  concluding = true;
  let done = false;
  modal({
    title: 'Concluir a semana?',
    body: html`<p class="ep-note">${pairNames(w)}, a data e a lembrança de vocês vão para o histórico, e a roleta da próxima semana fica liberada.</p>
      <div class="field ep-memory-field">
        <label for="ep-memory">O que queremos lembrar? <small>(opcional, fica para os dois)</small></label>
        <textarea id="ep-memory" rows="4" maxlength="${MEMORY_MAX}" placeholder="Uma frase, um versículo ou um gesto para a semana…">${ui.draft}</textarea>
        <small class="ep-memory-count" aria-live="off"><span data-count>${ui.draft.length}</span>/${MEMORY_MAX}</small>
      </div>
      <p class="form-error" role="alert"></p>`,
    footer: html`<button type="button" class="btn btn-ghost" data-cancel>Voltar ao estudo</button><span class="spacer"></span><button type="button" class="btn btn-primary" data-save>${icon('check')}<span>Guardar e concluir</span></button>`,
    onMount(m) {
      const ta = m.body.querySelector('textarea');
      const count = m.body.querySelector('[data-count]');
      const err = m.body.querySelector('.form-error');
      const save = m.foot.querySelector('[data-save]');
      ta.oninput = () => { ui.draft = ta.value; count.textContent = ta.value.length; };
      m.foot.querySelector('[data-cancel]').onclick = () => m.close();
      save.onclick = async () => {
        if (save.disabled) return;
        err.textContent = '';
        save.disabled = true;
        save.classList.add('loading');
        try {
          const r = await conclude(ta.value);
          done = true;
          ui.draft = '';
          m.close();
          if (r.already) toast(r.memorySaved ? 'A semana já tinha sido concluída no outro aparelho. A lembrança foi guardada.' : 'A semana já tinha sido concluída no outro aparelho.');
          else toast(`Semana ${w.week} guardada no histórico.`);
          live(`Semana ${w.week} concluída. A roleta da próxima semana está liberada.`);
          rerender();
          requestAnimationFrame(() => document.getElementById('ep-spin')?.focus({ preventScroll: true }));
        } catch (e) {
          // Nada mudou no servidor (ou a gravação falhou): o texto continua aqui para tentar de novo.
          err.textContent = e.code === 'ep_changed' ? e.message : `${e.message || 'Não foi possível salvar.'} A lembrança continua aqui: toque em "Guardar e concluir" para tentar de novo.`;
          if (e.code === 'ep_changed') loadEp().then(rerender).catch(() => {});
        } finally {
          save.disabled = false;
          save.classList.remove('loading');
        }
      };
      // Com mouse/teclado já dá para escrever; no celular o teclado só abre quando tocarem no campo.
      if (matchMedia('(pointer: fine)').matches) ta.focus();
    },
    onClose() { concluding = false; if (!done) live('A semana continua aberta.'); },
  });
}

let cycling = false;
async function newCycleDialog(rerender) {
  if (cycling) return;
  cycling = true;
  try {
    const next = ep.s.cycle + 1;
    const ok = await confirmDialog(`Os ${ep.s.total} personagens voltam para a roleta. O histórico do ciclo ${ep.s.cycle} continua guardado.`, { title: `Começar o ciclo ${next}?`, ok: 'Começar novo ciclo', danger: false });
    if (!ok) return;
    await startCycle();
    toast(`Ciclo ${next} começou. Boa leitura!`);
    rerender();
    requestAnimationFrame(() => document.getElementById('ep-spin')?.focus({ preventScroll: true }));
  } catch (e) {
    toast(e.message, 'error');
  } finally {
    cycling = false;
  }
}

// ---------------------------------------------------------------------------
// Roteiro
// ---------------------------------------------------------------------------
function nextSurprise() {
  const list = ep.roteiro.perguntasSurpresa;
  if (list.length < 2) { ui.surprise = 0; return; }
  let i;
  do i = Math.floor(Math.random() * list.length); while (i === ui.surprise);
  ui.surprise = i;
}
function roteiro() {
  const r = ep.roteiro;
  if (ui.surprise < 0) nextSurprise();
  const w = openWeek();
  const both = w && w.picks.every(Boolean);
  return html`<section class="ep-page">
    ${head({ eyebrow: 'Para conversar', eyeIcon: 'heart', title: raw('O que mais <em>te marcou?</em>'), lead: 'Escolham as perguntas que mais derem vontade de responder. Uma boa história já rende uma boa conversa.' })}
    ${both ? html`<div class="ep-week-pair" role="group" aria-label="Personagens desta semana">
      ${w.picks.map((id, k) => html`<button type="button" class="ep-pair-chip who-${k}" data-act="person" data-id="${id}"><small>${names()[k]}</small><strong>${person(id)?.nome}</strong></button>`)}
    </div>` : ''}
    <div class="ep-grid">
      <section class="ep-paper"><h2>Do sorteio ao encontro</h2>${steps()}</section>
      <section class="ep-paper tint-0">
        <h2>Na vez de cada um</h2>
        <ol class="ep-questions">${r.perguntas.map((q) => html`<li>${q}</li>`)}</ol>
        <div class="ep-listener"><p class="ep-eyebrow">${icon('heart')}<span>Para quem escuta</span></p><p class="ep-quote">“${r.paraQuemEscuta}”</p></div>
      </section>
    </div>
    <section class="ep-paper tint-1 ep-surprise">
      <p class="ep-eyebrow">${icon('star')}<span>Pergunta surpresa</span></p>
      <p class="ep-surprise-q" id="ep-surprise" aria-live="polite">${r.perguntasSurpresa[ui.surprise]}</p>
      <button type="button" class="btn btn-ghost" data-act="surprise">${icon('repeat')}<span>Outra pergunta</span></button>
    </section>
    <div class="ep-grid">
      <section class="ep-paper"><p class="ep-eyebrow">${icon('sparkle')}<span>Uma brincadeira</span></p><h2>Duas pistas</h2><p>${r.brincadeira}</p></section>
      <section class="ep-paper"><p class="ep-eyebrow">${icon('clock')}<span>Versão curta</span></p><h2>Quando a semana apertar</h2><p>${r.semanaCorrida}</p></section>
    </div>
    <div class="ep-actions"><a class="btn btn-primary" href="#/entre-paginas">${icon('wheel')}<span>${both ? 'Voltar às histórias da semana' : 'Ir para a roleta'}</span></a></div>
    <details class="ep-sources">
      <summary>De onde vieram as ideias?</summary>
      <p>Esta dinâmica é uma sugestão pessoal para ${names().join(' e ')}: as perguntas e o formato do sorteio foram criados para vocês, não fazem parte das publicações. Os relatos e os verbetes levam à Bíblia e ao <i>Estudo Perspicaz das Escrituras</i>, na Biblioteca On-line.</p>
      <ul>${r.fontes.map((f) => html`<li><a href="${f.url}" target="_blank" rel="noopener noreferrer">${f.titulo}</a> <span>${f.publicacao}</span></li>`)}</ul>
    </details>
  </section>`;
}

// ---------------------------------------------------------------------------
// Personagens
// ---------------------------------------------------------------------------
const FILTERS = [
  { v: 'todos', label: 'Todos' },
  { v: 'disponivel', label: 'Disponíveis' },
  { v: 'semana', label: 'Desta semana' },
  { v: 'estudado', label: 'Estudados' },
];
const STATUS_LABEL = { disponivel: 'Disponível', semana: 'Desta semana', estudado: 'Estudado' };
const collator = new Intl.Collator('pt-BR', { sensitivity: 'base' });
function filtered() {
  const q = norm(ui.q.trim());
  return ep.personagens
    .map((p) => ({ p, st: statusOf(p.id) }))
    .filter(({ p, st }) => (ui.filter === 'todos' || st === ui.filter) && (!q || norm(`${p.nome} ${p.identificacao || ''}`).includes(q)))
    .sort((a, b) => collator.compare(a.p.nome, b.p.nome));
}
function listRows(rows) {
  if (!rows.length) return html`<div class="ep-paper ep-empty"><p>Nenhum nome encontrado${ui.q.trim() ? html` para “${ui.q.trim()}”` : ''}.</p></div>`;
  return html`<div class="card list ep-list">${rows.map(({ p, st }) => html`<button type="button" class="row clickable ep-row" data-act="person" data-id="${p.id}">
    <span class="row-main"><span class="row-title">${p.nome}</span><span class="row-meta">${p.identificacao ? html`<span>${p.identificacao}</span>` : ''}<span>${p.leitura}</span></span></span>
    <span class="badge ${st === 'semana' ? 'b-accent' : st === 'estudado' ? 'b-ok' : 'b-muted'}">${STATUS_LABEL[st]}</span>
    ${icon('chevron')}
  </button>`)}</div>`;
}
const countText = (n) => (n ? `${n} ${n === 1 ? 'personagem' : 'personagens'}` : 'Nenhum nome encontrado.');
function personagens() {
  const counts = { todos: ep.personagens.length, disponivel: 0, semana: 0, estudado: 0 };
  for (const p of ep.personagens) counts[statusOf(p.id)]++;
  const rows = filtered();
  return html`<section class="ep-page ep-narrow">
    ${head({ eyebrow: `${ep.personagens.length} personagens`, eyeIcon: 'users', title: raw('Quem está <em>na roleta?</em>'), lead: raw('Toquem em um nome para ver a leitura, o verbete do <i>Perspicaz</i> e a pergunta. Consultar um nome não altera o sorteio.') })}
    <div class="ep-toolbar">
      <label class="search">${icon('search')}<input type="search" id="ep-q" value="${ui.q}" placeholder="Buscar por nome" aria-label="Buscar personagem por nome" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search"></label>
      <div class="chips ep-filters" role="group" aria-label="Filtrar por situação">${FILTERS.map((x) => html`<button type="button" class="chip ${ui.filter === x.v ? 'active' : ''}" data-act="filter" data-v="${x.v}" aria-pressed="${ui.filter === x.v ? 'true' : 'false'}">${x.label} <span class="chip-n">${counts[x.v]}</span></button>`)}</div>
    </div>
    <p class="ep-count" id="ep-count" role="status">${countText(rows.length)}</p>
    <div id="ep-list">${listRows(rows)}</div>
  </section>`;
}
function updateList(el) {
  const rows = filtered();
  const list = el.querySelector('#ep-list');
  if (list) list.innerHTML = String(listRows(rows));
  const c = el.querySelector('#ep-count');
  if (c) c.textContent = countText(rows.length);
  el.querySelectorAll('[data-act="filter"]').forEach((b) => {
    const on = b.dataset.v === ui.filter;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

// ---------------------------------------------------------------------------
// Histórico e exportação
// ---------------------------------------------------------------------------
function weekRow(w) {
  const first = w.memory ? w.memory.split('\n').find((l) => l.trim()) || '' : '';
  return html`<button type="button" class="row clickable ep-row ep-week-row" data-act="week" data-cycle="${w.cycle}" data-week="${w.week}">
    <span class="ep-week-num" aria-hidden="true">${pad2(w.week)}</span>
    <span class="row-main"><span class="row-title">${pairNames(w)}</span>
      <span class="row-meta"><span>Semana ${w.week}</span><span>${w.doneOn ? `Concluída em ${fmtDate(w.doneOn)}` : `Desde ${fmtDate(w.startedOn)}`}</span></span>
      ${first ? html`<span class="ep-memo">“${first}”</span>` : ''}
    </span>
    ${icon('chevron')}
  </button>`;
}
function historico() {
  const s = ep.s;
  const open = openWeek();
  const done = doneWeeks(s.cycle).slice().reverse();
  const older = s.cycles.filter((c) => c.cycle < s.cycle).slice().reverse();
  const hasAny = s.weeks.length > 0;
  return html`<section class="ep-page ep-narrow">
    ${head({ eyebrow: `${cycleLabel()}${done.length} de ${s.weeksPerCycle} semanas concluídas`, eyeIcon: 'clock', title: raw('Nossas <em>descobertas</em>'), lead: 'Fica tudo guardado aqui no site, para vocês dois. Toquem em uma semana para rever os personagens e a lembrança.' })}
    ${open ? html`<h2 class="ep-sub">Em andamento</h2>
      <div class="card list ep-list"><a class="row clickable ep-row ep-week-row" href="#/entre-paginas">
        <span class="ep-week-num" aria-hidden="true">${pad2(open.week)}</span>
        <span class="row-main"><span class="row-title">${open.picks[1] ? pairNames(open) : `${names()[0]}: ${person(open.picks[0])?.nome || ''}`}</span>
          <span class="row-meta"><span>Semana ${open.week}</span><span>${open.picks[1] ? `Desde ${fmtDate(open.startedOn)}` : `Falta o giro ${ARTIGO[1]} ${names()[1]}`}</span></span></span>
        <span class="badge b-accent">Continuar</span>${icon('chevron')}
      </a></div>` : ''}
    <h2 class="ep-sub">Concluídas</h2>
    ${done.length ? html`<div class="card list ep-list">${done.map(weekRow)}</div>`
      : html`<div class="ep-paper ep-empty"><h3>A primeira semana</h3><p>Quando vocês concluírem a semana, os dois nomes e a lembrança que escolherem guardar vão aparecer aqui.</p></div>`}
    ${older.map((c) => {
      const list = doneWeeks(c.cycle).slice().reverse();
      return html`<details class="ep-cycle"><summary><span>Ciclo ${c.cycle}</span><small>${list.length} ${list.length === 1 ? 'semana' : 'semanas'}</small></summary>
        ${list.length ? html`<div class="card list ep-list">${list.map(weekRow)}</div>` : html`<p class="ep-note">Nenhuma semana concluída neste ciclo.</p>`}</details>`;
    })}
    ${hasAny ? html`<section class="ep-paper ep-export">
      <h2>Guardar uma cópia</h2>
      <p>Baixem o histórico completo (todos os ciclos, com as lembranças) para guardar no aparelho. O arquivo é criado aqui mesmo e não é enviado para ninguém.</p>
      <div class="ep-actions"><button type="button" class="btn btn-ghost" data-act="export-txt">${icon('download')}<span>Texto (TXT)</span></button><button type="button" class="btn btn-ghost" data-act="export-json">${icon('download')}<span>Dados (JSON)</span></button></div>
    </section>` : ''}
  </section>`;
}
function openWeekReview(cycle, week) {
  const w = (ep.s.weeks || []).find((x) => x.cycle === cycle && x.week === week);
  if (!w) return;
  modal({
    title: `Semana ${pad2(w.week)}${cycle !== ep.s.cycle ? ` · ciclo ${cycle}` : ''}`,
    size: 'lg',
    body: html`<p class="ep-review-dates">${w.doneOn ? `Sorteada em ${fmtDate(w.startedOn)} · concluída em ${fmtDate(w.doneOn)}` : `Sorteada em ${fmtDate(w.startedOn)}`}</p>
      ${w.memory ? html`<figure class="ep-memory"><figcaption>O que queremos lembrar</figcaption><blockquote class="prewrap">${w.memory}</blockquote></figure>` : html`<p class="ep-note">Vocês não escreveram uma lembrança nesta semana.</p>`}
      <div class="ep-cards in-modal">${w.picks.map((id, k) => (id ? card(id, { tag: `${names()[k]} estudou`, who: k, inModal: true }) : ''))}</div>`,
  });
}

function exportRows() {
  const s = ep.s;
  return s.cycles.map((c) => ({
    ciclo: c.cycle,
    iniciadoEm: new Date(c.startedAt).toISOString(),
    semanas: weeksOf(c.cycle).map((w) => ({
      semana: w.week,
      situacao: w.doneAt ? 'concluída' : 'em andamento',
      sorteadaEm: w.startedOn,
      concluidaEm: w.doneOn,
      personagens: w.picks.map((id, k) => {
        const p = person(id);
        return id && p ? { participante: names()[k], id, nome: p.nome, identificacao: p.identificacao, leitura: p.leitura, bibliaUrl: p.bibliaUrl, perspicazUrl: p.perspicazUrl, pergunta: p.pergunta } : null;
      }).filter(Boolean),
      lembranca: w.memory || '',
    })),
  }));
}
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function exportHistory(kind) {
  const cycles = exportRows();
  const stamp = todayISO();
  if (kind === 'json') {
    const data = { app: 'Entre páginas', versao: 1, exportadoEm: new Date().toISOString(), participantes: names(), ciclos: cycles };
    download(`entre-paginas-historico-${stamp}.json`, JSON.stringify(data, null, 2), 'application/json;charset=utf-8');
  } else {
    const out = [`Entre páginas · ${names().join(' e ')}`, `Histórico exportado em ${fmtDate(stamp)}`, ''];
    for (const c of cycles) {
      out.push(`=== Ciclo ${c.ciclo} ===`, '');
      if (!c.semanas.length) out.push('(nenhuma semana ainda)', '');
      for (const w of c.semanas) {
        out.push(`Semana ${pad2(w.semana)} · sorteada em ${fmtDate(w.sorteadaEm)}${w.concluidaEm ? ` · concluída em ${fmtDate(w.concluidaEm)}` : ' · em andamento'}`);
        for (const p of w.personagens) {
          out.push(`${p.participante}: ${p.nome}${p.identificacao ? ` (${p.identificacao})` : ''}`, `  Leitura: ${p.leitura} · ${p.bibliaUrl}`, `  Perspicaz: ${p.perspicazUrl}`, `  Pergunta: ${p.pergunta}`);
        }
        if (w.lembranca) out.push('O que queremos lembrar:', ...w.lembranca.split('\n').map((l) => `  ${l}`));
        out.push('');
      }
    }
    download(`entre-paginas-historico-${stamp}.txt`, `\uFEFF${out.join('\r\n')}`, 'text/plain;charset=utf-8');
  }
  toast('Histórico baixado.');
}

// ---------------------------------------------------------------------------
// Aviso do que mudou no outro aparelho (atualização em segundo plano)
// ---------------------------------------------------------------------------
export function remoteNotice(before, after) {
  if (!before || !after) return;
  if (after.cycle > before.cycle) { toast(`O ciclo ${after.cycle} começou no outro aparelho.`); return; }
  const key = (w) => `${w.cycle}:${w.week}`;
  const old = new Map(before.weeks.map((w) => [key(w), w]));
  for (const w of after.weeks) {
    const o = old.get(key(w));
    for (const k of [0, 1]) {
      if (w.picks[k] && !o?.picks[k]) { toast(`${names()[k]} tirou ${person(w.picks[k])?.nome || 'um personagem'} no outro aparelho.`); live(`${names()[k]} vai conhecer ${person(w.picks[k])?.nome || ''}.`); }
      else if (w.picks[k] && o?.picks[k] && w.picks[k] !== o.picks[k]) { toast(`Novo sorteio para ${names()[k]} no outro aparelho: ${person(w.picks[k])?.nome || 'outro personagem'}.`); live(`${names()[k]} agora vai conhecer ${person(w.picks[k])?.nome || ''}.`); }
    }
    if (w.doneAt && o && !o.doneAt) toast(`A semana ${w.week} foi concluída no outro aparelho.`);
  }
}

// ---------------------------------------------------------------------------
// Rotas e eventos
// ---------------------------------------------------------------------------
export const EP_ROUTES = {
  '': { title: 'Roleta', render: roleta },
  roteiro: { title: 'Roteiro', render: roteiro },
  personagens: { title: 'Personagens', render: personagens },
  historico: { title: 'Histórico', render: historico },
};

export function mountEp(el, rerender) {
  const wheel = el.querySelector('[data-wheel]');
  if (wheel) fitLabels(wheel);
  el.onclick = (ev) => {
    const a = ev.target.closest('[data-act]');
    if (!a || !el.contains(a) || a.disabled) return;
    switch (a.dataset.act) {
      case 'spin': case 'redo-spin': doSpin(el, rerender); break;
      case 'redo': startRedo(a, rerender); break;
      case 'redo-cancel': cancelRedo(rerender); break;
      case 'how': how(); break;
      case 'person': openPerson(a.dataset.id); break;
      case 'copy': copyDraw(); break;
      case 'conclude': concludeDialog(rerender); break;
      case 'new-cycle': newCycleDialog(rerender); break;
      case 'surprise': {
        nextSurprise();
        const q = el.querySelector('#ep-surprise');
        if (q) q.textContent = ep.roteiro.perguntasSurpresa[ui.surprise];
        break;
      }
      case 'filter': ui.filter = a.dataset.v; updateList(el); break;
      case 'week': openWeekReview(Number(a.dataset.cycle), Number(a.dataset.week)); break;
      case 'export-txt': exportHistory('txt'); break;
      case 'export-json': exportHistory('json'); break;
      default: break;
    }
  };
  el.oninput = (ev) => {
    if (ev.target.id === 'ep-q') { ui.q = ev.target.value; updateList(el); }
  };
}
