/**
 * W5+ 训练域增强 C（来源：学习通主题讨论 3「训练管理子系统」49 条回复）
 *   功能④ 训练复盘与总结（按任务/阶段/模拟赛提交，教练点评，与错题本·知识点打通） 21/49 楼
 *   功能⑥ 个人训练规划（周目标题量+目标知识点+教练确认+修改留痕，不含 AI 生成）  39/49 楼
 *
 * 与讨论区一致的取舍：39/49 楼要求个人规划，但 15/49 楼主张 AI 自动生成方案先不做，
 * 因此这里只做「会员自填 + 教练确认 + 达成率自动核算 + 历史版本留痕」，目标推荐值由
 * 系统按计划进度给出参考数（非 AI），二期再接大模型。
 */
const express = require('express');
const db = require('../core/db');
const { ok, wrap, required, one, ApiError } = require('../core/http');
const auth = require('../core/auth');
const audit = require('../core/audit');
const dict = require('../core/dict');
const notify = require('../core/notify');

const router = express.Router();
const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const today = () => new Date().toISOString().slice(0, 10);
const J = (v, dft) => { try { return v ? JSON.parse(v) : (dft || []); } catch (_) { return dft || []; } };
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const coachIds = () => db.all("SELECT member_id FROM sys_user WHERE is_deleted=0 AND role_code IN ('coach','president','vice_president') AND member_id IS NOT NULL").map((r) => r.member_id);

/* ==================================================== 功能④ 训练复盘 */

function reviewRow(r) {
  const kn = J(r.knowledge_ids).map((id) => db.value('SELECT name FROM qb_knowledge WHERE id=?', [id])).filter(Boolean);
  return {
    ...r,
    kindLabel: dict.dictLabel('review_kind', r.kind),
    statusLabel: dict.dictLabel('review_status', r.status),
    memberName: db.value('SELECT name FROM mem_member WHERE id=?', [r.member_id]),
    memberCode: db.value('SELECT code FROM mem_member WHERE id=?', [r.member_id]),
    taskTitle: r.task_id ? db.value('SELECT title FROM trn_task WHERE id=?', [r.task_id]) : null,
    stageName: r.stage_id ? db.value('SELECT name FROM trn_stage WHERE id=?', [r.stage_id]) : null,
    paperName: r.mock_paper_id ? db.value('SELECT name FROM qb_mock_paper WHERE id=?', [r.mock_paper_id]) : null,
    contestName: r.contest_id ? db.value('SELECT name FROM ct_contest WHERE id=?', [r.contest_id]) : null,
    knowledgeNames: kn,
    problemIds: J(r.problem_ids),
    coachName: r.coach_member_id ? db.value('SELECT name FROM mem_member WHERE id=?', [r.coach_member_id]) : null,
  };
}

router.get('/training/reviews', auth.authMiddleware, auth.requirePerm('trn:read'), wrap((req, res) => {
  const where = ['is_deleted=0']; const params = [];
  if (req.query.kind) { where.push('kind=?'); params.push(req.query.kind); }
  if (req.query.status) { where.push('status=?'); params.push(req.query.status); }
  if (req.query.memberId) { where.push('member_id=?'); params.push(req.query.memberId); }
  if (req.query.taskId) { where.push('task_id=?'); params.push(req.query.taskId); }
  if (req.query.stageId) { where.push('stage_id=?'); params.push(req.query.stageId); }
  if (req.user.scope === 'self') { where.push('member_id=?'); params.push(req.user.memberId || -1); }
  const clause = where.join(' AND ');
  const total = Number(db.value(`SELECT COUNT(*) AS c FROM trn_review WHERE ${clause}`, params) || 0);
  const size = Math.min(Number(req.query.size || 50) || 50, 200);
  const rows = db.all(`SELECT * FROM trn_review WHERE ${clause} ORDER BY id DESC LIMIT ?`, [...params, size]);
  return ok(res, { list: rows.map(reviewRow), total, size });
}));

/** 我的复盘（会员端） */
router.get('/training/reviews/my', auth.authMiddleware, wrap((req, res) => {
  if (!req.user.memberId) return ok(res, { list: [], total: 0 });
  const rows = db.all('SELECT * FROM trn_review WHERE is_deleted=0 AND member_id=? ORDER BY id DESC LIMIT 100', [req.user.memberId]);
  return ok(res, { list: rows.map(reviewRow), total: rows.length, reviewed: rows.filter((r) => r.status === 'reviewed').length });
}));

router.post('/training/reviews', auth.authMiddleware, auth.requirePerm('trn:do'), wrap((req, res) => {
  required(req.body, ['title']);
  dict.validate('review_kind', req.body.kind || 'task');
  const canProxy = auth.roleCan(req.user.role, 'trn:assign');
  const mid = canProxy && req.body.member_id ? Number(req.body.member_id) : (req.user.memberId || null);
  if (!mid) throw new ApiError('当前账号未绑定会员，无法提交复盘', 40092);
  const content = String(req.body.content || '').trim();
  if (content.length < 10) throw new ApiError('复盘正文不少于 10 个字，请写清完成情况与收获', 40099);
  if (req.body.task_id && !db.get('SELECT id FROM trn_task WHERE id=? AND is_deleted=0', [req.body.task_id])) throw new ApiError('关联的训练任务不存在', 40092);
  if (req.body.stage_id && !db.get('SELECT id FROM trn_stage WHERE id=? AND is_deleted=0', [req.body.stage_id])) throw new ApiError('关联的训练阶段不存在', 40092);
  const data = {
    member_id: mid, kind: req.body.kind || 'task', task_id: req.body.task_id || null,
    stage_id: req.body.stage_id || null, mock_paper_id: req.body.mock_paper_id || null, contest_id: req.body.contest_id || null,
    title: String(req.body.title).trim(), content,
    mistakes: Array.isArray(req.body.mistakes) ? JSON.stringify(req.body.mistakes) : (req.body.mistakes || null),
    improvements: Array.isArray(req.body.improvements) ? JSON.stringify(req.body.improvements) : (req.body.improvements || null),
    knowledge_ids: JSON.stringify(req.body.knowledge_ids || []), problem_ids: JSON.stringify(req.body.problem_ids || []),
    hours: Number(req.body.hours || 0), status: 'submitted',
  };
  const id = db.insert('trn_review', data, req.user);
  const m = db.get('SELECT id,name FROM mem_member WHERE id=?', [mid]);
  audit.log(req.user, 'CREATE', 'reviews', id, { after: { ...data, content: undefined }, summary: `${m.name} 提交${dict.dictLabel('review_kind', data.kind)}` }, req);
  const targets = coachIds().filter((x) => x !== mid);
  if (targets.length) notify.push({ memberIds: targets, title: '新的训练复盘待查阅', content: `${m.name} 提交了《${data.title}》，等待点评。`, msgType: 'system', bizRef: id, sender: m.name });
  return ok(res, { id, status: data.status });
}));

router.patch('/training/reviews/:id', auth.authMiddleware, wrap((req, res) => {
  const r = one(db.get('SELECT * FROM trn_review WHERE id=? AND is_deleted=0', [req.params.id]), '复盘不存在');
  const owner = Number(r.member_id) === Number(req.user.memberId || -1);
  if (!owner && !auth.roleCan(req.user.role, 'trn:update')) throw new ApiError('只能修改自己的复盘', 40092);
  if (r.status === 'reviewed' && owner) throw new ApiError('教练已点评，如需修改请先联系教练退回', 40097);
  const data = {};
  ['title', 'content', 'mistakes', 'improvements', 'hours', 'kind'].forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  if (req.body.knowledge_ids !== undefined) data.knowledge_ids = JSON.stringify(req.body.knowledge_ids);
  if (req.body.problem_ids !== undefined) data.problem_ids = JSON.stringify(req.body.problem_ids);
  if (req.body.task_id !== undefined) data.task_id = req.body.task_id || null;
  if (req.body.stage_id !== undefined) data.stage_id = req.body.stage_id || null;
  db.update('trn_review', r.id, data, req.user);
  audit.log(req.user, 'UPDATE', 'reviews', r.id, { before: { title: r.title, content: r.content }, after: data }, req);
  return ok(res, { id: r.id });
}));

/** 教练点评（41/49 楼：复盘要有人看、有反馈，否则流于形式） */
router.post('/training/reviews/:id/review', auth.authMiddleware, auth.requirePerm('trn:assign'), wrap((req, res) => {
  const r = one(db.get('SELECT * FROM trn_review WHERE id=? AND is_deleted=0', [req.params.id]), '复盘不存在');
  const note = String(req.body.coach_note || '').trim();
  if (note.length < 2) throw new ApiError('请填写点评意见', 40099);
  const data = { status: 'reviewed', coach_note: note, coach_member_id: req.user.memberId || null, reviewed_at: now() };
  db.update('trn_review', r.id, data, req.user);
  notify.push({ memberIds: [r.member_id], title: '复盘已点评', content: `《${r.title}》：${note}`, msgType: 'system', bizRef: r.id, sender: req.user.name });
  audit.log(req.user, 'REVIEW', 'reviews', r.id, { before: { status: r.status }, after: data, summary: `点评《${r.title}》` }, req);
  return ok(res, { id: r.id, ...data });
}));

router.delete('/training/reviews/:id', auth.authMiddleware, wrap((req, res) => {
  const r = one(db.get('SELECT * FROM trn_review WHERE id=? AND is_deleted=0', [req.params.id]), '复盘不存在');
  if (Number(r.member_id) !== Number(req.user.memberId || -1) && !auth.roleCan(req.user.role, 'trn:update')) throw new ApiError('只能删除自己的复盘', 40092);
  db.softDelete('trn_review', r.id, req.user);
  audit.log(req.user, 'DELETE', 'reviews', r.id, { before: { title: r.title } }, req);
  return ok(res, { id: r.id });
}));

/** 复盘里提到的题目一键进错题本（与主题 2 的错题本打通） */
router.post('/training/reviews/:id/to-wrongbook', auth.authMiddleware, wrap((req, res) => {
  const r = one(db.get('SELECT * FROM trn_review WHERE id=? AND is_deleted=0', [req.params.id]), '复盘不存在');
  if (Number(r.member_id) !== Number(req.user.memberId || -1) && !auth.roleCan(req.user.role, 'trn:assign')) throw new ApiError('只能操作自己的复盘', 40092);
  const pids = J(r.problem_ids).map(Number).filter(Boolean);
  if (!pids.length) throw new ApiError('该复盘没有关联题目', 40059);
  const wb = require('./wrongbook');
  const added = [];
  db.tx(() => pids.forEach((pid) => {
    const res2 = wb.autoAdd(r.member_id, pid, req.user, { source: 'review', note: `来自复盘《${r.title}》` });
    if (res2) added.push(res2);
  }));
  audit.log(req.user, 'TO_WRONGBOOK', 'reviews', r.id, { after: { count: added.length }, summary: `复盘转错题 ${added.length} 题` }, req);
  return ok(res, { added: added.length, ids: added.map((x) => x.id) });
}));

/** 复盘统计：谁没写、常见失误 TOP、薄弱知识点 */
router.get('/training/reviews/stats', auth.authMiddleware, auth.requirePerm('trn:read'), wrap((req, res) => {
  const scope = req.query.memberId ? 'AND member_id=' + Number(req.query.memberId) : '';
  const all = db.all(`SELECT * FROM trn_review WHERE is_deleted=0 ${scope}`);
  const byKind = dict.dictOptions('review_kind').map((d) => ({ kind: d.code, label: d.label, count: all.filter((r) => r.kind === d.code).length }));
  const reasonCount = {};
  all.forEach((r) => {
    let raw = [];
    try { const p = JSON.parse(r.mistakes || '[]'); if (Array.isArray(p)) raw = p; } catch (_) { raw = []; }
    if (!raw.length) raw = String(r.mistakes || '').split(/[;；,，\n]/);
    raw.map((x) => String(x).trim()).filter(Boolean).forEach((x) => { reasonCount[x] = (reasonCount[x] || 0) + 1; });
  });
  const topReasons = Object.entries(reasonCount).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([label, count]) => ({ label, count }));
  const knCount = {};
  all.forEach((r) => J(r.knowledge_ids).forEach((id) => { knCount[id] = (knCount[id] || 0) + 1; }));
  const topKnowledge = Object.entries(knCount).sort((a, b) => b[1] - a[1]).slice(0, 8)
    .map(([id, count]) => ({ id: Number(id), name: db.value('SELECT name FROM qb_knowledge WHERE id=?', [id]) || `#${id}`, count }));
  const members = db.all("SELECT id,name,code FROM mem_member WHERE is_deleted=0 AND member_status IN ('active','probation')");
  const written = new Set(all.map((r) => Number(r.member_id)));
  return ok(res, {
    total: all.length, pending: all.filter((r) => r.status === 'submitted').length, reviewed: all.filter((r) => r.status === 'reviewed').length,
    byKind, topReasons, topKnowledge, writerCount: written.size, memberCount: members.length,
    noReviewMembers: members.filter((m) => !written.has(m.id)).slice(0, 20),
    avgHours: all.length ? Number((all.reduce((a, b) => a + Number(b.hours || 0), 0) / all.length).toFixed(1)) : 0,
  });
}));

/* ============================================ 功能⑥ 个人训练规划（周） */

function achievement(memberId, weekStart) {
  const end = new Date(new Date(weekStart).getTime() + 6 * 86400000).toISOString().slice(0, 10);
  const done = Number(db.value(`SELECT COUNT(*) AS c FROM trn_assignment WHERE member_id=? AND status='done'
      AND date(done_at) BETWEEN ? AND ?`, [memberId, weekStart, end]) || 0);
  const ac = Number(db.value(`SELECT COALESCE(SUM(accepted_count),0) AS a FROM trn_assignment WHERE member_id=?
      AND status='done' AND date(done_at) BETWEEN ? AND ?`, [memberId, weekStart, end]) || 0);
  const minutes = Number(db.value(`SELECT COALESCE(SUM(duration_min),0) AS a FROM trn_checkin WHERE member_id=?
      AND checkin_date BETWEEN ? AND ? AND status IN ('present','late')`, [memberId, weekStart, end]) || 0);
  return { week_end: end, tasksDone: done, acceptedCount: ac, minutes, hours: Number((minutes / 60).toFixed(1)) };
}

function personalRow(p, withAch) {
  const kn = J(p.knowledge_ids).map((id) => db.value('SELECT name FROM qb_knowledge WHERE id=?', [id])).filter(Boolean);
  const ach = withAch ? achievement(p.member_id, p.week_start) : null;
  return {
    ...p,
    memberName: db.value('SELECT name FROM mem_member WHERE id=?', [p.member_id]),
    memberCode: db.value('SELECT code FROM mem_member WHERE id=?', [p.member_id]),
    tierLabel: dict.dictLabel('member_tier', db.value('SELECT tier FROM mem_member WHERE id=?', [p.member_id]) || 'rookie'),
    statusLabel: dict.dictLabel('personal_plan_status', p.status),
    knowledgeNames: kn,
    coachName: p.coach_member_id ? db.value('SELECT name FROM mem_member WHERE id=?', [p.coach_member_id]) : null,
    achievement: ach,
    reachRate: ach && p.target_count ? Math.min(999, Number((ach.acceptedCount / p.target_count * 100).toFixed(1))) : (ach ? 0 : null),
  };
}

router.get('/training/personal/my', auth.authMiddleware, wrap((req, res) => {
  if (!req.user.memberId) return ok(res, { list: [], total: 0 });
  const rows = db.all('SELECT * FROM trn_personal_plan WHERE is_deleted=0 AND member_id=? ORDER BY week_start DESC LIMIT 30', [req.user.memberId]);
  return ok(res, { list: rows.map((r) => personalRow(r, true)), total: rows.length });
}));

router.get('/training/personal', auth.authMiddleware, auth.requirePerm('trn:read'), wrap((req, res) => {
  const where = ['is_deleted=0']; const params = [];
  if (req.query.status) { where.push('status=?'); params.push(req.query.status); }
  if (req.query.memberId) { where.push('member_id=?'); params.push(req.query.memberId); }
  if (req.query.weekStart) { where.push('week_start=?'); params.push(req.query.weekStart); }
  if (req.user.scope === 'self') { where.push('member_id=?'); params.push(req.user.memberId || -1); }
  const rows = db.all(`SELECT * FROM trn_personal_plan WHERE ${where.join(' AND ')} ORDER BY week_start DESC, id DESC LIMIT 200`, params);
  return ok(res, { list: rows.map((r) => personalRow(r, req.query.withAchievement !== '0')), total: rows.length });
}));

/** 新建/覆盖本周规划：已存在则 revision+1 并留旧快照（修改留痕） */
router.post('/training/personal', auth.authMiddleware, auth.requirePerm('trn:do'), wrap((req, res) => {
  const mid = req.user.memberId || null;
  if (!mid) throw new ApiError('当前账号未绑定会员，无法制定个人规划', 40092);
  const ws = req.body.week_start || today();
  if (!DATE_RE.test(ws)) throw new ApiError('周起始日期格式应为 YYYY-MM-DD', 40099);
  const target = Number(req.body.target_count || 0);
  const hours = Number(req.body.hour_count || 0);
  if (!target && !hours && !req.body.goal) throw new ApiError('请至少填写目标题量、训练时长或目标描述中的一项', 40099);
  if (target < 0 || target > 500 || hours < 0 || hours > 168) throw new ApiError('目标数值超出合理范围（题量≤500，时长≤168 小时）', 40099);
  const exist = db.get('SELECT * FROM trn_personal_plan WHERE is_deleted=0 AND member_id=? AND week_start=?', [mid, ws]);
  const data = {
    member_id: mid, week_start: ws, target_count: target, hour_count: hours,
    knowledge_ids: JSON.stringify(req.body.knowledge_ids || []), goal: req.body.goal || null, note: req.body.note || null,
    status: req.body.status === 'submitted' ? 'submitted' : 'draft',
  };
  let id; let revision = 1;
  db.tx(() => {
    if (exist) {
      revision = Number(exist.revision || 1) + 1;
      db.update('trn_personal_plan', exist.id, { ...data, revision, prev_snapshot: JSON.stringify({ revision: exist.revision, target_count: exist.target_count, hour_count: exist.hour_count, knowledge_ids: exist.knowledge_ids, goal: exist.goal, note: exist.note, status: exist.status, at: exist.updated_at || exist.created_at }),
        coach_note: null, coach_member_id: null, reviewed_at: null }, req.user);
      id = exist.id;
    } else {
      id = db.insert('trn_personal_plan', data, req.user);
    }
  });
  audit.log(req.user, exist ? 'REVISION' : 'CREATE', 'personalPlans', id, { before: exist || null, after: data, summary: `${req.user.name} 制定 ${ws} 周训练规划（第 ${revision} 版）` }, req);
  return ok(res, { id, revision, week_start: ws, status: data.status });
}));

router.patch('/training/personal/:id', auth.authMiddleware, auth.requirePerm('trn:do'), wrap((req, res) => {
  const p = one(db.get('SELECT * FROM trn_personal_plan WHERE id=? AND is_deleted=0', [req.params.id]), '个人规划不存在');
  if (Number(p.member_id) !== Number(req.user.memberId || -1) && !auth.roleCan(req.user.role, 'trn:assign')) throw new ApiError('只能修改自己的个人规划', 40092);
  const data = {};
  ['target_count', 'hour_count', 'goal', 'note'].forEach((k) => { if (req.body[k] !== undefined) data[k] = k.includes('count') ? Number(req.body[k]) : req.body[k]; });
  if (req.body.knowledge_ids !== undefined) data.knowledge_ids = JSON.stringify(req.body.knowledge_ids);
  if (auth.roleCan(req.user.role, 'trn:assign') && req.body.coach_note !== undefined) data.coach_note = req.body.coach_note;
  data.revision = Number(p.revision || 1) + 1;
  data.prev_snapshot = JSON.stringify({ revision: p.revision, target_count: p.target_count, hour_count: p.hour_count, knowledge_ids: p.knowledge_ids, goal: p.goal, note: p.note, status: p.status, at: p.updated_at || p.created_at });
  if (Number(p.member_id) === Number(req.user.memberId || -1) && p.status === 'approved') data.status = 'draft';
  db.update('trn_personal_plan', p.id, data, req.user);
  audit.log(req.user, 'UPDATE', 'personalPlans', p.id, { before: p, after: data, summary: `个人规划改到第 ${data.revision} 版` }, req);
  return ok(res, { id: p.id, revision: data.revision, status: data.status || p.status });
}));

router.post('/training/personal/:id/submit', auth.authMiddleware, wrap((req, res) => {
  const p = one(db.get('SELECT * FROM trn_personal_plan WHERE id=? AND is_deleted=0', [req.params.id]), '个人规划不存在');
  if (Number(p.member_id) !== Number(req.user.memberId || -1)) throw new ApiError('只能提交自己的个人规划', 40092);
  db.update('trn_personal_plan', p.id, { status: 'submitted' }, req.user);
  const targets = coachIds();
  if (targets.length) notify.push({ memberIds: targets, title: '个人训练规划待确认', content: `${req.user.name} 提交了 ${p.week_start} 那一周的训练规划（目标 ${p.target_count} 题 / ${p.hour_count} 小时）。`, msgType: 'system', bizRef: p.id, sender: req.user.name });
  audit.log(req.user, 'SUBMIT', 'personalPlans', p.id, { after: { status: 'submitted' } }, req);
  return ok(res, { id: p.id, status: 'submitted' });
}));

router.post('/training/personal/:id/review', auth.authMiddleware, auth.requirePerm('trn:assign'), wrap((req, res) => {
  const p = one(db.get('SELECT * FROM trn_personal_plan WHERE id=? AND is_deleted=0', [req.params.id]), '个人规划不存在');
  const accept = req.body.accept !== false;
  const note = String(req.body.coach_note || '').trim();
  if (!accept && note.length < 2) throw new ApiError('打回时请填写调整意见', 40099);
  const data = { status: accept ? 'approved' : 'rejected', coach_note: note || null, coach_member_id: req.user.memberId || null, reviewed_at: now() };
  db.update('trn_personal_plan', p.id, data, req.user);
  notify.push({ memberIds: [p.member_id], title: accept ? '个人训练规划已确认' : '个人训练规划需调整', content: `${p.week_start} 那周：${accept ? '目标通过，按此执行' : '请调整后重新提交'}${note ? `（${note}）` : ''}`, msgType: 'system', bizRef: p.id, sender: req.user.name });
  audit.log(req.user, 'REVIEW', 'personalPlans', p.id, { before: { status: p.status }, after: data, summary: accept ? '确认个人规划' : '打回个人规划' }, req);
  return ok(res, { id: p.id, ...data });
}));

/** 版本留痕：历史快照 + 审计流水 */
router.get('/training/personal/:id/history', auth.authMiddleware, wrap((req, res) => {
  const p = one(db.get('SELECT * FROM trn_personal_plan WHERE id=? AND is_deleted=0', [req.params.id]), '个人规划不存在');
  if (Number(p.member_id) !== Number(req.user.memberId || -1) && !auth.roleCan(req.user.role, 'trn:read')) throw new ApiError('无权查看该记录', 40092);
  const snaps = [];
  let cur = p;
  for (let i = 0; i < 20 && cur; i += 1) {
    snaps.push({ revision: cur.revision, target_count: cur.target_count, hour_count: cur.hour_count, goal: cur.goal, status: cur.status, at: cur.updated_at || cur.created_at, by: cur.updated_by || cur.created_by });
    cur = cur.prev_snapshot ? { ...JSON.parse(cur.prev_snapshot), prev_snapshot: null } : null;
  }
  const logs = db.all('SELECT action, summary, created_by, created_at FROM sys_audit WHERE resource=? AND resource_id=? ORDER BY id DESC LIMIT 30', ['personalPlans', p.id]);
  return ok(res, { id: p.id, versions: snaps, logs: logs.map((l) => ({ ...l, operatorName: l.created_by })) });
}));

/** 教练端看板：本周规划提交率 / 达成率 / 未提交名单 */
router.get('/training/personal/board', auth.authMiddleware, auth.requirePerm('trn:read'), wrap((req, res) => {
  const ws = req.query.weekStart || today();
  const members = db.all("SELECT id,name,code,tier,dept_id FROM mem_member WHERE is_deleted=0 AND member_status IN ('active','probation')");
  const plans = db.all('SELECT * FROM trn_personal_plan WHERE is_deleted=0 AND week_start=?', [ws]);
  const map = new Map(plans.map((p) => [Number(p.member_id), p]));
  const rows = members.map((m) => {
    const p = map.get(m.id);
    const ach = p ? achievement(m.id, ws) : null;
    return { member_id: m.id, name: m.name, code: m.code, tier: m.tier || 'rookie', tierLabel: dict.dictLabel('member_tier', m.tier || 'rookie'),
      hasPlan: !!p, status: p ? p.status : 'none', statusLabel: p ? dict.dictLabel('personal_plan_status', p.status) : '未制定',
      target_count: p ? p.target_count : 0, acceptedCount: ach ? ach.acceptedCount : 0, hours: ach ? ach.hours : 0,
      reachRate: p && p.target_count && ach ? Number((ach.acceptedCount / p.target_count * 100).toFixed(1)) : null };
  });
  const submitted = rows.filter((r) => r.hasPlan);
  const rated = rows.filter((r) => r.reachRate !== null);
  return ok(res, {
    weekStart: ws, memberCount: members.length, submittedCount: submitted.length,
    submitRate: members.length ? Number((submitted.length / members.length * 100).toFixed(1)) : 0,
    approvedCount: rows.filter((r) => r.status === 'approved').length,
    pendingReview: rows.filter((r) => r.status === 'submitted').length,
    avgReach: rated.length ? Number((rated.reduce((a, b) => a + b.reachRate, 0) / rated.length).toFixed(1)) : 0,
    under40: rows.filter((r) => r.reachRate !== null && r.reachRate < 40).length,
    noPlan: rows.filter((r) => !r.hasPlan).slice(0, 30), rows,
  });
}));

module.exports = router;
