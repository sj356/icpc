/**
 * W7 赛事域：XCPC（网络预选赛/区域赛）、校赛、非 XCPC（蓝桥杯等）统一建模，
 * 覆盖赛事策划 → 报名与名额 → 行程与费用报销 → 成绩归档 → 赛后简报与经验库。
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
const REVIEW_ROLES = ['super_admin', 'president', 'coach'];

/* ---------------------------------------------------------------- 赛事 */

router.get('/contests', auth.authMiddleware, auth.requirePerm('ct:read'), wrap((req, res) => {
  const where = []; const params = [];
  if (req.query.contestType) { where.push('contest_type=?'); params.push(req.query.contestType); }
  if (req.query.status) { where.push('status=?'); params.push(req.query.status); }
  const result = db.page('ct_contest', { where, params, order: 'start_date DESC, id DESC', query: req.query, keyword: req.query.keyword, keywordCols: ['name', 'code', 'organizer'] });
  result.list = result.list.map((c) => ({
    ...c, typeLabel: dict.dictLabel('contest_type', c.contest_type),
    registrationCount: Number(db.value("SELECT COUNT(*) AS c FROM ct_registration WHERE contest_id=? AND apply_status='approved' AND is_deleted=0", [c.id]) || 0),
    resultCount: Number(db.value('SELECT COUNT(*) AS c FROM ct_result WHERE contest_id=? AND is_deleted=0', [c.id]) || 0),
  }));
  return ok(res, result);
}));

router.get('/contests/calendar', auth.authMiddleware, wrap((req, res) => {
  const rows = db.all(`SELECT id, code, name, contest_type, start_date, end_date, registration_deadline, location, status, team_quota
      FROM ct_contest WHERE is_deleted=0 AND status NOT IN ('archived') ORDER BY start_date`);
  const today = new Date().toISOString().slice(0, 10);
  return ok(res, rows.map((r) => ({ ...r, typeLabel: dict.dictLabel('contest_type', r.contest_type),
    daysLeft: r.registration_deadline ? Math.ceil((Date.parse(r.registration_deadline) - Date.parse(today)) / 864e5) : null,
    urgent: r.registration_deadline && Date.parse(r.registration_deadline) - Date.parse(today) <= 3 * 864e5 })));
}));

router.post('/contests', auth.authMiddleware, auth.requirePerm('ct:create'), wrap((req, res) => {
  required(req.body, ['name', 'contest_type']);
  dict.validate('contest_type', req.body.contest_type);
  const data = { code: db.nextCode('ct_contest', 'code', 'CT', 4) };
  ['name', 'contest_type', 'organizer', 'start_date', 'end_date', 'location', 'registration_deadline', 'team_quota', 'fee_per_team', 'is_paid_school', 'need_voucher', 'notice',
    'reg_mode', 'division_config', 'official_url', 'need_trip_approve', 'remind_days', 'min_members', 'max_members', 'allow_waitlist'].forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  data.status = req.body.status || 'announce';
  data.team_quota = Number(data.team_quota || 10);
  data.fee_per_team = Number(data.fee_per_team || 0);
  const id = db.insert('ct_contest', data, req.user);
  if (req.body.notify !== false) {
    const ids = db.all("SELECT id FROM mem_member WHERE is_deleted=0 AND member_status='active'").map((r) => r.id);
    notify.push({ memberIds: ids, title: `赛事通知：${data.name}`, content: `类型「${dict.dictLabel('contest_type', data.contest_type)}」，报名截止 ${data.registration_deadline || '待定'}，队伍名额 ${data.team_quota} 支。${data.notice || ''}`, msgType: 'contest', bizRef: id, sender: req.user.name });
  }
  audit.log(req.user, 'CREATE', 'contests', id, { after: data }, req);
  return ok(res, { id, code: data.code });
}));

router.patch('/contests/:id', auth.authMiddleware, auth.requirePerm('ct:update'), wrap((req, res) => {
  const c = one(db.get('SELECT * FROM ct_contest WHERE id=? AND is_deleted=0', [req.params.id]));
  const data = {};
  ['name', 'contest_type', 'organizer', 'start_date', 'end_date', 'location', 'registration_deadline', 'team_quota', 'fee_per_team', 'is_paid_school', 'need_voucher', 'notice', 'status', 'result_summary',
    'reg_mode', 'division_config', 'official_url', 'need_trip_approve', 'remind_days', 'min_members', 'max_members', 'allow_waitlist'].forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  db.update('ct_contest', c.id, data, req.user);
  audit.log(req.user, 'UPDATE', 'contests', c.id, { after: data }, req);
  return ok(res, { id: c.id });
}));

router.get('/contests/registrations', auth.authMiddleware, auth.requirePerm('ct:read'), wrap((req, res) => {
  const where = []; const params = [];
  if (req.query.applyStatus) { where.push('apply_status=?'); params.push(req.query.applyStatus); }
  if (req.query.contestId) { where.push('contest_id=?'); params.push(req.query.contestId); }
  if (req.query.division) { where.push('division=?'); params.push(req.query.division); }
  const result = db.page('ct_registration', { where, params, order: 'id DESC', query: req.query });
  result.list = result.list.map((r) => ({
    ...r,
    contestName: db.value('SELECT name FROM ct_contest WHERE id=?', [r.contest_id]),
    teamName: r.team_id ? db.value('SELECT name FROM team_team WHERE id=?', [r.team_id]) : null,
    snapshot: db.jsonCol(r, 'snapshot', []),
    statusLabel: dict.dictLabel('ct_reg_status', r.apply_status),
    divisionLabel: r.division ? dict.dictLabel('ct_division', r.division) : null,
    formData: regflow.maskFormData(r.contest_id, db.jsonCol(r, 'form_data', null)),
    form_data: undefined,   /* 原 JSON 串含明文身份证/手机号，一律不外发，只给脱敏后的 formData */
  }));
  return ok(res, result);
}));

/** 赛后经验库（静态路径必须注册在 /contests/:id 之前） */
router.get('/contests/experience', auth.authMiddleware, wrap((req, res) => {
  const rows = db.all("SELECT id, name, contest_type, start_date, result_summary FROM ct_contest WHERE is_deleted=0 AND result_summary IS NOT NULL ORDER BY start_date DESC");
  const list = rows.map((r) => ({ ...r, typeLabel: dict.dictLabel('contest_type', r.contest_type), brief: db.jsonCol(r, 'result_summary', {}).brief || null })).filter((r) => r.brief);
  return ok(res, req.query.keyword ? list.filter((r) => JSON.stringify(r.brief).includes(req.query.keyword)) : list);
}));

router.get('/contests/:id', auth.authMiddleware, auth.requirePerm('ct:read'), wrap((req, res) => {
  const c = one(db.get('SELECT * FROM ct_contest WHERE id=? AND is_deleted=0', [req.params.id]));
  const regs = db.all(`SELECT r.*, t.name AS team_name, m.name AS member_name FROM ct_registration r
      LEFT JOIN team_team t ON t.id=r.team_id LEFT JOIN mem_member m ON m.id=r.member_id
      WHERE r.contest_id=? AND r.is_deleted=0 ORDER BY r.apply_status, r.id`, [c.id]);
  const divisions = db.jsonCol(c, 'division_config', []);
  return ok(res, {
    ...c, typeLabel: dict.dictLabel('contest_type', c.contest_type),
    modeLabel: dict.dictLabel('ct_reg_mode', c.reg_mode || 'both'),
    registrations: regs.map((r) => ({
      ...r, snapshot: db.jsonCol(r, 'snapshot', []),
      statusLabel: dict.dictLabel('ct_reg_status', r.apply_status),
      divisionLabel: r.division ? dict.dictLabel('ct_division', r.division) : null,
      formData: regflow.maskFormData(c.id, db.jsonCol(r, 'form_data', null)),
      form_data: undefined,   /* 同上：只下发脱敏后的 formData */
    })),
    results: db.all(`SELECT r.*, t.name AS team_name FROM ct_result r LEFT JOIN team_team t ON t.id=r.team_id
        WHERE r.contest_id=? AND r.is_deleted=0 ORDER BY r.rank_no`, [c.id]),
    fees: db.all('SELECT * FROM ct_fee_record WHERE contest_id=? AND is_deleted=0', [c.id]),
    formFields: regflow.fieldsOf(c.id).map((f) => ({ ...f, typeLabel: dict.dictLabel('ct_reg_field_type', f.field_type), options: f.options })),
    divisionOptions: divisions.map((d) => ({ code: d, label: dict.dictLabel('ct_division', d) })),
    statusStats: ['draft', 'pending', 'approved', 'waitlist', 'rejected', 'withdrawn'].map((s) => ({
      status: s, label: dict.dictLabel('ct_reg_status', s),
      count: regs.filter((r) => r.apply_status === s).length,
    })).filter((x) => x.count > 0 || ['pending', 'approved', 'waitlist'].includes(x.status)),
    quotaLeft: Math.max(0, Number(c.team_quota || 0) - Number(db.value("SELECT COUNT(*) AS c FROM ct_registration WHERE contest_id=? AND apply_status='approved' AND is_deleted=0", [c.id]) || 0)),
  });
}));

/* ---------------------------------------------------------------- 报名 */

router.post('/contests/:id/register', auth.authMiddleware, auth.requirePerm('ct:register'), wrap((req, res) => {
  const c = one(db.get('SELECT * FROM ct_contest WHERE id=? AND is_deleted=0', [req.params.id]));
  if (c.registration_deadline && new Date().toISOString().slice(0, 10) > c.registration_deadline) throw new ApiError('报名已截止', 40080);
  const teamId = req.body.team_id || null;
  // 个人报名允许省略 member_id（用当前账号绑定的会员），此前必须手填 ID，学员端很难调对
  const memberId = teamId ? null : (req.body.member_id || req.user.memberId);
  if (!teamId && !memberId) throw new ApiError('需要提供 team_id 或 member_id', 40081);

  /* 报名模式与组别配置（主题讨论 6：一套流程 + 配置区分赛事，不再按比赛名称拆功能） */
  const mode = c.reg_mode || 'both';
  if (teamId && mode === 'personal') throw new ApiError('该赛事只开放个人报名', 40219);
  if (!teamId && mode === 'team') throw new ApiError('该赛事必须以队伍为单位报名', 40219);
  let division = req.body.division || null;
  const enabled = db.jsonCol(c, 'division_config', []);
  if (division) {
    dict.validate('ct_division', division);
    if (enabled.length && !enabled.includes(division)) {
      throw new ApiError(`组别不在此赛事配置内，可选：${enabled.map((d) => dict.dictLabel('ct_division', d)).join('、')}`, 40220);
    }
  }

  let members = [];
  if (teamId) {
    const dup = db.get('SELECT id FROM ct_registration WHERE contest_id=? AND team_id=? AND apply_status!=\'withdrawn\' AND is_deleted=0', [c.id, teamId]);
    if (dup) throw new ApiError('该队伍已报名本次赛事', 40084);
    members = db.all(`SELECT m.id,name,student_no,grade FROM team_member tm JOIN mem_member m ON m.id=tm.member_id
        WHERE tm.team_id=? AND tm.status='active' ORDER BY tm.seat`, [teamId]);
    const min = Number(c.min_members || 0);
    const max = Number(c.max_members || 0);
    if (min > 0) {
      if (members.length < min) throw new ApiError(`队伍仅 ${members.length} 人，本赛事要求至少 ${min} 人`, 40083);
    } else if (members.length < 3) {
      throw new ApiError(`队伍仅 ${members.length} 人，XCPC 需 3 名正式队员`, 40083);
    }
    if (max > 0 && members.length > max) throw new ApiError(`队伍 ${members.length} 人超出本赛事上限 ${max} 人`, 40221);
  } else {
    const mine = db.get("SELECT id FROM ct_registration WHERE contest_id=? AND member_id=? AND apply_status!='withdrawn' AND is_deleted=0", [c.id, memberId]);
    if (mine) throw new ApiError('你已报名本次赛事', 40084);
    members = [one(db.get('SELECT id,name,student_no,grade FROM mem_member WHERE id=?', [memberId]), '会员不存在')];
  }

  const snapshot = teamId
    ? db.all(`SELECT m.id,name,student_no,grade FROM team_member tm JOIN mem_member m ON m.id=tm.member_id
        WHERE tm.team_id=? AND tm.status='active' ORDER BY tm.seat`, [teamId])
    : [db.get('SELECT id,name,student_no,grade FROM mem_member WHERE id=?', [memberId])];

  /* 报名表字段模板校验（主题讨论 6 第 10/18/25/26/30 楼：不同赛事要不同字段） */
  const form = regflow.validateForm(c, req.body.form_data, members[0] ? members[0].id : memberId);
  const allowWait = (c.allow_waitlist === null || c.allow_waitlist === undefined ? 1 : Number(c.allow_waitlist)) === 1;
  const used = regflow.approvedCount(c.id);
  const quota = Number(c.team_quota || 0);
  const full = quota > 0 && used >= quota;
  if (full && !allowWait) throw new ApiError(`队伍名额已满（${used}/${quota}）`, 40082);
  const isWait = full && allowWait;
  const data = {
    contest_id: c.id, team_id: teamId, member_id: teamId ? null : memberId,
    snapshot: JSON.stringify(snapshot),
    apply_status: isWait ? 'waitlist' : 'pending',
    waitlist_pos: isWait ? regflow.nextWaitlistPos(c.id) : null,
    division, form_data: form.data ? JSON.stringify(form.data) : null, resubmit_count: 0,
    fee_amount: teamId ? Number(c.fee_per_team || 0) : Number(req.body.fee || 0),
    fee_paid: req.body.fee_paid ? 1 : 0, voucher_no: req.body.voucher_no || null,
    travel_plan: req.body.travel_plan || null, submitted_by: req.user.name,
  };
  const id = db.insert('ct_registration', data, req.user);
  regflow.history({ registrationId: id, contestId: c.id, from: null, to: data.apply_status, action: isWait ? 'waitlist' : 'submit',
    user: req.user, reason: isWait ? `提交即满员，直接列入候补第 ${data.waitlist_pos} 位` : null,
    snapshot: { team: !!teamId, division, filled: form.filled || 0 } });
  audit.log(req.user, 'REGISTER', 'contests', c.id, { after: { ...data, snapshot: undefined, form_data: undefined }, summary: `报名 ${c.name}${division ? '（' + dict.dictLabel('ct_division', division) + '）' : ''}` }, req);
  if (isWait) {
    notify.push({ memberIds: snapshot.map((s) => s.id).filter(Boolean), title: `报名进入候补：${c.name}`, content: `正式名额 ${quota} 支已用完，你当前候补第 ${data.waitlist_pos} 位，一旦有人退出会自动递补。`, msgType: 'contest', bizRef: id, sender: req.user.name });
  } else {
    notify.pushToRoles({ roles: ['president', 'coach'], title: `赛事报名待审批：${c.name}`, content: `${teamId ? '队伍 #' + teamId : '个人'} 报名，费用 ${data.fee_amount} 元${form.filled ? `，表单 ${form.filled} 项已校验` : ''}`, msgType: 'contest', bizRef: id, sender: req.user.name });
  }
  return ok(res, { id, status: data.apply_status, waitlistPos: data.waitlist_pos, fee: data.fee_amount, quotaUsed: used, quota });
}));

router.post('/contests/registrations/:rid/approve', auth.authMiddleware, auth.requirePerm('ct:approve'), wrap((req, res) => {
  const r = one(db.get("SELECT * FROM ct_registration WHERE apply_status IN ('pending','waitlist','approved') AND id=?", [req.params.rid]));
  const c = one(db.get('SELECT * FROM ct_contest WHERE id=?', [r.contest_id]));
  if (req.body.pass === false) {
    /* 取消已通过资格比驳回待审更重（名额会流向候补），必须留原因 —— 讨论区第 27/28 楼 */
    if (r.apply_status === 'approved' && !req.body.reason) throw new ApiError('取消已通过的参赛资格必须写明原因（名额将顺延给候补）', 40215);
    const was = r.apply_status;
    const reason = req.body.reason || '不符合参赛条件';
    db.tx(() => {
      db.update('ct_registration', r.id, { apply_status: 'rejected', approved_by: req.user.name, reject_reason: reason, waitlist_pos: null, approved_at: null }, req.user);
      regflow.history({ registrationId: r.id, contestId: c.id, from: was, to: 'rejected', action: 'reject', user: req.user, reason });
    });
    const bump = was === 'approved' ? regflow.promote(c.id, { limit: 1, user: req.user }) : { promoted: [] };
    const ids = db.jsonCol(r, 'snapshot', []).map((s) => s.id).filter(Boolean);
    if (ids.length) notify.push({ memberIds: ids, title: `报名被驳回：${c.name}`, content: `${reason}。修改后可在「我的报名」重新提交。`, msgType: 'contest', bizRef: r.id, sender: req.user.name });
    return ok(res, { id: r.id, status: 'rejected', released: was === 'approved' ? 1 : 0, promoted: bump.promoted.length });
  }
  const adm = regflow.resolveAdmit(c, r, req.user, { allowWaitlist: Number(c.allow_waitlist === null || c.allow_waitlist === undefined ? 1 : c.allow_waitlist) === 1, reason: req.body.reason || null });
  if (adm.status === 'blocked') throw new ApiError(`名额已满且本赛事关闭了候补（${adm.used}/${adm.quota}）`, 40085);
  const memberIds = db.jsonCol(r, 'snapshot', []).map((s) => s.id).filter(Boolean);
  if (adm.status === 'approved') {
    notify.push({ memberIds, title: `参赛资格确认：${c.name}`, content: `报名已通过，比赛时间 ${c.start_date}，地点 ${c.location || '待定'}。请在 ${c.registration_deadline || '赛前'} 完成行程登记。`, msgType: 'contest', bizRef: r.id, sender: req.user.name });
  } else {
    notify.push({ memberIds, title: `转入候补：${c.name}`, content: `正式名额 ${adm.quota} 支已满，你当前候补第 ${adm.pos} 位，有人退出会自动递补并另行通知。`, msgType: 'contest', bizRef: r.id, sender: req.user.name });
  }
  audit.log(req.user, 'APPROVE', 'contests', c.id, { summary: `报名 #${r.id} → ${adm.status}` }, req);
  return ok(res, { id: r.id, status: adm.status, waitlistPos: adm.pos, quotaUsed: adm.used, quota: adm.quota });
}));


/* ------------------------------------------------------------ 成绩归档 */

router.post('/contests/:id/results', auth.authMiddleware, auth.requirePerm('ct:result'), wrap((req, res) => {
  const c = one(db.get('SELECT * FROM ct_contest WHERE id=? AND is_deleted=0', [req.params.id]));
  const rows = req.body.rows || [];
  const out = { saved: 0, awards: [] };
  db.tx(() => {
    for (const r of rows) {
      const data = { contest_id: c.id, team_id: r.team_id || null, member_id: r.member_id || null,
        rank_no: r.rank_no === undefined ? null : Number(r.rank_no), solved_count: r.solved_count === undefined ? null : Number(r.solved_count),
        penalty: r.penalty === undefined ? null : Number(r.penalty), medal: r.medal || 'none', score: r.score === undefined ? null : Number(r.score),
        division: r.division || null, rank_national: r.rank_national === undefined ? null : Number(r.rank_national),
        source: r.source || 'manual',
        note: r.note || null, archived_at: new Date().toISOString().slice(0, 19).replace('T', ' ') };
      if (data.division) dict.validate('ct_division', data.division);
      if (data.source) dict.validate('ct_result_source', data.source);
      const id = db.insert('ct_result', data, req.user);
      out.saved += 1;
      const memberIds = r.member_id ? [r.member_id] : db.all('SELECT member_id FROM team_member WHERE team_id=? AND status=\'active\'', [r.team_id]).map((x) => x.member_id);
      if (r.medal && r.medal !== 'none') {
        const medalLabel = dict.dictLabel('medal', r.medal);
        out.awards.push({ medal: medalLabel, members: memberIds.length });
        memberIds.forEach((mid) => db.insert('asm_reward_punish', {
          member_id: mid, type: 'reward', code: 'contest_award', title: `${c.name} ${medalLabel}`,
          content: `名次 ${data.rank_no ?? '—'}，通过 ${data.solved_count ?? '—'} 题`,
          evidence: `ct_result#${id}`, score_extra: Number(req.body.reward_score || ({ gold: 8, silver: 6, bronze: 5, honorable: 3 }[r.medal] || 0)),
          in_composite_eval: 1, status: 'pending', applicant: req.user.name,
        }, req.user));
      }
      memberIds.forEach((mid) => {
        const m = db.get('SELECT id FROM mem_member WHERE id=?', [mid]);
        if (m) notify.push({ memberIds: [mid], title: `成绩已归档：${c.name}`, content: `名次 ${data.rank_no ?? '—'}，奖项 ${dict.dictLabel('medal', data.medal)}。已写入你的会员档案。`, msgType: 'contest', bizRef: id, sender: req.user.name });
      });
    }
    db.update('ct_contest', c.id, { status: 'archived', result_summary: JSON.stringify({ count: out.saved, awards: out.awards }) }, req.user);
  });
  audit.log(req.user, 'ARCHIVE_RESULT', 'contests', c.id, { after: out, summary: `归档 ${out.saved} 条成绩，获奖触发 ${out.awards.reduce((a, b) => a + b.members, 0)} 条奖惩` }, req);
  return ok(res, out);
}));

router.get('/contests/:id/results', auth.authMiddleware, wrap((req, res) =>
  ok(res, db.all(`SELECT r.*, t.name AS team_name, m.name AS member_name FROM ct_result r
      LEFT JOIN team_team t ON t.id=r.team_id LEFT JOIN mem_member m ON m.id=r.member_id
      WHERE r.contest_id=? AND r.is_deleted=0 ORDER BY r.rank_no, r.id`, [req.params.id]))));

/* ------------------------------------------------------ 费用与报销登记 */

router.get('/fees/standards', auth.authMiddleware, wrap((req, res) => ok(res, [
  { item: '报名费', standard: '全额，学校垫付优先', needInvoice: 1 },
  { item: '交通费', standard: '高铁二等座/长途汽车实报实销', needInvoice: 1 },
  { item: '住宿费', standard: '两人标间，≤180 元/人/晚', needInvoice: 1 },
  { item: '市内交通', standard: '≤50 元/人/天', needInvoice: 0 },
])));

router.get('/fees', auth.authMiddleware, auth.requirePerm('ct:fee:read'), wrap((req, res) => {
  const where = []; const params = [];
  if (req.query.status) { where.push('status=?'); params.push(req.query.status); }
  if (req.query.contestId) { where.push('contest_id=?'); params.push(req.query.contestId); }
  const sc = auth.scopeFilter(req, { deptColumn: 'dept_id', memberColumn: 'member_id' });
  if (req.user.scope === 'self') { where.push('member_id=?'); params.push(req.user.memberId || -1); }
  const result = db.page('ct_fee_record', { where, params, order: 'id DESC', query: req.query });
  result.list = result.list.map((f) => ({ ...f, memberName: db.value('SELECT name FROM mem_member WHERE id=?', [f.member_id]), contestName: db.value('SELECT name FROM ct_contest WHERE id=?', [f.contest_id]) }));
  return ok(res, result);
}));

router.post('/fees', auth.authMiddleware, auth.requirePerm('ct:fee:create'), wrap((req, res) => {
  required(req.body, ['item', 'amount']);
  const memberId = req.body.member_id || req.user.memberId;
  if (!memberId) throw new ApiError('当前账号未绑定会员，无法登记费用', 40086);
  const reg = req.body.registration_id ? one(db.get('SELECT * FROM ct_registration WHERE id=?', [req.body.registration_id])) : null;
  if (!reg && !req.body.contest_id) throw new ApiError('费用报销必须关联参赛记录', 40087);
  if (reg && reg.apply_status !== 'approved') throw new ApiError('关联的报名尚未通过审批', 40088);
  if (req.body.invoice_no === undefined && String(req.body.item) !== '市内交通' && !req.body.attachment_ref) {
    throw new ApiError('该费用项需要上传票据电子版（attachment_ref）', 40089);
  }
  const data = { contest_id: req.body.contest_id || (reg ? reg.contest_id : null), registration_id: req.body.registration_id || null,
    member_id: memberId, item: req.body.item, amount: Number(req.body.amount), invoice_no: req.body.invoice_no || null,
    attachment_ref: req.body.attachment_ref || null, standard: req.body.standard || null, status: 'pending', remark: req.body.remark || null };
  const id = db.insert('ct_fee_record', data, req.user);
  audit.log(req.user, 'CREATE', 'fees', id, { after: data, summary: `${data.item} ${data.amount} 元` }, req);
  notify.pushToRoles({ roles: ['director', 'president'], title: '费用报销待初审', content: `${req.user.name} 提交「${data.item}」${data.amount} 元`, msgType: 'system', bizRef: id, sender: req.user.name });
  return ok(res, { id });
}));

/** 报销流转：部长初审 → 会长/指导老师审批 → 打款登记（记凭证号，不对接财务系统） */
router.post('/fees/:id/review', auth.authMiddleware, auth.requirePerm('ct:fee:review'), wrap((req, res) => {
  required(req.body, ['action']);
  const f = one(db.get('SELECT * FROM ct_fee_record WHERE id=? AND is_deleted=0', [req.params.id]));
  const nextMap = { director_pass: ['first_passed', 'director'], approve: ['approved', 'teacher'], pay: ['paid', 'finance'], reject: ['rejected', 'any'] };
  const [nextStatus, needRole] = nextMap[req.body.action] || [];
  if (!nextStatus) throw new ApiError('非法动作', 40090);
  if (req.body.action === 'director_pass' && f.status !== 'pending') throw new ApiError('仅待初审的单据可执行', 40091);
  if (req.body.action === 'approve') {
    if (f.status !== 'first_passed') throw new ApiError('需先完成部长初审', 40092);
    if (needRole === 'teacher' && !REVIEW_ROLES.includes(req.user.role)) throw new ApiError('报销终审需会长或指导老师', 40305, 403);
  }
  if (req.body.action === 'pay' && (f.status !== 'approved' || !req.body.finance_voucher)) {
    throw new ApiError(req.body.finance_voucher ? '仅已审批的单据可登记打款' : '打款登记必须填写财务凭证号', 40093);
  }
  db.update('ct_fee_record', f.id, { status: nextStatus, reviewer: req.user.name, reviewed_at: new Date().toISOString().slice(0, 19).replace('T', ' '), finance_voucher: req.body.finance_voucher || f.finance_voucher, remark: req.body.reason || f.remark }, req.user);
  audit.log(req.user, req.body.action.toUpperCase(), 'fees', f.id, { before: { status: f.status }, after: { status: nextStatus, voucher: req.body.finance_voucher } }, req);
  notify.push({ memberIds: [f.member_id], title: '报销进度更新', content: `「${f.item}」${f.amount} 元 → ${nextStatus}`, msgType: 'system', bizRef: f.id, sender: req.user.name });
  return ok(res, { id: f.id, status: nextStatus });
}));

router.get('/fees/export', auth.authMiddleware, auth.requirePerm('ct:fee:export'), wrap((req, res) => {
  const rows = db.all(`SELECT f.*, m.name AS member_name, c.name AS contest_name FROM ct_fee_record f
      LEFT JOIN mem_member m ON m.id=f.member_id LEFT JOIN ct_contest c ON c.id=f.contest_id
      WHERE f.is_deleted=0 ORDER BY f.id`);
  return csv(res, 'fees.csv', [
    { label: '赛事', key: 'contest_name' }, { label: '会员', key: 'member_name' }, { label: '费用项', key: 'item' },
    { label: '金额', key: 'amount' }, { label: '发票号', key: 'invoice_no' }, { label: '票据附件', key: 'attachment_ref' },
    { label: '状态', key: 'status' }, { label: '审核人', key: 'reviewer' }, { label: '财务凭证号', key: 'finance_voucher' },
  ], rows);
}));

/* ------------------------------------------------------ 赛后简报与经验库 */

router.post('/contests/:id/brief', auth.authMiddleware, auth.requirePerm('ct:result'), wrap((req, res) => {
  const c = one(db.get('SELECT * FROM ct_contest WHERE id=? AND is_deleted=0', [req.params.id]));
  required(req.body, ['summary']);
  const brief = {
    contest: c.name, type: dict.dictLabel('contest_type', c.contest_type), date: c.start_date,
    materials: req.body.materials || [], mistakes: req.body.mistakes || [], highlights: req.body.highlights || [],
    reusable: req.body.reusable || [], summary: req.body.summary, author: req.user.name, created_at: new Date().toISOString().slice(0, 19).replace('T', ' '),
  };
  db.update('ct_contest', c.id, { result_summary: JSON.stringify({ ...db.jsonCol(c, 'result_summary', {}), brief }) }, req.user);
  audit.log(req.user, 'BRIEF', 'contests', c.id, { summary: `生成赛后简报，素材 ${brief.materials.length} 项` }, req);
  return ok(res, { contestId: c.id, brief });
}));

module.exports = router;
