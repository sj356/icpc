/**
 * W6-A 集训域：营期（寒假/暑假参数化，复用训练计划与任务）、报名与留校申报、
 * 排课与时间冲突预警、阶段测评、结营报告。
 */
const express = require('express');
const db = require('../core/db');
const { ok, wrap, required, one, ApiError } = require('../core/http');
const auth = require('../core/auth');
const audit = require('../core/audit');
const dict = require('../core/dict');
const notify = require('../core/notify');

const router = express.Router();

/* ------------------------------------------------------------------ 营期 */

router.get('/camps', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const where = []; const params = [];
  if (req.query.campType) { where.push('camp_type=?'); params.push(req.query.campType); }
  if (req.query.status) { where.push('status=?'); params.push(req.query.status); }
  const result = db.page('camp_camp', { where, params, order: 'start_date DESC, id DESC', query: req.query, keyword: req.query.keyword, keywordCols: ['name', 'code'] });
  result.list = result.list.map((c) => ({
    ...c,
    campTypeLabel: dict.dictLabel('camp_type', c.camp_type),
    statusLabel: dict.dictLabel('camp_status', c.status),
    signupCount: Number(db.value("SELECT COUNT(*) AS c FROM camp_signup WHERE camp_id=? AND status='approved' AND is_deleted=0", [c.id]) || 0),
    pendingCount: Number(db.value("SELECT COUNT(*) AS c FROM camp_signup WHERE camp_id=? AND status='pending' AND is_deleted=0", [c.id]) || 0),
    scheduleCount: Number(db.value('SELECT COUNT(*) AS c FROM camp_schedule WHERE camp_id=? AND is_deleted=0', [c.id]) || 0),
    days: c.start_date && c.end_date ? Math.round((Date.parse(c.end_date) - Date.parse(c.start_date)) / 864e5) + 1 : null,
  }));
  return ok(res, result);
}));

/** 建营：自动派生一个 camp 类型的训练计划，集训任务共用训练引擎 */
router.post('/camps', auth.authMiddleware, auth.requirePerm('camp:create'), wrap((req, res) => {
  required(req.body, ['name', 'camp_type', 'start_date', 'end_date']);
  dict.validate('camp_type', req.body.camp_type);
  if (Date.parse(req.body.end_date) <= Date.parse(req.body.start_date)) throw new ApiError('结营日期必须晚于开营日期', 40060);
  const out = db.tx(() => {
    const planId = db.insert('trn_plan', {
      code: db.nextCode('trn_plan', 'code', 'TP', 4), name: `${req.body.name}·训练计划`, plan_type: 'camp',
      term_code: req.body.term_code || String(req.body.start_date).slice(0, 4),
      owner_member_id: req.body.teacher_member_id || null, start_date: req.body.start_date, end_date: req.body.end_date,
      goal: req.body.goal || null, target_count: req.body.target_count || 0, status: 'draft', remark: '由集训营自动派生',
    }, req.user);
    const data = {
      code: db.nextCode('camp_camp', 'code', 'CP', 4), name: req.body.name, camp_type: req.body.camp_type,
      plan_id: planId, start_date: req.body.start_date, end_date: req.body.end_date,
      location: req.body.location || null, on_campus: req.body.on_campus === false ? 0 : 1,
      quota: Number(req.body.quota || 30), status: 'planning', teacher_member_id: req.body.teacher_member_id || null,
      goal: req.body.goal || null,
    };
    const id = db.insert('camp_camp', data, req.user);
    return { id, planId };
  });
  audit.log(req.user, 'CREATE', 'camps', out.id, { after: req.body, summary: `建营并派生训练计划 #${out.planId}` }, req);
  return ok(res, out);
}));

router.patch('/camps/:id', auth.authMiddleware, auth.requirePerm('camp:update'), wrap((req, res) => {
  const c = one(db.get('SELECT * FROM camp_camp WHERE id=? AND is_deleted=0', [req.params.id]));
  const data = {};
  ['name', 'camp_type', 'start_date', 'end_date', 'location', 'quota', 'teacher_member_id', 'goal', 'on_campus', 'closing_report'].forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  if (req.body.status) {
    dict.validate('camp_status', req.body.status);
    data.status = req.body.status;
    if (req.body.status === 'running' && c.plan_id) db.update('trn_plan', c.plan_id, { status: 'running' }, req.user);
    if (req.body.status === 'open') {
      const quotaLeft = Math.max(0, (Number(c.quota) || 0) - Number(db.value("SELECT COUNT(*) AS c FROM camp_signup WHERE camp_id=? AND status='approved' AND is_deleted=0", [c.id]) || 0));
      const ids = db.all("SELECT id FROM mem_member WHERE is_deleted=0 AND member_status IN ('active','probation')").map((r) => r.id);
      notify.push({ memberIds: ids, title: `集训报名开启：${c.name}`, content: `${c.start_date} ~ ${c.end_date}，地点 ${c.location || '待定'}，剩余名额 ${quotaLeft}。请在报名截止前提交留校申报。`, msgType: 'camp', bizRef: c.id, sender: req.user.name });
    }
  }
  db.update('camp_camp', c.id, data, req.user);
  audit.log(req.user, 'UPDATE', 'camps', c.id, { after: data }, req);
  return ok(res, { id: c.id });
}));

/* ------------------------------------------------------------------ 报名 */

router.get('/camps/:id/signups', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const rows = db.all(`SELECT s.*, m.name, m.code, m.student_no, m.grade, d.name AS dept
      FROM camp_signup s JOIN mem_member m ON m.id=s.member_id LEFT JOIN org_dept d ON d.id=m.dept_id
      WHERE s.camp_id=? AND s.is_deleted=0 ORDER BY s.status, s.id`, [req.params.id]);
  return ok(res, rows);
}));

/** 报名：留校申报 + 家长知情同意书（安全责任证据）+ 实习登记 + 时间冲突预警 */
router.post('/camps/:id/signup', auth.authMiddleware, auth.requirePerm('camp:signup'), wrap((req, res) => {
  const c = one(db.get('SELECT * FROM camp_camp WHERE id=? AND is_deleted=0', [req.params.id]));
  if (!['open', 'planning'].includes(c.status)) throw new ApiError('该营期当前不在报名阶段', 40061);
  const memberId = req.body.member_id || req.user.memberId;
  if (!memberId) throw new ApiError('当前账号未绑定会员', 40062);
  const m = one(db.get('SELECT * FROM mem_member WHERE id=? AND is_deleted=0', [memberId]));
  if (db.get("SELECT id FROM camp_signup WHERE camp_id=? AND member_id=? AND status!='withdrawn'", [c.id, m.id])) throw new ApiError('已报名，请勿重复提交', 40063);

  const conflicts = [];
  const other = db.all(`SELECT cp.name, cp.start_date, cp.end_date FROM camp_signup s JOIN camp_camp cp ON cp.id=s.camp_id
      WHERE s.member_id=? AND s.status='approved' AND cp.id!=? AND cp.status IN ('open','running')
      AND NOT (cp.end_date < ? OR cp.start_date > ?)`, [m.id, c.id, c.start_date, c.end_date]);
  other.forEach((o) => conflicts.push(`与「${o.name}」（${o.start_date}~${o.end_date}）时间重叠`));
  const ct = db.all(`SELECT cc.name, cc.start_date FROM ct_registration r JOIN ct_contest cc ON cc.id=r.contest_id
      WHERE r.member_id=? AND r.apply_status='approved' AND cc.start_date BETWEEN ? AND ?`, [m.id, c.start_date, c.end_date]);
  ct.forEach((o) => conflicts.push(`已报名赛事「${o.name}」（${o.start_date}）与该时段冲突`));
  const quotaUsed = Number(db.value("SELECT COUNT(*) AS c FROM camp_signup WHERE camp_id=? AND status='approved' AND is_deleted=0", [c.id]) || 0);
  if (quotaUsed >= Number(c.quota || 0)) conflicts.push(`名额已满（${quotaUsed}/${c.quota}）`);

  const data = {
    camp_id: c.id, member_id: m.id, apply_reason: req.body.apply_reason || null,
    leave_declare: req.body.leave_declare || null,
    parent_consent_ref: req.body.parent_consent_ref || null,
    internship_info: req.body.internship_info || null,
    conflict_warning: conflicts.length ? JSON.stringify(conflicts) : null,
    status: conflicts.length ? 'pending' : 'pending',
  };
  if (conflicts.length === 0 && quotaUsed < Number(c.quota || 0) && req.body.auto_approve) data.status = 'approved';
  const id = db.insert('camp_signup', data, req.user);
  audit.log(req.user, 'SIGNUP', 'camps', c.id, { after: { memberId: m.id, conflicts }, summary: conflicts.length ? '存在冲突，需人工复核' : '报名成功' }, req);
  notify.pushToRoles({ roles: ['coach', 'president'], title: `集训报名：${m.name}`, content: `${m.name} 报名「${c.name}」${conflicts.length ? `，冲突预警：${conflicts.join('；')}` : ''}`, msgType: 'camp', bizRef: id, sender: req.user.name });
  return ok(res, { id, conflicts, status: data.status });
}));

router.post('/camps/signups/:sid/approve', auth.authMiddleware, auth.requirePerm('camp:approve'), wrap((req, res) => {
  const s = one(db.get('SELECT * FROM camp_signup WHERE id=? AND status=\'pending\'', [req.params.sid]));
  const c = one(db.get('SELECT * FROM camp_camp WHERE id=?', [s.camp_id]));
  if (req.body.pass !== false) {
    const used = Number(db.value("SELECT COUNT(*) AS c FROM camp_signup WHERE camp_id=? AND status='approved' AND is_deleted=0", [c.id]) || 0);
    if (used >= Number(c.quota || 0)) throw new ApiError(`名额已满（${used}/${c.quota}）`, 40064);
    if (c.on_campus && !s.parent_consent_ref && !req.body.waive_consent) {
      throw new ApiError('留校集训必须先上传家长知情同意书（安全责任证据）', 40065);
    }
  }
  db.update('camp_signup', s.id, { status: req.body.pass === false ? 'rejected' : 'approved', approved_by: req.user.name, approved_at: new Date().toISOString().slice(0, 19).replace('T', ' ') }, req.user);
  notify.push({ memberIds: [s.member_id], title: `集训报名结果：${c.name}`, content: req.body.pass === false ? `未通过：${req.body.reason || ''}` : '报名已通过，请按课表参加集训。', msgType: 'camp', bizRef: s.id, sender: req.user.name });
  return ok(res, { id: s.id, status: req.body.pass === false ? 'rejected' : 'approved' });
}));

/* ------------------------------------------------------------------ 排课 */

router.get('/camps/:id/schedule', auth.authMiddleware, wrap((req, res) => {
  const rows = db.all('SELECT * FROM camp_schedule WHERE camp_id=? AND is_deleted=0 ORDER BY camp_date, start_time', [req.params.id]);
  return ok(res, rows.map((r) => ({
    ...r,
    teacher: r.teacher_member_id ? db.get('SELECT id,name FROM mem_member WHERE id=?', [r.teacher_member_id]) : null,
    courseTypeLabel: dict.dictLabel('task_type', r.course_type),
  })));
}));

function detectConflict({ camp_id, camp_date, start_time, end_time, room, teacher_member_id }, excludeId) {
  const rows = db.all('SELECT * FROM camp_schedule WHERE camp_id=? AND camp_date=? AND is_deleted=0', [camp_id, camp_date]);
  const overlap = (a, b, c, d) => !(String(b) <= String(c) || String(d) <= String(a));
  const hits = [];
  for (const r of rows) {
    if (excludeId && Number(r.id) === Number(excludeId)) continue;
    if (!overlap(start_time, end_time, r.start_time, r.end_time)) continue;
    if (room && r.room && room === r.room) hits.push({ type: 'room', target: r, msg: `教室 ${room} 在 ${r.start_time}-${r.end_time} 已被「${r.topic}」占用` });
    if (teacher_member_id && Number(r.teacher_member_id) === Number(teacher_member_id)) hits.push({ type: 'teacher', target: r, msg: `讲师在该时段已有「${r.topic}」安排` });
  }
  return hits;
}

router.post('/camps/:id/schedule', auth.authMiddleware, auth.requirePerm('camp:schedule'), wrap((req, res) => {
  const c = one(db.get('SELECT * FROM camp_camp WHERE id=? AND is_deleted=0', [req.params.id]));
  const data = {
    camp_id: c.id, day_no: req.body.day_no || null, camp_date: req.body.date, start_time: req.body.start_time,
    end_time: req.body.end_time, course_type: req.body.course_type || 'train', topic: req.body.topic,
    teacher_member_id: req.body.teacher_member_id || null, room: req.body.room || null,
    remark: req.body.remark || null,
  };
  if (data.camp_date && (data.camp_date < c.start_date || data.camp_date > c.end_date)) throw new ApiError('排课日期不在营期内', 40066);
  const hits = data.start_time && data.end_time ? detectConflict(data) : [];
  data.conflict = hits.length ? 1 : 0;
  const id = db.insert('camp_schedule', data, req.user);
  audit.log(req.user, 'SCHEDULE', 'camps', c.id, { after: data, summary: hits.length ? `冲突提醒：${hits.map((h) => h.msg).join(';')}` : '排课成功' }, req);
  return ok(res, { id, conflicts: hits });
}));

/** 批量按模板排课：每天 N 个时段，自动跳冲突并汇报 */
router.post('/camps/:id/schedule/batch', auth.authMiddleware, auth.requirePerm('camp:schedule'), wrap((req, res) => {
  const c = one(db.get('SELECT * FROM camp_camp WHERE id=? AND is_deleted=0', [req.params.id]));
  const template = req.body.template || [
    { start_time: '09:00', end_time: '11:30', course_type: 'lecture', topic: '专题讲解' },
    { start_time: '14:00', end_time: '17:00', course_type: 'train', topic: '自主训练/题单' },
    { start_time: '19:00', end_time: '21:00', course_type: 'mock', topic: '模拟赛' },
  ];
  const out = { created: 0, conflicts: [] };
  db.tx(() => {
    let cursor = new Date(c.start_date);
    const end = new Date(c.end_date);
    let day = 1;
    while (cursor <= end) {
      const date = cursor.toISOString().slice(0, 10);
      if (req.body.skip_weekend && [0, 6].includes(cursor.getDay())) { cursor = new Date(cursor.getTime() + 864e5); continue; }
      template.forEach((t) => {
        const data = { camp_id: c.id, day_no: day, camp_date: date, start_time: t.start_time, end_time: t.end_time, course_type: t.course_type, topic: t.topic, room: t.room || req.body.room || null, teacher_member_id: t.teacher_member_id || req.body.teacher_member_id || null };
        const hits = detectConflict(data);
        if (hits.length) { out.conflicts.push({ date, topic: t.topic, msgs: hits.map((h) => h.msg) }); }
        data.conflict = hits.length ? 1 : 0;
        db.insert('camp_schedule', data, req.user);
        out.created += 1;
      });
      day += 1;
      cursor = new Date(cursor.getTime() + 864e5);
    }
  });
  audit.log(req.user, 'BATCH_SCHEDULE', 'camps', c.id, { summary: `生成 ${out.created} 条课表，冲突 ${out.conflicts.length}` }, req);
  return ok(res, out);
}));

/* ------------------------------------------------------ 阶段测评与结营报告 */

router.post('/camps/:id/stage-test', auth.authMiddleware, auth.requirePerm('camp:update'), wrap((req, res) => {
  const c = one(db.get('SELECT * FROM camp_camp WHERE id=? AND is_deleted=0', [req.params.id]));
  const taskId = req.body.task_id;
  const rows = db.all('SELECT member_id, status, score FROM trn_assignment WHERE task_id=?', [taskId]);
  const scores = rows.filter((r) => r.score !== null && r.score !== undefined).map((r) => Number(r.score));
  const passLine = Number(req.body.pass_line || 60);
  const stats = {
    participants: rows.length,
    done: rows.filter((r) => r.status === 'done').length,
    avgScore: scores.length ? Number((scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(2)) : null,
    maxScore: scores.length ? Math.max(...scores) : null,
    minScore: scores.length ? Math.min(...scores) : null,
    passRate: scores.length ? Number((scores.filter((s) => s >= passLine).length / scores.length * 100).toFixed(1)) : null,
  };
  const id = db.insert('camp_stage_test', {
    camp_id: c.id, name: req.body.name || '阶段测评', test_date: req.body.test_date || new Date().toISOString().slice(0, 10),
    task_id: taskId, avg_score: stats.avgScore, pass_rate: stats.passRate, stats,
  }, req.user);
  audit.log(req.user, 'STAGE_TEST', 'camps', c.id, { after: stats }, req);
  return ok(res, { id, ...stats });
}));

router.get('/camps/:id/stage-tests', auth.authMiddleware, wrap((req, res) =>
  ok(res, db.all('SELECT * FROM camp_stage_test WHERE camp_id=? AND is_deleted=0 ORDER BY id', [req.params.id])
    .map((r) => ({ ...r, stats: db.jsonCol(r, 'stats', {}) })))));

/** 结营：汇总出勤/任务/测评 → 生成结营报告 + 个人结论 + 集训证书 + 综测线索 */
router.post('/camps/:id/closing', auth.authMiddleware, auth.requirePerm('camp:close'), wrap((req, res) => {
  const c = one(db.get('SELECT * FROM camp_camp WHERE id=? AND is_deleted=0', [req.params.id]));
  const members = db.all("SELECT member_id FROM camp_signup WHERE camp_id=? AND status='approved' AND is_deleted=0", [c.id]).map((r) => r.member_id);
  const tests = db.all('SELECT * FROM camp_stage_test WHERE camp_id=? AND is_deleted=0', [c.id]);
  const avgTest = tests.filter((t) => t.avg_score !== null).map((t) => Number(t.avg_score));
  const report = { camp: c.name, type: dict.dictLabel('camp_type', c.camp_type), period: `${c.start_date} ~ ${c.end_date}`, memberCount: members.length, campAvgTest: avgTest.length ? Number((avgTest.reduce((a, b) => a + b, 0) / avgTest.length).toFixed(2)) : null };
  const details = db.tx(() => {
    const list = [];
    for (const mid of members) {
      const total = Number(db.value("SELECT COUNT(*) AS c FROM trn_checkin WHERE member_id=? AND checkin_date BETWEEN ? AND ?", [mid, c.start_date, c.end_date]) || 0);
      const okc = Number(db.value("SELECT COUNT(*) AS c FROM trn_checkin WHERE member_id=? AND status IN ('present','late') AND checkin_date BETWEEN ? AND ?", [mid, c.start_date, c.end_date]) || 0);
      const taskTotal = Number(db.value('SELECT COUNT(*) AS c FROM trn_assignment a JOIN trn_task t ON t.id=a.task_id WHERE a.member_id=? AND t.camp_id=?', [mid, c.id]) || 0);
      const taskDone = Number(db.value("SELECT COUNT(*) AS c FROM trn_assignment a JOIN trn_task t ON t.id=a.task_id WHERE a.member_id=? AND t.camp_id=? AND a.status='done'", [mid, c.id]) || 0);
      const testScores = db.all('SELECT a.score FROM trn_assignment a JOIN trn_task t ON t.id=a.task_id WHERE a.member_id=? AND t.camp_id=? AND a.score IS NOT NULL', [mid, c.id]).map((r) => Number(r.score));
      const attendanceRate = total ? Number((okc / total * 100).toFixed(1)) : 0;
      const taskDoneRate = taskTotal ? Number((taskDone / taskTotal * 100).toFixed(1)) : 0;
      const testScore = testScores.length ? Number((testScores.reduce((a, b) => a + b, 0) / testScores.length).toFixed(2)) : null;
      const conclusion = attendanceRate >= 90 && taskDoneRate >= 85 ? '优秀' : (attendanceRate >= 75 && taskDoneRate >= 60 ? '合格' : '需改进');
      const sid = db.insert('camp_summary', { camp_id: c.id, member_id: mid, attendance_rate: attendanceRate, task_done_rate: taskDoneRate, test_score: testScore, conclusion, certificate_issued: conclusion === '优秀' ? 1 : 0 }, req.user);
      if (conclusion === '优秀') {
        db.insert('asm_reward_punish', { member_id: mid, type: 'reward', code: 'full_attendance', title: `${c.name} 集训优秀`, content: `出勤 ${attendanceRate}%，任务完成 ${taskDoneRate}%`, score_extra: Number(req.body.reward_score || 2), in_composite_eval: 1, status: 'pending', applicant: req.user.name }, req.user);
      }
      list.push({ summaryId: sid, memberId: mid, name: db.value('SELECT name FROM mem_member WHERE id=?', [mid]), attendanceRate, taskDoneRate, testScore, conclusion });
    }
    list.sort((a, b) => (b.testScore || 0) - (a.testScore || 0));
    list.forEach((r, i) => { r.rank = i + 1; db.update('camp_summary', r.summaryId, { rank_in_camp: i + 1 }, req.user); });
    db.update('camp_camp', c.id, { status: 'finished', closing_report: JSON.stringify({ ...report, generated_at: new Date().toISOString().slice(0, 19).replace('T', ' ') }) }, req.user);
    if (c.plan_id) db.update('trn_plan', c.plan_id, { status: 'finished' }, req.user);
    return list;
  });
  notify.push({ memberIds: members, title: `「${c.name}」结营通知`, content: '结营报告已生成，可在个人中心查看出勤率、任务完成率与测评结论。', msgType: 'camp', bizRef: c.id, sender: req.user.name });
  audit.log(req.user, 'CLOSING', 'camps', c.id, { after: report, summary: `结营，生成 ${details.length} 份个人结论` }, req);
  return ok(res, { report, details });
}));

router.get('/camps/:id/summary', auth.authMiddleware, wrap((req, res) => {
  const rows = db.all(`SELECT s.*, m.name, m.code, d.name AS dept FROM camp_summary s
      JOIN mem_member m ON m.id=s.member_id LEFT JOIN org_dept d ON d.id=m.dept_id
      WHERE s.camp_id=? ORDER BY s.rank_in_camp, s.id`, [req.params.id]);
  return ok(res, rows);
}));

module.exports = router;
