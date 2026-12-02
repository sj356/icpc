/**
 * 模块 10 性格与协作偏好管理（主题讨论 10「10、MBTI管理」44 条回复 → v1.9）。
 *
 * 老师原表三项全部保留并改名，按讨论区收敛为 8 项能力 + 1 个只读边界视图：
 *  1) 在线测评与自动解读（FR-MBTI-001）：内置简化量表、在线作答、进度暂存、自动判分判型、
 *     标准化解读、重测历史对比（3/5/13/15/18/22/25/28/33/41/44 楼）
 *  2) 个人性格档案与版本（FR-MBTI-002）：类型、特质、优劣势、成长建议、标签分类、
 *     一人一档、版本留痕与回滚（4/7/13/15/22/25/29/35/41/44 楼）
 *  3) 团队性格匹配参考（FR-MBTI-003，改名）：互补度、两两配对、团队画像、协作建议，
 *     仅作组队参考（5/8/10/13/26/27/34/38/41/44 楼）
 *  4) 测评权限与频次：重测冷却、教练开放窗口、批量组织、防刷（2/13/18/25/38 楼）
 *  5) 隐私与可见性：知情同意、自愿可跳过、本人可见详情、队长/教练默认只看类型结论
 *     （2/3/11/17/23/26/38 楼）
 *  6) 报告导出：单次报告与统计导出（4/15/33 楼）
 *  7) 测评通知与统计：催办、完成率、类型分布（5/30/33 楼）
 *  8) 协作反馈闭环：组队后互评，验证互补建议是否有效，为权重提供依据（23/38 楼）
 *
 * 明确暂缓（见 /mbtigov/defer）：AI 自动匹配与自动互补算法、AI 情绪预测、性格与成绩相关性分析、
 * 性格课程与心理辅导、大五人格等其他量表、跨队伍性格对比、职业发展方向建议、全员强制测评。
 *
 * 边界：队伍、队员、训练、集训一律只读引用 team_* / mem_* / trn_* / camp_*，不建第二套账；
 * 所有结果均为参考性质，不进入考核、不作奖惩、不与参赛资格硬挂钩（11/17/23 楼）。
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
const jsonCol = (v, def) => {
  if (v === null || v === undefined || v === '') return JSON.stringify(def);
  if (typeof v === 'string') return v;
  return JSON.stringify(v);
};
const parseJson = (v, def) => {
  if (!v) return def;
  if (typeof v === 'object') return v;
  try { return JSON.parse(v); } catch (e) { return def; }
};
/* 学期口径沿用 teamgov / xcpcgov：优先训练域在跑学期，避免年度与学期两套口径错位 */
const teachingTerm = () => {
  const r = db.get("SELECT term_code FROM trn_plan WHERE is_deleted=0 AND status='running' AND term_code IS NOT NULL ORDER BY id DESC LIMIT 1");
  return (r && r.term_code) || currentTerm();
};
const pageArg = (q) => {
  const page = Math.max(1, num(q.page, 1));
  const size = Math.min(200, Math.max(1, num(q.size, 20)));
  return { page, size, offset: (page - 1) * size };
};
/* 按 id 取未删除记录，取不到抛 404 */
const must = (table, id) => one(db.get(`SELECT * FROM ${table} WHERE id=? AND is_deleted=0`, [num(id)]));
const modelOf = (id) => must('mb_model', id);
const testOf = (id) => must('mb_test', id);
const cols = (arr) => arr.map((k) => ({ key: k, label: k }));

const DIMS = [
  { key: 'EI', left: 'E', right: 'I', leftLabel: '外向', rightLabel: '内向' },
  { key: 'SN', left: 'S', right: 'N', leftLabel: '实感', rightLabel: '直觉' },
  { key: 'TF', left: 'T', right: 'F', leftLabel: '思考', rightLabel: '情感' },
  { key: 'JP', left: 'J', right: 'P', leftLabel: '判断', rightLabel: '知觉' },
];
const TYPE_TRAITS = {
  INTJ: ['战略思维', '独立自主', '长期规划', '对低效不耐烦'],
  INTP: ['逻辑拆解', '好奇求真', '抽象建模', '收尾偏弱'],
  ENTJ: ['目标驱动', '推进力强', '组织统筹', '容易压节奏'],
  ENTP: ['点子多', '快速试错', '辩论式思考', '细节耐心不足'],
  INFJ: ['洞察他人', '价值驱动', '写作表达', '易过度自省'],
  INFP: ['共情细腻', '创意表达', '价值坚守', '决策偏慢'],
  ENFJ: ['凝聚团队', '表达感染', '善于协调', '易承担过多'],
  ENFP: ['热情外放', '联想丰富', '破冰能力强', '执行延续性弱'],
  ISTJ: ['稳健可靠', '流程严谨', '细节扎实', '变化适应偏慢'],
  ISFJ: ['踏实支持', '记忆细节', '照顾队友', '不擅拒绝'],
  ESTJ: ['执行果断', '规则清晰', '资源调度', '沟通偏直接'],
  ESFJ: ['关系维护', '氛围营造', '后勤周到', '易受情绪影响'],
  ISTP: ['动手调试', '冷静排障', '工具熟练', '沟通偏少'],
  ISFP: ['观察细腻', '审美感知', '灵活配合', '目标感偏弱'],
  ESTP: ['现场应变', '快速上手', '抗压敢冲', '计划性不足'],
  ESFP: ['活跃气氛', '临场表达', '带动节奏', '长期专注偏弱'],
};
const typeTraits = (t) => TYPE_TRAITS[t] || ['待补充特质'];
const typeSummary = (t) => {
  const [e, s, f, j] = [t[0], t[1], t[2], t[3]];
  const parts = [
    e === 'E' ? '能量偏外向，倾向在讨论与协作中推进' : '能量偏内向，倾向先独立思考再输出',
    s === 'S' ? '信息偏好具体事实与既有经验' : '信息偏好模式联想与可能性',
    f === 'T' ? '决策偏逻辑与一致性' : '决策偏价值与团队感受',
    j === 'J' ? '节奏偏计划与收敛' : '节奏偏开放与延展',
  ];
  return `${t}：${parts.join('；')}。该结果仅作组队与协作参考，不作为能力评价依据。`;
};

/* 当前登录人是否为本人档案 */
const isSelf = (req, memberId) => !!req.user.memberId && Number(req.user.memberId) === Number(memberId);
const canSeeDetail = (req) => auth.roleCan(req.user.role, 'mb:profile');
/* 详情裁剪：非本人且无 mb:profile 权限时，只给类型结论（11/23 楼） */
const maskProfile = (req, row) => {
  if (!row) return row;
  if (isSelf(req, row.member_id) || canSeeDetail(req)) return row;
  return {
    id: row.id, member_id: row.member_id, type_code: row.type_code, version: row.version,
    updated_at: row.updated_at, masked: 1,
    traits: null, strengths: null, weaknesses: null, growth_tips: null, tags_json: '[]',
  };
};

/* 规则读取：按学期取，没有就建默认 */
function ruleOf(term) {
  const t = term || teachingTerm();
  let r = db.get('SELECT * FROM mb_rule WHERE term_code=? AND is_deleted=0', [t]);
  if (!r) {
    const id = db.insert('mb_rule', { term_code: t, note: '系统默认：半年可重测、仅本人可见、允许跳过' }, 'system');
    r = db.get('SELECT * FROM mb_rule WHERE id=?', [id]);
  }
  return r;
}

/* 判型：逐维比较，平局取左侧字母 */
function judge(dimScore) {
  let type = '';
  const strength = {};
  DIMS.forEach((d) => {
    const l = num(dimScore[d.left], 0);
    const r = num(dimScore[d.right], 0);
    const total = l + r;
    const pick = l >= r ? d.left : d.right;
    type += pick;
    strength[d.key] = total ? Number((Math.abs(l - r) / total).toFixed(3)) : 0;
  });
  return { type, strength };
}

/* 重建个人档案（提交测评后自动调用，也可手动 rebuild） */
function rebuildProfile(testId, resultId, actor, action) {
  const r = db.get('SELECT * FROM mb_result WHERE id=?', [resultId]);
  const traits = typeTraits(r.type_code);
  const profile = db.get('SELECT * FROM mb_profile WHERE member_id=? AND is_deleted=0', [r.member_id]);
  const payload = {
    current_result_id: resultId,
    type_code: r.type_code,
    traits: traits.slice(0, 3).join('、'),
    strengths: traits.slice(0, 3).join('、'),
    weaknesses: traits.slice(3).join('、') || '暂无明显短板记录',
    growth_tips: `围绕 ${r.type_code} 的偏好安排分工：优先承担${traits[0]}相关任务，协作时提前约定沟通节奏。`,
    tags_json: JSON.stringify(traits),
    updated_note: '由测评结果自动更新',
  };
  let pid;
  let version;
  if (!profile) {
    pid = db.insert('mb_profile', { member_id: r.member_id, version: 1, visibility: 'self', ...payload }, actor);
    version = 1;
  } else {
    pid = profile.id;
    version = Number(profile.version || 1) + 1;
    db.update('mb_profile', pid, { ...payload, version }, actor);
  }
  const snap = db.get('SELECT * FROM mb_profile WHERE id=?', [pid]);
  db.insert('mb_profile_log', {
    profile_id: pid, member_id: r.member_id, version, action: action || 'rebuild',
    snapshot_json: JSON.stringify(snap), reason: `测评 #${testId}`, created_by: actor,
  }, actor);
  return pid;
}

/* ------------------------------------------------------------ 元信息 / 边界 */

router.get('/mbtigov/overview', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  const term = teachingTerm();
  const rule = ruleOf(term);
  const cnt = (sql, p = []) => Number(db.value(sql, p) || 0);
  const mine = req.user.memberId || -1;
  return ok(res, {
    term,
    rule,
    stats: {
      models: cnt('SELECT COUNT(*) FROM mb_model WHERE is_deleted=0'),
      questions: cnt('SELECT COUNT(*) FROM mb_question WHERE is_deleted=0'),
      tests: cnt('SELECT COUNT(*) FROM mb_test WHERE is_deleted=0'),
      scored: cnt("SELECT COUNT(*) FROM mb_test WHERE is_deleted=0 AND status='scored'"),
      profiles: cnt('SELECT COUNT(*) FROM mb_profile WHERE is_deleted=0'),
      teams: cnt('SELECT COUNT(*) FROM mb_teamp WHERE is_deleted=0'),
      feedbacks: cnt('SELECT COUNT(*) FROM mb_feedback WHERE is_deleted=0'),
      notices: cnt('SELECT COUNT(*) FROM mb_notice WHERE is_deleted=0'),
    },
    mine: {
      memberId: req.user.memberId || null,
      profile: maskProfile(req, db.get('SELECT * FROM mb_profile WHERE member_id=? AND is_deleted=0', [mine])),
      current: db.get('SELECT * FROM mb_result WHERE member_id=? AND is_current=1 AND is_deleted=0 ORDER BY id DESC LIMIT 1', [mine]) || null,
      lastTest: db.get('SELECT id, status, started_at, submitted_at FROM mb_test WHERE member_id=? AND is_deleted=0 ORDER BY id DESC LIMIT 1', [mine]) || null,
    },
    todo: {
      draft: cnt("SELECT COUNT(*) FROM mb_test WHERE is_deleted=0 AND status='draft'"),
      pendingNotice: cnt("SELECT COUNT(*) FROM mb_notice WHERE is_deleted=0 AND status='pending'"),
      untyped: cnt('SELECT COUNT(*) FROM mem_member m WHERE m.is_deleted=0 AND m.member_status IN (\'active\',\'probation\') AND NOT EXISTS (SELECT 1 FROM mb_profile p WHERE p.member_id=m.id AND p.is_deleted=0)'),
      riskTeams: cnt("SELECT COUNT(*) FROM mb_teamp WHERE is_deleted=0 AND risk_json<>'[]'"),
    },
  });
}));

/** 只读边界：性格域只做测评、档案、协作参考，不重建队伍与训练 */
router.get('/mbtigov/boundary', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  const v = (sql, p = []) => Number(db.value(sql, p) || 0);
  return ok(res, {
    principle: '性格与协作偏好是组队管理的补充输入：能力定人选、性格定搭配。队伍、队员、训练、集训数据一律引用既有域，不建副本；测评结果不进入考核、不作奖惩、不与参赛资格硬挂钩。',
    references: [
      { domain: '队伍与队员（主题 8）', source: 'team_team / team_member', count: v('SELECT COUNT(*) FROM team_team WHERE is_deleted=0'), usage: 'mb_teamp.team_id / mb_pair.member_a,b 只存引用；队伍构成、队长、能力评估不复制' },
      { domain: '会员档案（主题 1）', source: 'mem_member', count: v('SELECT COUNT(*) FROM mem_member WHERE is_deleted=0'), usage: '档案按 member_id 绑定，姓名与部门从会员域读取' },
      { domain: '训练与集训（主题 3/4/7）', source: 'trn_plan / camp_camp', count: v('SELECT COUNT(*) FROM trn_plan WHERE is_deleted=0'), usage: '测评完成情况可选与训练名单对齐，训练成绩不参与判型' },
    ],
    notRebuilt: ['队伍档案与组队审批', '队员能力评估与排名', '训练计划与打卡', '集训考勤与营期治理', '参赛资格评定'],
  });
}));

router.get('/mbtigov/defer', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => ok(res, [
  { key: 'ai_match', title: 'AI 自动匹配与自动互补算法', reason: '一期只做规则化互补度与建议，避免把性格工具做成决策系统（13/34/38 楼）' },
  { key: 'emotion', title: 'AI 情绪预测', reason: '数据与伦理成本高，且与竞赛训练无直接关系（16 楼）' },
  { key: 'score_corr', title: '性格与成绩相关性分析', reason: '需要长期样本，且易误读为因果（23 楼）' },
  { key: 'course', title: '性格课程与心理辅导', reason: '超出协会系统边界，应由学校心理中心承接（5 楼）' },
  { key: 'bigfive', title: '大五人格等其他量表', reason: '一期只做一套量表，避免功能发散（11/23/32 楼）' },
  { key: 'cross_team', title: '跨队伍性格对比', reason: '对比会增加标签化风险，暂不做（27 楼）' },
  { key: 'career', title: '职业发展方向建议', reason: '与竞赛训练弱相关，列为二期（2 楼）' },
  { key: 'mandatory', title: '全员强制测评', reason: '必须自愿、可跳过（11 楼）' },
])));

/* ------------------------------------------------------------ 量表与题库 */

router.get('/mbtigov/models', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  const p = pageArg(req.query);
  const rows = db.all('SELECT * FROM mb_model WHERE is_deleted=0 ORDER BY id DESC LIMIT ? OFFSET ?', [p.size, p.offset]);
  const total = Number(db.value('SELECT COUNT(*) FROM mb_model WHERE is_deleted=0') || 0);
  return ok(res, { list: rows.map((r) => ({ ...r, dimension: parseJson(r.dimension_json, {}) })), total, page: p.page, size: p.size });
}));

router.get('/mbtigov/models/:id', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  const m = modelOf(req.params.id);
  const qs = db.all('SELECT * FROM mb_question WHERE model_id=? AND is_deleted=0 ORDER BY seq, id', [m.id]);
  return ok(res, { ...m, dimension: parseJson(m.dimension_json, {}), questions: qs.map((q) => ({ ...q, options: parseJson(q.options_json, []) })) });
}));

router.post('/mbtigov/models', auth.authMiddleware, auth.requirePerm('mb:write'), wrap((req, res) => {
  required(req.body, ['name']);
  const code = req.body.code || db.nextCode('mb_model', 'code', 'MBTI-');
  if (db.get('SELECT id FROM mb_model WHERE code=? AND is_deleted=0', [code])) throw new ApiError('量表编码已存在', 40393, 400);
  const dim = req.body.dimension || Object.fromEntries(DIMS.map((d) => [d.key, [d.leftLabel, d.rightLabel]]));
  const id = db.insert('mb_model', {
    code, name: req.body.name, version: req.body.version || 'v1', source_note: req.body.source_note || '',
    dimension_json: jsonCol(dim, {}), est_minutes: num(req.body.est_minutes, 15),
    status: req.body.status || 'draft', note: req.body.note || '',
  }, req.user.username);
  audit.log(req.user, 'CREATE', 'mb_model', id, { code, name: req.body.name }, req);
  return ok(res, { id }, 201);
}));

router.patch('/mbtigov/models/:id', auth.authMiddleware, auth.requirePerm('mb:write'), wrap((req, res) => {
  const m = modelOf(req.params.id);
  if (m.status === 'published' && req.body.status === 'draft') throw new ApiError('已发布量表不能退回草稿', 40394, 400);
  const data = {};
  ['name', 'version', 'source_note', 'est_minutes', 'status', 'note'].forEach((k) => { if (k in req.body) data[k] = req.body[k]; });
  if (req.body.dimension) data.dimension_json = jsonCol(req.body.dimension, {});
  db.update('mb_model', m.id, data, req.user.username);
  audit.log(req.user, 'UPDATE', 'mb_model', m.id, { after: data }, req);
  return ok(res, { id: m.id });
}));

router.post('/mbtigov/models/:id/publish', auth.authMiddleware, auth.requirePerm('mb:write'), wrap((req, res) => {
  const m = modelOf(req.params.id);
  const qn = Number(db.value('SELECT COUNT(*) FROM mb_question WHERE model_id=? AND is_deleted=0 AND status=\'active\'', [m.id]) || 0);
  if (qn < 8) throw new ApiError('题库不足 8 题，不能发布', 40395, 400);
  db.update('mb_model', m.id, { status: 'published', question_count: qn }, req.user.username);
  audit.log(req.user, 'PUBLISH', 'mb_model', m.id, { question_count: qn }, req);
  return ok(res, { id: m.id, question_count: qn });
}));

router.delete('/mbtigov/models/:id', auth.authMiddleware, auth.requirePerm('mb:write'), wrap((req, res) => {
  const m = modelOf(req.params.id);
  const used = Number(db.value('SELECT COUNT(*) FROM mb_test WHERE model_id=? AND is_deleted=0', [m.id]) || 0);
  if (used) throw new ApiError('该量表已有测评记录，不能删除，可归档', 40396, 400);
  db.softDelete('mb_model', m.id, req.user.username);
  return ok(res, { id: m.id });
}));

router.get('/mbtigov/models/:id/questions', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  const m = modelOf(req.params.id);
  const rows = db.all('SELECT * FROM mb_question WHERE model_id=? AND is_deleted=0 ORDER BY seq, id', [m.id]);
  return ok(res, rows.map((q) => ({ ...q, options: parseJson(q.options_json, []) })));
}));

router.post('/mbtigov/models/:id/questions', auth.authMiddleware, auth.requirePerm('mb:write'), wrap((req, res) => {
  const m = modelOf(req.params.id);
  required(req.body, ['dimension', 'stem']);
  if (!DIMS.some((d) => d.key === req.body.dimension)) throw new ApiError('维度必须是 EI/SN/TF/JP', 40397, 400);
  const options = Array.isArray(req.body.options) && req.body.options.length
    ? req.body.options
    : [{ key: 'A', label: '更符合', score: 1 }, { key: 'B', label: '更不符合', score: 0 }];
  const seq = req.body.seq != null ? num(req.body.seq) : Number(db.value('SELECT COALESCE(MAX(seq),0)+1 FROM mb_question WHERE model_id=?', [m.id]) || 1);
  const id = db.insert('mb_question', {
    model_id: m.id, seq, dimension: req.body.dimension, stem: req.body.stem,
    options_json: jsonCol(options, []), reverse: num(req.body.reverse, 0), status: req.body.status || 'active',
  }, req.user.username);
  const n = Number(db.value('SELECT COUNT(*) FROM mb_question WHERE model_id=? AND is_deleted=0', [m.id]) || 0);
  db.update('mb_model', m.id, { question_count: n }, req.user.username);
  return ok(res, { id, question_count: n }, 201);
}));

router.patch('/mbtigov/questions/:id', auth.authMiddleware, auth.requirePerm('mb:write'), wrap((req, res) => {
  const q = must('mb_question', req.params.id);
  if (req.body.dimension && !DIMS.some((d) => d.key === req.body.dimension)) throw new ApiError('维度必须是 EI/SN/TF/JP', 40397, 400);
  const data = {};
  ['dimension', 'stem', 'seq', 'reverse', 'status'].forEach((k) => { if (k in req.body) data[k] = req.body[k]; });
  if (req.body.options) data.options_json = jsonCol(req.body.options, []);
  db.update('mb_question', q.id, data, req.user.username);
  return ok(res, { id: q.id });
}));

router.delete('/mbtigov/questions/:id', auth.authMiddleware, auth.requirePerm('mb:write'), wrap((req, res) => {
  const q = must('mb_question', req.params.id);
  db.softDelete('mb_question', q.id, req.user.username);
  return ok(res, { id: q.id });
}));

/* ------------------------------------------------------------ 知情同意与可见性 */

router.get('/mbtigov/consents', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  const mine = req.user.memberId || -1;
  const onlyMine = !canSeeDetail(req) && !auth.roleCan(req.user.role, 'mb:assess');
  const rows = db.all(
    `SELECT c.*, m.name AS member_name FROM mb_consent c LEFT JOIN mem_member m ON m.id=c.member_id
     WHERE c.is_deleted=0 ${onlyMine ? 'AND c.member_id=?' : ''} ORDER BY c.id DESC LIMIT 200`,
    onlyMine ? [mine] : [],
  );
  return ok(res, rows);
}));

router.post('/mbtigov/consents', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  const memberId = num(req.body.member_id, req.user.memberId || 0);
  if (!memberId) throw new ApiError('缺少会员', 40398, 400);
  if (!isSelf(req, memberId) && !auth.roleCan(req.user.role, 'mb:assess')) throw new ApiError('只能本人签署知情同意', 40399, 403);
  const modelId = req.body.model_id ? num(req.body.model_id) : null;
  if (modelId) modelOf(modelId);
  const exists = db.get('SELECT * FROM mb_consent WHERE member_id=? AND IFNULL(model_id,0)=? AND is_deleted=0', [memberId, modelId || 0]);
  const data = {
    member_id: memberId, model_id: modelId,
    agreed: num(req.body.agreed, 1) ? 1 : 0,
    agreed_at: num(req.body.agreed, 1) ? now() : null,
    visibility: req.body.visibility || 'self',
    allow_team_view: req.body.allow_team_view ? 1 : 0,
    skip_reason: req.body.skip_reason || null,
    valid_until: req.body.valid_until || dayPlus(today(), 365),
    note: req.body.note || null,
  };
  const id = exists
    ? (db.update('mb_consent', exists.id, data, req.user.username), exists.id)
    : db.insert('mb_consent', data, req.user.username);
  audit.log(req.user, 'CONSENT', 'mb_consent', id, { memberId, agreed: data.agreed }, req);
  return ok(res, { id }, exists ? 200 : 201);
}));

router.patch('/mbtigov/consents/:id', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  const c = must('mb_consent', req.params.id);
  if (!isSelf(req, c.member_id) && !auth.roleCan(req.user.role, 'mb:assess')) throw new ApiError('只能修改本人隐私设置', 40400, 403);
  const data = {};
  ['visibility', 'allow_team_view', 'skip_reason', 'valid_until', 'note'].forEach((k) => { if (k in req.body) data[k] = req.body[k]; });
  if (req.body.agreed != null) {
    data.agreed = req.body.agreed ? 1 : 0;
    data.agreed_at = req.body.agreed ? now() : null;
  }
  db.update('mb_consent', c.id, data, req.user.username);
  return ok(res, { id: c.id });
}));

/* ------------------------------------------------------------ 测评记录 */

router.get('/mbtigov/tests', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  const p = pageArg(req.query);
  const where = ['t.is_deleted=0'];
  const params = [];
  if (!canSeeDetail(req)) { where.push('t.member_id=?'); params.push(req.user.memberId || -1); }
  else if (req.query.member_id) { where.push('t.member_id=?'); params.push(num(req.query.member_id)); }
  if (req.query.status) { where.push('t.status=?'); params.push(req.query.status); }
  const w = where.join(' AND ');
  const total = Number(db.value(`SELECT COUNT(*) FROM mb_test t WHERE ${w}`, params) || 0);
  const rows = db.all(
    `SELECT t.*, m.name AS member_name, md.name AS model_name FROM mb_test t
     LEFT JOIN mem_member m ON m.id=t.member_id LEFT JOIN mb_model md ON md.id=t.model_id
     WHERE ${w} ORDER BY t.id DESC LIMIT ? OFFSET ?`, [...params, p.size, p.offset]);
  return ok(res, { list: rows, total, page: p.page, size: p.size });
}));

router.post('/mbtigov/tests', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  const memberId = num(req.body.member_id, req.user.memberId || 0);
  if (!memberId) throw new ApiError('缺少会员', 40398, 400);
  if (!isSelf(req, memberId) && !auth.roleCan(req.user.role, 'mb:assess')) throw new ApiError('只能为自己发起测评，或由教练批量组织', 40401, 403);
  const modelId = num(req.body.model_id, 0);
  const model = modelId ? modelOf(modelId) : db.get("SELECT * FROM mb_model WHERE is_deleted=0 AND status='published' ORDER BY id DESC LIMIT 1");
  if (!model) throw new ApiError('没有可用量表，请先发布量表', 40402, 400);
  if (model.status !== 'published') throw new ApiError('量表未发布，不能开始测评', 40403, 400);
  const rule = ruleOf(req.body.term_code);
  const consent = db.get('SELECT * FROM mb_consent WHERE member_id=? AND IFNULL(model_id,0) IN (0,?) AND is_deleted=0 ORDER BY id DESC LIMIT 1', [memberId, model.id]);
  if (!consent || !consent.agreed) throw new ApiError('未签署知情同意，不能开始测评（可自愿跳过）', 40404, 400);
  if (!num(rule.allow_skip, 1) && consent.skip_reason) throw new ApiError('当前规则不允许跳过测评', 40405, 400);
  const last = db.get("SELECT * FROM mb_test WHERE member_id=? AND model_id=? AND status='scored' AND is_deleted=0 ORDER BY id DESC LIMIT 1", [memberId, model.id]);
  const byCoach = auth.roleCan(req.user.role, 'mb:assess') && !isSelf(req, memberId);
  if (last && !byCoach) {
    const gap = Math.floor((Date.now() - Date.parse(last.scored_at || last.submitted_at || last.created_at)) / 864e5);
    if (gap < num(rule.cooldown_days, 180)) {
      throw new ApiError(`距上次测评仅 ${gap} 天，冷却期 ${rule.cooldown_days} 天（教练可在集训窗口开放重测）`, 40406, 400);
    }
  }
  const qn = Number(db.value('SELECT COUNT(*) FROM mb_question WHERE model_id=? AND is_deleted=0 AND status=\'active\'', [model.id]) || 0);
  if (!qn) throw new ApiError('该量表还没有启用题目', 40407, 400);
  const id = db.insert('mb_test', {
    member_id: memberId, model_id: model.id, term_code: req.body.term_code || teachingTerm(),
    status: 'draft', source: byCoach ? 'coach' : 'self', started_at: now(), total: qn,
    batch: req.body.batch || null,
  }, req.user.username);
  audit.log(req.user, 'CREATE', 'mb_test', id, { memberId, modelId: model.id }, req);
  return ok(res, { id, total: qn, model: { id: model.id, name: model.name } }, 201);
}));

router.get('/mbtigov/tests/:id', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  const t = testOf(req.params.id);
  if (!isSelf(req, t.member_id) && !canSeeDetail(req)) throw new ApiError('无权查看他人测评', 40408, 403);
  const qs = db.all('SELECT * FROM mb_question WHERE model_id=? AND is_deleted=0 AND status=\'active\' ORDER BY seq, id', [t.model_id]);
  const answers = db.all('SELECT * FROM mb_answer WHERE test_id=?', [t.id]);
  const map = Object.fromEntries(answers.map((a) => [a.question_id, a.choice]));
  return ok(res, {
    ...t,
    questions: qs.map((q) => {
      const opts = parseJson(q.options_json, []);
      return { ...q, options: opts, chosen: map[q.id] || null };
    }),
  });
}));

router.patch('/mbtigov/tests/:id', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  const t = testOf(req.params.id);
  if (t.status !== 'draft') throw new ApiError('只有草稿状态可以暂存', 40409, 400);
  if (!isSelf(req, t.member_id) && !auth.roleCan(req.user.role, 'mb:assess')) throw new ApiError('无权修改他人测评', 40408, 403);
  const answers = Array.isArray(req.body.answers) ? req.body.answers : [];
  if (!answers.length) throw new ApiError('没有可暂存的答案', 40410, 400);
  const qs = db.all('SELECT * FROM mb_question WHERE model_id=? AND is_deleted=0 AND status=\'active\'', [t.model_id]);
  const qmap = Object.fromEntries(qs.map((q) => [q.id, q]));
  db.tx(() => {
    answers.forEach((a) => {
      const q = qmap[num(a.question_id)];
      if (!q) return;
      const opts = parseJson(q.options_json, []);
      const opt = opts.find((o) => o.key === a.choice);
      if (!opt) return;
      const score = num(opt.score, 0);
      const old = db.get('SELECT * FROM mb_answer WHERE test_id=? AND question_id=?', [t.id, q.id]);
      if (old) db.update('mb_answer', old.id, { choice: a.choice, score, answered_at: now() }, req.user.username);
      else db.insert('mb_answer', { test_id: t.id, question_id: q.id, choice: a.choice, score, answered_at: now() }, req.user.username);
    });
    const n = Number(db.value('SELECT COUNT(*) FROM mb_answer WHERE test_id=?', [t.id]) || 0);
    db.run('UPDATE mb_test SET answered=?, updated_at=? WHERE id=?', [n, now(), t.id]);
  });
  const n = Number(db.value('SELECT COUNT(*) FROM mb_answer WHERE test_id=?', [t.id]) || 0);
  return ok(res, { id: t.id, answered: n, total: t.total });
}));

router.post('/mbtigov/tests/:id/submit', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  const t = testOf(req.params.id);
  if (t.status !== 'draft') throw new ApiError('该测评已提交，不能重复提交', 40411, 400);
  if (!isSelf(req, t.member_id) && !auth.roleCan(req.user.role, 'mb:assess')) throw new ApiError('无权提交他人测评', 40408, 403);
  const answers = db.all('SELECT * FROM mb_answer WHERE test_id=?', [t.id]);
  if (!answers.length) throw new ApiError('还没有作答，不能提交', 40412, 400);
  const qs = db.all('SELECT * FROM mb_question WHERE model_id=? AND is_deleted=0 AND status=\'active\'', [t.model_id]);
  if (answers.length < qs.length) throw new ApiError(`还有 ${qs.length - answers.length} 题未作答`, 40413, 400);
  const qmap = Object.fromEntries(qs.map((q) => [q.id, q]));
  const dimScore = { E: 0, I: 0, S: 0, N: 0, T: 0, F: 0, J: 0, P: 0 };
  answers.forEach((a) => {
    const q = qmap[a.question_id];
    if (!q) return;
    /* score 表示「给题干维度左字母」的分值，右字母按补集计 */
    const left = q.dimension[0];
    const right = q.dimension[1];
    const v = Number(a.score || 0);
    dimScore[left] += v;
    dimScore[right] += 1 - v;
  });
  const { type, strength } = judge(dimScore);
  const confidence = Number((answers.length / Math.max(1, qs.length)).toFixed(3));
  const rule = ruleOf(t.term_code);
  let resultId;
  db.tx(() => {
    db.update('mb_test', t.id, {
      status: 'scored', submitted_at: now(), scored_at: now(), answered: answers.length, total: qs.length,
    }, req.user.username);
    db.run('UPDATE mb_result SET is_current=0 WHERE member_id=? AND model_id=?', [t.member_id, t.model_id]);
    resultId = db.insert('mb_result', {
      test_id: t.id, member_id: t.member_id, model_id: t.model_id, type_code: type,
      dim_json: JSON.stringify(dimScore), strength_json: JSON.stringify(strength),
      confidence, summary: typeSummary(type), source: t.source, is_current: 1,
      valid_until: dayPlus(today(), Math.round(num(rule.valid_months, 12) * 30)),
    }, req.user.username);
    rebuildProfile(t.id, resultId, req.user.username, 'rebuild');
  });
  audit.log(req.user, 'SUBMIT', 'mb_test', t.id, { type, resultId }, req);
  return ok(res, { id: t.id, result_id: resultId, type, dim: dimScore, confidence });
}));

router.post('/mbtigov/tests/:id/void', auth.authMiddleware, auth.requirePerm('mb:assess'), wrap((req, res) => {
  const t = testOf(req.params.id);
  if (t.status === 'void') throw new ApiError('该测评已作废', 40414, 400);
  db.update('mb_test', t.id, { status: 'void', void_reason: req.body.reason || '手动作废' }, req.user.username);
  db.run('UPDATE mb_result SET is_current=0, is_deleted=1 WHERE test_id=?', [t.id]);
  audit.log(req.user, 'VOID', 'mb_test', t.id, { reason: req.body.reason || '' }, req);
  return ok(res, { id: t.id });
}));

/* ------------------------------------------------------------ 结果与报告 */

router.get('/mbtigov/results', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  const p = pageArg(req.query);
  const where = ['r.is_deleted=0'];
  const params = [];
  if (!canSeeDetail(req)) { where.push('r.member_id=?'); params.push(req.user.memberId || -1); }
  else if (req.query.member_id) { where.push('r.member_id=?'); params.push(num(req.query.member_id)); }
  if (req.query.type_code) { where.push('r.type_code=?'); params.push(req.query.type_code); }
  const w = where.join(' AND ');
  const total = Number(db.value(`SELECT COUNT(*) FROM mb_result r WHERE ${w}`, params) || 0);
  const rows = db.all(
    `SELECT r.*, m.name AS member_name FROM mb_result r LEFT JOIN mem_member m ON m.id=r.member_id
     WHERE ${w} ORDER BY r.id DESC LIMIT ? OFFSET ?`, [...params, p.size, p.offset]);
  return ok(res, {
    list: rows.map((r) => ({ ...r, dim: parseJson(r.dim_json, {}), strength: parseJson(r.strength_json, {}) })),
    total, page: p.page, size: p.size,
  });
}));

router.get('/mbtigov/results/export.csv', auth.authMiddleware, auth.requirePerm('mb:export'), wrap((req, res) => {
  const rows = db.all(
    `SELECT r.id AS '编号', m.name AS '姓名', r.type_code AS '类型', r.confidence AS '置信度', r.source AS '来源', r.created_at AS '测评时间'
     FROM mb_result r LEFT JOIN mem_member m ON m.id=r.member_id WHERE r.is_deleted=0 ORDER BY r.id DESC LIMIT 2000`);
  return csv(res, 'mbti-results.csv', cols(['编号', '姓名', '类型', '置信度', '来源', '测评时间']), rows);
}));

router.get('/mbtigov/results/:id', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  const r = must('mb_result', req.params.id);
  if (!isSelf(req, r.member_id) && !canSeeDetail(req)) throw new ApiError('无权查看他人测评结果', 40408, 403);
  const t = db.get('SELECT * FROM mb_test WHERE id=?', [r.test_id]);
  const history = db.all('SELECT id, type_code, created_at AS scored_at FROM mb_result WHERE member_id=? AND model_id=? AND is_deleted=0 ORDER BY id DESC LIMIT 10', [r.member_id, r.model_id]);
  return ok(res, {
    ...r, dim: parseJson(r.dim_json, {}), strength: parseJson(r.strength_json, {}),
    traits: typeTraits(r.type_code), test: t || null, history,
  });
}));

/** 单次测评报告（打印友好的 HTML，浏览器直接打印为 PDF） */
router.get('/mbtigov/results/:id/report', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  const r = must('mb_result', req.params.id);
  if (!isSelf(req, r.member_id) && !canSeeDetail(req)) throw new ApiError('无权导出他人报告', 40408, 403);
  const member = db.get('SELECT name FROM mem_member WHERE id=?', [r.member_id]) || {};
  const dim = parseJson(r.dim_json, {});
  const rows = DIMS.map((d) => `<tr><td>${d.key}</td><td>${d.leftLabel} ${num(dim[d.left])}</td><td>${d.rightLabel} ${num(dim[d.right])}</td></tr>`).join('');
  res.set('Content-Type', 'text/html; charset=utf-8');
  return res.send(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>性格测评报告</title>
<style>body{font:14px/1.7 -apple-system,"Microsoft YaHei",sans-serif;margin:32px;color:#222}h1{font-size:20px}h2{font-size:15px;margin-top:20px}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:6px 12px}</style></head><body>
<h1>性格测评报告</h1><p>姓名：${member.name || '-'}　类型：<b>${r.type_code}</b>　测评时间：${r.created_at || '-'}</p>
<h2>四维得分</h2><table><tr><th>维度</th><th>左极</th><th>右极</th></tr>${rows}</table>
<h2>标准化解读</h2><p>${r.summary || ''}</p>
<h2>使用边界</h2><p>本报告仅作组队与协作参考，不进入考核、不作奖惩、不与参赛资格挂钩；详细描述仅本人可见。</p></body></html>`);
}));

/* ------------------------------------------------------------ 个人档案 */

router.get('/mbtigov/profiles', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  const p = pageArg(req.query);
  const where = ['p.is_deleted=0'];
  const params = [];
  if (!canSeeDetail(req)) { where.push('p.member_id=?'); params.push(req.user.memberId || -1); }
  if (req.query.type_code) { where.push('p.type_code=?'); params.push(req.query.type_code); }
  if (req.query.keyword) { where.push('(m.name LIKE ? OR p.traits LIKE ?)'); params.push(`%${req.query.keyword}%`, `%${req.query.keyword}%`); }
  const w = where.join(' AND ');
  const total = Number(db.value(`SELECT COUNT(*) FROM mb_profile p LEFT JOIN mem_member m ON m.id=p.member_id WHERE ${w}`, params) || 0);
  const rows = db.all(
    `SELECT p.*, m.name AS member_name, m.dept_id FROM mb_profile p LEFT JOIN mem_member m ON m.id=p.member_id
     WHERE ${w} ORDER BY p.id DESC LIMIT ? OFFSET ?`, [...params, p.size, p.offset]);
  return ok(res, {
    list: rows.map((r) => ({ ...maskProfile(req, r), member_name: r.member_name, tags: parseJson(r.tags_json, []) })),
    total, page: p.page, size: p.size,
  });
}));

router.get('/mbtigov/profiles/mine', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  if (!req.user.memberId) throw new ApiError('当前账号未绑定会员', 40415, 400);
  const p = db.get('SELECT * FROM mb_profile WHERE member_id=? AND is_deleted=0', [req.user.memberId]);
  return ok(res, p ? { ...p, tags: parseJson(p.tags_json, []) } : null);
}));

router.get('/mbtigov/profiles/:id', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  const p = must('mb_profile', req.params.id);
  if (!isSelf(req, p.member_id) && !canSeeDetail(req)) throw new ApiError('他人性格详情不可见，仅可查看类型结论', 40416, 403);
  const member = db.get('SELECT name, dept_id FROM mem_member WHERE id=?', [p.member_id]) || {};
  return ok(res, { ...p, member_name: member.name, tags: parseJson(p.tags_json, []) });
}));

router.patch('/mbtigov/profiles/:id', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  const p = must('mb_profile', req.params.id);
  if (!isSelf(req, p.member_id) && !canSeeDetail(req)) throw new ApiError('无权修改他人档案', 40416, 403);
  const data = {};
  ['traits', 'strengths', 'weaknesses', 'growth_tips', 'visibility', 'updated_note'].forEach((k) => { if (k in req.body) data[k] = req.body[k]; });
  if (req.body.tags) data.tags_json = jsonCol(req.body.tags, []);
  data.version = Number(p.version || 1) + 1;
  db.update('mb_profile', p.id, data, req.user.username);
  const snap = db.get('SELECT * FROM mb_profile WHERE id=?', [p.id]);
  db.insert('mb_profile_log', {
    profile_id: p.id, member_id: p.member_id, version: data.version, action: 'manual',
    snapshot_json: JSON.stringify(snap), reason: req.body.reason || '手动修订', created_by: req.user.username,
  }, req.user.username);
  return ok(res, { id: p.id, version: data.version });
}));

router.get('/mbtigov/profiles/:id/history', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  const p = must('mb_profile', req.params.id);
  if (!isSelf(req, p.member_id) && !canSeeDetail(req)) throw new ApiError('无权查看他人档案历史', 40416, 403);
  const rows = db.all('SELECT * FROM mb_profile_log WHERE profile_id=? ORDER BY version DESC, id DESC LIMIT 50', [p.id]);
  return ok(res, rows.map((r) => ({ ...r, snapshot: parseJson(r.snapshot_json, {}) })));
}));

router.post('/mbtigov/profiles/:id/rebuild', auth.authMiddleware, auth.requirePerm('mb:assess'), wrap((req, res) => {
  const p = must('mb_profile', req.params.id);
  const r = db.get('SELECT * FROM mb_result WHERE member_id=? AND is_current=1 AND is_deleted=0 ORDER BY id DESC LIMIT 1', [p.member_id]);
  if (!r) throw new ApiError('该会员没有有效测评结果，无法重建档案', 40417, 400);
  const pid = rebuildProfile(r.test_id, r.id, req.user.username, 'rebuild');
  audit.log(req.user, 'REBUILD', 'mb_profile', pid, { resultId: r.id }, req);
  return ok(res, { id: pid });
}));

/* ------------------------------------------------------------ 团队性格参考 */

router.get('/mbtigov/teams', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  const term = req.query.term_code || teachingTerm();
  const rows = db.all(
    `SELECT t.id, t.code, t.name, t.status, t.term_code,
            (SELECT COUNT(*) FROM team_member x WHERE x.team_id=t.id AND x.is_deleted=0) AS member_count,
            (SELECT COUNT(*) FROM mb_profile p JOIN team_member x ON x.member_id=p.member_id
              WHERE x.team_id=t.id AND x.is_deleted=0 AND p.is_deleted=0) AS typed_count
     FROM team_team t WHERE t.is_deleted=0 AND t.term_code=? ORDER BY t.id DESC`, [term]);
  return ok(res, rows);
}));

router.get('/mbtigov/teams/:id', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  const team = must('team_team', req.params.id);
  const term = req.query.term_code || teachingTerm();
  const members = db.all(
    `SELECT x.member_id, m.name, m.student_no, p.type_code, p.version
     FROM team_member x LEFT JOIN mem_member m ON m.id=x.member_id
     LEFT JOIN mb_profile p ON p.member_id=x.member_id AND p.is_deleted=0
     WHERE x.team_id=? AND x.is_deleted=0 ORDER BY x.id`, [team.id]);
  const portrait = db.get('SELECT * FROM mb_teamp WHERE team_id=? AND term_code=? AND is_deleted=0', [team.id, term]);
  return ok(res, {
    team: { id: team.id, code: team.code, name: team.name, term_code: team.term_code },
    members,
    portrait: portrait ? { ...portrait, dist: parseJson(portrait.dist_json, {}), risk: parseJson(portrait.risk_json, []) } : null,
    rule: ruleOf(term),
  });
}));

router.post('/mbtigov/teams/:id/portrait', auth.authMiddleware, auth.requirePerm('mb:team'), wrap((req, res) => {
  const team = must('team_team', req.params.id);
  const term = req.body.term_code || teachingTerm();
  const members = db.all(
    `SELECT x.member_id, p.type_code FROM team_member x LEFT JOIN mb_profile p ON p.member_id=x.member_id AND p.is_deleted=0
     WHERE x.team_id=? AND x.is_deleted=0`, [team.id]);
  if (!members.length) throw new ApiError('队伍没有成员，无法生成画像', 40418, 400);
  const typed = members.filter((m) => m.type_code);
  if (!typed.length) throw new ApiError('队伍还没有成员完成测评', 40419, 400);
  const dist = {};
  typed.forEach((m) => { dist[m.type_code] = (dist[m.type_code] || 0) + 1; });
  /* 四维极性分布：每个维度的左右人数 */
  const polar = {};
  DIMS.forEach((d) => {
    const l = typed.filter((m) => m.type_code[0 + DIMS.indexOf(d)] === d.left).length;
    polar[d.key] = { [d.left]: l, [d.right]: typed.length - l };
  });
  /* 互补度：每维分布越均衡越高（0~100） */
  let bal = 0;
  DIMS.forEach((d) => {
    const l = polar[d.key][d.left];
    const r = polar[d.key][d.right];
    const ratio = l / (l + r || 1);
    bal += 1 - Math.abs(ratio - 0.5) * 2;
  });
  const complement = Math.round((bal / DIMS.length) * 100);
  const risk = [];
  DIMS.forEach((d) => {
    const l = polar[d.key][d.left];
    const r = polar[d.key][d.right];
    const n = l + r || 1;
    if (l / n >= 0.8) risk.push(`全队 ${Math.round((l / n) * 100)}% 偏${d.leftLabel}，容易缺少${d.rightLabel}视角`);
    if (r / n >= 0.8) risk.push(`全队 ${Math.round((r / n) * 100)}% 偏${d.rightLabel}，容易缺少${d.leftLabel}视角`);
  });
  const advice = complement >= 75
    ? '性格分布较均衡：可直接按能力与角色分工组队，性格仅作沟通方式参考。'
    : complement >= 50
      ? '性格分布略偏：建议在关键岗位（架构 / 调试 / 沟通 / 后勤）刻意安排不同偏好的人。'
      : '性格分布集中：优先补足缺失视角，但不得据此否定任何成员的能力评价。';
  const exist = db.get('SELECT * FROM mb_teamp WHERE team_id=? AND term_code=? AND is_deleted=0', [team.id, term]);
  const data = {
    team_id: team.id, term_code: term, member_count: members.length, typed_count: typed.length,
    dist_json: JSON.stringify({ types: dist, polar }), complement_score: complement,
    risk_json: JSON.stringify(risk), advice, generated_at: now(),
  };
  const id = exist ? (db.update('mb_teamp', exist.id, data, req.user.username), exist.id) : db.insert('mb_teamp', data, req.user.username);
  audit.log(req.user, 'PORTRAIT', 'mb_teamp', id, { teamId: team.id, complement }, req);
  return ok(res, { id, complement_score: complement, risk, advice, typed_count: typed.length });
}));

router.get('/mbtigov/teams/:id/pairs', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  const team = must('team_team', req.params.id);
  if (!auth.roleCan(req.user.role, 'mb:team') && !isSelf(req, req.user.memberId)) throw new ApiError('两两互补仅教练与队长可见', 40420, 403);
  const term = req.query.term_code || teachingTerm();
  const rows = db.all(
    `SELECT p.*, a.name AS name_a, b.name AS name_b FROM mb_pair p
     LEFT JOIN mem_member a ON a.id=p.member_a LEFT JOIN mem_member b ON b.id=p.member_b
     WHERE p.team_id=? AND p.term_code=? AND p.is_deleted=0 ORDER BY p.pair_score DESC`, [team.id, term]);
  return ok(res, rows);
}));

router.post('/mbtigov/teams/:id/pairs', auth.authMiddleware, auth.requirePerm('mb:team'), wrap((req, res) => {
  const team = must('team_team', req.params.id);
  const term = req.body.term_code || teachingTerm();
  const members = db.all(
    `SELECT x.member_id, m.name, p.type_code FROM team_member x
     LEFT JOIN mem_member m ON m.id=x.member_id LEFT JOIN mb_profile p ON p.member_id=x.member_id AND p.is_deleted=0
     WHERE x.team_id=? AND x.is_deleted=0 AND p.type_code IS NOT NULL`, [team.id]);
  if (members.length < 2) throw new ApiError('完成测评的成员不足 2 人，无法做两两分析', 40421, 400);
  const out = [];
  db.tx(() => {
    db.run('DELETE FROM mb_pair WHERE team_id=? AND term_code=?', [team.id, term]);
    for (let i = 0; i < members.length; i += 1) {
      for (let j = i + 1; j < members.length; j += 1) {
        const a = members[i];
        const b = members[j];
        let diff = 0;
        for (let k = 0; k < 4; k += 1) if (a.type_code[k] !== b.type_code[k]) diff += 1;
        const score = Math.round((diff / 4) * 100);
        const relation = diff >= 3 ? 'complement' : diff === 2 ? 'balanced' : 'similar';
        const advice = relation === 'complement'
          ? '偏好差异大，适合分工互补；提前约定沟通与复盘节奏，避免互相误读。'
          : relation === 'balanced'
            ? '两维相同两维不同，协作基础稳，注意在分歧维度上明确决策方式。'
            : '偏好接近，容易同频也容易同盲区；建议主动引入第三种视角做校验。';
        const id = db.insert('mb_pair', {
          team_id: team.id, member_a: a.member_id, member_b: b.member_id, pair_score: score,
          relation, advice, term_code: term, created_at: now(), updated_at: now(),
        }, req.user.username);
        out.push({ id, member_a: a.member_id, name_a: a.name, member_b: b.member_id, name_b: b.name, pair_score: score, relation, advice });
      }
    }
  });
  audit.log(req.user, 'PAIRS', 'mb_pair', null, { teamId: team.id, count: out.length }, req);
  return ok(res, { team_id: team.id, count: out.length, list: out }, 201);
}));

router.get('/mbtigov/teams/:id/advice', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  const team = must('team_team', req.params.id);
  if (!auth.roleCan(req.user.role, 'mb:team') && !isSelf(req, req.user.memberId)) throw new ApiError('协作建议仅教练与队长可见', 40420, 403);
  const term = req.query.term_code || teachingTerm();
  const portrait = db.get('SELECT * FROM mb_teamp WHERE team_id=? AND term_code=? AND is_deleted=0', [team.id, term]);
  if (!portrait) throw new ApiError('尚未生成队伍画像', 40422, 400);
  const fb = db.all('SELECT score FROM mb_feedback WHERE team_id=? AND term_code=? AND is_deleted=0', [team.id, term]);
  const avg = fb.length ? Number((fb.reduce((s, x) => s + num(x.score), 0) / fb.length).toFixed(2)) : null;
  return ok(res, {
    team: { id: team.id, name: team.name },
    portrait: { complement_score: portrait.complement_score, risk: parseJson(portrait.risk_json, []), advice: portrait.advice },
    feedback: { count: fb.length, avg_score: avg },
    note: '协作建议是参考，不是评价；任何成员都不因性格类型被排除在队伍之外。',
  });
}));

/* ------------------------------------------------------------ 协作反馈 */

router.get('/mbtigov/feedbacks', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  const where = ['f.is_deleted=0'];
  const params = [];
  if (req.query.team_id) { where.push('f.team_id=?'); params.push(num(req.query.team_id)); }
  if (!canSeeDetail(req) && !auth.roleCan(req.user.role, 'mb:team')) { where.push('f.from_member=?'); params.push(req.user.memberId || -1); }
  const rows = db.all(
    `SELECT f.*, a.name AS from_name, b.name AS to_name FROM mb_feedback f
     LEFT JOIN mem_member a ON a.id=f.from_member LEFT JOIN mem_member b ON b.id=f.to_member
     WHERE ${where.join(' AND ')} ORDER BY f.id DESC LIMIT 200`, params);
  return ok(res, rows.map((r) => ({ ...r, tags: parseJson(r.tags_json, []) })));
}));

router.post('/mbtigov/feedbacks', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  required(req.body, ['team_id', 'to_member', 'score']);
  const team = must('team_team', req.body.team_id);
  const from = num(req.body.from_member, req.user.memberId || 0);
  if (!from) throw new ApiError('缺少评价人', 40415, 400);
  if (!isSelf(req, from)) throw new ApiError('只能以本人身份提交协作反馈', 40423, 403);
  const to = num(req.body.to_member);
  const inTeam = db.get('SELECT id FROM team_member WHERE team_id=? AND member_id=? AND is_deleted=0', [team.id, to]);
  if (!inTeam) throw new ApiError('被评价人不在该队伍', 40424, 400);
  if (from === to) throw new ApiError('不能评价自己', 40425, 400);
  const score = num(req.body.score);
  if (score < 1 || score > 5) throw new ApiError('协作评分需在 1~5 之间', 40426, 400);
  const id = db.insert('mb_feedback', {
    team_id: team.id, from_member: from, to_member: to, score,
    tags_json: jsonCol(req.body.tags, []), comment: req.body.comment || null,
    term_code: req.body.term_code || teachingTerm(), status: 'open',
  }, req.user.username);
  return ok(res, { id }, 201);
}));

router.patch('/mbtigov/feedbacks/:id', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  const f = must('mb_feedback', req.params.id);
  if (!isSelf(req, f.from_member) && !auth.roleCan(req.user.role, 'mb:assess')) throw new ApiError('无权修改他人反馈', 40423, 403);
  const data = {};
  if (req.body.score != null) {
    const s = num(req.body.score);
    if (s < 1 || s > 5) throw new ApiError('协作评分需在 1~5 之间', 40426, 400);
    data.score = s;
  }
  if (req.body.comment != null) data.comment = req.body.comment;
  if (req.body.tags) data.tags_json = jsonCol(req.body.tags, []);
  if (req.body.status) data.status = req.body.status;
  db.update('mb_feedback', f.id, data, req.user.username);
  return ok(res, { id: f.id });
}));

router.get('/mbtigov/feedbacks/summary', auth.authMiddleware, auth.requirePerm('mb:team'), wrap((req, res) => {
  const term = req.query.term_code || teachingTerm();
  const rows = db.all(
    `SELECT team_id, COUNT(*) AS n, AVG(score) AS avg_score FROM mb_feedback
     WHERE is_deleted=0 AND term_code=? GROUP BY team_id ORDER BY team_id`, [term]);
  return ok(res, rows.map((r) => ({ ...r, avg_score: Number(Number(r.avg_score || 0).toFixed(2)) })));
}));

/* ------------------------------------------------------------ 通知与统计 */

router.get('/mbtigov/notices', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  const rows = db.all('SELECT * FROM mb_notice WHERE is_deleted=0 ORDER BY id DESC LIMIT 100');
  return ok(res, rows);
}));

router.post('/mbtigov/notices', auth.authMiddleware, auth.requirePerm('mb:notify'), wrap((req, res) => {
  required(req.body, ['title']);
  const scope = req.body.scope || 'team';
  if (!['all', 'team', 'member'].includes(scope)) throw new ApiError('通知范围非法', 40427, 400);
  const term = req.body.term_code || teachingTerm();
  let target = 0;
  if (scope === 'all') target = Number(db.value("SELECT COUNT(*) FROM mem_member WHERE is_deleted=0 AND member_status IN ('active','probation')") || 0);
  if (scope === 'team') {
    if (!req.body.team_id) throw new ApiError('按队伍通知需要指定队伍', 40428, 400);
    const team = must('team_team', req.body.team_id);
    target = Number(db.value('SELECT COUNT(*) FROM team_member WHERE team_id=? AND is_deleted=0', [team.id]) || 0);
  }
  if (scope === 'member') {
    if (!req.body.member_id) throw new ApiError('按成员通知需要指定成员', 40428, 400);
    target = 1;
  }
  const id = db.insert('mb_notice', {
    model_id: req.body.model_id ? num(req.body.model_id) : null, scope,
    team_id: req.body.team_id ? num(req.body.team_id) : null,
    member_id: req.body.member_id ? num(req.body.member_id) : null,
    term_code: term, title: req.body.title, content: req.body.content || null,
    due_date: req.body.due_date || dayPlus(today(), 14), status: 'pending',
    target_count: target, done_count: 0,
  }, req.user.username);
  audit.log(req.user, 'CREATE', 'mb_notice', id, { scope, target }, req);
  return ok(res, { id, target_count: target }, 201);
}));

router.post('/mbtigov/notices/:id/send', auth.authMiddleware, auth.requirePerm('mb:notify'), wrap((req, res) => {
  const n = must('mb_notice', req.params.id);
  if (n.status === 'sent') throw new ApiError('该通知已发送', 40429, 400);
  const memberIds = [];
  if (n.scope === 'all') {
    db.all("SELECT id FROM mem_member WHERE is_deleted=0 AND member_status IN ('active','probation')").forEach((r) => memberIds.push(r.id));
  } else if (n.scope === 'team') {
    db.all('SELECT member_id FROM team_member WHERE team_id=? AND is_deleted=0', [n.team_id]).forEach((r) => memberIds.push(r.member_id));
  } else if (n.member_id) memberIds.push(n.member_id);
  if (!memberIds.length) throw new ApiError('通知对象为空', 40430, 400);
  notify.push({
    memberIds, termCode: n.term_code, title: n.title, content: n.content || n.title,
    msgType: 'mbti', bizRef: `mb_notice:${n.id}`, sender: req.user.username,
  });
  db.update('mb_notice', n.id, { status: 'sent', sent_at: now(), target_count: memberIds.length }, req.user.username);
  audit.log(req.user, 'SEND', 'mb_notice', n.id, { count: memberIds.length }, req);
  return ok(res, { id: n.id, sent: memberIds.length });
}));

router.post('/mbtigov/notices/:id/close', auth.authMiddleware, auth.requirePerm('mb:notify'), wrap((req, res) => {
  const n = must('mb_notice', req.params.id);
  const done = Number(db.value(
    `SELECT COUNT(DISTINCT t.member_id) FROM mb_test t WHERE t.is_deleted=0 AND t.status='scored'
       AND t.term_code=? AND t.submitted_at>=IFNULL(?, t.submitted_at)`, [n.term_code, n.sent_at]) || 0);
  db.update('mb_notice', n.id, { status: 'closed', done_count: done }, req.user.username);
  return ok(res, { id: n.id, done_count: done });
}));

router.get('/mbtigov/stats/overview', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  const term = req.query.term_code || teachingTerm();
  const cnt = (sql, p = []) => Number(db.value(sql, p) || 0);
  return ok(res, {
    term,
    tests: cnt('SELECT COUNT(*) FROM mb_test WHERE is_deleted=0 AND term_code=?', [term]),
    scored: cnt("SELECT COUNT(*) FROM mb_test WHERE is_deleted=0 AND status='scored' AND term_code=?", [term]),
    profiles: cnt('SELECT COUNT(*) FROM mb_profile WHERE is_deleted=0'),
    members: cnt("SELECT COUNT(*) FROM mem_member WHERE is_deleted=0 AND member_status IN ('active','probation')"),
    teams: cnt('SELECT COUNT(*) FROM mb_teamp WHERE is_deleted=0 AND term_code=?', [term]),
    feedbacks: cnt('SELECT COUNT(*) FROM mb_feedback WHERE is_deleted=0 AND term_code=?', [term]),
    consent: cnt('SELECT COUNT(*) FROM mb_consent WHERE is_deleted=0 AND agreed=1'),
  });
}));

router.get('/mbtigov/stats/distribution', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  const rows = db.all("SELECT type_code, COUNT(*) AS n FROM mb_profile WHERE is_deleted=0 AND type_code IS NOT NULL GROUP BY type_code ORDER BY n DESC, type_code");
  return ok(res, rows);
}));

router.get('/mbtigov/stats/completion', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => {
  const term = req.query.term_code || teachingTerm();
  const rows = db.all(
    `SELECT m.id AS member_id, m.name, m.student_no,
            (SELECT COUNT(*) FROM mb_test t WHERE t.member_id=m.id AND t.status='scored' AND t.is_deleted=0) AS scored_tests,
            (SELECT MAX(t.submitted_at) FROM mb_test t WHERE t.member_id=m.id AND t.status='scored' AND t.is_deleted=0) AS last_at,
            (SELECT p.type_code FROM mb_profile p WHERE p.member_id=m.id AND p.is_deleted=0) AS type_code
     FROM mem_member m WHERE m.is_deleted=0 AND m.member_status IN ('active','probation') ORDER BY m.student_no`);
  const total = rows.length;
  const done = rows.filter((r) => r.scored_tests > 0).length;
  return ok(res, { term, total, done, rate: total ? Number(((done / total) * 100).toFixed(1)) : 0, list: rows });
}));

router.get('/mbtigov/stats/export.csv', auth.authMiddleware, auth.requirePerm('mb:export'), wrap((req, res) => {
  const rows = db.all(
    `SELECT m.student_no AS '学号', m.name AS '姓名', p.type_code AS '类型', p.version AS '档案版本',
            (SELECT COUNT(*) FROM mb_test t WHERE t.member_id=m.id AND t.status='scored' AND t.is_deleted=0) AS '测评次数',
            p.updated_at AS '档案更新时间'
     FROM mem_member m LEFT JOIN mb_profile p ON p.member_id=m.id AND p.is_deleted=0
     WHERE m.is_deleted=0 AND m.member_status IN ('active','probation') ORDER BY m.student_no LIMIT 2000`);
  return csv(res, 'mbti-profiles.csv', cols(['学号', '姓名', '类型', '档案版本', '测评次数', '档案更新时间']), rows);
}));

/* ------------------------------------------------------------ 规则 */

router.get('/mbtigov/rules', auth.authMiddleware, auth.requirePerm('mb:read'), wrap((req, res) => ok(res, ruleOf(req.query.term_code))));

router.put('/mbtigov/rules', auth.authMiddleware, auth.requirePerm('mb:admin'), wrap((req, res) => {
  const r = ruleOf(req.body.term_code);
  const data = {};
  ['cooldown_days', 'default_visibility', 'allow_skip', 'weight_capacity', 'weight_personality', 'valid_months', 'note']
    .forEach((k) => { if (k in req.body) data[k] = req.body[k]; });
  if (data.weight_capacity != null && data.weight_personality != null) {
    const s = Number(data.weight_capacity) + Number(data.weight_personality);
    if (Math.abs(s - 1) > 0.001) throw new ApiError('能力权重与性格权重之和必须为 1', 40431, 400);
  }
  if (data.weight_personality != null && Number(data.weight_personality) > 0.4) {
    throw new ApiError('性格权重不得超过 0.4：性格只作参考，不能压过能力', 40432, 400);
  }
  db.update('mb_rule', r.id, data, req.user.username);
  audit.log(req.user, 'UPDATE', 'mb_rule', r.id, { after: data }, req);
  return ok(res, { id: r.id });
}));

module.exports = router;
