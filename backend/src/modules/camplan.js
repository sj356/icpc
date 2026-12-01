/**
 * W15 集训域增强 C（来源：学习通《UML与软件工程建模》主题讨论 4「寒假集训管理」50 条回复）
 *   功能⑥ 计划版本留痕与模板复用   22/50 楼（改计划要有记录）+ 7/50 楼（往年计划直接复制）
 *   功能① 集训模拟赛打包           39/50 楼（新增呼声第一：报名/封榜/榜单/讲评要挂在营期下）
 *   功能⑦ 每日训练小结             25/50 楼（每日产出要在营期内可查，不只留在周报）
 *   功能⑨ 报名候补与拒绝原因       18/50 楼（名额满要有候补队列，被刷要知道原因）
 *
 * 设计取舍：
 *  - 版本快照只存"计划 + 课表"这部分可回滚的内容（camp_plan_version.snapshot），
 *    回滚是覆盖当前课表并留新版本号，不是删历史（第 22 楼诉求就是历史可追溯）；
 *  - 模拟赛不自建第二套赛制引擎，仍复用 qb_mock_paper + trn_assignment（主题 2 已实现的
 *    封榜/榜单/罚时），本模块只补"归属营期 + 第几场 + 赛后讲评要点 + 营内总榜"；
 *  - 每日小结复用 trn_review，kind='day' 并带 camp_id/day_no，避免再建一张内容表；
 *  - 候补不做自动顶替：名额空出后由教练手动 promote，避免"半夜自动录取"引发的争议。
 */
const express = require('express');
const db = require('../core/db');
const { ok, wrap, required, one, ApiError } = require('../core/http');
const auth = require('../core/auth');
const audit = require('../core/audit');
const dict = require('../core/dict');
const notify = require('../core/notify');

const router = express.Router();
const nowStr = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const pj = (v, dft) => { try { return v ? JSON.parse(v) : (dft === undefined ? null : dft); } catch (_) { return dft === undefined ? null : dft; } };

function campOf(id) {
  return one(db.get('SELECT * FROM camp_camp WHERE id=? AND is_deleted=0', [id]), '集训营期不存在');
}

/* ==================================== 功能⑥ 计划版本留痕与模板复用 */

function planSnapshot(c) {
  const sch = db.all(`SELECT s.*, m.name AS teacher_name FROM camp_schedule s
      LEFT JOIN mem_member m ON m.id=s.teacher_member_id
      WHERE s.camp_id=? AND s.is_deleted=0 ORDER BY s.camp_date, s.start_time`, [c.id]);
  return {
    camp: { id: c.id, code: c.code, name: c.name, camp_type: c.camp_type, start_date: c.start_date, end_date: c.end_date, location: c.location, quota: c.quota, room: c.room, intensity: c.intensity, checkin_slots: pj(c.checkin_slots, []), goal: c.goal, on_campus: c.on_campus, contact_note: c.contact_note },
    schedule: sch.map((s) => ({ day_no: s.day_no, camp_date: s.camp_date, start_time: s.start_time, end_time: s.end_time, course_type: s.course_type, topic: s.topic, teacher_name: s.teacher_name, room: s.room, remark: s.remark })),
  };
}

router.get('/camps/:id/versions', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const rows = db.all('SELECT * FROM camp_plan_version WHERE camp_id=? AND is_deleted=0 ORDER BY version_no DESC', [c.id]);
  return ok(res, {
    camp: c.name, currentVersion: Number(c.current_version || 0),
    list: rows.map((r) => ({ ...r, snapshot: undefined, snapshotSize: (r.snapshot || '').length, isTemplate: !!r.is_template, items: Number(r.item_count || 0) })),
    templates: db.all('SELECT * FROM camp_plan_version WHERE is_template=1 AND is_deleted=0 ORDER BY used_count DESC, id DESC')
      .map((r) => ({ id: r.id, camp_id: r.camp_id, camp: (db.get('SELECT name FROM camp_camp WHERE id=?', [r.camp_id]) || {}).name, code: r.template_code, name: r.template_name, items: Number(r.item_count || 0), used: Number(r.used_count || 0), by: r.published_by })),
  });
}));

/** 存版本（改课表前后各存一次即可形成留痕） */
router.post('/camps/:id/versions', auth.authMiddleware, auth.requirePerm('camp:schedule'), wrap((req, res) => {
  const c = campOf(req.params.id);
  required(req.body, ['change_note']);
  const snap = planSnapshot(c);
  const no = Number(db.value('SELECT MAX(version_no) AS m FROM camp_plan_version WHERE camp_id=?', [c.id]) || 0) + 1;
  const id = db.tx(() => {
    const nid = db.insert('camp_plan_version', {
      camp_id: c.id, version_no: no, title: req.body.title || `${c.name} 计划 v${no}`, change_note: req.body.change_note,
      snapshot: JSON.stringify(snap), item_count: snap.schedule.length,
      is_template: req.body.as_template ? 1 : 0,
      template_code: req.body.as_template ? db.nextCode('camp_plan_version', 'template_code', 'TPL', 3) : null,
      template_name: req.body.as_template ? (req.body.template_name || `${c.name} 课表模板`) : null,
      used_count: 0, published_by: req.user.name, published_at: nowStr(),
    }, req.user);
    db.update('camp_camp', c.id, { current_version: no }, req.user);
    return nid;
  });
  audit.log(req.user, 'CAMP_VERSION', 'camps', c.id, { after: { versionId: id, version_no: no, note: req.body.change_note, template: !!req.body.as_template }, summary: `集训计划存版 v${no}：${req.body.change_note}` }, req);
  return ok(res, { id, versionNo: no, items: snap.schedule.length, template: req.body.as_template ? { code: db.get('SELECT template_code FROM camp_plan_version WHERE id=?', [id]).template_code } : null });
}));

/** 回滚：用历史快照覆盖当前课表，并自动生成一条新版本记录 */
router.post('/camps/:id/versions/:vid/rollback', auth.authMiddleware, auth.requirePerm('camp:schedule'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const v = one(db.get('SELECT * FROM camp_plan_version WHERE id=? AND camp_id=? AND is_deleted=0', [req.params.vid, c.id]), '版本不存在');
  const snap = pj(v.snapshot, null);
  if (!snap || !Array.isArray(snap.schedule)) throw new ApiError('该版本快照损坏，无法回滚', 40160);
  const out = db.tx(() => {
    db.run('UPDATE camp_schedule SET is_deleted=1, updated_at=?, updated_by=? WHERE camp_id=? AND is_deleted=0', [nowStr(), req.user.name, c.id]);
    snap.schedule.forEach((s) => db.insert('camp_schedule', {
      camp_id: c.id, day_no: s.day_no, camp_date: s.camp_date, start_time: s.start_time, end_time: s.end_time,
      course_type: s.course_type, topic: s.topic, room: s.room, conflict: 0, remark: s.remark, teacher_member_id: null,
    }, req.user));
    const no = Number(db.value('SELECT MAX(version_no) AS m FROM camp_plan_version WHERE camp_id=?', [c.id]) || 0) + 1;
    const nid = db.insert('camp_plan_version', {
      camp_id: c.id, version_no: no, title: `${c.name} 计划 v${no}`, change_note: `回滚自 v${v.version_no}：${req.body.reason || '未填写原因'}`,
      snapshot: JSON.stringify(planSnapshot(campOf(c.id))), item_count: snap.schedule.length,
      published_by: req.user.name, published_at: nowStr(),
    }, req.user);
    db.update('camp_camp', c.id, { current_version: no }, req.user);
    return { nid, no };
  });
  audit.log(req.user, 'CAMP_ROLLBACK', 'camps', c.id, { before: { from: v.version_no }, after: { to: out.no }, summary: `课表回滚 v${v.version_no} → 新版本 v${out.no}` }, req);
  return ok(res, { restoredFrom: v.version_no, newVersion: out.no, items: snap.schedule.length });
}));

/** 从模板建营（第 7/50 楼：往年假期集训课表直接复制，改日期即可） */
router.post('/camps/from-template', auth.authMiddleware, auth.requirePerm('camp:create'), wrap((req, res) => {
  required(req.body, ['template_id', 'name', 'start_date']);
  const v = one(db.get('SELECT * FROM camp_plan_version WHERE id=? AND is_template=1 AND is_deleted=0', [req.body.template_id]), '模板不存在');
  const snap = pj(v.snapshot, null) || {};
  const days = (snap.schedule || []).map((s) => s.camp_date);
  const base = days.length ? new Date(Math.min(...days.map((d) => Date.parse(d)))) : new Date(req.body.start_date);
  const shift = Math.round((Date.parse(req.body.start_date) - base.getTime()) / 86400000);
  const campId = db.tx(() => {
    const cid = db.insert('camp_camp', {
      code: db.nextCode('camp_camp', 'code', 'CP', 4), name: req.body.name, camp_type: req.body.camp_type || snap.camp?.camp_type || 'winter',
      start_date: req.body.start_date, end_date: req.body.end_date || null,
      location: req.body.location || (snap.camp && snap.camp.location) || null, room: req.body.room || (snap.camp && snap.camp.room) || null,
      quota: req.body.quota || (snap.camp && snap.camp.quota) || 20, on_campus: req.body.on_campus === undefined ? (snap.camp ? snap.camp.on_campus : 0) : (req.body.on_campus ? 1 : 0),
      teacher_member_id: req.body.teacher_member_id || null, status: 'draft',
      goal: req.body.goal || (snap.camp && snap.camp.goal) || null, intensity: req.body.intensity || (snap.camp && snap.camp.intensity) || 'standard',
      checkin_slots: JSON.stringify((snap.camp && snap.camp.checkin_slots) || ['morning', 'afternoon', 'evening']),
      contact_note: (snap.camp && snap.camp.contact_note) || null, template_from: v.id, current_version: 0,
    }, req.user);
    let dayNo = 0; let last = null;
    (snap.schedule || []).forEach((s) => {
      const d = new Date(Date.parse(s.camp_date) + shift * 86400000).toISOString().slice(0, 10);
      if (d !== last) { dayNo += 1; last = d; }
      db.insert('camp_schedule', {
        camp_id: cid, day_no: dayNo, camp_date: d, start_time: s.start_time, end_time: s.end_time,
        course_type: s.course_type, topic: s.topic, room: s.room || req.body.room || null,
        teacher_member_id: req.body.teacher_member_id || null, conflict: 0, remark: s.remark ? `复制自模板 ${v.template_code}` : '复制自模板',
      }, req.user);
    });
    const cnt = Number(db.value('SELECT COUNT(*) AS c FROM camp_schedule WHERE camp_id=? AND is_deleted=0', [cid]) || 0);
    const vid = db.insert('camp_plan_version', {
      camp_id: cid, version_no: 1, title: `${req.body.name} 计划 v1`, change_note: `由模板 ${v.template_code}·${v.template_name} 复制生成，整体平移 ${shift} 天`,
      snapshot: JSON.stringify(planSnapshot(campOf(cid))), item_count: cnt, published_by: req.user.name, published_at: nowStr(),
    }, req.user);
    db.update('camp_camp', cid, { current_version: 1 }, req.user);
    db.update('camp_plan_version', v.id, { used_count: Number(v.used_count || 0) + 1 }, req.user);
    return { cid, vid, cnt, shift };
  });
  audit.log(req.user, 'CAMP_FROM_TPL', 'camps', campId.cid, { after: { templateId: v.id, schedule: campId.cnt, shift: campId.shift }, summary: `模板 ${v.template_code} 建营：${req.body.name}` }, req);
  return ok(res, { campId: campId.cid, items: campId.cnt, shiftDays: campId.shift, template: v.template_code });
}));

/* ============================ 功能① 集训模拟赛打包 + 营内总榜 */

router.get('/camps/:id/mock-papers', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const rows = db.all(`SELECT p.*, (SELECT COUNT(*) FROM qb_mock_paper_item i WHERE i.paper_id=p.id AND i.is_deleted=0) AS items,
      (SELECT COUNT(*) FROM trn_assignment a JOIN trn_task t ON t.id=a.task_id WHERE t.camp_id=? AND a.is_deleted=0) AS joined
      FROM qb_mock_paper p WHERE p.camp_id=? AND p.is_deleted=0 ORDER BY p.round_no, p.id`, [c.id, c.id]);
  const members = Number(db.value("SELECT COUNT(*) AS c FROM camp_signup WHERE camp_id=? AND status='approved' AND is_deleted=0", [c.id]) || 0);
  return ok(res, {
    camp: c.name, count: rows.length, memberCount: members,
    list: rows.map((r) => ({
      ...r, statusLabel: dict.dictLabel('paper_status', r.status) || r.status,
      joined: Number(r.joined || 0), joinRate: members ? Number((Number(r.joined || 0) / members * 100).toFixed(1)) : 0,
    })),
    schedule: db.all(`SELECT id, camp_date, topic FROM camp_schedule WHERE camp_id=? AND course_type='mock' AND is_deleted=0 ORDER BY camp_date`, [c.id]),
  });
}));

/** 把一场模拟赛挂到营期下，并记录第几场 + 赛后讲评要点 */
router.patch('/camps/mock-papers/:pid/camp', auth.authMiddleware, auth.requirePerm('camp:update'), wrap((req, res) => {
  const p = one(db.get('SELECT * FROM qb_mock_paper WHERE id=? AND is_deleted=0', [req.params.pid]), '套题不存在');
  const data = {};
  if (req.body.camp_id) { const c = campOf(req.body.camp_id); data.camp_id = c.id; }
  if (req.body.round_no !== undefined) data.round_no = Number(req.body.round_no) || null;
  if (req.body.standings_note !== undefined) data.standings_note = req.body.standings_note;
  if (data.camp_id && !data.round_no) {
    data.round_no = Number(db.value('SELECT MAX(round_no) AS m FROM qb_mock_paper WHERE camp_id=?', [data.camp_id]) || 0) + 1;
  }
  db.update('qb_mock_paper', p.id, data, req.user);
  audit.log(req.user, 'MOCK_TO_CAMP', 'camps', data.camp_id || p.camp_id, { before: { camp_id: p.camp_id, round_no: p.round_no }, after: data }, req);
  return ok(res, { id: p.id, campId: data.camp_id || p.camp_id, roundNo: data.round_no });
}));

/** 营内模拟赛总榜：按场均得分 + 最好名次累计，口径写在返回里 */
router.get('/camps/:id/standings', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const papers = db.all("SELECT id, name, round_no, start_at, status FROM qb_mock_paper WHERE camp_id=? AND is_deleted=0 AND status<>'draft' ORDER BY round_no, id", [c.id]);
  if (!papers.length) return ok(res, { camp: c.name, papers: [], list: [], note: '本营还没有归档的模拟赛，先在套题里绑定营期' });
  const ids = papers.map((p) => p.id).join(',');
  const rows = db.all(`SELECT a.member_id, m.name, m.code, p.id AS paper_id, a.score, a.accepted_count, a.submit_count, a.done_at, a.status
      FROM trn_assignment a JOIN trn_task t ON t.id=a.task_id JOIN qb_mock_paper p ON p.task_id=t.id
      JOIN mem_member m ON m.id=a.member_id
      WHERE p.id IN (${ids}) AND a.is_deleted=0 AND m.is_deleted=0`);
  const by = {};
  rows.forEach((r) => {
    const b = by[r.member_id] = by[r.member_id] || { member_id: r.member_id, name: r.name, code: r.code, rounds: {}, solved: 0, submit: 0, scoreSum: 0, played: 0 };
    b.rounds[r.paper_id] = { score: r.score === null ? null : Number(r.score), solved: Number(r.accepted_count || 0), submit: Number(r.submit_count || 0), status: r.status };
    b.solved += Number(r.accepted_count || 0); b.submit += Number(r.submit_count || 0);
    if (r.score !== null && r.score !== undefined) { b.scoreSum += Number(r.score); b.played += 1; }
  });
  const list = Object.values(by).map((b) => ({ ...b, avgScore: b.played ? Number((b.scoreSum / b.played).toFixed(2)) : 0, playedRounds: b.played, rounds: undefined, roundList: papers.map((p) => (b.rounds[p.id] ? b.rounds[p.id].score : null)) }))
    .sort((a, b) => b.avgScore - a.avgScore || b.solved - a.solved);
  list.forEach((r, i) => { r.rank = i + 1; });
  return ok(res, {
    camp: c.name,
    papers: papers.map((p) => ({ ...p, players: rows.filter((r) => r.paper_id === p.id).length })),
    roundNames: papers.map((p) => `第${p.round_no || '?'}场`),
    count: list.length, list,
    note: '榜口径：各场得分均值 → 累计通过题数；未开赛或未交的场次记为 null，不计入均值',
  });
}));

/* ================================= 功能⑦ 每日训练小结（复用 trn_review） */

router.get('/camps/:id/dailies', auth.authMiddleware, wrap((req, res) => {
  const c = campOf(req.params.id);
  const dayNo = req.query.day ? Number(req.query.day) : null;
  const where = ['r.camp_id=?', "r.kind='day'", 'r.is_deleted=0']; const params = [c.id];
  if (dayNo) { where.push('r.day_no=?'); params.push(dayNo); }
  const rows = db.all(`SELECT r.*, m.name, m.code FROM trn_review r JOIN mem_member m ON m.id=r.member_id
      WHERE ${where.join(' AND ')} ORDER BY r.day_no DESC, r.id DESC`, params);
  const days = db.all(`SELECT day_no, COUNT(*) AS cnt FROM trn_review WHERE camp_id=? AND kind='day' AND is_deleted=0 GROUP BY day_no ORDER BY day_no`, [c.id]);
  const memberCount = Number(db.value("SELECT COUNT(*) AS c FROM camp_signup WHERE camp_id=? AND status='approved' AND is_deleted=0", [c.id]) || 0);
  const list = rows.map((r) => ({ ...r, mistakes: pj(r.mistakes, []), improvements: pj(r.improvements, []), knowledge_ids: pj(r.knowledge_ids, []), problem_ids: pj(r.problem_ids, []) }));
  return ok(res, {
    camp: c.name, count: list.length, memberCount, list,
    byDay: days.map((d) => ({ day_no: d.day_no, submitted: Number(d.cnt), rate: memberCount ? Number((Number(d.cnt) / memberCount * 100).toFixed(1)) : 0, missing: Math.max(0, memberCount - Number(d.cnt)) })),
    notSubmitted: dayNo ? (db.all(`SELECT s.member_id AS id, m.name FROM camp_signup s JOIN mem_member m ON m.id=s.member_id
        WHERE s.camp_id=? AND s.status='approved' AND s.is_deleted=0 AND m.is_deleted=0
          AND s.member_id NOT IN (SELECT member_id FROM trn_review WHERE camp_id=? AND kind='day' AND day_no=? AND is_deleted=0)`, [c.id, c.id, dayNo])) : [],
  });
}));

router.post('/camps/:id/dailies', auth.authMiddleware, wrap((req, res) => {
  const c = campOf(req.params.id);
  const memberId = req.body.member_id || req.user.memberId;
  if (!memberId) throw new ApiError('当前账号未绑定会员', 40120);
  const s = db.get("SELECT * FROM camp_signup WHERE camp_id=? AND member_id=? AND is_deleted=0", [c.id, memberId]);
  if (!s || s.status !== 'approved') throw new ApiError('只有已录取的营员才能提交每日小结', 40161);
  required(req.body, ['day_no']);
  const day = Number(req.body.day_no);
  const sch = db.get('SELECT * FROM camp_schedule WHERE camp_id=? AND day_no=? AND is_deleted=0', [c.id, day]);
  if (!sch) throw new ApiError(`本营没有第 ${day} 天的课次`, 40162);
  if (!String(req.body.content || '').trim()) throw new ApiError('今天练了什么，至少写一句', 40163);
  const hours = Number(req.body.hours || 0);
  if (hours < 0 || hours > 24) throw new ApiError('当日训练时长应在 0~24 小时之间', 40164);
  const dup = db.get("SELECT * FROM trn_review WHERE camp_id=? AND member_id=? AND kind='day' AND day_no=? AND is_deleted=0", [c.id, memberId, day]);
  const data = {
    member_id: memberId, kind: 'day', camp_id: c.id, day_no: day,
    title: req.body.title || `${c.name} 第 ${day} 天小结`,
    content: req.body.content, mistakes: JSON.stringify(req.body.mistakes || []), improvements: JSON.stringify(req.body.improvements || []),
    knowledge_ids: JSON.stringify(req.body.knowledge_ids || []), problem_ids: JSON.stringify(req.body.problem_ids || []),
    hours: hours || null, status: 'submitted', coach_note: dup ? dup.coach_note : null,
  };
  const id = dup ? (db.update('trn_review', dup.id, data, req.user), dup.id) : db.insert('trn_review', data, req.user);
  audit.log(req.user, 'CAMP_DAILY', 'camps', c.id, { after: { id, day_no: day, hours }, summary: `${dup ? '修改' : '提交'}第 ${day} 天小结` }, req);
  return ok(res, { id, dayNo: day, updated: !!dup });
}));

/** 教练点评（第 45 楼：小结要能被看到、被回） */
router.post('/camps/dailies/:rid/comment', auth.authMiddleware, auth.requirePerm('trn:assign'), wrap((req, res) => {
  const r = one(db.get("SELECT * FROM trn_review WHERE id=? AND kind='day' AND is_deleted=0", [req.params.rid]), '小结不存在');
  required(req.body, ['coach_note']);
  if (String(req.body.coach_note).trim().length < 2) throw new ApiError('点评至少写两个字', 40165);
  db.update('trn_review', r.id, { coach_note: req.body.coach_note, coach_member_id: req.user.memberId || null, reviewed_at: nowStr(), status: 'reviewed' }, req.user);
  notify.push({ memberIds: [r.member_id], title: `每日小结被点评：${r.title}`, content: req.body.coach_note, msgType: 'camp', bizRef: `daily:${r.id}`, sender: req.user.name });
  audit.log(req.user, 'CAMP_DAILY_COMMENT', 'camps', r.camp_id, { before: { note: r.coach_note }, after: { note: req.body.coach_note }, summary: `点评第 ${r.day_no} 天小结 #${r.id}` }, req);
  return ok(res, { id: r.id, status: 'reviewed' });
}));

/* ============================ 功能⑨ 报名候补队列与拒绝原因（不动 camp.js 老流程） */

function signupView(s) {
  const m = db.get('SELECT name, code, tier, dept_id FROM mem_member WHERE id=?', [s.member_id]) || {};
  return {
    ...s, memberName: m.name, memberCode: m.code, memberTier: m.tier,
    statusLabel: { pending: '待审', approved: '已录取', rejected: '未通过', waitlist: '候补中', cancelled: '已取消' }[s.status] || s.status,
  };
}

router.get('/camps/:id/signup-board', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const where = ['s.camp_id=?', 's.is_deleted=0']; const params = [c.id];
  if (req.query.status) { where.push('s.status=?'); params.push(req.query.status); }
  const rows = db.all(`SELECT s.*, m.name AS member_name FROM camp_signup s JOIN mem_member m ON m.id=s.member_id
      WHERE ${where.join(' AND ')} ORDER BY CASE s.status WHEN 'pending' THEN 0 WHEN 'waitlist' THEN 1 WHEN 'approved' THEN 2 ELSE 3 END, s.waitlist_pos, s.id`, params);
  const approved = rows.filter((r) => r.status === 'approved').length;
  return ok(res, {
    camp: c.name, quota: Number(c.quota || 0), approved,
    remaining: Math.max(0, Number(c.quota || 0) - approved),
    pending: rows.filter((r) => r.status === 'pending').length,
    waitlist: rows.filter((r) => r.status === 'waitlist').length,
    list: rows.map(signupView),
  });
}));

/** 审核：录取 / 候补（自动排位）/ 拒绝（必填原因，落库可回查） */
router.post('/camps/signups/:sid/decide', auth.authMiddleware, auth.requirePerm('camp:approve'), wrap((req, res) => {
  const s = one(db.get('SELECT * FROM camp_signup WHERE id=? AND is_deleted=0', [req.params.sid]), '报名记录不存在');
  const c = campOf(s.camp_id);
  required(req.body, ['decision']);
  const decision = req.body.decision;
  if (!['approve', 'waitlist', 'reject'].includes(decision)) throw new ApiError('审核结论只能是 approve/waitlist/reject', 40166);
  const used = Number(db.value("SELECT COUNT(*) AS c FROM camp_signup WHERE camp_id=? AND status='approved' AND is_deleted=0", [c.id]) || 0);
  if (decision === 'approve' && used >= Number(c.quota || 0)) throw new ApiError(`名额已满（${used}/${c.quota}），可先转候补再等空额`, 40064);
  if (decision === 'approve' && Number(c.on_campus) && !s.parent_consent_ref && !req.body.waive_consent) throw new ApiError('留校集训必须先上传家长知情同意书', 40065);
  if (decision !== 'approve' && !String(req.body.reason || '').trim()) throw new ApiError('候补与拒绝必须写明原因，便于学员申诉', 40167);
  const out = db.tx(() => {
    const data = { status: decision === 'approve' ? 'approved' : decision === 'waitlist' ? 'waitlist' : 'rejected', approved_by: req.user.name, approved_at: nowStr(), tier: req.body.tier || s.tier || null };
    if (decision !== 'approve') data.reject_reason = req.body.reason;
    if (decision === 'waitlist') {
      data.waitlist_pos = Number(db.value('SELECT MAX(waitlist_pos) AS m FROM camp_signup WHERE camp_id=? AND status=\'waitlist\' AND is_deleted=0', [c.id]) || 0) + 1;
    }
    db.update('camp_signup', s.id, data, req.user);
    return data;
  });
  const content = out.status === 'approved' ? `已录取${out.tier ? `，入营梯队 ${dict.dictLabel('member_tier', out.tier)}` : ''}，按课表参加即可。`
    : out.status === 'waitlist' ? `进入候补队列，当前候补第 ${out.waitlist_pos} 位。原因：${out.reject_reason}`
      : `未通过。原因：${out.reject_reason}`;
  notify.push({ memberIds: [s.member_id], title: `集训报名结果：${c.name}`, content, msgType: 'camp', bizRef: `signup:${s.id}`, sender: req.user.name });
  audit.log(req.user, 'SIGNUP_DECIDE', 'camps', c.id, { before: s, after: out, summary: `报名 #${s.id} → ${out.status}` }, req);
  return ok(res, { id: s.id, status: out.status, waitlistPos: out.waitlist_pos || null, rejectReason: out.reject_reason || null });
}));

/** 候补转正：取队首，写回 approved 并把后续位次前移 */
router.post('/camps/:id/waitlist/promote', auth.authMiddleware, auth.requirePerm('camp:approve'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const used = Number(db.value("SELECT COUNT(*) AS c FROM camp_signup WHERE camp_id=? AND status='approved' AND is_deleted=0", [c.id]) || 0);
  if (used >= Number(c.quota || 0)) throw new ApiError(`名额未释放（已录取 ${used}/${c.quota}）`, 40064);
  const q = db.all("SELECT * FROM camp_signup WHERE camp_id=? AND status='waitlist' AND is_deleted=0 ORDER BY waitlist_pos, id", [c.id]);
  if (!q.length) throw new ApiError('候补队列为空', 40168);
  const pick = req.body.signup_id ? q.find((r) => Number(r.id) === Number(req.body.signup_id)) : q[0];
  if (!pick) throw new ApiError('指定的候补记录不在本营队列中', 40169);
  const out = db.tx(() => {
    db.update('camp_signup', pick.id, { status: 'approved', waitlist_pos: null, reject_reason: null, approved_by: req.user.name, approved_at: nowStr(), tier: req.body.tier || pick.tier }, req.user);
    q.filter((r) => r.id !== pick.id).forEach((r, i) => db.update('camp_signup', r.id, { waitlist_pos: i + 1 }, req.user));
    return { id: pick.id, promoted: q.length - 1 };
  });
  notify.push({ memberIds: [pick.member_id], title: `候补转正：${c.name}`, content: `前面名额释放，你已从候补转为录取，欢迎入营。`, msgType: 'camp', bizRef: `signup:${pick.id}`, sender: req.user.name });
  audit.log(req.user, 'WAITLIST_PROMOTE', 'camps', c.id, { after: { signupId: out.id, remain: out.promoted }, summary: `候补转正 #${out.id}，队列剩余 ${out.promoted}` }, req);
  return ok(res, { id: out.id, remaining: out.promoted });
}));

/** 学员自查：我的报名/候补状态与被拒原因 */
router.get('/camps/my/signup', auth.authMiddleware, wrap((req, res) => {
  const rows = db.all(`SELECT s.*, c.name AS camp_name, c.start_date, c.status AS camp_status FROM camp_signup s
      JOIN camp_camp c ON c.id=s.camp_id WHERE s.member_id=? AND s.is_deleted=0 AND c.is_deleted=0 ORDER BY c.start_date DESC`, [req.user.memberId || 0]);
  return ok(res, { count: rows.length, list: rows.map((r) => ({ ...r, statusLabel: signupView(r).statusLabel, tierLabel: r.tier ? dict.dictLabel('member_tier', r.tier) : null })) });
}));

module.exports = router;
