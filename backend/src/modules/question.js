/**
 * W4 知识点题库域：多级知识点树、题目录入、查重、审核流、题解共享、覆盖度分析、导入导出
 */
const express = require('express');
const db = require('../core/db');
const { ok, wrap, required, one, csv, ApiError } = require('../core/http');
const auth = require('../core/auth');
const audit = require('../core/audit');
const dict = require('../core/dict');

const router = express.Router();

/* -------------------------------------------------------- 知识点（树状） */

function rebuildPath(id) {
  const node = db.get('SELECT * FROM qb_knowledge WHERE id=?', [id]);
  if (!node) return;
  const parts = [node.name];
  let cur = node;
  let level = 1;
  while (cur.parent_id) {
    const p = db.get('SELECT * FROM qb_knowledge WHERE id=?', [cur.parent_id]);
    if (!p) break;
    parts.unshift(p.name);
    cur = p;
    level += 1;
    if (level > 8) break;
  }
  db.update('qb_knowledge', id, { path: parts.join(' / '), level }, null);
}

router.get('/knowledge/tree', auth.authMiddleware, wrap((req, res) => {
  const rows = db.all('SELECT * FROM qb_knowledge WHERE is_deleted=0 ORDER BY sort, id');
  const count = (id) => Number(db.value(
    `SELECT COUNT(DISTINCT pk.problem_id) AS c FROM qb_problem_knowledge pk
       JOIN qb_problem p ON p.id=pk.problem_id AND p.is_deleted=0 AND p.status='approved'
       WHERE pk.knowledge_id IN (SELECT id FROM qb_knowledge WHERE id=? OR parent_id=?)`, [id, id]) || 0);
  const byId = Object.fromEntries(rows.map((r) => [r.id, { ...r, children: [], problemCount: count(r.id), statusLabel: dict.dictLabel('knowledge_status', r.status || 'enabled') }]));
  rows.forEach((r) => { if (r.parent_id && byId[r.parent_id]) byId[r.parent_id].children.push(byId[r.id]); });
  return ok(res, Object.values(byId).filter((r) => !r.parent_id));
}));

router.post('/knowledge', auth.authMiddleware, auth.requirePerm('qb:knowledge'), wrap((req, res) => {
  required(req.body, ['name']);
  if (req.body.parent_id) one(db.get('SELECT * FROM qb_knowledge WHERE id=? AND is_deleted=0', [req.body.parent_id]), '父级知识点不存在');
  const data = { code: db.nextCode('qb_knowledge', 'code', 'KP', 4), name: req.body.name, parent_id: req.body.parent_id || 0, sort: req.body.sort || 0, description: req.body.description || null, alias: req.body.alias || null, status: req.body.status || 'enabled' };
  if (data.status !== 'enabled' && data.status !== 'disabled') throw new ApiError('status 只能是 enabled 或 disabled', 40054);
  const id = db.insert('qb_knowledge', data, req.user);
  rebuildPath(id);
  audit.log(req.user, 'CREATE', 'knowledge', id, { after: data }, req);
  return ok(res, { id, code: data.code });
}));

router.patch('/knowledge/:id', auth.authMiddleware, auth.requirePerm('qb:knowledge'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM qb_knowledge WHERE id=? AND is_deleted=0', [req.params.id]));
  const data = {};
  ['name', 'parent_id', 'sort', 'description', 'alias', 'status'].forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  if (data.parent_id && Number(data.parent_id) === Number(row.id)) throw new ApiError('不能把自己设为自己的父级', 40050);
  if (data.parent_id && isDescendant(Number(data.parent_id), row.id)) throw new ApiError('新父级是当前节点的后代，会形成环', 40056);
  if (data.status !== undefined) dict.validate('knowledge_status', data.status);
  db.update('qb_knowledge', row.id, data, req.user);
  rebuildPath(row.id);
  audit.log(req.user, 'UPDATE', 'knowledge', row.id, { after: data }, req);
  return ok(res, { id: row.id });
}));

router.delete('/knowledge/:id', auth.authMiddleware, auth.requirePerm('qb:knowledge'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM qb_knowledge WHERE id=? AND is_deleted=0', [req.params.id]));
  const children = Number(db.value('SELECT COUNT(*) AS c FROM qb_knowledge WHERE parent_id=? AND is_deleted=0', [row.id]) || 0);
  const used = Number(db.value('SELECT COUNT(*) AS c FROM qb_problem_knowledge WHERE knowledge_id=?', [row.id]) || 0);
  if (children && !req.body.force) throw new ApiError(`存在 ${children} 个子节点，请先处理（或传 force=true）`, 40051);
  if (used && !req.body.force) throw new ApiError(`已被 ${used} 道题引用，不能直接删除`, 40052);
  db.softDelete('qb_knowledge', row.id, req.user);
  audit.log(req.user, 'SOFT_DELETE', 'knowledge', row.id, { summary: `子节点${children} 引用${used}` }, req);
  return ok(res, { id: row.id, children, used });
}));

/* ------------------------------------------------------------------ 题目 */

const problemFields = ['title', 'origin', 'difficulty', 'judge_link', 'time_limit_ms', 'memory_limit_mb',
  'statement', 'input_desc', 'output_desc', 'sample_io', 'hint', 'tags'];

function normalize(s) {
  return String(s || '').toLowerCase().replace(/[^0-9a-z\u4e00-\u9fa5]+/g, '');
}

router.get('/problems', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  const where = []; const params = [];
  if (req.query.difficulty) { where.push('difficulty=?'); params.push(req.query.difficulty); }
  if (req.query.origin) { where.push('origin=?'); params.push(req.query.origin); }
  if (req.query.status) { where.push('status=?'); params.push(req.query.status); }
  const kidList = req.query.knowledgeIds
    ? String(req.query.knowledgeIds).split(',').map((x) => Number(x)).filter(Boolean)
    : (req.query.knowledgeId ? [Number(req.query.knowledgeId)] : []);
  if (kidList.length) {
    // 默认把子节点一并纳入（选父级=选整棵子树）；includeChildren=0 只看直接标注
    const nodes = req.query.includeChildren === '0' ? kidList : kidList.concat(
      db.all(`SELECT id FROM qb_knowledge WHERE is_deleted=0 AND parent_id IN (${kidList.map(() => '?').join(',')})`, kidList).map((r) => r.id));
    where.push(`id IN (SELECT problem_id FROM qb_problem_knowledge WHERE is_deleted=0 AND knowledge_id IN (${nodes.map(() => '?').join(',')}))`);
    params.push(...nodes);
  }
  if (req.user.scope === 'self' && !req.query.status) { where.push("status='approved'"); }
  const result = db.page('qb_problem', { where, params, order: 'id DESC', query: req.query, keyword: req.query.keyword, keywordCols: ['title', 'code', 'tags'] });
  result.list = result.list.map((p) => ({
    ...p,
    knowledges: db.all('SELECT k.id,k.name,k.path FROM qb_problem_knowledge pk JOIN qb_knowledge k ON k.id=pk.knowledge_id WHERE pk.problem_id=? AND pk.is_deleted=0 AND k.is_deleted=0', [p.id]),
    difficultyLabel: dict.dictLabel('difficulty', p.difficulty),
    statusLabel: dict.dictLabel('problem_status', p.status),
  }));
  return ok(res, result);
}));

router.get('/problems/stats/coverage', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  const rows = db.all('SELECT id, name, path, level FROM qb_knowledge WHERE is_deleted=0 ORDER BY level, id');
  const stats = rows.map((k) => {
    const total = Number(db.value(`SELECT COUNT(DISTINCT pk.problem_id) AS c FROM qb_problem_knowledge pk
        JOIN qb_problem p ON p.id=pk.problem_id AND p.is_deleted=0 AND p.status='approved'
        WHERE pk.knowledge_id=? OR pk.knowledge_id IN (SELECT id FROM qb_knowledge WHERE parent_id=?)`, [k.id, k.id]) || 0);
    const wrong = db.value(`SELECT ROUND(AVG(p.wrong_rate),1) AS w FROM qb_problem p
        JOIN qb_problem_knowledge pk ON pk.problem_id=p.id WHERE p.is_deleted=0 AND p.status='approved' AND pk.knowledge_id=?`, [k.id]);
    return { ...k, problemCount: total, avgWrongRate: wrong === null ? null : Number(wrong), weak: (wrong && Number(wrong) >= 60) || total < 2 };
  });
  return ok(res, {
    totalProblems: Number(db.value("SELECT COUNT(*) AS c FROM qb_problem WHERE is_deleted=0 AND status='approved'") || 0),
    coverage: Number((stats.filter((s) => s.problemCount > 0).length / Math.max(stats.length, 1) * 100).toFixed(1)),
    weakPoints: stats.filter((s) => s.weak).slice(0, 12),
    detail: stats,
  });
}));

/** 相似度查重：标题归一 + 关键词 Jaccard */
router.get('/problems/similar', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  const target = normalize(req.query.title || '') + normalize(req.query.statement || '').slice(0, 120);
  const grams = new Set();
  for (let i = 0; i < target.length - 1; i += 1) grams.add(target.slice(i, i + 2));
  const rows = db.all('SELECT id, code, title, difficulty, status FROM qb_problem WHERE is_deleted=0');
  const scored = rows.map((r) => {
    const t = normalize(r.title);
    const g = new Set();
    for (let i = 0; i < t.length - 1; i += 1) g.add(t.slice(i, i + 2));
    if (!g.size || !grams.size) return { ...r, similarity: 0 };
    const inter = [...g].filter((x) => grams.has(x)).length;
    const union = new Set([...g, ...grams]).size;
    return { ...r, similarity: Number((inter / union * 100).toFixed(1)) };
  }).filter((r) => r.similarity > 0).sort((a, b) => b.similarity - a.similarity).slice(0, 10);
  return ok(res, scored);
}));

router.get('/problems/export', auth.authMiddleware, auth.requirePerm('qb:export'), wrap((req, res) => {
  const rows = db.all('SELECT * FROM qb_problem WHERE is_deleted=0 ORDER BY id');
  return csv(res, 'problems.csv', [
    { label: '题号', key: 'code' }, { label: '标题', key: 'title' },
    { label: '难度', get: (r) => dict.dictLabel('difficulty', r.difficulty) },
    { label: '来源', key: 'origin' }, { label: '判题链接', key: 'judge_link' },
    { label: '知识点', get: (r) => db.all('SELECT k.name FROM qb_problem_knowledge pk JOIN qb_knowledge k ON k.id=pk.knowledge_id WHERE pk.problem_id=?', [r.id]).map((x) => x.name).join('|') },
    { label: '使用次数', key: 'usage_count' }, { label: '错误率', key: 'wrong_rate' },
    { label: '状态', get: (r) => dict.dictLabel('problem_status', r.status) },
  ], rows);
}));

router.post('/problems', auth.authMiddleware, auth.requirePerm('qb:create'), wrap((req, res) => {
  required(req.body, ['title']);
  const data = {};
  problemFields.forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  data.code = req.body.code || db.nextCode('qb_problem', 'code', 'P', 5);
  data.status = req.body.status || 'draft';
  data.submitter = req.user.name;
  if (db.get('SELECT id FROM qb_problem WHERE code=? AND is_deleted=0', [data.code])) throw new ApiError('题号重复', 40053);
  assertUsable(req.body.knowledgeIds);
  const id = db.tx(() => {
    const nid = db.insert('qb_problem', data, req.user);
    (req.body.knowledgeIds || []).forEach((kid, i) => db.insert('qb_problem_knowledge', { problem_id: nid, knowledge_id: kid, is_primary: i === 0 ? 1 : 0, sort: i }, req.user));
    return nid;
  });
  audit.log(req.user, 'CREATE', 'problems', id, { after: data }, req);
  return ok(res, { id, code: data.code, similarCheck: '可调用 /api/problems/similar 做查重' });
}));

router.post('/problems/batch', auth.authMiddleware, auth.requirePerm('qb:import'), wrap((req, res) => {
  const rows = Array.isArray(req.body.rows) ? req.body.rows : [];
  const out = { created: 0, skipped: [] };
  db.tx(() => {
    for (const r of rows) {
      if (!r.title) { out.skipped.push({ ...r, reason: '缺少标题' }); continue; }
      const data = {};
      problemFields.forEach((k) => { if (r[k] !== undefined) data[k] = r[k]; });
      data.code = r.code || db.nextCode('qb_problem', 'code', 'P', 5);
      data.status = r.status || 'pending_review';
      data.submitter = req.user.name;
      const nid = db.insert('qb_problem', data, req.user);
      (r.knowledgeIds || []).forEach((kid, i) => {
        const k = db.get('SELECT status,is_deleted FROM qb_knowledge WHERE id=?', [Number(kid)]);
        if (!k || Number(k.is_deleted) || k.status === 'disabled') return; // 批量导入跳过停用/已合并知识点
        db.insert('qb_problem_knowledge', { problem_id: nid, knowledge_id: kid, is_primary: i === 0 ? 1 : 0 }, req.user);
      });
      out.created += 1;
    }
  });
  audit.log(req.user, 'BATCH_IMPORT', 'problems', null, { after: { count: out.created, skipped: out.skipped.length } }, req);
  return ok(res, { ...out, total: rows.length });
}));

/** 随机抽题（静态路径必须注册在 /problems/:id 之前） */
router.get('/problems/random', auth.authMiddleware, wrap((req, res) => {
  const count = Math.min(Number(req.query.count || 5), 50);
  const where = ["is_deleted=0", "status='approved'"];
  const params = [];
  if (req.query.difficulties) {
    const ds = String(req.query.difficulties).split(',');
    where.push(`difficulty IN (${ds.map(() => '?').join(',')})`);
    params.push(...ds);
  }
  if (req.query.knowledgeIds) {
    const ks = String(req.query.knowledgeIds).split(',');
    where.push(`id IN (SELECT problem_id FROM qb_problem_knowledge WHERE is_deleted=0 AND knowledge_id IN (${ks.map(() => '?').join(',')}))`);
    params.push(...ks);
  }
  const list = db.all(`SELECT * FROM qb_problem WHERE ${where.join(' AND ')} ORDER BY RANDOM() LIMIT ?`, [...params, count]);
  list.forEach((p) => db.update('qb_problem', p.id, { usage_count: (p.usage_count || 0) + 1 }, req.user));
  return ok(res, list);
}));

router.get('/problems/:id', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  const p = one(db.get('SELECT * FROM qb_problem WHERE id=? AND is_deleted=0', [req.params.id]));
  return ok(res, {
    ...p,
    knowledges: db.all('SELECT k.id,k.name,k.path FROM qb_problem_knowledge pk JOIN qb_knowledge k ON k.id=pk.knowledge_id WHERE pk.problem_id=? AND pk.is_deleted=0 AND k.is_deleted=0', [p.id]),
    solutions: db.all('SELECT * FROM qb_solution WHERE problem_id=? AND is_deleted=0 ORDER BY likes DESC', [p.id]),
    testcases: db.all('SELECT id,name,is_sample,score,data_size,description FROM qb_testcase WHERE problem_id=? AND is_deleted=0 ORDER BY is_sample DESC, id', [p.id]),
    versions: db.all('SELECT id,version_no,changed_fields,reason,created_by,created_at FROM qb_problem_version WHERE problem_id=? AND is_deleted=0 ORDER BY version_no DESC LIMIT 20', [p.id]),
    feedbacks: db.all('SELECT id,feedback_no,feedback_type,description,status,handler,created_at FROM qb_feedback WHERE problem_id=? AND is_deleted=0 ORDER BY id DESC LIMIT 20', [p.id]),
    usage: {
      inTasks: Number(db.value('SELECT COUNT(*) AS c FROM trn_task_item WHERE problem_id=?', [p.id]) || 0),
      recommended: Number(db.value('SELECT COUNT(*) AS c FROM pf_recommend WHERE problem_id=?', [p.id]) || 0),
    },
    difficultyLabel: dict.dictLabel('difficulty', p.difficulty),
    statusLabel: dict.dictLabel('problem_status', p.status),
    calibrateStatusLabel: dict.dictLabel('calibrate_status', p.calibrate_status || 'none'),
  });
}));

router.patch('/problems/:id', auth.authMiddleware, auth.requirePerm('qb:update'), wrap((req, res) => {
  const p = one(db.get('SELECT * FROM qb_problem WHERE id=? AND is_deleted=0', [req.params.id]));
  const data = {};
  problemFields.forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  if (req.body.knowledgeIds) {
    assertUsable(req.body.knowledgeIds);
    db.all('SELECT * FROM qb_problem_knowledge WHERE problem_id=?', [p.id]).forEach((x) => db.run('UPDATE qb_problem_knowledge SET is_deleted=1 WHERE id=?', [x.id]));
    req.body.knowledgeIds.forEach((kid, i) => db.insert('qb_problem_knowledge', { problem_id: p.id, knowledge_id: kid, is_primary: i === 0 ? 1 : 0 }, req.user));
  }
  if (data.status) {
    if (!['draft', 'pending_review', 'approved', 'rejected', 'archived'].includes(data.status)) throw new ApiError('非法状态', 40054);
    data.reviewer = req.user.name;
    data.reviewed_at = new Date().toISOString().slice(0, 19).replace('T', ' ');
  }
  const changed = Object.keys(data).filter((k) => p[k] !== undefined && String(p[k]) !== String(data[k]));
  if (req.body.knowledgeIds) changed.push('knowledgeIds');
  if (changed.length) snapshotProblem(p, changed, req.body.reason || '题目编辑', req.user);
  db.update('qb_problem', p.id, data, req.user);
  audit.log(req.user, 'UPDATE', 'problems', p.id, { before: { status: p.status, title: p.title }, after: data, changed }, req);
  return ok(res, { id: p.id });
}));

/** 提审 / 审核（审核通过后入库，驳回需理由） */
router.post('/problems/:id/submit-review', auth.authMiddleware, auth.requirePerm('qb:create'), wrap((req, res) => {
  const p = one(db.get('SELECT * FROM qb_problem WHERE id=? AND is_deleted=0', [req.params.id]));
  if (p.status !== 'draft' && p.status !== 'rejected') throw new ApiError('仅草稿或被驳回的题目可提审', 40055);
  db.update('qb_problem', p.id, { status: 'pending_review', reject_reason: null }, req.user);
  audit.log(req.user, 'SUBMIT_REVIEW', 'problems', p.id, { summary: '提交审核' }, req);
  return ok(res, { id: p.id, status: 'pending_review' });
}));

router.post('/problems/:id/review', auth.authMiddleware, auth.requirePerm('qb:review'), wrap((req, res) => {
  required(req.body, ['pass']);
  const p = one(db.get('SELECT * FROM qb_problem WHERE id=? AND status=\'pending_review\'', [req.params.id]));
  db.update('qb_problem', p.id, {
    status: req.body.pass ? 'approved' : 'rejected', reviewer: req.user.name,
    reviewed_at: new Date().toISOString().slice(0, 19).replace('T', ' '),
    reject_reason: req.body.pass ? null : (req.body.reason || '题面/数据不规范'),
  }, req.user);
  audit.log(req.user, 'REVIEW', 'problems', p.id, { after: req.body, summary: req.body.pass ? '审核通过入库' : '驳回' }, req);
  return ok(res, { id: p.id, status: req.body.pass ? 'approved' : 'rejected' });
}));

/* ------------------------------------------------------------------ 题解 */

router.post('/problems/:id/solutions', auth.authMiddleware, auth.requirePerm('qb:solution'), wrap((req, res) => {
  required(req.body, ['content']);
  const p = one(db.get('SELECT * FROM qb_problem WHERE id=? AND is_deleted=0', [req.params.id]));
  const id = db.insert('qb_solution', {
    problem_id: p.id, member_id: req.user.memberId, author: req.user.name, lang: req.body.lang || 'C++',
    content: req.body.content, complexity: req.body.complexity || null, status: 'pending',
  }, req.user);
  return ok(res, { id });
}));

router.post('/solutions/:id/adopt', auth.authMiddleware, auth.requirePerm('qb:review'), wrap((req, res) => {
  const s = one(db.get('SELECT * FROM qb_solution WHERE id=? AND status=\'pending\'', [req.params.id]));
  db.update('qb_solution', s.id, { status: req.body.adopt ? 'adopted' : 'rejected', reviewer: req.user.name }, req.user);
  return ok(res, { id: s.id, status: req.body.adopt ? 'adopted' : 'rejected' });
}));

router.post('/solutions/:id/like', auth.authMiddleware, wrap((req, res) => {
  const s = one(db.get('SELECT * FROM qb_solution WHERE id=? AND is_deleted=0', [req.params.id]));
  db.update('qb_solution', s.id, { likes: (s.likes || 0) + 1 }, req.user);
  return ok(res, { id: s.id, likes: (s.likes || 0) + 1 });
}));

/* ============================================================================
 * 主题讨论 2 共识增强（47 条回复）：知识点启用停用/合并拆分/别名、前置依赖与学习路径、
 * 题目版本与回滚、测试用例管理、难度动态校准、常用检索方案。
 * ==========================================================================*/

const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

/** 题目改动前存快照，便于「谁改了什么、能不能回滚」（讨论区 25/47 楼共识） */
function snapshotProblem(row, changedFields, reason, user, versionNo) {
  const v = versionNo || nextVersion(row.id);
  return db.insert('qb_problem_version', {
    problem_id: row.id, version_no: v, snapshot: row,
    changed_fields: (changedFields || []).join(','), reason: reason || null,
  }, user);
}

/* ------------------------------------------------ 3. 知识点：停用/合并/拆分 */

router.patch('/knowledge/:id/status', auth.authMiddleware, auth.requirePerm('qb:knowledge'), wrap((req, res) => {
  required(req.body, ['status']);
  dict.validate('knowledge_status', req.body.status);
  const row = one(db.get('SELECT * FROM qb_knowledge WHERE id=? AND is_deleted=0', [req.params.id]));
  db.update('qb_knowledge', row.id, { status: req.body.status }, req.user);
  audit.log(req.user, 'UPDATE_STATUS', 'knowledge', row.id, { before: { status: row.status }, after: { status: req.body.status }, summary: req.body.reason || '知识点启用/停用' }, req);
  return ok(res, { id: row.id, status: req.body.status });
}));

/** row 是否为 ancestor 的后代（防止合并把自己的子树挂到自己身上造成环） */
function isDescendant(nodeId, ancestorId) {
  let cur = nodeId;
  for (let i = 0; i < 16 && cur; i += 1) {
    const row = db.get('SELECT parent_id FROM qb_knowledge WHERE id=?', [cur]);
    if (!row) return false;
    if (Number(row.parent_id) === Number(ancestorId)) return true;
    cur = row.parent_id;
  }
  return false;
}

/** 知识点合并：题目关联与子节点整体迁到目标，来源节点软删并记 merged_into 留痕 */
router.post('/knowledge/merge', auth.authMiddleware, auth.requirePerm('qb:knowledge'), wrap((req, res) => {
  required(req.body, ['fromId', 'toId']);
  const from = one(db.get('SELECT * FROM qb_knowledge WHERE id=? AND is_deleted=0', [req.body.fromId]), '来源知识点不存在');
  const to = one(db.get('SELECT * FROM qb_knowledge WHERE id=? AND is_deleted=0', [req.body.toId]), '目标知识点不存在');
  if (Number(from.id) === Number(to.id)) throw new ApiError('不能把知识点合并到自己', 40057);
  if (isDescendant(to.id, from.id)) throw new ApiError('目标是该知识点的后代，合并会形成环', 40057);
  const out = db.tx(() => {
    const keep = new Set(db.all('SELECT problem_id FROM qb_problem_knowledge WHERE knowledge_id=?', [to.id]).map((r) => Number(r.problem_id)));
    const movedLinks = db.all('SELECT * FROM qb_problem_knowledge WHERE knowledge_id=?', [from.id]);
    let moved = 0; let dropped = 0;
    movedLinks.forEach((l) => {
      if (keep.has(Number(l.problem_id))) { db.run('UPDATE qb_problem_knowledge SET is_deleted=1 WHERE id=?', [l.id]); dropped += 1; }
      else { db.update('qb_problem_knowledge', l.id, { knowledge_id: to.id }, req.user); moved += 1; keep.add(Number(l.problem_id)); }
    });
    const kids = db.all('SELECT id FROM qb_knowledge WHERE parent_id=? AND is_deleted=0', [from.id]);
    kids.forEach((k) => { db.update('qb_knowledge', k.id, { parent_id: to.id }, req.user); rebuildPath(k.id); });
    db.update('qb_knowledge', from.id, { merged_into: to.id, status: 'disabled' }, req.user);
    db.softDelete('qb_knowledge', from.id, req.user);
    return { movedProblems: moved, dedupedLinks: dropped, movedChildren: kids.length };
  });
  rebuildPath(to.id);
  audit.log(req.user, 'MERGE', 'knowledge', from.id, { before: { from: from.name, to: to.name }, after: out, summary: `「${from.name}」并入「${to.name}」` }, req);
  return ok(res, { fromId: from.id, toId: to.id, ...out });
}));

/** 知识点拆分：把指定题目从当前节点剥离到新建子节点 */
router.post('/knowledge/split', auth.authMiddleware, auth.requirePerm('qb:knowledge'), wrap((req, res) => {
  required(req.body, ['knowledgeId', 'name']);
  const parent = one(db.get('SELECT * FROM qb_knowledge WHERE id=? AND is_deleted=0', [req.body.knowledgeId]), '知识点不存在');
  const ids = (req.body.problemIds || []).map(Number).filter(Boolean);
  if (!ids.length) throw new ApiError('请至少选择一道题拆出去', 40051);
  const out = db.tx(() => {
    const childId = db.insert('qb_knowledge', {
      code: db.nextCode('qb_knowledge', 'code', 'KP', 4), name: req.body.name, parent_id: parent.id,
      sort: (parent.sort || 0) + 1, description: req.body.description || `由「${parent.name}」拆分而来`, status: 'enabled',
    }, req.user);
    rebuildPath(childId);
    let moved = 0;
    ids.forEach((pid) => {
      const link = db.get('SELECT * FROM qb_problem_knowledge WHERE problem_id=? AND knowledge_id=?', [pid, parent.id]);
      if (!link) return;
      db.update('qb_problem_knowledge', link.id, { knowledge_id: childId }, req.user);
      moved += 1;
    });
    return { childId, moved };
  });
  audit.log(req.user, 'SPLIT', 'knowledge', parent.id, { after: out, summary: `拆出「${req.body.name}」，迁移 ${out.moved} 道题` }, req);
  return ok(res, { parentId: parent.id, ...out });
}));

/* ------------------------------------- 9. 知识点前置依赖与学习路径（带环校验） */

router.get('/knowledge/prereqs', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  const rows = db.all(`SELECT rp.id, rp.knowledge_id, rp.prereq_id, rp.weight, rp.reason, k.name AS knowledge_name, pk.name AS prereq_name,
        pk.path AS prereq_path
      FROM qb_knowledge_prereq rp
      JOIN qb_knowledge k ON k.id=rp.knowledge_id
      JOIN qb_knowledge pk ON pk.id=rp.prereq_id
      WHERE rp.is_deleted=0 AND k.is_deleted=0${req.query.knowledgeId ? ' AND rp.knowledge_id=?' : ''} ORDER BY rp.knowledge_id, rp.weight DESC`,
    req.query.knowledgeId ? [Number(req.query.knowledgeId)] : []);
  return ok(res, rows.map((r) => ({ ...r, weightLabel: r.weight >= 3 ? '必须掌握' : r.weight === 2 ? '建议掌握' : '了解即可' })));
}));

router.post('/knowledge/:id/prereqs', auth.authMiddleware, auth.requirePerm('qb:knowledge'), wrap((req, res) => {
  required(req.body, ['prereq_id']);
  const self = one(db.get('SELECT * FROM qb_knowledge WHERE id=? AND is_deleted=0', [req.params.id]), '知识点不存在');
  const pre = one(db.get('SELECT * FROM qb_knowledge WHERE id=? AND is_deleted=0', [req.body.prereq_id]), '前置知识点不存在');
  if (Number(self.id) === Number(pre.id)) throw new ApiError('前置知识点不能是自身', 40056);
  // 环检测：pre 的上游链里若出现 self，则本次添加会形成循环依赖
  const up = new Set();
  const walk = (id, depth) => {
    if (depth > 10) return;
    db.all('SELECT prereq_id FROM qb_knowledge_prereq WHERE knowledge_id=? AND is_deleted=0', [id]).forEach((r) => {
      const pid = Number(r.prereq_id);
      if (pid === Number(self.id)) throw new ApiError(`循环依赖：${pre.name} 的上游已依赖 ${self.name}`, 40056);
      if (up.has(pid)) return;
      up.add(pid); walk(pid, depth + 1);
    });
  };
  walk(pre.id, 0);
  const exist = db.get('SELECT * FROM qb_knowledge_prereq WHERE knowledge_id=? AND prereq_id=? AND is_deleted=0', [self.id, pre.id]);
  if (exist) throw new ApiError('该前置依赖已存在', 40056);
  const id = db.insert('qb_knowledge_prereq', { knowledge_id: self.id, prereq_id: pre.id, weight: req.body.weight || 1, reason: req.body.reason || null }, req.user);
  audit.log(req.user, 'CREATE', 'knowledgePrereq', id, { after: { knowledge: self.name, prereq: pre.name } }, req);
  return ok(res, { id });
}));

router.delete('/knowledge/prereqs/:id', auth.authMiddleware, auth.requirePerm('qb:knowledge'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM qb_knowledge_prereq WHERE id=? AND is_deleted=0', [req.params.id]), '依赖关系不存在');
  db.softDelete('qb_knowledge_prereq', row.id, req.user);
  return ok(res, { id: row.id });
}));

/** 学习路径：沿前置依赖回溯出「先学什么」，并带每节掌握度与题量 */
router.get('/knowledge/:id/learning-path', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  const target = one(db.get('SELECT * FROM qb_knowledge WHERE id=? AND is_deleted=0', [req.params.id]), '知识点不存在');
  const memberId = req.query.memberId ? Number(req.query.memberId) : req.user.memberId;
  let dims = {};
  if (memberId) {
    const cap = db.get('SELECT dims FROM pf_capability WHERE member_id=? AND is_deleted=0 ORDER BY id DESC LIMIT 1', [memberId]);
    dims = db.jsonCol(cap, 'dims', {}) || {};
  }
  const seen = new Set();
  const steps = [];
  const walk = (id, depth) => {
    if (depth > 8) return;
    const pres = db.all('SELECT prereq_id FROM qb_knowledge_prereq WHERE knowledge_id=? AND is_deleted=0 ORDER BY weight DESC', [id]);
    for (const p of pres) {
      const pid = Number(p.prereq_id);
      if (seen.has(pid)) continue;
      seen.add(pid);
      walk(pid, depth + 1);
      const k = db.get('SELECT * FROM qb_knowledge WHERE id=?', [pid]);
      if (!k) continue;
      const problemCount = Number(db.value('SELECT COUNT(*) AS c FROM qb_problem_knowledge WHERE knowledge_id=? AND is_deleted=0', [pid]) || 0);
      steps.push({
        order: steps.length + 1, id: pid, name: k.name, code: k.code, depth,
        problemCount, mastery: dims[k.name] === undefined ? null : Number(dims[k.name]),
        passed: dims[k.name] !== undefined && Number(dims[k.name]) >= 60,
      });
    }
  };
  walk(target.id, 0);
  const own = Number(db.value('SELECT COUNT(*) AS c FROM qb_problem_knowledge WHERE knowledge_id=? AND is_deleted=0', [target.id]) || 0);
  return ok(res, {
    target: { id: target.id, name: target.name, code: target.code, problemCount: own, mastery: dims[target.name] === undefined ? null : Number(dims[target.name]) },
    steps: steps.reverse(), note: steps.length ? '按前置依赖拓扑排序，建议由浅入深补齐' : '该知识点未配置前置依赖',
  });
}));

/* ------------------------------------------------- 5. 题目版本管理与回滚 */

/** 停用中的知识点不允许新绑定（讨论区 9/47 楼：停用不影响历史题，但不能再挂新题） */
function assertUsable(ids) {
  (ids || []).forEach((kid) => {
    const k = db.get('SELECT id,name,status,is_deleted FROM qb_knowledge WHERE id=?', [Number(kid)]);
    if (!k || Number(k.is_deleted)) throw new ApiError('知识点不存在或已合并', 40051);
    if (k.status === 'disabled') throw new ApiError(`知识点「${k.name}」已停用，不能再新绑定题目`, 40055);
  });
}

function nextVersion(problemId) {
  return Number(db.value('SELECT COALESCE(MAX(version_no),0)+1 AS v FROM qb_problem_version WHERE problem_id=?', [problemId]) || 1);
}

router.get('/problems/:id/versions', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  const p = one(db.get('SELECT * FROM qb_problem WHERE id=? AND is_deleted=0', [req.params.id]), '题目不存在');
  const rows = db.all('SELECT id, version_no, changed_fields, reason, created_by, created_at, snapshot FROM qb_problem_version WHERE problem_id=? AND is_deleted=0 ORDER BY version_no DESC', [p.id]);
  return ok(res, rows.map((r) => ({
    id: r.id, version_no: r.version_no, changed_fields: r.changed_fields, reason: r.reason,
    created_by: r.created_by, created_at: r.created_at,
    title: (db.jsonCol(r, 'snapshot', {}) || {}).title,
  })));
}));

router.post('/problems/:id/rollback/:version', auth.authMiddleware, auth.requirePerm('qb:update'), wrap((req, res) => {
  const p = one(db.get('SELECT * FROM qb_problem WHERE id=? AND is_deleted=0', [req.params.id]), '题目不存在');
  const v = one(db.get('SELECT * FROM qb_problem_version WHERE problem_id=? AND version_no=? AND is_deleted=0', [p.id, req.params.version]), '该版本不存在', 40058);
  const snap = db.jsonCol(v, 'snapshot', null);
  if (!snap) throw new ApiError('版本快照损坏，无法回滚', 40058);
  db.tx(() => {
    snapshotProblem(p, ['rollback'], `回滚到 v${v.version_no}`, req.user);
    const data = {};
    problemFields.forEach((k) => { if (snap[k] !== undefined) data[k] = snap[k]; });
    db.update('qb_problem', p.id, data, req.user);
  });
  audit.log(req.user, 'ROLLBACK', 'problems', p.id, { before: { title: p.title, difficulty: p.difficulty }, after: { version: v.version_no }, summary: `回滚到版本 v${v.version_no}` }, req);
  return ok(res, { id: p.id, rolledBackTo: v.version_no });
}));

/* ------------------------------------------------------- 6. 测试用例管理 */

router.get('/problems/:id/testcases', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  const p = one(db.get('SELECT * FROM qb_problem WHERE id=? AND is_deleted=0', [req.params.id]), '题目不存在');
  return ok(res, db.all('SELECT id,name,input_text,output_text,is_sample,score,description,data_size FROM qb_testcase WHERE problem_id=? AND is_deleted=0 ORDER BY is_sample DESC, id', [p.id]));
}));

router.post('/problems/:id/testcases', auth.authMiddleware, auth.requirePerm('qb:update'), wrap((req, res) => {
  const p = one(db.get('SELECT * FROM qb_problem WHERE id=? AND is_deleted=0', [req.params.id]), '题目不存在');
  const input = req.body.input_text === undefined ? '' : String(req.body.input_text);
  const output = req.body.output_text === undefined ? '' : String(req.body.output_text);
  if (!output.trim()) throw new ApiError('测试用例必须给出期望输出（无输入即标准输入的场景可留空 input）', 40059);
  const id = db.insert('qb_testcase', {
    problem_id: p.id, name: req.body.name || `case_${(Number(db.value('SELECT COUNT(*) AS c FROM qb_testcase WHERE problem_id=?', [p.id]) || 0) + 1)}`,
    input_text: input, output_text: output, is_sample: req.body.is_sample ? 1 : 0,
    score: Number(req.body.score || 0), description: req.body.description || null, data_size: Buffer.byteLength(input + output, 'utf8'),
  }, req.user);
  audit.log(req.user, 'CREATE', 'testcase', id, { after: { problem: p.code, name: req.body.name } }, req);
  return ok(res, { id });
}));

router.patch('/testcases/:id', auth.authMiddleware, auth.requirePerm('qb:update'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM qb_testcase WHERE id=? AND is_deleted=0', [req.params.id]), '用例不存在');
  const data = {};
  ['name', 'input_text', 'output_text', 'is_sample', 'score', 'description'].forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  if (data.is_sample !== undefined) data.is_sample = data.is_sample ? 1 : 0;
  if (data.output_text !== undefined && !String(data.output_text).trim()) throw new ApiError('期望输出不能为空', 40059);
  if (data.input_text !== undefined || data.output_text !== undefined) {
    const src = data.input_text !== undefined ? data.input_text : row.input_text;
    const dst = data.output_text !== undefined ? data.output_text : row.output_text;
    data.data_size = Buffer.byteLength(String(src || '') + String(dst || ''), 'utf8');
  }
  db.update('qb_testcase', row.id, data, req.user);
  return ok(res, { id: row.id });
}));

router.delete('/testcases/:id', auth.authMiddleware, auth.requirePerm('qb:update'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM qb_testcase WHERE id=? AND is_deleted=0', [req.params.id]), '用例不存在');
  db.softDelete('qb_testcase', row.id, req.user);
  return ok(res, { id: row.id });
}));

/** 只校验数据完整性，不做判题（判题引擎按讨论区共识列二期） */
router.post('/problems/:id/testcases/validate', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  const p = one(db.get('SELECT * FROM qb_problem WHERE id=? AND is_deleted=0', [req.params.id]), '题目不存在');
  const rows = db.all('SELECT * FROM qb_testcase WHERE problem_id=? AND is_deleted=0', [p.id]);
  const scoreSum = rows.reduce((a, r) => a + Number(r.score || 0), 0);
  const issues = [];
  if (!rows.length) issues.push('无任何测试用例，二期无法接入自动判题');
  if (!rows.some((r) => r.is_sample)) issues.push('缺少标记为样例的用例（题面样例与数据用例应区分）');
  rows.filter((r) => !String(r.input_text || '').trim() && !String(r.output_text || '').trim()).forEach((r) => issues.push(`用例 ${r.name} 内容为空`));
  rows.filter((r => String(r.input_text || '').length > 20000)).forEach((r) => issues.push(`用例 ${r.name} 输入过大（>20KB）`));
  if (rows.some((r) => r.score > 0) && scoreSum !== 100) issues.push(`用例分值合计 ${scoreSum}，标准为 100`);
  return ok(res, {
    problemId: p.id, count: rows.length, samples: rows.filter((r) => r.is_sample).length,
    scoreSum, ok: !issues.length, issues, note: '一期仅做用例完整性校验，在线判题列为二期',
  });
}));

/* ------------------------------------------- 2. 难度动态校准（正确率驱动） */

/** 依据真实答题通过率给出难度调整建议；通过率 = 至少一次 AC 的人数 / 做过的人数 */
router.post('/calibrate/suggest', auth.authMiddleware, auth.requirePerm('qb:review'), wrap((req, res) => {
  const minSamples = Math.max(Number(req.query.minSamples || req.body.minSamples || 5), 1);
  const rows = db.all(`SELECT p.id, p.code, p.title, p.difficulty, p.wrong_rate,
        COUNT(a.id) AS done_count,
        SUM(CASE WHEN COALESCE(a.accepted_count,0) >= 1 THEN 1 ELSE 0 END) AS accepted_people
      FROM qb_problem p
      JOIN trn_task_item ti ON ti.problem_id = p.id AND ti.is_deleted = 0
      JOIN trn_assignment a ON a.task_id = ti.task_id AND a.status = 'done'
      WHERE p.is_deleted = 0 AND p.status = 'approved'
      GROUP BY p.id HAVING done_count >= ?`, [minSamples]);
  const out = [];
  rows.forEach((r) => {
    const cur = Number(r.difficulty);
    const passRate = r.done_count ? Number((r.accepted_people / r.done_count * 100).toFixed(1)) : null;
    let suggest = null;
    if (passRate !== null && passRate >= 70 && cur > 1) suggest = String(cur - 1);
    if (passRate !== null && passRate <= 15 && cur < 5) suggest = String(cur + 1);
    if (!suggest) { if (r.calibrate_status === 'suggested') db.update('qb_problem', r.id, { calibrate_status: 'none', suggest_difficulty: null }, req.user); return; }
    db.update('qb_problem', r.id, {
      suggest_difficulty: suggest, calibrate_status: 'suggested',
      calibrate_note: `样本 ${r.done_count} 人做完，一次通过 ${r.accepted_people} 人（${passRate}%）`,
    }, req.user);
    out.push({ id: r.id, code: r.code, title: r.title, current: cur, currentLabel: dict.dictLabel('difficulty', String(cur)), suggest, suggestLabel: dict.dictLabel('difficulty', suggest), passRate, samples: r.done_count });
  });
  audit.log(req.user, 'CALIBRATE', 'problems', null, { summary: `生成 ${out.length} 条难度调整建议（样本门槛 ${minSamples} 人）` }, req);
  return ok(res, { scanned: rows.length, suggestions: out, rule: '通过率 ≥70% 建议降一级；≤15% 建议升一级；其余维持', minSamples });
}));

router.get('/calibrate/pending', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  const rows = db.all("SELECT id, code, title, difficulty, suggest_difficulty, calibrate_note, wrong_rate, usage_count FROM qb_problem WHERE is_deleted=0 AND calibrate_status='suggested' ORDER BY wrong_rate DESC, id");
  return ok(res, rows.map((r) => ({
    ...r,
    currentLabel: dict.dictLabel('difficulty', r.difficulty),
    suggestLabel: dict.dictLabel('difficulty', r.suggest_difficulty),
  })));
}));

router.post('/problems/:id/difficulty-review', auth.authMiddleware, auth.requirePerm('qb:review'), wrap((req, res) => {
  required(req.body, ['accept']);
  const p = one(db.get('SELECT * FROM qb_problem WHERE id=? AND is_deleted=0', [req.params.id]), '题目不存在');
  if (req.body.accept) {
    const target = req.body.difficulty ? String(req.body.difficulty) : p.suggest_difficulty;
    if (!target) throw new ApiError('该题没有难度建议，无法采纳', 40054);
    dict.validate('difficulty', target);
    db.tx(() => {
      snapshotProblem(p, ['difficulty'], `难度校准 ${p.difficulty} → ${target}`, req.user);
      db.update('qb_problem', p.id, { difficulty: target, calibrate_status: 'confirmed', calibrated_by: req.user.name, calibrated_at: now() }, req.user);
    });
    audit.log(req.user, 'CALIBRATE_REVIEW', 'problems', p.id, { before: { difficulty: p.difficulty }, after: { difficulty: target }, summary: req.body.note || '采纳系统建议' }, req);
    return ok(res, { id: p.id, difficulty: target, calibrateStatus: 'confirmed' });
  }
  db.update('qb_problem', p.id, { calibrate_status: 'kept', calibrated_by: req.user.name, calibrated_at: now(), calibrate_note: `${p.calibrate_note || ''}｜复核维持：${req.body.note || '人工判断更符合实际'}`.trim() }, req.user);
  audit.log(req.user, 'CALIBRATE_REVIEW', 'problems', p.id, { after: { keep: p.difficulty }, summary: req.body.note || '复核后维持原难度' }, req);
  return ok(res, { id: p.id, difficulty: p.difficulty, calibrateStatus: 'kept' });
}));

/* ------------------------------------------------------ 10. 常用检索方案 */

router.get('/search-schemes', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  // 管理员可代看他人方案，普通用户传别人的 memberId 时自动降级为本人
  const asked = Number(req.query.memberId || 0);
  const mine = Number(req.user.memberId || 0);
  const eff = asked && asked !== mine ? (auth.roleCan(req.user.role, 'qb:export') ? asked : mine) : (asked || mine);
  const rows = db.all('SELECT * FROM qb_search_scheme WHERE is_deleted=0 AND (member_id=? OR is_public=1) ORDER BY is_public DESC, use_count DESC, id DESC', [eff]);
  return ok(res, rows.map((r) => ({ ...r, params: db.jsonCol(r, 'params', {}), mine: Number(r.member_id) === Number((req.body.memberId || req.user.memberId || 0)) })));
}));

router.post('/search-schemes', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  required(req.body, ['name']);
  if (!req.body.params || typeof req.body.params !== 'object') throw new ApiError('检索条件不能为空', 40051);
  const id = db.insert('qb_search_scheme', { member_id: req.body.memberId || req.user.memberId || null, name: req.body.name, params: req.body.params, is_public: req.body.is_public ? 1 : 0 }, req.user);
  return ok(res, { id });
}));

router.post('/search-schemes/:id/use', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM qb_search_scheme WHERE id=? AND is_deleted=0', [req.params.id]), '检索方案不存在');
  db.update('qb_search_scheme', row.id, { use_count: (row.use_count || 0) + 1 }, req.user);
  return ok(res, { id: row.id, name: row.name, params: db.jsonCol(row, 'params', {}) });
}));

router.delete('/search-schemes/:id', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM qb_search_scheme WHERE id=? AND is_deleted=0', [req.params.id]), '检索方案不存在');
  if (Number(row.member_id) !== Number((req.body.memberId || req.user.memberId || 0)) && !auth.roleCan(req.user.role, 'qb:export')) throw new ApiError('只能删除自己的检索方案', 40306, 403);
  db.softDelete('qb_search_scheme', row.id, req.user);
  return ok(res, { id: row.id });
}));

/* ------------------------------------------------------ 组卷 / 随机推题 */

module.exports = router;
module.exports.snapshotProblem = snapshotProblem;
module.exports.nextVersion = nextVersion;
module.exports.now = now;
