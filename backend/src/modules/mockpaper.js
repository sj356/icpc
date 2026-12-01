/**
 * 题库域增强：模拟赛套题（组卷 / 定时开放 / 封榜 / 榜单 / 赛后复盘）
 * 来源：学习通主题讨论 2 —— 组卷与模拟赛封榜 11/47 楼、定时下发与有效期 12/47 楼
 * 实现口径：套题发布后生成 trn_task(task_type=mock) + trn_task_item + trn_assignment，
 * 答题数据直接复用训练域，不另建答题记录表，因此与 /training/ranking 天然打通。
 */
const express = require('express');
const db = require('../core/db');
const { ok, wrap, required, one, csv, ApiError } = require('../core/http');
const auth = require('../core/auth');
const audit = require('../core/audit');
const dict = require('../core/dict');

const router = express.Router();
const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const isManager = (user) => auth.roleCan(user.role, 'qb:create') || auth.roleCan(user.role, 'trn:assign');

function loadPaper(id) {
  return one(db.get('SELECT * FROM qb_mock_paper WHERE id=? AND is_deleted=0', [id]), '套题不存在');
}

function paperView(row) {
  const items = Number(db.value('SELECT COUNT(*) AS c FROM qb_mock_paper_item WHERE paper_id=? AND is_deleted=0', [row.id]) || 0);
  const assigned = row.task_id ? Number(db.value('SELECT COUNT(*) AS c FROM trn_assignment WHERE task_id=? AND is_deleted=0', [row.task_id]) || 0) : 0;
  const done = row.task_id ? Number(db.value("SELECT COUNT(*) AS c FROM trn_assignment WHERE task_id=? AND status='done' AND is_deleted=0", [row.task_id]) || 0) : 0;
  return {
    ...row,
    problem_count: items,
    total_score: Number(row.total_score || db.value('SELECT COALESCE(SUM(score),0) AS s FROM qb_mock_paper_item WHERE paper_id=? AND is_deleted=0', [row.id]) || 0),
    participants: assigned, finished: done,
    paperTypeLabel: dict.dictLabel('paper_type', row.paper_type),
    statusLabel: dict.dictLabel('paper_status', row.status),
    pickModeLabel: dict.dictLabel('pick_mode', row.pick_mode),
    progress: assigned ? Number((done / assigned * 100).toFixed(1)) : 0,
  };
}

/* --------------------------------------------------------------- 套题 CRUD */

router.get('/mock-papers', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  let sql = 'SELECT * FROM qb_mock_paper WHERE is_deleted=0';
  const params = [];
  if (req.query.status) { sql += ' AND status = ?'; params.push(String(req.query.status)); dict.validate('paper_status', String(req.query.status)); }
  if (req.query.paperType) { sql += ' AND paper_type = ?'; params.push(String(req.query.paperType)); }
  if (req.query.keyword) { sql += ' AND name LIKE ?'; params.push(`%${req.query.keyword}%`); }
  const rows = db.all(`${sql} ORDER BY CASE status WHEN 'running' THEN 0 WHEN 'published' THEN 1 WHEN 'frozen' THEN 2 ELSE 3 END, id DESC`, params);
  return ok(res, { list: rows.map(paperView), total: rows.length });
}));

router.get('/mock-papers/:id', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  const p = loadPaper(req.params.id);
  const items = db.all(`SELECT i.id, i.sort, i.score, i.required, pr.id AS problem_id, pr.code, pr.title, pr.difficulty, pr.judge_link,
        (SELECT k.name FROM qb_problem_knowledge pk JOIN qb_knowledge k ON k.id=pk.knowledge_id
          WHERE pk.problem_id = pr.id AND pk.is_deleted=0 ORDER BY pk.is_primary DESC LIMIT 1) AS knowledge_name
      FROM qb_mock_paper_item i JOIN qb_problem pr ON pr.id = i.problem_id AND pr.is_deleted = 0
      WHERE i.paper_id = ? AND i.is_deleted = 0 ORDER BY i.sort, i.id`, [p.id]);
  const task = p.task_id ? db.get('SELECT * FROM trn_task WHERE id=?', [p.task_id]) : null;
  return ok(res, { ...paperView(p), items, task: task ? { id: task.id, code: task.code, title: task.title, deadline: task.deadline, status: task.status } : null });
}));

router.post('/mock-papers', auth.authMiddleware, auth.requirePerm('qb:create'), wrap((req, res) => {
  required(req.body, ['name']);
  dict.validate('paper_type', req.body.paper_type || 'weekly');
  dict.validate('pick_mode', req.body.pick_mode || 'manual');
  const val = (camel, snake) => (req.body[camel] !== undefined ? req.body[camel] : req.body[snake]);
  const freeze = Number(val('freezeAfterMin', 'freeze_after_min') || 0);
  const dur = Number(val('durationMin', 'duration_min') || 120);
  const startAt = val('startAt', 'start_at') || null;
  const endAt = val('endAt', 'end_at') || null;
  if (freeze < 0 || (freeze > 0 && freeze >= dur)) throw new ApiError('封榜时间需大于 0 且小于比赛时长', 40098);
  if (endAt && startAt && String(endAt) <= String(startAt)) throw new ApiError('结束时间需晚于开始时间', 40098);
  const id = db.insert('qb_mock_paper', {
    code: db.nextCode('qb_mock_paper', 'code', 'MP', 4), name: req.body.name,
    paper_type: req.body.paper_type || 'weekly', pick_mode: req.body.pick_mode || 'manual',
    duration_min: dur, freeze_after_min: freeze,
    start_at: startAt, end_at: endAt,
    scope_dept_id: val('scopeDeptId', 'scope_dept_id') ? Number(val('scopeDeptId', 'scope_dept_id')) : null,
    visibility: req.body.visibility || 'internal', status: 'draft', issue_note: val('issueNote', 'issue_note') || null,
  }, req.user);
  audit.log(req.user, 'CREATE', 'mockPaper', id, { after: { name: req.body.name } }, req);
  return ok(res, paperView(db.get('SELECT * FROM qb_mock_paper WHERE id=?', [id])));
}));

router.patch('/mock-papers/:id', auth.authMiddleware, auth.requirePerm('qb:create'), wrap((req, res) => {
  const p = loadPaper(req.params.id);
  if (['finished', 'archived'].includes(p.status)) throw new ApiError('已结束或归档的套题不可修改', 40097);
  const map = { name: 'name', paperType: 'paper_type', pickMode: 'pick_mode', durationMin: 'duration_min', freezeAfterMin: 'freeze_after_min', startAt: 'start_at', endAt: 'end_at', scopeDeptId: 'scope_dept_id', visibility: 'visibility', issueNote: 'issue_note' };
  const data = {};
  Object.entries(map).forEach(([k, col]) => { if (req.body[k] !== undefined) data[col] = req.body[k]; });
  if (data.paper_type) dict.validate('paper_type', data.paper_type);
  if (data.pick_mode) dict.validate('pick_mode', data.pick_mode);
  if (data.freeze_after_min !== undefined && data.freeze_after_min >= (data.duration_min || p.duration_min)) throw new ApiError('封榜时间需小于比赛时长', 40098);
  db.update('qb_mock_paper', p.id, data, req.user);
  return ok(res, paperView(db.get('SELECT * FROM qb_mock_paper WHERE id=?', [p.id])));
}));

router.delete('/mock-papers/:id', auth.authMiddleware, auth.requirePerm('qb:create'), wrap((req, res) => {
  const p = loadPaper(req.params.id);
  if (['published', 'running', 'frozen'].includes(p.status)) throw new ApiError('已发布的套题请先结束或归档再删除', 40097);
  db.tx(() => {
    db.all('SELECT id FROM qb_mock_paper_item WHERE paper_id=?', [p.id]).forEach((r) => db.softDelete('qb_mock_paper_item', r.id, req.user));
    db.softDelete('qb_mock_paper', p.id, req.user);
  });
  audit.log(req.user, 'DELETE', 'mockPaper', p.id, { before: { name: p.name } }, req);
  return ok(res, { id: p.id });
}));

/* ------------------------------------------------------------------ 选题 */

router.get('/mock-papers/:id/items', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  const p = loadPaper(req.params.id);
  return ok(res, db.all(`SELECT i.id, i.sort, i.score, i.required, pr.id AS problem_id, pr.code, pr.title, pr.difficulty, pr.wrong_rate
      FROM qb_mock_paper_item i JOIN qb_problem pr ON pr.id=i.problem_id WHERE i.paper_id=? AND i.is_deleted=0 ORDER BY i.sort, i.id`, [p.id]));
}));

router.post('/mock-papers/:id/items', auth.authMiddleware, auth.requirePerm('qb:create'), wrap((req, res) => {
  const p = loadPaper(req.params.id);
  if (p.status !== 'draft') throw new ApiError('套题发布后不能再改题', 40097);
  required(req.body, ['problem_id']);
  const pr = one(db.get('SELECT * FROM qb_problem WHERE id=? AND is_deleted=0', [req.body.problem_id]), '题目不存在');
  if (db.get('SELECT id FROM qb_mock_paper_item WHERE paper_id=? AND problem_id=? AND is_deleted=0', [p.id, pr.id])) throw new ApiError('该题已在套题中', 40096);
  const sort = Number(db.value('SELECT COALESCE(MAX(sort),0)+1 AS s FROM qb_mock_paper_item WHERE paper_id=?', [p.id]) || 1);
  const id = db.insert('qb_mock_paper_item', { paper_id: p.id, problem_id: pr.id, sort, score: Number(req.body.score || 100), required: req.body.required === 0 ? 0 : 1 }, req.user);
  db.update('qb_mock_paper', p.id, { total_score: Number(db.value('SELECT COALESCE(SUM(score),0) AS s FROM qb_mock_paper_item WHERE paper_id=? AND is_deleted=0', [p.id]) || 0) }, req.user);
  return ok(res, { id, problemCount: Number(db.value('SELECT COUNT(*) AS c FROM qb_mock_paper_item WHERE paper_id=? AND is_deleted=0', [p.id]) || 0) });
}));

router.patch('/mock-papers/items/:id', auth.authMiddleware, auth.requirePerm('qb:create'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM qb_mock_paper_item WHERE id=? AND is_deleted=0', [req.params.id]), '题目不在套题中');
  const p = loadPaper(row.paper_id);
  if (p.status !== 'draft') throw new ApiError('套题发布后不能再改题', 40097);
  const data = {};
  if (req.body.score !== undefined) data.score = Number(req.body.score);
  if (req.body.sort !== undefined) data.sort = Number(req.body.sort);
  if (req.body.required !== undefined) data.required = req.body.required ? 1 : 0;
  db.update('qb_mock_paper_item', row.id, data, req.user);
  db.update('qb_mock_paper', p.id, { total_score: Number(db.value('SELECT COALESCE(SUM(score),0) AS s FROM qb_mock_paper_item WHERE paper_id=? AND is_deleted=0', [p.id]) || 0) }, req.user);
  return ok(res, { id: row.id });
}));

router.delete('/mock-papers/items/:id', auth.authMiddleware, auth.requirePerm('qb:create'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM qb_mock_paper_item WHERE id=? AND is_deleted=0', [req.params.id]), '题目不在套题中');
  const p = loadPaper(row.paper_id);
  if (p.status !== 'draft') throw new ApiError('套题发布后不能再改题', 40097);
  db.softDelete('qb_mock_paper_item', row.id, req.user);
  db.update('qb_mock_paper', p.id, { total_score: Number(db.value('SELECT COALESCE(SUM(score),0) AS s FROM qb_mock_paper_item WHERE paper_id=? AND is_deleted=0', [p.id]) || 0) }, req.user);
  return ok(res, { id: row.id });
}));

/** 自动组卷：三种策略 —— auto（按知识点+难度配比）/ random（条件随机）/ wrongbook（从错题本抽） */
router.post('/mock-papers/:id/pick', auth.authMiddleware, auth.requirePerm('qb:create'), wrap((req, res) => {
  const p = loadPaper(req.params.id);
  if (p.status !== 'draft') throw new ApiError('套题发布后不能再组卷', 40097);
  const count = Math.min(Math.max(Number(req.body.count || 5), 1), 30);
  const strategy = req.body.strategy || p.pick_mode || 'manual';
  dict.validate('pick_mode', strategy);
  const chosen = [];
  let note = '';

  if (strategy === 'auto') {
    const ratio = req.body.difficultyRatio || { 1: 0.2, 2: 0.3, 3: 0.3, 4: 0.15, 5: 0.05 };
    Object.entries(ratio).forEach(([diff, frac]) => {
      const want = Math.round(count * Number(frac));
      if (!want) return;
      let sql = "SELECT id FROM qb_problem WHERE is_deleted=0 AND status='approved' AND difficulty=?";
      const params = [String(diff)];
      if (req.body.knowledgeIds && req.body.knowledgeIds.length) {
        sql += ' AND id IN (SELECT problem_id FROM qb_problem_knowledge WHERE is_deleted=0 AND knowledge_id IN (' + req.body.knowledgeIds.map(() => '?').join(',') + '))';
        params.push(...req.body.knowledgeIds.map(Number));
      }
      sql += ` AND id NOT IN (SELECT problem_id FROM qb_mock_paper_item WHERE paper_id=${p.id} AND is_deleted=0)
        ORDER BY (CASE WHEN usage_count > 0 THEN wrong_rate ELSE 0.3 END) DESC, RANDOM() LIMIT ?`;
      params.push(want);
      db.all(sql, params).forEach((r) => chosen.push({ ...r, reason: `难度 ${diff}` }));
    });
    note = `按难度配比 ${JSON.stringify(ratio)} 抽题`;
  } else if (strategy === 'random') {
    let sql = "SELECT id FROM qb_problem WHERE is_deleted=0 AND status='approved'";
    const params = [];
    if (req.body.difficulty) { sql += ' AND difficulty=?'; params.push(String(req.body.difficulty)); }
    if (req.body.origin) { sql += ' AND origin=?'; params.push(String(req.body.origin)); }
    if (req.body.tag) { sql += ' AND tags LIKE ?'; params.push(`%${req.body.tag}%`); }
    if (req.body.knowledgeIds && req.body.knowledgeIds.length) {
      sql += ' AND id IN (SELECT problem_id FROM qb_problem_knowledge WHERE is_deleted=0 AND knowledge_id IN (' + req.body.knowledgeIds.map(() => '?').join(',') + '))';
      params.push(...req.body.knowledgeIds.map(Number));
    }
    sql += ' AND id NOT IN (SELECT problem_id FROM qb_mock_paper_item WHERE paper_id=? AND is_deleted=0) ORDER BY RANDOM() LIMIT ?';
    params.push(p.id, count);
    db.all(sql, params).forEach((r) => chosen.push({ ...r, reason: '条件随机' }));
    note = '按筛选条件随机抽题';
  } else if (strategy === 'wrongbook') {
    const mid = Number(req.body.memberId || req.user.memberId || 0);
    if (!mid) throw new ApiError('从错题本组卷需要绑定会员', 40096);
    if (mid !== Number(req.user.memberId || -1) && !isManager(req.user)) throw new ApiError('无权使用他人错题本组卷', 40306, 403);
    const rows = db.all(`SELECT DISTINCT w.problem_id AS id FROM qb_wrong_book w JOIN qb_problem p ON p.id=w.problem_id AND p.is_deleted=0
        WHERE w.is_deleted=0 AND w.member_id=? AND w.is_mastered=0 ORDER BY w.wrong_count DESC, w.last_wrong_at DESC LIMIT ?`, [mid, count]);
    rows.forEach((r) => chosen.push({ ...r, reason: '本人高频错题' }));
    note = '从错题本未掌握题目中抽取';
  } else {
    throw new ApiError('人工选题请直接调用选题接口', 40096);
  }

  if (!chosen.length) throw new ApiError('按当前条件没抽到题，请放宽难度或知识点条件', 40096);
  const per = Math.floor((req.body.totalScore || 100) / chosen.length);
  const added = db.tx(() => chosen.map((c, i) => db.insert('qb_mock_paper_item', {
    paper_id: p.id, problem_id: c.id, sort: i + 1, score: per || 100, required: 1,
  }, req.user)));
  db.update('qb_mock_paper', p.id, {
    pick_mode: strategy,
    total_score: Number(db.value('SELECT COALESCE(SUM(score),0) AS s FROM qb_mock_paper_item WHERE paper_id=? AND is_deleted=0', [p.id]) || 0),
  }, req.user);
  audit.log(req.user, 'PICK', 'mockPaper', p.id, { summary: `${note}，新增 ${added.length} 题` }, req);
  return ok(res, { added: added.length, strategy, note, perScore: per || 100 });
}));

/* ------------------------------------------------------------ 发布与状态 */

router.post('/mock-papers/:id/publish', auth.authMiddleware, auth.requirePerm('qb:create'), wrap((req, res) => {
  const p = loadPaper(req.params.id);
  if (p.status !== 'draft') throw new ApiError('只有草稿状态可以发布', 40097);
  const items = db.all('SELECT * FROM qb_mock_paper_item WHERE paper_id=? AND is_deleted=0 ORDER BY sort', [p.id]);
  if (!items.length) throw new ApiError('套题还没有选题，无法发布', 40096);
  let memberIds = (req.body.memberIds || []).map(Number).filter(Boolean);
  if (!memberIds.length) {
    let sql = "SELECT id FROM mem_member WHERE is_deleted=0 AND member_status='active'";
    const params = [];
    const dept = req.body.scopeDeptId !== undefined ? req.body.scopeDeptId : p.scope_dept_id;
    if (dept) { sql += ' AND dept_id=?'; params.push(Number(dept)); }
    memberIds = db.all(sql, params).map((r) => Number(r.id));
  }
  if (!memberIds.length) throw new ApiError('没有可下发的在册会员', 40096);
  const start = p.start_at || now();
  const deadline = p.end_at || new Date(Date.now() + (p.duration_min || 120) * 60000).toISOString().slice(0, 19).replace('T', ' ');
  const out = db.tx(() => {
    const taskId = db.insert('trn_task', {
      code: db.nextCode('trn_task', 'code', 'TT', 5), title: `【模拟赛】${p.name}`, task_type: 'mock',
      start_at: start, deadline, required: 1, status: 'published', scope_dept_id: p.scope_dept_id,
    }, req.user);
    items.forEach((i) => db.insert('trn_task_item', { task_id: taskId, problem_id: i.problem_id, required: i.required, sort: i.sort }, req.user));
    memberIds.forEach((m) => db.insert('trn_assignment', { task_id: taskId, member_id: m, status: 'pending' }, req.user));
    db.update('qb_mock_paper', p.id, { status: 'published', task_id: taskId, scope_dept_id: p.scope_dept_id || null }, req.user);
    return taskId;
  });
  const notify = require('../core/notify');
  notify.push({ memberIds, title: `模拟赛《${p.name}》已发布`, content: `共 ${items.length} 题，限时 ${p.duration_min || 120} 分钟，截止 ${String(deadline).slice(0, 16)}。${p.issue_note || ''}`, msgType: 'task', bizRef: out, sender: req.user.name });
  audit.log(req.user, 'PUBLISH', 'mockPaper', p.id, { after: { taskId: out, members: memberIds.length }, summary: `发布模拟赛并下发 ${memberIds.length} 人` }, req);
  return ok(res, { id: p.id, taskId: out, problemCount: items.length, members: memberIds.length, start, deadline });
}));

/** 封榜：屏蔽他人提交明细，只留名次与本人成绩 */
router.post('/mock-papers/:id/freeze', auth.authMiddleware, auth.requirePerm('qb:create'), wrap((req, res) => {
  const p = loadPaper(req.params.id);
  if (!['published', 'running'].includes(p.status)) throw new ApiError('只有已发布或进行中的套题可以封榜', 40097);
  db.update('qb_mock_paper', p.id, { status: 'frozen' }, req.user);
  audit.log(req.user, 'FREEZE', 'mockPaper', p.id, { summary: '封榜，隐藏他人提交明细' }, req);
  return ok(res, { id: p.id, status: 'frozen', at: now() });
}));

router.post('/mock-papers/:id/unfreeze', auth.authMiddleware, auth.requirePerm('qb:create'), wrap((req, res) => {
  const p = loadPaper(req.params.id);
  if (p.status !== 'frozen') throw new ApiError('当前不是封榜状态', 40097);
  db.update('qb_mock_paper', p.id, { status: 'running' }, req.user);
  return ok(res, { id: p.id, status: 'running' });
}));

router.post('/mock-papers/:id/status', auth.authMiddleware, auth.requirePerm('qb:create'), wrap((req, res) => {
  required(req.body, ['status']);
  dict.validate('paper_status', req.body.status);
  const p = loadPaper(req.params.id);
  const allow = { draft: ['published'], published: ['running', 'frozen'], running: ['frozen', 'finished'], frozen: ['running', 'finished'], finished: ['archived'] };
  if (!(allow[p.status] || []).includes(req.body.status)) throw new ApiError(`不允许从「${dict.dictLabel('paper_status', p.status)}」变为「${dict.dictLabel('paper_status', req.body.status)}」`, 40097);
  db.update('qb_mock_paper', p.id, { status: req.body.status }, req.user);
  if (p.task_id && ['finished', 'archived'].includes(req.body.status)) db.update('trn_task', p.task_id, { status: 'closed' }, req.user);
  audit.log(req.user, 'UPDATE_STATUS', 'mockPaper', p.id, { before: { status: p.status }, after: { status: req.body.status } }, req);
  return ok(res, { id: p.id, status: req.body.status });
}));

/* ---------------------------------------------------------------- 榜单 */

function buildBoard(p, viewerMemberId, canSeeAll) {
  if (!p.task_id) return { rows: [], note: '套题尚未发布，无榜单数据' };
  const rows = db.all(`SELECT a.member_id, m.name, m.dept_id, d.name AS dept_name, a.status, a.submit_count, a.accepted_count, a.score, a.done_at
      FROM trn_assignment a JOIN mem_member m ON m.id = a.member_id AND m.is_deleted = 0
      LEFT JOIN org_dept d ON d.id = m.dept_id
      WHERE a.task_id = ? AND a.is_deleted = 0`, [p.task_id]);
  const items = Number(db.value('SELECT COUNT(*) AS c FROM qb_mock_paper_item WHERE paper_id=? AND is_deleted=0', [p.id]) || 0);
  const ranked = rows.map((r) => {
    const solved = Number(r.accepted_count || 0);
    const penalty = Math.max(Number(r.submit_count || 0) - solved, 0) * 20;
    const elapsed = r.done_at ? Math.round((Date.parse(r.done_at) - Date.parse(p.start_at || p.created_at)) / 60000) : null;
    return {
      member_id: r.member_id, name: r.name, dept: r.dept_name, status: r.status,
      solved, submissions: Number(r.submit_count || 0), penalty,
      score: r.score !== null && r.score !== undefined ? Number(r.score) : Math.max(solved * 100 - penalty, 0),
      elapsedMin: elapsed, done_at: r.done_at,
    };
  }).sort((a, b) => b.solved - a.solved || b.score - a.score || (a.elapsedMin === null ? 1e9 : a.elapsedMin) - (b.elapsedMin === null ? 1e9 : b.elapsedMin));
  let mine = null;
  const shown = ranked.map((r, i) => {
    const row = { rank: i + 1, solved: r.solved, score: r.score };
    const self = Number(r.member_id) === Number(viewerMemberId);
    if (self) { mine = { ...r, rank: i + 1, total: ranked.length }; row.you = true; }
    if (canSeeAll) Object.assign(row, { member_id: r.member_id, name: r.name, dept: r.dept, submissions: r.submissions, penalty: r.penalty, elapsedMin: r.elapsedMin, done_at: r.done_at, status: r.status });
    else if (!self) Object.assign(row, { name: '已隐藏', member_id: null });
    return row;
  });
  return {
    rows: shown, total: ranked.length, problemCount: items, myRank: mine,
    frozen: p.status === 'frozen',
    note: p.status === 'frozen' ? '已封榜：仅显示名次与通过题数，明细在解除封榜或结束后公开' : '排名口径：通过题数 → 得分（100 分/题 − 20 分/次罚时）→ 用时空者靠前',
  };
}

router.get('/mock-papers/:id/leaderboard', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  const p = loadPaper(req.params.id);
  // 封榜语义：对所有人隐藏他人明细，仅超管可穿透；赛后（finished/archived）自动公开
  const canSeeAll = req.user.role === 'super_admin' || (p.status !== 'frozen' && (isManager(req.user) || ['finished', 'archived'].includes(p.status)));
  return ok(res, buildBoard(p, req.user.memberId, canSeeAll));
}));

router.get('/mock-papers/:id/export', auth.authMiddleware, auth.requirePerm('qb:export'), wrap((req, res) => {
  const p = loadPaper(req.params.id);
  const board = buildBoard(p, req.user.memberId, true);
  return csv(res, `mock_${p.code}.csv`, [
    { key: 'rank', label: '名次' }, { key: 'name', label: '姓名' }, { key: 'dept', label: '部门' },
    { key: 'solved', label: '通过题数' }, { key: 'submissions', label: '提交次数' }, { key: 'penalty', label: '罚时分' },
    { key: 'score', label: '得分' }, { key: 'elapsedMin', label: '用时(分钟)' }, { key: 'done_at', label: '完成时间' },
  ], board.rows);
}));

/** 赛后复盘：每题通过率与区分度，用于反哺难度校准 */
router.get('/mock-papers/:id/stats', auth.authMiddleware, auth.requirePerm('qb:read'), wrap((req, res) => {
  const p = loadPaper(req.params.id);
  const items = db.all(`SELECT i.problem_id AS id, pr.code, pr.title, pr.difficulty, i.score
      FROM qb_mock_paper_item i JOIN qb_problem pr ON pr.id=i.problem_id
      WHERE i.paper_id=? AND i.is_deleted=0 ORDER BY i.sort`, [p.id]);
  const total = p.task_id ? Number(db.value('SELECT COUNT(*) AS c FROM trn_assignment WHERE task_id=? AND is_deleted=0', [p.task_id]) || 0) : 0;
  return ok(res, {
    paper: { id: p.id, name: p.name, code: p.code, status: p.status, participants: total, durationMin: p.duration_min },
    problems: items.map((r) => {
      const solved = p.task_id ? Number(db.value('SELECT COUNT(*) AS c FROM trn_assignment WHERE task_id=? AND accepted_count>0 AND is_deleted=0', [p.task_id]) || 0) : 0;
      return { ...r, difficultyLabel: dict.dictLabel('difficulty', r.difficulty), solved, tried: total, passRate: total ? Number((solved / total * 100).toFixed(1)) : null, zeroScore: total ? total - solved : null };
    }),
    note: '通过率可作为难度校准的输入（见难度校准页）',
  });
}));

module.exports = router;
