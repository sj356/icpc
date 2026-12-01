/**
 * 题库域增强：题目纠错反馈工单（队员报问题 → 管理员闭环处理 → 通知反馈人）
 * 来源：学习通主题讨论 2 —— 纠错反馈通道 5/47 楼，与「题目质量」相关的隐性诉求约 17 楼
 */
const express = require('express');
const db = require('../core/db');
const { ok, wrap, required, one, csv, ApiError } = require('../core/http');
const auth = require('../core/auth');
const audit = require('../core/audit');
const dict = require('../core/dict');
const notify = require('../core/notify');

const router = express.Router();
const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const isHandler = (user) => auth.roleCan(user.role, 'qb:review');

const fbSelect = `SELECT f.id, f.feedback_no, f.problem_id, f.member_id, f.reporter, f.feedback_type, f.description,
      f.evidence, f.status, f.handler, f.handle_opinion, f.fixed_at, f.created_at,
      p.code, p.title, p.difficulty, p.status AS problem_status, p.origin
    FROM qb_feedback f JOIN qb_problem p ON p.id = f.problem_id AND p.is_deleted = 0
    WHERE f.is_deleted = 0`;

/* ------------------------------------------------------------------ 列表 */

router.get('/feedback', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  let sql = fbSelect;
  const params = [];
  if (!isHandler(req.user)) { sql += ' AND f.member_id = ?'; params.push(Number(req.user.memberId || 0)); }
  else if (req.query.mine === '1') { sql += ' AND f.member_id = ?'; params.push(Number(req.user.memberId || 0)); }
  if (req.query.status) { sql += ' AND f.status = ?'; params.push(String(req.query.status)); }
  if (req.query.feedbackType) { sql += ' AND f.feedback_type = ?'; params.push(String(req.query.feedbackType)); }
  if (req.query.problemId) { sql += ' AND f.problem_id = ?'; params.push(Number(req.query.problemId)); }
  if (req.query.keyword) { sql += ' AND (f.description LIKE ? OR p.title LIKE ? OR f.feedback_no LIKE ?)'; const kw = `%${req.query.keyword}%`; params.push(kw, kw, kw); }
  const size = Math.min(Number(req.query.size || 20), 200);
  const pg = Math.max(Number(req.query.page || 1), 1);
  const total = Number(db.value(`SELECT COUNT(*) AS c FROM (${sql}) AS t`, params) || 0);
  const order = req.query.sort === 'oldest' ? 'f.id ASC'
    : "CASE f.status WHEN 'pending' THEN 0 WHEN 'processing' THEN 1 ELSE 2 END, f.id DESC";
  const rows = db.all(`${sql} ORDER BY ${order} LIMIT ? OFFSET ?`, [...params, size, (pg - 1) * size]);
  return ok(res, {
    list: rows.map((r) => ({
      ...r,
      typeLabel: dict.dictLabel('feedback_type', r.feedback_type),
      statusLabel: dict.dictLabel('feedback_status', r.status),
      mine: Number(r.member_id) === Number(req.user.memberId || 0),
    })),
    total, page: pg, size, scope: isHandler(req.user) ? 'all' : 'mine',
  });
}));

router.get('/feedback/stats', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  const rows = db.all(`${fbSelect}`, []);
  const byStatus = {};
  const byType = {};
  const byProblem = {};
  rows.forEach((r) => {
    byStatus[r.status] = (byStatus[r.status] || 0) + 1;
    byType[r.feedback_type] = (byType[r.feedback_type] || 0) + 1;
    if (r.status === 'pending' || r.status === 'processing') {
      const k = `${r.code} ${r.title}`;
      byProblem[k] = byProblem[k] || { problem: k, id: r.problem_id, open: 0, types: new Set() };
      byProblem[k].open += 1; byProblem[k].types.add(dict.dictLabel('feedback_type', r.feedback_type));
    }
  });
  const closed = (byStatus.resolved || 0) + (byStatus.rejected || 0);
  return ok(res, {
    total: rows.length,
    byStatus: Object.entries(byStatus).map(([k, v]) => ({ status: k, label: dict.dictLabel('feedback_status', k), count: v })),
    byType: Object.entries(byType).map(([k, v]) => ({ type: k, label: dict.dictLabel('feedback_type', k), count: v })).sort((a, b) => b.count - a.count),
    hotProblems: Object.values(byProblem).map((x) => ({ id: x.id, problem: x.problem, open: x.open, types: [...x.types].join('、') })).sort((a, b) => b.open - a.open).slice(0, 10),
    closeRate: rows.length ? Number((closed / rows.length * 100).toFixed(1)) : 0,
    pending: (byStatus.pending || 0) + (byStatus.processing || 0),
  });
}));

/** 导出必须注册在 /feedback/:id 之前，否则 :id 会把 export 当参数吞掉 */
router.get('/feedback/export', auth.authMiddleware, auth.requirePerm('qb:export'), wrap((req, res) => {
  const rows = db.all(`${fbSelect} ORDER BY CASE f.status WHEN 'pending' THEN 0 WHEN 'processing' THEN 1 ELSE 2 END, f.id DESC`, []);
  return csv(res, 'feedback.csv', [
    { key: 'feedback_no', label: '工单号' }, { key: 'code', label: '题号' }, { key: 'title', label: '题目' },
    { key: 'typeLabel', label: '类型' }, { key: 'description', label: '问题描述' },
    { key: 'statusLabel', label: '状态' }, { key: 'reporter', label: '反馈人' },
    { key: 'handler', label: '处理人' }, { key: 'handle_opinion', label: '处理意见' },
    { key: 'created_at', label: '提交时间' }, { key: 'fixed_at', label: '修复时间' },
  ], rows.map((r) => ({ ...r, typeLabel: dict.dictLabel('feedback_type', r.feedback_type), statusLabel: dict.dictLabel('feedback_status', r.status) })));
}));

/* ------------------------------------------------------------------ 详情 */

router.get('/feedback/:id', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM qb_feedback WHERE id=? AND is_deleted=0', [req.params.id]), '反馈工单不存在');
  if (!isHandler(req.user) && Number(row.member_id || 0) !== Number(req.user.memberId || 0)) throw new ApiError('只能查看本人提交的反馈', 40306, 403);
  const p = db.get('SELECT id,code,title,difficulty,status,origin,judge_link FROM qb_problem WHERE id=?', [row.problem_id]);
  const logs = audit.timeline('feedback', row.id);
  return ok(res, {
    ...row,
    typeLabel: dict.dictLabel('feedback_type', row.feedback_type),
    statusLabel: dict.dictLabel('feedback_status', row.status),
    problem: p, timeline: logs, mine: Number(row.member_id) === Number(req.user.memberId || 0),
  });
}));

/* ------------------------------------------------------------------ 提交 */

router.post('/feedback', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  required(req.body, ['problem_id', 'feedback_type', 'description']);
  const p = one(db.get('SELECT * FROM qb_problem WHERE id=? AND is_deleted=0', [req.body.problem_id]), '题目不存在');
  dict.validate('feedback_type', req.body.feedback_type);
  if (String(req.body.description).trim().length < 5) throw new ApiError('请描述清楚问题（至少 5 个字），便于定位', 40051);
  const dup = db.get(`SELECT id, feedback_no FROM qb_feedback WHERE problem_id=? AND feedback_type=? AND status IN ('pending','processing') AND is_deleted=0
    AND (member_id=? OR member_id IS NULL)`, [p.id, req.body.feedback_type, req.user.memberId || -1]);
  const id = db.insert('qb_feedback', {
    feedback_no: db.nextCode('qb_feedback', 'feedback_no', 'FB', 4),
    problem_id: p.id, member_id: req.user.memberId || null, reporter: req.user.name,
    feedback_type: req.body.feedback_type, description: String(req.body.description).trim(),
    evidence: req.body.evidence || null, status: 'pending',
  }, req.user);
  const reviewers = db.all(`SELECT id FROM mem_member WHERE is_deleted=0 AND member_status='active'
      AND id IN (SELECT member_id FROM sys_user WHERE is_deleted=0 AND member_id IS NOT NULL AND role_code IN ('coach','president','vice_president','director'))`);
  if (reviewers.length) notify.push({ memberIds: reviewers.map((r) => r.id), title: `题目纠错：${p.code} ${p.title}`, content: `${req.user.name} 反馈「${dict.dictLabel('feedback_type', req.body.feedback_type)}」，工单 ${db.get('SELECT feedback_no AS n FROM qb_feedback WHERE id=?', [id]).n}`, msgType: 'system', bizRef: id, sender: req.user.name });
  audit.log(req.user, 'CREATE', 'feedback', id, { summary: `提交题目纠错 ${p.code}：${dict.dictLabel('feedback_type', req.body.feedback_type)}`, duplicate: dup ? dup.feedback_no : null }, req);
  return ok(res, { id, feedback_no: db.get('SELECT feedback_no AS n FROM qb_feedback WHERE id=?', [id]).n, duplicatedAs: dup ? dup.feedback_no : null });
}));

/* ---------------------------------------------------------------- 闭环 */

router.post('/feedback/:id/claim', auth.authMiddleware, auth.requirePerm('qb:review'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM qb_feedback WHERE id=? AND is_deleted=0', [req.params.id]), '反馈工单不存在');
  if (['resolved', 'rejected'].includes(row.status)) throw new ApiError('工单已闭环，无需领取', 40099);
  db.update('qb_feedback', row.id, { status: 'processing', handler: req.user.name }, req.user);
  audit.log(req.user, 'CLAIM', 'feedback', row.id, { before: { status: row.status }, after: { handler: req.user.name } }, req);
  notify.push({ memberIds: [row.member_id].filter(Boolean), title: `纠错工单 ${row.feedback_no} 已被受理`, content: `处理人：${req.user.name}`, msgType: 'system', bizRef: row.id, sender: req.user.name });
  return ok(res, { id: row.id, status: 'processing', handler: req.user.name });
}));

router.post('/feedback/:id/handle', auth.authMiddleware, auth.requirePerm('qb:review'), wrap((req, res) => {
  required(req.body, ['status']);
  dict.validate('feedback_status', req.body.status);
  if (['pending', 'processing'].includes(req.body.status)) throw new ApiError('处理结果请选「已修复」或「不成立」，受理请用 claim', 40099);
  const row = one(db.get('SELECT * FROM qb_feedback WHERE id=? AND is_deleted=0', [req.params.id]), '反馈工单不存在');
  if (['resolved', 'rejected'].includes(row.status)) throw new ApiError('该工单已闭环，不能重复处理', 40099);
  if (!String(req.body.opinion || '').trim()) throw new ApiError('请填写处理意见，反馈人需要知道结论', 40051);
  db.update('qb_feedback', row.id, {
    status: req.body.status, handler: req.user.name, handle_opinion: String(req.body.opinion).trim(),
    fixed_at: req.body.status === 'resolved' ? now() : null,
  }, req.user);
  if (req.body.status === 'resolved' && req.body.problemUpdate && typeof req.body.problemUpdate === 'object') {
    const p = db.get('SELECT * FROM qb_problem WHERE id=? AND is_deleted=0', [row.problem_id]);
    if (p) {
      const data = {}; ['title', 'statement', 'input_desc', 'output_desc', 'sample_io', 'hint', 'judge_link', 'difficulty', 'tags'].forEach((k) => { if (req.body.problemUpdate[k] !== undefined) data[k] = req.body.problemUpdate[k]; });
      const changed = Object.keys(data).filter((k) => String(p[k]) !== String(data[k]));
      if (changed.length) {
        const q = require('./question');
        if (q.snapshotProblem) q.snapshotProblem(p, changed, `按纠错工单 ${row.feedback_no} 修订`, req.user);
        db.update('qb_problem', p.id, data, req.user);
      }
    }
  }
  audit.log(req.user, 'HANDLE', 'feedback', row.id, { before: { status: row.status }, after: { status: req.body.status, opinion: req.body.opinion } }, req);
  notify.push({ memberIds: [row.member_id].filter(Boolean), title: `纠错工单 ${row.feedback_no} ${req.body.status === 'resolved' ? '已修复' : '结论：不成立'}`, content: `${req.body.opinion}（处理人 ${req.user.name}）`, msgType: 'system', bizRef: row.id, sender: req.user.name });
  return ok(res, { id: row.id, status: req.body.status, handler: req.user.name, fixed_at: req.body.status === 'resolved' ? now() : null });
}));

router.delete('/feedback/:id', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM qb_feedback WHERE id=? AND is_deleted=0', [req.params.id]), '反馈工单不存在');
  if (Number(row.member_id || 0) !== Number(req.user.memberId || 0) && !isHandler(req.user)) throw new ApiError('只能撤回本人提交的反馈', 40306, 403);
  if (['resolved', 'rejected'].includes(row.status)) throw new ApiError('已闭环的工单不能撤回', 40099);
  db.softDelete('qb_feedback', row.id, req.user);
  return ok(res, { id: row.id });
}));

module.exports = router;
