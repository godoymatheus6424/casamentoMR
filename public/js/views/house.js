// Casa nova: enxoval por cômodo. Dois jeitos de ver: a planta (clica no cômodo) ou a lista por cômodo.
import { state, create, update, remove, bulkCreate, emit } from '../store.js';
import { html, raw, icon, pageHead, chips, searchBox, empty, formModal, toast, run, norm, sum, money, plural, progress, confirmDialog, downloadCSV, csvMoney } from '../ui.js';
import { ROOMS, roomOf, HOUSE_TEMPLATE } from '../house-seed.js';

const COLL = 'house';
const STATUS = [
  { value: 'falta', label: 'Falta comprar' },
  { value: 'comprado', label: 'Comprado' },
  { value: 'ganhamos', label: 'Ganhamos de presente' },
];
const isDone = (it) => it.status === 'comprado' || it.status === 'ganhamos';

const savedMode = () => { try { return localStorage.getItem('casa-view') === 'lista' ? 'lista' : 'planta'; } catch { return 'planta'; } };
const ui = { mode: savedMode(), room: '', filter: 'falta', q: '' };

function setMode(m) {
  ui.mode = m;
  try { localStorage.setItem('casa-view', m); } catch { /* ignora */ }
  emit();
}

// Faltando primeiro, na ordem da lista; o que já temos vai para o fim.
const sortItems = (list) => [...list].sort((a, b) => (isDone(a) - isDone(b)) || (a.order ?? 0) - (b.order ?? 0) || String(a.name).localeCompare(String(b.name), 'pt-BR'));

function roomStats(items, id) {
  const list = items.filter((it) => roomOf(it.room).id === id);
  const done = list.filter(isDone).length;
  return { list, total: list.length, done, essMissing: list.filter((it) => it.essential && !isDone(it)).length };
}

function itemForm(it = {}) {
  formModal({
    title: it.id ? 'Editar item' : 'Novo item',
    values: { room: ui.room || 'cozinha', status: 'falta', essential: true, ...it },
    fields: [
      { name: 'name', label: 'Item', required: true, full: true, placeholder: 'Ex.: Jogo de panelas' },
      { name: 'room', label: 'Cômodo', type: 'select', options: ROOMS.map((r) => ({ value: r.id, label: r.label })) },
      { name: 'status', label: 'Situação', type: 'select', options: STATUS },
      { name: 'qty', label: 'Quantidade', type: 'number', min: 1 },
      { name: 'price', label: 'Valor (opcional)', type: 'money', hint: 'O que pagou ou quanto pretende gastar.' },
      { name: 'essential', label: 'Essencial (precisa para mudar)', type: 'checkbox', full: true },
      { name: 'link', label: 'Link da loja (opcional)', type: 'url', full: true, placeholder: 'https://…' },
      { name: 'notes', label: 'Observações', type: 'textarea', full: true, rows: 2, placeholder: 'Cor, medida, modelo…' },
    ],
    onSubmit: async (d) => {
      if (d.link && !/^https?:\/\//i.test(d.link)) d.link = `https://${d.link}`;
      if (it.id) await update(COLL, it.id, d);
      else await create(COLL, { ...d, order: state.items[COLL].length });
      toast('Item salvo');
    },
    onDelete: it.id ? async () => { await remove(COLL, it.id); toast('Item excluído'); } : null,
  });
}

async function addSuggested() {
  const have = new Set(state.items[COLL].map((it) => `${roomOf(it.room).id}|${norm(it.name)}`));
  const missing = HOUSE_TEMPLATE.filter(([room, name]) => !have.has(`${room}|${norm(name)}`));
  if (!missing.length) { toast('Todos os itens sugeridos já estão na lista.'); return; }
  if (state.items[COLL].length && !(await confirmDialog(`Adicionar ${plural(missing.length, 'item sugerido', 'itens sugeridos')} que ainda não estão na lista?`, { ok: 'Adicionar', danger: false, title: 'Lista sugerida' }))) return;
  const base = state.items[COLL].length;
  await run(async () => {
    await bulkCreate(COLL, missing.map(([room, name, ess, qty], i) => ({ name, room, essential: !!ess, qty: qty || null, status: 'falta', order: base + i })));
    toast(`${plural(missing.length, 'item adicionado', 'itens adicionados')}`);
  });
}

// ---------------------------------------------------------------------------
// Linha de item (usada na planta e na lista)
// ---------------------------------------------------------------------------
function itemRow(it, { showEssential = true } = {}) {
  const done = isDone(it);
  const link = /^https?:\/\//i.test(it.link || '') ? it.link : '';
  return html`<div class="row clickable ${done ? 'is-done' : ''}" data-act="edit" data-id="${it.id}">
    <input type="checkbox" class="tick" data-act="toggle" data-id="${it.id}" ${done ? raw('checked') : ''} aria-label="Já temos" title="Já temos">
    <div class="row-main">
      <div class="row-title">${it.name}${it.qty > 1 ? html` <span class="house-qty">× ${it.qty}</span>` : ''}</div>
      <div class="row-meta">
        ${showEssential && it.essential && !done ? html`<span class="text-warn">essencial</span>` : ''}
        ${it.status === 'ganhamos' ? html`<span class="text-ok">${icon('gift')} presente</span>` : it.status === 'comprado' ? html`<span class="text-ok">comprado</span>` : ''}
        ${it.price ? html`<span>${money(it.price)}</span>` : ''}
        ${link ? html`<a class="house-link" href="${link}" target="_blank" rel="noopener noreferrer">${icon('link')} loja</a>` : ''}
        ${it.notes ? html`<span title="${it.notes}">${icon('note')}</span>` : ''}
      </div>
    </div>
  </div>`;
}

// ---------------------------------------------------------------------------
// Planta (maquete): duas versões, deitada no computador e em pé no celular
// ---------------------------------------------------------------------------
const PLANS = {
  wide: { w: 640, h: 420, rooms: {
    sala: [0, 0, 340, 250], cozinha: [340, 0, 168, 160], lavanderia: [508, 0, 132, 160],
    geral: [340, 160, 300, 90], banheiro: [0, 250, 170, 170], quarto: [170, 250, 470, 170],
  } },
  tall: { w: 400, h: 600, rooms: {
    cozinha: [0, 0, 260, 150], lavanderia: [260, 0, 140, 150], sala: [0, 150, 400, 210],
    geral: [0, 360, 400, 70], banheiro: [0, 430, 150, 170], quarto: [150, 430, 250, 170],
  } },
};
// Móveis em traço, no canto de baixo à direita de cada cômodo: [largura, altura, desenho].
const FURNITURE = {
  sala: [110, 60, '<rect x="24" y="2" width="38" height="16" rx="3"/><rect x="0" y="34" width="86" height="24" rx="5"/><rect x="7" y="27" width="72" height="9" rx="3"/><circle cx="102" cy="48" r="8"/><path d="M102 40v-8m-4 4h8"/>'],
  cozinha: [92, 34, '<rect x="0" y="0" width="92" height="34" rx="3"/><circle cx="13" cy="10" r="5"/><circle cx="29" cy="10" r="5"/><circle cx="13" cy="24" r="5"/><circle cx="29" cy="24" r="5"/><rect x="52" y="7" width="32" height="20" rx="4"/>'],
  lavanderia: [40, 42, '<rect x="0" y="0" width="40" height="42" rx="4"/><circle cx="20" cy="24" r="11"/><path d="M6 7h10"/>'],
  quarto: [116, 72, '<rect x="0" y="2" width="18" height="18" rx="2"/><rect x="26" y="0" width="90" height="72" rx="4"/><rect x="32" y="6" width="36" height="15" rx="4"/><rect x="74" y="6" width="36" height="15" rx="4"/><path d="M26 30h90"/>'],
  banheiro: [74, 48, '<rect x="3" y="0" width="24" height="10" rx="2"/><ellipse cx="15" cy="30" rx="12" ry="15"/><rect x="38" y="0" width="36" height="24" rx="7"/><circle cx="56" cy="12" r="6"/>'],
};

function planSvg(kind, stats) {
  const P = PLANS[kind];
  const rooms = ROOMS.map((r) => {
    const [x, y, w, h] = P.rooms[r.id];
    const s = stats[r.id];
    const ratio = s.total ? s.done / s.total : 0;
    const on = ui.room === r.id;
    const f = FURNITURE[r.id];
    const pad = 14;
    const compact = h < 100;
    const countTxt = s.total ? `${s.done} de ${s.total}` : 'vazio';
    // Cômodo estreito: "3 essenciais" (a cor já diz que faltam).
    const essTxt = s.essMissing ? `${plural(s.essMissing, 'essencial', 'essenciais')}${w >= 200 ? ' faltando' : ''}` : s.total && s.done === s.total ? 'completo ✓' : '';
    const fits = f && w - pad * 2 >= f[0] && h - pad * 2 - 64 >= f[1];
    const label = `${r.label}: ${countTxt}${essTxt ? `, ${essTxt}` : ''}`;
    return html`<g class="plan-room ${on ? 'on' : ''}" id="plan-${kind}-${r.id}" data-act="room" data-room="${r.id}" tabindex="0" role="button" aria-pressed="${on ? 'true' : 'false'}" aria-label="${label}">
      <title>${label}</title>
      <rect class="plan-floor" x="${x}" y="${y}" width="${w}" height="${h}"/>
      <rect class="plan-fill" x="${x}" y="${y}" width="${w}" height="${h}" fill-opacity="${(0.05 + ratio * 0.42).toFixed(3)}"/>
      ${fits ? html`<g class="plan-furn" transform="translate(${x + w - pad - f[0]} ${y + h - pad - f[1]})">${raw(f[2])}</g>` : ''}
      <rect class="plan-hl" x="${x + 4}" y="${y + 4}" width="${w - 8}" height="${h - 8}" rx="3"/>
      <text class="plan-name" x="${x + pad}" y="${y + 28}">${r.label}</text>
      ${compact
        ? html`<text class="plan-meta" x="${x + pad}" y="${y + 50}">${countTxt}${essTxt ? html` · <tspan class="${s.essMissing ? 'plan-warn' : 'plan-ok'}">${essTxt}</tspan>` : ''}</text>`
        : html`<text class="plan-meta" x="${x + pad}" y="${y + 48}">${countTxt}</text>
          ${essTxt ? html`<text class="plan-meta ${s.essMissing ? 'plan-warn' : 'plan-ok'}" x="${x + pad}" y="${y + 66}">${essTxt}</text>` : ''}`}
    </g>`;
  });
  return html`<svg class="plan plan-${kind}" viewBox="-4 -4 ${P.w + 8} ${P.h + 8}" role="group" aria-label="Planta da casa: escolha um cômodo">
    ${rooms}
    <rect class="plan-wall" x="0" y="0" width="${P.w}" height="${P.h}"/>
  </svg>`;
}

function roomPanel(items, stats) {
  if (!ui.room) {
    return html`<div class="house-rooms card list">
      ${ROOMS.map((r) => {
        const s = stats[r.id];
        return html`<div class="row clickable" data-act="room" data-room="${r.id}">
          <div class="row-main">
            <div class="row-title">${r.label}</div>
            <div class="row-meta"><span>${s.total ? `${s.done} de ${s.total}` : 'nenhum item'}</span>${s.essMissing ? html`<span class="text-warn">${plural(s.essMissing, 'essencial', 'essenciais')} faltando</span>` : ''}</div>
            ${s.total ? html`<div class="house-room-bar">${progress(s.done / s.total, 'ok')}</div>` : ''}
          </div>
          ${icon('chevron')}
        </div>`;
      })}
    </div>`;
  }
  const r = roomOf(ui.room);
  const s = stats[r.id];
  const ess = sortItems(s.list.filter((it) => it.essential));
  const extra = sortItems(s.list.filter((it) => !it.essential));
  const block = (title, sub, list) => (list.length ? html`<section class="group">
      <h3 class="group-title">${title}<span class="group-n">${list.filter((x) => !isDone(x)).length ? `faltam ${list.filter((x) => !isDone(x)).length}` : 'tudo certo'}</span></h3>
      ${sub ? html`<p class="house-sub">${sub}</p>` : ''}
      <div class="card list">${list.map((it) => itemRow(it, { showEssential: false }))}</div>
    </section>` : '');
  return html`<div class="house-room-head">
      <button type="button" class="btn btn-ghost btn-sm" data-act="rooms">${icon('back')}<span>Cômodos</span></button>
      <h2>${r.label}</h2>
      <button type="button" class="btn btn-primary btn-sm" data-act="add">${icon('plus')}<span>Item</span></button>
    </div>
    ${r.hint ? html`<p class="house-sub">${r.hint}</p>` : ''}
    ${s.total ? html`<div class="card progress-card">${progress(s.done / s.total, 'ok')}<span>${s.done} de ${s.total} itens · ${Math.round((s.done / s.total) * 100)}%</span></div>` : ''}
    ${!s.total ? empty('plus', 'Nada neste cômodo ainda', 'Adicione o que vocês precisam aqui.') : ''}
    ${block('Essenciais', 'O básico para mudar.', ess)}
    ${block('Pode esperar', 'Para depois, ou para pedir de presente.', extra)}`;
}

// ---------------------------------------------------------------------------
// Lista por cômodo
// ---------------------------------------------------------------------------
function listView(items) {
  const q = norm(ui.q.trim());
  const missing = items.filter((it) => !isDone(it));
  const filtered = items.filter((it) => {
    if (ui.filter === 'falta' && isDone(it)) return false;
    if (ui.filter === 'essenciais' && (!it.essential || isDone(it))) return false;
    if (ui.filter === 'temos' && !isDone(it)) return false;
    if (q && !norm(`${it.name} ${it.notes || ''} ${roomOf(it.room).label}`).includes(q)) return false;
    return true;
  });
  const groups = ROOMS.map((r) => ({ r, all: items.filter((it) => roomOf(it.room).id === r.id), list: sortItems(filtered.filter((it) => roomOf(it.room).id === r.id)) })).filter((g) => g.list.length);
  return html`<div class="toolbar">${searchBox('q-house', ui.q, 'Buscar item…')}</div>
    ${chips('filter', [
      { value: 'falta', label: 'Falta comprar', count: missing.length },
      { value: 'essenciais', label: 'Essenciais faltando', count: missing.filter((it) => it.essential).length },
      { value: 'temos', label: 'Já temos', count: items.length - missing.length },
      { value: 'todos', label: 'Todos', count: items.length },
    ], ui.filter)}
    ${!groups.length ? empty('search', 'Nada por aqui', ui.filter === 'falta' || ui.filter === 'essenciais' ? (q ? 'Nenhum item corresponde à busca.' : 'Nada faltando. Casa montada!') : 'Nenhum item corresponde ao filtro.')
      : html`<div class="house-groups">${groups.map((g) => html`<section class="group">
        <h2 class="group-title">${g.r.label}<span class="group-n">${g.all.filter(isDone).length}/${g.all.length}</span></h2>
        <div class="card list">${g.list.map((it) => itemRow(it))}</div>
      </section>`)}</div>`}`;
}

export default {
  render() {
    const items = state.items[COLL];
    const total = items.length;
    const done = items.filter(isDone).length;
    const essMissing = items.filter((it) => it.essential && !isDone(it)).length;
    const spent = sum(items.filter(isDone), (it) => it.price);
    const planned = sum(items.filter((it) => !isDone(it)), (it) => it.price);
    const stats = Object.fromEntries(ROOMS.map((r) => [r.id, roomStats(items, r.id)]));

    const head = pageHead('Casa nova', total ? `${done} de ${total} itens${essMissing ? ` · ${plural(essMissing, 'essencial faltando', 'essenciais faltando')}` : ''}` : 'Enxoval da casa, por cômodo',
      html`${total ? html`<button type="button" class="btn btn-ghost hide-sm" data-act="export">${icon('download')}<span>Exportar</span></button>` : ''}<button type="button" class="btn btn-primary" data-act="add">${icon('plus')}<span>Item</span></button>`);

    if (!total) {
      return html`${head}${empty('sofa', 'Monte o enxoval da casa nova', `Comece com a lista sugerida: ${HOUSE_TEMPLATE.length} itens separados por cômodo, com o essencial marcado, juntados das principais listas de casa nova. Depois é só tirar o que não precisam e ir marcando o que compraram.`,
        html`<div class="empty-actions"><button type="button" class="btn btn-primary" data-act="template">Usar lista sugerida</button><button type="button" class="btn btn-ghost" data-act="add">Começar do zero</button></div>`)}`;
    }

    return html`${head}
      <div class="card progress-card">${progress(done / total, 'ok')}
        <span>${Math.round((done / total) * 100)}% da casa montada${spent ? ` · ${money(spent)} gastos` : ''}${planned ? ` · ≈ ${money(planned)} no que falta` : ''}</span></div>
      <div class="house-switch seg" role="tablist" aria-label="Como ver">
        <button type="button" role="tab" class="${ui.mode === 'planta' ? 'active' : ''}" aria-selected="${ui.mode === 'planta' ? 'true' : 'false'}" data-act="mode" data-mode="planta">${icon('home')}<span>Planta</span></button>
        <button type="button" role="tab" class="${ui.mode === 'lista' ? 'active' : ''}" aria-selected="${ui.mode === 'lista' ? 'true' : 'false'}" data-act="mode" data-mode="lista">${icon('list')}<span>Lista</span></button>
      </div>
      ${ui.mode === 'lista' ? listView(items) : html`<div class="house-plan">
        <div class="house-map">
          ${planSvg('wide', stats)}${planSvg('tall', stats)}
          <p class="house-legend"><i></i>quanto mais verde, mais completo · toque num cômodo</p>
        </div>
        <div class="house-panel" id="house-panel">${roomPanel(items, stats)}</div>
      </div>`}
      <p class="foot-actions"><button type="button" class="btn btn-ghost btn-sm" data-act="template">${icon('plus')}<span>Adicionar itens sugeridos que faltam</span></button></p>`;
  },

  mount(el) {
    const pickRoom = (id) => {
      ui.room = id;
      emit();
      if (window.innerWidth < 1280) document.getElementById('house-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    el.onclick = (e) => {
      if (e.target.closest('a[href]')) return; // link da loja abre normalmente
      const a = e.target.closest('[data-act]');
      if (!a) return;
      const id = a.dataset.id;
      switch (a.dataset.act) {
        case 'add': itemForm(); break;
        case 'edit': itemForm(state.items[COLL].find((x) => x.id === id)); break;
        case 'toggle': run(() => update(COLL, id, { status: a.checked ? 'comprado' : 'falta' })); break;
        case 'room': pickRoom(a.dataset.room); break;
        case 'rooms': ui.room = ''; emit(); break;
        case 'mode': setMode(a.dataset.mode); break;
        case 'chip': ui[a.dataset.group] = a.dataset.val; emit(); break;
        case 'template': addSuggested(); break;
        case 'export': {
          const rows = [['Cômodo', 'Item', 'Essencial', 'Quantidade', 'Situação', 'Valor', 'Link', 'Observações']];
          for (const r of ROOMS) {
            for (const it of sortItems(state.items[COLL].filter((x) => roomOf(x.room).id === r.id))) {
              rows.push([r.label, it.name, it.essential ? 'Sim' : 'Não', it.qty || '', STATUS.find((s) => s.value === it.status)?.label || 'Falta comprar', csvMoney(it.price), it.link || '', it.notes || '']);
            }
          }
          downloadCSV('casa-nova.csv', rows);
          break;
        }
      }
    };
    el.onkeydown = (e) => {
      const g = e.target.closest?.('.plan-room');
      if (!g || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      pickRoom(g.dataset.room);
    };
    el.oninput = (e) => { if (e.target.id === 'q-house') { ui.q = e.target.value; emit(); } };
  },
};
