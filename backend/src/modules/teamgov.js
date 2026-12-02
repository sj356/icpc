/**
 * 模块 8 组队管理增强（主题讨论 8「8、组队管理」38 条回复 → v1.7）。
 *
 * 本模块只补讨论区相对原有 team.js（正式/临时队伍、席位、入队审批、互补度推荐）的增量，
 * 不重做组队：队伍 CRUD、加人确认、分工、match-score、推荐采纳仍走 /api/teams*。
 *
 * 讨论区依据（括号内为学习通楼号，逐条可回溯）：
 *  A. FR-TEAM-001 能力评估 → 改名「个人能力评估与能力模型」：维度与固定权重做成可配置
 *     模型（40292 校验权重合计），客观数据自动计算 + 教练/本人人工补录，复核、存档作为
 *     组队依据，历史版本对比与成长趋势，导出个人能力报告
 *     （37/36/34/27/26/25/21/19/16/13/8/5 楼）
 *  B. FR-TEAM-002 组队建议 → 一期只做能力互补，量化知识点覆盖率与剩余盲区、逐维理由、
 *     一次给多套备选方案，允许人工调整且不强制；性格匹配 / 协作默契度 / AI 复杂算法
 *     明确暂缓二期（34/30/29/26/21/18/17/16/15/11/9/8/6/5/4 楼）
 *  C. FR-TEAM-003 队伍组建 → 学员发起组队申请 → 邀请 → 队员在线确认 → 人数与在队校验 →
 *     老师审核 → 生成队伍编号并锁定队伍信息；队长可按个人赛实力排行推选
 *     （36/33/27/16/15/13/10/9/4/2 楼）
 *  D. FR-TEAM-004 队伍档案 → 改名「队伍档案管理」：学期快照归档成员构成、训练记录、
 *     竞赛成绩、目标赛事，支持版本对比与全周期留存（34/27/16/13/11/10/2 楼）
 *  E. FR-TEAM-005 组队训练管理 → 训练任务发布、模拟赛组织、签到、批改等实体功能全部剔除，
 *     与训练域 trn_*、集训域 camp_* 重复，本域只给 team_id 归属的只读边界视图
 *     （34/22/21/14/11 楼）
 *  F. FR-TEAM-006 队伍调整 → 改名「队伍动态调整审批」：换人/退队/补位/拆分/重组/换队长
 *     走队长一审 + 管理员二审，原因必填、前后队员结构留痕，杜绝私自换队
 *     （34/27/18/17/16/13/12/10/6/5/4 楼）
 *  G. FR-TEAM-007 队伍排名 → 改名「队伍积分与排名管理」：竞赛成绩/刷题总量/正确率/
 *     团队稳定性/出勤率/能力评估六维加权出榜，保留批次与升降历史，按排名自动筛选参赛
 *     资格并允许人工微调留痕（34/27/18/16/13/6/5 楼）
 *  H. 新增诉求：队员个人信息维护（33/15 楼）、组队全流程通知（33/24 楼，复用 ntf_message）、
 *     评估依据存档（34/27 楼）
 *
 * 刻意不做（见 /teamgov/defer 与 README 第 9 节）：MBTI 与默契度参与打分、机器学习自动
 * 推荐、自动抓取外校 OJ 榜单、跨校组队推荐。
 */
const express = require('express');
const db = require('../core/db');
const { ok, wrap, required, one, csv, ApiError } = require('../core/http');
const auth = require('../core/auth');
const audit = require('../core/audit');
const dict = require('../core/dict');
const notify = require('../core/notify');
const { currentTerm } = require('./organization');

const router = express.Router();
const MAX_SEATS = 3;                       // 老师原表 FR-TEAM-003：3 人一队
const INVITE_DAYS = 3;                     // 邀请确认时限（天）
const num = (v, def = 0) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? def : Number(v));
const today = () => new Date().toISOString().slice(0, 10);
const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const dayPlus = (base, n) => new Date(Date.parse(base) + n * 864e5).toISOString().slice(0, 10);
/* 学期口径：优先取训练域正在运行的学期（与 camp/asm/trn 的 term_code 同一口径），
   取不到再退回组织年度，避免出现「队伍在秋季学期、评估落在年度」的错位。 */
const teachingTerm = () => {
  const r = db.get("SELECT term_code FROM trn_plan WHERE is_deleted=0 AND status='running' AND term_code IS NOT NULL ORDER BY id DESC LIMIT 1");
  return (r && r.term_code) || currentTerm();
};
const termOf = (v) => v || teachingTerm();
const norm = (v, cap) => (v === null || v === undefined ? 0 : Math.min(100, Math.round((Number(v) / cap) * 1000) / 10));
const sum = (sql, params) => Number(db.value(sql, params) || 0);

/** 能力模型默认维度与固定权重（34/21 楼：权重要固定下来，不能每次口头约定） */
const DEF_DIMS = [
  { code: 'algo', label: '算法基础', weight: 0.25 },
  { code: 'code', label: '代码实现', weight: 0.2 },
  { code: 'debug', label: 'Debug 与对拍', weight: 0.15 },
  { code: 'topic', label: '专题短板', weight: 0.2 },
  { code: 'contest', label: '正式赛发挥', weight: 0.2 },
];
/** 排名六维权重（34 楼：竞赛成绩、刷题总量、正确率、团队稳定性、出勤率，另加能力评估） */
const RANK_WEIGHTS = { contest: 0.3, solved: 0.2, accuracy: 0.15, attendance: 0.15, stability: 0.1, eval: 0.1 };

const dimsOf = (model) => {
  const d = db.jsonCol(model, 'dims', null);
  return Array.isArray(d) && d.length ? d : DEF_DIMS;
};
const activeModel = (term) =>
  db.get('SELECT * FROM team_eval_model WHERE is_deleted=0 AND term_code=? AND enabled=1 ORDER BY id DESC', [term]) ||
  db.get('SELECT * FROM team_eval_model WHERE is_deleted=0 AND term_code IS NULL ORDER BY id DESC', []) ||
  db.get('SELECT * FROM team_eval_model WHERE is_deleted=0 ORDER BY id DESC', []);
const teamOf = (id) => one(db.get('SELECT * FROM team_team WHERE id=? AND is_deleted=0', [id]), '队伍不存在');
const memberOf = (id) => one(db.get('SELECT id,name,code,grade,major,rating,member_status FROM mem_member WHERE id=? AND is_deleted=0', [id]), '队员不存在');
const roster = (teamId) => db.all(
  `SELECT tm.*, m.name FROM team_member tm LEFT JOIN mem_member m ON m.id=tm.member_id
   WHERE tm.team_id=? AND tm.status='active' ORDER BY tm.seat`, [teamId]);
const inTeam = (memberId) => db.get("SELECT team_id FROM team_member WHERE member_id=? AND status='active'", [memberId]);
const ratingOf = (score) => (score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 55 ? 'C' : 'D');

/* ============================================================ 客观数据（评估与排名共用一套口径） */

function objective(memberId, term) {
  const solved = sum('SELECT COALESCE(SUM(solved_count),0) FROM trn_score WHERE member_id=? AND is_deleted=0', [memberId]);
  const submit = sum('SELECT COALESCE(SUM(submit_count),0) FROM trn_assignment WHERE member_id=? AND is_deleted=0', [memberId]);
  const accepted = sum('SELECT COALESCE(SUM(accepted_count),0) FROM trn_assignment WHERE member_id=? AND is_deleted=0', [memberId]);
  const cap = db.get('SELECT * FROM pf_capability WHERE member_id=? AND is_deleted=0 ORDER BY id DESC LIMIT 1', [memberId]);
  const ct = db.get(
    `SELECT COALESCE(SUM(score),0) sc, COUNT(*) c,
            SUM(CASE WHEN medal IN ('gold','silver','bronze') THEN 1 ELSE 0 END) g
     FROM ct_result WHERE member_id=? AND is_deleted=0`, [memberId]) || {};
  const ms = db.get('SELECT COALESCE(SUM(score),0) sc FROM ms_result WHERE member_id=? AND is_deleted=0', [memberId]) || {};
  const signin = db.get(
    `SELECT COUNT(*) total, SUM(CASE WHEN status IN ('normal','present','late') THEN 1 ELSE 0 END) ok
     FROM trn_checkin WHERE member_id=? AND is_deleted=0`, [memberId]) || {};
  return {
    term,
    solved,
    accuracy: submit > 0 ? Math.round((accepted / submit) * 1000) / 1000 : null,
    contest_count: num(ct.c),
    contest_score: num(ct.sc) + num(ms.sc),
    award_count: num(ct.g),
    attendance: signin.total ? Math.round((num(signin.ok) / signin.total) * 1000) / 1000 : null,
    weak: db.jsonCol(cap, 'weak_points', []),
    strong: db.jsonCol(cap, 'strong_points', []),
    cap_rating: cap && cap.rating ? Number(cap.rating) : null,
  };
}

/** 各维度：客观分与人工补录分按 manualRatio 混合（26/19 楼双轨） */
function dimScores(model, ob, manual, manualRatio) {
  const out = {};
  for (const d of dimsOf(model)) {
    let auto;
    switch (d.code) {
      case 'algo': auto = norm(ob.solved, 200); break;
      case 'code': auto = ob.accuracy === null ? 50 : Math.round(ob.accuracy * 1000) / 10; break;
      case 'debug': auto = Math.min(100, (ob.accuracy === null ? 50 : Math.round(ob.accuracy * 1000) / 10) * 0.8 + ob.award_count * 8); break;
      case 'topic': auto = Math.max(20, 100 - (Array.isArray(ob.weak) ? ob.weak.length : 0) * 15); break;
      case 'contest': auto = norm(ob.contest_score, 500); break;
      default: auto = norm(ob.cap_rating ? ob.cap_rating / 24 : null, 100) || 50;
    }
    const m = manual[d.code] === undefined ? null : num(manual[d.code], null);
    out[d.code] = {
      label: d.label || d.code, weight: num(d.weight, 0.2),
      auto: Math.round(auto * 10) / 10, manual: m,
      score: Math.round((m === null ? auto : auto * (1 - manualRatio) + m * manualRatio) * 10) / 10,
    };
  }
  return out;
}
const totalOf = (sc) => Math.round(Object.values(sc).reduce((s, v) => s + v.score * v.weight, 0) * 10) / 10;

/* ============================================================ 概览 / 边界 / 暂缓 */

router.get('/teamgov/overview', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const term = termOf(req.query.termCode);
  return ok(res, {
    term_code: term, max_seats: MAX_SEATS,
    teams: sum('SELECT COUNT(*) FROM team_team WHERE is_deleted=0'),
    active_teams: sum("SELECT COUNT(*) FROM team_team WHERE is_deleted=0 AND status='active'"),
    locked_teams: sum('SELECT COUNT(*) FROM team_team WHERE is_deleted=0 AND locked=1'),
    teamless_members: sum(
      `SELECT COUNT(*) FROM mem_member m WHERE m.is_deleted=0 AND m.member_status='active'
       AND NOT EXISTS (SELECT 1 FROM team_member tm WHERE tm.member_id=m.id AND tm.status='active')`),
    applies: sum('SELECT COUNT(*) FROM team_apply WHERE is_deleted=0'),
    apply_stage: {
      邀请中: sum("SELECT COUNT(*) FROM team_apply WHERE is_deleted=0 AND status IN ('invited','partial')"),
      待审核: sum("SELECT COUNT(*) FROM team_apply WHERE is_deleted=0 AND status='all_confirmed'"),
      已建队: sum("SELECT COUNT(*) FROM team_apply WHERE is_deleted=0 AND status='formed'"),
      失效: sum("SELECT COUNT(*) FROM team_apply WHERE is_deleted=0 AND status IN ('rejected','cancelled','expired')"),
    },
    changes_pending: sum("SELECT COUNT(*) FROM team_change WHERE is_deleted=0 AND status IN ('draft','captain_ok')"),
    changes_approved: sum("SELECT COUNT(*) FROM team_change WHERE is_deleted=0 AND status='approved'"),
    evals: sum('SELECT COUNT(*) FROM team_eval WHERE is_deleted=0'),
    eval_unreviewed: sum("SELECT COUNT(*) FROM team_eval WHERE is_deleted=0 AND status='draft'"),
    eval_reviewed: sum("SELECT COUNT(*) FROM team_eval WHERE is_deleted=0 AND status IN ('reviewed','archived')"),
    profiles: sum('SELECT COUNT(*) FROM team_profile WHERE is_deleted=0'),
    archives: sum('SELECT COUNT(*) FROM team_archive WHERE is_deleted=0'),
    archives_published: sum("SELECT COUNT(*) FROM team_archive WHERE is_deleted=0 AND status='published'"),
    rank_batches: sum('SELECT COUNT(*) FROM team_rank_batch WHERE term_code=?', [term]),
    quals: sum('SELECT COUNT(*) FROM team_qual WHERE is_deleted=0'),
    quals_published: sum("SELECT COUNT(*) FROM team_qual WHERE is_deleted=0 AND status IN ('published','locked')"),
  });
}));

router.get('/teamgov/defer', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => ok(res, {
  note: '讨论区明确「暂缓二期」或「剔除」的条目，一期不实现（括号内为楼号）',
  deferred: [
    { item: '性格匹配（MBTI）参与组队打分', reason: '缺少可信测量与样本，一期只用能力互补；MBTI 数据仍由模块 10 保存但不接入推荐', floors: '30/29/26/21/11/17/16/6/5/9/2 楼' },
    { item: '协作默契度自动评分', reason: '需要长期配合样本，一期改为参考合练记录（trn_task.team_id）由教练人工判断', floors: '30/21/11/17/9 楼' },
    { item: 'AI / 机器学习自动打分与自动组队', reason: '一期用可解释的加权互补度，避免黑箱不可复核；推荐结果不强制', floors: '24/26/15 楼' },
    { item: '自动抓取外校 OJ 榜单与账号数据', reason: '接口与合规成本高，一期维持手动录入 + CSV 导入', floors: '25/24 楼' },
    { item: '跨校组队高级智能推荐', reason: '本系统只覆盖校内队伍', floors: '34 楼' },
  ],
  removed: [
    { item: 'FR-TEAM-005 内的训练任务发布 / 模拟赛组织 / 签到 / 批改', replacement: '复用训练域 trn_task、trn_assignment、trn_checkin、trn_review 与集训域 camp_*、ms_*；本域只提供只读归属视图（/teams/:id/training、/teamgov/boundary）', floors: '34/22/21/14/11 楼' },
    { item: '重复的集训队伍分组规则', replacement: '沿用集训域 camp_team_rule（蛇形/新老搭配/自由/指定）与 /api/camp-team-rules/:trid/apply', floors: '22/14 楼' },
    { item: '重复的队伍 CRUD 与入队确认', replacement: '沿用 /api/teams* 原有 13 条接口，本域只补申请审批链与锁定', floors: '34/13 楼' },
  ],
})));

router.get('/teamgov/boundary', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const term = termOf(req.query.termCode);
  const teams = db.all('SELECT * FROM team_team WHERE is_deleted=0 AND term_code=? ORDER BY id', [term]);
  return ok(res, {
    term_code: term,
    note: 'FR-TEAM-005 已剔除重复建设：以下各队的训练与成绩数据全部来自训练域/集训域，本域不落库',
    items: teams.map((t) => ({
      team_id: t.id, team_name: t.name, code: t.code, status: t.status, locked: t.locked,
      members: roster(t.id).map((m) => m.name || `#${m.member_id}`),
      own_tasks: sum('SELECT COUNT(*) FROM trn_task WHERE team_id=? AND is_deleted=0', [t.id]),
      camp_tasks: sum(
        `SELECT COUNT(DISTINCT tk.id) FROM trn_task tk JOIN trn_assignment a ON a.task_id=tk.id
         WHERE tk.is_deleted=0 AND a.member_id IN (${roster(t.id).map(() => '?').join(',') || '-1'})`,
        roster(t.id).map((m) => m.member_id)),
      contest_results: sum('SELECT COUNT(*) FROM ct_result WHERE team_id=? AND is_deleted=0', [t.id]),
      mock_papers: sum(
        `SELECT COUNT(DISTINCT mp.id) FROM qb_mock_paper mp JOIN trn_task tk ON tk.id=mp.task_id
         WHERE mp.is_deleted=0 AND tk.is_deleted=0 AND tk.team_id=?`, [t.id]),
      view_api: `/api/teams/${t.id}/training`,
    })),
  });
}));

/* ============================================================ A 能力模型 */

router.get('/teamgov/eval-models', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const term = termOf(req.query.termCode);
  const items = db.all('SELECT * FROM team_eval_model WHERE is_deleted=0 ORDER BY (term_code IS NULL), id DESC')
    .map((m) => ({ ...m, dims: dimsOf(m), weight_sum: Math.round(dimsOf(m).reduce((s, d) => s + num(d.weight), 0) * 1000) / 1000, term_match: m.term_code === term }));
  return ok(res, { term_code: term, default_dims: DEF_DIMS, active_model_id: activeModel(term) ? activeModel(term).id : null, items });
}));

router.post('/teamgov/eval-models', auth.authMiddleware, auth.requirePerm('team:update'), wrap((req, res) => {
  required(req.body, ['name']);
  const dims = (Array.isArray(req.body.dims) && req.body.dims.length ? req.body.dims : DEF_DIMS)
    .map((d) => ({ code: d.code, label: d.label || d.code, weight: num(d.weight) }));
  const sumw = Math.round(dims.reduce((s, d) => s + d.weight, 0) * 1000) / 1000;
  if (Math.abs(sumw - 1) > 0.001) throw new ApiError(`维度权重合计必须为 1，当前 ${sumw}`, 40292);
  const codes = dims.map((d) => d.code);
  if (new Set(codes).size !== codes.length) throw new ApiError('维度代码重复', 40293);
  const term = req.body.termCode ? String(req.body.termCode) : null;
  const id = db.insert('team_eval_model', {
    name: req.body.name, term_code: term, dims: JSON.stringify(dims),
    note: req.body.note || null, enabled: req.body.enabled === false ? 0 : 1, builtin: 0,
  }, req.user.username);
  if (num(db.value('SELECT enabled FROM team_eval_model WHERE id=?', [id]), 0) === 1) {
    if (term) db.run('UPDATE team_eval_model SET enabled=0 WHERE id<>? AND (term_code=? OR term_code IS NULL)', [id, term]);
    else db.run('UPDATE team_eval_model SET enabled=0 WHERE id<>?', [id]);
  }
  audit.log(req.user, 'CREATE', 'team_eval_model', id, { after: { name: req.body.name, weight_sum: sumw } }, req);
  return ok(res, { id, dims, weight_sum: sumw });
}));

router.patch('/teamgov/eval-models/:mid/enabled', auth.authMiddleware, auth.requirePerm('team:update'), wrap((req, res) => {
  const m = one(db.get('SELECT * FROM team_eval_model WHERE id=? AND is_deleted=0', [req.params.mid]), '能力模型不存在');
  const to = req.body.enabled === undefined ? (m.enabled ? 0 : 1) : (req.body.enabled ? 1 : 0);
  db.tx(() => {
    if (to === 1) {
      // 启用互斥：同学期模型与「通用模型（term 为空）」一起让位，避免同时出现两个 active
      if (m.term_code) db.run('UPDATE team_eval_model SET enabled=0 WHERE id<>? AND (term_code=? OR term_code IS NULL)', [m.id, m.term_code]);
      else db.run('UPDATE team_eval_model SET enabled=0 WHERE id<>?', [m.id]);
    }
    db.update('team_eval_model', m.id, { enabled: to }, req.user.username);
  });
  return ok(res, { id: m.id, enabled: to });
}));

/* ============================================================ A 个人能力评估 */

const evalView = (e) => ({
  ...e, dims: db.jsonCol(e, 'dims', {}), radar: db.jsonCol(e, 'radar', {}), tags: db.jsonCol(e, 'tags', []),
  weak_points: db.jsonCol(e, 'weak_points', []), strong_points: db.jsonCol(e, 'strong_points', []),
  data_from: db.jsonCol(e, 'data_from', {}),
  source_label: dict.dictLabel('team_eval_source', e.source),
  status_label: dict.dictLabel('team_eval_status', e.status),
  member_name: (db.get('SELECT name FROM mem_member WHERE id=?', [e.member_id]) || {}).name,
});

router.get('/teamgov/evals', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const term = termOf(req.query.termCode);
  const where = ['term_code=?']; const params = [term];
  if (req.query.memberId) { where.push('member_id=?'); params.push(req.query.memberId); }
  if (req.query.status) { where.push('status=?'); params.push(req.query.status); }
  if (req.query.rating) { where.push('rating=?'); params.push(req.query.rating); }
  const result = db.page('team_eval', { where, params, order: 'final_score DESC, id DESC', query: req.query, keyword: req.query.keyword, keywordCols: [] });
  result.list = result.list.map(evalView);
  return ok(res, { ...result, term_code: term, latest_version: sum('SELECT COALESCE(MAX(version_no),0) FROM team_eval WHERE term_code=?', [term]) });
}));

router.post('/teamgov/evals/compute', auth.authMiddleware, auth.requirePerm('team:update'), wrap((req, res) => {
  const term = termOf(req.body.termCode);
  const model = activeModel(term);
  let ids = Array.isArray(req.body.memberIds) ? req.body.memberIds.map(Number).filter(Boolean)
    : String(req.body.memberIds || '').split(',').filter(Boolean).map(Number);
  if (!ids.length) {
    ids = db.all("SELECT id FROM mem_member WHERE is_deleted=0 AND member_status='active' ORDER BY id").map((r) => r.id);
  }
  if (req.body.limit) ids = ids.slice(0, num(req.body.limit));
  if (req.body.dryRun) {
    return ok(res, { term_code: term, dry_run: true, members: ids.length, preview: ids.slice(0, 3).map((id) => ({ member_id: id, ...objective(id, term) })) });
  }
  const items = db.tx(() => ids.map((mid) => {
    const ob = objective(mid, term);
    const sc = dimScores(model, ob, {}, 0);
    const score = totalOf(sc);
    const version = sum('SELECT COALESCE(MAX(version_no),0) FROM team_eval WHERE member_id=? AND term_code=?', [mid, term]) + 1;
    const id = db.insert('team_eval', {
      member_id: mid, term_code: term, version_no: version, model_id: model ? model.id : null,
      dims: JSON.stringify(sc),
      radar: JSON.stringify(Object.fromEntries(Object.entries(sc).map(([k, v]) => [k, v.score]))),
      tags: JSON.stringify(ob.strong), auto_score: score, manual_score: null, final_score: score,
      rating: ratingOf(score), solved_count: ob.solved, accuracy: ob.accuracy,
      weak_points: JSON.stringify(ob.weak), strong_points: JSON.stringify(ob.strong),
      data_from: JSON.stringify({ trn_score: ob.solved, trn_assignment: ob.accuracy, ct_result: ob.contest_score, pf_capability: ob.cap_rating }),
      source: 'auto', status: 'draft',
    }, req.user.username);
    return { eval_id: id, member_id: mid, member_name: memberOf(mid).name, version_no: version, final_score: score };
  }));
  audit.log(req.user, 'CREATE', 'team_eval', null, { summary: `自动生成 ${items.length} 条能力评估` }, req);
  return ok(res, { term_code: term, model_id: model ? model.id : null, computed: items.length, items: items.slice(0, 20) });
}));

router.post('/teamgov/evals', auth.authMiddleware, auth.requirePerm('team:update'), wrap((req, res) => {
  required(req.body, ['memberId']);
  const mid = num(req.body.memberId);
  memberOf(mid);
  const term = termOf(req.body.termCode);
  const model = activeModel(term);
  const ob = objective(mid, term);
  const manual = req.body.dims && typeof req.body.dims === 'object' ? req.body.dims : {};
  if (req.body.allowAuto === false) {
    for (const k of Object.keys(manual)) if (num(manual[k], -1) < 0) throw new ApiError('纯人工录入时维度分不能为负', 40294);
    if (!Object.keys(manual).length) throw new ApiError('纯人工录入至少要给一个维度分', 40295);
  }
  const ratio = req.body.allowAuto === false ? 1 : Math.min(1, Math.max(0, num(req.body.manualRatio, 0.4)));
  const sc = dimScores(model, ob, manual, ratio);
  const score = totalOf(sc);
  const version = sum('SELECT COALESCE(MAX(version_no),0) FROM team_eval WHERE member_id=? AND term_code=?', [mid, term]) + 1;
  const id = db.insert('team_eval', {
    member_id: mid, term_code: term, version_no: version, model_id: model ? model.id : null,
    dims: JSON.stringify(sc),
    radar: JSON.stringify(Object.fromEntries(Object.entries(sc).map(([k, v]) => [k, v.score]))),
    tags: JSON.stringify(Array.isArray(req.body.tags) ? req.body.tags : ob.strong),
    auto_score: req.body.allowAuto === false ? null : totalOf(dimScores(model, ob, {}, 0)),
    manual_score: totalOf(Object.fromEntries(Object.entries(sc).map(([k, v]) => [k, { ...v, score: v.manual === null ? v.auto : v.manual }]))),
    final_score: score, rating: req.body.rating || ratingOf(score),
    solved_count: ob.solved, accuracy: ob.accuracy,
    weak_points: JSON.stringify(Array.isArray(req.body.weakPoints) ? req.body.weakPoints : ob.weak),
    strong_points: JSON.stringify(Array.isArray(req.body.strongPoints) ? req.body.strongPoints : ob.strong),
    data_from: JSON.stringify({ manual_ratio: ratio, trn_score: ob.solved, ct_result: ob.contest_score }),
    source: Object.keys(manual).length ? (req.body.allowAuto === false ? 'manual' : 'mixed') : 'auto',
    status: 'draft', note: req.body.note || null,
  }, req.user.username);
  if (req.body.notify !== false) {
    notify.push({
      memberIds: [mid], title: `能力评估 v${version} 待复核`,
      content: `${term} 综合分 ${score}（评级 ${ratingOf(score)}），请在组队页核对各维度分。`,
      msgType: 'team', bizRef: `team_eval:${id}`,
    });
  }
  return ok(res, { id, version_no: version, final_score: score, rating: ratingOf(score), dims: sc });
}));

router.get('/teamgov/evals/:mid/history', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const mid = Number(req.params.mid);
  const where = ['member_id=?']; const params = [mid];
  if (req.query.termCode) { where.push('term_code=?'); params.push(req.query.termCode); }
  const rows = db.all(
    `SELECT * FROM team_eval WHERE is_deleted=0 AND ${where.join(' AND ')} ORDER BY term_code, version_no`, params
  ).map(evalView);
  const trend = rows.map((r) => ({ term_code: r.term_code, version_no: r.version_no, score: r.final_score, rating: r.rating, status: r.status }));
  const growth = rows.length >= 2 ? Math.round(((rows[rows.length - 1].final_score || 0) - (rows[0].final_score || 0)) * 10) / 10 : null;
  const dimTrend = {};
  for (const r of rows) for (const [k, v] of Object.entries(r.dims)) (dimTrend[k] = dimTrend[k] || []).push({ version: `${r.term_code} v${r.version_no}`, score: v.score });
  return ok(res, {
    member_id: mid, member_name: rows.length ? rows[0].member_name : (memberOf(mid).name),
    versions: rows.length, items: rows, trend, growth, dim_trend: dimTrend,
  });
}));

router.get('/teamgov/evals/:eid', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const e = one(db.get('SELECT * FROM team_eval WHERE id=? AND is_deleted=0', [req.params.eid]), '评估记录不存在');
  return ok(res, { ...evalView(e), objective: objective(e.member_id, e.term_code) });
}));

router.post('/teamgov/evals/:eid/review', auth.authMiddleware, auth.requirePerm('team:update'), wrap((req, res) => {
  const e = one(db.get('SELECT * FROM team_eval WHERE id=? AND is_deleted=0', [req.params.eid]), '评估记录不存在');
  if (e.status === 'archived') throw new ApiError('评估已存档，不能再复核（存档即作为组队依据固化）', 40296);
  const pass = req.body.pass !== false;
  if (!pass && !req.body.reason) throw new ApiError('打回必须写明原因', 40297);
  const sc = { ...evalView(e).dims };
  if (pass && req.body.dims && typeof req.body.dims === 'object') {
    for (const [k, v] of Object.entries(req.body.dims)) {
      if (!sc[k]) throw new ApiError(`维度 ${k} 不在启用模型内`, 40298);
      sc[k] = { ...sc[k], manual: num(v), score: num(v) };
    }
  }
  const score = totalOf(sc);
  db.update('team_eval', e.id, {
    status: pass ? 'reviewed' : 'draft', dims: JSON.stringify(sc),
    radar: JSON.stringify(Object.fromEntries(Object.entries(sc).map(([k, v]) => [k, v.score]))),
    final_score: score, rating: req.body.rating || ratingOf(score),
    reviewer: req.user.username, reviewed_at: now(),
    review_note: pass ? (req.body.note || '教练已复核') : req.body.reason,
  }, req.user.username);
  notify.push({
    memberIds: [e.member_id], title: `能力评估已${pass ? '复核通过' : '打回'}`,
    content: `${e.term_code} 第 ${e.version_no} 版综合分 ${score}${pass ? '' : '，原因：' + req.body.reason}`,
    msgType: 'team', bizRef: `team_eval:${e.id}`,
  });
  audit.log(req.user, 'UPDATE', 'team_eval', e.id, { after: { status: pass ? 'reviewed' : 'draft', final_score: score } }, req);
  return ok(res, { id: e.id, status: pass ? 'reviewed' : 'draft', final_score: score, rating: ratingOf(score), dims: sc });
}));

router.post('/teamgov/evals/:eid/archive', auth.authMiddleware, auth.requirePerm('team:update'), wrap((req, res) => {
  const e = one(db.get('SELECT * FROM team_eval WHERE id=? AND is_deleted=0', [req.params.eid]), '评估记录不存在');
  if (e.status !== 'reviewed') throw new ApiError('只有「已复核」的评估可以存档作为组队依据', 40296);
  db.tx(() => {
    db.update('team_eval', e.id, { status: 'archived', review_note: req.body.note || '存档，作为本学期组队与资格判定依据' }, req.user.username);
    const tags = db.jsonCol(e, 'strong_points', []);
    db.run("UPDATE team_member SET skill_tags=? WHERE member_id=? AND status='active'", [JSON.stringify(tags), e.member_id]);
  });
  return ok(res, { id: e.id, status: 'archived', skill_tags: db.jsonCol(e, 'strong_points', []) });
}));

router.get('/teamgov/eval-report/:mid', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const mid = Number(req.params.mid);
  const term = termOf(req.query.termCode);
  const row = db.get(
    'SELECT * FROM team_eval WHERE is_deleted=0 AND member_id=? AND term_code=? AND status<>? ORDER BY version_no DESC',
    [mid, term, 'draft']);
  if (!row) throw new ApiError('该队员本学期还没有已复核的评估记录', 40299, 404);
  const e = evalView(row);
  const m = memberOf(mid);
  const lines = [
    `# ${m.name} · ${term} 个人能力报告`,
    `综合分 ${e.final_score}（评级 ${e.rating}，版本 v${e.version_no}，状态 ${e.status_label}，来源 ${e.source_label}）`,
    '',
    '## 各维度得分',
    ...Object.values(e.dims).map((d) => `- ${d.label}：${d.score}（客观 ${d.auto}${d.manual === null ? '' : ' / 人工 ' + d.manual}，权重 ${d.weight}）`),
    '',
    `## 优势：${(e.strong_points || []).join('、') || '—'}`,
    `## 短板：${(e.weak_points || []).join('、') || '—'}`,
    `## 刷题 ${e.solved_count} 题，正确率 ${e.accuracy === null ? '—' : Math.round(e.accuracy * 1000) / 10 + '%'}`,
    `## 历史版本：${db.all('SELECT version_no, term_code, final_score FROM team_eval WHERE member_id=? AND is_deleted=0 ORDER BY term_code, version_no', [mid]).map((r) => `${r.term_code} v${r.version_no}=${r.final_score}`).join(' → ')}`,
  ];
  if (req.query.format === 'csv') {
    return csv(res, `能力报告_${m.name}_${term}.csv`,
      [{ label: '维度', key: 'label' }, { label: '得分', key: 'score' }, { label: '客观分', key: 'auto' }, { label: '人工分', key: 'manual' }, { label: '权重', key: 'weight' }],
      Object.values(e.dims));
  }
  return ok(res, {
    member_id: mid, member_name: m.name, term_code: term, eval_id: e.id,
    final_score: e.final_score, rating: e.rating, markdown: lines.join('\n'),
    file_name: `能力报告_${m.name}_${term}.md`,
  });
}));

router.get('/teamgov/eval-matrix', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const term = termOf(req.query.termCode);
  const model = activeModel(term);
  const dims = dimsOf(model);
  const rows = db.all(
    `SELECT * FROM team_eval WHERE is_deleted=0 AND term_code=? AND status IN ('reviewed','archived')
     ORDER BY final_score DESC LIMIT 200`, [term]);
  const best = {};
  for (const r of rows) { if (!best[r.member_id] || num(r.version_no) > num(best[r.member_id].version_no)) best[r.member_id] = r; }
  const items = Object.values(best).sort((a, b) => num(b.final_score) - num(a.final_score)).map((e) => {
    const d = db.jsonCol(e, 'dims', {});
    return {
      member_id: e.member_id, member_name: memberOf(e.member_id).name, version_no: e.version_no,
      score: e.final_score, rating: e.rating, status: e.status, solved: e.solved_count, accuracy: e.accuracy,
      scores: Object.fromEntries(dims.map((x) => [x.code, d[x.code] ? d[x.code].score : null])),
      weak: db.jsonCol(e, 'weak_points', []), team_id: (inTeam(e.member_id) || {}).team_id || null,
    };
  });
  return ok(res, {
    term_code: term, model_id: model ? model.id : null,
    columns: dims.map((d) => ({ code: d.code, label: d.label, weight: d.weight })),
    items, covered: items.length,
    coverage_by_dim: Object.fromEntries(dims.map((d) => [d.code, items.filter((x) => num(x.scores[d.code]) >= 70).length])),
  });
}));

/* ============================================================ H 队员个人信息维护（33/15 楼） */

function canSee(req, p) {
  if (['super_admin', 'president', 'coach'].includes(req.user.role)) return true;
  if (p.member_id === req.user.memberId) return true;
  if (req.user.role === 'vice_president' || req.user.role === 'director') return p.privacy !== 'self';
  if (p.privacy === 'all') return true;
  if (p.privacy === 'admin') return false;
  if (p.privacy === 'team') {
    const a = inTeam(req.user.memberId); const b = inTeam(p.member_id);
    return !!(a && b && a.team_id === b.team_id);
  }
  return false;
}

router.get('/teamgov/profiles', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const term = termOf(req.query.termCode);
  const rows = db.all('SELECT * FROM team_profile WHERE is_deleted=0 AND term_code=? ORDER BY member_id', [term]);
  const items = []; const hidden = [];
  for (const p of rows) {
    if (!canSee(req, p)) { hidden.push(p.member_id); continue; }
    const m = memberOf(p.member_id);
    items.push({
      member_id: p.member_id, member_name: m.name, grade: p.grade || m.grade, major: p.major || m.major,
      intent_role: p.intent_role, intent_role_label: p.intent_role ? dict.dictLabel('team_role', p.intent_role) : null,
      time_slots: db.jsonCol(p, 'time_slots', []), strengths: p.strengths, weaknesses: p.weaknesses,
      goal: p.goal, privacy: p.privacy,
      privacy_label: dict.dictLabel('team_profile_visibility', p.privacy),
      mobile: p.member_id === req.user.memberId || ['super_admin', 'president', 'coach', 'vice_president', 'director'].includes(req.user.role) ? p.mobile : '（按可见范围隐藏）',
      team_id: (inTeam(p.member_id) || {}).team_id || null, filled_at: p.filled_at,
    });
  }
  const active = sum("SELECT COUNT(*) FROM mem_member WHERE is_deleted=0 AND member_status='active'");
  return ok(res, {
    term_code: term, total: items.length, hidden: hidden.length,
    unfilled: active - rows.length, items,
    by_intent_role: items.reduce((a, x) => { const k = x.intent_role || 'unset'; a[k] = (a[k] || 0) + 1; return a; }, {}),
  });
}));

router.get('/teamgov/profile/:mid', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const mid = Number(req.params.mid);
  const term = termOf(req.query.termCode);
  const p = db.get('SELECT * FROM team_profile WHERE is_deleted=0 AND member_id=? AND term_code=?', [mid, term]);
  if (!p) return ok(res, { member_id: mid, member_name: memberOf(mid).name, term_code: term, filled: false, profile: null });
  if (!canSee(req, p)) throw new ApiError('该队员的个人信息对你不可见', 40300, 403);
  return ok(res, { member_id: mid, member_name: memberOf(mid).name, term_code: term, filled: true, profile: { ...p, time_slots: db.jsonCol(p, 'time_slots', []) } });
}));

router.put('/teamgov/profile/:mid', auth.authMiddleware, auth.requirePerm('team:apply'), wrap((req, res) => {
  const mid = Number(req.params.mid);
  memberOf(mid);
  const self = req.user.memberId === mid;
  if (!self && !['super_admin', 'president', 'coach', 'vice_president', 'director'].includes(req.user.role)) {
    throw new ApiError('只能维护本人的个人信息，管理员可代录', 40301, 403);
  }
  const term = termOf(req.body.termCode);
  if (req.body.intentRole && !dict.DICTS.team_role.some((d) => d.code === req.body.intentRole)) throw new ApiError('意向分工取值非法', 40302);
  if (req.body.privacy && !dict.DICTS.team_profile_visibility.some((d) => d.code === req.body.privacy)) throw new ApiError('可见范围取值非法', 40303);
  if (req.body.mobile && !/^1[3-9]\d{9}$/.test(String(req.body.mobile))) throw new ApiError('手机号格式不正确', 40304);
  const exist = db.get('SELECT * FROM team_profile WHERE member_id=? AND term_code=?', [mid, term]);
  if (!exist && req.body.overwrite === false) throw new ApiError('该队员本学期还没有个人信息', 40305, 404);
  const data = {
    member_id: mid, term_code: term, grade: req.body.grade, major: req.body.major,
    intent_role: req.body.intentRole === undefined ? (exist ? exist.intent_role : null) : (req.body.intentRole || null),
    time_slots: JSON.stringify(Array.isArray(req.body.timeSlots) ? req.body.timeSlots : (exist ? db.jsonCol(exist, 'time_slots', []) : [])),
    strengths: req.body.strengths === undefined ? (exist ? exist.strengths : null) : req.body.strengths,
    weaknesses: req.body.weaknesses === undefined ? (exist ? exist.weaknesses : null) : req.body.weaknesses,
    goal: req.body.goal === undefined ? (exist ? exist.goal : null) : req.body.goal,
    mobile: req.body.mobile === undefined ? (exist ? exist.mobile : null) : (req.body.mobile || null),
    privacy: req.body.privacy || (exist ? exist.privacy : 'team'),
    filled_at: now(), note: req.body.note || (exist ? exist.note : null),
  };
  const id = exist ? (db.update('team_profile', exist.id, data, req.user.username), exist.id)
    : db.insert('team_profile', { ...data, created_by: req.user.username }, req.user.username);
  return ok(res, { id, member_id: mid, term_code: term, saved: true, visibility: data.privacy, created: !exist });
}));

/* ============================================================ C 组队申请审批链 */

function applyView(a) {
  const confirms = db.all('SELECT * FROM team_apply_confirm WHERE apply_id=? ORDER BY seat', [a.id]);
  return {
    ...a,
    invite_members: db.jsonCol(a, 'invite_members', []), roles: db.jsonCol(a, 'roles', {}),
    status_label: dict.dictLabel('team_apply_status', a.status),
    applicant_name: (db.get('SELECT name FROM mem_member WHERE id=?', [a.applicant_member_id]) || {}).name,
    captain_name: a.captain_member_id ? (db.get('SELECT name FROM mem_member WHERE id=?', [a.captain_member_id]) || {}).name : null,
    team_name: a.team_id ? (db.get('SELECT name FROM team_team WHERE id=?', [a.team_id]) || {}).name : null,
    confirms: confirms.map((c) => ({
      ...c, member_name: (db.get('SELECT name FROM mem_member WHERE id=?', [c.member_id]) || {}).name,
      role_label: c.role ? dict.dictLabel('team_role', c.role) : null,
      status_label: dict.dictLabel('team_confirm_status', c.status),
    })),
    accepted: confirms.filter((c) => c.status === 'accepted').length,
    refused: confirms.filter((c) => c.status === 'declined').length,
    pending: confirms.filter((c) => c.status === 'pending').length,
    seats_left: MAX_SEATS - confirms.filter((c) => c.status !== 'declined').length,
  };
}

router.get('/teamgov/applies', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const where = []; const params = [];
  if (req.query.status) { where.push('status=?'); params.push(req.query.status); }
  if (req.query.termCode) { where.push('term_code=?'); params.push(req.query.termCode); }
  if (req.query.mine && req.user.memberId) { where.push('(applicant_member_id=? OR captain_member_id=?)'); params.push(req.user.memberId, req.user.memberId); }
  if (req.query.invitedTo && req.user.memberId) {
    where.push('id IN (SELECT apply_id FROM team_apply_confirm WHERE member_id=? AND status=\'pending\')');
    params.push(req.user.memberId);
  }
  const result = db.page('team_apply', { where, params, order: `CASE status WHEN 'all_confirmed' THEN 0 WHEN 'partial' THEN 1 WHEN 'invited' THEN 2 ELSE 3 END, id DESC`, query: req.query, keyword: req.query.keyword, keywordCols: ['name', 'code'] });
  result.list = result.list.map(applyView);
  return ok(res, result);
}));

router.post('/teamgov/applies', auth.authMiddleware, auth.requirePerm('team:apply'), wrap((req, res) => {
  required(req.body, ['name']);
  const term = termOf(req.body.termCode);
  if (db.get('SELECT id FROM team_team WHERE name=? AND is_deleted=0', [req.body.name])) throw new ApiError('队名与已有队伍重复', 40306);
  if (db.get("SELECT id FROM team_apply WHERE name=? AND is_deleted=0 AND status IN ('invited','partial','all_confirmed')", [req.body.name])) throw new ApiError('已有同名组队申请在流程中', 40306);
  const applicant = num(req.body.applicantMemberId) || req.user.memberId;
  if (!applicant) throw new ApiError('当前账号没有关联会员，无法发起组队申请', 40307);
  memberOf(applicant);
  if (inTeam(applicant)) throw new ApiError('你已在队伍中，换队请走队伍调整审批单', 40308);
  if (db.get("SELECT id FROM team_apply WHERE is_deleted=0 AND applicant_member_id=? AND status IN ('invited','partial','all_confirmed')", [applicant])) throw new ApiError('已有待处理的组队申请，请先撤回', 40309);
  const captainMode = req.body.captainMode || 'self';
  if (!dict.DICTS.team_captain_mode.some((d) => d.code === captainMode)) throw new ApiError('队长产生方式非法', 40310);
  let captain = applicant;
  if (captainMode === 'invite') {
    captain = num(req.body.captainMemberId);
    if (!captain) throw new ApiError('邀请既有队长时需给出队长', 40311);
    if (!db.get('SELECT id FROM mem_member WHERE id=? AND is_deleted=0', [captain])) throw new ApiError('队长候选人不存在', 40312, 404);
  } else if (captainMode === 'appoint') {
    captain = num(req.body.captainMemberId) || applicant;
  }
  if (captain !== applicant && inTeam(captain)) throw new ApiError('该队长候选人已在其他队伍', 40308);
  let invites = Array.from(new Set((Array.isArray(req.body.inviteMemberIds) ? req.body.inviteMemberIds : []).map(Number).filter(Boolean)))
    .filter((id) => id !== applicant && id !== captain);
  if (captain !== applicant) invites = invites.filter((id) => id !== captain);
  const seats = MAX_SEATS - (captain === applicant ? 1 : 2);
  if (invites.length > seats) throw new ApiError(`最多再邀请 ${seats} 人（含队长共 ${MAX_SEATS} 人）`, 40313);
  if (req.body.strict !== false && invites.length < seats) {
    // 34 楼：允许先发起、后续补邀请，但必须显式声明 nonStrict，否则视为名单不全
    if (!req.body.allowIncomplete) throw new ApiError(`队员不足 ${MAX_SEATS} 人，需补邀请或传 allowIncomplete=1`, 40314);
  }
  for (const id of [...invites, ...(captain !== applicant ? [captain] : [])]) {
    if (!db.get('SELECT id FROM mem_member WHERE id=? AND is_deleted=0', [id])) throw new ApiError(`队员 ${id} 不存在`, 40312, 404);
    const cur = inTeam(id);
    if (cur) throw new ApiError(`${memberOf(id).name} 已在队伍 ${cur.team_id}，不能重复组队`, 40308);
  }
  const roles = req.body.roles && typeof req.body.roles === 'object' ? req.body.roles : {};
  for (const v of Object.values(roles)) if (v && !dict.DICTS.team_role.some((d) => d.code === v)) throw new ApiError(`分工 ${v} 非法`, 40315);
  const deadline = req.body.confirmDeadline || `${dayPlus(today(), INVITE_DAYS)} 23:59:59`;
  if (deadline <= now()) throw new ApiError('邀请确认截止时间必须晚于当前时间', 40316);
  const id = db.tx(() => {
    const aid = db.insert('team_apply', {
      code: db.nextCode('team_apply', 'code', 'TMA', 4), team_id: null, name: req.body.name,
      team_type: req.body.teamType || 'formal', contest_type: req.body.contestType || null,
      camp_id: num(req.body.campId) || null, term_code: term,
      applicant_member_id: applicant, captain_member_id: captain,
      invite_members: JSON.stringify(invites), roles: JSON.stringify(roles),
      goal_contest: req.body.goalContest || null, reason: req.body.reason || null,
      status: invites.length || captain !== applicant ? 'invited' : 'all_confirmed',
      confirm_deadline: deadline,
    }, req.user.username);
    let seat = 1;
    for (const mid of [applicant, ...(captain !== applicant ? [captain] : []), ...invites]) {
      db.insert('team_apply_confirm', {
        apply_id: aid, member_id: mid, seat: seat++, role: roles[String(mid)] || null,
        status: mid === applicant ? 'accepted' : 'pending',
        confirmed_at: mid === applicant ? now() : null,
        note: mid === applicant ? '发起人自带确认' : null,
      }, req.user.username);
    }
    const targets = [...invites, ...(captain !== applicant ? [captain] : [])];
    if (targets.length) {
      notify.push({
        memberIds: targets, title: '收到组队邀请',
        content: `${memberOf(applicant).name} 邀请你加入队伍「${req.body.name}」（${term}），请在 ${deadline} 前确认。`,
        msgType: 'team', bizRef: `team_apply:${aid}`,
      });
    }
    return aid;
  });
  audit.log(req.user, 'CREATE', 'team_apply', id, { after: { name: req.body.name, captain, invites } }, req);
  return ok(res, applyView(db.get('SELECT * FROM team_apply WHERE id=?', [id])));
}));

router.get('/teamgov/applies/:aid', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const a = one(db.get('SELECT * FROM team_apply WHERE id=? AND is_deleted=0', [req.params.aid]), '组队申请不存在');
  return ok(res, applyView(a));
}));

router.post('/teamgov/applies/:aid/confirm', auth.authMiddleware, auth.requirePerm('team:apply'), wrap((req, res) => {
  const a = one(db.get('SELECT * FROM team_apply WHERE id=? AND is_deleted=0', [req.params.aid]), '组队申请不存在');
  if (!['invited', 'partial'].includes(a.status)) throw new ApiError('该申请已不在邀请阶段', 40317);
  const mid = num(req.body.memberId) || req.user.memberId;
  const c = one(db.get('SELECT * FROM team_apply_confirm WHERE apply_id=? AND member_id=?', [a.id, mid]), '你没有收到该申请的邀请', 40318);
  if (c.status !== 'pending') return ok(res, { id: c.id, status: c.status, already: true });
  if (!selfOrAdmin(req, mid)) throw new ApiError('只能本人确认入队', 40319, 403);
  const overdue = a.confirm_deadline && a.confirm_deadline < now();
  const pass = req.body.pass !== false;
  if (!pass && !req.body.reason) throw new ApiError('拒绝邀请必须写明原因', 40320);
  db.tx(() => {
    db.update('team_apply_confirm', c.id, {
      status: overdue ? 'expired' : (pass ? 'accepted' : 'declined'), confirmed_at: now(),
      note: overdue ? '超过确认时限自动作废' : (pass ? (req.body.note || '同意入队') : req.body.reason),
    }, req.user.username);
    const pending = sum("SELECT COUNT(*) FROM team_apply_confirm WHERE apply_id=? AND status='pending'", [a.id]);
    const refused = sum("SELECT COUNT(*) FROM team_apply_confirm WHERE apply_id=? AND status IN ('declined','expired')", [a.id]);
    let st = a.status;
    if (overdue || !pass) st = refused ? 'partial' : a.status;
    else st = pending === 0 ? 'all_confirmed' : 'partial';
    if (st !== a.status) db.update('team_apply', a.id, { status: st }, req.user.username);
    notify.push({
      memberIds: [a.applicant_member_id], title: `组队邀请${overdue ? '超时' : pass ? '已接受' : '被拒绝'}`,
      content: `${memberOf(mid).name} ${overdue ? '超时未确认' : pass ? '确认加入' : '婉拒'}「${a.name}」，剩余待确认 ${pending} 人。`,
      msgType: 'team', bizRef: `team_apply:${a.id}`,
    });
    return st;
  });
  const fresh = applyView(db.get('SELECT * FROM team_apply WHERE id=?', [a.id]));
  return ok(res, { id: c.id, status: fresh.confirms.find((x) => x.member_id === mid).status, apply_status: fresh.status, pending: fresh.pending, accepted: fresh.accepted, overdue });
}));

function selfOrAdmin(req, mid) {
  return req.user.memberId === mid || ['super_admin', 'president', 'coach'].includes(req.user.role);
}

router.post('/teamgov/applies/:aid/review', auth.authMiddleware, auth.requirePerm('team:approve'), wrap((req, res) => {
  const a = one(db.get('SELECT * FROM team_apply WHERE id=? AND is_deleted=0', [req.params.aid]), '组队申请不存在');
  if (a.status === 'formed') return ok(res, { ...applyView(a), repeated: true });
  if (!['all_confirmed', 'partial'].includes(a.status)) throw new ApiError('全员确认后（或至少队长与发起人确认）才能审核', 40321);
  const pass = req.body.pass !== false;
  if (!pass && !req.body.reason) throw new ApiError('驳回必须填写原因', 40322);
  const accepted = db.all("SELECT * FROM team_apply_confirm WHERE apply_id=? AND status='accepted' ORDER BY seat", [a.id]);
  if (pass && accepted.length < 2) throw new ApiError(`至少 2 人已确认才能建队（当前 ${accepted.length} 人）`, 40323);
  if (pass && accepted.length > MAX_SEATS) throw new ApiError(`确认人数超过 ${MAX_SEATS} 人`, 40313);
  const out = db.tx(() => {
    if (!pass) {
      db.update('team_apply', a.id, {
        status: 'rejected', reviewer: req.user.username, reviewed_at: now(),
        reject_reason: req.body.reason, review_note: req.body.reason,
      }, req.user.username);
      notify.push({ memberIds: [a.applicant_member_id], title: '组队申请被驳回', content: `「${a.name}」：${req.body.reason}`, msgType: 'team', bizRef: `team_apply:${a.id}` });
      return { status: 'rejected' };
    }
    const teamId = db.insert('team_team', {
      code: db.nextCode('team_team', 'code', 'TM', 4), name: a.name, team_type: a.team_type,
      contest_type: a.contest_type, captain_member_id: a.captain_member_id, term_code: a.term_code,
      status: 'active', remark: a.reason, camp_id: a.camp_id, apply_id: a.id,
      goal_contest: a.goal_contest, locked: 1, locked_at: now(),
      captain_mode: a.captain_member_id === a.applicant_member_id ? 'self' : 'appoint',
    }, req.user.username);
    const roles = db.jsonCol(a, 'roles', {});
    let seat = 1;
    for (const c of accepted) {
      db.insert('team_member', {
        team_id: teamId, member_id: c.member_id, seat: seat++,
        role: c.member_id === a.captain_member_id ? 'captain' : (roles[String(c.member_id)] || c.role || 'member'),
        status: 'active', joined_at: now(), source: 'apply', apply_id: a.id, skill_tags: '[]',
      }, req.user.username);
      notify.push({
        memberIds: [c.member_id], title: '队伍已成立',
        content: `「${a.name}」（编号 ${db.value('SELECT code FROM team_team WHERE id=?', [teamId])}）已通过审核，队伍信息已锁定，后续变更需走调整审批。`,
        msgType: 'team', bizRef: `team:${teamId}`,
      });
    }
    db.update('team_apply', a.id, {
      status: 'formed', team_id: teamId, reviewer: req.user.username, reviewed_at: now(),
      review_note: req.body.note || '审核通过，队伍信息已锁定', locked: 1, locked_at: now(),
    }, req.user.username);
    return { status: 'formed', team_id: teamId, team_code: db.value('SELECT code FROM team_team WHERE id=?', [teamId]) };
  });
  audit.log(req.user, 'UPDATE', 'team_apply', a.id, { after: out }, req);
  return ok(res, { id: a.id, ...out });
}));

router.post('/teamgov/applies/:aid/withdraw', auth.authMiddleware, auth.requirePerm('team:apply'), wrap((req, res) => {
  const a = one(db.get('SELECT * FROM team_apply WHERE id=? AND is_deleted=0', [req.params.aid]), '组队申请不存在');
  if (a.status === 'formed') throw new ApiError('已建队，只能通过队伍调整处理', 40324);
  if (['rejected', 'cancelled', 'expired'].includes(a.status)) throw new ApiError('该申请已终结', 40325);
  if (a.applicant_member_id !== req.user.memberId && !['super_admin', 'president', 'coach'].includes(req.user.role)) {
    throw new ApiError('只有发起人可以撤回', 40326, 403);
  }
  db.tx(() => {
    db.update('team_apply', a.id, { status: 'cancelled', review_note: req.body.reason || '发起人撤回' }, req.user.username);
    const ids = db.all("SELECT member_id FROM team_apply_confirm WHERE apply_id=? AND status='pending'", [a.id]).map((r) => r.member_id);
    db.run("UPDATE team_apply_confirm SET status='expired', note='申请已撤回' WHERE apply_id=? AND status='pending'", [a.id]);
    if (ids.length) notify.push({ memberIds: ids, title: '组队邀请已撤回', content: `「${a.name}」的邀请不再有效。`, msgType: 'team', bizRef: `team_apply:${a.id}` });
  });
  return ok(res, applyView(db.get('SELECT * FROM team_apply WHERE id=?', [a.id])));
}));

router.post('/teamgov/applies/expire-check', auth.authMiddleware, auth.requirePerm('team:update'), wrap((req, res) => {
  const rows = db.all("SELECT * FROM team_apply WHERE is_deleted=0 AND status IN ('invited','partial') AND confirm_deadline IS NOT NULL");
  const items = [];
  db.tx(() => {
    for (const a of rows) {
      if (a.confirm_deadline >= now()) continue;
      const ids = db.all("SELECT member_id FROM team_apply_confirm WHERE apply_id=? AND status='pending'", [a.id]).map((r) => r.member_id);
      db.run("UPDATE team_apply_confirm SET status='expired' WHERE apply_id=? AND status='pending'", [a.id]);
      db.update('team_apply', a.id, { status: 'expired', review_note: '邀请超时失效' }, req.user.username);
      notify.push({ memberIds: [a.applicant_member_id, ...ids], title: '组队邀请超时失效', content: `「${a.name}」超过确认时限，申请作废，可重新发起。`, msgType: 'team', bizRef: `team_apply:${a.id}` });
      items.push({ id: a.id, code: a.code, name: a.name, expired_confirmations: ids.length });
    }
  });
  return ok(res, { scanned: rows.length, expired: items.length, items });
}));

router.get('/teamgov/captain-candidates', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const term = termOf(req.query.termCode);
  const rows = db.all(
    `SELECT member_id, MAX(version_no) v, final_score, rating FROM team_eval
     WHERE is_deleted=0 AND term_code=? AND status IN ('reviewed','archived') GROUP BY member_id
     ORDER BY final_score DESC LIMIT 100`, [term]);
  return ok(res, {
    term_code: term, basis: '按已复核/已存档能力评估综合分排行，供教练推选队长（34/27 楼）',
    items: rows.map((r, i) => {
      const m = memberOf(r.member_id);
      const ob = objective(r.member_id, term);
      return {
        rank_no: i + 1, member_id: r.member_id, name: m.name, code: m.code, grade: m.grade,
        final_score: r.final_score, rating: r.rating, solved: ob.solved, contests: ob.contest_count, awards: ob.award_count,
        team_id: (inTeam(r.member_id) || {}).team_id || null, available: inTeam(r.member_id) ? 0 : 1,
      };
    }),
  });
}));

/* ============================================================ F 队伍调整两级审批 */

function changeView(c) {
  return {
    ...c,
    from_members: db.jsonCol(c, 'from_members', []), to_members: db.jsonCol(c, 'to_members', []),
    status_label: dict.dictLabel('team_change_status', c.status),
    type_label: dict.dictLabel('team_change_type', c.type),
    team_name: (db.get('SELECT name FROM team_team WHERE id=?', [c.team_id]) || {}).name,
    applicant_name: c.applicant_member_id ? (db.get('SELECT name FROM mem_member WHERE id=?', [c.applicant_member_id]) || {}).name : null,
  };
}
const diffOf = (c) => {
  const v = changeView(c);
  return {
    out: v.from_members.filter((m) => !v.to_members.find((x) => x.member_id === m.member_id)),
    in: v.to_members.filter((m) => !v.from_members.find((x) => x.member_id === m.member_id)),
    kept: v.to_members.filter((m) => v.from_members.find((x) => x.member_id === m.member_id)),
  };
};

router.get('/teamgov/changes', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const where = []; const params = [];
  if (req.query.teamId) { where.push('team_id=?'); params.push(req.query.teamId); }
  if (req.query.status) { where.push('status=?'); params.push(req.query.status); }
  if (req.query.type) { where.push('type=?'); params.push(req.query.type); }
  if (req.query.mine && req.user.memberId) { where.push('applicant_member_id=?'); params.push(req.user.memberId); }
  const result = db.page('team_change', { where, params, order: `CASE status WHEN 'draft' THEN 0 WHEN 'captain_ok' THEN 1 WHEN 'approved' THEN 2 ELSE 3 END, id DESC`, query: req.query, keyword: req.query.keyword, keywordCols: ['change_no', 'reason'] });
  result.list = result.list.map(changeView);
  result.pending = result.list.filter((r) => ['draft', 'captain_ok', 'approved'].includes(r.status)).length;
  return ok(res, result);
}));

router.post('/teamgov/changes', auth.authMiddleware, auth.requirePerm('team:apply'), wrap((req, res) => {
  required(req.body, ['teamId', 'reason']);
  const t = teamOf(num(req.body.teamId));
  const type = req.body.type || 'replace';
  if (!dict.DICTS.team_change_type.some((d) => d.code === type)) throw new ApiError('调整类型非法', 40327);
  const now2 = roster(t.id);
  if (!now2.length) throw new ApiError('该队伍没有在队成员，无法发起调整', 40328);
  const from = now2.map((m) => ({ member_id: m.member_id, name: m.name || memberOf(m.member_id).name, seat: m.seat, role: m.role }));
  let to;
  if (type === 'quit') {
    const out = num(req.body.outMemberId);
    if (!out || !now2.find((m) => m.member_id === out)) throw new ApiError('要退队的队员不在本队', 40329);
    to = from.filter((m) => m.member_id !== out).map((m, i) => ({ ...m, seat: i + 1 }));
  } else if (type === 'captain') {
    const nc = num(req.body.newCaptainId);
    if (!nc || !now2.find((m) => m.member_id === nc)) throw new ApiError('请指定本队成员为新队长', 40330);
    to = from.map((m) => ({ ...m, role: m.member_id === nc ? 'captain' : (m.role === 'captain' ? 'member' : m.role) }));
  } else if (type === 'split') {
    if (!req.body.newTeamName) throw new ApiError('拆分需给出新队伍名称', 40331);
    if (db.get('SELECT id FROM team_team WHERE name=? AND is_deleted=0', [req.body.newTeamName])) throw new ApiError('新队名已被占用', 40306);
    const outs = (Array.isArray(req.body.outMemberIds) ? req.body.outMemberIds : []).map(Number).filter(Boolean);
    if (!outs.length || outs.length >= from.length) throw new ApiError('拆分需给出带走 1~2 名成员', 40332);
    to = from.filter((m) => !outs.includes(m.member_id)).map((m, i) => ({ ...m, seat: i + 1 }));
  } else {
    const ids = (Array.isArray(req.body.toMemberIds) ? req.body.toMemberIds : []).map(Number).filter(Boolean);
    if (!ids.length) throw new ApiError('该调整类型需要给出调整后名单 toMemberIds', 40333);
    if (new Set(ids).size !== ids.length) throw new ApiError('调整后名单有重复队员', 40334);
    if (ids.length > MAX_SEATS) throw new ApiError(`调整后最多 ${MAX_SEATS} 人`, 40335);
    to = ids.map((id, i) => {
      const old = now2.find((m) => m.member_id === id);
      if (!memberOf(id)) throw new ApiError(`队员 ${id} 不存在`, 40336, 404);
      const cur = inTeam(id);
      if (cur && cur.team_id !== t.id) throw new ApiError(`${memberOf(id).name} 已属队伍 ${cur.team_id}`, 40337);
      return { member_id: id, name: memberOf(id).name, seat: i + 1, role: old ? old.role : (req.body.roles && req.body.roles[String(id)]) || 'member' };
    });
  }
  if (type !== 'split' && !to.length) throw new ApiError('调整后队伍不能为空，请直接解散', 40338);
  const id = db.insert('team_change', {
    change_no: db.nextCode('team_change', 'change_no', 'TMC', 4), team_id: t.id, type,
    from_members: JSON.stringify(from), to_members: JSON.stringify(to),
    applicant_member_id: num(req.body.applicantMemberId) || req.user.memberId,
    reason: req.body.reason, status: 'draft',
  }, req.user.username);
  const target = [t.captain_member_id, ...to.filter((m) => !from.find((x) => x.member_id === m.member_id)).map((m) => m.member_id)].filter(Boolean);
  notify.push({
    memberIds: Array.from(new Set(target)), title: `待一审的队伍调整单 ${db.value('SELECT change_no FROM team_change WHERE id=?', [id])}`,
    content: `「${t.name}」申请${dict.dictLabel('team_change_type', type)}，原因：${req.body.reason}`, msgType: 'team', bizRef: `team_change:${id}`,
  });
  return ok(res, { ...changeView(db.get('SELECT * FROM team_change WHERE id=?', [id])), ...diffOf(db.get('SELECT * FROM team_change WHERE id=?', [id])) });
}));

router.get('/teamgov/changes/:cid/diff', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const c = one(db.get('SELECT * FROM team_change WHERE id=? AND is_deleted=0', [req.params.cid]), '调整单不存在');
  const v = changeView(c);
  return ok(res, {
    id: v.id, change_no: v.change_no, team_id: v.team_id, team_name: v.team_name,
    type: v.type, type_label: v.type_label, status: v.status, status_label: v.status_label, reason: v.reason,
    before: v.from_members, after: v.to_members, ...diffOf(c),
  });
}));

router.get('/teamgov/changes/:cid', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const c = one(db.get('SELECT * FROM team_change WHERE id=? AND is_deleted=0', [req.params.cid]), '调整单不存在');
  return ok(res, { ...changeView(c), ...diffOf(c) });
}));

router.post('/teamgov/changes/:cid/step', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const c = one(db.get('SELECT * FROM team_change WHERE id=? AND is_deleted=0', [req.params.cid]), '调整单不存在');
  const pass = req.body.pass !== false;
  if (!pass && !req.body.reason) throw new ApiError('驳回必须填写原因', 40322);
  const admin = ['super_admin', 'president', 'coach', 'vice_president', 'director'].includes(req.user.role);
  const level = req.body.level || (c.status === 'draft' ? 'captain' : c.status === 'captain_ok' ? 'admin' : null);
  if (!level) throw new ApiError('该调整单已走完两级审核', 40339);
  const t = teamOf(c.team_id);
  if (level === 'captain') {
    if (c.status !== 'draft') throw new ApiError('调整单当前状态不允许一审', 40340);
    if (!admin && req.user.memberId !== t.captain_member_id) throw new ApiError('队长一审需要本队队长或管理员身份', 40341, 403);
    db.update('team_change', c.id, {
      status: pass ? 'captain_ok' : 'rejected', captain_by: req.user.username, captain_at: now(),
      captain_note: pass ? (req.body.note || '队长一审通过') : req.body.reason,
    }, req.user.username);
    notify.push({
      memberIds: [c.applicant_member_id].filter(Boolean), title: `调整单${pass ? '已过队长一审' : '被队长驳回'}`,
      content: `${c.change_no}${pass ? '，待管理员二审' : '：' + req.body.reason}`, msgType: 'team', bizRef: `team_change:${c.id}`,
    });
    if (pass) {
      notify.push({ memberIds: [], deptId: null, title: `待二审：${c.change_no}`, content: `「${t.name}」${dict.dictLabel('team_change_type', c.type)}，队长已一审通过。`, msgType: 'team', bizRef: `team_change:${c.id}` });
    }
    return ok(res, { id: c.id, level, status: pass ? 'captain_ok' : 'rejected' });
  }
  if (!auth.roleCan(req.user.role, 'team:approve')) throw new ApiError('无二审（管理员）权限', 40342, 403);
  if (c.status !== 'captain_ok') throw new ApiError('需先通过队长一审才能二签', 40343);
  db.update('team_change', c.id, {
    status: pass ? 'approved' : 'rejected', admin_by: req.user.username, admin_at: now(),
    admin_note: pass ? (req.body.note || '管理员二审通过') : req.body.reason,
  }, req.user.username);
  notify.push({
    memberIds: [c.applicant_member_id].filter(Boolean), title: `调整单${pass ? '二审通过' : '被驳回'}`,
    content: `${c.change_no}${pass ? '，可执行' : '：' + req.body.reason}`, msgType: 'team', bizRef: `team_change:${c.id}`,
  });
  audit.log(req.user, 'UPDATE', 'team_change', c.id, { after: { status: pass ? 'approved' : 'rejected' } }, req);
  return ok(res, { id: c.id, level: 'admin', status: pass ? 'approved' : 'rejected' });
}));

router.post('/teamgov/changes/:cid/execute', auth.authMiddleware, auth.requirePerm('team:approve'), wrap((req, res) => {
  const c = one(db.get('SELECT * FROM team_change WHERE id=? AND is_deleted=0', [req.params.cid]), '调整单不存在');
  if (c.status === 'executed') throw new ApiError('调整单已执行', 40344);
  if (c.status !== 'approved') throw new ApiError('调整单未通过两级审核，不能执行', 40345);
  const t = teamOf(c.team_id);
  const to = db.jsonCol(c, 'to_members', []);
  const d = diffOf(c);
  const result = db.tx(() => {
    for (const m of d.out) {
      const row = db.get('SELECT * FROM team_member WHERE team_id=? AND member_id=? AND status=\'active\'', [t.id, m.member_id]);
      if (row) db.update('team_member', row.id, { status: 'left', left_at: now() }, req.user.username);
      notify.push({ memberIds: [m.member_id], title: '队伍调整已执行', content: `你已离开「${t.name}」（单号 ${c.change_no}）。`, msgType: 'team', bizRef: `team_change:${c.id}` });
    }
    for (const m of d.in) {
      const cur = inTeam(m.member_id);
      if (cur && cur.team_id !== t.id) throw new ApiError(`${memberOf(m.member_id).name} 仍在队伍 ${cur.team_id}`, 40337);
      const row = db.get('SELECT * FROM team_member WHERE team_id=? AND member_id=?', [t.id, m.member_id]);
      if (row) {
        db.update('team_member', row.id, { status: 'active', left_at: null, seat: m.seat, role: m.role || row.role, source: 'apply', apply_id: c.id }, req.user.username);
      } else {
        db.insert('team_member', {
          team_id: t.id, member_id: m.member_id, seat: m.seat, role: m.role || 'member',
          status: 'active', joined_at: now(), source: 'apply', apply_id: c.id, skill_tags: '[]',
        }, req.user.username);
      }
      notify.push({ memberIds: [m.member_id], title: '队伍调整已执行', content: `你已加入「${t.name}」（单号 ${c.change_no}）。`, msgType: 'team', bizRef: `team_change:${c.id}` });
    }
    for (const m of to) {
      const row = db.get("SELECT * FROM team_member WHERE team_id=? AND member_id=? AND status='active'", [t.id, m.member_id]);
      if (row) db.update('team_member', row.id, { seat: m.seat, role: m.role || row.role }, req.user.username);
    }
    if (c.type === 'captain') {
      const nc = to.find((m) => m.role === 'captain');
      if (nc) db.update('team_team', t.id, { captain_member_id: nc.member_id }, req.user.username);
    }
    if (c.type === 'split' && req.body.new_team_name) {
      const mem = d.out.map((m, i) => ({ ...m, seat: i + 1 }));
      const nt = db.insert('team_team', {
        code: db.nextCode('team_team', 'code', 'TM', 4), name: req.body.new_team_name, team_type: t.team_type,
        contest_type: t.contest_type, captain_member_id: mem[0] ? mem[0].member_id : null, term_code: t.term_code,
        status: 'active', remark: `由 ${t.name} 拆分（调整单 ${c.change_no}）`, rule_from: `change:${c.id}`, locked: 1, locked_at: now(),
      }, req.user.username);
      mem.forEach((m, i) => db.insert('team_member', {
        team_id: nt, member_id: m.member_id, seat: i + 1, role: i === 0 ? 'captain' : 'member',
        status: 'active', joined_at: now(), source: 'apply', apply_id: c.id, skill_tags: '[]',
      }, req.user.username));
      d.new_team = { id: nt, name: req.body.new_team_name, members: mem.map((m) => m.name) };
    }
    db.update('team_change', c.id, {
      status: 'executed', executed_at: now(),
      exec_result: JSON.stringify({ out: d.out.map((m) => m.member_id), in: d.in.map((m) => m.member_id), new_team: d.new_team ? d.new_team.id : null }),
    }, req.user.username);
    db.update('team_team', t.id, { locked: 1, locked_at: now() }, req.user.username);
    return { out: d.out.map((m) => m.name), in: d.in.map((m) => m.name), members: roster(t.id).map((m) => m.name) };
  });
  audit.log(req.user, 'UPDATE', 'team_change', c.id, { after: result }, req);
  return ok(res, { id: c.id, change_no: c.change_no, executed: true, ...result });
}));

router.get('/teamgov/change-history', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const where = ["c.is_deleted=0", "c.status IN ('executed','rejected','approved','cancelled')"]; const params = [];
  if (req.query.teamId) { where.push('c.team_id=?'); params.push(req.query.teamId); }
  if (req.query.termCode) { where.push('t.term_code=?'); params.push(req.query.termCode); }
  const rows = db.all(
    `SELECT c.*, t.name team_name, t.term_code FROM team_change c JOIN team_team t ON t.id=c.team_id
     WHERE ${where.join(' AND ')} ORDER BY c.id DESC LIMIT 200`, params).map(changeView);
  const byTeam = {};
  for (const r of rows) {
    const d = diffOf(r);
    byTeam[r.team_id] = byTeam[r.team_id] || { team_id: r.team_id, team_name: r.team_name, records: [] };
    byTeam[r.team_id].records.push({
      id: r.id, change_no: r.change_no, type: r.type, type_label: r.type_label, status: r.status, status_label: r.status_label,
      reason: r.reason, at: r.executed_at || r.admin_at || r.created_at,
      out: d.out.map((m) => m.name), in: d.in.map((m) => m.name),
      reviewer: [r.captain_by, r.admin_by].filter(Boolean).join(' → '),
    });
  }
  return ok(res, { total: rows.length, teams: Object.keys(byTeam).length, by_team: Object.values(byTeam), items: rows.slice(0, 50) });
}));

/* ============================================================ D 队伍档案 */

function snapshotOf(t, term) {
  const mem = roster(t.id).map((m) => {
    const e = db.get('SELECT * FROM team_eval WHERE is_deleted=0 AND member_id=? AND term_code=? ORDER BY version_no DESC', [m.member_id, term]);
    return {
      member_id: m.member_id, name: m.name || memberOf(m.member_id).name, seat: m.seat, role: m.role,
      role_label: dict.dictLabel('team_role', m.role), joined_at: m.joined_at,
      skill_tags: db.jsonCol(m, 'skill_tags', []),
      eval_score: e ? e.final_score : null, eval_rating: e ? e.rating : null,
    };
  });
  const ids = mem.map((m) => m.member_id);
  const ph = ids.length ? ids.map(() => '?').join(',') : '-1';
  return {
    members: mem, member_count: mem.length,
    captain: t.captain_member_id ? memberOf(t.captain_member_id).name : null,
    train: {
      own_tasks: sum('SELECT COUNT(*) FROM trn_task WHERE team_id=? AND is_deleted=0', [t.id]),
      assignments: ids.length ? sum(`SELECT COUNT(*) FROM trn_assignment a JOIN trn_task tk ON tk.id=a.task_id WHERE tk.team_id=? AND a.member_id IN (${ph})`, [t.id, ...ids]) : 0,
      solved: ids.length ? sum(`SELECT COALESCE(SUM(solved_count),0) FROM trn_score WHERE is_deleted=0 AND member_id IN (${ph})`, ids) : 0,
      checkins: ids.length ? sum(`SELECT COUNT(*) FROM trn_checkin WHERE is_deleted=0 AND status IN ('normal','present','late') AND member_id IN (${ph})`, ids) : 0,
      source: 'trn_task / trn_assignment / trn_score / trn_checkin（复用训练域）',
    },
    contest: {
      items: db.all(`SELECT r.contest_id, c.name, r.rank_no, r.solved_count, r.medal, r.score FROM ct_result r LEFT JOIN ct_contest c ON c.id=r.contest_id WHERE r.is_deleted=0 AND r.team_id=? ORDER BY r.contest_id`, [t.id]),
      count: sum('SELECT COUNT(*) FROM ct_result WHERE team_id=? AND is_deleted=0', [t.id]),
      best_rank: db.value('SELECT MIN(rank_no) FROM ct_result WHERE team_id=? AND is_deleted=0 AND rank_no IS NOT NULL', [t.id]),
      medals: sum("SELECT COUNT(*) FROM ct_result WHERE team_id=? AND is_deleted=0 AND medal IN ('gold','silver','bronze')", [t.id]),
      source: 'ct_result / ms_result（复用非 XCPC 与多校域）',
    },
    rank: (() => {
      const r = db.get(
        `SELECT r.* FROM team_rank r JOIN team_rank_batch b ON b.id=r.batch_id
         WHERE r.team_id=? AND b.term_code=? ORDER BY b.batch_no DESC LIMIT 1`, [t.id, term]);
      return r ? { rank_no: r.rank_no, score_total: r.score_total, parts: db.jsonCol(r, 'parts', {}), batch: r.batch_id } : null;
    })(),
    changes: sum('SELECT COUNT(*) FROM team_change WHERE team_id=? AND is_deleted=0 AND status=\'executed\'', [t.id]),
  };
}

router.get('/teamgov/archives', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const where = ['a.is_deleted=0']; const params = [];
  if (req.query.teamId) { where.push('a.team_id=?'); params.push(req.query.teamId); }
  if (req.query.termCode) { where.push('a.term_code=?'); params.push(req.query.termCode); }
  if (req.query.status) { where.push('a.status=?'); params.push(req.query.status); }
  const rows = db.all(
    `SELECT a.*, t.name team_name, t.code team_code FROM team_archive a JOIN team_team t ON t.id=a.team_id
     WHERE ${where.join(' AND ')} ORDER BY a.team_id, a.version_no DESC`, params);
  return ok(res, {
    total: rows.length,
    items: rows.map((a) => ({
      id: a.id, team_id: a.team_id, team_name: a.team_name, team_code: a.team_code, term_code: a.term_code,
      version_no: a.version_no, snapshot_date: a.snapshot_date, status: a.status,
      status_label: dict.dictLabel('team_archive_status', a.status),
      goal_contest: a.goal_contest, target_rank: a.target_rank,
      member_count: db.jsonCol(a, 'members', []).length, owner_name: a.owner_member_id ? memberOf(a.owner_member_id).name : null,
    })),
  });
}));

router.post('/teamgov/archives/snapshot', auth.authMiddleware, auth.requirePerm('team:update'), wrap((req, res) => {
  required(req.body, ['teamId']);
  const t = teamOf(num(req.body.teamId));
  const term = termOf(req.body.termCode || t.term_code);
  const snap = snapshotOf(t, term);
  if (!snap.member_count) throw new ApiError('队伍没有在队成员，无法归档', 40346);
  const version = sum('SELECT COALESCE(MAX(version_no),0) FROM team_archive WHERE team_id=? AND term_code=?', [t.id, term]) + 1;
  const id = db.tx(() => {
    if (req.body.publish) {
      db.run("UPDATE team_archive SET status='archived' WHERE team_id=? AND term_code=? AND status='published'", [t.id, term]);
    }
    return db.insert('team_archive', {
      team_id: t.id, term_code: term, version_no: version, snapshot_date: req.body.snapshotDate || today(),
      members: JSON.stringify(snap.members), train: JSON.stringify(snap.train),
      contest: JSON.stringify(snap.contest), rank: JSON.stringify(snap.rank || {}),
      goal_contest: req.body.goalContest || t.goal_contest, target_rank: req.body.targetRank || t.target_rank,
      status: req.body.publish ? 'published' : 'draft', owner_member_id: t.captain_member_id, note: req.body.note || null,
    }, req.user.username);
  });
  if (t.captain_member_id) {
    notify.push({ memberIds: [t.captain_member_id], title: `队伍档案 v${version}`, content: `「${t.name}」${term} 档案已生成（${req.body.publish ? '已发布' : '草稿'}）：${snap.member_count} 人，训练 ${snap.train.solved} 题，竞赛 ${snap.contest.count} 场。`, msgType: 'team', bizRef: `team_archive:${id}` });
  }
  return ok(res, { id, version_no: version, team_id: t.id, term_code: term, status: req.body.publish ? 'published' : 'draft', ...snap });
}));

router.get('/teamgov/archives/:id/compare', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const a = one(db.get('SELECT * FROM team_archive WHERE id=? AND is_deleted=0', [req.params.id]), '队伍档案不存在');
  const base = req.body && req.body.baseId ? db.get('SELECT * FROM team_archive WHERE id=?', [req.body.baseId])
    : req.query.baseId ? db.get('SELECT * FROM team_archive WHERE id=?', [req.query.baseId])
    : db.get('SELECT * FROM team_archive WHERE is_deleted=0 AND team_id=? AND (version_no<? OR term_code<?) ORDER BY term_code DESC, version_no DESC LIMIT 1', [a.team_id, a.version_no, a.term_code]);
  if (!base) throw new ApiError('没有更早的档案可供对比', 40347, 404);
  const ma = db.jsonCol(a, 'members', []).map((m) => m.member_id);
  const mb = db.jsonCol(base, 'members', []).map((m) => m.member_id);
  const ta = db.jsonCol(a, 'train', {}), tb = db.jsonCol(base, 'train', {});
  const ca = db.jsonCol(a, 'contest', {}), cb = db.jsonCol(base, 'contest', {});
  const ra = db.jsonCol(a, 'rank', {}), rb = db.jsonCol(base, 'rank', {});
  return ok(res, {
    team_id: a.team_id, team_name: teamOf(a.team_id).name,
    base: { id: base.id, term_code: base.term_code, version_no: base.version_no, snapshot_date: base.snapshot_date },
    current: { id: a.id, term_code: a.term_code, version_no: a.version_no, snapshot_date: a.snapshot_date },
    added: ma.filter((x) => !mb.includes(x)).map((x) => memberOf(x).name),
    removed: mb.filter((x) => !ma.includes(x)).map((x) => memberOf(x).name),
    train_diff: { base: tb.solved, current: ta.solved, delta: num(ta.solved) - num(tb.solved) },
    contest_diff: { base: cb.count, current: ca.count, delta: num(ca.count) - num(cb.count), medals_delta: num(ca.medals) - num(cb.medals) },
    rank_diff: { base: rb.rank_no, current: ra.rank_no, delta: rb.rank_no && ra.rank_no ? num(rb.rank_no) - num(ra.rank_no) : null },
  });
}));

router.get('/teamgov/archives/:id', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const a = one(db.get('SELECT * FROM team_archive WHERE id=? AND is_deleted=0', [req.params.id]), '队伍档案不存在');
  const t = teamOf(a.team_id);
  return ok(res, {
    ...changeArchive(a, t),
    versions: db.all('SELECT version_no, snapshot_date, status, note FROM team_archive WHERE team_id=? AND is_deleted=0 ORDER BY term_code, version_no', [a.team_id]),
    full_cycle: db.all("SELECT term_code, version_no, snapshot_date, status FROM team_archive WHERE team_id=? AND is_deleted=0 AND status<>'draft' ORDER BY term_code, version_no", [a.team_id]),
  });
}));
function changeArchive(a, t) {
  return {
    ...a, team_name: t.name, team_code: t.code, goal_contest: a.goal_contest || t.goal_contest,
    target_rank: a.target_rank || t.target_rank,
    members: db.jsonCol(a, 'members', []), train: db.jsonCol(a, 'train', {}),
    contest: db.jsonCol(a, 'contest', {}), rank: db.jsonCol(a, 'rank', {}),
    status_label: dict.dictLabel('team_archive_status', a.status),
    owner_name: a.owner_member_id ? memberOf(a.owner_member_id).name : null,
  };
}

router.post('/teamgov/archives/:id/publish', auth.authMiddleware, auth.requirePerm('team:update'), wrap((req, res) => {
  const a = one(db.get('SELECT * FROM team_archive WHERE id=? AND is_deleted=0', [req.params.id]), '队伍档案不存在');
  if (a.status === 'archived') throw new ApiError('已归档的档案不能再变更', 40348);
  const to = req.body.archive ? 'archived' : 'published';
  db.tx(() => {
    if (to === 'published') db.run("UPDATE team_archive SET status='archived' WHERE team_id=? AND term_code=? AND status='published' AND id<>?", [a.team_id, a.term_code, a.id]);
    db.update('team_archive', a.id, { status: to }, req.user.username);
  });
  if (a.owner_member_id) {
    notify.push({ memberIds: [a.owner_member_id], title: `队伍档案已${to === 'published' ? '发布' : '归档'}`, content: `「${teamOf(a.team_id).name}」${a.term_code} v${a.version_no}。`, msgType: 'team', bizRef: `team_archive:${a.id}` });
  }
  return ok(res, { id: a.id, status: to, version_no: a.version_no });
}));

router.post('/teamgov/archives/:id/goal', auth.authMiddleware, auth.requirePerm('team:update'), wrap((req, res) => {
  const a = one(db.get('SELECT * FROM team_archive WHERE id=? AND is_deleted=0', [req.params.id]), '队伍档案不存在');
  required(req.body, ['goalContest']);
  db.tx(() => {
    db.update('team_archive', a.id, { goal_contest: req.body.goalContest, target_rank: req.body.targetRank || a.target_rank }, req.user.username);
    db.update('team_team', a.team_id, { goal_contest: req.body.goalContest, target_rank: req.body.targetRank || null }, req.user.username);
  });
  return ok(res, { id: a.id, goal_contest: req.body.goalContest, target_rank: req.body.targetRank || null });
}));

/* ============================================================ G 队伍积分与排名 */

function teamMetrics(t, term) {
  const mem = roster(t.id);
  const ids = mem.map((m) => m.member_id);
  if (!ids.length) return null;
  const obs = ids.map((id) => objective(id, term));
  const avg = (k) => obs.reduce((s, o) => s + num(o[k]), 0) / obs.length;
  const atts = obs.map((o) => o.attendance).filter((v) => v !== null);
  const parts = {
    contest: norm(avg('contest_score') + obs.reduce((s, o) => s + o.award_count, 0) * 30, 400),
    solved: norm(avg('solved'), 200),
    accuracy: Math.round(avg('accuracy') * 1000) / 10,
    attendance: atts.length ? Math.round((atts.reduce((s, v) => s + v, 0) / atts.length) * 1000) / 10 : 0,
    stability: (() => {
      const allRows = db.all('SELECT status FROM team_member WHERE team_id=?', [t.id]);
      const left = allRows.filter((r) => r.status !== 'active').length;
      return Math.round((allRows.length ? (allRows.length - left) / allRows.length : 0) * 1000) / 10;
    })(),
    eval: (() => {
      const evs = db.all(
        `SELECT member_id, MAX(final_score) f FROM team_eval WHERE is_deleted=0 AND term_code=? AND status IN ('reviewed','archived') AND member_id IN (${ids.map(() => '?').join(',')}) GROUP BY member_id`,
        [term, ...ids]);
      return evs.length ? Math.round(evs.reduce((s, e) => s + num(e.f), 0) / evs.length * 10) / 10 : 0;
    })(),
  };
  const total = Math.round(Object.entries(parts).reduce((s, [k, v]) => s + num(v) * num(RANK_WEIGHTS[k]), 0) * 10) / 10;
  return { parts, total, members: ids.length, solved: obs.reduce((s, o) => s + o.solved, 0) };
}

router.get('/teamgov/rank-batches', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const term = termOf(req.query.termCode);
  const rows = db.all('SELECT * FROM team_rank_batch WHERE term_code=? ORDER BY batch_no DESC', [term]);
  return ok(res, {
    term_code: term, total: rows.length,
    items: rows.map((b) => ({
      ...b, weights: db.jsonCol(b, 'weights', {}),
      teams: sum('SELECT COUNT(*) FROM team_rank WHERE batch_id=?', [b.id]),
      champion: (db.get('SELECT t.name FROM team_rank r JOIN team_team t ON t.id=r.team_id WHERE r.batch_id=? ORDER BY r.rank_no LIMIT 1', [b.id]) || {}).name,
    })),
  });
}));

router.post('/teamgov/ranks/compute', auth.authMiddleware, auth.requirePerm('team:rank'), wrap((req, res) => {
  const term = termOf(req.body.termCode);
  const teams = db.all("SELECT * FROM team_team WHERE is_deleted=0 AND term_code=? AND status IN ('active','forming','confirmed')", [term]);
  if (!teams.length) throw new ApiError('本学期没有在册队伍，无法计算排名', 40349);
  const metrics = teams.map((t) => ({ t, m: teamMetrics(t, term) })).filter((x) => x.m);
  if (!metrics.length) throw new ApiError('所有队伍都没有在队成员', 40349);
  metrics.sort((a, b) => b.m.total - a.m.total);
  const prev = db.get('SELECT * FROM team_rank_batch WHERE term_code=? ORDER BY batch_no DESC LIMIT 1', [term]);
  const prevRanks = prev ? Object.fromEntries(db.all('SELECT team_id, rank_no FROM team_rank WHERE batch_id=?', [prev.id]).map((r) => [r.team_id, r.rank_no])) : {};
  const batchId = db.tx(() => {
    const bid = db.insert('team_rank_batch', {
      term_code: term, batch_no: num(prev && prev.batch_no, 0) + 1, computed_by: req.user.username,
      weights: JSON.stringify(RANK_WEIGHTS), note: req.body.note || `共 ${metrics.length} 支队伍`,
    }, req.user.username);
    metrics.forEach((r, i) => {
      const pv = prevRanks[r.t.id] === undefined ? null : prevRanks[r.t.id];
      db.insert('team_rank', {
        batch_id: bid, team_id: r.t.id, rank_no: i + 1, prev_rank_no: pv,
        delta: pv === null ? null : pv - (i + 1),
        score_total: r.m.total, parts: JSON.stringify(r.m.parts),
        solved: r.m.solved, accuracy: r.m.parts.accuracy, contest_score: r.m.parts.contest,
        stability: r.m.parts.stability, attendance: r.m.parts.attendance,
      }, req.user.username);
      db.update('team_team', r.t.id, { stability: num(r.m.parts.stability) / 100 }, req.user.username);
    });
    return bid;
  });
  audit.log(req.user, 'CREATE', 'team_rank_batch', batchId, { after: { teams: metrics.length } }, req);
  return ok(res, {
    batch_id: batchId, term_code: term, batch_no: db.value('SELECT batch_no FROM team_rank_batch WHERE id=?', [batchId]),
    weights: RANK_WEIGHTS, teams: metrics.length,
    top: metrics.slice(0, 5).map((r, i) => ({
      rank_no: i + 1, team_id: r.t.id, team_name: r.t.name, score: r.m.total,
      parts: r.m.parts, prev_rank_no: prevRanks[r.t.id] === undefined ? null : prevRanks[r.t.id],
    })),
    skipped: teams.length - metrics.length,
  });
}));

router.get('/teamgov/ranks', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const term = termOf(req.query.termCode);
  const batch = req.query.batchId ? one(db.get('SELECT * FROM team_rank_batch WHERE id=?', [req.query.batchId]), '排名批次不存在')
    : db.get('SELECT * FROM team_rank_batch WHERE term_code=? ORDER BY batch_no DESC LIMIT 1', [term]);
  if (!batch) return ok(res, { term_code: term, batch: null, items: [], note: '尚未计算过排名，请先 POST /api/teamgov/ranks/compute' });
  const items = db.all(
    `SELECT r.*, t.name team_name, t.code team_code, t.contest_type, t.captain_member_id, t.locked
     FROM team_rank r JOIN team_team t ON t.id=r.team_id WHERE r.batch_id=? ORDER BY r.rank_no`, [batch.id])
    .map((r) => ({ ...r, parts: db.jsonCol(r, 'parts', {}), members: roster(r.team_id).map((m) => m.name), captain: r.captain_member_id ? memberOf(r.captain_member_id).name : null }));
  return ok(res, { term_code: term, batch: { ...batch, weights: db.jsonCol(batch, 'weights', {}) }, total: items.length, items });
}));

router.get('/teamgov/rank-history', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const term = termOf(req.query.termCode);
  const where = ['b.term_code=?']; const params = [term];
  if (req.query.teamId) { where.push('r.team_id=?'); params.push(req.query.teamId); }
  const rows = db.all(
    `SELECT b.batch_no, b.computed_at, r.* FROM team_rank r JOIN team_rank_batch b ON b.id=r.batch_id
     WHERE ${where.join(' AND ')} ORDER BY b.batch_no, r.rank_no`, params);
  const series = {};
  for (const r of rows) {
    (series[r.team_id] = series[r.team_id] || []).push({
      batch_no: r.batch_no, rank_no: r.rank_no, delta: r.delta, score: r.score_total, computed_at: r.computed_at,
    });
  }
  return ok(res, {
    term_code: term, batches: Object.values(series).length ? Math.max(...Object.values(series).map((s) => s.length)) : 0,
    items: Object.entries(series).map(([tid, s]) => ({
      team_id: Number(tid), team_name: (db.get('SELECT name FROM team_team WHERE id=?', [tid]) || {}).name,
      points: s, latest: s[s.length - 1], best: Math.min(...s.map((x) => x.rank_no)), worst: Math.max(...s.map((x) => x.rank_no)),
      total_delta: s.length > 1 ? num(s[0].rank_no) - num(s[s.length - 1].rank_no) : 0,
    })).sort((a, b) => a.latest.rank_no - b.latest.rank_no),
  });
}));

/* ============================================================ G 参赛资格 */

router.get('/teamgov/quals', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const where = ['is_deleted=0']; const params = [];
  if (req.query.termCode) { where.push('term_code=?'); params.push(req.query.termCode); }
  if (req.query.status) { where.push('status=?'); params.push(req.query.status); }
  if (req.query.targetId) { where.push('target_id=?'); params.push(req.query.targetId); }
  const rows = db.all(`SELECT * FROM team_qual WHERE ${where.join(' AND ')} ORDER BY id DESC`, params);
  return ok(res, {
    total: rows.length,
    items: rows.map((x) => ({
      ...x,
      target_type_label: dict.dictLabel('team_qual_target', x.target_type),
      status_label: dict.dictLabel('team_qual_status', x.status),
      batch_no: (db.get('SELECT batch_no FROM team_rank_batch WHERE id=?', [x.rank_batch_id]) || {}).batch_no,
      qualified: sum("SELECT COUNT(*) FROM team_qual_item WHERE qual_id=? AND final_result='qualified'", [x.id]),
      backup: sum("SELECT COUNT(*) FROM team_qual_item WHERE qual_id=? AND final_result='backup'", [x.id]),
    })),
  });
}));

router.post('/teamgov/quals', auth.authMiddleware, auth.requirePerm('team:rank'), wrap((req, res) => {
  const targetType = req.body.targetType || 'ct_contest';
  if (!dict.DICTS.team_qual_target.some((d) => d.code === targetType)) throw new ApiError('参赛对象类型非法', 40350);
  const term = termOf(req.body.termCode);
  const batch = req.body.rankBatchId ? one(db.get('SELECT * FROM team_rank_batch WHERE id=?', [req.body.rankBatchId]), '排名批次不存在')
    : db.get('SELECT * FROM team_rank_batch WHERE term_code=? ORDER BY batch_no DESC LIMIT 1', [term]);
  if (!batch) throw new ApiError('请先计算队伍排名再制定资格方案', 40351);
  const cutoff = num(req.body.cutoffCount, MAX_SEATS);
  if (cutoff < 1) throw new ApiError('取前 N 队至少为 1', 40352);
  const targetId = num(req.body.targetId) || null;
  if (targetId && targetType === 'ct_contest' && !db.get('SELECT id FROM ct_contest WHERE id=?', [targetId])) throw new ApiError('关联赛事不存在', 40353, 404);
  const exist = db.get('SELECT * FROM team_qual WHERE is_deleted=0 AND target_type=? AND target_id IS ? AND term_code=?', [targetType, targetId, term]);
  if (exist && exist.status === 'locked') throw new ApiError('资格方案已锁定，不能再修改', 40354);
  const targetName = req.body.targetName
    || (targetType === 'ct_contest' && targetId ? (db.get('SELECT name FROM ct_contest WHERE id=?', [targetId]) || {}).name : null)
    || (targetType === 'camp' && targetId ? (db.get('SELECT name FROM camp_camp WHERE id=?', [targetId]) || {}).name : null)
    || dict.dictLabel('team_qual_target', targetType);
  const data = {
    target_type: targetType, target_id: targetId, target_name: targetName, term_code: term,
    rank_batch_id: batch.id, cutoff_count: cutoff, mode: req.body.mode || 'auto', status: 'draft',
    note: req.body.note || null,
  };
  const id = exist ? (db.update('team_qual', exist.id, data, req.user.username), exist.id)
    : db.insert('team_qual', data, req.user.username);
  return ok(res, { id, created: !exist, batch_no: batch.batch_no, cutoff_count: cutoff, target_name: targetName });
}));

function qualItems(qid) {
  return db.all('SELECT * FROM team_qual_item WHERE qual_id=? ORDER BY rank_no', [qid]).map((i) => ({
    ...i,
    team_name: (db.get('SELECT name FROM team_team WHERE id=?', [i.team_id]) || {}).name,
    auto_label: i.auto_result ? dict.dictLabel('team_qual_result', i.auto_result) : null,
    final_label: i.final_result ? dict.dictLabel('team_qual_result', i.final_result) : null,
    members: roster(i.team_id).map((m) => m.name),
  }));
}

router.get('/teamgov/quals/:qid', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const x = one(db.get('SELECT * FROM team_qual WHERE id=? AND is_deleted=0', [req.params.qid]), '资格方案不存在');
  const items = qualItems(x.id);
  return ok(res, {
    ...x, status_label: dict.dictLabel('team_qual_status', x.status),
    target_type_label: dict.dictLabel('team_qual_target', x.target_type),
    batch_no: (db.get('SELECT batch_no FROM team_rank_batch WHERE id=?', [x.rank_batch_id]) || {}).batch_no,
    total: items.length, items,
    mine: req.user.memberId ? items.filter((i) => i.members.includes((db.get('SELECT name FROM mem_member WHERE id=?', [req.user.memberId]) || {}).name)) : [],
  });
}));

router.post('/teamgov/quals/:qid/auto', auth.authMiddleware, auth.requirePerm('team:rank'), wrap((req, res) => {
  const x = one(db.get('SELECT * FROM team_qual WHERE id=? AND is_deleted=0', [req.params.qid]), '资格方案不存在');
  if (x.status === 'locked') throw new ApiError('资格方案已锁定', 40354);
  const ranks = db.all('SELECT * FROM team_rank WHERE batch_id=? ORDER BY rank_no', [x.rank_batch_id]);
  if (!ranks.length) throw new ApiError('该排名批次没有数据', 40351);
  const backup = num(req.body.backupCount, 2);
  db.tx(() => {
    db.run('DELETE FROM team_qual_item WHERE qual_id=?', [x.id]);
    ranks.forEach((r, i) => {
      const res2 = i < x.cutoff_count ? 'qualified' : (i < x.cutoff_count + backup ? 'backup' : 'not_qualified');
      db.insert('team_qual_item', { qual_id: x.id, team_id: r.team_id, rank_no: r.rank_no, auto_result: res2, final_result: res2 }, req.user.username);
    });
    db.update('team_qual', x.id, { status: 'draft', mode: 'auto' }, req.user.username);
  });
  const items = qualItems(x.id);
  return ok(res, {
    id: x.id, generated: items.length, cutoff: x.cutoff_count, backup,
    qualified: items.filter((i) => i.final_result === 'qualified').map((i) => ({ team_id: i.team_id, team_name: i.team_name, rank_no: i.rank_no })),
    backup: items.filter((i) => i.final_result === 'backup').map((i) => i.team_name),
  });
}));

router.post('/teamgov/quals/:qid/adjust', auth.authMiddleware, auth.requirePerm('team:rank'), wrap((req, res) => {
  required(req.body, ['teamId', 'finalResult', 'reason']);
  const x = one(db.get('SELECT * FROM team_qual WHERE id=? AND is_deleted=0', [req.params.qid]), '资格方案不存在');
  if (x.status === 'locked') throw new ApiError('资格方案已锁定', 40354);
  if (!dict.DICTS.team_qual_result.some((d) => d.code === req.body.finalResult)) throw new ApiError('资格结果取值非法', 40355);
  const item = one(db.get('SELECT * FROM team_qual_item WHERE qual_id=? AND team_id=?', [x.id, req.body.teamId]), '该队伍不在本资格名单内', 40356);
  db.tx(() => {
    db.update('team_qual_item', item.id, {
      final_result: req.body.finalResult, adjust_reason: req.body.reason,
      operator: req.user.username, operated_at: now(),
    }, req.user.username);
    db.update('team_qual', x.id, { status: 'adjusted', mode: 'manual' }, req.user.username);
    for (const m of roster(item.team_id)) {
      notify.push({
        memberIds: [m.member_id], title: `参赛资格已人工调整：${dict.dictLabel('team_qual_result', req.body.finalResult)}`,
        content: `「${x.target_name}」中原判定 ${dict.dictLabel('team_qual_result', item.auto_result)}，调整为 ${dict.dictLabel('team_qual_result', req.body.finalResult)}：${req.body.reason}`,
        msgType: 'team', bizRef: `team_qual:${x.id}`,
      });
    }
  });
  audit.log(req.user, 'UPDATE', 'team_qual_item', item.id, { before: { final: item.auto_result }, after: { final: req.body.finalResult, reason: req.body.reason } }, req);
  return ok(res, { id: item.id, team_id: item.team_id, auto_result: item.auto_result, final_result: req.body.finalResult, reason: req.body.reason });
}));

router.post('/teamgov/quals/:qid/status', auth.authMiddleware, auth.requirePerm('team:rank'), wrap((req, res) => {
  const x = one(db.get('SELECT * FROM team_qual WHERE id=? AND is_deleted=0', [req.params.qid]), '资格方案不存在');
  const to = req.body.status || 'published';
  if (!dict.DICTS.team_qual_status.some((d) => d.code === to)) throw new ApiError('状态取值非法', 40357);
  if (!sum('SELECT COUNT(*) FROM team_qual_item WHERE qual_id=?', [x.id])) throw new ApiError('名单为空，先执行自动筛选', 40358);
  db.tx(() => {
    db.update('team_qual', x.id, {
      status: to, published_by: ['published', 'locked'].includes(to) ? req.user.username : null,
      published_at: ['published', 'locked'].includes(to) ? now() : null,
    }, req.user.username);
    if (to === 'published') {
      for (const i of db.all("SELECT * FROM team_qual_item WHERE qual_id=? AND final_result IN ('qualified','backup')", [x.id])) {
        for (const m of roster(i.team_id)) {
          notify.push({
            memberIds: [m.member_id], title: `参赛资格${dict.dictLabel('team_qual_result', i.final_result)}`,
            content: `「${x.target_name}」你队排名第 ${i.rank_no}，${i.final_result === 'backup' ? '列为候补' : '已获得参赛资格'}。`,
            msgType: 'team', bizRef: `team_qual:${x.id}`,
          });
        }
      }
    }
  });
  return ok(res, { id: x.id, status: to, published_at: db.value('SELECT published_at FROM team_qual WHERE id=?', [x.id]) });
}));

/* ============================================================ B 组队建议：多套备选方案 */

const UNIVERSE = ['DP', '图论', '字符串', '数据结构', '数学', '计算几何', '网络流', '搜索'];
function coverageOf(members) {
  const covered = new Set();
  const universe = new Set(UNIVERSE);
  for (const m of members) for (const s of (m.strong || [])) { covered.add(s); universe.add(s); }
  return {
    coverage: Math.round((covered.size / universe.size) * 1000) / 1000,
    covered: [...covered], blind_gap: [...universe].filter((x) => !covered.has(x)),
  };
}
const PLAN_LETTERS = ['A', 'B', 'C', 'D', 'E'];

router.get('/teamgov/plans', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const term = termOf(req.query.termCode);
  const planCount = Math.max(1, Math.min(5, num(req.query.plans, 3)));
  const pool = db.all(
    `SELECT e.member_id, e.final_score, e.rating, e.strong_points, e.weak_points, e.solved_count, p.intent_role
     FROM team_eval e LEFT JOIN team_profile p ON p.member_id=e.member_id AND p.term_code=e.term_code
     WHERE e.is_deleted=0 AND e.term_code=? AND e.status IN ('reviewed','archived')
     ORDER BY e.final_score DESC LIMIT 24`, [term])
    .filter((r) => !inTeam(r.member_id))
    .map((r) => ({ ...r, strong: db.jsonCol(r, 'strong_points', []), weak: db.jsonCol(r, 'weak_points', []) }));
  if (pool.length < MAX_SEATS) {
    throw new ApiError(`可组队候选人不足 ${MAX_SEATS} 人（当前 ${pool.length}），请先录入并复核能力评估`, 40359);
  }
  const used = new Set(); const items = [];
  for (let p = 0; p < planCount; p++) {
    const cand = pool.filter((m) => !used.has(m.member_id));
    if (cand.length < MAX_SEATS) break;
    let best = null;
    for (const a of cand) for (const b of cand) {
      if (b.member_id === a.member_id) continue;
      for (const c of cand) {
        if (c.member_id === a.member_id || c.member_id === b.member_id) continue;
        const trio = [a, b, c]; const cov = coverageOf(trio);
        const avg = (num(a.final_score) + num(b.final_score) + num(c.final_score)) / 3;
        const score = Math.round((cov.coverage * 60 + avg * 0.4) * 10) / 10;
        if (!best || score > best.score) best = { score, trio, cov, avg: Math.round(avg * 10) / 10 };
      }
    }
    if (!best) break;
    for (const m of best.trio) used.add(m.member_id);
    const sorted = best.trio.sort((x, y) => num(y.final_score) - num(x.final_score));
    items.push({
      plan_no: `方案${PLAN_LETTERS[p]}`, plan_key: PLAN_LETTERS[p], score: best.score, avg_score: best.avg,
      coverage: best.cov.coverage, covered: best.cov.covered, blind_gap: best.cov.blind_gap,
      captain_member_id: sorted[0].member_id,
      members: sorted.map((m, i) => {
        const mm = memberOf(m.member_id);
        const role = i === 0 ? 'captain' : (m.intent_role || 'member');
        return {
          member_id: m.member_id, name: mm.name, seat: i + 1, score: m.final_score, rating: m.rating,
          role, role_label: dict.dictLabel('team_role', role), strong: m.strong, weak: m.weak, solved: m.solved_count,
        };
      }),
      reasons: sorted.map((m, i) => (i === 0
        ? `队长：综合分最高（${m.final_score}，${m.rating || '-'} 级）`
        : `${memberOf(m.member_id).name}：擅长 ${(m.strong || []).join('、') || '综合'}，短板 ${(m.weak || []).join('、') || '不明显'}，与其他位置互补`)),
      note: '推荐结果仅供参考，教练可人工调整；性格匹配与协作默契度按讨论区共识暂缓二期',
    });
  }
  return ok(res, {
    term_code: term, max_seats: MAX_SEATS, pool_size: pool.length, plans: items.length,
    weights: { coverage: 0.6, avg_score: 0.4 }, items,
  });
}));

router.post('/teamgov/plans/save', auth.authMiddleware, auth.requirePerm('team:update'), wrap((req, res) => {
  required(req.body, ['plan']);
  const plan = req.body.plan;
  if (!Array.isArray(plan.members) || plan.members.length !== MAX_SEATS) throw new ApiError('一套方案必须是 3 人', 40360);
  const captain = num(plan.captain_member_id) || plan.members[0].member_id;
  const ids = db.tx(() => plan.members.map((m) => db.insert('team_recommend', {
    team_id: num(req.body.teamId) || null, captain_member_id: captain, candidate_member_id: num(m.member_id),
    score: num(plan.score), reasons: JSON.stringify(Array.isArray(plan.reasons) ? plan.reasons : []),
    adopted: 0, plan_no: plan.plan_no || `方案${PLAN_LETTERS[0]}`, coverage: num(plan.coverage),
    blind_gap: JSON.stringify(Array.isArray(plan.blind_gap) ? plan.blind_gap : []),
    dim_scores: JSON.stringify({ avg_score: plan.avg_score, role: m.role, strong: m.strong || [], weak: m.weak || [] }),
    status: 'pending',
  }, req.user.username)));
  return ok(res, { saved: ids.length, recommendation_ids: ids, plan_no: plan.plan_no || `方案${PLAN_LETTERS[0]}` });
}));

router.get('/teamgov/recommendations', auth.authMiddleware, auth.requirePerm('team:read'), wrap((req, res) => {
  const where = ['is_deleted=0']; const params = [];
  if (req.query.teamId) { where.push('team_id=?'); params.push(req.query.teamId); }
  if (req.query.status) { where.push('status=?'); params.push(req.query.status); }
  const rows = db.all(`SELECT * FROM team_recommend WHERE ${where.join(' AND ')} ORDER BY plan_no, score DESC`, params);
  const grouped = {};
  for (const r of rows) {
    const k = r.plan_no || '未分组';
    grouped[k] = grouped[k] || {
      plan_no: k, coverage: r.coverage, blind_gap: db.jsonCol(r, 'blind_gap', []),
      team_id: r.team_id, captain_name: r.captain_member_id ? memberOf(r.captain_member_id).name : null, members: [],
    };
    grouped[k].members.push({
      recommendation_id: r.id, member_id: r.candidate_member_id, name: memberOf(r.candidate_member_id).name,
      score: r.score, reasons: db.jsonCol(r, 'reasons', []), dim_scores: db.jsonCol(r, 'dim_scores', {}),
      status: r.status || 'pending', adopted: r.adopted, manual_adjusted: r.manual_adjusted, adjust_reason: r.adjust_reason,
    });
  }
  const items = Object.values(grouped);
  return ok(res, { total: rows.length, plans: items.length, items, adjusted: rows.filter((r) => r.manual_adjusted).length });
}));

router.post('/teamgov/recommendations/:rid/adjust', auth.authMiddleware, auth.requirePerm('team:update'), wrap((req, res) => {
  const r = one(db.get('SELECT * FROM team_recommend WHERE id=? AND is_deleted=0', [req.params.rid]), '组队建议不存在');
  required(req.body, ['reason']);
  const swap = num(req.body.candidateMemberId) || null;
  if (swap) memberOf(swap);
  const status = req.body.adopted === true ? 'adopted' : req.body.adopted === false ? 'rejected' : (r.status || 'pending');
  db.tx(() => {
    db.update('team_recommend', r.id, {
      manual_adjusted: 1, adjust_reason: req.body.reason, operator: req.user.username,
      candidate_member_id: swap || r.candidate_member_id, status, adopted: status === 'adopted' ? 1 : r.adopted,
    }, req.user.username);
    if (r.captain_member_id) {
      notify.push({
        memberIds: [r.captain_member_id], title: '组队建议已人工调整',
        content: `${swap ? `${memberOf(r.candidate_member_id).name} → ${memberOf(swap).name}，` : ''}理由：${req.body.reason}`,
        msgType: 'team', bizRef: `team_recommend:${r.id}`,
      });
    }
  });
  return ok(res, { id: r.id, adjusted: true, status, candidate_member_id: swap || r.candidate_member_id, reason: req.body.reason });
}));

module.exports = router;
