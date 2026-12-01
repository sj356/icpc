/**
 * 非 XCPC 比赛报名管理（来源：学习通《UML与软件工程建模》主题讨论 6「6、非XCPC比赛报名管理」41 条回复）
 *
 * 讨论区把老师给的 FR-NXC-001~006（蓝桥杯报名 / 码蹄杯报名 / 天梯赛报名 / 百度之星报名 /
 * 其他高校比赛 / 赛事信息库）几乎全票判为「按比赛名称拆功能」的反例，
 * 因此本模块不新建 nxc_ 表、不按比赛复制代码，而是在 contest.js 的通用报名上做 10 项增强：
 *   ①报名表字段模板（配置化，新增比赛只改配置）      ②报名状态机与修改留痕（驳回可改后重提）
 *   ③名额候补与自动递补                            ④组别赛道与团体总分（天梯赛）
 *   ⑤官方格式名单一键导出（敏感字段默认脱敏）        ⑥外出参赛与差旅安全登记（含保险/紧急联系人/审批）
 *   ⑦参赛材料归档（报名表/准考证/回执/证书扫描件）    ⑧个人参赛履历聚合
 *   ⑨缴费对账台账（应收/实收/欠费/票据齐全率）        ⑩节点催办扫描（幂等，可挂外部 cron）
 *
 * 按讨论共识明确不做：官网自动报名与爬虫、在线支付、车辆调度与自动订票、
 * 成绩自动同步、参赛经验分享社区、智能匹配队友。
 */
const express = require('express');
const db = require('../core/db');
const { ok, wrap, required, one, csv, ApiError } = require('../core/http');
const auth = require('../core/auth');
const audit = require('../core/audit');
const dict = require('../core/dict');
const notify = require('../core/notify');
const regflow = require('../core/regflow');

const router = express.Router();
const today = () => new Date().toISOString().slice(0, 10);
const dayPlus = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const contestOf = (id) => one(db.get('SELECT * FROM ct_contest WHERE id=? AND is_deleted=0', [id]), '赛事不存在');
/** PATCH 类接口：一个字段都没传时给出明确业务码，而不是静默返回成功 */
const noField = (data) => { if (!Object.keys(data).length) throw new ApiError('没有需要更新的字段', 40001); };

/* ==================================================== ① 报名表字段模板 */

router.get('/contests/:id/form-fields', auth.authMiddleware, auth.requirePerm('ct:read'), wrap((req, res) => {
  const list = regflow.fieldsOf(req.params.id);
  return ok(res, { total: list.length, list: list.map((f) => ({ ...f, typeLabel: dict.dictLabel('ct_reg_field_type', f.field_type) })) });
}));

/** 批量或单条维护字段模板；key 冲突直接拒绝，避免同一赛事出现两个同名字段 */
router.post('/contests/:id/form-fields', auth.authMiddleware, auth.requirePerm('ct:form'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const rows = Array.isArray(req.body.rows) ? req.body.rows : [req.body];
  if (!rows.length) throw new ApiError('fields rows 不能为空', 40208);
  const created = []; const updated = []; const errors = [];
  db.tx(() => {
    rows.forEach((r, i) => {
      if (!r.key || !r.label) { errors.push({ index: i, key: r.key || '', msg: '字段 key 与显示名不能为空（40209）' }); return; }
      if (!/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(r.key)) { errors.push({ index: i, key: r.key, msg: '字段 key 需为字母开头的英文/数字/下划线（40209）' }); return; }
      const type = r.field_type || 'text';
      dict.validate('ct_reg_field_type', type);
      if (r.field_type === 'select' || type === 'select') {
        const opts = r.options;
        if (!opts || !String(opts).replace(/[\[\]"\s,]/g, '').length) { errors.push({ index: i, key: r.key, msg: '单选字段必须给出候选值 options（40209）' }); return; }
      }
      const dup = db.get('SELECT id FROM ct_form_field WHERE contest_id=? AND key=? AND is_deleted=0', [c.id, r.key]);
      const data = {
        contest_id: c.id, key: r.key, label: r.label, field_type: type,
        required: r.required ? 1 : 0,
        options: Array.isArray(r.options) ? JSON.stringify(r.options) : (typeof r.options === 'string' ? r.options : null),
        pattern: r.pattern || null, max_length: Number(r.max_length || 0),
        sensitive: r.sensitive ? 1 : 0, help_text: r.help_text || null, sort: Number(r.sort !== undefined ? r.sort : (created.length + updated.length) * 10),
      };
      if (dup) { db.update('ct_form_field', dup.id, data, req.user); updated.push(dup.id); }
      else created.push(db.insert('ct_form_field', data, req.user));
    });
  });
  if (created.length + updated.length === 0 && errors.length) throw new ApiError('字段模板保存失败：' + errors[0].msg, 40209);
  audit.log(req.user, 'UPDATE', 'contests', c.id, { after: { created: created.length, updated: updated.length, errors: errors.length }, summary: `报名字段模板：新增 ${created.length} 项，更新 ${updated.length} 项` }, req);
  return ok(res, { created, updated, errors, total: regflow.fieldsOf(c.id).length });
}));

router.patch('/contest-form-fields/:fid', auth.authMiddleware, auth.requirePerm('ct:form'), wrap((req, res) => {
  const f = one(db.get('SELECT * FROM ct_form_field WHERE id=? AND is_deleted=0', [req.params.fid]), '字段不存在');
  const data = {};
  ['label', 'field_type', 'required', 'options', 'pattern', 'max_length', 'sensitive', 'help_text', 'sort'].forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  if (data.field_type) dict.validate('ct_reg_field_type', data.field_type);
  if (data.required !== undefined) data.required = data.required ? 1 : 0;
  if (data.sensitive !== undefined) data.sensitive = data.sensitive ? 1 : 0;
  if (Array.isArray(data.options)) data.options = JSON.stringify(data.options);
  db.update('ct_form_field', f.id, data, req.user);
  return ok(res, { id: f.id, changed: Object.keys(data) });
}));

/** 删除字段：已有报名填过值则拒绝（历史数据不能凭空消失），只允许改必填/停用 */
router.delete('/contest-form-fields/:fid', auth.authMiddleware, auth.requirePerm('ct:form'), wrap((req, res) => {
  const f = one(db.get('SELECT * FROM ct_form_field WHERE id=? AND is_deleted=0', [req.params.fid]), '字段不存在');
  const used = Number(db.value('SELECT COUNT(*) AS c FROM ct_registration WHERE contest_id=? AND form_data LIKE ? AND is_deleted=0',
    [f.contest_id, `%"${f.key}"%`]) || 0);
  if (used && !req.body.force) throw new ApiError(`已有 ${used} 条报名填写过「${f.label}」，删除会丢历史数据；确需删除请传 force=1`, 40211);
  db.softDelete('ct_form_field', f.id, req.user);
  audit.log(req.user, 'DELETE', 'contests', f.contest_id, { after: { key: f.key, used }, summary: `删除报名字段「${f.label}」` }, req);
  return ok(res, { id: f.id, used });
}));

/* ========================================== ②③ 状态机 · 候补 · 重提 · 撤回 */

router.get('/contests/:id/waitlist', auth.authMiddleware, auth.requirePerm('ct:read'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const rows = db.all(`SELECT r.*, t.name AS team_name FROM ct_registration r LEFT JOIN team_team t ON t.id=r.team_id
      WHERE r.contest_id=? AND r.apply_status='waitlist' AND r.is_deleted=0 ORDER BY r.waitlist_pos, r.id`, [c.id]);
  return ok(res, {
    quota: Number(c.team_quota || 0),
    approved: regflow.approvedCount(c.id),
    total: rows.length,
    list: rows.map((r) => ({ ...r, snapshot: db.jsonCol(r, 'snapshot', []), names: db.jsonCol(r, 'snapshot', []).map((s) => s.name).join('/'), formData: regflow.maskFormData(c.id, db.jsonCol(r, 'form_data', null)), form_data: undefined })),
  });
}));

/** 名额释放后递补（幂等；withdraw 内部也会自动调用一次） */
router.post('/contests/:id/waitlist/promote', auth.authMiddleware, auth.requirePerm('ct:approve'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const r = regflow.promote(c.id, { limit: Number(req.body.limit || 10), user: req.user });
  audit.log(req.user, 'APPROVE', 'contests', c.id, { after: { promoted: r.promoted.length }, summary: `候补递补 ${r.promoted.length} 组` }, req);
  return ok(res, r);
}));

/** 驳回后改完再交（讨论区第 25/31 楼：不能一驳就死） */
router.post('/contest-registrations/:rid/resubmit', auth.authMiddleware, auth.requirePerm('ct:register'), wrap((req, res) => {
  const r = one(db.get('SELECT * FROM ct_registration WHERE id=? AND is_deleted=0', [req.params.rid]), '报名记录不存在');
  const c = contestOf(r.contest_id);
  if (r.apply_status !== 'rejected') throw new ApiError(`当前状态「${dict.dictLabel('ct_reg_status', r.apply_status)}」不允许重新提交，仅「已驳回」可重提`, 40212);
  const memberIds = db.jsonCol(r, 'snapshot', []).map((s) => s.id).filter(Boolean);
  if (req.user.scope === 'self' && memberIds.length && !memberIds.includes(req.user.memberId)) throw new ApiError('只能重新提交自己的报名', 40232);
  if (c.registration_deadline && today() > c.registration_deadline) throw new ApiError('报名已截止，无法重新提交', 40080);
  const division = req.body.division || r.division || null;
  if (division) {
    dict.validate('ct_division', division);
    const enabled = db.jsonCol(c, 'division_config', []);
    if (enabled.length && !enabled.includes(division)) throw new ApiError(`组别不在此赛事配置内，可选：${enabled.map((d) => dict.dictLabel('ct_division', d)).join('、')}`, 40220);
  }
  const form = regflow.validateForm(c, req.body.form_data || db.jsonCol(r, 'form_data', null), memberIds[0] || r.member_id);
  const data = { apply_status: 'pending', division, resubmit_count: Number(r.resubmit_count || 0) + 1, reject_reason: null, waitlist_pos: null };
  if (form.data) data.form_data = JSON.stringify(form.data);
  if (req.body.voucher_no !== undefined) data.voucher_no = req.body.voucher_no || null;
  if (req.body.travel_plan !== undefined) data.travel_plan = req.body.travel_plan || null;
  db.tx(() => {
    db.update('ct_registration', r.id, data, req.user);
    regflow.history({ registrationId: r.id, contestId: c.id, from: 'rejected', to: 'pending', action: 'resubmit', user: req.user, reason: req.body.reason || null, snapshot: { resubmitCount: data.resubmit_count, filled: form.filled || 0 } });
  });
  notify.pushToRoles({ roles: ['president', 'coach'], title: `报名重新提交：${c.name}`, content: `${req.user.name} 已按驳回意见修改并第 ${data.resubmit_count} 次重提，请复核。`, msgType: 'contest', bizRef: r.id, sender: req.user.name });
  audit.log(req.user, 'UPDATE', 'contests', c.id, { after: { resubmitCount: data.resubmit_count }, summary: `第 ${data.resubmit_count} 次重提报名 #${r.id}` }, req);
  return ok(res, { id: r.id, status: 'pending', resubmitCount: data.resubmit_count, filled: form.filled || 0 });
}));

/** 撤回报名：已通过的要立刻释放名额并递补后面的人（第 27/28 楼强调的递补闭环） */
router.post('/contest-registrations/:rid/withdraw', auth.authMiddleware, auth.requirePerm('ct:register'), wrap((req, res) => {
  const r = one(db.get('SELECT * FROM ct_registration WHERE id=? AND is_deleted=0', [req.params.rid]), '报名记录不存在');
  const c = contestOf(r.contest_id);
  if (['withdrawn', 'approved_final'].includes(r.apply_status)) throw new ApiError('该报名已撤回，无需重复操作', 40213);
  const memberIds = db.jsonCol(r, 'snapshot', []).map((s) => s.id).filter(Boolean);
  const self = memberIds.length && memberIds.includes(req.user.memberId);
  if (req.user.scope === 'self' && !self) throw new ApiError('只能撤回自己的报名', 40232);
  if (!req.body.reason && r.apply_status === 'approved') throw new ApiError('已通过的报名撤回需说明原因（名额会顺延给候补）', 40215);
  const promoted = db.tx(() => {
    db.update('ct_registration', r.id, { apply_status: 'withdrawn', withdrawn_at: regflow.now(), waitlist_pos: null }, req.user);
    regflow.history({ registrationId: r.id, contestId: c.id, from: r.apply_status, to: 'withdrawn', action: 'withdraw', user: req.user, reason: req.body.reason || null });
    return r.apply_status;
  });
  /* 递补必须在事务外：regflow.promote 内部自带事务，嵌在里面会触发 SQLite 嵌套事务错误 */
  const bump = (promoted === 'approved' || promoted === 'waitlist') ? regflow.promote(c.id, { limit: 1, user: req.user }) : { promoted: [] };
  notify.pushToRoles({ roles: ['president', 'coach'], title: `报名撤回：${c.name}`, content: `${req.user.name} 撤回报名 #${r.id}${req.body.reason ? '，原因：' + req.body.reason : ''}。${bump.promoted.length ? '已自动递补候补第 ' + (bump.promoted[0].from || 1) + ' 位。' : '候补队列暂无可递补人员。'}`, msgType: 'contest', bizRef: r.id, sender: req.user.name });
  audit.log(req.user, 'UPDATE', 'contests', c.id, { after: { from: r.apply_status, promoted: bump.promoted.length }, summary: `撤回报名 #${r.id}` }, req);
  return ok(res, { id: r.id, status: 'withdrawn', promoted: bump.promoted });
}));

/** 管理端改报名信息：缴费状态、凭证、组别、备注（名额调整走 promote） */
router.patch('/contest-registrations/:rid', auth.authMiddleware, auth.requirePerm('ct:approve'), wrap((req, res) => {
  const r = one(db.get('SELECT * FROM ct_registration WHERE id=? AND is_deleted=0', [req.params.rid]), '报名记录不存在');
  const c = contestOf(r.contest_id);
  const data = {};
  ['fee_paid', 'voucher_no', 'travel_plan', 'division', 'fee_amount'].forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  if (data.division) dict.validate('ct_division', data.division);
  if (data.fee_paid !== undefined) {
    data.fee_paid = data.fee_paid ? 1 : 0;
    if (data.fee_paid) data.paid_at = regflow.now();
  }
  noField(data);
  db.tx(() => {
    db.update('ct_registration', r.id, data, req.user);
    regflow.history({ registrationId: r.id, contestId: c.id, from: r.apply_status, to: r.apply_status, action: 'update_form', user: req.user, reason: req.body.reason || null, snapshot: data });
  });
  return ok(res, { id: r.id, changed: Object.keys(data) });
}));

/** 强制转正：候补越位插入，必须留理由（讨论区第 28 楼：教练有最终决定权但要可追溯） */
router.post('/contest-registrations/:rid/promote', auth.authMiddleware, auth.requirePerm('ct:approve'), wrap((req, res) => {
  const r = one(db.get('SELECT * FROM ct_registration WHERE id=? AND is_deleted=0', [req.params.rid]), '报名记录不存在');
  const c = contestOf(r.contest_id);
  required(req.body, ['reason']);
  if (!['waitlist', 'pending'].includes(r.apply_status)) throw new ApiError(`当前状态「${dict.dictLabel('ct_reg_status', r.apply_status)}」无需转正`, 40214);
  db.tx(() => {
    db.update('ct_registration', r.id, { apply_status: 'approved', waitlist_pos: null, approved_by: req.user.name, approved_at: regflow.now() }, req.user);
    regflow.history({ registrationId: r.id, contestId: c.id, from: r.apply_status, to: 'approved', action: 'promote', user: req.user, reason: req.body.reason, snapshot: { force: true, quota: c.team_quota } });
  });
  const ids = db.jsonCol(r, 'snapshot', []).map((s) => s.id).filter(Boolean);
  notify.push({ memberIds: ids, title: `参赛资格确认：${c.name}`, content: `经人工审定破格列入正式参赛，原因：${req.body.reason}`, msgType: 'contest', bizRef: r.id, sender: req.user.name });
  audit.log(req.user, 'APPROVE', 'contests', c.id, { after: { forced: r.id, reason: req.body.reason }, summary: `强制转正报名 #${r.id}` }, req);
  return ok(res, { id: r.id, status: 'approved', used: regflow.approvedCount(c.id), quota: Number(c.team_quota || 0) });
}));

router.get('/contest-registrations/:rid/history', auth.authMiddleware, auth.requirePerm('ct:read'), wrap((req, res) => {
  const rows = db.all('SELECT * FROM ct_reg_history WHERE registration_id=? AND is_deleted=0 ORDER BY id', [req.params.rid]);
  return ok(res, { total: rows.length, list: rows.map((h) => ({ ...h, snapshot: db.jsonCol(h, 'snapshot', null), fromLabel: h.from_status ? dict.dictLabel('ct_reg_status', h.from_status) : null, toLabel: h.to_status ? dict.dictLabel('ct_reg_status', h.to_status) : null })) });
}));

/* ==================================================== ⑤ 官方格式名单导出 */

const BUILTIN_COLS = [
  { label: '序号', key: '_no' },
  { label: '姓名', key: 'name' },
  { label: '学号', key: 'student_no' },
  { label: '年级', key: 'grade' },
  { label: '学校', key: 'school' },
  { label: '组别/赛项', key: 'division' },
  { label: '领队/教练', key: 'coach' },
  { label: '报名状态', key: 'status' },
  { label: '报名费(元)', key: 'fee' },
  { label: '缴费凭证', key: 'voucher' },
];

router.get('/contests/:id/export-columns', auth.authMiddleware, auth.requirePerm('ct:read'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  return ok(res, {
    builtin: BUILTIN_COLS.map((x) => x.label),
    templates: [
      { code: 'builtin', label: '通用校内台账' },
      { code: 'official', label: '主办方报名口径（内置列 + 自定义字段）' },
      { code: 'custom', label: '仅自定义表单字段' },
    ],
    custom: regflow.fieldsOf(c.id).map((f) => ({ key: f.key, label: f.label, sensitive: f.sensitive, type: f.field_type })),
  });
}));

/** 名单导出：默认脱敏，plain=1 需 ct:export 且记审计（身份证号交主办方场景） */
router.get('/contests/:id/registrations/export', auth.authMiddleware, auth.requirePerm('ct:read'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const tpl = req.query.template || 'builtin';
  const fields = regflow.fieldsOf(c.id);
  const statuses = (req.query.status || 'approved,pending,waitlist').split(',').filter(Boolean);
  const rows = db.all(`SELECT * FROM ct_registration WHERE contest_id=? AND is_deleted=0 ORDER BY apply_status, waitlist_pos, id`, [c.id])
    .filter((r) => statuses.includes(r.apply_status));
  const coachName = db.value("SELECT m.name FROM mem_member m JOIN sys_user u ON u.member_id=m.id WHERE u.role_code='coach' LIMIT 1") || '—';
  const flat = [];
  rows.forEach((r) => {
    const snap = db.jsonCol(r, 'snapshot', []);
    const form = db.jsonCol(r, 'form_data', {}) || {};
    const people = snap.length ? snap : [{ id: r.member_id, name: '（无队员快照）', student_no: '', grade: '' }];
    people.forEach((p) => flat.push({
      _no: flat.length + 1, name: p.name, student_no: p.student_no || '', grade: p.grade || '',
      school: '中南民族大学', division: r.division ? dict.dictLabel('ct_division', r.division) : '—',
      coach: coachName, status: dict.dictLabel('ct_reg_status', r.apply_status),
      fee: Number(r.fee_amount || 0), voucher: r.voucher_no || '',
      form: form,
    }));
  });
  const plain = String(req.query.plain || '0') === '1';
  if (plain && !auth.roleCan(req.user.role, 'ct:export')) throw new ApiError('明文导出含身份证/手机号，需要「导出参赛名单」权限（ct:export）', 403, 403);
  const columns = [];
  if (tpl !== 'custom') BUILTIN_COLS.forEach((col) => columns.push({ ...col, get: (r) => r[col.key] }));
  if (tpl !== 'builtin') {
    fields.forEach((f) => columns.push({
      label: f.label,
      get: (r) => {
        const v = r.form ? r.form[f.key] : undefined;
        if (v === undefined || v === null) return '';
        return plain || !f.sensitive ? v : regflow.maskValue(f, v);
      },
    }));
  }
  if (!columns.length) throw new ApiError('导出模板未匹配到任何列', 40222);
  audit.log(req.user, 'EXPORT', 'contests', c.id, { after: { template: tpl, plain: plain ? 1 : 0, rows: flat.length }, summary: `${plain ? '明文' : '脱敏'}导出 ${c.name} 名单 ${flat.length} 行` }, req);
  return csv(res, `${c.name.replace(/[\\/:*?"<>|\s]+/g, '_')}_参赛名单${plain ? '_明文' : ''}.csv`, columns, flat);
}));

/* ============================================== ④ 组别统计与团体总分 */

router.get('/contests/:id/divisions', auth.authMiddleware, auth.requirePerm('ct:read'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const rows = db.all(`SELECT division, COUNT(*) AS regs FROM ct_registration WHERE contest_id=? AND is_deleted=0 GROUP BY division`, [c.id]);
  const resRows = db.all(`SELECT division, COUNT(*) AS people, AVG(score) AS avg_score, MAX(score) AS top_score, SUM(score) AS sum_score,
      SUM(CASE WHEN medal IN ('gold','silver','bronze') THEN 1 ELSE 0 END) AS medals
      FROM ct_result WHERE contest_id=? AND is_deleted=0 GROUP BY division`, [c.id]);
  const enabled = db.jsonCol(c, 'division_config', []);
  const merged = new Map();
  const key = (d) => d || '（未分组）';
  rows.forEach((r) => merged.set(key(r.division), Object.assign(merged.get(key(r.division)) || { division: r.division }, { registrations: r.regs })));
  resRows.forEach((r) => merged.set(key(r.division), Object.assign(merged.get(key(r.division)) || { division: r.division }, {
    people: r.people, avgScore: r.avg_score === null ? null : Number(r.avg_score.toFixed(2)), topScore: r.top_score, sumScore: r.sum_score, medals: r.medals,
  })));
  const list = [...merged.values()].map((x) => ({ ...x, divisionLabel: x.division ? dict.dictLabel('ct_division', x.division) : '（未分组）', enabled: enabled.length === 0 || enabled.includes(x.division) }));
  return ok(res, { configured: enabled.map((d) => ({ code: d, label: dict.dictLabel('ct_division', d) })), total: list.length, list });
}));

/** 生成/刷新团体总分：按队伍 × 组别累加个人分，校内重排名（第 1/3/13/21 楼：天梯赛要团体分） */
router.post('/contests/:id/team-scores/compute', auth.authMiddleware, auth.requirePerm('ct:result'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const rows = db.all(`SELECT r.team_id, r.division, COUNT(*) AS member_count, SUM(IFNULL(r.score,0)) AS individual_sum,
      SUM(CASE WHEN r.medal='gold' THEN 5 WHEN r.medal='silver' THEN 3 WHEN r.medal='bronze' THEN 1 ELSE 0 END) AS medal_bonus
      FROM ct_result r WHERE r.contest_id=? AND r.is_deleted=0 AND r.team_id IS NOT NULL
      GROUP BY r.team_id, IFNULL(r.division,'')`, [c.id]);
  if (!rows.length) throw new ApiError('该赛事还没有可统计的成绩记录', 40223);
  const topN = Number(req.body.top_n || 0);   // >0 时只取队内前 N 名计分（天梯赛规则常见）
  let written = 0;
  db.tx(() => {
    const scored = rows.map((x) => {
      let sum = Number(x.individual_sum || 0);
      if (topN > 0) {
        const parts = db.all(`SELECT score FROM ct_result WHERE contest_id=? AND team_id=? AND IFNULL(division,'')=? AND is_deleted=0 ORDER BY score DESC LIMIT ?`,
          [c.id, x.team_id, x.division || '', topN]).map((p) => Number(p.score || 0));
        sum = parts.reduce((a, b) => a + b, 0);
      }
      return { ...x, sum };
    }).sort((a, b) => b.sum - a.sum);
    scored.forEach((x, i) => {
      const prev = db.get("SELECT * FROM ct_team_score WHERE contest_id=? AND IFNULL(team_id,0)=? AND IFNULL(division,'')=? AND is_deleted=0",
        [c.id, x.team_id || 0, x.division || '']);
      const data = {
        contest_id: c.id, team_id: x.team_id || null, division: x.division || null,
        member_count: Number(x.member_count || 0), individual_sum: Number(x.sum.toFixed(2)),
        bonus: Number(req.body.bonus || 0),
        total_score: Number((Number(x.sum) + Number(req.body.bonus || 0)).toFixed(2)),
        rank_in_school: i + 1, computed_at: regflow.now(),
        note: [topN > 0 ? `按队内前 ${topN} 名累加` : null, Number(x.medal_bonus || 0) ? `获奖折算分 ${x.medal_bonus}（金5/银3/铜1，仅登记不计入总分）` : null].filter(Boolean).join('；') || null,
      };
      if (prev) db.update('ct_team_score', prev.id, data, req.user); else db.insert('ct_team_score', data, req.user);
      written += 1;
    });
  });
  audit.log(req.user, 'CALCULATE', 'contests', c.id, { after: { written, topN }, summary: `重算团体总分 ${written} 条` }, req);
  return ok(res, { written, topN, list: db.all('SELECT * FROM ct_team_score WHERE contest_id=? AND is_deleted=0 ORDER BY rank_in_school', [c.id]) });
}));

router.get('/contests/:id/team-scores', auth.authMiddleware, auth.requirePerm('ct:read'), wrap((req, res) => {
  const rows = db.all(`SELECT s.*, t.name AS team_name FROM ct_team_score s LEFT JOIN team_team t ON t.id=s.team_id
      WHERE s.contest_id=? AND s.is_deleted=0 ORDER BY s.rank_in_school, s.id`, [req.params.id]);
  return ok(res, { total: rows.length, list: rows.map((s) => ({ ...s, divisionLabel: s.division ? dict.dictLabel('ct_division', s.division) : '（未分组）' })) });
}));

/** 录入外部赛事的团体全国名次与主办方奖项（官网成绩页只有人工能看到的，不做抓取） */
router.post('/contest-team-scores/:sid', auth.authMiddleware, auth.requirePerm('ct:result'), wrap((req, res) => {
  const s = one(db.get('SELECT * FROM ct_team_score WHERE id=? AND is_deleted=0', [req.params.sid]), '团体分记录不存在');
  required(req.body, []);
  const data = {};
  ['rank_national', 'school', 'bonus', 'note'].forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  noField(data);
  db.update('ct_team_score', s.id, data, req.user);
  return ok(res, { id: s.id, changed: Object.keys(data) });
}));

/* ============================================ ⑥ 外出参赛与差旅安全登记 */

router.get('/contests/:id/trips', auth.authMiddleware, auth.requirePerm('ct:read'), wrap((req, res) => {
  const rows = db.all(`SELECT t.*, m.name AS leader_name, k.need_trip_approve AS needRaw FROM ct_trip t
      LEFT JOIN mem_member m ON m.id=t.leader_member_id LEFT JOIN ct_contest k ON k.id=t.contest_id
      WHERE t.contest_id=? AND t.is_deleted=0 ORDER BY t.depart_date, t.id`, [req.params.id]);
  return ok(res, { total: rows.length, list: rows.map((t) => ({ ...t, member_ids: db.jsonCol(t, 'member_ids', []), needApprove: t.approve_status === 'pending' ? Number(t.needRaw || 0) : 0, transportLabel: dict.dictLabel('ct_transport', t.transport), statusLabel: dict.dictLabel('ct_trip_status', t.approve_status) })) });
}));

router.post('/contests/:id/trips', auth.authMiddleware, auth.requirePerm('ct:register'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  required(req.body, ['leader_member_id']);
  const leader = one(db.get('SELECT id,name FROM mem_member WHERE id=? AND is_deleted=0', [req.body.leader_member_id]), '领队会员不存在');
  if (!req.body.emergency_contact || !req.body.emergency_phone) throw new ApiError('外出参赛必须登记紧急联系人及电话（安全审批前置条件）', 40226);
  if (req.body.emergency_phone && !/^1[3-9]\d{9}$/.test(String(req.body.emergency_phone))) throw new ApiError('紧急联系人手机号格式不正确', 40218);
  if (req.body.transport) dict.validate('ct_transport', req.body.transport);
  if (req.body.depart_date && req.body.return_date && req.body.return_date < req.body.depart_date) throw new ApiError('返程日期不能早于出发日期', 40224);
  const data = {
    contest_id: c.id, registration_id: req.body.registration_id || null, leader_member_id: leader.id,
    depart_date: req.body.depart_date || c.start_date, return_date: req.body.return_date || c.end_date || c.start_date,
    transport: req.body.transport || null, transport_no: req.body.transport_no || null,
    hotel: req.body.hotel || null, room_plan: req.body.room_plan || null, gather_info: req.body.gather_info || null,
    insurance_company: req.body.insurance_company || null, insurance_no: req.body.insurance_no || null,
    emergency_contact: req.body.emergency_contact, emergency_phone: req.body.emergency_phone,
    member_ids: Array.isArray(req.body.member_ids) ? JSON.stringify(req.body.member_ids) : null,
    approve_status: Number(c.need_trip_approve || 0) === 1 ? 'pending' : 'approved',
    budget_amount: Number(req.body.budget_amount || 0), note: req.body.note || null,
  };
  const id = db.insert('ct_trip', data, req.user);
  const ids = data.member_ids ? JSON.parse(data.member_ids) : [leader.id];
  notify.pushToRoles({ roles: ['president', 'coach'], title: `外出参赛待审批：${c.name}`, content: `领队 ${leader.name}，${data.depart_date} 出发 / ${data.return_date} 返程，交通 ${data.transport || '待定'}，预算 ${data.budget_amount} 元。`, msgType: 'contest', bizRef: `trip:${id}`, sender: req.user.name });
  audit.log(req.user, 'CREATE', 'contests', c.id, { after: { ...data, member_ids: undefined }, summary: `登记外出行程 #${id}` }, req);
  return ok(res, { id, status: 'pending', needApprove: Number(c.need_trip_approve || 0) ? 1 : 0 });
}));

router.patch('/contest-trips/:tid', auth.authMiddleware, wrap((req, res) => {
  const t = one(db.get('SELECT * FROM ct_trip WHERE id=? AND is_deleted=0', [req.params.tid]), '行程不存在');
  if (!auth.roleCan(req.user.role, 'ct:trip') && t.leader_member_id !== req.user.memberId) throw new ApiError('只有领队或有审批权的人能修改行程', 403, 403);
  const data = {};
  ['registration_id', 'depart_date', 'return_date', 'transport', 'transport_no', 'hotel', 'room_plan', 'gather_info',
    'insurance_company', 'insurance_no', 'emergency_contact', 'emergency_phone', 'member_ids', 'budget_amount', 'settle_amount', 'note', 'leader_member_id'].forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  if (data.transport) dict.validate('ct_transport', data.transport);
  if (Array.isArray(data.member_ids)) data.member_ids = JSON.stringify(data.member_ids);
  noField(data);
  db.update('ct_trip', t.id, data, req.user);
  return ok(res, { id: t.id, changed: Object.keys(data) });
}));

router.post('/contest-trips/:tid/approve', auth.authMiddleware, auth.requirePerm('ct:trip'), wrap((req, res) => {
  const t = one(db.get('SELECT * FROM ct_trip WHERE id=? AND is_deleted=0', [req.params.tid]), '行程不存在');
  const c = contestOf(t.contest_id);
  if (t.approve_status === 'approved' || t.approve_status === 'done') throw new ApiError('该行程已批准，无需重复审批', 40225);
  const pass = req.body.pass !== false;
  if (!pass && !req.body.reason) throw new ApiError('驳回外出申请必须写明原因', 40215);
  const status = pass ? 'approved' : 'rejected';
  db.update('ct_trip', t.id, { approve_status: status, approver: req.user.name, approved_at: regflow.now(), reject_reason: pass ? null : req.body.reason }, req.user);
  const ids = [t.leader_member_id, ...db.jsonCol(t, 'member_ids', [])].filter(Boolean);
  notify.push({ memberIds: [...new Set(ids)], title: `外出参赛审批${pass ? '通过' : '未通过'}：${c.name}`, content: pass ? `${t.depart_date} ${t.gather_info || '集合信息见行程单'}，请领队携带参赛名单与保险单原件。` : `未批准，原因：${req.body.reason}`, msgType: 'contest', bizRef: `trip:${t.id}`, sender: req.user.name });
  audit.log(req.user, 'APPROVE', 'contests', c.id, { after: { trip: t.id, status }, summary: `外出行程 #${t.id} → ${status}` }, req);
  return ok(res, { id: t.id, status });
}));

/** 归来销假：把实际花费回填，供报销台账对齐 */
router.post('/contest-trips/:tid/finish', auth.authMiddleware, auth.requirePerm('ct:trip'), wrap((req, res) => {
  const t = one(db.get('SELECT * FROM ct_trip WHERE id=? AND is_deleted=0', [req.params.tid]), '行程不存在');
  if (t.approve_status !== 'approved') throw new ApiError('行程尚未批准，无法销假', 40225);
  db.update('ct_trip', t.id, { approve_status: 'done', settle_amount: Number(req.body.settle_amount || t.budget_amount || 0), note: req.body.note || t.note }, req.user);
  audit.log(req.user, 'UPDATE', 'contests', t.contest_id, { after: { trip: t.id, settle: req.body.settle_amount }, summary: `外出行程 #${t.id} 销假` }, req);
  return ok(res, { id: t.id, status: 'done', settleAmount: Number(req.body.settle_amount || t.budget_amount || 0) });
}));

/* ==================================================== ⑦ 参赛材料归档 */

router.get('/contests/:id/docs', auth.authMiddleware, auth.requirePerm('ct:read'), wrap((req, res) => {
  const where = ['d.contest_id=?', 'd.is_deleted=0']; const params = [req.params.id];
  if (req.query.docType) { where.push('d.doc_type=?'); params.push(req.query.docType); }
  if (req.query.memberId) { where.push('d.member_id=?'); params.push(Number(req.query.memberId)); }
  if (req.query.verified !== undefined && req.query.verified !== '') { where.push('d.verified=?'); params.push(Number(req.query.verified)); }
  const rows = db.all(`SELECT d.*, m.name AS member_name FROM ct_doc d LEFT JOIN mem_member m ON m.id=d.member_id
      WHERE ${where.join(' AND ')} ORDER BY d.doc_type, d.id`, params);
  const all = db.all('SELECT doc_type FROM ct_doc WHERE contest_id=? AND is_deleted=0', [req.params.id]);
  const stats = dict.DICTS.ct_doc_type.map((t) => ({ code: t.code, label: t.label, count: all.filter((x) => x.doc_type === t.code).length }));
  return ok(res, { total: rows.length, list: rows.map((x) => ({ ...x, typeLabel: dict.dictLabel('ct_doc_type', x.doc_type) })), stats });
}));

router.post('/contests/:id/docs', auth.authMiddleware, auth.requirePerm('ct:register'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const rows = Array.isArray(req.body.rows) ? req.body.rows : [req.body];
  if (!rows.length) throw new ApiError('材料 rows 不能为空', 40227);
  const created = []; const skipped = [];
  db.tx(() => {
    rows.forEach((r) => {
      required(r, ['doc_type', 'name']);
      dict.validate('ct_doc_type', r.doc_type);
      const mid = r.member_id || req.user.memberId;
      if (!mid) throw new ApiError('材料必须归属到具体会员（个人报名可省略 member_id，队伍报名请逐人上传）', 40001);
      const dup = db.get('SELECT id FROM ct_doc WHERE contest_id=? AND IFNULL(member_id,0)=? AND doc_type=? AND name=? AND is_deleted=0', [c.id, mid || 0, r.doc_type, r.name]);
      if (dup) { skipped.push({ id: dup.id, name: r.name }); return; }
      created.push(db.insert('ct_doc', {
        contest_id: c.id, registration_id: r.registration_id || null, member_id: mid, doc_type: r.doc_type, name: r.name,
        ref: r.ref || null, need_submit_official: r.need_submit_official ? 1 : 0, verified: 0, remark: r.remark || null,
      }, req.user));
    });
  });
  audit.log(req.user, 'CREATE', 'contests', c.id, { after: { created: created.length, skipped: skipped.length }, summary: `登记参赛材料 ${created.length} 份` }, req);
  return ok(res, { created, skipped, total: Number(db.value('SELECT COUNT(*) AS c FROM ct_doc WHERE contest_id=? AND is_deleted=0', [c.id]) || 0) });
}));

router.post('/contest-docs/:did/verify', auth.authMiddleware, auth.requirePerm('ct:trip'), wrap((req, res) => {
  const d = one(db.get('SELECT * FROM ct_doc WHERE id=? AND is_deleted=0', [req.params.did]), '材料不存在');
  const pass = req.body.pass !== false;
  db.update('ct_doc', d.id, { verified: pass ? 1 : 0, verified_by: req.user.name, verified_at: regflow.now(), remark: req.body.remark || d.remark }, req.user);
  if (d.member_id && !pass) notify.push({ memberIds: [d.member_id], title: '参赛材料需补交', content: `「${d.name}」未通过核验：${req.body.remark || '材料不清晰或不完整'}`, msgType: 'contest', bizRef: `doc:${d.id}`, sender: req.user.name });
  return ok(res, { id: d.id, verified: pass ? 1 : 0 });
}));

router.delete('/contest-docs/:did', auth.authMiddleware, wrap((req, res) => {
  const d = one(db.get('SELECT * FROM ct_doc WHERE id=? AND is_deleted=0', [req.params.did]), '材料不存在');
  if (!auth.roleCan(req.user.role, 'ct:trip') && d.member_id !== req.user.memberId) throw new ApiError('只能删除自己上传的材料', 403, 403);
  if (d.verified) throw new ApiError('已核验通过的材料不能删除，请先取消核验（防止名单与材料对不上）', 40228);
  db.softDelete('ct_doc', d.id, req.user);
  return ok(res, { id: d.id });
}));

/* ==================================================== ⑨ 缴费对账台账 */

router.get('/contests/:id/fee-audit', auth.authMiddleware, auth.requirePerm('ct:fee:read'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const regs = db.all(`SELECT r.*, t.name AS team_name FROM ct_registration r LEFT JOIN team_team t ON t.id=r.team_id
      WHERE r.contest_id=? AND r.is_deleted=0 AND r.apply_status IN ('approved','waitlist','pending') ORDER BY r.apply_status, r.id`, [c.id]);
  const approved = regs.filter((r) => r.apply_status === 'approved');
  const due = approved.reduce((a, r) => a + Number(r.fee_amount || 0), 0);
  const paidRows = approved.filter((r) => Number(r.fee_paid || 0) === 1);
  const paid = paidRows.reduce((a, r) => a + Number(r.fee_amount || 0), 0);
  const withVoucher = paidRows.filter((r) => r.voucher_no).length;
  const unpaid = approved.filter((r) => Number(r.fee_paid || 0) !== 1 && Number(r.fee_amount || 0) > 0)
    .map((r) => ({ id: r.id, team_name: r.team_name, names: db.jsonCol(r, 'snapshot', []).map((s) => s.name).join('/'), fee: Number(r.fee_amount || 0), submitted_by: r.submitted_by }));
  const reimburse = db.all(`SELECT f.item, SUM(f.amount) AS amount, SUM(CASE WHEN f.invoice_no IS NOT NULL THEN 1 ELSE 0 END) AS with_invoice, COUNT(*) AS c
      FROM ct_fee_record f WHERE f.contest_id=? AND f.is_deleted=0 GROUP BY f.item`, [c.id]);
  return ok(res, {
    contest: { id: c.id, name: c.name, fee_per_team: Number(c.fee_per_team || 0), need_voucher: Number(c.need_voucher || 0), paid_school: Number(c.is_paid_school || 0) },
    approvedCount: approved.length,
    due, paid, unpaidAmount: Number((due - paid).toFixed(2)),
    paidCount: paidRows.length, unpaidCount: unpaid.length,
    voucherRate: paidRows.length ? Number(((withVoucher / paidRows.length) * 100).toFixed(1)) : null,
    unpaidList: unpaid,
    reimburse: reimburse.map((x) => ({ item: x.item, amount: Number(x.amount || 0), records: x.c, withInvoice: x.with_invoice })),
    reimburseTotal: Number(reimburse.reduce((a, x) => a + Number(x.amount || 0), 0).toFixed(2)),
  });
}));

/** 批量登记缴费（不做在线支付，只落状态；金额对不上必须写说明，第 18/29 楼共识） */
router.post('/contests/:id/fee-audit/mark', auth.authMiddleware, auth.requirePerm('ct:fee:review'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const ids = Array.isArray(req.body.ids) ? req.body.ids.map(Number) : [];
  if (!ids.length) throw new ApiError('请至少选择一条报名记录', 40001);
  const paid = Number(req.body.amount || 0);
  if (paid && req.body.reason === undefined) {
    const expect = db.all('SELECT fee_amount FROM ct_registration WHERE contest_id=? AND id IN (' + ids.map(() => '?').join(',') + ')', [c.id, ...ids])
      .reduce((a, r) => a + Number(r.fee_amount || 0), 0);
    if (Math.abs(expect - paid) > 0.01) throw new ApiError(`实收 ${paid} 元与应收 ${expect} 元不一致，请传 reason 说明差额`, 40229);
  }
  const marked = [];
  db.tx(() => {
    ids.forEach((id) => {
      const r = db.get('SELECT * FROM ct_registration WHERE id=? AND contest_id=? AND is_deleted=0', [id, c.id]);
      if (!r) return;
      db.update('ct_registration', id, { fee_paid: 1, paid_at: regflow.now(), voucher_no: req.body.voucher_no || r.voucher_no }, req.user);
      regflow.history({ registrationId: id, contestId: c.id, from: r.apply_status, to: r.apply_status, action: 'update_form', user: req.user, reason: req.body.reason || '批量登记缴费', snapshot: { fee_paid: 1, voucher_no: req.body.voucher_no || r.voucher_no } });
      marked.push(id);
      const mids = db.jsonCol(r, 'snapshot', []).map((s) => s.id).filter(Boolean);
      if (mids.length) notify.push({ memberIds: mids, title: `缴费已确认：${c.name}`, content: `费用登记完成${req.body.voucher_no ? '，凭证号 ' + (req.body.voucher_no) : ''}。`, msgType: 'contest', bizRef: id, sender: req.user.name });
    });
  });
  audit.log(req.user, 'UPDATE', 'contests', c.id, { after: { marked: marked.length, amount: paid }, summary: `批量登记缴费 ${marked.length} 笔` }, req);
  return ok(res, { marked, count: marked.length });
}));

/* ==================================================== ⑩ 节点催办扫描 */

router.get('/contests/:id/remind-preview', auth.authMiddleware, auth.requirePerm('ct:read'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  if (!c.registration_deadline) throw new ApiError('该赛事未设置报名截止时间，无法计算催办节点', 40231);
  const nodes = db.jsonCol(c, 'remind_days', [7, 3, 1]);
  const left = Math.ceil((Date.parse(c.registration_deadline) - Date.parse(today())) / 864e5);
  const unpaid = db.all(`SELECT id, submitted_by FROM ct_registration WHERE contest_id=? AND apply_status='approved' AND fee_amount>0 AND IFNULL(fee_paid,0)=0 AND is_deleted=0`, [c.id]);
  const missingDoc = db.all(`SELECT m.id FROM mem_member m WHERE m.member_status='active' AND m.is_deleted=0
      AND EXISTS (SELECT 1 FROM ct_registration r WHERE r.contest_id=? AND r.member_id=m.id AND r.apply_status='approved' AND r.is_deleted=0)
      AND NOT EXISTS (SELECT 1 FROM ct_doc d WHERE d.contest_id=? AND d.member_id=m.id AND d.is_deleted=0)`, [c.id, c.id]);
  const notReg = Number(db.value(`SELECT COUNT(*) AS c FROM mem_member m WHERE m.member_status='active' AND m.is_deleted=0
      AND NOT EXISTS (SELECT 1 FROM ct_registration r WHERE r.contest_id=? AND r.is_deleted=0
        AND r.apply_status IN ('pending','approved','waitlist','draft')
        AND (r.member_id=m.id OR EXISTS (SELECT 1 FROM json_each(r.snapshot) WHERE json_extract(value,'$.id')=m.id)))`, [c.id]) || 0);
  return ok(res, {
    deadline: c.registration_deadline, daysLeft: left, nodes,
    hitNode: nodes.filter((n) => left === Number(n)),
    targets: { notRegistered: notReg, unpaid: unpaid.length, missingDoc: missingDoc.length },
  });
}));

/**
 * 催办扫描（幂等）：系统内没有定时器，本接口由外部 cron 或页面按钮调用；
 * 同一 (scene, contest, member, node) 只发一次，写 sys_remind_log 去重。
 */
router.post('/contests/:id/reminders/scan', auth.authMiddleware, auth.requirePerm('ct:notice'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  if (!c.registration_deadline) throw new ApiError('该赛事未设置报名截止时间，无法催办', 40231);
  const nodes = db.jsonCol(c, 'remind_days', [7, 3, 1]).map(Number).filter((n) => Number.isFinite(n) && n >= 0);
  if (!nodes.length) throw new ApiError('催办节点 remind_days 配置非法', 40230);
  /* 场景参数先校验，避免「不在催办窗口」的早退把非法入参一起放过去 */
  const scenes = Array.isArray(req.body.scenes) && req.body.scenes.length ? req.body.scenes : ['contest_reg', 'contest_pay', 'contest_doc'];
  scenes.forEach((s) => dict.validate('ct_remind_scene', s));
  const left = Math.ceil((Date.parse(c.registration_deadline) - Date.parse(today())) / 864e5);
  const forced = req.body.ignore_window === true || Number(req.body.ignore_window) === 1;
  const node = forced ? Math.max(...nodes) : nodes.find((n) => left <= n);
  if (!forced && node === undefined && left > 0) return ok(res, { sent: 0, reason: `距报名截止还有 ${left} 天，未进入催办窗口（可传 ignore_window=1 手动补发）` });
  const tag = forced ? 'manual' : (left <= 0 ? 'closed' : `deadline_${node}`);
  const out = {};
  db.tx(() => {
    scenes.forEach((scene) => {
      let targets = [];
      let title = ''; let content = '';
      if (scene === 'contest_reg') {
        targets = db.all(`SELECT m.id FROM mem_member m WHERE m.member_status='active' AND m.is_deleted=0
            AND NOT EXISTS (SELECT 1 FROM ct_registration r WHERE r.contest_id=? AND r.member_id=m.id AND r.apply_status IN ('pending','approved','waitlist','draft') AND r.is_deleted=0)`, [c.id]);
        title = `报名提醒：${c.name}`;
        content = left <= 0 ? `${c.name} 报名通道已关闭；如需补报请联系教练。` : `报名截止 ${c.registration_deadline}（还剩 ${left} 天），请在系统内提交报名并填写报名表。`;
      } else if (scene === 'contest_pay') {
        targets = db.all(`SELECT r.member_id AS id FROM ct_registration r WHERE r.contest_id=? AND r.apply_status='approved' AND r.fee_amount>0 AND IFNULL(r.fee_paid,0)=0 AND r.member_id IS NOT NULL AND r.is_deleted=0`, [c.id]);
        title = `缴费提醒：${c.name}`;
        content = `你已报名 ${c.name}，报名费 ${Number(db.value('SELECT fee_per_team FROM ct_contest WHERE id=?', [c.id]) || 0)} 元尚未登记，请尽快缴纳并回传凭证号。`;
      } else {
        targets = db.all(`SELECT r.member_id AS id FROM ct_registration r WHERE r.contest_id=? AND r.apply_status='approved' AND r.member_id IS NOT NULL AND r.is_deleted=0
            AND NOT EXISTS (SELECT 1 FROM ct_doc d WHERE d.contest_id=r.contest_id AND d.member_id=r.member_id AND d.is_deleted=0)`, [c.id]);
        title = `材料补交提醒：${c.name}`;
        content = `${c.name} 需要提交报名表/证件照等材料，系统内还没有你的材料记录，请补交。`;
      }
      let sent = 0; let dup = 0;
      targets.filter((t) => t.id).forEach((t) => {
        const hit = db.get('SELECT id FROM sys_remind_log WHERE scene=? AND biz_id=? AND member_id=? AND node=? AND is_deleted=0', [scene, c.id, t.id, tag]);
        if (hit) { dup += 1; return; }
        notify.push({ memberIds: [t.id], title, content, msgType: 'contest', bizRef: `remind:${scene}:${c.id}`, sender: req.user.name });
        db.insert('sys_remind_log', { scene, biz_id: c.id, member_id: t.id, node: tag, sent_at: regflow.now(), channel: 'inner' }, req.user);
        sent += 1;
      });
      out[scene] = { targets: targets.length, sent, duplicated: dup };
    });
  });
  audit.log(req.user, 'NOTIFY', 'contests', c.id, { after: out, summary: `催办扫描 node=${tag}` }, req);
  return ok(res, { node: tag, daysLeft: left, scenes: out, totalSent: Object.values(out).reduce((a, x) => a + x.sent, 0) });
}));

/* ============================================ ⑧ 个人参赛履历 / 我的报名 */

router.get('/members/:id/contests', auth.authMiddleware, auth.requirePerm('member:read'), wrap((req, res) => {
  const mid = Number(req.params.id);
  const m = one(db.get('SELECT id,name,student_no,grade FROM mem_member WHERE id=? AND is_deleted=0', [mid]), '会员不存在');
  const regs = db.all(`SELECT r.*, c.name AS contest_name, c.contest_type, c.start_date, c.registration_deadline, c.status AS contest_status
      FROM ct_registration r JOIN ct_contest c ON c.id=r.contest_id
      WHERE r.is_deleted=0 AND (r.member_id=? OR EXISTS (SELECT 1 FROM json_each(r.snapshot) WHERE json_extract(value,'$.id')=?))
      ORDER BY c.start_date DESC, r.id DESC`, [mid, mid]);
  const rows = regs.map((r) => {
    const result = db.get('SELECT * FROM ct_result WHERE contest_id=? AND is_deleted=0 AND (member_id=? OR team_id IN (SELECT team_id FROM ct_registration WHERE id=? AND team_id IS NOT NULL))', [r.contest_id, mid, r.id]);
    return {
      registration_id: r.id, contest_id: r.contest_id, contest_name: r.contest_name,
      contest_type: r.contest_type, typeLabel: dict.dictLabel('contest_type', r.contest_type),
      contest_date: r.start_date, contest_status: r.contest_status,
      status: r.apply_status, statusLabel: dict.dictLabel('ct_reg_status', r.apply_status),
      division: r.division, divisionLabel: r.division ? dict.dictLabel('ct_division', r.division) : null,
      fee_amount: Number(r.fee_amount || 0), fee_paid: Number(r.fee_paid || 0),
      result: result ? { rank_no: result.rank_no, solved_count: result.solved_count, medal: result.medal, medalLabel: dict.dictLabel('medal', result.medal), score: result.score, rank_national: result.rank_national, division: result.division } : null,
      docs: db.all('SELECT id,doc_type,name,verified FROM ct_doc WHERE contest_id=? AND member_id=? AND is_deleted=0', [r.contest_id, mid]),
      team_name: r.team_id ? db.value('SELECT name FROM team_team WHERE id=?', [r.team_id]) : null,
    };
  });
  const medals = rows.filter((x) => x.result && ['gold', 'silver', 'bronze'].includes(x.result.medal));
  return ok(res, {
    member: m,
    summary: {
      contests: new Set(rows.map((x) => x.contest_id)).size, applied: rows.length,
      approved: rows.filter((x) => ['approved'].includes(x.status)).length,
      waitlist: rows.filter((x) => x.status === 'waitlist').length,
      withResult: rows.filter((x) => x.result).length,
      medals: medals.length,
      goldCount: rows.filter((x) => x.result && x.result.medal === 'gold').length,
      selfPaidTotal: Number(rows.reduce((a, x) => a + (x.fee_paid ? x.fee_amount : 0), 0).toFixed(2)),
    },
    total: rows.length, list: rows,
  });
}));

router.get('/my/registrations', auth.authMiddleware, auth.requirePerm('ct:read'), wrap((req, res) => {
  const mid = req.user.memberId;
  if (!mid) return ok(res, { total: 0, list: [], note: '当前账号未绑定会员，无法查看报名' });
  const rows = db.all(`SELECT r.*, c.name AS contest_name, c.start_date, c.registration_deadline, c.team_quota, c.status AS contest_status, c.division_config
      FROM ct_registration r JOIN ct_contest c ON c.id=r.contest_id
      WHERE r.is_deleted=0 AND (r.member_id=? OR EXISTS (SELECT 1 FROM json_each(r.snapshot) WHERE json_extract(value,'$.id')=?))
      ORDER BY c.start_date DESC, r.id DESC`, [mid, mid]);
  return ok(res, {
    total: rows.length,
    list: rows.map((r) => ({
      id: r.id, contest_id: r.contest_id, contest_name: r.contest_name, contest_status: r.contest_status,
      start_date: r.start_date, deadline: r.registration_deadline,
      status: r.apply_status, statusLabel: dict.dictLabel('ct_reg_status', r.apply_status),
      reject_reason: r.reject_reason, resubmit_count: Number(r.resubmit_count || 0),
      waitlist_pos: r.waitlist_pos, division: r.division, divisionLabel: r.division ? dict.dictLabel('ct_division', r.division) : null,
      fee_amount: Number(r.fee_amount || 0), fee_paid: Number(r.fee_paid || 0), voucher_no: r.voucher_no,
      filledFields: Object.keys(db.jsonCol(r, 'form_data', {}) || {}).length,
      canResubmit: r.apply_status === 'rejected',
      docs: db.all('SELECT doc_type,name,verified FROM ct_doc WHERE contest_id=? AND member_id=? AND is_deleted=0', [r.contest_id, mid]),
    })),
  });
}));

/* ==================================================== 总览（治理台首屏） */

router.get('/contests/:id/nxc-summary', auth.authMiddleware, auth.requirePerm('ct:read'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const cnt = (sql, p) => Number(db.value(sql, p) || 0);
  const fields = regflow.fieldsOf(c.id);
  const waitlist = cnt("SELECT COUNT(*) AS c FROM ct_registration WHERE contest_id=? AND apply_status='waitlist' AND is_deleted=0", [c.id]);
  const rejected = cnt("SELECT COUNT(*) AS c FROM ct_registration WHERE contest_id=? AND apply_status='rejected' AND is_deleted=0", [c.id]);
  const trips = cnt('SELECT COUNT(*) AS c FROM ct_trip WHERE contest_id=? AND is_deleted=0', [c.id]);
  const pendingTrip = cnt("SELECT COUNT(*) AS c FROM ct_trip WHERE contest_id=? AND approve_status='pending' AND is_deleted=0", [c.id]);
  const docs = cnt('SELECT COUNT(*) AS c FROM ct_doc WHERE contest_id=? AND is_deleted=0', [c.id]);
  const unverified = cnt('SELECT COUNT(*) AS c FROM ct_doc WHERE contest_id=? AND verified=0 AND is_deleted=0', [c.id]);
  const scores = cnt('SELECT COUNT(*) AS c FROM ct_team_score WHERE contest_id=? AND is_deleted=0', [c.id]);
  const histories = cnt('SELECT COUNT(*) AS c FROM ct_reg_history h JOIN ct_registration r ON r.id=h.registration_id WHERE r.contest_id=? AND h.is_deleted=0', [c.id]);
  return ok(res, {
    contest: { id: c.id, name: c.name, typeLabel: dict.dictLabel('contest_type', c.contest_type), status: c.status, mode: dict.dictLabel('ct_reg_mode', c.reg_mode || 'both'), deadline: c.registration_deadline, quota: Number(c.team_quota || 0), official_url: c.official_url },
    items: [
      { no: '①', name: '报名表字段模板', count: fields.length, required: fields.filter((f) => f.required).length, ok: fields.length > 0 },
      { no: '②', name: '报名状态机留痕', count: histories, rejected, ok: histories > 0 },
      { no: '③', name: '名额候补与递补', count: waitlist, ok: true, note: waitlist ? '候补中' : '无候补' },
      { no: '④', name: '组别与团体总分', count: scores, ok: true },
      { no: '⑤', name: '名单导出', count: BUILTIN_COLS.length + fields.length, ok: true, note: '列数（内置+自定义）' },
      { no: '⑥', name: '外出与差旅登记', count: trips, pending: pendingTrip, ok: trips > 0 },
      { no: '⑦', name: '参赛材料归档', count: docs, unverified, ok: docs > 0 },
      { no: '⑧', name: '参赛履历聚合', count: cnt("SELECT COUNT(DISTINCT member_id) AS c FROM ct_registration WHERE contest_id=? AND member_id IS NOT NULL AND is_deleted=0", [c.id]), ok: true, note: '可按会员查询' },
      { no: '⑨', name: '缴费对账', count: cnt("SELECT COUNT(*) AS c FROM ct_registration WHERE contest_id=? AND apply_status='approved' AND fee_amount>0 AND is_deleted=0", [c.id]), ok: true },
      { no: '⑩', name: '节点催办', count: cnt('SELECT COUNT(*) AS c FROM sys_remind_log WHERE scene LIKE \'contest_%\' AND biz_id=? AND is_deleted=0', [c.id]), ok: true, note: c.registration_deadline ? '已设截止' : '未设截止时间' },
    ],
  });
}));

module.exports = router;
