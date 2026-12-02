/**
 * 多校联赛与补题闭环（来源：学习通《UML与软件工程建模》主题讨论 7「7、暑假集训管理」51 条回复）
 *
 * 老师给的 FR-SUM-003「多校训练管理」与 FR-SUM-006「多校赛成绩管理」被 43/25/37/18 楼
 * 明确要求划界：本模块只管赛前（系列/场次/赛程/报名/账号）与赛后（成绩/明细/分析/补题/复盘），
 * 以「比赛完成」为分界；每日训练与考勤仍归 camp 域，不在此重复建表。
 *
 * 按讨论共识落地的关键取舍：
 *   ① 自动抓榜一律不做（50/48/37/33/25/19/12/1 楼）→ 成绩走「人工录入 + 榜单 CSV 导入」双模式，
 *      导入行强制标 source=import 并留批次，可回滚；
 *   ② 补题清单由赛后未过题自动生成（18 楼：这是最费人工的环节，系统价值很高）；
 *   ③ 报名必须来自已锁定名单（35 楼），逾期未确认可自动释放并递补（24 楼）；
 *   ④ OJ 账号先绑定再报名（19 楼），成绩导入靠 handle 对齐会员；
 *   ⑤ 有黑名单记录者报名拦截（14 楼），只提示不静默拒绝。
 *
 * 明确不做（写进 README 第 9 节）：跨平台自动抓榜、跨校同题对比排行、GIF/直播、自动组队算法。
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
/**
 * 日期必须既是 YYYY-MM-DD 形态、又是真实存在的日历日。
 * 只查正则会放过 2026-13-45 这种「数字合法、日期非法」的值，
 * 这类值一旦落库，后续排序、逾期扫描与 dayPlus 计算全部失真。
 */
function validDate(s) {
  const str = String(s === undefined || s === null ? '' : s).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
  const d = new Date(`${str}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === str;
}
/** 校验入参日期，非法统一抛 40246（日期类业务码） */
function dateField(value, label) {
  if (value === undefined || value === null || value === '') return;
  if (!validDate(value)) throw new ApiError(`${label}应为真实存在的日期（YYYY-MM-DD），当前收到「${value}」`, 40246);
}
const seriesOf = (id) => one(db.get('SELECT * FROM ms_series WHERE id=? AND is_deleted=0', [id]), '联赛系列不存在');
const roundOf = (id) => one(db.get('SELECT * FROM ms_round WHERE id=? AND is_deleted=0', [id]), '场次不存在');
const noField = (data) => { if (!Object.keys(data).length) throw new ApiError('没有需要更新的字段', 40001); };
const memberOf = (id) => one(db.get('SELECT id,name,student_no,grade,member_status,tier FROM mem_member WHERE id=? AND is_deleted=0', [id]), '会员不存在');
const platformOf = (r) => r.platform || db.value('SELECT platform FROM ms_series WHERE id=?', [r.series_id]) || 'hdu';

/**
 * 营期名单：已锁定则取锁定快照（35 楼「公示 3 天后锁定名单」），
 * 否则退回报名通过名单。返回 { source, ids, count }。
 */
function rosterOf(campId) {
  if (!campId) return { source: 'none', ids: [], count: 0 };
  const lock = db.get("SELECT * FROM camp_roster_lock WHERE camp_id=? AND stage='locked' AND is_deleted=0 ORDER BY lock_no DESC LIMIT 1", [campId]);
  if (lock) {
    const ids = db.jsonCol(lock, 'member_ids', []).map((x) => (x && x.id ? x.id : x)).filter(Boolean);
    return { source: 'locked', ids, count: ids.length, lock };
  }
  const ids = db.all("SELECT member_id FROM camp_signup WHERE camp_id=? AND status='approved' AND is_deleted=0", [campId]).map((x) => x.member_id);
  return { source: 'signup', ids, count: ids.length, lock: null };
}

/** 黑名单拦截：level=block 且在生效期内 → 抛业务码；warn 只返回提示；opts.soft 时不抛错、交由调用方汇总跳过 */
function blacklistGuard(memberId, scene, opts) {
  const hit = db.get(`SELECT * FROM camp_blacklist WHERE member_id=? AND status='active' AND is_deleted=0
      AND (effective_from IS NULL OR effective_from<=?) AND (effective_to IS NULL OR effective_to>=?)
      ORDER BY CASE level WHEN 'block' THEN 0 ELSE 1 END, id DESC`, [memberId, today(), today()]);
  if (!hit) return null;
  if (hit.level === 'block' && !(opts && opts.soft)) {
    throw new ApiError(`该会员在限制名单中（${dict.dictLabel('blacklist_source', hit.source)}：${hit.reason}），${scene || '报名'}需主席/教练人工放行`, 40262, 403);
  }
  return { level: hit.level, reason: hit.reason };
}

/** 会员在某平台的 handle（优先主账号，其次最近绑定） */
function handleOf(memberId, platform) {
  const a = db.get('SELECT * FROM ms_account WHERE member_id=? AND platform=? AND is_deleted=0 ORDER BY is_primary DESC, id DESC', [memberId, platform]);
  return a ? a.handle : null;
}

/** 按 handle 或姓名反查会员（导入成绩用），返回 { member, by, reason } */
function matchMember(handle, name, platform) {
  if (handle) {
    const a = db.get('SELECT a.*, m.name, m.member_status FROM ms_account a JOIN mem_member m ON m.id=a.member_id AND m.is_deleted=0 WHERE a.platform=? AND a.handle=?', [platform, handle]);
    if (a) return { member: { id: a.member_id, name: a.name }, by: 'handle' };
  }
  if (name) {
    const rows = db.all('SELECT id,name FROM mem_member WHERE name=? AND is_deleted=0', [name]);
    if (rows.length === 1) return { member: rows[0], by: 'name' };
    if (rows.length > 1) return { member: null, reason: `姓名「${name}」重名 ${rows.length} 人，请绑定 OJ 账号后重试` };
  }
  if (handle) return { member: null, reason: `账号「${handle}」未绑定任何会员` };
  return { member: null, reason: '缺少账号与姓名，无法定位会员' };
}

/* ================================================== ① 联赛系列 */

router.get('/ms/series', auth.authMiddleware, auth.requirePerm('ms:read'), wrap((req, res) => {
  const where = ['s.is_deleted=0']; const params = [];
  if (req.query.campId) { where.push('s.camp_id=?'); params.push(Number(req.query.campId)); }
  if (req.query.status) { where.push('s.status=?'); params.push(req.query.status); }
  if (req.query.platform) { where.push('s.platform=?'); params.push(req.query.platform); }
  if (req.query.keyword) { where.push('(s.name LIKE ? OR s.short_name LIKE ? OR s.host_school LIKE ?)'); params.push(`%${req.query.keyword}%`, `%${req.query.keyword}%`, `%${req.query.keyword}%`); }
  const rows = db.all(`SELECT s.*, c.name AS camp_name, m.name AS leader_name FROM ms_series s
      LEFT JOIN camp_camp c ON c.id=s.camp_id LEFT JOIN mem_member m ON m.id=s.leader_member_id
      WHERE ${where.join(' AND ')} ORDER BY s.year DESC, s.id DESC`, params);
  return ok(res, {
    total: rows.length,
    list: rows.map((s) => ({
      ...s,
      statusLabel: dict.dictLabel('ms_series_status', s.status),
      platformLabel: dict.dictLabel('ms_platform', s.platform),
      rounds: Number(db.value('SELECT COUNT(*) AS c FROM ms_round WHERE series_id=? AND is_deleted=0', [s.id]) || 0),
      played: Number(db.value("SELECT COUNT(*) AS c FROM ms_round WHERE series_id=? AND status IN ('finished','imported','archived') AND is_deleted=0", [s.id]) || 0),
      resultCount: Number(db.value('SELECT COUNT(*) AS c FROM ms_result r JOIN ms_round d ON d.id=r.round_id WHERE d.series_id=? AND r.is_deleted=0', [s.id]) || 0),
    })),
  });
}));

/** 新建系列：同名同年直接拒（唯一索引兜底，先给友好码） */
router.post('/ms/series', auth.authMiddleware, auth.requirePerm('ms:manage'), wrap((req, res) => {
  required(req.body, ['name']);
  if (req.body.platform) dict.validate('ms_platform', req.body.platform);
  if (req.body.status) dict.validate('ms_series_status', req.body.status);
  if (req.body.camp_id) one(db.get('SELECT id FROM camp_camp WHERE id=? AND is_deleted=0', [req.body.camp_id]), '营期不存在');
  const dup = db.get('SELECT id FROM ms_series WHERE name=? AND IFNULL(year,0)=? AND is_deleted=0', [req.body.name, Number(req.body.year || 0)]);
  if (dup) throw new ApiError('同名同年的联赛系列已存在', 40233);
  const id = db.insert('ms_series', {
    camp_id: req.body.camp_id || null, name: req.body.name, short_name: req.body.short_name || null,
    host_school: req.body.host_school || null, platform: req.body.platform || 'hdu',
    season: req.body.season || 'summer', year: req.body.year ? Number(req.body.year) : new Date().getFullYear(),
    website: req.body.website || null, leader_member_id: req.body.leader_member_id || null,
    status: req.body.status || 'preparing', note: req.body.note || null,
  }, req.user);
  audit.log(req.user, 'CREATE', 'ms', id, { after: { name: req.body.name }, summary: `新建联赛系列「${req.body.name}」` }, req);
  return ok(res, { id });
}));

router.patch('/ms/series/:sid', auth.authMiddleware, auth.requirePerm('ms:manage'), wrap((req, res) => {
  const s = seriesOf(req.params.sid);
  const data = {};
  ['camp_id', 'name', 'short_name', 'host_school', 'platform', 'season', 'year', 'website', 'leader_member_id', 'status', 'note'].forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  if (data.status) dict.validate('ms_series_status', data.status);
  if (data.platform) dict.validate('ms_platform', data.platform);
  noField(data);
  if (s.status === 'archived' && !req.body.force) throw new ApiError('已归档的系列不可编辑，请传 force=1', 40259);
  db.update('ms_series', s.id, data, req.user);
  return ok(res, { id: s.id, changed: Object.keys(data) });
}));

/** 删除系列：有场次或成绩必须先处理（历史成绩不能凭空消失） */
router.delete('/ms/series/:sid', auth.authMiddleware, auth.requirePerm('ms:manage'), wrap((req, res) => {
  const s = seriesOf(req.params.sid);
  const rounds = Number(db.value('SELECT COUNT(*) AS c FROM ms_round WHERE series_id=? AND is_deleted=0', [s.id]) || 0);
  const results = Number(db.value('SELECT COUNT(*) AS c FROM ms_result r JOIN ms_round d ON d.id=r.round_id WHERE d.series_id=? AND r.is_deleted=0', [s.id]) || 0);
  if ((rounds || results) && !req.body.force) throw new ApiError(`该系列下有 ${rounds} 个场次、${results} 条成绩记录，删除会连带失效；确需删除请传 force=1`, 40234);
  db.tx(() => {
    db.softDelete('ms_series', s.id, req.user);
    db.all('SELECT id FROM ms_round WHERE series_id=? AND is_deleted=0', [s.id]).forEach((r) => db.softDelete('ms_round', r.id, req.user));
  });
  audit.log(req.user, 'DELETE', 'ms', s.id, { after: { rounds, results }, summary: `删除联赛系列「${s.name}」` }, req);
  return ok(res, { id: s.id, rounds, results });
}));

router.get('/ms/series/:sid/detail', auth.authMiddleware, auth.requirePerm('ms:read'), wrap((req, res) => {
  const s = seriesOf(req.params.sid);
  const rounds = db.all('SELECT * FROM ms_round WHERE series_id=? AND is_deleted=0 ORDER BY contest_date, round_no', [s.id]);
  const campIds = [s.camp_id, ...rounds.map((r) => r.camp_id)].filter(Boolean);
  const roster = campIds.length ? rosterOf(campIds[0]) : { source: 'none', ids: [], count: 0 };
  const withResult = rounds.filter((r) => Number(db.value('SELECT COUNT(*) AS c FROM ms_result WHERE round_id=? AND is_deleted=0', [r.id]) || 0) > 0);
  return ok(res, {
    series: { ...s, statusLabel: dict.dictLabel('ms_series_status', s.status), platformLabel: dict.dictLabel('ms_platform', s.platform) },
    rounds: rounds.map((r) => ({
      ...r, id: r.id, statusLabel: dict.dictLabel('ms_round_status', r.status),
      registered: Number(db.value("SELECT COUNT(*) AS c FROM ms_registration WHERE round_id=? AND is_deleted=0 AND status<>'cancelled'", [r.id]) || 0),
      results: Number(db.value('SELECT COUNT(*) AS c FROM ms_result WHERE round_id=? AND is_deleted=0', [r.id]) || 0),
      makeups: Number(db.value("SELECT COUNT(*) AS c FROM ms_makeup WHERE round_id=? AND is_deleted=0", [r.id]) || 0),
      daysLeft: r.contest_date ? Math.ceil((Date.parse(r.contest_date) - Date.parse(today())) / 864e5) : null,
    })),
    stats: {
      roundTotal: rounds.length,
      played: rounds.filter((r) => ['finished', 'imported', 'archived'].includes(r.status)).length,
      pendingResult: rounds.filter((r) => r.status === 'finished' && !withResult.find((x) => x.id === r.id)).length,
      avgCampRank: withResult.length ? Number((withResult.reduce((a, r) => a + Number(db.value('SELECT AVG(rank_camp) AS v FROM ms_result WHERE round_id=? AND rank_camp IS NOT NULL AND is_deleted=0', [r.id]) || 0), 0) / withResult.length).toFixed(1)) : null,
      rosterSource: roster.source, rosterCount: roster.count,
    },
  });
}));

/* ============================================ ② 场次与赛程日历（含冲突校验） */

router.get('/ms/series/:sid/rounds', auth.authMiddleware, auth.requirePerm('ms:read'), wrap((req, res) => {
  const s = seriesOf(req.params.sid);
  const rows = db.all('SELECT * FROM ms_round WHERE series_id=? AND is_deleted=0 ORDER BY contest_date, round_no', [s.id]);
  return ok(res, {
    total: rows.length,
    list: rows.map((r) => ({
      ...r, statusLabel: dict.dictLabel('ms_round_status', r.status),
      platformLabel: dict.dictLabel('ms_platform', r.platform || s.platform),
      registered: Number(db.value("SELECT COUNT(*) AS c FROM ms_registration WHERE round_id=? AND is_deleted=0 AND status<>'cancelled'", [r.id]) || 0),
      results: Number(db.value('SELECT COUNT(*) AS c FROM ms_result WHERE round_id=? AND is_deleted=0', [r.id]) || 0),
    })),
  });
}));

/** 同一时段占用检测：本营/本平台日期相同且时间区间相交即判冲突（43/18 楼） */
function findConflict(round, { campId, platform }) {
  const others = db.all(`SELECT * FROM ms_round WHERE id<>? AND is_deleted=0 AND contest_date=? AND status<>'archived'
      AND (camp_id=? OR series_id IN (SELECT id FROM ms_series WHERE camp_id=?))`,
  [round.id || 0, round.contest_date, campId || -1, campId || -1]);
  const at = (t) => (t ? String(t).slice(0, 5) : '09:00');
  const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const aStart = toMin(at(round.start_time)); const aEnd = aStart + Math.max(60, Number(round.duration_min || 300));
  return others.filter((o) => {
    const oStart = toMin(at(o.start_time)); const oEnd = oStart + Math.max(60, Number(o.duration_min || 300));
    return aStart < oEnd && oStart < aEnd;
  }).map((o) => ({
    id: o.id, round_no: o.round_no, series_id: o.series_id,
    series_name: db.value('SELECT name FROM ms_series WHERE id=?', [o.series_id]),
    start_time: at(o.start_time), end_time: `${String(Math.floor(oEnd0(o) / 60)).padStart(2, '0')}:${String(oEnd0(o) % 60).padStart(2, '0')}`,
    platform: o.platform || db.value('SELECT platform FROM ms_series WHERE id=?', [o.series_id]),
  }));
}
function oEnd0(o) { const s = (o.start_time ? String(o.start_time).slice(0, 5) : '09:00'); return Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5)) + Math.max(60, Number(o.duration_min || 300)); }

router.post('/ms/series/:sid/rounds', auth.authMiddleware, auth.requirePerm('ms:manage'), wrap((req, res) => {
  const s = seriesOf(req.params.sid);
  required(req.body, ['contest_date']);
  dateField(req.body.contest_date, '开赛日期');
  dateField(req.body.reg_deadline, '报名截止日期');
  const roundNo = Number(req.body.round_no || 0) || (Number(db.value('SELECT COALESCE(MAX(round_no),0) AS m FROM ms_round WHERE series_id=? AND is_deleted=0', [s.id]) || 0) + 1);
  if (db.get('SELECT id FROM ms_round WHERE series_id=? AND round_no=? AND is_deleted=0', [s.id, roundNo])) throw new ApiError(`该系列第 ${roundNo} 场已存在，请改场次编号`, 40234);
  if (req.body.platform) dict.validate('ms_platform', req.body.platform);
  if (req.body.reg_deadline && req.body.reg_deadline > req.body.contest_date) throw new ApiError('报名截止不能晚于开赛日期', 40237);
  const probe = { id: 0, contest_date: req.body.contest_date, start_time: req.body.start_time, duration_min: req.body.duration_min };
  const conflicts = findConflict(probe, { campId: req.body.camp_id || s.camp_id });
  if (conflicts.length && !req.body.accept_conflict) {
    throw Object.assign(new ApiError(`赛程冲突：${req.body.contest_date} 已与「${conflicts[0].series_name} 第 ${conflicts[0].round_no} 场」时段重叠，确认无误请传 accept_conflict=1`, 40235), { detail: conflicts });
  }
  const id = db.insert('ms_round', {
    series_id: s.id, camp_id: req.body.camp_id || s.camp_id || null, round_no: roundNo,
    name: req.body.name || `第 ${roundNo} 场`, platform: req.body.platform || s.platform,
    contest_url: req.body.contest_url || null, contest_date: req.body.contest_date,
    start_time: req.body.start_time || '09:00', duration_min: Number(req.body.duration_min || 300),
    reg_deadline: req.body.reg_deadline || dayPlus(req.body.contest_date, -1),
    problem_count: Number(req.body.problem_count || 0), status: 'unopened',
    need_account: req.body.need_account === undefined ? 1 : (req.body.need_account ? 1 : 0),
    note: req.body.note || null,
  }, req.user);
  audit.log(req.user, 'CREATE', 'ms', id, { after: { series_id: s.id, round_no: roundNo, contest_date: req.body.contest_date, conflicts: conflicts.length }, summary: `新增场次 第${roundNo}场 ${req.body.contest_date}` }, req);
  return ok(res, { id, round_no: roundNo, conflicts, warning: conflicts.length ? '已登记赛程冲突' : null });
}));

router.get('/ms/rounds/:rid', auth.authMiddleware, auth.requirePerm('ms:read'), wrap((req, res) => {
  const r = roundOf(req.params.rid);
  const s = seriesOf(r.series_id);
  return ok(res, {
    round: { ...r, statusLabel: dict.dictLabel('ms_round_status', r.status), platformLabel: dict.dictLabel('ms_platform', platformOf(r)) },
    series: { id: s.id, name: s.name, camp_id: s.camp_id, host_school: s.host_school },
    counts: {
      registered: Number(db.value("SELECT COUNT(*) AS c FROM ms_registration WHERE round_id=? AND is_deleted=0 AND status<>'cancelled'", [r.id]) || 0),
      unconfirmed: Number(db.value("SELECT COUNT(*) AS c FROM ms_registration WHERE round_id=? AND status='pending' AND is_deleted=0", [r.id]) || 0),
      results: Number(db.value('SELECT COUNT(*) AS c FROM ms_result WHERE round_id=? AND is_deleted=0', [r.id]) || 0),
      unmatched: Number(db.value('SELECT COUNT(*) AS c FROM ms_result WHERE round_id=? AND member_id IS NULL AND is_deleted=0', [r.id]) || 0),
      solves: Number(db.value('SELECT COUNT(*) AS c FROM ms_solve WHERE round_id=? AND is_deleted=0', [r.id]) || 0),
      unsolved: Number(db.value('SELECT COUNT(*) AS c FROM ms_solve WHERE round_id=? AND is_solved=0 AND is_deleted=0', [r.id]) || 0),
      makeups: Number(db.value("SELECT COUNT(*) AS c FROM ms_makeup WHERE round_id=? AND is_deleted=0", [r.id]) || 0),
      batches: Number(db.value('SELECT COUNT(*) AS c FROM ms_import_batch WHERE round_id=? AND rolled_back=0 AND is_deleted=0', [r.id]) || 0),
    },
    conflicts: findConflict(r, { campId: r.camp_id }),
  });
}));

/** 场次状态机：未开赛→比赛中→已结束待录入→成绩已导入→已归档，只允许相邻推进或回退一档 */
const ROUND_FLOW = { unopened: ['running'], running: ['finished'], finished: ['imported', 'running'], imported: ['archived', 'finished'], archived: ['imported'] };
router.post('/ms/rounds/:rid/status', auth.authMiddleware, auth.requirePerm('ms:manage'), wrap((req, res) => {
  const r = roundOf(req.params.rid);
  required(req.body, ['status']);
  dict.validate('ms_round_status', req.body.status);
  if (req.body.status !== r.status && !(ROUND_FLOW[r.status] || []).includes(req.body.status)) {
    throw new ApiError(`不允许从「${dict.dictLabel('ms_round_status', r.status)}」直接切到「${dict.dictLabel('ms_round_status', req.body.status)}」，可推进到：${(ROUND_FLOW[r.status] || []).map((x) => dict.dictLabel('ms_round_status', x)).join('、') || '无'}`, 40236);
  }
  const results = Number(db.value('SELECT COUNT(*) AS c FROM ms_result WHERE round_id=? AND is_deleted=0', [r.id]) || 0);
  if (req.body.status === 'imported' && !results) throw new ApiError('还没有成绩记录，无法标记为「成绩已导入」', 40236);
  db.update('ms_round', r.id, { status: req.body.status, note: req.body.note || r.note }, req.user);
  if (req.body.status === 'finished') {
    const ids = rosterOf(r.camp_id).ids;
    if (ids.length) notify.push({ memberIds: ids, title: `多校赛结束：第 ${r.round_no} 场`, content: `请把榜单截图/CSV 交给竞赛部录入成绩，未过题目系统会在导入后自动生成补题清单。`, msgType: 'contest', bizRef: `ms_round:${r.id}`, sender: req.user.name });
  }
  audit.log(req.user, 'UPDATE', 'ms', r.id, { after: { from: r.status, to: req.body.status }, summary: `场次状态 ${r.status} → ${req.body.status}` }, req);
  return ok(res, { id: r.id, status: req.body.status, statusLabel: dict.dictLabel('ms_round_status', req.body.status) });
}));

router.patch('/ms/rounds/:rid', auth.authMiddleware, auth.requirePerm('ms:manage'), wrap((req, res) => {
  const r = roundOf(req.params.rid);
  const data = {};
  ['camp_id', 'round_no', 'name', 'platform', 'contest_url', 'contest_date', 'start_time', 'duration_min', 'reg_deadline', 'problem_count', 'need_account', 'rank_locked', 'note'].forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  if (data.platform) dict.validate('ms_platform', data.platform);
  if (data.need_account !== undefined) data.need_account = data.need_account ? 1 : 0;
  if (data.rank_locked !== undefined) data.rank_locked = data.rank_locked ? 1 : 0;
  dateField(data.contest_date, '开赛日期');
  dateField(data.reg_deadline, '报名截止日期');
  if (data.contest_date && data.reg_deadline && data.reg_deadline > data.contest_date) throw new ApiError('报名截止不能晚于开赛日期', 40237);
  noField(data);
  const merged = { ...r, ...data };
  const conflicts = (data.contest_date || data.start_time || data.duration_min) ? findConflict(merged, { campId: merged.camp_id }) : [];
  if (conflicts.length && !req.body.accept_conflict) throw Object.assign(new ApiError(`改期后与「${conflicts[0].series_name} 第 ${conflicts[0].round_no} 场」时段重叠，确认请传 accept_conflict=1`, 40235), { detail: conflicts });
  db.update('ms_round', r.id, data, req.user);
  return ok(res, { id: r.id, changed: Object.keys(data), conflicts: conflicts.length });
}));

router.delete('/ms/rounds/:rid', auth.authMiddleware, auth.requirePerm('ms:manage'), wrap((req, res) => {
  const r = roundOf(req.params.rid);
  const busy = ['imported', 'archived'].includes(r.status) || Number(db.value('SELECT COUNT(*) AS c FROM ms_result WHERE round_id=? AND is_deleted=0', [r.id]) || 0) > 0;
  if (busy && !req.body.force) throw new ApiError('该场次已有成绩记录或已归档，删除会破坏补题与看板数据；确需删除请传 force=1', 40234);
  db.softDelete('ms_round', r.id, req.user);
  audit.log(req.user, 'DELETE', 'ms', r.id, { after: { series_id: r.series_id, round_no: r.round_no }, summary: `删除场次 第${r.round_no}场` }, req);
  return ok(res, { id: r.id });
}));

/** 赛程日历：按区间返回全部场次并按日期分组，冲突项标红（37 楼「赛程安排」） */
router.get('/ms/calendar', auth.authMiddleware, auth.requirePerm('ms:read'), wrap((req, res) => {
  const from = req.query.from || today();
  const to = req.query.to || dayPlus(from, 60);
  if (from > to) throw new ApiError('起始日期不能晚于结束日期', 40246);
  const rows = db.all(`SELECT r.*, s.name AS series_name, s.platform AS series_platform, s.host_school, c.name AS camp_name
      FROM ms_round r JOIN ms_series s ON s.id=r.series_id LEFT JOIN camp_camp c ON c.id=r.camp_id
      WHERE r.is_deleted=0 AND s.is_deleted=0 AND r.contest_date BETWEEN ? AND ? ORDER BY r.contest_date, r.start_time`, [from, to]);
  const byDate = {};
  rows.forEach((r) => {
    const conflicts = findConflict(r, { campId: r.camp_id });
    const key = r.contest_date;
    (byDate[key] = byDate[key] || []).push({
      id: r.id, series_id: r.series_id, series_name: r.series_name, round_no: r.round_no, name: r.name,
      start_time: r.start_time, end_time: (() => { const e = oEnd0(r); return `${String(Math.floor(e / 60)).padStart(2, '0')}:${String(e % 60).padStart(2, '0')}`; })(),
      duration_min: r.duration_min, platform: r.platform || r.series_platform,
      platformLabel: dict.dictLabel('ms_platform', r.platform || r.series_platform),
      status: r.status, statusLabel: dict.dictLabel('ms_round_status', r.status),
      registered: Number(db.value("SELECT COUNT(*) AS c FROM ms_registration WHERE round_id=? AND is_deleted=0 AND status<>'cancelled'", [r.id]) || 0),
      conflict: conflicts.length, conflict_with: conflicts.map((x) => `${x.series_name} 第${x.round_no}场`),
    });
  });
  return ok(res, { from, to, total: rows.length, days: Object.keys(byDate).length, conflictRounds: rows.filter((r) => findConflict(r, { campId: r.camp_id }).length).length, calendar: Object.entries(byDate).map(([date, list]) => ({ date, weekday: ['日', '一', '二', '三', '四', '五', '六'][new Date(date).getDay()], list })) });
}));

/* ================================================== ③ OJ 账号绑定 */

router.get('/ms/accounts', auth.authMiddleware, auth.requirePerm('ms:read'), wrap((req, res) => {
  const where = ['a.is_deleted=0']; const params = [];
  if (req.query.platform) { where.push('a.platform=?'); params.push(req.query.platform); }
  if (req.query.memberId) { where.push('a.member_id=?'); params.push(Number(req.query.memberId)); }
  if (req.query.verified !== undefined && req.query.verified !== '') { where.push('a.verified=?'); params.push(Number(req.query.verified)); }
  if (req.query.handle) { where.push('a.handle LIKE ?'); params.push(`%${req.query.handle}%`); }
  const rows = db.all(`SELECT a.*, m.name, m.student_no, m.grade, m.tier FROM ms_account a
      JOIN mem_member m ON m.id=a.member_id AND m.is_deleted=0 WHERE ${where.join(' AND ')} ORDER BY m.name, a.platform`, params);
  const platforms = dict.DICTS.ms_platform.map((p) => ({ code: p.code, label: p.label, bound: rows.filter((x) => x.platform === p.code).length }));
  return ok(res, { total: rows.length, list: rows.map((x) => ({ ...x, platformLabel: dict.dictLabel('ms_platform', x.platform) })), platforms });
}));

/** 绑定（支持批量 rows）：同平台同 handle 重复直接跳过，改绑要显式删除重绑 */
router.post('/ms/accounts', auth.authMiddleware, auth.requirePerm('ms:manage'), wrap((req, res) => {
  const rows = Array.isArray(req.body.rows) ? req.body.rows : [req.body];
  if (!rows.length) throw new ApiError('绑定 rows 不能为空', 40256);
  const created = []; const skipped = []; const errors = [];
  db.tx(() => {
    rows.forEach((r, i) => {
      if (!r.handle || !r.platform) { errors.push({ index: i, msg: 'platform 与 handle 不能为空（40256）' }); return; }
      dict.validate('ms_platform', r.platform);
      const mid = r.member_id || req.user.memberId;
      if (!mid) { errors.push({ index: i, msg: '缺少 member_id 且当前账号未绑定会员（40256）' }); return; }
      memberOf(mid);
      const dup = db.get('SELECT id FROM ms_account WHERE member_id=? AND platform=? AND handle=? AND is_deleted=0', [mid, r.platform, String(r.handle).trim()]);
      if (dup) { skipped.push({ id: dup.id, handle: r.handle }); return; }
      if (!/^[A-Za-z0-9_.\-]{2,40}$/.test(String(r.handle).trim())) { errors.push({ index: i, msg: `handle「${r.handle}」只能包含字母/数字/._- 且长度 2-40（40238）` }); return; }
      const samePrimary = db.get('SELECT id FROM ms_account WHERE member_id=? AND platform=? AND is_primary=1 AND is_deleted=0', [mid, r.platform]);
      if (samePrimary && !r.secondary) db.update('ms_account', samePrimary.id, { is_primary: 0 }, req.user);
      created.push(db.insert('ms_account', {
        member_id: mid, platform: r.platform, handle: String(r.handle).trim(),
        is_primary: r.secondary ? 0 : 1, verified: r.verified ? 1 : 0,
        verified_by: r.verified ? req.user.name : null, verified_at: r.verified ? now() : null,
        rating_last: r.rating_last ? Number(r.rating_last) : null, note: r.note || null,
      }, req.user));
    });
  });
  if (!created.length && errors.length) throw new ApiError('账号绑定失败：' + errors[0].msg, 40238);
  audit.log(req.user, 'CREATE', 'ms', null, { after: { created: created.length, skipped: skipped.length, errors: errors.length }, summary: `绑定 OJ 账号 ${created.length} 个` }, req);
  return ok(res, { created, skipped, errors, total: Number(db.value('SELECT COUNT(*) AS c FROM ms_account WHERE is_deleted=0') || 0) });
}));

router.patch('/ms/accounts/:aid', auth.authMiddleware, wrap((req, res) => {
  const a = one(db.get('SELECT * FROM ms_account WHERE id=? AND is_deleted=0', [req.params.aid]), '绑定记录不存在');
  if (!auth.roleCan(req.user.role, 'ms:manage') && a.member_id !== req.user.memberId) throw new ApiError('只能修改自己的账号绑定，核验需 ms:manage 权限', 403, 403);
  const data = {};
  ['handle', 'is_primary', 'rating_last', 'note'].forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  if (data.handle !== undefined) {
    if (!/^[A-Za-z0-9_.\-]{2,40}$/.test(String(data.handle).trim())) throw new ApiError('handle 格式非法', 40238);
    data.handle = String(data.handle).trim();
    const dup = db.get('SELECT id FROM ms_account WHERE member_id=? AND platform=? AND handle=? AND id<>? AND is_deleted=0', [a.member_id, a.platform, data.handle, a.id]);
    if (dup) throw new ApiError('该会员在此平台已绑定同名账号', 40238);
  }
  if (auth.roleCan(req.user.role, 'ms:manage') && req.body.verified !== undefined) {
    data.verified = req.body.verified ? 1 : 0;
    data.verified_by = req.user.name; data.verified_at = now();
  }
  if (data.is_primary !== undefined) data.is_primary = data.is_primary ? 1 : 0;
  noField(data);
  db.tx(() => {
    if (data.is_primary === 1) db.run('UPDATE ms_account SET is_primary=0 WHERE member_id=? AND platform=? AND id<>? AND is_deleted=0', [a.member_id, a.platform, a.id]);
    db.update('ms_account', a.id, data, req.user);
  });
  return ok(res, { id: a.id, changed: Object.keys(data) });
}));

router.delete('/ms/accounts/:aid', auth.authMiddleware, wrap((req, res) => {
  const a = one(db.get('SELECT * FROM ms_account WHERE id=? AND is_deleted=0', [req.params.aid]), '绑定记录不存在');
  if (!auth.roleCan(req.user.role, 'ms:manage') && a.member_id !== req.user.memberId) throw new ApiError('只能解绑自己的账号', 403, 403);
  const used = Number(db.value('SELECT COUNT(*) AS c FROM ms_result WHERE handle=? AND is_deleted=0', [a.handle]) || 0);
  if (used && !req.body.force) throw new ApiError(`该账号已有 ${used} 条成绩记录，解绑后历史成绩将无法自动对齐会员；确需解绑请传 force=1`, 40238);
  db.softDelete('ms_account', a.id, req.user);
  return ok(res, { id: a.id, used });
}));

/** 缺绑清单：营期名单里没绑该平台账号的人（报名前置检查，19 楼） */
router.get('/ms/accounts/gap', auth.authMiddleware, auth.requirePerm('ms:read'), wrap((req, res) => {
  const campId = Number(req.query.campId || 0);
  const platform = req.query.platform || 'hdu';
  dict.validate('ms_platform', platform);
  const roster = campId ? rosterOf(campId) : { ids: db.all("SELECT id FROM mem_member WHERE member_status='active' AND is_deleted=0").map((x) => x.id), source: 'all_active' };
  const missing = roster.ids.filter((id) => !handleOf(id, platform));
  return ok(res, {
    campId: campId || null, platform, platformLabel: dict.dictLabel('ms_platform', platform),
    rosterSource: roster.source, rosterCount: roster.count,
    bound: roster.count - missing.length, missingCount: missing.length,
    missing: db.all(`SELECT id,name,student_no,grade,tier FROM mem_member WHERE id IN (${roster.ids.map(() => '?').join(',')}) AND is_deleted=0 ORDER BY name`, roster.ids)
      .filter((m) => missing.includes(m.id)),
  });
}));

/* ============================================ ④ 场次报名（名单一致 + 逾期释放） */

router.get('/ms/rounds/:rid/registrations', auth.authMiddleware, auth.requirePerm('ms:read'), wrap((req, res) => {
  const r = roundOf(req.params.rid);
  const rows = db.all(`SELECT g.*, m.name, m.student_no, m.grade, m.tier FROM ms_registration g
      JOIN mem_member m ON m.id=g.member_id AND m.is_deleted=0
      WHERE g.round_id=? AND g.is_deleted=0 ORDER BY g.status, g.id`, [r.id]);
  const roster = rosterOf(r.camp_id);
  const notInRoster = r.camp_id ? rows.filter((x) => roster.ids.length && !roster.ids.includes(x.member_id)).length : 0;
  return ok(res, {
    round: { id: r.id, round_no: r.round_no, contest_date: r.contest_date, reg_deadline: r.reg_deadline, status: r.status, statusLabel: dict.dictLabel('ms_round_status', r.status) },
    rosterSource: roster.source, rosterCount: roster.count,
    total: rows.length, notInRoster,
    unbound: rows.filter((x) => !x.handle).length,
    list: rows.map((x) => ({ ...x, statusLabel: dict.dictLabel('ms_reg_status', x.status), names: x.name, tierLabel: x.tier ? dict.dictLabel('member_tier', x.tier) : null })),
  });
}));

/** 报名（单人或批量）：截止校验 + 账号校验 + 名单一致性 + 黑名单拦截，全部给明确业务码 */
router.post('/ms/rounds/:rid/registrations', auth.authMiddleware, auth.requirePerm('ct:register'), wrap((req, res) => {
  const r = roundOf(req.params.rid);
  const s = seriesOf(r.series_id);
  const ids = Array.isArray(req.body.member_ids) ? req.body.member_ids.map(Number) : (req.body.member_id ? [Number(req.body.member_id)] : (req.user.memberId ? [req.user.memberId] : []));
  if (!ids.length) throw new ApiError('请指定报名会员（member_id 或 member_ids）', 40256);
  if (!['unopened', 'running'].includes(r.status)) throw new ApiError(`场次当前「${dict.dictLabel('ms_round_status', r.status)}」，不接受报名`, 40236);
  if (r.reg_deadline && today() > r.reg_deadline && !req.body.force) throw new ApiError(`报名已于 ${r.reg_deadline} 截止，确需补报请由教练传 force=1 并写 note`, 40237);
  const platform = platformOf(r);
  const roster = rosterOf(r.camp_id);
  const created = []; const skipped = []; const warnings = []; const blocked = [];
  db.tx(() => {
    ids.forEach((mid) => {
      const m = memberOf(mid);
      const dup = db.get('SELECT id,status FROM ms_registration WHERE round_id=? AND member_id=? AND is_deleted=0', [r.id, mid]);
      if (dup) { skipped.push({ id: dup.id, member_id: mid, status: dup.status }); return; }
      const bl = blacklistGuard(mid, '多校赛报名', { soft: true });
      if (bl && bl.level === 'block') { blocked.push({ member_id: mid, name: m.name, reason: bl.reason }); return; }
      if (bl) warnings.push({ member_id: mid, name: m.name, level: bl.level, reason: bl.reason });
      const handle = req.body.handles && req.body.handles[mid] ? String(req.body.handles[mid]) : handleOf(mid, platform);
      if (Number(r.need_account || 0) === 1 && !handle) warnings.push({ member_id: mid, name: m.name, level: 'no_account', reason: `未绑定 ${dict.dictLabel('ms_platform', platform)} 账号，成绩将无法自动对齐` });
      if (roster.ids.length && !roster.ids.includes(mid)) warnings.push({ member_id: mid, name: m.name, level: 'not_in_roster', reason: `不在${dict.dictLabel('roster_lock_stage', roster.source === 'locked' ? 'locked' : 'final')}名单内` });
      created.push(db.insert('ms_registration', {
        round_id: r.id, member_id: mid, handle: handle || null,
        team_id: req.body.team_id || null, seat: req.body.seat || null,
        status: req.body.status === 'pending' ? 'pending' : 'confirmed', via: 'manual',
        confirmed_at: req.body.status === 'pending' ? null : now(),
        note: req.body.note || null,
      }, req.user));
    });
  });
  if (!created.length && blocked.length) throw new ApiError(`报名被限制名单拦截：${blocked[0].name}（${blocked[0].reason}）`, 40262, 403);
  notify.pushToRoles({ roles: ['president', 'coach'], title: `多校赛报名：${s.name} 第 ${r.round_no} 场`, content: `${req.user.name} 新增报名 ${created.length} 人${warnings.length ? `，${warnings.length} 条提醒待处理` : ''}，截止 ${r.reg_deadline || '未设置'}。`, msgType: 'contest', bizRef: `ms_round:${r.id}`, sender: req.user.name });
  audit.log(req.user, 'CREATE', 'ms', r.id, { after: { created: created.length, skipped: skipped.length, warnings: warnings.length, blocked: blocked.length }, summary: `报名 第${r.round_no}场 ${created.length} 人` }, req);
  return ok(res, { created, skipped, warnings, blocked, total: Number(db.value("SELECT COUNT(*) AS c FROM ms_registration WHERE round_id=? AND is_deleted=0 AND status<>'cancelled'", [r.id]) || 0) });
}));

/** 按锁定名单一键生成报名（35 楼：报名名单必须与公示锁定名单一致） */
router.post('/ms/rounds/:rid/registrations/from-roster', auth.authMiddleware, auth.requirePerm('ms:manage'), wrap((req, res) => {
  const r = roundOf(req.params.rid);
  if (!r.camp_id) throw new ApiError('该场次未归属营期，无法按名单生成报名', 40247);
  const roster = rosterOf(r.camp_id);
  if (!roster.count) throw new ApiError('营期还没有可用名单（请先完成公示并锁定）', 40250);
  const platform = platformOf(r);
  const created = []; const skipped = []; const released = []; const blocked = [];
  db.tx(() => {
    roster.ids.forEach((mid) => {
      const dup = db.get('SELECT id FROM ms_registration WHERE round_id=? AND member_id=? AND is_deleted=0', [r.id, mid]);
      if (dup) { skipped.push(mid); return; }
      const bl = blacklistGuard(mid, '按名单生成报名', { soft: true });
      if (bl && bl.level === 'block') { blocked.push({ member_id: mid, reason: bl.reason }); skipped.push(mid); return; }
      created.push(db.insert('ms_registration', {
        round_id: r.id, member_id: mid, handle: handleOf(mid, platform), status: 'pending', via: 'roster',
        note: `按${roster.source === 'locked' ? '锁定' : '审批通过'}名单生成`,
      }, req.user));
    });
    /* 名单里已没有、但仍报了名的人：标记释放，名额让给候补（第 24 楼） */
    db.all("SELECT * FROM ms_registration WHERE round_id=? AND is_deleted=0 AND status<>'cancelled'", [r.id])
      .filter((g) => !roster.ids.includes(g.member_id))
      .forEach((g) => { db.update('ms_registration', g.id, { status: 'released', released: 1, note: `${g.note || ''}；不在最新名单，名额已释放`.trim() }, req.user); released.push(g.member_id); });
  });
  audit.log(req.user, 'CREATE', 'ms', r.id, { after: { created: created.length, skipped: skipped.length, released: released.length }, summary: `第${r.round_no}场按名单生成报名 ${created.length} 人` }, req);
  const ids = created.map((_, i) => roster.ids[i]).filter(Boolean);
  if (ids.length) notify.push({ memberIds: ids, title: `请确认参赛：${db.value('SELECT name FROM ms_series WHERE id=?', [r.series_id])} 第 ${r.round_no} 场`, content: `系统已把你列入本场报名，请在 ${r.reg_deadline || dayPlus(r.contest_date, -1)} 前确认，逾期将自动释放名额给候补。`, msgType: 'contest', bizRef: `ms_round:${r.id}`, sender: req.user.name });
  return ok(res, { created, skipped, released, blocked, rosterSource: roster.source, total: roster.ids.length });
}));

router.patch('/ms/registrations/:id', auth.authMiddleware, wrap((req, res) => {
  const g = one(db.get('SELECT * FROM ms_registration WHERE id=? AND is_deleted=0', [req.params.id]), '报名记录不存在');
  const mine = g.member_id === req.user.memberId;
  if (!mine && !auth.roleCan(req.user.role, 'ms:manage')) throw new ApiError('只能修改自己的报名，管理他人需 ms:manage', 403, 403);
  const data = {};
  ['handle', 'seat', 'team_id', 'note'].forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  if (req.body.status) {
    dict.validate('ms_reg_status', req.body.status);
    if (req.body.status === 'confirmed' && !mine && !auth.roleCan(req.user.role, 'ms:manage')) throw new ApiError('代他人确认报名需要 ms:manage 权限', 403, 403);
    data.status = req.body.status;
    if (req.body.status === 'confirmed') data.confirmed_at = now();
    if (req.body.status === 'released') data.released = 1;
  }
  noField(data);
  db.update('ms_registration', g.id, data, req.user);
  return ok(res, { id: g.id, changed: Object.keys(data), status: data.status || g.status });
}));

/** 逾期未确认自动释放 + 候补顺位递补（24 楼），幂等：只处理 pending 且已过确认时限 */
router.post('/ms/rounds/:rid/registrations/auto-release', auth.authMiddleware, auth.requirePerm('ms:manage'), wrap((req, res) => {
  const r = roundOf(req.params.rid);
  const deadline = r.reg_deadline || dayPlus(r.contest_date, -1);
  if (today() <= deadline && !req.body.force) return ok(res, { released: [], promoted: [], note: `报名截止 ${deadline} 未到，暂无逾期记录（可传 force=1 手动演练）` });
  const pending = db.all("SELECT * FROM ms_registration WHERE round_id=? AND status='pending' AND is_deleted=0 ORDER BY id", [r.id]);
  const released = []; const promoted = [];
  const backupIds = db.all(`SELECT m.id FROM mem_member m WHERE m.member_status='active' AND m.is_deleted=0
      AND m.tier='backup' AND NOT EXISTS (SELECT 1 FROM ms_registration g WHERE g.round_id=? AND g.member_id=m.id AND g.is_deleted=0)`, [r.id]).map((x) => x.id);
  db.tx(() => {
    pending.forEach((g) => {
      db.update('ms_registration', g.id, { status: 'released', released: 1, note: `逾期 ${deadline} 未确认，名额自动释放` }, req.user);
      released.push(g.member_id);
      notify.push({ memberIds: [g.member_id], title: '参赛名额已释放', content: `你在 ${db.value('SELECT name FROM ms_series WHERE id=?', [r.series_id])} 第 ${r.round_no} 场的报名因逾期未确认已释放。`, msgType: 'contest', bizRef: `ms_round:${r.id}`, sender: req.user.name });
    });
    const slots = Math.max(released.length, req.body.limit ? Number(req.body.limit) : 0);
    backupIds.slice(0, slots).forEach((mid) => {
      const id = db.insert('ms_registration', {
        round_id: r.id, member_id: mid, handle: handleOf(mid, platformOf(r)), status: 'confirmed', via: 'manual',
        confirmed_at: now(),
        note: '候补顺位递补（名额释放后自动占位）',
      }, req.user);
      promoted.push({ id, member_id: mid });
      notify.push({ memberIds: [mid], title: '候补递补：请确认参赛', content: `有人释放名额，你已被递补进 ${db.value('SELECT name FROM ms_series WHERE id=?', [r.series_id])} 第 ${r.round_no} 场报名，请在 ${deadline} 前确认。`, msgType: 'contest', bizRef: `ms_round:${r.id}`, sender: req.user.name });
    });
  });
  audit.log(req.user, 'UPDATE', 'ms', r.id, { after: { released: released.length, promoted: promoted.length }, summary: `逾期释放 ${released.length} 人，递补 ${promoted.length} 人` }, req);
  return ok(res, { deadline, released, promoted, backupPool: backupIds.length });
}));

/** 一键对齐：把报名里的 handle 同步成绑定表的主账号，并置为已确认（19 楼账号绑定的落地动作） */
router.post('/ms/registrations/:id/sync-handle', auth.authMiddleware, wrap((req, res) => {
  const g = one(db.get('SELECT * FROM ms_registration WHERE id=? AND is_deleted=0', [req.params.id]), '报名记录不存在');
  const r = roundOf(g.round_id);
  const platform = platformOf(r);
  const bound = handleOf(g.member_id, platform);
  if (!bound) throw new ApiError(`该会员尚未绑定 ${dict.dictLabel('ms_platform', platform)} 账号，请先在「账号绑定」里登记 handle`, 40238);
  const changed = g.handle !== bound;
  const data = { handle: bound, status: g.status === 'pending' ? 'confirmed' : g.status };
  if (g.status === 'pending') data.confirmed_at = now();
  db.update('ms_registration', g.id, data, req.user);
  return ok(res, { id: g.id, handle: bound, changed, status: data.status, platform, platformLabel: dict.dictLabel('ms_platform', platform) });
}));

/** 取消报名：留原因，名额统计立即回落（与 ④ 的逾期释放共用 ms_reg_status） */
router.delete('/ms/registrations/:id', auth.authMiddleware, wrap((req, res) => {
  const g = one(db.get('SELECT * FROM ms_registration WHERE id=? AND is_deleted=0', [req.params.id]), '报名记录不存在');
  const r = roundOf(g.round_id);
  if (r.status === 'archived') throw new ApiError('场次已归档，报名记录不可再变更', 40236);
  if (g.status === 'cancelled') return ok(res, { id: g.id, status: 'cancelled', note: '已是取消状态' });
  if (g.member_id !== req.user.memberId && !auth.roleCan(req.user.role, 'ms:manage') && !req.body.reason) {
    throw new ApiError('代他人取消报名请说明原因（reason）', 40256);
  }
  db.tx(() => {
    db.update('ms_registration', g.id, { status: 'cancelled', note: `${g.note || ''}；${req.body.reason || '本人取消'}`.trim() }, req.user);
  });
  notify.pushToRoles({ roles: ['president', 'coach'], title: `取消报名：${db.value('SELECT name FROM ms_series WHERE id=?', [r.series_id])} 第 ${r.round_no} 场`, content: `${(db.get('SELECT name FROM mem_member WHERE id=?', [g.member_id]) || {}).name || '会员'} 取消报名${req.body.reason ? '，原因：' + req.body.reason : ''}。`, msgType: 'contest', bizRef: `ms_round:${r.id}`, sender: req.user.name });
  return ok(res, { id: g.id, status: 'cancelled', remaining: Number(db.value("SELECT COUNT(*) AS c FROM ms_registration WHERE round_id=? AND is_deleted=0 AND status<>'cancelled'", [r.id]) || 0) });
}));

/* ============================================ ⑤ 成绩：人工录入 + CSV 导入 */

router.get('/ms/rounds/:rid/results', auth.authMiddleware, auth.requirePerm('ms:read'), wrap((req, res) => {
  const r = roundOf(req.params.rid);
  const rows = db.all(`SELECT x.*, m.name, m.student_no, m.grade, m.tier, t.name AS team_name FROM ms_result x
      LEFT JOIN mem_member m ON m.id=x.member_id LEFT JOIN team_team t ON t.id=x.team_id
      WHERE x.round_id=? AND x.is_deleted=0 ORDER BY COALESCE(x.rank_camp, x.rank_orig, 99999), x.id`, [r.id]);
  const withMember = rows.filter((x) => x.member_id);
  return ok(res, {
    round: { id: r.id, round_no: r.round_no, contest_date: r.contest_date, status: r.status, statusLabel: dict.dictLabel('ms_round_status', r.status), rank_locked: Number(r.rank_locked || 0) },
    total: rows.length, matched: withMember.length, unmatched: rows.length - withMember.length,
    confirmed: rows.filter((x) => Number(x.confirmed || 0) === 1).length,
    importCount: rows.filter((x) => x.source === 'import').length,
    list: rows.map((x) => ({
      ...x, sourceLabel: dict.dictLabel('ms_result_source', x.source),
      name: x.name || '（未匹配）', tierLabel: x.tier ? dict.dictLabel('member_tier', x.tier) : null,
      gap: (x.rank_orig && x.rank_camp) ? x.rank_orig - x.rank_camp : null,
    })),
  });
}));

/** 营内名次重排：按原始名次升序给匹配到会员的记录编号（剔除外校选手） */
function recomputeCampRank(roundId) {
  const rows = db.all('SELECT id, rank_orig, solved FROM ms_result WHERE round_id=? AND member_id IS NOT NULL AND is_deleted=0', [roundId]);
  const sorted = rows.slice().sort((a, b) => (a.rank_orig || 99999) - (b.rank_orig || 99999) || (b.solved || 0) - (a.solved || 0));
  sorted.forEach((x, i) => db.update('ms_result', x.id, { rank_camp: i + 1 }, null));
  return sorted.length;
}

router.post('/ms/rounds/:rid/results', auth.authMiddleware, auth.requirePerm('ms:result'), wrap((req, res) => {
  const r = roundOf(req.params.rid);
  const rows = Array.isArray(req.body.rows) ? req.body.rows : [req.body];
  if (!rows.length) throw new ApiError('成绩 rows 不能为空', 40256);
  if (Number(r.rank_locked || 0) === 1 && !req.body.force) throw new ApiError('本场成绩已确认锁定，再录入需传 force=1（防止覆盖已公示榜单）', 40244);
  const platform = platformOf(r);
  const written = []; const errors = [];
  db.tx(() => {
    rows.forEach((x, i) => {
      let mid = x.member_id ? Number(x.member_id) : null;
      if (!mid) {
        const hit = matchMember(x.handle || handleOf(0, platform), x.name, platform);
        if (!hit.member) { errors.push({ index: i, handle: x.handle || '', name: x.name || '', msg: hit.reason }); return; }
        mid = hit.member.id;
      } else memberOf(mid);
      const dup = db.get('SELECT id,source FROM ms_result WHERE round_id=? AND member_id=?', [r.id, mid]);
      const data = {
        round_id: r.id, member_id: mid, team_id: x.team_id || (dup ? dup.team_id : null),
        handle: x.handle || handleOf(mid, platform) || null,
        rank_orig: x.rank_orig !== undefined && x.rank_orig !== null && x.rank_orig !== '' ? Number(x.rank_orig) : (dup ? dup.rank_orig : null),
        solved: x.solved !== undefined && x.solved !== '' ? Number(x.solved) : (dup ? dup.solved : null),
        penalty: x.penalty !== undefined && x.penalty !== '' ? Number(x.penalty) : (dup ? dup.penalty : null),
        score: x.score !== undefined && x.score !== '' ? Number(x.score) : (dup ? dup.score : null),
        rating_change: x.rating_change !== undefined && x.rating_change !== '' ? Number(x.rating_change) : (dup ? dup.rating_change : null),
        division: x.division || (dup ? dup.division : null),
        source: x.source || 'manual', batch_id: x.batch_id || (dup ? dup.batch_id : null), note: x.note || (dup ? dup.note : null),
      };
      if (data.division) dict.validate('ct_division', data.division);
      dict.validate('ms_result_source', data.source);
      if (dup) { db.update('ms_result', dup.id, Object.assign(data, { is_deleted: 0 }), req.user); written.push({ id: dup.id, member_id: mid, updated: true }); }
      else written.push({ id: db.insert('ms_result', data, req.user), member_id: mid, updated: false });
    });
    recomputeCampRank(r.id);
    if (r.status === 'finished' && written.length) db.update('ms_round', r.id, { status: 'imported' }, req.user);
  });
  if (!written.length && errors.length) throw new ApiError('成绩录入失败：' + errors[0].msg, 40251);
  audit.log(req.user, 'CREATE', 'ms', r.id, { after: { written: written.length, errors: errors.length }, summary: `录入第 ${r.round_no} 场成绩 ${written.length} 条` }, req);
  return ok(res, { written: written.length, errors, roundStatus: db.value('SELECT status FROM ms_round WHERE id=?', [r.id]) });
}));

/**
 * 榜单 CSV 导入（50/48/37/33/25 楼共识：不做自动抓榜，但主办方下载的榜单要能一键进系统）。
 * 表头识别：handle/账号/用户名、name/姓名、rank/名次、solved/过题/ac、penalty/罚时、rating，
 * 以及单列 A~Z 的题号列（值 AC / - / WA / 3:12 等）一并落 ms_solve，供补题清单使用。
 */
function splitCsvLine(line) {
  const out = []; let cur = ''; let q = false;
  for (const ch of line) {
    if (ch === '"') q = !q;
    else if (ch === ',' && !q) { out.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

router.post('/ms/rounds/:rid/results/import', auth.authMiddleware, auth.requirePerm('ms:result'), wrap((req, res) => {
  const r = roundOf(req.params.rid);
  const raw = String(req.body.csv || req.body.content || '');
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length);
  if (lines.length < 2) throw new ApiError('导入内容为空或只有表头（至少需要表头 + 1 行数据）', 40239);
  const header = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const col = (...names) => { for (const n of names) { const i = header.findIndex((h) => h === n || h.includes(n)); if (i >= 0) return i; } return -1; };
  const iHandle = col('handle', '账号', '用户名', 'user');
  const iName = col('name', '姓名', '名字');
  const iRank = col('rank', '名次', '排名');
  const iSolved = col('solved', '过题', 'ac', '通过');
  const iPenalty = col('penalty', '罚时');
  const iRating = col('rating', '分值变化');
  if (iHandle < 0 && iName < 0) throw new ApiError('未识别到账号或姓名列，表头需包含 handle/账号 或 name/姓名', 40239);
  const probCols = header.map((h, i) => ({ h, i })).filter((x) => /^[a-z]$/.test(x.h) && x.i !== iSolved);
  const platform = platformOf(r);
  const mode = req.body.mode === 'incremental' ? 'incremental' : 'full';
  const failDetail = []; let okCount = 0; const seen = new Set();
  const batchId = db.insert('ms_import_batch', {
    round_id: r.id, filename: req.body.filename || 'paste.csv', mode, rows_total: lines.length - 1,
    rows_ok: 0, rows_fail: 0, fail_detail: '[]', operator: req.user.name, operated_at: now(),
  }, req.user);
  db.tx(() => {
    if (mode === 'full') {
      db.all('SELECT id FROM ms_result WHERE round_id=? AND source=\'import\' AND is_deleted=0', [r.id]).forEach((x) => db.softDelete('ms_result', x.id, req.user));
      db.all('SELECT id FROM ms_solve WHERE round_id=? AND is_deleted=0', [r.id]).forEach((x) => db.softDelete('ms_solve', x.id, req.user));
    }
    for (let n = 1; n < lines.length; n += 1) {
      const cells = splitCsvLine(lines[n]);
      const handle = iHandle >= 0 ? cells[iHandle] : '';
      const name = iName >= 0 ? cells[iName] : '';
      if (!handle && !name) { failDetail.push({ line: n + 1, msg: '该行既无账号也无姓名' }); continue; }
      const key = handle || name;
      if (seen.has(key)) { failDetail.push({ line: n + 1, msg: `账号/姓名「${key}」在文件内重复出现`, kind: 'dup' }); continue; }
      seen.add(key);
      const hit = matchMember(handle, name, platform);
      const data = {
        round_id: r.id, member_id: hit.member ? hit.member.id : null, team_id: null, handle: handle || (hit.member ? handleOf(hit.member.id, platform) : null),
        rank_orig: iRank >= 0 && cells[iRank] ? Number(String(cells[iRank]).replace(/[^\d.]/g, '')) || null : null,
        solved: iSolved >= 0 && cells[iSolved] !== undefined && cells[iSolved] !== '' ? Number(String(cells[iSolved]).replace(/[^\d.]/g, '')) || 0 : null,
        penalty: iPenalty >= 0 && cells[iPenalty] ? Number(String(cells[iPenalty]).replace(/[^\d.]/g, '')) || 0 : null,
        rating_change: iRating >= 0 && cells[iRating] ? Number(cells[iRating]) : null,
        source: 'import', batch_id: batchId,
        note: hit.member ? null : `未匹配：${hit.reason}`,
      };
      /* 同场次同人唯一（对齐 uq_msres 表达式）：含刚被回滚软删的记录，重导要能复活而不是撞唯一索引 */
      const dup = data.member_id
        ? db.get('SELECT id FROM ms_result WHERE round_id=? AND IFNULL(member_id,0)=?', [r.id, data.member_id])
        : db.get("SELECT id FROM ms_result WHERE round_id=? AND member_id IS NULL AND IFNULL(handle,'')=?", [r.id, data.handle || '']);
      if (dup) db.update('ms_result', dup.id, Object.assign(data, { is_deleted: 0 }), req.user); else db.insert('ms_result', data, req.user);
      if (!hit.member) failDetail.push({ line: n + 1, msg: hit.reason, kind: 'unmatched', handle: handle || '', name: name || '' });
      /* 逐题明细：题号列写 AC/通过 记 solved，其余记未过，供补题清单生成 */
      if (hit.member && probCols.length) {
        probCols.forEach((pc) => {
          const v = (cells[pc.i] || '').trim();
          if (!v) return;
          const solved = /^(ac|✓|通过|ok)/i.test(v) || /^1(\D|$)/.test(v);
          const attempts = (String(v).match(/\d+/) || [solved ? 1 : 0])[0];
          const status = solved ? 'ac' : (/tle/i.test(v) ? 'tle' : /mle/i.test(v) ? 'mle' : /re\b/i.test(v) ? 're' : /ce/i.test(v) ? 'ce' : (/^-|未提交|none/i.test(v) ? 'none' : 'wa'));
          const ex = db.get('SELECT id, prob_title FROM ms_solve WHERE round_id=? AND member_id=? AND prob_code=?', [r.id, hit.member.id, pc.h.toUpperCase()]);
          /* 标题以「本场该题号」的历史明细为准回捞：full 模式会先软删再重写，
             若只认当前行，一次重导就会把种子/人工补录的题目标题清空，补题项连带失去标题 */
          const keepTitle = (ex && ex.prob_title)
            || db.value("SELECT prob_title FROM ms_solve WHERE round_id=? AND prob_code=? AND prob_title IS NOT NULL AND prob_title<>'' ORDER BY id DESC LIMIT 1", [r.id, pc.h.toUpperCase()])
            || null;
          const row = {
            round_id: r.id, member_id: hit.member.id, prob_code: pc.h.toUpperCase(),
            prob_title: keepTitle,
            status: solved ? 'ac' : (status === 'none' ? 'none' : status), attempts: Number(attempts) || 0,
            first_ac_time_min: solved ? (Number(String(v).match(/(\d+):(\d+)/) ? Number(v.split(':')[0]) : null)) : null,
            is_solved: solved ? 1 : 0, batch_id: batchId,
          };
          if (ex) db.update('ms_solve', ex.id, Object.assign(row, { is_deleted: 0 }), req.user); else db.insert('ms_solve', row, req.user);
        });
      }
      okCount += 1;
    }
    const unmatched = failDetail.filter((x) => x.kind === 'unmatched').length;
    if (req.body.fail_limit !== undefined && unmatched > Number(req.body.fail_limit)) throw new ApiError(`未匹配行 ${unmatched} 超过阈值 ${req.body.fail_limit}，本次导入已回滚（请先到「账号绑定」补齐 handle）`, 40240);
    recomputeCampRank(r.id);
    if (r.status === 'finished' && okCount) db.update('ms_round', r.id, { status: 'imported' }, req.user);
    db.update('ms_import_batch', batchId, { rows_ok: okCount, rows_fail: failDetail.length, fail_detail: JSON.stringify(failDetail.slice(0, 200)) }, req.user);
  });
  const batch = db.get('SELECT * FROM ms_import_batch WHERE id=?', [batchId]);
  audit.log(req.user, 'IMPORT', 'ms', r.id, { after: { batch: batchId, total: batch.rows_total, ok: batch.rows_ok, fail: batch.rows_fail, mode }, summary: `导入第 ${r.round_no} 场榜单 ${batch.rows_ok}/${batch.rows_total} 行` }, req);
  return ok(res, {
    batch: { ...batch, fail_detail: db.jsonCol(batch, 'fail_detail', []) },
    problemColumns: probCols.map((x) => x.h.toUpperCase()),
    results: Number(db.value('SELECT COUNT(*) AS c FROM ms_result WHERE round_id=? AND is_deleted=0', [r.id]) || 0),
    solves: Number(db.value('SELECT COUNT(*) AS c FROM ms_solve WHERE round_id=? AND is_deleted=0', [r.id]) || 0),
    unsolved: Number(db.value('SELECT COUNT(*) AS c FROM ms_solve WHERE round_id=? AND is_solved=0 AND is_deleted=0', [r.id]) || 0),
    next: okCount && probCols.length ? '可调用 POST /ms/rounds/:rid/makeups/generate 生成次日补题清单' : '本批未包含题号明细，补题清单需人工添加',
  });
}));

/** 成绩确认锁定（33/50 楼：榜单一旦公示就不能再改，改要留痕） */
router.post('/ms/rounds/:rid/results/confirm', auth.authMiddleware, auth.requirePerm('ms:result'), wrap((req, res) => {
  const r = roundOf(req.params.rid);
  const rows = db.all('SELECT * FROM ms_result WHERE round_id=? AND is_deleted=0', [r.id]);
  if (!rows.length) throw new ApiError('本场还没有成绩记录，无法确认', 40236);
  const pass = req.body.pass !== false;
  db.tx(() => {
    rows.forEach((x) => db.update('ms_result', x.id, { confirmed: pass ? 1 : 0, confirmed_by: pass ? req.user.name : null, confirmed_at: pass ? now() : null }, req.user));
    db.update('ms_round', r.id, { rank_locked: pass ? 1 : 0 }, req.user);
  });
  const ids = rows.filter((x) => x.member_id).map((x) => x.member_id);
  if (pass && ids.length) {
    const top = rows.filter((x) => x.rank_camp).sort((a, b) => a.rank_camp - b.rank_camp)[0];
    notify.push({ memberIds: ids, title: `成绩已公示：第 ${r.round_no} 场`, content: `本场营内第 1 名 ${(db.get('SELECT name FROM mem_member WHERE id=?', [top.member_id]) || {}).name || '—'}（原始名次 ${top.rank_orig || '—'}）。未通过题目已列入补题清单，请按截止日完成。`, msgType: 'contest', bizRef: `ms_round:${r.id}`, sender: req.user.name });
  }
  audit.log(req.user, 'APPROVE', 'ms', r.id, { after: { confirmed: pass, rows: rows.length }, summary: `第 ${r.round_no} 场成绩${pass ? '确认锁定' : '解除锁定'}` }, req);
  return ok(res, { id: r.id, rank_locked: pass ? 1 : 0, rows: rows.length });
}));

router.delete('/ms/results/:id', auth.authMiddleware, auth.requirePerm('ms:result'), wrap((req, res) => {
  const x = one(db.get('SELECT * FROM ms_result WHERE id=? AND is_deleted=0', [req.params.id]), '成绩记录不存在');
  if (Number(x.confirmed || 0) === 1 && !req.body.force) throw new ApiError('该成绩已随榜单公示锁定，删除需传 force=1（删除后营内名次会自动重排）', 40244);
  db.tx(() => {
    db.softDelete('ms_result', x.id, req.user);
    db.all('SELECT id FROM ms_solve WHERE round_id=? AND member_id=? AND is_deleted=0', [x.round_id, x.member_id || 0]).forEach((s) => db.softDelete('ms_solve', s.id, req.user));
    recomputeCampRank(x.round_id);
  });
  return ok(res, { id: x.id, rankRecomputed: true });
}));

router.get('/ms/rounds/:rid/batches', auth.authMiddleware, auth.requirePerm('ms:read'), wrap((req, res) => {
  const rows = db.all('SELECT * FROM ms_import_batch WHERE round_id=? AND is_deleted=0 ORDER BY id DESC', [req.params.rid]);
  return ok(res, { total: rows.length, list: rows.map((b) => ({ ...b, fail_detail: db.jsonCol(b, 'fail_detail', []) })) });
}));

/** 批次回滚：把这一批导入产生的成绩与明细一起下线（1/22 楼：导入必须可追溯可撤销） */
router.post('/ms/batches/:bid/rollback', auth.authMiddleware, auth.requirePerm('ms:result'), wrap((req, res) => {
  const b = one(db.get('SELECT * FROM ms_import_batch WHERE id=? AND is_deleted=0', [req.params.bid]), '导入批次不存在');
  if (Number(b.rolled_back || 0) === 1) throw new ApiError('该批次已回滚过，无需重复操作', 40249);
  const round = roundOf(b.round_id);
  if (Number(round.rank_locked || 0) === 1 && !req.body.force) throw new ApiError('本场成绩已公示锁定，回滚需传 force=1', 40244);
  let results = 0; let solves = 0;
  db.tx(() => {
    db.all('SELECT id FROM ms_result WHERE batch_id=? AND is_deleted=0', [b.id]).forEach((x) => { db.softDelete('ms_result', x.id, req.user); results += 1; });
    db.all('SELECT id FROM ms_solve WHERE batch_id=? AND is_deleted=0', [b.id]).forEach((x) => { db.softDelete('ms_solve', x.id, req.user); solves += 1; });
    db.update('ms_import_batch', b.id, { rolled_back: 1, rolled_back_at: now(), note: req.body.reason || b.note }, req.user);
    recomputeCampRank(b.round_id);
  });
  audit.log(req.user, 'DELETE', 'ms', b.round_id, { after: { batch: b.id, results, solves }, summary: `回滚导入批次 #${b.id}（${b.filename}）` }, req);
  return ok(res, { id: b.id, results, solves, roundStatus: db.value('SELECT status FROM ms_round WHERE id=?', [b.round_id]) });
}));

/* ==================================== ⑥ 逐题明细与场次分析（看板同源） */

router.get('/ms/rounds/:rid/solves', auth.authMiddleware, auth.requirePerm('ms:read'), wrap((req, res) => {
  const r = roundOf(req.params.rid);
  const rows = db.all(`SELECT s.*, m.name FROM ms_solve s JOIN mem_member m ON m.id=s.member_id AND m.is_deleted=0
      WHERE s.round_id=? AND s.is_deleted=0 ORDER BY m.name, s.prob_code`, [r.id]);
  const codes = [...new Set(rows.map((x) => x.prob_code))].sort();
  const byCode = codes.map((c) => {
    const sub = rows.filter((x) => x.prob_code === c);
    const solved = sub.filter((x) => Number(x.is_solved) === 1).length;
    return { code: c, total: sub.length, solved, passRate: sub.length ? Number(((solved / sub.length) * 100).toFixed(1)) : 0 };
  });
  const matrix = [...new Set(rows.map((x) => x.member_id))].map((mid) => {
    const sub = rows.filter((x) => x.member_id === mid);
    return {
      member_id: mid, name: (sub[0] || {}).name,
      cells: codes.map((c) => { const hit = sub.find((x) => x.prob_code === c); return hit ? (Number(hit.is_solved) ? 'AC' : (hit.status || 'wa')) : null; }),
      solved: sub.filter((x) => Number(x.is_solved) === 1).length,
      unsolved: sub.filter((x) => !Number(x.is_solved)).length,
    };
  });
  return ok(res, { round: { id: r.id, round_no: r.round_no, problem_count: r.problem_count }, codes, total: rows.length, byCode, rows, matrix: matrix.sort((a, b) => b.solved - a.solved) });
}));

/** 人工补录逐题明细（题号级 AC 情况，18 楼补题清单的另一入口） */
router.post('/ms/rounds/:rid/solves', auth.authMiddleware, auth.requirePerm('ms:result'), wrap((req, res) => {
  const r = roundOf(req.params.rid);
  const rows = Array.isArray(req.body.rows) ? req.body.rows : [req.body];
  if (!rows.length) throw new ApiError('明细 rows 不能为空', 40256);
  let created = 0; let updated = 0;
  db.tx(() => {
    rows.forEach((x) => {
      required(x, ['member_id', 'prob_code']);
      memberOf(x.member_id);
      const status = x.status || 'none';
      dict.validate('ms_solve_status', status);
      const solved = x.is_solved !== undefined ? (x.is_solved ? 1 : 0) : (status === 'ac' ? 1 : 0);
      /* 这里要把已有行的标题/提交次数/首过时间/批次一并读出来：下面「入参没给就沿用旧值」的逻辑全靠这几个字段，
         原来只 SELECT id，导致补录一次就把题目标题清空、次数归零 */
      const ex = db.get('SELECT id, prob_title, attempts, first_ac_time_min, batch_id FROM ms_solve WHERE round_id=? AND member_id=? AND prob_code=?', [r.id, x.member_id, String(x.prob_code).toUpperCase()]);
      const data = {
        round_id: r.id, member_id: x.member_id, prob_code: String(x.prob_code).toUpperCase(), prob_title: x.prob_title || (ex ? ex.prob_title : null),
        status, attempts: Number(x.attempts || (ex ? ex.attempts : 0)), first_ac_time_min: x.first_ac_time_min !== undefined ? x.first_ac_time_min : (ex ? ex.first_ac_time_min : null),
        is_solved: solved, batch_id: ex ? ex.batch_id : null,
      };
      if (ex) { db.update('ms_solve', ex.id, Object.assign(data, { is_deleted: 0 }), req.user); updated += 1; } else { db.insert('ms_solve', data, req.user); created += 1; }
    });
  });
  return ok(res, { created, updated, total: Number(db.value('SELECT COUNT(*) AS c FROM ms_solve WHERE round_id=? AND is_deleted=0', [r.id]) || 0) });
}));

/** 场次分析：题号通过率、卡题排行、营内与外校差距（13/25 楼看板） */
router.get('/ms/rounds/:rid/analysis', auth.authMiddleware, auth.requirePerm('ms:read'), wrap((req, res) => {
  const r = roundOf(req.params.rid);
  const solves = db.all('SELECT * FROM ms_solve WHERE round_id=? AND is_deleted=0', [r.id]);
  if (!solves.length) throw new ApiError('本场没有逐题明细，无法分析（请先导入含题号列的榜单或人工补录）', 40245);
  const results = db.all('SELECT * FROM ms_result WHERE round_id=? AND is_deleted=0', [r.id]);
  const codes = [...new Set(solves.map((x) => x.prob_code))].sort();
  const passRate = codes.map((c) => {
    const sub = solves.filter((x) => x.prob_code === c);
    const solved = sub.filter((x) => Number(x.is_solved) === 1).length;
    return { code: c, members: sub.length, solved, rate: Number(((solved / sub.length) * 100).toFixed(1)), hard: solved / sub.length < 0.3 };
  });
  const statusDist = dict.DICTS.ms_solve_status.map((x) => ({ code: x.code, label: x.label, count: solves.filter((s) => s.status === x.code).length }));
  const stuck = db.all(`SELECT s.member_id, m.name, COUNT(*) AS unsolved FROM ms_solve s JOIN mem_member m ON m.id=s.member_id AND m.is_deleted=0
      WHERE s.round_id=? AND s.is_solved=0 AND s.is_deleted=0 GROUP BY s.member_id ORDER BY unsolved DESC LIMIT 10`, [r.id]);
  const withBoth = results.filter((x) => x.member_id && x.rank_orig && x.rank_camp);
  const avgGap = withBoth.length ? Number((withBoth.reduce((a, x) => a + (x.rank_orig - x.rank_camp), 0) / withBoth.length).toFixed(1)) : null;
  return ok(res, {
    round: { id: r.id, round_no: r.round_no, contest_date: r.contest_date, statusLabel: dict.dictLabel('ms_round_status', r.status) },
    members: results.filter((x) => x.member_id).length, outerPlayers: results.filter((x) => !x.member_id).length,
    avgSolved: solves.length ? Number((solves.filter((x) => Number(x.is_solved) === 1).length / Math.max(1, new Set(solves.map((x) => x.member_id)).size)).toFixed(2)) : 0,
    passRate, hardest: passRate.slice().sort((a, b) => a.rate - b.rate)[0] || null,
    easiest: passRate.slice().sort((a, b) => b.rate - a.rate)[0] || null,
    statusDist, stuck,
    avgCampGap: avgGap,
    solvedRate: Number(((solves.filter((x) => Number(x.is_solved) === 1).length / solves.length) * 100).toFixed(1)),
  });
}));

/* ==================================== ⑦ 补题闭环（18 楼：自动生成次日补题清单） */

router.get('/ms/makeups', auth.authMiddleware, auth.requirePerm('ms:read'), wrap((req, res) => {
  const self = req.query.mine === '1' || req.query.mine === 'true';
  const where = ['k.is_deleted=0']; const params = [];
  if (self) { where.push('k.member_id=?'); params.push(req.user.memberId || -1); }
  else if (req.query.memberId) { where.push('k.member_id=?'); params.push(Number(req.query.memberId)); }
  if (req.query.campId) { where.push('k.camp_id=?'); params.push(Number(req.query.campId)); }
  if (req.query.roundId) { where.push('k.round_id=?'); params.push(Number(req.query.roundId)); }
  if (req.query.status) { where.push('k.status=?'); params.push(req.query.status); }
  else if (req.query.unfinished === '1') { where.push("k.status IN ('pending','doing','overdue')"); }
  if (req.query.overdue === '1') { where.push("k.status<>'verified' AND k.deadline IS NOT NULL AND k.deadline<?"); params.push(today()); }
  const rows = db.all(`SELECT k.*, m.name, m.student_no, r.round_no, r.contest_date, s.name AS series_name FROM ms_makeup k
      JOIN mem_member m ON m.id=k.member_id AND m.is_deleted=0
      LEFT JOIN ms_round r ON r.id=k.round_id LEFT JOIN ms_series s ON s.id=r.series_id
      WHERE ${where.join(' AND ')} ORDER BY CASE k.status WHEN 'overdue' THEN 0 WHEN 'pending' THEN 1 WHEN 'doing' THEN 2 ELSE 3 END, k.deadline, k.id`, params);
  const overdue = rows.filter((x) => x.status !== 'verified' && x.deadline && x.deadline < today()).length;
  return ok(res, {
    total: rows.length,
    byStatus: dict.DICTS.ms_makeup_status.map((x) => ({ code: x.code, label: x.label, count: rows.filter((r) => r.status === x.code).length })),
    overdue,
    list: rows.map((x) => ({
      ...x, statusLabel: dict.dictLabel('ms_makeup_status', x.status), sourceLabel: dict.dictLabel('ms_makeup_source', x.source),
      daysLeft: x.deadline ? Math.ceil((Date.parse(x.deadline) - Date.parse(today())) / 864e5) : null,
      isOverdue: x.status !== 'verified' && x.deadline ? x.deadline < today() : false,
    })),
  });
}));

/**
 * 由本场未通过题目自动生成补题清单（18 楼原话：这是实际集训中最费人工的环节）。
 * 默认截止 = 开赛日次日；同一会员同一题不重复生成；未提交（none）同样进清单。
 */
router.post('/ms/rounds/:rid/makeups/generate', auth.authMiddleware, auth.requirePerm('ms:manage'), wrap((req, res) => {
  const r = roundOf(req.params.rid);
  const unsolved = db.all('SELECT * FROM ms_solve WHERE round_id=? AND is_solved=0 AND is_deleted=0', [r.id]);
  if (!unsolved.length) throw new ApiError('本场没有「未通过」的逐题明细：请先导入含题号列的榜单，或人工补录明细', 40245);
  dateField(req.body.deadline, '补题截止日期');
  const deadline = validDate(req.body.deadline) ? String(req.body.deadline) : dayPlus(r.contest_date, 1);
  /* 题目标题优先取本行，取不到时回看本场同题号的其他明细行（CSV 导入不带标题，靠种子/人工补录的标题兜底），
     否则生成的补题项没有题目标题，后续同步错题本会匹配不到题库题目 */
  const titleOf = (x) => x.prob_title
    || db.value("SELECT prob_title FROM ms_solve WHERE round_id=? AND prob_code=? AND prob_title IS NOT NULL AND prob_title<>'' ORDER BY id DESC LIMIT 1", [r.id, x.prob_code])
    || null;
  const created = []; const skipped = []; const notified = new Set();
  db.tx(() => {
    unsolved.forEach((x) => {
      const dup = db.get('SELECT id FROM ms_makeup WHERE member_id=? AND prob_code=? AND IFNULL(round_id,0)=? AND is_deleted=0', [x.member_id, x.prob_code, r.id]);
      if (dup) { skipped.push({ id: dup.id, member_id: x.member_id, prob_code: x.prob_code }); return; }
      notified.add(x.member_id);
      created.push(db.insert('ms_makeup', {
        camp_id: r.camp_id, round_id: r.id, member_id: x.member_id, prob_code: x.prob_code, prob_title: titleOf(x),
        judge_link: r.contest_url, source: 'auto_round', status: 'pending', deadline,
        note: `第 ${r.round_no} 场未通过（${dict.dictLabel('ms_solve_status', x.status || 'none')}，提交 ${x.attempts || 0} 次）`,
      }, req.user));
    });
  });
  const ids = [...notified];
  if (ids.length) notify.push({ memberIds: ids, title: `补题任务：第 ${r.round_no} 场`, content: `你有未通过题目已列入补题清单，截止 ${deadline}，完成并在系统里标记「已补通过」后由教练核验。`, msgType: 'task', bizRef: `ms_round:${r.id}`, sender: req.user.name });
  audit.log(req.user, 'CREATE', 'ms', r.id, { after: { created: created.length, skipped: skipped.length, deadline }, summary: `生成第 ${r.round_no} 场补题清单 ${created.length} 条` }, req);
  return ok(res, { created, skipped, deadline, unsolvedTotal: unsolved.length, members: ids.length });
}));

router.post('/ms/makeups', auth.authMiddleware, auth.requirePerm('ms:manage'), wrap((req, res) => {
  const rows = Array.isArray(req.body.rows) ? req.body.rows : [req.body];
  const created = []; const skipped = [];
  db.tx(() => {
    rows.forEach((x) => {
      required(x, ['member_id', 'prob_code']);
      memberOf(x.member_id);
      const src = x.source || 'manual';
      dict.validate('ms_makeup_source', src);
      if (x.round_id) roundOf(x.round_id);
      dateField(x.deadline, '补题截止日期');
      const dup = db.get('SELECT id FROM ms_makeup WHERE member_id=? AND prob_code=? AND IFNULL(round_id,0)=? AND is_deleted=0', [x.member_id, String(x.prob_code).toUpperCase(), x.round_id || 0]);
      if (dup && !req.body.overwrite) { skipped.push({ id: dup.id, member_id: x.member_id, prob_code: x.prob_code }); return; }
      const data = {
        camp_id: x.camp_id || (x.round_id ? db.value('SELECT camp_id FROM ms_round WHERE id=?', [x.round_id]) : null),
        round_id: x.round_id || null, member_id: x.member_id, prob_code: String(x.prob_code).toUpperCase(),
        prob_title: x.prob_title || null, judge_link: x.judge_link || null, source: src,
        status: 'pending', deadline: x.deadline || dayPlus(today(), 1), note: x.note || null,
      };
      if (dup) { db.update('ms_makeup', dup.id, data, req.user); created.push(dup.id); } else created.push(db.insert('ms_makeup', data, req.user));
    });
  });
  return ok(res, { created, skipped, total: Number(db.value("SELECT COUNT(*) AS c FROM ms_makeup WHERE is_deleted=0 AND status<>'verified'") || 0) });
}));

/** 状态流转：未开始→进行中→已补通过→已核验；核验只能由教练/部长做（19 楼状态流） */
const MAKEUP_FLOW = { pending: ['doing', 'solved', 'overdue'], doing: ['solved', 'pending', 'overdue'], overdue: ['doing', 'solved'], solved: ['verified', 'doing'], verified: [] };
router.patch('/ms/makeups/:id', auth.authMiddleware, wrap((req, res) => {
  const k = one(db.get('SELECT * FROM ms_makeup WHERE id=? AND is_deleted=0', [req.params.id]), '补题记录不存在');
  const mine = k.member_id === req.user.memberId;
  if (!mine && !auth.roleCan(req.user.role, 'ms:manage')) throw new ApiError('只能更新自己的补题记录', 403, 403);
  const data = {};
  if (req.body.status) {
    dict.validate('ms_makeup_status', req.body.status);
    if (!(MAKEUP_FLOW[k.status] || []).includes(req.body.status)) {
      throw new ApiError(`补题状态不能从「${dict.dictLabel('ms_makeup_status', k.status)}」改为「${dict.dictLabel('ms_makeup_status', req.body.status)}」${(MAKEUP_FLOW[k.status] || []).length ? '，可改为：' + (MAKEUP_FLOW[k.status] || []).map((x) => dict.dictLabel('ms_makeup_status', x)).join('、') : '（已核验不可回改）'}`, 40242);
    }
    if (req.body.status === 'verified') {
      if (mine && !auth.roleCan(req.user.role, 'ms:manage')) throw new ApiError('「已核验」需由教练或部长操作', 40252, 403);
      data.verified_by = req.user.name; data.verified_at = now();
    }
    if (req.body.status === 'solved') {
      if (!req.body.solution_ref && !k.solution_ref) throw new ApiError('标记「已补通过」请附题解或提交记录引用（solution_ref），否则无法核验', 40252);
      data.solved_at = now();
    }
    data.status = req.body.status;
  }
  ['prob_title', 'judge_link', 'deadline', 'note'].forEach((x) => { if (req.body[x] !== undefined) data[x] = req.body[x]; });
  if (req.body.solution_ref !== undefined) {
    if (Number(k.status === 'verified') === 1) throw new ApiError('已核验的补题记录不可再改题解，请新建一条', 40252);
    data.solution_ref = req.body.solution_ref;
  }
  noField(data);
  db.update('ms_makeup', k.id, data, req.user);
  if (data.status === 'solved') notify.pushToRoles({ roles: ['coach', 'president'], title: '补题待核验', content: `${(db.get('SELECT name FROM mem_member WHERE id=?', [k.member_id]) || {}).name} 已补通过 ${k.prob_code}${k.prob_title ? '（' + k.prob_title + '）' : ''}，请核验题解。`, msgType: 'task', bizRef: `ms_makeup:${k.id}`, sender: req.user.name });
  return ok(res, { id: k.id, status: data.status || k.status, changed: Object.keys(data) });
}));

/** 同步进错题本（qb_wrong_book 复用，避免两处各记一份） */
router.post('/ms/makeups/:id/sync-wrongbook', auth.authMiddleware, wrap((req, res) => {
  const k = one(db.get('SELECT * FROM ms_makeup WHERE id=? AND is_deleted=0', [req.params.id]), '补题记录不存在');
  if (k.wrong_book_id && db.get('SELECT id FROM qb_wrong_book WHERE id=? AND is_deleted=0', [k.wrong_book_id])) return ok(res, { id: k.id, wrong_book_id: k.wrong_book_id, created: false, note: '已在错题本中' });
  const exact = (t) => (t ? Number(db.value('SELECT id FROM qb_problem WHERE title=? AND is_deleted=0', [t]) || 0) : 0);
  // 自动生成的题目标题带「A：」前缀，先精确匹配，再剥掉题号前缀匹配，最后按标题模糊匹配
  const clean = String(k.prob_title || '').replace(/^[A-Za-z]\d{0,3}\s*[：:]\s*/, '').trim();
  const pid = exact(k.prob_title) || exact(clean)
    || (clean ? Number(db.value('SELECT id FROM qb_problem WHERE title LIKE ? AND is_deleted=0', [`%${clean}%`]) || 0) : 0);
  if (!pid) throw new ApiError('该补题项未关联系统内题目（prob_title 与题库标题不一致），无法入错题本', 40245);
  const dup = db.get('SELECT id FROM qb_wrong_book WHERE member_id=? AND problem_id=? AND is_deleted=0', [k.member_id, pid]);
  let bookId;
  db.tx(() => {
    if (dup) { db.update('qb_wrong_book', dup.id, { wrong_count: Number(db.value('SELECT wrong_count FROM qb_wrong_book WHERE id=?', [dup.id]) || 1) + 1, last_wrong_at: now(), source: 'ms_makeup', note: k.note || db.value('SELECT note FROM qb_wrong_book WHERE id=?', [dup.id]) }, req.user); bookId = dup.id; }
    else bookId = db.insert('qb_wrong_book', { member_id: k.member_id, problem_id: pid, wrong_count: 1, first_wrong_at: now(), last_wrong_at: now(), wrong_reason: 'contest_unsolved', note: `多校赛补题：${k.prob_code}`, source: 'ms_makeup', is_mastered: k.status === 'verified' ? 1 : 0, mastered_at: k.status === 'verified' ? now() : null }, req.user);
    db.update('ms_makeup', k.id, { wrong_book_id: bookId }, req.user);
  });
  return ok(res, { id: k.id, wrong_book_id: bookId, created: !dup });
}));

/** 完成率与排行榜（39/44/35/18/10/17/22/7/4 楼：题单与补题管理是最高频新增项之一） */
router.get('/ms/makeups/stats', auth.authMiddleware, auth.requirePerm('ms:read'), wrap((req, res) => {
  const campId = req.query.campId ? Number(req.query.campId) : null;
  const roundId = req.query.roundId ? Number(req.query.roundId) : null;
  const where = ['k.is_deleted=0']; const params = [];
  if (campId) { where.push('k.camp_id=?'); params.push(campId); }
  if (roundId) { where.push('k.round_id=?'); params.push(roundId); }
  const rows = db.all(`SELECT k.*, m.name, m.tier FROM ms_makeup k JOIN mem_member m ON m.id=k.member_id AND m.is_deleted=0 WHERE ${where.join(' AND ')}`, params);
  const per = {};
  rows.forEach((x) => {
    const p = per[x.member_id] = per[x.member_id] || { member_id: x.member_id, name: x.name, tier: x.tier, total: 0, done: 0, verified: 0, overdue: 0 };
    p.total += 1;
    if (['solved', 'verified'].includes(x.status)) p.done += 1;
    if (x.status === 'verified') p.verified += 1;
    if (x.status !== 'verified' && x.deadline && x.deadline < today()) p.overdue += 1;
  });
  const list = Object.values(per).map((x) => ({ ...x, tierLabel: dict.dictLabel('member_tier', x.tier), rate: x.total ? Number(((x.done / x.total) * 100).toFixed(1)) : 0 })).sort((a, b) => b.verified - a.verified || b.rate - a.rate);
  const byProb = {};
  rows.forEach((x) => {
    const p = byProb[x.prob_code] = byProb[x.prob_code] || { prob_code: x.prob_code, prob_title: x.prob_title, total: 0, solved: 0 };
    p.total += 1; if (['solved', 'verified'].includes(x.status)) p.solved += 1;
  });
  return ok(res, {
    scope: { campId, roundId }, items: rows.length, people: list.length,
    overallRate: rows.length ? Number((rows.filter((x) => ['solved', 'verified'].includes(x.status)).length / rows.length * 100).toFixed(1)) : 0,
    overdueCount: rows.filter((x) => x.status !== 'verified' && x.deadline && x.deadline < today()).length,
    leaderboard: list.map((x, i) => ({ rank: i + 1, ...x })),
    byProblem: Object.values(byProb).map((x) => ({ ...x, rate: x.total ? Number((x.solved / x.total * 100).toFixed(1)) : 0 })).sort((a, b) => a.rate - b.rate).slice(0, 15),
  });
}));

/** 逾期扫描（幂等）：把过截止未完成的置为 overdue 并推送，可挂外部 cron */
router.post('/ms/makeups/scan-overdue', auth.authMiddleware, auth.requirePerm('ms:manage'), wrap((req, res) => {
  const rows = db.all("SELECT * FROM ms_makeup WHERE status IN ('pending','doing') AND deadline IS NOT NULL AND deadline<? AND is_deleted=0", [today()]);
  const hit = [];
  db.tx(() => rows.forEach((x) => {
    db.update('ms_makeup', x.id, { status: 'overdue', note: `${x.note || ''}；截止 ${x.deadline} 未完成`.trim() }, req.user);
    hit.push(x.id);
    const seen = db.get('SELECT id FROM sys_remind_log WHERE scene=? AND biz_id=? AND member_id=? AND node=? AND is_deleted=0', ['ms_makeup', x.round_id || 0, x.member_id, 'overdue']);
    if (!seen) {
      notify.push({ memberIds: [x.member_id], title: '补题已逾期', content: `题号 ${x.prob_code}${x.prob_title ? '（' + x.prob_title + '）' : ''} 截止 ${x.deadline} 仍未通过，请尽快完成或说明情况。`, msgType: 'task', bizRef: `ms_makeup:${x.id}`, sender: req.user.name });
      db.insert('sys_remind_log', { scene: 'ms_makeup', biz_id: x.round_id || 0, member_id: x.member_id, node: 'overdue', sent_at: now(), channel: 'inner' }, req.user);
    }
  }));
  audit.log(req.user, 'NOTIFY', 'ms', null, { after: { marked: hit.length }, summary: `补题逾期扫描置位 ${hit.length} 条` }, req);
  return ok(res, { marked: hit.length, ids: hit, date: today() });
}));

/* ==================================== ⑧ 赛后复盘（18 楼：008 并入 006 后留档） */

router.get('/ms/reviews', auth.authMiddleware, auth.requirePerm('ms:read'), wrap((req, res) => {
  const where = ['v.is_deleted=0']; const params = [];
  ['roundId:round_id', 'campId:camp_id', 'memberId:member_id', 'teamId:team_id'].forEach((pair) => {
    const [q, col] = pair.split(':');
    if (req.query[q]) { where.push(`v.${col}=?`); params.push(Number(req.query[q])); }
  });
  if (req.query.level) { where.push('v.level=?'); params.push(req.query.level); }
  const rows = db.all(`SELECT v.*, m.name AS member_name, t.name AS team_name, r.round_no, s.name AS series_name
      FROM ms_review v LEFT JOIN mem_member m ON m.id=v.member_id LEFT JOIN team_team t ON t.id=v.team_id
      LEFT JOIN ms_round r ON r.id=v.round_id LEFT JOIN ms_series s ON s.id=r.series_id
      WHERE ${where.join(' AND ')} ORDER BY v.review_date DESC, v.id DESC`, params);
  return ok(res, { total: rows.length, list: rows.map((x) => ({ ...x, levelLabel: dict.dictLabel('ms_review_level', x.level) })) });
}));

router.post('/ms/reviews', auth.authMiddleware, auth.requirePerm('ms:read'), wrap((req, res) => {
  required(req.body, ['content']);
  dateField(req.body.review_date, '复盘日期');
  const level = req.body.level || (req.body.member_id ? 'personal' : 'round');
  dict.validate('ms_review_level', level);
  /* 个人复盘归属：显式传 member_id 就按传入值（0/空等非法值一律 40253）；
     未传则默认记在本人名下——会员端就是「我自己写复盘」，不该因为没带 id 被拦死。
     代他人写个人复盘需要 ms:manage，防止冒名往别人账下塞复盘。 */
  let personalMemberId = null;
  if (level === 'personal') {
    const explicit = req.body.member_id !== undefined && req.body.member_id !== null && req.body.member_id !== '';
    personalMemberId = explicit ? Number(req.body.member_id) : Number(req.user.memberId || 0);
    if (!Number.isInteger(personalMemberId) || personalMemberId <= 0) throw new ApiError('个人复盘必须指定会员（登录账号未绑定会员号时，请显式传 member_id）', 40253);
    memberOf(personalMemberId);
    if (personalMemberId !== Number(req.user.memberId) && !auth.roleCan(req.user.role, 'ms:manage')) throw new ApiError('代他人写个人复盘需要 ms:manage 权限', 403, 403);
  }
  if (level === 'team' && !req.body.team_id) throw new ApiError('队伍复盘必须指定队伍', 40253);
  if (req.body.round_id) roundOf(req.body.round_id);
  const dup = db.get('SELECT id FROM ms_review WHERE IFNULL(round_id,0)=? AND level=? AND IFNULL(team_id,0)=? AND IFNULL(member_id,0)=? AND is_deleted=0',
    [req.body.round_id || 0, level, req.body.team_id || 0, personalMemberId || 0]);
  if (dup && !req.body.overwrite) throw new ApiError('该场次的同级复盘已存在，需要修改请走 PATCH 或传 overwrite=1', 40243);
  const data = {
    round_id: req.body.round_id || null, camp_id: req.body.camp_id || (req.body.round_id ? db.value('SELECT camp_id FROM ms_round WHERE id=?', [req.body.round_id]) : null),
    level, team_id: req.body.team_id || null,
    member_id: personalMemberId,
    title: req.body.title || null, content: req.body.content, problem_focus: req.body.problem_focus || null,
    next_action: req.body.next_action || null, author: req.user.name, review_date: req.body.review_date || today(),
  };
  const id = dup ? (db.update('ms_review', dup.id, data, req.user), dup.id) : db.insert('ms_review', data, req.user);
  audit.log(req.user, 'CREATE', 'ms', id, { after: { level, round_id: data.round_id }, summary: `提交${dict.dictLabel('ms_review_level', level)}复盘` }, req);
  return ok(res, { id, level, member_id: personalMemberId, round_id: data.round_id, updated: !!dup });
}));

router.patch('/ms/reviews/:vid', auth.authMiddleware, wrap((req, res) => {
  const v = one(db.get('SELECT * FROM ms_review WHERE id=? AND is_deleted=0', [req.params.vid]), '复盘记录不存在');
  const mine = v.member_id === req.user.memberId || v.author === req.user.name;
  if (!mine && !auth.roleCan(req.user.role, 'ms:manage')) throw new ApiError('只能修改自己的复盘记录', 403, 403);
  const data = {};
  ['title', 'content', 'problem_focus', 'next_action', 'review_date', 'team_id', 'member_id'].forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  noField(data);
  db.update('ms_review', v.id, data, req.user);
  return ok(res, { id: v.id, changed: Object.keys(data) });
}));

router.delete('/ms/reviews/:vid', auth.authMiddleware, wrap((req, res) => {
  const v = one(db.get('SELECT * FROM ms_review WHERE id=? AND is_deleted=0', [req.params.vid]), '复盘记录不存在');
  if (v.author !== req.user.name && !auth.roleCan(req.user.role, 'ms:manage')) throw new ApiError('只能删除自己写的复盘', 403, 403);
  db.softDelete('ms_review', v.id, req.user);
  return ok(res, { id: v.id });
}));

/* ==================================== ⑧+ 报名截止 / 补题逾期 催办扫描
 * 008_summer.sql 文件头第 3 条「报名截止与催办」声明复用 sys_remind_log（scene=ms_reg），
 * 字典 ct_remind_scene 也已备好 ms_reg / ms_makeup 两个场景码，但运行时一直没有任何接口往里写，
 * 只有 seed 造的两条样例——页面上「已催过几次」永远是静态数。此处补齐，口径与主题 6
 * /contests/:id/reminders/scan、本域 /camps/:id/fee-reminders/scan 完全一致：
 * 无定时器、幂等扫描、(scene,biz_id,member_id,node) 唯一键去重、写 NOTIFY 审计。
 */
router.post('/ms/rounds/:rid/reminders/scan', auth.authMiddleware, auth.requirePerm('ms:manage'), wrap((req, res) => {
  const r = roundOf(req.params.rid);
  /* 场景与节点先校验：否则「未进入催办窗口」的早退会把非法入参一起放过去（主题 6 踩过的坑） */
  const scenes = Array.isArray(req.body.scenes) && req.body.scenes.length ? req.body.scenes : ['ms_reg', 'ms_makeup'];
  scenes.forEach((s) => dict.validate('ct_remind_scene', s));
  const nodes = (Array.isArray(req.body.nodes) && req.body.nodes.length ? req.body.nodes : [3, 1]).map(Number);
  if (!nodes.every((n) => Number.isFinite(n) && n >= 0)) throw new ApiError('催办节点 nodes 必须是非负整数数组', 40255);
  const forced = req.body.ignore_window === true || Number(req.body.ignore_window) === 1;
  const left = r.reg_deadline ? Math.ceil((Date.parse(r.reg_deadline) - Date.parse(today())) / 864e5) : null;
  if (scenes.includes('ms_reg') && left === null) throw new ApiError('该场次未设置报名截止时间，无法按截止日催办', 40254);
  const node = forced || left === null ? Math.max(...nodes) : nodes.find((n) => left <= n);
  if (!forced && node === undefined && left > 0) {
    return ok(res, { round: { id: r.id, round_no: r.round_no, reg_deadline: r.reg_deadline }, sent: 0, reason: `距报名截止还有 ${left} 天，未进入催办窗口（可传 ignore_window=1 手动补发）` });
  }
  const series = db.get('SELECT name FROM ms_series WHERE id=?', [r.series_id]) || {};
  const title = `第 ${r.round_no} 场（${series.name || '多校联赛'}）`;
  const roster = rosterOf(r.camp_id);
  const out = {};
  let total = 0;
  db.tx(() => {
    scenes.forEach((scene) => {
      let targets = []; let content = ''; let tag = '';
      if (scene === 'ms_reg') {
        if (!roster.ids.length) { out[scene] = { targets: 0, sent: 0, duplicated: 0, reason: `营期未配置名单（roster source=${roster.source}），无可催对象` }; return; }
        tag = left <= 0 ? 'reg_closed' : `reg_deadline_${node}`;
        content = left <= 0
          ? `${title} 报名已于 ${r.reg_deadline} 截止；如仍需参赛请联系领队走补录。`
          : `${title} 报名截止 ${r.reg_deadline}（还剩 ${Math.max(left, 0)} 天），开赛 ${r.contest_date} ${r.start_time || ''}，请尽快在系统内确认报名并核对 OJ 账号。`;
        const ph = roster.ids.map(() => '?').join(',');
        targets = db.all(`SELECT m.id FROM mem_member m WHERE m.id IN (${ph}) AND m.is_deleted=0 AND m.member_status='active'
            AND NOT EXISTS (SELECT 1 FROM ms_registration g WHERE g.round_id=? AND g.member_id=m.id AND g.status<>'cancelled' AND g.is_deleted=0)`, [...roster.ids, r.id]);
      } else {
        tag = 'makeup_pending';
        targets = db.all(`SELECT DISTINCT k.member_id AS id FROM ms_makeup k WHERE k.round_id=? AND k.status IN ('pending','doing','overdue')
            AND k.member_id IS NOT NULL AND k.is_deleted=0`, [r.id]);
        content = `${title} 你还有未完成的补题（含逾期项），请在下一场开赛前处理完，否则会影响 ⑧ 补题完成率与个人榜单。`;
      }
      let sent = 0; let dup = 0;
      targets.forEach((t) => {
        const hit = db.get('SELECT id FROM sys_remind_log WHERE scene=? AND biz_id=? AND member_id=? AND node=? AND is_deleted=0', [scene, r.id, t.id, tag]);
        if (hit) { dup += 1; return; }
        notify.push({ memberIds: [t.id], title: scene === 'ms_reg' ? `报名截止提醒：${title}` : `补题催办：${title}`, content, msgType: 'camp', bizRef: `remind:${scene}:${r.id}`, sender: req.user.name });
        db.insert('sys_remind_log', { scene, biz_id: r.id, member_id: t.id, node: tag, sent_at: now(), channel: 'inner' }, req.user);
        sent += 1;
      });
      out[scene] = { targets: targets.length, sent, duplicated: dup, node: tag };
      total += sent;
    });
  });
  audit.log(req.user, 'NOTIFY', 'ms_round', r.id, { after: { out, node }, summary: `多校赛催办 ${total} 人次` }, req);
  return ok(res, { round: { id: r.id, round_no: r.round_no, reg_deadline: r.reg_deadline, leftDays: left }, node, items: out, pushed: total, sent: total });
}));

/* ==================================== ⑨ 治理台首屏与数据看板 */

router.get('/ms/summary', auth.authMiddleware, auth.requirePerm('ms:read'), wrap((req, res) => {
  const cnt = (sql, p) => Number(db.value(sql, p) || 0);
  const series = cnt('SELECT COUNT(*) AS c FROM ms_series WHERE is_deleted=0');
  const rounds = db.all('SELECT * FROM ms_round WHERE is_deleted=0 ORDER BY contest_date');
  const upcoming = rounds.filter((r) => r.contest_date >= today() && ['unopened', 'running'].includes(r.status));
  const pending = rounds.filter((r) => r.status === 'finished' && !cnt('SELECT COUNT(*) AS c FROM ms_result WHERE round_id=? AND is_deleted=0', [r.id]));
  const active = cnt("SELECT COUNT(*) AS c FROM mem_member WHERE member_status='active' AND is_deleted=0");
  const bound = cnt('SELECT COUNT(DISTINCT member_id) AS c FROM ms_account WHERE is_deleted=0');
  const makeupPending = cnt("SELECT COUNT(*) AS c FROM ms_makeup WHERE status IN ('pending','doing','overdue') AND is_deleted=0");
  return ok(res, {
    items: [
      { no: '①', name: '联赛系列', count: series, ok: series > 0, note: `${cnt('SELECT COUNT(*) AS c FROM ms_series WHERE status=\'ongoing\' AND is_deleted=0')} 个进行中` },
      { no: '②', name: '场次与赛程', count: rounds.length, ok: rounds.length > 0, note: `未来 ${upcoming.length} 场，冲突 ${rounds.filter((r) => findConflict(r, { campId: r.camp_id }).length).length} 处` },
      { no: '③', name: 'OJ 账号绑定', count: bound, ok: bound > 0, note: `在册 ${active} 人，覆盖 ${(bound / Math.max(1, active) * 100).toFixed(0)}%` },
      { no: '④', name: '场次报名', count: cnt("SELECT COUNT(*) AS c FROM ms_registration WHERE is_deleted=0 AND status<>'cancelled'"), ok: true, note: `待确认 ${cnt("SELECT COUNT(*) AS c FROM ms_registration WHERE is_deleted=0 AND status='pending'")} 人` },
      { no: '⑤', name: '成绩（人工+导入）', count: cnt('SELECT COUNT(*) AS c FROM ms_result WHERE is_deleted=0'), ok: true, note: `导入 ${cnt("SELECT COUNT(*) AS c FROM ms_result WHERE source='import' AND is_deleted=0")} 条 / 待录入 ${pending.length} 场` },
      { no: '⑥', name: '逐题明细', count: cnt('SELECT COUNT(*) AS c FROM ms_solve WHERE is_deleted=0'), ok: true, note: `未过 ${cnt('SELECT COUNT(*) AS c FROM ms_solve WHERE is_solved=0 AND is_deleted=0')} 题` },
      { no: '⑦', name: '补题闭环', count: cnt('SELECT COUNT(*) AS c FROM ms_makeup WHERE is_deleted=0'), ok: true, note: `未完成 ${makeupPending} 条，逾期 ${cnt("SELECT COUNT(*) AS c FROM ms_makeup WHERE status='overdue' AND is_deleted=0")} 条` },
      { no: '⑧', name: '赛后复盘', count: cnt('SELECT COUNT(*) AS c FROM ms_review WHERE is_deleted=0'), ok: cnt('SELECT COUNT(*) AS c FROM ms_review WHERE is_deleted=0') > 0 },
      { no: '⑨', name: '导入批次', count: cnt('SELECT COUNT(*) AS c FROM ms_import_batch WHERE is_deleted=0'), ok: true, note: `已回滚 ${cnt('SELECT COUNT(*) AS c FROM ms_import_batch WHERE rolled_back=1 AND is_deleted=0')} 批` },
      { no: '⑩', name: '催办记录', count: cnt("SELECT COUNT(*) AS c FROM sys_remind_log WHERE scene='ms_reg' AND is_deleted=0"), ok: true },
    ],
    upcoming: upcoming.slice(0, 5).map((r) => ({ id: r.id, name: db.value('SELECT name FROM ms_series WHERE id=?', [r.series_id]), round_no: r.round_no, date: r.contest_date, deadline: r.reg_deadline, daysLeft: Math.ceil((Date.parse(r.contest_date) - Date.parse(today())) / 864e5) })),
    pendingResultRounds: pending.map((r) => ({ id: r.id, round_no: r.round_no, date: r.contest_date })),
  });
}));

/** 数据看板（13 楼：平均排名趋势 / 出勤率 / 补题完成率；此处给联赛侧） */
router.get('/ms/dashboard', auth.authMiddleware, auth.requirePerm('ms:read'), wrap((req, res) => {
  const campId = req.query.campId ? Number(req.query.campId) : null;
  const where = ['x.is_deleted=0']; const params = [];
  if (campId) { where.push('d.camp_id=?'); params.push(campId); }
  const rows = db.all(`SELECT x.*, d.round_no, d.contest_date, s.name AS series_name FROM ms_result x
      JOIN ms_round d ON d.id=x.round_id JOIN ms_series s ON s.id=d.series_id WHERE ${where.join(' AND ')}`, params);
  const byRound = {};
  rows.forEach((x) => {
    const k = x.round_id;
    const g = byRound[k] = byRound[k] || { round_id: k, round_no: x.round_no, contest_date: x.contest_date, series_name: x.series_name, ranks: [], solved: [], members: 0, outer: 0 };
    if (x.member_id) { g.members += 1; if (x.rank_camp) g.ranks.push(x.rank_camp); if (x.solved !== null && x.solved !== undefined) g.solved.push(x.solved); } else g.outer += 1;
  });
  const trend = Object.values(byRound).sort((a, b) => a.contest_date.localeCompare(b.contest_date)).map((g) => ({
    round_id: g.round_id, round_no: g.round_no, contest_date: g.contest_date, series_name: g.series_name,
    avgCampRank: g.ranks.length ? Number((g.ranks.reduce((a, b) => a + b, 0) / g.ranks.length).toFixed(1)) : null,
    avgSolved: g.solved.length ? Number((g.solved.reduce((a, b) => a + b, 0) / g.solved.length).toFixed(2)) : null,
    members: g.members, outerPlayers: g.outer,
    bestRank: g.ranks.length ? Math.min(...g.ranks) : null,
  }));
  const perMember = {};
  rows.filter((x) => x.member_id).forEach((x) => {
    const p = perMember[x.member_id] = perMember[x.member_id] || { member_id: x.member_id, rounds: [], ratingChange: 0, bestRank: null, totalSolved: 0 };
    p.rounds.push({ round_no: x.round_no, contest_date: x.contest_date, rank_camp: x.rank_camp, rank_orig: x.rank_orig, solved: x.solved, rating_change: x.rating_change });
    p.ratingChange += Number(x.rating_change || 0);
    if (x.rank_camp && (p.bestRank === null || x.rank_camp < p.bestRank)) p.bestRank = x.rank_camp;
    p.totalSolved += Number(x.solved || 0);
  });
  const mids = Object.keys(perMember).map(Number);
  const names = mids.length ? db.all(`SELECT id,name,tier FROM mem_member WHERE id IN (${mids.map(() => '?').join(',')})`, mids) : [];
  const makeup = db.all(`SELECT member_id, COUNT(*) AS total, SUM(CASE WHEN status IN ('solved','verified') THEN 1 ELSE 0 END) AS done FROM ms_makeup WHERE is_deleted=0 ${campId ? 'AND camp_id=?' : ''} GROUP BY member_id`, campId ? [campId] : []);
  return ok(res, {
    scope: { campId }, rounds: trend.length,
    trend,
    members: names.map((n) => {
      const p = perMember[n.id];
      return { ...n, tierLabel: dict.dictLabel('member_tier', n.tier), played: p.rounds.length, ratingChange: p.ratingChange, bestRank: p.bestRank, totalSolved: p.totalSolved, rounds: p.rounds.sort((a, b) => a.contest_date.localeCompare(b.contest_date)) };
    }).sort((a, b) => b.totalSolved - a.totalSolved),
    makeupRate: makeup.map((x) => {
      const n = names.find((y) => y.id === x.member_id) || db.get('SELECT id,name FROM mem_member WHERE id=?', [x.member_id]) || { name: '—' };
      return { member_id: x.member_id, name: n.name, total: x.total, done: x.done, rate: x.total ? Number((x.done / x.total * 100).toFixed(1)) : 0 };
    }).sort((a, b) => b.rate - a.rate),
    ratingTrend: Object.values(perMember).map((p, i) => ({ member_id: mids[i], change: p.ratingChange })).sort((a, b) => b.change - a.change).slice(0, 10),
  });
}));

module.exports = router;
