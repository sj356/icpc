/**
 * W5+ 训练域增强 D（来源：学习通主题讨论 3「训练管理子系统」49 条回复）
 *   功能⑧ 训练资源库（讲义/模板/录屏/题单链接，绑知识点与阶段，可检索）      12/49 楼
 *   功能⑨ 训练积分权重可配（考勤/题单/周赛/测试四项权重，第 35 楼口径 20/30/30/20） 8/49 楼
 *   功能⑦ 附加：按梯队出训练统计（复用 trn_point 结算结果）
 *
 * 资源库复用 sys_attachment 存文件，trn_resource 只存元数据 + 外链，避免重复造上传；
 * 积分不做实时计算（49 条回复里没人要求实时），而是「规则 + 手动结算 + 留档」，
 * 结算结果写 trn_point，同一期重复结算是覆盖更新，报表和排行都读这张表。
 */
const express = require('express');
const db = require('../core/db');
const { ok, wrap, required, one, csv, ApiError } = require('../core/http');
const auth = require('../core/auth');
const audit = require('../core/audit');
const dict = require('../core/dict');
const { currentTerm } = require('./organization');

const router = express.Router();
const J = (v, dft) => { try { return v ? JSON.parse(v) : (dft || []); } catch (_) { return dft || []; } };

/* ==================================================== 功能⑧ 训练资源库 */

function resourceRow(r) {
  return {
    ...r,
    typeLabel: dict.dictLabel('resource_type', r.res_type),
    visibilityLabel: dict.dictLabel('resource_visibility', r.visibility),
    knowledgeName: r.knowledge_id ? db.value('SELECT name FROM qb_knowledge WHERE id=?', [r.knowledge_id]) : null,
    stageName: r.stage_id ? db.value('SELECT name FROM trn_stage WHERE id=?', [r.stage_id]) : null,
    taskTitle: r.task_id ? db.value('SELECT title FROM trn_task WHERE id=?', [r.task_id]) : null,
    attachName: r.attach_id ? db.value('SELECT file_name FROM sys_attachment WHERE id=?', [r.attach_id]) : null,
    recommendedFor: J(r.recommended_for).map((t) => dict.dictLabel('member_tier', t)),
  };
}

/** 可见性：内部骨干=有 trn:assign 权限者；正式会员=member_type in (formal,lab) */
function visibleFilter(user) {
  const isCoach = auth.roleCan(user.role, 'trn:assign');
  if (isCoach) return '';
  const mt = user.memberId ? db.value('SELECT member_type FROM mem_member WHERE id=?', [user.memberId]) : null;
  if (mt === 'formal' || mt === 'lab') return " AND visibility IN ('all','formal')";
  return " AND visibility='all'";
}

router.get('/training/resources', auth.authMiddleware, auth.requirePerm('trn:read'), wrap((req, res) => {
  const where = ['is_deleted=0']; const params = [];
  if (req.query.resType) { where.push('res_type=?'); params.push(req.query.resType); }
  if (req.query.knowledgeId) { where.push('knowledge_id=?'); params.push(req.query.knowledgeId); }
  if (req.query.stageId) { where.push('stage_id=?'); params.push(req.query.stageId); }
  if (req.query.taskId) { where.push('task_id=?'); params.push(req.query.taskId); }
  if (req.query.keyword) { where.push('(name LIKE ? OR description LIKE ?)'); params.push(`%${req.query.keyword}%`, `%${req.query.keyword}%`); }
  const clause = where.join(' AND ');
  const rows = db.all(`SELECT * FROM trn_resource WHERE ${clause}${visibleFilter(req.user)} ORDER BY download_count DESC, id DESC LIMIT 300`, params);
  return ok(res, { list: rows.map(resourceRow), total: rows.length });
}));

router.post('/training/resources', auth.authMiddleware, auth.requirePerm('trn:create'), wrap((req, res) => {
  required(req.body, ['name', 'res_type']);
  dict.validate('resource_type', req.body.res_type);
  dict.validate('resource_visibility', req.body.visibility || 'all');
  if (req.body.res_type === 'link' && !req.body.url) throw new ApiError('题单/外链类资源必须填写链接地址', 40099);
  if (req.body.res_type !== 'link' && !req.body.url && !req.body.attach_id) throw new ApiError('请上传文件或填写链接地址', 40099);
  if (req.body.knowledge_id && !db.get('SELECT id FROM qb_knowledge WHERE id=? AND is_deleted=0', [req.body.knowledge_id])) throw new ApiError('关联知识点不存在', 40092);
  const data = {
    name: String(req.body.name).trim(), code: db.nextCode('trn_resource', 'code', 'TR', 4),
    res_type: req.body.res_type, url: req.body.url || null, attach_id: req.body.attach_id || null,
    description: req.body.description || null, knowledge_id: req.body.knowledge_id || null,
    stage_id: req.body.stage_id || null, task_id: req.body.task_id || null,
    visibility: req.body.visibility || 'all', download_count: 0,
    recommended_for: JSON.stringify(req.body.recommended_for || []),
  };
  const id = db.insert('trn_resource', data, req.user);
  if (req.body.attach_id) db.run('UPDATE sys_attachment SET biz_type=?, biz_id=? WHERE id=?', ['trn_resource', String(id), req.body.attach_id]);
  audit.log(req.user, 'CREATE', 'resources', id, { after: data, summary: `新增训练资源「${data.name}」` }, req);
  return ok(res, { id, code: data.code });
}));

router.patch('/training/resources/:id', auth.authMiddleware, auth.requirePerm('trn:update'), wrap((req, res) => {
  const r = one(db.get('SELECT * FROM trn_resource WHERE id=? AND is_deleted=0', [req.params.id]), '资源不存在');
  const data = {};
  ['name', 'res_type', 'url', 'description', 'knowledge_id', 'stage_id', 'task_id', 'visibility', 'attach_id'].forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k] === '' ? null : req.body[k]; });
  if (req.body.recommended_for !== undefined) data.recommended_for = JSON.stringify(req.body.recommended_for);
  if (data.res_type) dict.validate('resource_type', data.res_type);
  db.update('trn_resource', r.id, data, req.user);
  audit.log(req.user, 'UPDATE', 'resources', r.id, { before: r, after: data }, req);
  return ok(res, { id: r.id });
}));

router.delete('/training/resources/:id', auth.authMiddleware, auth.requirePerm('trn:update'), wrap((req, res) => {
  const r = one(db.get('SELECT * FROM trn_resource WHERE id=? AND is_deleted=0', [req.params.id]), '资源不存在');
  db.softDelete('trn_resource', r.id, req.user);
  audit.log(req.user, 'DELETE', 'resources', r.id, { before: { name: r.name } }, req);
  return ok(res, { id: r.id });
}));

/** 取用资源：计数 + 返回真实下载地址（有附件优先附件） */
router.post('/training/resources/:id/open', auth.authMiddleware, auth.requirePerm('trn:read'), wrap((req, res) => {
  const r = one(db.get('SELECT * FROM trn_resource WHERE id=? AND is_deleted=0', [req.params.id]), '资源不存在');
  const vis = r.visibility || 'all';
  if (vis === 'internal' && !auth.roleCan(req.user.role, 'trn:assign')) throw new ApiError('该资源仅内部骨干可见', 40092);
  if (vis === 'formal') {
    const mt = req.user.memberId ? db.value('SELECT member_type FROM mem_member WHERE id=?', [req.user.memberId]) : null;
    if (mt !== 'formal' && mt !== 'lab' && !auth.roleCan(req.user.role, 'trn:assign')) throw new ApiError('该资源仅正式会员可取用', 40092);
  }
  db.run('UPDATE trn_resource SET download_count = download_count + 1 WHERE id=?', [r.id]);
  const attach = r.attach_id ? db.get('SELECT * FROM sys_attachment WHERE id=? AND is_deleted=0', [r.attach_id]) : null;
  return ok(res, { id: r.id, url: r.url, file: attach ? { fileName: attach.file_name, filePath: attach.file_path, size: attach.size } : null, downloadCount: Number(r.download_count) + 1 });
}));

router.get('/training/resources/stats', auth.authMiddleware, auth.requirePerm('trn:read'), wrap((req, res) => {
  const all = db.all('SELECT * FROM trn_resource WHERE is_deleted=0');
  return ok(res, {
    total: all.length,
    byType: dict.dictOptions('resource_type').map((d) => ({ type: d.code, label: d.label, count: all.filter((r) => r.res_type === d.code).length })),
    byKnowledge: db.all(`SELECT r.knowledge_id AS id, k.name, COUNT(*) AS c, COALESCE(SUM(r.download_count),0) AS downloads
        FROM trn_resource r LEFT JOIN qb_knowledge k ON k.id=r.knowledge_id
        WHERE r.is_deleted=0 AND r.knowledge_id IS NOT NULL GROUP BY r.knowledge_id ORDER BY c DESC LIMIT 12`),
    hot: all.slice().sort((a, b) => b.download_count - a.download_count).slice(0, 5).map(resourceRow),
    orphan: all.filter((r) => !r.knowledge_id && !r.stage_id && !r.task_id).length,
  });
}));

/* ============================================ 功能⑨ 训练积分权重可配 + 结算 */

router.get('/training/points/rules', auth.authMiddleware, auth.requirePerm('trn:read'), wrap((req, res) => {
  const result = db.page('trn_point_rule', { order: 'enabled DESC, id DESC', query: req.query });
  result.list = result.list.map((r) => ({ ...r, wSum: Number(r.w_attend) + Number(r.w_task) + Number(r.w_contest) + Number(r.w_test), periods: db.all('SELECT DISTINCT period FROM trn_point WHERE rule_id=? AND is_deleted=0', [r.id]).map((x) => x.period) }));
  return ok(res, result);
}));

router.post('/training/points/rules', auth.authMiddleware, auth.requirePerm('asm:manage'), wrap((req, res) => {
  required(req.body, ['name']);
  const w = { attend: Number(req.body.w_attend || 0), task: Number(req.body.w_task || 0), contest: Number(req.body.w_contest || 0), test: Number(req.body.w_test || 0) };
  const sum = w.attend + w.task + w.contest + w.test;
  if (sum !== 100) throw new ApiError(`四项权重之和须为 100（当前 ${sum}）`, 40099);
  const data = { name: req.body.name, period: req.body.period || null, w_attend: w.attend, w_task: w.task, w_contest: w.contest, w_test: w.test, enabled: req.body.enabled === false ? 0 : 1, note: req.body.note || null };
  const id = db.tx(() => {
    if (data.enabled) db.run('UPDATE trn_point_rule SET enabled=0 WHERE is_deleted=0');
    return db.insert('trn_point_rule', data, req.user);
  });
  audit.log(req.user, 'CREATE', 'pointRules', id, { after: data, summary: `新建积分权重「${data.name}」${w.attend}/${w.task}/${w.contest}/${w.test}` }, req);
  return ok(res, { id, ...data });
}));

router.patch('/training/points/rules/:id', auth.authMiddleware, auth.requirePerm('asm:manage'), wrap((req, res) => {
  const r = one(db.get('SELECT * FROM trn_point_rule WHERE id=? AND is_deleted=0', [req.params.id]), '积分规则不存在');
  const data = {};
  ['name', 'period', 'note', 'w_attend', 'w_task', 'w_contest', 'w_test'].forEach((k) => { if (req.body[k] !== undefined) data[k] = k.startsWith('w_') ? Number(req.body[k]) : req.body[k]; });
  const sum = ['w_attend', 'w_task', 'w_contest', 'w_test'].reduce((a, k) => a + Number(data[k] !== undefined ? data[k] : r[k]), 0);
  if (sum !== 100) throw new ApiError(`四项权重之和须为 100（当前 ${sum}）`, 40099);
  if (req.body.enabled !== undefined) data.enabled = req.body.enabled ? 1 : 0;
  db.tx(() => {
    if (data.enabled === 1) db.run('UPDATE trn_point_rule SET enabled=0 WHERE is_deleted=0');
    db.update('trn_point_rule', r.id, data, req.user);
  });
  audit.log(req.user, 'UPDATE', 'pointRules', r.id, { before: r, after: data }, req);
  return ok(res, { id: r.id });
}));

router.delete('/training/points/rules/:id', auth.authMiddleware, auth.requirePerm('asm:manage'), wrap((req, res) => {
  const r = one(db.get('SELECT * FROM trn_point_rule WHERE id=? AND is_deleted=0', [req.params.id]), '积分规则不存在');
  const used = Number(db.value('SELECT COUNT(*) AS c FROM trn_point WHERE rule_id=? AND is_deleted=0', [r.id]) || 0);
  if (used) throw new ApiError(`已有 ${used} 条按此规则结算的积分记录，请先删除或改用停用`, 40097);
  db.softDelete('trn_point_rule', r.id, req.user);
  audit.log(req.user, 'DELETE', 'pointRules', r.id, { before: r }, req);
  return ok(res, { id: r.id });
}));

function activeRule() {
  const r = db.get('SELECT * FROM trn_point_rule WHERE is_deleted=0 AND enabled=1 ORDER BY id DESC');
  if (r) return r;
  const any = db.get('SELECT * FROM trn_point_rule WHERE is_deleted=0 ORDER BY id DESC');
  if (any) return any;
  return { id: null, name: '默认权重（讨论区第35楼）', w_attend: 20, w_task: 30, w_contest: 30, w_test: 20 };
}

/** 四个维度的原始分（0~100）：考勤=出勤率；题单=任务完成率×提交强度；周赛/测试=成绩均分 */
function rawDims(memberId, period) {
  const inPeriod = period ? 'AND period=?' : '';
  const pr = period ? [memberId, period] : [memberId];
  const attend = (() => {
    const total = Number(db.value('SELECT COUNT(*) AS c FROM trn_checkin WHERE member_id=?', [memberId]) || 0);
    const okc = Number(db.value("SELECT COUNT(*) AS c FROM trn_checkin WHERE member_id=? AND status IN ('present','late','leave')", [memberId]) || 0);
    const makeup = Number(db.value("SELECT COUNT(*) AS c FROM trn_checkin WHERE member_id=? AND apply_status='approved'", [memberId]) || 0);
    if (!total) return { rate: 0, score: 0, days: 0, makeup };
    return { rate: Number(((okc + makeup) / total * 100).toFixed(1)), score: Math.min(100, (okc + makeup) / total * 100), days: total, makeup };
  })();
  const task = (() => {
    const total = Number(db.value('SELECT COUNT(*) AS c FROM trn_assignment WHERE member_id=?', [memberId]) || 0);
    const done = Number(db.value("SELECT COUNT(*) AS c FROM trn_assignment WHERE member_id=? AND status='done'", [memberId]) || 0);
    const ac = Number(db.value('SELECT COALESCE(SUM(accepted_count),0) AS a FROM trn_assignment WHERE member_id=?', [memberId]) || 0);
    const base = total ? done / total * 100 : 0;
    return { total, done, ac, rate: total ? Number((done / total * 100).toFixed(1)) : 0, score: Math.min(100, base * 0.8 + Math.min(ac, 100) * 0.2) };
  })();
  const contest = (() => {
    const rows = db.all(`SELECT COALESCE(SUM(solved_count),0) AS solved, MAX(rating) AS rating FROM trn_score WHERE member_id=? ${inPeriod}`, pr);
    const s = rows[0] || { solved: 0, rating: null };
    const solved = Number(s.solved || 0);
    const rank = Number(db.value(`SELECT COUNT(*) FROM (SELECT member_id, SUM(solved_count) AS sc FROM trn_score ${period ? 'WHERE period=?' : ''} GROUP BY member_id ORDER BY sc DESC)`, period ? [period] : []) || 1);
    const mine = Number(db.value(`SELECT r FROM (SELECT member_id, RANK() OVER (ORDER BY SUM(solved_count) DESC) AS r FROM trn_score ${period ? 'WHERE period=?' : ''} GROUP BY member_id) WHERE member_id=?`, period ? [period, memberId] : [memberId]) || rank);
    return { solved, rating: s.rating, rank: mine, of: rank, score: Math.min(100, rank ? (1 - (mine - 1) / rank) * 100 : 0) };
  })();
  const test = (() => {
    const asm = db.get(`SELECT final_total FROM asm_record WHERE member_id=? AND is_deleted=0 ${period ? 'AND term_code=?' : ''} ORDER BY id DESC`, period ? [memberId, period] : [memberId]);
    const taskAvg = Number(db.value('SELECT ROUND(AVG(score),2) AS a FROM trn_assignment WHERE member_id=? AND score IS NOT NULL', [memberId]) || 0);
    const v = asm ? Number(asm.final_total) : taskAvg;
    return { finalTotal: asm ? asm.final_total : null, taskAvg, score: Math.min(100, v || 0) };
  })();
  return { attend, task, contest, test };
}

/** 结算：按启用权重算总分并留档（同一期覆盖） */
router.post('/training/points/calc', auth.authMiddleware, auth.requirePerm('trn:assign'), wrap((req, res) => {
  const rule = activeRule();
  const period = req.body.period || currentTerm();
  const sum = Number(rule.w_attend) + Number(rule.w_task) + Number(rule.w_contest) + Number(rule.w_test) || 100;
  const members = req.body.member_ids && req.body.member_ids.length
    ? db.all('SELECT id,name FROM mem_member WHERE is_deleted=0 AND id IN (' + req.body.member_ids.map(() => '?').join(',') + ')', req.body.member_ids.map(Number))
    : db.all("SELECT id,name FROM mem_member WHERE is_deleted=0 AND member_status IN ('active','probation')");
  if (!members.length) throw new ApiError('没有可结算的会员', 40092);
  const out = db.tx(() => members.map((m) => {
    const d = rawDims(m.id, req.body.scopeAll ? null : period);
    const p = { attend: d.attend.score * rule.w_attend / sum, task: d.task.score * rule.w_task / sum, contest: d.contest.score * rule.w_contest / sum, test: d.test.score * rule.w_test / sum };
    const total = Number((p.attend + p.task + p.contest + p.test).toFixed(2));
    const detail = { raw: { attend: d.attend, task: d.task, contest: d.contest, test: d.test }, weighted: p, rule: { name: rule.name, w: [rule.w_attend, rule.w_task, rule.w_contest, rule.w_test] } };
    const exist = db.get('SELECT * FROM trn_point WHERE member_id=? AND period=?', [m.id, period]);
    const data = { member_id: m.id, period, rule_id: rule.id || null, attend_point: Number(p.attend.toFixed(2)), task_point: Number(p.task.toFixed(2)), contest_point: Number(p.contest.toFixed(2)), test_point: Number(p.test.toFixed(2)), total, detail: JSON.stringify(detail), calc_at: new Date().toISOString().slice(0, 19).replace('T', ' ') };
    let id;
    if (exist) { db.update('trn_point', exist.id, data, req.user); id = exist.id; } else { id = db.insert('trn_point', data, req.user); }
    return { id, memberId: m.id, name: m.name, total, parts: [data.attend_point, data.task_point, data.contest_point, data.test_point] };
  }));
  out.sort((a, b) => b.total - a.total);
  out.forEach((r, i) => { r.rank = i + 1; });
  audit.log(req.user, 'POINT_CALC', 'points', null, { after: { period, rule: rule.name, count: out.length, top: out[0] && out[0].name }, summary: `按「${rule.name}」结算 ${period} 训练积分 ${out.length} 人` }, req);
  return ok(res, { period, rule: { id: rule.id, name: rule.name, weights: [rule.w_attend, rule.w_task, rule.w_contest, rule.w_test] }, count: out.length, list: out });
}));

function pointRows(query) {
  let period = query.period || currentTerm();
  if (!db.value('SELECT COUNT(*) FROM trn_point WHERE is_deleted=0 AND period=?', [period])) {
    const last = db.get("SELECT period FROM trn_point WHERE is_deleted=0 GROUP BY period ORDER BY MAX(calc_at) DESC, period DESC LIMIT 1");
    if (last && last.period) period = last.period;
  }
  const rows = db.all(`SELECT p.*, m.name, m.code, m.tier, m.dept_id, d.name AS dept
      FROM trn_point p JOIN mem_member m ON m.id=p.member_id LEFT JOIN org_dept d ON d.id=m.dept_id
      WHERE p.is_deleted=0 AND p.period=? ORDER BY p.total DESC`, [period])
    .map((r, i) => ({ ...r, rank: i + 1, tierLabel: dict.dictLabel('member_tier', r.tier || 'rookie'), detail: J(r.detail, {}) }));
  return { period, list: rows };
}

router.get('/training/points', auth.authMiddleware, auth.requirePerm('trn:read'), wrap((req, res) => {
  const { period, list } = pointRows(req.query);
  const rule = db.get('SELECT * FROM trn_point_rule WHERE id=?', [list[0] && list[0].rule_id ? list[0].rule_id : -1]) || null;
  return ok(res, { period, list, rule, activeRule: activeRule(), memberCount: list.length, avg: list.length ? Number((list.reduce((a, b) => a + Number(b.total), 0) / list.length).toFixed(2)) : 0 });
}));

router.get('/training/points/my', auth.authMiddleware, wrap((req, res) => {
  if (!req.user.memberId) return ok(res, { list: [] });
  const rows = db.all('SELECT * FROM trn_point WHERE is_deleted=0 AND member_id=? ORDER BY period DESC', [req.user.memberId]);
  const out = rows.map((r) => {
    const rank = Number(db.value('SELECT COUNT(*) AS c FROM trn_point WHERE is_deleted=0 AND period=? AND total>?', [r.period, r.total]) || 0) + 1;
    const total = Number(db.value('SELECT COUNT(*) AS c FROM trn_point WHERE is_deleted=0 AND period=?', [r.period]) || 0);
    return { ...r, rank, periodCount: total, total: Number(r.total), detail: J(r.detail, {}) };
  });
  return ok(res, { list: out, dims: out[0] ? out[0].detail.raw : null });
}));

router.get('/training/points/export', auth.authMiddleware, auth.requirePerm('rpt:export'), wrap((req, res) => {
  const { period, list } = pointRows(req.query);
  return csv(res, `training-points-${period}.csv`, [
    { label: '名次', key: 'rank' }, { label: '会员编号', key: 'code' }, { label: '姓名', key: 'name' },
    { label: '梯队', key: 'tierLabel' }, { label: '部门', key: 'dept' },
    { label: '考勤分', key: 'attend_point' }, { label: '题单分', key: 'task_point' },
    { label: '周赛分', key: 'contest_point' }, { label: '测试分', key: 'test_point' }, { label: '总分', key: 'total' },
  ], list);
}));

module.exports = router;
module.exports.helpers = { rawDims, activeRule };
