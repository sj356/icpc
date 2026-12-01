/**
 * W6-B 组队域：正式/临时队伍、队长任命、三人席位、入队审批、
 * 基于能力标签与知识点的互补度评分与推荐（人工最终决定）。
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
const MAX_SEATS = 3;

/** 候选能力画像：优先取最新一期能力数据，缺失时回退到平台 rating 与题量 */
function capabilityOf(memberId) {
  const cap = db.get('SELECT * FROM pf_capability WHERE member_id=? AND is_deleted=0 ORDER BY id DESC LIMIT 1', [memberId]);
  const m = db.get('SELECT * FROM mem_member WHERE id=?', [memberId]);
  const solved = Number(db.value('SELECT COALESCE(SUM(solved_count),0) AS c FROM trn_score WHERE member_id=?', [memberId]) || 0);
  const dims = db.jsonCol(cap, 'dims', {});
  return {
    memberId, name: m ? m.name : null, code: m ? m.code : null, grade: m ? m.grade : null,
    deptId: m ? m.dept_id : null, status: m ? m.member_status : null, tags: m ? m.tags : null,
    rating: (cap && cap.rating) || (m ? m.rating : null), solved,
    dims, weak: db.jsonCol(cap, 'weak_points', []), strong: db.jsonCol(cap, 'strong_points', []),
    contestCount: Number(db.value('SELECT COUNT(*) AS c FROM ct_result WHERE member_id=?', [memberId]) || 0),
  };
}

function topDim(c) {
  const entries = Object.entries(c.dims || {}).sort((a, b) => Number(b[1]) - Number(a[1]));
  return entries.length ? entries[0] : ['未标注', 0];
}

/* ------------------------------------------------------------------ 队伍 */

router.get('/teams', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const where = []; const params = [];
  if (req.query.teamType) { where.push('team_type=?'); params.push(req.query.teamType); }
  if (req.query.status) { where.push('status=?'); params.push(req.query.status); }
  if (req.query.termCode) { where.push('term_code=?'); params.push(req.query.termCode); }
  const result = db.page('team_team', { where, params, order: 'id DESC', query: req.query, keyword: req.query.keyword, keywordCols: ['name', 'code'] });
  result.list = result.list.map((t) => ({ ...t, members: teamMembers(t.id), memberCount: teamMembers(t.id).filter((m) => m.status === 'active').length }));
  return ok(res, result);
}));

function teamMembers(teamId) {
  return db.all(`SELECT tm.*, m.name, m.code, m.grade, m.rating FROM team_member tm
      JOIN mem_member m ON m.id=tm.member_id WHERE tm.team_id=? ORDER BY tm.seat`, [teamId])
    .map((r) => ({ ...r, capability: topDim(capabilityOf(r.member_id)) }));
}

/** 互补度评分：三人最强知识点是否互不重叠 + 总题量 + rating 均衡度 */
function matchScore(members) {
  const active = members.filter((m) => m.status === 'active');
  if (!active.length) return 0;
  const caps = active.map((m) => capabilityOf(m.member_id));
  const primary = caps.map((c) => topDim(c)[0]);
  const distinct = new Set(primary).size;
  const coverage = distinct / MAX_SEATS * 40;
  const volume = Math.min(caps.reduce((a, c) => a + c.solved, 0) / 300, 1) * 30;
  const ratings = caps.map((c) => Number(c.rating)).filter((r) => !Number.isNaN(r));
  const balance = ratings.length >= 2 ? Math.max(0, 20 - (Math.max(...ratings) - Math.min(...ratings)) / 200 * 20) : 15;
  const experience = Math.min(caps.reduce((a, c) => a + c.contestCount, 0) / 3, 1) * 10;
  return Number((coverage + volume + balance + experience).toFixed(1));
}

router.get('/teams/match-score', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const ids = String(req.query.members || '').split(',').filter(Boolean).map(Number);
  const fake = ids.map((id, i) => ({ member_id: id, status: 'active', seat: i + 1 }));
  return ok(res, { score: matchScore(fake), members: fake.map((f) => capabilityOf(f.member_id)) });
}));

router.post('/teams', auth.authMiddleware, auth.requirePerm('team:create'), wrap((req, res) => {
  required(req.body, ['name']);
  const data = { code: db.nextCode('team_team', 'code', 'TM', 4), name: req.body.name,
    team_type: req.body.team_type || 'formal', contest_type: req.body.contest_type || null,
    captain_member_id: req.body.captain_member_id || null, term_code: req.body.term_code || currentTerm(), status: 'forming' };
  const id = db.tx(() => {
    const tid = db.insert('team_team', data, req.user);
    if (data.captain_member_id) {
      db.insert('team_member', { team_id: tid, member_id: data.captain_member_id, seat: 1, role: 'captain' }, req.user);
    }
    return tid;
  });
  audit.log(req.user, 'CREATE', 'teams', id, { after: data }, req);
  return ok(res, { id, code: data.code });
}));

/** 入队（含审批）：席位上限 3、成员状态校验、重复入队校验 */
router.post('/teams/:id/members', auth.authMiddleware, auth.requirePerm('team:update'), wrap((req, res) => {
  required(req.body, ['member_id']);
  const t = one(db.get('SELECT * FROM team_team WHERE id=? AND is_deleted=0', [req.params.id]));
  const m = one(db.get('SELECT * FROM mem_member WHERE id=? AND is_deleted=0', [req.body.member_id]), '会员不存在');
  if (!['active', 'probation'].includes(m.member_status)) throw new ApiError(`会员当前状态为「${m.member_status}」，不能入队`, 40070);
  const active = db.all("SELECT * FROM team_member WHERE team_id=? AND status='active' AND is_deleted=0", [t.id]);
  if (active.some((a) => a.member_id === m.id)) throw new ApiError('该会员已在本队', 40071);
  if (active.length >= MAX_SEATS) throw new ApiError(`队伍席位已满（上限 ${MAX_SEATS} 人）`, 40072);
  const others = db.all(`SELECT tm.team_id, tp.name FROM team_member tm JOIN team_team tp ON tp.id=tm.team_id
      WHERE tm.member_id=? AND tm.status='active' AND tm.team_id!=? AND tp.term_code=?`, [m.id, t.id, t.term_code]);
  if (others.length && !req.body.force) throw new ApiError(`${m.name} 同期已在「${others.map((o) => o.name).join('、')}」队中，如需跨队请传 force=true`, 40073);
  const seat = (Math.max(...[0, ...active.map((a) => a.seat || 0)]) + 1);
  const needApprove = req.body.need_approve === true || m.member_status === 'probation';
  const id = db.insert('team_member', { team_id: t.id, member_id: m.id, seat, role: seat === 1 ? 'captain' : 'member', status: needApprove ? 'pending' : 'active' }, req.user);
  if (!needApprove) {
    const list = teamMembers(t.id);
    db.update('team_team', t.id, { match_score: matchScore(list), status: list.filter((x) => x.status === 'active').length >= MAX_SEATS ? 'confirmed' : 'forming' }, req.user);
  }
  audit.log(req.user, 'ADD_MEMBER', 'teams', t.id, { after: { memberId: m.id, seat, needApprove }, summary: `${m.name} 入队席位 ${seat}` }, req);
  notify.push({ memberIds: [m.id], title: `队伍邀请：${t.name}`, content: needApprove ? '你被加入队伍，等待审批确认。' : `你已加入「${t.name}」，席位 ${seat}。`, msgType: 'system', bizRef: t.id, sender: req.user.name });
  return ok(res, { id, seat, status: needApprove ? 'pending' : 'active' });
}));

router.post('/teams/members/:mid/confirm', auth.authMiddleware, auth.requirePerm('team:update'), wrap((req, res) => {
  const tm = one(db.get("SELECT * FROM team_member WHERE id=? AND status='pending'", [req.params.mid]));
  const t = one(db.get('SELECT * FROM team_team WHERE id=?', [tm.team_id]));
  db.update('team_member', tm.id, { status: req.body.pass === false ? 'rejected' : 'active', left_at: req.body.pass === false ? new Date().toISOString().slice(0, 10) : null }, req.user);
  if (req.body.pass !== false) {
    const list = teamMembers(t.id);
    db.update('team_team', t.id, { match_score: matchScore(list), status: list.filter((x) => x.status === 'active').length >= MAX_SEATS ? 'confirmed' : 'forming' }, req.user);
  }
  return ok(res, { id: tm.id, status: req.body.pass === false ? 'rejected' : 'active' });
}));

router.delete('/teams/:id/members/:memberId', auth.authMiddleware, auth.requirePerm('team:update'), wrap((req, res) => {
  const tm = one(db.get("SELECT * FROM team_member WHERE team_id=? AND member_id=? AND status='active'", [req.params.id, req.params.memberId]));
  db.update('team_member', tm.id, { status: 'left', left_at: new Date().toISOString().slice(0, 10) }, req.user);
  const t = one(db.get('SELECT * FROM team_team WHERE id=?', [req.params.id]));
  const list = teamMembers(t.id);
  db.update('team_team', t.id, { match_score: matchScore(list), status: 'forming' }, req.user);
  audit.log(req.user, 'REMOVE_MEMBER', 'teams', t.id, { after: { memberId: tm.member_id }, summary: '队员离队，保留历史' }, req);
  return ok(res, { id: tm.id, remaining: list.filter((x) => x.status === 'active').length });
}));

router.post('/teams/:id/captain', auth.authMiddleware, auth.requirePerm('team:update'), wrap((req, res) => {
  required(req.body, ['member_id']);
  const t = one(db.get('SELECT * FROM team_team WHERE id=? AND is_deleted=0', [req.params.id]));
  const tm = one(db.get("SELECT * FROM team_member WHERE team_id=? AND member_id=? AND status='active'", [t.id, req.body.member_id]), '该会员不在队中');
  db.all("SELECT * FROM team_member WHERE team_id=? AND role='captain'", [t.id]).forEach((r) => db.update('team_member', r.id, { role: 'member' }, req.user));
  db.update('team_member', tm.id, { role: 'captain' }, req.user);
  db.update('team_team', t.id, { captain_member_id: tm.member_id }, req.user);
  audit.log(req.user, 'SET_CAPTAIN', 'teams', t.id, { after: { memberId: tm.member_id } }, req);
  return ok(res, { teamId: t.id, captainId: tm.member_id });
}));

/* ---------------------------------------------------------------- 推荐 */

/** 为某队/队长推荐互补候选：覆盖未涉及的知识点 + 时间(年级) + 历史成绩 */
router.get('/teams/recommend', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const t = req.params.teamId ? one(db.get('SELECT * FROM team_team WHERE id=?', [req.params.teamId])) : null;
  const current = t ? teamMembers(t.id).filter((m) => m.status === 'active') : [];
  const covered = new Set(current.map((m) => topDim(capabilityOf(m.member_id))[0]));
  const pool = db.all("SELECT id FROM mem_member WHERE is_deleted=0 AND member_status='active'").map((r) => r.id);
  const scored = pool
    .filter((id) => !current.some((c) => c.member_id === id))
    .map((id) => {
      const cap = capabilityOf(id);
      const dim = topDim(cap);
      const reasons = [];
      let score = 0;
      if (!covered.has(dim[0]) && dim[0] !== '未标注') { score += 40; reasons.push(`可补强方向：${dim[0]}`); }
      if (cap.solved >= 100) { score += 20; reasons.push(`累计通过 ${cap.solved} 题`); } else if (cap.solved > 0) { score += 10; reasons.push(`累计通过 ${cap.solved} 题`); }
      if (cap.contestCount > 0) { score += 15; reasons.push(`参赛经历 ${cap.contestCount} 次`); }
      const rt = Number(cap.rating);
      if (!Number.isNaN(rt)) { score += Math.min(rt / 2000 * 15, 15); reasons.push(`平台 rating ${rt}`); }
      if (current.length && cap.grade && current.some((c) => capabilityOf(c.member_id).grade && cap.grade !== capabilityOf(c.member_id).grade)) { score += 10; reasons.push('年级错开，时间冲突概率低'); }
      if (cap.tags) reasons.push(`标签：${cap.tags}`);
      return { candidate_member_id: id, candidate: cap, score: Number(score.toFixed(1)), reasons };
    }).sort((a, b) => b.score - a.score).slice(0, Number(req.query.limit || 5));
  if (req.body && req.body.save !== false && t) {
    scored.forEach((s) => db.insert('team_recommend', { team_id: t.id, captain_member_id: t.captain_member_id, candidate_member_id: s.candidate_member_id, score: s.score, reasons: JSON.stringify(s.reasons), operator: req.user.name }, req.user));
  }
  return ok(res, { team: t ? t.name : null, covered: [...covered], candidates: scored, note: '推荐结果仅供参考，最终由队长/教练人工决定' });
}));

router.get('/teams/:id/recommend', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const rows = db.all('SELECT * FROM team_recommend WHERE team_id=? AND is_deleted=0 ORDER BY score DESC LIMIT 10', [req.params.id]);
  return ok(res, rows.map((r) => ({ ...r, reasons: db.jsonCol(r, 'reasons', []), candidate: capabilityOf(r.candidate_member_id) })));
}));

router.post('/teams/recommendations/:rid/adopt', auth.authMiddleware, auth.requirePerm('team:update'), wrap((req, res) => {
  const r = one(db.get('SELECT * FROM team_recommend WHERE id=?', [req.params.id ? req.params.id : req.params.rid]));
  db.update('team_recommend', r.id, { adopted: 1, operator: req.user.name }, req.user);
  const t = one(db.get('SELECT * FROM team_team WHERE id=?', [r.team_id]));
  const id = db.insert('team_member', { team_id: t.id, member_id: r.candidate_member_id, seat: teamMembers(t.id).filter((m) => m.status === 'active').length + 1, role: 'member', status: 'active' }, req.user);
  const list = teamMembers(t.id);
  db.update('team_team', t.id, { match_score: matchScore(list), status: list.filter((x) => x.status === 'active').length >= MAX_SEATS ? 'confirmed' : 'forming' }, req.user);
  audit.log(req.user, 'ADOPT_RECOMMEND', 'teams', t.id, { after: { recommendId: r.id, memberId: r.candidate_member_id }, summary: '采纳组队推荐' }, req);
  return ok(res, { teamId: t.id, memberId: r.candidate_member_id, matchScore: matchScore(list) });
}));

router.get('/teams/:id', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const t = one(db.get('SELECT * FROM team_team WHERE id=? AND is_deleted=0', [req.params.id]));
  const members = teamMembers(t.id);
  return ok(res, { ...t, members, memberCount: members.filter((m) => m.status === 'active').length, matchScoreDetail: {
    seats: members.map((m) => ({ name: m.name, primary: topDim(capabilityOf(m.member_id))[0], solved: capabilityOf(m.member_id).solved, rating: capabilityOf(m.member_id).rating })),
    computed: matchScore(members),
  } });
}));

/* ------- 功能⑪ 队伍合练看板（主题讨论 3，14/49 楼：队内分工 + 队伍整体训练进度） ------- */

router.get('/teams/:id/training', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const t = one(db.get('SELECT * FROM team_team WHERE id=? AND is_deleted=0', [req.params.id]), '队伍不存在');
  const members = teamMembers(t.id).filter((m) => m.status === 'active');
  const ids = members.map((m) => m.member_id);
  const q = ids.length ? ids.join(',') : '-1';
  const rows = members.map((m) => {
    const total = Number(db.value(`SELECT COUNT(*) AS c FROM trn_assignment WHERE member_id=${m.member_id}`) || 0);
    const done = Number(db.value(`SELECT COUNT(*) AS c FROM trn_assignment WHERE member_id=${m.member_id} AND status='done'`) || 0);
    const ac = Number(db.value(`SELECT COALESCE(SUM(accepted_count),0) AS a FROM trn_assignment WHERE member_id=${m.member_id} AND status='done'`) || 0);
    const days = Number(db.value(`SELECT COUNT(*) AS c FROM trn_checkin WHERE member_id=${m.member_id} AND is_deleted=0 AND status IN ('present','late')`) || 0);
    const minutes = Number(db.value(`SELECT COALESCE(SUM(duration_min),0) AS a FROM trn_checkin WHERE member_id=${m.member_id} AND is_deleted=0`) || 0);
    const cap = capabilityOf(m.member_id);
    const top = topDim(cap);
    return {
      member_id: m.member_id, name: m.name, code: m.code, seat: m.seat, role: m.role,
      roleLabel: dict.dictLabel('team_role', m.role || 'member'),
      tasksTotal: total, tasksDone: done, doneRate: total ? Number((done / total * 100).toFixed(1)) : 0,
      accepted: ac, checkinDays: days, hours: Number((minutes / 60).toFixed(1)),
      reviews: Number(db.value('SELECT COUNT(*) AS c FROM trn_review WHERE member_id=? AND is_deleted=0', [m.member_id]) || 0),
      personalPlans: Number(db.value('SELECT COUNT(*) AS c FROM trn_personal_plan WHERE member_id=? AND is_deleted=0', [m.member_id]) || 0),
      lastCheckin: db.value(`SELECT MAX(checkin_date) FROM trn_checkin WHERE member_id=${m.member_id} AND is_deleted=0`),
      strength: Array.isArray(top) ? (top[0] || '—') : '—',
      solved: cap.solved, rating: cap.rating,
    };
  });
  const taskSet = db.all(`SELECT DISTINCT t.id, t.code, t.title, t.task_type, t.deadline, t.status, t.team_id
      FROM trn_task t JOIN trn_assignment a ON a.task_id=t.id
      WHERE t.is_deleted=0 AND (t.team_id=? OR a.member_id IN (${q}))`, [t.id]);
  const tasks = taskSet.map((tk) => {
    const total = Number(db.value(`SELECT COUNT(*) AS c FROM trn_assignment WHERE task_id=? AND member_id IN (${q})`, [tk.id]) || 0);
    const done = Number(db.value(`SELECT COUNT(*) AS c FROM trn_assignment WHERE task_id=? AND member_id IN (${q}) AND status='done'`, [tk.id]) || 0);
    return { ...tk, total, done, rate: total ? Number((done / total * 100).toFixed(1)) : 0,
      overdue: Number(db.value(`SELECT COUNT(*) AS c FROM trn_assignment WHERE task_id=? AND member_id IN (${q}) AND status!='done' AND date(?)<date('now')`, [tk.id, tk.deadline]) || 0),
      taskTypeLabel: dict.dictLabel('task_type', tk.task_type) };
  }).sort((a, b) => (b.deadline || '').localeCompare(a.deadline || '')).slice(0, 30);
  const overall = {
    memberCount: members.length,
    tasksTotal: rows.reduce((a, b) => a + b.tasksTotal, 0),
    tasksDone: rows.reduce((a, b) => a + b.tasksDone, 0),
    accepted: rows.reduce((a, b) => a + b.accepted, 0),
    hours: Number(rows.reduce((a, b) => a + b.hours, 0).toFixed(1)),
    reviews: rows.reduce((a, b) => a + b.reviews, 0),
    openTasks: tasks.filter((x) => x.rate < 100).length,
  };
  overall.doneRate = overall.tasksTotal ? Number((overall.tasksDone / overall.tasksTotal * 100).toFixed(1)) : 0;
  const gap = rows.map((r) => ({ member_id: r.member_id, name: r.name, strength: r.strength }));
  return ok(res, { team: { id: t.id, name: t.name, code: t.code, term_code: t.term_code, status: t.status }, members: rows, tasks, overall, gap,
    matchScore: matchScore(members), rolesCovered: [...new Set(rows.map((r) => r.role))].filter((x) => x && x !== 'member') });
}));

/** 队内分工（读题/主编码/调试），换人或教练调整都可留痕 */
router.patch('/teams/:id/roles', auth.authMiddleware, auth.requirePerm('team:update'), wrap((req, res) => {
  required(req.body, ['member_id', 'role']);
  dict.validate('team_role', req.body.role);
  const t = one(db.get('SELECT * FROM team_team WHERE id=? AND is_deleted=0', [req.params.id]), '队伍不存在');
  const tm = one(db.get("SELECT * FROM team_member WHERE team_id=? AND member_id=? AND status='active'", [t.id, req.body.member_id]), '该会员不在队中');
  const m = db.value('SELECT name FROM mem_member WHERE id=?', [tm.member_id]);
  db.update('team_member', tm.id, { role: req.body.role }, req.user);
  audit.log(req.user, 'TEAM_ROLE', 'teams', t.id, { before: { role: tm.role }, after: { role: req.body.role, member: m }, summary: `${m} 分工调整为 ${dict.dictLabel('team_role', req.body.role)}` }, req);
  return ok(res, { id: tm.id, role: req.body.role, roleLabel: dict.dictLabel('team_role', req.body.role) });
}));

module.exports = router;
