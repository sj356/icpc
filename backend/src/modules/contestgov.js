/**
 * W16 校赛域增强（来源：学习通《UML与软件工程建模》主题讨论 5「5、校赛管理」，49 条回复）
 *   ① 赛事定向通知与已读回执    8 楼等提及（通知域此前只有集训有）
 *   ② 赛前命题 → 评审 → 封存 → 解密 → 回流题库   003 条被几乎每层反复细化
 *   ③ 赛事角色与人员排班        第 5/8/21/23/24/26/29/41 楼：评委、裁判、监考、签到组、志愿者
 *   ④ 奖项比例规则 + 成绩回写会员档案   第 8/23/26/38 楼
 *   ⑤ 成绩公示与异议期          第 24/26 楼
 *   ⑥ 获奖证书与在线核验        第 26 楼「带编号和二维码，可扫码验真」
 *   ⑦ 赛事模板复用              第 30/50 楼
 *   ⑧ 赛中异常与重判工单        第 23/38/43 楼
 *   ⑨ 现场签到与签到码          第 24 楼（座位分配按第 33 楼意见不做）
 *   ⑩ 滚榜数据                  第 24/41 楼（只做只读页，不做大屏推流）
 *   ⑪ 查重结果导入              第 26/27/44 楼：不自研查重算法，只接收外部工具结果
 *
 * 设计取舍（与讨论区共识一致）：
 *  - 不自研评测机/判题内核，提交与判题仍对接外部 OJ，本模块只做赛务编排；
 *  - 题目正文、测试数据、题解一律以「引用」形式登记（statement_ref/data_ref/solution_ref），
 *    系统不存大文件，赛后按引用回流题库；
 *  - 证书只生成编号 + 校验码 + 二维码载荷，导出 PDF，不做电子签章与实体打印；
 *  - 评奖按比例自动建议并可人工复核，小规模赛事（队伍数 < min_teams）只评一等奖，避免人人有奖。
 */
const crypto = require('crypto');
const express = require('express');
const db = require('../core/db');
const { ok, wrap, required, one, ApiError, pick } = require('../core/http');
const auth = require('../core/auth');
const audit = require('../core/audit');
const dict = require('../core/dict');
const notify = require('../core/notify');

const router = express.Router();
const nowStr = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const today = () => new Date().toISOString().slice(0, 10);
const pj = (v, dft) => { try { return v ? JSON.parse(v) : (dft === undefined ? null : dft); } catch (_) { return dft === undefined ? null : dft; } };
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

function contestOf(id) {
  return one(db.get('SELECT * FROM ct_contest WHERE id=? AND is_deleted=0', [id]), '赛事不存在');
}
function problemOf(id) {
  return one(db.get('SELECT * FROM ct_problem WHERE id=? AND is_deleted=0', [id]), '赛题不存在');
}
function publicityOf(id) {
  return one(db.get('SELECT * FROM ct_publicity WHERE id=? AND is_deleted=0', [id]), '公示记录不存在');
}

/** 参赛人员（报名通过）：个人报名取 member_id，队伍报名展开 snapshot */
function participantIds(contestId) {
  const ids = new Set();
  db.all("SELECT member_id, snapshot FROM ct_registration WHERE contest_id=? AND apply_status='approved' AND is_deleted=0", [contestId])
    .forEach((r) => {
      if (r.member_id) ids.add(r.member_id);
      pj(r.snapshot, []).forEach((s) => { if (s && s.id) ids.add(s.id); });
    });
  return [...ids];
}

function teamOfMember(contestId, memberId) {
  const rows = db.all("SELECT team_id, snapshot FROM ct_registration WHERE contest_id=? AND apply_status='approved' AND team_id IS NOT NULL AND is_deleted=0", [contestId]);
  const hit = rows.find((r) => pj(r.snapshot, []).some((s) => s && s.id === memberId));
  return hit ? hit.team_id : null;
}

/** 通知回执统计：一条公告对应 N 条站内信，biz_ref 统一为 ctnotice:<id> */
function receiptOf(noticeId) {
  const ref = `ctnotice:${noticeId}`;
  const rows = db.all("SELECT is_read, member_id FROM ntf_message WHERE biz_ref=? AND is_deleted=0", [ref]);
  const read = rows.filter((r) => Number(r.is_read) === 1).length;
  return { total: rows.length, read, unread: rows.length - read, rate: rows.length ? Number((read / rows.length * 100).toFixed(1)) : 0 };
}

/* ==================================================== ① 赛事定向通知 */

/** 收件人解析：all 全体参赛 / team 指定队伍 / member 指定人 / role 工作人员角色 */
function noticeRecipients(contestId, target, targetValue) {
  const arr = Array.isArray(targetValue) ? targetValue : (pj(targetValue, []) || []);
  if (target === 'member') return [...new Set(arr.map(Number).filter(Boolean))];
  if (target === 'team') {
    const teamIds = arr.map(Number).filter(Boolean);
    if (!teamIds.length) throw new ApiError('按队伍定向时必须提供 target_value（队伍 id 数组）', 40170);
    const ids = new Set();
    db.all(`SELECT snapshot FROM ct_registration WHERE contest_id=? AND team_id IN (${teamIds.map(() => '?').join(',')}) AND is_deleted=0`,
      [contestId, ...teamIds]).forEach((r) => pj(r.snapshot, []).forEach((s) => { if (s && s.id) ids.add(s.id); }));
    return [...ids];
  }
  if (target === 'role') {
    const roles = Array.isArray(targetValue) ? targetValue.map(String) : String(targetValue || '').split(',').filter(Boolean);
    if (!roles.length) throw new ApiError('按角色定向时必须提供 target_value（角色码）', 40171);
    return db.all(`SELECT DISTINCT member_id FROM ct_role WHERE contest_id=? AND role IN (${roles.map(() => '?').join(',')}) AND is_deleted=0`,
      [contestId, ...roles]).map((r) => r.member_id).filter(Boolean);
  }
  return participantIds(contestId);
}

router.get('/contests/:id/notices', auth.authMiddleware, auth.requirePerm('ct:read'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const rows = db.all('SELECT * FROM ct_notice WHERE contest_id=? AND is_deleted=0 ORDER BY id DESC', [c.id]);
  return ok(res, rows.map((n) => ({
    ...n, typeLabel: dict.dictLabel('ct_notice_type', n.notice_type), levelLabel: dict.dictLabel('ct_notice_level', n.level),
    targetLabel: dict.dictLabel('ct_notice_target', n.target), receipt: receiptOf(n.id),
  })));
}));

router.post('/contests/:id/notices', auth.authMiddleware, auth.requirePerm('ct:notice'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  required(req.body, ['title', 'content']);
  if (req.body.notice_type) dict.validate('ct_notice_type', req.body.notice_type);
  if (req.body.level) dict.validate('ct_notice_level', req.body.level);
  const target = req.body.target || 'all';
  dict.validate('ct_notice_target', target);
  const ids = noticeRecipients(c.id, target, req.body.target_value);
  if (!ids.length) throw new ApiError('当前定向范围内没有参赛人员，通知未发送', 40180);
  const data = {
    contest_id: c.id, title: req.body.title, content: req.body.content,
    notice_type: req.body.notice_type || 'normal', level: req.body.level || 'normal',
    target, target_value: req.body.target_value ? JSON.stringify(req.body.target_value) : null,
    need_ack: req.body.need_ack ? 1 : 0, publisher: req.user.name, published_at: nowStr(),
    total_count: ids.length, read_count: 0,
  };
  const id = db.insert('ct_notice', data, req.user);
  const pushed = notify.push({
    memberIds: ids, title: `【${c.name}】${data.title}`, content: data.content,
    msgType: 'contest', bizRef: `ctnotice:${id}`, sender: req.user.name,
  });
  audit.log(req.user, 'CREATE', 'contest_notices', id, { after: { ...data, target_value: undefined }, summary: `推送公告给 ${pushed} 人` }, req);
  return ok(res, { id, recipients: pushed, needAck: !!data.need_ack });
}));

/** 学员视角：我收到的赛事公告（静态路径放在 :id 之前注册） */
router.get('/my/contest-notices', auth.authMiddleware, wrap((req, res) => {
  const memberId = req.user.memberId;
  const rows = db.all(`SELECT n.id AS message_id, n.title, n.content, n.is_read, n.read_at, n.created_at,
        cn.id AS notice_id, cn.contest_id, cn.level, cn.need_ack, cn.publisher, cn.published_at, c.name AS contest_name
      FROM ntf_message n JOIN ct_notice cn ON cn.id = CAST(REPLACE(n.biz_ref,'ctnotice:','') AS INTEGER)
      JOIN ct_contest c ON c.id = cn.contest_id
      WHERE n.msg_type='contest' AND n.biz_ref LIKE 'ctnotice:%' AND n.member_id=? ORDER BY n.is_read, n.id DESC LIMIT 60`, [memberId]);
  const list = rows.map((r) => ({ ...r, levelLabel: dict.dictLabel('ct_notice_level', r.level) }));
  return ok(res, { list, count: list.length, unread: list.filter((r) => !r.is_read).length });
}));

router.post('/contest-notices/:nid/ack', auth.authMiddleware, wrap((req, res) => {
  const row = one(db.get('SELECT * FROM ct_notice WHERE id=? AND is_deleted=0', [req.params.nid]));
  const msg = db.get("SELECT * FROM ntf_message WHERE biz_ref=? AND member_id=? AND is_deleted=0", [`ctnotice:${row.id}`, req.user.memberId]);
  if (!msg) throw new ApiError('你没有收到这条公告', 40405, 404);
  if (Number(msg.is_read) === 0) {
    db.update('ntf_message', msg.id, { is_read: 1, read_at: nowStr() }, req.user);
    db.update('ct_notice', row.id, { read_count: receiptOf(row.id).read }, req.user);
  }
  return ok(res, { noticeId: row.id, ack: true, receipt: receiptOf(row.id) });
}));

router.get('/contest-notices/:nid/readers', auth.authMiddleware, auth.requirePerm('ct:notice'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM ct_notice WHERE id=? AND is_deleted=0', [req.params.nid]));
  const list = db.all(`SELECT n.member_id, n.is_read, n.read_at, m.name, m.code
      FROM ntf_message n LEFT JOIN mem_member m ON m.id=n.member_id
      WHERE n.biz_ref=? AND n.is_deleted=0 ORDER BY n.is_read, m.code`, [`ctnotice:${row.id}`]);
  return ok(res, { notice: { ...row, receipt: receiptOf(row.id) }, list });
}));

router.post('/contest-notices/:nid/remind', auth.authMiddleware, auth.requirePerm('ct:notice'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM ct_notice WHERE id=? AND is_deleted=0', [req.params.nid]));
  const unread = db.all("SELECT member_id FROM ntf_message WHERE biz_ref=? AND is_read=0 AND is_deleted=0", [`ctnotice:${row.id}`]).map((r) => r.member_id);
  const pushed = notify.push({
    memberIds: unread, title: `【催办】${row.title}`, content: `这是一条催办提醒，请尽快查看并确认：${row.content}`,
    msgType: 'contest', bizRef: `ctnotice:${row.id}:remind`, sender: req.user.name,
  });
  db.update('ct_notice', row.id, { remind_count: Number(row.remind_count || 0) + 1 }, req.user);
  audit.log(req.user, 'REMIND', 'contest_notices', row.id, { summary: `催办 ${pushed} 人` }, req);
  return ok(res, { id: row.id, reminded: pushed });
}));

/* ==================================================== ② 命题 / 评审 / 封存 */

router.get('/contest-proposers', auth.authMiddleware, auth.requirePerm('ct:read'), wrap((req, res) => {
  const rows = db.all(`SELECT p.*, m.name, m.code, m.grade FROM ct_proposer p LEFT JOIN mem_member m ON m.id=p.member_id
      WHERE p.is_deleted=0 ORDER BY p.level DESC, p.credit_count DESC`);
  return ok(res, rows.map((r) => ({ ...r, levelLabel: dict.dictLabel('ct_proposer_level', r.level) })));
}));

router.post('/contest-proposers', auth.authMiddleware, auth.requirePerm('ct:propose'), wrap((req, res) => {
  required(req.body, ['member_id']);
  one(db.get('SELECT id FROM mem_member WHERE id=? AND is_deleted=0', [req.body.member_id]), '会员不存在');
  if (db.get('SELECT id FROM ct_proposer WHERE member_id=? AND is_deleted=0', [req.body.member_id])) throw new ApiError('该成员已在命题人库', 40181);
  const data = pick(req.body, ['member_id', 'expertise', 'level', 'contact', 'remark']);
  data.level = data.level || 'normal';
  dict.validate('ct_proposer_level', data.level);
  data.nda_signed = req.body.nda_signed ? 1 : 0;
  data.nda_at = req.body.nda_signed ? nowStr() : null;
  const id = db.insert('ct_proposer', data, req.user);
  audit.log(req.user, 'CREATE', 'contest_proposers', id, { after: data }, req);
  return ok(res, { id });
}));

router.patch('/contest-proposers/:id', auth.authMiddleware, auth.requirePerm('ct:propose'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM ct_proposer WHERE id=? AND is_deleted=0', [req.params.id]), '命题人不存在');
  const data = pick(req.body, ['expertise', 'level', 'contact', 'remark']);
  if (data.level) dict.validate('ct_proposer_level', data.level);
  if (req.body.nda_signed !== undefined) { data.nda_signed = req.body.nda_signed ? 1 : 0; data.nda_at = req.body.nda_signed ? (row.nda_at || nowStr()) : null; }
  db.update('ct_proposer', row.id, data, req.user);
  return ok(res, { id: row.id });
}));

router.get('/contests/:id/problems', auth.authMiddleware, auth.requirePerm('ct:read'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const where = ['contest_id=?', 'is_deleted=0']; const params = [c.id];
  if (req.query.status) { where.push('status=?'); params.push(req.query.status); }
  const rows = db.all(`SELECT * FROM ct_problem WHERE ${where.join(' AND ')} ORDER BY code`, params);
  const maySee = auth.roleCan(req.user.role, 'ct:propose');
  return ok(res, rows.map((p) => {
    const sealed = p.seal_status === 'sealed';
    const visible = !sealed || maySee;
    const base = {
      ...p,
      statusLabel: dict.dictLabel('ct_problem_status', p.status), sealLabel: dict.dictLabel('ct_seal_status', p.seal_status),
      difficultyLabel: dict.dictLabel('difficulty', p.difficulty),
      // 保密口径：封存期间题面/数据/题解引用与命题人姓名一律不下发（不是只给个 false 标记）
      statementVisible: visible,
      reviewCount: Number(db.value('SELECT COUNT(*) AS c FROM ct_problem_review WHERE problem_id=? AND is_deleted=0', [p.id]) || 0),
    };
    if (!visible) { base.statement_ref = null; base.data_ref = null; base.solution_ref = null; base.proposer_name = null; }
    return base;
  }));
}));

router.post('/contests/:id/problems', auth.authMiddleware, auth.requirePerm('ct:propose'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  required(req.body, ['title']);
  const seq = Number(db.value('SELECT COUNT(*) AS c FROM ct_problem WHERE contest_id=? AND is_deleted=0', [c.id]) || 0);
  const code = req.body.code || LETTERS[Math.min(seq, 25)];
  if (db.get('SELECT id FROM ct_problem WHERE contest_id=? AND code=? AND is_deleted=0', [c.id, code])) throw new ApiError(`题号 ${code} 已存在`, 40182);
  const proposer = req.body.proposer_id ? db.get('SELECT * FROM ct_proposer WHERE id=? AND is_deleted=0', [req.body.proposer_id]) : null;
  const data = {
    contest_id: c.id, code, title: req.body.title,
    source: req.body.source || 'collect',
    proposer_id: proposer ? proposer.id : null,
    proposer_name: proposer ? db.value('SELECT name FROM mem_member WHERE id=?', [proposer.member_id]) : (req.user.name || null),
    difficulty: req.body.difficulty || '2', knowledge: req.body.knowledge || null,
    statement_ref: req.body.statement_ref || null, data_ref: req.body.data_ref || null, solution_ref: req.body.solution_ref || null,
    status: 'submitted', seal_status: 'open', note: req.body.note || null,
  };
  dict.validate('ct_problem_source', data.source);
  dict.validate('difficulty', data.difficulty);
  const id = db.insert('ct_problem', data, req.user);
  if (proposer) db.update('ct_proposer', proposer.id, { credit_count: Number(proposer.credit_count || 0) + 1 }, req.user);
  audit.log(req.user, 'CREATE', 'contest_problems', id, { after: data, summary: `征集赛题 ${code}` }, req);
  return ok(res, { id, code });
}));

router.patch('/contest-problems/:id', auth.authMiddleware, auth.requirePerm('ct:propose'), wrap((req, res) => {
  const p = problemOf(req.params.id);
  if (p.seal_status === 'sealed') throw new ApiError('题目已封存，赛前不可修改（如需变更先解密）', 40172);
  const data = pick(req.body, ['title', 'difficulty', 'knowledge', 'statement_ref', 'data_ref', 'solution_ref', 'note', 'source']);
  if (data.difficulty) dict.validate('difficulty', data.difficulty);
  if (data.source) dict.validate('ct_problem_source', data.source);
  db.update('ct_problem', p.id, data, req.user);
  audit.log(req.user, 'UPDATE', 'contest_problems', p.id, { after: data }, req);
  return ok(res, { id: p.id, status: p.status });
}));

router.post('/contest-problems/:id/review', auth.authMiddleware, auth.requirePerm('ct:propose'), wrap((req, res) => {
  const p = problemOf(req.params.id);
  required(req.body, ['verdict']);
  dict.validate('ct_review_verdict', req.body.verdict);
  if (['sealed', 'decrypted', 'published'].includes(p.status)) throw new ApiError('已封存/已公开的题目不能再评审', 40173);
  const round = Number(p.review_round || 0) + 1;
  const reviewerId = req.body.reviewer_member_id || req.user.memberId;
  const id = db.insert('ct_problem_review', {
    problem_id: p.id, round_no: round, reviewer_member_id: reviewerId, reviewer: req.user.name,
    verdict: req.body.verdict, score: req.body.score === undefined ? null : Number(req.body.score),
    comment: req.body.comment || null, reviewed_at: nowStr(),
  }, req.user);
  const next = req.body.verdict === 'pass' ? 'approved' : (req.body.verdict === 'revise' ? 'reviewing' : 'withdrawn');
  const avg = db.value('SELECT ROUND(AVG(score),2) AS a FROM ct_problem_review WHERE problem_id=? AND score IS NOT NULL AND is_deleted=0', [p.id]);
  db.update('ct_problem', p.id, { status: next, review_round: round, avg_score: avg }, req.user);
  audit.log(req.user, 'REVIEW', 'contest_problems', p.id, { after: { verdict: req.body.verdict, next, round }, summary: `第 ${round} 轮评审` }, req);
  return ok(res, { id: p.id, round, status: next, avgScore: avg });
}));

router.post('/contest-problems/:id/seal', auth.authMiddleware, auth.requirePerm('ct:propose'), wrap((req, res) => {
  const p = problemOf(req.params.id);
  if (!['approved', 'reviewing'].includes(p.status)) throw new ApiError('仅评审通过的题目可封存', 40174);
  const ids = db.all("SELECT id FROM ct_problem WHERE contest_id=? AND is_deleted=0 AND status NOT IN ('approved','reviewing','withdrawn','sealed','published')", [p.contest_id]).map((r) => r.id);
  if (ids.length) throw new ApiError(`还有 ${ids.length} 道题未定稿，不能只封存单题（请先完成评审或撤回）`, 40183);
  db.update('ct_problem', p.id, { status: 'sealed', seal_status: 'sealed', sealed_at: nowStr() }, req.user);
  audit.log(req.user, 'SEAL', 'contest_problems', p.id, { summary: '赛前封存' }, req);
  return ok(res, { id: p.id, code: p.code, status: 'sealed', sealedAt: nowStr() });
}));

/** 整卷封存：一次封存全部评审通过的题（校赛通常是赛前一次性锁卷） */
router.post('/contests/:id/problems/seal-all', auth.authMiddleware, auth.requirePerm('ct:propose'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const pend = db.all("SELECT id, code FROM ct_problem WHERE contest_id=? AND is_deleted=0 AND status NOT IN ('approved','reviewing','sealed','published')", [c.id]);
  if (pend.length) throw new ApiError(`有 ${pend.length} 道题未通过评审（${pend.map((x) => x.code).join('、')}），请先评审或撤回再锁卷`, 40183);
  const rows = db.all("SELECT id, code FROM ct_problem WHERE contest_id=? AND is_deleted=0 AND status IN ('approved','reviewing')", [c.id]);
  if (!rows.length) throw new ApiError('没有可封存的题目（可能已全部封存）', 40177);
  const t = nowStr();
  db.tx(() => rows.forEach((r) => {
    db.update('ct_problem', r.id, { status: 'sealed', seal_status: 'sealed', sealed_at: t }, req.user);
    audit.log(req.user, 'SEAL', 'contest_problems', r.id, { before: { status: 'approved' }, after: { status: 'sealed' }, summary: '整卷封存' }, req);
  }));
  audit.log(req.user, 'SEAL_ALL', 'contest_problems', c.id, { after: { count: rows.length }, summary: `整卷封存 ${rows.length} 题` }, req);
  return ok(res, { sealed: rows.length, codes: rows.map((r) => r.code), sealedAt: t });
}));

/** 整卷解密：赛后统一放卷，配合题解公开与回流 */
router.post('/contests/:id/problems/unseal-all', auth.authMiddleware, auth.requirePerm('ct:propose'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const rows = db.all("SELECT id, code FROM ct_problem WHERE contest_id=? AND is_deleted=0 AND seal_status='sealed'", [c.id]);
  if (!rows.length) throw new ApiError('该赛事没有已封存的题目', 40184);
  db.tx(() => rows.forEach((r) => {
    db.update('ct_problem', r.id, { status: 'decrypted', seal_status: 'open', unseal_at: nowStr() }, req.user);
    audit.log(req.user, 'UNSEAL', 'contest_problems', r.id, { before: { status: 'sealed' }, after: { status: 'decrypted' }, summary: '整卷解密' }, req);
  }));
  audit.log(req.user, 'UNSEAL_ALL', 'contest_problems', c.id, { after: { count: rows.length }, summary: `整卷解密 ${rows.length} 题` }, req);
  return ok(res, { decrypted: rows.length, codes: rows.map((r) => r.code) });
}));

router.post('/contest-problems/:id/unseal', auth.authMiddleware, auth.requirePerm('ct:propose'), wrap((req, res) => {
  const p = problemOf(req.params.id);
  if (p.seal_status !== 'sealed') throw new ApiError('该题目未封存', 40184);
  db.update('ct_problem', p.id, { status: 'decrypted', seal_status: 'open', unseal_at: nowStr() }, req.user);
  audit.log(req.user, 'UNSEAL', 'contest_problems', p.id, { summary: '赛后解密' }, req);
  return ok(res, { id: p.id, code: p.code, status: 'decrypted' });
}));

/** 赛后公开题解 + 一键回流题库（题库侧仍走审核，不直接入库） */
router.post('/contest-problems/:id/publish', auth.authMiddleware, auth.requirePerm('ct:propose'), wrap((req, res) => {
  const p = problemOf(req.params.id);
  if (!['decrypted', 'published'].includes(p.status)) throw new ApiError('请先解密再公开题解', 40175);
  let qbId = p.qb_problem_id;
  if (!qbId) {
    const seq = Number(db.value('SELECT COALESCE(MAX(id),0) AS m FROM qb_problem') || 0) + 1;
    qbId = db.insert('qb_problem', {
      code: `QBC${String(seq).padStart(4, '0')}`, title: p.title,
      origin: `校赛回流（${db.value('SELECT name FROM ct_contest WHERE id=?', [p.contest_id]) || '赛事'} ${p.code}）`,
      difficulty: p.difficulty, statement: p.solution_ref ? `题解引用：${p.solution_ref}` : (p.statement_ref || null),
      tags: p.knowledge, status: 'pending_review', submitter: p.proposer_name || req.user.name,
    }, req.user);
    db.update('ct_problem', p.id, { qb_problem_id: qbId }, req.user);
  }
  db.update('ct_problem', p.id, { status: 'published' }, req.user);
  audit.log(req.user, 'PUBLISH', 'contest_problems', p.id, { after: { qbId }, summary: '题解公开并回流题库' }, req);
  return ok(res, { id: p.id, status: 'published', qbProblemId: qbId });
}));

/* ==================================================== ③ 角色与人员排班 */

router.get('/contests/:id/roles', auth.authMiddleware, auth.requirePerm('ct:read'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const where = ['r.contest_id=?', 'r.is_deleted=0']; const params = [c.id];
  if (req.query.role) { where.push('r.role=?'); params.push(req.query.role); }
  const rows = db.all(`SELECT r.*, m.name, m.code, m.grade FROM ct_role r LEFT JOIN mem_member m ON m.id=r.member_id
      WHERE ${where.join(' AND ')} ORDER BY r.duty_date, r.role, m.code`, params);
  const byRole = {};
  rows.forEach((r) => { byRole[r.role] = (byRole[r.role] || 0) + 1; });
  return ok(res, {
    list: rows.map((r) => ({ ...r, roleLabel: dict.dictLabel('ct_role_type', r.role), slotLabel: r.slot ? dict.dictLabel('ct_role_slot', r.slot) : null, statusLabel: dict.dictLabel('ct_role_status', r.status) })),
    summary: Object.entries(byRole).map(([role, count]) => ({ role, roleLabel: dict.dictLabel('ct_role_type', role), count })),
  });
}));

function addRole(contestId, row, user) {
  required(row, ['member_id', 'role']);
  dict.validate('ct_role_type', row.role);
  if (row.slot) dict.validate('ct_role_slot', row.slot);
  one(db.get('SELECT id FROM mem_member WHERE id=? AND is_deleted=0', [row.member_id]), '会员不存在');
  const dutyDate = row.duty_date || null;
  const dup = db.get('SELECT id FROM ct_role WHERE contest_id=? AND member_id=? AND role=? AND IFNULL(duty_date,\'\')=? AND IFNULL(slot,\'\')=? AND is_deleted=0', [contestId, row.member_id, row.role, dutyDate || '', row.slot || '']);
  if (dup) throw new ApiError('同一人同一角色同一天同一时段已排班', 40185);
  return db.insert('ct_role', {
    contest_id: contestId, member_id: row.member_id, role: row.role, duty_date: dutyDate,
    slot: row.slot || null, station: row.station || null, contact: row.contact || null,
    status: 'assigned', remark: row.remark || null,
  }, user);
}

router.post('/contests/:id/roles', auth.authMiddleware, auth.requirePerm('ct:role'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const id = addRole(c.id, req.body, req.user);
  audit.log(req.user, 'CREATE', 'contest_roles', id, { after: pick(req.body, ['member_id', 'role', 'duty_date']), summary: '排班' }, req);
  return ok(res, { id });
}));

router.post('/contests/:id/roles/batch', auth.authMiddleware, auth.requirePerm('ct:role'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const rows = req.body.rows || [];
  if (!rows.length) throw new ApiError('rows 不能为空', 40176);
  const out = { created: 0, skipped: 0, errors: [] };
  db.tx(() => {
    rows.forEach((r, i) => {
      try { addRole(c.id, r, req.user); out.created += 1; } catch (e) {
        out.skipped += 1;
        if (out.errors.length < 5) out.errors.push({ index: i, member_id: r.member_id, role: r.role, msg: e.message || '非法行' });
      }
    });
  });
  audit.log(req.user, 'BATCH', 'contest_roles', c.id, { after: out, summary: `批量排班 ${out.created} 条` }, req);
  return ok(res, out);
}));

router.patch('/contest-roles/:id', auth.authMiddleware, auth.requirePerm('ct:role'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM ct_role WHERE id=? AND is_deleted=0', [req.params.id]), '排班记录不存在');
  const data = pick(req.body, ['duty_date', 'slot', 'station', 'contact', 'status', 'remark']);
  if (data.status) dict.validate('ct_role_status', data.status);
  if (data.slot) dict.validate('ct_role_slot', data.slot);
  db.update('ct_role', row.id, data, req.user);
  return ok(res, { id: row.id });
}));

router.delete('/contest-roles/:id', auth.authMiddleware, auth.requirePerm('ct:role'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM ct_role WHERE id=? AND is_deleted=0', [req.params.id]));
  db.softDelete('ct_role', row.id, req.user);
  return ok(res, { id: row.id, deleted: true });
}));

/** 我的排班（学员视角） */
router.get('/my/contest-roles', auth.authMiddleware, wrap((req, res) => {
  const rows = db.all(`SELECT r.*, c.name AS contest_name, c.start_date, c.location FROM ct_role r
      JOIN ct_contest c ON c.id=r.contest_id
      WHERE r.member_id=? AND r.is_deleted=0 ORDER BY r.duty_date`, [req.user.memberId]);
  return ok(res, rows.map((r) => ({ ...r, roleLabel: dict.dictLabel('ct_role_type', r.role), slotLabel: r.slot ? dict.dictLabel('ct_role_slot', r.slot) : null, statusLabel: dict.dictLabel('ct_role_status', r.status) })));
}));

/* ==================================================== ④ 奖项规则与回写 */

router.get('/contests/:id/award-rule', auth.authMiddleware, auth.requirePerm('ct:read'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const rule = db.get('SELECT * FROM ct_award_rule WHERE contest_id=? AND is_deleted=0', [c.id]);
  const teams = Number(db.value("SELECT COUNT(*) AS c FROM ct_result WHERE contest_id=? AND is_deleted=0", [c.id]) || 0);
  return ok(res, {
    contestId: c.id, teamCount: teams, rule: rule || {
      contest_id: c.id, gold_ratio: 0.1, silver_ratio: 0.2, bronze_ratio: 0.3, honorable_ratio: 0,
      min_teams: 6, max_award: 0, score_gold: 8, score_silver: 6, score_bronze: 5, score_honorable: 3, note: '未配置，使用默认比例',
    },
  });
}));

router.put('/contests/:id/award-rule', auth.authMiddleware, auth.requirePerm('ct:award'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const num = (v, dft) => (v === undefined ? dft : Number(v));
  const data = {
    gold_ratio: num(req.body.gold_ratio, 0.1), silver_ratio: num(req.body.silver_ratio, 0.2),
    bronze_ratio: num(req.body.bronze_ratio, 0.3), honorable_ratio: num(req.body.honorable_ratio, 0),
    min_teams: num(req.body.min_teams, 6), max_award: num(req.body.max_award, 0),
    score_gold: num(req.body.score_gold, 8), score_silver: num(req.body.score_silver, 6),
    score_bronze: num(req.body.score_bronze, 5), score_honorable: num(req.body.score_honorable, 3),
    note: req.body.note || null,
  };
  const sum = data.gold_ratio + data.silver_ratio + data.bronze_ratio + data.honorable_ratio;
  if (sum <= 0 || sum > 1) throw new ApiError('获奖比例之和必须在 (0,1] 之间', 40186);
  const exist = db.get('SELECT * FROM ct_award_rule WHERE contest_id=? AND is_deleted=0', [c.id]);
  let id;
  if (exist) { db.update('ct_award_rule', exist.id, data, req.user); id = exist.id; }
  else id = db.insert('ct_award_rule', { contest_id: c.id, ...data }, req.user);
  audit.log(req.user, 'UPSERT', 'contest_award_rules', id, { after: data }, req);
  return ok(res, { id, rule: data });
}));

/** 按比例评奖：前 N 名自动匹配奖项并写奖惩/综测（人工复核可再改） */
router.post('/contests/:id/awards/compute', auth.authMiddleware, auth.requirePerm('ct:award'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const rule = db.get('SELECT * FROM ct_award_rule WHERE contest_id=? AND is_deleted=0', [c.id]) || {
    gold_ratio: 0.1, silver_ratio: 0.2, bronze_ratio: 0.3, honorable_ratio: 0, min_teams: 6, max_award: 0,
    score_gold: 8, score_silver: 6, score_bronze: 5, score_honorable: 3,
  };
  const rows = db.all('SELECT * FROM ct_result WHERE contest_id=? AND is_deleted=0 ORDER BY COALESCE(rank_no,9999), id', [c.id]);
  if (!rows.length) throw new ApiError('该赛事还没有成绩记录，先录入成绩再评奖', 40187);
  const N = rows.length;
  let quotas;
  if (N < Number(rule.min_teams || 6)) quotas = { gold: Math.min(1, N), silver: 0, bronze: 0, honorable: 0 };
  else quotas = {
    gold: Math.ceil(N * Number(rule.gold_ratio || 0)),
    silver: Math.ceil(N * Number(rule.silver_ratio || 0)),
    bronze: Math.ceil(N * Number(rule.bronze_ratio || 0)),
    honorable: Math.ceil(N * Number(rule.honorable_ratio || 0)),
  };
  if (Number(rule.max_award) > 0) {
    let left = Number(rule.max_award);
    ['gold', 'silver', 'bronze', 'honorable'].forEach((k) => { quotas[k] = Math.min(quotas[k], Math.max(0, left)); left -= quotas[k]; });
  }
  const seq = [];
  ['gold', 'silver', 'bronze', 'honorable'].forEach((k) => { for (let i = 0; i < quotas[k]; i += 1) seq.push(k); });
  const out = { teamCount: N, quotas, awarded: 0, rewards: 0 };
  db.tx(() => {
    rows.forEach((r, i) => {
      const medal = seq[i] || 'none';
      db.update('ct_result', r.id, { medal, award_source: 'rule' }, req.user);
      if (medal === 'none') return;
      out.awarded += 1;
      const members = r.member_id ? [r.member_id] : db.all("SELECT member_id FROM team_member WHERE team_id=? AND status='active'", [r.team_id]).map((x) => x.member_id);
      const extra = Number(rule[`score_${medal}`] || 0);
      members.forEach((mid) => {
        const exists = db.get("SELECT id FROM asm_reward_punish WHERE member_id=? AND evidence=? AND code='contest_award' AND is_deleted=0", [mid, `ct_result#${r.id}`]);
        if (exists) return;
        db.insert('asm_reward_punish', {
          member_id: mid, type: 'reward', code: 'contest_award',
          title: `${c.name} ${dict.dictLabel('medal', medal)}`,
          content: `名次 ${r.rank_no ?? '—'}，通过 ${r.solved_count ?? '—'} 题（按获奖比例自动评定）`,
          evidence: `ct_result#${r.id}`, score_extra: extra, in_composite_eval: 1, status: 'pending', applicant: req.user.name,
        }, req.user);
        out.rewards += 1;
      });
    });
  });
  audit.log(req.user, 'COMPUTE', 'contest_awards', c.id, { after: out, summary: `按比例评奖 ${out.awarded} 项` }, req);
  return ok(res, out);
}));

router.get('/contests/:id/awards', auth.authMiddleware, auth.requirePerm('ct:read'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const rows = db.all(`SELECT r.id, r.rank_no, r.medal, r.award_source, r.score, r.solved_count, r.team_id, r.member_id,
        t.name AS team_name, m.name AS member_name, r.cert_id
      FROM ct_result r LEFT JOIN team_team t ON t.id=r.team_id LEFT JOIN mem_member m ON m.id=r.member_id
      WHERE r.contest_id=? AND r.is_deleted=0 ORDER BY COALESCE(r.rank_no,9999), r.id`, [c.id]);
  return ok(res, rows.map((r) => ({ ...r, medalLabel: dict.dictLabel('medal', r.medal) })));
}));

/* ==================================================== ⑤ 公示与异议 */

router.get('/contests/:id/publicity', auth.authMiddleware, auth.requirePerm('ct:read'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const rows = db.all('SELECT * FROM ct_publicity WHERE contest_id=? AND is_deleted=0 ORDER BY id DESC', [c.id]);
  return ok(res, rows.map((p) => ({
    ...p, statusLabel: dict.dictLabel('ct_publicity_status', p.status),
    scopeLabel: dict.dictLabel('ct_publicity_scope', p.scope),
    objections: Number(db.value('SELECT COUNT(*) AS c FROM ct_objection WHERE publicity_id=? AND is_deleted=0', [p.id]) || 0),
    pending: Number(db.value("SELECT COUNT(*) AS c FROM ct_objection WHERE publicity_id=? AND status='pending' AND is_deleted=0", [p.id]) || 0),
  })));
}));

router.post('/contests/:id/publicity/open', auth.authMiddleware, auth.requirePerm('ct:publicity'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const open = db.get("SELECT id FROM ct_publicity WHERE contest_id=? AND status='open' AND is_deleted=0", [c.id]);
  if (open) throw new ApiError('已有进行中的公示，请先截止', 40188);
  const hours = Number(req.body.hours || 24);
  const start = nowStr();
  const end = new Date(Date.now() + hours * 3600e3).toISOString().slice(0, 19).replace('T', ' ');
  const snapshot = {
    results: db.all('SELECT id, rank_no, medal, score, solved_count, team_id, member_id FROM ct_result WHERE contest_id=? AND is_deleted=0 ORDER BY COALESCE(rank_no,9999)', [c.id]),
    rule: db.get('SELECT * FROM ct_award_rule WHERE contest_id=? AND is_deleted=0', [c.id]) || null,
    takenAt: start,
  };
  const id = db.insert('ct_publicity', {
    contest_id: c.id, scope: req.body.scope || 'both', start_at: start, end_at: end, status: 'open',
    snapshot: JSON.stringify(snapshot), publisher: req.user.name, published_at: start,
  }, req.user);
  const ids = participantIds(c.id);
  notify.push({ memberIds: ids, title: `【公示】${c.name} 成绩与奖项`, content: `公示期至 ${end}，如有异议请在公示期内提出。`, msgType: 'contest', bizRef: `ctpub:${id}`, sender: req.user.name });
  audit.log(req.user, 'PUBLICITY_OPEN', 'contest_publicity', id, { summary: `公示 ${hours} 小时` }, req);
  return ok(res, { id, startAt: start, endAt: end, recipients: ids.length });
}));

router.post('/contest-publicity/:pid/close', auth.authMiddleware, auth.requirePerm('ct:publicity'), wrap((req, res) => {
  const p = publicityOf(req.params.pid);
  if (p.status !== 'open') throw new ApiError('当前不在公示中', 40189);
  db.update('ct_publicity', p.id, { status: 'closed' }, req.user);
  audit.log(req.user, 'PUBLICITY_CLOSE', 'contest_publicity', p.id, {}, req);
  return ok(res, { id: p.id, status: 'closed' });
}));

/** 定稿：锁死公示快照，之后成绩变动必须重新走公示 */
router.post('/contest-publicity/:pid/lock', auth.authMiddleware, auth.requirePerm('ct:publicity'), wrap((req, res) => {
  const p = publicityOf(req.params.pid);
  const pending = Number(db.value("SELECT COUNT(*) AS c FROM ct_objection WHERE publicity_id=? AND status='pending' AND is_deleted=0", [p.id]) || 0);
  if (pending) throw new ApiError(`还有 ${pending} 条异议未处理，不能定稿`, 40190);
  db.update('ct_publicity', p.id, { status: 'locked' }, req.user);
  audit.log(req.user, 'PUBLICITY_LOCK', 'contest_publicity', p.id, { summary: '公示定稿' }, req);
  return ok(res, { id: p.id, status: 'locked' });
}));

router.post('/contest-publicity/:pid/objections', auth.authMiddleware, wrap((req, res) => {
  const p = publicityOf(req.params.pid);
  required(req.body, ['reason']);
  if (p.status !== 'open') throw new ApiError('公示已结束，不再受理异议', 40191);
  const reason = String(req.body.reason || '').trim();
  if (reason.length < 5) throw new ApiError('异议说明太短，请写清哪道题/哪一名次以及依据（至少 5 个字）', 40206);
  const memberId = req.body.member_id || req.user.memberId;
  if (!memberId) throw new ApiError('当前账号未绑定会员，无法提出异议', 40192);
  const dup = db.get("SELECT id FROM ct_objection WHERE publicity_id=? AND member_id=? AND status='pending' AND is_deleted=0", [p.id, memberId]);
  if (dup) throw new ApiError('你已有一条待处理的异议，请等待处理结果', 40205);
  const id = db.insert('ct_objection', {
    publicity_id: p.id, contest_id: p.contest_id, result_id: req.body.result_id || null,
    member_id: memberId, team_id: req.body.team_id || teamOfMember(p.contest_id, memberId),
    reason, evidence: req.body.evidence || null, status: 'pending',
  }, req.user);
  db.update('ct_publicity', p.id, { objection_count: Number(p.objection_count || 0) + 1 }, req.user);
  notify.pushToRoles({ roles: ['president', 'coach'], title: '收到赛事成绩异议', content: `${req.user.name}：${reason}`, msgType: 'contest', bizRef: `ctobj:${id}`, sender: req.user.name });
  return ok(res, { id, status: 'pending', reason });
}));

router.get('/contests/:id/objections', auth.authMiddleware, auth.requirePerm('ct:read'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const where = ['o.contest_id=?', 'o.is_deleted=0']; const params = [c.id];
  if (req.query.status) { where.push('o.status=?'); params.push(req.query.status); }
  const rows = db.all(`SELECT o.*, m.name AS member_name, t.name AS team_name FROM ct_objection o
      LEFT JOIN mem_member m ON m.id=o.member_id LEFT JOIN team_team t ON t.id=o.team_id
      WHERE ${where.join(' AND ')} ORDER BY CASE WHEN o.status='pending' THEN 0 ELSE 1 END, o.id DESC`, params);
  return ok(res, rows.map((o) => ({ ...o, statusLabel: dict.dictLabel('ct_objection_status', o.status) })));
}));

router.post('/contest-objections/:id/handle', auth.authMiddleware, auth.requirePerm('ct:publicity'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM ct_objection WHERE id=? AND is_deleted=0', [req.params.id]), '异议不存在');
  if (row.status !== 'pending') throw new ApiError('该异议已处理', 40193);
  required(req.body, ['status']);
  dict.validate('ct_objection_status', req.body.status);
  if (!['accepted', 'rejected'].includes(req.body.status)) throw new ApiError('处理结论只能是 accepted/rejected', 40194);
  const note = String(req.body.note || '').trim();
  if (note.length < 4) throw new ApiError('必须填写处理说明（复核依据与结论），至少 4 个字', 40207);
  db.update('ct_objection', row.id, { status: req.body.status, handler: req.user.name, handle_note: note, handled_at: nowStr() }, req.user);
  const p = db.get('SELECT * FROM ct_publicity WHERE id=?', [row.publicity_id]);
  if (p) db.update('ct_publicity', p.id, { handled_count: Number(p.handled_count || 0) + 1 }, req.user);
  notify.push({ memberIds: [row.member_id], title: '成绩异议处理结果', content: `结论：${dict.dictLabel('ct_objection_status', req.body.status)}。${note}`, msgType: 'contest', bizRef: `ctobj:${row.id}`, sender: req.user.name });
  audit.log(req.user, 'HANDLE', 'contest_objections', row.id, { before: { status: row.status }, after: { status: req.body.status, note }, summary: '异议处理' }, req);
  return ok(res, { id: row.id, status: req.body.status, statusLabel: dict.dictLabel('ct_objection_status', req.body.status), handler: req.user.name, note, remaining: p ? Math.max(0, Number(p.objection_count || 0) - Number(p.handled_count || 0) - 1) : 0 });
}));

/* ==================================================== ⑥ 获奖证书与核验 */

function makeCertNo(contestId, seq) { return `CTC${String(contestId).padStart(3, '0')}-${String(seq).padStart(3, '0')}`; }
function makeVerifyCode() { return crypto.randomBytes(4).toString('hex').toUpperCase(); }

router.post('/contests/:id/certs/issue', auth.authMiddleware, auth.requirePerm('ct:cert'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const rows = db.all("SELECT * FROM ct_result WHERE contest_id=? AND is_deleted=0 AND medal IS NOT NULL AND medal!='none' ORDER BY COALESCE(rank_no,9999)", [c.id]);
  if (!rows.length) throw new ApiError('没有获奖记录可签发（先评奖）', 40195);
  const out = { issued: 0, skipped: 0, list: [] };
  db.tx(() => {
    rows.forEach((r) => {
      const members = r.member_id ? [r.member_id] : db.all("SELECT member_id FROM team_member WHERE team_id=? AND status='active'", [r.team_id]).map((x) => x.member_id);
      members.forEach((mid) => {
        const dup = db.get('SELECT id, cert_no FROM ct_cert WHERE contest_id=? AND result_id=? AND member_id=? AND is_deleted=0', [c.id, r.id, mid]);
        if (dup) { out.skipped += 1; return; }
        const seq = Number(db.value('SELECT COUNT(*) AS c FROM ct_cert WHERE contest_id=?', [c.id]) || 0) + 1;
        const certNo = makeCertNo(c.id, seq);
        const vc = makeVerifyCode();
        const id = db.insert('ct_cert', {
          contest_id: c.id, result_id: r.id, member_id: mid, team_id: r.team_id, award: r.medal,
          cert_no: certNo, verify_code: vc, qr_payload: `icpc-contest-cert:${certNo}:${vc}`,
          template: req.body.template || 'campus_default', issued_at: nowStr(), issued_by: req.user.name, status: 'issued',
        }, req.user);
        db.update('ct_result', r.id, { cert_id: id }, req.user);
        out.issued += 1;
        out.list.push({ id, certNo, memberId: mid, award: dict.dictLabel('medal', r.medal) });
        notify.push({ memberIds: [mid], title: `获奖证书已签发：${c.name}`, content: `证书编号 ${certNo}，可在「我的证书」下载，编号与校验码可在赛事页核验。`, msgType: 'contest', bizRef: `ctcert:${id}`, sender: req.user.name });
      });
    });
  });
  audit.log(req.user, 'ISSUE', 'contest_certs', c.id, { after: { issued: out.issued }, summary: `签发 ${out.issued} 张证书` }, req);
  return ok(res, out);
}));

router.get('/contests/:id/certs', auth.authMiddleware, auth.requirePerm('ct:read'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const rows = db.all(`SELECT cc.*, m.name AS member_name, m.code AS member_code, t.name AS team_name FROM ct_cert cc
      LEFT JOIN mem_member m ON m.id=cc.member_id LEFT JOIN team_team t ON t.id=cc.team_id
      WHERE cc.contest_id=? AND cc.is_deleted=0 ORDER BY cc.id`, [c.id]);
  return ok(res, rows.map((r) => ({ ...r, awardLabel: dict.dictLabel('medal', r.award), statusLabel: dict.dictLabel('ct_cert_status', r.status) })));
}));

/** 公开核验：不要求登录，扫码/输编号都能查（第 26 楼「可扫码验真」） */
router.get('/certs/verify/:code', wrap((req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  const row = db.get(`SELECT cc.*, c.name AS contest_name, c.start_date, m.name AS member_name, m.code AS member_code, t.name AS team_name
      FROM ct_cert cc LEFT JOIN ct_contest c ON c.id=cc.contest_id LEFT JOIN mem_member m ON m.id=cc.member_id LEFT JOIN team_team t ON t.id=cc.team_id
      WHERE (UPPER(cc.cert_no)=? OR UPPER(cc.verify_code)=?) AND cc.is_deleted=0`, [code, code]);
  if (!row) return ok(res, { valid: false, message: '未查询到该证书编号，请核对后重试' });
  return ok(res, {
    valid: row.status === 'issued', status: row.status,
    certNo: row.cert_no, award: dict.dictLabel('medal', row.award), contest: row.contest_name, date: row.start_date,
    member: row.member_name, memberCode: row.member_code, team: row.team_name,
    issuedAt: row.issued_at, message: row.status === 'issued' ? '证书有效' : `证书已撤销：${row.revoke_reason || '—'}`,
  });
}));

router.post('/contest-certs/:id/revoke', auth.authMiddleware, auth.requirePerm('ct:cert'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM ct_cert WHERE id=? AND is_deleted=0', [req.params.id]), '证书不存在');
  if (row.status === 'revoked') throw new ApiError('证书已撤销', 40196);
  db.update('ct_cert', row.id, { status: 'revoked', revoke_reason: req.body.reason || '赛事结果调整' }, req.user);
  audit.log(req.user, 'REVOKE', 'contest_certs', row.id, { summary: req.body.reason || '撤销证书' }, req);
  return ok(res, { id: row.id, status: 'revoked' });
}));

router.post('/contest-certs/:id/download', auth.authMiddleware, wrap((req, res) => {
  const row = one(db.get('SELECT * FROM ct_cert WHERE id=? AND is_deleted=0', [req.params.id]), '证书不存在');
  const mine = row.member_id === req.user.memberId;
  const admin = auth.roleCan(req.user.role, 'ct:cert');
  if (!mine && !admin) throw new ApiError('无权下载他人证书', 40310, 403);
  if (row.status !== 'issued') throw new ApiError('证书已撤销，无法下载', 40197);
  db.update('ct_cert', row.id, { download_count: Number(row.download_count || 0) + 1 }, req.user);
  audit.log(req.user, 'DOWNLOAD', 'contest_certs', row.id, { summary: '下载获奖证书' }, req);
  return ok(res, {
    certNo: row.cert_no, verifyCode: row.verify_code, qrPayload: row.qr_payload, award: dict.dictLabel('medal', row.award),
    verifyUrl: `/api/certs/verify/${row.verify_code}`, issuedAt: row.issued_at,
    note: '本系统导出 PDF 由前端渲染，不做电子签章（与讨论区暂缓口径一致）',
  });
}));

/* ==================================================== ⑦ 赛事模板 */

router.get('/contest-templates', auth.authMiddleware, auth.requirePerm('ct:read'), wrap((req, res) => {
  const rows = db.all('SELECT * FROM ct_template WHERE is_deleted=0 ORDER BY used_count DESC, id DESC');
  return ok(res, rows.map((t) => ({ ...t, typeLabel: dict.dictLabel('contest_type', t.contest_type), payload: pj(t.payload, {}) })));
}));

router.post('/contests/:id/save-template', auth.authMiddleware, auth.requirePerm('ct:template'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  required(req.body, ['name']);
  const payload = {
    contest_type: c.contest_type, organizer: c.organizer, duration_days: (c.start_date && c.end_date)
      ? Math.max(1, Math.round((Date.parse(c.end_date) - Date.parse(c.start_date)) / 864e5) + 1) : 1,
    location: c.location, team_quota: c.team_quota, fee_per_team: c.fee_per_team,
    need_voucher: c.need_voucher, notice: c.notice,
    award_rule: db.get('SELECT gold_ratio,silver_ratio,bronze_ratio,honorable_ratio,min_teams,max_award,score_gold,score_silver,score_bronze,score_honorable FROM ct_award_rule WHERE contest_id=? AND is_deleted=0', [c.id]) || null,
    problem_count: Number(db.value('SELECT COUNT(*) AS c FROM ct_problem WHERE contest_id=? AND is_deleted=0', [c.id]) || 0),
    role_plan: db.all('SELECT role, COUNT(*) AS n FROM ct_role WHERE contest_id=? AND is_deleted=0 GROUP BY role', [c.id]),
  };
  const itemCount = 1 + (payload.award_rule ? 1 : 0) + payload.problem_count + payload.role_plan.length;
  const id = db.insert('ct_template', {
    name: req.body.name, contest_type: c.contest_type, payload: JSON.stringify(payload),
    item_count: itemCount,
    from_contest_id: c.id, is_public: req.body.is_public === false ? 0 : 1, note: req.body.note || null,
  }, req.user);
  audit.log(req.user, 'SAVE_TEMPLATE', 'contest_templates', id, { after: { name: req.body.name }, summary: `由 ${c.name} 生成模板` }, req);
  return ok(res, { id, name: req.body.name, itemCount });
}));

/** 用模板建新赛事：赛程按今天顺延，奖项规则一并复制 */
router.post('/contest-templates/:tid/apply', auth.authMiddleware, auth.requirePerm('ct:create'), wrap((req, res) => {
  const t = one(db.get('SELECT * FROM ct_template WHERE id=? AND is_deleted=0', [req.params.tid]), '模板不存在');
  const p = pj(t.payload, {});
  required(req.body, ['name', 'start_date']);
  const start = req.body.start_date;
  const days = Number(p.duration_days || 1);
  const end = new Date(Date.parse(start) + (days - 1) * 864e5).toISOString().slice(0, 10);
  const regDays = Number(req.body.reg_days || 14);
  const reg = new Date(Date.parse(start) - regDays * 864e5).toISOString().slice(0, 10);
  const id = db.tx(() => {
    const cid = db.insert('ct_contest', {
      code: db.nextCode('ct_contest', 'code', 'CT', 4), name: req.body.name, contest_type: p.contest_type || 'campus',
      organizer: p.organizer || '计算机学院', start_date: start, end_date: end, location: req.body.location || p.location || null,
      registration_deadline: req.body.registration_deadline || reg, team_quota: Number(req.body.team_quota || p.team_quota || 20),
      fee_per_team: Number(p.fee_per_team || 0), is_paid_school: Number(p.fee_per_team || 0) ? 1 : 0,
      need_voucher: p.need_voucher ? 1 : 0, status: 'announce', notice: p.notice || null, template_id: t.id,
    }, req.user);
    if (p.award_rule) db.insert('ct_award_rule', { contest_id: cid, ...p.award_rule }, req.user);
    db.update('ct_template', t.id, { used_count: Number(t.used_count || 0) + 1 }, req.user);
    return cid;
  });
  audit.log(req.user, 'APPLY_TEMPLATE', 'contest_templates', t.id, { after: { contestId: id }, summary: `由模板建赛：${req.body.name}` }, req);
  return ok(res, { contestId: id, startDate: start, endDate: end, registrationDeadline: reg });
}));

router.delete('/contest-templates/:tid', auth.authMiddleware, auth.requirePerm('ct:template'), wrap((req, res) => {
  const t = one(db.get('SELECT * FROM ct_template WHERE id=? AND is_deleted=0', [req.params.tid]), '模板不存在');
  db.softDelete('ct_template', t.id, req.user);
  return ok(res, { id: t.id, deleted: true });
}));

/* ==================================================== ⑧ 赛中异常与重判工单 */

router.get('/contests/:id/issues', auth.authMiddleware, auth.requirePerm('ct:read'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const where = ['i.contest_id=?', 'i.is_deleted=0']; const params = [c.id];
  if (req.query.status) { where.push('i.status=?'); params.push(req.query.status); }
  const rows = db.all(`SELECT i.*, m.name AS member_name, t.name AS team_name FROM ct_issue i
      LEFT JOIN mem_member m ON m.id=i.member_id LEFT JOIN team_team t ON t.id=i.team_id
      WHERE ${where.join(' AND ')} ORDER BY i.status, i.id DESC`, params);
  return ok(res, rows.map((x) => ({ ...x, typeLabel: dict.dictLabel('ct_issue_type', x.issue_type), statusLabel: dict.dictLabel('ct_issue_status', x.status) })));
}));

router.post('/contests/:id/issues', auth.authMiddleware, wrap((req, res) => {
  const c = contestOf(req.params.id);
  required(req.body, ['title']);
  const type = req.body.issue_type || 'other';
  dict.validate('ct_issue_type', type);
  const memberId = req.body.member_id || req.user.memberId;
  const id = db.insert('ct_issue', {
    contest_id: c.id, registration_id: req.body.registration_id || null, member_id: memberId,
    team_id: req.body.team_id || (memberId ? teamOfMember(c.id, memberId) : null),
    issue_type: type, title: req.body.title, description: req.body.description || null,
    evidence: req.body.evidence || null, problem_code: req.body.problem_code || null, status: 'open',
  }, req.user);
  notify.pushToRoles({ roles: ['coach', 'president'], title: '赛事异常工单', content: `${req.user.name}：${req.body.title}`, msgType: 'contest', bizRef: `ctissue:${id}`, sender: req.user.name });
  audit.log(req.user, 'CREATE', 'contest_issues', id, { after: { type, title: req.body.title } }, req);
  return ok(res, { id, status: 'open' });
}));

router.post('/contest-issues/:id/handle', auth.authMiddleware, auth.requirePerm('ct:issue'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM ct_issue WHERE id=? AND is_deleted=0', [req.params.id]), '工单不存在');
  required(req.body, ['status']);
  dict.validate('ct_issue_status', req.body.status);
  if (!['checking', 'resolved', 'rejected'].includes(req.body.status)) throw new ApiError('处理状态只能是 checking/resolved/rejected', 40198);
  if (req.body.status !== 'checking' && !req.body.resolution) throw new ApiError('处置结论必须填写 resolution', 40199);
  db.update('ct_issue', row.id, {
    status: req.body.status, handler: req.user.name, resolution: req.body.resolution || row.resolution,
    resolved_at: req.body.status === 'checking' ? null : nowStr(),
  }, req.user);
  if (row.member_id) notify.push({ memberIds: [row.member_id], title: '赛事异常工单已处理', content: `${req.body.resolution || '处理中'}（状态：${dict.dictLabel('ct_issue_status', req.body.status)}）`, msgType: 'contest', bizRef: `ctissue:${row.id}`, sender: req.user.name });
  audit.log(req.user, req.body.status.toUpperCase(), 'contest_issues', row.id, { after: req.body, summary: '工单处置' }, req);
  return ok(res, { id: row.id, status: req.body.status });
}));

/* ==================================================== ⑨ 现场签到 */

router.post('/contests/:id/checkin/code', auth.authMiddleware, auth.requirePerm('ct:checkin'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const minutes = Number(req.body.minutes || 30);
  const code = String(Math.floor(100000 + Math.random() * 900000));
  const expire = new Date(Date.now() + minutes * 60e3).toISOString().slice(0, 19).replace('T', ' ');
  db.run("UPDATE ct_checkin_code SET status='expired' WHERE contest_id=? AND status='active'", [c.id]);
  const id = db.insert('ct_checkin_code', { contest_id: c.id, code, expire_at: expire, issued_by: req.user.name, issued_at: nowStr(), status: 'active' }, req.user);
  audit.log(req.user, 'ISSUE_CODE', 'contest_checkin_codes', id, { summary: `签到码有效期 ${minutes} 分钟` }, req);
  return ok(res, { id, code, expireAt: expire, minutes });
}));

router.post('/contests/:id/checkin', auth.authMiddleware, wrap((req, res) => {
  const c = contestOf(req.params.id);
  const memberId = req.body.member_id || req.user.memberId;
  if (!memberId) throw new ApiError('当前账号未绑定会员', 40200);
  const existing = db.get('SELECT * FROM ct_checkin WHERE contest_id=? AND member_id=? AND is_deleted=0', [c.id, memberId]);
  if (existing) {
    // 已签到时若工作人员显式改状态（例如扫码后确认迟到），允许更正而不是直接幂等返回
    if (req.body.status && req.body.status !== existing.status && auth.roleCan(req.user.role, 'ct:checkin')) {
      dict.validate('checkin_status', req.body.status);
      db.update('ct_checkin', existing.id, {
        status: req.body.status, station: req.body.station || existing.station,
        remark: req.body.remark || existing.remark, operator: req.user.name,
      }, req.user);
      audit.log(req.user, 'CHECKIN_FIX', 'contest_checkin', existing.id, { before: { status: existing.status }, after: { status: req.body.status }, summary: '更正签到状态' }, req);
      return ok(res, { id: existing.id, status: req.body.status, method: existing.method, duplicated: true, corrected: true });
    }
    return ok(res, { id: existing.id, status: existing.status, method: existing.method, duplicated: true });
  }
  let method = req.body.method || 'manual';
  dict.validate('ct_checkin_method', method);
  if (req.body.status) dict.validate('checkin_status', req.body.status);
  if (req.body.code) {
    method = 'code';
    const row = db.get("SELECT * FROM ct_checkin_code WHERE contest_id=? AND code=? AND status='active' AND expire_at>=?", [c.id, String(req.body.code), nowStr()]);
    if (!row) throw new ApiError('签到码无效或已过期，请让工作人员补签', 40201);
    if (Number(memberId) !== Number(req.user.memberId) && !auth.roleCan(req.user.role, 'ct:checkin')) {
      throw new ApiError('签到码只能本人使用，代他人签到请找工作人员', 40313, 403);
    }
    db.update('ct_checkin_code', row.id, { used_count: Number(row.used_count || 0) + 1 }, req.user);
  } else if (!auth.roleCan(req.user.role, 'ct:checkin')) {
    throw new ApiError('未提供签到码时只有工作人员可人工补签', 40312, 403);
  }
  const late = req.body.status === 'late' ? 'late' : (c.start_date === today() && new Date().getHours() > 9 ? 'late' : 'present');
  const id = db.insert('ct_checkin', {
    contest_id: c.id, member_id: memberId, team_id: teamOfMember(c.id, memberId), method,
    code: req.body.code || null, station: req.body.station || null,
    status: req.body.status || late, checked_at: nowStr(), operator: req.user.name, remark: req.body.remark || null,
  }, req.user);
  const expected = participantIds(c.id).includes(Number(memberId));
  if (!expected) audit.log(req.user, 'CHECKIN_OUTSIDER', 'contest_checkin', id, { after: { member_id: memberId }, summary: '非报名人员签到' }, req);
  return ok(res, { id, status: req.body.status || late, method, registered: expected });
}));

router.get('/contests/:id/checkin', auth.authMiddleware, auth.requirePerm('ct:read'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const roster = db.all(`SELECT COALESCE(tm.member_id, r.member_id) AS member_id, r.team_id, t.name AS team_name, m.name, m.code, m.grade,
        ci.status, ci.checked_at, ci.method, ci.operator
      FROM ct_registration r LEFT JOIN team_member tm ON tm.team_id=r.team_id AND tm.status='active'
      LEFT JOIN mem_member m ON m.id=COALESCE(tm.member_id, r.member_id) LEFT JOIN team_team t ON t.id=r.team_id
      LEFT JOIN ct_checkin ci ON ci.contest_id=r.contest_id AND ci.member_id=COALESCE(tm.member_id, r.member_id) AND ci.is_deleted=0
      WHERE r.contest_id=? AND r.apply_status='approved' AND r.is_deleted=0 ORDER BY t.name, m.code`, [c.id]);
  const seen = new Set(); const list = [];
  roster.forEach((r) => { const key = r.member_id || `${r.team_id}-${r.code}`; if (seen.has(key)) return; seen.add(key); list.push({ ...r, statusLabel: r.status ? dict.dictLabel('checkin_status', r.status) : '未签到' }); });
  return ok(res, { list, code: db.get("SELECT * FROM ct_checkin_code WHERE contest_id=? AND status='active' ORDER BY id DESC", [c.id]) || null });
}));

/** 签到统计（花名册与赛务总览共用同一口径：出勤率只按报名人口径算） */
function checkinStats(contestId) {
  const expectIds = new Set(participantIds(contestId).map(Number));
  const rows = db.all("SELECT status, member_id FROM ct_checkin WHERE contest_id=? AND is_deleted=0", [contestId]);
  const inside = rows.filter((r) => expectIds.has(Number(r.member_id)));
  const map = {};
  inside.forEach((r) => { map[r.status] = (map[r.status] || 0) + 1; });
  const expect = expectIds.size;
  return {
    expect, checked: inside.length, unchecked: Math.max(0, expect - inside.length),
    present: map.present || 0, late: map.late || 0, leave: map.leave || 0, absent: map.absent || 0,
    outside: rows.length - inside.length, // 非报名人员签到数（现场替补/旁听），不计入出勤率
    rate: expect ? Number((inside.length / expect * 100).toFixed(1)) : 0,
  };
}

router.get('/contests/:id/checkin/stats', auth.authMiddleware, auth.requirePerm('ct:read'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  return ok(res, checkinStats(c.id));
}));

/* ==================================================== ⑩ 滚榜（只读） */

router.post('/contests/:id/board/start', auth.authMiddleware, auth.requirePerm('ct:board'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  db.update('ct_contest', c.id, { board_state: 'live', board_reveal: 0 }, req.user);
  audit.log(req.user, 'BOARD_START', 'contests', c.id, { summary: '开启实时榜' }, req);
  return ok(res, { id: c.id, state: 'live' });
}));

router.post('/contests/:id/board/freeze', auth.authMiddleware, auth.requirePerm('ct:board'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  db.update('ct_contest', c.id, { board_state: 'frozen', freeze_at: nowStr() }, req.user);
  audit.log(req.user, 'BOARD_FREEZE', 'contests', c.id, { summary: '封榜' }, req);
  return ok(res, { id: c.id, state: 'frozen', freezeAt: nowStr() });
}));

/** 滚榜：每调用一次从榜尾解锁一档，全部解锁后自动转 final */
router.post('/contests/:id/board/reveal', auth.authMiddleware, auth.requirePerm('ct:board'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const total = Number(db.value('SELECT COUNT(*) AS c FROM ct_result WHERE contest_id=? AND is_deleted=0', [c.id]) || 0);
  if (!total) throw new ApiError('该赛事还没有成绩记录，无法滚榜', 40204);
  const step = Math.max(1, Number(req.body.step || 1));
  const next = Math.min(total, Number(c.board_reveal || 0) + step);
  const state = next >= total ? 'final' : 'rolling';
  db.update('ct_contest', c.id, { board_reveal: next, board_state: state }, req.user);
  audit.log(req.user, 'BOARD_REVEAL', 'contests', c.id, { summary: `滚榜解锁 ${next}/${total}` }, req);
  return ok(res, { id: c.id, revealed: next, total, state });
}));

router.post('/contests/:id/board/public', auth.authMiddleware, auth.requirePerm('ct:board'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const visible = req.body.visible === false ? 0 : 1;
  db.update('ct_contest', c.id, { public_rank: visible }, req.user);
  return ok(res, { id: c.id, publicRank: visible });
}));

router.get('/contests/:id/board', auth.authMiddleware, wrap((req, res) => {
  const c = contestOf(req.params.id);
  const rows = db.all(`SELECT r.*, t.name AS team_name, m.name AS member_name FROM ct_result r
      LEFT JOIN team_team t ON t.id=r.team_id LEFT JOIN mem_member m ON m.id=r.member_id
      WHERE r.contest_id=? AND r.is_deleted=0 ORDER BY COALESCE(r.rank_no,9999), r.id`, [c.id]);
  const total = rows.length;
  const reveal = Number(c.board_reveal || 0);
  // 滚榜口径：从榜尾往上逐档点亮，已封榜的档位在解锁前显示为「待揭晓」
  const list = rows.map((r, i) => {
    const fromBottom = total - i;
    const shown = c.board_state !== 'frozen' && c.board_state !== 'rolling' ? true : fromBottom <= reveal;
    return { rank: i + 1, team: r.team_name || r.member_name || `#${r.id}`, solved: r.solved_count, penalty: r.penalty, medal: dict.dictLabel('medal', r.medal), revealed: shown };
  });
  return ok(res, {
    contestId: c.id, contestName: c.name, state: c.board_state || 'idle', stateLabel: dict.dictLabel('ct_board_state', c.board_state || 'idle'),
    revealed: reveal, total, publicRank: !!c.public_rank, freezeAt: c.freeze_at, list,
  });
}));

/* ==================================================== ⑪ 查重结果导入 */

router.post('/contests/:id/similarity/import', auth.authMiddleware, auth.requirePerm('ct:sim'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const rows = req.body.rows || [];
  if (!rows.length) throw new ApiError('rows 不能为空', 40202);
  const out = { imported: 0, skipped: 0, high: 0 };
  db.tx(() => {
    rows.forEach((r) => {
      const sim = Number(r.similarity);
      if (!Number.isFinite(sim)) { out.skipped += 1; return; }
      db.insert('ct_similarity', {
        contest_id: c.id, team_a_id: r.team_a_id || null, team_b_id: r.team_b_id || null,
        member_a_id: r.member_a_id || null, member_b_id: r.member_b_id || null,
        problem_code: r.problem_code || null, similarity: sim, tool: r.tool || req.body.tool || 'external',
        verdict: 'pending', imported_by: req.user.name, imported_at: nowStr(),
      }, req.user);
      out.imported += 1;
      if (sim >= Number(req.body.threshold || 0.85)) out.high += 1;
    });
  });
  audit.log(req.user, 'IMPORT', 'contest_similarity', c.id, { after: out, summary: `导入查重结果 ${out.imported} 条` }, req);
  return ok(res, out);
}));

router.get('/contests/:id/similarity', auth.authMiddleware, auth.requirePerm('ct:read'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const rows = db.all(`SELECT s.*, ta.name AS team_a_name, tb.name AS team_b_name, ma.name AS member_a_name, mb.name AS member_b_name
      FROM ct_similarity s LEFT JOIN team_team ta ON ta.id=s.team_a_id LEFT JOIN team_team tb ON tb.id=s.team_b_id
      LEFT JOIN mem_member ma ON ma.id=s.member_a_id LEFT JOIN mem_member mb ON mb.id=s.member_b_id
      WHERE s.contest_id=? AND s.is_deleted=0 ORDER BY s.similarity DESC, s.id`, [c.id]);
  return ok(res, rows.map((r) => ({ ...r, verdictLabel: dict.dictLabel('ct_similarity_verdict', r.verdict), percent: Number((Number(r.similarity) * 100).toFixed(1)) })));
}));

router.post('/contest-similarity/:id/handle', auth.authMiddleware, auth.requirePerm('ct:sim'), wrap((req, res) => {
  const row = one(db.get('SELECT * FROM ct_similarity WHERE id=? AND is_deleted=0', [req.params.id]), '查重记录不存在');
  required(req.body, ['verdict']);
  dict.validate('ct_similarity_verdict', req.body.verdict);
  if (!['accepted', 'rejected'].includes(req.body.verdict)) throw new ApiError('结论只能是 accepted/rejected', 40203);
  db.update('ct_similarity', row.id, { verdict: req.body.verdict, handler: req.user.name, handle_note: req.body.note || null, handled_at: nowStr() }, req.user);
  audit.log(req.user, 'HANDLE', 'contest_similarity', row.id, { after: { verdict: req.body.verdict } }, req);
  return ok(res, { id: row.id, verdict: req.body.verdict });
}));

/** 赛务总览：一个赛事的管理动作完成度（前端赛事页顶部卡片用） */
router.get('/contests/:id/gov-summary', auth.authMiddleware, auth.requirePerm('ct:read'), wrap((req, res) => {
  const c = contestOf(req.params.id);
  const ck = checkinStats(c.id);
  return ok(res, {
    contest: { id: c.id, name: c.name, status: c.status, boardState: c.board_state || 'idle' },
    notices: Number(db.value('SELECT COUNT(*) AS c FROM ct_notice WHERE contest_id=? AND is_deleted=0', [c.id]) || 0),
    problems: Number(db.value('SELECT COUNT(*) AS c FROM ct_problem WHERE contest_id=? AND is_deleted=0', [c.id]) || 0),
    sealed: Number(db.value("SELECT COUNT(*) AS c FROM ct_problem WHERE contest_id=? AND seal_status='sealed' AND is_deleted=0", [c.id]) || 0),
    roles: Number(db.value('SELECT COUNT(*) AS c FROM ct_role WHERE contest_id=? AND is_deleted=0', [c.id]) || 0),
    results: Number(db.value('SELECT COUNT(*) AS c FROM ct_result WHERE contest_id=? AND is_deleted=0', [c.id]) || 0),
    awarded: Number(db.value("SELECT COUNT(*) AS c FROM ct_result WHERE contest_id=? AND medal!='none' AND medal IS NOT NULL AND is_deleted=0", [c.id]) || 0),
    certs: Number(db.value('SELECT COUNT(*) AS c FROM ct_cert WHERE contest_id=? AND is_deleted=0', [c.id]) || 0),
    checkinRate: ck.rate, checkinExpect: ck.expect, checkinChecked: ck.checked, checkinOutside: ck.outside,
    issues: Number(db.value("SELECT COUNT(*) AS c FROM ct_issue WHERE contest_id=? AND status IN ('open','checking') AND is_deleted=0", [c.id]) || 0),
    objections: Number(db.value("SELECT COUNT(*) AS c FROM ct_objection WHERE contest_id=? AND status='pending' AND is_deleted=0", [c.id]) || 0),
    similarity: Number(db.value("SELECT COUNT(*) AS c FROM ct_similarity WHERE contest_id=? AND verdict='pending' AND is_deleted=0", [c.id]) || 0),
  });
}));

module.exports = router;
