/**
 * 集训名单治理与后勤合规（来源：学习通《UML与软件工程建模》主题讨论 7「7、暑假集训管理」51 条回复）
 *
 * 本模块只补主题 7 相对主题 4（寒假集训 15 项，已落在 camp/campgov/campsup/camplan）的增量，
 * 不重做集训系统：日常签到、请假、物资、课表、通知仍走原有 camp 域接口，这里只做
 * 「名单治理 + 淘汰调队 + 费用台账 + 留校/外出 + 黑名单 + 指导记录 + 入营测试 + 分组规则 + 每日一报」。
 *
 * 讨论区依据（逐条可回溯）：
 *  - 35 楼李丹「候选名单公示、锁定后变更需双方队长与竞赛部审批、缺勤达阈值触发淘汰预警、
 *    除名与候补补录、签到附安全确认 + 离营登记」→ 本文件 ①②③⑤
 *  - 41 楼葛秋爽「线上提交留校申请 + 上传家长知情同意书 + 登记辅导员联系方式 + 管理员审核 +
 *    存档可查询导出」→ 本文件 ⑥
 *  - 24 楼「逾期未确认自动释放名额并顺位递补」「组队规则配置（蛇形分组/新老搭配）」→ ①④⑨
 *  - 16 楼「集训费用收缴：标准配置/缴费登记/欠费提醒/票据台账导出」→ ⑦（不做在线支付，28/7 楼共识）
 *  - 14 楼「黑名单：往年无故缺席限制报名」→ ⑧（只做登记 + 报名拦截提示，不做跨年度自动判定）
 *  - 37 楼「教练/导师排班与指导记录」、25 楼「导师点评」→ ⑩
 *  - 19 楼「集训每日一报自动生成并推送」、13 楼「数据看板」→ ⑪⑫
 *  - 34 楼「淘汰要有人情味」→ 除名必须写原因与谈话记录，且支持回退
 *
 * 刻意不做（README 第 9 节）：心理量表测评（沿用主题 4 第 32 楼隐私口径，只用 camp_member_extra
 * 自由文本 + 转介）、人脸与定位打卡（22 楼）、自动评优（22 楼）、复杂团建与对外交流接待（37 楼仅 1 人）。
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
const now = regflow.now;
const dayPlus = (base, n) => new Date(Date.parse(base) + n * 864e5).toISOString().slice(0, 10);
const campOf = (id) => one(db.get('SELECT * FROM camp_camp WHERE id=? AND is_deleted=0', [id]), '营期不存在');
const memberOf = (id) => one(db.get('SELECT id,name,student_no,grade,tier,member_status FROM mem_member WHERE id=? AND is_deleted=0', [id]), '会员不存在');
const noField = (data) => { if (!Object.keys(data).length) throw new ApiError('没有需要更新的字段', 40001); };
/**
 * 签到时段：camp_camp.checkin_slots 有两种历史写法——
 * 旧版直接存数组 ["morning","evening"]，campgov 的动态码上线后存成 {slots:[...], codes:{...}}。
 * 这里统一取成时段数组，避免把对象当数组 forEach 直接 500。
 */
const DEFAULT_SLOTS = ['morning', 'afternoon', 'evening'];
function slotListOf(camp) {
  let raw = camp && camp.checkin_slots;
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch (_) { raw = null; } }
  if (Array.isArray(raw)) return raw.length ? raw : DEFAULT_SLOTS;
  if (raw && Array.isArray(raw.slots) && raw.slots.length) return raw.slots;
  return DEFAULT_SLOTS;
}
const isPhone = (v) => /^1[3-9]\d{9}$/.test(String(v || ''));
const isTime = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || ''));
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const hhmm = (t) => String(t || '').slice(0, 5);
/**
 * 时间入参归一化。外出登记/归寝销假这类字段，前端既可能传纯时刻 "21:30"，
 * 也可能传带日期的 "2026-08-10 21:30:00"，还可能干脆不传（取当前时间）。
 * 之前用 `${today()} ${hhmm(new Date().toISOString())}` 兜底，而 hhmm 是截前 5 个字符，
 * 喂 ISO 串得到的是 "2026-"，落库成 "2026-12-02 2026-"——字符串比较、逾期扫描、超时小时数全部失真。
 * 统一走这里，出口一律 "YYYY-MM-DD HH:MM"。
 */
function dtOf(v) {
  const s = String(v === undefined || v === null ? '' : v).trim();
  if (!s) return now().slice(0, 16);
  if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(s)) return `${today()} ${`0${s}`.slice(-5)}`;
  if (s.length === 10) return `${s} 00:00`;
  return s.slice(0, 16);
}
/** 从 "YYYY-MM-DD HH:MM" 里取 HH:MM；本来就是纯时刻则原样返回 */
const timeOf = (s) => { const v = String(s || ''); return v.includes(' ') ? v.slice(11, 16) : v.slice(0, 5); };
/** 两个时间点相差几小时（正=前者更晚），跨天也正确 */
const hrsDiff = (a, b) => {
  const x = Date.parse(dtOf(a).replace(' ', 'T')); const y = Date.parse(dtOf(b).replace(' ', 'T'));
  return Number.isFinite(x) && Number.isFinite(y) ? Math.round(((x - y) / 36e5) * 10) / 10 : 0;
};
const toMin = (t) => Number(hhmm(t).slice(0, 2)) * 60 + Number(hhmm(t).slice(3, 5));

/** 营员名册：报名通过 + 集训附加信息（住宿/报到状态），FR-SUM-001 人员确定的底座 */
function campMembers(campId) {
  return db.all(`SELECT s.id AS signup_id, s.status AS signup_status, s.confirm_deadline, s.confirmed_at, s.auto_released,
        s.waitlist_pos, s.tier AS signup_tier, m.id, m.name, m.student_no, m.grade, m.tier, m.member_status,
        e.room_no, e.bed_no, e.live_type, e.join_status, e.emergency_name, e.emergency_phone, e.health_note
      FROM camp_signup s JOIN mem_member m ON m.id=s.member_id AND m.is_deleted=0
      LEFT JOIN camp_member_extra e ON e.camp_id=s.camp_id AND e.member_id=s.member_id AND e.is_deleted=0
      WHERE s.camp_id=? AND s.is_deleted=0 ORDER BY m.name`, [campId]);
}

/**
 * 当前名单：已锁定则取锁定快照（35 楼），否则取报名通过名单。
 * 返回 { source, lock, ids, list }，list 里每人带缺勤统计。
 */
function currentRoster(camp, idx) {
  const lock = db.get("SELECT * FROM camp_roster_lock WHERE camp_id=? AND stage='locked' AND is_deleted=0 ORDER BY lock_no DESC LIMIT 1", [camp.id]);
  const all = campMembers(camp.id);
  if (lock) {
    const snap = db.jsonCol(lock, 'member_ids', []);
    const ids = snap.map((x) => (x && x.id ? x.id : x)).filter(Boolean);
    return { source: 'locked', lock, ids, list: all.filter((m) => ids.includes(m.id)) };
  }
  const list = all.filter((m) => m.signup_status === 'approved');
  return { source: 'signup', lock: null, ids: list.map((m) => m.id), list };
}

/** 出勤索引：一次取全营签到与已批请假，避免逐人逐时段查询 */
function attendanceIndex(camp) {
  const map = new Map();
  db.all('SELECT member_id, checkin_date, slot, status FROM trn_checkin WHERE camp_id=? AND is_deleted=0', [camp.id])
    .forEach((r) => map.set(`${r.member_id}|${r.checkin_date}|${r.slot}`, r.status));
  const leaves = db.all("SELECT member_id, start_date, end_date, slots FROM camp_leave WHERE camp_id=? AND status='approved' AND is_deleted=0", [camp.id])
    .map((L) => ({ ...L, slotList: db.jsonCol(L, 'slots', []) }));
  return { map, leaves };
}

/**
 * 单人缺勤口径（FR-SUM-005 + 18 楼：周日休息并入考勤规则，不单列功能点）：
 * 应到 = 营期内周一至周六的签到时段，已批请假时段不计入分母；
 * 整天无任何签到记录才计 1 个「无故缺席日」，用于淘汰预警阈值。
 */
function absenceOf(camp, idx, memberId, upto) {
  const slots = slotListOf(camp);
  const end = upto && upto < camp.end_date ? upto : camp.end_date;
  let expect = 0; let present = 0; let late = 0; let leave = 0; let absent = 0;
  let spanDays = 0; let sundayDays = 0;
  const dayAbsent = {};
  if (camp.start_date) {
    for (let d = camp.start_date; d <= end; d = dayPlus(d, 1)) {
      spanDays += 1;
      if (new Date(`${d}T00:00:00`).getDay() === 0) { sundayDays += 1; continue; }   // 周日休息，不计入应到
      slots.forEach((slot) => {
        const cov = idx.leaves.some((L) => L.member_id === memberId && L.start_date <= d && L.end_date >= d
            && (!L.slotList.length || L.slotList.includes(slot)));
        if (cov) { leave += 1; return; }
        expect += 1;
        const st = idx.map.get(`${memberId}|${d}|${slot}`);
        if (st === 'present') present += 1;
        else if (st === 'late') late += 1;
        else if (st === 'leave') leave += 1;
        else if (d < today()) { absent += 1; dayAbsent[d] = (dayAbsent[d] || 0) + 1; }
      });
    }
  }
  const absentDays = Object.keys(dayAbsent).filter((d) => dayAbsent[d] >= slots.length).length;
  /* 把统计窗口一并回传：前端和复核都要能验证「周日没进分母」，
     否则只给一个 expect 数字，谁也看不出它是按整段营期还是按周算的 */
  return {
    expect, present, late, leave, absent, absentDays,
    slotCount: slots.length, spanDays, sundayDays, weekdayDays: spanDays - sundayDays,
    window: { start: camp.start_date || null, end: end || null },
    rate: expect ? Number((((present + late) / expect) * 100).toFixed(1)) : null,
  };
}

/* ============================ ① 名单公示与锁定（35 楼：公示 3 天后锁定） ============================ */

router.get('/camps/:id/roster', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const idx = attendanceIndex(c);
  const r = currentRoster(c, idx);
  const threshold = Number(c.absence_threshold || 3);
  const list = r.list.map((m) => {
    const a = absenceOf(c, idx, m.id);
    const bl = db.get("SELECT * FROM camp_blacklist WHERE member_id=? AND status='active' AND is_deleted=0 ORDER BY id DESC LIMIT 1", [m.id]);
    return {
      ...m, liveTypeLabel: m.live_type ? dict.dictLabel('camp_live_type', m.live_type) : null,
      joinStatusLabel: m.join_status ? dict.dictLabel('camp_join_status', m.join_status) : null,
      ...a, alert: a.absentDays >= threshold, blacklist: bl ? { level: bl.level, reason: bl.reason, sourceLabel: dict.dictLabel('blacklist_source', bl.source) } : null,
      handles: db.all('SELECT platform,handle FROM ms_account WHERE member_id=? AND is_deleted=0', [m.id]),
      stays: Number(db.value("SELECT COUNT(*) AS c FROM camp_stay_apply WHERE camp_id=? AND member_id=? AND status='approved' AND is_deleted=0", [c.id, m.id]) || 0),
    };
  });
  /* 数据范围：没有名单管理权限的角色（如普通会员）只回显自己那一行，不泄露全班学号与宿舍 */
  const full = auth.roleCan(req.user.role, 'camp:roster');
  const visible = full ? list : list.filter((x) => Number(x.id) === Number(req.user.memberId));
  return ok(res, {
    camp: { id: c.id, name: c.name, camp_type: c.camp_type, start_date: c.start_date, end_date: c.end_date, roster_status: c.roster_status, public_days: Number(c.roster_public_days || 3), threshold },
    source: r.source, sourceLabel: dict.dictLabel('roster_lock_stage', r.source === 'locked' ? 'locked' : 'final'),
    lock: full && r.lock ? { ...r.lock, member_ids: undefined, memberCount: r.lock.member_count } : null,
    total: visible.length, campTotal: list.length, alerted: visible.filter((x) => x.alert).length, selfOnly: !full,
    pendingChanges: full ? Number(db.value("SELECT COUNT(*) AS c FROM camp_roster_change WHERE camp_id=? AND approve_status IN ('pending','half') AND is_deleted=0", [c.id]) || 0) : 0,
    list: visible.sort((a, b) => (b.absentDays - a.absentDays) || a.name.localeCompare(b.name)),
  });
}));

router.get('/camps/:id/roster/locks', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const rows = db.all('SELECT * FROM camp_roster_lock WHERE camp_id=? AND is_deleted=0 ORDER BY lock_no DESC', [c.id]);
  return ok(res, {
    total: rows.length,
    list: rows.map((x) => {
      const snap = db.jsonCol(x, 'member_ids', []);
      return {
        ...x, member_ids: undefined, stageLabel: dict.dictLabel('roster_lock_stage', x.stage),
        names: snap.map((s) => (s && s.name ? s.name : s)).slice(0, 12).join('、') + (snap.length > 12 ? ' …' : ''),
        daysSincePublic: x.public_at ? Math.floor((Date.parse(today()) - Date.parse(x.public_at)) / 864e5) : null,
      };
    }),
  });
}));

/** 发起一轮公示：把当前名单快照固化下来（历史轮次不覆盖，便于答辩举证） */
router.post('/camps/:id/roster/locks', auth.authMiddleware, auth.requirePerm('camp:roster'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const idx = attendanceIndex(c);
  const base = currentRoster(c, idx);
  if (!base.ids.length) throw new ApiError('营期还没有审批通过的报名，无法发起名单公示', 40265);
  const open = db.get("SELECT * FROM camp_roster_lock WHERE camp_id=? AND stage IN ('publicity','final') AND is_deleted=0 ORDER BY id DESC", [c.id]);
  if (open && !req.body.force) throw new ApiError(`第 ${open.lock_no} 轮公示（${dict.dictLabel('roster_lock_stage', open.stage)}）尚未结束，不能另起一轮；确需重开请传 force=1`, 40263);
  const last = db.get('SELECT * FROM camp_roster_lock WHERE camp_id=? AND is_deleted=0 ORDER BY lock_no DESC', [c.id]);
  if (!open && last && last.stage === 'locked' && !req.body.force) throw new ApiError(`第 ${last.lock_no} 轮名单已锁定，重开公示会让已锁定名单与在途审批单失效；确需重开请传 force=1 并写 note`, 40263);
  const lockNo = Number(db.value('SELECT COALESCE(MAX(lock_no),0) AS m FROM camp_roster_lock WHERE camp_id=?', [c.id]) || 0) + 1;
  const publicDays = Number(req.body.public_days || c.roster_public_days || 3);
  const snap = base.list.map((m) => ({ id: m.id, name: m.name, student_no: m.student_no, grade: m.grade, tier: m.signup_tier || m.tier, room_no: m.room_no }));
  const id = db.insert('camp_roster_lock', {
    camp_id: c.id, lock_no: lockNo, stage: req.body.stage === 'draft' ? 'draft' : 'publicity',
    member_ids: JSON.stringify(snap), member_count: snap.length,
    public_at: req.body.public_at || today(), public_days: publicDays,
    lock_at: null, operator: req.user.name, note: req.body.note || null,
  }, req.user);
  db.update('camp_camp', c.id, { roster_status: req.body.stage === 'draft' ? 'draft' : 'publicity', roster_public_days: publicDays }, req.user);
  if (req.body.notify !== false && req.body.stage !== 'draft') {
    notify.push({ memberIds: base.ids, title: `集训名单公示：${c.name}`, content: `共 ${snap.length} 人，公示 ${publicDays} 天（${req.body.public_at || today()} 起）。请在公示期内核对姓名与梯队，逾期锁定后变更需走双签审批。`, msgType: 'camp', bizRef: `roster:${id}`, sender: req.user.name });
  }
  audit.log(req.user, 'CREATE', 'camp', c.id, { after: { lock_no: lockNo, count: snap.length, publicDays }, summary: `发起第 ${lockNo} 轮名单公示（${snap.length} 人）` }, req);
  return ok(res, { id, lock_no: lockNo, count: snap.length, publicDays, stage: req.body.stage === 'draft' ? 'draft' : 'publicity' });
}));

/** 阶段推进：draft→publicity→final→locked，锁定不可解（只能走变更审批） */
const STAGE_FLOW = { draft: ['publicity'], publicity: ['final'], final: ['locked'], locked: [] };
router.patch('/camp-roster-locks/:lid/stage', auth.authMiddleware, auth.requirePerm('camp:roster'), wrap((req, res) => {
  const L = one(db.get('SELECT * FROM camp_roster_lock WHERE id=? AND is_deleted=0', [req.params.lid]), '公示轮次不存在');
  const c = campOf(L.camp_id);
  required(req.body, ['stage']);
  dict.validate('roster_lock_stage', req.body.stage);
  if (!(STAGE_FLOW[L.stage] || []).includes(req.body.stage)) {
    throw new ApiError(`第 ${L.lock_no} 轮当前「${dict.dictLabel('roster_lock_stage', L.stage)}」，${STAGE_FLOW[L.stage] && STAGE_FLOW[L.stage].length ? '只能推进到「公示中/公示结束/已锁定」链路上的下一步' : '已锁定不可回退，变更请走审批单'}`, 40263);
  }
  const days = Math.floor((Date.parse(today()) - Date.parse(L.public_at || L.created_at)) / 864e5);
  if (req.body.stage === 'final' && days < Number(L.public_days || 3) && !req.body.force) {
    throw new ApiError(`公示需满 ${L.public_days || 3} 天，当前仅 ${days} 天（提前结束请传 force=1 并写 note）`, 40264);
  }
  if (req.body.stage === 'locked' && L.stage !== 'final') throw new ApiError('请先结束公示再锁定名单', 40264);
  const data = { stage: req.body.stage, note: req.body.note || L.note };
  if (req.body.stage === 'locked') data.lock_at = now();
  db.tx(() => {
    db.update('camp_roster_lock', L.id, data, req.user);
    db.update('camp_camp', c.id, { roster_status: req.body.stage }, req.user);
  });
  if (req.body.stage === 'locked') {
    const ids = db.jsonCol(L, 'member_ids', []).map((x) => (x && x.id ? x.id : x)).filter(Boolean);
    notify.push({ memberIds: ids, title: `集训名单已锁定：${c.name}`, content: `名单共 ${ids.length} 人已锁定，此后增减需队长与竞赛部双签审批（${c.name}）。`, msgType: 'camp', bizRef: `roster:${L.id}`, sender: req.user.name });
  }
  audit.log(req.user, 'UPDATE', 'camp', c.id, { after: { lock: L.id, stage: req.body.stage }, summary: `第 ${L.lock_no} 轮名单 → ${dict.dictLabel('roster_lock_stage', req.body.stage)}` }, req);
  return ok(res, { id: L.id, stage: req.body.stage, lock_at: data.lock_at || null, publicDays: Number(L.public_days || 0), elapsed: days });
}));

/** 撤回本轮公示：仅 draft/publicity 可撤，已锁定不可撤（35 楼：锁定是硬约束） */
router.delete('/camp-roster-locks/:lid', auth.authMiddleware, auth.requirePerm('camp:roster'), wrap((req, res) => {
  const L = one(db.get('SELECT * FROM camp_roster_lock WHERE id=? AND is_deleted=0', [req.params.lid]), '公示轮次不存在');
  if (L.stage === 'locked') throw new ApiError('已锁定名单不能删除，请提交变更审批单', 40266);
  const c = campOf(L.camp_id);
  db.tx(() => {
    db.softDelete('camp_roster_lock', L.id, req.user);
    const remain = db.get("SELECT stage FROM camp_roster_lock WHERE camp_id=? AND is_deleted=0 AND stage='locked' ORDER BY lock_no DESC LIMIT 1", [c.id]);
    db.update('camp_camp', c.id, { roster_status: remain ? 'locked' : 'draft' }, req.user);
  });
  audit.log(req.user, 'DELETE', 'camp', c.id, { after: { lock: L.id, lock_no: L.lock_no }, summary: `撤回第 ${L.lock_no} 轮名单公示` }, req);
  return ok(res, { id: L.id });
}));

/** 名单导出（41 楼：可查询导出；辅导员/家长联系方式属敏感列，默认不出现在 CSV 里） */
router.get('/camps/:id/roster/export', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const idx = attendanceIndex(c);
  const r = currentRoster(c, idx);
  const plain = String(req.query.plain || '0') === '1';
  if (plain && !auth.roleCan(req.user.role, 'member:export') && !auth.roleCan(req.user.role, 'camp:roster')) throw new ApiError('导出含学号与联系方式，需要名单管理权限', 403, 403);
  const cols = [
    { label: '序号', get: (x) => x._no },
    { label: '姓名', get: (x) => x.name },
    { label: '学号', get: (x) => (plain ? x.student_no : (x.student_no || '').replace(/(\d{4})\d+(\d{2})/, '$1******$2')) },
    { label: '年级', get: (x) => x.grade },
    { label: '梯队', get: (x) => dict.dictLabel('member_tier', x.signup_tier || x.tier || '') },
    { label: '住宿', get: (x) => `${dict.dictLabel('camp_live_type', x.live_type || 'dorm')}${x.room_no ? ` ${x.room_no}` : ''}` },
    { label: '报到状态', get: (x) => dict.dictLabel('camp_join_status', x.join_status || 'pending') },
    { label: '应到时段', get: (x) => x.a.expect }, { label: '实到', get: (x) => x.a.present + x.a.late },
    { label: '请假', get: (x) => x.a.leave }, { label: '缺勤时段', get: (x) => x.a.absent }, { label: '无故缺席日', get: (x) => x.a.absentDays },
    { label: '出勤率(%)', get: (x) => (x.a.rate === null ? '' : x.a.rate) },
    { label: '预警', get: (x) => (x.a.absentDays >= Number(c.absence_threshold || 3) ? '达淘汰阈值' : '') },
    { label: 'OJ账号', get: (x) => (x.handles || []).map((h) => `${dict.dictLabel('ms_platform', h.platform)}:${h.handle}`).join(' / ') },
  ];
  if (plain) cols.push({ label: '紧急联系人', get: (x) => x.emergency_name || '' }, { label: '紧急电话', get: (x) => x.emergency_phone || '' });
  const rows = r.list.map((m, i) => ({
    ...m, _no: i + 1, a: absenceOf(c, idx, m.id),
    handles: db.all('SELECT platform,handle FROM ms_account WHERE member_id=? AND is_deleted=0', [m.id]),
  }));
  if (!rows.length) throw new ApiError('当前没有可导出的名单', 40265);
  audit.log(req.user, 'EXPORT', 'camp', c.id, { after: { plain: plain ? 1 : 0, rows: rows.length, source: r.source }, summary: `${plain ? '明文' : '脱敏'}导出 ${c.name} 集训名单 ${rows.length} 人` }, req);
  return csv(res, `${c.name.replace(/[\\/:*?"<>|\s]+/g, '_')}_集训名单${r.source === 'locked' ? '_已锁定' : '_公示稿'}${plain ? '_明文' : ''}.csv`, cols, rows);
}));

/* ============================ ② 锁定后的变更审批（35 楼：双方队长 + 竞赛部双签） ============================ */

router.get('/camps/:id/roster-changes', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const where = ['x.camp_id=?', 'x.is_deleted=0']; const params = [c.id];
  if (req.query.status) { where.push('x.approve_status=?'); params.push(req.query.status); }
  const rows = db.all(`SELECT x.*, m.name, m.student_no FROM camp_roster_change x JOIN mem_member m ON m.id=x.member_id AND m.is_deleted=0
      WHERE ${where.join(' AND ')} ORDER BY CASE x.approve_status WHEN 'pending' THEN 0 WHEN 'half' THEN 1 ELSE 2 END, x.id DESC`, params);
  return ok(res, {
    total: rows.length,
    byStatus: dict.DICTS.roster_change_status.map((s) => ({ code: s.code, label: s.label, count: rows.filter((x) => x.approve_status === s.code).length })),
    list: rows.map((x) => ({ ...x, typeLabel: dict.dictLabel('roster_change_type', x.change_type), statusLabel: dict.dictLabel('roster_change_status', x.approve_status), student_no: undefined })),
  });
}));

router.post('/camps/:id/roster-changes', auth.authMiddleware, auth.requirePerm('camp:signup'), wrap((req, res) => {
  const c = campOf(req.params.id);
  required(req.body, ['member_id', 'change_type', 'reason']);
  const m = memberOf(req.body.member_id);
  dict.validate('roster_change_type', req.body.change_type);
  const lock = db.get("SELECT * FROM camp_roster_lock WHERE camp_id=? AND stage='locked' AND is_deleted=0 ORDER BY lock_no DESC LIMIT 1", [c.id]);
  const idx = attendanceIndex(c);
  const inRoster = currentRoster(c, idx).ids.includes(m.id);
  if (!inRoster && ['remove', 'replace'].includes(req.body.change_type)) throw new ApiError(`${m.name} 不在当前名单内，无需移出`, 40269);
  if (inRoster && req.body.change_type === 'add') throw new ApiError(`${m.name} 已在名单内，请改用「恢复资格」或提交退出申请`, 40269);
  const a = absenceOf(c, idx, m.id);
  const dup = db.get("SELECT id FROM camp_roster_change WHERE camp_id=? AND member_id=? AND change_type=? AND approve_status IN ('pending','half') AND is_deleted=0", [c.id, m.id, req.body.change_type]);
  if (dup) throw new ApiError('该会员已有同类型待审批变更单，请勿重复提交', 40267);
  const id = db.insert('camp_roster_change', {
    camp_id: c.id, roster_lock_id: lock ? lock.id : null, member_id: m.id, change_type: req.body.change_type,
    reason: req.body.reason, applicant: req.user.name, applicant_role: req.user.role, apply_at: now(),
    approve_status: lock ? 'pending' : 'approved', captain_approver: lock ? null : req.user.name, captain_at: lock ? null : now(),
    dept_approver: lock ? null : req.user.name, dept_at: lock ? null : now(), absence_count: a.absentDays,
  }, req.user);
  if (lock) {
    notify.pushToRoles({ roles: ['president', 'coach', 'vice_president'], title: `名单变更待审批：${c.name}`, content: `${req.user.name} 申请对 ${m.name} 执行「${dict.dictLabel('roster_change_type', req.body.change_type)}」，原因：${req.body.reason}${a.absentDays ? `（无故缺席 ${a.absentDays} 天）` : ''}`, msgType: 'camp', bizRef: `roster_change:${id}`, sender: req.user.name });
  }
  audit.log(req.user, 'CREATE', 'camp', c.id, { after: { change: id, type: req.body.change_type, member: m.name, locked: !!lock }, summary: `提交名单变更：${m.name} ${dict.dictLabel('roster_change_type', req.body.change_type)}` }, req);
  return ok(res, { id, status: lock ? 'pending' : 'approved', needDualSign: !!lock, absenceDays: a.absentDays });
}));

/**
 * 双签审批：第一签队长/竞赛部（pending→half），第二签主席/副会长（half→approved 并落库名单）。
 * 未开启名单锁定的营期，一签即生效（不给人工流程添堵）。
 */
router.post('/camp-roster-changes/:cid/approve', auth.authMiddleware, auth.requirePerm('camp:roster'), wrap((req, res) => {
  const x = one(db.get('SELECT * FROM camp_roster_change WHERE id=? AND is_deleted=0', [req.params.cid]), '变更申请不存在');
  const c = campOf(x.camp_id);
  const m = memberOf(x.member_id);
  if (!['pending', 'half'].includes(x.approve_status)) throw new ApiError(`该变更单已是「${dict.dictLabel('roster_change_status', x.approve_status)}」，不能重复审批`, 40267);
  const pass = req.body.pass !== false;
  if (!pass && !req.body.reason) throw new ApiError('驳回名单变更必须写明原因', 40267);
  const dual = Number(x.roster_lock_id || 0) > 0;
  const second = auth.roleCan(req.user.role, 'change:approve') || ['president', 'coach', 'super_admin'].includes(req.user.role);
  if (x.approve_status === 'half' && !second) throw new ApiError('第二签需主席/副会长/教练权限（camp:roster + change:approve）', 40268, 403);
  const target = !pass ? 'rejected' : (dual && x.approve_status === 'pending' ? 'half' : 'approved');
  const data = {
    approve_status: target,
    reject_reason: pass ? null : req.body.reason,
    note: req.body.note || null,
  };
  if (x.approve_status === 'pending') { data.captain_approver = req.user.name; data.captain_at = now(); }
  else { data.dept_approver = req.user.name; data.dept_at = now(); }
  db.tx(() => {
    db.update('camp_roster_change', x.id, data, req.user);
    if (target === 'approved') {
      const signup = db.get('SELECT * FROM camp_signup WHERE camp_id=? AND member_id=? AND is_deleted=0', [c.id, m.id]);
      if (['remove', 'replace'].includes(x.change_type)) {
        if (signup) db.update('camp_signup', signup.id, { status: 'rejected', leave_declare: signup.leave_declare }, req.user);
        const ex = db.get('SELECT * FROM camp_member_extra WHERE camp_id=? AND member_id=? AND is_deleted=0', [c.id, m.id]);
        if (ex) db.update('camp_member_extra', ex.id, { join_status: 'quit', remark: `${ex.remark || ''}；名单变更移出：${x.reason}`.trim() }, req.user);
      } else if (['add', 'restore'].includes(x.change_type)) {
        if (signup) db.update('camp_signup', signup.id, { status: 'approved', approved_by: req.user.name, approved_at: now() }, req.user);
        else db.insert('camp_signup', { camp_id: c.id, member_id: m.id, status: 'approved', apply_reason: `名单变更补录：${x.reason}`, approved_by: req.user.name, approved_at: now(), confirm_deadline: today() }, req.user);
        const ex = db.get('SELECT * FROM camp_member_extra WHERE camp_id=? AND member_id=? AND is_deleted=0', [c.id, m.id]);
        if (ex) db.update('camp_member_extra', ex.id, { join_status: 'confirmed' }, req.user);
        else db.insert('camp_member_extra', { camp_id: c.id, member_id: m.id, join_status: 'confirmed', live_type: 'dorm', remark: `名单变更补录：${x.reason}` }, req.user);
      }
    }
  });
  if (target === 'approved') {
    notify.push({ memberIds: [m.id], title: `名单变更已通过：${c.name}`, content: `你的「${dict.dictLabel('roster_change_type', x.change_type)}」申请已由 ${req.user.name} 审批通过。`, msgType: 'camp', bizRef: `roster_change:${x.id}`, sender: req.user.name });
  } else if (target === 'rejected') {
    notify.push({ memberIds: [m.id], title: `名单变更未通过：${c.name}`, content: `原因：${req.body.reason}`, msgType: 'camp', bizRef: `roster_change:${x.id}`, sender: req.user.name });
  }
  audit.log(req.user, 'APPROVE', 'camp', c.id, { after: { change: x.id, target, dual }, summary: `名单变更 ${dict.dictLabel('roster_change_type', x.change_type)}（${m.name}）→ ${dict.dictLabel('roster_change_status', target)}` }, req);
  return ok(res, { id: x.id, status: target, statusLabel: dict.dictLabel('roster_change_status', target), next: target === 'half' ? '待主席/副会长第二签' : null });
}));

router.post('/camp-roster-changes/:cid/cancel', auth.authMiddleware, wrap((req, res) => {
  const x = one(db.get('SELECT * FROM camp_roster_change WHERE id=? AND is_deleted=0', [req.params.cid]), '变更申请不存在');
  if (!['pending', 'half'].includes(x.approve_status)) throw new ApiError('已审结的变更单不能撤销', 40267);
  if (x.applicant !== req.user.name && !auth.roleCan(req.user.role, 'camp:roster')) throw new ApiError('只能撤销自己提交的变更申请', 403, 403);
  db.update('camp_roster_change', x.id, { approve_status: 'cancelled', reject_reason: req.body.reason || '申请人主动撤销' }, req.user);
  return ok(res, { id: x.id, status: 'cancelled' });
}));

/* ============================ ③ 缺勤预警与淘汰调队（34/35 楼） ============================ */

router.get('/camps/:id/absence-alert', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const idx = attendanceIndex(c);
  const r = currentRoster(c, idx);
  /* GET 接口没有请求体，阈值覆盖只能从 query 取 */
  const threshold = Number(req.query.threshold ? req.query.threshold : (c.absence_threshold || 3));
  const rows = r.list.map((m) => {
    const a = absenceOf(c, idx, m.id);
    return { member_id: m.id, name: m.name, student_no: m.student_no, tier: m.signup_tier || m.tier, ...a, level: a.absentDays >= threshold ? 'eliminate' : (a.rate !== null && a.rate < 60 ? 'watch' : 'normal') };
  }).filter((x) => x.level !== 'normal').sort((a, b) => b.absentDays - a.absentDays);
  return ok(res, {
    camp: c.name, threshold, roster: r.ids.length,
    window: rows.length ? rows[0].window : null,
    slotCount: rows.length ? rows[0].slotCount : slotListOf(c).length,
    spanDays: rows.length ? rows[0].spanDays : 0,
    sundayDays: rows.length ? rows[0].sundayDays : 0,
    weekdayDays: rows.length ? rows[0].weekdayDays : 0,
    summary: { eliminate: rows.filter((x) => x.level === 'eliminate').length, watch: rows.filter((x) => x.level === 'watch').length },
    total: rows.length,
    list: rows.map((x) => ({ ...x, tierLabel: dict.dictLabel('member_tier', x.tier || ''), student_no: undefined, hasElimination: !!db.get("SELECT id FROM camp_elimination WHERE camp_id=? AND member_id=? AND action='remove' AND status='effect' AND is_deleted=0", [c.id, x.member_id]) })),
  });
}));

router.get('/camps/:id/eliminations', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const rows = db.all(`SELECT e.*, m.name, rb.name AS replaced_name FROM camp_elimination e
      JOIN mem_member m ON m.id=e.member_id AND m.is_deleted=0
      LEFT JOIN mem_member rb ON rb.id=e.replaced_by WHERE e.camp_id=? AND e.is_deleted=0 ORDER BY e.id DESC`, [c.id]);
  return ok(res, {
    total: rows.length,
    byAction: dict.DICTS.elimination_type.map((t) => ({ code: t.code, label: t.label, count: rows.filter((x) => x.action === t.code).length })),
    list: rows.map((x) => ({ ...x, actionLabel: dict.dictLabel('elimination_type', x.action), statusLabel: dict.dictLabel('elimination_status', x.status) })),
  });
}));

/**
 * 除名 / 候补补录 / 调整梯队：除名必须写原因 + 谈话记录（34 楼「不能一删了之」），
 * 补录必须从候补池取人并同步名单与报名（35 楼「除名与候补补录」）。
 */
router.post('/camps/:id/eliminations', auth.authMiddleware, auth.requirePerm('camp:roster'), wrap((req, res) => {
  const c = campOf(req.params.id);
  required(req.body, ['member_id', 'action', 'reason']);
  const m = memberOf(req.body.member_id);
  dict.validate('elimination_type', req.body.action);
  const idx = attendanceIndex(c);
  const a = absenceOf(c, idx, m.id);
  const threshold = Number(c.absence_threshold || 3);
  if (req.body.action === 'remove') {
    if (!req.body.talk_note) throw new ApiError('除名必须附谈话记录（talk_note）：写明已沟通的内容与本人确认情况', 40270);
    if (a.absentDays < threshold && !req.body.reason.trim()) throw new ApiError('除名需写明具体原因', 40270);
  }
  let replaced = null;
  if (req.body.action === 'backup_promote') {
    replaced = req.body.replaced_by ? memberOf(req.body.replaced_by) : null;
    if (!replaced) throw new ApiError('候补补录需指定补入的人（replaced_by）', 40271);
    const pool = db.get("SELECT tier FROM mem_member WHERE id=? AND is_deleted=0", [replaced.id]);
    if (pool && pool.tier && pool.tier !== 'backup' && !req.body.force) throw new ApiError(`${replaced.name} 当前梯队为「${dict.dictLabel('member_tier', pool.tier)}」，非候补；确需补入请传 force=1`, 40271);
  }
  const dup = db.get("SELECT id FROM camp_elimination WHERE camp_id=? AND member_id=? AND action=? AND status='effect' AND is_deleted=0", [c.id, m.id, req.body.action]);
  if (dup) throw new ApiError('该会员已有同类型生效记录，请先回退再操作', 40270);
  const id = db.tx(() => {
    const eid = db.insert('camp_elimination', {
      camp_id: c.id, member_id: m.id, action: req.body.action, reason: req.body.reason,
      talk_note: req.body.talk_note || null, absence_count: a.absentDays, threshold,
      replaced_by: replaced ? replaced.id : null, roster_change_id: req.body.roster_change_id || null,
      status: 'effect', effective_at: req.body.effective_at || today(), operator: req.user.name,
    }, req.user);
    if (req.body.action === 'remove') {
      const ex = db.get('SELECT * FROM camp_member_extra WHERE camp_id=? AND member_id=? AND is_deleted=0', [c.id, m.id]);
      if (ex) db.update('camp_member_extra', ex.id, { join_status: 'quit', remark: `${ex.remark || ''}；${req.body.reason}`.trim() }, req.user);
      const sg = db.get("SELECT * FROM camp_signup WHERE camp_id=? AND member_id=? AND status='approved' AND is_deleted=0", [c.id, m.id]);
      if (sg) db.update('camp_signup', sg.id, { status: 'rejected' }, req.user);
      db.all("SELECT * FROM ms_registration g JOIN ms_round r ON r.id=g.round_id WHERE r.camp_id=? AND g.member_id=? AND g.is_deleted=0 AND g.status<>'cancelled'", [c.id, m.id])
        .forEach((g) => db.update('ms_registration', g.id, { status: 'cancelled', note: `${g.note || ''}；随除名取消`.trim() }, req.user));
    } else if (req.body.action === 'backup_promote' && replaced) {
      const sg = db.get('SELECT * FROM camp_signup WHERE camp_id=? AND member_id=? AND is_deleted=0', [c.id, replaced.id]);
      if (sg) db.update('camp_signup', sg.id, { status: 'approved', approved_by: req.user.name, approved_at: now(), waitlist_pos: null }, req.user);
      else db.insert('camp_signup', { camp_id: c.id, member_id: replaced.id, status: 'approved', apply_reason: `候补补录（顶替 ${m.name}）`, approved_by: req.user.name, approved_at: now(), confirm_deadline: today() }, req.user);
      const ex = db.get('SELECT * FROM camp_member_extra WHERE camp_id=? AND member_id=? AND is_deleted=0', [c.id, replaced.id]);
      if (ex) db.update('camp_member_extra', ex.id, { join_status: 'confirmed' }, req.user);
      else db.insert('camp_member_extra', { camp_id: c.id, member_id: replaced.id, join_status: 'confirmed', live_type: 'dorm', remark: `候补补录进营` }, req.user);
    } else if (req.body.action === 'transfer' && req.body.to_tier) {
      dict.validate('member_tier', req.body.to_tier);
      db.update('mem_member', m.id, { tier: req.body.to_tier }, req.user);
      const sg = db.get('SELECT * FROM camp_signup WHERE camp_id=? AND member_id=? AND is_deleted=0', [c.id, m.id]);
      if (sg) db.update('camp_signup', sg.id, { tier: req.body.to_tier }, req.user);
    } else if (req.body.action === 'restore') {
      const sg = db.get('SELECT * FROM camp_signup WHERE camp_id=? AND member_id=? AND is_deleted=0', [c.id, m.id]);
      if (sg) db.update('camp_signup', sg.id, { status: 'approved' }, req.user);
      const ex = db.get('SELECT * FROM camp_member_extra WHERE camp_id=? AND member_id=? AND is_deleted=0', [c.id, m.id]);
      if (ex) db.update('camp_member_extra', ex.id, { join_status: 'confirmed' }, req.user);
    }
    return eid;
  });
  notify.push({ memberIds: [m.id, ...(replaced ? [replaced.id] : [])], title: `集训名单调整：${c.name}`, content: `${m.name}「${dict.dictLabel('elimination_type', req.body.action)}」已生效：${req.body.reason}${req.body.talk_note ? `（谈话：${req.body.talk_note}）` : ''}`, msgType: 'camp', bizRef: `elimination:${id}`, sender: req.user.name });
  audit.log(req.user, 'UPDATE', 'camp', c.id, { after: { action: req.body.action, member: m.name, absentDays: a.absentDays, replaced: replaced ? replaced.name : null }, summary: `${dict.dictLabel('elimination_type', req.body.action)}：${m.name}` }, req);
  return ok(res, { id, action: req.body.action, absenceDays: a.absentDays, threshold, replaced: replaced ? replaced.id : null });
}));

router.post('/camp-eliminations/:eid/rollback', auth.authMiddleware, auth.requirePerm('camp:roster'), wrap((req, res) => {
  const e = one(db.get('SELECT * FROM camp_elimination WHERE id=? AND is_deleted=0', [req.params.eid]), '调整记录不存在');
  const c = campOf(e.camp_id);
  const m = memberOf(e.member_id);
  if (e.status === 'rolled_back') throw new ApiError('该记录已回退，无需重复操作', 40270);
  required(req.body, ['note']);
  db.tx(() => {
    db.update('camp_elimination', e.id, { status: 'rolled_back', rollback_note: req.body.note }, req.user);
    const sg = db.get('SELECT * FROM camp_signup WHERE camp_id=? AND member_id=? AND is_deleted=0', [c.id, m.id]);
    if (sg && e.action === 'remove') db.update('camp_signup', sg.id, { status: 'approved', approved_by: req.user.name, approved_at: now() }, req.user);
    const ex = db.get('SELECT * FROM camp_member_extra WHERE camp_id=? AND member_id=? AND is_deleted=0', [c.id, m.id]);
    if (ex && e.action === 'remove') db.update('camp_member_extra', ex.id, { join_status: 'confirmed', remark: `${ex.remark || ''}；已回退：${req.body.note}`.trim() }, req.user);
    db.all("SELECT g.* FROM ms_registration g JOIN ms_round r ON r.id=g.round_id WHERE r.camp_id=? AND g.member_id=? AND g.status='cancelled' AND g.is_deleted=0", [c.id, m.id])
      .forEach((g) => db.update('ms_registration', g.id, { status: 'confirmed', note: `${g.note || ''}；随名单回退恢复`.trim() }, req.user));
  });
  audit.log(req.user, 'UPDATE', 'camp', c.id, { after: { elimination: e.id, member: m.name }, summary: `回退名单调整：${m.name}（${dict.dictLabel('elimination_type', e.action)}）` }, req);
  return ok(res, { id: e.id, status: 'rolled_back', restored: e.action === 'remove' });
}));

/**
 * 入营确认逾期扫描（24 楼：逾期未确认自动释放名额并顺位递补），幂等。
 * 确认时限取 camp_signup.confirm_deadline，缺省用营期开营前 3 天。
 */
router.post('/camps/:id/signup/confirm-scan', auth.authMiddleware, auth.requirePerm('camp:roster'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const fallback = dayPlus(c.start_date || today(), -3);
  const pending = db.all("SELECT * FROM camp_signup WHERE camp_id=? AND status='approved' AND is_deleted=0", [c.id])
    .filter((s) => !s.confirmed_at && (s.confirm_deadline || fallback) < today());
  const released = []; const promoted = [];
  db.tx(() => {
    pending.forEach((s) => {
      db.update('camp_signup', s.id, { auto_released: 1, leave_declare: s.leave_declare }, req.user);
      db.update('camp_signup', s.id, { status: 'pending' }, req.user);
      const ex = db.get('SELECT * FROM camp_member_extra WHERE camp_id=? AND member_id=? AND is_deleted=0', [c.id, s.member_id]);
      if (ex) db.update('camp_member_extra', ex.id, { join_status: 'pending' }, req.user);
      released.push(s.member_id);
      notify.push({ memberIds: [s.member_id], title: `入营资格已释放：${c.name}`, content: `你未在 ${s.confirm_deadline || fallback} 前确认入营，名额已释放给候补。如仍需参加请联系竞赛部。`, msgType: 'camp', bizRef: `camp:${c.id}`, sender: req.user.name });
    });
    const quota = Number(c.quota || 0);
    const used = Number(db.value("SELECT COUNT(*) AS c FROM camp_signup WHERE camp_id=? AND status='approved' AND is_deleted=0", [c.id]) || 0);
    const queue = db.all("SELECT * FROM camp_signup WHERE camp_id=? AND status='waitlist' AND is_deleted=0 ORDER BY waitlist_pos, id", [c.id]);
    queue.forEach((w) => {
      if (released.length <= promoted.length) return;
      if (quota > 0 && used + promoted.length >= quota) return;
      db.update('camp_signup', w.id, { status: 'approved', approved_by: req.user.name, approved_at: now(), waitlist_pos: null, confirm_deadline: dayPlus(today(), 2) }, req.user);
      promoted.push({ id: w.id, member_id: w.member_id, from: w.waitlist_pos });
      notify.push({ memberIds: [w.member_id], title: `候补转正：${c.name}`, content: `有人逾期未确认，你已递补进入营名单，请在 ${dayPlus(today(), 2)} 前确认。`, msgType: 'camp', bizRef: `camp:${c.id}`, sender: req.user.name });
      const seen = db.get("SELECT id FROM sys_remind_log WHERE scene='camp_confirm' AND biz_id=? AND member_id=? AND node='promote' AND is_deleted=0", [c.id, w.member_id]);
      if (!seen) db.insert('sys_remind_log', { scene: 'camp_confirm', biz_id: c.id, member_id: w.member_id, node: 'promote', sent_at: now(), channel: 'inner' }, req.user);
    });
  });
  audit.log(req.user, 'UPDATE', 'camp', c.id, { after: { released: released.length, promoted: promoted.length }, summary: `入营确认扫描：释放 ${released.length} 人，递补 ${promoted.length} 人` }, req);
  return ok(res, { fallback, released, promoted, quota: Number(c.quota || 0), waitlistLeft: Number(db.value("SELECT COUNT(*) AS c FROM camp_signup WHERE camp_id=? AND status='waitlist' AND is_deleted=0", [c.id]) || 0) });
}));

/* ============================ ⑦ 集训费用台账（16 楼，不做在线支付） ============================ */

router.get('/camps/:id/fee-plans', auth.authMiddleware, auth.requirePerm('camp:fee'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const rows = db.all('SELECT * FROM camp_fee_plan WHERE camp_id=? AND is_deleted=0 ORDER BY id', [c.id]);
  const roster = currentRoster(c, attendanceIndex(c));
  return ok(res, {
    total: rows.length, rosterCount: roster.ids.length,
    list: rows.map((x) => ({
      ...x, mandatory: Number(x.mandatory || 0),
      paid: Number(db.value("SELECT COUNT(*) AS c FROM camp_fee_payment WHERE camp_id=? AND item=? AND status='paid' AND is_deleted=0", [c.id, x.item]) || 0),
      amountDue: Number(x.mandatory ? Number(x.amount) * roster.ids.length : 0).toFixed(2),
    })),
    totalDue: Number(rows.filter((x) => x.mandatory).reduce((a, x) => a + Number(x.amount) * roster.ids.length, 0)).toFixed(2),
    fee_notice: c.fee_notice,
  });
}));

router.post('/camps/:id/fee-plans', auth.authMiddleware, auth.requirePerm('camp:fee'), wrap((req, res) => {
  const c = campOf(req.params.id);
  required(req.body, ['item', 'amount']);
  const amount = Number(req.body.amount);
  if (!Number.isFinite(amount) || amount < 0) throw new ApiError('费用标准金额必须是非负数字', 40273);
  if (db.get('SELECT id FROM camp_fee_plan WHERE camp_id=? AND item=? AND is_deleted=0', [c.id, req.body.item])) throw new ApiError(`收费项目「${req.body.item}」已存在，请直接修改`, 40272);
  const id = db.insert('camp_fee_plan', {
    camp_id: c.id, item: req.body.item, amount, mandatory: req.body.mandatory === false ? 0 : 1,
    standard_note: req.body.standard_note || null, status: 'active',
  }, req.user);
  if (req.body.apply_to_roster !== false) {
    const roster = currentRoster(c, attendanceIndex(c));
    db.tx(() => roster.ids.forEach((mid) => {
      if (!db.get('SELECT id FROM camp_fee_payment WHERE camp_id=? AND member_id=? AND item=? AND is_deleted=0', [c.id, mid, req.body.item])) {
        db.insert('camp_fee_payment', { camp_id: c.id, plan_id: id, member_id: mid, item: req.body.item, expect_amount: amount, paid_amount: 0, status: 'unpaid', recorder: req.user.name }, req.user);
      }
    }));
  }
  audit.log(req.user, 'CREATE', 'camp', c.id, { after: { item: req.body.item, amount }, summary: `配置集训收费项目「${req.body.item}」${amount} 元` }, req);
  return ok(res, { id, payments: Number(db.value('SELECT COUNT(*) AS c FROM camp_fee_payment WHERE camp_id=? AND item=? AND is_deleted=0', [c.id, req.body.item]) || 0) });
}));

router.patch('/camp-fee-plans/:pid', auth.authMiddleware, auth.requirePerm('camp:fee'), wrap((req, res) => {
  const p = one(db.get('SELECT * FROM camp_fee_plan WHERE id=? AND is_deleted=0', [req.params.pid]), '收费项目不存在');
  const data = {};
  ['item', 'amount', 'mandatory', 'standard_note', 'status'].forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  if (data.amount !== undefined) {
    data.amount = Number(data.amount);
    if (!Number.isFinite(data.amount) || data.amount < 0) throw new ApiError('金额非法', 40273);
    /* 改标准要同步未缴记录的应收，否则台账永远对不上 */
    db.all("SELECT id FROM camp_fee_payment WHERE plan_id=? AND status<>'paid' AND is_deleted=0", [p.id]).forEach((x) => db.update('camp_fee_payment', x.id, { expect_amount: data.amount }, req.user));
  }
  if (data.mandatory !== undefined) data.mandatory = data.mandatory ? 1 : 0;
  noField(data);
  db.update('camp_fee_plan', p.id, data, req.user);
  return ok(res, { id: p.id, changed: Object.keys(data) });
}));

router.delete('/camp-fee-plans/:pid', auth.authMiddleware, auth.requirePerm('camp:fee'), wrap((req, res) => {
  const p = one(db.get('SELECT * FROM camp_fee_plan WHERE id=? AND is_deleted=0', [req.params.pid]), '收费项目不存在');
  const paid = Number(db.value("SELECT COUNT(*) AS c FROM camp_fee_payment WHERE plan_id=? AND status='paid' AND is_deleted=0", [p.id]) || 0);
  if (paid && !req.body.force) throw new ApiError(`该项目已有 ${paid} 笔缴费记录，删除会导致台账断链；请改为停用（status=inactive）或传 force=1`, 40272);
  db.tx(() => {
    db.softDelete('camp_fee_plan', p.id, req.user);
    db.all('SELECT id FROM camp_fee_payment WHERE plan_id=? AND is_deleted=0', [p.id]).forEach((x) => db.softDelete('camp_fee_payment', x.id, req.user));
  });
  return ok(res, { id: p.id, paid });
}));

router.get('/camps/:id/fee-audit', auth.authMiddleware, auth.requirePerm('camp:fee'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const rows = db.all(`SELECT p.*, m.name, m.student_no, m.tier FROM camp_fee_payment p JOIN mem_member m ON m.id=p.member_id AND m.is_deleted=0
      WHERE p.camp_id=? AND p.is_deleted=0 ORDER BY p.status, m.name`, [c.id]);
  const expect = rows.reduce((a, x) => a + (x.status === 'waived' ? 0 : Number(x.expect_amount || 0)), 0);
  const paid = rows.reduce((a, x) => a + Number(x.paid_amount || 0), 0);
  const withVoucher = rows.filter((x) => Number(x.paid_amount || 0) > 0 && x.voucher_no).length;
  const paidCnt = rows.filter((x) => Number(x.paid_amount || 0) > 0);
  const perMember = {};
  rows.forEach((x) => {
    const p = perMember[x.member_id] = perMember[x.member_id] || { member_id: x.member_id, name: x.name, tier: x.tier, items: [], expect: 0, paid: 0 };
    p.items.push({ item: x.item, expect: Number(x.expect_amount || 0), paid: Number(x.paid_amount || 0), status: x.status, voucher_no: x.voucher_no, invoice_no: x.invoice_no });
    p.expect += (x.status === 'waived' ? 0 : Number(x.expect_amount || 0));
    p.paid += Number(x.paid_amount || 0);
  });
  const people = Object.values(perMember).map((x) => ({ ...x, owe: Number((x.expect - x.paid).toFixed(2)), status: x.paid >= x.expect ? 'paid' : (x.paid > 0 ? 'partial' : 'unpaid'), tierLabel: dict.dictLabel('member_tier', x.tier || '') })).sort((a, b) => b.owe - a.owe);
  return ok(res, {
    camp: c.name, fee_notice: c.fee_notice,
    expect: Number(expect.toFixed(2)), paid: Number(paid.toFixed(2)), owe: Number((expect - paid).toFixed(2)),
    items: rows.length, people: people.length,
    /* paidCount 沿用主题 6 的口径＝已缴「笔数」（前端表头写的就是已缴笔数），
       按人算的叫 paidPeople，两个概念分开放，避免同名不同义 */
    paidCount: rows.filter((x) => x.status === 'paid').length,
    paidPeople: people.filter((x) => x.status === 'paid').length,
    owingCount: people.filter((x) => x.owe > 0.01).length,
    voucherRate: paidCnt.length ? Number(((withVoucher / paidCnt.length) * 100).toFixed(1)) : null,
    invoiceRate: rows.filter((x) => x.invoice_no).length,
    byItem: [...new Set(rows.map((x) => x.item))].map((it) => {
      const sub = rows.filter((x) => x.item === it);
      return { item: it, people: sub.length, expect: Number(sub.reduce((a, x) => a + Number(x.expect_amount || 0), 0).toFixed(2)), paid: Number(sub.reduce((a, x) => a + Number(x.paid_amount || 0), 0).toFixed(2)) };
    }),
    /* list 是全量台账（含已缴清的）， owing 才是欠费清单——催办与逐人追缴要用后者，
       直接拿 list 当欠费清单会把已缴清的人也列进去 */
    list: people.map((x) => ({ ...x, items: undefined, oweLabel: x.owe > 0.01 ? `欠 ${x.owe} 元` : '已缴清' })),
    owing: people.filter((x) => x.owe > 0.01).map((x) => ({ ...x, items: undefined, oweLabel: `欠 ${x.owe} 元` })),
    detail: rows.map((x) => ({ ...x, statusLabel: dict.dictLabel('camp_fee_status', x.status), methodLabel: x.method ? dict.dictLabel('camp_fee_method', x.method) : null, student_no: undefined })),
  });
}));

/** 缴费登记：支持批量；实收与应收不符必须写说明（与主题 6 的 ct 缴费口径一致，16/28 楼） */
router.post('/camps/:id/fee-payments', auth.authMiddleware, auth.requirePerm('camp:fee'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const rows = Array.isArray(req.body.rows) ? req.body.rows : [req.body];
  if (!rows.length) throw new ApiError('缴费记录 rows 不能为空', 40001);
  const created = []; const updated = []; const errors = [];
  db.tx(() => {
    rows.forEach((r, i) => {
      if (!r.member_id || !r.item) { errors.push({ index: i, msg: 'member_id 与 item 必填（40001）' }); return; }
      const m = db.get('SELECT id,name FROM mem_member WHERE id=? AND is_deleted=0', [r.member_id]);
      if (!m) { errors.push({ index: i, msg: `会员 ${r.member_id} 不存在（40001）` }); return; }
      const expect = r.expect_amount !== undefined ? Number(r.expect_amount)
        : Number(db.value('SELECT amount FROM camp_fee_plan WHERE camp_id=? AND item=? AND is_deleted=0', [c.id, r.item]) || 0);
      const paid = Number(r.paid_amount !== undefined ? r.paid_amount : expect);
      if (!Number.isFinite(paid) || paid < 0) { errors.push({ index: i, msg: `「${m.name}」金额非法（40273）` }); return; }
      if (r.method) dict.validate('camp_fee_method', r.method);
      if (Math.abs(paid - expect) > 0.01 && !r.note && !r.reason) { errors.push({ index: i, msg: `「${m.name}」实收 ${paid} 与应收 ${expect} 不符，请附 note 说明差额（40274）` }); return; }
      const status = r.status || (paid >= expect && expect > 0 ? 'paid' : (paid > 0 ? 'partial' : 'unpaid'));
      dict.validate('camp_fee_status', status);
      const plan = db.get('SELECT id FROM camp_fee_plan WHERE camp_id=? AND item=? AND is_deleted=0', [c.id, r.item]);
      const dup = db.get('SELECT * FROM camp_fee_payment WHERE camp_id=? AND member_id=? AND item=? AND is_deleted=0', [c.id, r.member_id, r.item]);
      const data = {
        camp_id: c.id, plan_id: plan ? plan.id : null, member_id: r.member_id, item: r.item,
        expect_amount: expect, paid_amount: paid, status, method: r.method || null,
        paid_at: status === 'unpaid' ? null : (r.paid_at || today()), voucher_no: r.voucher_no || null,
        invoice_no: r.invoice_no || null, recorder: req.user.name, note: r.note || r.reason || (dup ? dup.note : null),
      };
      if (dup) { db.update('camp_fee_payment', dup.id, data, req.user); updated.push(dup.id); } else created.push(db.insert('camp_fee_payment', data, req.user));
    });
  });
  if (!created.length && !updated.length && errors.length) throw new ApiError('缴费登记失败：' + errors[0].msg, 40274);
  audit.log(req.user, 'CREATE', 'camp', c.id, { after: { created: created.length, updated: updated.length, errors: errors.length }, summary: `登记集训缴费 ${created.length + updated.length} 笔` }, req);
  return ok(res, { created, updated, errors });
}));

router.patch('/camp-fee-payments/:fid', auth.authMiddleware, auth.requirePerm('camp:fee'), wrap((req, res) => {
  const p = one(db.get('SELECT * FROM camp_fee_payment WHERE id=? AND is_deleted=0', [req.params.fid]), '缴费记录不存在');
  const data = {};
  ['paid_amount', 'expect_amount', 'status', 'method', 'voucher_no', 'invoice_no', 'paid_at', 'note'].forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  if (data.status) dict.validate('camp_fee_status', data.status);
  if (data.method) dict.validate('camp_fee_method', data.method);
  if (data.status === 'waived' && !req.body.note) throw new ApiError('减免必须写明原因（note），否则无法通过财务复核', 40274);
  if (data.paid_amount !== undefined) {
    data.paid_amount = Number(data.paid_amount);
    if (!Number.isFinite(data.paid_amount) || data.paid_amount < 0) throw new ApiError('金额非法', 40273);
    if (data.status === undefined) data.status = data.paid_amount >= Number(data.expect_amount !== undefined ? data.expect_amount : p.expect_amount) ? 'paid' : (data.paid_amount > 0 ? 'partial' : 'unpaid');
    if (data.status !== 'unpaid' && !data.paid_at) data.paid_at = p.paid_at || today();
  }
  noField(data);
  db.update('camp_fee_payment', p.id, data, req.user);
  if (data.status === 'paid') notify.push({ memberIds: [p.member_id], title: '集训费用已缴清', content: `「${p.item}」费用确认到账，凭证号 ${data.voucher_no || p.voucher_no || '未登记'}。`, msgType: 'camp', bizRef: `fee:${p.id}`, sender: req.user.name });
  return ok(res, { id: p.id, status: data.status || p.status, changed: Object.keys(data) });
}));

/** 票据台账导出（16 楼）：默认脱敏学号，plain=1 需 camp:roster 或 member:export */
router.get('/camps/:id/fee-payments/export', auth.authMiddleware, auth.requirePerm('camp:fee'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const plain = String(req.query.plain || '0') === '1';
  if (plain && !auth.roleCan(req.user.role, 'member:export') && !auth.roleCan(req.user.role, 'camp:roster')) throw new ApiError('明文导出需要更高权限', 403, 403);
  const status = req.query.status;
  const rows = db.all(`SELECT p.*, m.name, m.student_no, m.grade FROM camp_fee_payment p JOIN mem_member m ON m.id=p.member_id AND m.is_deleted=0
      WHERE p.camp_id=? AND p.is_deleted=0 ORDER BY m.name, p.item`, [c.id]).filter((x) => !status || x.status === status);
  if (!rows.length) throw new ApiError('没有符合条件的缴费记录', 40289);
  const cols = [
    { label: '序号', get: (x) => x._no }, { label: '姓名', get: (x) => x.name },
    { label: '学号', get: (x) => (plain ? x.student_no : (x.student_no || '').replace(/(\d{4})\d+(\d{2})/, '$1******$2')) },
    { label: '年级', get: (x) => x.grade }, { label: '收费项目', get: (x) => x.item },
    { label: '应收(元)', get: (x) => Number(x.expect_amount || 0) }, { label: '实收(元)', get: (x) => Number(x.paid_amount || 0) },
    { label: '差额(元)', get: (x) => Number(((x.expect_amount || 0) - (x.paid_amount || 0)).toFixed(2)) },
    { label: '状态', get: (x) => dict.dictLabel('camp_fee_status', x.status) },
    { label: '缴费方式', get: (x) => (x.method ? dict.dictLabel('camp_fee_method', x.method) : '') },
    { label: '缴费日期', get: (x) => x.paid_at || '' }, { label: '流水/凭证号', get: (x) => x.voucher_no || '' },
    { label: '发票号', get: (x) => x.invoice_no || '' }, { label: '登记人', get: (x) => x.recorder || '' }, { label: '备注', get: (x) => x.note || '' },
  ];
  audit.log(req.user, 'EXPORT', 'camp', c.id, { after: { rows: rows.length, plain: plain ? 1 : 0 }, summary: `导出集训费用票据台账 ${rows.length} 行` }, req);
  return csv(res, `${c.name.replace(/[\\/:*?"<>|\s]+/g, '_')}_集训费用台账${plain ? '_明文' : ''}.csv`, cols, rows.map((x, i) => ({ ...x, _no: i + 1 })));
}));

/** 欠费催办扫描（幂等，scene=camp_fee，写 sys_remind_log 去重） */
router.post('/camps/:id/fee-reminders/scan', auth.authMiddleware, auth.requirePerm('camp:fee'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const rows = db.all(`SELECT p.*, m.name FROM camp_fee_payment p JOIN mem_member m ON m.id=p.member_id AND m.is_deleted=0
      WHERE p.camp_id=? AND p.status IN ('unpaid','partial') AND p.is_deleted=0`, [c.id]);
  let sent = 0; let dup = 0;
  db.tx(() => rows.forEach((x) => {
    const node = x.status === 'partial' ? 'partial' : 'unpaid';
    const hit = db.get("SELECT id FROM sys_remind_log WHERE scene='camp_fee' AND biz_id=? AND member_id=? AND node=? AND is_deleted=0", [c.id, x.member_id, node]);
    if (hit) { dup += 1; return; }
    const owe = Number(((x.expect_amount || 0) - (x.paid_amount || 0)).toFixed(2));
    notify.push({ memberIds: [x.member_id], title: `集训费用待缴：${c.name}`, content: `「${x.item}」尚欠 ${owe} 元，请于 ${c.end_date || '结营前'} 缴清并回传凭证号；确有困难请联系竞赛部部长说明。`, msgType: 'camp', bizRef: `fee:${x.id}`, sender: req.user.name });
    db.insert('sys_remind_log', { scene: 'camp_fee', biz_id: c.id, member_id: x.member_id, node, sent_at: now(), channel: 'inner' }, req.user);
    db.update('camp_fee_payment', x.id, { remind_count: Number(x.remind_count || 0) + 1, last_remind_at: now() }, req.user);
    sent += 1;
  }));
  const people = [...new Set(rows.map((x) => x.member_id))];
  audit.log(req.user, 'NOTIFY', 'camp', c.id, { after: { sent, duplicated: dup, people: people.length }, summary: `集训欠费催办 ${sent} 人次` }, req);
  return ok(res, { targets: rows.length, people: people.length, pushed: sent, sent, duplicated: dup });
}));

/* ============================ ⑥ 留校申请与材料管理（41 楼原文主张） ============================ */

router.get('/camps/:id/stay-applies', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const where = ['a.camp_id=?', 'a.is_deleted=0']; const params = [c.id];
  if (req.query.status) { where.push('a.status=?'); params.push(req.query.status); }
  if (req.query.memberId) { where.push('a.member_id=?'); params.push(Number(req.query.memberId)); }
  const rows = db.all(`SELECT a.*, m.name, m.student_no, m.grade, m.dept_id FROM camp_stay_apply a JOIN mem_member m ON m.id=a.member_id AND m.is_deleted=0
      WHERE ${where.join(' AND ')} ORDER BY CASE a.status WHEN 'pending' THEN 0 ELSE 1 END, a.start_date, a.id`, params);
  const mine = rows.filter((x) => x.member_id === req.user.memberId);
  return ok(res, {
    camp: c.name, stay_required: Number(c.stay_required || 0), curfew: c.curfew_time,
    total: rows.length, mine: mine.length,
    byStatus: dict.DICTS.stay_apply_status.map((s) => ({ code: s.code, label: s.label, count: rows.filter((x) => x.status === s.code).length })),
    missingConsent: rows.filter((x) => !x.consent_ref).length,
    list: rows.map((x) => ({
      ...x, statusLabel: dict.dictLabel('stay_apply_status', x.status), student_no: undefined,
      guardian_phone: x.guardian_phone ? x.guardian_phone.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2') : null,
      canReview: auth.roleCan(req.user.role, 'camp:ops'),
    })),
  });
}));

/** 提交留校申请：家长知情同意书 + 辅导员联系方式为硬性前置（41 楼） */
router.post('/camps/:id/stay-applies', auth.authMiddleware, auth.requirePerm('camp:signup'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const mid = req.body.member_id || req.user.memberId;
  if (!mid) throw new ApiError('当前账号未绑定会员，无法提交留校申请', 40001);
  const m = memberOf(mid);
  required(req.body, ['start_date', 'end_date', 'guardian_name', 'guardian_phone', 'counselor_name', 'counselor_phone']);
  if (!isDate(req.body.start_date) || !isDate(req.body.end_date)) throw new ApiError('留校起止日期格式应为 YYYY-MM-DD', 40278);
  if (req.body.end_date < req.body.start_date) throw new ApiError('留校结束日期不能早于开始日期', 40278);
  if (c.start_date && c.end_date && (req.body.start_date < c.start_date || req.body.end_date > c.end_date)) throw new ApiError(`留校时间需落在营期 ${c.start_date} ~ ${c.end_date} 之内`, 40278);
  if (!isPhone(req.body.guardian_phone)) throw new ApiError('监护人手机号格式不正确（需 11 位有效号码）', 40276);
  if (!isPhone(req.body.counselor_phone)) throw new ApiError('辅导员手机号格式不正确', 40276);
  if (!req.body.consent_ref && Number(c.stay_required || 0) === 1 && !req.body.force) throw new ApiError('必须上传家长知情同意书（consent_ref，形如 sys_attachment: xxx）后才可申请留校', 40275);
  const dup = db.get('SELECT * FROM camp_stay_apply WHERE camp_id=? AND member_id=? AND start_date=? AND is_deleted=0', [c.id, mid, req.body.start_date]);
  if (dup && dup.status !== 'rejected') throw new ApiError(`该起始日期的留校申请已存在（状态：${dict.dictLabel('stay_apply_status', dup.status)}）`, 40277);
  const id = dup ? (db.update('camp_stay_apply', dup.id, {
    status: 'pending', end_date: req.body.end_date, dorm_no: req.body.dorm_no || null, bed_no: req.body.bed_no || null,
    guardian_name: req.body.guardian_name, guardian_phone: req.body.guardian_phone, guardian_relation: req.body.guardian_relation || null,
    consent_ref: req.body.consent_ref || dup.consent_ref, counselor_name: req.body.counselor_name, counselor_phone: req.body.counselor_phone,
    safety_confirm: req.body.safety_confirm ? 1 : 0, note: req.body.note || null, archive_no: null, reject_reason: null,
  }, req.user), dup.id) : db.insert('camp_stay_apply', {
    camp_id: c.id, member_id: mid, dorm_no: req.body.dorm_no || null, bed_no: req.body.bed_no || null,
    start_date: req.body.start_date, end_date: req.body.end_date,
    guardian_name: req.body.guardian_name, guardian_phone: req.body.guardian_phone, guardian_relation: req.body.guardian_relation || null,
    consent_ref: req.body.consent_ref || null, counselor_name: req.body.counselor_name, counselor_phone: req.body.counselor_phone,
    safety_confirm: req.body.safety_confirm ? 1 : 0, status: 'pending', note: req.body.note || null,
  }, req.user);
  notify.pushToRoles({ roles: ['president', 'coach', 'director'], title: `留校申请待审核：${c.name}`, content: `${m.name} 申请 ${req.body.start_date} ~ ${req.body.end_date} 留校，监护人 ${req.body.guardian_name}（${req.body.guardian_phone}），辅导员 ${req.body.counselor_name}，知情同意书${req.body.consent_ref ? '已上传' : '缺失'}。`, msgType: 'camp', bizRef: `stay:${id}`, sender: req.user.name });
  audit.log(req.user, 'CREATE', 'camp', c.id, { after: { member: m.name, range: `${req.body.start_date}~${req.body.end_date}`, consent: !!req.body.consent_ref }, summary: `提交留校申请：${m.name}` }, req);
  return ok(res, { id, status: 'pending', needConsent: !req.body.consent_ref });
}));

router.patch('/camp-stay-applies/:aid', auth.authMiddleware, wrap((req, res) => {
  const a = one(db.get('SELECT * FROM camp_stay_apply WHERE id=? AND is_deleted=0', [req.params.aid]), '留校申请不存在');
  if (a.member_id !== req.user.memberId && !auth.roleCan(req.user.role, 'camp:ops')) throw new ApiError('只能修改自己的留校申请', 403, 403);
  if (a.status === 'approved' && !auth.roleCan(req.user.role, 'camp:ops')) throw new ApiError('已批准的留校申请需管理员协助变更', 40277);
  const data = {};
  ['dorm_no', 'bed_no', 'start_date', 'end_date', 'guardian_name', 'guardian_phone', 'guardian_relation', 'consent_ref', 'counselor_name', 'counselor_phone', 'safety_confirm', 'note'].forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  if (data.guardian_phone !== undefined && !isPhone(data.guardian_phone)) throw new ApiError('监护人手机号格式不正确', 40276);
  if (data.counselor_phone !== undefined && !isPhone(data.counselor_phone)) throw new ApiError('辅导员手机号格式不正确', 40276);
  if (data.safety_confirm !== undefined) data.safety_confirm = data.safety_confirm ? 1 : 0;
  noField(data);
  db.update('camp_stay_apply', a.id, data, req.user);
  return ok(res, { id: a.id, changed: Object.keys(data) });
}));

/** 管理员审核：通过即生成归档编号并写进集训人员档案备注（41 楼「存档可查询导出」） */
router.post('/camp-stay-applies/:aid/approve', auth.authMiddleware, auth.requirePerm('camp:ops'), wrap((req, res) => {
  const a = one(db.get('SELECT * FROM camp_stay_apply WHERE id=? AND is_deleted=0', [req.params.aid]), '留校申请不存在');
  const c = campOf(a.camp_id);
  const m = memberOf(a.member_id);
  if (a.status === 'approved') throw new ApiError('该申请已批准，如需变更请先驳回', 40277);
  /* 驳回动作支持 op:'reject'（与前端按钮口径一致）与 pass:false 两种写法 */
  const pass = !(req.body.pass === false || req.body.op === 'reject');
  if (!pass && !req.body.reason) throw new ApiError('驳回留校申请必须写明原因', 40277);
  if (pass && !a.consent_ref && !req.body.force) throw new ApiError(`${m.name} 未上传家长知情同意书，不能批准留校（确已线下收取请传 force=1 并在 note 说明）`, 40275);
  if (pass && !a.safety_confirm && !req.body.force) throw new ApiError('学生本人安全承诺未勾选，不能批准留校', 40275);
  const archiveNo = pass ? `LX${String(c.id).padStart(3, '0')}${String(a.id).padStart(4, '0')}` : a.archive_no;
  db.tx(() => {
    db.update('camp_stay_apply', a.id, {
      status: pass ? 'approved' : 'rejected', reviewer: req.user.name, reviewed_at: now(),
      reject_reason: pass ? null : req.body.reason, archive_no: archiveNo, note: req.body.note || a.note,
    }, req.user);
    if (pass) {
      const ex = db.get('SELECT * FROM camp_member_extra WHERE camp_id=? AND member_id=? AND is_deleted=0', [c.id, m.id]);
      if (ex) db.update('camp_member_extra', ex.id, { live_type: 'stay', remark: `${ex.remark || ''}；留校已批（${archiveNo}）`.trim() }, req.user);
      else db.insert('camp_member_extra', { camp_id: c.id, member_id: m.id, live_type: 'stay', join_status: 'confirmed', remark: `留校已批（${archiveNo}）` }, req.user);
      /* 41 楼：登记辅导员联系方式，异常时可直接联系 */
      db.insert('camp_safety_report', {
        camp_id: c.id, member_id: m.id, report_type: 'stay', occur_date: a.start_date, place: a.dorm_no ? `${a.dorm_no} 宿舍` : c.location,
        contact: `${a.counselor_name} ${a.counselor_phone}`, content: `留校 ${a.start_date}~${a.end_date}，监护人 ${a.guardian_name} ${a.guardian_phone}，同意书 ${a.consent_ref || '线下收取'}，归档号 ${archiveNo}`,
        risk_level: 'low', status: 'confirmed', handler: req.user.name, handled_at: now(), handle_note: '留校申请批准，同步入安全台账',
      }, req.user);
    }
  });
  notify.push({ memberIds: [m.id], title: `留校申请${pass ? '已批准' : '未通过'}：${c.name}`, content: pass ? `留校时段 ${a.start_date} ~ ${a.end_date}，归档编号 ${archiveNo}，请遵守归寝时间 ${c.curfew_time || '22:30'}。` : `原因：${req.body.reason}`, msgType: 'camp', bizRef: `stay:${a.id}`, sender: req.user.name });
  audit.log(req.user, 'APPROVE', 'camp', c.id, { after: { stay: a.id, member: m.name, pass, archive_no: archiveNo }, summary: `留校申请 ${m.name} → ${pass ? '批准' : '驳回'}` }, req);
  return ok(res, { id: a.id, status: pass ? 'approved' : 'rejected', archiveNo });
}));

router.get('/camps/:id/stay-applies/export', auth.authMiddleware, auth.requirePerm('camp:ops'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const rows = db.all(`SELECT a.*, m.name, m.student_no, m.grade FROM camp_stay_apply a JOIN mem_member m ON m.id=a.member_id AND m.is_deleted=0
      WHERE a.camp_id=? AND a.is_deleted=0 ORDER BY a.status, a.start_date`, [c.id]);
  if (!rows.length) throw new ApiError('该营期还没有留校申请记录', 40289);
  const plain = String(req.query.plain || '0') === '1';
  const cols = [
    { label: '归档编号', get: (x) => x.archive_no || '' }, { label: '姓名', get: (x) => x.name },
    { label: '学号', get: (x) => (plain ? x.student_no : (x.student_no || '').replace(/(\d{4})\d+(\d{2})/, '$1******$2')) },
    { label: '年级', get: (x) => x.grade }, { label: '留校起', get: (x) => x.start_date }, { label: '留校止', get: (x) => x.end_date },
    { label: '宿舍', get: (x) => `${x.dorm_no || ''}${x.bed_no ? `-${x.bed_no}` : ''}` },
    { label: '监护人', get: (x) => x.guardian_name }, { label: '监护人电话', get: (x) => (plain ? x.guardian_phone : (x.guardian_phone || '').replace(/(\d{3})\d{4}(\d{4})/, '$1****$2')) },
    { label: '辅导员', get: (x) => x.counselor_name }, { label: '辅导员电话', get: (x) => (plain ? x.counselor_phone : (x.counselor_phone || '').replace(/(\d{3})\d{4}(\d{4})/, '$1****$2')) },
    { label: '知情同意书', get: (x) => x.consent_ref || '未上传' }, { label: '安全承诺', get: (x) => (x.safety_confirm ? '已确认' : '未确认') },
    { label: '审核状态', get: (x) => dict.dictLabel('stay_apply_status', x.status) }, { label: '审核人', get: (x) => x.reviewer || '' },
    { label: '审核时间', get: (x) => x.reviewed_at || '' }, { label: '驳回原因', get: (x) => x.reject_reason || '' }, { label: '备注', get: (x) => x.note || '' },
  ];
  audit.log(req.user, 'EXPORT', 'camp', c.id, { after: { rows: rows.length, plain: plain ? 1 : 0 }, summary: `导出留校申请台账 ${rows.length} 行` }, req);
  return csv(res, `${c.name.replace(/[\\/:*?"<>|\s]+/g, '_')}_留校申请台账${plain ? '_明文' : ''}.csv`, cols, rows);
}));

/* ============================ ⑤ 离营/外出登记与归寝闭环（35 楼） ============================ */

router.get('/camps/:id/outings', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const where = ['o.camp_id=?', 'o.is_deleted=0']; const params = [c.id];
  if (req.query.status) { where.push('o.status=?'); params.push(req.query.status); }
  if (req.query.memberId) { where.push('o.member_id=?'); params.push(Number(req.query.memberId)); }
  const rows = db.all(`SELECT o.*, m.name, m.student_no FROM camp_outing o JOIN mem_member m ON m.id=o.member_id AND m.is_deleted=0
      WHERE ${where.join(' AND ')} ORDER BY CASE o.status WHEN 'out' THEN 0 WHEN 'overdue' THEN 1 ELSE 2 END, o.out_at DESC, o.id DESC`, params);
  return ok(res, {
    camp: c.name, curfew: c.curfew_time, total: rows.length,
    byStatus: dict.DICTS.outing_status.map((s) => ({ code: s.code, label: s.label, count: rows.filter((x) => x.status === s.code).length })),
    outNow: rows.filter((x) => x.status === 'out').length, overdue: rows.filter((x) => x.status === 'overdue').length,
    mine: rows.filter((x) => x.member_id === req.user.memberId).length,
    list: rows.map((x) => ({ ...x, typeLabel: dict.dictLabel('outing_type', x.out_type), statusLabel: dict.dictLabel('outing_status', x.status), student_no: undefined, contact: x.contact ? x.contact.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2') : null })),
  });
}));

/** 外出/离营登记：必须写目的地、同行人与联系方式，附安全确认；归寝超时由扫描接口置位 */
router.post('/camps/:id/outings', auth.authMiddleware, auth.requirePerm('camp:signup'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const mid = req.body.member_id || req.user.memberId;
  if (!mid) throw new ApiError('当前账号未绑定会员，无法登记外出', 40001);
  const m = memberOf(mid);
  required(req.body, ['reason']);
  if (!req.body.destination) throw new ApiError('外出必须填写目的地', 40278);
  if (!req.body.contact || !isPhone(req.body.contact)) throw new ApiError('外出必须留可联系的手机号（contact）', 40278);
  dict.validate('outing_type', req.body.out_type || 'errand');
  const outAt = dtOf(req.body.out_at);
  const back = dtOf(req.body.expect_back_at || `${outAt.slice(0, 10)} ${c.curfew_time || '22:30'}`);
  if (back <= outAt) throw new ApiError('预计归寝时间必须晚于外出时间', 40278);
  if (!req.body.safety_confirm) throw new ApiError('请勾选安全确认（本人知晓结伴与紧急联络要求）后再登记外出', 40278);
  const dup = db.get("SELECT id FROM camp_outing WHERE member_id=? AND out_at=? AND is_deleted=0", [mid, outAt]);
  if (dup) throw new ApiError('同一外出时间已登记，请勿重复提交', 40279);
  const open = db.get("SELECT id FROM camp_outing WHERE camp_id=? AND member_id=? AND status IN ('out','overdue') AND is_deleted=0", [c.id, mid]);
  if (open) throw new ApiError(`${m.name} 已有一次外出未销假（记录 #${open.id}），请先归寝登记`, 40279);
  const needApprove = req.body.out_type === 'leave' || req.body.out_type === 'return_home';
  const id = db.insert('camp_outing', {
    camp_id: c.id, member_id: mid, out_type: req.body.out_type || 'errand', out_at: outAt,
    expect_back_at: back, destination: req.body.destination, companion: req.body.companion || null,
    contact: req.body.contact, reason: req.body.reason, safety_confirm: 1, leave_id: req.body.leave_id || null,
    status: needApprove ? 'out' : 'out', approver: needApprove ? null : req.user.name, approved_at: needApprove ? null : now(),
    note: req.body.note || null,
  }, req.user);
  if (needApprove) notify.pushToRoles({ roles: ['president', 'coach', 'director'], title: `离校外出待确认：${c.name}`, content: `${m.name} 登记「${dict.dictLabel('outing_type', req.body.out_type)}」外出：${req.body.destination}，${outAt} 出发，预计 ${back} 归寝，联系方式 ${req.body.contact}。`, msgType: 'camp', bizRef: `outing:${id}`, sender: req.user.name });
  audit.log(req.user, 'CREATE', 'camp', c.id, { after: { member: m.name, out_at: outAt, back, destination: req.body.destination }, summary: `登记外出：${m.name} → ${req.body.destination}` }, req);
  return ok(res, { id, status: 'out', expectBackAt: back, needReview: needApprove ? 1 : 0 });
}));

router.patch('/camp-outings/:oid', auth.authMiddleware, wrap((req, res) => {
  const o = one(db.get('SELECT * FROM camp_outing WHERE id=? AND is_deleted=0', [req.params.oid]), '外出记录不存在');
  if (o.member_id !== req.user.memberId && !auth.roleCan(req.user.role, 'camp:ops')) throw new ApiError('只能修改自己的外出登记', 403, 403);
  const data = {};
  ['out_at', 'expect_back_at', 'destination', 'companion', 'contact', 'reason', 'note', 'out_type'].forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  if (data.contact !== undefined && !isPhone(data.contact)) throw new ApiError('联系方式手机号格式不正确', 40278);
  if (data.out_type) dict.validate('outing_type', data.out_type);
  noField(data);
  db.update('camp_outing', o.id, data, req.user);
  return ok(res, { id: o.id, changed: Object.keys(data) });
}));

/** 归寝销假：超时归来照样记录并计入异常统计（3 楼家校推送场景，只推事实不推情绪） */
router.post('/camp-outings/:oid/back', auth.authMiddleware, wrap((req, res) => {
  const o = one(db.get('SELECT * FROM camp_outing WHERE id=? AND is_deleted=0', [req.params.oid]), '外出记录不存在');
  const c = campOf(o.camp_id);
  const m = memberOf(o.member_id);
  if (o.status === 'returned') throw new ApiError('该外出已销假，无需重复登记', 40279);
  if (o.member_id !== req.user.memberId && !auth.roleCan(req.user.role, 'camp:ops')) throw new ApiError('只能本人或管理员做归寝登记', 403, 403);
  const back = dtOf(req.body.actual_back_at);
  if (back < o.out_at) throw new ApiError('归寝时间不能早于外出时间', 40278);
  const late = back > o.expect_back_at;
  const lateHours = hrsDiff(back, o.expect_back_at);
  db.tx(() => {
    db.update('camp_outing', o.id, { status: 'returned', actual_back_at: back, note: req.body.note || o.note }, req.user);
    if (late) db.insert('camp_safety_report', {
      camp_id: c.id, member_id: m.id, report_type: 'outing', occur_date: back.slice(0, 10), occur_time: timeOf(back),
      place: o.destination, contact: o.contact, content: `${m.name} 外出 ${o.expect_back_at} 应归，实际 ${back} 归寝，超时 ${lateHours} 小时。说明：${req.body.note || '未说明'}`,
      risk_level: lateHours > 2 ? 'mid' : 'low', status: 'confirmed', handler: req.user.name, handled_at: now(), handle_note: '归寝超时自动入安全台账',
    }, req.user);
  });
  if (late) notify.pushToRoles({ roles: ['president', 'coach', 'director'], title: `归寝超时：${c.name}`, content: `${m.name} 应于 ${o.expect_back_at} 归寝，实际 ${back}。已写入安全台账。`, msgType: 'camp', bizRef: `outing:${o.id}`, sender: req.user.name });
  return ok(res, { id: o.id, status: 'returned', late, actualBackAt: back });
}));

/** 逾期扫描（幂等）：过预计归寝时间仍未销假 → overdue + 预警，可挂外部 cron（3/35 楼） */
router.get('/camps/:id/outings/overdue', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const stamp = dtOf();
  /* 未归口径：status='out' 是还没销假，'overdue' 是此前某次扫描已标记过——
     两种都属于「到点没回」，只查 out 会让上一轮标过的记录从清单里消失，预警反而漏人 */
  const rows = db.all(`SELECT o.*, m.name, m.student_no, m.grade FROM camp_outing o JOIN mem_member m ON m.id=o.member_id AND m.is_deleted=0
      WHERE o.camp_id=? AND o.status IN ('out','overdue') AND o.expect_back_at<? AND o.is_deleted=0 ORDER BY o.expect_back_at`, [c.id, stamp]);
  const list = rows.map((x) => ({ id: x.id, member_id: x.member_id, name: x.name, out_at: x.out_at, expect_back_at: x.expect_back_at, destination: x.destination, contact: x.contact, overdueHours: hrsDiff(stamp, x.expect_back_at) }));
  if (req.query.mark === '1' && auth.roleCan(req.user.role, 'camp:ops')) {
    db.tx(() => list.forEach((x) => {
      db.update('camp_outing', x.id, { status: 'overdue' }, req.user);
      const seen = db.get("SELECT id FROM sys_remind_log WHERE scene='camp_outing' AND biz_id=? AND member_id=? AND node='overdue' AND is_deleted=0", [c.id, x.member_id]);
      if (!seen) {
        notify.pushToRoles({ roles: ['president', 'coach', 'director'], title: `外出逾期未归：${c.name}`, content: `${x.name} 应于 ${x.expect_back_at} 归寝，已超时 ${x.overdueHours} 小时，目的地 ${x.destination}，联系方式 ${x.contact}，请立即联系确认。`, msgType: 'camp', bizRef: `outing:${x.id}`, sender: req.user.name });
        db.insert('sys_remind_log', { scene: 'camp_outing', biz_id: c.id, member_id: x.member_id, node: 'overdue', sent_at: now(), channel: 'inner' }, req.user);
      }
    }));
    audit.log(req.user, 'NOTIFY', 'camp', c.id, { after: { overdue: list.length }, summary: `外出逾期预警 ${list.length} 人` }, req);
  }
  return ok(res, { camp: c.name, curfew: c.curfew_time, nowTime: stamp, total: list.length, list, marked: req.query.mark === '1' ? list.length : 0 });
}));

/* ============================ ⑧ 黑名单与报名限制（14 楼） ============================ */

router.get('/camp-blacklist', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const where = ['b.is_deleted=0']; const params = [];
  if (req.query.status) { where.push('b.status=?'); params.push(req.query.status); }
  if (req.query.level) { where.push('b.level=?'); params.push(req.query.level); }
  if (req.query.memberId) { where.push('b.member_id=?'); params.push(Number(req.query.memberId)); }
  const rows = db.all(`SELECT b.*, m.name, m.student_no, m.tier, c.name AS camp_name FROM camp_blacklist b
      JOIN mem_member m ON m.id=b.member_id AND m.is_deleted=0 LEFT JOIN camp_camp c ON c.id=b.camp_id
      WHERE ${where.join(' AND ')} ORDER BY CASE b.status WHEN 'active' THEN 0 ELSE 1 END, CASE b.level WHEN 'block' THEN 0 ELSE 1 END, b.id DESC`, params);
  return ok(res, {
    total: rows.length,
    byLevel: dict.DICTS.blacklist_level.map((l) => ({ code: l.code, label: l.label, count: rows.filter((x) => x.level === l.code && x.status === 'active').length })),
    bySource: dict.DICTS.blacklist_source.map((s) => ({ code: s.code, label: s.label, count: rows.filter((x) => x.source === s.code).length })),
    list: rows.map((x) => ({ ...x, sourceLabel: dict.dictLabel('blacklist_source', x.source), levelLabel: dict.dictLabel('blacklist_level', x.level), statusLabel: dict.dictLabel('blacklist_status', x.status), tierLabel: dict.dictLabel('member_tier', x.tier || ''), student_no: undefined })),
  });
}));

/** 加入限制名单：block 级需 camp:ops（影响报名，权限收紧一档） */
router.post('/camp-blacklist', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  required(req.body, ['member_id', 'reason']);
  const m = memberOf(req.body.member_id);
  const level = req.body.level || 'warn';
  dict.validate('blacklist_level', level);
  dict.validate('blacklist_source', req.body.source || 'absence');
  if (level === 'block' && !auth.roleCan(req.user.role, 'camp:ops')) throw new ApiError('「限制报名」级别需要 camp:ops 权限，请先以 warn 记录', 403, 403);
  const dup = db.get("SELECT id FROM camp_blacklist WHERE member_id=? AND status='active' AND level=? AND is_deleted=0", [m.id, level]);
  if (dup) throw new ApiError(`${m.name} 已有一条生效中的「${dict.dictLabel('blacklist_level', level)}」记录，请先解除再新增`, 40282);
  const id = db.insert('camp_blacklist', {
    member_id: m.id, camp_id: req.body.camp_id || null, source: req.body.source || 'absence', reason: req.body.reason,
    absence_count: req.body.absence_count !== undefined ? Number(req.body.absence_count) : null, level,
    effective_from: req.body.effective_from || today(), effective_to: req.body.effective_to || null,
    status: 'active', operator: req.user.name,
  }, req.user);
  if (level === 'block') notify.push({ memberIds: [m.id], title: '参赛/集训报名受限', content: `原因：${req.body.reason}。如需恢复请联系竞赛部部长（教练/主席可放行）。`, msgType: 'camp', bizRef: `blacklist:${id}`, sender: req.user.name });
  audit.log(req.user, 'CREATE', 'camp', req.body.camp_id || null, { after: { member: m.name, level, reason: req.body.reason }, summary: `加入限制名单：${m.name}（${dict.dictLabel('blacklist_level', level)}）` }, req);
  return ok(res, { id, level, member: m.name });
}));

router.post('/camp-blacklist/:bid/release', auth.authMiddleware, auth.requirePerm('camp:ops'), wrap((req, res) => {
  const b = one(db.get('SELECT * FROM camp_blacklist WHERE id=? AND is_deleted=0', [req.params.bid]), '记录不存在');
  if (b.status === 'released') throw new ApiError('该限制已解除，无需重复操作', 40281);
  /* 解除说明允许 note / release_note 两种写法（表字段就叫 release_note，前端表单也常按字段名提交） */
  const rnote = req.body.note || req.body.release_note;
  if (!rnote) throw new ApiError('缺少必填字段：note', 40001);
  const m = memberOf(b.member_id);
  db.tx(() => {
    db.update('camp_blacklist', b.id, { status: 'released', release_note: rnote, released_by: req.user.name, released_at: now() }, req.user);
    /* 解除 block 时把因此被取消的多校赛报名重新置为待确认 */
    db.all("SELECT g.id FROM ms_registration g JOIN ms_round r ON r.id=g.round_id WHERE g.member_id=? AND g.status='cancelled' AND g.is_deleted=0", [m.id])
      .forEach((g) => db.update('ms_registration', g.id, { status: 'pending', note: `限制解除后恢复待确认（${rnote}）` }, req.user));
  });
  notify.push({ memberIds: [m.id], title: '报名限制已解除', content: `原因说明：${rnote}。你现在可以正常报名集训与多校赛。`, msgType: 'camp', bizRef: `blacklist:${b.id}`, sender: req.user.name });
  audit.log(req.user, 'UPDATE', 'camp', b.camp_id, { after: { blacklist: b.id, member: m.name }, summary: `解除报名限制：${m.name}` }, req);
  return ok(res, { id: b.id, status: 'released' });
}));

/** 报名前置校验：给报名/审批接口和前端提示共用（14 楼：只做提示与拦截，不做自动判定） */
router.get('/camp-blacklist/check', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const mid = Number(req.query.memberId || req.user.memberId || 0);
  if (!mid) throw new ApiError('缺少 memberId', 40001);
  const m = memberOf(mid);
  const rows = db.all(`SELECT * FROM camp_blacklist WHERE member_id=? AND status='active' AND is_deleted=0
      AND (effective_from IS NULL OR effective_from<=?) AND (effective_to IS NULL OR effective_to>=?) ORDER BY id DESC`, [mid, today(), today()]);
  const block = rows.find((x) => x.level === 'block');
  return ok(res, {
    member_id: mid, name: m.name, allowed: !block,
    level: block ? 'block' : (rows.length ? 'warn' : 'none'),
    reason: block ? block.reason : (rows[0] ? rows[0].reason : null),
    records: rows.map((x) => ({ id: x.id, level: x.level, levelLabel: dict.dictLabel('blacklist_level', x.level), source: x.sourceLabel || dict.dictLabel('blacklist_source', x.source), reason: x.reason, effective_from: x.effective_from, effective_to: x.effective_to, operator: x.operator })),
    note: block ? '限制报名：需教练或主席在系统内解除后方可报名' : (rows.length ? '仅提醒，不拦截报名' : '无限制记录'),
  });
}));

/* ============================ ⑩ 教练/导师排班与指导记录（37 楼） ============================ */

router.get('/camps/:id/mentor-slots', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const where = ['s.camp_id=?', 's.is_deleted=0']; const params = [c.id];
  if (req.query.from) { where.push('s.slot_date>=?'); params.push(req.query.from); }
  if (req.query.to) { where.push('s.slot_date<=?'); params.push(req.query.to); }
  if (req.query.staffId) { where.push('s.staff_member_id=?'); params.push(Number(req.query.staffId)); }
  const rows = db.all(`SELECT s.*, m.name AS staff_name FROM camp_mentor_slot s JOIN mem_member m ON m.id=s.staff_member_id AND m.is_deleted=0
      WHERE ${where.join(' AND ')} ORDER BY s.slot_date, s.start_time`, params);
  return ok(res, {
    camp: c.name, total: rows.length,
    list: rows.map((x) => ({ ...x, logs: Number(db.value('SELECT COUNT(*) AS c FROM camp_mentor_log WHERE slot_id=? AND is_deleted=0', [x.id]) || 0), tierLabel: x.target_tier ? dict.dictLabel('member_tier', x.target_tier) : '全体' })),
    byStaff: [...new Set(rows.map((x) => x.staff_name))].map((n) => ({ name: n, slots: rows.filter((x) => x.staff_name === n).length, hours: Number(rows.filter((x) => x.staff_name === n).reduce((a, x) => a + Number(x.hours || 0), 0).toFixed(1)) })),
  });
}));

router.post('/camps/:id/mentor-slots', auth.authMiddleware, auth.requirePerm('camp:update'), wrap((req, res) => {
  const c = campOf(req.params.id);
  required(req.body, ['staff_member_id', 'slot_date']);
  const st = memberOf(req.body.staff_member_id);
  if (!isDate(req.body.slot_date)) throw new ApiError('排班日期格式应为 YYYY-MM-DD', 40283);
  if (c.start_date && c.end_date && (req.body.slot_date < c.start_date || req.body.slot_date > c.end_date)) throw new ApiError('排班日期不在营期范围内', 40283);
  const start = hhmm(req.body.start_time || '14:00'); const end = hhmm(req.body.end_time || '16:00');
  if (toMin(end) <= toMin(start)) throw new ApiError('结束时间必须晚于开始时间', 40283);
  /* 原来第二个占位符没传值，slot_date 绑成了 undefined，查不到任何记录，重叠检测形同虚设 */
  const clash = db.all("SELECT * FROM camp_mentor_slot WHERE camp_id=? AND slot_date=? AND status<>'cancelled' AND is_deleted=0 ORDER BY start_time", [c.id, req.body.slot_date])
    .find((x) => toMin(hhmm(x.start_time)) < toMin(end) && toMin(start) < toMin(hhmm(x.end_time)) && Number(x.staff_member_id) === Number(st.id));
  if (clash) throw new ApiError(`${st.name} 在 ${req.body.slot_date} ${hhmm(clash.start_time)}-${hhmm(clash.end_time)} 已有排班（时段重叠）`, 40283);
  if (req.body.target_tier) dict.validate('member_tier', req.body.target_tier);
  const id = db.insert('camp_mentor_slot', {
    camp_id: c.id, staff_member_id: st.id, slot_date: req.body.slot_date,
    weekday: ['日', '一', '二', '三', '四', '五', '六'][new Date(`${req.body.slot_date}T00:00:00`).getDay()],
    start_time: start, end_time: end, topic: req.body.topic || null, place: req.body.place || c.room || c.location,
    hours: Number(req.body.hours || ((toMin(end) - toMin(start)) / 60).toFixed(1)), target_tier: req.body.target_tier || null,
    status: 'scheduled', note: req.body.note || null,
  }, req.user);
  audit.log(req.user, 'CREATE', 'camp', c.id, { after: { staff: st.name, date: req.body.slot_date, start, end }, summary: `排班：${st.name} ${req.body.slot_date} ${start}-${end}` }, req);
  return ok(res, { id, weekday: ['日', '一', '二', '三', '四', '五', '六'][new Date(`${req.body.slot_date}T00:00:00`).getDay()] });
}));

router.patch('/camp-mentor-slots/:sid', auth.authMiddleware, auth.requirePerm('camp:update'), wrap((req, res) => {
  const s = one(db.get('SELECT * FROM camp_mentor_slot WHERE id=? AND is_deleted=0', [req.params.sid]), '排班不存在');
  const data = {};
  ['topic', 'place', 'start_time', 'end_time', 'hours', 'target_tier', 'note'].forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  if (req.body.status) { data.status = req.body.status; if (req.body.status === 'cancelled') data.note = `${req.body.reason || '取消排班'}`; }
  noField(data);
  db.update('camp_mentor_slot', s.id, data, req.user);
  return ok(res, { id: s.id, changed: Object.keys(data) });
}));

router.get('/camps/:id/mentor-logs', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const where = ['l.camp_id=?', 'l.is_deleted=0']; const params = [c.id];
  if (req.query.memberId) { where.push('l.member_id=?'); params.push(Number(req.query.memberId)); }
  if (req.query.staffId) { where.push('l.staff_member_id=?'); params.push(Number(req.query.staff_member_id || req.query.staffId)); }
  if (req.query.date) { where.push('l.log_date=?'); params.push(req.query.date); }
  const rows = db.all(`SELECT l.*, s.name AS staff_name, m.name AS member_name, t.name AS team_name
      FROM camp_mentor_log l JOIN mem_member s ON s.id=l.staff_member_id AND s.is_deleted=0
      LEFT JOIN mem_member m ON m.id=l.member_id LEFT JOIN team_team t ON t.id=l.team_id
      WHERE ${where.join(' AND ')} ORDER BY l.log_date DESC, l.id DESC`, params);
  return ok(res, {
    camp: c.name, total: rows.length,
    list: rows.map((x) => ({ ...x, modeLabel: dict.dictLabel('mentor_mode', x.mode) })),
    byStaff: [...new Set(rows.map((x) => x.staff_name))].map((n) => ({ name: n, logs: rows.filter((x) => x.staff_name === n).length, minutes: rows.filter((x) => x.staff_name === n).reduce((a, x) => a + Number(x.duration_min || 0), 0) })),
  });
}));

router.post('/camps/:id/mentor-logs', auth.authMiddleware, auth.requirePerm('camp:update'), wrap((req, res) => {
  const c = campOf(req.params.id);
  required(req.body, ['content']);
  /* 前端的主流程是「在某条排班下面补一条指导记录」，导师应能从排班带出；
     原来把 staff_member_id 设成必填，同一条记录要填两遍，还容易和排班里的导师打架 */
  const slot = req.body.slot_id ? one(db.get('SELECT * FROM camp_mentor_slot WHERE id=? AND is_deleted=0', [req.body.slot_id]), '排班不存在') : null;
  if (slot && Number(slot.camp_id) !== Number(c.id)) throw new ApiError('该排班不属于本营期', 40283);
  const staffId = req.body.staff_member_id || (slot && slot.staff_member_id);
  if (!staffId) throw new ApiError('缺少必填字段：staff_member_id（或传 slot_id 由排班带出指导导师）', 40001);
  const st = memberOf(staffId);
  dict.validate('mentor_mode', req.body.mode || 'group');
  if (req.body.mode === 'personal' && !req.body.member_id) throw new ApiError('一对一指导必须指定学员', 40284);
  if (req.body.member_id) memberOf(req.body.member_id);
  if (String(req.body.content).length < 10) throw new ApiError('指导内容过于简略（至少 10 字），无法作为过程记录留档', 40284);
  const id = db.insert('camp_mentor_log', {
    camp_id: c.id, slot_id: req.body.slot_id || null, staff_member_id: st.id,
    member_id: req.body.mode === 'personal' ? req.body.member_id : (req.body.member_id || null),
    team_id: req.body.team_id || null, mode: req.body.mode || 'group',
    log_date: req.body.log_date || today(), topic: req.body.topic || null, content: req.body.content,
    question: req.body.question || null, followup: req.body.followup || null, duration_min: Number(req.body.duration_min || 60),
  }, req.user);
  if (req.body.member_id) notify.push({ memberIds: [req.body.member_id], title: `导师指导记录：${c.name}`, content: `${st.name} 记录了本次指导${req.body.followup ? `，后续请跟进：${req.body.followup}` : ''}。`, msgType: 'camp', bizRef: `mentor:${id}`, sender: req.user.name });
  return ok(res, { id, staff: st.name, mode: req.body.mode || 'group' });
}));

router.delete('/camp-mentor-logs/:lid', auth.authMiddleware, auth.requirePerm('camp:update'), wrap((req, res) => {
  const l = one(db.get('SELECT * FROM camp_mentor_log WHERE id=? AND is_deleted=0', [req.params.lid]), '指导记录不存在');
  db.softDelete('camp_mentor_log', l.id, req.user);
  return ok(res, { id: l.id });
}));

/** 指导覆盖率：谁在整个集训期没被指导过（37 楼提出，答辩时是亮点） */
router.get('/camps/:id/mentor-coverage', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const idx = attendanceIndex(c);
  const r = currentRoster(c, idx);
  const logs = db.all('SELECT member_id, team_id, COUNT(*) AS c, SUM(duration_min) AS mins FROM camp_mentor_log WHERE camp_id=? AND is_deleted=0 GROUP BY member_id, team_id', [c.id]);
  const per = {};
  logs.forEach((x) => { if (x.member_id) per[x.member_id] = (per[x.member_id] || 0) + Number(x.c); });
  const covered = r.ids.filter((id) => per[id]);
  const uncovered = r.ids.filter((id) => !per[id]);
  return ok(res, {
    camp: c.name, roster: r.ids.length, covered: covered.length,
    coverageRate: r.ids.length ? Number(((covered.length / r.ids.length) * 100).toFixed(1)) : null,
    logs: logs.reduce((a, x) => a + Number(x.c), 0),
    totalMinutes: logs.reduce((a, x) => a + Number(x.mins || 0), 0),
    uncovered: db.all(uncovered.length ? `SELECT id,name,grade,tier FROM mem_member WHERE id IN (${uncovered.map(() => '?').join(',')}) AND is_deleted=0 ORDER BY name` : 'SELECT id,name,grade,tier FROM mem_member WHERE 0', uncovered)
      .map((m) => ({ ...m, tierLabel: dict.dictLabel('member_tier', m.tier || '') })),
    top: Object.entries(per).map(([k, v]) => ({ member_id: Number(k), name: db.value('SELECT name FROM mem_member WHERE id=?', [k]), times: v })).sort((a, b) => b.times - a.times).slice(0, 5),
  });
}));

/* ============================ ⑲ 入营测试成绩（分梯队要有依据） ============================ */

router.get('/camps/:id/entry-tests', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const name = req.query.testName || db.value("SELECT DISTINCT test_name FROM camp_entry_test WHERE camp_id=? AND is_deleted=0 ORDER BY id DESC LIMIT 1", [c.id]) || '入营测试';
  const rows = db.all(`SELECT t.*, m.name, m.student_no, m.grade, m.tier FROM camp_entry_test t JOIN mem_member m ON m.id=t.member_id AND m.is_deleted=0
      WHERE t.camp_id=? AND t.test_name=? AND t.is_deleted=0 ORDER BY t.rank_in_camp, t.score DESC`, [c.id, name]);
  const scores = rows.map((x) => Number(x.score || 0)).filter((x) => x > 0);
  return ok(res, {
    camp: c.name, testName: name, total: rows.length,
    avg: scores.length ? Number((scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1)) : null,
    max: scores.length ? Math.max(...scores) : null, min: scores.length ? Math.min(...scores) : null,
    passRate: scores.length ? Number((scores.filter((x) => x >= 60).length / scores.length * 100).toFixed(1)) : null,
    list: rows.map((x) => ({ ...x, sourceLabel: dict.dictLabel('ms_result_source', x.source), tierLabel: dict.dictLabel('member_tier', x.tier || ''), suggestLabel: x.tier_suggest ? dict.dictLabel('member_tier', x.tier_suggest) : null, student_no: undefined })),
  });
}));

/** 批量录入入营测试：自动排名并按分段给梯队建议（34/35 楼：调队依据） */
router.post('/camps/:id/entry-tests', auth.authMiddleware, auth.requirePerm('camp:update'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const rows = Array.isArray(req.body.rows) ? req.body.rows : [req.body];
  const testName = req.body.test_name || '入营测试';
  if (!rows.length) throw new ApiError('测试成绩 rows 不能为空', 40001);
  const cleaned = []; const errors = [];
  rows.forEach((x, i) => {
    if (!x.member_id) { errors.push({ index: i, msg: '缺少 member_id（40001）' }); return; }
    const m = db.get('SELECT id,name FROM mem_member WHERE id=? AND is_deleted=0', [x.member_id]);
    if (!m) { errors.push({ index: i, msg: `会员 ${x.member_id} 不存在（40001）` }); return; }
    const score = Number(x.score);
    if (!Number.isFinite(score) || score < 0 || score > 100) { errors.push({ index: i, msg: `「${m.name}」成绩需在 0-100 之间（40285）` }); return; }
    cleaned.push({ ...x, member_id: m.id, name: m.name, score });
  });
  if (!cleaned.length) throw new ApiError('入营测试录入失败：' + (errors[0] ? errors[0].msg : '无有效数据'), 40285);
  const sorted = cleaned.slice().sort((a, b) => b.score - a.score);
  const created = []; const updated = [];
  db.tx(() => {
    sorted.forEach((x, i) => {
      const suggest = x.score >= 85 ? 'main' : (x.score >= 70 ? 'second' : (x.score >= 55 ? 'backup' : 'rookie'));
      const dup = db.get('SELECT id FROM camp_entry_test WHERE camp_id=? AND member_id=? AND test_name=? AND is_deleted=0', [c.id, x.member_id, testName]);
      const data = {
        camp_id: c.id, member_id: x.member_id, test_name: testName, score: x.score, rank_in_camp: i + 1,
        tier_suggest: x.tier_suggest || suggest, source: x.source || 'manual', tested_at: x.tested_at || today(), note: x.note || null,
      };
      /* created/updated 统一返回 id 数组（与缴费登记、补题生成口径一致），前端录完能直接定位到行 */
      if (dup) { db.update('camp_entry_test', dup.id, data, req.user); updated.push(dup.id); } else created.push(db.insert('camp_entry_test', data, req.user));
    });
  });
  audit.log(req.user, 'CREATE', 'camp', c.id, { after: { created: created.length, updated: updated.length, testName }, summary: `录入入营测试 ${created.length + updated.length} 人（${testName}）` }, req);
  return ok(res, { created, updated, errors, testName, top: sorted.slice(0, 3).map((x) => ({ name: x.name, score: x.score })) });
}));

router.delete('/camp-entry-tests/:eid', auth.authMiddleware, auth.requirePerm('camp:update'), wrap((req, res) => {
  const t = one(db.get('SELECT * FROM camp_entry_test WHERE id=? AND is_deleted=0', [req.params.eid]), '测试记录不存在');
  db.softDelete('camp_entry_test', t.id, req.user);
  db.all('SELECT id FROM camp_entry_test WHERE camp_id=? AND test_name=? AND is_deleted=0 ORDER BY score DESC', [t.camp_id, t.test_name])
    .forEach((x, i) => db.update('camp_entry_test', x.id, { rank_in_camp: i + 1 }, req.user));
  return ok(res, { id: t.id, reranked: true });
}));

/* ============================ ⑳ 组队/分组规则配置（24 楼蛇形分组） ============================ */

router.get('/camps/:id/team-rules', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const rows = db.all('SELECT * FROM camp_team_rule WHERE camp_id=? AND is_deleted=0 ORDER BY version DESC', [c.id]);
  const teams = db.all("SELECT * FROM team_team WHERE camp_id=? AND team_type='camp' AND is_deleted=0 ORDER BY code", [c.id]);
  return ok(res, {
    camp: c.name, total: rows.length,
    list: rows.map((x) => ({
      ...x, modeLabel: dict.dictLabel('team_rule_mode', x.rule_mode), seedLabel: { entry_test: '入营测试成绩', rating: '平台 rating', total_score: '训练总积分' }[x.seed_field] || x.seed_field,
      senior_ratio: db.jsonCol(x, 'senior_ratio', null), teams: teams.length,
    })),
    teams: teams.map((t) => {
      const ms = db.all("SELECT tm.member_id AS id, m.name, m.grade, tm.seat FROM team_member tm JOIN mem_member m ON m.id=tm.member_id AND m.is_deleted=0 WHERE tm.team_id=? AND tm.status='active' ORDER BY tm.seat", [t.id]);
      const sc = ms.map((x) => Number(db.value("SELECT score FROM camp_entry_test WHERE camp_id=? AND member_id=? AND is_deleted=0 ORDER BY id DESC LIMIT 1", [c.id, x.id]) || 0));
      return {
        id: t.id, name: t.name, rule_from: t.rule_from, remark: t.remark,
        captain: (ms.find((x, i) => i === 0) || {}).name || null,
        members: ms.map((x, i) => ({ ...x, seat: i + 1, score: sc[i] })),
        avgScore: sc.length ? Number((sc.reduce((a, b) => a + b, 0) / sc.length).toFixed(1)) : null,
      };
    }),
  });
}));

router.post('/camps/:id/team-rules', auth.authMiddleware, auth.requirePerm('camp:update'), wrap((req, res) => {
  const c = campOf(req.params.id);
  dict.validate('team_rule_mode', req.body.rule_mode || 'snake');
  const size = Number(req.body.team_size || 3);
  if (size < 2 || size > 6) throw new ApiError('每组人数需在 2-6 之间', 40286);
  if (req.body.seed_field && !['entry_test', 'rating', 'total_score'].includes(req.body.seed_field)) throw new ApiError('排序依据只能是 entry_test / rating / total_score', 40286);
  const version = Number(db.value('SELECT COALESCE(MAX(version),0) AS v FROM camp_team_rule WHERE camp_id=? AND is_deleted=0', [c.id]) || 0) + 1;
  db.run('UPDATE camp_team_rule SET active=0 WHERE camp_id=? AND is_deleted=0', [c.id]);
  const id = db.insert('camp_team_rule', {
    camp_id: c.id, rule_mode: req.body.rule_mode || 'snake', team_size: size,
    max_teams: Number(req.body.max_teams || 0), seed_field: req.body.seed_field || 'entry_test',
    allow_cross_grade: req.body.allow_cross_grade === false ? 0 : 1,
    senior_ratio: req.body.senior_ratio ? JSON.stringify(req.body.senior_ratio) : null,
    version, active: 1, note: req.body.note || null,
  }, req.user);
  audit.log(req.user, 'CREATE', 'camp', c.id, { after: { rule: id, mode: req.body.rule_mode || 'snake', size, version }, summary: `配置分组规则 v${version}（${dict.dictLabel('team_rule_mode', req.body.rule_mode || 'snake')}）` }, req);
  return ok(res, { id, version, active: 1, rule_mode: req.body.rule_mode || 'snake', team_size: size, max_teams: Number(req.body.max_teams || 0), seed_field: req.body.seed_field || 'entry_test' });
}));

/** 分组预览：按规则算一遍但完全不落库，教练确认后再 apply */
function computeGroups(c, rule, upto) {
  const idx = attendanceIndex(c);
  const roster = currentRoster(c, idx);
  const ids = upto || roster.ids;
  const scored = ids.map((mid) => {
    const m = db.get('SELECT id,name,grade,tier FROM mem_member WHERE id=? AND is_deleted=0', [mid]) || { id: mid, name: '—', grade: '', tier: '' };
    let score = 0;
    if (rule.seed_field === 'entry_test') score = Number(db.value('SELECT score FROM camp_entry_test WHERE camp_id=? AND member_id=? ORDER BY id DESC LIMIT 1', [c.id, mid]) || 0);
    else if (rule.seed_field === 'rating') score = Number(db.value('SELECT COALESCE(MAX(rating_last),0) AS r FROM ms_account WHERE member_id=? AND is_deleted=0', [mid]) || 0);
    else score = Number(db.value('SELECT COALESCE(total,0) AS p FROM trn_point WHERE member_id=? AND is_deleted=0', [mid]) || 0);
    const year = Number(String(m.grade || '').slice(0, 4));
    return { member_id: mid, name: m.name, grade: m.grade, tier: m.tier, score, senior: year && year <= 2024 ? 1 : 0 };
  }).sort((a, b) => b.score - a.score);
  const size = Number(rule.team_size || 3);
  const teamCount = Number(rule.max_teams || 0) > 0 ? Number(rule.max_teams) : Math.max(1, Math.ceil(scored.length / size));
  const groups = Array.from({ length: teamCount }, () => []);
  if (rule.rule_mode === 'snake') {
    /* 蛇形：1 组拿第 1 名后连续往下，第 teamCount 组拿完后反向排 */
    scored.forEach((p, i) => {
      const round = Math.floor(i / teamCount);
      const pos = i % teamCount;
      groups[round % 2 === 0 ? pos : teamCount - 1 - pos].push(p);
    });
  } else if (rule.rule_mode === 'mix') {
    const seniors = scored.filter((x) => x.senior); const juniors = scored.filter((x) => !x.senior);
    let gi = 0;
    seniors.forEach((p) => { groups[gi % teamCount].push(p); gi += 1; });
    juniors.forEach((p) => { groups[gi % teamCount].push(p); gi += 1; });
  } else if (rule.rule_mode === 'teacher') {
    scored.forEach((p, i) => groups[Math.floor(i / size) % teamCount].push(p));
  } else {
    scored.forEach((p, i) => groups[i % teamCount].push(p));
  }
  return groups.map((g, i) => ({
    index: i + 1, name: `第 ${i + 1} 组`, members: g,
    avgScore: g.length ? Number((g.reduce((a, x) => a + x.score, 0) / g.length).toFixed(1)) : 0,
    seniors: g.filter((x) => x.senior).length,
  }));
}

router.get('/camps/:id/team-rules/preview', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const rule = req.query.ruleId ? one(db.get('SELECT * FROM camp_team_rule WHERE id=? AND camp_id=? AND is_deleted=0', [req.query.ruleId, c.id]), '分组规则不存在')
    : (db.get('SELECT * FROM camp_team_rule WHERE camp_id=? AND active=1 AND is_deleted=0 ORDER BY version DESC', [c.id]) || { rule_mode: 'snake', team_size: 3, seed_field: 'entry_test', max_teams: 0 });
  const groups = computeGroups(c, rule);
  const scores = groups.map((g) => g.avgScore).filter((x) => x > 0);
  return ok(res, {
    camp: c.name, rule: { mode: rule.rule_mode, modeLabel: dict.dictLabel('team_rule_mode', rule.rule_mode || 'snake'), team_size: Number(rule.team_size || 3), seed_field: rule.seed_field || 'entry_test', version: rule.version || 0 },
    people: groups.reduce((a, g) => a + g.members.length, 0), teams: groups.length,
    balance: scores.length > 1 ? Number((Math.max(...scores) - Math.min(...scores)).toFixed(1)) : 0,
    groups: groups.map((g) => ({ ...g, members: g.members.map((m) => ({ ...m, tierLabel: dict.dictLabel('member_tier', m.tier || '') })) })),
  });
}));

/** 按规则生成分组：写入 team_team/team_member（team_type=camp），重复生成需 force */
router.post('/camp-team-rules/:trid/apply', auth.authMiddleware, auth.requirePerm('camp:update'), wrap((req, res) => {
  const rule = one(db.get('SELECT * FROM camp_team_rule WHERE id=? AND is_deleted=0', [req.params.trid]), '分组规则不存在');
  const c = campOf(rule.camp_id);
  const exist = db.all("SELECT id FROM team_team WHERE camp_id=? AND team_type='camp' AND is_deleted=0", [c.id]);
  if (exist.length && !req.body.force) throw new ApiError(`本营已生成 ${exist.length} 个分组，重新生成会解散原组；确认请传 force=1`, 40287);
  const groups = computeGroups(c, rule);
  if (!groups.length || !groups[0].members.length) throw new ApiError('当前名单为空，无法分组', 40265);
  const created = [];
  db.tx(() => {
    exist.forEach((t) => {
      db.all('SELECT id FROM team_member WHERE team_id=? AND is_deleted=0', [t.id]).forEach((x) => db.update('team_member', x.id, { status: 'left', left_at: today() }, req.user));
      db.update('team_team', t.id, { status: 'dissolved', is_deleted: 1 }, req.user);
    });
    groups.forEach((g, i) => {
      const tid = db.insert('team_team', {
        code: db.nextCode('team_team', 'code', 'CG', 4), name: `${c.name.replace(/\s+/g, '')}·${g.name}`, team_type: 'camp',
        contest_type: 'icpc', captain_member_id: g.members[0] ? g.members[0].member_id : null,
        term_code: db.value("SELECT term_code FROM org_term WHERE status='running' LIMIT 1") || null,
        status: 'active', camp_id: c.id, rule_from: rule.id, remark: `${dict.dictLabel('team_rule_mode', rule.rule_mode)}分组 v${rule.version}`,
      }, req.user);
      g.members.forEach((m, k) => db.insert('team_member', {
        team_id: tid, member_id: m.member_id, seat: k + 1, role: k === 0 ? 'captain' : 'member',
        joined_at: today(), status: 'active',
      }, req.user));
      created.push({ team_id: tid, name: g.name, size: g.members.length, avgScore: g.avgScore });
    });
    db.update('camp_team_rule', rule.id, { applied_at: now(), applied_by: req.user.name }, req.user);
  });
  notify.push({ memberIds: groups.flatMap((g) => g.members.map((m) => m.member_id)), title: `分组已公布：${c.name}`, content: `按「${dict.dictLabel('team_rule_mode', rule.rule_mode)}」规则分成 ${created.length} 组，平均成绩极差 ${(Math.max(...created.map((x) => x.avgScore)) - Math.min(...created.map((x) => x.avgScore))).toFixed(1)} 分，可在系统内查看同组成员。`, msgType: 'camp', bizRef: `camp:${c.id}`, sender: req.user.name });
  audit.log(req.user, 'UPDATE', 'camp', c.id, { after: { teams: created.length, rule: rule.id, rebuilt: exist.length }, summary: `按规则生成分组 ${created.length} 组` }, req);
  return ok(res, { rule: rule.id, version: rule.version, mode: rule.rule_mode, rebuilt: exist.length, created, balance: created.length > 1 ? Number((Math.max(...created.map((x) => x.avgScore)) - Math.min(...created.map((x) => x.avgScore))).toFixed(1)) : 0 });
}));

/* ============================ ㉑ 集训每日一报 + 看板（19/13 楼） ============================ */

router.get('/camps/:id/daily-reports', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const rows = db.all('SELECT * FROM camp_daily_report WHERE camp_id=? AND is_deleted=0 ORDER BY report_date DESC', [c.id]);
  return ok(res, {
    camp: c.name, total: rows.length,
    list: rows.map((x) => ({
      ...x,
      attendance: db.jsonCol(x, 'attendance', {}), task_stat: db.jsonCol(x, 'task_stat', {}),
      makeup_stat: db.jsonCol(x, 'makeup_stat', {}), roster_stat: db.jsonCol(x, 'roster_stat', {}), safety: db.jsonCol(x, 'safety', {}),
      statusLabel: x.status === 'published' ? '已发布' : '草稿',
    })),
  });
}));

/** 生成当日日报（自动汇总考勤/交题/补题/名单变动/外出，只算不调用外部服务） */
router.post('/camps/:id/daily-reports/generate', auth.authMiddleware, auth.requirePerm('camp:update'), wrap((req, res) => {
  const c = campOf(req.params.id);
  /* 日期入参统一按 date 取，report_date 作为别名保留：
     原来只认 report_date，传 date 会被静默忽略并按今天生成，前两条断言只是碰巧撞上「晚于结营」才没暴露 */
  const date = req.body.date || req.body.report_date || today();
  if (!isDate(date)) throw new ApiError('日报日期格式应为 YYYY-MM-DD', 40290);
  if (c.start_date && date < c.start_date) throw new ApiError('日报日期早于开营日期', 40290);
  if (c.end_date && date > c.end_date) throw new ApiError('日报日期晚于结营日期', 40290);
  const idx = attendanceIndex(c);
  const r = currentRoster(c, idx);
  if (!r.ids.length) throw new ApiError('当前名单为空，无法生成日报', 40265);
  const slots = slotListOf(c);
  const per = r.list.map((m) => {
    const cells = slots.map((slot) => {
      const st = idx.map.get(`${m.id}|${date}|${slot}`);
      const cov = idx.leaves.some((L) => L.member_id === m.id && L.start_date <= date && L.end_date >= date && (!L.slotList.length || L.slotList.includes(slot)));
      return { slot, status: st || (cov ? 'leave' : null) };
    });
    const done = db.get('SELECT COALESCE(SUM(solved_count),0) AS s, COALESCE(SUM(duration_min),0) AS t FROM trn_checkin WHERE camp_id=? AND member_id=? AND checkin_date=? AND is_deleted=0', [c.id, m.id, date]) || { s: 0, t: 0 };
    return { member_id: m.id, name: m.name, cells, present: cells.filter((x) => x.status === 'present').length, solved: Number(done.s), minutes: Number(done.t) };
  });
  const attendance = {
    expect: r.ids.length * slots.length, present: per.reduce((a, x) => a + x.present, 0),
    late: per.reduce((a, x) => a + x.cells.filter((y) => y.status === 'late').length, 0),
    leave: per.reduce((a, x) => a + x.cells.filter((y) => y.status === 'leave').length, 0),
    absent: per.reduce((a, x) => a + x.cells.filter((y) => !y.status).length, 0),
    people: r.ids.length,
  };
  attendance.rate = attendance.expect ? Number(((attendance.present + attendance.late) / attendance.expect * 100).toFixed(1)) : null;
  const taskStat = {
    checkins: Number(db.value('SELECT COUNT(*) AS c FROM trn_checkin WHERE camp_id=? AND checkin_date=? AND is_deleted=0', [c.id, date]) || 0),
    solved: Number(db.value('SELECT COALESCE(SUM(solved_count),0) AS s FROM trn_checkin WHERE camp_id=? AND checkin_date=? AND is_deleted=0', [c.id, date]) || 0),
    minutes: Number(db.value('SELECT COALESCE(SUM(duration_min),0) AS t FROM trn_checkin WHERE camp_id=? AND checkin_date=? AND is_deleted=0', [c.id, date]) || 0),
    avgSolved: per.length ? Number((per.reduce((a, x) => a + x.solved, 0) / per.length).toFixed(1)) : 0,
  };
  const mk = db.all("SELECT status, COUNT(*) AS c FROM ms_makeup WHERE camp_id=? AND is_deleted=0 GROUP BY status", [c.id]);
  const mkTotal = mk.reduce((a, x) => a + Number(x.c), 0);
  const mkDone = mk.filter((x) => ['solved', 'verified'].includes(x.status)).reduce((a, x) => a + Number(x.c), 0);
  const makeupStat = { total: mkTotal, done: mkDone, rate: mkTotal ? Number((mkDone / mkTotal * 100).toFixed(1)) : null, overdue: Number(db.value("SELECT COUNT(*) AS c FROM ms_makeup WHERE camp_id=? AND status='overdue' AND is_deleted=0", [c.id]) || 0) };
  const rosterStat = {
    count: r.ids.length, source: r.source,
    changes: db.all("SELECT change_type, COUNT(*) AS c FROM camp_roster_change WHERE camp_id=? AND approve_status='approved' AND DATE(created_at)=? AND is_deleted=0", [c.id, date]).map((x) => ({ type: x.change_type, label: dict.dictLabel('roster_change_type', x.change_type), count: Number(x.c) })),
    eliminations: Number(db.value('SELECT COUNT(*) AS c FROM camp_elimination WHERE camp_id=? AND DATE(effective_at)=? AND is_deleted=0', [c.id, date]) || 0),
  };
  const safety = {
    outings: Number(db.value('SELECT COUNT(*) AS c FROM camp_outing WHERE camp_id=? AND DATE(out_at)=? AND is_deleted=0', [c.id, date]) || 0),
    notReturned: Number(db.value("SELECT COUNT(*) AS c FROM camp_outing WHERE camp_id=? AND status IN ('out','overdue') AND is_deleted=0", [c.id]) || 0),
    overdue: Number(db.value("SELECT COUNT(*) AS c FROM camp_outing WHERE camp_id=? AND status='overdue' AND is_deleted=0", [c.id]) || 0),
    stays: Number(db.value("SELECT COUNT(*) AS c FROM camp_stay_apply WHERE camp_id=? AND status='approved' AND ? BETWEEN start_date AND end_date AND is_deleted=0", [c.id, date]) || 0),
    reports: Number(db.value('SELECT COUNT(*) AS c FROM camp_safety_report WHERE camp_id=? AND occur_date=? AND is_deleted=0', [c.id, date]) || 0),
  };
  const dayNo = c.start_date ? Math.floor((Date.parse(date) - Date.parse(c.start_date)) / 864e5) + 1 : null;
  const content = [
    `${c.name} 第 ${dayNo || '—'} 天（${date}，周${['日', '一', '二', '三', '四', '五', '六'][new Date(`${date}T00:00:00`).getDay()]}）`,
    `【考勤】在册 ${attendance.people} 人，应到时段 ${attendance.expect}，实到 ${attendance.present}、迟到 ${attendance.late}、请假 ${attendance.leave}、缺勤 ${attendance.absent}，出勤率 ${attendance.rate === null ? '—' : attendance.rate + '%'}。`,
    `【训练】签到记录 ${taskStat.checkins} 条，完成题目 ${taskStat.solved} 道（在训 ${taskStat.minutes} 分钟），人均过题 ${taskStat.avgSolved}。`,
    `【补题】清单 ${makeupStat.total} 条，已完成 ${makeupStat.done}（${makeupStat.rate === null ? '—' : makeupStat.rate + '%'}），逾期 ${makeupStat.overdue} 条。`,
    `【名单】${dict.dictLabel('roster_lock_stage', r.source === 'locked' ? 'locked' : 'final')}，共 ${rosterStat.count} 人，本日变更 ${rosterStat.changes.reduce((a, x) => a + x.count, 0)} 条，调队 ${rosterStat.eliminations} 条。`,
    `【安全】外出 ${safety.outings} 人次，未归 ${safety.notReturned} 人（逾期 ${safety.overdue}），留校 ${safety.stays} 人，安全报备 ${safety.reports} 条。`,
    req.body.highlight ? `【亮点】${req.body.highlight}` : '',
    req.body.issue ? `【问题】${req.body.issue}` : '',
  ].filter(Boolean).join('\n');
  const exist = db.get('SELECT * FROM camp_daily_report WHERE camp_id=? AND report_date=? AND is_deleted=0', [c.id, date]);
  const data = {
    camp_id: c.id, report_date: date, day_no: dayNo,
    attendance: JSON.stringify(attendance), task_stat: JSON.stringify(taskStat), makeup_stat: JSON.stringify(makeupStat),
    roster_stat: JSON.stringify(rosterStat), safety: JSON.stringify(safety),
    highlight: req.body.highlight || (exist ? exist.highlight : null), issue: req.body.issue || (exist ? exist.issue : null),
    content, status: 'draft', publisher: req.user.name,
  };
  let id;
  db.tx(() => {
    if (exist) {
      /* 同一天的日报重新生成一律要 force：正文之外还带人工填的亮点/问题，静默覆盖会吃掉别人写的内容 */
      if (!req.body.force) throw new ApiError(exist.status === 'published'
        ? '该日日报已发布，重新生成会覆盖，请传 force=1'
        : '该日日报已生成过，重新生成会覆盖已有草稿，请传 force=1', 40288);
      db.update('camp_daily_report', exist.id, data, req.user); id = exist.id;
    } else id = db.insert('camp_daily_report', data, req.user);
  });
  audit.log(req.user, 'CALCULATE', 'camp', c.id, { after: { date, attendanceRate: attendance.rate, makeupRate: makeupStat.rate }, summary: `生成 ${date} 集训日报` }, req);
  return ok(res, { id, date, dayNo, attendance, taskStat, makeupStat, rosterStat, safety, status: 'draft', content });
}));

/** 发布日报：推送全体 + 主席/教练，写推送标记（幂等，重复发布只更新） */
router.post('/camp-daily-reports/:dr/publish', auth.authMiddleware, auth.requirePerm('camp:notice'), wrap((req, res) => {
  const rep = one(db.get('SELECT * FROM camp_daily_report WHERE id=? AND is_deleted=0', [req.params.dr]), '日报不存在');
  const c = campOf(rep.camp_id);
  if (rep.status === 'published' && !req.body.force) throw new ApiError('该日报已发布过（再发一次需 force=1，会重复推送）', 40288);
  const r = currentRoster(c, attendanceIndex(c));
  db.tx(() => {
    db.update('camp_daily_report', rep.id, { status: 'published', publisher: req.user.name, published_at: now(), pushed: 1, push_at: now() }, req.user);
    if (r.ids.length) notify.push({ memberIds: r.ids, title: `集训日报 ${rep.report_date}`, content: rep.content, msgType: 'camp', bizRef: `daily:${rep.id}`, sender: req.user.name });
    notify.pushToRoles({ roles: ['president', 'coach'], title: `集训日报（${c.name} ${rep.report_date}）`, content: rep.content, msgType: 'camp', bizRef: `daily:${rep.id}`, sender: req.user.name });
  });
  audit.log(req.user, 'NOTIFY', 'camp', c.id, { after: { report: rep.id, date: rep.report_date, push: r.ids.length }, summary: `发布 ${rep.report_date} 集训日报` }, req);
  return ok(res, { id: rep.id, status: 'published', pushedTo: r.ids.length + 2 });
}));

/** 集训数据看板（13 楼：平均排名趋势 / 出勤率 / 补题完成率 三块同源出数） */
router.get('/camps/:id/dashboard', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const idx = attendanceIndex(c);
  const r = currentRoster(c, idx);
  const slots = slotListOf(c);
  const dates = [];
  if (c.start_date) for (let d = c.start_date; d <= (today() < c.end_date ? today() : c.end_date) && dates.length < 120; d = dayPlus(d, 1)) dates.push(d);
  const trend = dates.filter((d) => new Date(`${d}T00:00:00`).getDay() !== 0).map((d) => {
    let expect = 0; let got = 0;
    r.ids.forEach((mid) => slots.forEach((slot) => {
      const cov = idx.leaves.some((L) => L.member_id === mid && L.start_date <= d && L.end_date >= d && (!L.slotList.length || L.slotList.includes(slot)));
      if (cov) return;
      expect += 1;
      const st = idx.map.get(`${mid}|${d}|${slot}`);
      if (st === 'present' || st === 'late') got += 1;
    }));
    return {
      date: d, day_no: Math.floor((Date.parse(d) - Date.parse(c.start_date)) / 864e5) + 1,
      expect, present: got, rate: expect ? Number((got / expect * 100).toFixed(1)) : null,
      solved: Number(db.value('SELECT COALESCE(SUM(solved_count),0) AS s FROM trn_checkin WHERE camp_id=? AND checkin_date=? AND is_deleted=0', [c.id, d]) || 0),
      makeupCreated: Number(db.value('SELECT COUNT(*) AS c FROM ms_makeup WHERE camp_id=? AND DATE(created_at)=? AND is_deleted=0', [c.id, d]) || 0),
      makeupClosed: Number(db.value("SELECT COUNT(*) AS c FROM ms_makeup WHERE camp_id=? AND status='verified' AND DATE(verified_at)=? AND is_deleted=0", [c.id, d]) || 0),
      rounds: db.all('SELECT r.id, r.round_no, s.name FROM ms_round r JOIN ms_series s ON s.id=r.series_id WHERE r.camp_id=? AND r.contest_date=? AND r.is_deleted=0', [c.id, d]).length,
    };
  });
  const rounds = db.all(`SELECT r.*, s.name AS series_name FROM ms_round r JOIN ms_series s ON s.id=r.series_id
      WHERE r.camp_id=? AND r.is_deleted=0 ORDER BY r.contest_date`, [c.id]);
  const rankTrend = rounds.map((rd) => {
    const rows = db.all('SELECT rank_camp FROM ms_result WHERE round_id=? AND member_id IS NOT NULL AND rank_camp IS NOT NULL AND is_deleted=0', [rd.id]);
    const mk = db.all('SELECT status FROM ms_makeup WHERE round_id=? AND is_deleted=0', [rd.id]);
    return {
      round_id: rd.id, round_no: rd.round_no, series: rd.series_name, date: rd.contest_date,
      avgRank: rows.length ? Number((rows.reduce((a, x) => a + x.rank_camp, 0) / rows.length).toFixed(1)) : null,
      bestRank: rows.length ? Math.min(...rows.map((x) => x.rank_camp)) : null,
      makeupTotal: mk.length,
      makeupRate: mk.length ? Number((mk.filter((x) => ['solved', 'verified'].includes(x.status)).length / mk.length * 100).toFixed(1)) : null,
    };
  });
  const mkAll = db.all('SELECT status FROM ms_makeup WHERE camp_id=? AND is_deleted=0', [c.id]);
  const fees = db.all("SELECT expect_amount, paid_amount, status FROM camp_fee_payment WHERE camp_id=? AND is_deleted=0", [c.id]);
  return ok(res, {
    camp: { id: c.id, name: c.name, start_date: c.start_date, end_date: c.end_date, roster_status: c.roster_status, threshold: Number(c.absence_threshold || 3), curfew: c.curfew_time },
    roster: { count: r.ids.length, source: r.source, sourceLabel: dict.dictLabel('roster_lock_stage', r.source === 'locked' ? 'locked' : 'final'), quit: r.list.filter((m) => m.join_status === 'quit').length, checkedIn: r.list.filter((m) => m.join_status === 'checked_in').length },
    attendance: (() => {
      const t = r.ids.map((mid) => absenceOf(c, idx, mid));
      const sum = t.reduce((a, x) => ({ expect: a.expect + x.expect, present: a.present + x.present, late: a.late + x.late, leave: a.leave + x.leave, absent: a.absent + x.absent }), { expect: 0, present: 0, late: 0, leave: 0, absent: 0 });
      const alert = r.ids.map((mid, i) => ({ member_id: mid, name: db.value('SELECT name FROM mem_member WHERE id=?', [mid]) || '—', absentDays: t[i].absentDays, rate: t[i].rate })).filter((x) => x.absentDays >= Number(c.absence_threshold || 3));
      return { ...sum, rate: sum.expect ? Number(((sum.present + sum.late) / sum.expect * 100).toFixed(1)) : null, alert: alert.sort((a, b) => b.absentDays - a.absentDays) };
    })(),
    makeup: { total: mkAll.length, done: mkAll.filter((x) => ['solved', 'verified'].includes(x.status)).length, rate: mkAll.length ? Number((mkAll.filter((x) => ['solved', 'verified'].includes(x.status)).length / mkAll.length * 100).toFixed(1)) : null, overdue: mkAll.filter((x) => x.status === 'overdue').length },
    fee: { people: new Set(fees.map((x) => x.member_id)).size, expect: Number(fees.reduce((a, x) => a + (x.status === 'waived' ? 0 : Number(x.expect_amount || 0)), 0).toFixed(2)), paid: Number(fees.reduce((a, x) => a + Number(x.paid_amount || 0), 0).toFixed(2)), owing: fees.filter((x) => ['unpaid', 'partial'].includes(x.status)).length },
    stay: { approved: Number(db.value("SELECT COUNT(*) AS c FROM camp_stay_apply WHERE camp_id=? AND status='approved' AND is_deleted=0", [c.id]) || 0), pending: Number(db.value("SELECT COUNT(*) AS c FROM camp_stay_apply WHERE camp_id=? AND status='pending' AND is_deleted=0", [c.id]) || 0) },
    outing: { out: Number(db.value("SELECT COUNT(*) AS c FROM camp_outing WHERE camp_id=? AND status='out' AND is_deleted=0", [c.id]) || 0), overdue: Number(db.value("SELECT COUNT(*) AS c FROM camp_outing WHERE camp_id=? AND status='overdue' AND is_deleted=0", [c.id]) || 0) },
    mentor: { slots: Number(db.value('SELECT COUNT(*) AS c FROM camp_mentor_slot WHERE camp_id=? AND is_deleted=0', [c.id]) || 0), logs: Number(db.value('SELECT COUNT(*) AS c FROM camp_mentor_log WHERE camp_id=? AND is_deleted=0', [c.id]) || 0), coverage: (() => { const cov = Number(db.value('SELECT COUNT(DISTINCT member_id) AS c FROM camp_mentor_log WHERE camp_id=? AND member_id IS NOT NULL AND is_deleted=0', [c.id]) || 0); return { covered: cov, rate: r.ids.length ? Number((cov / r.ids.length * 100).toFixed(1)) : null }; })() },
    rounds: rankTrend, trend,
    reports: Number(db.value("SELECT COUNT(*) AS c FROM camp_daily_report WHERE camp_id=? AND status='published' AND is_deleted=0", [c.id]) || 0),
  });
}));

/** 治理台首屏（FR-SUM-001/005/007 的落地度自查，答辩第一步） */
router.get('/camps/:id/ops-summary', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const cnt = (sql, p) => Number(db.value(sql, p) || 0);
  const idx = attendanceIndex(c);
  const r = currentRoster(c, idx);
  const lock = r.lock;
  /* 阶段三档统一口径：本营没发生过＝未做；发生过但还有没闭环的待办＝进行中；没有待办＝已完成。
     原来只给第①项带了 stage（还是个字典码），首屏其余 14 项前端没法标进度 */
  const stage = (done, open) => (!done ? '未做' : (open ? '进行中' : '已完成'));
  const lockCnt = cnt('SELECT COUNT(*) AS c FROM camp_roster_lock WHERE camp_id=? AND is_deleted=0', [c.id]);
  const chgCnt = cnt('SELECT COUNT(*) AS c FROM camp_roster_change WHERE camp_id=? AND is_deleted=0', [c.id]);
  const chgPend = cnt("SELECT COUNT(*) AS c FROM camp_roster_change WHERE camp_id=? AND approve_status IN ('pending','half') AND is_deleted=0", [c.id]);
  const alertCnt = r.ids.filter((mid) => absenceOf(c, idx, mid).absentDays >= Number(c.absence_threshold || 3)).length;
  const elimCnt = cnt('SELECT COUNT(*) AS c FROM camp_elimination WHERE camp_id=? AND is_deleted=0', [c.id]);
  /* 入营确认状态没有单独字段：approved 但 confirmed_at 为空即为「尚未确认」 */
  const confPend = cnt("SELECT COUNT(*) AS c FROM camp_signup WHERE camp_id=? AND status='approved' AND confirmed_at IS NULL AND is_deleted=0", [c.id]);
  const autoRel = cnt('SELECT COUNT(*) AS c FROM camp_signup WHERE camp_id=? AND auto_released=1 AND is_deleted=0', [c.id]);
  const planCnt = cnt('SELECT COUNT(*) AS c FROM camp_fee_plan WHERE camp_id=? AND is_deleted=0', [c.id]);
  const payCnt = cnt('SELECT COUNT(*) AS c FROM camp_fee_payment WHERE camp_id=? AND is_deleted=0', [c.id]);
  const payOwe = cnt("SELECT COUNT(*) AS c FROM camp_fee_payment WHERE camp_id=? AND status IN ('unpaid','partial') AND is_deleted=0", [c.id]);
  const stayCnt = cnt('SELECT COUNT(*) AS c FROM camp_stay_apply WHERE camp_id=? AND is_deleted=0', [c.id]);
  const stayPend = cnt("SELECT COUNT(*) AS c FROM camp_stay_apply WHERE camp_id=? AND status='pending' AND is_deleted=0", [c.id]);
  const outCnt = cnt('SELECT COUNT(*) AS c FROM camp_outing WHERE camp_id=? AND is_deleted=0', [c.id]);
  const outOpen = cnt("SELECT COUNT(*) AS c FROM camp_outing WHERE camp_id=? AND status IN ('out','overdue') AND is_deleted=0", [c.id]);
  const blCnt = cnt("SELECT COUNT(*) AS c FROM camp_blacklist b JOIN camp_signup s ON s.member_id=b.member_id WHERE s.camp_id=? AND b.status='active' AND b.is_deleted=0", [c.id]);
  const blBlock = cnt("SELECT COUNT(*) AS c FROM camp_blacklist b JOIN camp_signup s ON s.member_id=b.member_id WHERE s.camp_id=? AND b.status='active' AND b.level='block' AND b.is_deleted=0", [c.id]);
  const slotCnt = cnt('SELECT COUNT(*) AS c FROM camp_mentor_slot WHERE camp_id=? AND is_deleted=0', [c.id]);
  const logCnt = cnt('SELECT COUNT(*) AS c FROM camp_mentor_log WHERE camp_id=? AND is_deleted=0', [c.id]);
  const unguided = cnt("SELECT COUNT(*) AS c FROM camp_signup s WHERE s.camp_id=? AND s.status='approved' AND s.is_deleted=0 AND NOT EXISTS (SELECT 1 FROM camp_mentor_log l WHERE l.camp_id=? AND l.member_id=s.member_id AND l.is_deleted=0)", [c.id, c.id]);
  const testCnt = cnt('SELECT COUNT(*) AS c FROM camp_entry_test WHERE camp_id=? AND is_deleted=0', [c.id]);
  const ruleCnt = cnt('SELECT COUNT(*) AS c FROM camp_team_rule WHERE camp_id=? AND is_deleted=0', [c.id]);
  const teamCnt = cnt("SELECT COUNT(*) AS c FROM team_team WHERE camp_id=? AND team_type='camp' AND is_deleted=0", [c.id]);
  const repCnt = cnt('SELECT COUNT(*) AS c FROM camp_daily_report WHERE camp_id=? AND is_deleted=0', [c.id]);
  const repPub = cnt("SELECT COUNT(*) AS c FROM camp_daily_report WHERE camp_id=? AND status='published' AND is_deleted=0", [c.id]);
  const msRoundCnt = cnt('SELECT COUNT(*) AS c FROM ms_round WHERE camp_id=? AND is_deleted=0', [c.id]);
  const msOpenCnt = cnt("SELECT COUNT(*) AS c FROM ms_round WHERE camp_id=? AND status<>'archived' AND is_deleted=0", [c.id]);
  const msResCnt = cnt('SELECT COUNT(*) AS c FROM ms_result x JOIN ms_round d ON d.id=x.round_id WHERE d.camp_id=? AND x.is_deleted=0', [c.id]);
  const mkCnt = cnt('SELECT COUNT(*) AS c FROM ms_makeup WHERE camp_id=? AND is_deleted=0', [c.id]);
  const mkOpenCnt = cnt("SELECT COUNT(*) AS c FROM ms_makeup WHERE camp_id=? AND status<>'verified' AND is_deleted=0", [c.id]);
  const mkVerCnt = cnt("SELECT COUNT(*) AS c FROM ms_makeup WHERE camp_id=? AND status='verified' AND is_deleted=0", [c.id]);
  return ok(res, {
    camp: { id: c.id, name: c.name, typeLabel: dict.dictLabel('camp_type', c.camp_type), status: c.status, roster_status: c.roster_status, public_days: Number(c.roster_public_days || 3), threshold: Number(c.absence_threshold || 3), curfew: c.curfew_time, stay_required: Number(c.stay_required || 0) },
    items: [
      { no: '①', name: '名单公示与锁定', count: lockCnt, stage: stage(lockCnt > 0, !lock), stageCode: c.roster_status, ok: !!lock, note: lock ? `第 ${lock.lock_no} 轮已锁定（${lock.member_count} 人）` : '尚未锁定' },
      { no: '②', name: '锁定后变更审批', count: chgCnt, stage: stage(chgCnt > 0, chgPend > 0), ok: true, note: `待签 ${chgPend} 单` },
      { no: '③', name: '缺勤预警', count: alertCnt, stage: stage(r.ids.length > 0, alertCnt > 0), ok: true, note: `阈值 ${c.absence_threshold || 3} 天，达线 ${alertCnt} 人` },
      { no: '④', name: '淘汰与候补补录', count: elimCnt, stage: stage(elimCnt > 0, chgPend > 0), ok: true, note: elimCnt ? `累计调整 ${elimCnt} 次` : '尚无调整' },
      { no: '⑤', name: '入营确认逾期释放', count: autoRel, stage: stage(autoRel > 0, confPend > 0), ok: true, note: `仍有 ${confPend} 人未确认` },
      { no: '⑥', name: '费用标准与台账', count: planCnt, stage: stage(planCnt > 0, payOwe > 0), ok: planCnt > 0, note: `缴费记录 ${payCnt} 条，欠费 ${payOwe} 条` },
      { no: '⑦', name: '留校申请', count: stayCnt, stage: stage(stayCnt > 0, stayPend > 0), ok: true, note: `待审 ${stayPend} 份` },
      { no: '⑧', name: '外出与归寝', count: outCnt, stage: stage(outCnt > 0, outOpen > 0), ok: true, note: `未归 ${outOpen} 人` },
      { no: '⑨', name: '报名限制名单', count: blCnt, stage: stage(blCnt > 0, blBlock > 0), ok: true, note: blBlock ? `其中限制报名 ${blBlock} 人` : '无 block 级' },
      { no: '⑩', name: '导师排班与指导记录', count: logCnt, stage: stage(slotCnt > 0 || logCnt > 0, unguided > 0), ok: true, note: `排班 ${slotCnt} 段，未被指导 ${unguided} 人` },
      { no: '⑪', name: '入营测试', count: testCnt, stage: stage(testCnt > 0, false), ok: testCnt > 0, note: testCnt ? '成绩与梯队建议已入库' : '尚未录入' },
      { no: '⑫', name: '分组规则与结果', count: teamCnt, stage: stage(ruleCnt > 0 || teamCnt > 0, ruleCnt > 0 && teamCnt === 0), ok: true, note: `规则 ${ruleCnt} 版，分组 ${teamCnt} 组` },
      { no: '⑬', name: '每日一报', count: repCnt, stage: stage(repCnt > 0, repCnt > repPub), ok: repPub > 0, note: `已发布 ${repPub} 份` },
      { no: '⑭', name: '多校联赛（本营）', count: msRoundCnt, stage: stage(msRoundCnt > 0, msOpenCnt > 0), ok: true, note: `成绩 ${msResCnt} 条，未归档 ${msOpenCnt} 场` },
      { no: '⑮', name: '补题闭环（本营）', count: mkCnt, stage: stage(mkCnt > 0, mkOpenCnt > 0), ok: mkCnt > 0 && mkOpenCnt === 0, note: `已核验 ${mkVerCnt} 条，未闭环 ${mkOpenCnt} 条` },
    ],
  });
}));

module.exports = router;
