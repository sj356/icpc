/**
 * 模块 9 XCPC 比赛管理（主题讨论 9「9、XCPC比赛管理」52 条回复 → v1.8）。
 *
 * 老师原表 FR-XCPC-001~007 全部保留，按讨论区逐条收敛为 8 项能力 + 1 个只读边界视图：
 *  1) 网络预选赛（FR-XCPC-001，改名「网络预选赛组织」）：赛程发布、报名审核、名额池、
 *     监考与签到、防作弊校验、成绩导入（手动 + 导入批次）、排名、实时榜单、复核申诉、
 *     违规判罚（1/6/9/13/17/20/23/28/31/34/36/38/45/46/52 楼）
 *  2) 正赛资格评定与公示（FR-XCPC-002）：权重可配置、预选赛 + 集训 + 日常模拟赛加权、
 *     候选与候补、人工复核、公示异议期、出线通知、资格变更留痕
 *     （4/13/18/27/29/32/41/45/52 楼）
 *  3) 赛站志愿与分配（FR-XCPC-003）：赛站名额与难度、志愿填报、自动 + 人工双模式、
 *     容量与冲突校验、结果锁定与公示、赛站变更审批（4/9/18/26/28/37/45/52 楼）
 *  4) 参赛报名与后勤（FR-XCPC-004，改名）：回执、材料核验、行程协同、住宿、物料、
 *     费用登记、赛前动员、风险预警；签证与报销审批按 43/17/32/47 楼暂缓
 *     （15/18/19/21/22/26/28/37/45/52 楼）
 *  5) 赛况跟踪与复盘（FR-XCPC-005，改名）：榜单快照、异常与违规记录、赛时预警、
 *     赛后总结报告（1/4/13/19/21/22/26/45/47/52 楼）
 *  6) 竞赛成果档案（FR-XCPC-006，改名）：参赛记录、成绩归档、获奖荣誉、证书电子存档
 *     与核验、多维检索与导出（4/11/16/21/22/26/31/40/45/52 楼）
 *  7) 赛事信息库与日历（FR-XCPC-007，改名）：赛站资料、规则文档、历史成绩、赛事日历、
 *     公告发布（4/19/21/22/25/28/38/45/52 楼）
 *  8) 赛事治理：申诉受理、通知推送、人员/赛站变更、风险预警
 *     （7/15/16/19/21/22/45/52 楼）
 *  只读边界 /xcpcgov/boundary：队伍、队员、训练、集训、校赛、非 XCPC 报名一律引用
 *     既有域，不建第二套（4/10/49 楼）。
 *
 * 明确暂缓（见 /xcpcgov/defer）：外部 OJ 自动抓取与实时看板、签证办理、财务报销审批、
 * 数据可视化大屏、AI 赛果预测、赛事直播、经验分享社区、自动分配算法二期。
 */
const express = require('express');
const db = require('../core/db');
const { ok, wrap, required, one, csv, ApiError } = require('../core/http');
const auth = require('../core/auth');
const audit = require('../core/audit');
const notify = require('../core/notify');
const { currentTerm } = require('./organization');

const router = express.Router();
const num = (v, def = 0) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? def : Number(v));
const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const today = () => new Date().toISOString().slice(0, 10);
const dayPlus = (base, n) => new Date(Date.parse(base) + n * 864e5).toISOString().slice(0, 10);
const jsonCol = (v) => {
  if (v === null || v === undefined || v === '') return '{}';
  if (typeof v === 'string') return v;
  return JSON.stringify(v);
};
const parseJson = (v, def = {}) => {
  if (!v) return def;
  if (typeof v === 'object') return v;
  try { return JSON.parse(v); } catch (e) { return def; }
};
/* 学期口径沿用 teamgov：优先训练域在跑学期，避免年度/学期两套口径错位 */
const teachingTerm = () => {
  const r = db.get("SELECT term_code FROM trn_plan WHERE is_deleted=0 AND status='running' AND term_code IS NOT NULL ORDER BY id DESC LIMIT 1");
  return (r && r.term_code) || currentTerm();
};
const seasonOf = (id) => {
  const row = id ? db.get('SELECT * FROM xc_season WHERE id=? AND is_deleted=0', [id]) : null;
  if (id && !row) throw new ApiError('赛季不存在', 40361, 404);
  return row;
};
const pickSeason = (v) => {
  if (v) return seasonOf(num(v));
  const r = db.get("SELECT * FROM xc_season WHERE is_deleted=0 AND status='running' ORDER BY year DESC, id DESC LIMIT 1");
  return r || db.get('SELECT * FROM xc_season WHERE is_deleted=0 ORDER BY year DESC, id DESC LIMIT 1');
};
const pageArg = (q) => {
  const page = Math.max(1, num(q.page, 1));
  const size = Math.min(200, Math.max(1, num(q.size, 20)));
  return { page, size, offset: (page - 1) * size };
};
const listOut = (rows, total, p) => ({ list: rows, total: Number(total || 0), page: p.page, size: p.size });
/* 按 id 取未删除记录，取不到抛 404（包装 core/http 的 one） */
const must = (table, id) => one(db.get(`SELECT * FROM ${table} WHERE id=? AND is_deleted=0`, [num(id)]));
/* CSV 列定义：SQL 已用中文别名，直接用别名当 key/label */
const cols = (arr) => arr.map((k) => ({ key: k, label: k }));

/* ------------------------------------------------------------ 元信息 / 边界 */

router.get('/xcpcgov/overview', auth.authMiddleware, auth.requirePerm('xc:read'), wrap((req, res) => {
  const s = pickSeason(req.query.season_id);
  const sid = s ? s.id : 0;
  const cnt = (sql, p = []) => Number(db.value(sql, p) || 0);
  const data = {
    season: s,
    term: teachingTerm(),
    stats: {
      nets: cnt('SELECT COUNT(*) FROM xc_net WHERE is_deleted=0 AND season_id=?', [sid]),
      signups: cnt('SELECT COUNT(*) FROM xc_net_team t JOIN xc_net n ON n.id=t.net_id WHERE t.is_deleted=0 AND n.is_deleted=0 AND n.season_id=?', [sid]),
      scores: cnt('SELECT COUNT(*) FROM xc_net_score c JOIN xc_net n ON n.id=c.net_id WHERE c.is_deleted=0 AND n.is_deleted=0 AND n.season_id=?', [sid]),
      qualifies: cnt('SELECT COUNT(*) FROM xc_qualify WHERE is_deleted=0 AND season_id=?', [sid]),
      confirmed: cnt("SELECT COUNT(*) FROM xc_qualify WHERE is_deleted=0 AND season_id=? AND status='confirmed'", [sid]),
      sites: cnt('SELECT COUNT(*) FROM xc_site WHERE is_deleted=0 AND season_id=?', [sid]),
      allocs: cnt('SELECT COUNT(*) FROM xc_site_alloc a JOIN xc_site t ON t.id=a.site_id WHERE a.is_deleted=0 AND t.is_deleted=0 AND t.season_id=?', [sid]),
      preps: cnt('SELECT COUNT(*) FROM xc_prep WHERE is_deleted=0 AND season_id=?', [sid]),
      tracks: cnt('SELECT COUNT(*) FROM xc_track WHERE is_deleted=0 AND season_id=?', [sid]),
      archives: cnt('SELECT COUNT(*) FROM xc_archive WHERE is_deleted=0 AND season_id=?', [sid]),
      infos: cnt('SELECT COUNT(*) FROM xc_info WHERE is_deleted=0 AND (season_id=? OR season_id IS NULL)', [sid]),
    },
    todo: {
      pendingReview: cnt("SELECT COUNT(*) FROM xc_net_team t JOIN xc_net n ON n.id=t.net_id WHERE t.is_deleted=0 AND n.is_deleted=0 AND n.season_id=? AND t.review_status='pending'", [sid]),
      pendingPublicity: cnt("SELECT COUNT(*) FROM xc_qualify WHERE is_deleted=0 AND season_id=? AND status IN ('candidate','publicity','objection')", [sid]),
      pendingAlloc: cnt("SELECT COUNT(*) FROM xc_site_alloc a JOIN xc_site t ON t.id=a.site_id WHERE a.is_deleted=0 AND t.is_deleted=0 AND t.season_id=? AND a.status='pref'", [sid]),
      pendingCert: cnt('SELECT COUNT(*) FROM xc_archive WHERE is_deleted=0 AND season_id=? AND cert_verified=0', [sid]),
      highRisk: cnt("SELECT COUNT(*) FROM xc_prep WHERE is_deleted=0 AND season_id=? AND risk_level='high'", [sid]),
    },
  };
  return ok(res, data);
}));

/** 只读边界：XCPC 域不重建队伍/队员/训练/集训/校赛/非 XCPC 报名，只引用 */
router.get('/xcpcgov/boundary', auth.authMiddleware, auth.requirePerm('xc:read'), wrap((req, res) => {
  const s = pickSeason(req.query.season_id);
  const v = (sql, p = []) => Number(db.value(sql, p) || 0);
  return ok(res, {
    season: s,
    principle: 'XCPC 域只负责赛事主线：网络赛报名与成绩、资格评定、赛站分配、参赛准备、赛况跟踪、赛后档案、赛事信息库。队伍与队员、训练与集训、校赛与非 XCPC 报名均引用既有域，不建副本。',
    references: [
      { domain: '队伍与队员（主题 8）', source: 'team_team / team_member', count: v('SELECT COUNT(*) FROM team_team WHERE is_deleted=0'), usage: 'xc_net_team.team_id / xc_qualify.team_id 只存引用；队伍构成、队长、能力评估不复制' },
      { domain: '训练与模拟赛（主题 3）', source: 'trn_plan / trn_task / trn_record', count: v('SELECT COUNT(*) FROM trn_plan WHERE is_deleted=0'), usage: '资格评定的 daily_score 由训练域数据人工/批量带入，规则与原始记录留在训练域' },
      { domain: '暑假集训（主题 7）', source: 'camp_camp / camp_summary / ms_*', count: v('SELECT COUNT(*) FROM camp_camp WHERE is_deleted=0'), usage: 'camp_score 引用集训考勤与模拟赛结果，不复制集训任务与考勤' },
      { domain: '校赛（主题 5）', source: 'ct_contest（contestgov）', count: v('SELECT COUNT(*) FROM ct_contest WHERE is_deleted=0'), usage: '校赛成绩不进入 XCPC 资格权重，避免校赛与 XCPC 两套赛事混淆' },
      { domain: '非 XCPC 报名（主题 6）', source: 'ct_contest（contestnxc 复用同一套赛事表）', count: v('SELECT COUNT(*) FROM ct_contest WHERE is_deleted=0'), usage: '非 XCPC 赛事只在信息库做日历引用，不参与 XCPC 赛站分配；报名与名单不复制' },
    ],
    notRebuilt: ['队伍档案与组队审批', '队员能力评估', '训练计划与任务', '集训考勤与每日训练', '校赛报名与评审', '非 XCPC 报名与报销'],
  });
}));

router.get('/xcpcgov/defer', auth.authMiddleware, auth.requirePerm('xc:read'), wrap((req, res) => ok(res, [
  { item: '外部 OJ 自动抓取与实时榜单接口', reason: '账号、反爬、判题格式不稳定；一期用导入批次 + 手动录入（4/19/31 楼）', phase: '二期' },
  { item: '签证办理流程', reason: '校内赛事与区域赛以国内为主，一般无需签证（43/17 楼）', phase: '二期' },
  { item: '财务报销审批流', reason: '涉及财务审批，不属于协会赛事管理核心；一期只做费用登记（32/47 楼）', phase: '二期' },
  { item: '数据可视化大屏', reason: '开发量大，先保证核心业务流程（45/52 楼）', phase: '二期' },
  { item: 'AI 赛果预测、赛事直播', reason: '高复杂度、非核心（40 楼）', phase: '二期' },
  { item: '参赛经验分享社区', reason: '运营成本高，先用信息库沉淀（45 楼）', phase: '二期' },
  { item: '赛站自动分配算法（最优解）', reason: '一期用志愿优先 + 容量校验的贪心分配，人工可调（37 楼）', phase: '二期' },
])));

/* ------------------------------------------------------------ 赛季 */

router.get('/xcpcgov/seasons', auth.authMiddleware, auth.requirePerm('xc:read'), wrap((req, res) => {
  const p = pageArg(req.query);
  const w = ['is_deleted=0']; const args = [];
  if (req.query.status) { w.push('status=?'); args.push(req.query.status); }
  const where = w.join(' AND ');
  const rows = db.all(`SELECT * FROM xc_season WHERE ${where} ORDER BY year DESC, id DESC LIMIT ? OFFSET ?`, [...args, p.size, p.offset]);
  return ok(res, listOut(rows, db.value(`SELECT COUNT(*) FROM xc_season WHERE ${where}`, args), p));
}));

router.post('/xcpcgov/seasons', auth.authMiddleware, auth.requirePerm('xc:write'), wrap((req, res) => {
  const b = req.body || {};
  required(b, ['name']);
  const year = num(b.year, new Date().getFullYear());
  const code = b.code || db.nextCode('xc_season', 'code', `XCPC-${year}-`);
  if (db.get('SELECT id FROM xc_season WHERE code=? AND is_deleted=0', [code])) throw new ApiError('赛季编码已存在', 40362, 400);
  const id = db.insert('xc_season', {
    code, name: b.name, term_code: b.term_code || teachingTerm(), year,
    level: b.level || 'regional', start_date: b.start_date || null, end_date: b.end_date || null,
    quota_total: num(b.quota_total), status: b.status || 'draft', note: b.note || null,
  }, req.user);
  audit.log(req.user, 'create', 'xc_season', id, { code }, req);
  return ok(res, { id }, '赛季已创建');
}));

router.patch('/xcpcgov/seasons/:id', auth.authMiddleware, auth.requirePerm('xc:write'), wrap((req, res) => {
  const row = seasonOf(num(req.params.id));
  const b = req.body || {};
  const patch = {};
  ['name', 'term_code', 'level', 'start_date', 'end_date', 'note'].forEach((k) => { if (k in b) patch[k] = b[k]; });
  ['year', 'quota_total'].forEach((k) => { if (k in b) patch[k] = num(b[k]); });
  if ('status' in b) {
    if (!['draft', 'running', 'closed'].includes(b.status)) throw new ApiError('赛季状态不合法', 40363, 400);
    patch.status = b.status;
  }
  if (!Object.keys(patch).length) throw new ApiError('没有可更新字段', 40364, 400);
  db.update('xc_season', row.id, patch, req.user);
  audit.log(req.user, 'update', 'xc_season', row.id, patch, req);
  return ok(res, { id: row.id }, '赛季已更新');
}));

/* ------------------------------------------------------------ 网络预选赛 */

router.get('/xcpcgov/nets', auth.authMiddleware, auth.requirePerm('xc:read'), wrap((req, res) => {
  const p = pageArg(req.query);
  const w = ['n.is_deleted=0']; const args = [];
  if (req.query.season_id) { w.push('n.season_id=?'); args.push(num(req.query.season_id)); }
  if (req.query.status) { w.push('n.status=?'); args.push(req.query.status); }
  const where = w.join(' AND ');
  const rows = db.all(`SELECT n.*, (SELECT COUNT(*) FROM xc_net_team t WHERE t.net_id=n.id AND t.is_deleted=0) AS team_count,
      (SELECT COUNT(*) FROM xc_net_team t WHERE t.net_id=n.id AND t.is_deleted=0 AND t.review_status='approved') AS approved_count,
      (SELECT COUNT(*) FROM xc_net_team t WHERE t.net_id=n.id AND t.is_deleted=0 AND t.quota_slot>0) AS quota_used
    FROM xc_net n WHERE ${where} ORDER BY n.contest_date DESC, n.id DESC LIMIT ? OFFSET ?`, [...args, p.size, p.offset]);
  return ok(res, listOut(rows, db.value(`SELECT COUNT(*) FROM xc_net n WHERE ${where}`, args), p));
}));

router.post('/xcpcgov/nets', auth.authMiddleware, auth.requirePerm('xc:write'), wrap((req, res) => {
  const b = req.body || {};
  required(b, ['season_id', 'name']);
  const s = seasonOf(num(b.season_id));
  const code = b.code || db.nextCode('xc_net', 'code', 'NET');
  const id = db.insert('xc_net', {
    season_id: s.id, code, name: b.name, platform: b.platform || null,
    contest_date: b.contest_date || null, signup_start: b.signup_start || null, signup_end: b.signup_end || null,
    quota_per_school: num(b.quota_per_school), rule_note: b.rule_note || null, status: 'draft',
  }, req.user);
  audit.log(req.user, 'create', 'xc_net', id, { code }, req);
  return ok(res, { id }, '网络预选赛已创建');
}));

router.patch('/xcpcgov/nets/:id', auth.authMiddleware, auth.requirePerm('xc:write'), wrap((req, res) => {
  const row = must('xc_net', num(req.params.id));
  const b = req.body || {};
  const patch = {};
  ['name', 'platform', 'contest_date', 'signup_start', 'signup_end', 'rule_note', 'leaderboard_at'].forEach((k) => { if (k in b) patch[k] = b[k]; });
  if ('quota_per_school' in b) patch.quota_per_school = num(b.quota_per_school);
  if ('status' in b) {
    if (!['draft', 'signup', 'running', 'scored', 'published'].includes(b.status)) throw new ApiError('预选赛状态不合法', 40365, 400);
    patch.status = b.status;
  }
  if (!Object.keys(patch).length) throw new ApiError('没有可更新字段', 40364, 400);
  db.update('xc_net', row.id, patch, req.user);
  audit.log(req.user, 'update', 'xc_net', row.id, patch, req);
  return ok(res, { id: row.id }, '预选赛已更新');
}));

router.post('/xcpcgov/nets/:id/open', auth.authMiddleware, auth.requirePerm('xc:publish'), wrap((req, res) => {
  const row = must('xc_net', num(req.params.id));
  if (row.status !== 'draft') throw new ApiError('只有草稿状态可以开放报名', 40366, 400);
  db.update('xc_net', row.id, { status: 'signup' }, req.user);
  audit.log(req.user, 'open', 'xc_net', row.id, {}, req);
  return ok(res, { id: row.id }, '已开放报名');
}));

router.post('/xcpcgov/nets/:id/close', auth.authMiddleware, auth.requirePerm('xc:publish'), wrap((req, res) => {
  const row = must('xc_net', num(req.params.id));
  db.update('xc_net', row.id, { status: 'running' }, req.user);
  audit.log(req.user, 'close', 'xc_net', row.id, {}, req);
  return ok(res, { id: row.id }, '报名已截止，进入比赛阶段');
}));

/* 报名队伍 */
router.get('/xcpcgov/nets/:id/teams', auth.authMiddleware, auth.requirePerm('xc:read'), wrap((req, res) => {
  const net = must('xc_net', num(req.params.id));
  const p = pageArg(req.query);
  const w = ['t.is_deleted=0', 't.net_id=?']; const args = [net.id];
  if (req.query.review_status) { w.push('t.review_status=?'); args.push(req.query.review_status); }
  const where = w.join(' AND ');
  const rows = db.all(`SELECT t.*, (SELECT COUNT(*) FROM xc_member_log m WHERE m.net_team_id=t.id AND m.is_deleted=0) AS change_count
    FROM xc_net_team t WHERE ${where} ORDER BY t.rank_no IS NULL, t.rank_no, t.id LIMIT ? OFFSET ?`, [...args, p.size, p.offset]);
  return ok(res, listOut(rows, db.value(`SELECT COUNT(*) FROM xc_net_team t WHERE ${where}`, args), p));
}));

router.post('/xcpcgov/nets/:id/teams', auth.authMiddleware, auth.requirePerm('xc:write'), wrap((req, res) => {
  const net = must('xc_net', num(req.params.id));
  const b = req.body || {};
  required(b, ['team_name']);
  if (net.status !== 'signup') throw new ApiError('当前不在报名阶段', 40367, 400);
  if (db.get('SELECT id FROM xc_net_team WHERE net_id=? AND team_name=? AND is_deleted=0', [net.id, b.team_name])) throw new ApiError('该队伍已报名', 40368, 400);
  let quotaSlot = 0;
  if (net.quota_per_school > 0) {
    const used = Number(db.value('SELECT COUNT(*) FROM xc_net_team WHERE net_id=? AND quota_slot>0 AND is_deleted=0', [net.id]) || 0);
    if (used >= net.quota_per_school) throw new ApiError('本校名额已满，进入替补排队', 40369, 400);
    quotaSlot = used + 1;
  }
  const id = db.insert('xc_net_team', {
    net_id: net.id, team_id: b.team_id ? num(b.team_id) : null, team_name: b.team_name,
    school: b.school || null, captain_name: b.captain_name || null, member_count: num(b.member_count, 3),
    account: b.account || null, signup_at: now(), review_status: 'pending', quota_slot: quotaSlot,
  }, req.user);
  audit.log(req.user, 'create', 'xc_net_team', id, { net: net.id, team: b.team_name }, req);
  return ok(res, { id, quota_slot: quotaSlot }, '报名已提交，等待审核');
}));

router.post('/xcpcgov/net-teams/:id/review', auth.authMiddleware, auth.requirePerm('xc:review'), wrap((req, res) => {
  const row = must('xc_net_team', num(req.params.id));
  const b = req.body || {};
  const status = b.status || 'approved';
  if (!['approved', 'rejected'].includes(status)) throw new ApiError('审核结论不合法', 40370, 400);
  db.update('xc_net_team', row.id, { review_status: status, review_note: b.note || null }, req.user);
  audit.log(req.user, 'review', 'xc_net_team', row.id, { status }, req);
  return ok(res, { id: row.id, status }, status === 'approved' ? '报名已通过' : '报名已驳回');
}));

router.post('/xcpcgov/net-teams/:id/checkin', auth.authMiddleware, auth.requirePerm('xc:review'), wrap((req, res) => {
  const row = must('xc_net_team', num(req.params.id));
  if (row.review_status !== 'approved') throw new ApiError('未通过审核的队伍不能签到', 40371, 400);
  db.update('xc_net_team', row.id, { checked_in: 1, checkin_at: now() }, req.user);
  audit.log(req.user, 'checkin', 'xc_net_team', row.id, {}, req);
  return ok(res, { id: row.id }, '签到成功');
}));

router.post('/xcpcgov/net-teams/:id/violation', auth.authMiddleware, auth.requirePerm('xc:review'), wrap((req, res) => {
  const row = must('xc_net_team', num(req.params.id));
  const b = req.body || {};
  if (!b.type) throw new ApiError('请选择违规类型', 40372, 400);
  db.update('xc_net_team', row.id, { violation_type: b.type, violation_note: b.note || null }, req.user);
  audit.log(req.user, 'violation', 'xc_net_team', row.id, { type: b.type }, req);
  return ok(res, { id: row.id }, '违规已记录');
}));

/* 参赛人员变更（22 楼）：正赛前换人/退赛/补位/换队长，留档备查 */
router.get('/xcpcgov/net-teams/:id/members', auth.authMiddleware, auth.requirePerm('xc:read'), wrap((req, res) => {
  const row = must('xc_net_team', req.params.id);
  const list = db.all('SELECT * FROM xc_member_log WHERE net_team_id=? AND is_deleted=0 ORDER BY id DESC', [row.id]);
  return ok(res, { team: row, list, count: list.length });
}));

router.post('/xcpcgov/net-teams/:id/members', auth.authMiddleware, auth.requirePerm('xc:review'), wrap((req, res) => {
  const row = must('xc_net_team', req.params.id);
  const b = req.body || {};
  if (!b.change_type) throw new ApiError('请选择变更类型', 40391, 400);
  if (!b.reason) throw new ApiError('请填写变更原因', 40389, 400);
  if (row.violation_type) throw new ApiError('该队伍存在违规记录，人员变更需线下复核', 40392, 400);
  const id = db.insert('xc_member_log', {
    net_team_id: row.id, change_type: b.change_type, old_member: b.old_member || null,
    new_member: b.new_member || null, reason: b.reason, status: b.status || 'pending',
  }, req.user);
  if (b.status === 'approved' && b.new_member) {
    db.update('xc_net_team', row.id, { captain_name: b.change_type === 'captain' ? b.new_member : row.captain_name }, req.user);
  }
  audit.log(req.user, 'member_change', 'xc_net_team', row.id, { change: b.change_type }, req);
  return ok(res, { id }, '人员变更已登记');
}));

/* 成绩：手动录入 / 导入批次 / 复核 / 发布 */
router.get('/xcpcgov/nets/:id/scores', auth.authMiddleware, auth.requirePerm('xc:read'), wrap((req, res) => {
  const net = must('xc_net', num(req.params.id));
  const rows = db.all(`SELECT s.*, t.team_name, t.school, t.violation_type
    FROM xc_net_score s JOIN xc_net_team t ON t.id=s.net_team_id
    WHERE s.is_deleted=0 AND s.net_id=? ORDER BY s.rank_no IS NULL, s.rank_no, s.id`, [net.id]);
  return ok(res, { net, list: rows, count: rows.length });
}));

/** 统一写成绩并重算排名：解题数降序、罚时升序 */
function writeScores(net, rows, user, batch) {
  return db.tx(() => {
    const out = [];
    rows.forEach((r) => {
      let teamRow = null;
      if (r.net_team_id) teamRow = db.get('SELECT * FROM xc_net_team WHERE id=? AND net_id=? AND is_deleted=0', [num(r.net_team_id), net.id]);
      if (!teamRow && r.team_name) teamRow = db.get('SELECT * FROM xc_net_team WHERE net_id=? AND team_name=? AND is_deleted=0', [net.id, r.team_name]);
      if (!teamRow && r.team_name) {
        const id = db.insert('xc_net_team', {
          net_id: net.id, team_id: r.team_id ? num(r.team_id) : null, team_name: r.team_name,
          school: r.school || null, captain_name: r.captain_name || null, member_count: num(r.member_count, 3),
          signup_at: now(), review_status: 'approved', quota_slot: 0,
        }, user);
        teamRow = db.get('SELECT * FROM xc_net_team WHERE id=?', [id]);
      }
      if (!teamRow) throw new ApiError(`成绩行缺少可匹配的队伍：${r.team_name || r.net_team_id}`, 40373, 400);
      const solved = num(r.solved), penalty = num(r.penalty), score = num(r.score, solved * 100 - penalty);
      const existed = db.get('SELECT * FROM xc_net_score WHERE net_id=? AND net_team_id=? AND is_deleted=0', [net.id, teamRow.id]);
      const data = {
        solved, penalty, score, source: r.source || 'manual', import_batch: batch || null,
        review_status: r.review_status || 'none', appeal_note: r.appeal_note || null,
      };
      if (existed) { db.update('xc_net_score', existed.id, data, user); out.push(existed.id); }
      else out.push(db.insert('xc_net_score', { net_id: net.id, net_team_id: teamRow.id, ...data }, user));
    });
    const all = db.all('SELECT * FROM xc_net_score WHERE net_id=? AND is_deleted=0 ORDER BY solved DESC, penalty ASC, id ASC', [net.id]);
    all.forEach((s, i) => {
      const rank = i + 1;
      db.update('xc_net_score', s.id, { rank_no: rank }, user);
      db.update('xc_net_team', s.net_team_id, { rank_no: rank }, user);
    });
    db.update('xc_net', net.id, { leaderboard_at: now(), status: 'scored' }, user);
    return out;
  });
}

router.post('/xcpcgov/nets/:id/scores', auth.authMiddleware, auth.requirePerm('xc:review'), wrap((req, res) => {
  const net = must('xc_net', num(req.params.id));
  const b = req.body || {};
  required(b, ['net_team_id']);
  const ids = writeScores(net, [b], req.user, null);
  audit.log(req.user, 'score', 'xc_net', net.id, { team: b.net_team_id }, req);
  return ok(res, { id: ids[0] }, '成绩已录入并重算排名');
}));

router.post('/xcpcgov/nets/:id/scores/import', auth.authMiddleware, auth.requirePerm('xc:review'), wrap((req, res) => {
  const net = must('xc_net', num(req.params.id));
  const rows = Array.isArray(req.body && req.body.rows) ? req.body.rows : [];
  if (!rows.length) throw new ApiError('导入数据为空', 40374, 400);
  const batch = (req.body && req.body.batch) || `IMP-${Date.now()}`;
  const ids = writeScores(net, rows.map((r) => ({ ...r, source: 'import' })), req.user, batch);
  audit.log(req.user, 'import', 'xc_net', net.id, { batch, count: ids.length }, req);
  return ok(res, { batch, count: ids.length, net: net.id }, `已导入 ${ids.length} 条成绩并重算排名`);
}));

router.post('/xcpcgov/net-scores/:id/review', auth.authMiddleware, auth.requirePerm('xc:review'), wrap((req, res) => {
  const row = must('xc_net_score', num(req.params.id));
  const b = req.body || {};
  const status = b.status || 'approved';
  if (!['none', 'pending', 'approved', 'rejected'].includes(status)) throw new ApiError('复核状态不合法', 40375, 400);
  db.update('xc_net_score', row.id, { review_status: status, appeal_note: b.note || row.appeal_note || null }, req.user);
  audit.log(req.user, 'review', 'xc_net_score', row.id, { status }, req);
  return ok(res, { id: row.id, status }, '复核状态已更新');
}));

router.post('/xcpcgov/nets/:id/publish', auth.authMiddleware, auth.requirePerm('xc:publish'), wrap((req, res) => {
  const net = must('xc_net', num(req.params.id));
  const n = db.run('UPDATE xc_net_score SET published=1, updated_by=?, updated_at=? WHERE net_id=? AND is_deleted=0', [req.user.username, now(), net.id]).changes;
  db.update('xc_net', net.id, { status: 'published' }, req.user);
  audit.log(req.user, 'publish', 'xc_net', net.id, { rows: n }, req);
  return ok(res, { id: net.id, rows: n }, '预选赛成绩已发布');
}));

/* ------------------------------------------------------------ 正赛资格 */

const DEF_WEIGHTS = { net: 0.5, camp: 0.3, daily: 0.2 };
const normScore = (v, max) => (max > 0 ? Math.round((Math.max(0, num(v)) / max) * 1000) / 10 : 0);

router.get('/xcpcgov/qualifies', auth.authMiddleware, auth.requirePerm('xc:read'), wrap((req, res) => {
  const s = pickSeason(req.query.season_id);
  const p = pageArg(req.query);
  const w = ['q.is_deleted=0', 'q.season_id=?']; const args = [s ? s.id : 0];
  if (req.query.status) { w.push('q.status=?'); args.push(req.query.status); }
  const where = w.join(' AND ');
  const rows = db.all(`SELECT q.* FROM xc_qualify q WHERE ${where} ORDER BY q.rank_no IS NULL, q.rank_no, q.total_score DESC LIMIT ? OFFSET ?`, [...args, p.size, p.offset]);
  return ok(res, listOut(rows, db.value(`SELECT COUNT(*) FROM xc_qualify q WHERE ${where}`, args), p));
}));

/** 生成候选：按本赛季已发布网络赛成绩归一，叠加已有 camp/daily 分值，加权排序 */
router.post('/xcpcgov/qualifies/build', auth.authMiddleware, auth.requirePerm('xc:qualify'), wrap((req, res) => {
  const b = req.body || {};
  const s = seasonOf(num(b.season_id)) || pickSeason();
  if (!s) throw new ApiError('请先创建赛季', 40376, 400);
  const weights = { ...DEF_WEIGHTS, ...(b.weights || {}) };
  const wsum = num(weights.net) + num(weights.camp) + num(weights.daily);
  if (wsum <= 0) throw new ApiError('权重合计必须大于 0', 40377, 400);
  const quota = num(b.quota, s.quota_total || 0);
  const src = db.all(`SELECT t.team_id, t.team_name, x.solved, x.penalty, x.score, x.rank_no, x.net_id
    FROM xc_net_score x JOIN xc_net n ON n.id=x.net_id JOIN xc_net_team t ON t.id=x.net_team_id
    WHERE x.is_deleted=0 AND n.is_deleted=0 AND t.is_deleted=0 AND n.season_id=? AND x.published=1
    ORDER BY x.rank_no, x.id`, [s.id]);
  if (!src.length) throw new ApiError('本赛季还没有已发布的预选赛成绩', 40378, 400);
  const maxScore = Math.max(...src.map((r) => num(r.score)), 1);
  const old = db.all('SELECT * FROM xc_qualify WHERE season_id=? AND is_deleted=0', [s.id]);
  const oldMap = {};
  old.forEach((r) => { oldMap[`${r.team_id || ''}|${r.team_name}`] = r; });
  const out = db.tx(() => {
    const kept = [];
    src.forEach((r) => {
      const key = `${r.team_id || ''}|${r.team_name}`;
      const prev = oldMap[key];
      const netScore = normScore(r.score, maxScore);
      const campScore = prev ? num(prev.camp_score) : 0;
      const dailyScore = prev ? num(prev.daily_score) : 0;
      const total = Math.round((netScore * num(weights.net) + campScore * num(weights.camp) + dailyScore * num(weights.daily)) / wsum * 10) / 10;
      const data = {
        net_score: netScore, camp_score: campScore, daily_score: dailyScore,
        weight_json: JSON.stringify(weights), total_score: total, status: prev ? prev.status : 'candidate',
      };
      if (prev) { db.update('xc_qualify', prev.id, data, req.user); kept.push({ id: prev.id, team_name: r.team_name, total, netScore, campScore, dailyScore }); }
      else {
        const id = db.insert('xc_qualify', { season_id: s.id, team_id: r.team_id || null, team_name: r.team_name, ...data, remark: null }, req.user);
        kept.push({ id, team_name: r.team_name, total, netScore, campScore, dailyScore });
      }
    });
    kept.sort((a, b2) => b2.total - a.total || a.team_name.localeCompare(b2.team_name));
    kept.forEach((r, i) => {
      const patch = { rank_no: i + 1 };
      if (quota > 0) patch.remark = i < quota ? '拟出线' : '候补';
      db.update('xc_qualify', r.id, patch, req.user);
    });
    return kept;
  });
  audit.log(req.user, 'build', 'xc_qualify', s.id, { count: out.length, weights, quota }, req);
  return ok(res, { season: s.id, quota, weights, count: out.length, list: out }, `已生成 ${out.length} 条候选并按加权分排序`);
}));

router.patch('/xcpcgov/qualifies/:id', auth.authMiddleware, auth.requirePerm('xc:qualify'), wrap((req, res) => {
  const row = must('xc_qualify', num(req.params.id));
  if (['confirmed', 'rejected'].includes(row.status)) throw new ApiError('已确认的资格不能再改分值，请先撤回', 40379, 400);
  const b = req.body || {};
  const patch = {};
  ['team_name', 'remark', 'objection_note'].forEach((k) => { if (k in b) patch[k] = b[k]; });
  ['camp_score', 'daily_score'].forEach((k) => { if (k in b) patch[k] = Math.max(0, Math.min(100, num(b[k]))); });
  const w = parseJson(row.weight_json, DEF_WEIGHTS);
  const net = num(patch.net_score !== undefined ? patch.net_score : row.net_score);
  const camp = num(patch.camp_score !== undefined ? patch.camp_score : row.camp_score);
  const daily = num(patch.daily_score !== undefined ? patch.daily_score : row.daily_score);
  const wsum = num(w.net, 0.5) + num(w.camp, 0.3) + num(w.daily, 0.2);
  patch.total_score = Math.round((net * num(w.net, 0.5) + camp * num(w.camp, 0.3) + daily * num(w.daily, 0.2)) / (wsum || 1) * 10) / 10;
  db.update('xc_qualify', row.id, patch, req.user);
  audit.log(req.user, 'update', 'xc_qualify', row.id, patch, req);
  return ok(res, { id: row.id, total_score: patch.total_score }, '资格分值已更新');
}));

router.post('/xcpcgov/qualifies/:id/publicity', auth.authMiddleware, auth.requirePerm('xc:publish'), wrap((req, res) => {
  const row = must('xc_qualify', num(req.params.id));
  const b = req.body || {};
  const days = num(b.days, 3);
  const start = b.start || today();
  db.update('xc_qualify', row.id, { status: 'publicity', publicity_start: start, publicity_end: dayPlus(start, days) }, req.user);
  notify.push({
    title: 'XCPC 正赛资格公示', content: `${row.team_name} 进入正赛资格公示，公示期 ${start} 至 ${dayPlus(start, days)}，如有异议请在公示期内提交。`,
    msgType: 'xcpc', bizRef: `xc_qualify:${row.id}`, channel: 'inbox', sender: req.user.name || 'XCPC 赛事组',
  });
  audit.log(req.user, 'publicity', 'xc_qualify', row.id, { start, days }, req);
  return ok(res, { id: row.id, start, end: dayPlus(start, days) }, '已进入公示期并推送通知');
}));

router.post('/xcpcgov/qualifies/:id/objection', auth.authMiddleware, auth.requirePerm('xc:qualify'), wrap((req, res) => {
  const row = must('xc_qualify', num(req.params.id));
  const b = req.body || {};
  if (!b.note) throw new ApiError('请填写异议内容', 40380, 400);
  db.update('xc_qualify', row.id, { status: 'objection', objection_note: b.note }, req.user);
  audit.log(req.user, 'objection', 'xc_qualify', row.id, { note: b.note }, req);
  return ok(res, { id: row.id }, '异议已登记，等待复核');
}));

router.post('/xcpcgov/qualifies/:id/confirm', auth.authMiddleware, auth.requirePerm('xc:qualify'), wrap((req, res) => {
  const row = must('xc_qualify', num(req.params.id));
  const b = req.body || {};
  const rejected = b.status === 'rejected';
  db.update('xc_qualify', row.id, { status: rejected ? 'rejected' : 'confirmed', notify_at: now(), remark: b.remark || row.remark }, req.user);
  notify.push({
    title: rejected ? 'XCPC 正赛资格未通过' : 'XCPC 正赛资格已确认',
    content: rejected ? `${row.team_name} 的正赛资格复核未通过${b.note ? '：' + b.note : ''}。` : `${row.team_name} 已确认获得正赛资格，请按赛站分配与参赛准备流程推进。`,
    msgType: 'xcpc', bizRef: `xc_qualify:${row.id}`, channel: 'inbox', sender: req.user.name || 'XCPC 赛事组',
  });
  audit.log(req.user, 'confirm', 'xc_qualify', row.id, { rejected }, req);
  return ok(res, { id: row.id, status: rejected ? 'rejected' : 'confirmed' }, rejected ? '已标记未通过' : '资格已确认并通知队伍');
}));

router.get('/xcpcgov/qualifies/export', auth.authMiddleware, auth.requirePerm('xc:export'), wrap((req, res) => {
  const s = pickSeason(req.query.season_id);
  const rows = db.all(`SELECT rank_no AS 排名, team_name AS 队伍, net_score AS 预选赛, camp_score AS 集训, daily_score AS 日常模拟,
      total_score AS 加权总分, status AS 状态, remark AS 备注 FROM xc_qualify
    WHERE is_deleted=0 AND season_id=? ORDER BY rank_no IS NULL, rank_no`, [s ? s.id : 0]);
  return csv(res, `xcpc-qualify-${s ? s.code : 'all'}.csv`, cols(['排名', '队伍', '预选赛', '集训', '日常模拟', '加权总分', '状态', '备注']), rows);
}));

/* ------------------------------------------------------------ 赛站与分配 */

router.get('/xcpcgov/sites', auth.authMiddleware, auth.requirePerm('xc:read'), wrap((req, res) => {
  const s = pickSeason(req.query.season_id);
  const rows = db.all(`SELECT t.*, (SELECT COUNT(*) FROM xc_site_alloc a WHERE a.site_id=t.id AND a.is_deleted=0 AND a.status IN ('allocated','confirmed','changed')) AS used
    FROM xc_site t WHERE t.is_deleted=0 AND t.season_id=? ORDER BY t.contest_date, t.id`, [s ? s.id : 0]);
  return ok(res, { season: s, list: rows, count: rows.length });
}));

router.post('/xcpcgov/sites', auth.authMiddleware, auth.requirePerm('xc:site'), wrap((req, res) => {
  const b = req.body || {};
  required(b, ['season_id', 'name']);
  const s = seasonOf(num(b.season_id));
  const code = b.code || db.nextCode('xc_site', 'code', 'SITE');
  const id = db.insert('xc_site', {
    season_id: s.id, code, name: b.name, city: b.city || null, host: b.host || null,
    quota: num(b.quota), difficulty: Math.max(1, Math.min(5, num(b.difficulty, 3))),
    cutline: b.cutline === undefined || b.cutline === null || b.cutline === '' ? null : num(b.cutline),
    contest_date: b.contest_date || null, fee: num(b.fee), status: b.status || 'open', note: b.note || null,
  }, req.user);
  audit.log(req.user, 'create', 'xc_site', id, { code }, req);
  return ok(res, { id }, '赛站已创建');
}));

router.patch('/xcpcgov/sites/:id', auth.authMiddleware, auth.requirePerm('xc:site'), wrap((req, res) => {
  const row = must('xc_site', num(req.params.id));
  if (['closed'].includes(row.status) && req.body.status === undefined) throw new ApiError('赛站已关闭，只能通过变更流程调整', 40381, 400);
  const b = req.body || {};
  const patch = {};
  ['name', 'city', 'host', 'contest_date', 'note', 'status'].forEach((k) => { if (k in b) patch[k] = b[k]; });
  ['quota', 'difficulty', 'cutline', 'fee'].forEach((k) => { if (k in b) patch[k] = b[k] === null || b[k] === '' ? null : num(b[k]); });
  if (!Object.keys(patch).length) throw new ApiError('没有可更新字段', 40364, 400);
  db.update('xc_site', row.id, patch, req.user);
  audit.log(req.user, 'update', 'xc_site', row.id, patch, req);
  return ok(res, { id: row.id }, '赛站已更新');
}));

router.get('/xcpcgov/allocs', auth.authMiddleware, auth.requirePerm('xc:read'), wrap((req, res) => {
  const s = pickSeason(req.query.season_id);
  const p = pageArg(req.query);
  const w = ['a.is_deleted=0', 't.season_id=?']; const args = [s ? s.id : 0];
  if (req.query.site_id) { w.push('a.site_id=?'); args.push(num(req.query.site_id)); }
  if (req.query.status) { w.push('a.status=?'); args.push(req.query.status); }
  const where = w.join(' AND ');
  const rows = db.all(`SELECT a.*, t.name AS site_name, t.quota AS site_quota, t.city
    FROM xc_site_alloc a JOIN xc_site t ON t.id=a.site_id WHERE ${where}
    ORDER BY a.pref_no, a.id LIMIT ? OFFSET ?`, [...args, p.size, p.offset]);
  return ok(res, listOut(rows, db.value(`SELECT COUNT(*) FROM xc_site_alloc a JOIN xc_site t ON t.id=a.site_id WHERE ${where}`, args), p));
}));

/** 志愿填报：同一资格只能一条有效记录 */
router.post('/xcpcgov/allocs', auth.authMiddleware, auth.requirePerm('xc:site'), wrap((req, res) => {
  const b = req.body || {};
  required(b, ['site_id', 'qualify_id']);
  const site = must('xc_site', num(b.site_id));
  const q = must('xc_qualify', num(b.qualify_id));
  if (q.status !== 'confirmed') throw new ApiError('只有已确认资格的队伍可以填报志愿', 40382, 400);
  if (db.get("SELECT id FROM xc_site_alloc WHERE qualify_id=? AND status!='cancelled' AND is_deleted=0", [q.id])) throw new ApiError('该队伍已有有效赛站记录，请走变更流程', 40383, 400);
  const id = db.insert('xc_site_alloc', {
    site_id: site.id, qualify_id: q.id, team_id: q.team_id || null, team_name: q.team_name,
    pref_no: Math.max(1, Math.min(3, num(b.pref_no, 1))), mode: 'manual', status: 'pref', alloc_note: b.note || null,
  }, req.user);
  audit.log(req.user, 'create', 'xc_site_alloc', id, { site: site.id, qualify: q.id }, req);
  return ok(res, { id }, '志愿已填报');
}));

/** 单条分配：容量 + 时间冲突校验 */
router.post('/xcpcgov/allocs/:id/alloc', auth.authMiddleware, auth.requirePerm('xc:site'), wrap((req, res) => {
  const row = must('xc_site_alloc', num(req.params.id));
  const site = must('xc_site', row.site_id);
  const b = req.body || {};
  const used = Number(db.value("SELECT COUNT(*) FROM xc_site_alloc WHERE site_id=? AND is_deleted=0 AND status IN ('allocated','confirmed','changed')", [site.id]) || 0);
  if (site.quota > 0 && used >= site.quota && row.status === 'pref') throw new ApiError(`${site.name} 名额已满（${site.quota}）`, 40384, 400);
  const conflict = db.get("SELECT a.id FROM xc_site_alloc a JOIN xc_site t ON t.id=a.site_id WHERE a.qualify_id=? AND a.id!=? AND a.is_deleted=0 AND a.status IN ('allocated','confirmed','changed') AND t.contest_date=? AND t.contest_date IS NOT NULL", [row.qualify_id, row.id, site.contest_date]);
  if (conflict) throw new ApiError('该队伍在同一天已有其他赛站安排，存在时间冲突', 40385, 400);
  db.update('xc_site_alloc', row.id, { status: 'allocated', mode: b.mode === 'auto' ? 'auto' : 'manual', alloc_note: b.note || row.alloc_note }, req.user);
  audit.log(req.user, 'alloc', 'xc_site_alloc', row.id, { site: site.id }, req);
  return ok(res, { id: row.id, site: site.name }, '赛站已分配');
}));

/** 一键分配：已确认资格按排名、按志愿号贪心，容量不足顺延 */
router.post('/xcpcgov/allocs/auto', auth.authMiddleware, auth.requirePerm('xc:site'), wrap((req, res) => {
  const s = pickSeason(req.body && req.body.season_id);
  if (!s) throw new ApiError('请先创建赛季', 40376, 400);
  const sites = db.all('SELECT * FROM xc_site WHERE is_deleted=0 AND season_id=? AND status=? ORDER BY id', [s.id, 'open']);
  if (!sites.length) throw new ApiError('没有开放中的赛站', 40386, 400);
  const quotaOf = {};
  sites.forEach((t) => { quotaOf[t.id] = { quota: t.quota, used: Number(db.value("SELECT COUNT(*) FROM xc_site_alloc WHERE site_id=? AND is_deleted=0 AND status IN ('allocated','confirmed','changed')", [t.id]) || 0) }; });
  const quals = db.all("SELECT * FROM xc_qualify WHERE is_deleted=0 AND season_id=? AND status='confirmed' ORDER BY rank_no IS NULL, rank_no, total_score DESC", [s.id]);
  if (!quals.length) throw new ApiError('没有已确认资格的队伍', 40387, 400);
  const out = db.tx(() => {
    const result = [];
    quals.forEach((q) => {
      if (db.get("SELECT id FROM xc_site_alloc WHERE qualify_id=? AND is_deleted=0 AND status IN ('allocated','confirmed','changed')", [q.id])) return;
      const prefs = db.all("SELECT * FROM xc_site_alloc WHERE qualify_id=? AND is_deleted=0 AND status='pref' ORDER BY pref_no, id", [q.id]);
      let target = null;
      for (const p of prefs) {
        const cap = quotaOf[p.site_id];
        if (!cap) continue;
        if (cap.quota <= 0 || cap.used < cap.quota) { target = p; break; }
      }
      if (!target) {
        const free = sites.find((t) => quotaOf[t.id].quota <= 0 || quotaOf[t.id].used < quotaOf[t.id].quota);
        if (!free) { result.push({ qualify_id: q.id, team_name: q.team_name, site: null, reason: '全部赛站名额已满' }); return; }
        const id = db.insert('xc_site_alloc', { site_id: free.id, qualify_id: q.id, team_id: q.team_id || null, team_name: q.team_name, pref_no: 3, mode: 'auto', status: 'allocated', alloc_note: '志愿未中，系统调剂' }, req.user);
        quotaOf[free.id].used += 1;
        result.push({ id, qualify_id: q.id, team_name: q.team_name, site: free.name, adjusted: true });
        return;
      }
      db.update('xc_site_alloc', target.id, { status: 'allocated', mode: 'auto' }, req.user);
      quotaOf[target.site_id].used += 1;
      result.push({ id: target.id, qualify_id: q.id, team_name: q.team_name, site: (sites.find((t) => t.id === target.site_id) || {}).name });
    });
    return result;
  });
  audit.log(req.user, 'auto', 'xc_site_alloc', s.id, { count: out.length }, req);
  return ok(res, { season: s.id, count: out.length, list: out }, `已按志愿与排名分配 ${out.length} 支队伍`);
}));

router.post('/xcpcgov/allocs/:id/confirm', auth.authMiddleware, auth.requirePerm('xc:site'), wrap((req, res) => {
  const row = must('xc_site_alloc', num(req.params.id));
  if (row.status === 'pref') throw new ApiError('尚未分配赛站，不能确认', 40388, 400);
  db.update('xc_site_alloc', row.id, { status: 'confirmed', confirmed_at: now() }, req.user);
  const site = db.get('SELECT * FROM xc_site WHERE id=?', [row.site_id]);
  notify.push({
    title: 'XCPC 赛站已确认', content: `${row.team_name} 的参赛赛站已确认为 ${site ? site.name : ''}（${site && site.city ? site.city : ''}）。`,
    msgType: 'xcpc', bizRef: `xc_site_alloc:${row.id}`, channel: 'inbox', sender: req.user.name || 'XCPC 赛事组',
  });
  audit.log(req.user, 'confirm', 'xc_site_alloc', row.id, {}, req);
  return ok(res, { id: row.id }, '赛站已确认并通知队伍');
}));

router.post('/xcpcgov/allocs/:id/change', auth.authMiddleware, auth.requirePerm('xc:site'), wrap((req, res) => {
  const row = must('xc_site_alloc', num(req.params.id));
  const b = req.body || {};
  if (!b.reason) throw new ApiError('请填写变更原因', 40389, 400);
  const patch = { status: 'changed', change_reason: b.reason };
  if (b.site_id) {
    const site = must('xc_site', num(b.site_id));
    patch.site_id = site.id;
    patch.alloc_note = `变更至 ${site.name}`;
  }
  db.update('xc_site_alloc', row.id, patch, req.user);
  audit.log(req.user, 'change', 'xc_site_alloc', row.id, patch, req);
  return ok(res, { id: row.id }, '赛站变更已记录');
}));

/* ------------------------------------------------------------ 参赛准备 */

router.get('/xcpcgov/preps', auth.authMiddleware, auth.requirePerm('xc:read'), wrap((req, res) => {
  const s = pickSeason(req.query.season_id);
  const p = pageArg(req.query);
  const w = ['is_deleted=0', 'season_id=?']; const args = [s ? s.id : 0];
  if (req.query.status) { w.push('status=?'); args.push(req.query.status); }
  if (req.query.risk_level) { w.push('risk_level=?'); args.push(req.query.risk_level); }
  const where = w.join(' AND ');
  const rows = db.all(`SELECT p.*, (SELECT name FROM xc_site WHERE id=p.site_id) AS site_name
    FROM xc_prep p WHERE ${where} ORDER BY p.risk_level DESC, p.id LIMIT ? OFFSET ?`, [...args, p.size, p.offset]);
  return ok(res, listOut(rows, db.value(`SELECT COUNT(*) FROM xc_prep WHERE ${where}`, args), p));
}));

router.post('/xcpcgov/preps', auth.authMiddleware, auth.requirePerm('xc:prep'), wrap((req, res) => {
  const b = req.body || {};
  required(b, ['season_id', 'team_name']);
  const s = seasonOf(num(b.season_id));
  let siteId = b.site_id ? num(b.site_id) : null;
  if (!siteId && b.qualify_id) {
    const a = db.get("SELECT site_id FROM xc_site_alloc WHERE qualify_id=? AND is_deleted=0 AND status!='cancelled' ORDER BY id DESC LIMIT 1", [num(b.qualify_id)]);
    if (a) siteId = a.site_id;
  }
  const id = db.insert('xc_prep', {
    season_id: s.id, team_id: b.team_id ? num(b.team_id) : null, team_name: b.team_name, site_id: siteId,
    receipt_status: 'none', material_json: jsonCol(b.materials || {}), trip_json: jsonCol(b.trip || {}),
    hotel_json: jsonCol(b.hotel || {}), visa_status: b.visa_status || 'na', fee_amount: num(b.fee_amount),
    fee_note: b.fee_note || null, mobilize_at: b.mobilize_at || null,
    risk_level: b.risk_level || 'low', risk_note: b.risk_note || null, status: 'preparing',
  }, req.user);
  audit.log(req.user, 'create', 'xc_prep', id, { team: b.team_name }, req);
  return ok(res, { id }, '参赛准备单已创建');
}));

router.patch('/xcpcgov/preps/:id', auth.authMiddleware, auth.requirePerm('xc:prep'), wrap((req, res) => {
  const row = must('xc_prep', num(req.params.id));
  const b = req.body || {};
  const patch = {};
  ['receipt_status', 'visa_status', 'fee_note', 'mobilize_at', 'risk_level', 'risk_note', 'status'].forEach((k) => { if (k in b) patch[k] = b[k]; });
  ['materials', 'trip', 'hotel'].forEach((k) => { if (k in b) patch[`${k}_json`] = jsonCol(b[k]); });
  if ('fee_amount' in b) patch.fee_amount = num(b.fee_amount);
  if (!Object.keys(patch).length) throw new ApiError('没有可更新字段', 40364, 400);
  db.update('xc_prep', row.id, patch, req.user);
  audit.log(req.user, 'update', 'xc_prep', row.id, patch, req);
  return ok(res, { id: row.id }, '参赛准备已更新');
}));

router.post('/xcpcgov/preps/:id/receipt', auth.authMiddleware, auth.requirePerm('xc:prep'), wrap((req, res) => {
  const row = must('xc_prep', num(req.params.id));
  const b = req.body || {};
  const status = b.status === 'confirmed' ? 'confirmed' : 'submitted';
  db.update('xc_prep', row.id, { receipt_status: status }, req.user);
  audit.log(req.user, 'receipt', 'xc_prep', row.id, { status }, req);
  return ok(res, { id: row.id, status }, status === 'confirmed' ? '回执已确认' : '回执已提交');
}));

router.post('/xcpcgov/preps/:id/risk', auth.authMiddleware, auth.requirePerm('xc:prep'), wrap((req, res) => {
  const row = must('xc_prep', num(req.params.id));
  const b = req.body || {};
  const level = b.level || 'low';
  if (!['low', 'mid', 'high'].includes(level)) throw new ApiError('风险等级不合法', 40390, 400);
  db.update('xc_prep', row.id, { risk_level: level, risk_note: b.note || null, status: level === 'high' ? 'preparing' : row.status }, req.user);
  if (level === 'high') {
    notify.push({
      title: 'XCPC 参赛风险预警', content: `${row.team_name} 的参赛准备存在高风险：${b.note || '材料或行程缺失'}，请尽快处理。`,
      msgType: 'xcpc', bizRef: `xc_prep:${row.id}`, channel: 'inbox', sender: req.user.name || 'XCPC 赛事组',
    });
  }
  audit.log(req.user, 'risk', 'xc_prep', row.id, { level }, req);
  return ok(res, { id: row.id, level }, '风险等级已更新');
}));

/* ------------------------------------------------------------ 赛况跟踪与复盘 */

router.get('/xcpcgov/tracks', auth.authMiddleware, auth.requirePerm('xc:read'), wrap((req, res) => {
  const s = pickSeason(req.query.season_id);
  const p = pageArg(req.query);
  const w = ['is_deleted=0', 'season_id=?']; const args = [s ? s.id : 0];
  if (req.query.site_id) { w.push('site_id=?'); args.push(num(req.query.site_id)); }
  if (req.query.warn_level) { w.push('warn_level=?'); args.push(req.query.warn_level); }
  const where = w.join(' AND ');
  const rows = db.all(`SELECT t.*, (SELECT name FROM xc_site WHERE id=t.site_id) AS site_name FROM xc_track t
    WHERE ${where} ORDER BY t.snapshot_at DESC, t.id DESC LIMIT ? OFFSET ?`, [...args, p.size, p.offset]);
  return ok(res, listOut(rows, db.value(`SELECT COUNT(*) FROM xc_track WHERE ${where}`, args), p));
}));

router.post('/xcpcgov/tracks', auth.authMiddleware, auth.requirePerm('xc:track'), wrap((req, res) => {
  const b = req.body || {};
  required(b, ['season_id', 'team_name']);
  const s = seasonOf(num(b.season_id));
  const warn = b.warn_level || 'none';
  const id = db.insert('xc_track', {
    season_id: s.id, team_id: b.team_id ? num(b.team_id) : null, team_name: b.team_name,
    site_id: b.site_id ? num(b.site_id) : null, stage: b.stage || 'official', snapshot_at: b.snapshot_at || now(),
    solved: num(b.solved), penalty: num(b.penalty), rank_no: b.rank_no ? num(b.rank_no) : null,
    abnormal_type: b.abnormal_type || null, abnormal_note: b.abnormal_note || null, warn_level: warn,
  }, req.user);
  if (warn === 'urgent' || warn === 'warn') {
    notify.push({
      title: `XCPC 赛况${warn === 'urgent' ? '紧急' : ''}预警`, content: `${b.team_name}：${b.abnormal_note || '赛况异常，请关注'}。`,
      msgType: 'xcpc', bizRef: `xc_track:${id}`, channel: 'inbox', sender: req.user.name || 'XCPC 赛事组',
    });
  }
  audit.log(req.user, 'create', 'xc_track', id, { team: b.team_name }, req);
  return ok(res, { id }, '赛况快照已记录');
}));

router.get('/xcpcgov/tracks/:id', auth.authMiddleware, auth.requirePerm('xc:read'), wrap((req, res) => {
  const row = must('xc_track', num(req.params.id));
  const history = db.all('SELECT * FROM xc_track WHERE season_id=? AND team_name=? AND is_deleted=0 ORDER BY snapshot_at, id', [row.season_id, row.team_name]);
  return ok(res, { track: row, history, count: history.length });
}));

router.get('/xcpcgov/reviews', auth.authMiddleware, auth.requirePerm('xc:read'), wrap((req, res) => {
  const s = pickSeason(req.query.season_id);
  const rows = db.all(`SELECT r.*, (SELECT name FROM xc_site WHERE id=r.site_id) AS site_name FROM xc_review r
    WHERE r.is_deleted=0 AND r.season_id=? ORDER BY r.id DESC`, [s ? s.id : 0]);
  return ok(res, { season: s, list: rows, count: rows.length });
}));

router.post('/xcpcgov/reviews', auth.authMiddleware, auth.requirePerm('xc:track'), wrap((req, res) => {
  const b = req.body || {};
  required(b, ['season_id', 'team_name']);
  const s = seasonOf(num(b.season_id));
  const id = db.insert('xc_review', {
    season_id: s.id, team_id: b.team_id ? num(b.team_id) : null, team_name: b.team_name,
    site_id: b.site_id ? num(b.site_id) : null, summary: b.summary || null, problems: b.problems || null,
    lessons: b.lessons || null, next_plan: b.next_plan || null, report_url: b.report_url || null,
  }, req.user);
  audit.log(req.user, 'create', 'xc_review', id, { team: b.team_name }, req);
  return ok(res, { id }, '赛后复盘已提交');
}));

/* ------------------------------------------------------------ 竞赛档案 */

router.get('/xcpcgov/archives', auth.authMiddleware, auth.requirePerm('xc:read'), wrap((req, res) => {
  const s = pickSeason(req.query.season_id);
  const p = pageArg(req.query);
  const w = ['a.is_deleted=0', 'a.season_id=?']; const args = [s ? s.id : 0];
  if (req.query.award_level) { w.push('a.award_level=?'); args.push(req.query.award_level); }
  if (req.query.keyword) { w.push('(a.team_name LIKE ? OR a.cert_no LIKE ? OR a.award_name LIKE ?)'); const k = `%${req.query.keyword}%`; args.push(k, k, k); }
  const where = w.join(' AND ');
  const rows = db.all(`SELECT a.*, (SELECT name FROM xc_site WHERE id=a.site_id) AS site_name FROM xc_archive a
    WHERE ${where} ORDER BY a.archive_year DESC, a.id DESC LIMIT ? OFFSET ?`, [...args, p.size, p.offset]);
  return ok(res, listOut(rows, db.value(`SELECT COUNT(*) FROM xc_archive a WHERE ${where}`, args), p));
}));

router.post('/xcpcgov/archives', auth.authMiddleware, auth.requirePerm('xc:archive'), wrap((req, res) => {
  const b = req.body || {};
  required(b, ['season_id', 'team_name']);
  const s = seasonOf(num(b.season_id));
  const id = db.insert('xc_archive', {
    season_id: s.id, team_id: b.team_id ? num(b.team_id) : null, team_name: b.team_name,
    member_names: b.member_names || null, site_id: b.site_id ? num(b.site_id) : null,
    award_level: b.award_level || 'none', award_name: b.award_name || null, cert_no: b.cert_no || null,
    cert_url: b.cert_url || null, cert_verified: 0, archive_year: num(b.archive_year, s.year), tags: b.tags || null,
  }, req.user);
  audit.log(req.user, 'create', 'xc_archive', id, { team: b.team_name }, req);
  return ok(res, { id }, '参赛记录已归档');
}));

router.post('/xcpcgov/archives/:id/verify', auth.authMiddleware, auth.requirePerm('xc:archive'), wrap((req, res) => {
  const row = must('xc_archive', num(req.params.id));
  db.update('xc_archive', row.id, { cert_verified: 1 }, req.user);
  audit.log(req.user, 'verify', 'xc_archive', row.id, {}, req);
  return ok(res, { id: row.id }, '证书已核验');
}));

router.get('/xcpcgov/archives/export', auth.authMiddleware, auth.requirePerm('xc:export'), wrap((req, res) => {
  const s = pickSeason(req.query.season_id);
  const rows = db.all(`SELECT archive_year AS 年度, team_name AS 队伍, member_names AS 队员, award_level AS 获奖等级,
      award_name AS 奖项, cert_no AS 证书编号, CASE cert_verified WHEN 1 THEN '已核验' ELSE '未核验' END AS 证书状态
    FROM xc_archive WHERE is_deleted=0 AND season_id=? ORDER BY archive_year DESC, id DESC`, [s ? s.id : 0]);
  return csv(res, `xcpc-archive-${s ? s.code : 'all'}.csv`, cols(['年度', '队伍', '队员', '获奖等级', '奖项', '证书编号', '证书状态']), rows);
}));

/* ------------------------------------------------------------ 赛事信息库与日历 */

router.get('/xcpcgov/infos', auth.authMiddleware, auth.requirePerm('xc:read'), wrap((req, res) => {
  const s = pickSeason(req.query.season_id);
  const p = pageArg(req.query);
  const w = ['is_deleted=0', '(season_id=? OR season_id IS NULL)']; const args = [s ? s.id : 0];
  if (req.query.info_type) { w.push('info_type=?'); args.push(req.query.info_type); }
  if (req.query.keyword) { w.push('(title LIKE ? OR content LIKE ?)'); const k = `%${req.query.keyword}%`; args.push(k, k); }
  const where = w.join(' AND ');
  const rows = db.all(`SELECT * FROM xc_info WHERE ${where} ORDER BY pinned DESC, publish_at DESC, id DESC LIMIT ? OFFSET ?`, [...args, p.size, p.offset]);
  return ok(res, listOut(rows, db.value(`SELECT COUNT(*) FROM xc_info WHERE ${where}`, args), p));
}));

router.post('/xcpcgov/infos', auth.authMiddleware, auth.requirePerm('xc:publish'), wrap((req, res) => {
  const b = req.body || {};
  required(b, ['title']);
  const id = db.insert('xc_info', {
    season_id: b.season_id ? num(b.season_id) : null, info_type: b.info_type || 'notice',
    title: b.title, content: b.content || null, site_id: b.site_id ? num(b.site_id) : null,
    publish_at: b.publish_at || today(), expire_at: b.expire_at || null, pinned: b.pinned ? 1 : 0,
    status: b.status || 'published',
  }, req.user);
  audit.log(req.user, 'create', 'xc_info', id, { title: b.title }, req);
  return ok(res, { id }, '信息已发布');
}));

router.patch('/xcpcgov/infos/:id', auth.authMiddleware, auth.requirePerm('xc:publish'), wrap((req, res) => {
  const row = must('xc_info', num(req.params.id));
  const b = req.body || {};
  const patch = {};
  ['title', 'content', 'info_type', 'publish_at', 'expire_at', 'status'].forEach((k) => { if (k in b) patch[k] = b[k]; });
  if ('pinned' in b) patch.pinned = b.pinned ? 1 : 0;
  if (!Object.keys(patch).length) throw new ApiError('没有可更新字段', 40364, 400);
  db.update('xc_info', row.id, patch, req.user);
  audit.log(req.user, 'update', 'xc_info', row.id, patch, req);
  return ok(res, { id: row.id }, '信息已更新');
}));

/** 赛事日历：赛季、网络赛、赛站、日历类信息合并，按日期升序 */
router.get('/xcpcgov/calendar', auth.authMiddleware, auth.requirePerm('xc:read'), wrap((req, res) => {
  const s = pickSeason(req.query.season_id);
  if (!s) return ok(res, { season: null, list: [], count: 0 });
  const rows = [];
  if (s.start_date) rows.push({ date: s.start_date, type: 'season', title: `${s.name} 开始`, ref: `season:${s.id}` });
  if (s.end_date) rows.push({ date: s.end_date, type: 'season', title: `${s.name} 结束`, ref: `season:${s.id}` });
  db.all('SELECT * FROM xc_net WHERE is_deleted=0 AND season_id=?', [s.id]).forEach((n) => {
    if (n.signup_start) rows.push({ date: n.signup_start, type: 'net', title: `${n.name} 报名开始`, ref: `net:${n.id}` });
    if (n.signup_end) rows.push({ date: n.signup_end, type: 'net', title: `${n.name} 报名截止`, ref: `net:${n.id}` });
    if (n.contest_date) rows.push({ date: n.contest_date, type: 'net', title: `${n.name} 比赛`, ref: `net:${n.id}` });
  });
  db.all('SELECT * FROM xc_site WHERE is_deleted=0 AND season_id=?', [s.id]).forEach((t) => {
    if (t.contest_date) rows.push({ date: t.contest_date, type: 'site', title: `${t.name} 正赛`, ref: `site:${t.id}` });
  });
  db.all("SELECT * FROM xc_info WHERE is_deleted=0 AND season_id=? AND info_type='calendar' AND status='published'", [s.id]).forEach((i) => {
    if (i.publish_at) rows.push({ date: i.publish_at, type: 'info', title: i.title, ref: `info:${i.id}` });
  });
  rows.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return ok(res, { season: s, list: rows, count: rows.length });
}));

module.exports = router;
