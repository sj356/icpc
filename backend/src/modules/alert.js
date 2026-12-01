/**
 * W5+ 训练域增强 B（来源：学习通主题讨论 3「训练管理子系统」49 条回复）
 *   功能② 落后预警与提醒规则（阈值/对象/范围可配，自动推站内信 + 教练端逾期汇总） 40/49 楼，新增呼声第一
 *   功能③ 补卡申请与审批（请假/漏卡走审批，全程留痕）                          20/49 楼
 *   附加：打卡内容结构化（时长/完成题数/遇到的问题）与统计                       21/49 楼
 *
 * 设计取舍：预警不做定时守护进程（一期无常驻调度），而是「规则表 + 扫描接口」，
 * 前端进入训练看板时手动/自动触发一次扫描，后台接口本身幂等（同一规则同一人同一任务
 * 未处理的预警不会重复生成），二期可挂 cron 直接复用。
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
const dayOffset = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

/* ==================================================== 功能② 预警规则 CRUD */

router.get('/training/alerts/rules', auth.authMiddleware, auth.requirePerm('trn:read'), wrap((req, res) => {
  const result = db.page('trn_alert_rule', { order: 'id ASC', query: req.query });
  result.list = result.list.map((r) => ({
    ...r,
    ruleTypeLabel: dict.dictLabel('alert_type', r.rule_type),
    deptName: r.dept_id ? db.value('SELECT name FROM org_dept WHERE id=?', [r.dept_id]) : null,
    tierLabel: r.tier ? dict.dictLabel('member_tier', r.tier) : '全部梯队',
    hitCount: Number(db.value('SELECT COUNT(*) AS c FROM trn_alert WHERE rule_id=?', [r.id]) || 0),
  }));
  return ok(res, result);
}));

router.post('/training/alerts/rules', auth.authMiddleware, auth.requirePerm('trn:update'), wrap((req, res) => {
  required(req.body, ['name', 'rule_type']);
  dict.validate('alert_type', req.body.rule_type);
  const threshold = Number(req.body.threshold || 0);
  if (!threshold || threshold < 0) throw new ApiError('阈值必须为正整数（天数或完成率%）', 40099);
  if (!req.body.to_member && !req.body.to_coach) throw new ApiError('提醒对象至少勾选会员或教练', 40092);
  const data = {
    name: req.body.name, rule_type: req.body.rule_type, threshold,
    dept_id: req.body.dept_id || null, tier: req.body.tier || null,
    member_ids: req.body.member_ids && req.body.member_ids.length ? JSON.stringify(req.body.member_ids) : null,
    to_member: req.body.to_member === false ? 0 : 1, to_coach: req.body.to_coach === false ? 0 : 1,
    enabled: req.body.enabled === false ? 0 : 1, remark: req.body.remark || null,
  };
  const id = db.insert('trn_alert_rule', data, req.user);
  audit.log(req.user, 'CREATE', 'alertRules', id, { after: data, summary: `新建预警规则「${data.name}」` }, req);
  return ok(res, { id });
}));

router.patch('/training/alerts/rules/:id', auth.authMiddleware, auth.requirePerm('trn:update'), wrap((req, res) => {
  const r = one(db.get('SELECT * FROM trn_alert_rule WHERE id=? AND is_deleted=0', [req.params.id]), '预警规则不存在');
  const data = {};
  ['name', 'rule_type', 'threshold', 'dept_id', 'tier', 'remark'].forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  if (req.body.member_ids !== undefined) data.member_ids = req.body.member_ids && req.body.member_ids.length ? JSON.stringify(req.body.member_ids) : null;
  if (req.body.to_member !== undefined) data.to_member = req.body.to_member ? 1 : 0;
  if (req.body.to_coach !== undefined) data.to_coach = req.body.to_coach ? 1 : 0;
  if (req.body.enabled !== undefined) data.enabled = req.body.enabled ? 1 : 0;
  if (data.rule_type) dict.validate('alert_type', data.rule_type);
  db.update('trn_alert_rule', r.id, data, req.user);
  audit.log(req.user, 'UPDATE', 'alertRules', r.id, { before: r, after: data }, req);
  return ok(res, { id: r.id });
}));

router.delete('/training/alerts/rules/:id', auth.authMiddleware, auth.requirePerm('trn:update'), wrap((req, res) => {
  const r = one(db.get('SELECT * FROM trn_alert_rule WHERE id=? AND is_deleted=0', [req.params.id]), '预警规则不存在');
  db.tx(() => {
    db.softDelete('trn_alert_rule', r.id, req.user);
    db.run("UPDATE trn_alert SET status='ignored' WHERE rule_id=? AND status='open'", [r.id]);
  });
  audit.log(req.user, 'DELETE', 'alertRules', r.id, { before: r }, req);
  return ok(res, { id: r.id });
}));

/* ==================================================== 功能② 扫描与处理 */

/** 会员范围过滤（部门 / 梯队 / 指定人员） */
function scopeMembers(rule) {
  let rows = db.all("SELECT id,name,code,dept_id,tier FROM mem_member WHERE is_deleted=0 AND member_status IN ('active','probation')");
  if (rule.dept_id) rows = rows.filter((r) => Number(r.dept_id) === Number(rule.dept_id));
  if (rule.tier) rows = rows.filter((r) => (r.tier || 'rookie') === rule.tier);
  if (rule.member_ids) {
    const set = new Set((() => { try { return JSON.parse(rule.member_ids); } catch (_) { return []; } })().map(Number));
    if (set.size) rows = rows.filter((r) => set.has(r.id));
  }
  return rows;
}

const CANDIDATES = {
  deadline_near(rule) {
    return db.all(`SELECT a.member_id, a.task_id, t.title, t.deadline, m.name
        FROM trn_assignment a JOIN trn_task t ON t.id=a.task_id JOIN mem_member m ON m.id=a.member_id
        WHERE a.status!='done' AND t.is_deleted=0 AND t.deadline BETWEEN date('now') AND date('now',?)
        ORDER BY t.deadline`, [`+${Number(rule.threshold) || 2} day`]);
  },
  overdue(rule) {
    return db.all(`SELECT a.member_id, a.task_id, t.title, t.deadline, m.name,
          CAST(julianday('now') - julianday(t.deadline) AS INTEGER) AS lag_days
        FROM trn_assignment a JOIN trn_task t ON t.id=a.task_id JOIN mem_member m ON m.id=a.member_id
        WHERE a.status!='done' AND t.is_deleted=0 AND t.deadline <= date('now',?)`,
      [`-${Math.max(1, Number(rule.threshold) || 1)} day`]);
  },
  inactive(rule) {
    return db.all(`SELECT m.id AS member_id, NULL AS task_id, NULL AS title, NULL AS deadline, m.name,
          (SELECT MAX(checkin_date) FROM trn_checkin WHERE member_id=m.id) AS last_day
        FROM mem_member m
        WHERE m.is_deleted=0 AND m.member_status IN ('active','probation')
          AND (SELECT MAX(checkin_date) FROM trn_checkin WHERE member_id=m.id) IS NOT NULL
          AND (SELECT MAX(checkin_date) FROM trn_checkin WHERE member_id=m.id) < date('now',?)`,
      [`-${Number(rule.threshold) || 7} day`]);
  },
  stage_lag(rule) {
    const rows = db.all(`SELECT s.id AS stage_id, s.name, m.id AS member_id, m.name AS member_name,
          COUNT(a.id) AS total, SUM(CASE WHEN a.status='done' THEN 1 ELSE 0 END) AS done
        FROM trn_stage s
        JOIN trn_task t ON t.stage_id=s.id AND t.is_deleted=0
        JOIN trn_assignment a ON a.task_id=t.id
        JOIN mem_member m ON m.id=a.member_id
        WHERE s.is_deleted=0 AND s.status='active' GROUP BY s.id, m.id HAVING total>0`);
    const line = Number(rule.threshold) || 70;
    return rows.filter((r) => (r.done / r.total) * 100 < line)
      .map((r) => ({ ...r, member_id: r.member_id, task_id: null, title: `阶段「${r.name}」`, deadline: null, name: r.member_name, rate: Number((r.done / r.total * 100).toFixed(1)) }));
  },
};

function alertText(rule, hit) {
  const th = Number(rule.threshold) || 0;
  if (rule.rule_type === 'deadline_near') return `训练任务「${hit.title}」将于 ${hit.deadline} 截止（还剩 ${Math.max(0, Math.round((new Date(hit.deadline) - new Date()) / 86400000))} 天），尚未完成`;
  if (rule.rule_type === 'overdue') return `训练任务「${hit.title}」已逾期 ${hit.lag_days || 0} 天（截止 ${hit.deadline}），仍未完成`;
  if (rule.rule_type === 'inactive') return `已连续 ${hit.last_day ? Math.round((new Date() - new Date(hit.last_day)) / 86400000) : th} 天没有训练打卡记录`;
  if (rule.rule_type === 'stage_lag') return `${hit.title} 阶段完成率仅 ${hit.rate}%，低于预警线 ${th}%`;
  return rule.name;
}

/** 扫描：按启用规则生成预警 + 推送站内信（dryRun=true 只算不写） */
router.post('/training/alerts/scan', auth.authMiddleware, auth.requirePerm('trn:assign'), wrap((req, res) => {
  const dryRun = req.body.dryRun === true;
  const only = req.body.rule_id ? [one(db.get('SELECT * FROM trn_alert_rule WHERE id=? AND is_deleted=0', [req.body.rule_id]))]
    : db.all('SELECT * FROM trn_alert_rule WHERE is_deleted=0 AND enabled=1');
  const out = { rules: 0, hits: 0, created: 0, notified: 0, dryRun, byType: {} };
  const coachIds = db.all("SELECT member_id FROM sys_user WHERE is_deleted=0 AND role_code IN ('coach','president','vice_president') AND member_id IS NOT NULL").map((r) => r.member_id);
  for (const rule of only) {
    const fn = CANDIDATES[rule.rule_type];
    if (!fn) continue;
    out.rules += 1;
    const allow = new Set(scopeMembers(rule).map((m) => m.id));
    const hits = fn(rule).filter((h) => allow.has(Number(h.member_id)));
    out.byType[rule.rule_type] = (out.byType[rule.rule_type] || 0) + hits.length;
    out.hits += hits.length;
    if (dryRun) continue;
    for (const hit of hits) {
      const dup = db.get(`SELECT id FROM trn_alert WHERE rule_id=? AND member_id=? AND alert_type=? AND status='open' AND COALESCE(task_id,-1)=COALESCE(?,-1)`,
        [rule.id, hit.member_id, rule.rule_type, hit.task_id]);
      if (dup) continue;
      const level = rule.rule_type === 'overdue' ? 'danger' : rule.rule_type === 'stage_lag' ? 'warn' : 'info';
      const aid = db.insert('trn_alert', {
        rule_id: rule.id, member_id: hit.member_id, task_id: hit.task_id || null,
        stage_id: hit.stage_id || null, alert_type: rule.rule_type, level,
        content: `${rule.name}：${alertText(rule, hit)}`,
        snapshot: JSON.stringify({ deadline: hit.deadline || null, title: hit.title || null, rate: hit.rate || null, last_day: hit.last_day || null }),
        status: 'open',
      }, req.user);
      out.created += 1;
      const targets = [];
      if (rule.to_member) targets.push(Number(hit.member_id));
      if (rule.to_coach) targets.push(...coachIds);
      if (targets.length) {
        notify.push({ memberIds: [...new Set(targets.filter(Boolean))], title: `训练预警（${dict.dictLabel('alert_type', rule.rule_type)}）`, content: `${hit.name || ''} ${alertText(rule, hit)}。`, msgType: 'task', bizRef: aid, sender: '训练预警' });
        out.notified += 1;
      }
    }
    db.update('trn_alert_rule', rule.id, { last_run_at: now() }, req.user);
  }
  if (!dryRun) audit.log(req.user, 'ALERT_SCAN', 'alerts', null, { after: out, summary: `扫描 ${out.rules} 条规则，新增预警 ${out.created} 条` }, req);
  return ok(res, out);
}));

function alertRows(where, params, limit) {
  return db.all(`SELECT a.*, m.name AS member_name, m.code AS member_code, m.tier, r.name AS rule_name, r.rule_type
      FROM trn_alert a JOIN mem_member m ON m.id=a.member_id LEFT JOIN trn_alert_rule r ON r.id=a.rule_id
      WHERE a.is_deleted=0 ${where} ORDER BY CASE a.level WHEN 'danger' THEN 0 WHEN 'warn' THEN 1 ELSE 2 END, a.id DESC LIMIT ?`, [...params, limit || 200])
    .map((a) => ({ ...a, alertTypeLabel: dict.dictLabel('alert_type', a.alert_type), statusLabel: dict.dictLabel('alert_status', a.status), tierLabel: dict.dictLabel('member_tier', a.tier || 'rookie'), snapshot: (() => { try { return JSON.parse(a.snapshot || '{}'); } catch (_) { return {}; } })() }));
}

router.get('/training/alerts', auth.authMiddleware, auth.requirePerm('trn:read'), wrap((req, res) => {
  const where = []; const params = [];
  if (req.query.status) { where.push('a.status=?'); params.push(req.query.status); }
  if (req.query.alertType) { where.push('a.alert_type=?'); params.push(req.query.alertType); }
  if (req.query.memberId) { where.push('a.member_id=?'); params.push(req.query.memberId); }
  if (req.query.level) { where.push('a.level=?'); params.push(req.query.level); }
  if (req.user.scope === 'self') { where.push('a.member_id=?'); params.push(req.user.memberId || -1); }
  const clause = where.length ? `AND ${where.join(' AND ')}` : '';
  const total = Number(db.value(`SELECT COUNT(*) AS c FROM trn_alert a WHERE a.is_deleted=0 ${clause}`, params) || 0);
  const size = Math.min(Number(req.query.size || 100) || 100, 300);
  return ok(res, { list: alertRows(clause, params, size), total, size });
}));

/** 我的预警（会员端，不需要 trn:read） */
router.get('/training/alerts/my', auth.authMiddleware, wrap((req, res) => {
  if (!req.user.memberId) return ok(res, { list: [], total: 0, open: 0 });
  const list = alertRows('AND a.member_id=? AND a.status=\'open\'', [req.user.memberId], 50);
  return ok(res, { list, total: list.length, open: list.length });
}));

router.post('/training/alerts/:id/handle', auth.authMiddleware, auth.requirePerm('trn:assign'), wrap((req, res) => {
  const a = one(db.get('SELECT * FROM trn_alert WHERE id=? AND is_deleted=0', [req.params.id]), '预警不存在');
  const data = { status: req.body.accept === false ? 'ignored' : 'handled', handled_by: req.user.name, handled_at: now(), handle_note: req.body.note || null };
  db.update('trn_alert', a.id, data, req.user);
  if (data.status === 'handled' && req.body.notify !== false) {
    notify.push({ memberIds: [a.member_id], title: '教练提醒', content: `${a.content}${data.handle_note ? `｜处理意见：${data.handle_note}` : ''}`, msgType: 'task', bizRef: a.id, sender: req.user.name });
  }
  audit.log(req.user, 'ALERT_HANDLE', 'alerts', a.id, { before: { status: a.status }, after: data, summary: data.status === 'handled' ? '已督促处理' : '标记忽略' }, req);
  return ok(res, { id: a.id, ...data });
}));

/** 教练端逾期汇总表（40 楼：不要只提醒，还要能看到全局谁拖了） */
router.get('/training/alerts/summary', auth.authMiddleware, auth.requirePerm('trn:read'), wrap((req, res) => {
  const byTask = db.all(`SELECT t.id, t.code, t.title, t.deadline, t.task_type, COUNT(a.id) AS total,
        SUM(CASE WHEN a.status='done' THEN 1 ELSE 0 END) AS done,
        SUM(CASE WHEN a.status!='done' AND t.deadline<date('now') THEN 1 ELSE 0 END) AS overdue
      FROM trn_task t LEFT JOIN trn_assignment a ON a.task_id=t.id
      WHERE t.is_deleted=0 GROUP BY t.id HAVING total>0 ORDER BY overdue DESC, done*1.0/total ASC LIMIT 30`)
    .map((r) => ({ ...r, rate: r.total ? Number((r.done / r.total * 100).toFixed(1)) : 0, taskTypeLabel: dict.dictLabel('task_type', r.task_type) }));
  const byMember = db.all(`SELECT m.id, m.name, m.code, m.tier,
        SUM(CASE WHEN a.status!='done' AND t.deadline<date('now') THEN 1 ELSE 0 END) AS overdue,
        COUNT(a.id) AS total,
        SUM(CASE WHEN a.status='done' THEN 1 ELSE 0 END) AS done
      FROM trn_assignment a JOIN trn_task t ON t.id=a.task_id JOIN mem_member m ON m.id=a.member_id
      WHERE t.is_deleted=0 AND m.member_status IN ('active','probation') GROUP BY m.id HAVING overdue>0 ORDER BY overdue DESC LIMIT 30`)
    .map((r) => ({ ...r, tierLabel: dict.dictLabel('member_tier', r.tier || 'rookie'), rate: r.total ? Number((r.done / r.total * 100).toFixed(1)) : 0 }));
  const counts = { open: Number(db.value("SELECT COUNT(*) AS c FROM trn_alert WHERE is_deleted=0 AND status='open'") || 0), danger: Number(db.value("SELECT COUNT(*) AS c FROM trn_alert WHERE is_deleted=0 AND status='open' AND level='danger'") || 0), weekNew: Number(db.value("SELECT COUNT(*) AS c FROM trn_alert WHERE is_deleted=0 AND created_at>=date('now','-7 day')") || 0), handled: Number(db.value("SELECT COUNT(*) AS c FROM trn_alert WHERE is_deleted=0 AND status='handled'") || 0) };
  const byType = dict.dictOptions('alert_type').map((d) => ({ type: d.code, label: d.label, count: Number(db.value('SELECT COUNT(*) AS c FROM trn_alert WHERE is_deleted=0 AND alert_type=?', [d.code]) || 0) }));
  return ok(res, { byTask, byMember, counts, byType, generatedAt: now() });
}));

/* ==================================================== 功能③ 补卡申请与审批 */

/** 提交补卡/请假申请：无记录则先建「缺勤 + 待审批」，有记录则把该条转为待审批 */
router.post('/training/checkin/apply', auth.authMiddleware, auth.requirePerm('trn:do'), wrap((req, res) => {
  required(req.body, ['checkin_date', 'reason']);
  if (String(req.body.reason).trim().length < 4) throw new ApiError('补卡理由太短，请写清具体情况（至少 4 个字）', 40099);
  if (req.body.checkin_date > today()) throw new ApiError('不能给未来日期补卡', 40099);
  const mid = auth.roleCan(req.user.role, 'trn:assign') && req.body.member_id ? Number(req.body.member_id) : (req.user.memberId || null);
  if (!mid) throw new ApiError('当前账号未绑定会员，无法申请补卡', 40092);
  const m = one(db.get('SELECT id,name FROM mem_member WHERE id=? AND is_deleted=0', [mid]), '会员不存在');
  const type = req.body.checkin_type || 'train';
  const want = req.body.want_status || 'present';
  dict.validate('checkin_status', want);
  const row = db.get('SELECT * FROM trn_checkin WHERE member_id=? AND checkin_date=? AND checkin_type=?', [mid, req.body.checkin_date, type]);
  const base = { member_id: m.id, member_name: m.name, checkin_date: req.body.checkin_date, checkin_type: type, plan_id: req.body.plan_id || (row && row.plan_id) || null, task_id: req.body.task_id || (row && row.task_id) || null };
  let id;
  db.tx(() => {
    if (row && row.apply_status === 'pending') throw new ApiError('该日期已有待审批的补卡申请', 40097);
    const data = { ...base, status: row ? row.status : 'absent', remark: req.body.remark || (row && row.remark) || null,
      apply_status: 'pending', apply_reason: String(req.body.reason).trim(), apply_at: now(),
      want_status: want, approver: null, approve_at: null, approve_note: null };
    if (row) { db.update('trn_checkin', row.id, data, req.user); id = row.id; } else { id = db.insert('trn_checkin', data, req.user); }
  });
  const coaches = db.all("SELECT member_id FROM sys_user WHERE is_deleted=0 AND role_code IN ('coach','president','vice_president') AND member_id IS NOT NULL").map((r) => r.member_id);
  if (coaches.length) notify.push({ memberIds: coaches, title: '补卡待审批', content: `${m.name} 申请补 ${req.body.checkin_date} 的打卡：${req.body.reason}`, msgType: 'system', bizRef: id, sender: req.user.name });
  audit.log(req.user, 'CHECKIN_APPLY', 'checkin', id, { after: { date: req.body.checkin_date, reason: req.body.reason, want_status: want }, summary: `${m.name} 申请补卡 ${req.body.checkin_date}` }, req);
  return ok(res, { id, apply_status: 'pending', want_status: want });
}));

router.get('/training/checkin/approvals', auth.authMiddleware, auth.requirePerm('trn:assign'), wrap((req, res) => {
  const where = ["apply_status IS NOT NULL AND apply_status!='none'"]; const params = [];
  if (req.query.status) { where.push('apply_status=?'); params.push(req.query.status); }
  else { where.push("apply_status='pending'"); }
  return ok(res, db.page('trn_checkin', { where, params, order: 'apply_at DESC, id DESC', query: req.query }));
}));

router.post('/training/checkin/:id/approve', auth.authMiddleware, auth.requirePerm('trn:assign'), wrap((req, res) => {
  const c = one(db.get('SELECT * FROM trn_checkin WHERE id=? AND is_deleted=0', [req.params.id]), '打卡记录不存在');
  if (c.apply_status !== 'pending') throw new ApiError('该记录没有待审批的补卡申请', 40097);
  const accept = req.body.accept !== false;
  const finalStatus = accept ? (req.body.status || c.want_status || 'present') : (c.status || 'absent');
  dict.validate('checkin_status', finalStatus);
  const data = { apply_status: accept ? 'approved' : 'rejected', approver: req.user.name, approve_at: now(), approve_note: req.body.note || null, status: finalStatus };
  db.update('trn_checkin', c.id, data, req.user);
  notify.push({ memberIds: [c.member_id], title: accept ? '补卡申请已通过' : '补卡申请未通过', content: `${c.checkin_date} 的补卡${accept ? '已批准，考勤记为' + dict.dictLabel('checkin_status', finalStatus) : '被驳回'}${data.approve_note ? `：${data.approve_note}` : ''}`, msgType: 'system', bizRef: c.id, sender: req.user.name });
  audit.log(req.user, 'CHECKIN_APPROVE', 'checkin', c.id, { before: { status: c.status, apply_status: c.apply_status }, after: data, summary: `${accept ? '批准' : '驳回'} ${c.member_name} ${c.checkin_date} 补卡` }, req);
  return ok(res, { id: c.id, ...data });
}));

/* ============================================ 附加：训练时长与内容统计（21/49 楼） */

router.get('/training/checkin/stats', auth.authMiddleware, auth.requirePerm('trn:read'), wrap((req, res) => {
  const where = ['is_deleted=0']; const params = [];
  if (req.query.from) { where.push('checkin_date>=?'); params.push(req.query.from); }
  if (req.query.to) { where.push('checkin_date<=?'); params.push(req.query.to); }
  if (req.query.memberId) { where.push('member_id=?'); params.push(req.query.memberId); }
  if (req.user.scope === 'self') { where.push('member_id=?'); params.push(req.user.memberId || -1); }
  const w = where.join(' AND ');
  const byMember = db.all(`SELECT member_id, member_name, COUNT(*) AS days,
        COALESCE(SUM(duration_min),0) AS minutes, COALESCE(SUM(solved_count),0) AS solved,
        SUM(CASE WHEN status='present' THEN 1 ELSE 0 END) AS present,
        SUM(CASE WHEN status='late' THEN 1 ELSE 0 END) AS late,
        SUM(CASE WHEN status='leave' THEN 1 ELSE 0 END) AS leave_cnt,
        SUM(CASE WHEN apply_status='approved' THEN 1 ELSE 0 END) AS makeup
      FROM trn_checkin WHERE ${w} GROUP BY member_id ORDER BY minutes DESC`, params)
    .map((r) => ({ ...r, hours: Number((r.minutes / 60).toFixed(1)), avgMinPerDay: r.days ? Number((r.minutes / r.days).toFixed(0)) : 0 }));
  const byDate = db.all(`SELECT checkin_date AS day, COUNT(*) AS people, COALESCE(SUM(duration_min),0) AS minutes
      FROM trn_checkin WHERE ${w} GROUP BY checkin_date ORDER BY checkin_date DESC LIMIT 60`, params).reverse();
  const totals = db.get(`SELECT COUNT(*) AS days, COALESCE(SUM(duration_min),0) AS minutes, COALESCE(SUM(solved_count),0) AS solved,
      COUNT(DISTINCT member_id) AS people FROM trn_checkin WHERE ${w}`, params);
  return ok(res, { byMember, byDate, totals: { ...totals, hours: Number((totals.minutes / 60).toFixed(1)) } });
}));

module.exports = router;


