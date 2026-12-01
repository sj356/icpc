/**
 * 数据库访问层：基于 Node 22 内置 SQLite（node:sqlite），零原生编译、零外部服务。
 * 同时提供 sql/schema-mysql.sql 作为生产部署（MySQL 8）的同构 DDL。
 * 约定：所有表带审计字段 created_by/created_at/updated_by/updated_at，且一律逻辑删除 is_deleted。
 */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.join(__dirname, '..', '..');            // backend/
const DATA_DIR = path.join(ROOT, 'data');
const MIGRATION_DIR = path.join(__dirname, '..', 'migrations'); // backend/src/migrations
const DB_FILE = process.env.ICPC_DB || path.join(DATA_DIR, 'icpc.db');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

/** 参数归一化：undefined -> null，boolean -> 0/1，object/array -> JSON 字符串 */
function norm(params) {
  return (params || []).map((p) => {
    if (p === undefined) return null;
    if (p === true) return 1;
    if (p === false) return 0;
    if (p === null) return null;
    if (typeof p === 'object') return JSON.stringify(p);
    return p;
  });
}

function all(sql, params) {
  return db.prepare(sql).all(...norm(params));
}

function get(sql, params) {
  const rows = db.prepare(sql).all(...norm(params));
  return rows.length ? rows[0] : null;
}

function run(sql, params) {
  const r = db.prepare(sql).run(...norm(params));
  return { changes: Number(r.changes), id: Number(r.lastInsertRowid) };
}

function value(sql, params) {
  const row = get(sql, params);
  if (!row) return null;
  const k = Object.keys(row)[0];
  return row[k];
}

/** 简易事务：fn 抛错即回滚 */
function tx(fn) {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch (_) { /* ignore */ }
    throw e;
  }
}

/** 审计字段自动补齐 */
function stamp(user, kind) {
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const who = user ? user.username : 'system';
  return kind === 'insert'
    ? { created_by: who, created_at: now, updated_by: who, updated_at: now }
    : { updated_by: who, updated_at: now };
}

/** 插入：自动补审计字段，返回新 id */
function insert(table, data, user) {
  const row = { ...data, ...stamp(user, 'insert') };
  if (!('is_deleted' in row)) row.is_deleted = 0;
  const cols = Object.keys(row);
  const sql = `INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`;
  return run(sql, cols.map((c) => row[c])).id;
}

/** 更新：按 id 逻辑，自动补 updated 审计字段 */
function update(table, id, data, user) {
  const row = { ...data, ...stamp(user, 'update') };
  const cols = Object.keys(row);
  if (!cols.length) return 0;
  const sql = `UPDATE ${table} SET ${cols.map((c) => `${c}=?`).join(',')} WHERE id=?`;
  return run(sql, [...cols.map((c) => row[c]), id]).changes;
}

/** 逻辑删除 */
function softDelete(table, id, user) {
  return update(table, id, { is_deleted: 1 }, user);
}

/** 列表查询：自动拼 where / 分页 / 关键字模糊 */
function page(table, { where = [], params = [], order = 'id DESC', keyword, keywordCols = [], query = {} } = {}) {
  const clauses = ['is_deleted=0', ...where];
  if (keyword && keywordCols.length) {
    clauses.push('(' + keywordCols.map((c) => `CAST(${c} AS TEXT) LIKE ?`).join(' OR ') + ')');
    params = [...params, ...keywordCols.map(() => `%${keyword}%`)];
  }
  const size = Math.min(Math.max(parseInt(query.size || 20, 10), 1), 200);
  const pg = Math.max(parseInt(query.page || 1, 10), 1);
  const w = clauses.join(' AND ');
  const total = Number(value(`SELECT COUNT(*) AS c FROM ${table} WHERE ${w}`, params) || 0);
  const list = all(`SELECT * FROM ${table} WHERE ${w} ORDER BY ${order} LIMIT ? OFFSET ?`, [...params, size, (pg - 1) * size]);
  return { list, total, page: pg, size };
}

/** 迁移：按文件名顺序执行 migrations/*.sql，记录已执行版本 */
function migrate() {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT)');
  const files = fs.readdirSync(MIGRATION_DIR).filter((f) => f.endsWith('.sql')).sort();
  const applied = new Set(all('SELECT name FROM schema_migrations').map((r) => r.name));
  const done = [];
  for (const f of files) {
    if (applied.has(f)) continue;
    const sql = fs.readFileSync(path.join(MIGRATION_DIR, f), 'utf8');
    tx(() => {
      db.exec(sql);
      run('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)', [f, new Date().toISOString()]);
    });
    done.push(f);
  }
  return done;
}

/** 生成业务编码，如 MEM0001 / QST00012 */
function nextCode(table, column, prefix, pad = 4) {
  const maxId = Number(value(`SELECT COALESCE(MAX(id),0) AS m FROM ${table}`) || 0);
  return prefix + String(maxId + 1).padStart(pad, '0');
}

/** 读取 JSON 列，兼容老数据 */
function jsonCol(row, key, def) {
  if (!row) return def;
  const v = row[key];
  if (v === null || v === undefined || v === '') return def;
  if (typeof v === 'object') return v;
  try { return JSON.parse(v); } catch (_) { return def; }
}

module.exports = {
  db, DB_FILE, all, get, run, value, tx, insert, update, softDelete, page,
  migrate, nextCode, jsonCol, stamp,
};
