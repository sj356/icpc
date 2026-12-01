/**
 * W3-A 组织域：部门、职务、任期、任免与换届交接（会员身份/组织职务/系统角色三层分离中的「职务」层）
 */
const express = require('express');
const db = require('../core/db');
const { ok, wrap, required, one, ApiError } = require('../core/http');
const auth = require('../core/auth');
const audit = require('../core/audit');

const router = express.Router();

/* ------------------------------------------------------------------ 部门 */

router.get('/depts', auth.authMiddleware, wrap((req, res) => {
  const rows = db.all('SELECT * FROM org_dept WHERE is_deleted=0 ORDER BY parent_id, id');
  const withCount = rows.map((d) => ({
    ...d,
    memberCount: Number(db.value("SELECT COUNT(*) AS c FROM mem_member WHERE dept_id=? AND is_deleted=0 AND member_status='active'", [d.id]) || 0),
    leader: db.get('SELECT id,name FROM mem_member WHERE id=?', [d.leader_member_id]),
  }));
  if (req.query.tree === '1') {
    const byId = Object.fromEntries(withCount.map((d) => [d.id, { ...d, children: [] }]));
    withCount.forEach((d) => { if (d.parent_id && byId[d.parent_id]) byId[d.parent_id].children.push(byId[d.id]); });
    return ok(res, Object.values(byId).filter((d) => !d.parent_id));
  }
  return ok(res, withCount);
}));

router.post('/depts', auth.authMiddleware, auth.requirePerm('org:manage'), wrap((req, res) => {
  required(req.body, ['name']);
  const data = { code: db.nextCode('org_dept', 'code', 'DEPT', 3), name: req.body.name, parent_id: req.body.parent_id || 0, duty: req.body.duty || null, established_at: new Date().toISOString().slice(0, 10) };
  const id = db.insert('org_dept', data, req.user);
  audit.log(req.user, 'CREATE', 'depts', id, { after: data }, req);
  return ok(res, { id, code: data.code });
}));

router.patch('/depts/:id', auth.authMiddleware, auth.requirePerm('org:manage'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM org_dept WHERE id=? AND is_deleted=0', [req.params.id]));
  const data = {};
  ['name', 'parent_id', 'duty', 'status'].forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  if (req.body.leader_member_id !== undefined) {
    data.leader_member_id = req.body.leader_member_id;
    const m = one(db.get('SELECT id,name,dept_id FROM mem_member WHERE id=? AND is_deleted=0', [req.body.leader_member_id]));
    db.update('mem_member', m.id, { dept_id: row.id }, req.user);
    db.insert('org_appointment', { member_id: m.id, position_code: 'director', dept_id: row.id, term_code: req.body.term_code || currentTerm(), appointed_at: new Date().toISOString().slice(0, 10) }, req.user);
  }
  db.update('org_dept', row.id, data, req.user);
  audit.log(req.user, 'UPDATE', 'depts', row.id, { before: row, after: data }, req);
  return ok(res, { id: row.id });
}));

router.delete('/depts/:id', auth.authMiddleware, auth.requirePerm('org:manage'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM org_dept WHERE id=? AND is_deleted=0', [req.params.id]));
  const members = Number(db.value('SELECT COUNT(*) AS c FROM mem_member WHERE dept_id=? AND is_deleted=0', [row.id]) || 0);
  if (members && !req.body.force) throw new ApiError(`该部门下仍有 ${members} 名会员，请先调整归属（或传 force=true）`, 40030);
  db.softDelete('org_dept', row.id, req.user);
  audit.log(req.user, 'SOFT_DELETE', 'depts', row.id, { summary: `删除部门，原成员 ${members} 人` }, req);
  return ok(res, { id: row.id, affectedMembers: members });
}));

/* ---------------------------------------------------------------- 职务/任期 */

function currentTerm() {
  const t = db.get("SELECT term_code FROM org_term WHERE is_deleted=0 AND status='running' ORDER BY id DESC");
  return t ? t.term_code : new Date().getFullYear() + '年度';
}

router.get('/positions', auth.authMiddleware, wrap((req, res) =>
  ok(res, db.all('SELECT * FROM org_position WHERE is_deleted=0 ORDER BY level, id'))));

router.post('/positions', auth.authMiddleware, auth.requirePerm('org:manage'), wrap((req, res) => {
  required(req.body, ['name', 'code']);
  const data = { code: req.body.code, name: req.body.name, level: req.body.level || 3, duty: req.body.duty || null };
  return ok(res, { id: db.insert('org_position', data, req.user) });
}));

router.get('/terms', auth.authMiddleware, wrap((req, res) => ok(res, db.all('SELECT * FROM org_term WHERE is_deleted=0 ORDER BY id DESC'))));

router.post('/terms', auth.authMiddleware, auth.requirePerm('org:manage'), wrap((req, res) => {
  required(req.body, ['term_code']);
  const data = { term_code: req.body.term_code, year: req.body.year || req.body.term_code, start_at: req.body.start_at || null, end_at: req.body.end_at || null, status: req.body.status || 'running', remark: req.body.remark || null };
  return ok(res, { id: db.insert('org_term', data, req.user) });
}));

/* ------------------------------------------------------------------ 任免 */

router.get('/appointments', auth.authMiddleware, wrap((req, res) => {
  const where = []; const params = [];
  if (req.query.memberId) { where.push('member_id=?'); params.push(req.query.memberId); }
  if (req.query.termCode) { where.push('term_code=?'); params.push(req.query.termCode); }
  if (req.query.status) { where.push('status=?'); params.push(req.query.status); }
  const result = db.page('org_appointment', { where, params, order: 'id DESC', query: req.query });
  result.list = result.list.map((r) => ({
    ...r,
    memberName: db.value('SELECT name FROM mem_member WHERE id=?', [r.member_id]),
    deptName: r.dept_id ? db.value('SELECT name FROM org_dept WHERE id=?', [r.dept_id]) : null,
  }));
  return ok(res, result);
}));

router.post('/appointments', auth.authMiddleware, auth.requirePerm('org:appoint'), wrap((req, res) => {
  required(req.body, ['member_id', 'position_code']);
  const m = one(db.get('SELECT * FROM mem_member WHERE id=? AND is_deleted=0', [req.body.member_id]));
  db.tx(() => {
    db.all("SELECT * FROM org_appointment WHERE member_id=? AND position_code=? AND status='active'", [m.id, req.body.position_code])
      .forEach((a) => db.update('org_appointment', a.id, { status: 'revoked', ended_at: new Date().toISOString().slice(0, 10) }, req.user));
    db.insert('org_appointment', {
      member_id: m.id, position_code: req.body.position_code, dept_id: req.body.dept_id || m.dept_id,
      term_code: req.body.term_code || currentTerm(), appointed_at: new Date().toISOString().slice(0, 10),
    }, req.user);
    if (req.body.dept_id) db.update('mem_member', m.id, { dept_id: req.body.dept_id, position_code: req.body.position_code }, req.user);
  });
  audit.log(req.user, 'APPOINT', 'appointments', m.id, { after: req.body, summary: `任命 ${m.name} 为 ${req.body.position_code}` }, req);
  return ok(res, { memberId: m.id });
}));

/** 换届批量交接：上一届全部卸任 + 新名单批量任命 */
router.post('/appointments/handover', auth.authMiddleware, auth.requirePerm('org:handover'), wrap((req, res) => {
  required(req.body, ['from_term', 'to_term', 'items']);
  const out = db.tx(() => {
    const olds = db.all("SELECT * FROM org_appointment WHERE term_code=? AND status='active' AND is_deleted=0", [req.body.from_term]);
    olds.forEach((a) => db.update('org_appointment', a.id, { status: 'handed_over', ended_at: new Date().toISOString().slice(0, 10) }, req.user));
    const created = req.body.items.map((it) => db.insert('org_appointment', {
      member_id: it.member_id, position_code: it.position_code, dept_id: it.dept_id || null,
      term_code: req.body.to_term, appointed_at: new Date().toISOString().slice(0, 10),
    }, req.user));
    olds.forEach((a) => {
      const handover = req.body.items.find((it) => it.position_code === a.position_code);
      if (handover) db.update('org_appointment', a.id, { handover_to_member_id: handover.member_id }, req.user);
    });
    const t = db.get('SELECT id FROM org_term WHERE term_code=?', [req.body.from_term]);
    if (t) db.update('org_term', t.id, { status: 'closed', end_at: new Date().toISOString().slice(0, 10) }, req.user);
    if (!db.get('SELECT id FROM org_term WHERE term_code=?', [req.body.to_term])) {
      db.insert('org_term', { term_code: req.body.to_term, year: req.body.to_term, status: 'running' }, req.user);
    }
    return { revoked: olds.length, appointed: created.length };
  });
  audit.log(req.user, 'HANDOVER', 'appointments', null, { after: req.body, summary: `换届：${req.body.from_term} → ${req.body.to_term}` }, req);
  return ok(res, out);
}));

/** 组织架构图 + 干部沿革 */
router.get('/org/chart', auth.authMiddleware, wrap((req, res) => {
  const depts = db.all('SELECT * FROM org_dept WHERE is_deleted=0 ORDER BY parent_id, id');
  return ok(res, depts.map((d) => ({
    ...d,
    leader: db.get('SELECT id,name FROM mem_member WHERE id=?', [d.leader_member_id]),
    members: db.all("SELECT id,name,member_type,position_code FROM mem_member WHERE dept_id=? AND is_deleted=0 AND member_status='active' ORDER BY id", [d.id]),
  })));
}));

router.get('/org/history', auth.authMiddleware, wrap((req, res) => {
  const rows = db.all(`SELECT a.*, m.name AS member_name, d.name AS dept_name FROM org_appointment a
      LEFT JOIN mem_member m ON m.id=a.member_id LEFT JOIN org_dept d ON d.id=a.dept_id
      WHERE a.is_deleted=0 ORDER BY a.term_code DESC, a.position_code, a.id`);
  const byTerm = {};
  rows.forEach((r) => { (byTerm[r.term_code] = byTerm[r.term_code] || []).push(r); });
  return ok(res, byTerm);
}));

module.exports = router;
module.exports.currentTerm = currentTerm;
