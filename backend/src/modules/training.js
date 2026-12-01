/**
 * W5 训练域：整体训练计划、训练任务（每日题单/周赛/月测/模拟赛）、下发、打卡、
 * 成绩导入（CSV / 平台）、完成率排行。集训域会复用这里的 plan/task。
 */
const express = require('express');
const db = require('../core/db');
const { ok, wrap, required, one, csv, ApiError } = require('../core/http');
const auth = require('../core/auth');
const audit = require('../core/audit');
const dict = require('../core/dict');
const notify = require('../core/notify');
const { currentTerm } = require('./organization');

const router = express.Router();

/* -------------------------------------------------------------- 训练计划 */

router.get('/training/plans', auth.authMiddleware, auth.requirePerm('trn:read'), wrap((req, res) => {
  const where = []; const params = [];
  if (req.query.planType) { where.push('plan_type=?'); params.push(req.query.planType); }
  if (req.query.status) { where.push('status=?'); params.push(req.query.status); }
  if (req.query.termCode) { where.push('term_code=?'); params.push(req.query.termCode); }
  const result = db.page('trn_plan', { where, params, order: 'start_date DESC, id DESC', query: req.query, keyword: req.query.keyword, keywordCols: ['name', 'code'] });
  result.list = result.list.map((p) => ({
    ...p,
    planTypeLabel: dict.dictLabel('plan_type', p.plan_type),
    owner: db.get('SELECT id,name FROM mem_member WHERE id=?', [p.owner_member_id]),
    taskCount: Number(db.value('SELECT COUNT(*) AS c FROM trn_task WHERE plan_id=? AND is_deleted=0', [p.id]) || 0),
    doneRate: (() => {
      const t = Number(db.value('SELECT COUNT(*) AS c FROM trn_assignment WHERE task_id IN (SELECT id FROM trn_task WHERE plan_id=?)', [p.id]) || 0);
      const d = Number(db.value("SELECT COUNT(*) AS c FROM trn_assignment WHERE status='done' AND task_id IN (SELECT id FROM trn_task WHERE plan_id=?)", [p.id]) || 0);
      return t ? Number((d / t * 100).toFixed(1)) : 0;
    })(),
  }));
  return ok(res, result);
}));

router.post('/training/plans', auth.authMiddleware, auth.requirePerm('trn:create'), wrap((req, res) => {
  required(req.body, ['name']);
  const data = {
    code: db.nextCode('trn_plan', 'code', 'TP', 4), name: req.body.name,
    plan_type: req.body.plan_type || 'term', term_code: req.body.term_code || currentTerm(),
    owner_member_id: req.body.owner_member_id || null, start_date: req.body.start_date || null,
    end_date: req.body.end_date || null, goal: req.body.goal || null,
    target_count: Number(req.body.target_count || 0), status: req.body.status || 'draft', remark: req.body.remark || null,
  };
  const id = db.insert('trn_plan', data, req.user);
  audit.log(req.user, 'CREATE', 'trainingPlans', id, { after: data }, req);
  return ok(res, { id, code: data.code });
}));

router.patch('/training/plans/:id', auth.authMiddleware, auth.requirePerm('trn:update'), wrap((req, res) => {
  const p = one(db.get('SELECT * FROM trn_plan WHERE id=? AND is_deleted=0', [req.params.id]));
  const data = {};
  ['name', 'plan_type', 'term_code', 'owner_member_id', 'start_date', 'end_date', 'goal', 'target_count', 'remark'].forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  if (req.body.status) { data.status = req.body.status; }
  db.update('trn_plan', p.id, data, req.user);
  audit.log(req.user, 'UPDATE', 'trainingPlans', p.id, { after: data }, req);
  return ok(res, { id: p.id });
}));

/* ---------------------------------------------------------------- 训练任务 */

router.get('/training/tasks', auth.authMiddleware, auth.requirePerm('trn:read'), wrap((req, res) => {
  const where = []; const params = [];
  if (req.query.planId) { where.push('plan_id=?'); params.push(req.query.planId); }
  if (req.query.campId) { where.push('camp_id=?'); params.push(req.query.campId); }
  if (req.query.taskType) { where.push('task_type=?'); params.push(req.query.taskType); }
  if (req.query.stageId) { where.push('stage_id=?'); params.push(req.query.stageId); }
  if (req.query.teamId) { where.push('team_id=?'); params.push(req.query.teamId); }
  if (req.query.tier) { where.push('tier=?'); params.push(req.query.tier); }
  if (req.query.status) { where.push('status=?'); params.push(req.query.status); }
  const result = db.page('trn_task', { where, params, order: 'deadline DESC, id DESC', query: req.query, keyword: req.query.keyword, keywordCols: ['title', 'code'] });
  result.list = result.list.map((t) => ({
    ...t,
    taskTypeLabel: dict.dictLabel('task_type', t.task_type),
    items: db.all('SELECT ti.*, p.title, p.difficulty FROM trn_task_item ti LEFT JOIN qb_problem p ON p.id=ti.problem_id WHERE ti.task_id=? AND ti.is_deleted=0 ORDER BY ti.sort', [t.id]),
    stageName: t.stage_id ? db.value('SELECT name FROM trn_stage WHERE id=?', [t.stage_id]) : null,
    tierLabel: t.tier ? dict.dictLabel('member_tier', t.tier) : '全体',
    teamName: t.team_id ? db.value('SELECT name FROM team_team WHERE id=?', [t.team_id]) : null,
    planName: t.plan_id ? db.value('SELECT name FROM trn_plan WHERE id=?', [t.plan_id]) : null,
    templateName: t.template_id ? db.value('SELECT name FROM trn_task_template WHERE id=?', [t.template_id]) : null,
    itemCount: Number(db.value('SELECT COUNT(*) AS c FROM trn_task_item WHERE task_id=? AND is_deleted=0', [t.id]) || 0),
    stats: (() => {
      const total = Number(db.value('SELECT COUNT(*) AS c FROM trn_assignment WHERE task_id=?', [t.id]) || 0);
      const done = Number(db.value("SELECT COUNT(*) AS c FROM trn_assignment WHERE task_id=? AND status='done'", [t.id]) || 0);
      const overdue = Number(db.value("SELECT COUNT(*) AS c FROM trn_assignment a JOIN trn_task t ON t.id=a.task_id WHERE a.task_id=? AND a.status!='done' AND t.deadline < date('now')", [t.id]) || 0);
      return { total, done, overdue, rate: total ? Number((done / total * 100).toFixed(1)) : 0 };
    })(),
  }));
  return ok(res, result);
}));

router.post('/training/tasks', auth.authMiddleware, auth.requirePerm('trn:create'), wrap((req, res) => {
  required(req.body, ['title', 'deadline']);
  dict.validate('task_type', req.body.task_type || 'daily');
  if (req.body.stage_id) {
    const st = one(db.get('SELECT * FROM trn_stage WHERE id=? AND is_deleted=0', [req.body.stage_id]), '训练阶段不存在');
    if (req.body.plan_id && Number(st.plan_id) !== Number(req.body.plan_id)) throw new ApiError('所选阶段不属于该训练计划', 40056);
    if (req.body.deadline > st.end_date && st.end_date) throw new ApiError(`任务截止日超出所属阶段结束日（${st.end_date}）`, 40099);
    if (!req.body.plan_id) req.body.plan_id = st.plan_id;
  }
  if (req.body.tier) dict.validate('member_tier', req.body.tier);
  if (req.body.publish_at && req.body.publish_at > `${req.body.deadline} 23:59:59`) throw new ApiError('定时下发时间不能晚于任务截止日', 40099);
  const data = {
    code: db.nextCode('trn_task', 'code', 'TT', 5), plan_id: req.body.plan_id || null,
    camp_id: req.body.camp_id || null, stage_id: req.body.stage_id || null,
    team_id: req.body.team_id || null, tier: req.body.tier || null,
    template_id: req.body.template_id || null, publish_at: req.body.publish_at || null,
    weight: Number(req.body.weight || 1),
    title: req.body.title, task_type: req.body.task_type || 'daily',
    start_at: req.body.start_at || new Date().toISOString().slice(0, 10), deadline: req.body.deadline,
    required: req.body.required === false ? 0 : 1, scope_dept_id: req.body.scope_dept_id || null,
    status: req.body.publish_at ? 'scheduled' : 'published',
  };
  const id = db.tx(() => {
    const tid = db.insert('trn_task', data, req.user);
    (req.body.problemIds || []).forEach((pid, i) => db.insert('trn_task_item', { task_id: tid, problem_id: pid, knowledge_id: req.body.knowledge_id || null, required: 1, sort: i }, req.user));
    return tid;
  });
  audit.log(req.user, 'CREATE', 'trainingTasks', id, { after: data }, req);
  return ok(res, { id, code: data.code, itemCount: (req.body.problemIds || []).length, status: data.status });
}));

router.post('/training/tasks/:id/items', auth.authMiddleware, auth.requirePerm('trn:update'), wrap((req, res) => {
  const t = one(db.get('SELECT * FROM trn_task WHERE id=? AND is_deleted=0', [req.params.id]));
  const added = [];
  db.tx(() => (req.body.problemIds || []).forEach((pid, i) => {
    added.push(db.insert('trn_task_item', { task_id: t.id, problem_id: pid, required: req.body.required === false ? 0 : 1, sort: i }, req.user));
  }));
  return ok(res, { id: t.id, added: added.length });
}));

/** 下发任务：按 memberIds / deptId / tier / teamId / 全体正式会员（+观察会员）多种范围 */
router.post('/training/tasks/:id/assign', auth.authMiddleware, auth.requirePerm('trn:assign'), wrap((req, res) => {
  const t = one(db.get('SELECT * FROM trn_task WHERE id=? AND is_deleted=0', [req.params.id]));
  let ids = req.body.member_ids || [];
  if (!ids.length && req.body.team_id) ids = db.all("SELECT member_id AS id FROM team_member WHERE team_id=? AND is_deleted=0 AND status='active'", [req.body.team_id]).map((r) => r.id);
  if (!ids.length && (req.body.tier || t.tier)) {
    const tier = req.body.tier || t.tier;
    dict.validate('member_tier', tier);
    ids = db.all("SELECT id FROM mem_member WHERE is_deleted=0 AND member_status IN ('active','probation') AND IFNULL(tier,'rookie')=?", [tier]).map((r) => r.id);
  }
  if (!ids.length && req.body.dept_id) ids = db.all("SELECT id FROM mem_member WHERE dept_id=? AND is_deleted=0 AND member_status IN ('active','probation')", [req.body.dept_id]).map((r) => r.id);
  if (!ids.length) ids = db.all("SELECT id FROM mem_member WHERE is_deleted=0 AND member_status IN ('active','probation')").map((r) => r.id);
  if (!ids.length) throw new ApiError('按所选范围找不到可下发的会员', 40092);
  const out = db.tx(() => {
    let created = 0; let exists = 0;
    for (const mid of ids) {
      if (db.get('SELECT id FROM trn_assignment WHERE task_id=? AND member_id=?', [t.id, mid])) { exists += 1; continue; }
      db.insert('trn_assignment', { task_id: t.id, member_id: mid, status: 'pending' }, req.user);
      created += 1;
    }
    db.update('trn_task', t.id, { status: 'assigned' }, req.user);
    return { created, exists };
  });
  const touched = notify.push({ memberIds: ids, title: `新训练任务：${t.title}`, content: `截止 ${t.deadline}，共 ${db.value('SELECT COUNT(*) AS c FROM trn_task_item WHERE task_id=? AND is_deleted=0', [t.id]) || 0} 道题，请按时完成。`, msgType: 'task', bizRef: t.id, sender: req.user.name });
  audit.log(req.user, 'ASSIGN', 'trainingTasks', t.id, { after: { ...out, touched }, summary: `下发给 ${ids.length} 人` }, req);
  return ok(res, { ...out, touched });
}));

router.get('/training/tasks/:id/progress', auth.authMiddleware, wrap((req, res) => {
  const rows = db.all(`SELECT a.*, m.name, m.code, d.name AS dept, t.deadline FROM trn_assignment a
      JOIN mem_member m ON m.id=a.member_id LEFT JOIN org_dept d ON d.id=m.dept_id
      LEFT JOIN trn_task t ON t.id=a.task_id
      WHERE a.task_id=? ORDER BY a.status, m.id`, [req.params.id]);
  return ok(res, rows.map((r) => ({ ...r, isOverdue: r.status !== 'done' && r.deadline && r.deadline < new Date().toISOString().slice(0, 10) })));
}));

/** 我的任务（会员视角） */
router.get('/training/my/tasks', auth.authMiddleware, wrap((req, res) => {
  if (!req.user.memberId) return ok(res, { list: [], total: 0 });
  const result = db.page('trn_assignment', {
    where: ['member_id=?'], params: [req.user.memberId], order: 'id DESC', query: req.query,
  });
  result.list = result.list.map((a) => {
    const t = db.get('SELECT * FROM trn_task WHERE id=?', [a.task_id]) || {};
    const isOverdue = a.status !== 'done' && t.deadline && t.deadline < new Date().toISOString().slice(0, 10);
    return { ...a, deadline: t.deadline, isOverdue, title: t.title, task_type: t.task_type, taskTypeLabel: dict.dictLabel('task_type', t.task_type), required: t.required,
      weight: Number(t.weight || 1), stage_id: t.stage_id || null,
      stageName: t.stage_id ? (db.get('SELECT name FROM trn_stage WHERE id=? AND is_deleted=0', [t.stage_id]) || {}).name || null : null,
      problems: db.all('SELECT p.id,p.title,p.difficulty,p.judge_link FROM trn_task_item ti JOIN qb_problem p ON p.id=ti.problem_id WHERE ti.task_id=? AND ti.is_deleted=0', [a.task_id]) };
  });
  return ok(res, result);
}));

/** 提交完成情况：本人提交；有 trn:grade 权限者可代录（教练/部长登记成绩） */
router.post('/training/assignments/:id/submit', auth.authMiddleware, wrap((req, res) => {
  const proxy = auth.roleCan(req.user.role, 'trn:grade');
  const a = one(db.get('SELECT * FROM trn_assignment WHERE id=?', [req.params.id]), '任务分配不存在');
  if (!proxy && Number(a.member_id) !== Number(req.user.memberId || -1)) throw new ApiError('不能替他人提交完成情况', 40092);
  const data = { status: req.body.status || 'done', done_at: new Date().toISOString().slice(0, 19).replace('T', ' ') };
  if (req.body.submit_count !== undefined) data.submit_count = Number(req.body.submit_count);
  if (req.body.accepted_count !== undefined) data.accepted_count = Number(req.body.accepted_count);
  if (req.body.score !== undefined) data.score = Number(req.body.score);
  if (req.body.remark) data.remark = req.body.remark;
  db.update('trn_assignment', a.id, data, req.user);
  // 联动错题本：提交但未全对即收录错题（主题讨论 2 共识，25/47 楼）
  let wrongAdded = [];
  try {
    const wb = require('./wrongbook');
    const items = db.all('SELECT problem_id FROM trn_task_item WHERE task_id=? AND is_deleted=0 AND problem_id IS NOT NULL', [a.task_id]);
    let failed = (req.body.failed_problem_ids || []).map(Number).filter(Boolean);
    if (!failed.length && items.length === 1 && data.submit_count > (data.accepted_count || 0)) failed = [Number(items[0].problem_id)];
    wrongAdded = failed.map((pid) => wb.autoAdd(a.member_id, pid, req.user, { source: 'auto', note: `任务 #${a.task_id} 提交 ${data.submit_count} 次未通过` })).filter(Boolean);
  } catch (e) { /* 错题本联动失败不影响成绩登记 */ }
  return ok(res, { id: a.id, ...data, wrongAdded: wrongAdded.length, wrongIds: wrongAdded.map((x) => x.id) });
}));

/* ------------------------------------------------------------------ 打卡 */

router.post('/training/checkin', auth.authMiddleware, auth.requirePerm('trn:do'), wrap((req, res) => {
  required(req.body, ['member_id', 'checkin_date', 'status']);
  dict.validate('checkin_status', req.body.status);
  const today = new Date().toISOString().slice(0, 10);
  // 补卡规则（主题 3 第 20 楼）：非当日打卡须走补卡审批，教练/会长可代录
  if (!auth.roleCan(req.user.role, 'trn:assign') && req.body.checkin_date !== today && req.body.apply_status !== 'approved') {
    throw new ApiError('补打历史考勤请走「补卡申请」，由部长或教练审批', 40097);
  }
  const m = one(db.get('SELECT id,name FROM mem_member WHERE id=? AND is_deleted=0', [req.body.member_id]));
  const dup = db.get('SELECT * FROM trn_checkin WHERE member_id=? AND checkin_date=? AND checkin_type=?', [m.id, req.body.checkin_date, req.body.checkin_type || 'train']);
  const data = { plan_id: req.body.plan_id || null, task_id: req.body.task_id || null, member_id: m.id, member_name: m.name,
    checkin_date: req.body.checkin_date, checkin_type: req.body.checkin_type || 'train', status: req.body.status, remark: req.body.remark || null,
    duration_min: Math.max(0, Number(req.body.duration_min || 0)), solved_count: req.body.solved_count === undefined || req.body.solved_count === null || req.body.solved_count === '' ? null : Number(req.body.solved_count),
    problem_note: req.body.problem_note || null };
  if (dup) { db.update('trn_checkin', dup.id, data, req.user); return ok(res, { id: dup.id, updated: true }); }
  const id = db.insert('trn_checkin', data, req.user);
  if (req.body.status === 'leave' && req.body.remark) audit.log(req.user, 'LEAVE', 'checkin', id, { after: data, summary: `请假：${req.body.remark}` }, req);
  return ok(res, { id, memberName: m.name });
}));

router.post('/training/checkin/batch', auth.authMiddleware, auth.requirePerm('trn:assign'), wrap((req, res) => {
  const rows = req.body.rows || [];
  const date = req.body.checkin_date || new Date().toISOString().slice(0, 10);
  let created = 0;
  db.tx(() => rows.forEach((r) => {
    const m = db.get('SELECT id,name,dept_id FROM mem_member WHERE id=? OR student_no=? OR name=?', [r.member_id, r.student_no, r.name]);
    if (!m) return;
    if (db.get('SELECT id FROM trn_checkin WHERE member_id=? AND checkin_date=? AND checkin_type=?', [m.id, date, r.checkin_type || 'train'])) return;
    db.insert('trn_checkin', { plan_id: req.body.plan_id || null, member_id: m.id, member_name: m.name, checkin_date: date, checkin_type: r.checkin_type || 'train', status: r.status || 'present', remark: r.remark || null,
      duration_min: Number(r.duration_min || 0), solved_count: r.solved_count === undefined || r.solved_count === null || r.solved_count === '' ? null : Number(r.solved_count), problem_note: r.problem_note || null, apply_status: 'none' }, req.user);
    created += 1;
  }));
  audit.log(req.user, 'BATCH_CHECKIN', 'checkin', null, { summary: `${date} 登记 ${created} 条` }, req);
  return ok(res, { created, date });
}));

router.get('/training/checkin', auth.authMiddleware, auth.requirePerm('trn:read'), wrap((req, res) => {
  const where = []; const params = [];
  if (req.query.memberId) { where.push('member_id=?'); params.push(req.query.memberId); }
  if (req.query.from) { where.push('checkin_date>=?'); params.push(req.query.from); }
  if (req.query.to) { where.push('checkin_date<=?'); params.push(req.query.to); }
  if (req.query.date) { where.push('checkin_date=?'); params.push(req.query.date); }
  if (req.query.status) { where.push('status=?'); params.push(req.query.status); }
  if (req.query.applyStatus) { where.push('apply_status=?'); params.push(req.query.applyStatus); }
  if (req.query.tier) { where.push("member_id IN (SELECT id FROM mem_member WHERE IFNULL(tier,'rookie')=?)"); params.push(req.query.tier); }
  const sc = auth.scopeFilter(req, { deptColumn: 'dept_id', memberColumn: 'member_id' });
  if (req.user.scope === 'dept') { where.push("member_id IN (SELECT id FROM mem_member WHERE dept_id=?)"); params.push(req.user.deptId); }
  if (req.user.scope === 'self') { where.push('member_id=?'); params.push(req.user.memberId || -1); }
  const result = db.page('trn_checkin', { where, params, order: 'checkin_date DESC, id DESC', query: req.query });
  result.list = result.list.map((c) => ({ ...c, statusLabel: dict.dictLabel('checkin_status', c.status),
    applyStatusLabel: dict.dictLabel('apply_status', c.apply_status || 'none'),
    tierLabel: dict.dictLabel('member_tier', db.value('SELECT tier FROM mem_member WHERE id=?', [c.member_id]) || 'rookie') }));
  return ok(res, result);
}));

/* -------------------------------------------------------------- 成绩导入 */

router.post('/training/scores/import', auth.authMiddleware, auth.requirePerm('trn:import'), wrap((req, res) => {
  const rows = req.body.rows || [];
  const period = req.body.period || currentTerm();
  const out = { imported: 0, failed: [] };
  db.tx(() => rows.forEach((r) => {
    const m = db.get('SELECT id,name FROM mem_member WHERE student_no=? OR name=? OR id=?', [r.student_no, r.name, r.member_id]);
    if (!m) { out.failed.push({ ...r, reason: '找不到对应会员' }); return; }
    const exist = db.get('SELECT * FROM trn_score WHERE member_id=? AND platform=? AND period=?', [m.id, r.platform || 'OJ', period]);
    const data = { member_id: m.id, platform: r.platform || 'OJ', handle: r.handle || null, knowledge_id: r.knowledge_id || null,
      solved_count: Number(r.solved_count || r.solved || 0), submit_count: Number(r.submit_count || r.submit || 0),
      rating: r.rating || null, source: req.body.source || 'csv', period, imported_at: new Date().toISOString().slice(0, 19).replace('T', ' ') };
    if (exist) db.update('trn_score', exist.id, data, req.user); else db.insert('trn_score', data, req.user);
    out.imported += 1;
  }));
  audit.log(req.user, 'IMPORT_SCORE', 'trainingScores', null, { after: { count: out.imported, failed: out.failed.length }, summary: `导入 ${req.body.platform || 'OJ'} 成绩 ${out.imported} 条` }, req);
  return ok(res, out);
}));

router.get('/training/scores', auth.authMiddleware, auth.requirePerm('trn:read'), wrap((req, res) => {
  const result = db.page('trn_score', { order: 'solved_count DESC, id DESC', query: req.query });
  result.list = result.list.map((s) => ({ ...s, memberName: db.value('SELECT name FROM mem_member WHERE id=?', [s.member_id]) }));
  return ok(res, result);
}));

/* ---------------------------------------------------------------- 排行榜 */

function ranking(query) {
  const period = query.period || currentTerm();
  const metric = query.metric || 'solved';
  const rows = db.all(`SELECT m.id, m.name, m.code, m.grade, m.tier, d.name AS dept,
        COALESCE(SUM(s.solved_count),0) AS solved, COALESCE(SUM(s.submit_count),0) AS submits,
        MAX(s.rating) AS rating,
        (SELECT COUNT(*) FROM trn_assignment a WHERE a.member_id=m.id AND a.status='done') AS tasks_done,
        (SELECT COUNT(*) FROM trn_assignment a WHERE a.member_id=m.id) AS tasks_total,
        (SELECT COUNT(*) FROM trn_checkin c WHERE c.member_id=m.id AND c.status IN ('present','late')) AS attend_ok,
        (SELECT COUNT(*) FROM trn_checkin c WHERE c.member_id=m.id) AS attend_total
      FROM mem_member m
      LEFT JOIN org_dept d ON d.id=m.dept_id
      LEFT JOIN trn_score s ON s.member_id=m.id ${query.period ? 'AND s.period=?' : ''}
      WHERE m.is_deleted=0 AND m.member_status IN ('active','probation')
      GROUP BY m.id ORDER BY m.id`, query.period ? [period] : []);
  const scored = rows.map((r) => ({
    ...r,
    tierLabel: dict.dictLabel('member_tier', r.tier || 'rookie'),
    taskRate: r.tasks_total ? Number((r.tasks_done / r.tasks_total * 100).toFixed(1)) : 0,
    attendRate: r.attend_total ? Number((r.attend_ok / r.attend_total * 100).toFixed(1)) : 0,
    submitRate: r.submits ? Number((r.solved / r.submits * 100).toFixed(1)) : 0,
  }));
  scored.forEach((r) => { r.point_total = Number(db.value('SELECT total FROM trn_point WHERE member_id=? AND period=?', [r.id, period]) || 0); });
  const list = query.tier ? scored.filter((r) => (r.tier || 'rookie') === query.tier) : scored;
  const key = { solved: 'solved', task: 'taskRate', attendance: 'attendRate', onePass: 'submitRate', points: 'point_total' }[metric] || 'solved';
  list.sort((a, b) => b[key] - a[key]);
  list.forEach((r, i) => { r.rank = i + 1; });
  return { period, metric, list: list.slice(0, Math.min(Number(query.limit || 50), 200)) };
}

router.get('/training/ranking', auth.authMiddleware, auth.requirePerm('trn:read'), wrap((req, res) => ok(res, ranking(req.query))));

router.get('/training/ranking/export', auth.authMiddleware, auth.requirePerm('rpt:export'), wrap((req, res) => {
  const { list, period } = ranking({ ...req.query, limit: 500 });
  return csv(res, `ranking-${period}.csv`, [
    { label: '名次', key: 'rank' }, { label: '会员编号', key: 'code' }, { label: '姓名', key: 'name' },
    { label: '年级', key: 'grade' }, { label: '部门', key: 'dept' }, { label: '梯队', key: 'tierLabel' }, { label: '训练积分', key: 'point_total' }, { label: '通过题数', key: 'solved' },
    { label: '提交次数', key: 'submits' }, { label: '一次通过率%', key: 'submitRate' },
    { label: '任务完成率%', key: 'taskRate' }, { label: '出勤率%', key: 'attendRate' }, { label: '平台rating', key: 'rating' },
  ], list);
}));

module.exports = router;
