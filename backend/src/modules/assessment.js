/**
 * W3-B 考核域：考核规则可配置、学期注册、自动算分、公示与申诉、观察名单、奖惩与综测辅助
 * 数据来源全部由系统自动采集（考勤 / 题单完成度 / 月测 / 赛季成绩），支持人工复核调整并留痕。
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
const TEACHER_ROLES = ['super_admin', 'president', 'coach'];
const DEFAULT_ITEMS = [
  { key: 'attendance', label: '日常训练考勤' },
  { key: 'task', label: '训练任务完成度' },
  { key: 'monthly', label: '阶段能力测试' },
  { key: 'season', label: '赛季综合表现' },
];
const DEFAULT_WEIGHTS = { attendance: 0.25, task: 0.35, monthly: 0.25, season: 0.15 };

/* -------------------------------------------------------------- 考核规则 */

router.get('/asm/rules', auth.authMiddleware, auth.requirePerm('asm:read'), wrap((req, res) => {
  const list = db.all('SELECT * FROM asm_rule WHERE is_deleted=0 ORDER BY term_code DESC, id DESC');
  return ok(res, list.map((r) => ({ ...r, items: db.jsonCol(r, 'items', DEFAULT_ITEMS), weights: db.jsonCol(r, 'weights', DEFAULT_WEIGHTS) })));
}));

router.post('/asm/rules', auth.authMiddleware, auth.requirePerm('asm:manage'), wrap((req, res) => {
  required(req.body, ['name']);
  const data = {
    code: db.nextCode('asm_rule', 'code', 'AR', 3), name: req.body.name,
    term_code: req.body.term_code || currentTerm(),
    items: JSON.stringify(req.body.items || DEFAULT_ITEMS),
    weights: JSON.stringify(req.body.weights || DEFAULT_WEIGHTS),
    pass_line: req.body.pass_line === undefined ? 60 : Number(req.body.pass_line),
    public_days: req.body.public_days === undefined ? 3 : Number(req.body.public_days),
    enabled: req.body.enabled === false ? 0 : 1, remark: req.body.remark || null,
  };
  const w = data.weights ? JSON.parse(data.weights) : {};
  const sum = Object.values(w).reduce((a, b) => a + Number(b), 0);
  if (Math.abs(sum - 1) > 0.001) throw new ApiError(`权重之和必须为 1，当前为 ${sum.toFixed(2)}`, 40040);
  const id = db.insert('asm_rule', data, req.user);
  audit.log(req.user, 'CREATE', 'asmRules', id, { after: data }, req);
  return ok(res, { id, code: data.code });
}));

router.patch('/asm/rules/:id', auth.authMiddleware, auth.requirePerm('asm:manage'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM asm_rule WHERE id=?', [req.params.id]));
  const data = {};
  ['name', 'term_code', 'pass_line', 'public_days', 'enabled', 'remark'].forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  if (req.body.items) data.items = JSON.stringify(req.body.items);
  if (req.body.weights) data.weights = JSON.stringify(req.body.weights);
  db.update('asm_rule', row.id, data, req.user);
  return ok(res, { id: row.id });
}));

/* ------------------------------------------------------------ 学期注册 */

router.get('/asm/registers', auth.authMiddleware, auth.requirePerm('asm:read'), wrap((req, res) => {
  const where = []; const params = [];
  if (req.query.termCode) { where.push('term_code=?'); params.push(req.query.termCode); }
  if (req.query.status) { where.push('status=?'); params.push(req.query.status); }
  const result = db.page('mem_term_register', { where, params, order: 'id DESC', query: req.query });
  result.list = result.list.map((r) => ({ ...r, memberName: db.value('SELECT name FROM mem_member WHERE id=?', [r.member_id]) }));
  return ok(res, result);
}));

/** 批量学期注册：自动识别失联（30 天无考勤）与毕业（年级过期）会员 */
router.post('/asm/registers/batch', auth.authMiddleware, auth.requirePerm('asm:manage'), wrap((req, res) => {
  const term = req.body.term_code || currentTerm();
  const silentDays = Number(req.body.silent_days || 30);
  const since = new Date(Date.now() - silentDays * 864e5).toISOString().slice(0, 10);
  const out = db.tx(() => {
    const members = db.all("SELECT * FROM mem_member WHERE is_deleted=0 AND member_status IN ('active','probation')");
    let registered = 0; let silent = 0; let graduated = 0;
    for (const m of members) {
      if (db.get('SELECT id FROM mem_term_register WHERE member_id=? AND term_code=?', [m.id, term])) continue;
      const last = db.value('SELECT MAX(checkin_date) AS d FROM trn_checkin WHERE member_id=?', [m.id]);
      let status = 'active'; let isAuto = 1;
      if (!last || String(last) < since) { status = 'silent'; silent += 1; }
      if (m.school_status === 'graduated') { status = 'graduated'; graduated += 1; }
      db.insert('mem_term_register', { member_id: m.id, term_code: term, status, is_auto: isAuto, registered_at: new Date().toISOString().slice(0, 19).replace('T', ' ') }, req.user);
      registered += 1;
      if (status === 'graduated') {
        db.update('mem_member', m.id, { member_status: 'graduated', member_type: 'honorary' }, req.user);
        db.all("SELECT * FROM org_appointment WHERE member_id=? AND status='active'", [m.id]).forEach((a) =>
          db.update('org_appointment', a.id, { status: 'revoked', ended_at: new Date().toISOString().slice(0, 10) }, req.user));
        notify.push({ memberIds: [m.id], title: '已转为荣誉会员', content: `系统检测到你已毕业，会籍自动转为荣誉会员，职务已卸任。`, msgType: 'system', bizRef: m.id, sender: '系统' });
      }
    }
    return { registered, silent, graduated, term };
  });
  audit.log(req.user, 'BATCH_REGISTER', 'asmRegisters', null, { after: out }, req);
  return ok(res, out);
}));

/* -------------------------------------------------------------- 自动算分 */

function collectScores(memberId, rule) {
  const term = rule.term_code;
  const attendanceRows = db.all('SELECT status FROM trn_checkin WHERE member_id=? AND is_deleted=0', [memberId]);
  const map = { present: 1, late: 0.6, leave: 0.5, absent: 0 };
  const attendance = attendanceRows.length
    ? attendanceRows.reduce((a, r) => a + (map[r.status] || 0), 0) / attendanceRows.length * 100 : 0;

  const asg = db.all('SELECT status, score FROM trn_assignment WHERE member_id=? AND is_deleted=0', [memberId]);
  const task = asg.length ? asg.filter((a) => a.status === 'done').length / asg.length * 100 : 0;

  const monthly = db.all(`SELECT a.score FROM trn_assignment a JOIN trn_task t ON t.id=a.task_id
      WHERE a.member_id=? AND a.score IS NOT NULL AND t.task_type IN ('monthly','mock')`, [memberId]);
  const monthlyScore = monthly.length ? monthly.reduce((a, r) => a + Number(r.score), 0) / monthly.length : 0;

  const results = db.all(`SELECT r.solved_count, r.medal, r.rank_no FROM ct_result r
      JOIN ct_contest c ON c.id=r.contest_id WHERE r.member_id=? AND r.is_deleted=0`, [memberId]);
  const medalScore = { gold: 100, silver: 88, bronze: 78, honorable: 68, none: 50 };
  const season = results.length
    ? results.reduce((a, r) => a + (medalScore[r.medal] !== undefined ? medalScore[r.medal] : 60), 0) / results.length : 50;

  return {
    attendance_score: Number(attendance.toFixed(2)),
    task_score: Number(task.toFixed(2)),
    monthly_test_score: Number(monthlyScore.toFixed(2)),
    season_score: Number(season.toFixed(2)),
    evidence: {
      attendanceCount: attendanceRows.length, taskCount: asg.length,
      monthlyCount: monthly.length, contestCount: results.length, term,
    },
  };
}

function gradeOf(total) {
  if (total >= 90) return 'A';
  if (total >= 80) return 'B';
  if (total >= 60) return 'C';
  return 'D';
}
function resultOf(total, passLine, memberType) {
  if (total >= 85) return memberType === 'observer' ? 'promote' : 'keep';
  if (total >= passLine) return memberType === 'observer' ? 'observe' : 'keep';
  if (total >= passLine - 15) return 'observe';
  return total < 30 ? 'advise_quit' : 'expel_suggest';
}

router.post('/asm/records/calculate', auth.authMiddleware, auth.requirePerm('asm:calculate'), wrap((req, res) => {
  const rule = one(db.get('SELECT * FROM asm_rule WHERE id=? AND is_deleted=0', [req.body.rule_id]), '考核规则不存在');
  const w = db.jsonCol(rule, 'weights', DEFAULT_WEIGHTS);
  const passLine = Number(rule.pass_line || 60);
  const targets = req.body.member_ids
    ? db.all(`SELECT * FROM mem_member WHERE is_deleted=0 AND id IN (${req.body.member_ids.map(() => '?').join(',')})`, req.body.member_ids)
    : db.all("SELECT * FROM mem_member WHERE is_deleted=0 AND member_status IN ('active','probation')");
  const done = [];
  db.tx(() => {
    for (const m of targets) {
      const s = collectScores(m.id, rule);
      const auto = Number((s.attendance_score * w.attendance + s.task_score * w.task + s.monthly_test_score * w.monthly + s.season_score * w.season).toFixed(2));
      let rec = db.get('SELECT * FROM asm_record WHERE member_id=? AND rule_id=? AND is_deleted=0', [m.id, rule.id]);
      const payload = {
        member_id: m.id, term_code: rule.term_code, rule_id: rule.id,
        attendance_score: s.attendance_score, task_score: s.task_score,
        monthly_test_score: s.monthly_test_score, season_score: s.season_score,
        auto_total: auto, final_total: auto + Number(rec && rec.manual_adjust ? rec.manual_adjust : 0),
        grade: gradeOf(auto), result: resultOf(auto, passLine, m.member_type),
        detail: s.evidence, status: 'calculated',
      };
      if (rec) { db.update('asm_record', rec.id, payload, req.user); } else { rec = { id: db.insert('asm_record', payload, req.user) }; }
      payload.final_total = Number((payload.final_total || 0).toFixed(2));
      done.push({ ...payload, id: rec.id, memberName: m.name });
    }
  });
  audit.log(req.user, 'CALCULATE', 'asmRecords', null, { summary: `按规则「${rule.name}」计算 ${done.length} 人` }, req);
  return ok(res, { rule: rule.name, term: rule.term_code, weights: w, count: done.length, list: done });
}));

router.get('/asm/records', auth.authMiddleware, auth.requirePerm('asm:read'), wrap((req, res) => {
  const where = []; const params = [];
  if (req.query.termCode) { where.push('term_code=?'); params.push(req.query.termCode); }
  if (req.query.status) { where.push('status=?'); params.push(req.query.status); }
  const sc = auth.scopeFilter(req, { deptColumn: 'id', memberColumn: 'member_id' });
  if (req.user.scope === 'self') { where.push('member_id=?'); params.push(req.user.memberId || -1); }
  else if (req.user.scope === 'dept' && req.user.deptId) { where.push('member_id IN (SELECT id FROM mem_member WHERE dept_id=?)'); params.push(req.user.deptId); }
  const result = db.page('asm_record', { where, params, order: 'final_total DESC, id DESC', query: req.query });
  result.list = result.list.map((r) => ({
    ...r, memberName: db.value('SELECT name FROM mem_member WHERE id=?', [r.member_id]),
    detail: db.jsonCol(r, 'detail', {}),
  }));
  return ok(res, result);
}));

/** 人工复核调整（必须写理由，全程留痕） */
router.post('/asm/records/:id/adjust', auth.authMiddleware, auth.requirePerm('asm:adjust'), wrap((req, res) => {
  required(req.body, ['manual_adjust', 'reason']);
  const row = one(db.get('SELECT * FROM asm_record WHERE id=? AND is_deleted=0', [req.params.id]));
  if (row.status === 'closed') throw new ApiError('考核已归档，不能再调整', 40041);
  const final = Number((row.auto_total + Number(req.body.manual_adjust)).toFixed(2));
  db.update('asm_record', row.id, { manual_adjust: Number(req.body.manual_adjust), adjust_reason: req.body.reason, final_total: final, grade: gradeOf(final), status: 'adjusted' }, req.user);
  audit.log(req.user, 'ADJUST', 'asmRecords', row.id, { before: { auto: row.auto_total, final: row.final_total }, after: { manual_adjust: req.body.manual_adjust, final }, summary: req.body.reason }, req);
  return ok(res, { id: row.id, final_total: final, grade: gradeOf(final) });
}));

/** 公示：定向触达 + 异议期 + 已读回执 */
router.post('/asm/records/publish', auth.authMiddleware, auth.requirePerm('asm:publish'), wrap((req, res) => {
  let term = req.body.term_code || currentTerm();
  let rows = db.all("SELECT * FROM asm_record WHERE term_code=? AND status IN ('calculated','adjusted') AND is_deleted=0", [term]);
  if (!rows.length) {
    // 兜底：按最近一次算分的学期公示，避免 currentTerm 与规则周期不一致
    const last = db.get("SELECT term_code AS t FROM asm_record WHERE status IN ('calculated','adjusted') AND is_deleted=0 ORDER BY updated_at DESC, id DESC LIMIT 1");
    if (last && last.t) { term = last.t; rows = db.all("SELECT * FROM asm_record WHERE term_code=? AND status IN ('calculated','adjusted') AND is_deleted=0", [term]); }
  }
  if (!rows.length) throw new ApiError('没有待公示的考核结果', 40042);
  const rule = db.get('SELECT * FROM asm_rule WHERE term_code=? AND enabled=1 ORDER BY id DESC', [term]) || {};
  const days = Number(req.body.days || rule.public_days || 3);
  const end = new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);
  let touched = 0;
  db.tx(() => {
    rows.forEach((r) => {
      db.update('asm_record', r.id, { status: 'publicity', published_at: new Date().toISOString().slice(0, 19).replace('T', ' ') }, req.user);
      touched += notify.push({ memberIds: [r.member_id], title: `${term} 考核结果公示`, content: `你的考核总分 ${r.final_total}（等级 ${r.grade}），处理建议「${r.result}」。公示至 ${end}，如有异议请提交申诉。`, msgType: 'assessment', bizRef: r.id, sender: req.user.name });
    });
  });
  audit.log(req.user, 'PUBLISH', 'asmRecords', null, { summary: `公示 ${rows.length} 条，触达 ${touched} 人，异议期至 ${end}` }, req);
  return ok(res, { count: rows.length, touched, publicityEnd: end });
}));

/** 结果应用：转正 / 进观察名单 / 劝退 / 建议除名，自动生成下游单据 */
router.post('/asm/records/:id/apply', auth.authMiddleware, auth.requirePerm('asm:apply'), wrap((req, res) => {
  required(req.body, ['action']);
  const row = one(db.get('SELECT * FROM asm_record WHERE id=? AND is_deleted=0', [req.params.id]));
  const m = one(db.get('SELECT * FROM mem_member WHERE id=?', [row.member_id]));
  const out = db.tx(() => {
    if (req.body.action === 'promote') {
      db.update('mem_member', m.id, { member_type: 'formal', member_status: 'active', probation_end_at: null }, req.user);
      db.insert('asm_observation', { member_id: m.id, term_code: row.term_code, reason: '考核达标', status: 'graduated', reviewer: req.user.name, conclusion: '转为正式会员', start_at: row.published_at ? row.published_at.slice(0, 10) : null }, req.user);
    } else if (req.body.action === 'observe') {
      const end = new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10);
      db.insert('asm_observation', { member_id: m.id, term_code: row.term_code, reason: req.body.reason || `考核 ${row.final_total} 分未达标`, start_at: new Date().toISOString().slice(0, 10), end_at: end, status: 'ongoing', reviewer: req.user.name }, req.user);
      if (m.member_status === 'active') db.update('mem_member', m.id, { member_status: 'probation', probation_end_at: end }, req.user);
    } else if (req.body.action === 'advise_quit' || req.body.action === 'expel_suggest') {
      const cid = db.insert('mem_change', {
        member_id: m.id, change_type: req.body.action === 'expel_suggest' ? 'expel' : 'inactivity',
        reason_type: 'violation', reason: req.body.reason || `考核结果：${row.final_total} 分（${row.grade}）`,
        evidence: `asm_record#${row.id} 自动触发`, applicant: req.user.name, status: 'pending',
      }, req.user);
      db.update('mem_change', cid, { evidence: JSON.stringify({ asmRecordId: row.id, final_total: row.final_total }) }, req.user);
      return { changeId: cid };
    }
    db.update('asm_record', row.id, { status: 'closed' }, req.user);
    return { applied: req.body.action };
  });
  notify.push({ memberIds: [m.id], title: '考核结果已应用', content: `处理动作：${req.body.action}${out.changeId ? '，已生成待审批的会籍异动单' : ''}`, msgType: 'assessment', bizRef: row.id, sender: req.user.name });
  audit.log(req.user, 'APPLY_RESULT', 'asmRecords', row.id, { after: { action: req.body.action, ...out } }, req);
  return ok(res, { id: row.id, ...out });
}));

/* ------------------------------------------------------------ 观察名单 */

router.get('/asm/observations', auth.authMiddleware, auth.requirePerm('asm:read'), wrap((req, res) => {
  const result = db.page('asm_observation', { order: 'id DESC', query: req.query });
  result.list = result.list.map((r) => ({ ...r, memberName: db.value('SELECT name FROM mem_member WHERE id=?', [r.member_id]) }));
  return ok(res, result);
}));

router.post('/asm/observations/:id/conclude', auth.authMiddleware, auth.requirePerm('asm:apply'), wrap((req, res) => {
  required(req.body, ['conclusion']);
  const row = one(db.get('SELECT * FROM asm_observation WHERE id=? AND status=\'ongoing\'', [req.params.id]));
  db.update('asm_observation', row.id, { status: req.body.conclusion, conclusion: req.body.remark || null, reviewer: req.user.name }, req.user);
  if (req.body.conclusion === 'graduated') db.update('mem_member', row.member_id, { member_type: 'formal', member_status: 'active', probation_end_at: null }, req.user);
  if (req.body.conclusion === 'advise_quit') {
    db.insert('mem_change', { member_id: row.member_id, change_type: 'inactivity', reason_type: 'violation', reason: req.body.remark || '观察期结束仍未达标', applicant: req.user.name, status: 'pending' }, req.user);
  }
  notify.push({ memberIds: [row.member_id], title: '观察期结论', content: req.body.remark || `观察期结论：${req.body.conclusion}`, msgType: 'assessment', bizRef: row.id, sender: req.user.name });
  return ok(res, { id: row.id, status: req.body.conclusion });
}));

/* -------------------------------------------------------- 奖惩与综测辅助 */

router.get('/asm/reward-punish', auth.authMiddleware, auth.requirePerm('asm:read'), wrap((req, res) => {
  const where = []; const params = [];
  if (req.query.type) { where.push('type=?'); params.push(req.query.type); }
  if (req.query.status) { where.push('status=?'); params.push(req.query.status); }
  if (req.user.scope === 'self') { where.push('member_id=?'); params.push(req.user.memberId || -1); }
  const result = db.page('asm_reward_punish', { where, params, order: 'id DESC', query: req.query });
  result.list = result.list.map((r) => ({
    ...r, memberName: db.value('SELECT name FROM mem_member WHERE id=?', [r.member_id]),
    typeLabel: dict.dictLabel('rp_type', r.type), codeLabel: dict.dictLabel('rp_code', r.code),
  }));
  return ok(res, result);
}));

router.post('/asm/reward-punish', auth.authMiddleware, auth.requirePerm('asm:rp:create'), wrap((req, res) => {
  required(req.body, ['member_id', 'type', 'code', 'title']);
  dict.validate('rp_type', req.body.type);
  const m = one(db.get('SELECT id,name FROM mem_member WHERE id=? AND is_deleted=0', [req.body.member_id]));
  const needReview = req.body.in_composite_eval ? 1 : 0;
  const data = {
    member_id: m.id, type: req.body.type, code: req.body.code, title: req.body.title, content: req.body.content || null,
    evidence: req.body.evidence || null, score_extra: Number(req.body.score_extra || 0),
    in_composite_eval: needReview, applicant: req.user.name, status: 'pending',
  };
  const id = db.insert('asm_reward_punish', data, req.user);
  audit.log(req.user, 'CREATE', 'rewardPunish', id, { after: data, summary: `${m.name}：${req.body.title}` }, req);
  return ok(res, { id, needTeacherReview: !!needReview });
}));

router.post('/asm/reward-punish/:id/approve', auth.authMiddleware, auth.requirePerm('asm:rp:review'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM asm_reward_punish WHERE id=? AND status=\'pending\'', [req.params.id]));
  if (row.in_composite_eval && !TEACHER_ROLES.includes(req.user.role)) {
    throw new ApiError('计入综测的奖惩必须由指导老师/会长审核', 40304, 403);
  }
  const days = Number(req.body.days || 3);
  const end = new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);
  db.update('asm_reward_punish', row.id, { status: req.body.pass === false ? 'rejected' : 'publicity', reviewer: req.user.name, reviewed_at: new Date().toISOString().slice(0, 19).replace('T', ' '), publicity_end: req.body.pass === false ? null : end }, req.user);
  if (req.body.pass !== false) {
    notify.push({ memberIds: [row.member_id], title: `奖惩记录已审核（${dict.dictLabel('rp_type', row.type)}）`, content: `${row.title}，公示至 ${end}。`, msgType: 'system', bizRef: row.id, sender: req.user.name });
  }
  audit.log(req.user, 'APPROVE', 'rewardPunish', row.id, { after: req.body }, req);
  return ok(res, { id: row.id, publicityEnd: end });
}));

router.post('/asm/reward-punish/:id/revoke', auth.authMiddleware, auth.requirePerm('asm:rp:review'), wrap((req, res) => {
  required(req.body, ['reason']);
  const row = one(db.get('SELECT * FROM asm_reward_punish WHERE id=? AND is_deleted=0', [req.params.id]));
  db.update('asm_reward_punish', row.id, { status: 'revoked', revoked_reason: req.body.reason }, req.user);
  audit.log(req.user, 'REVOKE', 'rewardPunish', row.id, { before: { status: row.status }, after: { reason: req.body.reason } }, req);
  return ok(res, { id: row.id, status: 'revoked' });
}));

router.post('/asm/reward-punish/archive', auth.authMiddleware, auth.requirePerm('asm:rp:review'), wrap((req, res) => {
  const rows = db.all("SELECT * FROM asm_reward_punish WHERE status='publicity' AND is_deleted=0 AND (publicity_end IS NULL OR publicity_end <= ?)", [new Date().toISOString().slice(0, 10)]);
  rows.forEach((r) => db.update('asm_reward_punish', r.id, { status: 'archived' }, req.user));
  return ok(res, { archived: rows.length });
}));

/** 综测加分清单导出：不做教务系统直连，只出可提交的证明材料 */
router.get('/asm/composite-export', auth.authMiddleware, auth.requirePerm('asm:rp:export'), wrap((req, res) => {
  const rows = db.all(`SELECT r.*, m.name, m.student_no, m.college, m.major, m.grade FROM asm_reward_punish r
      JOIN mem_member m ON m.id=r.member_id
      WHERE r.is_deleted=0 AND r.in_composite_eval=1 AND r.status IN ('publicity','archived')
      ORDER BY r.member_id, r.id`);
  return csv(res, `zongce-${req.query.term || currentTerm()}.csv`, [
    { label: '学号', key: 'student_no' }, { label: '姓名', key: 'name' }, { label: '学院', key: 'college' },
    { label: '专业', key: 'major' }, { label: '年级', key: 'grade' },
    { label: '类型', get: (r) => dict.dictLabel('rp_type', r.type) },
    { label: '项目', get: (r) => dict.dictLabel('rp_code', r.code) },
    { label: '事由', key: 'title' }, { label: '建议加分', key: 'score_extra' },
    { label: '佐证材料', key: 'evidence' }, { label: '审核人', key: 'reviewer' }, { label: '审核时间', key: 'reviewed_at' },
    { label: '状态', key: 'status' },
  ], rows);
}));

/* ---- 功能⑫ 观察会员入门训练 ↔ 转正考核打通（主题讨论 3，36/49 楼：改名共识 + 训练数据做依据） ---- */

/** 观察期成员的训练侧量化指标：训练完成率 / 出勤 / 错题掌握 / 复盘 / 个人规划 / 考核分 */
function probationMetrics(memberId) {
  const total = Number(db.value('SELECT COUNT(*) AS c FROM trn_assignment WHERE member_id=?', [memberId]) || 0);
  const done = Number(db.value('SELECT COUNT(*) AS c FROM trn_assignment WHERE member_id=? AND status=\'done\'', [memberId]) || 0);
  const days = Number(db.value('SELECT COUNT(*) AS c FROM trn_checkin WHERE member_id=? AND is_deleted=0', [memberId]) || 0);
  const attend = Number(db.value("SELECT COUNT(*) AS c FROM trn_checkin WHERE member_id=? AND is_deleted=0 AND status IN ('present','late','leave')", [memberId]) || 0);
  const wrong = Number(db.value('SELECT COUNT(*) AS c FROM qb_wrong_book WHERE member_id=? AND is_deleted=0', [memberId]) || 0);
  const mastered = Number(db.value('SELECT COUNT(*) AS c FROM qb_wrong_book WHERE member_id=? AND is_deleted=0 AND is_mastered=1', [memberId]) || 0);
  const reviews = Number(db.value('SELECT COUNT(*) AS c FROM trn_review WHERE member_id=? AND is_deleted=0', [memberId]) || 0);
  const plans = Number(db.value('SELECT COUNT(*) AS c FROM trn_personal_plan WHERE member_id=? AND is_deleted=0', [memberId]) || 0);
  const approvedPlans = Number(db.value('SELECT COUNT(*) AS c FROM trn_personal_plan WHERE member_id=? AND is_deleted=0 AND status=\'approved\'', [memberId]) || 0);
  const asmScore = Number(db.value('SELECT final_total FROM asm_record WHERE member_id=? AND is_deleted=0 ORDER BY id DESC', [memberId]) || 0);
  const taskRate = total ? Number((done / total * 100).toFixed(1)) : 0;
  const attendRate = days ? Number((attend / days * 100).toFixed(1)) : 0;
  const masterRate = wrong ? Number((mastered / wrong * 100).toFixed(1)) : null;
  const reasons = [];
  let score = 0;
  score += Math.min(40, taskRate * 0.4); reasons.push(`训练任务完成率 ${taskRate}%（${done}/${total}）`);
  score += Math.min(20, attendRate * 0.2); reasons.push(`考勤达标率 ${attendRate}%（${days} 次记录）`);
  if (masterRate === null) { score += 10; reasons.push('错题本为空（题量少，酌情）'); } else { score += Math.min(20, masterRate * 0.2); reasons.push(`错题掌握率 ${masterRate}%（${mastered}/${wrong}）`); }
  if (reviews >= 2) { score += 10; reasons.push(`提交训练复盘 ${reviews} 篇`); } else reasons.push(`训练复盘偏少（${reviews} 篇）`);
  if (approvedPlans >= 1) { score += 10; reasons.push(`个人训练规划已确认 ${approvedPlans} 份`); } else reasons.push('缺少已确认的个人训练规划');
  if (asmScore) reasons.push(`最近一次考核 ${asmScore} 分`);
  const advice = score >= 80 ? 'promote' : score >= 60 ? 'extend' : 'quit';
  return { taskRate, tasksTotal: total, tasksDone: done, attendRate, checkinDays: days, wrong, mastered, masterRate,
    reviews, plans, approvedPlans, asmScore, indexScore: Number(score.toFixed(1)), advice, reasons };
}

router.get('/asm/probation/board', auth.authMiddleware, auth.requirePerm('asm:read'), wrap((req, res) => {
  const members = db.all("SELECT id,name,code,grade,dept_id,member_type,join_at,probation_end_at,tier FROM mem_member WHERE is_deleted=0 AND member_status='probation'");
  const today = new Date().toISOString().slice(0, 10);
  const rows = members.map((m) => {
    const met = probationMetrics(m.id);
    const remain = m.probation_end_at ? Math.round((new Date(m.probation_end_at) - new Date(today)) / 864e5) : null;
    return { ...m, member_id: m.id, tierLabel: dict.dictLabel('member_tier', m.tier || 'rookie'), remainDays: remain,
      overdueProbation: remain !== null && remain < 0, ...met };
  }).sort((a, b) => b.indexScore - a.indexScore);
  rows.forEach((r, i) => { r.rank = i + 1; });
  const ongoing = db.all("SELECT * FROM asm_observation WHERE is_deleted=0 AND status='ongoing'");
  return ok(res, {
    list: rows, total: rows.length,
    counters: { promote: rows.filter((r) => r.advice === 'promote').length, extend: rows.filter((r) => r.advice === 'extend').length, quit: rows.filter((r) => r.advice === 'quit').length,
      overdue: rows.filter((r) => r.overdueProbation).length, ongoingObserve: ongoing.length },
    note: '建议由训练完成率40%+考勤20%+错题掌握20%+复盘10%+个人规划10% 合成，仅供决策参考，最终由会长/指导老师确认',
  });
}));

/** 按训练表现落转正结论：promote 转正式 / extend 续观察 / quit 生成待审批退会异动 */
router.post('/asm/probation/:memberId/decide', auth.authMiddleware, auth.requirePerm('asm:apply'), wrap((req, res) => {
  required(req.body, ['decision']);
  const decision = req.body.decision;
  if (!['promote', 'extend', 'quit'].includes(decision)) throw new ApiError('处理动作只能是 promote / extend / quit', 40054);
  const m = one(db.get('SELECT * FROM mem_member WHERE id=? AND is_deleted=0', [req.params.memberId]), '会员不存在');
  const met = probationMetrics(m.id);
  const term = currentTerm();
  const note = String(req.body.note || '').trim();
  if (decision !== 'promote' && note.length < 4) throw new ApiError('延长观察或建议退会须填写说明（至少 4 个字）', 40099);
  const out = db.tx(() => {
    if (decision === 'promote') {
      db.update('mem_member', m.id, { member_type: 'formal', member_status: 'active', probation_end_at: null }, req.user);
      db.insert('asm_observation', { member_id: m.id, term_code: term, reason: `观察期训练综合 ${met.indexScore} 分`, status: 'graduated',
        reviewer: req.user.name, conclusion: note || '训练达标，转为正式会员', start_at: (m.join_at || '').slice(0, 10) }, req.user);
      return { memberStatus: 'active', memberType: 'formal' };
    }
    const end = new Date(Date.now() + (Number(req.body.extend_days) || 30) * 864e5).toISOString().slice(0, 10);
    if (decision === 'extend') {
      db.insert('asm_observation', { member_id: m.id, term_code: term, reason: note || `训练综合 ${met.indexScore} 分，暂缓转正`, start_at: today0(), end_at: end, status: 'ongoing', reviewer: req.user.name }, req.user);
      db.update('mem_member', m.id, { member_status: 'probation', probation_end_at: end }, req.user);
      return { memberStatus: 'probation', probation_end_at: end };
    }
    const cid = db.insert('mem_change', { member_id: m.id, change_type: 'inactivity', reason_type: 'other',
      reason: note || `观察期训练不达标（综合 ${met.indexScore} 分）`, evidence: JSON.stringify(met), applicant: req.user.name, status: 'pending' }, req.user);
    return { changeId: cid };
  });
  if (decision === 'promote') {
    db.run("UPDATE asm_observation SET status='graduated', conclusion=?, reviewer=? WHERE member_id=? AND status='ongoing'",
      [note || `训练综合 ${met.indexScore} 分，转为正式会员`, req.user.name, m.id]);
  }
  notify.push({ memberIds: [m.id], title: decision === 'promote' ? '恭喜转正' : decision === 'extend' ? '观察期延长' : '会籍异动待审批',
    content: decision === 'promote' ? `训练综合 ${met.indexScore} 分，转为正式会员。${note}` : decision === 'extend' ? `观察期延长至 ${out.probation_end_at}：${note}` : `已生成待审批的脱会/退会异动单：${note}`,
    msgType: 'assessment', bizRef: m.id, sender: req.user.name });
  audit.log(req.user, 'PROBATION_DECIDE', 'asmProbation', m.id, { after: { decision, metrics: met, note }, summary: `${m.name} 转正处理：${decision}` }, req);
  return ok(res, { memberId: m.id, decision, metrics: met, ...out });
}));

function today0() { return new Date().toISOString().slice(0, 10); }

module.exports = router;
module.exports.probationMetrics = probationMetrics;
