// Entre páginas: estudo bíblico semanal do casal. A cada encontro, uma roleta sorteia um personagem para cada um;
// na semana seguinte, os dois contam as histórias e guardam uma lembrança.
//
// O conteúdo (personagens.json e roteiro.json) é uma cópia fiel do pacote entregue (ver entre-paginas/), com
// links da Bíblia e do Estudo Perspicaz na Biblioteca On-line (wol.jw.org). O "id" de cada personagem é a chave
// permanente: nada é derivado da posição na lista nem do nome.
//
// O sorteio acontece aqui no servidor, numa transação, para os dois aparelhos verem a mesma rodada:
// - A roleta mostra até 12 nomes, uma amostra uniforme (sem reposição) de quem ainda não saiu no ciclo. A amostra
//   fica guardada, então atualizar a página ou abrir no outro celular mostra a mesma roleta.
// - No giro, um dos setores é escolhido com chance igual. Amostra uniforme + setor uniforme = cada disponível tem
//   exatamente a mesma chance (k/n · 1/k = 1/n). A animação só mostra o resultado; nunca o decide.
// - Cada pessoa tem um giro por semana. Repetir o pedido (clique duplo, outro aparelho, nova tentativa depois de
//   uma falha de rede) devolve o resultado já salvo, sem sortear de novo.
// - Enquanto a semana está aberta, dá para "sortear de novo" para um dos dois: o nome volta para a roleta.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(DIR, name), 'utf8'));

export const PERSONAGENS = readJson('personagens.json');
export const ROTEIRO = readJson('roteiro.json');
export const IDS = PERSONAGENS.map((p) => p.id);
export const ID_SET = new Set(IDS);
// Duas pessoas por semana: 112 personagens = 56 semanas por ciclo.
export const WEEKS_PER_CYCLE = Math.floor(IDS.length / 2);
export const WHEEL_SIZE = 12;
export const MEMORY_MAX = 1500;

// Conferência ao subir o servidor: um conteúdo quebrado não pode virar sorteio errado.
(function check() {
  const fail = (m) => { throw new Error(`Entre páginas: ${m}`); };
  if (!Array.isArray(PERSONAGENS) || PERSONAGENS.length < 2) fail('personagens.json vazio.');
  if (ID_SET.size !== IDS.length) fail('há ids repetidos em personagens.json.');
  for (const p of PERSONAGENS) {
    if (!/^ep-\d{3}$/.test(p.id)) fail(`id inválido: ${p.id}`);
    if (!/^https:\/\/wol\.jw\.org\//.test(p.bibliaUrl) || !/^https:\/\/wol\.jw\.org\//.test(p.perspicazUrl)) fail(`link fora da wol.jw.org: ${p.id}`);
  }
  if (!Array.isArray(ROTEIRO.participantes) || ROTEIRO.participantes.length !== 2) fail('roteiro.json precisa de dois participantes.');
  for (const f of ROTEIRO.fontes || []) if (!/^https:\/\/(www|wol)\.jw\.org\//.test(f.url)) fail(`fonte fora do jw.org: ${f.url}`);
})();

// Amostra uniforme sem reposição, já embaralhada (Fisher–Yates parcial). randInt(n) devolve um inteiro em [0, n).
export function sampleWithout(pool, k, randInt = (n) => crypto.randomInt(n)) {
  const a = [...pool];
  const n = Math.min(k, a.length);
  for (let i = 0; i < n; i++) {
    const j = i + randInt(a.length - i);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, n);
}

// Funções ligadas ao banco do site (S = consultas preparadas, tx = transação). today() = data local (AAAA-MM-DD).
export function makeEntrePaginas({ S, tx, today, HttpError, randInt = (n) => crypto.randomInt(n) }) {
  const changed = (msg = 'A rodada mudou no outro aparelho. A tela foi atualizada.') => new HttpError(409, msg, 'ep_changed');

  function cleanMemory(v) {
    if (v == null) return '';
    if (typeof v !== 'string') throw new HttpError(400, 'Lembrança inválida.');
    // Texto simples: mantém as quebras de linha e tira caracteres de controle.
    const s = v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
    if (s.length > MEMORY_MAX) throw new HttpError(400, `A lembrança pode ter até ${MEMORY_MAX} caracteres.`);
    return s;
  }
  function intParam(v, min, max) {
    const n = Number(v);
    return Number.isInteger(n) && n >= min && n <= max ? n : null;
  }

  // Ciclo atual (o primeiro nasce no primeiro acesso).
  function currentCycle(ws, userId) {
    const c = S('SELECT MAX(cycle) AS c FROM ep_cycles WHERE workspace_id = ?').get(ws).c;
    if (c) return c;
    S('INSERT OR IGNORE INTO ep_cycles (workspace_id, cycle, started_at, started_by) VALUES (?, 1, ?, ?)').run(ws, Date.now(), userId ?? null);
    return 1;
  }
  const usedIn = (ws, cycle) => new Set(S('SELECT character_id FROM ep_picks WHERE workspace_id = ? AND cycle = ?').all(ws, cycle).map((r) => r.character_id));

  // Próximo giro do ciclo: { cycle, week, slot } (slot 0 = primeiro participante, 1 = segundo);
  // slot null = os dois já giraram e a semana espera ser concluída; null = ciclo completo.
  function nextSpin(ws, cycle) {
    const open = S('SELECT week FROM ep_weeks WHERE workspace_id = ? AND cycle = ? AND done_at IS NULL ORDER BY week LIMIT 1').get(ws, cycle);
    if (open) {
      const slots = S('SELECT slot FROM ep_picks WHERE workspace_id = ? AND cycle = ? AND week = ?').all(ws, cycle, open.week).map((r) => r.slot);
      if (slots.length >= 2) return { cycle, week: open.week, slot: null };
      return { cycle, week: open.week, slot: slots.includes(0) ? 1 : 0 };
    }
    if (IDS.length - usedIn(ws, cycle).size < 2) return null;
    const done = S('SELECT COUNT(*) AS n FROM ep_weeks WHERE workspace_id = ? AND cycle = ? AND done_at IS NOT NULL').get(ws, cycle).n;
    return { cycle, week: done + 1, slot: 0 };
  }

  // Roleta do próximo giro: reaproveita a amostra guardada enquanto ela valer para esse giro.
  function wheelFor(ws, next) {
    if (!next || next.slot == null) {
      S('DELETE FROM ep_wheels WHERE workspace_id = ?').run(ws);
      return null;
    }
    const used = usedIn(ws, next.cycle);
    const row = S('SELECT * FROM ep_wheels WHERE workspace_id = ?').get(ws);
    if (row && row.cycle === next.cycle && row.week === next.week && row.slot === next.slot) {
      let sample = [];
      try { sample = JSON.parse(row.sample); } catch { /* gera outra */ }
      if (Array.isArray(sample) && sample.length && new Set(sample).size === sample.length && sample.every((id) => ID_SET.has(id) && !used.has(id))) {
        return { ...next, sample };
      }
    }
    const sample = sampleWithout(IDS.filter((id) => !used.has(id)), WHEEL_SIZE, randInt);
    S(`INSERT INTO ep_wheels (workspace_id, cycle, week, slot, sample, created_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(workspace_id) DO UPDATE SET cycle = excluded.cycle, week = excluded.week, slot = excluded.slot,
         sample = excluded.sample, created_at = excluded.created_at`)
      .run(ws, next.cycle, next.week, next.slot, JSON.stringify(sample), Date.now());
    return { ...next, sample };
  }

  function pickResult(row, already) {
    let wheel = {};
    try { wheel = JSON.parse(row.wheel); } catch { /* sem roleta guardada */ }
    return { cycle: row.cycle, week: row.week, slot: row.slot, id: row.character_id, sample: wheel.sample || [row.character_id], index: wheel.index ?? 0, at: row.picked_at, already };
  }

  // Tudo o que a tela precisa (os dois veem o mesmo). Ordem fixa: ciclo e semana, nunca a de uma busca.
  function state(ws, userId) {
    const body = tx(() => {
      const cycle = currentCycle(ws, userId);
      const next = nextSpin(ws, cycle);
      const wheel = wheelFor(ws, next);
      const cycles = S('SELECT cycle, started_at FROM ep_cycles WHERE workspace_id = ? ORDER BY cycle').all(ws)
        .map((c) => ({ cycle: c.cycle, startedAt: c.started_at }));
      const picks = S('SELECT cycle, week, slot, character_id, picked_at FROM ep_picks WHERE workspace_id = ? ORDER BY cycle, week, slot').all(ws);
      const weeks = S('SELECT * FROM ep_weeks WHERE workspace_id = ? ORDER BY cycle, week').all(ws).map((w) => {
        const mine = picks.filter((p) => p.cycle === w.cycle && p.week === w.week);
        const at = (slot) => mine.find((p) => p.slot === slot);
        return {
          cycle: w.cycle, week: w.week, startedOn: w.started_on,
          picks: [at(0)?.character_id || null, at(1)?.character_id || null],
          pickedAt: [at(0)?.picked_at || null, at(1)?.picked_at || null],
          memory: w.memory || '', doneAt: w.done_at || null, doneOn: w.done_on || null,
        };
      });
      return {
        cycle, cycles, weeks,
        next: next && { week: next.week, slot: next.slot },
        wheel: wheel && { cycle: wheel.cycle, week: wheel.week, slot: wheel.slot, sample: wheel.sample },
        complete: !next,
        total: IDS.length, weeksPerCycle: WEEKS_PER_CYCLE,
      };
    });
    body.rev = crypto.createHash('sha1').update(JSON.stringify(body)).digest('hex').slice(0, 12);
    return body;
  }

  // Giro: { cycle, week, slot } é o giro que a tela mostrou.
  function spin(ws, userId, b = {}) {
    const cycle = intParam(b.cycle, 1, 1e6), week = intParam(b.week, 1, 1e4), slot = intParam(b.slot, 0, 1);
    if (cycle == null || week == null || slot == null) throw new HttpError(400, 'Giro inválido.');
    const result = tx(() => {
      const saved = S('SELECT * FROM ep_picks WHERE workspace_id = ? AND cycle = ? AND week = ? AND slot = ?').get(ws, cycle, week, slot);
      if (saved) return pickResult(saved, true);
      const next = nextSpin(ws, currentCycle(ws, userId));
      if (!next || next.cycle !== cycle || next.week !== week || next.slot !== slot) throw changed();
      const wheel = wheelFor(ws, next);
      const index = randInt(wheel.sample.length);
      const id = wheel.sample[index];
      const now = Date.now();
      if (slot === 0) {
        S('INSERT INTO ep_weeks (workspace_id, cycle, week, started_on, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(ws, cycle, week, today(), now, now);
      } else {
        S('UPDATE ep_weeks SET updated_at = ? WHERE workspace_id = ? AND cycle = ? AND week = ?').run(now, ws, cycle, week);
      }
      S('INSERT INTO ep_picks (workspace_id, cycle, week, slot, character_id, wheel, picked_at, picked_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(ws, cycle, week, slot, id, JSON.stringify({ sample: wheel.sample, index }), now, userId ?? null);
      S('DELETE FROM ep_wheels WHERE workspace_id = ?').run(ws);
      dropRedo(ws, cycle, week);
      return { cycle, week, slot, id, sample: wheel.sample, index, at: now, already: false };
    });
    return { result, state: state(ws, userId) };
  }

  // Sortear de novo para um dos dois, com a semana ainda aberta. O nome atual volta para a roleta (pode sair em
  // outra semana) e um novo sai pela mesma regra: amostra uniforme de quem está disponível (sem o nome atual nem
  // o do outro) + setor uniforme. "replace" é o nome que a tela mostrava: se o outro aparelho já trocou, devolve o
  // que está salvo, sem sortear outra vez (clique duplo e os dois celulares ao mesmo tempo contam uma vez só).
  // A roleta desse novo giro fica guardada no próprio sorteio ("redo"), para a tela mostrar os nomes de verdade.
  const parse = (txt) => { try { return JSON.parse(txt) || {}; } catch { return {}; } };
  function redoTarget(ws, b) {
    const cycle = intParam(b.cycle, 1, 1e6), week = intParam(b.week, 1, 1e4), slot = intParam(b.slot, 0, 1);
    const replace = typeof b.replace === 'string' ? b.replace : '';
    if (cycle == null || week == null || slot == null || !ID_SET.has(replace)) throw new HttpError(400, 'Pedido inválido.');
    const w = S('SELECT done_at FROM ep_weeks WHERE workspace_id = ? AND cycle = ? AND week = ?').get(ws, cycle, week);
    const saved = S('SELECT * FROM ep_picks WHERE workspace_id = ? AND cycle = ? AND week = ? AND slot = ?').get(ws, cycle, week, slot);
    if (!w || !saved) throw changed();
    return { cycle, week, slot, replace, done: !!w.done_at, saved };
  }
  // Amostra guardada para o novo giro, se ainda vale para a lista atual; senão, uma nova.
  function redoSample(ws, t) {
    const used = usedIn(ws, t.cycle);
    const pool = IDS.filter((id) => !used.has(id));
    if (!pool.length) throw new HttpError(409, 'Não sobrou outro nome neste ciclo para sortear.', 'ep_empty');
    const wheel = parse(t.saved.wheel);
    const kept = wheel.redo;
    if (Array.isArray(kept) && kept.length === Math.min(WHEEL_SIZE, pool.length) && new Set(kept).size === kept.length && kept.every((id) => ID_SET.has(id) && !used.has(id))) {
      return { sample: kept, wheel };
    }
    return { sample: sampleWithout(pool, WHEEL_SIZE, randInt), wheel, fresh: true };
  }
  // Um giro mudou a lista de disponíveis: as roletas de "sortear de novo" da semana são refeitas na próxima vez.
  const dropRedo = (ws, cycle, week) => S("UPDATE ep_picks SET wheel = json_remove(wheel, '$.redo') WHERE workspace_id = ? AND cycle = ? AND week = ? AND json_valid(wheel)").run(ws, cycle, week);

  function redrawWheel(ws, userId, b = {}) {
    return tx(() => {
      const t = redoTarget(ws, b);
      if (t.saved.character_id !== t.replace) throw changed('O sorteio mudou no outro aparelho. A tela foi atualizada.');
      if (t.done) throw changed('Essa semana já foi concluída. A tela foi atualizada.');
      const { sample, wheel, fresh } = redoSample(ws, t);
      if (fresh) {
        S('UPDATE ep_picks SET wheel = ? WHERE workspace_id = ? AND cycle = ? AND week = ? AND slot = ?')
          .run(JSON.stringify({ ...wheel, redo: sample }), ws, t.cycle, t.week, t.slot);
      }
      return { cycle: t.cycle, week: t.week, slot: t.slot, replace: t.replace, sample };
    });
  }

  function redraw(ws, userId, b = {}) {
    const result = tx(() => {
      const t = redoTarget(ws, b);
      if (t.saved.character_id !== t.replace) return { ...pickResult(t.saved, true), replaced: t.replace };
      if (t.done) throw changed('Essa semana já foi concluída. A tela foi atualizada.');
      const { sample, wheel } = redoSample(ws, t);
      const index = randInt(sample.length);
      const id = sample[index];
      const now = Date.now();
      S('UPDATE ep_picks SET character_id = ?, wheel = ?, picked_at = ?, picked_by = ? WHERE workspace_id = ? AND cycle = ? AND week = ? AND slot = ?')
        .run(id, JSON.stringify({ sample, index, redraws: (wheel.redraws || 0) + 1 }), now, userId ?? null, ws, t.cycle, t.week, t.slot);
      S('UPDATE ep_weeks SET updated_at = ? WHERE workspace_id = ? AND cycle = ? AND week = ?').run(now, ws, t.cycle, t.week);
      dropRedo(ws, t.cycle, t.week);
      // A roleta guardada do giro que falta (se houver) foi feita com a lista antiga: a próxima leitura refaz.
      S('DELETE FROM ep_wheels WHERE workspace_id = ?').run(ws);
      return { cycle: t.cycle, week: t.week, slot: t.slot, id, sample, index, at: now, already: false, replaced: t.replace };
    });
    return { result, state: state(ws, userId) };
  }

  // Concluir a semana: grava a lembrança (opcional) e a data uma vez só e libera a próxima roleta.
  function conclude(ws, userId, b = {}) {
    const cycle = intParam(b.cycle, 1, 1e6), week = intParam(b.week, 1, 1e4);
    if (cycle == null || week == null) throw new HttpError(400, 'Semana inválida.');
    const memory = cleanMemory(b.memory);
    const out = tx(() => {
      const w = S('SELECT * FROM ep_weeks WHERE workspace_id = ? AND cycle = ? AND week = ?').get(ws, cycle, week);
      if (!w) throw changed('Essa semana não está aberta. A tela foi atualizada.');
      const n = S('SELECT COUNT(*) AS n FROM ep_picks WHERE workspace_id = ? AND cycle = ? AND week = ?').get(ws, cycle, week).n;
      if (n < 2) throw changed('Façam os dois giros antes de concluir a semana.');
      const now = Date.now();
      if (w.done_at) {
        // Já concluída (no outro aparelho): a lembrança só entra se ninguém tiver escrito uma.
        const saved = memory && !w.memory
          ? S("UPDATE ep_weeks SET memory = ?, updated_at = ? WHERE workspace_id = ? AND cycle = ? AND week = ? AND memory = ''").run(memory, now, ws, cycle, week).changes > 0
          : false;
        return { already: true, memorySaved: saved };
      }
      const r = S(`UPDATE ep_weeks SET memory = ?, done_at = ?, done_on = ?, done_by = ?, updated_at = ?
                   WHERE workspace_id = ? AND cycle = ? AND week = ? AND done_at IS NULL`)
        .run(memory, now, today(), userId ?? null, now, ws, cycle, week);
      return { already: !r.changes, memorySaved: !!r.changes && !!memory };
    });
    return { ...out, state: state(ws, userId) };
  }

  // Novo ciclo: só depois de todas as semanas do atual, com confirmação na tela. O histórico fica.
  function newCycle(ws, userId, b = {}) {
    const from = intParam(b.from, 1, 1e6);
    if (from == null) throw new HttpError(400, 'Ciclo inválido.');
    tx(() => {
      const cur = currentCycle(ws, userId);
      if (cur !== from) return; // o outro aparelho já começou o novo ciclo
      if (nextSpin(ws, cur)) throw changed('O ciclo atual ainda não terminou.');
      S('INSERT INTO ep_cycles (workspace_id, cycle, started_at, started_by) VALUES (?, ?, ?, ?)').run(ws, cur + 1, Date.now(), userId ?? null);
    });
    return { state: state(ws, userId) };
  }

  return { state, spin, redrawWheel, redraw, conclude, newCycle, cleanMemory };
}
