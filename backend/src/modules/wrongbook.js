/**
 * 题库域增强：错题本（自动收录 + 错因标注 + 重练）与题目收藏/个人题单
 * 来源：学习通主题讨论 2 共识 —— 错题本 25/47 楼、收藏 24/47 楼提及
 */
const express = require('express');
const db = require('../core/db');
const { ok, wrap, required, one, csv, ApiError } = require('../core/http');
const auth = require('../core/auth');
const audit = require('../core/audit');
const dict = require('../core/dict');

const router = express.Router();
const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const isManager = (user) => auth.roleCan(user.role, 'trn:assign') || auth.roleCan(user.role, 'qb:export');

/** 解析“看谁的”：本人默认，他人需管理权限 */
function targetMember(req) {
  const own = req.user.memberId ? Number(req.user.memberId) : null;
  const asked = req.query.memberId !== undefined ? req.query.memberId : req.body.memberId;
  if (asked === undefined || asked === null || asked === '') {
    if (!own) throw new ApiError('当前账号未绑定会员，请改用管理账号或显式传 memberId', 40095);
    return own;
  }
  const n = Number(asked);
  if (!Number.isFinite(n) || n <= 0) throw new ApiError('memberId 非法', 40051);
  if (n !== own && !isManager(req.user)) throw new ApiError('只能查看本人的错题本/收藏', 40306, 403);
  return n;
}

function primaryKnowledge(problemId) {
  const k = db.get(`SELECT pk.knowledge_id FROM qb_problem_knowledge pk JOIN qb_knowledge q ON q.id=pk.knowledge_id
    WHERE pk.problem_id=? AND pk.is_deleted=0 AND q.is_deleted=0 ORDER BY pk.is_primary DESC, pk.sort LIMIT 1`, [problemId]);
  return k ? Number(k.knowledge_id) : null;
}

/** 供 training.js 提交时联动调用：答错即入错题本（幂等，累加次数） */
function autoAdd(memberId, problemId, user, info) {
  if (!memberId || !problemId) return null;
  const exist = db.get('SELECT * FROM qb_wrong_book WHERE member_id=? AND problem_id=? AND is_deleted=0', [memberId, problemId]);
  const ts = now();
  if (exist) {
    db.update('qb_wrong_book', exist.id, {
      wrong_count: (exist.wrong_count || 1) + 1, last_wrong_at: ts,
      is_mastered: 0, mastered_at: null, knowledge_id: exist.knowledge_id || primaryKnowledge(problemId),
    }, user);
    return { id: exist.id, created: false, wrong_count: (exist.wrong_count || 1) + 1 };
  }
  const id = db.insert('qb_wrong_book', {
    member_id: memberId, problem_id: problemId, knowledge_id: primaryKnowledge(problemId),
    wrong_count: 1, first_wrong_at: (info && info.at) || ts, last_wrong_at: (info && info.at) || ts,
    wrong_reason: (info && info.wrong_reason) || null, source: (info && info.source) || 'auto', note: (info && info.note) || null,
  }, user);
  return { id, created: true, wrong_count: 1 };
}

const wbSelect = `SELECT w.id, w.member_id, w.problem_id, w.knowledge_id, w.wrong_count, w.first_wrong_at, w.last_wrong_at,
      w.wrong_reason, w.note, w.source, w.is_mastered, w.mastered_at, w.retry_count,
      p.code, p.title, p.difficulty, p.origin, p.status AS problem_status, p.judge_link, p.usage_count,
      k.name AS knowledge_name, k.path AS knowledge_path
    FROM qb_wrong_book w
    JOIN qb_problem p ON p.id = w.problem_id AND p.is_deleted = 0
    LEFT JOIN qb_knowledge k ON k.id = w.knowledge_id AND k.is_deleted = 0
    WHERE w.is_deleted = 0 AND w.member_id = ?`;

/** 1. 错题本列表 */
router.get('/wrong-book', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  const mid = targetMember(req);
  let sql = wbSelect;
  const params = [mid];
  if (req.query.mastered === '0') sql += ' AND w.is_mastered = 0';
  if (req.query.mastered === '1') sql += ' AND w.is_mastered = 1';
  if (req.query.knowledgeId) { sql += ' AND w.knowledge_id = ?'; params.push(Number(req.query.knowledgeId)); }
  if (req.query.difficulty) { sql += ' AND p.difficulty = ?'; params.push(String(req.query.difficulty)); }
  if (req.query.wrongReason) { sql += ' AND w.wrong_reason = ?'; params.push(String(req.query.wrongReason)); }
  if (req.query.source) { sql += ' AND w.source = ?'; params.push(String(req.query.source)); }
  if (req.query.keyword) { sql += ' AND (p.title LIKE ? OR p.code LIKE ? OR k.name LIKE ?)'; const kw = `%${req.query.keyword}%`; params.push(kw, kw, kw); }
  const order = req.query.sort === 'count' ? 'w.wrong_count DESC, w.last_wrong_at DESC'
    : req.query.sort === 'mastered' ? 'w.is_mastered DESC, w.mastered_at DESC' : 'w.last_wrong_at DESC';
  const size = Math.min(Number(req.query.size || 20), 200);
  const pg = Math.max(Number(req.query.page || 1), 1);
  const total = Number(db.value(`SELECT COUNT(*) AS c FROM (${sql}) AS t`, params) || 0);
  const rows = db.all(`${sql} ORDER BY ${order} LIMIT ? OFFSET ?`, [...params, size, (pg - 1) * size]);
  return ok(res, {
    list: rows.map((r) => ({
      ...r,
      difficultyLabel: dict.dictLabel('difficulty', r.difficulty),
      reasonLabel: r.wrong_reason ? dict.dictLabel('wrong_reason', r.wrong_reason) : null,
      sourceLabel: r.source === 'auto' ? '答错自动收录' : r.source === 'manual' ? '手动添加' : r.source,
    })),
    total, page: pg, size,
  });
}));

/** 1b. 手动加入错题本 */
router.post('/wrong-book', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  required(req.body, ['problem_id']);
  const p = one(db.get('SELECT * FROM qb_problem WHERE id=? AND is_deleted=0', [req.body.problem_id]), '题目不存在');
  const mid = targetMember(req);
  const r = autoAdd(mid, p.id, req.user, { wrong_reason: req.body.wrong_reason, note: req.body.note, source: 'manual' });
  if (req.body.wrong_reason) dict.validate('wrong_reason', req.body.wrong_reason);
  return ok(res, r);
}));

/** 1c. 自动收录回填：从训练提交记录派生（做过但未 AC 即错题） */
router.post('/wrong-book/collect', auth.authMiddleware, auth.requirePerm('trn:do'), wrap((req, res) => {
  const dryRun = req.query.dryRun === '1' || req.body.dryRun === true;
  let sql = `SELECT a.member_id AS mid, ti.problem_id AS pid, MAX(a.done_at) AS at,
        SUM(COALESCE(a.submit_count,0)) AS submits, SUM(COALESCE(a.accepted_count,0)) AS accepts
      FROM trn_assignment a JOIN trn_task_item ti ON ti.task_id = a.task_id
      WHERE a.is_deleted = 0 AND ti.is_deleted = 0 AND a.status = 'done' AND ti.problem_id IS NOT NULL
        AND COALESCE(a.submit_count,0) > COALESCE(a.accepted_count,0) AND COALESCE(a.submit_count,0) > 0`;
  const params = [];
  if (req.body.taskId) { sql += ' AND a.task_id = ?'; params.push(Number(req.body.taskId)); }
  if (req.body.memberId) {
    if (Number(req.body.memberId) !== Number(req.user.memberId || 0) && !isManager(req.user)) throw new ApiError('无权为他人收录错题', 40306, 403);
    sql += ' AND a.member_id = ?'; params.push(Number(req.body.memberId));
  } else if (!isManager(req.user)) { sql += ' AND a.member_id = ?'; params.push(Number(req.user.memberId || 0)); }
  sql += ' GROUP BY a.member_id, ti.problem_id';
  const rows = db.all(sql, params);
  let created = 0; let updated = 0;
  if (!dryRun) rows.forEach((r) => { const out = autoAdd(r.mid, r.pid, req.user, { source: 'auto', at: r.at }); if (out.created) created += 1; else updated += 1; });
  audit.log(req.user, 'COLLECT', 'wrongBook', null, { summary: `错题自动收录：新增 ${created}、累加 ${updated}（候选 ${rows.length}）` }, req);
  return ok(res, { scanned: rows.length, created, updated, dryRun, rule: '提交数 > 通过数 且已完成 → 判为错题' });
}));

/** 1d. 错因/笔记/掌握标注 */
router.patch('/wrong-book/:id', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM qb_wrong_book WHERE id=? AND is_deleted=0', [req.params.id]), '错题记录不存在');
  if (Number(row.member_id || 0) !== Number(req.user.memberId || 0) && !isManager(req.user)) throw new ApiError('只能修改本人的错题记录', 40306, 403);
  const data = {};
  ['note', 'wrong_reason'].forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  if (data.wrong_reason) dict.validate('wrong_reason', data.wrong_reason);
  if (req.body.is_mastered !== undefined) {
    data.is_mastered = req.body.is_mastered ? 1 : 0;
    data.mastered_at = req.body.is_mastered ? now() : null;
  }
  db.update('qb_wrong_book', row.id, data, req.user);
  return ok(res, { id: row.id, ...data });
}));

/** 1e. 重做登记：连续 AC 或标记掌握 */
router.post('/wrong-book/:id/retry', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM qb_wrong_book WHERE id=? AND is_deleted=0', [req.params.id]), '错题记录不存在');
  if (Number(row.member_id || 0) !== Number(req.user.memberId || 0) && !isManager(req.user)) throw new ApiError('只能操作本人的错题记录', 40306, 403);
  const accepted = !!req.body.accepted;
  const data = { retry_count: (row.retry_count || 0) + 1, last_wrong_at: now() };
  if (accepted) { data.is_mastered = 1; data.mastered_at = now(); }
  else data.wrong_count = (row.wrong_count || 1) + 1;
  if (req.body.wrong_reason) { dict.validate('wrong_reason', req.body.wrong_reason); data.wrong_reason = req.body.wrong_reason; }
  db.update('qb_wrong_book', row.id, data, req.user);
  return ok(res, { id: row.id, accepted, is_mastered: data.is_mastered || row.is_mastered, retry_count: data.retry_count });
}));

router.delete('/wrong-book/:id', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM qb_wrong_book WHERE id=? AND is_deleted=0', [req.params.id]), '错题记录不存在');
  if (Number(row.member_id || 0) !== Number(req.user.memberId || 0) && !isManager(req.user)) throw new ApiError('只能删除本人的错题记录', 40306, 403);
  db.softDelete('qb_wrong_book', row.id, req.user);
  return ok(res, { id: row.id });
}));

/** 1f. 错题统计：高频知识点、错因分布、掌握率 */
router.get('/wrong-book/stats', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  const mid = targetMember(req);
  const rows = db.all(wbSelect, [mid]);
  const total = rows.length;
  const mastered = rows.filter((r) => r.is_mastered).length;
  const byKnowledge = {};
  const byReason = {};
  const byDiff = {};
  rows.forEach((r) => {
    const kn = r.knowledge_name || '未标知识点';
    byKnowledge[kn] = byKnowledge[kn] || { knowledge: kn, id: r.knowledge_id, count: 0, wrongTimes: 0, mastered: 0 };
    byKnowledge[kn].count += 1; byKnowledge[kn].wrongTimes += r.wrong_count || 1;
    if (r.is_mastered) byKnowledge[kn].mastered += 1;
    const rs = r.wrong_reason || '未标注';
    byReason[rs] = (byReason[rs] || 0) + 1;
    byDiff[r.difficulty] = (byDiff[r.difficulty] || 0) + 1;
  });
  const top = rows.filter((r) => !r.is_mastered).sort((a, b) => (b.wrong_count - a.wrong_count) || String(b.last_wrong_at).localeCompare(String(a.last_wrong_at))).slice(0, 10);
  return ok(res, {
    member_id: mid, total, mastered, pending: total - mastered,
    masteryRate: total ? Number((mastered / total * 100).toFixed(1)) : 0,
    totalWrongTimes: rows.reduce((a, r) => a + (r.wrong_count || 1), 0),
    byKnowledge: Object.values(byKnowledge).sort((a, b) => b.count - a.count).slice(0, 12),
    byReason: Object.entries(byReason).map(([k, v]) => ({ reason: k, label: k === '未标注' ? k : dict.dictLabel('wrong_reason', k), count: v })).sort((a, b) => b.count - a.count),
    byDifficulty: Object.entries(byDiff).map(([k, v]) => ({ difficulty: k, label: dict.dictLabel('difficulty', k), count: v })).sort((a, b) => Number(a.difficulty) - Number(b.difficulty)),
    hotProblems: top,
    advice: top.length ? `优先复盘 ${top[0].knowledge_name || '（未标知识点）'}，最近一次错题 ${String(top[0].last_wrong_at || '').slice(0, 10)}` : '暂无待复盘错题',
  });
}));

/** 1g. 一键把待复盘错题生成重练题单（下发给本人） */
router.post('/wrong-book/retry-task', auth.authMiddleware, auth.requirePerm('trn:do'), wrap((req, res) => {
  const mid = targetMember(req);
  const limit = Math.min(Number(req.body.limit || 10), 30);
  const days = Math.min(Math.max(Number(req.body.days || 7), 1), 60);
  let sql = wbSelect + ' AND w.is_mastered = 0';
  const params = [mid];
  if (req.body.knowledgeId) { sql += ' AND w.knowledge_id = ?'; params.push(Number(req.body.knowledgeId)); }
  sql += ' ORDER BY w.wrong_count DESC, w.last_wrong_at DESC';
  const rows = db.all(sql, params).slice(0, limit);
  if (!rows.length) throw new ApiError('没有待复盘的错题，先去收录或练习吧', 40095);
  const deadline = new Date(Date.now() + days * 86400000).toISOString().slice(0, 19).replace('T', ' ');
  const out = db.tx(() => {
    const taskId = db.insert('trn_task', {
      code: db.nextCode('trn_task', 'code', 'TT', 5), title: req.body.title || `错题重练 · ${req.user.name} · ${now().slice(5, 10)}`,
      task_type: 'daily', start_at: now(), deadline, required: 1, status: 'published', scope_dept_id: null,
    }, req.user);
    rows.forEach((r, i) => db.insert('trn_task_item', { task_id: taskId, problem_id: r.problem_id, knowledge_id: r.knowledge_id, required: 1, sort: i + 1 }, req.user));
    db.insert('trn_assignment', { task_id: taskId, member_id: mid, status: 'pending' }, req.user);
    return taskId;
  });
  audit.log(req.user, 'CREATE', 'trainingTask', out, { summary: `由错题本生成重练题单，含 ${rows.length} 题` }, req);
  return ok(res, { taskId: out, problemCount: rows.length, deadline, problems: rows.map((r) => ({ id: r.problem_id, code: r.code, title: r.title, wrong_count: r.wrong_count })) });
}));

router.get('/wrong-book/export', auth.authMiddleware, auth.requirePerm('qb:export'), wrap((req, res) => {
  const mid = targetMember(req);
  const rows = db.all(wbSelect + ' ORDER BY w.wrong_count DESC, w.last_wrong_at DESC', [mid]);
  return csv(res, `wrong_book_${mid}.csv`, [
    { key: 'code', label: '题目编号' }, { key: 'title', label: '标题' },
    { key: 'difficulty', label: '难度', get: (r) => dict.dictLabel('difficulty', r.difficulty) },
    { key: 'knowledge_name', label: '知识点' },
    { key: 'wrong_count', label: '错误次数' }, { key: 'retry_count', label: '重做次数' },
    { key: 'wrong_reason', label: '错因', get: (r) => (r.wrong_reason ? dict.dictLabel('wrong_reason', r.wrong_reason) : '') },
    { key: 'note', label: '笔记' }, { key: 'last_wrong_at', label: '最近错误时间' },
    { key: 'is_mastered', label: '是否掌握', get: (r) => (r.is_mastered ? '已掌握' : '待复盘') },
  ], rows);
}));

/* --------------------------------------------------- 4. 题目收藏与个人题单 */

const favSelect = `SELECT f.id, f.member_id, f.problem_id, f.group_name, f.note, f.sort, f.created_at,
      p.code, p.title, p.difficulty, p.origin, p.status, p.judge_link, p.usage_count,
      (SELECT k.name FROM qb_problem_knowledge pk JOIN qb_knowledge k ON k.id=pk.knowledge_id
        WHERE pk.problem_id = f.problem_id AND pk.is_deleted=0 ORDER BY pk.is_primary DESC LIMIT 1) AS knowledge_name
    FROM qb_favorite f JOIN qb_problem p ON p.id = f.problem_id AND p.is_deleted = 0
    WHERE f.is_deleted = 0 AND f.member_id = ?`;

router.get('/favorites', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  const mid = targetMember(req);
  let sql = favSelect;
  const params = [mid];
  if (req.query.group) { sql += ' AND f.group_name = ?'; params.push(String(req.query.group)); }
  if (req.query.keyword) { sql += ' AND (p.title LIKE ? OR p.code LIKE ?)'; const kw = `%${req.query.keyword}%`; params.push(kw, kw); }
  const rows = db.all(`${sql} ORDER BY f.group_name, f.sort, f.id DESC`, params);
  const groups = {};
  rows.forEach((r) => { groups[r.group_name] = (groups[r.group_name] || 0) + 1; });
  return ok(res, {
    list: rows.map((r) => ({ ...r, difficultyLabel: dict.dictLabel('difficulty', r.difficulty) })),
    total: rows.length,
    groups: Object.entries(groups).map(([name, count]) => ({ name, count })),
  });
}));

router.post('/favorites', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  required(req.body, ['problem_id']);
  const p = one(db.get('SELECT * FROM qb_problem WHERE id=? AND is_deleted=0', [req.body.problem_id]), '题目不存在');
  const mid = targetMember(req);
  const group = req.body.group_name || '默认收藏';
  const exist = db.get('SELECT * FROM qb_favorite WHERE member_id=? AND problem_id=? AND group_name=? AND is_deleted=0', [mid, p.id, group]);
  if (exist) throw new ApiError('该题已在此题单中', 40095);
  if (req.body.group_name && !['默认收藏', '经典题', '待复盘', '模板题', '考前冲刺'].includes(group) && String(group).length > 30) throw new ApiError('题单名称过长（≤30 字）', 40051);
  const id = db.insert('qb_favorite', { member_id: mid, problem_id: p.id, group_name: group, note: req.body.note || null, sort: req.body.sort || 0 }, req.user);
  return ok(res, { id, favorited: true, group_name: group });
}));

/** 收藏开关：前端列表里的星标直接调这个 */
router.post('/favorites/toggle', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  required(req.body, ['problem_id']);
  const p = one(db.get('SELECT * FROM qb_problem WHERE id=? AND is_deleted=0', [req.body.problem_id]), '题目不存在');
  const mid = targetMember(req);
  const exist = db.get('SELECT * FROM qb_favorite WHERE member_id=? AND problem_id=? AND is_deleted=0', [mid, p.id]);
  if (exist) {
    if (req.body.group_name && req.body.group_name !== exist.group_name) { db.update('qb_favorite', exist.id, { group_name: req.body.group_name }, req.user); return ok(res, { id: exist.id, favorited: true, moved: true, group_name: req.body.group_name }); }
    db.softDelete('qb_favorite', exist.id, req.user);
    return ok(res, { id: exist.id, favorited: false });
  }
  const id = db.insert('qb_favorite', { member_id: mid, problem_id: p.id, group_name: req.body.group_name || '默认收藏', note: req.body.note || null }, req.user);
  return ok(res, { id, favorited: true, group_name: req.body.group_name || '默认收藏' });
}));

/** 收藏 → 题单：直接下发给自己，作为考前清单 */
router.post('/favorites/to-task', auth.authMiddleware, auth.requirePerm('trn:do'), wrap((req, res) => {
  const mid = targetMember(req);
  let rows;
  if (Array.isArray(req.body.problemIds) && req.body.problemIds.length) {
    rows = db.all(`${favSelect} AND f.problem_id IN (${req.body.problemIds.map(() => '?').join(',')})`, [mid, ...req.body.problemIds.map(Number)]);
  } else {
    rows = db.all(favSelect + (req.body.group ? ' AND f.group_name = ?' : ''), req.body.group ? [mid, req.body.group] : [mid]);
  }
  if (!rows.length) throw new ApiError('题单是空的，先收藏几道题吧', 40095);
  const days = Math.min(Math.max(Number(req.body.days || 7), 1), 60);
  const deadline = new Date(Date.now() + days * 86400000).toISOString().slice(0, 19).replace('T', ' ');
  const taskId = db.tx(() => {
    const t = db.insert('trn_task', {
      code: db.nextCode('trn_task', 'code', 'TT', 5), title: req.body.title || `${req.user.name} 的收藏题单 · ${now().slice(5, 10)}`,
      task_type: 'daily', start_at: now(), deadline, required: 0, status: 'published', scope_dept_id: null,
    }, req.user);
    rows.forEach((r, i) => db.insert('trn_task_item', { task_id: t, problem_id: r.problem_id, required: 1, sort: i + 1 }, req.user));
    db.insert('trn_assignment', { task_id: t, member_id: mid, status: 'pending' }, req.user);
    return t;
  });
  return ok(res, { taskId, problemCount: rows.length, deadline });
}));

router.patch('/favorites/:id', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM qb_favorite WHERE id=? AND is_deleted=0', [req.params.id]), '收藏不存在');
  if (Number(row.member_id || 0) !== Number(req.user.memberId || 0) && !isManager(req.user)) throw new ApiError('只能修改本人的收藏', 40306, 403);
  const data = {};
  ['group_name', 'note', 'sort'].forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  db.update('qb_favorite', row.id, data, req.user);
  return ok(res, { id: row.id, ...data });
}));

router.delete('/favorites/:id', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM qb_favorite WHERE id=? AND is_deleted=0', [req.params.id]), '收藏不存在');
  if (Number(row.member_id || 0) !== Number(req.user.memberId || 0) && !isManager(req.user)) throw new ApiError('只能取消本人的收藏', 40306, 403);
  db.softDelete('qb_favorite', row.id, req.user);
  return ok(res, { id: row.id });
}));

module.exports = router;
module.exports.autoAdd = autoAdd;
module.exports.primaryKnowledge = primaryKnowledge;
