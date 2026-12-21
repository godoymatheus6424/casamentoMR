// Testes do Entre páginas (node --test, sem dependências). Usam bancos em pastas temporárias e um servidor
// local de teste: nunca tocam em data/ nem no histórico real.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { openDb, helpers } from '../lib/db.js';
import {
  makeEntrePaginas, sampleWithout, PERSONAGENS, ROTEIRO, IDS, WEEKS_PER_CYCLE, WHEEL_SIZE, MEMORY_MAX,
} from '../lib/entre-paginas/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

class HttpError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}
const tmpDir = (tag) => fs.mkdtempSync(path.join(os.tmpdir(), `ep-teste-${tag}-`));
const rmDir = (dir) => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* o SO limpa depois */ } };

// Banco temporário com casamentos de teste.
function setupDb(workspaces = ['casal-a', 'casal-b']) {
  const dir = tmpDir('db');
  const db = openDb(dir);
  const { S, tx } = helpers(db);
  for (const id of workspaces) {
    S("INSERT INTO workspaces (id, name, plan, created_at) VALUES (?, ?, 'lifetime', ?)").run(id, `Teste ${id}`, Date.now());
  }
  let day = 0;
  const today = () => new Date(Date.UTC(2027, 0, 1 + day)).toISOString().slice(0, 10);
  const EP = makeEntrePaginas({ S, tx, today, HttpError });
  return { db, S, EP, dir, nextDay: () => { day += 7; }, close() { db.close(); rmDir(dir); } };
}

// Faz uma semana inteira (dois giros e a conclusão) a partir da tela atual.
function playWeek(EP, ws, memory = '') {
  const picks = [];
  for (const slot of [0, 1]) {
    const s = EP.state(ws, 1);
    assert.ok(s.wheel, 'a roleta do giro deveria existir');
    assert.equal(s.wheel.slot, slot);
    const { result } = EP.spin(ws, 1, { cycle: s.wheel.cycle, week: s.wheel.week, slot });
    assert.equal(result.already, false);
    assert.equal(result.sample[result.index], result.id, 'o setor sorteado é o personagem salvo');
    picks.push(result.id);
  }
  const s = EP.state(ws, 1);
  const open = s.weeks.find((w) => !w.doneAt);
  const r = EP.conclude(ws, 1, { cycle: open.cycle, week: open.week, memory });
  assert.equal(r.already, false);
  return picks;
}

// ---------------------------------------------------------------------------
describe('conteúdo', () => {
  test('112 personagens com ids únicos e links da Biblioteca On-line', () => {
    assert.equal(PERSONAGENS.length, 112);
    assert.equal(new Set(IDS).size, 112);
    assert.equal(WEEKS_PER_CYCLE, 56);
    PERSONAGENS.forEach((p, i) => {
      assert.equal(p.id, `ep-${String(i + 1).padStart(3, '0')}`);
      for (const k of ['nome', 'leitura', 'pergunta']) assert.ok(String(p[k] || '').trim(), `${p.id} sem ${k}`);
      assert.match(p.bibliaUrl, /^https:\/\/wol\.jw\.org\//);
      assert.match(p.perspicazUrl, /^https:\/\/wol\.jw\.org\//);
    });
    assert.deepEqual(ROTEIRO.participantes, ['Matheus', 'Rafa']);
    for (const f of ROTEIRO.fontes) assert.match(f.url, /^https:\/\/(www|wol)\.jw\.org\//);
  });

  test('cópia idêntica ao pacote entregue (quando a pasta de referência existe)', (t) => {
    const ref = path.join(ROOT, 'entre-paginas');
    if (!fs.existsSync(path.join(ref, 'personagens.json'))) return t.skip('pasta entre-paginas/ ausente');
    for (const f of ['personagens.json', 'roteiro.json']) {
      const a = JSON.parse(fs.readFileSync(path.join(ref, f), 'utf8'));
      const b = JSON.parse(fs.readFileSync(path.join(ROOT, 'lib', 'entre-paginas', f), 'utf8'));
      assert.deepEqual(b, a, f);
    }
  });
});

// ---------------------------------------------------------------------------
describe('sorteio justo', () => {
  // Enumera todas as sequências possíveis do gerador (cada uma igualmente provável) e conta quem sai.
  function exactCounts(n, k) {
    const pool = Array.from({ length: n }, (_, i) => `p${i}`);
    const counts = Object.fromEntries(pool.map((p) => [p, 0]));
    const sizes = Array.from({ length: Math.min(k, n) }, (_, i) => n - i);
    const walk = (seq) => {
      if (seq.length === sizes.length) {
        let i = 0;
        const sample = sampleWithout(pool, k, () => seq[i++]);
        for (let idx = 0; idx < sample.length; idx++) counts[sample[idx]]++; // setor escolhido com chance igual
        return;
      }
      for (let v = 0; v < sizes[seq.length]; v++) walk([...seq, v]);
    };
    walk([]);
    return counts;
  }

  test('amostra + setor: cada disponível tem exatamente a mesma chance', () => {
    for (const [n, k] of [[5, 3], [6, 6], [7, 4], [3, 12], [1, 12]]) {
      const counts = Object.values(exactCounts(n, k));
      assert.equal(new Set(counts).size, 1, `n=${n} k=${k}: ${counts}`);
    }
  });

  test('amostra sem repetição e do tamanho certo', () => {
    const pool = IDS.slice(0, 30);
    for (let t = 0; t < 200; t++) {
      const s = sampleWithout(pool, WHEEL_SIZE);
      assert.equal(s.length, WHEEL_SIZE);
      assert.equal(new Set(s).size, WHEEL_SIZE);
      assert.ok(s.every((id) => pool.includes(id)));
    }
    assert.deepEqual(sampleWithout(['ep-001'], WHEEL_SIZE), ['ep-001']);
  });

  test('com o gerador real, a frequência fica perto de 1/n', () => {
    const pool = IDS.slice(0, 20);
    const hits = Object.fromEntries(pool.map((p) => [p, 0]));
    const N = 40000;
    for (let t = 0; t < N; t++) {
      const s = sampleWithout(pool, WHEEL_SIZE);
      hits[s[crypto.randomInt(s.length)]]++;
    }
    const expected = N / pool.length;
    for (const [id, h] of Object.entries(hits)) assert.ok(Math.abs(h - expected) < expected * 0.1, `${id}: ${h} (esperado ~${expected})`);
  });
});

// ---------------------------------------------------------------------------
describe('ciclo completo', () => {
  let ctx;
  before(() => { ctx = setupDb(['casal-a']); });
  after(() => ctx.close());

  test('56 semanas sem repetir ninguém, último giro com um nome só, ciclo novo com confirmação', () => {
    const { EP } = ctx;
    const ws = 'casal-a';
    const seen = new Set();
    for (let week = 1; week <= WEEKS_PER_CYCLE; week++) {
      const s = EP.state(ws, 1);
      assert.equal(s.complete, false);
      assert.deepEqual(s.next, { week, slot: 0 });
      const available = IDS.length - seen.size;
      assert.equal(s.wheel.sample.length, Math.min(WHEEL_SIZE, available), `semana ${week}`);
      assert.equal(new Set(s.wheel.sample).size, s.wheel.sample.length, 'sem setores repetidos');
      assert.ok(s.wheel.sample.every((id) => !seen.has(id)), 'a roleta só mostra quem ainda não saiu');
      const picks = playWeek(EP, ws, week % 10 === 0 ? `Lembrança da semana ${week}` : '');
      for (const id of picks) { assert.ok(!seen.has(id), `${id} repetido`); seen.add(id); }
      if (week === WEEKS_PER_CYCLE) {
        // No último giro só sobrava um nome: a roleta teve um setor e ele foi o escolhido.
        const last = EP.state(ws, 1).weeks.at(-1);
        assert.equal(last.picks.length, 2);
      }
    }
    assert.equal(seen.size, IDS.length);
    const end = EP.state(ws, 1);
    assert.equal(end.complete, true);
    assert.equal(end.next, null);
    assert.equal(end.wheel, null);
    assert.equal(end.weeks.filter((w) => w.doneAt).length, WEEKS_PER_CYCLE);

    // Não dá para girar com o ciclo completo.
    assert.throws(() => EP.spin(ws, 1, { cycle: 1, week: 57, slot: 0 }), (e) => e.status === 409);

    // Novo ciclo só com pedido explícito; o anterior continua guardado.
    const c2 = EP.newCycle(ws, 1, { from: 1 }).state;
    assert.equal(c2.cycle, 2);
    assert.equal(c2.cycles.length, 2);
    assert.equal(c2.weeks.filter((w) => w.cycle === 1 && w.doneAt).length, WEEKS_PER_CYCLE);
    assert.equal(c2.weeks.find((w) => w.cycle === 1 && w.week === 10).memory, 'Lembrança da semana 10');
    assert.equal(c2.wheel.sample.length, WHEEL_SIZE);
    assert.deepEqual(c2.next, { week: 1, slot: 0 });
    // Repetir o pedido (outro aparelho) não cria um terceiro ciclo.
    assert.equal(EP.newCycle(ws, 1, { from: 1 }).state.cycle, 2);
    // E o ciclo 2 não pode ser trocado antes do fim.
    assert.throws(() => EP.newCycle(ws, 1, { from: 2 }), (e) => e.status === 409 && e.code === 'ep_changed');
  });

  test('o último giro do ciclo mostra exatamente o único nome que falta', () => {
    const t = setupDb(['casal-z']);
    try {
      const ws = 'casal-z';
      for (let w = 1; w < WEEKS_PER_CYCLE; w++) playWeek(t.EP, ws);
      let s = t.EP.state(ws, 1);
      assert.equal(s.wheel.sample.length, 2);
      t.EP.spin(ws, 1, { cycle: 1, week: WEEKS_PER_CYCLE, slot: 0 });
      s = t.EP.state(ws, 1);
      assert.equal(s.wheel.sample.length, 1);
      const used = new Set(s.weeks.flatMap((w) => w.picks));
      const left = IDS.filter((id) => !used.has(id));
      assert.deepEqual(s.wheel.sample, left);
      const { result } = t.EP.spin(ws, 1, { cycle: 1, week: WEEKS_PER_CYCLE, slot: 1 });
      assert.equal(result.id, left[0]);
      assert.equal(result.index, 0);
    } finally { t.close(); }
  });
});

// ---------------------------------------------------------------------------
describe('giros, recuperação e conclusão', () => {
  let ctx;
  before(() => { ctx = setupDb(['casal-a', 'casal-b']); });
  after(() => ctx.close());

  test('a roleta guardada é a mesma ao reabrir', () => {
    const a = ctx.EP.state('casal-a', 1);
    const b = ctx.EP.state('casal-a', 2);
    assert.deepEqual(b.wheel, a.wheel);
    assert.equal(b.rev, a.rev);
  });

  test('clique duplo / pedido repetido devolve o mesmo resultado', () => {
    const { EP } = ctx;
    const s = EP.state('casal-a', 1);
    const first = EP.spin('casal-a', 1, { cycle: 1, week: 1, slot: 0 }).result;
    const again = EP.spin('casal-a', 2, { cycle: 1, week: 1, slot: 0 }).result; // o outro aparelho, com a tela antiga
    assert.equal(first.already, false);
    assert.equal(again.already, true);
    assert.equal(again.id, first.id);
    assert.equal(again.index, first.index);
    assert.deepEqual(again.sample, s.wheel.sample);
  });

  test('reabrir depois do 1º giro mostra o resultado e a roleta do 2º', () => {
    const s = ctx.EP.state('casal-a', 1);
    const w = s.weeks[0];
    assert.ok(w.picks[0]);
    assert.equal(w.picks[1], null);
    assert.deepEqual(s.next, { week: 1, slot: 1 });
    assert.ok(!s.wheel.sample.includes(w.picks[0]), 'quem já saiu não volta para a roleta');
    assert.deepEqual(ctx.EP.state('casal-a', 2).wheel, s.wheel);
  });

  test('giro fora de hora é recusado sem mudar nada', () => {
    const { EP } = ctx;
    const before = EP.state('casal-a', 1).rev;
    assert.throws(() => EP.spin('casal-a', 1, { cycle: 1, week: 2, slot: 0 }), (e) => e.status === 409 && e.code === 'ep_changed');
    assert.throws(() => EP.spin('casal-a', 1, { cycle: 1, week: 1, slot: 7 }), (e) => e.status === 400);
    assert.throws(() => EP.spin('casal-a', 1, { cycle: 'x', week: 1, slot: 1 }), (e) => e.status === 400);
    assert.throws(() => EP.conclude('casal-a', 1, { cycle: 1, week: 1 }), (e) => e.status === 409, 'não conclui com um giro só');
    assert.equal(EP.state('casal-a', 1).rev, before);
  });

  test('reabrir depois do 2º giro mostra as duas histórias, sem roleta', () => {
    const { EP } = ctx;
    const r = EP.spin('casal-a', 2, { cycle: 1, week: 1, slot: 1 });
    assert.notEqual(r.result.id, r.state.weeks[0].picks[0]);
    const s = EP.state('casal-a', 1);
    assert.equal(s.weeks[0].picks.filter(Boolean).length, 2);
    assert.deepEqual(s.next, { week: 1, slot: null });
    assert.equal(s.wheel, null);
    // Sem concluir (conclusão cancelada), a semana continua aberta e a próxima roleta não aparece.
    assert.equal(EP.state('casal-a', 2).weeks[0].doneAt, null);
  });

  test('lembrança: texto simples, quebras de linha preservadas, limite de tamanho', () => {
    const { EP } = ctx;
    assert.throws(() => EP.conclude('casal-a', 1, { cycle: 1, week: 1, memory: 'x'.repeat(MEMORY_MAX + 1) }), (e) => e.status === 400);
    assert.throws(() => EP.conclude('casal-a', 1, { cycle: 1, week: 1, memory: { html: 1 } }), (e) => e.status === 400);
    assert.equal(EP.state('casal-a', 1).weeks[0].doneAt, null, 'erro não conclui a semana');
    const r = EP.conclude('casal-a', 1, { cycle: 1, week: 1, memory: '  Linha 1\r\nLinha 2\u0007\n<b>3</b>  ' });
    assert.equal(r.already, false);
    assert.equal(r.memorySaved, true);
    const w = r.state.weeks[0];
    assert.equal(w.memory, 'Linha 1\nLinha 2\n<b>3</b>');
    assert.equal(w.doneOn, '2027-01-01');
    assert.deepEqual(r.state.next, { week: 2, slot: 0 });
  });

  test('concluir de novo (outro aparelho) não apaga nem duplica', () => {
    const { EP } = ctx;
    const r = EP.conclude('casal-a', 2, { cycle: 1, week: 1, memory: 'Outra versão' });
    assert.equal(r.already, true);
    assert.equal(r.memorySaved, false);
    assert.equal(r.state.weeks[0].memory, 'Linha 1\nLinha 2\n<b>3</b>');
    assert.equal(r.state.weeks.length, 1);
  });

  test('se a semana foi concluída sem lembrança, a do outro aparelho entra', () => {
    const { EP, nextDay } = ctx;
    nextDay();
    playWeek(EP, 'casal-a', '');
    const r = EP.conclude('casal-a', 2, { cycle: 1, week: 2, memory: 'Escrita no outro celular' });
    assert.deepEqual([r.already, r.memorySaved], [true, true]);
    assert.equal(r.state.weeks[1].memory, 'Escrita no outro celular');
  });

  test('cada casal tem a sua roleta e o seu histórico', () => {
    const { EP, S } = ctx;
    const a = EP.state('casal-a', 1);
    const b = EP.state('casal-b', 9);
    assert.equal(b.weeks.length, 0);
    assert.deepEqual(b.next, { week: 1, slot: 0 });
    playWeek(EP, 'casal-b', 'Só do casal B');
    const a2 = EP.state('casal-a', 1);
    assert.deepEqual(a2.weeks, a.weeks);
    assert.equal(a2.rev, a.rev);
    const rows = S("SELECT COUNT(*) AS n FROM ep_weeks WHERE workspace_id = 'casal-a' AND memory = 'Só do casal B'").get();
    assert.equal(rows.n, 0);
    // A roleta do casal B considera os 112 (o que o casal A estudou não conta para B).
    const usedB = new Set(EP.state('casal-b', 9).weeks.flatMap((w) => w.picks));
    const sampleB = EP.state('casal-b', 9).wheel.sample;
    assert.ok(sampleB.every((id) => !usedB.has(id)));
    assert.equal(sampleB.length, WHEEL_SIZE);
  });
});

// ---------------------------------------------------------------------------
describe('sortear de novo', () => {
  let ctx;
  const ws = 'casal-a';
  before(() => { ctx = setupDb([ws]); });
  after(() => ctx.close());
  const st = () => ctx.EP.state(ws, 1);

  test('a roleta do novo sorteio fica guardada e não tem o nome atual', () => {
    const { EP } = ctx;
    const first = EP.spin(ws, 1, { cycle: 1, week: 1, slot: 0 }).result.id;
    const a = EP.redrawWheel(ws, 1, { cycle: 1, week: 1, slot: 0, replace: first });
    const b = EP.redrawWheel(ws, 2, { cycle: 1, week: 1, slot: 0, replace: first }); // o outro aparelho
    assert.deepEqual(b.sample, a.sample);
    assert.equal(a.sample.length, WHEEL_SIZE);
    assert.ok(!a.sample.includes(first));
    assert.equal(new Set(a.sample).size, a.sample.length);
  });

  test('sorteia outro nome da roleta mostrada; o anterior volta a ficar disponível', () => {
    const { EP } = ctx;
    const before = st();
    const old = before.weeks[0].picks[0];
    const shown = EP.redrawWheel(ws, 1, { cycle: 1, week: 1, slot: 0, replace: old }).sample;
    const r = EP.redraw(ws, 1, { cycle: 1, week: 1, slot: 0, replace: old });
    assert.equal(r.result.already, false);
    assert.notEqual(r.result.id, old);
    assert.deepEqual(r.result.sample, shown, 'o giro usa a roleta que a tela mostrou');
    assert.equal(r.result.sample[r.result.index], r.result.id);
    assert.equal(r.state.weeks[0].picks[0], r.result.id);
    assert.equal(r.state.weeks.length, 1, 'continua a mesma semana');
    // A roleta do giro que falta foi refeita sem o novo nome.
    assert.ok(!r.state.wheel.sample.includes(r.result.id));
    assert.deepEqual(r.state.next, { week: 1, slot: 1 });
    // O nome anterior pode sair de novo mais tarde.
    const used = new Set(r.state.weeks.flatMap((w) => w.picks));
    assert.ok(!used.has(old));
  });

  test('pedido repetido (clique duplo / outro aparelho) não sorteia duas vezes', () => {
    const { EP } = ctx;
    const s = st();
    const cur = s.weeks[0].picks[0];
    const prev = EP.redraw(ws, 1, { cycle: 1, week: 1, slot: 0, replace: cur }).result;
    const again = EP.redraw(ws, 2, { cycle: 1, week: 1, slot: 0, replace: cur }).result;
    assert.equal(again.already, true);
    assert.equal(again.id, prev.id);
    assert.equal(again.index, prev.index);
    assert.throws(() => EP.redrawWheel(ws, 2, { cycle: 1, week: 1, slot: 0, replace: cur }), (e) => e.status === 409 && e.code === 'ep_changed');
  });

  test('vale para os dois e nunca repete o nome do outro', () => {
    const { EP } = ctx;
    const s = st();
    const second = EP.spin(ws, 1, { cycle: 1, week: 1, slot: 1 }).result.id;
    // A roleta de "sortear de novo" do primeiro foi feita antes do segundo giro: é refeita sem ele.
    const w0 = EP.redrawWheel(ws, 1, { cycle: 1, week: 1, slot: 0, replace: EP.state(ws, 1).weeks[0].picks[0] }).sample;
    assert.ok(!w0.includes(second));
    for (let i = 0; i < 20; i++) {
      const cur = st().weeks[0];
      const r = EP.redraw(ws, 1, { cycle: 1, week: 1, slot: i % 2, replace: cur.picks[i % 2] });
      const [p0, p1] = r.state.weeks[0].picks;
      assert.notEqual(p0, p1);
      assert.notEqual(r.result.id, cur.picks[i % 2]);
    }
    assert.ok(s);
  });

  test('pedidos inválidos ou com a semana concluída são recusados sem mudar nada', () => {
    const { EP } = ctx;
    const cur = st().weeks[0];
    assert.throws(() => EP.redraw(ws, 1, { cycle: 1, week: 1, slot: 0, replace: 'nao-existe' }), (e) => e.status === 400);
    assert.throws(() => EP.redraw(ws, 1, { cycle: 1, week: 1, slot: 2, replace: cur.picks[0] }), (e) => e.status === 400);
    assert.throws(() => EP.redraw(ws, 1, { cycle: 1, week: 9, slot: 0, replace: cur.picks[0] }), (e) => e.status === 409);
    EP.conclude(ws, 1, { cycle: 1, week: 1, memory: '' });
    const rev = st().rev;
    assert.throws(() => EP.redraw(ws, 1, { cycle: 1, week: 1, slot: 0, replace: cur.picks[0] }), (e) => e.status === 409);
    assert.throws(() => EP.redrawWheel(ws, 1, { cycle: 1, week: 1, slot: 1, replace: cur.picks[1] }), (e) => e.status === 409);
    assert.equal(st().rev, rev);
    assert.deepEqual(st().weeks[0].picks, cur.picks);
  });

  test('fim do ciclo: sorteia entre os que restam e avisa quando não sobra ninguém', () => {
    const t = setupDb(['casal-fim']);
    try {
      const w = 'casal-fim';
      for (let i = 1; i < WEEKS_PER_CYCLE; i++) playWeek(t.EP, w);
      const a = t.EP.spin(w, 1, { cycle: 1, week: WEEKS_PER_CYCLE, slot: 0 }).result.id;
      // Sobra um nome: o novo sorteio do primeiro só pode dar ele, e o anterior vira o último da roleta.
      const left = t.EP.state(w, 1).wheel.sample[0];
      const r = t.EP.redraw(w, 1, { cycle: 1, week: WEEKS_PER_CYCLE, slot: 0, replace: a });
      assert.equal(r.result.id, left);
      assert.deepEqual(r.state.wheel.sample, [a]);
      const b = t.EP.spin(w, 1, { cycle: 1, week: WEEKS_PER_CYCLE, slot: 1 }).result.id;
      assert.equal(b, a);
      assert.throws(() => t.EP.redrawWheel(w, 1, { cycle: 1, week: WEEKS_PER_CYCLE, slot: 1, replace: b }), (e) => e.status === 409 && e.code === 'ep_empty');
      assert.throws(() => t.EP.redraw(w, 1, { cycle: 1, week: WEEKS_PER_CYCLE, slot: 0, replace: left }), (e) => e.code === 'ep_empty');
      t.EP.conclude(w, 1, { cycle: 1, week: WEEKS_PER_CYCLE });
      const end = t.EP.state(w, 1);
      assert.equal(end.complete, true);
      assert.equal(new Set(end.weeks.flatMap((x) => x.picks)).size, IDS.length);
    } finally { t.close(); }
  });

  test('cada disponível tem a mesma chance no novo sorteio', () => {
    // Banco com dois giros feitos; repete o "sortear de novo" do primeiro muitas vezes, sempre a partir do mesmo
    // nome, e conta quem sai. Esperado: 1/110 para cada um dos outros 110.
    const t = setupDb(['casal-stat']);
    try {
      const w = 'casal-stat';
      const a = t.EP.spin(w, 1, { cycle: 1, week: 1, slot: 0 }).result.id;
      t.EP.spin(w, 1, { cycle: 1, week: 1, slot: 1 });
      const hits = new Map();
      const N = 5500;
      for (let i = 0; i < N; i++) {
        const r = t.EP.redraw(w, 1, { cycle: 1, week: 1, slot: 0, replace: a }).result;
        hits.set(r.id, (hits.get(r.id) || 0) + 1);
        t.S('UPDATE ep_picks SET character_id = ? WHERE workspace_id = ? AND slot = 0').run(a, w); // volta ao mesmo ponto
      }
      assert.equal(hits.size, 110);
      const expected = N / 110;
      const chi = [...hits.values()].reduce((acc, h) => acc + ((h - expected) ** 2) / expected, 0);
      assert.ok(chi < 170, `qui-quadrado ${chi.toFixed(1)} alto demais para 109 graus de liberdade`);
    } finally { t.close(); }
  });
});

// ---------------------------------------------------------------------------
// Pelo servidor de verdade (HTTP), num banco temporário.
describe('servidor', () => {
  let proc, base, dataDir, logs = '';
  const pw = () => `${crypto.randomBytes(9).toString('base64url')}a1`;

  function client() {
    let cookie = '', csrf = '', ws = '';
    async function call(method, url, body, { noCsrf = false, origin } = {}) {
      const h = { Origin: origin || base };
      if (body !== undefined) h['Content-Type'] = 'application/json';
      if (cookie) h.Cookie = cookie;
      if (csrf && !noCsrf && method !== 'GET') h['X-CSRF-Token'] = csrf;
      if (ws) h['X-Workspace'] = ws;
      const r = await fetch(base + url, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
      const set = r.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      const text = await r.text();
      let data = null;
      try { data = JSON.parse(text); } catch { data = text; }
      return { status: r.status, data, headers: r.headers };
    }
    async function refresh() {
      const me = await call('GET', '/api/me');
      if (me.status !== 200) throw new Error(`/api/me ${me.status}: ${JSON.stringify(me.data)}`);
      csrf = me.data.csrf;
      ws = me.data.workspace?.id || '';
      return me.data;
    }
    return { call, refresh, get ws() { return ws; } };
  }
  async function ok(p) {
    const r = await p;
    assert.ok(r.status >= 200 && r.status < 300, `HTTP ${r.status}: ${JSON.stringify(r.data)}`);
    return r.data;
  }
  async function accept(owner, role, name, email) {
    const inv = await ok(owner.call('POST', '/api/invites', { role, name }));
    const token = new URL(inv.url.replace('#/convite', 'convite')).searchParams.get('token');
    const c = client();
    await ok(c.call('POST', '/api/invites/accept', { token, name, email, password: pw(), acceptTerms: true }));
    await c.refresh();
    return c;
  }
  async function freePort() {
    return new Promise((resolve) => {
      const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
    });
  }

  let matheus, rafa, tia, assessoria, outroCasal;
  before(async () => {
    dataDir = tmpDir('srv');
    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
    proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.js'], {
      cwd: ROOT,
      env: { ...process.env, DATA_DIR: dataDir, PORT: String(port), HOST: '127.0.0.1', SIGNUP_OPEN: '1', RESEND_API_KEY: '', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    proc.stdout.on('data', (d) => { logs += d; });
    proc.stderr.on('data', (d) => { logs += d; });
    for (let i = 0; ; i++) {
      try { if ((await fetch(`${base}/`)).ok) break; } catch { /* subindo */ }
      if (i > 100) throw new Error(`o servidor de teste não subiu:\n${logs}`);
      await new Promise((r) => setTimeout(r, 100));
    }
    matheus = client();
    await ok(matheus.call('POST', '/api/signup', { name: 'Matheus', email: 'matheus@teste.local', password: pw(), acceptTerms: true, partner1: 'Matheus', partner2: 'Rafa' }));
    await matheus.refresh();
    rafa = await accept(matheus, 'couple', 'Rafa', 'rafa@teste.local');
    tia = await accept(matheus, 'member', 'Tia', 'tia@teste.local');
    // Assessoria: perfil próprio ligado ao casamento como em /api/planner/join (feito direto no banco de teste,
    // porque um perfil de assessoria ainda sem casamento não recebe o token de segurança em /api/me).
    assessoria = client();
    await ok(assessoria.call('POST', '/api/signup', { kind: 'planner', name: 'Assessoria', email: 'assessoria@teste.local', password: pw(), acceptTerms: true }));
    {
      const db = new DatabaseSync(path.join(dataDir, 'casamento.db'));
      db.exec('PRAGMA busy_timeout = 5000');
      const uid = db.prepare("SELECT id FROM users WHERE email = 'assessoria@teste.local'").get().id;
      db.prepare("INSERT INTO memberships (user_id, workspace_id, role, created_at) VALUES (?, ?, 'planner', ?)").run(uid, matheus.ws, Date.now());
      db.prepare('UPDATE sessions SET workspace_id = ? WHERE user_id = ?').run(matheus.ws, uid);
      db.close();
    }
    await assessoria.refresh();
    assert.equal(assessoria.ws, matheus.ws);
    outroCasal = client();
    await ok(outroCasal.call('POST', '/api/signup', { name: 'Outro', email: 'outro@teste.local', password: pw(), acceptTerms: true }));
    await outroCasal.refresh();
  });
  after(async () => {
    if (proc && proc.exitCode == null) {
      const done = new Promise((r) => proc.once('exit', r));
      proc.kill();
      await done;
    }
    rmDir(dataDir);
  });

  test('sem login não entra', async () => {
    assert.equal((await client().call('GET', '/api/ep')).status, 401);
    assert.equal((await client().call('GET', '/api/ep/conteudo')).status, 401);
  });

  test('família e assessoria não veem nem mexem', async () => {
    for (const c of [tia, assessoria]) {
      assert.equal((await c.call('GET', '/api/ep')).status, 403);
      assert.equal((await c.call('GET', '/api/ep/conteudo')).status, 403);
      assert.equal((await c.call('POST', '/api/ep/giro', { cycle: 1, week: 1, slot: 0 })).status, 403);
      assert.equal((await c.call('POST', '/api/ep/concluir', { cycle: 1, week: 1, memory: 'x' })).status, 403);
      assert.equal((await c.call('POST', '/api/ep/ciclo', { from: 1 })).status, 403);
    }
  });

  test('conteúdo vem do servidor, privado', async () => {
    const r = await matheus.call('GET', '/api/ep/conteudo');
    assert.equal(r.status, 200);
    assert.equal(r.data.personagens.length, 112);
    assert.match(r.headers.get('cache-control'), /private/);
  });

  test('os dois aparelhos veem a mesma rodada e um giro simultâneo sorteia uma vez só', async () => {
    const [a, b] = await Promise.all([ok(matheus.call('GET', '/api/ep')), ok(rafa.call('GET', '/api/ep'))]);
    assert.deepEqual(a.wheel, b.wheel);
    assert.equal(a.rev, b.rev);
    const body = { cycle: a.wheel.cycle, week: a.wheel.week, slot: a.wheel.slot };
    const [r1, r2] = await Promise.all([matheus.call('POST', '/api/ep/giro', body), rafa.call('POST', '/api/ep/giro', body)]);
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r1.data.result.id, r2.data.result.id);
    assert.deepEqual([r1.data.result.already, r2.data.result.already].sort(), [false, true]);
    assert.ok(a.wheel.sample.includes(r1.data.result.id), 'saiu um nome da roleta que os dois viam');
    const s = await ok(rafa.call('GET', '/api/ep'));
    assert.equal(s.weeks[0].picks[0], r1.data.result.id);
    assert.deepEqual(s.next, { week: 1, slot: 1 });
  });

  test('pedidos sem token de segurança ou de outro site são recusados', async () => {
    const s = await ok(matheus.call('GET', '/api/ep'));
    const body = { cycle: 1, week: 1, slot: 1 };
    assert.equal((await matheus.call('POST', '/api/ep/giro', body, { noCsrf: true })).status, 403);
    assert.equal((await matheus.call('POST', '/api/ep/giro', body, { origin: 'https://exemplo.invalid' })).status, 403);
    assert.equal((await ok(matheus.call('GET', '/api/ep'))).rev, s.rev, 'nada mudou');
  });

  test('a lembrança fica entre os dois: fora dos logs e da cópia do casamento', async () => {
    const s = await ok(rafa.call('GET', '/api/ep'));
    await ok(rafa.call('POST', '/api/ep/giro', { cycle: 1, week: 1, slot: 1 }));
    const secret = `Lembranca-${crypto.randomBytes(6).toString('hex')}`;
    const r = await ok(matheus.call('POST', '/api/ep/concluir', { cycle: 1, week: 1, memory: `${secret}\nsegunda linha` }));
    assert.equal(r.state.weeks[0].memory, `${secret}\nsegunda linha`);
    assert.ok(s.wheel);
    const seen = await ok(rafa.call('GET', '/api/ep'));
    assert.equal(seen.weeks[0].memory, `${secret}\nsegunda linha`, 'a Rafa vê a mesma lembrança');
    const exp = await matheus.call('GET', '/api/export');
    assert.equal(exp.status, 200);
    assert.ok(!JSON.stringify(exp.data).includes(secret), 'a cópia geral do casamento não leva as lembranças');
    await new Promise((res) => setTimeout(res, 200));
    assert.ok(!logs.includes(secret), 'a lembrança não aparece no log do servidor');
  });

  test('outro casal não vê nada deste', async () => {
    const s = await ok(outroCasal.call('GET', '/api/ep'));
    assert.equal(s.weeks.length, 0);
    assert.deepEqual(s.next, { week: 1, slot: 0 });
    // Tentar concluir a semana do outro casal (pelos números) não acha nada aqui.
    assert.equal((await outroCasal.call('POST', '/api/ep/concluir', { cycle: 1, week: 1, memory: 'intruso' })).status, 409);
    const mine = await ok(matheus.call('GET', '/api/ep'));
    assert.ok(!JSON.stringify(mine).includes('intruso'));
    assert.equal(mine.weeks.length, 1);
  });

  test('sortear de novo: os dois aparelhos veem a mesma roleta e o pedido simultâneo conta uma vez', async () => {
    const s = await ok(matheus.call('GET', '/api/ep'));
    const first = (await ok(matheus.call('POST', '/api/ep/giro', { cycle: 1, week: s.wheel.week, slot: 0 }))).result.id;
    const body = { cycle: 1, week: s.wheel.week, slot: 0, replace: first };
    const [wa, wb] = await Promise.all([ok(matheus.call('POST', '/api/ep/de-novo/roleta', body)), ok(rafa.call('POST', '/api/ep/de-novo/roleta', body))]);
    assert.deepEqual(wa.sample, wb.sample);
    const [r1, r2] = await Promise.all([matheus.call('POST', '/api/ep/de-novo', body), rafa.call('POST', '/api/ep/de-novo', body)]);
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r1.data.result.id, r2.data.result.id);
    assert.deepEqual([r1.data.result.already, r2.data.result.already].sort(), [false, true]);
    assert.ok(wa.sample.includes(r1.data.result.id));
    assert.notEqual(r1.data.result.id, first);
    for (const c of [tia, assessoria]) {
      assert.equal((await c.call('POST', '/api/ep/de-novo/roleta', body)).status, 403);
      assert.equal((await c.call('POST', '/api/ep/de-novo', body)).status, 403);
    }
    assert.equal((await outroCasal.call('POST', '/api/ep/de-novo', { ...body, replace: r1.data.result.id })).status, 409);
    const now = await ok(rafa.call('GET', '/api/ep'));
    assert.equal(now.weeks.at(-1).picks[0], r1.data.result.id);
  });
});
