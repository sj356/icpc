/**
 * 模块 11 个性化训练推荐（主题讨论 11「11、个性化训练推荐」46 条回复 → v1.10）。
 *
 * 老师原表四项全部保留，按讨论区收敛为 8 项能力 + 1 个只读边界视图：
 *  1) 多维度能力画像（FR-REC-001）：知识掌握度、熟练度、稳定性、竞赛表现、覆盖度五维，
 *     知识点维度对齐题库分类，版本化留存、历史对比、导出（13/14/20/21/31/34 楼）
 *  2) 薄弱点识别与动态追踪（FR-REC-002）：区分「完全不会 / 会但慢 / 易踩坑」，
 *     按紧急/需巩固/观察分级，追踪改善趋势，教练可人工校准（5/6/10/13/16/25/29/34 楼）
 *  3) 错题归因（FR-REC-003）：概念不清 / 粗心 / 方法不当 / 时间不够，可按来源追溯（1/9/15/16/33 楼）
 *  4) 规则化训练题单（FR-REC-004）：薄弱点优先 + 难度梯度 + 去重 + 可解释理由，
 *     教练审核后发布，队员可换题/跳过/反馈/一键加入训练（1/15/19/23/26/27/42 楼）
 *  5) 阶段学习路径规划（FR-REC-005）：入门/进阶/冲刺三阶段，目标、专题、题量指标、里程碑，
 *     支持手动调整与阶段达成度（4/13/19/22/23/27/42 楼）
 *  6) 训练效果复盘（FR-REC-006）：闭环收口，正确率与画像变化、改善/新增薄弱点（1/15/19/22/33 楼）
 *  7) 推荐记录与教练工作台（FR-REC-007）：批次留痕、采纳率、反馈分布（1/15/23 楼）
 *  8) 阶段测评（FR-REC-008）：定期测评、达成度与排名、报告（1/15/19/42 楼）
 *
 * 明确暂缓（见 /recgov/defer）：深度学习/协同过滤/神经网络推荐、全自动学习路径生成、
 * AI 一对一答疑、学习效果预测、学习习惯分析、社交排名对比、自动生成学习资料、跨届能力预测。
 *
 * 边界：会员、队伍、训练、集训、题库、赛事、画像（pf_*）一律只读引用，不建第二套账；
 * 推荐全部为规则引擎，可解释、可回溯，不引入外部模型（1/15/42 楼）。
 */
const express = require('express');
const db = require('../core/db');
const { ok, wrap, required, one, csv, ApiError } = require('../core/http');
const auth = require('../core/auth');
const audit = require('../core/audit');
const notify = require('../core/notify');
const { currentTerm } = require('./organization');
const { computeMastery } = require('./profile');

const router = express.Router();
const num = (v, def = 0) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? def : Number(v));
const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const today = () => new Date().toISOString().slice(0, 10);
const dayPlus = (base, n) => new Date(Date.parse(base) + n * 864e5).toISOString().slice(0, 10);
const round1 = (v) => Number(Number(v || 0).toFixed(1));
const parseJson = (v, def) => {
  if (!v) return def;
  if (typeof v === 'object') return v;
  try { return JSON.parse(v); } catch (e) { return def; }
};
const jsonOf = (v, def) => (typeof v === 'string' ? v : JSON.stringify(v === undefined ? def : v));
/* 学期口径沿用 teamgov / xcpcgov / mbtigov：优先训练域在跑学期，避免年度与学期两套口径错位 */
const teachingTerm = () => {
  const r = db.get("SELECT term_code FROM trn_plan WHERE is_deleted=0 AND status='running' AND term_code IS NOT NULL ORDER BY id DESC LIMIT 1");
  return (r && r.term_code) || currentTerm();
};
const getRow = (table, id, code, msg) => {
  const row = db.get(`SELECT * FROM ${table} WHERE id=? AND is_deleted=0`, [num(id)]);
  if (!row) throw new ApiError(msg || '记录不存在', code, 404);
  return row;
};
const pageArg = (q) => {
  const page = Math.max(1, num(q.page, 1));
  const size = Math.min(200, Math.max(1, num(q.size, 20)));
  return { page, size, offset: (page - 1) * size };
};
const callerMember = (req) => {
  if (req.user.memberId) return Number(req.user.memberId);
  throw new ApiError('当前账号未绑定会员，无法查看个人训练数据', 40433);
};
const privileged = (req) => ['super_admin', 'president', 'vice_president', 'coach', 'director'].includes(req.user.role);
/* 数据范围：教练/会长/副会长看全部；部长看本部门；队长看本队；队员只看自己 */
function visibleMemberIds(req) {
  if (['super_admin', 'president', 'vice_president', 'coach'].includes(req.user.role)) return null;
  if (req.user.role === 'director' && req.user.deptId) {
    return db.all('SELECT id FROM mem_member WHERE is_deleted=0 AND dept_id=?', [req.user.deptId]).map((r) => Number(r.id));
  }
  if (req.user.role === 'captain' && req.user.memberId) {
    const ids = db.all(`SELECT tm.member_id FROM team_member tm WHERE tm.team_id IN
        (SELECT team_id FROM team_member WHERE member_id=? AND status='active') AND tm.status='active'`, [req.user.memberId]).map((r) => Number(r.member_id));
    ids.push(Number(req.user.memberId));
    return ids;
  }
  return req.user.memberId ? [Number(req.user.memberId)] : [];
}
function assertMemberVisible(req, memberId) {
  const ids = visibleMemberIds(req);
  if (ids && !ids.includes(Number(memberId))) throw new ApiError('无权查看该队员的训练数据', 40469, 403);
}

/* ------------------------------------------------------------ 规则配置 */

const DEFAULT_RULES = [
  { code: 'WEAK_ACC', name: '薄弱点正确率阈值', rule_type: 'weak', threshold: 40, params_json: JSON.stringify({ unit: '%', min_submit: 3 }), remark: '正确率低于该值且提交不少于 3 次即判为薄弱点' },
  { code: 'WEAK_STREAK', name: '连续错题触发数', rule_type: 'weak', threshold: 3, params_json: JSON.stringify({ window: 5 }), remark: '近 5 次提交中连续错 3 题触发预警' },
  { code: 'BATCH_SIZE', name: '单批推题上限', rule_type: 'batch', threshold: 8, params_json: JSON.stringify({ min: 3 }), remark: '一次生成题单的最大题量' },
  { code: 'COOLDOWN', name: '推荐冷却天数', rule_type: 'cooldown', threshold: 7, params_json: JSON.stringify({ skip_days: 3 }), remark: '同一题目再次进入题单的冷却期' },
  { code: 'DIFF_STEP', name: '难度梯度', rule_type: 'difficulty', threshold: 1, params_json: JSON.stringify({ base: { low: 2, mid: 3, high: 4 } }), remark: '按掌握度映射目标难度，允许上下浮动 1 级' },
];
function ruleOf(code) {
  const r = db.get('SELECT * FROM rec_rule WHERE code=? AND is_deleted=0', [code]);
  if (r) return r;
  const d = DEFAULT_RULES.find((x) => x.code === code);
  return d ? { ...d, enabled: 1 } : null;
}
const ruleNum = (code, def) => {
  const r = ruleOf(code);
  return r && r.enabled ? num(r.threshold, def) : def;
};
const DIFF_LABEL = { 1: '入门', 2: '校赛签到', 3: '区域赛中等', 4: '区域赛困难', 5: 'WorldFinal' };

/* ------------------------------------------------------------ 画像 */

const SCORE_WEIGHTS = { knowledge: 0.35, speed: 0.2, stability: 0.2, contest: 0.15, coverage: 0.1 };

function buildProfilePayload(memberId, term) {
  const member = db.get('SELECT * FROM mem_member WHERE id=? AND is_deleted=0', [memberId]);
  if (!member) throw new ApiError('会员不存在', 40433, 404);
  const { dims } = computeMastery(memberId);
  const entries = Object.entries(dims).map(([name, v]) => ({ name, ...v }));
  const withData = entries.filter((e) => e.solved || e.submit || e.practiced);
  const solved = entries.reduce((a, e) => a + num(e.solved), 0);
  const submit = entries.reduce((a, e) => a + num(e.submit), 0);
  const knowledge = withData.length ? withData.reduce((a, e) => a + num(e.mastery), 0) / withData.length : 0;
  const coverage = entries.length ? (withData.length / entries.length) * 100 : 0;
  const speed = Math.min(100, (solved / 60) * 100);
  const wrongCount = num(db.value('SELECT COUNT(*) AS c FROM rec_wrong WHERE member_id=? AND is_deleted=0', [memberId]));
  const stability = submit ? Math.max(0, 100 - (wrongCount / Math.max(submit, 1)) * 100) : 0;
  const contestRows = db.all('SELECT solved_count FROM ct_result WHERE member_id=? AND is_deleted=0', [memberId]);
  const contest = contestRows.length ? Math.min(100, (contestRows.reduce((a, r) => a + num(r.solved_count), 0) / contestRows.length) * 10) : 0;
  const scores = { knowledge: round1(knowledge), speed: round1(speed), stability: round1(stability), contest: round1(contest), coverage: round1(coverage) };
  const overall = round1(Object.entries(SCORE_WEIGHTS).reduce((a, [k, w]) => a + scores[k] * w, 0));
  const prev = db.get('SELECT * FROM rec_profile WHERE member_id=? AND term_code=? AND is_deleted=0 ORDER BY version_no DESC LIMIT 1', [memberId, term]);
  const version = prev ? num(prev.version_no) + 1 : 1;
  const rating = db.value('SELECT MAX(rating) AS r FROM trn_score WHERE member_id=? AND rating IS NOT NULL', [memberId]) || member.rating;
  return {
    member_id: memberId, term_code: term, version_no: version,
    dims_json: JSON.stringify(Object.fromEntries(entries.map((e) => [e.name, { id: e.id, mastery: round1(e.mastery), solved: num(e.solved), submit: num(e.submit) }]))),
    scores_json: JSON.stringify(scores), overall, rating: rating ? String(rating) : null,
    solved_count: solved, weak_count: num(db.value("SELECT COUNT(*) AS c FROM rec_weak WHERE member_id=? AND status IN ('open','tracking') AND is_deleted=0", [memberId])),
    source: 'auto', period: new Date().toISOString().slice(0, 7), prev_id: prev ? prev.id : null,
    note: `知识点 ${withData.length}/${entries.length} 有数据`,
  };
}

function saveProfile(memberId, term, user) {
  const payload = buildProfilePayload(memberId, term);
  const id = db.insert('rec_profile', payload, user);
  /* 同步汇总口径到既有 pf_capability，保持两处读数一致（不新建第二套能力画像） */
  const exist = db.get('SELECT id FROM pf_capability WHERE member_id=? AND term_code=?', [memberId, term]);
  const weak = Object.entries(parseJson(payload.dims_json, {})).map(([name, v]) => ({ name, id: v.id, mastery: v.mastery })).sort((a, b) => a.mastery - b.mastery).slice(0, 3);
  const strong = [...weak].reverse();
  const pfPayload = {
    member_id: memberId, term_code: term, dims: payload.dims_json, rating: payload.rating,
    solved_count: payload.solved_count, weak_points: JSON.stringify(weak), strong_points: JSON.stringify(strong),
    source: 'auto', updated_period: now(),
  };
  if (exist) db.update('pf_capability', exist.id, pfPayload, user); else db.insert('pf_capability', pfPayload, user);
  return { id, ...payload, weak, strong };
}

router.get('/recgov/overview', auth.authMiddleware, auth.requirePerm('rec:read'), wrap((req, res) => {
  const term = teachingTerm();
  const ids = visibleMemberIds(req);
  const where = ids ? `AND member_id IN (${ids.length ? ids.join(',') : 0})` : '';
  const one1 = (sql) => num(db.value(sql));
  return ok(res, {
    term,
    profiles: one1(`SELECT COUNT(*) AS c FROM rec_profile WHERE is_deleted=0 AND term_code='${term}' ${where}`),
    membersProfiled: one1(`SELECT COUNT(DISTINCT member_id) AS c FROM rec_profile WHERE is_deleted=0 AND term_code='${term}' ${where}`),
    openWeaks: one1(`SELECT COUNT(*) AS c FROM rec_weak WHERE is_deleted=0 AND status IN ('open','tracking') ${where}`),
    urgentWeaks: one1(`SELECT COUNT(*) AS c FROM rec_weak WHERE is_deleted=0 AND status IN ('open','tracking') AND level='urgent' ${where}`),
    batches: one1(`SELECT COUNT(*) AS c FROM rec_batch WHERE is_deleted=0 ${where}`),
    pendingBatches: one1(`SELECT COUNT(*) AS c FROM rec_batch WHERE is_deleted=0 AND status='pending' ${where}`),
    items: one1(`SELECT COUNT(*) AS c FROM rec_item WHERE is_deleted=0 ${where}`),
    adoptedItems: one1(`SELECT COUNT(*) AS c FROM rec_item WHERE is_deleted=0 AND status IN ('adopted','done') ${where}`),
    paths: one1(`SELECT COUNT(*) AS c FROM rec_path WHERE is_deleted=0 AND status='running' ${where}`),
    exams: one1(`SELECT COUNT(*) AS c FROM rec_exam WHERE is_deleted=0 AND term_code='${term}'`),
    reviews: one1(`SELECT COUNT(*) AS c FROM rec_review WHERE is_deleted=0 ${where}`),
    rules: db.all('SELECT code,name,rule_type,threshold,enabled FROM rec_rule WHERE is_deleted=0 ORDER BY id'),
    note: '全部为规则引擎推题，可解释、可回溯；不接外部模型',
  });
}));

router.get('/recgov/boundary', auth.authMiddleware, auth.requirePerm('rec:read'), wrap((req, res) => ok(res, {
  readOnly: [
    { domain: '会员与队伍', tables: ['mem_member', 'team_team', 'team_member'], usage: '取队员基础信息、所属队伍，用于数据范围过滤' },
    { domain: '训练域', tables: ['trn_plan', 'trn_task', 'trn_task_item', 'trn_assignment', 'trn_checkin', 'trn_score'], usage: '取训练完成情况、题量与平台成绩，作为画像与薄弱点的数据源' },
    { domain: '题库域', tables: ['qb_problem', 'qb_knowledge', 'qb_problem_knowledge', 'qb_wrong_book'], usage: '取知识点树与题目难度标签，推荐只选已审核题目' },
    { domain: '赛事域', tables: ['ct_contest', 'ct_result'], usage: '取比赛过题与名次，构成竞赛表现维度' },
    { domain: '画像域', tables: ['pf_capability', 'pf_recommend'], usage: '既有能力画像与个人推题历史，作为汇总口径与历史对照，不重复建表' },
    { domain: '集训域', tables: ['camp_camp', 'camp_stage_test'], usage: '阶段测评可关联集训阶段测成绩' },
  ],
  written: ['rec_rule', 'rec_profile', 'rec_weak', 'rec_wrong', 'rec_batch', 'rec_item', 'rec_path', 'rec_path_stage', 'rec_review', 'rec_exam', 'rec_exam_member'],
  note: '画像不单独采集数据，完全复用训练、题库、竞赛域既有数据（14 楼）',
})));

router.get('/recgov/defer', auth.authMiddleware, auth.requirePerm('rec:read'), wrap((req, res) => ok(res, [
  { item: '深度学习 / 协同过滤 / 神经网络推荐', reason: '课设阶段无训练数据与算力支撑，且不可解释', source: '1/15/22/23/29/42 楼' },
  { item: '全自动学习路径生成', reason: '路径依赖教练判断，一期改为阶段模板 + 手动调整', source: '11/19/23/29 楼' },
  { item: 'AI 一对一训练答疑', reason: '依赖大模型接口，成本高、非核心刚需', source: '15/22/42 楼' },
  { item: '学习效果预测', reason: '样本不足，预测不可信，易误导队员', source: '1 楼' },
  { item: '学习习惯分析（时段/频率画像）', reason: '涉及行为数据采集，一期不做', source: '1 楼' },
  { item: '社交排名与好友对比', reason: '可能增加焦虑，与训练目标无关', source: '1 楼' },
  { item: '自动生成学习资料', reason: '版权与内容质量风险', source: '1 楼' },
  { item: '跨届能力预测与横向对比', reason: '口径不稳定，暂不实现', source: '15 楼' },
])));

/* ------------------------------------------------------------ 规则接口 */

router.get('/recgov/rules', auth.authMiddleware, auth.requirePerm('rec:read'), wrap((req, res) =>
  ok(res, { list: db.all('SELECT * FROM rec_rule WHERE is_deleted=0 ORDER BY rule_type, id'), defaults: DEFAULT_RULES })));

router.post('/recgov/rules', auth.authMiddleware, auth.requirePerm('rec:write'), wrap((req, res) => {
  required(req.body, ['code', 'name']);
  const code = String(req.body.code).trim();
  if (!code) throw new ApiError('规则编码不能为空', 40436);
  if (db.get('SELECT id FROM rec_rule WHERE code=? AND is_deleted=0', [code])) throw new ApiError('规则编码已存在', 40435);
  const threshold = num(req.body.threshold, 0);
  if (threshold < 0) throw new ApiError('阈值不能为负数', 40436);
  const id = db.insert('rec_rule', {
    code, name: req.body.name, rule_type: req.body.rule_type || 'weak', threshold,
    params_json: jsonOf(req.body.params_json, {}), scope: req.body.scope || 'global',
    term_code: req.body.term_code || null, enabled: req.body.enabled === false ? 0 : 1, remark: req.body.remark || null,
  }, req.user);
  audit.log(req.user, 'CREATE', 'rec_rule', id, { summary: `新增推荐规则 ${code}` }, req);
  return ok(res, { id });
}));

router.patch('/recgov/rules/:id', auth.authMiddleware, auth.requirePerm('rec:write'), wrap((req, res) => {
  const r = getRow('rec_rule', req.params.id, 40434, '规则不存在');
  if (req.body.enabled === 0 && r.rule_type === 'weak' && r.code === 'WEAK_ACC') {
    throw new ApiError('正确率阈值规则不可停用，可调整阈值', 40470);
  }
  const payload = {};
  ['name', 'rule_type', 'threshold', 'params_json', 'scope', 'term_code', 'remark'].forEach((k) => {
    if (req.body[k] !== undefined) payload[k] = k === 'params_json' ? jsonOf(req.body[k], {}) : req.body[k];
  });
  if (req.body.enabled !== undefined) payload.enabled = req.body.enabled ? 1 : 0;
  if (payload.threshold !== undefined && num(payload.threshold) < 0) throw new ApiError('阈值不能为负数', 40436);
  db.update('rec_rule', r.id, payload, req.user);
  audit.log(req.user, 'UPDATE', 'rec_rule', r.id, { summary: `调整推荐规则 ${r.code}` }, req);
  return ok(res, { id: r.id });
}));

/* ------------------------------------------------------------ 画像接口 */

router.post('/recgov/profiles/recompute', auth.authMiddleware, auth.requirePerm('rec:recommend'), wrap((req, res) => {
  let ids = req.body.member_ids;
  if (!ids) {
    const visible = visibleMemberIds(req);
    ids = visible || db.all("SELECT id FROM mem_member WHERE is_deleted=0 AND member_status IN ('active','probation')").map((r) => r.id);
  }
  if (!Array.isArray(ids) || !ids.length) throw new ApiError('缺少要重算的队员', 40438);
  const term = req.body.term_code || teachingTerm();
  const list = [];
  db.tx(() => {
    for (const mid of ids) {
      assertMemberVisible(req, mid);
      const r = saveProfile(Number(mid), term, req.user);
      list.push({ memberId: Number(mid), profileId: r.id, version: r.version_no, overall: r.overall, weak: r.weak, scores: parseJson(r.scores_json, {}) });
    }
  });
  audit.log(req.user, 'RECOMPUTE', 'rec_profile', null, { summary: `重算 ${list.length} 人推荐画像` }, req);
  return ok(res, { count: list.length, term, list });
}));

router.get('/recgov/profiles', auth.authMiddleware, auth.requirePerm('rec:read'), wrap((req, res) => {
  const term = req.query.term_code || teachingTerm();
  const where = ['is_deleted=0', 'term_code=?'];
  const params = [term];
  const visible = visibleMemberIds(req);
  if (visible) {
    if (!visible.length) return ok(res, { list: [], total: 0, page: 1, size: 20 });
    where.push(`member_id IN (${visible.map(() => '?').join(',')})`);
    params.push(...visible);
  }
  if (req.query.memberId) { where.push('member_id=?'); params.push(num(req.query.memberId)); }
  const { page, size, offset } = pageArg(req.query);
  const total = num(db.value(`SELECT COUNT(*) AS c FROM rec_profile WHERE ${where.join(' AND ')}`, params));
  const list = db.all(`SELECT * FROM rec_profile WHERE ${where.join(' AND ')} ORDER BY overall DESC, id DESC LIMIT ? OFFSET ?`, [...params, size, offset])
    .map((r) => ({
      ...r, scores: parseJson(r.scores_json, {}), dims: parseJson(r.dims_json, {}),
      member: one(db.get('SELECT id,name,code,student_no,grade,dept_id FROM mem_member WHERE id=?', [r.member_id])),
      dept: db.value('SELECT name FROM org_dept WHERE id=(SELECT dept_id FROM mem_member WHERE id=?)', [r.member_id]),
    }));
  return ok(res, { list, total, page, size, term });
}));

router.get('/recgov/profiles/:memberId', auth.authMiddleware, auth.requirePerm('rec:read'), wrap((req, res) => {
  const memberId = num(req.params.memberId);
  assertMemberVisible(req, memberId);
  const row = db.get('SELECT * FROM rec_profile WHERE member_id=? AND is_deleted=0 ORDER BY version_no DESC, id DESC LIMIT 1', [memberId]);
  if (!row) throw new ApiError('该队员暂无能力画像，请先重算', 40437, 404);
  const member = one(db.get('SELECT id,name,code,student_no,grade,rating,tags,dept_id FROM mem_member WHERE id=?', [memberId]));
  const scores = parseJson(row.scores_json, {});
  const dims = parseJson(row.dims_json, {});
  const axes = Object.entries(dims).map(([name, v]) => ({ name, mastery: num(v.mastery), knowledgeId: v.id, solved: num(v.solved), submit: num(v.submit) }))
    .sort((a, b) => a.mastery - b.mastery);
  return ok(res, {
    member, term: row.term_code, version: row.version_no, overall: row.overall, scores,
    radar: Object.entries(scores).map(([k, v]) => ({ key: k, score: v })),
    axes, weakPoints: axes.slice(0, 3), strongPoints: [...axes].reverse().slice(0, 3),
    weakCount: row.weak_count, solved: row.solved_count, updatedAt: row.updated_at,
    mbti: db.get('SELECT result_type FROM pf_mbti WHERE member_id=? AND is_deleted=0 ORDER BY id DESC LIMIT 1', [memberId]),
  });
}));

router.get('/recgov/profiles/:memberId/history', auth.authMiddleware, auth.requirePerm('rec:read'), wrap((req, res) => {
  const memberId = num(req.params.memberId);
  assertMemberVisible(req, memberId);
  const list = db.all('SELECT id,version_no,overall,scores_json,solved_count,weak_count,period,created_at FROM rec_profile WHERE member_id=? AND is_deleted=0 ORDER BY version_no DESC LIMIT 24', [memberId])
    .map((r) => ({ ...r, scores: parseJson(r.scores_json, {}) }));
  return ok(res, { list, note: '按版本号倒序，可直接对比能力变化趋势' });
}));

/* ------------------------------------------------------------ 薄弱点 */

function upsertWeak(memberId, term, knowledge, user) {
  const exist = db.get("SELECT * FROM rec_weak WHERE member_id=? AND knowledge_id=? AND status IN ('open','tracking') AND is_deleted=0", [memberId, knowledge.id]);
  const base = {
    member_id: memberId, term_code: term, knowledge_id: knowledge.id, knowledge_name: knowledge.name,
    weak_type: knowledge.weak_type, level: knowledge.level, mastery: round1(knowledge.mastery),
    evidence_json: JSON.stringify(knowledge.evidence), rule_code: knowledge.rule_code, last_hit_at: now(),
  };
  if (exist) {
    const improve = round1(num(knowledge.mastery) - num(exist.mastery));
    db.update('rec_weak', exist.id, { ...base, hit_count: num(exist.hit_count) + 1, improve_rate: improve,
      status: improve > 5 ? 'improved' : 'tracking' }, user);
    return exist.id;
  }
  return db.insert('rec_weak', { ...base, status: 'open', first_found_at: now(), hit_count: 1, improve_rate: 0, manual: 0 }, user);
}

function rebuildWeaks(memberId, term, user) {
  const accLine = ruleNum('WEAK_ACC', 40);
  const streak = ruleNum('WEAK_STREAK', 3);
  const { dims } = computeMastery(memberId);
  const wrongs = db.all('SELECT knowledge_id, cause, COUNT(*) AS c FROM rec_wrong WHERE member_id=? AND is_deleted=0 AND knowledge_id IS NOT NULL GROUP BY knowledge_id, cause', [memberId]);
  const wrongMap = {};
  wrongs.forEach((w) => { wrongMap[num(w.knowledge_id)] = wrongMap[num(w.knowledge_id)] || { total: 0, causes: {} }; wrongMap[num(w.knowledge_id)].total += num(w.c); wrongMap[num(w.knowledge_id)].causes[w.cause] = num(w.c); });
  const found = [];
  for (const [name, v] of Object.entries(dims)) {
    const submit = num(v.submit);
    const acc = submit ? (num(v.solved) / submit) * 100 : null;
    const total = num(v.total);
    const practiced = num(v.practiced);
    const cover = total ? practiced / total : 0;
    const wk = wrongMap[num(v.id)] || { total: 0, causes: {} };
    const slip = num(wk.causes.careless) + num(wk.causes.timeout);
    if (acc !== null && submit >= streak && acc < accLine) {
      found.push({ id: v.id, name, mastery: num(v.mastery), weak_type: 'unknown', level: acc < accLine / 2 ? 'urgent' : 'consolidate',
        rule_code: 'WEAK_ACC', evidence: { accuracy: round1(acc), submit, solved: num(v.solved), threshold: accLine } });
    } else if (total > 0 && cover < 0.3 && num(v.mastery) >= 30 && num(v.mastery) < 60) {
      found.push({ id: v.id, name, mastery: num(v.mastery), weak_type: 'slow', level: 'consolidate',
        rule_code: 'COVER', evidence: { cover: round1(cover * 100), practiced, total, mastery: round1(num(v.mastery)) } });
    } else if (slip >= 2) {
      found.push({ id: v.id, name, mastery: num(v.mastery), weak_type: 'slip', level: 'watch',
        rule_code: 'WEAK_STREAK', evidence: { careless: num(wk.causes.careless), timeout: num(wk.causes.timeout), accuracy: round1(acc || 0) } });
    }
  }
  const ids = found.map((f) => upsertWeak(memberId, term, f, user));
  /* 单人同时打开的薄弱点不超过 8 条，按等级与掌握度取最需要补的前 8 条（16/25 楼：精准优先） */
  const openRows = db.all("SELECT id FROM rec_weak WHERE member_id=? AND is_deleted=0 AND status IN ('open','tracking') ORDER BY CASE level WHEN 'urgent' THEN 0 WHEN 'consolidate' THEN 1 ELSE 2 END, mastery ASC", [memberId]);
  openRows.slice(8).forEach((r) => db.update('rec_weak', r.id, { status: 'closed', closed_at: now(), calibrate_note: '超出单人 8 条上限，自动收口' }, user));
  /* 已改善的自动转 tracking/improved，长期未命中转 closed */
  db.run(`UPDATE rec_weak SET status='improved' WHERE member_id=? AND is_deleted=0 AND status='open'
      AND last_hit_at < ? AND mastery >= ?`, [memberId, dayPlus(today(), -14), accLine]);
  return { count: found.length, ids, list: found };
}

router.get('/recgov/weaks', auth.authMiddleware, auth.requirePerm('rec:read'), wrap((req, res) => {
  const where = ['w.is_deleted=0'];
  const params = [];
  const visible = visibleMemberIds(req);
  if (visible) {
    if (!visible.length) return ok(res, { list: [], total: 0, page: 1, size: 20 });
    where.push(`w.member_id IN (${visible.map(() => '?').join(',')})`); params.push(...visible);
  }
  if (req.query.memberId) { where.push('w.member_id=?'); params.push(num(req.query.memberId)); }
  if (req.query.status) { where.push('w.status=?'); params.push(req.query.status); }
  if (req.query.level) { where.push('w.level=?'); params.push(req.query.level); }
  if (req.query.weakType) { where.push('w.weak_type=?'); params.push(req.query.weakType); }
  const { page, size, offset } = pageArg(req.query);
  const total = num(db.value(`SELECT COUNT(*) AS c FROM rec_weak w WHERE ${where.join(' AND ')}`, params));
  const list = db.all(`SELECT w.*, m.name AS member_name FROM rec_weak w LEFT JOIN mem_member m ON m.id=w.member_id
      WHERE ${where.join(' AND ')} ORDER BY CASE w.level WHEN 'urgent' THEN 0 WHEN 'consolidate' THEN 1 ELSE 2 END, w.mastery ASC, w.id DESC
      LIMIT ? OFFSET ?`, [...params, size, offset]).map((r) => ({ ...r, evidence: parseJson(r.evidence_json, {}) }));
  return ok(res, { list, total, page, size });
}));

router.post('/recgov/weaks/recompute', auth.authMiddleware, auth.requirePerm('rec:recommend'), wrap((req, res) => {
  let ids = req.body.member_ids;
  if (!ids) ids = visibleMemberIds(req) || db.all("SELECT id FROM mem_member WHERE is_deleted=0 AND member_status IN ('active','probation')").map((r) => r.id);
  if (!Array.isArray(ids) || !ids.length) throw new ApiError('缺少要识别的队员', 40438);
  const term = req.body.term_code || teachingTerm();
  const out = [];
  db.tx(() => {
    for (const mid of ids) {
      assertMemberVisible(req, mid);
      const r = rebuildWeaks(Number(mid), term, req.user);
      out.push({ memberId: Number(mid), count: r.count, list: r.list.map((x) => ({ name: x.name, type: x.weak_type, level: x.level, mastery: x.mastery })) });
    }
  });
  audit.log(req.user, 'RECOMPUTE', 'rec_weak', null, { summary: `识别 ${out.length} 人薄弱点` }, req);
  return ok(res, { count: out.length, list: out });
}));

router.patch('/recgov/weaks/:id', auth.authMiddleware, auth.requirePerm('rec:recommend'), wrap((req, res) => {
  const w = getRow('rec_weak', req.params.id, 40439, '薄弱点不存在');
  if (!privileged(req)) throw new ApiError('只有教练或管理员可以校准薄弱点', 40441, 403);
  const payload = { manual: 1, calibrator: req.user.name };
  ['weak_type', 'level', 'calibrate_note', 'status'].forEach((k) => { if (req.body[k] !== undefined) payload[k] = req.body[k]; });
  if (req.body.mastery !== undefined) payload.mastery = num(req.body.mastery);
  if (payload.status && !['open', 'tracking', 'improved', 'closed'].includes(payload.status)) throw new ApiError('薄弱点状态不合法', 40440);
  db.update('rec_weak', w.id, payload, req.user);
  audit.log(req.user, 'CALIBRATE', 'rec_weak', w.id, { summary: `校准薄弱点 ${w.knowledge_name}` }, req);
  return ok(res, { id: w.id });
}));

router.post('/recgov/weaks/:id/close', auth.authMiddleware, auth.requirePerm('rec:recommend'), wrap((req, res) => {
  const w = getRow('rec_weak', req.params.id, 40439, '薄弱点不存在');
  if (['closed', 'improved'].includes(w.status)) throw new ApiError('该薄弱点已关闭', 40440);
  db.update('rec_weak', w.id, { status: 'closed', closed_at: now(), calibrate_note: req.body.note || w.calibrate_note, calibrator: req.user.name }, req.user);
  return ok(res, { id: w.id, status: 'closed' });
}));

router.get('/recgov/weaks/stats', auth.authMiddleware, auth.requirePerm('rec:read'), wrap((req, res) => {
  const ids = visibleMemberIds(req);
  const where = ids ? `AND member_id IN (${ids.length ? ids.join(',') : 0})` : '';
  const byType = db.all(`SELECT weak_type, COUNT(*) AS c FROM rec_weak WHERE is_deleted=0 AND status IN ('open','tracking') ${where} GROUP BY weak_type`);
  const byLevel = db.all(`SELECT level, COUNT(*) AS c FROM rec_weak WHERE is_deleted=0 AND status IN ('open','tracking') ${where} GROUP BY level`);
  const top = db.all(`SELECT knowledge_name, COUNT(*) AS c, AVG(mastery) AS avg_mastery FROM rec_weak WHERE is_deleted=0 AND status IN ('open','tracking') ${where} GROUP BY knowledge_name ORDER BY c DESC LIMIT 10`);
  const improved = num(db.value(`SELECT COUNT(*) AS c FROM rec_weak WHERE is_deleted=0 AND status='improved' ${where}`));
  const total = num(db.value(`SELECT COUNT(*) AS c FROM rec_weak WHERE is_deleted=0 ${where}`));
  return ok(res, { byType, byLevel, top, improved, total, improveRate: total ? round1((improved / total) * 100) : 0 });
}));

/* ------------------------------------------------------------ 错题归因 */

router.get('/recgov/wrongs', auth.authMiddleware, auth.requirePerm('rec:read'), wrap((req, res) => {
  const where = ['w.is_deleted=0'];
  const params = [];
  const visible = visibleMemberIds(req);
  if (visible) {
    if (!visible.length) return ok(res, { list: [], total: 0, page: 1, size: 20 });
    where.push(`w.member_id IN (${visible.map(() => '?').join(',')})`); params.push(...visible);
  }
  if (req.query.memberId) { where.push('w.member_id=?'); params.push(num(req.query.memberId)); }
  if (req.query.cause) { where.push('w.cause=?'); params.push(req.query.cause); }
  if (req.query.source) { where.push('w.source=?'); params.push(req.query.source); }
  const { page, size, offset } = pageArg(req.query);
  const total = num(db.value(`SELECT COUNT(*) AS c FROM rec_wrong w WHERE ${where.join(' AND ')}`, params));
  const list = db.all(`SELECT w.*, m.name AS member_name, p.title AS problem_title, p.code AS problem_code, k.name AS knowledge_name
      FROM rec_wrong w LEFT JOIN mem_member m ON m.id=w.member_id LEFT JOIN qb_problem p ON p.id=w.problem_id
      LEFT JOIN qb_knowledge k ON k.id=w.knowledge_id
      WHERE ${where.join(' AND ')} ORDER BY w.id DESC LIMIT ? OFFSET ?`, [...params, size, offset]);
  return ok(res, { list, total, page, size });
}));

router.post('/recgov/wrongs', auth.authMiddleware, auth.requirePerm('rec:do'), wrap((req, res) => {
  required(req.body, ['cause']);
  const memberId = req.body.member_id ? num(req.body.member_id) : callerMember(req);
  assertMemberVisible(req, memberId);
  if (!['concept', 'careless', 'method', 'timeout'].includes(req.body.cause)) throw new ApiError('错因取值不合法', 40443);
  const problemId = req.body.problem_id ? num(req.body.problem_id) : null;
  const problem = problemId ? db.get('SELECT * FROM qb_problem WHERE id=? AND is_deleted=0', [problemId]) : null;
  const kid = req.body.knowledge_id ? num(req.body.knowledge_id)
    : (problem ? db.value('SELECT knowledge_id FROM qb_problem_knowledge WHERE problem_id=? ORDER BY is_primary DESC, id LIMIT 1', [problemId]) : null);
  const acc = kid ? db.value(`SELECT CASE WHEN SUM(submit_count)>0 THEN SUM(solved_count)*100.0/SUM(submit_count) ELSE NULL END
      FROM trn_score WHERE member_id=? AND knowledge_id=?`, [memberId, kid]) : null;
  const id = db.insert('rec_wrong', {
    member_id: memberId, problem_id: problemId, knowledge_id: kid, cause: req.body.cause,
    source: req.body.source || 'train', wrong_at: req.body.wrong_at || now(),
    accuracy_before: acc === null || acc === undefined ? null : round1(acc),
    reviewed: req.body.reviewed ? 1 : 0, review_note: req.body.review_note || null, item_id: req.body.item_id || null,
  }, req.user);
  audit.log(req.user, 'CREATE', 'rec_wrong', id, { summary: `登记错题 ${problem ? problem.code : problemId || '未关联题目'}（${req.body.cause}）` }, req);
  return ok(res, { id, knowledgeId: kid, accuracyBefore: acc === null || acc === undefined ? null : round1(acc) });
}));

router.patch('/recgov/wrongs/:id', auth.authMiddleware, auth.requirePerm('rec:do'), wrap((req, res) => {
  const w = getRow('rec_wrong', req.params.id, 40442, '错题记录不存在');
  assertMemberVisible(req, w.member_id);
  const payload = {};
  ['cause', 'source', 'review_note'].forEach((k) => { if (req.body[k] !== undefined) payload[k] = req.body[k]; });
  if (payload.cause && !['concept', 'careless', 'method', 'timeout'].includes(payload.cause)) throw new ApiError('错因取值不合法', 40443);
  if (req.body.reviewed !== undefined) { payload.reviewed = req.body.reviewed ? 1 : 0; }
  db.update('rec_wrong', w.id, payload, req.user);
  return ok(res, { id: w.id });
}));

router.get('/recgov/wrongs/stats', auth.authMiddleware, auth.requirePerm('rec:read'), wrap((req, res) => {
  const ids = visibleMemberIds(req);
  const where = ids ? `AND member_id IN (${ids.length ? ids.join(',') : 0})` : '';
  return ok(res, {
    byCause: db.all(`SELECT cause, COUNT(*) AS c FROM rec_wrong WHERE is_deleted=0 ${where} GROUP BY cause`),
    bySource: db.all(`SELECT source, COUNT(*) AS c FROM rec_wrong WHERE is_deleted=0 ${where} GROUP BY source`),
    byKnowledge: db.all(`SELECT knowledge_id, COUNT(*) AS c FROM rec_wrong WHERE is_deleted=0 AND knowledge_id IS NOT NULL ${where} GROUP BY knowledge_id ORDER BY c DESC LIMIT 10`)
      .map((r) => ({ ...r, knowledgeName: db.value('SELECT name FROM qb_knowledge WHERE id=?', [r.knowledge_id]) })),
    unreviewed: num(db.value(`SELECT COUNT(*) AS c FROM rec_wrong WHERE is_deleted=0 AND reviewed=0 ${where}`)),
  });
}));

/* ------------------------------------------------------------ 推荐题单 */

function pickLevel(mastery) {
  const m = num(mastery);
  if (m < 40) return 2;
  if (m < 60) return 3;
  if (m < 80) return 4;
  return 4;
}
function candidateProblems(knowledgeId, targetDiff, exclude, limit) {
  const lo = Math.max(1, targetDiff - 1);
  const hi = Math.min(5, targetDiff + 1);
  const rows = db.all(`SELECT p.* FROM qb_problem p JOIN qb_problem_knowledge k ON k.problem_id=p.id
      WHERE p.is_deleted=0 AND p.status='approved' AND k.knowledge_id=? AND CAST(p.difficulty AS INTEGER) BETWEEN ? AND ?
      ORDER BY ABS(CAST(p.difficulty AS INTEGER)-?) ASC, p.wrong_rate DESC, p.id DESC LIMIT 40`, [knowledgeId, lo, hi, targetDiff]);
  const out = [];
  for (const p of rows) {
    if (out.length >= limit) break;
    if (exclude.has(Number(p.id))) continue;
    out.push(p);
  }
  if (!out.length) {
    const fallback = db.all(`SELECT p.* FROM qb_problem p JOIN qb_problem_knowledge k ON k.problem_id=p.id
        WHERE p.is_deleted=0 AND p.status='approved' AND k.knowledge_id=? AND CAST(p.difficulty AS INTEGER) BETWEEN 1 AND 3
        ORDER BY p.wrong_rate DESC, p.id DESC LIMIT 20`, [knowledgeId]);
    for (const p of fallback) { if (out.length >= limit) break; if (exclude.has(Number(p.id))) continue; out.push(p); }
  }
  return out;
}
function doneProblemSet(memberId) {
  return new Set(db.all(`SELECT ti.problem_id FROM trn_assignment a JOIN trn_task_item ti ON ti.task_id=a.task_id
      WHERE a.member_id=? AND a.status='done' AND ti.problem_id IS NOT NULL AND ti.is_deleted=0`, [memberId]).map((r) => Number(r.problem_id)));
}
function recentItemSet(memberId) {
  const cooldown = ruleNum('COOLDOWN', 7);
  return new Set(db.all(`SELECT i.problem_id FROM rec_item i WHERE i.member_id=? AND i.is_deleted=0 AND i.status!='skipped'
      AND i.created_at >= ?`, [memberId, dayPlus(today(), -cooldown)]).map((r) => Number(r.problem_id)));
}
function nextCode(prefix, table) {
  const y = new Date().getFullYear();
  const c = num(db.value(`SELECT COUNT(*) AS c FROM ${table} WHERE is_deleted=0`)) + 1;
  return `${prefix}-${y}-${String(c).padStart(4, '0')}`;
}

router.get('/recgov/batches', auth.authMiddleware, auth.requirePerm('rec:read'), wrap((req, res) => {
  const where = ['b.is_deleted=0'];
  const params = [];
  const visible = visibleMemberIds(req);
  if (visible) {
    if (!visible.length) return ok(res, { list: [], total: 0, page: 1, size: 20 });
    where.push(`b.member_id IN (${visible.map(() => '?').join(',')})`); params.push(...visible);
  }
  if (req.query.memberId) { where.push('b.member_id=?'); params.push(num(req.query.memberId)); }
  if (req.query.status) { where.push('b.status=?'); params.push(req.query.status); }
  const { page, size, offset } = pageArg(req.query);
  const total = num(db.value(`SELECT COUNT(*) AS c FROM rec_batch b WHERE ${where.join(' AND ')}`, params));
  const list = db.all(`SELECT b.*, m.name AS member_name FROM rec_batch b LEFT JOIN mem_member m ON m.id=b.member_id
      WHERE ${where.join(' AND ')} ORDER BY b.id DESC LIMIT ? OFFSET ?`, [...params, size, offset]);
  return ok(res, { list, total, page, size });
}));

router.post('/recgov/batches', auth.authMiddleware, auth.requirePerm('rec:recommend'), wrap((req, res) => {
  const memberId = req.body.member_id ? num(req.body.member_id) : callerMember(req);
  assertMemberVisible(req, memberId);
  const term = req.body.term_code || teachingTerm();
  const batchType = req.body.batch_type || 'weak';
  const maxSize = ruleNum('BATCH_SIZE', 8);
  const want = Math.min(num(req.body.count, maxSize), maxSize);
  if (want < 1) throw new ApiError('题量至少 1 题', 40471);
  /* 依据：未关闭的薄弱点优先，其次画像最弱的维度 */
  let weakRows = db.all("SELECT * FROM rec_weak WHERE member_id=? AND is_deleted=0 AND status IN ('open','tracking') ORDER BY CASE level WHEN 'urgent' THEN 0 WHEN 'consolidate' THEN 1 ELSE 2 END, mastery ASC", [memberId]);
  if (!weakRows.length) {
    const { dims } = computeMastery(memberId);
    weakRows = Object.entries(dims).map(([name, v]) => ({ knowledge_id: v.id, knowledge_name: name, mastery: v.mastery, weak_type: 'unknown', level: 'watch' }))
      .sort((a, b) => a.mastery - b.mastery).slice(0, 3);
  }
  if (!weakRows.length) throw new ApiError('暂无可用于推荐的薄弱点，请先重算画像与薄弱点', 40446);
  const done = doneProblemSet(memberId);
  const recent = recentItemSet(memberId);
  const exclude = new Set([...done, ...recent]);
  const items = [];
  for (const w of weakRows) {
    if (items.length >= want) break;
    const kid = num(w.knowledge_id, 0);
    if (!kid) continue;
    const target = pickLevel(w.mastery);
    const pool = candidateProblems(kid, target, exclude, want - items.length);
    for (const p of pool) {
      if (items.length >= want) break;
      exclude.add(Number(p.id));
      const diff = num(p.difficulty, 2);
      const reason = `「${w.knowledge_name}」掌握度 ${round1(w.mastery)}（${w.level === 'urgent' ? '紧急' : w.level === 'consolidate' ? '需巩固' : '观察'}），`
        + `按难度梯度推荐 ${DIFF_LABEL[diff] || diff} 难度《${p.title}》，用于${w.weak_type === 'slow' ? '提升熟练度' : w.weak_type === 'slip' ? '纠正易错点' : '补基础'}`;
      items.push({ problem: p, knowledgeId: kid, knowledgeName: w.knowledge_name, difficulty: String(diff),
        reason, score: round1(100 - num(w.mastery) + (w.level === 'urgent' ? 10 : 0)), weakId: w.id });
    }
  }
  if (!items.length) throw new ApiError('该队员薄弱点对应题目均已练过或在冷却期内，暂无可推荐题目', 40446);
  const code = nextCode('REC', 'rec_batch');
  const title = req.body.title || `${teachingTerm()} ${batchType === 'daily' ? '每日' : batchType === 'weekly' ? '每周' : '薄弱点'}题单 ${today()}`;
  let batchId;
  db.tx(() => {
    batchId = db.insert('rec_batch', {
      code, member_id: memberId, term_code: term, batch_type: batchType, title,
      rule_json: JSON.stringify({ WEAK_ACC: ruleNum('WEAK_ACC', 40), WEAK_STREAK: ruleNum('WEAK_STREAK', 3), BATCH_SIZE: maxSize, COOLDOWN: ruleNum('COOLDOWN', 7), DIFF_STEP: ruleNum('DIFF_STEP', 1) }),
      item_count: items.length, status: 'draft', start_date: today(), end_date: dayPlus(today(), 7),
    }, req.user);
    items.forEach((it, idx) => {
      db.insert('rec_item', {
        batch_id: batchId, member_id: memberId, problem_id: it.problem.id, knowledge_id: it.knowledgeId,
        difficulty: it.difficulty, rank_no: idx + 1, reason: it.reason, score: it.score, status: 'unseen',
      }, req.user);
    });
  });
  audit.log(req.user, 'GENERATE', 'rec_batch', batchId, { summary: `生成题单 ${code}（${items.length} 题）` }, req);
  return ok(res, {
    id: batchId, code, itemCount: items.length, status: 'draft',
    items: items.map((it, i) => ({ rank: i + 1, problemId: it.problem.id, code: it.problem.code, title: it.problem.title,
      difficulty: DIFF_LABEL[num(it.difficulty)] || it.difficulty, knowledge: it.knowledgeName, reason: it.reason, score: it.score })),
    note: '规则化推荐：薄弱点优先 + 难度梯度 ±1 + 已练/冷却去重，教练审核后发布',
  });
}));

router.get('/recgov/batches/:id', auth.authMiddleware, auth.requirePerm('rec:read'), wrap((req, res) => {
  const b = getRow('rec_batch', req.params.id, 40444, '题单不存在');
  assertMemberVisible(req, b.member_id);
  const items = db.all('SELECT * FROM rec_item WHERE batch_id=? AND is_deleted=0 ORDER BY rank_no', [b.id]).map((r) => ({
    ...r, problem: one(db.get('SELECT id,code,title,difficulty,judge_link,status FROM qb_problem WHERE id=?', [r.problem_id])),
    knowledgeName: db.value('SELECT name FROM qb_knowledge WHERE id=?', [r.knowledge_id]),
  }));
  return ok(res, { batch: { ...b, rule: parseJson(b.rule_json, {}) }, items, member: one(db.get('SELECT id,name,code FROM mem_member WHERE id=?', [b.member_id])) });
}));

router.patch('/recgov/batches/:id', auth.authMiddleware, auth.requirePerm('rec:recommend'), wrap((req, res) => {
  const b = getRow('rec_batch', req.params.id, 40444, '题单不存在');
  if (['published', 'archived'].includes(b.status)) throw new ApiError('题单已发布或已归档，不可修改', 40445);
  const payload = {};
  ['title', 'start_date', 'end_date', 'batch_type'].forEach((k) => { if (req.body[k] !== undefined) payload[k] = req.body[k]; });
  if (req.body.status && ['draft', 'pending'].includes(req.body.status)) payload.status = req.body.status;
  db.update('rec_batch', b.id, payload, req.user);
  return ok(res, { id: b.id, status: payload.status || b.status });
}));

router.post('/recgov/batches/:id/audit', auth.authMiddleware, auth.requirePerm('rec:audit'), wrap((req, res) => {
  const b = getRow('rec_batch', req.params.id, 40444, '题单不存在');
  if (!['draft', 'pending'].includes(b.status)) throw new ApiError('当前状态不可审核', 40445);
  const approve = req.body.approve !== false;
  db.update('rec_batch', b.id, { status: approve ? 'approved' : 'draft', auditor: req.user.name,
    audit_note: req.body.note || (approve ? '审核通过' : '退回调整'), audited_at: now() }, req.user);
  audit.log(req.user, 'AUDIT', 'rec_batch', b.id, { summary: `${approve ? '通过' : '退回'}题单 ${b.code}` }, req);
  return ok(res, { id: b.id, status: approve ? 'approved' : 'draft' });
}));

router.post('/recgov/batches/:id/publish', auth.authMiddleware, auth.requirePerm('rec:audit'), wrap((req, res) => {
  const b = getRow('rec_batch', req.params.id, 40444, '题单不存在');
  if (!['approved', 'draft'].includes(b.status)) throw new ApiError('当前状态不可发布', 40445);
  if (!num(b.item_count)) throw new ApiError('空题单不可发布', 40446);
  db.update('rec_batch', b.id, { status: 'published', published_at: now() }, req.user);
  notify.push({ memberIds: [b.member_id], title: '新的训练题单已发布', content: `${b.title}（${b.item_count} 题），请到「个性化训练推荐」查看并加入训练。`,
    msgType: 'task', bizRef: `rec_batch:${b.id}`, sender: req.user.name });
  audit.log(req.user, 'PUBLISH', 'rec_batch', b.id, { summary: `发布题单 ${b.code}` }, req);
  return ok(res, { id: b.id, status: 'published' });
}));

router.post('/recgov/batches/:id/archive', auth.authMiddleware, auth.requirePerm('rec:recommend'), wrap((req, res) => {
  const b = getRow('rec_batch', req.params.id, 40444, '题单不存在');
  db.update('rec_batch', b.id, { status: 'archived' }, req.user);
  return ok(res, { id: b.id, status: 'archived' });
}));

/* 我的题单：队员视角 */
router.get('/recgov/my/items', auth.authMiddleware, auth.requirePerm('rec:read'), wrap((req, res) => {
  const memberId = req.query.memberId && privileged(req) ? num(req.query.memberId) : callerMember(req);
  assertMemberVisible(req, memberId);
  const status = req.query.status;
  const where = ['i.member_id=?', 'i.is_deleted=0', "b.status='published'"];
  const params = [memberId];
  if (status) { where.push('i.status=?'); params.push(status); }
  const { page, size, offset } = pageArg(req.query);
  const total = num(db.value(`SELECT COUNT(*) AS c FROM rec_item i JOIN rec_batch b ON b.id=i.batch_id WHERE ${where.join(' AND ')}`, params));
  const list = db.all(`SELECT i.*, b.code AS batch_code, b.title AS batch_title FROM rec_item i JOIN rec_batch b ON b.id=i.batch_id
      WHERE ${where.join(' AND ')} ORDER BY b.id DESC, i.rank_no LIMIT ? OFFSET ?`, [...params, size, offset])
    .map((r) => ({ ...r, problem: one(db.get('SELECT id,code,title,difficulty,judge_link FROM qb_problem WHERE id=?', [r.problem_id])),
      knowledgeName: db.value('SELECT name FROM qb_knowledge WHERE id=?', [r.knowledge_id]) }));
  return ok(res, { list, total, page, size, pending: num(db.value("SELECT COUNT(*) AS c FROM rec_item i JOIN rec_batch b ON b.id=i.batch_id WHERE i.member_id=? AND i.is_deleted=0 AND b.status='published' AND i.status='unseen'", [memberId])) });
}));

router.post('/recgov/items/:id/feedback', auth.authMiddleware, auth.requirePerm('rec:read'), wrap((req, res) => {
  const it = getRow('rec_item', req.params.id, 40447, '推荐明细不存在');
  if (Number(it.member_id) !== Number(req.user.memberId) && !privileged(req)) throw new ApiError('只能反馈自己的推荐', 40448, 403);
  const fb = req.body.feedback;
  if (!['hard', 'fit', 'easy'].includes(fb)) throw new ApiError('反馈取值不合法', 40449);
  db.update('rec_item', it.id, { feedback: fb, feedback_note: req.body.note || null }, req.user);
  audit.log(req.user, 'FEEDBACK', 'rec_item', it.id, { summary: `推荐反馈 ${fb}` }, req);
  return ok(res, { id: it.id, feedback: fb, note: '反馈将计入采纳率与难度调权统计' });
}));

router.post('/recgov/items/:id/skip', auth.authMiddleware, auth.requirePerm('rec:read'), wrap((req, res) => {
  const it = getRow('rec_item', req.params.id, 40447, '推荐明细不存在');
  if (Number(it.member_id) !== Number(req.user.memberId) && !privileged(req)) throw new ApiError('只能处理自己的推荐', 40448, 403);
  if (it.status === 'done') throw new ApiError('已完成的题目不可跳过', 40450);
  db.update('rec_item', it.id, { status: 'skipped', feedback_note: req.body.note || it.feedback_note }, req.user);
  return ok(res, { id: it.id, status: 'skipped' });
}));

router.post('/recgov/items/:id/adopt', auth.authMiddleware, auth.requirePerm('rec:do'), wrap((req, res) => {
  const it = getRow('rec_item', req.params.id, 40447, '推荐明细不存在');
  if (Number(it.member_id) !== Number(req.user.memberId) && !privileged(req)) throw new ApiError('只能处理自己的推荐', 40448, 403);
  const taskId = num(req.body.task_id, 0);
  if (!taskId) throw new ApiError('加入训练需要指定训练任务（task_id）', 40452);
  const task = db.get('SELECT * FROM trn_task WHERE id=? AND is_deleted=0', [taskId]);
  if (!task) throw new ApiError('训练任务不存在', 40453, 404);
  db.insert('trn_task_item', { task_id: taskId, problem_id: it.problem_id, knowledge_id: it.knowledge_id, required: 0, sort: 99 }, req.user);
  db.update('rec_item', it.id, { status: 'adopted', adopted_task_id: taskId }, req.user);
  audit.log(req.user, 'ADOPT', 'rec_item', it.id, { summary: `加入训练任务 ${task.code || taskId}` }, req);
  return ok(res, { id: it.id, status: 'adopted', taskId });
}));

router.post('/recgov/items/:id/replace', auth.authMiddleware, auth.requirePerm('rec:recommend'), wrap((req, res) => {
  const it = getRow('rec_item', req.params.id, 40447, '推荐明细不存在');
  if (['done', 'adopted'].includes(it.status)) throw new ApiError('已完成或已加入训练的题目不可换题', 40450);
  const exclude = new Set([...doneProblemSet(it.member_id), ...recentItemSet(it.member_id)]);
  const pool = candidateProblems(num(it.knowledge_id), num(it.difficulty, 3), exclude, 1);
  if (!pool.length) throw new ApiError('该知识点暂无可替换题目', 40451);
  const p = pool[0];
  const reason = `换题：仍为「${db.value('SELECT name FROM qb_knowledge WHERE id=?', [it.knowledge_id]) || '薄弱知识点'}」，难度 ${DIFF_LABEL[num(p.difficulty)] || p.difficulty}，替换原《${db.value('SELECT title FROM qb_problem WHERE id=?', [it.problem_id]) || ''}》`;
  db.update('rec_item', it.id, { problem_id: p.id, difficulty: String(p.difficulty), reason, status: 'unseen' }, req.user);
  return ok(res, { id: it.id, problem: { id: p.id, code: p.code, title: p.title, difficulty: p.difficulty }, reason });
}));

router.delete('/recgov/items/:id', auth.authMiddleware, auth.requirePerm('rec:recommend'), wrap((req, res) => {
  const it = getRow('rec_item', req.params.id, 40447, '推荐明细不存在');
  db.softDelete('rec_item', it.id, req.user);
  const left = num(db.value('SELECT COUNT(*) AS c FROM rec_item WHERE batch_id=? AND is_deleted=0', [it.batch_id]));
  db.update('rec_batch', it.batch_id, { item_count: left }, req.user);
  return ok(res, { id: it.id, left });
}));

router.get('/recgov/recommend/stats', auth.authMiddleware, auth.requirePerm('rec:read'), wrap((req, res) => {
  const ids = visibleMemberIds(req);
  const where = ids ? `AND i.member_id IN (${ids.length ? ids.join(',') : 0})` : '';
  const total = num(db.value(`SELECT COUNT(*) AS c FROM rec_item i WHERE i.is_deleted=0 ${where}`));
  const adopted = num(db.value(`SELECT COUNT(*) AS c FROM rec_item i WHERE i.is_deleted=0 AND i.status IN ('adopted','done') ${where}`));
  const skipped = num(db.value(`SELECT COUNT(*) AS c FROM rec_item i WHERE i.is_deleted=0 AND i.status='skipped' ${where}`));
  return ok(res, {
    total, adopted, skipped,
    adoptRate: total ? round1((adopted / total) * 100) : 0,
    skipRate: total ? round1((skipped / total) * 100) : 0,
    feedback: db.all(`SELECT feedback, COUNT(*) AS c FROM rec_item i WHERE i.is_deleted=0 AND i.feedback IS NOT NULL ${where} GROUP BY feedback`),
    byKnowledge: db.all(`SELECT knowledge_id, COUNT(*) AS c FROM rec_item i WHERE i.is_deleted=0 ${where} GROUP BY knowledge_id ORDER BY c DESC LIMIT 10`)
      .map((r) => ({ ...r, knowledgeName: db.value('SELECT name FROM qb_knowledge WHERE id=?', [r.knowledge_id]) })),
  });
}));

/* ------------------------------------------------------------ 学习路径 */

router.get('/recgov/paths', auth.authMiddleware, auth.requirePerm('rec:read'), wrap((req, res) => {
  const where = ['p.is_deleted=0'];
  const params = [];
  const visible = visibleMemberIds(req);
  if (visible) {
    if (!visible.length) return ok(res, { list: [], total: 0, page: 1, size: 20 });
    where.push(`p.member_id IN (${visible.map(() => '?').join(',')})`); params.push(...visible);
  }
  if (req.query.memberId) { where.push('p.member_id=?'); params.push(num(req.query.memberId)); }
  if (req.query.status) { where.push('p.status=?'); params.push(req.query.status); }
  if (req.query.stageKey) { where.push('p.stage_key=?'); params.push(req.query.stageKey); }
  const { page, size, offset } = pageArg(req.query);
  const total = num(db.value(`SELECT COUNT(*) AS c FROM rec_path p WHERE ${where.join(' AND ')}`, params));
  const list = db.all(`SELECT p.*, m.name AS member_name FROM rec_path p LEFT JOIN mem_member m ON m.id=p.member_id
      WHERE ${where.join(' AND ')} ORDER BY p.id DESC LIMIT ? OFFSET ?`, [...params, size, offset])
    .map((r) => ({ ...r, stages: num(db.value('SELECT COUNT(*) AS c FROM rec_path_stage WHERE path_id=? AND is_deleted=0', [r.id])),
      doneStages: num(db.value("SELECT COUNT(*) AS c FROM rec_path_stage WHERE path_id=? AND is_deleted=0 AND status='done'", [r.id])) }));
  return ok(res, { list, total, page, size });
}));

router.post('/recgov/paths', auth.authMiddleware, auth.requirePerm('rec:recommend'), wrap((req, res) => {
  required(req.body, ['name']);
  const memberId = req.body.member_id ? num(req.body.member_id) : callerMember(req);
  assertMemberVisible(req, memberId);
  const term = req.body.term_code || teachingTerm();
  const stages = Array.isArray(req.body.stages) ? req.body.stages : [];
  const code = nextCode('PATH', 'rec_path');
  let id;
  db.tx(() => {
    id = db.insert('rec_path', {
      code, member_id: memberId, term_code: term, name: req.body.name, stage_key: req.body.stage_key || 'beginner',
      goal: req.body.goal || null, start_date: req.body.start_date || today(), end_date: req.body.end_date || dayPlus(today(), 90),
      status: req.body.status || 'draft', progress: 0, mentor: req.body.mentor || req.user.name, remark: req.body.remark || null,
    }, req.user);
    stages.forEach((s, i) => {
      db.insert('rec_path_stage', {
        path_id: id, seq: i + 1, name: s.name || `阶段 ${i + 1}`, goal: s.goal || null,
        topics_json: jsonOf(s.topics, []), target_count: num(s.target_count, 0),
        milestone_date: s.milestone_date || dayPlus(req.body.start_date || today(), 30 * (i + 1)),
        status: i === 0 ? 'running' : 'pending', achievement: 0,
      }, req.user);
    });
  });
  audit.log(req.user, 'CREATE', 'rec_path', id, { summary: `新建学习路径 ${code}（${stages.length} 阶段）` }, req);
  return ok(res, { id, code, stageCount: stages.length });
}));

router.get('/recgov/paths/:id', auth.authMiddleware, auth.requirePerm('rec:read'), wrap((req, res) => {
  const p = getRow('rec_path', req.params.id, 40454, '学习路径不存在');
  assertMemberVisible(req, p.member_id);
  const stages = db.all('SELECT * FROM rec_path_stage WHERE path_id=? AND is_deleted=0 ORDER BY seq', [p.id])
    .map((s) => ({ ...s, topics: parseJson(s.topics_json, []) }));
  return ok(res, {
    path: p, stages, member: one(db.get('SELECT id,name,code,grade FROM mem_member WHERE id=?', [p.member_id])),
    progress: num(p.progress), currentStage: stages.find((s) => s.status === 'running') || null,
    note: '阶段达成度按完成题量 / 目标题量计算，教练可手动调整',
  });
}));

router.patch('/recgov/paths/:id', auth.authMiddleware, auth.requirePerm('rec:recommend'), wrap((req, res) => {
  const p = getRow('rec_path', req.params.id, 40454, '学习路径不存在');
  if (p.status === 'finished') throw new ApiError('已结束的路径不可修改', 40455);
  const payload = {};
  ['name', 'stage_key', 'goal', 'start_date', 'end_date', 'status', 'mentor', 'remark'].forEach((k) => { if (req.body[k] !== undefined) payload[k] = req.body[k]; });
  if (payload.status && !['draft', 'running', 'finished', 'paused'].includes(payload.status)) throw new ApiError('路径状态不合法', 40455);
  db.update('rec_path', p.id, payload, req.user);
  return ok(res, { id: p.id });
}));

router.delete('/recgov/paths/:id', auth.authMiddleware, auth.requirePerm('rec:recommend'), wrap((req, res) => {
  const p = getRow('rec_path', req.params.id, 40454, '学习路径不存在');
  db.tx(() => {
    db.all('SELECT id FROM rec_path_stage WHERE path_id=? AND is_deleted=0', [p.id]).forEach((s) => db.softDelete('rec_path_stage', s.id, req.user));
    db.softDelete('rec_path', p.id, req.user);
  });
  return ok(res, { id: p.id });
}));

router.post('/recgov/paths/:id/stages', auth.authMiddleware, auth.requirePerm('rec:recommend'), wrap((req, res) => {
  const p = getRow('rec_path', req.params.id, 40454, '学习路径不存在');
  required(req.body, ['name']);
  const seq = num(req.body.seq, num(db.value('SELECT COALESCE(MAX(seq),0)+1 AS s FROM rec_path_stage WHERE path_id=? AND is_deleted=0', [p.id])));
  if (db.get('SELECT id FROM rec_path_stage WHERE path_id=? AND seq=? AND is_deleted=0', [p.id, seq])) throw new ApiError('阶段序号已存在', 40457);
  const id = db.insert('rec_path_stage', {
    path_id: p.id, seq, name: req.body.name, goal: req.body.goal || null,
    topics_json: jsonOf(req.body.topics, []), target_count: num(req.body.target_count, 0),
    milestone_date: req.body.milestone_date || null, status: req.body.status || 'pending', achievement: 0, remark: req.body.remark || null,
  }, req.user);
  return ok(res, { id, seq });
}));

router.patch('/recgov/stages/:id', auth.authMiddleware, auth.requirePerm('rec:recommend'), wrap((req, res) => {
  const s = getRow('rec_path_stage', req.params.id, 40456, '阶段不存在');
  const payload = {};
  ['name', 'goal', 'target_count', 'done_count', 'milestone_date', 'status', 'remark'].forEach((k) => { if (req.body[k] !== undefined) payload[k] = req.body[k]; });
  if (req.body.topics !== undefined) payload.topics_json = jsonOf(req.body.topics, []);
  if (payload.status && !['pending', 'running', 'done', 'skipped'].includes(payload.status)) throw new ApiError('阶段状态不合法', 40455);
  if (payload.target_count !== undefined || payload.done_count !== undefined) {
    const target = num(payload.target_count !== undefined ? payload.target_count : s.target_count);
    const done = num(payload.done_count !== undefined ? payload.done_count : s.done_count);
    payload.achievement = target ? round1(Math.min(100, (done / target) * 100)) : 0;
  }
  db.update('rec_path_stage', s.id, payload, req.user);
  return ok(res, { id: s.id, achievement: payload.achievement });
}));

router.delete('/recgov/stages/:id', auth.authMiddleware, auth.requirePerm('rec:recommend'), wrap((req, res) => {
  const s = getRow('rec_path_stage', req.params.id, 40456, '阶段不存在');
  db.softDelete('rec_path_stage', s.id, req.user);
  return ok(res, { id: s.id });
}));

router.post('/recgov/stages/:id/complete', auth.authMiddleware, auth.requirePerm('rec:recommend'), wrap((req, res) => {
  const s = getRow('rec_path_stage', req.params.id, 40456, '阶段不存在');
  if (s.status === 'done') throw new ApiError('阶段已完成', 40455);
  const target = num(s.target_count);
  const done = num(s.done_count);
  const achieve = target ? round1(Math.min(100, (done / target) * 100)) : num(s.achievement);
  if (target && achieve < 80 && !req.body.force) throw new ApiError(`阶段达成度 ${achieve}%，未达 80% 不可标记完成`, 40458);
  db.update('rec_path_stage', s.id, { status: 'done', achievement: achieve }, req.user);
  const next = db.get("SELECT * FROM rec_path_stage WHERE path_id=? AND seq>? AND is_deleted=0 AND status='pending' ORDER BY seq LIMIT 1", [s.path_id, s.seq]);
  if (next) db.update('rec_path_stage', next.id, { status: 'running' }, req.user);
  return ok(res, { id: s.id, achievement: achieve, nextStage: next ? { id: next.id, name: next.name } : null });
}));

router.post('/recgov/paths/:id/advance', auth.authMiddleware, auth.requirePerm('rec:recommend'), wrap((req, res) => {
  const p = getRow('rec_path', req.params.id, 40454, '学习路径不存在');
  const stages = db.all('SELECT * FROM rec_path_stage WHERE path_id=? AND is_deleted=0 ORDER BY seq', [p.id]);
  if (!stages.length) throw new ApiError('该路径还没有阶段', 40456);
  const done = stages.filter((s) => s.status === 'done').length;
  const progress = round1((done / stages.length) * 100);
  const finished = done === stages.length;
  db.update('rec_path', p.id, { progress, status: finished ? 'finished' : (p.status === 'draft' ? 'running' : p.status) }, req.user);
  return ok(res, { id: p.id, progress, status: finished ? 'finished' : 'running', done, total: stages.length });
}));

/* ------------------------------------------------------------ 效果复盘 */

router.get('/recgov/reviews', auth.authMiddleware, auth.requirePerm('rec:read'), wrap((req, res) => {
  const where = ['r.is_deleted=0'];
  const params = [];
  const visible = visibleMemberIds(req);
  if (visible) {
    if (!visible.length) return ok(res, { list: [], total: 0, page: 1, size: 20 });
    where.push(`r.member_id IN (${visible.map(() => '?').join(',')})`); params.push(...visible);
  }
  if (req.query.memberId) { where.push('r.member_id=?'); params.push(num(req.query.memberId)); }
  if (req.query.conclusion) { where.push('r.conclusion=?'); params.push(req.query.conclusion); }
  const { page, size, offset } = pageArg(req.query);
  const total = num(db.value(`SELECT COUNT(*) AS c FROM rec_review r WHERE ${where.join(' AND ')}`, params));
  const list = db.all(`SELECT r.*, m.name AS member_name FROM rec_review r LEFT JOIN mem_member m ON m.id=r.member_id
      WHERE ${where.join(' AND ')} ORDER BY r.id DESC LIMIT ? OFFSET ?`, [...params, size, offset]);
  return ok(res, { list, total, page, size });
}));

router.post('/recgov/reviews', auth.authMiddleware, auth.requirePerm('rec:write'), wrap((req, res) => {
  const memberId = req.body.member_id ? num(req.body.member_id) : callerMember(req);
  assertMemberVisible(req, memberId);
  const start = req.body.period_start;
  const end = req.body.period_end;
  if (!start || !end || start > end) throw new ApiError('复盘周期不合法', 40460);
  const id = db.insert('rec_review', {
    member_id: memberId, path_id: req.body.path_id || null, period_start: start, period_end: end,
    done_count: num(req.body.done_count, 0),
    correct_rate_before: req.body.correct_rate_before === undefined ? null : num(req.body.correct_rate_before),
    correct_rate_after: req.body.correct_rate_after === undefined ? null : num(req.body.correct_rate_after),
    weak_improved: num(req.body.weak_improved, 0), weak_new: num(req.body.weak_new, 0),
    overall_before: req.body.overall_before === undefined ? null : num(req.body.overall_before),
    overall_after: req.body.overall_after === undefined ? null : num(req.body.overall_after),
    conclusion: req.body.conclusion || 'flat', summary: req.body.summary || null,
  }, req.user);
  return ok(res, { id });
}));

router.post('/recgov/reviews/generate', auth.authMiddleware, auth.requirePerm('rec:recommend'), wrap((req, res) => {
  const memberId = req.body.member_id ? num(req.body.member_id) : callerMember(req);
  assertMemberVisible(req, memberId);
  const end = req.body.period_end || today();
  const start = req.body.period_start || dayPlus(end, -30);
  if (start > end) throw new ApiError('复盘周期不合法', 40460);
  const doneCount = num(db.value(`SELECT COUNT(*) AS c FROM rec_item WHERE member_id=? AND is_deleted=0 AND status='done' AND done_at BETWEEN ? AND ?`, [memberId, start, `${end} 23:59:59`]));
  const profiles = db.all('SELECT * FROM rec_profile WHERE member_id=? AND is_deleted=0 ORDER BY version_no', [memberId]);
  if (!profiles.length && !doneCount) throw new ApiError('该队员暂无画像与训练数据，无法生成复盘', 40461);
  const ordered = [...profiles].sort((a, b) => num(a.version_no) - num(b.version_no));
  const after = ordered.length ? num(ordered[ordered.length - 1].overall) : 0;
  const before = ordered.length > 1 ? num(ordered[ordered.length - 2].overall) : after;
  const improved = num(db.value("SELECT COUNT(*) AS c FROM rec_weak WHERE member_id=? AND is_deleted=0 AND status='improved' AND last_hit_at BETWEEN ? AND ?", [memberId, start, end]));
  const fresh = num(db.value('SELECT COUNT(*) AS c FROM rec_weak WHERE member_id=? AND is_deleted=0 AND first_found_at BETWEEN ? AND ?', [memberId, start, end]));
  const rate = (v) => (v === null || v === undefined ? null : round1(v));
  const accBefore = db.value(`SELECT CASE WHEN SUM(s.submit_count)>0 THEN SUM(s.solved_count)*100.0/SUM(s.submit_count) END AS r FROM trn_score s WHERE s.member_id=?`, [memberId]);
  const conclusion = after - before > 2 ? 'improved' : after - before < -2 ? 'regressed' : 'flat';
  const summary = `周期内完成推荐题 ${doneCount} 道，综合掌握度 ${round1(before)} → ${round1(after)}（${conclusion === 'improved' ? '提升' : conclusion === 'regressed' ? '回落' : '基本持平'}），`
    + `改善薄弱点 ${improved} 个、新增 ${fresh} 个。`;
  const id = db.insert('rec_review', {
    member_id: memberId, path_id: req.body.path_id || null, period_start: start, period_end: end,
    done_count: doneCount, correct_rate_before: rate(accBefore), correct_rate_after: rate(accBefore),
    weak_improved: improved, weak_new: fresh, overall_before: round1(before), overall_after: round1(after),
    conclusion, summary,
  }, req.user);
  audit.log(req.user, 'GENERATE', 'rec_review', id, { summary: `生成复盘 ${start}~${end}` }, req);
  return ok(res, { id, periodStart: start, periodEnd: end, doneCount, overallBefore: round1(before), overallAfter: round1(after), conclusion, summary });
}));

router.get('/recgov/reviews/:id', auth.authMiddleware, auth.requirePerm('rec:read'), wrap((req, res) => {
  const r = getRow('rec_review', req.params.id, 40459, '复盘记录不存在');
  assertMemberVisible(req, r.member_id);
  return ok(res, { ...r, member: one(db.get('SELECT id,name,code FROM mem_member WHERE id=?', [r.member_id])),
    path: r.path_id ? one(db.get('SELECT id,code,name,progress FROM rec_path WHERE id=?', [r.path_id])) : null });
}));

/* ------------------------------------------------------------ 阶段测评 */

router.get('/recgov/exams', auth.authMiddleware, auth.requirePerm('rec:read'), wrap((req, res) => {
  const where = ['e.is_deleted=0'];
  const params = [];
  if (req.query.term_code) { where.push('e.term_code=?'); params.push(req.query.term_code); }
  if (req.query.status) { where.push('e.status=?'); params.push(req.query.status); }
  const { page, size, offset } = pageArg(req.query);
  const total = num(db.value(`SELECT COUNT(*) AS c FROM rec_exam e WHERE ${where.join(' AND ')}`, params));
  const list = db.all(`SELECT e.*, (SELECT COUNT(*) FROM rec_exam_member m WHERE m.exam_id=e.id AND m.is_deleted=0) AS member_count
      FROM rec_exam e WHERE ${where.join(' AND ')} ORDER BY e.id DESC LIMIT ? OFFSET ?`, [...params, size, offset]);
  return ok(res, { list, total, page, size });
}));

router.post('/recgov/exams', auth.authMiddleware, auth.requirePerm('rec:exam'), wrap((req, res) => {
  required(req.body, ['name']);
  const code = nextCode('EXAM', 'rec_exam');
  const id = db.insert('rec_exam', {
    code, name: req.body.name, exam_type: req.body.exam_type || 'stage', term_code: req.body.term_code || teachingTerm(),
    exam_date: req.body.exam_date || today(), knowledge_ids: Array.isArray(req.body.knowledge_ids) ? req.body.knowledge_ids.join(',') : (req.body.knowledge_ids || null),
    quota: num(req.body.quota, 0), status: 'planning', report_note: req.body.report_note || null,
  }, req.user);
  audit.log(req.user, 'CREATE', 'rec_exam', id, { summary: `新建阶段测评 ${code}` }, req);
  return ok(res, { id, code });
}));

router.get('/recgov/exams/:id', auth.authMiddleware, auth.requirePerm('rec:read'), wrap((req, res) => {
  const e = getRow('rec_exam', req.params.id, 40462, '测评不存在');
  const members = db.all(`SELECT em.*, m.name AS member_name FROM rec_exam_member em LEFT JOIN mem_member m ON m.id=em.member_id
      WHERE em.exam_id=? AND em.is_deleted=0 ORDER BY em.rank_no, em.score DESC`, [e.id]);
  return ok(res, { exam: e, members, stats: { avg: e.avg_score, passRate: e.pass_rate, count: members.length } });
}));

router.patch('/recgov/exams/:id', auth.authMiddleware, auth.requirePerm('rec:exam'), wrap((req, res) => {
  const e = getRow('rec_exam', req.params.id, 40462, '测评不存在');
  if (e.status === 'finished') throw new ApiError('已结束的测评不可修改', 40463);
  const payload = {};
  ['name', 'exam_type', 'exam_date', 'quota', 'status', 'report_note'].forEach((k) => { if (req.body[k] !== undefined) payload[k] = req.body[k]; });
  if (req.body.knowledge_ids !== undefined) payload.knowledge_ids = Array.isArray(req.body.knowledge_ids) ? req.body.knowledge_ids.join(',') : req.body.knowledge_ids;
  db.update('rec_exam', e.id, payload, req.user);
  return ok(res, { id: e.id });
}));

router.post('/recgov/exams/:id/members', auth.authMiddleware, auth.requirePerm('rec:exam'), wrap((req, res) => {
  const e = getRow('rec_exam', req.params.id, 40462, '测评不存在');
  if (e.status === 'finished') throw new ApiError('已结束的测评不可录入成绩', 40463);
  const rows = Array.isArray(req.body.members) ? req.body.members : [];
  if (!rows.length && req.body.member_id) rows.push({ member_id: req.body.member_id, score: req.body.score, solved: req.body.solved, total: req.body.total });
  if (!rows.length) throw new ApiError('缺少测评参与人', 40464);
  const out = [];
  db.tx(() => {
    for (const r of rows) {
      const memberId = num(r.member_id);
      if (!memberId) throw new ApiError('参与人不能为空', 40464);
      if (db.get('SELECT id FROM rec_exam_member WHERE exam_id=? AND member_id=? AND is_deleted=0', [e.id, memberId])) throw new ApiError('该队员已在测评名单中', 40465);
      const score = num(r.score);
      if (score < 0 || score > 1000) throw new ApiError('成绩超出范围', 40466);
      const total = num(r.total, 0);
      const solved = num(r.solved, 0);
      const pass = r.pass === undefined ? (score >= 60 ? 1 : 0) : (r.pass ? 1 : 0);
      const achievement = total ? round1((solved / total) * 100) : round1(Math.min(100, score));
      out.push(db.insert('rec_exam_member', {
        exam_id: e.id, member_id: memberId, score, solved, total, pass, achievement, comment: r.comment || null,
      }, req.user));
    }
  });
  return ok(res, { examId: e.id, added: out.length });
}));

router.post('/recgov/exams/:id/finish', auth.authMiddleware, auth.requirePerm('rec:exam'), wrap((req, res) => {
  const e = getRow('rec_exam', req.params.id, 40462, '测评不存在');
  if (e.status === 'finished') throw new ApiError('测评已结束', 40463);
  const list = db.all('SELECT * FROM rec_exam_member WHERE exam_id=? AND is_deleted=0', [e.id]);
  if (!list.length) throw new ApiError('测评没有参与成绩，不可结束', 40464);
  const avg = round1(list.reduce((a, x) => a + num(x.score), 0) / list.length);
  const passRate = round1((list.filter((x) => num(x.pass)).length / list.length) * 100);
  const sorted = [...list].sort((a, b) => num(b.score) - num(a.score));
  db.tx(() => {
    sorted.forEach((x, i) => db.update('rec_exam_member', x.id, { rank_no: i + 1 }, req.user));
    db.update('rec_exam', e.id, { status: 'finished', avg_score: avg, pass_rate: passRate }, req.user);
  });
  audit.log(req.user, 'FINISH', 'rec_exam', e.id, { summary: `结束测评 ${e.code}，均分 ${avg}` }, req);
  return ok(res, { id: e.id, avg, passRate, count: list.length });
}));

router.get('/recgov/exams/:id/report', auth.authMiddleware, auth.requirePerm('rec:read'), wrap((req, res) => {
  const e = getRow('rec_exam', req.params.id, 40462, '测评不存在');
  if (e.status !== 'finished') throw new ApiError('测评未结束，暂不可出报告', 40467);
  const members = db.all(`SELECT em.*, m.name AS member_name FROM rec_exam_member em LEFT JOIN mem_member m ON m.id=em.member_id
      WHERE em.exam_id=? AND em.is_deleted=0 ORDER BY em.rank_no`, [e.id]);
  const byAchieve = { excellent: 0, pass: 0, fail: 0 };
  members.forEach((m) => { if (num(m.achievement) >= 80) byAchieve.excellent += 1; else if (num(m.pass)) byAchieve.pass += 1; else byAchieve.fail += 1; });
  return ok(res, { exam: e, members, byAchieve, note: '达成度 = 通过题数 / 总题数；通过线默认 60 分，可由教练录入时覆盖' });
}));

router.delete('/recgov/exams/:id', auth.authMiddleware, auth.requirePerm('rec:exam'), wrap((req, res) => {
  const e = getRow('rec_exam', req.params.id, 40462, '测评不存在');
  db.softDelete('rec_exam', e.id, req.user);
  return ok(res, { id: e.id });
}));

/* ------------------------------------------------------------ 统计与导出 */

router.get('/recgov/stats', auth.authMiddleware, auth.requirePerm('rec:read'), wrap((req, res) => {
  const term = req.query.term_code || teachingTerm();
  const ids = visibleMemberIds(req);
  const where = ids ? `AND member_id IN (${ids.length ? ids.join(',') : 0})` : '';
  const totalItems = num(db.value(`SELECT COUNT(*) AS c FROM rec_item WHERE is_deleted=0 ${where}`));
  const adopted = num(db.value(`SELECT COUNT(*) AS c FROM rec_item WHERE is_deleted=0 AND status IN ('adopted','done') ${where}`));
  return ok(res, {
    term,
    profiles: num(db.value(`SELECT COUNT(DISTINCT member_id) AS c FROM rec_profile WHERE is_deleted=0 AND term_code='${term}' ${where}`)),
    avgOverall: round1(num(db.value(`SELECT AVG(overall) AS c FROM rec_profile WHERE is_deleted=0 AND term_code='${term}' ${where}`))),
    weakOpen: num(db.value(`SELECT COUNT(*) AS c FROM rec_weak WHERE is_deleted=0 AND status IN ('open','tracking') ${where}`)),
    weakImproved: num(db.value(`SELECT COUNT(*) AS c FROM rec_weak WHERE is_deleted=0 AND status='improved' ${where}`)),
    batches: num(db.value(`SELECT COUNT(*) AS c FROM rec_batch WHERE is_deleted=0 ${where}`)),
    published: num(db.value(`SELECT COUNT(*) AS c FROM rec_batch WHERE is_deleted=0 AND status='published' ${where}`)),
    items: totalItems, adopted, adoptRate: totalItems ? round1((adopted / totalItems) * 100) : 0,
    pathsRunning: num(db.value(`SELECT COUNT(*) AS c FROM rec_path WHERE is_deleted=0 AND status='running' ${where}`)),
    reviews: num(db.value(`SELECT COUNT(*) AS c FROM rec_review WHERE is_deleted=0 ${where}`)),
    examsFinished: num(db.value("SELECT COUNT(*) AS c FROM rec_exam WHERE is_deleted=0 AND status='finished'")),
  });
}));

router.get('/recgov/export/:kind', auth.authMiddleware, auth.requirePerm('rec:export'), wrap((req, res) => {
  const kind = req.params.kind;
  const ids = visibleMemberIds(req);
  const where = ids ? `AND member_id IN (${ids.length ? ids.join(',') : 0})` : '';
  if (kind === 'weaks') {
    const rows = db.all(`SELECT w.*, m.name AS member_name FROM rec_weak w LEFT JOIN mem_member m ON m.id=w.member_id
        WHERE w.is_deleted=0 ${where.replace(/member_id/, 'w.member_id')} ORDER BY w.id DESC`);
    return csv(res, 'rec-weaks.csv', [
      { key: 'member_name', label: '队员' }, { key: 'knowledge_name', label: '知识点' },
      { key: 'weak_type', label: '类型' }, { key: 'level', label: '等级' },
      { key: 'mastery', label: '掌握度' }, { key: 'status', label: '状态' }, { key: 'hit_count', label: '命中次数' },
    ], rows);
  }
  if (kind === 'items') {
    const rows = db.all(`SELECT i.*, m.name AS member_name, p.code AS problem_code, p.title AS problem_title, k.name AS knowledge_name
        FROM rec_item i LEFT JOIN mem_member m ON m.id=i.member_id LEFT JOIN qb_problem p ON p.id=i.problem_id
        LEFT JOIN qb_knowledge k ON k.id=i.knowledge_id WHERE i.is_deleted=0 ${where.replace(/member_id/, 'i.member_id')} ORDER BY i.id DESC`);
    return csv(res, 'rec-items.csv', [
      { key: 'member_name', label: '队员' }, { key: 'problem_code', label: '题号' }, { key: 'problem_title', label: '题目' },
      { key: 'knowledge_name', label: '知识点' }, { key: 'difficulty', label: '难度' },
      { key: 'status', label: '状态' }, { key: 'feedback', label: '反馈' }, { key: 'reason', label: '推荐理由' },
    ], rows);
  }
  if (kind === 'reviews') {
    const rows = db.all(`SELECT r.*, m.name AS member_name FROM rec_review r LEFT JOIN mem_member m ON m.id=r.member_id
        WHERE r.is_deleted=0 ${where.replace(/member_id/, 'r.member_id')} ORDER BY r.id DESC`);
    return csv(res, 'rec-reviews.csv', [
      { key: 'member_name', label: '队员' }, { key: 'period_start', label: '开始' }, { key: 'period_end', label: '结束' },
      { key: 'done_count', label: '完成题量' }, { key: 'overall_before', label: '前掌握度' },
      { key: 'overall_after', label: '后掌握度' }, { key: 'conclusion', label: '结论' },
    ], rows);
  }
  if (kind === 'exams') {
    const rows = db.all(`SELECT em.*, e.name AS exam_name, e.exam_date, m.name AS member_name FROM rec_exam_member em
        JOIN rec_exam e ON e.id=em.exam_id LEFT JOIN mem_member m ON m.id=em.member_id
        WHERE em.is_deleted=0 AND e.is_deleted=0 ORDER BY e.id DESC, em.rank_no`);
    return csv(res, 'rec-exams.csv', [
      { key: 'exam_name', label: '测评' }, { key: 'exam_date', label: '日期' }, { key: 'member_name', label: '队员' },
      { key: 'score', label: '得分' }, { key: 'achievement', label: '达成度' }, { key: 'pass', label: '是否通过' }, { key: 'rank_no', label: '排名' },
    ], rows);
  }
  throw new ApiError('不支持的导出类型', 40468);
}));

module.exports = router;
