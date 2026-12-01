/**
 * W8 画像与推荐域：能力雷达图（按知识点掌握度）、薄弱点识别、MBTI（简化量表，仅作参考标签）、
 * 可解释的个性化推题。全部为规则引擎，不引入外部模型。
 */
const express = require('express');
const db = require('../core/db');
const { ok, wrap, required, one, ApiError } = require('../core/http');
const auth = require('../core/auth');
const audit = require('../core/audit');
const { currentTerm } = require('./organization');

const router = express.Router();

/* ------------------------------------------------------ 能力画像（雷达图） */

/** 知识点掌握度 = 通过题数/提交题数（按知识点聚合）与完成覆盖度的加权 */
function computeMastery(memberId) {
  const leaves = db.all(`SELECT k.id, k.name, k.path, k.level FROM qb_knowledge k
      WHERE k.is_deleted=0 AND k.id NOT IN (SELECT DISTINCT parent_id FROM qb_knowledge WHERE parent_id IS NOT NULL AND parent_id!=0)
      ORDER BY k.id`);
  const scores = db.all('SELECT knowledge_id, solved_count, submit_count FROM trn_score WHERE member_id=? AND knowledge_id IS NOT NULL', [memberId]);
  const doneProblems = new Set(db.all(`SELECT ti.problem_id FROM trn_assignment a
      JOIN trn_task_item ti ON ti.task_id=a.task_id
      WHERE a.member_id=? AND a.status='done' AND ti.problem_id IS NOT NULL AND ti.is_deleted=0`, [memberId]).map((r) => r.problem_id));
  const dims = {};
  let hasData = 0;
  for (const k of leaves) {
    const s = scores.filter((x) => Number(x.knowledge_id) === Number(k.id));
    const solved = s.reduce((a, x) => a + Number(x.solved_count || 0), 0);
    const submit = s.reduce((a, x) => a + Number(x.submit_count || 0), 0);
    const related = db.all('SELECT problem_id FROM qb_problem_knowledge WHERE knowledge_id=?', [k.id]).map((r) => r.problem_id);
    const practiced = related.filter((pid) => doneProblems.has(Number(pid))).length;
    if (solved || submit || practiced) hasData += 1;
    const acc = submit ? solved / submit : null;
    const cover = related.length ? Math.min(practiced / Math.max(related.length, 1), 1) : 0;
    const mastery = acc === null ? Number((cover * 70).toFixed(1)) : Number(((acc * 100 * 0.6) + (cover * 100 * 0.4)).toFixed(1));
    dims[k.name] = { id: k.id, mastery, solved, submit, practiced, total: related.length, path: k.path };
  }
  return { dims, leafCount: leaves.length, dataPoints: hasData };
}

router.post('/profile/capability/recompute', auth.authMiddleware, auth.requirePerm('pf:recompute'), wrap((req, res) => {
  const ids = req.body.member_ids ? req.body.member_ids : db.all("SELECT id FROM mem_member WHERE is_deleted=0 AND member_status IN ('active','probation')").map((r) => r.id);
  const term = req.body.term_code || currentTerm();
  const out = [];
  db.tx(() => {
    for (const mid of ids) {
      const { dims, dataPoints } = computeMastery(mid);
      const entries = Object.entries(dims).map(([name, v]) => ({ name, ...v }));
      const withData = entries.filter((e) => e.solved || e.practiced || e.submit);
      const sorted = [...withData].sort((a, b) => b.mastery - a.mastery);
      const weak = sorted.slice(-3).reverse().map((e) => ({ name: e.name, id: e.id, mastery: e.mastery }));
      const strong = sorted.slice(0, 3).map((e) => ({ name: e.name, id: e.id, mastery: e.mastery }));
      const solved = Number(db.value('SELECT COALESCE(SUM(solved_count),0) AS c FROM trn_score WHERE member_id=?', [mid]) || 0);
      const rating = db.value('SELECT MAX(rating) AS r FROM trn_score WHERE member_id=? AND rating IS NOT NULL', [mid])
        || db.value('SELECT rating FROM mem_member WHERE id=?', [mid]);
      const simple = Object.fromEntries(entries.map((e) => [e.name, e.mastery]));
      const exist = db.get('SELECT id FROM pf_capability WHERE member_id=? AND term_code=?', [mid, term]);
      const payload = { member_id: mid, term_code: term, dims: JSON.stringify(simple), rating: rating ? String(rating) : null,
        solved_count: solved, weak_points: JSON.stringify(weak), strong_points: JSON.stringify(strong), source: 'auto', updated_period: new Date().toISOString().slice(0, 19).replace('T', ' ') };
      if (exist) db.update('pf_capability', exist.id, payload, req.user); else db.insert('pf_capability', payload, req.user);
      out.push({ memberId: mid, name: db.value('SELECT name FROM mem_member WHERE id=?', [mid]), solved, rating, weak, strong, dataPoints });
    }
  });
  audit.log(req.user, 'RECOMPUTE', 'capability', null, { summary: `重算 ${out.length} 人能力画像` }, req);
  return ok(res, { count: out.length, list: out });
}));

router.get('/profile/radar', auth.authMiddleware, wrap((req, res) => {
  const memberId = req.query.memberId ? Number(req.query.memberId) : req.user.memberId;
  if (!memberId) throw new ApiError('当前账号未绑定会员，无法生成能力画像', 40100);
  const cap = db.get('SELECT * FROM pf_capability WHERE member_id=? AND is_deleted=0 ORDER BY id DESC LIMIT 1', [memberId]);
  const m = one(db.get('SELECT id,name,code,grade,rating,tags FROM mem_member WHERE id=?', [memberId]));
  const dims = db.jsonCol(cap, 'dims', null) || computeMastery(memberId).dims;
  const axes = Object.entries(dims).map(([name, v]) => ({ name, mastery: typeof v === 'object' ? v.mastery : Number(v), meta: typeof v === 'object' ? v : null }));
  return ok(res, {
    member: m,
    term: cap ? cap.term_code : null,
    rating: cap ? cap.rating : m.rating,
    solved: cap ? cap.solved_count : Number(db.value('SELECT COALESCE(SUM(solved_count),0) AS c FROM trn_score WHERE member_id=?', [memberId]) || 0),
    axes,
    weakPoints: db.jsonCol(cap, 'weak_points', []),
    strongPoints: db.jsonCol(cap, 'strong_points', []),
    avgMastery: axes.length ? Number((axes.reduce((a, x) => a + Number(x.mastery || 0), 0) / axes.length).toFixed(1)) : 0,
    mbti: db.get('SELECT result_type, interpreted FROM pf_mbti WHERE member_id=? AND is_deleted=0 ORDER BY id DESC LIMIT 1', [memberId]),
  });
}));

/* ------------------------------------------------------------------ MBTI */

/** 简化量表：4 维度各 4 题，答案 -2..2，正向题累加判型。结果仅作协作参考标签，不影响录取。 */
const MBTI_QUESTIONS = [
  { dim: 'EI', text: '我更愿意在小组讨论中主动发言' },
  { dim: 'EI', text: '长时间独自刷题让我感到充实而非疲惫' },
  { dim: 'SN', text: '读题时我优先关注边界条件与数据范围细节' },
  { dim: 'SN', text: '我习惯先想清整体建模再动手写代码' },
  { dim: 'TF', text: '队友做法不严谨时我会直接指出' },
  { dim: 'TF', text: '比赛中我更在意团队气氛而不是单次得失' },
  { dim: 'JP', text: '我会提前制定每日题单并严格执行' },
  { dim: 'JP', text: '面对新算法我倾向先找模板复现再理解' },
];
const MBTI_MEANING = {
  E: '外向：善于沟通与分工协调，适合承担赛时讨论主导',
  I: '内向：专注度高，适合攻坚难题与长时间独立编码',
  S: '实感：注重细节与实现正确性，擅长调试与拍边',
  N: '直觉：擅长抽象建模，适合算法设计与转化',
  T: '思考：决策客观，适合压轴与判题策略',
  F: '情感：注重团队氛围，适合队内协调与情绪管理',
  J: '判断：计划性强，适合制定训练与赛程安排',
  P: '感知：灵活应变，适合赛制变化与临时换题',
};
const MBTI_REVERSE = { 1: 1, 2: 1, 5: -1, 7: -1 }; // 反向计分题（值 * -1）

router.get('/profile/mbti/questions', auth.authMiddleware, wrap((req, res) => ok(res, MBTI_QUESTIONS)));

router.post('/profile/mbti', auth.authMiddleware, auth.requirePerm('pf:survey'), wrap((req, res) => {
  required(req.body, ['answers']);
  const memberId = req.body.member_id || req.user.memberId;
  if (!memberId) throw new ApiError('当前账号未绑定会员', 40101);
  const answers = req.body.answers;
  if (!Array.isArray(answers) || answers.length !== MBTI_QUESTIONS.length) throw new ApiError(`需要 ${MBTI_QUESTIONS.length} 题答案（-2~2）`, 40102);
  const score = { E: 0, I: 0, S: 0, N: 0, T: 0, F: 0, J: 0, P: 0 };
  MBTI_QUESTIONS.forEach((q, i) => {
    const v = Number(answers[i]) * (MBTI_REVERSE[i + 1] === -1 ? -1 : 1);
    score[q.dim[0]] += v; score[q.dim[1]] -= v;
  });
  const pickSide = (a, b) => (score[a] >= score[b] ? a : b);
  const type = [pickSide('E', 'I'), pickSide('S', 'N'), pickSide('T', 'F'), pickSide('J', 'P')].join('');
  const interpreted = type.split('').map((ch) => ({ code: ch, note: MBTI_MEANING[ch] }));
  const exist = db.get('SELECT id FROM pf_mbti WHERE member_id=? AND term_code=?', [memberId, currentTerm()]);
  const payload = { member_id: memberId, term_code: currentTerm(), answers: JSON.stringify(answers), result_type: type,
    dims: JSON.stringify(score), interpreted: JSON.stringify(interpreted), source: 'simplified' };
  const id = exist ? (db.update('pf_mbti', exist.id, payload, req.user), exist.id) : db.insert('pf_mbti', payload, req.user);
  if (req.body.sync_tag !== false) {
    const m = db.get('SELECT tags FROM mem_member WHERE id=?', [memberId]);
    const tags = String((m && m.tags) || '').split(/[,，]/).filter((x) => x && !/^[EI][SN][TF][JP]$/.test(x));
    tags.push(type);
    db.update('mem_member', memberId, { tags: tags.join(',') }, req.user);
  }
  return ok(res, { id, type, dims: score, interpreted, note: '结果仅作为组队协作参考标签，不参与录取与考核' });
}));

/* -------------------------------------------------------- 个性化推题 */

function explain(candidate, weakName, mastery) {
  return `你在「${weakName}」掌握度 ${mastery}，本次推荐 ${candidate.difficultyLabel} 难度的《${candidate.title}》（该知识点已练习 ${candidate.practiced || 0}/${candidate.total || 0} 题）`;
}

router.post('/profile/recommend/generate', auth.authMiddleware, auth.requirePerm('pf:recommend'), wrap((req, res) => {
  const memberId = req.body.member_id || req.user.memberId;
  if (!memberId) throw new ApiError('缺少会员', 40103);
  const cap = db.get('SELECT * FROM pf_capability WHERE member_id=? AND is_deleted=0 ORDER BY id DESC LIMIT 1', [memberId])
    || {};
  let weak = db.jsonCol(cap, 'weak_points', []);
  if (!weak.length) weak = Object.entries(computeMastery(memberId).dims).map(([name, v]) => ({ name, id: v.id, mastery: v.mastery })).sort((a, b) => a.mastery - b.mastery).slice(0, 3);
  const count = Math.min(Number(req.body.count || 5), 20);
  const done = new Set(db.all(`SELECT ti.problem_id FROM trn_assignment a JOIN trn_task_item ti ON ti.task_id=a.task_id
      WHERE a.member_id=? AND a.status='done' AND ti.problem_id IS NOT NULL`, [memberId]).map((r) => Number(r.problem_id)));
  const recommendedBefore = new Set(db.all('SELECT problem_id FROM pf_recommend WHERE member_id=?', [memberId]).map((r) => Number(r.problem_id)));
  const out = [];
  const label = { 1: '入门', 2: '校赛签到', 3: '区域赛中等', 4: '区域赛困难', 5: 'WorldFinal' };
  for (const w of weak) {
    if (out.length >= count) break;
    const kid = w.id || db.value('SELECT id FROM qb_knowledge WHERE name=?', [w.name]);
    let rows = kid ? db.all(`SELECT p.*, k.knowledge_id FROM qb_problem p
        JOIN qb_problem_knowledge k ON k.problem_id=p.id
        WHERE p.is_deleted=0 AND p.status='approved' AND k.knowledge_id=?
        ORDER BY CASE WHEN difficulty IN ('2','3') THEN 0 ELSE 1 END, p.wrong_rate DESC, p.id DESC LIMIT 12`, [kid]) : [];
    const before = out.length;
    for (const p of rows) {
      if (out.length >= count) break;
      if (done.has(Number(p.id)) || recommendedBefore.has(Number(p.id))) continue;
      const item = { ...p, difficultyLabel: label[String(p.difficulty)] || p.difficulty, practiced: 0, total: 0 };
      const id = db.insert('pf_recommend', { member_id: memberId, problem_id: p.id, knowledge_id: kid || null,
        reason: explain(item, w.name, w.mastery), score: Number((100 - w.mastery).toFixed(1)), status: 'unseen' }, req.user);
      recommendedBefore.add(Number(p.id));
      out.push({ id, problem: { id: p.id, code: p.code, title: p.title, difficulty: item.difficultyLabel, judge_link: p.judge_link },
        knowledge: w.name, mastery: w.mastery, reason: explain(item, w.name, w.mastery) });
    }
    if (out.length === before) {
      // 兜底：该薄弱点的题都已练过/已推过，退而推荐同知识点的「温故题」，保证推荐不为空
      const extra = db.all(`SELECT p.*, k.knowledge_id FROM qb_problem p
          JOIN qb_problem_knowledge k ON k.problem_id=p.id
          WHERE p.is_deleted=0 AND p.status='approved' AND k.knowledge_id=?
          ORDER BY p.wrong_rate DESC, p.id DESC LIMIT 6`, [kid]);
      const pool = extra.length ? extra : db.all(`SELECT p.*, NULL AS knowledge_id FROM qb_problem p
          WHERE p.is_deleted=0 AND p.status='approved' ORDER BY p.wrong_rate DESC, p.id DESC LIMIT 6`);
      for (const p of pool) {
        if (out.length >= count) break;
        if (recommendedBefore.has(Number(p.id))) continue;
        const item = { ...p, difficultyLabel: label[String(p.difficulty)] || p.difficulty, practiced: 1, total: 1 };
        const id = db.insert('pf_recommend', { member_id: memberId, problem_id: p.id, knowledge_id: kid || null,
          reason: `「${w.name}」掌握度 ${w.mastery}，该知识点新题已刷完，推荐复盘《${p.title}》（${item.difficultyLabel}）`,
          score: Number((100 - w.mastery).toFixed(1)), status: 'unseen' }, req.user);
        recommendedBefore.add(Number(p.id));
        out.push({ id, problem: { id: p.id, code: p.code, title: p.title, difficulty: item.difficultyLabel, judge_link: p.judge_link },
          knowledge: w.name, mastery: w.mastery, reason: `「${w.name}」掌握度 ${w.mastery}，该知识点新题已刷完，推荐复盘《${p.title}》（${item.difficultyLabel}）` });
      }
    }
  }
  audit.log(req.user, 'GENERATE_RECOMMEND', 'recommend', memberId, { summary: `生成 ${out.length} 条推题（依据薄弱点：${weak.map((x) => x.name).join('/')}）` }, req);
  return ok(res, { weakPoints: weak, list: out, note: '规则引擎可解释推荐：薄弱知识点 + 未练过 + 难度分层' });
}));

router.get('/profile/recommendations', auth.authMiddleware, wrap((req, res) => {
  const privileged = ['super_admin', 'coach', 'president'].includes(req.user.role);
  const memberId = privileged && req.query.memberId ? Number(req.query.memberId) : req.user.memberId;
  if (!memberId) throw new ApiError('当前账号未绑定会员', 40104);
  const result = db.page('pf_recommend', { where: ['member_id=?'], params: [memberId], order: 'score DESC, id DESC', query: req.query });
  result.list = result.list.map((r) => ({ ...r, problem: db.get('SELECT id,code,title,difficulty,judge_link FROM qb_problem WHERE id=?', [r.problem_id]), knowledgeName: db.value('SELECT name FROM qb_knowledge WHERE id=?', [r.knowledge_id]) }));
  return ok(res, result);
}));

router.post('/profile/recommendations/:id/adopt', auth.authMiddleware, wrap((req, res) => {
  const r = one(db.get('SELECT * FROM pf_recommend WHERE id=?', [req.params.id]));
  if (Number(r.member_id) !== Number(req.user.memberId) && !['super_admin', 'coach', 'president'].includes(req.user.role)) {
    throw new ApiError('只能处理自己的推荐', 40306, 403);
  }
  db.update('pf_recommend', r.id, { status: req.body.status || 'assigned', adopted_by: req.user.name }, req.user);
  if ((req.body.status || 'assigned') === 'assigned' && req.body.task_id) {
    db.insert('trn_task_item', { task_id: req.body.task_id, problem_id: r.problem_id, knowledge_id: r.knowledge_id, required: 0, sort: 99 }, req.user);
  }
  return ok(res, { id: r.id, status: req.body.status || 'assigned' });
}));

/** 会员个人总览（画像 + 我的数据） */
router.get('/profile/me', auth.authMiddleware, wrap((req, res) => {
  const memberId = req.user.memberId;
  if (!memberId) return ok(res, { member: null, note: '当前账号为管理员账号，未绑定会员' });
  const m = db.get('SELECT * FROM mem_member WHERE id=?', [memberId]);
  return ok(res, {
    member: { id: m.id, code: m.code, name: m.name, member_type: m.member_type, member_status: m.member_status, dept: db.value('SELECT name FROM org_dept WHERE id=?', [m.dept_id]), tags: m.tags, rating: m.rating },
    myTasks: { pending: Number(db.value("SELECT COUNT(*) AS c FROM trn_assignment WHERE member_id=? AND status!='done'", [memberId]) || 0), done: Number(db.value("SELECT COUNT(*) AS c FROM trn_assignment WHERE member_id=? AND status='done'", [memberId]) || 0) },
    unread: Number(db.value('SELECT COUNT(*) AS c FROM ntf_message WHERE member_id=? AND is_read=0 AND is_deleted=0', [memberId]) || 0),
    myAppeals: db.all('SELECT * FROM mem_appeal WHERE member_id=? AND is_deleted=0 ORDER BY id DESC LIMIT 5', [memberId]),
    myTeams: db.all(`SELECT t.name, t.status, tm.seat FROM team_member tm JOIN team_team t ON t.id=tm.team_id
        WHERE tm.member_id=? AND tm.status='active'`, [memberId]),
    rewardPunish: db.all('SELECT type,title,score_extra,status FROM asm_reward_punish WHERE member_id=? AND is_deleted=0 ORDER BY id DESC LIMIT 10', [memberId]),
  });
}));

module.exports = router;
module.exports.MBTI_QUESTIONS = MBTI_QUESTIONS;
module.exports.computeMastery = computeMastery;
