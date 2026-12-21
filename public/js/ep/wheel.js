// Roleta do Entre páginas: desenho (SVG) e animação. A animação nunca escolhe nada: ela começa a girar no toque,
// espera o resultado do servidor e desacelera até o setor sorteado, na mesma roleta que está na tela.
import { html, raw, esc } from '../ui.js';

// Tons da casa (verde-floresta, terracota, ardósia, ocre, oliva, vinho), com texto marfim legível em todos.
const COLORS = ['#2f5a45', '#9c4f36', '#38516a', '#835820', '#4f6a44', '#74435a'];
const R = 230;        // raio dos setores
const LABEL_R = 146;  // onde fica o meio do nome
const LABEL_MAX = 146; // espaço do nome entre o miolo e a borda

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const f = (n) => Math.round(n * 100) / 100;

function sectorColor(i, n) {
  const P = COLORS.length;
  // Evita duas cores iguais lado a lado no fechamento da roda (ex.: 7 setores).
  if (n > 1 && i === n - 1 && i % P === 0) return COLORS[2];
  return COLORS[i % P];
}

// names: nomes na ordem dos setores (o setor 0 começa embaixo do ponteiro).
export function wheelSvg(names) {
  const n = Math.max(1, names.length);
  const step = 360 / n;
  const h = (step / 2) * Math.PI / 180;
  const p1 = `${f(-R * Math.sin(h))} ${f(-R * Math.cos(h))}`;
  const p2 = `${f(R * Math.sin(h))} ${f(-R * Math.cos(h))}`;
  const sectors = names.map((name, i) => {
    const angle = step * i;
    const size = Math.max(11, Math.min(22, LABEL_MAX / (name.length * 0.6)));
    // Nome ao longo do raio, sempre de pé: na metade direita lê do centro para a borda; na esquerda, ao contrário.
    const flip = angle >= 180;
    const shape = n === 1
      ? `<circle r="${R}" fill="${sectorColor(i, n)}"/>`
      : `<path d="M0 0L${p1}A${R} ${R} 0 0 1 ${p2}Z" fill="${sectorColor(i, n)}"/>`;
    return `<g class="ep-sector" data-i="${i}" transform="rotate(${f(angle)})">${shape}<text class="ep-sector-name" text-anchor="middle" dy=".35em" style="font-size:${f(size)}px" transform="translate(0 -${LABEL_R}) rotate(${flip ? 90 : -90})">${esc(name)}</text></g>`;
  }).join('');
  const lines = n > 1 ? names.map((_, i) => `<path d="M0 0L0 -${R}" transform="rotate(${f(step * i - step / 2)})"/>`).join('') : '';
  const dots = Array.from({ length: 24 }, (_, i) => `<circle class="ep-dot ${i % 2 ? 'odd' : ''}" cy="-241" r="${i % 3 === 0 ? 3.4 : 2}" transform="rotate(${i * 15})"/>`).join('');
  return raw(`<svg class="ep-wheel-svg" viewBox="-262 -272 524 534" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="epGold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8a5a24"/><stop offset=".42" stop-color="#e6c487"/><stop offset=".7" stop-color="#c39a55"/><stop offset="1" stop-color="#9a6a2c"/></linearGradient>
      <radialGradient id="epShine"><stop offset=".2" stop-color="#000" stop-opacity=".18"/><stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#fff3d1" stop-opacity=".12"/></radialGradient>
    </defs>
    <circle r="256" class="ep-w-halo"/>
    <circle r="250" fill="url(#epGold)"/>
    <g class="ep-w-dots">${dots}</g>
    <g class="ep-rotor" transform="rotate(0)">${sectors}<g class="ep-w-lines">${lines}</g><circle r="${R}" fill="url(#epShine)" stroke="#f1dca6" stroke-width="2.5"/></g>
    <circle r="60" fill="url(#epGold)"/>
    <circle r="53" class="ep-w-hub"/>
    <g class="ep-w-book">
      <path d="M-31 -13Q-15 -15 -2 -6V22Q-15 13 -31 13Z"/><path d="M31 -13Q15 -15 2 -6V22Q15 13 31 13Z"/>
      <path class="ep-w-book-line" d="M-31 18Q-15 17 0 27Q15 17 31 18"/>
      <path class="ep-w-star" d="M0 -36L3 -27 12 -24 3 -21 0 -12 -3 -21 -12 -24 -3 -27Z"/>
    </g>
    <g class="ep-w-pointer"><path d="M-19 -246Q-20 -270 0 -270T19 -246L0 -212Z"/><circle cy="-250" r="6.5"/></g>
  </svg>`);
}

// Ângulo de repouso (múltiplo de 360 + ajuste) que deixa o setor "index" embaixo do ponteiro.
function targetFor(current, index, n, minTurns) {
  const step = 360 / n;
  const jitter = n > 1 ? (Math.random() - 0.5) * step * 0.6 : 0; // pousa em um ponto qualquer dentro do setor
  const base = -index * step + jitter;
  let t = base + 360 * Math.ceil((current + minTurns * 360 - base) / 360);
  if (t < current + minTurns * 360) t += 360;
  return t;
}

// Controla a animação de uma roleta já desenhada no elemento "box".
export function wheelMotion(box) {
  const rotor = () => box.querySelector('.ep-rotor');
  let angle = 0, raf = 0, phase = 'idle', last = 0;
  const SPEED = 900; // graus por segundo na fase rápida
  const set = (a) => { angle = a; rotor()?.setAttribute('transform', `rotate(${f(a % 360)})`); };

  function start() {
    if (reduced()) { phase = 'waiting'; box.classList.add('spinning'); return; }
    phase = 'accel';
    box.classList.add('spinning');
    const t0 = performance.now();
    last = t0;
    const tick = (now) => {
      if (phase !== 'accel') return;
      const dt = (now - last) / 1000;
      last = now;
      const v = SPEED * Math.min(1, (now - t0) / 450); // acelera em 0,45 s
      set(angle + v * dt);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  }

  // Desacelera até o setor sorteado. Resolve quando a roda para.
  function land(index, n) {
    cancelAnimationFrame(raf);
    box.classList.remove('spinning');
    if (reduced() || phase === 'waiting') {
      phase = 'idle';
      set(targetFor(angle, index, n, 0));
      return Promise.resolve();
    }
    phase = 'landing';
    const from = angle;
    const to = targetFor(from, index, n, 2.2);
    const dist = to - from;
    // Curva que começa na velocidade atual e para suave: 1-(1-u)^3 tem inclinação 3 no início.
    const T = Math.max(1600, Math.min(4200, (3 * dist / SPEED) * 1000));
    const t0 = performance.now();
    return new Promise((resolve) => {
      const tick = (now) => {
        const u = Math.min(1, (now - t0) / T);
        set(from + dist * (1 - (1 - u) ** 3));
        if (u < 1) raf = requestAnimationFrame(tick);
        else { phase = 'idle'; resolve(); }
      };
      raf = requestAnimationFrame(tick);
    });
  }

  // Erro no giro: a roda para devagar onde estiver, sem marcar resultado.
  function abort() {
    cancelAnimationFrame(raf);
    box.classList.remove('spinning');
    if (reduced() || phase !== 'accel') { phase = 'idle'; return Promise.resolve(); }
    phase = 'landing';
    const from = angle, dist = 240, T = 900, t0 = performance.now();
    return new Promise((resolve) => {
      const tick = (now) => {
        const u = Math.min(1, (now - t0) / T);
        set(from + dist * (1 - (1 - u) ** 3));
        if (u < 1) raf = requestAnimationFrame(tick); else { phase = 'idle'; resolve(); }
      };
      raf = requestAnimationFrame(tick);
    });
  }

  // Troca os nomes da roleta sem parar o giro (só se o servidor usou outra roleta, o que é raro).
  function relabel(names) {
    const holder = document.createElement('div');
    holder.innerHTML = String(wheelSvg(names));
    const fresh = holder.querySelector('.ep-rotor');
    rotor()?.replaceWith(fresh);
    set(angle);
    fitLabels(box);
  }

  function highlight(index) {
    box.querySelectorAll('.ep-sector').forEach((g) => g.classList.toggle('win', Number(g.dataset.i) === index));
    box.classList.add('landed');
  }

  return { start, land, abort, relabel, highlight, get phase() { return phase; } };
}

// Ajusta os nomes compridos ("Maria de Betânia", "Ebede-Meleque") ao espaço real, medido depois de desenhar.
export function fitLabels(box) {
  const fit = () => box.querySelectorAll('.ep-sector-name').forEach((t) => {
    try {
      const len = t.getComputedTextLength();
      const size = parseFloat(t.style.fontSize) || 16;
      if (len > LABEL_MAX) t.style.fontSize = `${Math.max(9, (size * LABEL_MAX) / len).toFixed(2)}px`;
    } catch { /* fora da tela: fica a estimativa */ }
  });
  fit();
  document.fonts?.ready.then(fit).catch(() => {});
}

export const wheelBox = (names) => html`<div class="ep-wheel" data-wheel>${wheelSvg(names)}<span class="ep-spark" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span></div>`;
