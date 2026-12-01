/**
 * W5+ 训练域增强 A（来源：学习通主题讨论 3「训练管理子系统」49 条回复）
 *   功能① 训练阶段管理（计划 → 阶段 → 任务三层，阶段结束自动汇总）  38/49 楼
 *   功能⑤ 任务模板复用 + 定时下发（减少重复建任务）                 10/49 楼
 *   功能⑦ 训练梯队维度（主力/二队/梯队/新秀，可按梯队定向下发与统计） 8/49 楼
 */
const express = require('express');
const db = require('../core/db');
const { ok, wrap, required, one, ApiError } = require('../core/http');
const auth = require('../core/auth');
const audit = require('../core/audit');
const dict = require('../core/dict');
const notify = require('../core/notify');
const { currentTerm } = require('./organization');

const router = express.Router();
const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const J = (v, dft) => { try { return v ? JSON.parse(v) : (dft || []); } catch (_) { return dft || []; } };

/* ============================================================ 功能① 训练阶段 */

/** 阶段完成度：以阶段下任务的 assignment 汇总（复用训练任务的进度口径） */
function stageStat(stageId) {
  const tasks = db.all('SELECT id FROM trn_task WHERE stage_id=? AND is_deleted=0', [stageId]);
  const ids = tasks.map((t) => t.id);
  if (!ids.length) return { taskCount: 0, assignTotal: 0, assignDone: 0, overdue: 0, doneRate: 0, lagards: [] };
  const q = ids.join(',');
  const assignTotal = Number(db.value(`SELECT COUNT(*) AS c FROM trn_assignment WHERE task_id IN (${q})`) || 0);
  const assignDone = Number(db.value(`SELECT COUNT(*) AS c FROM trn_assignment WHERE task_id IN (${q}) AND status='done'`) || 0);
  const overdue = Number(db.value(`SELECT COUNT(*) AS c FROM trn_assignment a JOIN trn_task t ON t.id=a.task_id
      WHERE a.task_id IN (${q}) AND a.status!='done' AND t.deadline < date('now')`) || 0);
  const lagards = db.all(`SELECT m.id, m.name, m.code,
        COUNT(*) AS total,
        SUM(CASE WHEN a.status='done' THEN 1 ELSE 0 END) AS done,
        SUM(CASE WHEN a.status!='done' AND t.deadline < date('now') THEN 1 ELSE 0 END) AS overdue
      FROM trn_assignment a JOIN trn_task t ON t.id=a.task_id JOIN mem_member m ON m.id=a.member_id
      WHERE a.task_id IN (${q}) GROUP BY m.id
      HAVING done < total ORDER BY (total-done) DESC, overdue DESC LIMIT 50`);
  lagards.forEach((r) => { r.rate = r.total ? Number((r.done / r.total * 100).toFixed(1)) : 0; });
  return { taskCount: ids.length, assignTotal, assignDone, overdue, doneRate: assignTotal ? Number((assignDone / assignTotal * 100).toFixed(1)) : 0, lagards };
}

function decorateStage(s) {
  const plan = s.plan_id ? db.get('SELECT id,name,code FROM trn_plan WHERE id=?', [s.plan_id]) : null;
  return {
    ...s,
    stageTypeLabel: dict.dictLabel('stage_type', s.stage_type),
    statusLabel: dict.dictLabel('stage_status', s.status),
    plan: plan || null,
    isEnded: !!(s.end_date && s.end_date < new Date().toISOString().slice(0, 10)),
    memberCount: Number(db.value(`SELECT COUNT(DISTINCT member_id) AS c FROM trn_assignment WHERE task_id IN
        (SELECT id FROM trn_task WHERE stage_id=? AND is_deleted=0)`, [s.id]) || 0),
    reviewCount: Number(db.value('SELECT COUNT(*) AS c FROM trn_review WHERE stage_id=? AND is_deleted=0', [s.id]) || 0),
  };
}

router.get('/training/stages', auth.authMiddleware, auth.requirePerm('trn:read'), wrap((req, res) => {
  const where = []; const params = [];
  if (req.query.planId) { where.push('plan_id=?'); params.push(req.query.planId); }
  if (req.query.status) { where.push('status=?'); params.push(req.query.status); }
  if (req.query.stageType) { where.push('stage_type=?'); params.push(req.query.stageType); }
  const result = db.page('trn_stage', { where, params, order: 'sort ASC, start_date ASC, id ASC', query: req.query, keyword: req.query.keyword, keywordCols: ['name', 'code', 'goal'] });
  result.list = result.list.map((s) => ({ ...decorateStage(s), stat: stageStat(s.id) }));
  return ok(res, result);
}));

router.get('/training/stages/:id', auth.authMiddleware, auth.requirePerm('trn:read'), wrap((req, res) => {
  const s = one(db.get('SELECT * FROM trn_stage WHERE id=? AND is_deleted=0', [req.params.id]), '训练阶段不存在');
  return ok(res, { ...decorateStage(s), stat: stageStat(s.id), tasks: db.all('SELECT id,code,title,task_type,deadline,status FROM trn_task WHERE stage_id=? AND is_deleted=0 ORDER BY deadline', [s.id]) });
}));

router.post('/training/stages', auth.authMiddleware, auth.requirePerm('trn:create'), wrap((req, res) => {
  required(req.body, ['plan_id', 'name']);
  const plan = one(db.get('SELECT * FROM trn_plan WHERE id=? AND is_deleted=0', [req.body.plan_id]), '训练计划不存在');
  dict.validate('stage_type', req.body.stage_type || 'basic');
  if (req.body.start_date && req.body.end_date && req.body.start_date > req.body.end_date) throw new ApiError('阶段起止日期颠倒', 40099);
  if (req.body.prev_stage_id) {
    const prev = one(db.get('SELECT * FROM trn_stage WHERE id=? AND is_deleted=0', [req.body.prev_stage_id]), '前置阶段不存在');
    if (Number(prev.plan_id) !== Number(plan.id)) throw new ApiError('前置阶段必须属于同一个训练计划', 40056);
  }
  const data = {
    plan_id: plan.id, name: req.body.name, code: db.nextCode('trn_stage', 'code', 'TS', 4),
    stage_type: req.body.stage_type || 'basic', start_date: req.body.start_date || plan.start_date || null,
    end_date: req.body.end_date || null, goal: req.body.goal || null, require_note: req.body.require_note || null,
    target_count: Number(req.body.target_count || 0), prev_stage_id: req.body.prev_stage_id || null,
    status: req.body.status || 'active', sort: Number(req.body.sort || 0),
  };
  const id = db.insert('trn_stage', data, req.user);
  audit.log(req.user, 'CREATE', 'trainingStages', id, { after: data, summary: `新建阶段「${data.name}」` }, req);
  return ok(res, { id, code: data.code });
}));

router.patch('/training/stages/:id', auth.authMiddleware, auth.requirePerm('trn:update'), wrap((req, res) => {
  const s = one(db.get('SELECT * FROM trn_stage WHERE id=? AND is_deleted=0', [req.params.id]), '训练阶段不存在');
  const data = {};
  ['name', 'stage_type', 'start_date', 'end_date', 'goal', 'require_note', 'target_count', 'prev_stage_id', 'sort'].forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  if (req.body.status) { dict.validate('stage_status', req.body.status); data.status = req.body.status; }
  if (data.prev_stage_id && Number(data.prev_stage_id) === Number(s.id)) throw new ApiError('前置阶段不能是自己', 40050);
  if (data.start_date && data.end_date && data.start_date > data.end_date) throw new ApiError('阶段起止日期颠倒', 40099);
  db.update('trn_stage', s.id, data, req.user);
  audit.log(req.user, 'UPDATE', 'trainingStages', s.id, { before: s, after: data }, req);
  return ok(res, { id: s.id });
}));

router.delete('/training/stages/:id', auth.authMiddleware, auth.requirePerm('trn:update'), wrap((req, res) => {
  const s = one(db.get('SELECT * FROM trn_stage WHERE id=? AND is_deleted=0', [req.params.id]), '训练阶段不存在');
  const used = Number(db.value('SELECT COUNT(*) AS c FROM trn_task WHERE stage_id=? AND is_deleted=0', [s.id]) || 0);
  if (used) throw new ApiError(`该阶段下还有 ${used} 个训练任务，请先转移或删除任务`, 40097);
  db.softDelete('trn_stage', s.id, req.user);
  audit.log(req.user, 'DELETE', 'trainingStages', s.id, { before: s }, req);
  return ok(res, { id: s.id });
}));

/** 阶段结束汇总（38 楼「阶段结束自动出小结」）：产出小结 + 可选自动归档 + 通知教练 */
router.post('/training/stages/:id/summary', auth.authMiddleware, auth.requirePerm('trn:assign'), wrap((req, res) => {
  const s = one(db.get('SELECT * FROM trn_stage WHERE id=? AND is_deleted=0', [req.params.id]), '训练阶段不存在');
  const stat = stageStat(s.id);
  const solved = Number(db.value(`SELECT COALESCE(SUM(ti.required),0) AS c FROM trn_task_item ti JOIN trn_task t ON t.id=ti.task_id
      WHERE t.stage_id=? AND ti.is_deleted=0`, [s.id]) || 0);
  const reviews = Number(db.value("SELECT COUNT(*) AS c FROM trn_review WHERE stage_id=? AND status='reviewed'", [s.id]) || 0);
  const summary = {
    stageId: s.id, name: s.name, plan: (db.value('SELECT name FROM trn_plan WHERE id=?', [s.plan_id]) || ''),
    period: `${s.start_date || '—'} ~ ${s.end_date || '进行中'}`,
    taskCount: stat.taskCount, memberCount: decorateStage(s).memberCount,
    doneRate: stat.doneRate, overdue: stat.overdue, plannedItems: solved,
    reviewCount: reviews, lagardCount: stat.lagards.length,
    conclusion: stat.doneRate >= 90 ? '按期达标，可进入下一阶段' : stat.doneRate >= 70 ? '基本达标，落后同学需补练' : '整体滞后，建议延长或加练',
    lagards: stat.lagards.slice(0, 20), generatedAt: now(),
  };
  if (req.body.archive) db.update('trn_stage', s.id, { status: 'archived' }, req.user);
  if (req.body.notify !== false) {
    const coaches = db.all("SELECT member_id FROM sys_user WHERE is_deleted=0 AND role_code IN ('coach','president') AND member_id IS NOT NULL").map((r) => r.member_id);
    notify.push({ memberIds: coaches, title: `阶段小结：${s.name}`, content: `任务 ${summary.taskCount} 个，完成率 ${summary.doneRate}%，逾期 ${summary.overdue} 人次，滞后 ${summary.lagardCount} 人。${summary.conclusion}`, msgType: 'system', bizRef: s.id, sender: req.user.name });
  }
  audit.log(req.user, 'STAGE_SUMMARY', 'trainingStages', s.id, { after: summary, summary: `生成「${s.name}」阶段小结` }, req);
  return ok(res, summary);
}));

/* ==================================== 功能⑤ 任务模板复用 + 定时下发 */

router.get('/training/task-templates', auth.authMiddleware, auth.requirePerm('trn:read'), wrap((req, res) => {
  const where = []; const params = [];
  if (req.query.taskType) { where.push('task_type=?'); params.push(req.query.taskType); }
  const result = db.page('trn_task_template', { where, params, order: 'use_count DESC, id DESC', query: req.query, keyword: req.query.keyword, keywordCols: ['name', 'description'] });
  result.list = result.list.map((t) => ({ ...t, taskTypeLabel: dict.dictLabel('task_type', t.task_type), tierLabel: t.tier ? dict.dictLabel('member_tier', t.tier) : '不限', itemCount: J(t.items).length, items: J(t.items) }));
  return ok(res, result);
}));

/** 新建模板：可直接给 problemIds，也可从既有任务沉淀（task_id） */
router.post('/training/task-templates', auth.authMiddleware, auth.requirePerm('trn:create'), wrap((req, res) => {
  required(req.body, ['name']);
  dict.validate('task_type', req.body.task_type || 'daily');
  let items = [];
  if (req.body.task_id) {
    const t = one(db.get('SELECT * FROM trn_task WHERE id=? AND is_deleted=0', [req.body.task_id]), '源任务不存在');
    items = db.all('SELECT problem_id, knowledge_id, required, sort FROM trn_task_item WHERE task_id=? AND is_deleted=0 ORDER BY sort', [t.id]);
    if (!req.body.task_type) req.body.task_type = t.task_type;
  } else {
    items = (req.body.problemIds || []).map((pid, i) => ({ problem_id: pid, knowledge_id: req.body.knowledge_id || null, required: 1, sort: i }));
  }
  if (!items.length) throw new ApiError('模板至少需要一道题（可从已有任务沉淀，或直接选题）', 40059);
  const data = {
    name: req.body.name, code: db.nextCode('trn_task_template', 'code', 'TM', 4),
    task_type: req.body.task_type || 'daily', duration_days: Number(req.body.duration_days || 7),
    description: req.body.description || null, items: JSON.stringify(items),
    scope_dept_id: req.body.scope_dept_id || null, tier: req.body.tier || null, use_count: 0,
  };
  const id = db.insert('trn_task_template', data, req.user);
  audit.log(req.user, 'CREATE', 'taskTemplates', id, { after: { ...data, items: undefined, itemCount: items.length }, summary: `新建任务模板「${data.name}」（${items.length} 题）` }, req);
  return ok(res, { id, code: data.code, itemCount: items.length });
}));

router.patch('/training/task-templates/:id', auth.authMiddleware, auth.requirePerm('trn:update'), wrap((req, res) => {
  const t = one(db.get('SELECT * FROM trn_task_template WHERE id=? AND is_deleted=0', [req.params.id]), '模板不存在');
  const data = {};
  ['name', 'task_type', 'duration_days', 'description', 'scope_dept_id', 'tier'].forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  if (req.body.problemIds) data.items = JSON.stringify(req.body.problemIds.map((pid, i) => ({ problem_id: pid, required: 1, sort: i })));
  db.update('trn_task_template', t.id, data, req.user);
  audit.log(req.user, 'UPDATE', 'taskTemplates', t.id, { before: t, after: data }, req);
  return ok(res, { id: t.id });
}));

router.delete('/training/task-templates/:id', auth.authMiddleware, auth.requirePerm('trn:update'), wrap((req, res) => {
  const t = one(db.get('SELECT * FROM trn_task_template WHERE id=? AND is_deleted=0', [req.params.id]), '模板不存在');
  db.softDelete('trn_task_template', t.id, req.user);
  audit.log(req.user, 'DELETE', 'taskTemplates', t.id, { before: t }, req);
  return ok(res, { id: t.id });
}));

/** 模板复用：一键生成任务（可指定 plan/stage/deadline/publish_at） */
router.post('/training/task-templates/:id/apply', auth.authMiddleware, auth.requirePerm('trn:create'), wrap((req, res) => {
  const t = one(db.get('SELECT * FROM trn_task_template WHERE id=? AND is_deleted=0', [req.params.id]), '模板不存在');
  const items = J(t.items);
  if (!items.length) throw new ApiError('模板条目已失效，请重新编辑', 40059);
  const today = new Date().toISOString().slice(0, 10);
  const start = req.body.start_at || today;
  const deadline = req.body.deadline || new Date(new Date(start).getTime() + Math.max(1, Number(t.duration_days || 7)) * 86400000).toISOString().slice(0, 10);
  const publishAt = req.body.publish_at || null;
  if (publishAt && publishAt > `${deadline} 23:59:59`) throw new ApiError('定时下发时间不能晚于任务截止日', 40099);
  const data = {
    code: db.nextCode('trn_task', 'code', 'TT', 5), plan_id: req.body.plan_id || null, camp_id: req.body.camp_id || null,
    stage_id: req.body.stage_id || null, team_id: req.body.team_id || null, tier: req.body.tier || t.tier || null,
    template_id: t.id, title: req.body.title || `${t.name}（${start.slice(5, 10)}）`, task_type: t.task_type,
    start_at: start, deadline, required: req.body.required === false ? 0 : 1,
    scope_dept_id: req.body.scope_dept_id || t.scope_dept_id || null,
    weight: Number(req.body.weight || 1), publish_at: publishAt,
    status: publishAt ? 'scheduled' : 'published',
  };
  const id = db.tx(() => {
    const tid = db.insert('trn_task', data, req.user);
    items.forEach((it, i) => db.insert('trn_task_item', { task_id: tid, problem_id: it.problem_id, knowledge_id: it.knowledge_id || null, required: it.required === 0 ? 0 : 1, sort: i }, req.user));
    db.update('trn_task_template', t.id, { use_count: Number(t.use_count || 0) + 1 }, req.user);
    return tid;
  });
  audit.log(req.user, 'FROM_TEMPLATE', 'trainingTasks', id, { after: { template: t.name, title: data.title, items: items.length, publish_at: publishAt }, summary: `用模板「${t.name}」生成任务` }, req);
  return ok(res, { id, code: data.code, itemCount: items.length, status: data.status, publish_at: publishAt, deadline });
}));

/** 定时下发：设定 / 取消某任务的自动下发时间 */
router.patch('/training/tasks/:id/schedule', auth.authMiddleware, auth.requirePerm('trn:assign'), wrap((req, res) => {
  const t = one(db.get('SELECT * FROM trn_task WHERE id=? AND is_deleted=0', [req.params.id]), '任务不存在');
  const publishAt = req.body.publish_at || null;
  if (publishAt && t.deadline && publishAt > `${t.deadline} 23:59:59`) throw new ApiError('定时下发时间不能晚于任务截止日', 40099);
  const data = { publish_at: publishAt, status: publishAt ? 'scheduled' : (t.status === 'scheduled' ? 'published' : t.status) };
  db.update('trn_task', t.id, data, req.user);
  audit.log(req.user, 'SCHEDULE', 'trainingTasks', t.id, { before: { publish_at: t.publish_at }, after: data, summary: publishAt ? `定时下发 ${publishAt}` : '取消定时下发' }, req);
  return ok(res, { id: t.id, ...data });
}));

/** 扫描到点任务并下发：给定时任务建 assignment + 推通知（前端定时器/教练手动触发均可） */
router.post('/training/tasks/publish-due', auth.authMiddleware, auth.requirePerm('trn:assign'), wrap((req, res) => {
  const due = db.all("SELECT * FROM trn_task WHERE is_deleted=0 AND status='scheduled' AND publish_at IS NOT NULL AND publish_at <= ?", [now()]);
  const out = [];
  for (const t of due) {
    let ids = db.all("SELECT id FROM mem_member WHERE is_deleted=0 AND member_status IN ('active','probation')");
    if (t.scope_dept_id) ids = ids.filter((r) => Number(db.value('SELECT dept_id FROM mem_member WHERE id=?', [r.id])) === Number(t.scope_dept_id));
    if (t.tier) ids = ids.filter((r) => (db.value('SELECT tier FROM mem_member WHERE id=?', [r.id]) || 'rookie') === t.tier);
    if (t.team_id) ids = db.all('SELECT member_id AS id FROM team_member WHERE team_id=? AND is_deleted=0 AND status=?', [t.team_id, 'active']);
    const memberIds = ids.map((r) => r.id);
    const created = db.tx(() => {
      let n = 0;
      for (const mid of memberIds) {
        if (db.get('SELECT id FROM trn_assignment WHERE task_id=? AND member_id=?', [t.id, mid])) continue;
        db.insert('trn_assignment', { task_id: t.id, member_id: mid, status: 'pending' }, req.user);
        n += 1;
      }
      db.update('trn_task', t.id, { status: 'assigned' }, req.user);
      return n;
    });
    notify.push({ memberIds, title: `训练任务下发：${t.title}`, content: `定时下发已生效，截止 ${t.deadline}，请按时完成。`, msgType: 'task', bizRef: t.id, sender: req.user.name });
    out.push({ id: t.id, title: t.title, created, touched: memberIds.length });
  }
  if (out.length) audit.log(req.user, 'PUBLISH_DUE', 'trainingTasks', null, { after: { count: out.length }, summary: `定时下发 ${out.length} 个任务` }, req);
  return ok(res, { published: out.length, tasks: out });
}));

/* ============================================ 功能⑦ 训练梯队维度 */

router.get('/training/tiers', auth.authMiddleware, auth.requirePerm('trn:read'), wrap((req, res) => {
  const rows = dict.dictOptions('member_tier').map((d) => {
    const m = db.all("SELECT id FROM mem_member WHERE is_deleted=0 AND tier=?", [d.code]).map((r) => r.id);
    if (!m.length) return { tier: d.code, tierLabel: d.label, memberCount: 0, taskTotal: 0, taskDone: 0, doneRate: 0, avgSolved: 0, checkinDays: 0 };
    const q = m.join(',');
    const taskTotal = Number(db.value(`SELECT COUNT(*) AS c FROM trn_assignment WHERE member_id IN (${q})`) || 0);
    const taskDone = Number(db.value(`SELECT COUNT(*) AS c FROM trn_assignment WHERE member_id IN (${q}) AND status='done'`) || 0);
    const avgSolved = Number(db.value(`SELECT ROUND(AVG(solved),1) AS a FROM (SELECT member_id, SUM(solved_count) AS solved FROM trn_score WHERE member_id IN (${q}) GROUP BY member_id)`) || 0);
    const checkinDays = Number(db.value(`SELECT COUNT(DISTINCT checkin_date) AS c FROM trn_checkin WHERE member_id IN (${q}) AND status IN ('present','late')`) || 0);
    return { tier: d.code, tierLabel: d.label, memberCount: m.length, taskTotal, taskDone, doneRate: taskTotal ? Number((taskDone / taskTotal * 100).toFixed(1)) : 0, avgSolved, checkinDays };
  });
  return ok(res, { list: rows, total: rows.reduce((a, b) => a + b.memberCount, 0) });
}));

router.patch('/training/tiers/:memberId', auth.authMiddleware, auth.requirePerm('trn:update'), wrap((req, res) => {
  required(req.body, ['tier']);
  dict.validate('member_tier', req.body.tier);
  const m = one(db.get('SELECT * FROM mem_member WHERE id=? AND is_deleted=0', [req.params.memberId]), '会员不存在');
  db.update('mem_member', m.id, { tier: req.body.tier }, req.user);
  audit.log(req.user, 'TIER', 'members', m.id, { before: { tier: m.tier }, after: { tier: req.body.tier }, summary: `${m.name} 梯队调整为 ${dict.dictLabel('member_tier', req.body.tier)}` }, req);
  return ok(res, { id: m.id, tier: req.body.tier });
}));

router.post('/training/tiers/batch', auth.authMiddleware, auth.requirePerm('trn:update'), wrap((req, res) => {
  required(req.body, ['member_ids', 'tier']);
  dict.validate('member_tier', req.body.tier);
  const ids = (req.body.member_ids || []).map(Number).filter(Boolean);
  if (!ids.length) throw new ApiError('请先勾选会员', 40092);
  let moved = 0;
  db.tx(() => ids.forEach((id) => {
    const m = db.get('SELECT id,name,tier FROM mem_member WHERE id=? AND is_deleted=0', [id]);
    if (!m || m.tier === req.body.tier) return;
    db.update('mem_member', id, { tier: req.body.tier }, req.user);
    audit.log(req.user, 'TIER', 'members', id, { before: { tier: m.tier }, after: { tier: req.body.tier }, summary: `${m.name} 梯队调整为 ${dict.dictLabel('member_tier', req.body.tier)}` }, req);
    moved += 1;
  }));
  return ok(res, { moved, tier: req.body.tier, tierLabel: dict.dictLabel('member_tier', req.body.tier) });
}));

/** 按梯队/部门给任务补下发（与 training.js 的 assign 口径一致，只补人不动已下发的人） */
router.post('/training/tasks/:id/assign-scope', auth.authMiddleware, auth.requirePerm('trn:assign'), wrap((req, res) => {
  const t = one(db.get('SELECT * FROM trn_task WHERE id=? AND is_deleted=0', [req.params.id]), '任务不存在');
  const target = { term: [], dept_id: req.body.dept_id || t.scope_dept_id || null, tier: req.body.tier || t.tier || null, team_id: req.body.team_id || t.team_id || null };
  let rows = db.all("SELECT id,dept_id,tier FROM mem_member WHERE is_deleted=0 AND member_status IN ('active','probation')");
  if (target.dept_id) rows = rows.filter((r) => Number(r.dept_id) === Number(target.dept_id));
  if (target.tier) rows = rows.filter((r) => (r.tier || 'rookie') === target.tier);
  if (target.team_id) { const set = new Set(db.all('SELECT member_id FROM team_member WHERE team_id=? AND is_deleted=0', [target.team_id]).map((r) => r.member_id)); rows = rows.filter((r) => set.has(r.id)); }
  const ids = rows.map((r) => r.id);
  if (!ids.length) throw new ApiError('按所选范围（部门/梯队/队伍）找不到会员', 40092);
  const created = db.tx(() => {
    let n = 0;
    for (const mid of ids) {
      if (db.get('SELECT id FROM trn_assignment WHERE task_id=? AND member_id=?', [t.id, mid])) continue;
      db.insert('trn_assignment', { task_id: t.id, member_id: mid, status: 'pending' }, req.user);
      n += 1;
    }
    db.update('trn_task', t.id, { status: 'assigned' }, req.user);
    return n;
  });
  notify.push({ memberIds: ids, title: `训练任务下发：${t.title}`, content: `截止 ${t.deadline}，补充下发，请按时完成。`, msgType: 'task', bizRef: t.id, sender: req.user.name });
  audit.log(req.user, 'ASSIGN_SCOPE', 'trainingTasks', t.id, { after: { created, touched: ids.length }, summary: `按范围补下发 ${created} 人` }, req);
  return ok(res, { created, touched: ids.length, scope: target });
}));

module.exports = router;
module.exports.helpers = { stageStat, decorateStage };
