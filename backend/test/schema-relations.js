/**
 * 表与表之间的关系检查（老师关键词：数据库的表 / 表与表之间的关系 / 表之间的关系检查）
 *
 * 为什么需要它：本库 165 张业务表**一条 FOREIGN KEY 都没声明**（见第 4 节说明：node:sqlite 演示库
 * 用逻辑外键 + 代码守卫，MySQL 部署才补真外键），关系全靠 `<父表>_id` 命名维系。
 * 命名维系的关系一旦写错列名或删了父行，机器不会报错，人只能靠肉眼——所以这里做三件事：
 *
 *   ① 取证：扫描 src 下的模块/核心/种子 js 与 migrations 下的 sql，把每条 SQL 里的
 *      FROM 表 别名 / JOIN 表 别名 / ON 别名.列 = 别名.id 解析成「源表.源列 → 目标表」的事实关系。
 *      （第一版按命名猜目标表，把 qb_*.problem_id 猜成了 ct_problem，出现 12 条假悬空引用，已改成取证制）
 *   ② 对账：把「模式里存在的所有 *_id 列」和「有 JOIN 证据的关系」对齐，分成
 *      有证据 / 只有命名约定 / 指向多张表（一列多目标，风险最高）/ 无父可寻 四类。
 *   ③ 实测：对每条关系跑一次 LEFT JOIN ... IS NULL，数出真正指向不存在父行的记录数。
 *
 * 输出：
 *   data/relations.txt        关系清单 + 分类 + 悬空统计（人读）
 *   data/relations-er.md      Mermaid ER 图（有证据的关系才进图，可直接贴文档/PPT）
 * 退出码：0 = 没有悬空引用；1 = 有悬空引用（可以直接挂进回归）
 *
 * 用法：node test/schema-relations.js [--write]
 */
const fs = require('fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.join(__dirname, '..');
const DB_FILE = process.env.ICPC_DB || path.join(ROOT, 'data', 'icpc.db');
const DATA_DIR = path.join(ROOT, 'data');
const WRITE = process.argv.includes('--write');

/* ------------------------------------------------------------ ① 取证：解析 SQL 里的 JOIN */

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(js|sql)$/.test(f)) out.push(p);
  }
  return out;
}

const SQL_FILES = [
  ...walk(path.join(ROOT, 'src', 'modules')),
  ...walk(path.join(ROOT, 'src', 'core')),
  ...walk(path.join(ROOT, 'src', 'seed')),
  ...walk(path.join(ROOT, 'src', 'migrations')),
];

// FROM/JOIN 后面的「表 别名」
const reTableAs = /\b(?:FROM|JOIN)\s+([a-z][a-z0-9_]*)(?:\s+(?:AS\s+)?([a-z][a-z0-9_]*))?/gi;
// ON a.x = b.y
const reOn = /\bON\s+([a-z][a-z0-9_]*)\.([a-z][a-z0-9_]*)\s*=\s*([a-z][a-z0-9_]*)\.([a-z][a-z0-9_]*)/gi;
const KEEP_ALIASES = new Set(['where', 'on', 'and', 'or', 'set', 'values', 'group', 'order', 'limit', 'left', 'inner', 'join', 'as']);

/** 收集「源表.源列 → 目标表」证据，和「这一列同时指向多张表」的记录 */
const evidence = new Map();          // 'table.col' -> Map(target -> 出现次数)
const declaredFk = new Map();        // 迁移里真写了 FOREIGN KEY 的（当前应为 0，写进来就自动进清单）

for (const file of SQL_FILES) {
  const src = fs.readFileSync(file, 'utf8');
  // 迁移文件里的显式外键
  if (file.endsWith('.sql')) {
    const reFk = /CREATE TABLE(?:\s+IF NOT EXISTS)?\s+([a-z][a-z0-9_]*)[\s\S]*?\);/gi;
    let mt;
    while ((mt = reFk.exec(src))) {
      const table = mt[1];
      const reCol = /([a-z][a-z0-9_]*)\s+[A-Z]+[^,\n]*REFERENCES\s+([a-z][a-z0-9_]*)/gi;
      let mc;
      while ((mc = reCol.exec(mt[0]))) {
        const key = `${table}.${mc[1]}`;
        if (!declaredFk.has(key)) declaredFk.set(key, new Set());
        declaredFk.get(key).add(mc[2]);
      }
    }
  }
  // JS/SQL 里的 JOIN：按整条语句切块，块内建 alias→table 映射
  for (const stmt of src.split(/[;`]/)) {
    if (!/\bJOIN\b/i.test(stmt)) continue;
    const alias = new Map();
    let m;
    reTableAs.lastIndex = 0;
    while ((m = reTableAs.exec(stmt))) {
      const table = m[1];
      const as = m[2] && !KEEP_ALIASES.has(m[2]) ? m[2] : table;
      if (!alias.has(as)) alias.set(as, table);
      alias.set(table, table);
    }
    reOn.lastIndex = 0;
    while ((m = reOn.exec(stmt))) {
      const [, a1, c1, a2, c2] = m;
      const t1 = alias.get(a1); const t2 = alias.get(a2);
      if (!t1 || !t2) continue;
      if (c2 === 'id' && t1 !== t2) {
        const key = `${t1}.${c1}`;
        if (!evidence.has(key)) evidence.set(key, new Map());
        evidence.get(key).set(t2, (evidence.get(key).get(t2) || 0) + 1);
      }
      if (c1 === 'id' && t1 !== t2) {
        const key = `${t2}.${c2}`;
        if (!evidence.has(key)) evidence.set(key, new Map());
        evidence.get(key).set(t1, (evidence.get(key).get(t1) || 0) + 1);
      }
    }
  }
}

/* ------------------------------------------------------------ ② 对账：模式里的 *_id 列 */

const db = new DatabaseSync(DB_FILE, { readOnly: true });
const tables = db.prepare("select name from sqlite_master where type='table' and name not like 'sqlite_%' order by name").all().map((r) => r.name);
const tableSet = new Set(tables);

const cols = new Map();   // 'table.col' -> { table, col, stem, softDelete }
for (const t of tables) {
  const hasDel = db.prepare(`PRAGMA table_info(${t})`).all().some((c) => c.name === 'is_deleted');
  for (const c of db.prepare(`PRAGMA table_info(${t})`).all()) {
    if (c.name === 'id' || !/(^|_)id$/.test(c.name)) continue;
    // 逻辑删除列的父表侧也要知道
    cols.set(`${t}.${c.name}`, { table: t, col: c.name, stem: c.name.replace(/_id$/, ''), softDelete: hasDel });
  }
}

/** 一列多目标：JOIN 证据里出现两张以上目标表 */
const multi = [];
const relations = [];     // { table, col, targets:[], kind }
for (const [key, meta] of [...cols.entries()].sort()) {
  const ev = evidence.get(key);
  const fk = declaredFk.get(key);
  const targets = [...new Set([...(fk || []), ...(ev ? [...ev.keys()] : [])])].filter((x) => tableSet.has(x));
  if (targets.length > 1) multi.push({ key, targets });
  relations.push({
    ...meta,
    targets,
    kind: targets.length ? (ev ? '有 JOIN 证据' : '有显式外键') : (/(^|_)(biz|target|ref|object)_?id$|^biz_id$/.test(meta.col) ? '多态引用' : '只有命名约定'),
  });
}
const namedOnly = relations.filter((r) => r.kind === '只有命名约定');
const polymorphic = relations.filter((r) => r.kind === '多态引用');
const evidenced = relations.filter((r) => r.kind === '有 JOIN 证据' || r.kind === '有显式外键');

/* ------------------------------------------------------------ ③ 实测：悬空引用 */

const dangling = [];
for (const r of evidenced) {
  for (const to of r.targets) {
    const toCols = new Set(db.prepare(`PRAGMA table_info(${to})`).all().map((x) => x.name));
    if (!toCols.has('id')) { dangling.push({ ...r, to, missingPk: true, n: null, deleted: null }); continue; }
    const n = db.prepare(
      `SELECT COUNT(*) AS n FROM ${r.table} c LEFT JOIN ${to} p ON c.${r.col} = p.id
        WHERE c.${r.col} IS NOT NULL AND c.${r.col} <> 0 AND p.id IS NULL`
    ).get().n;
    let deleted = 0;
    if (toCols.has('is_deleted') && r.softDelete) {
      deleted = db.prepare(
        `SELECT COUNT(*) AS n FROM ${r.table} c JOIN ${to} p ON c.${r.col} = p.id
          WHERE p.is_deleted = 1 AND c.is_deleted = 0 AND c.${r.col} <> 0`
      ).get().n;
    }
    if (n || deleted) dangling.push({ ...r, to, n, deleted });
  }
}
/* 只有命名约定的列：父行存在性也测一遍，父表按同域前缀 + 词干唯一命中来定，定不了就不测 */
const stemIndex = new Map();
for (const t of tables) {
  const stem = t.split('_').slice(1).join('_');
  if (!stemIndex.has(stem)) stemIndex.set(stem, []);
  stemIndex.get(stem).push(t);
}
const guessed = [];
for (const r of namedOnly) {
  const cands = [...new Set([
    ...(stemIndex.get(r.stem) || []),
    tables.filter((t) => t.endsWith('_' + r.stem)),
    tables.filter((t) => t === r.stem),
  ].flat())].filter((t) => t !== r.table);
  if (cands.length === 1) {
    const to = cands[0];
    const n = db.prepare(
      `SELECT COUNT(*) AS n FROM ${r.table} c LEFT JOIN ${to} p ON c.${r.col} = p.id
        WHERE c.${r.col} IS NOT NULL AND c.${r.col} <> 0 AND p.id IS NULL`
    ).get().n;
    guessed.push({ ...r, to, n });
  }
}

/* ------------------------------------------------------------ 输出 */

const L = [];
L.push('# 表间关系对账单（自动生成，勿手改）');
L.push(`# 生成：node test/schema-relations.js --write`);
L.push(`# 表 ${tables.length} 张｜*_id 列 ${cols.size} 个｜有 JOIN 证据的关系 ${evidenced.length} 条｜显式外键 ${declaredFk.size} 条｜只有命名约定 ${namedOnly.length} 条｜多态引用 ${polymorphic.length} 条｜一列多目标 ${multi.length} 个｜悬空引用 ${dangling.length} 处`);
L.push('');
L.push('## 一、有 SQL 证据的关系（源表.源列 → 目标表）');
L.push('源表.列'.padEnd(34) + '目标表'.padEnd(24) + '证据');
L.push('-'.repeat(78));
evidenced.forEach((r) => L.push(
  `${r.table}.${r.col}`.padEnd(34) + r.targets.join(', ').padEnd(24) + (r.kind === '有显式外键' ? '迁移声明的 FOREIGN KEY' : 'SQL 里 JOIN 过')
));
if (multi.length) {
  L.push('');
  L.push('## 二、同一列指向多张表（一列多目标，最容易出问题）');
  multi.forEach((m) => L.push(`  ${m.key} → ${m.targets.join(' / ')}`));
}
if (polymorphic.length) {
  L.push('');
  L.push('## 三、多态引用（biz_id/target_id 这类，按设计不指向固定父表）');
  polymorphic.forEach((r) => L.push(`  ${r.table}.${r.col}`));
}
if (guessed.filter((g) => g.n).length) {
  L.push('');
  L.push('## 四、只有命名约定、且实测存在悬空值的列（按同域唯一推断目标表）');
  guessed.filter((g) => g.n).forEach((g) => L.push(`  ${g.table}.${g.col} → ${g.to}  指向不存在的父行 ${g.n} 条`));
}
L.push('');
L.push('## 五、实测悬空引用汇总（有证据的关系）');
if (!dangling.length) L.push('  无：所有有证据的关系都指得到父行');
dangling.forEach((d) => L.push(`  ${d.table}.${d.col} → ${d.to}${d.missingPk ? '  【目标表没有 id 主键，关系定义有误】' : `  指向不存在 ${d.n} 条 / 指向已逻辑删除但子记录仍有效 ${d.deleted} 条`}`));

console.log(L.join('\n'));

const er = ['```mermaid', 'erDiagram'];
evidenced.forEach((r) => r.targets.forEach((to) => er.push(`  ${to} ||--o{ ${r.table} : "${r.col}"`)));
er.push('```');
const erText = [
  '# 表间关系 ER（自动生成）',
  '',
  `> 生成命令：\`node test/schema-relations.js --write\`。共 ${tables.length} 张表、${cols.size} 个 \`*_id\` 列，`,
  `> 其中 **${evidenced.length} 条关系有后端 SQL 的 JOIN 证据**（其余 ${namedOnly.length} 条只有命名约定、${polymorphic.length} 条是设计上的多态引用，均不入图）。`,
  '> 本演示库未声明 FOREIGN KEY，关系由代码守卫维持，因此这张图与这份对账单就是「表与表之间的关系」的唯一口径。',
  '',
  er.join('\n'),
  '',
].join('\n');

if (WRITE) {
  fs.writeFileSync(path.join(DATA_DIR, 'relations.txt'), L.join('\n') + '\n', 'utf8');
  fs.writeFileSync(path.join(DATA_DIR, 'relations-er.md'), erText, 'utf8');
  console.log('\n已写出 data/relations.txt 与 data/relations-er.md');
}

console.log(`\n汇总：表 ${tables.length}｜*_id 列 ${cols.size}｜有证据关系 ${evidenced.length}｜只有命名约定 ${namedOnly.length}｜多态 ${polymorphic.length}｜一列多目标 ${multi.length}｜悬空 ${dangling.length}`);
db.close();
process.exit(dangling.length ? 1 : 0);
