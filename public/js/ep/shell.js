// Entre páginas: estrutura da área (um "site" dentro do site, como as finanças), com o visual da marca.
// Celular: abas embaixo + "Mais". Tablet/computador: menu lateral, igual ao do casamento.
import { ep, loadEp, refreshEp, names } from './data.js';
import { EP_ROUTES, mountEp, remoteNotice } from './views.js';
import { state } from '../store.js';
import { html, icon, openModal } from '../ui.js';

const TABS = [
  { id: '', label: 'Roleta', icon: 'wheel' },
  { id: 'roteiro', label: 'Roteiro', icon: 'book' },
  { id: 'personagens', label: 'Personagens', icon: 'users' },
  { id: 'historico', label: 'Histórico', icon: 'clock' },
];
export const isEpHash = () => /^#\/entre-paginas(\/|\?|$)/.test(location.hash);
const epRoute = () => location.hash.replace(/^#\/entre-paginas\/?/, '').split(/[?/]/)[0];
const href = (id) => `#/entre-paginas${id ? `/${id}` : ''}`;

export function renderEpShell(app) {
  document.body.classList.add('ep-mode');
  app.innerHTML = String(html`<div class="shell ep-shell">
    <aside class="sidebar">
      <a class="brand" href="#/entre-paginas" title="Entre páginas">
        <span class="brand-mark">${icon('book')}</span>
        <span class="brand-text"><strong>Entre páginas</strong><small id="ep-brand-sub">${names().join(' & ')}</small></span>
      </a>
      <nav class="nav" aria-label="Entre páginas">
        ${TABS.map((t) => html`<a href="${href(t.id)}" data-ep-tab="${t.id}" title="${t.label}">${icon(t.icon)}<span>${t.label}</span></a>`)}
      </nav>
      <nav class="nav ep-side-out" aria-label="Outras áreas do site">
        <a href="#/fin" title="Finanças">${icon('chart')}<span>Finanças</span></a>
        <a href="#/inicio" title="Casamento">${icon('heart')}<span>Casamento</span></a>
      </nav>
      <div class="side-foot">
        <span class="me">${icon('user')}<span>${state.user?.name || ''}</span></span>
        <button type="button" class="btn-icon" data-logout title="Sair" aria-label="Sair">${icon('logout')}</button>
      </div>
    </aside>
    <main class="main" id="main"><div id="view" class="view ep-view"></div></main>
    <nav class="tabbar" aria-label="Entre páginas">
      ${TABS.map((t) => html`<a href="${href(t.id)}" data-ep-tab="${t.id}">${icon(t.icon)}<span>${t.label}</span></a>`)}
      <button type="button" data-ep-more aria-haspopup="dialog">${icon('more')}<span>Mais</span></button>
    </nav>
    <p class="ep-sr" id="ep-live" role="status" aria-live="polite"></p>
  </div>`);
  app.querySelector('[data-logout]').onclick = () => window.dispatchEvent(new Event('app:logout'));
  app.querySelector('[data-ep-more]').onclick = openMore;
  startSync();
}

export function leaveEp() {
  document.body.classList.remove('ep-mode');
  stopSync();
}

function openMore() {
  openModal({
    title: 'Menu',
    size: 'sheet',
    body: html`<nav class="more-grid" aria-label="Outras áreas do site">
      <a href="#/fin" class="more-fin">${icon('chart')}<span>Finanças</span></a>
      <a href="#/inicio">${icon('heart')}<span>Casamento</span></a>
      <a href="#/casa">${icon('sofa')}<span>Casa nova</span></a>
    </nav>
    <div class="more-foot"><span class="me">${icon('user')} ${state.user?.name || ''}</span><button type="button" class="btn btn-ghost btn-sm" data-out>${icon('logout')}<span>Sair</span></button></div>`,
    onMount(m) {
      m.body.querySelectorAll('a').forEach((a) => { a.onclick = () => m.close(); });
      m.body.querySelector('[data-out]').onclick = () => { m.close(); window.dispatchEvent(new Event('app:logout')); };
    },
  });
}

// ---------- Sincronização: o outro celular pode girar ou concluir a semana ----------
let timer = 0;
async function sync() {
  if (!document.body.classList.contains('ep-mode') || document.visibilityState !== 'visible' || ep.busy || !ep.loaded) return;
  try {
    const r = await refreshEp();
    if (r?.before && r.before.rev !== r.after.rev) remoteNotice(r.before, r.after);
  } catch { /* sem conexão: tenta na próxima */ }
}
function startSync() { if (!timer) timer = setInterval(sync, 15e3); }
function stopSync() { clearInterval(timer); timer = 0; }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync(); });
window.addEventListener('focus', sync);

// ---------- Tela atual ----------
let loading = null;
export function renderEpView(navigated) {
  const el = document.getElementById('view');
  if (!el) return;
  // Girando: a tela só se refaz quando a roda parar (o resultado já está salvo no servidor).
  if (ep.busy && !navigated) return;
  const id = epRoute();
  const r = EP_ROUTES[id] || EP_ROUTES[''];
  const routeId = EP_ROUTES[id] ? id : '';
  document.querySelectorAll('[data-ep-tab]').forEach((a) => {
    const on = a.dataset.epTab === routeId;
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  document.title = `${r.title} · Entre páginas`;

  if (!ep.loaded) {
    el.innerHTML = '<div class="ep-loading"><span class="spinner"></span></div>';
    if (!loading) {
      loading = loadEp()
        .then(() => { const sub = document.getElementById('ep-brand-sub'); if (sub) sub.textContent = names().join(' & '); renderEpView(true); })
        .catch((e) => {
          el.innerHTML = String(html`<div class="empty">${icon('alert')}<h3>Não foi possível abrir o Entre páginas</h3><p>${e.message}</p><button type="button" class="btn btn-primary" data-retry>Tentar de novo</button></div>`);
          el.querySelector('[data-retry]').onclick = () => renderEpView(true);
        })
        .finally(() => { loading = null; });
    }
    return;
  }
  if (navigated && Date.now() - ep.loadedAt > 20e3) sync();

  const active = document.activeElement;
  const keepFocus = !navigated && active?.id && el.contains(active) ? { id: active.id, sel: [active.selectionStart, active.selectionEnd] } : null;
  el.onclick = el.oninput = el.onchange = el.onkeydown = null;
  try {
    el.innerHTML = String(r.render());
    mountEp(el, () => renderEpView(false));
  } catch (e) {
    console.error(e);
    el.innerHTML = String(html`<div class="empty">${icon('alert')}<h3>Algo deu errado nesta tela</h3><p>${e.message}</p></div>`);
  }
  if (keepFocus) {
    const n = document.getElementById(keepFocus.id);
    if (n) { n.focus({ preventScroll: true }); try { n.setSelectionRange(keepFocus.sel[0], keepFocus.sel[1]); } catch { /* ignora */ } }
  }
  if (navigated) { el.classList.remove('enter'); void el.offsetWidth; el.classList.add('enter'); window.scrollTo(0, 0); }
}
