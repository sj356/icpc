/**
 * W15 集训域增强 A（来源：学习通《UML与软件工程建模》主题讨论 4「寒假集训管理」50 条回复）
 *   功能② 考勤按营归集与签到码      22/50 楼（共识：考勤唯一归训练引擎，集训只是应用场景）
 *   功能③ 集训请假与销假审批        39/50 楼
 *   功能④ 定向公告与已读回执        31/50 楼
 *   功能⑤ 学员集训状态看板          第 33 楼列为"本模块最核心功能"
 *   功能⑩ 集训积分与奖惩联动        9/50 楼
 *
 * 设计取舍：
 *  - 不自建第二套考勤表，集训打卡仍写 trn_checkin（加 camp_id/slot），结营口径与日常训练一致；
 *  - 请假审批通过后才影响考勤（该时段计入 leave 而不是 absent），并写回营员状态；
 *  - 签到码为服务端下发、限时有效，一期不做人脸识别与 GPS 定位（讨论区 8 楼提及但普遍建议暂缓）；
 *  - 集训积分复用主题 3 的权重规则（trn_point_rule），只是结算时带上 camp_id；
 *  - 心理/健康只保留文本备注，不建量表（第 32 楼隐私提醒）。
 */
const express = require('express');
const db = require('../core/db');
const { ok, wrap, required, one, ApiError, csv } = require('../core/http');
const auth = require('../core/auth');
const audit = require('../core/audit');
const dict = require('../core/dict');
const notify = require('../core/notify');
const { helpers } = require('./resource');

const router = express.Router();
const today = () => new Date().toISOString().slice(0, 10);
const nowStr = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const pj = (v, dft) => { try { return v ? JSON.parse(v) : (dft === undefined ? null : dft); } catch (_) { return dft === undefined ? null : dft; } };
const SLOTS = ['morning', 'afternoon', 'evening'];
const slotLabel = (s) => dict.dictLabel('camp_checkin_slot', s);

/**
 * 营期阶段：筹备 / 报名中 / 今天早于开始日 ⇒ 尚未开营，此时一个「应到时段」都不存在，
 * 不能把 0 打卡折算成 0% 出勤率并把人标成「缺勤待跟进」（主题讨论 4 第 33 楼口径的边界修正）。
 */
function campPhase(c) {
  const t = today();
  const notStarted = c.status === 'planning' || c.status === 'open' || (!!c.start_date && t < c.start_date);
  const finished = c.status === 'finished' || c.status === 'cancelled' || (!!c.end_date && t > c.end_date);
  return { notStarted, finished, phase: notStarted ? 'pending' : (finished ? 'finished' : 'running') };
}

function campOf(id) {
  return one(db.get('SELECT * FROM camp_camp WHERE id=? AND is_deleted=0', [id]), '集训营期不存在');
}

/** 本营签到时段配置：优先取 camp_camp.checkin_slots，缺省三段制 */
function slotConf(c) {
  const raw = pj(c.checkin_slots, null);
  if (Array.isArray(raw)) return { slots: raw.length ? raw : SLOTS, codes: {} };
  if (raw && Array.isArray(raw.slots) && raw.slots.length) return { slots: raw.slots, codes: raw.codes || {} };
  return { slots: SLOTS, codes: {} };
}

function saveSlotConf(c, conf, user) {
  db.update('camp_camp', c.id, { checkin_slots: JSON.stringify(conf) }, user || null);
}

/** 营内在册人员：报名通过 + 未取消 */
function campMembers(campId) {
  return db.all(`SELECT s.member_id AS id, m.name, m.code, m.tier, s.status AS signup_status, s.tier AS camp_tier
      FROM camp_signup s JOIN mem_member m ON m.id=s.member_id
      WHERE s.camp_id=? AND s.is_deleted=0 AND s.status IN ('approved','pending','waitlist')
      ORDER BY s.status, m.code`, [campId]);
}

/** 某天某时段是否处于已通过请假区间内 */
function leaveCover(campId, memberId, date) {
  const rows = db.all(`SELECT * FROM camp_leave WHERE camp_id=? AND member_id=? AND status='approved' AND is_deleted=0
      AND NOT (end_date<? OR start_date>?)`, [campId, memberId, date, date]);
  if (!rows.length) return null;
  const slots = [];
  rows.forEach((r) => { const s = pj(r.slots, null); if (Array.isArray(s) && s.length) slots.push(...s); else SLOTS.forEach((x) => slots.push(x)); });
  return { rows, slots: [...new Set(slots)] };
}

/* ============================================ 功能② 考勤按营归集 + 签到码 */

/** 学员视角：我收到的集训公告 */
router.get('/camps/my/notices', auth.authMiddleware, wrap((req, res) => {
  const memberId = req.user.memberId;
  const rows = db.all(`SELECT cn.id AS notice_id, n.id AS message_id, n.title, n.content, n.is_read, n.read_at, n.created_at, c.name AS camp_name, c.id AS camp_id,
        cn.level, cn.need_ack, cn.publisher, cn.published_at, cn.total_count, cn.read_count
      FROM ntf_message n JOIN camp_notice cn ON cn.id = CAST(REPLACE(n.biz_ref,'notice:','') AS INTEGER) JOIN camp_camp c ON c.id=cn.camp_id
      WHERE n.msg_type='camp' AND n.biz_ref LIKE 'notice:%' AND n.biz_ref NOT LIKE 'notice:%:%' AND n.member_id=? ORDER BY n.is_read, n.id DESC LIMIT 50`, [memberId]);
  const list = rows.map((r) => ({ ...r, id: r.notice_id, levelLabel: dict.dictLabel('camp_notice_level', r.level), ack: Number(r.is_read) === 1 }));
  return ok(res, { list, count: list.length, unread: list.filter((r) => !r.is_read).length, needAck: list.filter((r) => r.need_ack && !r.is_read).length });
}));

/** 学员视角：我在各营的状态（我的集训页用） */
router.get('/camps/my/board', auth.authMiddleware, wrap((req, res) => {
  const memberId = req.user.memberId;
  if (!memberId) return ok(res, { list: [] });
  const mine = db.all(`SELECT s.camp_id, s.status AS signup_status, s.reject_reason, c.name, c.code, c.start_date, c.end_date, c.status AS camp_status, c.intensity
      FROM camp_signup s JOIN camp_camp c ON c.id=s.camp_id
      WHERE s.member_id=? AND s.is_deleted=0 ORDER BY c.start_date DESC`, [memberId]);
  const list = mine.map((m) => {
    const ph = campPhase({ status: m.camp_status, start_date: m.start_date, end_date: m.end_date });
    const ck = db.all('SELECT status FROM trn_checkin WHERE camp_id=? AND member_id=? AND is_deleted=0', [m.camp_id, memberId]);
    const good = ck.filter((r) => ['present', 'late'].includes(r.status)).length;
    const attendanceRate = ph.notStarted ? null : (ck.length ? Number((good / ck.length * 100).toFixed(1)) : 0);
    const taskTotal = Number(db.value('SELECT COUNT(*) AS c FROM trn_assignment a JOIN trn_task t ON t.id=a.task_id WHERE t.camp_id=? AND a.member_id=?', [m.camp_id, memberId]) || 0);
    const taskDone = Number(db.value("SELECT COUNT(*) AS c FROM trn_assignment a JOIN trn_task t ON t.id=a.task_id WHERE t.camp_id=? AND a.member_id=? AND a.status='done'", [m.camp_id, memberId]) || 0);
    const taskRate = taskTotal ? Number((taskDone / taskTotal * 100).toFixed(1)) : null;
    const dailies = db.all("SELECT id,title,created_at,status FROM trn_review WHERE camp_id=? AND member_id=? AND kind='day' AND is_deleted=0 ORDER BY day_no", [m.camp_id, memberId]);
    const leaves = db.all("SELECT id,leave_type,start_date,end_date,status FROM camp_leave WHERE camp_id=? AND member_id=? AND is_deleted=0 ORDER BY id DESC", [m.camp_id, memberId]).map((r) => ({ ...r, leaveTypeLabel: dict.dictLabel('camp_leave_type', r.leave_type), statusLabel: dict.dictLabel('camp_leave_status', r.status) }));
    const extra = db.get('SELECT * FROM camp_member_extra WHERE camp_id=? AND member_id=?', [m.camp_id, memberId]) || {};
    const point = db.get('SELECT total, detail FROM trn_point WHERE camp_id=? AND member_id=?', [m.camp_id, memberId]) || {};
    const tg = tagOf({ attendanceRate, taskRate: taskRate === null ? 100 : taskRate, testRate: 100, notStarted: ph.notStarted });
    return {
      ...m, campStatusLabel: dict.dictLabel('camp_status', m.camp_status), phase: ph.phase, notStarted: ph.notStarted,
      intensityLabel: dict.dictLabel('camp_intensity', m.intensity || 'standard'),
      checkinCount: ck.length, attendanceRate, taskDone, taskTotal, taskRate,
      dailies: dailies.length, dailyList: dailies,
      leaves, leaveCount: leaves.filter((r) => r.status === 'pending').length,
      room_no: extra.room_no, live_type: extra.live_type, liveTypeLabel: dict.dictLabel('camp_live_type', extra.live_type || 'dorm'),
      join_status: extra.join_status || 'confirmed', joinStatusLabel: dict.dictLabel('camp_join_status', extra.join_status || 'confirmed'),
      emergency_name: extra.emergency_name, point: Number((point.total || 0).toFixed ? (point.total || 0).toFixed(2) : (point.total || 0)),
      tagLabel: tg.label, tagColor: tg.color,
      dayCount: Number(db.value('SELECT MAX(day_no) AS m FROM camp_schedule WHERE camp_id=? AND is_deleted=0', [m.camp_id]) || 0),
    };
  });
  // 缺交天数只能按「已经过去的天」算：整期排了 23 天，开营第 4 天就说人缺 23 天小结，是把未来课表当成已交作业
  const elapsed = (sd) => { const a = new Date(sd + 'T00:00:00').getTime(); const b = new Date(today() + 'T00:00:00').getTime(); return b < a ? 0 : Math.floor((b - a) / 864e5) + 1; };
  list.forEach((x) => { x.missing = x.notStarted ? null : Math.max(0, Math.min(Number(x.dayCount || 0), elapsed(x.start_date)) - x.dailies); });
  return ok(res, { list, camps: list, count: list.length });
}));

router.get('/camps/:id/attendance', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const conf = slotConf(c);
  const ph = campPhase(c);
  const perDay = Number(req.query.perDay || conf.slots.length);
  const from = req.query.from || c.start_date;
  const to = req.query.to || (c.end_date < today() ? c.end_date : today());
  const members = campMembers(c.id).filter((m) => m.signup_status === 'approved');
  const ids = members.map((m) => m.id);
  if (!ids.length) return ok(res, { camp: c.name, from, to, slots: conf.slots, perDay, dates: [], byMember: [], byDate: [], total: 0, totals: { expect: 0, present: 0, late: 0, leave: 0, absent: 0, rate: null }, summary: { attendRate: null, leaves: 0, people: 0 } });

  const q = ids.join(',');
  const rows = db.all(`SELECT * FROM trn_checkin WHERE camp_id=? AND member_id IN (${q}) AND checkin_date BETWEEN ? AND ? AND is_deleted=0`, [c.id, from, to]);
  const byDate = [];
  const byMember = {};
  members.forEach((m) => { byMember[m.id] = { member_id: m.id, name: m.name, code: m.code, tier: m.camp_tier || m.tier, expect: 0, present: 0, late: 0, leave: 0, absent: 0, makeup: 0, hours: 0, solved: 0, days: 0, note: '' }; });
  rows.forEach((r) => {
    const b = byMember[r.member_id]; if (!b) return;
    b.hours += Number(r.duration_min || 0) / 60;
    b.solved += Number(r.solved_count || 0);
    if (r.status === 'present' || r.status === 'late') b.days += 1;
    if (r.apply_status === 'approved') b.makeup += 1;
  });

  // 逐日逐时段判定应到/实到/请假
  let cursor = new Date(from);
  const end = new Date(to);
  while (cursor <= end) {
    const date = cursor.toISOString().slice(0, 10);
    const day = { date, slotRows: [], expect: 0, present: 0, late: 0, leave: 0, absent: 0 };
    members.forEach((m) => {
      const cov = leaveCover(c.id, m.id, date);
      const hit = rows.filter((r) => r.member_id === m.id && r.checkin_date === date);
      conf.slots.forEach((slot) => {
        const onLeave = cov && cov.slots.includes(slot);
        const done = hit.find((r) => (r.slot || 'morning') === slot);
        byMember[m.id].expect += 1;
        day.expect += 1;
        if (onLeave && !done) { byMember[m.id].leave += 1; day.leave += 1; return; }
        if (!done) {
          if (date < today()) { byMember[m.id].absent += 1; day.absent += 1; }
          return;
        }
        if (done.status === 'late') { byMember[m.id].late += 1; day.late += 1; } else { byMember[m.id].present += 1; day.present += 1; }
      });
    });
    day.rate = day.expect ? Number(((day.present + day.late) / day.expect * 100).toFixed(1)) : null;
    byDate.push(day);
    cursor = new Date(cursor.getTime() + 864e5);
  }
  Object.values(byMember).forEach((b) => {
    const attended = b.present + b.late;
    b.rate = b.expect ? Number((attended / b.expect * 100).toFixed(1)) : null;
    b.hours = Number(b.hours.toFixed(1));
    b.avgMinPerDay = b.days ? Math.round(b.hours * 60 / b.days) : 0;
  });
  const totals = Object.values(byMember).reduce((a, b) => {
    ['expect', 'present', 'late', 'leave', 'absent', 'makeup', 'solved', 'hours'].forEach((k) => { a[k] += Number(b[k] || 0); });
    a.rate = a.expect ? Number(((a.present + a.late) / a.expect * 100).toFixed(1)) : null;
    return a;
  }, { expect: 0, present: 0, late: 0, leave: 0, absent: 0, makeup: 0, solved: 0, hours: 0, rate: null });
  return ok(res, {
    camp: c.name, campId: c.id, from, to, slots: conf.slots, phase: ph.phase, notStarted: ph.notStarted,
    intensityLabel: dict.dictLabel('camp_intensity', c.intensity || 'standard'),
    dates: byDate.map((d) => d.date),
    byMember: Object.values(byMember).sort((a, b) => a.rate - b.rate), byDate, totals,
    total: rows.length,
    summary: {
      attendRate: totals.rate, expect: totals.expect, present: totals.present, late: totals.late,
      leaves: totals.leave, absent: totals.absent, makeup: totals.makeup, solved: totals.solved,
      hours: Number(totals.hours.toFixed(1)), people: Object.keys(byMember).length,
    },
  });
}));

/** 教练发布本时段签到码（限时，防代签） */
router.post('/camps/:id/attendance/code', auth.authMiddleware, auth.requirePerm('camp:schedule'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const conf = slotConf(c);
  const ph = campPhase(c);
  const date = req.body.date || today();
  const slot = req.body.slot || 'morning';
  dict.validate('camp_checkin_slot', slot);
  // 与学员打卡侧的营期日期校验对齐：营期没开始或日期不在营期内，下发的码没有人能用，直接拦掉
  if (ph.notStarted) throw new ApiError(`营期尚未开始（${c.start_date} 开营），此时下发签到码没有意义，请开营后再发`, 40153);
  if (date < c.start_date || date > c.end_date) throw new ApiError(`签到日期不在营期内（${c.start_date} ~ ${c.end_date}）`, 40153);
  const code = String(Math.floor(100000 + Math.random() * 900000));
  conf.codes[`${date}|${slot}`] = { code, at: new Date().toISOString(), issuedAt: nowStr(), ttl: Number(req.body.ttl_min || 20) };
  saveSlotConf(c, conf, req.user);
  const ids = campMembers(c.id).filter((m) => m.signup_status === 'approved').map((m) => m.id);
  notify.push({ memberIds: ids, title: `${c.name} ${date} ${slotLabel(slot)}签到码`, content: `签到码 ${code}，${req.body.ttl_min || 20} 分钟内有效，过期请用「申请补卡」。`, msgType: 'camp', bizRef: `notice:code:${c.id}`, sender: req.user.name });
  audit.log(req.user, 'CHECKIN_CODE', 'camps', c.id, { after: { date, slot, code }, summary: `下发签到码 ${date}/${slot}` }, req);
  return ok(res, { date, slot, code, ttl: Number(req.body.ttl_min || 20), toMembers: ids.length });
}));

/** 学员签到：校验签到码、命中请假则免签、超时记迟到 */
router.post('/camps/:id/attendance/checkin', auth.authMiddleware, wrap(async (req, res) => {
  const c = campOf(req.params.id);
  const conf = slotConf(c);
  required(req.body, ['slot']);
  dict.validate('camp_checkin_slot', req.body.slot);
  const memberId = req.body.member_id || req.user.memberId;
  if (!memberId) throw new ApiError('当前账号未绑定会员，无法签到', 40120);
  const signup = db.get("SELECT * FROM camp_signup WHERE camp_id=? AND member_id=? AND status='approved'", [c.id, memberId]);
  if (!signup) throw new ApiError('你不在该营期的参训名单内', 40121);
  const date = req.body.date || today();
  if (date < c.start_date || date > c.end_date) throw new ApiError(`签到日期不在营期内（${c.start_date} ~ ${c.end_date}）`, 40122);
  const cov = leaveCover(c.id, memberId, date);
  if (cov && cov.slots.includes(req.body.slot) && !req.body.force) {
    throw new ApiError('该时段已请假并通过审批，无需签到（如已归队请先销假）', 40123);
  }
  const key = `${date}|${req.body.slot}`;
  const ticket = conf.codes[key];
  if (ticket) {
    if (!req.body.code) throw new ApiError('本次签到需填写签到码', 40124);
    if (String(req.body.code) !== String(ticket.code)) throw new ApiError('签到码不正确', 40125);
    const mins = (Date.now() - Date.parse(ticket.at.replace(' ', 'T'))) / 6e4;
    if (mins > ticket.ttl) throw new ApiError('签到码已过期，请走补卡申请', 40126);
  }
  const dup = db.get('SELECT * FROM trn_checkin WHERE camp_id=? AND member_id=? AND checkin_date=? AND slot=? AND is_deleted=0', [c.id, memberId, date, req.body.slot]);
  if (dup && dup.status !== 'absent') throw new ApiError('该时段已签到，请勿重复提交', 40127);
  const plan = c.plan_id || null;
  let status = 'present';
  if (ticket) {
    const lateAfter = req.body.late_after_min || 30;
    if ((Date.now() - Date.parse(ticket.at.replace(' ', 'T'))) / 6e4 > lateAfter) status = 'late';
  }
  const data = {
    plan_id: plan, task_id: null, member_id: memberId, member_name: db.value('SELECT name FROM mem_member WHERE id=?', [memberId]),
    checkin_date: date, checkin_type: 'training', status, slot: req.body.slot, camp_id: c.id,
    checkin_code: req.body.code || null, remark: req.body.remark || (cov ? '请假后归队补签' : null),
    duration_min: req.body.duration_min || null, solved_count: req.body.solved_count || null, problem_note: req.body.problem_note || null,
  };
  const id = dup ? (db.update('trn_checkin', dup.id, data, req.user), dup.id) : db.insert('trn_checkin', data, req.user);
  const extra = pj(c.checkin_slots, null);
  if (extra && extra.codes) { delete extra.codes[`${date}|pending`]; }
  audit.log(req.user, 'CHECKIN', 'camps', c.id, { after: { memberId, date, slot: req.body.slot, status }, summary: '集训签到' }, req);
  return ok(res, { id, status, date, slot: req.body.slot });
}));

/** 点名册（GET）：某人某日各时段的实际状态，供教练逐格登记 */
router.get('/camps/:id/attendance/roll', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const conf = slotConf(c);
  const date = req.query.date || today();
  const members = campMembers(c.id).filter((m) => m.signup_status === 'approved');
  const rows = members.map((m) => {
    const cov = leaveCover(c.id, m.id, date);
    const cells = conf.slots.map((slot) => {
      const hit = db.get('SELECT * FROM trn_checkin WHERE camp_id=? AND member_id=? AND checkin_date=? AND slot=? AND is_deleted=0', [c.id, m.id, date, slot]);
      return { slot, slotLabel: slotLabel(slot), status: hit ? hit.status : (cov && cov.slots.includes(slot) ? 'leave' : null), id: hit ? hit.id : null, time: hit ? hit.created_at : null };
    });
    return { member_id: m.id, name: m.name, code: m.code, tier: m.camp_tier || m.tier, cells, onLeave: !!cov };
  });
  return ok(res, { camp: c.name, date, slots: conf.slots, rows, total: rows.length });
}));

/** 教练代记 / 补记 / 标记缺勤 */
router.post('/camps/:id/attendance/roll', auth.authMiddleware, auth.requirePerm('camp:update'), wrap((req, res) => {
  const c = campOf(req.params.id);
  required(req.body, ['date', 'slot', 'status']);
  dict.validate('checkin_status', req.body.status);
  dict.validate('camp_checkin_slot', req.body.slot);
  if (req.body.date < c.start_date || req.body.date > c.end_date) throw new ApiError('补记日期不在营期内', 40122);
  const targets = (req.body.member_ids && req.body.member_ids.length ? req.body.member_ids : campMembers(c.id).filter((m) => m.signup_status === 'approved').map((m) => m.id));
  const out = { created: 0, updated: 0 };
  db.tx(() => {
    targets.forEach((mid) => {
      const hit = db.get('SELECT * FROM trn_checkin WHERE camp_id=? AND member_id=? AND checkin_date=? AND slot=? AND is_deleted=0', [c.id, mid, req.body.date, req.body.slot]);
      const data = {
        plan_id: c.plan_id, member_id: mid, member_name: db.value('SELECT name FROM mem_member WHERE id=?', [mid]),
        checkin_date: req.body.date, checkin_type: 'training', status: req.body.status, slot: req.body.slot, camp_id: c.id,
        remark: req.body.remark || '教练补记',
      };
      if (hit) { db.update('trn_checkin', hit.id, data, req.user); out.updated += 1; } else { db.insert('trn_checkin', data, req.user); out.created += 1; }
    });
  });
  audit.log(req.user, 'ROLL_CALL', 'camps', c.id, { after: { date: req.body.date, slot: req.body.slot, status: req.body.status, count: targets.length }, summary: `点名登记 ${targets.length} 人` }, req);
  return ok(res, out);
}));

/** 考勤规则：每日签到时段 + 训练强度分级 + 主场地 */
router.patch('/camps/:id/rule', auth.authMiddleware, auth.requirePerm('camp:update'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const conf = slotConf(c);
  const data = {};
  const want = Array.isArray(req.body.slots) ? req.body.slots : (Array.isArray(req.body.checkin_slots) ? req.body.checkin_slots : null);
  if (want) {
    if (!want.length) throw new ApiError('至少保留一个签到时段', 40128);
    want.forEach((sl) => dict.validate('camp_checkin_slot', sl));
    conf.slots = want;
    data.checkin_slots = JSON.stringify(conf);
  }
  if (req.body.intensity) { dict.validate('camp_intensity', req.body.intensity); data.intensity = req.body.intensity; }
  if (req.body.room !== undefined) data.room = req.body.room;
  if (req.body.contact_note !== undefined) data.contact_note = req.body.contact_note;
  if (Object.keys(data).length) db.update('camp_camp', c.id, data, req.user);
  audit.log(req.user, 'CAMP_RULE', 'camps', c.id, { after: data }, req);
  return ok(res, { id: c.id, slots: conf.slots, checkinSlots: conf.slots, intensity: data.intensity || c.intensity, room: data.room !== undefined ? data.room : c.room });
}));

/** 考勤导出（讨论区 31/50 楼要求报表可导） */
router.get('/camps/:id/attendance/export', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const stat = db.all(`SELECT m.name, c2.member_name, c2.checkin_date, c2.slot, c2.status, c2.duration_min, c2.solved_count, c2.problem_note, c2.apply_status, c2.approver
      FROM trn_checkin c2 JOIN mem_member m ON m.id=c2.member_id
      WHERE c2.camp_id=? AND c2.is_deleted=0 ORDER BY c2.checkin_date, c2.slot, m.name`, [c.id]);
  const columns = [
    { key: 'camp', label: '营期' }, { key: 'member_id', label: '会员ID' }, { key: 'name', label: '姓名' },
    { key: 'checkin_date', label: '日期' }, { key: 'slot', label: '时段', get: (r) => slotLabel(r.slot || 'morning') },
    { key: 'status', label: '状态', get: (r) => dict.dictLabel('checkin_status', r.status) },
    { key: 'duration_min', label: '时长(分钟)' }, { key: 'solved_count', label: '完成题数' },
    { key: 'problem_note', label: '遇到的问题' }, { key: 'apply_status', label: '补卡状态' }, { key: 'approver', label: '补卡审批人' },
  ];
  const rows = stat.map((r) => ({ ...r, camp: c.name, member_name: r.member_name || r.name }));
  audit.log(req.user, 'EXPORT', 'camps', c.id, { summary: `导出集训考勤 ${rows.length} 行` }, req);
  return csv(res, `camp-${c.code}-attendance.csv`, columns, rows);
}));

/* ================================================= 功能③ 请假与销假审批 */

function decorateLeave(r) {
  return {
    ...r,
    slots: pj(r.slots, []),
    leaveTypeLabel: dict.dictLabel('camp_leave_type', r.leave_type),
    statusLabel: dict.dictLabel('camp_leave_status', r.status),
    days: r.start_date && r.end_date ? Math.round((Date.parse(r.end_date) - Date.parse(r.start_date)) / 864e5) + 1 : null,
    member: r.member_id ? db.get('SELECT id,name,code,tier FROM mem_member WHERE id=?', [r.member_id]) : null,
  };
}

router.get('/camps/:id/leaves', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const where = ['camp_id=?', 'is_deleted=0']; const params = [req.params.id];
  if (req.query.status) { where.push('status=?'); params.push(req.query.status); }
  if (req.query.memberId) { where.push('member_id=?'); params.push(req.query.memberId); }
  const rows = db.all(`SELECT * FROM camp_leave WHERE ${where.join(' AND ')} ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, id DESC`, params);
  const counts = { pending: 0, approved: 0, rejected: 0, cancel: 0, total: rows.length };
  rows.forEach((r) => { if (counts[r.status] !== undefined) counts[r.status] += 1; });
  return ok(res, { list: rows.map(decorateLeave), counts });
}));

/** 审批台：跨营待办（教练/会长） */
router.get('/camps/leaves/pending', auth.authMiddleware, auth.requirePerm('camp:approve'), wrap((req, res) => {
  const rows = db.all(`SELECT l.*, c.name AS camp_name, c.code AS camp_code FROM camp_leave l JOIN camp_camp c ON c.id=l.camp_id
      WHERE l.status='pending' AND l.is_deleted=0 ORDER BY l.start_date ASC, l.id ASC`);
  const list = rows.map(decorateLeave);
  return ok(res, { list, total: list.length, camps: [...new Set(list.map((r) => r.camp_name))] });
}));

router.post('/camps/:id/leaves', auth.authMiddleware, wrap((req, res) => {
  const c = campOf(req.params.id);
  required(req.body, ['start_date', 'end_date', 'reason']);
  dict.validate('camp_leave_type', req.body.leave_type || 'affair');
  const memberId = req.body.member_id || req.user.memberId;
  if (!memberId) throw new ApiError('当前账号未绑定会员，无法请假', 40120);
  if (!db.get("SELECT id FROM camp_signup WHERE camp_id=? AND member_id=? AND status='approved'", [c.id, memberId])) throw new ApiError('你不在该营期的参训名单内', 40121);
  if (req.body.start_date > req.body.end_date) throw new ApiError('请假起止日期颠倒', 40129);
  if (req.body.start_date < c.start_date || req.body.end_date > c.end_date) throw new ApiError(`请假日期需落在营期内（${c.start_date} ~ ${c.end_date}）`, 40130);
  const overlap = db.all(`SELECT * FROM camp_leave WHERE camp_id=? AND member_id=? AND status IN ('pending','approved') AND is_deleted=0
      AND NOT (end_date<? OR start_date>?)`, [c.id, memberId, req.body.start_date, req.body.end_date]);
  if (overlap.length) throw new ApiError(`与已有请假单 #${overlap[0].id}（${overlap[0].start_date}~${overlap[0].end_date}）时间重叠`, 40131);
  if (String(req.body.reason).trim().length < 4) throw new ApiError('请假事由至少 4 个字，便于事后追溯', 40132);
  const id = db.insert('camp_leave', {
    camp_id: c.id, member_id: memberId, leave_type: req.body.leave_type || 'affair',
    start_date: req.body.start_date, end_date: req.body.end_date,
    slots: Array.isArray(req.body.slots) && req.body.slots.length ? JSON.stringify(req.body.slots) : null,
    reason: String(req.body.reason).trim(), evidence: req.body.evidence || null, status: 'pending',
  }, req.user);
  notify.pushToRoles({ roles: ['coach', 'president'], title: `集训请假待审批：${c.name}`, content: `${db.value('SELECT name FROM mem_member WHERE id=?', [memberId])} 申请 ${req.body.start_date}~${req.body.end_date}（${dict.dictLabel('camp_leave_type', req.body.leave_type || 'affair')}）：${req.body.reason}`, msgType: 'camp', bizRef: `leave:${id}`, sender: req.user.name });
  audit.log(req.user, 'LEAVE_APPLY', 'camps', c.id, { after: req.body, summary: `提交请假单 #${id}` }, req);
  return ok(res, { id, status: 'pending' });
}));

router.post('/camps/leaves/:lid/approve', auth.authMiddleware, auth.requirePerm('camp:approve'), wrap((req, res) => {
  const l = one(db.get("SELECT * FROM camp_leave WHERE id=? AND status='pending' AND is_deleted=0", [req.params.lid]), '请假单不存在或已处理');
  const c = campOf(l.camp_id);
  const pass = req.body.pass !== false;
  const note = String(req.body.note || '').trim();
  if (!pass && note.length < 4) throw new ApiError('驳回必须写明原因（至少 4 字）', 40133);
  const m = db.get('SELECT id,name FROM mem_member WHERE id=?', [l.member_id]);
  db.update('camp_leave', l.id, { status: pass ? 'approved' : 'rejected', approver: req.user.name, approve_at: nowStr(), approve_note: note || (pass ? '同意' : '') }, req.user);
  if (pass) {
    const ex = db.get('SELECT * FROM camp_member_extra WHERE camp_id=? AND member_id=? AND is_deleted=0', [c.id, l.member_id]);
    if (ex) db.update('camp_member_extra', ex.id, { join_status: l.leave_type === 'sick' ? 'injury' : 'leave' }, req.user);
    else db.insert('camp_member_extra', { camp_id: c.id, member_id: l.member_id, join_status: l.leave_type === 'sick' ? 'injury' : 'leave', remark: `请假 ${l.start_date}~${l.end_date}` }, req.user);
  }
  notify.push({ memberIds: [l.member_id], title: `集训请假${pass ? '已通过' : '被驳回'}：${c.name}`, content: `${l.start_date}~${l.end_date} ${pass ? '该时段不计缺勤，请按时归队并销假。' : `驳回原因：${note}`}`, msgType: 'camp', bizRef: `leave:${l.id}`, sender: req.user.name });
  audit.log(req.user, 'LEAVE_APPROVE', 'camps', c.id, { after: { leaveId: l.id, status: pass ? 'approved' : 'rejected', note }, summary: `${pass ? '通过' : '驳回'} ${m && m.name} 的请假单` }, req);
  return ok(res, { id: l.id, status: pass ? 'approved' : 'rejected', days: decorateLeave(l).days, member: m && m.name, camp: c.name, slots: pj(l.slots, []) });
}));

/** 销假：提前归队，恢复参训状态并提醒教练 */
router.post('/camps/leaves/:lid/cancel', auth.authMiddleware, wrap((req, res) => {
  const l = one(db.get("SELECT * FROM camp_leave WHERE id=? AND status='approved' AND is_deleted=0", [req.params.lid]), '只能对已通过的请假单销假');
  const c = campOf(l.camp_id);
  const memberId = req.body.member_id || req.user.memberId;
  if (Number(l.member_id) !== Number(memberId) && !auth.roleCan(req.user.role, 'camp:approve')) throw new ApiError('只能销自己的假', 40134);
  db.update('camp_leave', l.id, { status: 'cancel', cancel_at: nowStr(), cancel_note: req.body.note || '提前归队' }, req.user);
  const ex = db.get('SELECT * FROM camp_member_extra WHERE camp_id=? AND member_id=? AND is_deleted=0', [c.id, l.member_id]);
  if (ex) db.update('camp_member_extra', ex.id, { join_status: 'confirmed' }, req.user);
  notify.pushToRoles({ roles: ['coach', 'president'], title: `集训销假：${c.name}`, content: `${db.value('SELECT name FROM mem_member WHERE id=?', [l.member_id])} 已于 ${nowStr()} 销假归队（原 ${l.start_date}~${l.end_date}）。`, msgType: 'camp', bizRef: `leave:${l.id}`, sender: req.user.name });
  audit.log(req.user, 'LEAVE_CANCEL', 'camps', c.id, { after: { leaveId: l.id, note: req.body.note }, summary: '销假归队' }, req);
  return ok(res, { id: l.id, status: 'cancel' });
}));

/* ============================================ 功能④ 定向公告 + 已读回执 */

function noticeTargets(c, body) {
  const all = campMembers(c.id).filter((m) => m.signup_status === 'approved');
  if (body.target === 'tier' && body.target_value) {
    const want = Array.isArray(body.target_value) ? body.target_value : [body.target_value];
    return all.filter((m) => want.includes(m.camp_tier || m.tier));
  }
  if (body.target === 'group' && Array.isArray(body.target_value)) return all.filter((m) => body.target_value.includes(m.id));
  if (body.target === 'member' && Array.isArray(body.target_value)) return all.filter((m) => body.target_value.includes(m.id));
  return all;
}

router.get('/camps/:id/notices', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const rows = db.all('SELECT * FROM camp_notice WHERE camp_id=? AND is_deleted=0 ORDER BY (level=\'urgent\') DESC, published_at DESC, id DESC', [req.params.id]);
  const list = rows.map((r) => ({
    ...r,
    targetLabel: dict.dictLabel('camp_notice_target', r.target),
    levelLabel: dict.dictLabel('camp_notice_level', r.level),
    target_value: pj(r.target_value, r.target_value),
    unread: Math.max(0, Number(r.total_count || 0) - Number(r.read_count || 0)),
    readRate: r.total_count ? Number((Number(r.read_count) / Number(r.total_count) * 100).toFixed(1)) : 0,
  }));
  return ok(res, { list, count: list.length, urgent: list.filter((x) => x.level === 'urgent').length, needAck: list.filter((x) => x.need_ack).length });
}));

router.post('/camps/:id/notices', auth.authMiddleware, auth.requirePerm('camp:update'), wrap((req, res) => {
  const c = campOf(req.params.id);
  required(req.body, ['title', 'content']);
  dict.validate('camp_notice_target', req.body.target || 'all');
  dict.validate('camp_notice_level', req.body.level || 'normal');
  const hits = noticeTargets(c, { target: req.body.target || 'all', target_value: req.body.target_value });
  if (!hits.length) throw new ApiError('定向对象为空，没有可推送的参训人员', 40135);
  const id = db.insert('camp_notice', {
    camp_id: c.id, title: req.body.title, content: req.body.content,
    target: req.body.target || 'all',
    target_value: req.body.target_value ? JSON.stringify(req.body.target_value) : null,
    level: req.body.level || 'normal', need_ack: req.body.need_ack ? 1 : 0,
    publisher: req.user.name, published_at: nowStr(), read_count: 0, total_count: hits.length,
  }, req.user);
  notify.push({ memberIds: hits.map((m) => m.id), title: `${req.body.level === 'urgent' ? '【紧急】' : ''}${req.body.title}`, content: req.body.content, msgType: 'camp', bizRef: `notice:${id}`, sender: req.user.name });
  audit.log(req.user, 'NOTICE', 'camps', c.id, { after: { title: req.body.title, target: req.body.target, count: hits.length }, summary: `发布公告，推送 ${hits.length} 人` }, req);
  return ok(res, { id, total: hits.length });
}));

/** 已读 / 未读名单（回执口径：以站内信 is_read 为准） */
router.get('/camps/notices/:nid/readers', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const n = one(db.get('SELECT * FROM camp_notice WHERE id=? AND is_deleted=0', [req.params.nid]), '公告不存在');
  const msgs = db.all(`SELECT n.member_id, m.name, m.code, n.is_read, n.read_at FROM ntf_message n JOIN mem_member m ON m.id=n.member_id
      WHERE n.biz_ref=? AND n.msg_type='camp' ORDER BY n.is_read DESC, m.name`, [`notice:${n.id}`]);
  const read = msgs.filter((r) => Number(r.is_read) === 1);
  const unread = msgs.filter((r) => Number(r.is_read) !== 1);
  if (Number(read.length) !== Number(n.read_count)) db.update('camp_notice', n.id, { read_count: read.length, total_count: msgs.length }, null);
  return ok(res, {
    title: n.title, level: n.level, needAck: !!n.need_ack, total: msgs.length,
    readCount: read.length, unreadCount: unread.length,
    rate: msgs.length ? Number((read.length / msgs.length * 100).toFixed(1)) : 0, read, unread,
  });
}));

/** 催办未读（限次，防骚扰） */
router.post('/camps/notices/:nid/remind', auth.authMiddleware, auth.requirePerm('camp:update'), wrap((req, res) => {
  const n = one(db.get('SELECT * FROM camp_notice WHERE id=? AND is_deleted=0', [req.params.nid]), '公告不存在');
  if (Number(n.remind_count) >= 3) throw new ApiError('同一条公告最多催办 3 次', 40136);
  const unread = db.all(`SELECT n.member_id FROM ntf_message n WHERE n.biz_ref=? AND n.msg_type='camp' AND n.is_read=0`, [`notice:${n.id}`]).map((r) => r.member_id);
  if (!unread.length) return ok(res, { reminded: 0, msg: '全员已读，无需催办' });
  notify.push({ memberIds: unread, title: `【催办】${n.title}`, content: `还有事项未确认，请尽快查看并回执。`, msgType: 'camp', bizRef: `notice:${n.id}`, sender: req.user.name });
  db.update('camp_notice', n.id, { remind_count: Number(n.remind_count) + 1 }, req.user);
  audit.log(req.user, 'NOTICE_REMIND', 'camps', n.camp_id, { after: { noticeId: n.id, count: unread.length }, summary: `催办 ${unread.length} 人` }, req);
  return ok(res, { reminded: unread.length });
}));

/** 本人回执确认（need_ack 的公告） */
router.post('/camps/notices/:nid/ack', auth.authMiddleware, wrap((req, res) => {
  const n = one(db.get('SELECT * FROM camp_notice WHERE id=? AND is_deleted=0', [req.params.nid]), '公告不存在');
  const memberId = req.body.member_id || req.user.memberId;
  const msg = db.get("SELECT * FROM ntf_message WHERE biz_ref=? AND member_id=?", [`notice:${n.id}`, memberId]);
  if (!msg) throw new ApiError('你没有收到该公告（不在定向范围内）', 40137);
  if (Number(msg.is_read) !== 1) db.update('ntf_message', msg.id, { is_read: 1, read_at: nowStr() }, req.user);
  const readNow = Number(db.value("SELECT COUNT(*) AS c FROM ntf_message WHERE biz_ref=? AND is_read=1", [`notice:${n.id}`]) || 0);
  db.update('camp_notice', n.id, { read_count: readNow }, req.user);
  return ok(res, { id: n.id, ack: true, readCount: readNow, total: n.total_count });
}));



/* ============================================ 功能⑤ 学员集训状态看板 */

/**
 * 标签口径与讨论区第 33 楼一致：待开营 / 暂无考勤 / 集训优秀 / 正常跟进 / 训练滞后 / 缺勤待跟进。
 * 前置两条是本次修正：未开营（或还没有任何打卡口径）一律不参与「缺勤」判定，attendanceRate 为 null。
 * color 返回前端 CSS 里存在的 .tag.ok / .warn / .danger / .info / .muted 类名（原先写 red/green 无对应样式，标签不上色）。
 */
function tagOf(a) {
  if (a.notStarted) return { tag: 'pending', label: '待开营', color: 'muted' };
  if (a.attendanceRate === null || a.attendanceRate === undefined) return { tag: 'nodata', label: '暂无考勤', color: 'muted' };
  if (a.attendanceRate < 60) return { tag: 'absent', label: '缺勤待跟进', color: 'danger' };
  if (a.taskRate < 60 || a.testRate < 60) return { tag: 'lagging', label: '训练滞后', color: 'warn' };
  if (a.attendanceRate >= 92 && a.taskRate >= 85 && (a.testRate === null || a.testRate >= 75)) return { tag: 'excellent', label: '集训优秀', color: 'ok' };
  return { tag: 'normal', label: '正常跟进', color: 'info' };
}

router.get('/camps/:id/board', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const conf = slotConf(c);
  const ph = campPhase(c);
  const members = campMembers(c.id).filter((m) => m.signup_status === 'approved');
  const taskIds = db.all('SELECT id FROM trn_task WHERE camp_id=? AND is_deleted=0', [c.id]).map((t) => t.id);
  const paperIds = db.all('SELECT id FROM qb_mock_paper WHERE camp_id=? AND is_deleted=0', [c.id]).map((p) => p.id);
  const rows = members.map((m) => {
    const expect = Number(db.value(`SELECT COUNT(*) AS c FROM trn_checkin WHERE camp_id=? AND member_id=? AND slot IS NOT NULL`, [c.id, m.id]) || 0);
    const ck = db.all('SELECT status FROM trn_checkin WHERE camp_id=? AND member_id=? AND is_deleted=0', [c.id, m.id]);
    const good = ck.filter((r) => ['present', 'late'].includes(r.status)).length;
    const attendanceRate = ph.notStarted ? null : (ck.length ? Number((good / ck.length * 100).toFixed(1)) : 0);
    let taskRate = null; let taskDone = 0; let taskTotal = 0;
    if (taskIds.length) {
      const q = taskIds.join(',');
      taskTotal = Number(db.value(`SELECT COUNT(*) AS c FROM trn_assignment WHERE task_id IN (${q}) AND member_id=?`, [m.id]) || 0);
      taskDone = Number(db.value(`SELECT COUNT(*) AS c FROM trn_assignment WHERE task_id IN (${q}) AND member_id=? AND status='done'`, [m.id]) || 0);
      taskRate = taskTotal ? Number((taskDone / taskTotal * 100).toFixed(1)) : null;
    }
    const dailies = Number(db.value("SELECT COUNT(*) AS c FROM trn_review WHERE camp_id=? AND member_id=? AND kind='day' AND is_deleted=0", [c.id, m.id]) || 0);
    const hours = Number(db.value(`SELECT COALESCE(SUM(duration_min),0) AS s FROM trn_checkin WHERE camp_id=? AND member_id=? AND is_deleted=0`, [c.id, m.id]) || 0);
    const solved = Number(db.value(`SELECT COALESCE(SUM(solved_count),0) AS s FROM trn_checkin WHERE camp_id=? AND member_id=? AND is_deleted=0`, [c.id, m.id]) || 0);
    let testRate = null; let lastScore = null;
    if (paperIds.length) {
      const q = paperIds.join(',');
      const sc = db.all(`SELECT a.score, a.done_at FROM trn_assignment a JOIN trn_task t ON t.id=a.task_id
          JOIN qb_mock_paper p ON p.task_id=t.id
          WHERE p.id IN (${q}) AND a.member_id=? AND a.score IS NOT NULL AND a.is_deleted=0 ORDER BY a.done_at, a.id`, [m.id]).map((r) => Number(r.score));
      if (sc.length) { testRate = Number((sc.reduce((a, b) => a + b, 0) / sc.length).toFixed(1)); lastScore = sc[sc.length - 1]; }
    }
    const sumRow = db.get('SELECT test_score FROM camp_summary WHERE camp_id=? AND member_id=?', [c.id, m.id]);
    if (testRate === null && sumRow && sumRow.test_score !== null && sumRow.test_score !== undefined) testRate = Number(sumRow.test_score);
    const leaves = Number(db.value(`SELECT COUNT(*) AS c FROM camp_leave WHERE camp_id=? AND member_id=? AND status='approved' AND is_deleted=0`, [c.id, m.id]) || 0);
    const point = Number(db.value('SELECT total FROM trn_point WHERE camp_id=? AND member_id=?', [c.id, m.id]) || 0);
    // 未开营时任务与测验同样没有「应做」样本，0% 是假口径，必须与出勤率一起置空
    if (ph.notStarted) { taskRate = null; testRate = null; }
    const base = { attendanceRate, taskRate, testRate, notStarted: ph.notStarted };
    const tg = tagOf(base);
    const sum = db.get('SELECT * FROM camp_summary WHERE camp_id=? AND member_id=?', [c.id, m.id]);
    return {
      member_id: m.id, name: m.name, code: m.code, tier: m.camp_tier || m.tier, tierLabel: dict.dictLabel('member_tier', m.camp_tier || m.tier),
      checkinCount: ck.length, expectSlots: expect, goodSlots: good, attendanceRate, taskDone, taskTotal, taskRate,
      phase: ph.phase, notStarted: ph.notStarted,
      dailies, hours: Number((hours / 60).toFixed(1)), solved, avgMinPerDay: good ? Math.round(hours / good) : 0,
      leaves, point: Number(point.toFixed(2)), testRate, lastScore, tag: tg.tag, tagLabel: tg.label, tagColor: tg.color,
      joinStatus: (db.get('SELECT join_status FROM camp_member_extra WHERE camp_id=? AND member_id=?', [c.id, m.id]) || {}).join_status || 'confirmed',
      conclusion: sum ? sum.conclusion : null,
      reasons: [
        ph.notStarted ? '营期尚未开始，不做缺勤判定' : '',
        attendanceRate !== null && attendanceRate < 60 ? `出勤率 ${attendanceRate}% 低于 60%` : '',
        taskRate !== null && taskRate < 60 ? `任务完成率 ${taskRate}% 偏低` : '',
        testRate !== null && testRate < 60 ? `模拟赛均分 ${testRate} 偏低` : '',
        leaves ? `集训期间请假 ${leaves} 次` : '',
        dailies === 0 && ck.length ? '未提交每日小结' : '',
      ].filter(Boolean),
    };
  });
  const byTag = rows.reduce((a, r) => { a[r.tagLabel] = (a[r.tagLabel] || 0) + 1; return a; }, {});
  const tiers = rows.reduce((a, r) => { const k = r.tierLabel || r.tier || '未分层'; a[k] = (a[k] || 0) + 1; return a; }, {});
  const sorted = rows.sort((a, b) => b.point - a.point);
  const dayMax = Number(db.value('SELECT MAX(day_no) AS m FROM camp_schedule WHERE camp_id=? AND is_deleted=0', [c.id]) || 0);
  return ok(res, {
    camp: c.name, campId: c.id, status: c.status, statusLabel: dict.dictLabel('camp_status', c.status),
    phase: ph.phase, notStarted: ph.notStarted,
    slots: conf.slots, intensityLabel: dict.dictLabel('camp_intensity', c.intensity || 'standard'),
    memberCount: rows.length, taskCount: taskIds.length, mockCount: paperIds.length, dayCount: dayMax,
    avgAttendance: (() => { const v = rows.filter((r) => r.attendanceRate !== null); return v.length ? Number((v.reduce((a, r) => a + r.attendanceRate, 0) / v.length).toFixed(1)) : null; })(),
    avgTask: rows.filter((r) => r.taskRate !== null).length ? Number((rows.filter((r) => r.taskRate !== null).reduce((a, r) => a + r.taskRate, 0) / rows.filter((r) => r.taskRate !== null).length).toFixed(1)) : null,
    dailySubmitRate: ph.notStarted ? null : (rows.length ? Number((rows.filter((r) => r.dailies > 0).length / rows.length * 100).toFixed(1)) : 0),
    byTag, tiers, list: sorted, rows: sorted,
    summary: {
      noDaily: sorted.filter((r) => r.dailies === 0 && !r.notStarted).length,
      lowAttend: sorted.filter((r) => r.attendanceRate !== null && r.attendanceRate < 60).length,
      pending: sorted.filter((r) => r.tag === 'pending').length,
      lagging: sorted.filter((r) => r.tag === 'lagging').length,
      excellent: sorted.filter((r) => r.tag === 'excellent').length,
      riskMembers: sorted.filter((r) => r.tag === 'absent' || r.tag === 'lagging').map((r) => ({ member_id: r.member_id, name: r.name, tagLabel: r.tagLabel, reasons: r.reasons })),
    },
  });
}));



/* ======================================= 功能⑩ 集训积分结算 + 奖惩/违纪登记 */

/** 营内四维原始分（0~100）：考勤达成、任务完成、每日小结提交、模拟赛/阶段测均分 */
function campDims(c, m, ctx) {
  const ck = db.all('SELECT status FROM trn_checkin WHERE camp_id=? AND member_id=? AND is_deleted=0', [c.id, m.id]);
  const good = ck.filter((r) => ['present', 'late', 'leave'].includes(r.status)).length;
  const makeup = Number(db.value("SELECT COUNT(*) AS c FROM trn_checkin WHERE camp_id=? AND member_id=? AND apply_status='approved'", [c.id, m.id]) || 0);
  const attend = ck.length ? Number(Math.min(100, (good + makeup) / ck.length * 100).toFixed(1)) : 0;
  const taskTotal = Number(db.value(`SELECT COUNT(*) AS c FROM trn_assignment WHERE task_id IN (${ctx.q1}) AND member_id=?`, [m.id]) || 0);
  const taskDone = Number(db.value(`SELECT COUNT(*) AS c FROM trn_assignment WHERE task_id IN (${ctx.q1}) AND member_id=? AND status='done'`, [m.id]) || 0);
  const task = taskTotal ? Number((taskDone / taskTotal * 100).toFixed(1)) : 0;
  const dailies = Number(db.value("SELECT COUNT(*) AS c FROM trn_review WHERE camp_id=? AND member_id=? AND kind='day' AND is_deleted=0", [c.id, m.id]) || 0);
  const dailyDays = ctx.dayCount || 1;
  const contest = Number(Math.min(100, dailies / dailyDays * 100).toFixed(1));
  const sc = db.all(`SELECT a.score FROM trn_assignment a JOIN qb_mock_paper p ON p.task_id=a.task_id
      WHERE p.id IN (${ctx.q2}) AND a.member_id=? AND a.score IS NOT NULL AND a.is_deleted=0`, [m.id]).map((r) => Number(r.score));
  const sumRow = db.get('SELECT test_score FROM camp_summary WHERE camp_id=? AND member_id=?', [c.id, m.id]);
  const test = sc.length ? Number((sc.reduce((a, b) => a + b, 0) / sc.length).toFixed(1)) : Number(((sumRow && sumRow.test_score) || 0).toFixed(1));
  return { raw: { attend, task, contest, test, checkin: ck.length, taskDone, taskTotal, dailies }, taskTotal, taskDone, dailies };
}

router.post('/camps/:id/points/calc', auth.authMiddleware, auth.requirePerm('camp:close'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const rule = helpers.activeRule();
  const wSum = Number(rule.w_attend) + Number(rule.w_task) + Number(rule.w_contest) + Number(rule.w_test) || 100;
  const period = req.body.period || String(c.name);
  const members = campMembers(c.id).filter((m) => m.signup_status === 'approved');
  if (!members.length) throw new ApiError('本营没有已录取人员，无法结算积分', 40138);
  const taskIds = db.all('SELECT id FROM trn_task WHERE camp_id=? AND is_deleted=0', [c.id]).map((t) => t.id);
  const paperIds = db.all('SELECT id FROM qb_mock_paper WHERE camp_id=? AND is_deleted=0', [c.id]).map((p) => p.id);
  const ctx = { q1: taskIds.length ? taskIds.join(',') : '0', q2: paperIds.length ? paperIds.join(',') : '0', dayCount: Number(db.value('SELECT COUNT(DISTINCT camp_date) AS c FROM camp_schedule WHERE camp_id=? AND is_deleted=0', [c.id]) || 0) };
  const list = [];
  db.tx(() => {
    members.forEach((m) => {
      const d = campDims(c, m, ctx);
      const norm = {
        attend: Number((d.raw.attend * rule.w_attend / wSum).toFixed(2)),
        task: Number((d.raw.task * rule.w_task / wSum).toFixed(2)),
        contest: Number((d.raw.contest * rule.w_contest / wSum).toFixed(2)),
        test: Number((d.raw.test * rule.w_test / wSum).toFixed(2)),
      };
      const total = Number((norm.attend + norm.task + norm.contest + norm.test).toFixed(2));
      const hit = db.get('SELECT id FROM trn_point WHERE member_id=? AND period=?', [m.id, period]);
      const row = {
        member_id: m.id, period, rule_id: rule.id, camp_id: c.id, calc_at: nowStr(),
        attend_point: norm.attend, task_point: norm.task, contest_point: norm.contest, test_point: norm.test, total,
        detail: { raw: d.raw, weighted: norm, campId: c.id, camp: c.name, rule: { id: rule.id, name: rule.name, w: [rule.w_attend, rule.w_task, rule.w_contest, rule.w_test] }, calcBy: req.user.name },
      };
      if (hit) db.update('trn_point', hit.id, row, req.user); else db.insert('trn_point', row, req.user);
      list.push({ member_id: m.id, name: m.name, total, parts: [norm.attend, norm.task, norm.contest, norm.test], raw: d.raw });
    });
    list.sort((a, b) => b.total - a.total);
    list.forEach((r, i) => { r.rank = i + 1; });
    db.update('camp_camp', c.id, { closing_report: JSON.stringify({ ...(pj(c.closing_report, {}) || {}), points_at: nowStr(), points_rule: rule.name, period, count: list.length }) }, req.user);
  });
  audit.log(req.user, 'CAMP_POINTS', 'camps', c.id, { after: { rule: rule.name, count: list.length }, summary: `集训积分结算 ${list.length} 人（${rule.name}）` }, req);
  return ok(res, { period, rule: rule.name, weights: { attend: rule.w_attend, task: rule.w_task, contest: rule.w_contest, test: rule.w_test }, count: list.length, list });
}));

router.get('/camps/:id/points', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const rows = db.all(`SELECT p.*, m.name, m.code FROM trn_point p JOIN mem_member m ON m.id=p.member_id
      WHERE p.camp_id=? ORDER BY p.total DESC, m.name`, [c.id]);
  const list = rows.map((r, i) => {
    const d = pj(r.detail, {}) || {};
    return { ...r, rank: i + 1, detail: d, raw: d.raw || {}, weighted: d.weighted || {} };
  });
  return ok(res, { camp: c.name, count: list.length, avg: list.length ? Number((list.reduce((a, r) => a + Number(r.total), 0) / list.length).toFixed(2)) : 0, list });
}));

/** 集训奖惩/违纪登记（第 4 楼 008 集训违纪与奖惩、第 30 楼 集训积分考核） */
router.post('/camps/:id/rewards', auth.authMiddleware, auth.requirePerm('camp:approve'), wrap((req, res) => {
  const c = campOf(req.params.id);
  required(req.body, ['member_id', 'type', 'title']);
  const m = one(db.get('SELECT * FROM mem_member WHERE id=? AND is_deleted=0', [req.body.member_id]), '会员不存在');
  if (!db.get("SELECT id FROM camp_signup WHERE camp_id=? AND member_id=? AND status='approved'", [c.id, m.id])) throw new ApiError('该会员不在本营参训名单内', 40139);
  const isReward = req.body.type === 'reward';
  const id = db.insert('asm_reward_punish', {
    member_id: m.id, type: isReward ? 'reward' : 'punish', code: req.body.code || (isReward ? 'camp_excellent' : 'camp_violation'),
    title: req.body.title, content: req.body.content || `${c.name}：${req.body.title}`, evidence: req.body.evidence || null,
    score_extra: Number(req.body.score_extra || (isReward ? 1 : -1)), in_composite_eval: req.body.in_composite_eval === false ? 0 : 1,
    status: 'pending', applicant: req.user.name, camp_id: c.id,
  }, req.user);
  notify.push({ memberIds: [m.id], title: `${c.name} ${isReward ? '加分' : '违纪'}记录`, content: `${req.body.title}${req.body.content ? '：' + req.body.content : ''}`, msgType: 'camp', bizRef: `reward:${id}`, sender: req.user.name });
  audit.log(req.user, 'CAMP_REWARD', 'camps', c.id, { after: { memberId: m.id, type: req.body.type, title: req.body.title }, summary: `登记${isReward ? '奖励' : '违纪'}：${m.name}` }, req);
  return ok(res, { id, type: req.body.type });
}));

router.get('/camps/:id/rewards', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const rows = db.all(`SELECT r.*, m.name FROM asm_reward_punish r JOIN mem_member m ON m.id=r.member_id
      WHERE r.camp_id=? AND r.is_deleted=0 ORDER BY r.type, r.id DESC`, [req.params.id]);
  const counts = rows.reduce((a, r) => { a[r.type] = (a[r.type] || 0) + 1; return a; }, {});
  return ok(res, { list: rows, counts, count: rows.length, camp: (db.get('SELECT name FROM camp_camp WHERE id=?', [req.params.id]) || {}).name });
}));

module.exports = router;
module.exports.tagOf = tagOf;
module.exports.campPhase = campPhase;
module.exports.slotConf = slotConf;
