/**
 * W2 会员域：人员主数据、会员生命周期、招新流程、退会/除名异动、申诉、电子会员证
 * 设计原则（来自讨论区共识）：
 *  1) 会员身份 / 组织职务 / 系统角色 三层分离；
 *  2) 一律逻辑删除，绝不物理删除；
 *  3) 关键字段变更留痕；
 *  4) 敏感信息按角色脱敏；
 *  5) 部长只能看本部门（数据范围）。
 */
const express = require('express');
const db = require('../core/db');
const { ok, wrap, required, one, csv, pick, ApiError } = require('../core/http');
const auth = require('../core/auth');
const audit = require('../core/audit');
const dict = require('../core/dict');
const notify = require('../core/notify');

const router = express.Router();
const FULL_ROLES = ['super_admin', 'president', 'coach'];

const APPLY_FLOW = [
  { node: 'submitted', label: '线上报名', actor: '申请人' },
  { node: 'first_review', label: '资格初审（学号/年级/专业校验、查重）', actor: '部长' },
  { node: 'written', label: '笔试/机试', actor: '教练' },
  { node: 'interview', label: '面试评分', actor: '教练+会长' },
  { node: 'score', label: '综合评定（笔试40% + 面试60%）', actor: '教练' },
  { node: 'publicity', label: '录取公示（默认3天异议期，名单脱敏）', actor: '会长' },
  { node: 'confirm', label: '本人确认（含会费缴纳登记）', actor: '申请人' },
  { node: 'admitted', label: '录取入会：自动建档 + 电子会员证 + 观察期', actor: '系统' },
];
const WEIGHTS = { written: 0.4, interview: 0.6 };

function fullAccess(user) { return user && FULL_ROLES.includes(user.role); }

function mask(row, user) {
  if (!row) return row;
  const out = { ...row };
  if (fullAccess(user) || (user && String(user.memberId) === String(row.id))) return out;
  const hide = (v, keep) => (v ? String(v).slice(0, keep) + '*'.repeat(Math.max(0, String(v).length - keep)) : v);
  out.phone = hide(row.phone, 3);
  out.qq = hide(row.qq, 2);
  out.email = row.email ? String(row.email).replace(/^.(?=.+@)/, '*') : row.email;
  out.student_no = hide(row.student_no, 4);
  out.emergency_phone = row.emergency_phone ? '***' : row.emergency_phone;
  out._masked = true;
  return out;
}

const memberFields = ['name', 'student_no', 'college', 'major', 'grade', 'class_name', 'phone', 'email',
  'qq', 'avatar', 'gender', 'member_type', 'member_status', 'dept_id', 'position_code', 'direction',
  'rating', 'tags', 'join_at', 'probation_end_at', 'school_status', 'emergency_contact', 'emergency_phone', 'remark'];

/* ------------------------------------------------------------- 会员主数据 */

router.get('/members', auth.authMiddleware, auth.requirePerm('member:read'), wrap((req, res) => {
  const where = []; const params = [];
  if (req.query.memberType) { where.push('member_type=?'); params.push(req.query.memberType); }
  if (req.query.memberStatus) { where.push('member_status=?'); params.push(req.query.memberStatus); }
  if (req.query.deptId) { where.push('dept_id=?'); params.push(req.query.deptId); }
  if (req.query.grade) { where.push('grade=?'); params.push(req.query.grade); }
  const sc = auth.scopeFilter(req, { deptColumn: 'dept_id', memberColumn: 'id' });
  if (sc.length) { where.push(sc[0]); params.push(sc[1]); }
  const result = db.page('mem_member', {
    where, params, order: 'id ASC', query: req.query,
    keyword: req.query.keyword, keywordCols: ['name', 'student_no', 'code', 'major'],
  });
  result.list = result.list.map((r) => mask(r, req.user));
  return ok(res, result);
}));

router.get('/members/stats/overview', auth.authMiddleware, wrap((req, res) => {
  const byStatus = db.all('SELECT member_status AS k, COUNT(*) AS c FROM mem_member WHERE is_deleted=0 GROUP BY member_status');
  const byType = db.all('SELECT member_type AS k, COUNT(*) AS c FROM mem_member WHERE is_deleted=0 GROUP BY member_type');
  const byDept = db.all(`SELECT d.name AS dept, COUNT(m.id) AS c FROM org_dept d
      LEFT JOIN mem_member m ON m.dept_id=d.id AND m.is_deleted=0 AND m.member_status='active'
      WHERE d.is_deleted=0 GROUP BY d.id ORDER BY c DESC`);
  const byGrade = db.all("SELECT grade AS k, COUNT(*) AS c FROM mem_member WHERE is_deleted=0 GROUP BY grade ORDER BY grade DESC");
  return ok(res, {
    total: Number(db.value('SELECT COUNT(*) AS c FROM mem_member WHERE is_deleted=0') || 0),
    active: Number(db.value("SELECT COUNT(*) AS c FROM mem_member WHERE is_deleted=0 AND member_status='active'") || 0),
    probation: Number(db.value("SELECT COUNT(*) AS c FROM mem_member WHERE is_deleted=0 AND member_status='probation'") || 0),
    applying: Number(db.value("SELECT COUNT(*) AS c FROM mem_apply WHERE is_deleted=0 AND stage NOT IN ('admitted','rejected')") || 0),
    pendingChanges: Number(db.value("SELECT COUNT(*) AS c FROM mem_change WHERE is_deleted=0 AND status='pending'") || 0),
    byStatus: byStatus.map((r) => ({ ...r, label: dict.dictLabel('member_status', r.k) })),
    byType: byType.map((r) => ({ ...r, label: dict.dictLabel('member_type', r.k) })),
    byDept, byGrade,
  });
}));

router.get('/members/export', auth.authMiddleware, auth.requirePerm('member:export'), wrap((req, res) => {
  const rows = db.all('SELECT * FROM mem_member WHERE is_deleted=0 ORDER BY id ASC').map((r) => mask(r, req.user));
  return csv(res, 'members.csv', [
    { label: '会员编号', key: 'code' }, { label: '姓名', key: 'name' }, { label: '学号', key: 'student_no' },
    { label: '学院', key: 'college' }, { label: '专业', key: 'major' }, { label: '年级', key: 'grade' },
    { label: '会员类型', get: (r) => dict.dictLabel('member_type', r.member_type) },
    { label: '会籍状态', get: (r) => dict.dictLabel('member_status', r.member_status) },
    { label: '部门', get: (r) => (db.value('SELECT name FROM org_dept WHERE id=?', [r.dept_id]) || '—') },
    { label: '入会时间', key: 'join_at' }, { label: '手机号', key: 'phone' }, { label: '邮箱', key: 'email' },
    { label: '平台rating', key: 'rating' }, { label: '标签', key: 'tags' },
  ], rows);
}));

router.post('/members/import', auth.authMiddleware, auth.requirePerm('member:import'), wrap((req, res) => {
  const rows = Array.isArray(req.body.rows) ? req.body.rows : [];
  const created = []; const skipped = [];
  db.tx(() => {
    for (const r of rows) {
      if (!r.name) { skipped.push({ ...r, reason: '缺少姓名' }); continue; }
      if (r.student_no && db.get('SELECT id FROM mem_member WHERE student_no=?', [r.student_no])) {
        skipped.push({ ...r, reason: '学号已存在' }); continue;
      }
      const data = pick(r, memberFields);
      data.code = db.nextCode('mem_member', 'code', 'MEM');
      data.member_type = data.member_type || 'formal';
      data.member_status = data.member_status || 'active';
      data.join_at = data.join_at || new Date().toISOString().slice(0, 10);
      created.push({ id: db.insert('mem_member', data, req.user), name: data.name, code: data.code });
    }
  });
  audit.log(req.user, 'BATCH_IMPORT', 'members', null, { summary: `导入 ${created.length} 条，跳过 ${skipped.length} 条` }, req);
  return ok(res, { created, skipped, total: rows.length });
}));

router.get('/members/:id', auth.authMiddleware, auth.requirePerm('member:read'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM mem_member WHERE id=? AND is_deleted=0', [req.params.id]));
  const dept = row.dept_id ? db.get('SELECT id,name FROM org_dept WHERE id=?', [row.dept_id]) : null;
  return ok(res, { ...mask(row, req.user), dept, positions: db.all('SELECT * FROM org_appointment WHERE member_id=? AND is_deleted=0', [row.id]) });
}));

/** 会员全生命周期档案：只读聚合视图，数据不单独存储 */
router.get('/members/:id/profile', auth.authMiddleware, auth.requirePerm('member:read'), wrap((req, res) => {
  const id = req.params.id;
  const row = one(db.get('SELECT * FROM mem_member WHERE id=? AND is_deleted=0', [id]));
  const sub = (sql, p) => db.all(sql, p);
  return ok(res, {
    base: mask(row, req.user),
    apply: row.code ? db.get('SELECT * FROM mem_apply WHERE member_id=?', [row.id]) : null,
    appointments: sub('SELECT * FROM org_appointment WHERE member_id=? AND is_deleted=0 ORDER BY id DESC', [id]),
    assessments: sub('SELECT * FROM asm_record WHERE member_id=? AND is_deleted=0 ORDER BY term_code DESC', [id]),
    rewardPunish: sub('SELECT * FROM asm_reward_punish WHERE member_id=? AND is_deleted=0 ORDER BY id DESC', [id]),
    observations: sub('SELECT * FROM asm_observation WHERE member_id=? AND is_deleted=0', [id]),
    changes: sub('SELECT * FROM mem_change WHERE member_id=? AND is_deleted=0 ORDER BY id DESC', [id]),
    appeals: sub('SELECT * FROM mem_appeal WHERE member_id=? AND is_deleted=0 ORDER BY id DESC', [id]),
    certs: sub('SELECT * FROM mem_cert WHERE member_id=? AND is_deleted=0', [id]),
    training: {
      taskDone: Number(db.value("SELECT COUNT(*) AS c FROM trn_assignment WHERE member_id=? AND status='done'", [id]) || 0),
      taskTotal: Number(db.value('SELECT COUNT(*) AS c FROM trn_assignment WHERE member_id=?', [id]) || 0),
      attendance: sub('SELECT checkin_date, status FROM trn_checkin WHERE member_id=? AND is_deleted=0 ORDER BY checkin_date DESC LIMIT 60', [id]),
      scores: sub('SELECT platform, solved_count, rating, period FROM trn_score WHERE member_id=? AND is_deleted=0 ORDER BY id DESC LIMIT 30', [id]),
    },
    contests: sub(`SELECT c.name, c.contest_type, r.rank_no, r.medal, r.solved_count FROM ct_result r
        JOIN ct_contest c ON c.id=r.contest_id WHERE r.member_id=? AND r.is_deleted=0 ORDER BY r.id DESC`, [id]),
    camps: sub(`SELECT cp.name, cp.camp_type, s.attendance_rate, s.task_done_rate, s.test_score, s.conclusion
        FROM camp_summary s JOIN camp_camp cp ON cp.id=s.camp_id WHERE s.member_id=? AND s.is_deleted=0`, [id]),
    capability: db.get('SELECT * FROM pf_capability WHERE member_id=? AND is_deleted=0 ORDER BY id DESC LIMIT 1', [id]),
    mbti: db.get('SELECT * FROM pf_mbti WHERE member_id=? AND is_deleted=0 ORDER BY id DESC LIMIT 1', [id]),
    timeline: audit.timeline('members', id),
  });
}));

router.post('/members', auth.authMiddleware, auth.requirePerm('member:create'), wrap((req, res) => {
  required(req.body, ['name']);
  const data = pick(req.body, memberFields);
  if (data.student_no && db.get('SELECT id FROM mem_member WHERE student_no=? AND is_deleted=0', [data.student_no])) {
    throw new ApiError('学号已存在，禁止重复建档', 40011);
  }
  data.code = db.nextCode('mem_member', 'code', 'MEM');
  data.member_type = data.member_type || 'observer';
  data.member_status = data.member_status || 'probation';
  data.join_at = data.join_at || new Date().toISOString().slice(0, 10);
  const id = db.insert('mem_member', data, req.user);
  audit.log(req.user, 'CREATE', 'members', id, { after: data }, req);
  return ok(res, { id, code: data.code });
}));

router.patch('/members/:id', auth.authMiddleware, auth.requirePerm('member:update'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM mem_member WHERE id=? AND is_deleted=0', [req.params.id]));
  if (!fullAccess(req.user) && String(req.user.memberId) !== String(row.id)) {
    throw new ApiError('只能维护本人信息，其余请走管理员', 40302, 403);
  }
  const KEY_FIELDS = ['student_no', 'name', 'phone', 'member_type', 'dept_id', 'member_status'];
  const data = pick(req.body, memberFields);
  db.update('mem_member', row.id, data, req.user);
  const changedKeys = Object.keys(data).filter((k) => String(row[k]) !== String(data[k]));
  const needLog = changedKeys.some((k) => KEY_FIELDS.includes(k));
  audit.log(req.user, 'UPDATE', 'members', row.id,
    { before: needLog ? Object.fromEntries(changedKeys.map((k) => [k, row[k]])) : null,
      after: needLog ? Object.fromEntries(changedKeys.map((k) => [k, data[k]])) : { changed: changedKeys },
      summary: `修改字段：${changedKeys.join(',') || '无'}` }, req);
  return ok(res, { id: row.id, changed: changedKeys });
}));

/** 会籍状态联动电子会员证：退会/除名/毕业回收（注销）证件，恢复会籍则重新启用 */
function syncCert(memberId, status, user) {
  const revoked = ['withdrawn', 'expelled', 'graduated', 'suspended'].includes(status);
  const today = new Date().toISOString().slice(0, 10);
  db.all('SELECT id, revoked_at FROM mem_cert WHERE member_id=? AND is_deleted=0', [memberId]).forEach((c) => {
    if (revoked && !c.revoked_at) db.update('mem_cert', c.id, { revoked_at: today }, user);
    if (!revoked && c.revoked_at) db.update('mem_cert', c.id, { revoked_at: null }, user);
  });
}

/** 状态变更（停权/恢复/转正式/毕业转荣誉），必须写理由 */
router.patch('/members/:id/status', auth.authMiddleware, auth.requirePerm('member:status'), wrap((req, res) => {
  required(req.body, ['member_status', 'reason']);
  dict.validate('member_status', req.body.member_status);
  const row = one(db.get('SELECT * FROM mem_member WHERE id=? AND is_deleted=0', [req.params.id]));
  db.update('mem_member', row.id, { member_status: req.body.member_status, remark: `${row.remark || ''}\n[${new Date().toISOString().slice(0, 10)}] ${req.body.reason}`.trim() }, req.user);
  syncCert(row.id, req.body.member_status, req.user);
  audit.log(req.user, 'CHANGE_STATUS', 'members', row.id, { before: { status: row.member_status }, after: { status: req.body.member_status }, summary: req.body.reason }, req);
  notify.push({ memberIds: [row.id], title: '会籍状态变更', content: `你的会籍状态由「${dict.dictLabel('member_status', row.member_status)}」变更为「${dict.dictLabel('member_status', req.body.member_status)}」，原因：${req.body.reason}`, msgType: 'system', bizRef: row.id, sender: req.user.name });
  return ok(res, { id: row.id });
}));

router.delete('/members/:id', auth.authMiddleware, auth.requirePerm('member:delete'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM mem_member WHERE id=? AND is_deleted=0', [req.params.id]));
  db.softDelete('mem_member', row.id, req.user);
  audit.log(req.user, 'SOFT_DELETE', 'members', row.id, { before: row, summary: '逻辑删除，保留历史档案' }, req);
  return ok(res, { id: row.id, note: '仅逻辑删除，数据永久留存' });
}));

/* --------------------------------------------------------------- 招新流程 */

router.get('/applies/flow', auth.authMiddleware, wrap((req, res) => ok(res, { nodes: APPLY_FLOW, weights: WEIGHTS })));

router.get('/applies/dedup-check', auth.authMiddleware, auth.requirePerm('apply:read'), wrap((req, res) => {
  const exist = req.query.student_no ? db.get('SELECT id,name,stage FROM mem_apply WHERE student_no=? AND is_deleted=0', [req.query.student_no]) : null;
  const member = req.query.student_no ? db.get('SELECT id,name,member_status FROM mem_member WHERE student_no=? AND is_deleted=0', [req.query.student_no]) : null;
  return ok(res, { duplicated: !!(exist || member), exist, member });
}));

router.get('/applies', auth.authMiddleware, auth.requirePerm('apply:read'), wrap((req, res) => {
  const where = []; const params = [];
  if (req.query.stage) { where.push('stage=?'); params.push(req.query.stage); }
  const result = db.page('mem_apply', { where, params, order: 'total_score DESC, id DESC', query: req.query, keyword: req.query.keyword, keywordCols: ['name', 'student_no', 'college'] });
  if (!fullAccess(req.user)) result.list = result.list.map((r) => ({ ...r, phone: undefined, email: undefined, student_no: String(r.student_no || '').replace(/.(?=.{4})/g, '*') }));
  return ok(res, result);
}));

router.get('/applies/:id', auth.authMiddleware, auth.requirePerm('apply:read'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM mem_apply WHERE id=? AND is_deleted=0', [req.params.id]));
  return ok(res, { ...row, logs: db.all('SELECT * FROM mem_apply_log WHERE apply_id=? ORDER BY id ASC', [row.id]), flow: APPLY_FLOW });
}));

router.post('/applies', auth.authMiddleware, wrap((req, res) => {
  required(req.body, ['name', 'student_no', 'phone']);
  const dup = db.get('SELECT id FROM mem_apply WHERE student_no=? AND is_deleted=0 AND stage NOT IN (\'rejected\')', [req.body.student_no]);
  const data = pick(req.body, ['name', 'student_no', 'college', 'major', 'grade', 'phone', 'email', 'direction', 'source', 'self_intro']);
  data.apply_no = db.nextCode('mem_apply', 'apply_no', 'AP', 5);
  data.stage = 'submitted';
  data.duplicate_flag = dup ? 1 : 0;
  const id = db.insert('mem_apply', data, req.user);
  db.insert('mem_apply_log', { apply_id: id, node: 'submitted', operator: req.body.name, action: '提交报名', opinion: dup ? '命中查重，需人工核实' : null }, req.user);
  audit.log(req.user, 'CREATE', 'applies', id, { after: data }, req);
  return ok(res, { id, applyNo: data.apply_no, duplicate: !!dup });
}));

function stageMove(applyId, from, to) {
  const row = one(db.get('SELECT * FROM mem_apply WHERE id=? AND is_deleted=0', [applyId]));
  if (from && row.stage !== from) throw new ApiError(`当前流程节点为「${dict.dictLabel('apply_stage', row.stage)}」，不能执行该操作`, 40020);
  return { row, to };
}
function writeLog(applyId, node, user, action, opinion) {
  db.insert('mem_apply_log', { apply_id: applyId, node, operator: user.name, action, opinion }, user);
}

router.post('/applies/:id/first-review', auth.authMiddleware, auth.requirePerm('apply:review'), wrap((req, res) => {
  required(req.body, ['pass']);
  const { row } = stageMove(req.params.id, 'submitted', null);
  const stage = req.body.pass ? 'written' : 'rejected';
  db.update('mem_apply', row.id, {
    stage, first_review_by: req.user.name, first_review_opinion: req.body.opinion || null,
    first_review_at: new Date().toISOString().slice(0, 19).replace('T', ' '),
    reject_reason: req.body.pass ? row.reject_reason : (req.body.opinion || '资格初审未通过'),
  }, req.user);
  writeLog(row.id, 'first_review', req.user, req.body.pass ? '初审通过' : '初审淘汰', req.body.opinion);
  notify.push({ memberIds: [], title: '报名资格初审结果', content: `你的招新报名初审${req.body.pass ? '通过，请留意笔试安排' : '未通过：' + (req.body.opinion || '')}`, msgType: 'admission', bizRef: row.id, sender: req.user.name });
  return ok(res, { id: row.id, stage });
}));

router.post('/applies/:id/score', auth.authMiddleware, auth.requirePerm('apply:score'), wrap((req, res) => {
  const { row } = stageMove(req.params.id, null, null);
  const written = req.body.written === undefined ? row.written_score : Number(req.body.written);
  const interview = req.body.interview === undefined ? row.interview_score : Number(req.body.interview);
  const total = Number(((written || 0) * WEIGHTS.written + (interview || 0) * WEIGHTS.interview).toFixed(2));
  db.update('mem_apply', row.id, { written_score: written, interview_score: interview, total_score: total, stage: 'score' }, req.user);
  const ranked = db.all("SELECT id FROM mem_apply WHERE is_deleted=0 AND stage NOT IN ('rejected') AND total_score IS NOT NULL ORDER BY total_score DESC");
  ranked.forEach((r, i) => db.update('mem_apply', r.id, { rank_no: i + 1 }, req.user));
  writeLog(row.id, 'score', req.user, '录入成绩', `笔试${written} 面试${interview} 综合${total}`);
  return ok(res, { id: row.id, written, interview, total, rank: ranked.findIndex((r) => r.id === row.id) + 1 });
}));

router.post('/applies/:id/publicity', auth.authMiddleware, auth.requirePerm('apply:publicity'), wrap((req, res) => {
  const { row } = stageMove(req.params.id, null, null);
  const days = Number(req.body.days || 3);
  const start = new Date(); const end = new Date(Date.now() + days * 864e5);
  const f = (d) => d.toISOString().slice(0, 10);
  db.update('mem_apply', row.id, { stage: 'publicity', publicity_round: req.body.round || '第一批', publicity_start: f(start), publicity_end: f(end) }, req.user);
  writeLog(row.id, 'publicity', req.user, '发布录取公示', `公示期 ${f(start)} ~ ${f(end)}（${days} 天异议期）`);
  const count = notify.pushToRoles({ roles: ['member', 'observer', 'director', 'coach'], title: `录取公示（${req.body.round || '第一批'}）`, content: `拟录取：${row.name}（${String(row.student_no || '').replace(/.(?=.{4})/g, '*')}）综合成绩 ${row.total_score}。公示至 ${f(end)}，如有异议请提交申诉。`, msgType: 'publicity', bizRef: row.id, sender: req.user.name });
  audit.log(req.user, 'PUBLICITY', 'applies', row.id, { summary: `公示 ${days} 天，触达 ${count} 人` }, req);
  return ok(res, { id: row.id, publicityEnd: f(end), touched: count });
}));

router.post('/applies/:id/confirm', auth.authMiddleware, wrap((req, res) => {
  const { row } = stageMove(req.params.id, 'publicity', null);
  db.update('mem_apply', row.id, { stage: 'confirm', confirm_at: new Date().toISOString().slice(0, 19).replace('T', ' '), fee_paid: req.body.fee_paid ? 1 : 0 }, req.user);
  writeLog(row.id, 'confirm', req.user, '本人确认录取', req.body.fee_paid ? '已缴会费' : null);
  return ok(res, { id: row.id, stage: 'confirm' });
}));

router.post('/applies/:id/admit', auth.authMiddleware, auth.requirePerm('apply:admit'), wrap((req, res) => {
  const { row } = stageMove(req.params.id, 'confirm', null);
  const result = db.tx(() => {
    const probationDays = Number(req.body.probation_days || 45);
    const joinAt = new Date().toISOString().slice(0, 10);
    const probationEnd = new Date(Date.now() + probationDays * 864e5).toISOString().slice(0, 10);
    const memberId = db.insert('mem_member', {
      code: db.nextCode('mem_member', 'code', 'MEM'), name: row.name, student_no: row.student_no,
      college: row.college, major: row.major, grade: row.grade, phone: row.phone, email: row.email,
      member_type: 'observer', member_status: 'probation', dept_id: req.body.dept_id || null,
      direction: row.direction, join_at: joinAt, probation_end_at: probationEnd, school_status: 'studying',
      remark: `由招新报名 ${row.apply_no} 自动建档`,
    }, req.user);
    const certNo = `ICPC-${new Date().getFullYear()}-${String(memberId).padStart(4, '0')}`;
    db.insert('mem_cert', { member_id: memberId, cert_no: certNo, qr_payload: `icpc-member:${certNo}:${row.student_no}`, issued_at: new Date().toISOString().slice(0, 19).replace('T', ' ') }, req.user);
    db.update('mem_apply', row.id, { stage: 'admitted', member_id: memberId }, req.user);
    if (req.body.create_account !== false && row.phone) {
      const username = row.student_no || `m${memberId}`;
      if (!db.get('SELECT id FROM sys_user WHERE username=?', [username])) {
        db.insert('sys_user', { username, password_hash: auth.hashPassword('123456'), real_name: row.name, member_id: memberId, role_code: 'observer', status: 'active' }, req.user);
      }
    }
    writeLog(row.id, 'admitted', req.user, '录取入会', `会员编号建档，电子会员证 ${certNo}`);
    notify.push({ memberIds: [memberId], title: '欢迎加入 ICPC 协会', content: `你已被录取为观察会员（试用期至 ${probationEnd}），电子会员证号 ${certNo}，请登录系统确认信息。`, msgType: 'admission', bizRef: memberId, sender: req.user.name });
    return { memberId, certNo, probationEnd };
  });
  audit.log(req.user, 'ADMIT', 'applies', row.id, { after: result, summary: `录取并建档 ${result.memberId}` }, req);
  return ok(res, { applyId: row.id, ...result });
}));

router.post('/applies/:id/reject', auth.authMiddleware, auth.requirePerm('apply:review'), wrap((req, res) => {
  const { row } = stageMove(req.params.id, null, null);
  db.update('mem_apply', row.id, { stage: 'rejected', reject_reason: req.body.reason || '未通过选拔' }, req.user);
  writeLog(row.id, 'rejected', req.user, '淘汰', req.body.reason);
  return ok(res, { id: row.id, stage: 'rejected' });
}));

/* ------------------------------------------------------- 退会 / 除名异动 */

const CHANGE_FIELDS = ['member_id', 'change_type', 'reason_type', 'reason', 'evidence', 'applicant', 'status'];

router.get('/changes', auth.authMiddleware, auth.requirePerm('member:read'), wrap((req, res) => {
  const where = []; const params = [];
  if (req.query.status) { where.push('status=?'); params.push(req.query.status); }
  if (req.query.changeType) { where.push('change_type=?'); params.push(req.query.changeType); }
  const sc = auth.scopeFilter(req, { deptColumn: 'dept_id', memberColumn: 'member_id' });
  if (sc.length && req.user.scope !== 'all') { where.push(sc[0]); params.push(sc[1]); }
  const result = db.page('mem_change', { where, params, order: 'id DESC', query: req.query });
  result.list = result.list.map((r) => ({ ...r, member: db.get('SELECT id,name,code,member_status,dept_id FROM mem_member WHERE id=?', [r.member_id]), typeLabel: dict.dictLabel('change_type', r.change_type) }));
  return ok(res, result);
}));

router.post('/changes', auth.authMiddleware, auth.requirePerm('change:create'), wrap((req, res) => {
  required(req.body, ['member_id', 'change_type', 'reason']);
  dict.validate('change_type', req.body.change_type);
  const member = one(db.get('SELECT * FROM mem_member WHERE id=? AND is_deleted=0', [req.body.member_id]));
  if (req.body.change_type === 'expel' && !req.body.evidence) throw new ApiError('违规除名必须附佐证材料', 40021);
  const data = pick(req.body, CHANGE_FIELDS);
  data.applicant = data.applicant || req.user.name;
  data.status = 'pending';
  const id = db.insert('mem_change', data, req.user);
  audit.log(req.user, 'CREATE', 'changes', id, { after: data, summary: `发起${dict.dictLabel('change_type', data.change_type)}` }, req);
  notify.pushToRoles({ roles: ['president', 'coach'], title: '待审批的会籍异动', content: `${member.name} 的「${dict.dictLabel('change_type', data.change_type)}」申请待审批：${data.reason}`, msgType: 'system', bizRef: id, sender: req.user.name });
  return ok(res, { id });
}));

router.post('/changes/:id/director-review', auth.authMiddleware, auth.requirePerm('change:review'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM mem_change WHERE id=? AND status=\'pending\'', [req.params.id]));
  db.update('mem_change', row.id, { director_review_by: req.user.name, status: req.body.pass ? 'director_passed' : 'rejected' }, req.user);
  audit.log(req.user, 'DIRECTOR_REVIEW', 'changes', row.id, { summary: req.body.pass ? '部长复核通过' : '部长复核驳回' }, req);
  return ok(res, { id: row.id, status: req.body.pass ? 'director_passed' : 'rejected' });
}));

router.post('/changes/:id/approve', auth.authMiddleware, auth.requirePerm('change:approve'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM mem_change WHERE id=? AND is_deleted=0', [req.params.id]));
  if (row.status === 'pending' && !req.body.skip_review) {
    throw new ApiError('请先由部长复核（协会规模小时可传 skip_review=true 由会长/指导老师直接审批）', 40024);
  }
  if (row.status === 'approved') throw new ApiError('该异动单已审批完成', 40025);
  const member = one(db.get('SELECT * FROM mem_member WHERE id=?', [row.member_id]));
  const appealDays = Number(req.body.appeal_days || 7);
  const deadline = new Date(Date.now() + appealDays * 864e5).toISOString().slice(0, 10);
  const targetStatus = { voluntary_withdraw: 'withdrawn', expel: 'expelled', inactivity: 'withdrawn', graduate: 'graduated', reinstate: 'active' }[row.change_type];
  const out = db.tx(() => {
    db.update('mem_change', row.id, { status: 'approved', approve_by: req.user.name, approved_at: new Date().toISOString().slice(0, 19).replace('T', ' '), appeal_deadline: deadline, permission_revoked: targetStatus !== 'active' ? 1 : 0, asset_returned: req.body.asset_returned ? 1 : 0, archived_at: new Date().toISOString().slice(0, 19).replace('T', ' ') }, req.user);
    db.update('mem_member', member.id, { member_status: targetStatus, withdraw_reason: row.reason_type || row.reason }, req.user);
    if (targetStatus !== 'active') {
      syncCert(member.id, targetStatus, req.user);
      const appt = db.all('SELECT * FROM org_appointment WHERE member_id=? AND status=\'active\'', [member.id]);
      appt.forEach((a) => db.update('org_appointment', a.id, { status: 'revoked', ended_at: new Date().toISOString().slice(0, 10) }, req.user));
      const u = db.get('SELECT id FROM sys_user WHERE member_id=?', [member.id]);
      if (u) db.update('sys_user', u.id, { status: row.change_type === 'expel' ? 'disabled' : 'inactive' }, req.user);
    }
    if (targetStatus === 'graduated') db.update('mem_member', member.id, { member_type: 'honorary' }, req.user);
    if (targetStatus === 'active') syncCert(member.id, 'active', req.user); // 恢复会籍 → 重新启用证件
    notify.push({ memberIds: [member.id], title: `会籍异动审批结果：${dict.dictLabel('change_type', row.change_type)}`, content: `申请已批准，可在 ${deadline} 前提出申诉。事由：${row.reason}`, msgType: 'system', bizRef: row.id, sender: req.user.name });
    return { memberStatus: targetStatus, appealDeadline: deadline };
  });
  audit.log(req.user, 'APPROVE', 'changes', row.id, { before: { memberStatus: member.member_status }, after: out, summary: '审批通过并回收权限' }, req);
  return ok(res, { id: row.id, ...out });
}));

/* ------------------------------------------------------------------- 申诉 */

router.get('/appeals', auth.authMiddleware, auth.requirePerm('appeal:read'), wrap((req, res) => {
  const where = []; const params = [];
  if (req.query.status) { where.push('status=?'); params.push(req.query.status); }
  const sc = auth.scopeFilter(req, { deptColumn: 'dept_id', memberColumn: 'member_id' });
  if (req.user.scope === 'self') { where.push(sc[0]); params.push(sc[1]); }
  return ok(res, db.page('mem_appeal', { where, params, order: 'id DESC', query: req.query }));
}));

router.post('/appeals', auth.authMiddleware, wrap((req, res) => {
  required(req.body, ['target_type', 'target_id', 'reason']);
  dict.validate('appeal_target', req.body.target_type);
  const data = pick(req.body, ['target_type', 'target_id', 'reason', 'evidence']);
  data.member_id = req.body.member_id || req.user.memberId;
  if (!data.member_id) throw new ApiError('当前账号未绑定会员，无法提交申诉', 40022);
  data.applicant = req.user.name;
  data.status = 'pending';
  data.deadline = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
  const id = db.insert('mem_appeal', data, req.user);
  audit.log(req.user, 'CREATE', 'appeals', id, { after: data }, req);
  notify.pushToRoles({ roles: ['president', 'coach'], title: '收到新申诉', content: `${data.applicant} 对「${dict.dictLabel('appeal_target', data.target_type)}」提交申诉，请于 ${data.deadline} 前处理`, msgType: 'system', bizRef: id, sender: req.user.name });
  return ok(res, { id, deadline: data.deadline });
}));

router.post('/appeals/:id/handle', auth.authMiddleware, auth.requirePerm('appeal:handle'), wrap((req, res) => {
  required(req.body, ['result', 'opinion']);
  const row = one(db.get('SELECT * FROM mem_appeal WHERE id=? AND status=\'pending\'', [req.params.id]));
  db.update('mem_appeal', row.id, { handler: req.user.name, handle_opinion: req.body.opinion, handle_result: req.body.result, status: 'handled', handled_at: new Date().toISOString().slice(0, 19).replace('T', ' ') }, req.user);
  audit.log(req.user, 'HANDLE', 'appeals', row.id, { after: req.body, summary: `申诉处理：${req.body.result}` }, req);
  notify.push({ memberIds: [row.member_id], title: '申诉处理结果', content: `${req.body.opinion}（结论：${req.body.result}）`, msgType: 'system', bizRef: row.id, sender: req.user.name });
  return ok(res, { id: row.id, status: 'handled' });
}));

/* ----------------------------------------------------------- 电子会员证 */

router.get('/certs', auth.authMiddleware, auth.requirePerm('member:read'), wrap((req, res) => {
  const page = db.page('mem_cert', { query: req.query, order: 'id DESC' });
  const ids = [...new Set(page.list.map((r) => r.member_id).filter(Boolean))];
  const map = new Map(ids.length
    ? db.all(`SELECT id, name, code, member_status FROM mem_member WHERE id IN (${ids.map(() => '?').join(',')})`, ids).map((m) => [m.id, m])
    : []);
  page.list = page.list.map((r) => ({ ...r, member_name: (map.get(r.member_id) || {}).name || `#${r.member_id}`, member_code: (map.get(r.member_id) || {}).code || '-', member_status: (map.get(r.member_id) || {}).member_status || '-' }));
  ok(res, page);
}));

router.post('/certs/:id/download', auth.authMiddleware, wrap((req, res) => {
  const row = one(db.get('SELECT * FROM mem_cert WHERE id=?', [req.params.id]));
  if (row.member_id !== req.user.memberId && !fullAccess(req.user)) throw new ApiError('无权下载他人会员证', 40303, 403);
  db.update('mem_cert', row.id, { download_count: (row.download_count || 0) + 1 }, req.user);
  audit.log(req.user, 'DOWNLOAD', 'certs', row.id, { summary: '下载电子会员证' }, req);
  return ok(res, { certNo: row.cert_no, qrPayload: row.qr_payload, issuedAt: row.issued_at });
}));

module.exports = router;
module.exports.__flow = APPLY_FLOW;
