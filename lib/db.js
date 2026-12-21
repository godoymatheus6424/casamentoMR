// Banco de dados (SQLite embutido) + migrações automáticas.
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const SCHEMA_VERSION = 13;

// Papéis no casamento: dono(a) e par = "noivos" (gerenciam acessos e editam tudo); família edita o planejamento;
// assessoria só consulta (fornecedores e contatos, contratos, convidados, cronograma), sem nada financeiro.
export const ROLES = ['owner', 'couple', 'planner', 'member'];
export const MANAGER_ROLES = new Set(['owner', 'couple']);
// Tipo de conta, fixo desde o cadastro e independente um do outro:
// - "couple" (noivos e família): pertence a um único casamento, com papel owner, couple ou member;
// - "planner" (assessoria/cerimonial): perfil próprio, pode acompanhar vários casamentos, sempre com papel planner,
//   e continua existindo mesmo sem nenhum casamento.

// Esquema original (versão de um casamento só). Mantido para bancos novos e antigos.
const BASE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL,
    pass_hash TEXT NOT NULL,
    failed INTEGER NOT NULL DEFAULT 0,
    locked_until INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    csrf TEXT NOT NULL,
    ttl INTEGER NOT NULL,
    persistent INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    last_seen INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    ip TEXT,
    ua TEXT
  );
  CREATE TABLE IF NOT EXISTS items (
    id TEXT PRIMARY KEY,
    coll TEXT NOT NULL,
    data TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    updated_by INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_items_coll ON items(coll);
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS files (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    ext TEXT NOT NULL,
    size INTEGER NOT NULL,
    category TEXT NOT NULL DEFAULT 'outros',
    vendor_id TEXT,
    note TEXT,
    created_at INTEGER NOT NULL,
    uploaded_by INTEGER
  );
`;

// Versão 2: vários casais (workspaces) no mesmo servidor.
function migrateV2(db) {
  db.exec(`
    CREATE TABLE workspaces (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      settings TEXT NOT NULL DEFAULT '{}',
      plan TEXT NOT NULL DEFAULT 'trial',
      trial_ends_at INTEGER,
      paid_until INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE memberships (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'member',
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, workspace_id)
    );
    CREATE INDEX idx_memberships_ws ON memberships(workspace_id);
    ALTER TABLE users ADD COLUMN email TEXT;
    ALTER TABLE users ADD COLUMN terms_accepted_at INTEGER;
    CREATE UNIQUE INDEX idx_users_email ON users(email COLLATE NOCASE) WHERE email IS NOT NULL;
    ALTER TABLE items ADD COLUMN workspace_id TEXT;
    CREATE INDEX idx_items_ws ON items(workspace_id, coll);
    ALTER TABLE files ADD COLUMN workspace_id TEXT;
    CREATE INDEX idx_files_ws ON files(workspace_id);
    ALTER TABLE sessions ADD COLUMN workspace_id TEXT;
    CREATE TABLE password_resets (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);

  // O casamento que já existia vira o primeiro espaço, com plano vitalício.
  const users = db.prepare('SELECT id FROM users ORDER BY id').all();
  if (!users.length) return;
  const row = db.prepare("SELECT value FROM settings WHERE key = 'wedding'").get();
  const settings = row ? JSON.parse(row.value) : {};
  const name = [settings.partner1, settings.partner2].filter((x) => x && String(x).trim()).join(' & ') || 'Nosso casamento';
  const wsId = crypto.randomUUID();
  const now = Date.now();
  db.prepare("INSERT INTO workspaces (id, name, settings, plan, created_at) VALUES (?, ?, ?, 'lifetime', ?)")
    .run(wsId, name, JSON.stringify(settings), now);
  const addMember = db.prepare('INSERT INTO memberships (user_id, workspace_id, role, created_at) VALUES (?, ?, ?, ?)');
  users.forEach((u, i) => addMember.run(u.id, wsId, i === 0 ? 'owner' : 'member', now));
  db.prepare('UPDATE items SET workspace_id = ?').run(wsId);
  db.prepare('UPDATE files SET workspace_id = ?').run(wsId);
  db.prepare('UPDATE sessions SET workspace_id = ?').run(wsId);
}

// Versão 3: lembra o último casamento aberto (para quem participa de vários, como assessoras).
function migrateV3(db) {
  db.exec('ALTER TABLE users ADD COLUMN last_workspace_id TEXT;');
}

// Versão 13: Entre páginas (estudo bíblico semanal do casal). Tudo é do casamento, para os dois noivos verem a
// mesma rodada; o servidor só libera para os noivos. Cada personagem sai uma vez por ciclo (UNIQUE) e cada
// pessoa tem um giro por semana (chave primária): um segundo clique ou aparelho recupera o resultado salvo.
function migrateV13(db) {
  db.exec(`
    CREATE TABLE ep_cycles (
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      cycle INTEGER NOT NULL,
      started_at INTEGER NOT NULL,
      started_by INTEGER,
      PRIMARY KEY (workspace_id, cycle)
    );
    CREATE TABLE ep_weeks (
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      cycle INTEGER NOT NULL,
      week INTEGER NOT NULL,
      started_on TEXT NOT NULL,
      memory TEXT NOT NULL DEFAULT '',
      done_at INTEGER,
      done_on TEXT,
      done_by INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (workspace_id, cycle, week)
    );
    CREATE TABLE ep_picks (
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      cycle INTEGER NOT NULL,
      week INTEGER NOT NULL,
      slot INTEGER NOT NULL CHECK (slot IN (0, 1)),
      character_id TEXT NOT NULL,
      wheel TEXT NOT NULL,
      picked_at INTEGER NOT NULL,
      picked_by INTEGER,
      PRIMARY KEY (workspace_id, cycle, week, slot),
      UNIQUE (workspace_id, cycle, character_id)
    );
    CREATE TABLE ep_wheels (
      workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
      cycle INTEGER NOT NULL,
      week INTEGER NOT NULL,
      slot INTEGER NOT NULL,
      sample TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);
}

// Versão 12: chave dos Atalhos do iPhone (lançar gasto/recebimento sem abrir o site). Guarda só o hash da chave.
function migrateV12(db) {
  db.exec(`
    CREATE TABLE fin_tokens (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL,
      last_used_at INTEGER
    );
  `);
}

// Versão 11: comprovantes das finanças. Arquivo com dono (owner_user_id) é privado: só essa pessoa vê,
// e ele não aparece nos Documentos do casamento.
function migrateV11(db) {
  db.exec(`
    ALTER TABLE files ADD COLUMN owner_user_id INTEGER;
    CREATE INDEX idx_files_owner ON files(owner_user_id) WHERE owner_user_id IS NOT NULL;
  `);
}

// Versão 10: finanças pessoais. Cada registro é de uma pessoa (não do casamento); some junto com a conta.
function migrateV10(db) {
  db.exec(`
    CREATE TABLE fin_items (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      coll TEXT NOT NULL,
      data TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX idx_fin_items_user ON fin_items(user_id, coll);
    ALTER TABLE users ADD COLUMN fin_settings TEXT NOT NULL DEFAULT '{}';
  `);
}

// Versão 9: login com o Google (id da conta Google ligado ao usuário).
function migrateV9(db) {
  db.exec(`
    ALTER TABLE users ADD COLUMN google_sub TEXT;
    CREATE UNIQUE INDEX idx_users_google_sub ON users(google_sub) WHERE google_sub IS NOT NULL;
  `);
}

// Versão 8: código de acesso da assessoria, um por casamento (só os noivos veem; a assessora digita no perfil dela).
function migrateV8(db) {
  db.exec(`
    ALTER TABLE workspaces ADD COLUMN planner_code TEXT;
    CREATE UNIQUE INDEX idx_workspaces_planner_code ON workspaces(planner_code) WHERE planner_code IS NOT NULL;
  `);
}

// Versão 7: separa de vez os dois tipos de conta (dados de teste misturavam os dois).
// - Quem tem papel de noivos/família em algum casamento é conta de noivos e perde acessos de assessoria.
// - Conta de noivos fica com um casamento só: o que criou; senão, o mais recente.
// - Quem só tem acessos de assessoria é perfil de assessoria.
function migrateV7(db) {
  db.exec(`
    UPDATE users SET kind = 'couple'
      WHERE id IN (SELECT user_id FROM memberships WHERE role IN ('owner', 'couple', 'member'));
    DELETE FROM memberships WHERE role = 'planner'
      AND user_id IN (SELECT id FROM users WHERE kind = 'couple');
    DELETE FROM memberships
      WHERE user_id IN (SELECT id FROM users WHERE kind = 'couple')
        AND workspace_id <> (SELECT m2.workspace_id FROM memberships m2 WHERE m2.user_id = memberships.user_id
                             ORDER BY (m2.role = 'owner') DESC, m2.created_at DESC LIMIT 1);
    UPDATE users SET kind = 'planner'
      WHERE id IN (SELECT user_id FROM memberships WHERE role = 'planner');
    UPDATE users SET last_workspace_id = NULL
      WHERE last_workspace_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = users.id AND m.workspace_id = users.last_workspace_id);
  `);
}

// Versão 6: e-mail deixa de ser único no banco (fase de testes: o mesmo e-mail pode ter várias contas).
// A regra fica no servidor (UNIQUE_EMAIL=1 volta a exigir e-mail único para contas novas).
function migrateV6(db) {
  db.exec(`
    DROP INDEX IF EXISTS idx_users_email;
    CREATE INDEX IF NOT EXISTS idx_users_email_any ON users(email COLLATE NOCASE);
  `);
}

// Versão 5: convites por link (uso único, sem depender de e-mail). Guarda só o hash do token.
function migrateV5(db) {
  db.exec(`
    CREATE TABLE invites (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token_hash TEXT NOT NULL UNIQUE,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      created_by INTEGER,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      used_at INTEGER,
      used_by INTEGER
    );
    CREATE INDEX idx_invites_ws ON invites(workspace_id);
  `);
}

// Versão 4: perfil de assessoria (conta independente dos casamentos).
function migrateV4(db) {
  db.exec(`
    ALTER TABLE users ADD COLUMN kind TEXT NOT NULL DEFAULT 'couple';
    UPDATE users SET kind = 'planner'
      WHERE id IN (SELECT user_id FROM memberships WHERE role = 'planner')
        AND id NOT IN (SELECT user_id FROM memberships WHERE role IN ('owner', 'couple'));
  `);
}

export function openDb(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'casamento.db');
  const isNew = !fs.existsSync(file);
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
  db.exec(BASE_SCHEMA);

  const version = db.prepare('PRAGMA user_version').get().user_version;
  if (version < SCHEMA_VERSION) {
    // Cópia de segurança antes de mexer na estrutura de um banco com dados.
    const hasData = db.prepare('SELECT COUNT(*) AS n FROM users').get().n > 0;
    if (!isNew && hasData) {
      const backup = path.join(dataDir, `casamento-antes-v${SCHEMA_VERSION}-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
      db.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
      console.log(`  Backup criado antes da atualização do banco: ${backup}`);
    }
    db.exec('BEGIN');
    try {
      if (version < 2) migrateV2(db);
      if (version < 3) migrateV3(db);
      if (version < 4) migrateV4(db);
      if (version < 5) migrateV5(db);
      if (version < 6) migrateV6(db);
      if (version < 7) migrateV7(db);
      if (version < 8) migrateV8(db);
      if (version < 9) migrateV9(db);
      if (version < 10) migrateV10(db);
      if (version < 11) migrateV11(db);
      if (version < 12) migrateV12(db);
      if (version < 13) migrateV13(db);
      db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }

  // Rede de segurança: se o site voltou temporariamente para a versão antiga (um casamento só),
  // o que foi cadastrado nesse período fica sem casamento. Com um único espaço, devolve tudo para ele.
  const spaces = db.prepare('SELECT id FROM workspaces LIMIT 2').all();
  if (spaces.length === 1) {
    const ws = spaces[0].id;
    const a = db.prepare('UPDATE items SET workspace_id = ? WHERE workspace_id IS NULL').run(ws).changes;
    const b = db.prepare('UPDATE files SET workspace_id = ? WHERE workspace_id IS NULL').run(ws).changes;
    if (a || b) console.log(`  ${a + b} registro(s) sem casamento foram devolvidos ao casamento existente.`);
  }
  return db;
}

// Cache de prepared statements + transação.
export function helpers(db) {
  const cache = new Map();
  const S = (sql) => {
    let s = cache.get(sql);
    if (!s) { s = db.prepare(sql); cache.set(sql, s); }
    return s;
  };
  const tx = (fn) => {
    db.exec('BEGIN');
    try { const r = fn(); db.exec('COMMIT'); return r; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  };
  return { S, tx };
}

// Regras de acesso pela assinatura.
export const PLAN_LABELS = {
  trial: 'Teste grátis', monthly: 'Mensal', annual: 'Anual', lifetime: 'Vitalício', canceled: 'Cancelado',
};
export function workspaceAccess(ws, now = Date.now()) {
  if (ws.plan === 'lifetime') return 'full';
  if (ws.plan === 'trial') return ws.trial_ends_at && ws.trial_ends_at > now ? 'full' : 'readonly';
  if (ws.plan === 'monthly' || ws.plan === 'annual') return !ws.paid_until || ws.paid_until > now ? 'full' : 'readonly';
  return 'readonly';
}
