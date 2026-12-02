/**
 * 由 SQLite 实际库结构生成 MySQL 8.0 同构 DDL
 * 用法：node test/mysql-ddl.js                          → 用演示库 data/icpc.db
 *       ICPC_DB=<路径> node test/mysql-ddl.js            → 用指定库（冒烟库 / 临时重建库都能对账）
 * 说明：后端运行用 node:sqlite，本文件作为课程交付 / 迁移参考，字段与索引与运行库一一对应。
 *      v1.11 起支持 ICPC_DB：之前这里写死 data/icpc.db，刚加的迁移列读不到，
 *      必须删库重建才能刷新 DDL，演示库被占用时就会静默导出旧结构（本次就踩到了）。
 */
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');

const dbPath = process.env.ICPC_DB || path.join(__dirname, '..', 'data', 'icpc.db');
const out = path.join(__dirname, '..', 'sql', 'schema-mysql.sql');
const db = new DatabaseSync(dbPath, { readOnly: true });

const DOMAIN = {
  sys_: ['系统域', '账号 / 角色 / 权限 / 字典 / 参数 / 附件 / 操作审计'],
  mem_: ['会员域', '会员档案 / 招新流程 / 异动 / 申诉 / 电子会员证'],
  org_: ['组织域', '部门 / 岗位 / 届次 / 任命 / 换届交接'],
  asm_: ['考核域', '考核规则 / 考核记录 / 观察名单 / 奖惩登记 / 学期注册'],
  qb_: ['题库域', '知识点体系 / 题目 / 审核流水 / 题解 / 相似题'],
  trn_: ['训练域', '训练计划 / 任务 / 题单 / 下发 / 打卡 / 成绩'],
  camp_: ['集训域', '营期 / 报名 / 课表 / 阶段测评 / 结营小结'],
  team_: ['组队域', '队伍 / 成员席位 / 互补推荐 / 采纳'],
  ct_: ['赛事域', '赛事 / 报名 / 成绩归档 / 赛后经验 / 报销台账'],
  pf_: ['画像域', '能力画像 / 个性化推题 / 协作风格量表'],
  ntf_: ['通知域', '站内消息 / 接收与已读 / 送达回执'],
  rpt_: ['报表域', '报表模板 / 订阅'],
  ms_: ['联赛域', '暑假集训联赛系列 / 场次 / 报名 / 成绩批次 / 逐题明细 / 补题 / 复盘'],
};

/** 长文本白名单：这些保留 TEXT，其余字符串按语义收敛到 VARCHAR */
const LONG = ['statement', 'input_desc', 'output_desc', 'sample_io', 'hint', 'content', 'body', 'reason', 'reasons',
  'remark', 'note', 'notice', 'description', 'duty', 'items', 'payload', 'stats', 'snapshot', 'summary', 'goal',
  'path', 'ext', 'meta', 'detail', 'before_json', 'after_json', 'result_summary', 'brief', 'materials', 'highlights',
  'mistakes', 'reusable', 'interpreted', 'answers', 'question_text', 'options', 'conclusion', 'solution_text',
  'requirement', 'evidence', 'keywords', 'judge_link', 'question', 'analysis', 'declare', 'consent'];

const isLong = (n) => LONG.includes(n) || /(_json|_text|_desc|_info|_detail|_items|_summary|_reason|_remark|_note|_declare|_consent)$/.test(n);
const isDate = (n) => /_date$/.test(n);
const isTime = (n) => /(_at|_time)$/.test(n) || /^(deadline|due_date|start_at|end_at)$/.test(n);
const isNum = (n) => /(_score|_rate|_amount|_total|_adjust|_mastery|_rating|match_score|avg_score|pass_rate|weight|percent)$/.test(n) || n === 'score';
const isFlag = (n) => /^is_/.test(n) || /(_flag|adopted|enabled|required)$/.test(n);
const isId = (n) => n === 'id' || /_id$/.test(n);

const AUDIT_COMMENT = {
  created_by: '创建人（用户名）',
  created_at: '创建时间',
  updated_by: '更新人（用户名）',
  updated_at: '更新时间',
  is_deleted: '逻辑删除位：0 正常 / 1 已删除',
  password_hash: '口令散列（scrypt，不落明文）',
  student_no: '学号（按角色数据范围脱敏展示）',
};

function mysqlType(name, srcType, hasDefault) {
  const s = (srcType || 'TEXT').toUpperCase();
  if (s.startsWith('INTEGER')) {
    if (isId(name)) return 'BIGINT';
    if (isFlag(name)) return 'TINYINT';
    return 'INT';
  }
  if (s.startsWith('REAL') || s.startsWith('NUMERIC') || s.startsWith('DECIMAL') || s.startsWith('DOUBLE')) return isNum(name) ? 'DECIMAL(10,2)' : 'DOUBLE';
  if (isDate(name)) return 'DATE';
  if (isTime(name)) return 'DATETIME';
  if (isLong(name) && !hasDefault) return 'TEXT';
  if (/(^|_)(code|status|type|grade|role|result|action|node|level|source|channel|kind|term|year)$/.test(name)) return 'VARCHAR(64)';
  if (/(^|_)(name|label)$/.test(name) || /_name$/.test(name)) return 'VARCHAR(128)';
  return 'VARCHAR(255)';
}

/** 按顶层逗号切分表定义，忽略括号 / 引号内的逗号 */
function splitTop(inner) {
  const parts = [];
  let depth = 0, quote = null, cur = '';
  for (let k = 0; k < inner.length; k++) {
    const ch = inner[k];
    if (quote) { cur += ch; if (ch === quote) quote = null; continue; }
    if (ch === "'" || ch === '"') { quote = ch; cur += ch; continue; }
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}

function convertTable(sql) {
  const table = sql.match(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?(\w+)`?/i)[1];
  const inner = stripSqlComments(sql.slice(sql.indexOf('(') + 1, sql.lastIndexOf(')')));
  const lines = [];
  let pk = null;

  for (const p of splitTop(inner)) {
    if (/^\s*(FOREIGN\s+KEY|PRIMARY\s+KEY|UNIQUE\s*\(|CHECK\s*\()/i.test(p)) {
      const m = p.match(/UNIQUE\s*\(([^)]*)\)/i);
      if (m) lines.push('  UNIQUE KEY `uk_' + table + '_' + lines.length + '` (' + m[1].split(',').map((x) => '`' + x.trim().replace(/[`'"]/g, '') + '`').join(', ') + ')');
      const pkc = p.match(/PRIMARY\s+KEY\s*\(([^)]*)\)/i);
      if (pkc) pk = pkc[1].replace(/[`'"]/g, '');
      continue;
    }
    const m = p.match(/^\s*`?([A-Za-z_][A-Za-z0-9_]*)`?\s+(.*)$/);
    if (!m) continue;
    const name = m[1];
    const rest = m[2].trim().replace(/[,;]$/, '');
    const srcType = rest.split(/\s+/)[0];
    const isPk = /\bPRIMARY\s+KEY\b/i.test(rest);
    const isAi = /AUTOINCREMENT/i.test(rest);
    const uniq = /\bUNIQUE\b/i.test(rest);
    const notNull = isPk || /\bNOT\s+NULL\b/i.test(rest);
    const dm = rest.match(/DEFAULT\s+('(?:[^']|'')*'|[A-Za-z_]+(?:\(\))?|-?\d+(?:\.\d+)?)/i);
    const def = dm ? dm[1] : null;

    let col = '  `' + name + '` ' + (isPk ? 'BIGINT UNSIGNED' : mysqlType(name, srcType, !!def));
    if (notNull) col += ' NOT NULL';
    if (isPk && isAi) col += ' AUTO_INCREMENT';
    if (def && !(isPk && isAi)) col += ' DEFAULT ' + (/^(current_timestamp|null)$/i.test(def) ? def.toUpperCase() : def);
    if (uniq && !isPk) col += ' UNIQUE';
    if (AUDIT_COMMENT[name]) col += " COMMENT '" + AUDIT_COMMENT[name] + "'";
    lines.push(col);
    if (isPk) pk = name;
  }
  if (pk) lines.push('  PRIMARY KEY (' + pk.split(',').map((x) => '`' + x.trim() + '`').join(', ') + ')');
  const dkey = Object.keys(DOMAIN).find((k) => table.startsWith(k));
  const comment = dkey ? DOMAIN[dkey][0] + '｜' + DOMAIN[dkey][1] : table;
  return {
    table, dkey,
    ddl: 'CREATE TABLE IF NOT EXISTS `' + table + '` (\n' + lines.join(',\n') +
      '\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT=\'' + comment + '\';',
  };
}

const tables = db.prepare("SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('_migrations','schema_migrations') ORDER BY name").all();
const indexes = db.prepare("SELECT name, sql FROM sqlite_master WHERE type='index' AND sql IS NOT NULL ORDER BY name").all();
const countOf = (dk) => tables.filter((t) => (dk ? t.name.startsWith(dk) : !Object.keys(DOMAIN).some((k) => t.name.startsWith(k)))).length;

const appliedMigrations = (() => {
  // 台账表 schema_migrations 的列是 (name, applied_at)，文件名形如 013_plan_auto.sql
  try {
    const rows = db.prepare('SELECT name FROM schema_migrations ORDER BY name').all()
      .map((r) => String(r.name).split('_')[0]);
    if (!rows.length) return '迁移台账为空';
    return `迁移 ${rows[0]}~${rows[rows.length - 1]}（共 ${rows.length} 支，取自 schema_migrations 台账）`;
  } catch (e) { return '迁移台账不可读（库未 bootstrap）'; }
})();
const L = [];
L.push('-- =============================================================================');
L.push('-- ICPC 协会管理系统 · MySQL 8.0 同构 DDL（由 SQLite 运行库自动镜像生成）');
L.push(`-- 生成脚本：backend/test/mysql-ddl.js      源库：${path.basename(dbPath)}  ·  ${appliedMigrations}`);
L.push('-- 表 ' + tables.length + ' 张 / 索引 ' + indexes.length + ' 条 / 域 ' + Object.keys(DOMAIN).length + ' 个');
L.push('--');
L.push('-- 与运行库（node:sqlite）的对应关系与差异：');
L.push('--   1) 表名、列名、默认值、索引名完全一致；仅做类型收敛：');
L.push('--      INTEGER→INT/BIGINT/TINYINT，REAL→DECIMAL(10,2)/DOUBLE，');
L.push('--      TEXT→VARCHAR(64|128|255)/TEXT，*_date→DATE，*_at/*_time→DATETIME。');
L.push('--   2) 主键统一为 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT');
L.push('--      （SQLite 写法为 INTEGER PRIMARY KEY AUTOINCREMENT）。');
L.push('--   3) 原库不声明外键，关联完整性由服务层事务校验（见 src/modules/*.js），');
L.push('--      本文件保持同构；如需数据库级外键，按 *_id 列自行补 FOREIGN KEY 即可。');
L.push('--   4) 全表保留审计字段 created_by/created_at/updated_by/updated_at 与逻辑删除位 is_deleted，');
L.push('--      所有查询均带 is_deleted=0 条件，删除为软删，满足课程要求的可追溯性。');
L.push('--   5) 枚举取值集中在 src/core/dict.js（字典表 sys_dict 同步一份），前后端共用同一套编码。');
L.push('--');
L.push('-- 用法：');
L.push('--   mysql -uroot -p -e "CREATE DATABASE icpc DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"');
L.push('--   mysql -uroot -p icpc < sql/schema-mysql.sql');
L.push('-- =============================================================================');
L.push('');
L.push('SET NAMES utf8mb4;');
L.push('SET FOREIGN_KEY_CHECKS = 0;');

let last = Symbol();
for (const t of tables) {
  const c = convertTable(t.sql);
  if (c.dkey !== last) {
    last = c.dkey;
    L.push('');
    L.push('-- ┌────────────────────────────────────────────────────────────');
    L.push('-- │ ' + (c.dkey ? DOMAIN[c.dkey][0] + '（' + c.dkey + '*）：' + DOMAIN[c.dkey][1] : '其他') + '　' + countOf(c.dkey) + ' 张表');
    L.push('-- └────────────────────────────────────────────────────────────');
  }
  L.push('');
  L.push(c.ddl);
}

L.push('');
L.push('-- ── 索引（' + indexes.length + ' 条，与 SQLite 同名同列）──');
L.push('-- 表达式索引按 MySQL 8.0.13+ 函数键写法输出（表达式外层加括号）');
L.push('--');
// 顶层逗号切分：括号内、单引号内的逗号都不作分隔符
function splitTop(raw) {
  const out = [];
  let depth = 0;
  let cur = '';
  let q = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (q) {
      cur += ch;
      if (ch === "'") { if (raw[i + 1] === "'") { cur += "'"; i += 1; } else q = false; }
      continue;
    }
    if (ch === "'") { q = true; cur += ch; continue; }
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
/* 去掉 --行注释（保留换行）。必须跳过字符串字面量里的 --，
   否则注释残留会粘到下一列开头，让列名正则匹配失败而整列被丢弃 */
function stripSqlComments(s) {
  let out = '';
  let q = false;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (q) {
      out += ch;
      if (ch === "'") { if (s[i + 1] === "'") { out += "'"; i += 1; } else q = false; }
      continue;
    }
    if (ch === "'") { q = true; out += ch; continue; }
    if (ch === '-' && s[i + 1] === '-') { while (i < s.length && s[i] !== '\n') i += 1; out += '\n'; continue; }
    out += ch;
  }
  return out;
}
function mysqlKeyPart(rawPart) {
  const p = rawPart.replace(/"([^"]+)"/g, '`$1`');
  if (/^`?\w+`?(\s+(ASC|DESC))?$/i.test(p)) return p.startsWith('`') ? p : '`' + p.replace(/`/g, '') + '`';
  const expr = p.replace(/\bIFNULL\(([A-Za-z_]\w*)/gi, 'IFNULL(`$1`'); // 表达式里的列名补反引号
  return '(' + expr + ')';
}
let funcIdx = 0;
for (const i of indexes) {
  const m = i.sql.match(/CREATE\s+(UNIQUE\s+)?INDEX\s+`?(\w+)`?\s+ON\s+`?(\w+)`?\s*\(/i);
  if (!m || !tables.some((t) => t.name === m[3])) continue;
  const start = m.index + m[0].length;
  let depth = 1;
  let end = -1;
  for (let k = start; k < i.sql.length; k += 1) {
    const ch = i.sql[k];
    if (ch === '(') depth += 1;
    else if (ch === ')') { depth -= 1; if (depth === 0) { end = k; break; } }
  }
  if (end < 0) continue;
  const parts = splitTop(i.sql.slice(start, end));
  if (parts.some((x) => /[A-Za-z_]\w*\s*\(/.test(x))) funcIdx += 1;
  L.push('CREATE ' + (m[1] ? 'UNIQUE ' : '') + 'INDEX `' + m[2] + '` ON `' + m[3] + '` (' +
    parts.map(mysqlKeyPart).join(', ') + ');');
}
L.push('');
L.push('SET FOREIGN_KEY_CHECKS = 1;');
L.push('');

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, L.join('\n'), 'utf8');
const txt = fs.readFileSync(out, 'utf8');
console.log('表 ' + tables.length + ' / 索引 ' + indexes.length + ' → ' + out);
const badIdx = txt.split('\n').filter((l) => /^CREATE .*INDEX /.test(l))
  .filter((l) => (l.match(/\(/g) || []).length !== (l.match(/\)/g) || []).length);
console.log('自检：CREATE TABLE ' + (txt.match(/CREATE TABLE/g) || []).length +
  ' · AUTO_INCREMENT ' + (txt.match(/AUTO_INCREMENT/g) || []).length +
  ' · TEXT DEFAULT ' + (txt.match(/TEXT DEFAULT/g) || []).length + '（应为 0）' +
  ' · UNIQUE ' + (txt.match(/UNIQUE/g) || []).length +
  ' · PRIMARY KEY ' + (txt.match(/PRIMARY KEY/g) || []).length +
  ' · 表达式索引 ' + funcIdx + ' · 括号不配对索引语句 ' + badIdx.length + '（应为 0）');
if (badIdx.length) { badIdx.forEach((l) => console.log('  ✘ ' + l)); process.exitCode = 1; }
