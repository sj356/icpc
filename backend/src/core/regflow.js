/**
 * 报名流转共用逻辑（主题讨论 6 的核心结论：不为每个比赛复制一套报名代码，
 * 用「字段模板 + 状态机 + 名额候补」把蓝桥杯/码蹄杯/天梯赛/百度之星收敛成同一条流程）。
 *
 * contest.js 与 contestnxc.js 都依赖本文件，避免两处各写一套校验导致口径漂移。
 */
const db = require('./db');
const dict = require('./dict');
const notify = require('./notify');
const { ApiError } = require('./http');

const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

/** 一个赛事的报名字段模板（select 候选值统一反序列化，免得调用方各解一次） */
function fieldsOf(contestId) {
  return db.all('SELECT * FROM ct_form_field WHERE contest_id=? AND is_deleted=0 ORDER BY sort, id', [contestId])
    .map((f) => ({ ...f, options: db.jsonCol(f, 'options', []) }));
}

/** 内置字段：会员档案已有的信息不必再配一遍模板，报名提交时自动带出 */
function builtinValues(memberId) {
  const m = db.get('SELECT id, name, student_no, grade, phone, email, member_status FROM mem_member WHERE id=?', [memberId]);
  if (!m) return {};
  return {
    name: m.name, student_no: m.student_no, grade: m.grade, phone: m.phone, email: m.email,
  };
}

/**
 * 表单校验：按模板逐字段核必填/格式/长度/取值域。
 * 返回补全内置值后的规范化对象；不合规直接抛业务码，绝不静默放行。
 */
function validateForm(contest, formData, memberId) {
  const fields = fieldsOf(contest.id);
  if (!fields.length) return { data: formData && Object.keys(formData).length ? formData : null, filled: 0, note: '未配置表单模板' };
  const src = { ...builtinValues(memberId), ...(formData || {}) };
  const out = {};
  const errs = [];
  for (const f of fields) {
    let v = src[f.key];
    if (v !== undefined && typeof v === 'string') v = v.trim();
    const empty = v === undefined || v === null || v === '';
    if (empty) {
      if (f.required) errs.push(`缺少必填项「${f.label}」`);
      continue;
    }
    if (f.field_type === 'number') {
      if (!/^-?\d+(\.\d+)?$/.test(String(v))) errs.push(`「${f.label}」必须是数字`);
      else v = Number(v);
    } else if (f.field_type === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v)) || Number.isNaN(Date.parse(String(v)))) errs.push(`「${f.label}」日期格式应为 YYYY-MM-DD`);
    } else if (f.field_type === 'phone') {
      if (!/^1[3-9]\d{9}$/.test(String(v))) errs.push(`「${f.label}」手机号格式不正确`);
    } else if (f.field_type === 'idcard') {
      // 只做形状校验（15/18 位，末位可为 X），不接公安接口
      if (!/^(\d{15}|(\d{17}[\dXx]))$/.test(String(v))) errs.push(`「${f.label}」身份证号格式不正确`);
    } else if (f.field_type === 'select') {
      const opts = (f.options || []).map((o) => (o && o.value !== undefined ? String(o.value) : String(o)));
      if (opts.length && !opts.includes(String(v))) errs.push(`「${f.label}」取值只能是：${opts.join('/')}`);
    } else if (f.field_type === 'checkbox') {
      v = (v === true || v === 1 || v === '1' || v === 'true') ? 1 : 0;
      if (f.required && !v) errs.push(`「${f.label}」必须勾选`);
    }
    if (f.max_length > 0 && String(v).length > f.max_length) errs.push(`「${f.label}」超出 ${f.max_length} 字符上限`);
    if (f.pattern) {
      let re = null;
      try { re = new RegExp(f.pattern); } catch (_) { re = null; }
      if (re && !re.test(String(v))) errs.push(`「${f.label}」不符合约定格式`);
    }
    out[f.key] = v;
  }
  if (errs.length) throw Object.assign(new ApiError('报名表单校验未通过：' + errs.join('；'), 40210), { detail: errs });
  return { data: out, filled: Object.keys(out).length };
}

/** 敏感字段脱敏：列表接口默认打码，导出接口通过 ?plain=1 显式申请明文 */
function maskValue(field, v) {
  const s = v === null || v === undefined ? '' : String(v);
  if (!s) return s;
  if (field.field_type === 'idcard' || /idcard|身份证/i.test(field.key || '')) return s.length > 6 ? s.slice(0, 4) + '**********' + s.slice(-2) : '******';
  if (field.field_type === 'phone' || /phone|手机/i.test(field.key || '')) return s.length >= 11 ? s.slice(0, 3) + '****' + s.slice(-4) : '****';
  return s;
}

function maskFormData(contestId, formData) {
  if (!formData) return null;
  const map = {};
  fieldsOf(contestId).forEach((f) => { if (f.sensitive || f.field_type === 'idcard' || f.field_type === 'phone') map[f.key] = f; });
  const out = { ...formData };
  Object.keys(map).forEach((k) => { if (out[k] !== undefined) out[k] = maskValue(map[k], out[k]); });
  return out;
}

/** 状态流转留痕（讨论区第 25/31 楼：驳回后要能看到是谁、为什么、改了几次） */
function history({ registrationId, contestId, from, to, action, user, reason, snapshot }) {
  return db.insert('ct_reg_history', {
    registration_id: registrationId, contest_id: contestId || null,
    from_status: from || null, to_status: to || null, action,
    actor: user ? user.name : 'system', actor_role: user ? user.role : 'system',
    reason: reason || null, snapshot: snapshot ? JSON.stringify(snapshot) : null,
  }, user || null);
}

/** 已通过报名数（候补不占名额，撤回后自动释放） */
function approvedCount(contestId) {
  return Number(db.value("SELECT COUNT(*) AS c FROM ct_registration WHERE contest_id=? AND apply_status='approved' AND is_deleted=0", [contestId]) || 0);
}

function nextWaitlistPos(contestId) {
  const max = Number(db.value("SELECT COALESCE(MAX(waitlist_pos),0) AS m FROM ct_registration WHERE contest_id=? AND apply_status='waitlist' AND is_deleted=0", [contestId]) || 0);
  return max + 1;
}

/**
 * 审批落位：名额够就通过，名额满转候补并排位次。
 * 返回 { status, pos, quota, used }，由调用方决定是报错还是提示（40085 保留给「名额已满且不允许候补」的老语义）。
 */
function resolveAdmit(contest, reg, user, { allowWaitlist = true, reason = null } = {}) {
  const quota = Number(contest.team_quota || 0);
  const used = approvedCount(contest.id);
  if (used < quota) {
    db.update('ct_registration', reg.id, { apply_status: 'approved', approved_by: user ? user.name : null, approved_at: now(), waitlist_pos: null }, user || null);
    history({ registrationId: reg.id, contestId: contest.id, from: reg.apply_status, to: 'approved', action: 'approve', user, reason, snapshot: { quota, used: used + 1 } });
    return { status: 'approved', pos: null, quota, used: used + 1 };
  }
  if (!allowWaitlist) return { status: 'blocked', quota, used };
  /* 已经在候补队列里的记录再次点“通过”不该把自己往后挪，原位返回 */
  if (reg.apply_status === 'waitlist') {
    return { status: 'waitlist', pos: Number(reg.waitlist_pos || 0) || nextWaitlistPos(contest.id), quota, used };
  }
  const pos = nextWaitlistPos(contest.id);
  db.update('ct_registration', reg.id, { apply_status: 'waitlist', waitlist_pos: pos, approved_by: null, approved_at: null }, user || null);
  history({ registrationId: reg.id, contestId: contest.id, from: reg.apply_status, to: 'waitlist', action: 'waitlist', user, reason: reason || `名额已满（${used}/${quota}），列入候补第 ${pos} 位`, snapshot: { quota, used } });
  return { status: 'waitlist', pos, quota, used };
}

/** 递补：名额释放后按候补位次依次转正，幂等，可反复调用 */
function promote(contestId, { limit = 10, user = null, silent = false } = {}) {
  const contest = db.get('SELECT * FROM ct_contest WHERE id=? AND is_deleted=0', [contestId]);
  if (!contest) throw new ApiError('赛事不存在', 40404, 404);
  const quota = Number(contest.team_quota || 0);
  const promoted = [];
  let used = approvedCount(contestId);
  const queue = db.all("SELECT * FROM ct_registration WHERE contest_id=? AND apply_status='waitlist' AND is_deleted=0 ORDER BY waitlist_pos, id", [contestId]);
  for (const r of queue) {
    if (promoted.length >= limit) break;
    if (quota > 0 && used >= quota) break;
    db.tx(() => {
      db.update('ct_registration', r.id, { apply_status: 'approved', waitlist_pos: null, approved_by: user ? user.name : 'system', approved_at: now() }, user || null);
      history({ registrationId: r.id, contestId, from: 'waitlist', to: 'approved', action: 'promote', user, reason: '名额释放自动递补', snapshot: { quota, used: used + 1 } });
    });
    promoted.push({ id: r.id, from: r.waitlist_pos, team_id: r.team_id, member_id: r.member_id });
    used += 1;
    if (!silent) {
      const ids = db.jsonCol(r, 'snapshot', []).map((s) => s.id).filter(Boolean);
      if (ids.length) notify.push({ memberIds: ids, title: `候补转正：${contest.name}`, content: `前面有队员退出，你已递补为正式参赛，比赛时间 ${contest.start_date || '待定'}。`, msgType: 'contest', bizRef: r.id, sender: user ? user.name : '系统' });
    }
  }
  return { quota, used, promoted, left: queue.length - promoted.length };
}

module.exports = {
  now, fieldsOf, builtinValues, validateForm, maskFormData, maskValue,
  history, approvedCount, nextWaitlistPos, resolveAdmit, promote,
};
