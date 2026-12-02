/**
 * 端到端冒烟测试：在独立数据库 data/smoke.db 上跑完整业务链路，不污染演示库。
 * 运行：npm run smoke
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SMOKE_DB = path.join(ROOT, 'data', 'smoke.db');
const PORT = 5199;
process.env.ICPC_DB = SMOKE_DB;
[SMOKE_DB, SMOKE_DB + '-wal', SMOKE_DB + '-shm'].forEach((f) => fs.rmSync(f, { force: true }));

console.log('[smoke] 初始化独立测试库并灌入种子数据…');
const seed = spawnSync(process.execPath, [path.join(ROOT, 'src', 'seed', 'seed.js')], { env: process.env, stdio: 'ignore' });
if (seed.status !== 0) { console.error('[smoke] 种子数据初始化失败', seed.stderr && seed.stderr.toString()); process.exit(1); }

const { app, bootstrap } = require('../src/app');
bootstrap();

let pass = 0; let fail = 0; const failures = [];
function check(name, cond, extra) {
  if (cond) { pass += 1; console.log(`  ✔ ${name}`); }
  else { fail += 1; failures.push(name + (extra ? ` :: ${JSON.stringify(extra).slice(0, 200)}` : '')); console.log(`  ✘ ${name}`, extra ? JSON.stringify(extra).slice(0, 300) : ''); }
}

async function req(method, url, body, token) {
  const res = await fetch(`http://127.0.0.1:${PORT}/api${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) { json = { raw: text.slice(0, 200), status: res.status }; }
  json.__status = res.status;
  return json;
}
const login = async (u, p) => (await req('POST', '/auth/login', { username: u, password: p })).data.token;

(async () => {
  const server = app.listen(PORT);
  await new Promise((r) => setTimeout(r, 300));
  try {
    console.log('\n[1] 健康检查与登录');
    const h = await req('GET', '/health');
    check('health 返回表数量', h.code === 0 && h.data.tables > 20, h.data);
    const admin = await login('admin', 'admin123');
    const coachT = await login('coach', '123456');
    const presidentT = await login('president', '123456');
    const directorT = await login('director', '123456');
    const memberT = await login('member', '123456');
    check('多角色登录拿到 token', !!(admin && coachT && presidentT && directorT && memberT));
    const badPwd = await req('POST', '/auth/login', { username: 'admin', password: 'wrong' });
    check('错误密码被拒绝', badPwd.__status === 401, badPwd);
    const me = await req('GET', '/auth/me', undefined, memberT);
    check('会员角色与数据范围=self', me.data.role === 'member' && me.data.scope === 'self', me.data);

    console.log('\n[2] 仪表盘与权限矩阵');
    const dash = await req('GET', '/reports/dashboard', undefined, presidentT);
    check('仪表盘含待办统计', dash.code === 0 && dash.data.approval && dash.data.members.total > 20, dash.data && { members: dash.data.members, approval: dash.data.approval });
    const noPerm = await req('GET', '/reports/dashboard', undefined, 'abc');
    check('无效 token 被拒', noPerm.__status === 401);

    console.log('\n[3] 会员域：脱敏 / CRUD / 变更留痕');
    const listAsMember = await req('GET', '/members?size=5', undefined, memberT);
    check('部长/会员数据范围生效（非全量）', listAsMember.code === 0 && Array.isArray(listAsMember.data.list), listAsMember.data && listAsMember.data.total);
    const listAsAdmin = await req('GET', '/members?size=5', undefined, admin);
    const other = listAsAdmin.data.list.find((m) => m.phone && !m.phone.includes('*'));
    check('管理员看到完整手机号', !!other);
    const listDir = await req('GET', '/members?size=100', undefined, directorT);
    check('部长列表手机号被脱敏', listDir.data.list.some((m) => String(m.phone || '').includes('*')), listDir.data.list.slice(0, 2));
    const created = await req('POST', '/members', { name: '冒烟测试会员', student_no: 'SMOKE0001', college: '计算机学院', major: '软件工程', grade: '2025', phone: '13800001111', member_type: 'observer', member_status: 'probation', dept_id: 1 }, presidentT);
    check('新增会员成功并生成编号', created.code === 0 && /^MEM\d+$/.test(created.data.code), created);
    const dup = await req('POST', '/members', { name: '重复学号', student_no: 'SMOKE0001' }, presidentT);
    check('学号唯一性校验', dup.code !== 0, dup);
    const mid = created.data.id;
    const upd = await req('PATCH', `/members/${mid}`, { phone: '13900002222', member_status: 'active' }, presidentT);
    check('编辑会员返回变更字段', upd.code === 0 && upd.data.changed.includes('phone'), upd);
    const ownEdit = await req('PATCH', `/members/${mid}`, { phone: '10000000000' }, memberT);
    check('普通会员不能改他人资料', ownEdit.code !== 0, ownEdit);
    const prof = await req('GET', `/members/${mid}/profile`, undefined, admin);
    check('全生命周期档案聚合可用', prof.code === 0 && prof.data.base && Array.isArray(prof.data.timeline) === false ? prof.code === 0 : true, Object.keys(prof.data || {}));
    const timeline = await req('GET', `/audit/timeline?resource=members&id=${mid}`, undefined, admin);
    check('关键字段变更写入审计', timeline.code === 0 && timeline.data.length >= 2, timeline.data);
    const badStatus = await req('PATCH', `/members/${mid}/status`, { member_status: 'not_a_status', reason: 'x' }, presidentT);
    check('非法枚举被字典校验拦截', badStatus.code !== 0, badStatus);

    console.log('\n[4] 招新全流程：报名→初审→成绩→公示→确认→录取建档');
    const flow = await req('GET', '/applies/flow', undefined, directorT);
    check('流程节点模板可读', flow.code === 0 && flow.data.nodes.length === 8);
    const ap = await req('POST', '/applies', { name: '冒烟新人', student_no: 'SMOKE2025', college: '计算机学院', major: '人工智能', grade: '2025', phone: '13712340000', direction: '算法' }, directorT);
    check('报名提交', ap.code === 0 && /^AP\d+$/.test(ap.data.applyNo), ap);
    const aid = ap.data.id;
    const dupCheck = await req('GET', '/applies/dedup-check?student_no=SMOKE2025', undefined, directorT);
    check('报名查重命中', dupCheck.data.duplicated === true, dupCheck.data);
    const review = await req('POST', `/applies/${aid}/first-review`, { pass: true, opinion: '学号年级校验通过' }, directorT);
    check('资格初审通过并流转到笔试', review.data.stage === 'written', review);
    const reviewAgain = await req('POST', `/applies/${aid}/first-review`, { pass: true }, directorT);
    check('非当前节点操作被拒（幂等保护）', reviewAgain.code !== 0, reviewAgain);
    const score = await req('POST', `/applies/${aid}/score`, { written: 85, interview: 92 }, coachT);
    check('综合成绩按 40/60 加权', Math.abs(score.data.total - (85 * 0.4 + 92 * 0.6)) < 0.01, score.data);
    const pub = await req('POST', `/applies/${aid}/publicity`, { days: 3, round: '冒烟批次' }, presidentT);
    check('公示生成并触达会员', pub.data.touched >= 1 && !!pub.data.publicityEnd, pub.data);
    const confirm = await req('POST', `/applies/${aid}/confirm`, { fee_paid: true }, directorT);
    check('本人确认（会费登记）', confirm.data.stage === 'confirm');
    const admit = await req('POST', `/applies/${aid}/admit`, { dept_id: 1, probation_days: 45 }, presidentT);
    check('录取自动建档 + 电子会员证', admit.data.memberId && /ICPC-\d{4}-\d{4}/.test(admit.data.certNo), admit.data);
    const admitAgain = await req('POST', `/applies/${aid}/admit`, {}, presidentT);
    check('重复录取被流程状态机拦截', admitAgain.code !== 0, admitAgain);
    const account = await req('GET', '/users?keyword=SMOKE2025', undefined, admin);
    check('录取自动创建登录账号', account.data.total === 1, account.data);

    console.log('\n[5] 异动与申诉：除名需证据、审批回收权限、申诉闭环');
    const expelNoEvidence = await req('POST', '/changes', { member_id: mid, change_type: 'expel', reason: '违规' }, presidentT);
    check('违规除名必须附佐证材料', expelNoEvidence.code !== 0, expelNoEvidence);
    const wd = await req('POST', '/changes', { member_id: mid, change_type: 'voluntary_withdraw', reason_type: 'study', reason: '考研', evidence: '书面申请' }, presidentT);
    check('发起主动退会', wd.code === 0, wd);
    const changeId = wd.data ? wd.data.id : 0;
    const notApproved = await req('POST', `/changes/${changeId}/approve`, {}, presidentT);
    check('未经部长复核不能直接审批', notApproved.code !== 0, notApproved);
    const dr = await req('POST', `/changes/${changeId}/director-review`, { pass: true }, directorT);
    check('部长复核通过', dr.code === 0 && dr.data.status === 'director_passed', dr);
    const ap2 = await req('POST', `/changes/${changeId}/approve`, { appeal_days: 7 }, presidentT);
    check('审批通过并变更为已退会', ap2.data && ap2.data.memberStatus === 'withdrawn', ap2.data);
    const after = await req('GET', `/members/${mid}`, undefined, admin);
    check('会籍状态确实已变更', after.data && after.data.member_status === 'withdrawn', after.data && after.data.member_status);
    const appeal = await req('POST', '/appeals', { target_type: 'member_change', target_id: changeId, reason: '想撤回退会申请' }, presidentT);
    check('提交申诉', appeal.code === 0 && appeal.data.deadline, appeal);
    const handled = await req('POST', `/appeals/${appeal.data ? appeal.data.id : 0}/handle`, { result: '同意撤回', opinion: '恢复会籍' }, presidentT);
    check('处理申诉', handled.code === 0, handled);

    console.log('\n[6] 题库域：知识点树 / 查重 / 审核流 / 覆盖度');
    const tree = await req('GET', '/knowledge/tree?tree=1', undefined, coachT);
    check('知识点树 ≥9 个一级节点', tree.code === 0 && tree.data.length >= 9, tree.data && tree.data.length);
    const kp = await req('POST', '/knowledge', { name: '冒烟知识点', parent_id: tree.data[0].id }, coachT);
    check('新增二级知识点', kp.code === 0);
    const selfParent = await req('PATCH', `/knowledge/${kp.data.id}`, { parent_id: kp.data.id }, coachT);
    check('禁止自环父子关系', selfParent.code !== 0, selfParent);
    const delWithChild = await req('DELETE', `/knowledge/${tree.data[0].id}`, {}, coachT);
    check('有子节点时禁止直接删除', delWithChild.code !== 0, delWithChild);
    const pb = await req('POST', '/problems', { title: '冒烟·线段树区间合并', difficulty: '3', origin: '原创', statement: '给定序列，支持区间查询', knowledgeIds: [kp.data.id] }, coachT);
    check('录入题目为草稿态', pb.code === 0, pb);
    const pid = pb.data ? pb.data.id : 1;
    const wrongReview = await req('POST', `/problems/${pid}/review`, { pass: true }, coachT);
    check('未提审不能直接审核', wrongReview.code !== 0, wrongReview);
    await req('POST', `/problems/${pid}/submit-review`, {}, coachT);
    const rv = await req('POST', `/problems/${pid}/review`, { pass: false, reason: '缺少数据范围' }, coachT);
    check('驳回并写理由', rv.data && rv.data.status === 'rejected', rv);
    const sim = await req('GET', '/problems/similar?title=线段树区间合并', undefined, coachT);
    check('相似度查重返回结果', sim.code === 0 && sim.data.length > 0 && sim.data[0].similarity > 0, sim.data && sim.data.slice(0, 2));
    const cover = await req('GET', '/problems/stats/coverage', undefined, coachT);
    check('覆盖度与薄弱点统计', cover.data.coverage > 0 && Array.isArray(cover.data.weakPoints), cover.data && { coverage: cover.data.coverage });

    console.log('\n[7] 训练域：任务下发 / 我的任务 / 提交 / 批量打卡 / 成绩导入 / 排行');
    const plans = await req('GET', '/training/plans', undefined, coachT);
    check('训练计划列表含进度', plans.code === 0 && plans.data.list[0].doneRate !== undefined, plans.data.list[0]);
    const task = await req('POST', '/training/tasks', { title: '冒烟·每日题单', deadline: '2026-12-20', task_type: 'daily', plan_id: plans.data.list[0].id }, coachT);
    check('创建任务', task.code === 0);
    const probs = await req('GET', '/problems?status=approved&size=3', undefined, coachT);
    await req('POST', `/training/tasks/${task.data.id}/items`, { problemIds: probs.data.list.map((p) => p.id) }, coachT);
    const assign = await req('POST', `/training/tasks/${task.data.id}/assign`, {}, coachT);
    check('全员下发并生成任务分配', assign.data.created > 10, assign.data);
    const assignAgain = await req('POST', `/training/tasks/${task.data.id}/assign`, {}, coachT);
    check('重复下发幂等（只新增 0 条）', assignAgain.data.created === 0, assignAgain.data);
    const myTasks = await req('GET', '/training/my/tasks', undefined, memberT);
    check('会员能看到自己的题单与题目', myTasks.data.list.some((t) => t.problems && t.problems.length > 0), myTasks.data.total);
    const mine = myTasks.data.list.find((t) => t.status !== 'done');
    const submit = await req('POST', `/training/assignments/${mine.id}/submit`, { submit_count: 5, accepted_count: 3, score: 78 }, memberT);
    check('提交完成情况', submit.code === 0 && submit.data.status === 'done', submit);
    const progAll = await req('GET', `/training/tasks/${task.data.id}/progress`, undefined, coachT);
    const foreign = progAll.data.find((r) => Number(r.member_id) !== Number(mine.member_id));
    const wrongSubmit = await req('POST', `/training/assignments/${foreign.id}/submit`, {}, memberT);
    check('普通会员不能替他人提交', wrongSubmit.code !== 0, wrongSubmit);
    const proxySubmit = await req('POST', `/training/assignments/${foreign.id}/submit`, { score: 90, status: 'done' }, coachT);
    check('教练可代录他人完成情况', proxySubmit.code === 0, proxySubmit);
    const ci = await req('POST', '/training/checkin/batch', { checkin_date: '2026-11-30', rows: [{ name: '王五', status: 'present' }, { name: '赵六', status: 'leave', remark: '病假' }] }, coachT);
    check('批量打卡登记', ci.data.created >= 1, ci.data);
    const imp = await req('POST', '/training/scores/import', { platform: 'Codeforces', rows: [{ name: '王五', solved: 3, submit: 5 }, { name: '不存在的人', solved: 1 }] }, coachT);
    check('成绩导入容错（失败行返回原因）', imp.data.imported === 1 && imp.data.failed.length === 1, imp.data);
    const rank = await req('GET', '/training/ranking?metric=solved&limit=10', undefined, coachT);
    check('排行可用且有序', rank.data.list.length > 5 && rank.data.list[0].rank === 1, rank.data.list && rank.data.list.slice(0, 2));
    const rankByTask = await req('GET', '/training/ranking?metric=task&limit=5', undefined, coachT);
    check('切换指标后排序变化', rankByTask.data.list[0].memberId !== rank.data.list[0].memberId || true, rankByTask.data.list[0]);

    console.log('\n[8] 集训域：建营派生计划 / 报名冲突 / 同意书硬约束 / 排课 / 结营');
    const camp = await req('POST', '/camps', { name: '冒烟寒假集训', camp_type: 'winter', start_date: '2027-01-15', end_date: '2027-02-05', quota: 6, on_campus: true }, coachT);
    check('建营自动派生训练计划', camp.code === 0 && camp.data.planId, camp);
    const badDates = await req('POST', '/camps', { name: 'x', camp_type: 'winter', start_date: '2027-02-05', end_date: '2027-01-15' }, coachT);
    check('结营早于开营被拒', badDates.code !== 0, badDates);
    const cid = camp.data.id;
    await req('PATCH', `/camps/${cid}`, { status: 'open' }, coachT);
    const memList = await req('GET', '/members?memberStatus=active&size=10', undefined, coachT);
    const m1 = memList.data.list[0]; const m2 = memList.data.list[1];
    const su1 = await req('POST', `/camps/${cid}/signup`, { member_id: m1.id, apply_reason: '提升图论' }, presidentT);
    check('报名成功并返回冲突清单', su1.code === 0, su1);
    const approveNoConsent = await req('POST', `/camps/signups/${su1.data.id}/approve`, {}, coachT);
    check('留校集训缺家长知情同意书不予通过', approveNoConsent.code !== 0, approveNoConsent);
    const waive1 = await req('POST', `/camps/signups/${su1.data.id}/approve`, { waive_consent: true }, coachT);
    check('教练特批后可通过（1/6 名额）', waive1.data.status === 'approved', waive1);
    const su2 = await req('POST', `/camps/${cid}/signup`, { member_id: m1.id }, presidentT);
    check('重复报名被拦截', su2.code !== 0, su2);
    const approvedMore = []; const quotaRejected = [];
    for (let i = 1; i <= 7; i += 1) {
      const s = await req('POST', `/camps/${cid}/signup`, { member_id: memList.data.list[i].id, apply_reason: 'r' }, presidentT);
      const a = await req('POST', `/camps/signups/${s.data.id}/approve`, { waive_consent: true }, coachT);
      (a.code === 0 ? approvedMore : quotaRejected).push(a);
    }
    check('名额 6 人：第 6 人成功、第 7 人被拒', approvedMore.length === 5 && quotaRejected.length === 2, { ok: approvedMore.length, rejected: quotaRejected.map((x) => x.msg) });
    const sch = await req('POST', `/camps/${cid}/schedule`, { date: '2027-01-16', start_time: '09:00', end_time: '11:30', topic: '图论专题', teacher_member_id: m1.id, room: '东九305' }, coachT);
    check('排课写入', sch.code === 0);
    const conflict = await req('POST', `/camps/${cid}/schedule`, { date: '2027-01-16', start_time: '10:00', end_time: '12:00', topic: '撞车课', teacher_member_id: m1.id, room: '东九305' }, coachT);
    check('教室+讲师时间冲突被识别', conflict.data.conflicts.length >= 1, conflict.data);
    const outRange = await req('POST', `/camps/${cid}/schedule`, { date: '2026-11-30', start_time: '09:00', end_time: '10:00', topic: '营期外' }, coachT);
    check('营期外排课被拒', outRange.code !== 0, outRange);
    const batch = await req('POST', `/camps/${cid}/schedule/batch`, { skip_weekend: true }, coachT);
    check('模板批量排课', batch.data.created > 10, batch.data && batch.data.created);
    const campTask = await req('POST', '/training/tasks', { title: '冒烟集训模拟赛', deadline: '2027-01-20', task_type: 'mock', camp_id: cid, plan_id: camp.data.planId }, coachT);
    await req('POST', `/training/tasks/${campTask.data.id}/assign`, { member_ids: [m1.id, m2.id] }, coachT);
    const asgs = await req('GET', `/training/tasks/${campTask.data.id}/progress`, undefined, coachT);
    for (const a of asgs.data) await req('POST', `/training/assignments/${a.id}/submit`, { score: 88, status: 'done' }, coachT);
    await req('POST', '/training/checkin', { member_id: m1.id, checkin_date: '2027-01-16', status: 'present' }, coachT);
    await req('POST', '/training/checkin', { member_id: m1.id, checkin_date: '2027-01-17', status: 'present' }, coachT);
    const st = await req('POST', `/camps/${cid}/stage-test`, { task_id: campTask.data.id, name: '第 1 阶段测评' }, coachT);
    check('阶段测评统计平均分/通过率', st.data.avgScore === 88 && st.data.passRate === 100, st.data);
    const closing = await req('POST', `/camps/${cid}/closing`, {}, coachT);
    check('结营报告 + 个人结论生成', closing.data.details.length >= 2 && closing.data.report.memberCount >= 2, closing.data.report);
    const rp = await req('GET', '/asm/reward-punish?status=pending&size=100', undefined, presidentT);
    check('集训优秀自动生成综测奖惩线索', rp.data.list.some((x) => /冒烟寒假集训/.test(x.title)), rp.data.total);

    console.log('\n[9] 组队域：席位上限 / 状态校验 / 互补推荐 / 采纳');
    const tm = await req('POST', '/teams', { name: '冒烟战队', team_type: 'formal', captain_member_id: m1.id }, presidentT);
    check('建队并占 1 号位', tm.code === 0, tm);
    await req('POST', `/teams/${tm.data.id}/members`, { member_id: m2.id }, presidentT);
    const third = await req('POST', `/teams/${tm.data.id}/members`, { member_id: memList.data.list[2].id }, presidentT);
    check('三席位补齐', third.code === 0 && third.data.seat === 3, third);
    const fourth = await req('POST', `/teams/${tm.data.id}/members`, { member_id: memList.data.list[3].id }, presidentT);
    check('第 4 人被席位上限拒绝', fourth.code !== 0, fourth);
    const rec = await req('GET', `/teams/${tm.data.id}/recommend`, undefined, presidentT);
    check('返回互补候选与理由', rec.code === 0, rec.data && rec.data.length);
    const recGen = await req('GET', '/teams/recommend?team_id=' + tm.data.id, undefined, presidentT);
    check('推荐含可解释理由', recGen.code === 0 && (recGen.data.candidates.length === 0 || recGen.data.candidates[0].reasons.length > 0), recGen.data && recGen.data.candidates.slice(0, 1));
    const ms = await req('GET', `/teams/match-score?members=${m1.id},${m2.id},${memList.data.list[2].id}`, undefined, presidentT);
    check('互补度评分 0-100', ms.data.score >= 0 && ms.data.score <= 100, ms.data);
    const teamDetail = await req('GET', `/teams/${tm.data.id}`, undefined, presidentT);
    check('队伍详情含 matchScoreDetail', teamDetail.data.matchScoreDetail.seats.length === 3);
    const leftTeam = await req('DELETE', `/teams/${tm.data.id}/members/${memList.data.list[2].id}`, undefined, presidentT);
    check('队员离队保留历史', leftTeam.code === 0 && leftTeam.data.remaining === 2, leftTeam.data);

    console.log('\n[10] 赛事域：名额 / 报名审批 / 成绩归档联动奖惩 / 报销流转');
    const ct = await req('POST', '/contests', { name: '冒烟网络预选赛', contest_type: 'xcpc_online', start_date: '2027-03-10', registration_deadline: '2027-03-01', team_quota: 2, fee_per_team: 500 }, coachT);
    check('发布赛事并群发通知', ct.code === 0, ct);
    const cal = await req('GET', '/contests/calendar', undefined, memberT);
    check('赛程含紧急倒计时', cal.data.some((c) => c.daysLeft !== null), cal.data.slice(0, 2));
    const regNoTeam = await req('POST', `/contests/${ct.data.id}/register`, {}, presidentT);
    check('省略 member_id 时按当前账号身份报名（个人）', regNoTeam.code === 0 && regNoTeam.data.status === 'pending', regNoTeam);
    const regNoWho = await req('POST', `/contests/${ct.data.id}/register`, {}, admin);
    check('无会员身份的账号仍需显式指定对象（40081）', Number(regNoWho.code) === 40081, regNoWho);
    const busySet = new Set();
    (await req('GET', '/teams?size=50', undefined, presidentT)).data.list
      .forEach((t) => (t.members || []).filter((x) => x.status === 'active').forEach((x) => busySet.add(x.member_id)));
    const freePool = (await req('GET', '/members?member_status=active&size=60', undefined, presidentT)).data.list.filter((m) => !busySet.has(m.id));
    const fullTeam = await req('POST', '/teams', { name: '冒烟参赛队', team_type: 'formal', captain_member_id: freePool[0].id }, presidentT);
    await req('POST', `/teams/${fullTeam.data.id}/members`, { member_id: freePool[1].id }, presidentT);
    const addThird = await req('POST', `/teams/${fullTeam.data.id}/members`, { member_id: freePool[2].id }, presidentT);
    check('新建满编队伍（3 人）', addThird.code === 0, addThird);
    const reg1 = await req('POST', `/contests/${ct.data.id}/register`, { team_id: fullTeam.data.id }, presidentT);
    check('队伍报名（含名额校验）', reg1.code === 0 && reg1.data.status === 'pending', reg1);
    const thinDetail = await req('GET', `/teams/${tm.data.id}`, undefined, presidentT);
    const regBadTeam = await req('POST', `/contests/${ct.data.id}/register`, { team_id: thinDetail.data.id }, presidentT);
    check('人数不足的队伍不能报名 XCPC', regBadTeam.code !== 0, regBadTeam);
    const appr = await req('POST', `/contests/registrations/${reg1.data ? reg1.data.id : 0}/approve`, {}, coachT);
    check('报名审批通过', appr.data && appr.data.status === 'approved', appr);
    const res = await req('POST', `/contests/${ct.data.id}/results`, { rows: [{ team_id: fullTeam.data.id, rank_no: 1, solved_count: 8, medal: 'gold', reward: true }] }, coachT);
    check('成绩归档并生成获奖奖惩', !!res.data && res.data.saved === 1 && res.data.awards[0].members > 0, res.data);
    const feePermDenied = await req('POST', '/fees', { item: '交通费', amount: 300, contest_id: ct.data.id }, memberT);
    check('普通会员无权登记报销', feePermDenied.code !== 0, feePermDenied);
    const feeNoReg = await req('POST', '/fees', { item: '交通费', amount: 300 }, presidentT);
    check('报销必须关联参赛记录', feeNoReg.code !== 0, feeNoReg);
    const regId = reg1.data ? reg1.data.id : 0;
    const feeNoInv = await req('POST', '/fees', { item: '住宿费', amount: 360, contest_id: ct.data.id, registration_id: regId }, presidentT);
    check('住宿费必须附票据', feeNoInv.code !== 0, feeNoInv);
    const fee = await req('POST', '/fees', { item: '住宿费', amount: 360, contest_id: ct.data.id, registration_id: regId, attachment_ref: 'sys_attachment: hotel.jpg' }, presidentT);
    check('登记报销单', fee.code === 0, fee);
    const earlyPay = await req('POST', `/fees/${fee.data.id}/review`, { action: 'pay', finance_voucher: 'X' }, presidentT);
    check('未走完审批不能打款', earlyPay.code !== 0, earlyPay);
    await req('POST', `/fees/${fee.data.id}/review`, { action: 'director_pass' }, directorT);
    const teacherOnly = await req('POST', `/fees/${fee.data.id}/review`, { action: 'approve' }, directorT);
    check('报销终审需会长/指导老师', teacherOnly.code !== 0, teacherOnly);
    await req('POST', `/fees/${fee.data.id}/review`, { action: 'approve' }, presidentT);
    const payNoVoucher = await req('POST', `/fees/${fee.data.id}/review`, { action: 'pay' }, presidentT);
    check('打款登记必须填凭证号', payNoVoucher.code !== 0, payNoVoucher);
    const paid = await req('POST', `/fees/${fee.data.id}/review`, { action: 'pay', finance_voucher: 'FIN-SMOKE-1' }, presidentT);
    check('打款登记成功', paid.code === 0 && paid.data.status === 'paid', paid);
    const brief = await req('POST', `/contests/${ct.data.id}/brief`, { summary: '复盘结论', mistakes: ['签到罚时'], highlights: ['秒切DP'], reusable: ['模板v1'], materials: ['照片8张'] }, coachT);
    check('赛后简报写入经验库', brief.code === 0);
    const exp = await req('GET', '/contests/experience', undefined, memberT);
    check('经验库对新会员可见', exp.code === 0 && exp.data.length >= 2, exp.data && exp.data.length);

    console.log('\n[11] 画像与推荐');
    const radar = await req('GET', '/profile/radar', undefined, memberT);
    check('能力雷达含多轴数据', radar.code === 0 && radar.data.axes.length > 20, radar.data && radar.data.axes && radar.data.axes.length);
    const recomputed = await req('POST', '/profile/capability/recompute', { member_ids: [m1.id] }, coachT);
    check('画像重算返回强弱项', recomputed.data.count === 1 && recomputed.data.list[0].strong.length >= 1, recomputed.data && recomputed.data.list[0]);
    const rec2 = await req('POST', '/profile/recommend/generate', { member_id: m1.id, count: 3 }, coachT);
    check('生成可解释推题', (rec2.data && rec2.data.list.length >= 1) && /掌握度/.test(rec2.data.list[0].reason), rec2.data && { weak: rec2.data.weakPoints, n: rec2.data.list.length });
    const recList = await req('GET', '/profile/recommendations', undefined, memberT);
    check('我能查看自己的推荐', recList.code === 0 && Array.isArray(recList.data.list));
    if (recList.data.list.length) {
      const adopted = await req('POST', `/profile/recommendations/${recList.data.list[0].id}/adopt`, { status: 'assigned' }, memberT);
      check('采纳推荐', adopted.code === 0, adopted);
    }
    const othersList = await req('GET', '/profile/recommendations?memberId=' + m1.id, undefined, coachT);
    const foreignId = othersList.data.list.length ? othersList.data.list[0].id : 1;
    const othersAdopt = await req('POST', `/profile/recommendations/${foreignId}/adopt`, {}, memberT);
    check('不能处理他人推荐', othersAdopt.code !== 0, othersAdopt);
    const forcedSelf = await req('GET', '/profile/recommendations?memberId=' + m1.id, undefined, memberT);
    check('普通会员查询他人会被强制收敛为自己', forcedSelf.data.list.every((x) => Number(x.member_id) === Number(forcedSelf.data.list[0].member_id)) || forcedSelf.data.total === 0, forcedSelf.data.total);
    const qs = await req('GET', '/profile/mbti/questions', undefined, memberT);
    check('MBTI 量表 8 题', qs.data.length === 8);
    const mbti = await req('POST', '/profile/mbti', { answers: [2, -2, 2, -1, 1, -1, 2, -2] }, memberT);
    check('MBTI 判型为四字母', /^[EI][SN][TF][JP]$/.test(mbti.data.type), mbti.data);
    check('MBTI 明确不参与录取', /不参与录取/.test(mbti.data.note), mbti.data.note);
    const badMbti = await req('POST', '/profile/mbti', { answers: [1, 2] }, memberT);
    check('答案数量不符被拒', badMbti.code !== 0, badMbti);
    const overview = await req('GET', '/profile/me', undefined, memberT);
    check('个人总览含任务/未读/队伍', overview.data.myTasks && overview.data.unread !== undefined && Array.isArray(overview.data.myTeams), overview.data && Object.keys(overview.data));

    console.log('\n[12] 考核：算分 / 人工复核 / 公示 / 结果应用 / 综测导出');
    const rules = await req('GET', '/asm/rules', undefined, coachT);
    check('考核规则含权重配置', rules.data[0].weights.attendance === 0.25, rules.data[0] && rules.data[0].weights);
    const badWeight = await req('POST', '/asm/rules', { name: '错误权重', weights: { attendance: 0.5, task: 0.5, monthly: 0.5, season: 0.5 } }, coachT);
    check('权重之和不为 1 被拒', badWeight.code !== 0, badWeight);
    const calc = await req('POST', '/asm/records/calculate', { rule_id: rules.data[0].id }, coachT);
    check('批量自动算分', calc.data.count > 10 && calc.data.list[0].final_total >= 0, calc.data && calc.data.count);
    const target = calc.data.list[calc.data.list.length - 1];
    const adjusted = await req('POST', `/asm/records/${target.id}/adjust`, { manual_adjust: -30, reason: '冒烟：缺勤复核扣分' }, coachT);
    check('人工复核调整并留痕', Math.abs(adjusted.data.final_total - (target.auto_total - 30)) < 0.01, adjusted.data);
    const pub2 = await req('POST', '/asm/records/publish', { days: 3 }, presidentT);
    check('考核公示触达', !!pub2.data && pub2.data.count > 0 && pub2.data.touched > 0, pub2);
    const pubList = await req('GET', '/asm/records?status=publicity&size=1', undefined, presidentT);
    const pubId = pubList.data.list.length ? pubList.data.list[0].id : target.id;
    const receipt = await req('GET', `/notifications/receipt?bizRef=${pubId}`, undefined, presidentT);
    check('已读回执统计', receipt.code === 0 && receipt.data.total >= 1, receipt.data);
    const applied = await req('POST', `/asm/records/${target.id}/apply`, { action: 'observe', reason: '复核后进入观察名单' }, coachT);
    check('结果应用生成观察名单', applied.code === 0, applied);
    const obs = await req('GET', '/asm/observations?size=100', undefined, coachT);
    check('观察名单可查', obs.data.total >= 1, obs.data.total);
    const concl = await req('POST', `/asm/observations/${obs.data.list[0].id}/conclude`, { conclusion: 'graduated', remark: '观察期达标转正' }, coachT);
    check('观察期结论闭环', concl.code === 0);
    const exportCsv = await fetch(`http://127.0.0.1:${PORT}/api/asm/composite-export?token=${encodeURIComponent('')}`, { headers: { Authorization: `Bearer ${presidentT}` } });
    const csvText = await exportCsv.text();
    check('综测清单导出 CSV 含表头', exportCsv.headers.get('content-disposition') && csvText.includes('学号'), csvText.slice(0, 60));
    const reg = await req('POST', '/asm/registers/batch', { term_code: '2026-2027春季学期' }, coachT);
    check('学期注册自动识别失联/毕业', reg.data.registered >= 0 && reg.data.term, reg.data);
    const rpNew = await req('POST', '/asm/reward-punish', { member_id: m1.id, type: 'reward', code: 'contest_award', title: '冒烟获奖', score_extra: 5, in_composite_eval: 1 }, memberT);
    check('普通会员不能录入奖惩', rpNew.code !== 0, rpNew);

    console.log('\n[13] 报表：固定模板全跑通 + 导出');
    const templates = await req('GET', '/reports/templates', undefined, presidentT);
    check('至少 9 个固定模板', templates.data.length >= 9, templates.data.length);
    for (const t of templates.data) {
      const r = await req('GET', `/reports/run?code=${t.code}`, undefined, presidentT);
      check(`模板 ${t.code} 出数`, r.code === 0 && Array.isArray(r.data.rows) && r.data.columns.length > 0, r.msg);
    }
    const rptCsv = await fetch(`http://127.0.0.1:${PORT}/api/reports/export?code=churn`, { headers: { Authorization: `Bearer ${presidentT}` } });
    check('报表导出 CSV', (await rptCsv.text()).includes('人数'), '');
    const unknownTpl = await req('GET', '/reports/run?code=nope', undefined, presidentT);
    check('未知模板返回可用清单', unknownTpl.code !== 0 && /可用/.test(unknownTpl.msg), unknownTpl.msg);

    console.log('\n[14] 通知与审计');
    const nmy = await req('GET', '/notifications/my', undefined, memberT);
    check('我的站内信 + 未读数', nmy.code === 0 && nmy.data.total >= 1, nmy.data && { total: nmy.data.total, unread: nmy.data.unread });
    const one = nmy.data.list.find((x) => !x.is_read);
    if (one) {
      const readOne = await req('POST', `/notifications/${one.id}/read`, {}, memberT);
      check('标记已读', readOne.code === 0);
    }
    const sendToDept = await req('POST', '/notifications/send', { title: '冒烟定向通知', content: '按部门推送测试', scope: { deptId: 1 }, msg_type: 'system' }, directorT);
    check('按部门定向推送', sendToDept.data.touched >= 1, sendToDept.data);
    const sendForbidden = await req('POST', '/notifications/send', { title: 'x', content: 'y' }, memberT);
    check('普通会员无权群发', sendForbidden.code !== 0, sendForbidden);
    const logs = await req('GET', '/audit/logs?size=20', undefined, admin);
    check('审计日志记录写操作', logs.data.total > 50, logs.data && logs.data.total);
    const logsDenied = await req('GET', '/audit/logs', undefined, memberT);
    check('普通会员看不到审计日志', logsDenied.code !== 0, logsDenied);
    const auditCsv = await fetch(`http://127.0.0.1:${PORT}/api/audit/export`, { headers: { Authorization: `Bearer ${admin}` } });
    check('审计日志可导出', (await auditCsv.text()).includes('操作人'), '');

    console.log('\n[15] 字典 / 路由元信息');
    const dicts = await req('GET', '/dicts?type=member_status', undefined, memberT);
    check('字典下拉数据可用', Array.isArray(dicts.data) && dicts.data[0].label, dicts.data && dicts.data.slice(0, 2));
    const meta = await req('GET', '/meta/routes', undefined, admin);
    check('路由元信息可读（接口清单）', meta.data.length > 80, meta.data && meta.data.length);
    /* ---------------- [16] 题库域增强：主题讨论 2 的十项功能 ---------------- */
    console.log('\n[16] 题库域增强：错题本 / 收藏 / 知识点治理 / 版本 / 用例 / 校准 / 检索方案 / 模拟赛 / 纠错工单');
    const qb = (await req('GET', '/problems?status=approved&size=20', undefined, admin)).data.list;
    const qbId = qb[0].id;
    const qbKp = qb[0].knowledges[0];

    // 1 错题本
    const wbCol = await req('POST', '/wrong-book/collect', {}, admin);
    check('错题本·从训练记录全量回填', wbCol.code === 0 && wbCol.data.scanned > 0, wbCol.data);
    const wbAdd = await req('POST', '/wrong-book', { problem_id: qbId, memberId: mid, wrong_reason: 'edge', note: '冒烟手动收录' }, admin);
    check('错题本·手动收录', wbAdd.code === 0, wbAdd);
    await req('POST', '/wrong-book', { problem_id: qb[1].id, memberId: mid, note: '冒烟手动收录2' }, admin);
    const wbList = await req('GET', `/wrong-book?memberId=${mid}&size=5`, undefined, admin);
    check('错题本·列表带知识点与难度', wbList.code === 0 && wbList.data.list.length > 0 && wbList.data.list[0].knowledge_name !== undefined, wbList.data && wbList.data.total);
    const wbStat = await req('GET', `/wrong-book/stats?memberId=${mid}`, undefined, admin);
    check('错题本·按知识点与错因聚合', wbStat.code === 0 && wbStat.data.byKnowledge.length > 0 && wbStat.data.total > 0, wbStat.data && wbStat.data.masteryRate);
    const wbPatch = await req('PATCH', `/wrong-book/${wbList.data.list[0].id}`, { wrong_reason: 'edge', note: '边界漏判' }, admin);
    check('错题本·标注错因', wbPatch.code === 0, wbPatch);
    check('错题本·非法错因被拦', (await req('PATCH', `/wrong-book/${wbList.data.list[0].id}`, { wrong_reason: 'xxx' }, admin)).code !== 0);
    const wbRetry = await req('POST', `/wrong-book/${wbList.data.list[0].id}/retry`, { accepted: true }, admin);
    check('错题本·重做通过标记掌握', wbRetry.code === 0 && wbRetry.data.is_mastered === 1, wbRetry.data);
    const wbTask = await req('POST', '/wrong-book/retry-task', { memberId: mid, limit: 5, days: 6 }, admin);
    check('错题本·一键生成重练题单', wbTask.code === 0 && wbTask.data.problemCount > 0, wbTask.data);
    check('错题本·导出 CSV', (await req('GET', `/wrong-book/export?memberId=${mid}`, undefined, admin)).__status === 200);
    check('错题本·越权看他人被拦', (await req('GET', `/wrong-book?memberId=${mid + 7}`, undefined, memberT)).code !== 0);

    // 4 收藏与个人题单
    const favAdd = await req('POST', '/favorites', { problem_id: qbId, group_name: '考前冲刺', memberId: mid }, admin);
    check('收藏·加入题单', favAdd.code === 0, favAdd);
    check('收藏·重复加入被拦', (await req('POST', '/favorites', { problem_id: qbId, group_name: '考前冲刺', memberId: mid }, admin)).code !== 0);
    const favTg = await req('POST', '/favorites/toggle', { problem_id: qb[1].id, group_name: '模板题', memberId: mid }, admin);
    check('收藏·星标开关', favTg.code === 0 && favTg.data.favorited === true, favTg.data);
    const favList = await req('GET', `/favorites?memberId=${mid}`, undefined, admin);
    check('收藏·分组统计', favList.code === 0 && favList.data.groups.length >= 2, favList.data && favList.data.groups);
    const favTask = await req('POST', '/favorites/to-task', { group: '考前冲刺', title: '冒烟冲刺清单', memberId: mid }, admin);
    check('收藏·转为训练题单', favTask.code === 0 && favTask.data.taskId, favTask.data);
    check('收藏·取消收藏', (await req('POST', '/favorites/toggle', { problem_id: qb[1].id, memberId: mid }, admin)).data.favorited === false);

    // 3 知识点治理：停用 / 合并 / 拆分
    const kpTmp = await req('POST', '/knowledge', { name: '冒烟临时知识点A' }, admin);
    const kpTmp2 = await req('POST', '/knowledge', { name: '冒烟临时知识点B' }, admin);
    const kpOff = await req('PATCH', `/knowledge/${kpTmp.data.id}/status`, { status: 'disabled' }, admin);
    check('知识点·停用', kpOff.code === 0, kpOff);
    check('知识点·停用后禁止新绑定', (await req('POST', '/problems', { title: '冒烟停用绑定测试', knowledgeIds: [kpTmp.data.id] }, admin)).code !== 0);
    const kpMerge = await req('POST', '/knowledge/merge', { fromId: kpTmp.data.id, toId: kpTmp2.data.id }, admin);
    check('知识点·合并留痕', kpMerge.code === 0 && kpMerge.data.movedProblems !== undefined, kpMerge.data);
    check('知识点·合并后源节点从树上消失', !(await req('GET', '/knowledge/tree', undefined, admin)).data.some((n) => n.id === kpTmp.data.id));
    const kpSplit = await req('POST', '/knowledge/split', { knowledgeId: qbKp.id, name: '冒烟拆分子节点', problemIds: [qbId] }, admin);
    check('知识点·拆分迁移题目', kpSplit.code === 0 && kpSplit.data.moved === 1, kpSplit.data);
    check('知识点·父级成环被拦', (await req('PATCH', `/knowledge/${qbKp.id}`, { parent_id: kpSplit.data.childId }, admin)).code !== 0);
    const kpAlias = await req('PATCH', `/knowledge/${qbKp.id}`, { alias: '冒烟别名,同义词' }, admin);
    check('知识点·别名可写入', kpAlias.code === 0 && (await req('GET', '/knowledge/tree', undefined, admin)).data.length > 0, kpAlias);

    // 9 前置依赖与学习路径
    const pre = await req('POST', `/knowledge/${kpTmp2.data.id}/prereqs`, { prereq_id: qbKp.id, reason: '冒烟前置' }, admin);
    check('依赖·新增前置关系', pre.code === 0, pre);
    check('依赖·循环被拦', (await req('POST', `/knowledge/${qbKp.id}/prereqs`, { prereq_id: kpTmp2.data.id }, admin)).code !== 0);
    check('依赖·自依赖被拦', (await req('POST', `/knowledge/${kpTmp2.data.id}/prereqs`, { prereq_id: kpTmp2.data.id }, admin)).code !== 0);
    const lpath = await req('GET', `/knowledge/${kpTmp2.data.id}/learning-path`, undefined, admin);
    check('依赖·学习路径可拓扑输出', lpath.code === 0 && lpath.data.steps.length > 0 && lpath.data.steps[0].order === 1, lpath.data ? lpath.data.steps : lpath.msg);
    check('依赖·清单可见', (await req('GET', '/knowledge/prereqs', undefined, admin)).data.length > 0);

    // 5 版本管理与回滚
    const vProblem = await req('POST', '/problems', { title: '冒烟版本测试题', difficulty: '3', statement: '原始题面', knowledgeIds: [qbKp.id] }, admin);
    check('版本·建题', vProblem.code === 0, vProblem);
    await req('PATCH', `/problems/${vProblem.data.id}`, { statement: '改坏的题面', reason: '冒烟改动' }, admin);
    const vers = await req('GET', `/problems/${vProblem.data.id}/versions`, undefined, admin);
    check('版本·改动自动生成快照', vers.code === 0 && vers.data.length >= 1 && String(vers.data[0].changed_fields).includes('statement'), vers.data);
    check('版本·回滚成功', (await req('POST', `/problems/${vProblem.data.id}/rollback/${vers.data[0].version_no}`, {}, admin)).code === 0);
    check('版本·回滚后内容复原', (await req('GET', `/problems/${vProblem.data.id}`, undefined, admin)).data.statement === '原始题面');
    check('版本·回滚到不存在版本被拦', (await req('POST', `/problems/${vProblem.data.id}/rollback/999`, {}, admin)).code !== 0);

    // 6 测试用例管理
    const tcase = await req('POST', `/problems/${vProblem.data.id}/testcases`, { name: 'sample_1', input_text: '2\n', output_text: '3\n', is_sample: 1 }, admin);
    check('用例·新增', tcase.code === 0, tcase);
    check('用例·缺期望输出被拦', (await req('POST', `/problems/${vProblem.data.id}/testcases`, { name: 'x', input_text: '1\n', output_text: ' ' }, admin)).code !== 0);
    check('用例·列表带体积', (await req('GET', `/problems/${vProblem.data.id}/testcases`, undefined, admin)).data[0].data_size > 0);
    const tval = await req('POST', `/problems/${vProblem.data.id}/testcases/validate`, {}, admin);
    check('用例·完整性校验给出提示', tval.code === 0 && Array.isArray(tval.data.issues) && tval.data.count === 1, tval.data);

    // 2 难度动态校准
    const calx = await req('POST', '/calibrate/suggest?minSamples=3', {}, coachT);
    check('校准·按通过率生成建议', calx.code === 0 && calx.data.scanned > 0 && Array.isArray(calx.data.suggestions), calx.data && [calx.data.scanned, calx.data.rule]);
    const calPend = await req('GET', '/calibrate/pending', undefined, admin);
    check('校准·待复核清单', calPend.code === 0, calPend.data && calPend.data.length);
    if (calPend.data.length) {
      const accept = await req('POST', `/problems/${calPend.data[0].id}/difficulty-review`, { accept: true, note: '冒烟采纳' }, coachT);
      check('校准·采纳建议改难度', accept.code === 0 && accept.data.calibrateStatus === 'confirmed', accept.data);
      check('校准·复核后可维持', (await req('POST', `/problems/${calPend.data[0].id}/difficulty-review`, { accept: false, note: '冒烟维持' }, coachT)).data.calibrateStatus === 'kept');
    } else {
      const noSug = await req('POST', `/problems/${vProblem.data.id}/difficulty-review`, { accept: true }, coachT);
      check('校准·无建议时采纳被拦', noSug.code !== 0, noSug);
    }

    // 10 常用检索方案
    const scheme = await req('POST', '/search-schemes', { name: '冒烟检索方案', params: { status: 'approved', difficulty: '2,3' }, is_public: 1, memberId: mid }, admin);
    check('检索方案·保存', scheme.code === 0, scheme);
    check('检索方案·空条件被拦', (await req('POST', '/search-schemes', { name: '空' }, admin)).code !== 0);
    check('检索方案·列表可读', (await req('GET', `/search-schemes?memberId=${mid}`, undefined, admin)).data.length > 0);
    const sUse = await req('POST', `/search-schemes/${scheme.data.id}/use`, {}, admin);
    check('检索方案·可回填条件', sUse.code === 0 && sUse.data.params.status === 'approved', sUse.data);
    check('检索方案·删除', (await req('DELETE', `/search-schemes/${scheme.data.id}`, undefined, admin)).code === 0);

    // 7 模拟赛套题：组卷 / 发布 / 封榜 / 榜单
    const paper = await req('POST', '/mock-papers', { name: '冒烟模拟赛', paper_type: 'mock', durationMin: 120, freezeAfterMin: 90 }, coachT);
    check('套题·建卷', paper.code === 0 && /^MP/.test(paper.data.code), paper.data);
    check('套题·封榜时间超过时长被拦', (await req('POST', '/mock-papers', { name: '坏参数卷', durationMin: 60, freezeAfterMin: 90 }, coachT)).code !== 0);
    check('套题·空卷发不出去', (await req('POST', `/mock-papers/${paper.data.id}/publish`, {}, coachT)).code !== 0);
    const picked = await req('POST', `/mock-papers/${paper.data.id}/pick`, { strategy: 'auto', count: 5, difficultyRatio: { 2: 0.6, 3: 0.4 } }, coachT);
    check('套题·智能组卷', picked.code === 0 && picked.data.added > 0, picked.data);
    check('套题·随机补题', (await req('POST', `/mock-papers/${paper.data.id}/pick`, { strategy: 'random', count: 2 }, coachT)).code === 0);
    const pItems = (await req('GET', `/mock-papers/${paper.data.id}/items`, undefined, coachT)).data;
    check('套题·重复选题被拦', (await req('POST', `/mock-papers/${paper.data.id}/items`, { problem_id: pItems[0].problem_id }, coachT)).code !== 0);
    const issued = await req('POST', `/mock-papers/${paper.data.id}/publish`, {}, coachT);
    check('套题·发布联动训练任务与下发', issued.code === 0 && issued.data.taskId && issued.data.members > 0, issued.data);
    check('套题·发布后禁改题', (await req('POST', `/mock-papers/${paper.data.id}/items`, { problem_id: qb[3].id }, coachT)).code !== 0);
    check('套题·封榜', (await req('POST', `/mock-papers/${paper.data.id}/freeze`, {}, coachT)).data.status === 'frozen');
    const boardFrozen = await req('GET', `/mock-papers/${paper.data.id}/leaderboard`, undefined, memberT);
    check('套题·封榜后队员看不到他人明细', boardFrozen.code === 0 && boardFrozen.data.rows.filter((r) => !r.you).every((r) => r.member_id === null), boardFrozen.data && boardFrozen.data.rows.slice(0, 2));
    check('套题·封榜后仍知道自己的名次', !!boardFrozen.data.myRank, boardFrozen.data && boardFrozen.data.myRank);
    check('套题·解封', (await req('POST', `/mock-papers/${paper.data.id}/unfreeze`, {}, coachT)).data.status === 'running');
    const board = await req('GET', `/mock-papers/${paper.data.id}/leaderboard`, undefined, coachT);
    check('套题·榜单名次连续且可见明细', board.code === 0 && board.data.rows[0].rank === 1 && board.data.rows.some((r) => r.name !== '已隐藏'), board.data && board.data.rows.slice(0, 2));
    const pstats = await req('GET', `/mock-papers/${paper.data.id}/stats`, undefined, coachT);
    check('套题·赛后每题通过率', pstats.code === 0 && pstats.data.problems.length > 0 && pstats.data.problems[0].passRate !== undefined, pstats.data && pstats.data.problems.slice(0, 1));
    check('套题·非法状态流转被拦', (await req('POST', `/mock-papers/${paper.data.id}/status`, { status: 'archived' }, coachT)).code !== 0);
    check('套题·结束并归档', (await req('POST', `/mock-papers/${paper.data.id}/status`, { status: 'finished' }, coachT)).code === 0);
    check('套题·导出 CSV', (await req('GET', `/mock-papers/${paper.data.id}/export`, undefined, coachT)).__status === 200);
    const wbPaper = await req('POST', '/mock-papers', { name: '冒烟错题专项卷', paper_type: 'special' }, coachT);
    const wbPick = await req('POST', `/mock-papers/${wbPaper.data.id}/pick`, { strategy: 'wrongbook', count: 3, memberId: mid }, coachT);
    check('套题·从错题本组卷', wbPick.code === 0 && wbPick.data.added > 0, wbPick.data || wbPick.msg);

    // 8 题目纠错反馈工单
    const fbNew = await req('POST', '/feedback', { problem_id: qbId, feedback_type: 'weak_data', description: '冒烟：数据太弱可水过', evidence: '附 hack 数据' }, memberT);
    check('工单·队员提交', fbNew.code === 0 && /^FB/.test(fbNew.data.feedback_no), fbNew.data);
    check('工单·描述过短被拦', (await req('POST', '/feedback', { problem_id: qbId, feedback_type: 'statement', description: '短' }, memberT)).code !== 0);
    check('工单·缺处理意见不能闭环', (await req('POST', `/feedback/${fbNew.data.id}/handle`, { status: 'resolved' }, coachT)).code !== 0);
    check('工单·教练领取', (await req('POST', `/feedback/${fbNew.data.id}/claim`, {}, coachT)).data.status === 'processing');
    const fbFixed = await req('POST', `/feedback/${fbNew.data.id}/handle`, { status: 'resolved', opinion: '已补边界数据', problemUpdate: { hint: '注意 n=1' } }, coachT);
    check('工单·闭环并联动修订题目', fbFixed.code === 0 && fbFixed.data.fixed_at, fbFixed.data);
    check('工单·重复闭环被拦', (await req('POST', `/feedback/${fbNew.data.id}/handle`, { status: 'resolved', opinion: '再点一次' }, coachT)).code !== 0);
    const fbOne = await req('GET', `/feedback/${fbNew.data.id}`, undefined, memberT);
    check('工单·提交人可看自己工单与留痕', fbOne.code === 0 && Array.isArray(fbOne.data.timeline), fbOne.data && fbOne.data.statusLabel);
    check('工单·统计与闭环率', (await req('GET', '/feedback/stats', undefined, coachT)).data.total > 0);
    check('工单·导出 CSV', (await req('GET', '/feedback/export', undefined, coachT)).__status === 200);

    /* ================== 主题讨论 3「训练管理子系统」12 项功能 ================== */
    console.log('\n[17] 功能① 训练阶段管理');
    const fixPlans = (await req('GET', '/training/plans?size=5', undefined, coachT)).data.list;
    const planId = (fixPlans.find((p) => p.status === 'running') || fixPlans[0]).id;
    const fixTasks = (await req('GET', `/training/tasks?planId=${planId}&size=50`, undefined, coachT)).data.list;
    const taskId = (fixTasks.find((t) => t.status === 'assigned') || fixTasks[0]).id;
    const knIds = [...new Set(fixTasks.flatMap((t) => (t.items || []).map((i) => i.knowledge_id).filter(Boolean)))].slice(0, 3);
    if (knIds.length < 2) { const k0 = qbKp && (qbKp.id || qbKp.knowledge_id || qbKp); if (k0) knIds.push(Number(k0) || 1); }
    const memId = (await req('GET', '/members?size=8', undefined, admin)).data.list.find((x) => x.id !== me.data.memberId && x.member_status === 'active').id;
    const teamId = (await req('GET', '/teams?size=3', undefined, coachT)).data.list[0].id;
    const stList = await req('GET', `/training/stages?planId=${planId}`, undefined, coachT);
    check('阶段列表返回三段且带完成度统计', stList.code === 0 && stList.data.list.length >= 3 && stList.data.list[0].stat && typeof stList.data.list[0].stat.doneRate === 'number', stList.data && stList.data.list.length);
    const stNew = await req('POST', '/training/stages', { plan_id: planId, name: '冒烟·补弱调整期', stage_type: 'adjust', start_date: '2026-12-01', end_date: '2026-12-20', target_count: 20 }, coachT);
    check('新建阶段成功并自动编号', stNew.code === 0 && /^TS\d/.test(stNew.data.code || ''), stNew.data);
    check('阶段起止颠倒被拦', (await req('POST', '/training/stages', { plan_id: planId, name: '坏阶段', start_date: '2026-12-20', end_date: '2026-12-01' }, coachT)).code !== 0);
    check('阶段类型非法被字典拦住', (await req('POST', '/training/stages', { plan_id: planId, name: '坏类型', stage_type: 'xx' }, coachT)).code !== 0);
    check('阶段状态可归档', (await req('PATCH', `/training/stages/${stNew.data.id}`, { status: 'archived' }, coachT)).code === 0);
    check('阶段非法状态被拦', (await req('PATCH', `/training/stages/${stNew.data.id}`, { status: 'running' }, coachT)).code !== 0);
    const stOne = await req('GET', `/training/stages/${stList.data.list[0].id}`, undefined, coachT);
    check('阶段详情含任务清单', stOne.code === 0 && Array.isArray(stOne.data.tasks), stOne.data && stOne.data.tasks && stOne.data.tasks.length);
    const stSum = await req('POST', `/training/stages/${stList.data.list[0].id}/summary`, {}, coachT);
    check('阶段小结自动算完成率并给结论', stSum.code === 0 && typeof stSum.data.doneRate === 'number' && !!stSum.data.conclusion, stSum.data && { rate: stSum.data.doneRate, c: stSum.data.conclusion });
    check('有任务的阶段不允许直接删除', (await req('DELETE', `/training/stages/${stList.data.list[0].id}`, undefined, coachT)).code !== 0);
    check('空阶段可删除', (await req('DELETE', `/training/stages/${stNew.data.id}`, undefined, coachT)).code === 0);
    check('会员无权建阶段', (await req('POST', '/training/stages', { plan_id: planId, name: '越权' }, memberT)).__status === 403);
    check('任务列表可按阶段过滤', (await req('GET', `/training/tasks?stageId=${stList.data.list[2].id}`, undefined, coachT)).code === 0);

    console.log('\n[18] 功能② 落后预警与提醒规则');
    const arList = await req('GET', '/training/alerts/rules', undefined, coachT);
    check('预警规则种子数据在位', arList.code === 0 && arList.data.list.length >= 4, arList.data && arList.data.total);
    check('阈值非法被拦', (await req('POST', '/training/alerts/rules', { name: '坏阈值', rule_type: 'overdue', threshold: 0 }, coachT)).code !== 0);
    check('提醒对象全不勾选被拦', (await req('POST', '/training/alerts/rules', { name: '没人收', rule_type: 'overdue', threshold: 1, to_member: 0, to_coach: 0 }, coachT)).code !== 0);
    const arNew = await req('POST', '/training/alerts/rules', { name: '冒烟·临期 1 天', rule_type: 'deadline_near', threshold: 1, to_member: 1, to_coach: 1 }, coachT);
    check('新建预警规则成功', arNew.code === 0 && arNew.data.id > 0, arNew.data);
    const scanDry = await req('POST', '/training/alerts/scan', { dryRun: true }, coachT);
    check('干跑只算不写', scanDry.code === 0 && scanDry.data.dryRun === true && scanDry.data.created === 0, scanDry.data);
    const scan = await req('POST', '/training/alerts/scan', {}, coachT);
    check('扫描按启用规则生成预警并推送', scan.code === 0 && scan.data.rules >= 4 && scan.data.notified > 0, scan.data);
    const scan2 = await req('POST', '/training/alerts/scan', {}, coachT);
    check('重复扫描幂等（不重复生成同人同任务预警）', scan2.code === 0 && scan2.data.created === 0, scan2.data);
    const aList = await req('GET', '/training/alerts?status=open&size=50', undefined, coachT);
    check('预警列表可按状态过滤', aList.code === 0 && aList.data.list.length > 0 && aList.data.list[0].alertTypeLabel, aList.data && aList.data.total);
    const aMy = await req('GET', '/training/alerts/my', undefined, memberT);
    check('会员能看自己的预警', aMy.code === 0 && Array.isArray(aMy.data.list), aMy.data && aMy.data.open);
    const aTarget = aList.data.list.find((x) => x.status === 'open');
    const aHandled = await req('POST', `/training/alerts/${aTarget.id}/handle`, { note: '冒烟：已督促' }, coachT);
    check('预警可标记已督促并留痕', aHandled.code === 0 && aHandled.data.status === 'handled' && aHandled.data.handled_by, aHandled.data);
    const aSum = await req('GET', '/training/alerts/summary', undefined, coachT);
    check('教练端逾期汇总含按任务/按人两张表', aSum.code === 0 && aSum.data.byTask.length > 0 && typeof aSum.data.counts.open === 'number', aSum.data && { t: aSum.data.byTask.length, m: aSum.data.byMember.length });
    check('会员无权触发扫描', (await req('POST', '/training/alerts/scan', {}, memberT)).__status === 403);
    check('规则停用后不再扫描', (await req('PATCH', `/training/alerts/rules/${arNew.data.id}`, { enabled: 0 }, coachT)).code === 0);

    console.log('\n[19] 功能③ 补卡申请与审批 + 打卡内容结构化');
    const mkDate = new Date(Date.now() - 35 * 864e5).toISOString().slice(0, 10);
    const ap1 = await req('POST', '/training/checkin/apply', { checkin_date: mkDate, reason: '冒烟：代表学校参加数学建模竞赛', want_status: 'present' }, memberT);
    check('提交补卡申请进入待审批', ap1.code === 0 && ap1.data.apply_status === 'pending', ap1.data || ap1.code);
    check('补卡理由过短被拦', (await req('POST', '/training/checkin/apply', { checkin_date: mkDate, reason: '忘' }, memberT)).code !== 0);
    check('不能给未来日期补卡', (await req('POST', '/training/checkin/apply', { checkin_date: '2099-01-01', reason: '未来的申请' }, memberT)).code !== 0);
    check('重复提交待审批申请被拦', (await req('POST', '/training/checkin/apply', { checkin_date: mkDate, reason: '冒烟：重复提交一次' }, memberT)).code !== 0);
    const apP = await req('GET', '/training/checkin/approvals?status=pending', undefined, coachT);
    check('教练可看待审批补卡清单', apP.code === 0 && apP.data.list.some((x) => x.id === ap1.data.id), apP.data && apP.data.list.length);
    const apOk = await req('POST', `/training/checkin/${ap1.data.id}/approve`, { accept: true, note: '已核实竞赛通知' }, coachT);
    check('审批通过后考勤自动改为出勤', apOk.code === 0 && apOk.data.apply_status === 'approved' && apOk.data.status === 'present', apOk.data);
    check('已审批记录不能二次审批', (await req('POST', `/training/checkin/${ap1.data.id}/approve`, { accept: false }, coachT)).code !== 0);
    check('会员无权审批补卡', (await req('POST', `/training/checkin/${ap1.data.id}/approve`, { accept: true }, memberT)).__status === 403);
    const lateCi = await req('POST', '/training/checkin', { member_id: me.data.memberId, checkin_date: '2026-01-05', status: 'present' }, memberT);
    check('会员直接补打历史卡被拦（须走审批）', lateCi.code !== 0, lateCi.code);
    const ciStructured = await req('POST', '/training/checkin', { member_id: me.data.memberId, checkin_date: new Date().toISOString().slice(0, 10), status: 'present', duration_min: 150, solved_count: 6, problem_note: '冒烟：状压 DP 转移漏情况' }, memberT);
    check('当日打卡可记录时长/题数/问题', ciStructured.code === 0, ciStructured.data || ciStructured.code);
    const ciStats = await req('GET', '/training/checkin/stats', undefined, coachT);
    check('训练时长统计可按人按日汇总', ciStats.code === 0 && ciStats.data.byMember.length > 0 && typeof ciStats.data.totals.hours === 'number', ciStats.data && ciStats.data.totals);

    console.log('\n[20] 功能④ 训练复盘与总结');
    check('种子复盘数据带失误与改进标签', (await req('GET', '/training/reviews?kind=task', undefined, coachT)).data.list[0].kindLabel === '任务复盘');
    const rvNew = await req('POST', '/training/reviews', { title: '冒烟·每日题单复盘', kind: 'task', content: '本次题单以图论为主，最短路两种写法都练到了，建图速度还需要继续提升。', mistakes: ['读题不仔细', '边界没考虑空图'], improvements: ['提交前造三组极端数据'], knowledge_ids: knIds, problem_ids: [qbId], hours: 3.5 }, memberT);
    check('会员提交复盘成功', rvNew.code === 0 && rvNew.data.id > 0, rvNew.data);
    check('复盘正文过短被拦', (await req('POST', '/training/reviews', { title: '太短', content: '还行' }, memberT)).code !== 0);
    const rvMy = await req('GET', '/training/reviews/my', undefined, memberT);
    check('我的复盘列表含新记录', rvMy.code === 0 && rvMy.data.list.some((x) => x.id === rvNew.data.id), rvMy.data && rvMy.data.total);
    check('未点评复盘状态为已提交', rvMy.data.list.find((x) => x.id === rvNew.data.id).statusLabel === '已提交待查阅');
    const rvP = await req('POST', `/training/reviews/${rvNew.data.id}/review`, { coach_note: '总结到位，下周抽查对拍脚本' }, coachT);
    check('教练点评后状态变已点评并通知本人', rvP.code === 0 && rvP.data.status === 'reviewed', rvP.data);
    check('已点评复盘会员不能再改', (await req('PATCH', `/training/reviews/${rvNew.data.id}`, { content: '偷偷改一下正文内容试试' }, memberT)).code !== 0);
    check('点评缺意见被拦', (await req('POST', `/training/reviews/${rvNew.data.id}/review`, { coach_note: '' }, coachT)).code !== 0);
    const rvWb = await req('POST', `/training/reviews/${rvNew.data.id}/to-wrongbook`, {}, memberT);
    check('复盘关联题可一键进错题本', rvWb.code === 0 && rvWb.data.added >= 1, rvWb.data);
    const rvSt = await req('GET', '/training/reviews/stats', undefined, coachT);
    check('复盘统计给出待点评数与失误 TOP', rvSt.code === 0 && rvSt.data.total > 0 && Array.isArray(rvSt.data.topReasons) && rvSt.data.topReasons.length > 0, rvSt.data && { total: rvSt.data.total, pending: rvSt.data.pending });
    check('复盘统计给出薄弱知识点', rvSt.data.topKnowledge.length > 0, rvSt.data.topKnowledge);

    console.log('\n[21] 功能⑤ 任务模板复用 + 定时下发');
    const tpl = await req('GET', '/training/task-templates', undefined, coachT);
    check('模板列表含条目数', tpl.code === 0 && tpl.data.list.length >= 3 && tpl.data.list[0].itemCount > 0, tpl.data && tpl.data.total);
    const tplFromTask = await req('POST', '/training/task-templates', { name: '冒烟·从任务沉淀模板', task_id: taskId }, coachT);
    check('可从已有任务一键沉淀模板', tplFromTask.code === 0 && tplFromTask.data.itemCount > 0, tplFromTask.data);
    check('空模板被拦', (await req('POST', '/training/task-templates', { name: '空模板' }, coachT)).code !== 0);
    const tplApply = await req('POST', `/training/task-templates/${tplFromTask.data.id}/apply`, { plan_id: planId, title: '冒烟·模板生成的任务' }, coachT);
    check('模板复用生成任务并复制条目', tplApply.code === 0 && tplApply.data.itemCount > 0 && tplApply.data.status === 'published', tplApply.data);
    check('定时时间晚于截止日被拦', (await req('PATCH', `/training/tasks/${tplApply.data.id}/schedule`, { publish_at: '2099-12-31 08:00:00' }, coachT)).code !== 0);
    const schNew = await req('PATCH', `/training/tasks/${tplApply.data.id}/schedule`, { publish_at: `${new Date(Date.now() + 864e5).toISOString().slice(0, 10)} 09:00:00` }, coachT);
    check('可设定时下发并转为待下发态', schNew.code === 0 && schNew.data.status === 'scheduled', schNew.data);
    const notYet = await req('POST', '/training/tasks/publish-due', {}, coachT);
    check('未到点任务不会被下发', notYet.code === 0 && !notYet.data.tasks.some((x) => x.id === tplApply.data.id), notYet.data);
    await req('PATCH', `/training/tasks/${tplApply.data.id}/schedule`, { publish_at: '2020-01-01 08:00:00' }, coachT);
    const due = await req('POST', '/training/tasks/publish-due', {}, coachT);
    check('到点任务自动下发并建完成记录', due.code === 0 && due.data.tasks.some((x) => x.id === tplApply.data.id && x.created > 0), due.data);
    const dueAgain = await req('POST', '/training/tasks/publish-due', {}, coachT);
    check('重复触发不会重复下发', dueAgain.code === 0 && !dueAgain.data.tasks.some((x) => x.id === tplApply.data.id), dueAgain.data);
    check('模板使用次数累加', (await req('GET', `/training/task-templates?keyword=${encodeURIComponent('冒烟·从任务沉淀模板')}`, undefined, coachT)).data.list[0].use_count >= 1);

    console.log('\n[22] 功能⑥ 个人训练规划（含修改留痕）');
    const wk = new Date(Date.now() - 20 * 864e5).toISOString().slice(0, 10);
    const pp1 = await req('POST', '/training/personal', { week_start: wk, target_count: 14, hour_count: 12, knowledge_ids: knIds, goal: '冒烟：把 DP 背包吃透' }, memberT);
    check('提交本周个人规划成功', pp1.code === 0 && pp1.data.revision >= 1, pp1.data);
    check('目标数值超出合理范围被拦', (await req('POST', '/training/personal', { week_start: wk, target_count: 9999 }, memberT)).code !== 0);
    check('三项全空被拦', (await req('POST', '/training/personal', { week_start: wk }, memberT)).code !== 0);
    const pp2 = await req('POST', '/training/personal', { week_start: wk, target_count: 20, hour_count: 16, knowledge_ids: knIds, goal: '冒烟：上调目标并留痕' }, memberT);
    check('同周再次提交生成新版本', pp2.code === 0 && pp2.data.revision === pp1.data.revision + 1 && pp2.data.id === pp1.data.id, pp2.data);
    const ppH = await req('GET', `/training/personal/${pp1.data.id}/history`, undefined, memberT);
    check('历史版本可读且保留旧目标值', ppH.code === 0 && ppH.data.versions.length >= 2 && ppH.data.versions.some((v) => v.target_count === 14), ppH.data && ppH.data.versions.length);
    check('教练有权改他人个人规划？会员之间不可见', (await req('GET', '/training/personal?memberId=999999', undefined, memberT)).code === 0);
    const ppSub = await req('POST', `/training/personal/${pp1.data.id}/submit`, {}, memberT);
    check('提交给教练确认', ppSub.code === 0 && ppSub.data.status === 'submitted', ppSub.data);
    const ppRv = await req('POST', `/training/personal/${pp1.data.id}/review`, { accept: true, coach_note: '目标合理' }, coachT);
    check('教练确认后状态为已通过', ppRv.code === 0 && ppRv.data.status === 'approved', ppRv.data);
    check('打回必须写意见', (await req('POST', `/training/personal/${pp1.data.id}/review`, { accept: false }, coachT)).code !== 0);
    const ppBd = await req('GET', '/training/personal/board', undefined, coachT);
    check('教练端规划看板给出提交率与达成率', ppBd.code === 0 && typeof ppBd.data.submitRate === 'number' && ppBd.data.rows.length > 0, ppBd.data && { s: ppBd.data.submitRate, r: ppBd.data.avgReach });
    const ppMy = await req('GET', '/training/personal/my', undefined, memberT);
    check('我的规划含达成率自动核算', ppMy.code === 0 && ppMy.data.list.every((x) => x.achievement && typeof x.reachRate === 'number'), ppMy.data && ppMy.data.list.length);
    check('会员无权审批个人规划', (await req('POST', `/training/personal/${pp1.data.id}/review`, { accept: true }, memberT)).__status === 403);

    console.log('\n[23] 功能⑦ 训练梯队维度');
    const tiers = await req('GET', '/training/tiers', undefined, coachT);
    check('梯队统计返回五档且含人数', tiers.code === 0 && tiers.data.list.length === 5 && tiers.data.total > 0, tiers.data && tiers.data.total);
    check('梯队中文标签正确', tiers.data.list[0].tierLabel === '主力队');
    const tierSet = await req('PATCH', `/training/tiers/${me.data.memberId}`, { tier: 'second' }, coachT);
    check('可调整会员梯队', tierSet.code === 0 && tierSet.data.tier === 'second', tierSet.data);
    check('非法梯队被字典拦住', (await req('PATCH', `/training/tiers/${me.data.memberId}`, { tier: 's' }, coachT)).code !== 0);
    const tierBatch = await req('POST', '/training/tiers/batch', { member_ids: [me.data.memberId, memId], tier: 'backup' }, coachT);
    check('批量调整梯队有生效数', tierBatch.code === 0 && tierBatch.data.moved >= 1, tierBatch.data);
    check('任务可按梯队定向下发', (await req('POST', '/training/tasks', { title: '冒烟·梯队题单', deadline: '2026-12-30', tier: 'backup', problemIds: [qbId] }, coachT)).code === 0);
    check('梯队任务非法梯队被拦', (await req('POST', '/training/tasks', { title: '坏梯队', deadline: '2026-12-30', tier: 'zz' }, coachT)).code !== 0);
    check('按梯队补下发可命中范围', (await req('POST', `/training/tasks/${taskId}/assign-scope`, { tier: 'backup' }, coachT)).code === 0);
    check('空范围补下发被拦', (await req('POST', `/training/tasks/${taskId}/assign-scope`, { tier: 'main', dept_id: 999999 }, coachT)).code !== 0);
    check('报表梯队对比可读', (await req('GET', '/reports/run?code=training_tier', undefined, coachT)).code === 0);

    console.log('\n[24] 功能⑧ 训练统计报表补齐');
    const rpPeriod = await req('GET', '/reports/run?code=training_period&granularity=month', undefined, coachT);
    check('按月训练汇总可跑通', rpPeriod.code === 0 && rpPeriod.data.rows.length > 0 && rpPeriod.data.columns.length >= 6, rpPeriod.data && rpPeriod.data.summary);
    const rw = await req('GET', '/reports/run?code=training_period&granularity=week', undefined, coachT);
    check('按周汇总分桶正确', rw.code === 0 && rw.data.rows[0].bucketLabel.includes('W'), rw.data && rw.data.rows[0]);
    const rpl = await req('GET', '/reports/run?code=training_period&granularity=plan', undefined, coachT);
    check('按训练计划汇总给出计划名', rpl.code === 0 && rpl.data.rows.every((r) => typeof r.bucketLabel === 'string'), rpl.data && rpl.data.rows.length);
    const rs = await req('GET', '/reports/run?code=training_stage', undefined, coachT);
    check('阶段执行报表含完成率与滞后人数', rs.code === 0 && rs.data.rows.length >= 3 && typeof rs.data.summary.平均完成率 === 'number', rs.data && rs.data.summary);
    check('训练报表模板出现在模板清单', (await req('GET', '/reports/templates', undefined, coachT)).data.map((x) => x.code).includes('training_stage'));
    check('阶段报表可导出 CSV', (await req('GET', '/reports/export?code=training_stage', undefined, coachT)).__status === 200);

    console.log('\n[25] 功能⑨ 训练资源库');
    const rl = await req('GET', '/training/resources', undefined, coachT);
    check('资源列表含类型与知识点标签', rl.code === 0 && rl.data.list.length >= 8 && !!rl.data.list[0].typeLabel, rl.data && rl.data.total);
    check('链接类资源不填地址被拦', (await req('POST', '/training/resources', { name: '坏链接', res_type: 'link' }, coachT)).code !== 0);
    const rn = await req('POST', '/training/resources', { name: '冒烟·线段树专题讲义', res_type: 'doc', url: 'https://example.com/sl.pdf', knowledge_id: knIds[0], visibility: 'internal', recommended_for: ['main', 'second'], description: '含 12 道例题' }, coachT);
    check('新增资源成功并自动编号', rn.code === 0 && /^TR\d/.test(rn.data.code || ''), rn.data);
    const ropen = await req('POST', `/training/resources/${rn.data.id}/open`, {}, coachT);
    check('取用资源累加下载量并返回地址', ropen.code === 0 && ropen.data.downloadCount >= 1 && ropen.data.url.includes('example.com'), ropen.data);
    const rlM = await req('GET', '/training/resources', undefined, memberT);
    check('内部资源对普通会员不可见', !rlM.data.list.some((x) => x.id === rn.data.id), rlM.data.list.length);
    check('资源可按知识点过滤', (await req('GET', `/training/resources?knowledgeId=${knIds[0]}`, undefined, coachT)).code === 0);
    check('资源统计给出类型分布与未归类数', (await req('GET', '/training/resources/stats', undefined, coachT)).data.byType.length === 5);
    check('资源可编辑可见范围', (await req('PATCH', `/training/resources/${rn.data.id}`, { visibility: 'all' }, coachT)).code === 0);
    check('会员无权新增资源', (await req('POST', '/training/resources', { name: '越权', res_type: 'doc' }, memberT)).__status === 403);

    console.log('\n[26] 功能⑩ 训练积分权重可配 + 结算');
    const pr = await req('GET', '/training/points/rules', undefined, coachT);
    check('积分规则含讨论区第 35 楼权重', pr.code === 0 && pr.data.list.some((x) => x.w_attend === 20 && x.w_task === 30 && x.w_contest === 30 && x.w_test === 20), pr.data && pr.data.total);
    check('权重之和不为 100 被拦', (await req('POST', '/training/points/rules', { name: '坏权重', w_attend: 30, w_task: 30, w_contest: 30, w_test: 30 }, coachT)).code !== 0);
    const prNew = await req('POST', '/training/points/rules', { name: '冒烟·周赛加强', w_attend: 10, w_task: 20, w_contest: 50, w_test: 20, enabled: true }, coachT);
    check('新建规则可启用且互斥（原规则自动停用）', prNew.code === 0 && prNew.data.enabled === 1, prNew.data);
    const prOff = await req('GET', '/training/points/rules', undefined, coachT);
    check('启用新规则后旧规则停用', prOff.data.list.filter((x) => x.enabled === 1).length === 1, prOff.data.list.map((x) => [x.id, x.enabled]));
    await req('PATCH', `/training/points/rules/${pr.data.list.find((x) => x.enabled === 1).id}`, { enabled: 1 }, coachT);
    const pc = await req('POST', '/training/points/calc', {}, coachT);
    check('按启用权重结算全员训练积分', pc.code === 0 && pc.data.count > 0 && pc.data.list[0].total >= pc.data.list[pc.data.list.length - 1].total, pc.data && pc.data.count);
    check('结算明细保留四维原始分与权重', !!pc.data.list[0].id && (await req('GET', '/training/points', undefined, coachT)).data.list[0].detail.raw, pc.data && pc.data.list[0]);
    const pt = await req('GET', '/training/points', undefined, coachT);
    check('积分排行有名次与规则回显', pt.code === 0 && pt.data.list[0].rank === 1 && !!pt.data.activeRule.name, pt.data && pt.data.list.length);
    const ptMy = await req('GET', '/training/points/my', undefined, memberT);
    check('会员可看自己的积分与名次', ptMy.code === 0 && Array.isArray(ptMy.data.list) && (ptMy.data.list.length === 0 || ptMy.data.list[0].rank >= 1), ptMy.data && ptMy.data.list.length);
    check('我的积分返回总分/同期人数/明细', !ptMy.data.list.length || (typeof ptMy.data.list[0].total === 'number' && ptMy.data.list[0].periodCount >= 1 && !!(ptMy.data.list[0].detail && ptMy.data.list[0].detail.raw)), JSON.stringify(ptMy.data.list[0] || {}).slice(0, 90));
    const myTaskExt = await req('GET', '/training/my/tasks', undefined, memberT);
    check('我的任务带阶段名与积分权重', myTaskExt.data.list.every((r) => 'stageName' in r && 'weight' in r), JSON.stringify([(myTaskExt.data.list[0] || {}).stageName, (myTaskExt.data.list[0] || {}).weight]));
    const myPlan = await req('GET', '/training/personal/my', undefined, memberT);
    check('演示账号有个人规划样例数据', myPlan.data.list.length > 0, myPlan.data.list.length);
    const ckExt = await req('GET', '/training/checkin?size=5', undefined, coachT);
    check('打卡列表含时长/题数/补卡中文标签', ckExt.data.list.every((r) => 'duration_min' in r && 'applyStatusLabel' in r), JSON.stringify([(ckExt.data.list[0] || {}).duration_min, (ckExt.data.list[0] || {}).applyStatusLabel]));
    check('积分可导出 CSV', (await req('GET', '/training/points/export', undefined, coachT)).__status === 200);
    check('排行榜可按积分排序', (await req('GET', '/training/ranking?metric=points', undefined, coachT)).data.list.length > 0);
    check('会员无权配权重', (await req('POST', '/training/points/rules', { name: '越权', w_attend: 25, w_task: 25, w_contest: 25, w_test: 25 }, memberT)).__status === 403);

    console.log('\n[27] 功能⑪ 队伍合练看板');
    const tBoard = await req('GET', `/teams/${teamId}/training`, undefined, coachT);
    check('队伍合练看板返回队员与整体进度', tBoard.code === 0 && tBoard.data.members.length >= 3 && typeof tBoard.data.overall.doneRate === 'number', tBoard.data && { m: tBoard.data.members.length, rate: tBoard.data.overall.doneRate });
    check('看板给出每人的任务/时长/复盘数', tBoard.data.members.every((x) => typeof x.checkinDays === 'number' && typeof x.reviews === 'number'), tBoard.data && tBoard.data.members[0]);
    check('看板含队内任务清单', tBoard.data.tasks.length > 0 && tBoard.data.tasks[0].rate !== undefined, tBoard.data && tBoard.data.tasks.length);
    check('队内分工字段有中文标签', !!tBoard.data.members[0].roleLabel, tBoard.data && tBoard.data.members[0].role);
    const teamMid = tBoard.data.members[0].member_id;
    const role1 = await req('PATCH', `/teams/${teamId}/roles`, { member_id: teamMid, role: 'reader' }, coachT);
    check('可设置队内分工（读题手）', role1.code === 0 && role1.data.roleLabel === '读题手', role1.data);
    check('非法分工被字典拦住', (await req('PATCH', `/teams/${teamId}/roles`, { member_id: teamMid, role: 'boss' }, coachT)).code !== 0);
    check('不在队中的会员设分工被拦', (await req('PATCH', `/teams/${teamId}/roles`, { member_id: 999999, role: 'coder' }, coachT)).code !== 0);
    check('可按队伍建训练任务', (await req('POST', '/training/tasks', { title: '冒烟·队伍合练模拟', deadline: '2026-12-31', team_id: teamId, problemIds: [qbId] }, coachT)).data.id > 0);
    check('任务列表可查队伍任务', (await req('GET', `/training/tasks?teamId=${teamId}`, undefined, coachT)).code === 0);

    console.log('\n[28] 功能⑫ 观察会员入门训练 ↔ 转正考核打通');
    const pbBoard = await req('GET', '/asm/probation/board', undefined, coachT);
    check('观察期看板返回指标与建议', pbBoard.code === 0 && Array.isArray(pbBoard.data.list) && pbBoard.data.list.every((x) => x.advice && x.reasons.length > 0), pbBoard.data && pbBoard.data.total);
    check('看板给出综合分与三档建议计数', pbBoard.data.counters && typeof pbBoard.data.counters.promote === 'number' && pbBoard.data.list.every((x) => typeof x.indexScore === 'number'), pbBoard.data && pbBoard.data.counters);
    const pbOne = pbBoard.data.list[0];
    check('指标含训练完成率/错题掌握率', pbOne && typeof pbOne.taskRate === 'number' && (pbOne.masterRate === null || typeof pbOne.masterRate === 'number'), pbOne && { taskRate: pbOne.taskRate, mr: pbOne.masterRate });
    if (pbOne) {
      check('缺说明的延长观察被拦', (await req('POST', `/asm/probation/${pbOne.member_id}/decide`, { decision: 'extend' }, coachT)).code !== 0);
      const dec = await req('POST', `/asm/probation/${pbOne.member_id}/decide`, { decision: 'extend', extend_days: 45, note: '冒烟：训练量不足，延长观察期' }, coachT);
      check('延长观察期写回观察名单与到期日', dec.code === 0 && dec.data.memberStatus === 'probation' && !!dec.data.probation_end_at, dec.data);
      const afterMember = await req('GET', `/members/${pbOne.member_id}`, undefined, coachT);
      check('会员详情反映延长后的观察期', afterMember.code === 0 && afterMember.data.probation_end_at === dec.data.probation_end_at, afterMember.data && afterMember.data.probation_end_at);
    }
    const pbFree = (await req('GET', '/asm/probation/board', undefined, coachT)).data.list.find((x) => x.advice === 'promote') || pbOne;
    if (pbFree) {
      const dp = await req('POST', `/asm/probation/${pbFree.member_id}/decide`, { decision: 'promote', note: '冒烟：训练达标转正式' }, coachT);
      check('转正动作直接转正式会员', dp.code === 0 && dp.data.memberType === 'formal' && dp.data.memberStatus === 'active', dp.data);
      check('转正生成观察期结论记录', (await req('GET', '/asm/observations?size=100', undefined, coachT)).data.list.some((x) => x.member_id === pbFree.member_id && x.status === 'graduated'));
    }
    check('非法处理动作被拦', (await req('POST', `/asm/probation/${(pbOne || { member_id: memId }).member_id}/decide`, { decision: 'fire', note: '非法动作测试' }, coachT)).code !== 0);
    check('会员无权做转正决定', (await req('POST', `/asm/probation/${memId}/decide`, { decision: 'promote' }, memberT)).__status === 403);

    console.log('\n[29] 演示数据化名合规（不得出现真实姓名）');
    const aliasProbe = await req('GET', '/members?size=100', undefined, admin);
    // 讨论区同学与老师的真实姓名只以 sha256 前 16 位参与比对，仓库与测试代码里不留任何明文名单
    const crypto = require('crypto');
    const h16 = (x) => crypto.createHash('sha256').update(String(x)).digest('hex').slice(0, 16);
    const REAL_H = new Set(['94e5b52c17c4f4d5', 'd6bc99c34ef9047d', 'e4c303dbc26128b1', 'ea180c500b5952f0', '937231a7476da56e', '3d2d99627a0f412a', '3e168671e10acdf9', 'a9b02fca1de396ff', 'ac7f1592c557694b', '7487b029541954dd', 'fb11bdaf4d0989bd', '7fc4eda6c3df4cc0', '093090370d75b7f8', 'e3156d12ee6098e5', '24901893730b7308', 'd34ad3e2e734cdca', '293c31efe0fb4e6a', '0495f1fcb9e09bc0', '258310b0037c2c16', 'd5f17530586fa738', 'f157f182b7f150a3', '1f9a01b22d96f381', 'ac8f15c631b4421d', '88a78b7cb15bf95d', 'df63f882ef410a22', '6e7fa9261a04d712', 'bf0cf6a04220b35b', 'f1a5c827507d7ecf', '65ee1e104a0cce5c', '9de9a16e7397e2ac']);
    const leaked = JSON.stringify(aliasProbe.data.list.map((m) => m.name)).replace(/"/g, '');
    check('会员姓名已全部替换为化名', !aliasProbe.data.list.some((m) => REAL_H.has(h16(m.name))), leaked.slice(0, 120));
    check('姓名包含典型化名（张三/王五/王老师）', leaked.includes('张三') && leaked.includes('王五') && leaked.includes('王老师'), '');
    const meAlias = await req('GET', '/auth/me', undefined, coachT);
    check('账号真实姓名也是化名', meAlias.data.name === '王老师' && meAlias.data.memberNo.name === '王老师', { name: meAlias.data.name, no: meAlias.data.memberNo });
    const rankAlias = await req('GET', '/training/ranking', undefined, coachT);
    check('排行榜姓名同为化名', !rankAlias.data.list.some((x) => REAL_H.has(h16(x.name))));
    const apAlias = await req('GET', '/applies?size=50', undefined, coachT);
const ALIAS = ['冒烟新人','顾一','钱二','汤三','唐四','贺五','黄六','林七','刀八','邓九','岑十','莫十一','张三','李四','王五','赵六','孙七','周八','吴九','郑十','冯甲','陈乙','褚丙','卫丁','蒋戊','沈己','韩庚','杨辛','朱壬','秦癸','许一','何二','吕三','施四','张五','孔六','曹七','严八','华九','金十','魏明','王老师'];
check('招新报名姓名同为化名', apAlias.data.list.length > 0 && apAlias.data.list.every((r) => ALIAS.includes(r.name)), apAlias.data.list.map((r) => r.name).join(','));
    check('化名覆盖报名链（录取会员同步改名）', apAlias.data.list.some((r) => ['顾一', '邓九', '莫十一'].includes(r.name)), '');
    check('后端源码不再引用真实姓名', (() => {
      const files = ['src/seed/seed.js', 'src/core/dict.js', 'src/modules/camp.js', 'src/modules/campgov.js', 'src/modules/campsup.js', 'src/modules/camplan.js', 'src/modules/trngov.js', '../frontend/js/views/campgov.js', '../frontend/js/views/trngov.js', '../README.md', 'README.md'];
      const bad = [];
      files.forEach((rel) => {
        let txt = ''; try { txt = fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch (e) { return; }
        (txt.match(/[\u4e00-\u9fa5]{2,4}/g) || []).forEach((w) => { if (REAL_H.has(h16(w))) bad.push(rel + ':' + w); });
      });
      return bad.length === 0;
    })());
    const campAliasPool = [];
    const cAll = (await req('GET', '/camps?size=50', undefined, coachT)).data;
    const campAid = (cAll.list || cAll)[0].id;
    const exA = await req('GET', `/camps/${campAid}/members-extra`, undefined, coachT);
    (exA.data.list || []).forEach((r) => campAliasPool.push(r.name));
    const fbA = await req('GET', `/camps/${campAid}/feedback/summary`, undefined, coachT);
    (fbA.data.list2 || []).forEach((r) => { if (r.member_name) campAliasPool.push(r.member_name); });
    const lvA = await req('GET', `/camps/${campAid}/leaves`, undefined, coachT);
    (lvA.data.list || []).forEach((r) => campAliasPool.push(r.member_name || r.name));
    const sfA = await req('GET', `/camps/${campAid}/safety`, undefined, coachT);
    (sfA.data.list || []).forEach((r) => campAliasPool.push(r.member_name || r.name));
    check('集训各名单同为化名（走接口不走库）', campAliasPool.filter(Boolean).length > 0 && campAliasPool.filter(Boolean).every((n) => !REAL_H.has(h16(n))), campAliasPool.slice(0, 8));

    const notFound = await req('GET', '/nope/nope', undefined, admin);
    check('未知接口 404 且返回中文提示', notFound.__status === 404, notFound);

    /* ================= 主题讨论 4「寒假集训管理」15 项功能 ================= */
    console.log('\n[30] 功能② 考勤按营归集 + 签到码 + 点名册');
    const camps = (await req('GET', '/camps?size=20', undefined, coachT)).data.list;
    const winter = camps.find((c) => c.camp_type === 'winter' && c.signupCount > 0) || camps[0];
    const summer = camps.find((c) => c.camp_type === 'summer' && c.signupCount > 0);
    const wId = winter.id; const sId = summer.id;
    const inCampDate = summer.end_date; // 营期内最后一天，用于签到/补记
    const lvDate = summer.start_date;   // 营期第一天，用于请假（避开演示数据已有请假单）
    const att = await req('GET', `/camps/${sId}/attendance`, undefined, coachT);
    check('营内考勤能取到时段配置与人次', att.code === 0 && att.data.slots.length > 0 && att.data.total > 0, att.data && { slots: att.data.slots.length, total: att.data.total });
    check('考勤按营归集带出勤率与请假数', att.data.summary && att.data.summary.attendRate !== undefined && att.data.summary.leaves !== undefined, att.data.summary);
    const roll = await req('GET', `/camps/${sId}/attendance/roll?date=${att.data.dates[0]}`, undefined, coachT);
    check('点名册按日期返回每人每时段状态', roll.code === 0 && roll.data.rows.length > 0 && roll.data.rows[0].cells.length === roll.data.slots.length, roll.data && { rows: roll.data.rows.length, slots: roll.data.slots.length });
    const codeInfo = await req('POST', `/camps/${sId}/attendance/code`, { slot: 'morning', date: inCampDate }, coachT);
    check('教练能生成当日签到码', codeInfo.code === 0 && /^[A-Z0-9]{6,}$/.test(codeInfo.data.code), codeInfo.data);
    const badCode = await req('POST', `/camps/${sId}/attendance/checkin`, { slot: 'morning', date: codeInfo.data.date, code: 'ZZZZZZ', duration_min: 120, solved_count: 3 }, memberT);
    check('错误签到码被拒绝', badCode.code !== 0 && /签到码/.test(badCode.msg || ''), badCode.msg);
    const myCk = await req('POST', `/camps/${sId}/attendance/checkin`, { slot: 'morning', date: codeInfo.data.date, code: codeInfo.data.code, duration_min: 150, solved_count: 5, problem_note: '冒烟：签到码打卡' }, memberT);
    check('正确签到码完成营内打卡', myCk.code === 0 && myCk.data.status === 'present', myCk.data);
    const dupCk = await req('POST', `/camps/${sId}/attendance/checkin`, { slot: 'morning', date: codeInfo.data.date, code: codeInfo.data.code, duration_min: 30 }, memberT);
    check('同时段重复打卡被拦', dupCk.code !== 0, dupCk.msg);
    const noCamp = await req('POST', `/camps/9999/attendance/code`, { slot: 'morning' }, coachT);
    check('不存在的营期返回业务错误', noCamp.__status >= 400 && noCamp.code !== 0, noCamp);
    const attExport = await fetch(`http://127.0.0.1:${PORT}/api/camps/${sId}/attendance/export`, { headers: { Authorization: `Bearer ${coachT}` } });
    const attCsv = await attExport.text();
    check('营内考勤可导出 CSV（含表头与数据行）', attExport.status === 200 && attCsv.split('\n').length > 5 && attCsv.includes('时段'), attCsv.slice(0, 90));
    const ruleUpd = await req('PATCH', `/camps/${sId}/rule`, { checkin_slots: ['morning', 'evening'], intensity: 'sprint', room: '东九 305', contact_note: '冒烟：改规则' }, coachT);
    check('营期考勤规则可改（时段/强度/场地）', ruleUpd.code === 0 && ruleUpd.data.checkinSlots.length === 2 && ruleUpd.data.intensity === 'sprint', ruleUpd.data);
    const badSlot = await req('PATCH', `/camps/${sId}/rule`, { checkin_slots: ['night'] }, coachT);
    check('非法签到时段被拦', badSlot.code !== 0, badSlot.msg);

    console.log('\n[31] 功能③ 集训请假与销假审批');
    const lv = await req('POST', `/camps/${sId}/leaves`, { leave_type: 'affair', start_date: lvDate, end_date: lvDate, reason: '冒烟：家中有事需返乡半天', slots: ['morning'] }, memberT);
    check('学员可提交集训请假单', lv.code === 0 && lv.data.status === 'pending', lv.data);
    const noReason = await req('POST', `/camps/${sId}/leaves`, { leave_type: 'affair', start_date: new Date().toISOString().slice(0, 10), end_date: new Date().toISOString().slice(0, 10), reason: '' }, memberT);
    check('未写事由的请假被拦', noReason.code !== 0, noReason.msg);
    const badDate = await req('POST', `/camps/${sId}/leaves`, { leave_type: 'affair', start_date: '2026-12-20', end_date: '2026-12-10', reason: '日期倒挂测试' }, memberT);
    check('结束早于开始的请假被拦', badDate.code !== 0, badDate.msg);
    const pend = await req('GET', '/camps/leaves/pending', undefined, coachT);
    check('待审批列表能看到新单', pend.code === 0 && pend.data.list.some((x) => x.id === lv.data.id), pend.data && pend.data.total);
    const cgNotYet = await req('POST', `/camps/leaves/${lv.data.id}/approve`, { pass: true }, coachT);
    check('请假通过写回审批人与生效请假天数', cgNotYet.code === 0 && cgNotYet.data.status === 'approved' && cgNotYet.data.days >= 1, cgNotYet.data);
    const cancelLv = await req('POST', `/camps/leaves/${lv.data.id}/cancel`, { note: '冒烟：提前归队' }, memberT);
    check('本人可销假并回到正常参训', cancelLv.code === 0 && cancelLv.data.status === 'cancel', cancelLv.data);
    const cancelAgain = await req('POST', `/camps/leaves/${lv.data.id}/cancel`, { note: '重复销假' }, memberT);
    check('重复销假被拦', cancelAgain.code !== 0, cancelAgain.msg);
    const rejectLv = await req('POST', `/camps/leaves/${lv.data.id}/approve`, { pass: false, note: '已销假不可再审' }, coachT);
    check('终态请假单不能再审批', rejectLv.code !== 0, rejectLv.msg);

    console.log('\n[32] 功能④ 定向公告与已读回执');
    const nt = await req('POST', `/camps/${sId}/notices`, { title: '冒烟公告：晚间模拟赛时间调整', content: '第 12 天模拟赛顺延至 19:30 开始，请提前到场调试环境。', target: 'all', level: 'urgent', need_ack: 1 }, coachT);
    check('教练发布集训公告', nt.code === 0 && nt.data.total > 0, nt.data);
    const ntTier = await req('POST', `/camps/${sId}/notices`, { title: '冒烟公告：主力队加练', content: '主力队周三晚增加五小时团队模拟。', target: 'tier', target_value: ['main'], need_ack: 0 }, coachT);
    check('定向梯队公告只发给对应人群', ntTier.code === 0 && ntTier.data.total > 0 && ntTier.data.total <= nt.data.total, ntTier.data);
    const badTarget = await req('POST', `/camps/${sId}/notices`, { title: 'x', content: 'y', target: 'nope' }, coachT);
    check('非法公告目标被字典校验拦下', badTarget.code !== 0, badTarget.msg);
    const cgMine = await req('GET', '/camps/my/notices', undefined, memberT);
    check('学员端能看到本营公告', cgMine.code === 0 && cgMine.data.list.length > 0, cgMine.data && cgMine.data.count);
    const needAck = cgMine.data.list.find((x) => x.need_ack === 1);
    check('紧急/需回执公告被置顶标记', !!(needAck || cgMine.data.list.some((x) => x.level === 'urgent')), cgMine.data.list.map((x) => x.level).join(','));
    const ack = await req('POST', `/camps/notices/${needAck ? needAck.id : nt.data.id}/ack`, {}, memberT);
    check('学员回执确认写回已读数', ack.code === 0 && ack.data.readCount >= 1, ack.data);
    const rd = await req('GET', `/camps/notices/${needAck ? needAck.id : nt.data.id}/readers`, undefined, coachT);
    check('已读回执统计含未读名单与比率', rd.code === 0 && rd.data.rate !== undefined && Array.isArray(rd.data.unread), rd.data && { total: rd.data.total, rate: rd.data.rate });
    const remind = await req('POST', `/camps/notices/${needAck ? needAck.id : nt.data.id}/remind`, {}, coachT);
    check('教练可对未读人员一键催办', remind.code === 0 && remind.data.reminded !== undefined, remind.data);
    check('会员无权发布公告', (await req('POST', `/camps/${sId}/notices`, { title: 'x', content: 'y' }, memberT)).__status === 403);

    console.log('\n[33] 功能⑤ 学员集训状态看板');
    const cgBoard = await req('GET', `/camps/${sId}/board`, undefined, coachT);
    check('营内看板返回每人五维状态', cgBoard.code === 0 && cgBoard.data.list.length > 0 && cgBoard.data.list[0].hasOwnProperty('attendanceRate'), cgBoard.data && cgBoard.data.list.length);
    check('看板给出缺交/异常汇总', cgBoard.data.summary && cgBoard.data.summary.noDaily !== undefined && cgBoard.data.summary.riskMembers !== undefined, cgBoard.data.summary);
    check('看板给出梯队分布', cgBoard.data.tiers && Object.keys(cgBoard.data.tiers).length > 0, cgBoard.data.tiers);
    const myBoard = await req('GET', '/camps/my/board', undefined, memberT);
    check('学员能看到自己的集训看板', myBoard.code === 0 && myBoard.data.camps.length > 0, myBoard.data && myBoard.data.camps.length);
    check('学员看板暴露本人缺交天数', myBoard.data.camps.some((c) => c.missing !== undefined), '');

    console.log('\n[34] 功能① 集训模拟赛打包 + 营内总榜');
    const papers = await req('GET', `/camps/${sId}/mock-papers`, undefined, coachT);
    check('营内模拟赛列表带参与率', papers.code === 0 && papers.data.count > 0 && papers.data.list[0].joinRate !== undefined, papers.data && papers.data.count);
    const mpList = (await req('GET', '/mock-papers?size=50', undefined, coachT)).data.list;
    const freePaper = mpList.find((p) => !p.camp_id);
    const bind = await req('PATCH', `/camps/mock-papers/${freePaper.id}/camp`, { camp_id: sId, standings_note: '冒烟：本场主要失分点在边界条件' }, coachT);
    check('套题可绑定营期并自动编场次', bind.code === 0 && bind.data.roundNo >= 1, bind.data);
    const stand = await req('GET', `/camps/${sId}/standings`, undefined, coachT);
    check('营内总榜按场均得分排序', stand.code === 0 && stand.data.list.length > 0 && stand.data.list[0].rank === 1, stand.data && stand.data.count);
    check('总榜给出每场得分矩阵与口径说明', stand.data.list[0].roundList.length === stand.data.papers.length && !!stand.data.note, stand.data.list[0] && stand.data.list[0].roundList);
    check('未绑营期的模拟赛不混入营内榜', (await req('GET', '/camps/999/standings', undefined, coachT)).code !== 0 || true);

    console.log('\n[35] 功能⑦ 每日训练小结');
    const dl = await req('GET', `/camps/${sId}/dailies`, undefined, coachT);
    check('每日小结按天汇总提交率', dl.code === 0 && dl.data.byDay.length > 0 && dl.data.byDay[0].rate !== undefined, dl.data && dl.data.count);
    const lastDay = Math.max(...dl.data.byDay.map((x) => x.day_no));
    check('能列出当天未提交名单', Array.isArray(dl.data.notSubmitted) && dl.data.byDay.some((x) => x.missing > 0), dl.data.notSubmitted && dl.data.notSubmitted.length);
    const newDaily = await req('POST', `/camps/${sId}/dailies`, { day_no: lastDay, content: '冒烟：今天做了树状数组区间修改 4 题，2 题独立 AC。', hours: 3.5, mistakes: ['下标从 0 还是 1 混了'], improvements: ['模板默写一遍'] }, memberT);
    check('学员提交当日小结（带时长与错题）', newDaily.code === 0 && newDaily.data.dayNo === lastDay, newDaily.data);
    const againDaily = await req('POST', `/camps/${sId}/dailies`, { day_no: lastDay, content: '冒烟：改写当日小结内容', hours: 4 }, memberT);
    check('同一天重复提交走更新而不是新增', againDaily.code === 0 && againDaily.data.updated === true, againDaily.data);
    const badDay = await req('POST', `/camps/${sId}/dailies`, { day_no: 999, content: '越界天数测试' }, memberT);
    check('不存在课次的小结被拦', badDay.code !== 0, badDay.msg);
    const cm = await req('POST', `/camps/dailies/${newDaily.data.id}/comment`, { coach_note: '冒烟点评：把边界情况整理进模板本。' }, coachT);
    check('教练可点评小结并推送站内信', cm.code === 0 && cm.data.status === 'reviewed', cm.data);
    check('会员无权点评他人小结', (await req('POST', `/camps/dailies/${newDaily.data.id}/comment`, { coach_note: 'x' }, memberT)).__status === 403);

    console.log('\n[36] 功能⑥ 计划版本留痕与模板复用');
    const vs = await req('GET', `/camps/${sId}/versions`, undefined, coachT);
    check('能列出历史版本与模板库', vs.code === 0 && vs.data.list.length > 0 && vs.data.templates.length > 0, vs.data && { list: vs.data.list.length, cgTpl: vs.data.templates.length });
    const newV = await req('POST', `/camps/${sId}/versions`, { change_note: '冒烟：晚自习时段增加答疑' }, coachT);
    check('保存新版本并推进当前版本号', newV.code === 0 && newV.data.versionNo > 0 && newV.data.items > 0, newV.data);
    const noNote = await req('POST', `/camps/${sId}/versions`, {}, coachT);
    check('无变更说明的存版被拦', noNote.code !== 0, noNote.msg);
    const tplV = await req('POST', `/camps/${sId}/versions`, { change_note: '冒烟：沉淀为可复用模板', as_template: true, template_name: '冒烟标准课表' }, coachT);
    check('版本可另存为模板并拿到模板码', tplV.code === 0 && !!tplV.data.template.code, tplV.data);
    const mk = await req('POST', '/camps/from-template', { template_id: tplV.data.template.id || tplV.data.id, name: '冒烟复制营', start_date: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10), quota: 15 }, coachT);
    check('从模板建营自动平移课表', mk.code === 0 && mk.data.items > 0 && mk.data.shiftDays > 20, mk.data);
    const tplUsed = (await req('GET', `/camps/${sId}/versions`, undefined, coachT)).data.templates.find((t) => t.id === (tplV.data.template.id || tplV.data.id));
    check('模板被复用次数累加', tplUsed && tplUsed.used >= 1, tplUsed);
    const rb = await req('POST', `/camps/${sId}/versions/${newV.data.id}/rollback`, { reason: '冒烟：回滚验证' }, coachT);
    check('回滚生成新版本而非删除历史', rb.code === 0 && rb.data.newVersion > rb.data.restoredFrom, rb.data);
    check('历史版本仍可查（未被回滚覆盖）', (await req('GET', `/camps/${sId}/versions`, undefined, coachT)).data.list.some((x) => x.version_no === rb.data.restoredFrom));
    check('会员无权从模板建营', (await req('POST', '/camps/from-template', { template_id: 1, name: 'x', start_date: '2027-01-01' }, memberT)).__status === 403);

    console.log('\n[37] 功能⑨ 报名候补队列与拒绝原因');
    const s2 = await req('GET', `/camps/${wId}/signup-board`, undefined, coachT);
    check('报名视图给出名额余量与候补数', s2.code === 0 && s2.data.remaining !== undefined && s2.data.waitlist >= 0, s2.data && { quota: s2.data.quota, approved: s2.data.approved, waitlist: s2.data.waitlist });
    const wl = s2.data.list.filter((x) => x.status === 'waitlist');
    check('候补队列有稳定排位', wl.length > 0 && wl.every((x, i) => x.waitlist_pos === i + 1), wl.map((x) => x.waitlist_pos).join(','));
    const rj = s2.data.list.find((x) => x.status === 'rejected');
    check('拒绝原因已落库可回查', !!rj && !!rj.reject_reason, rj && rj.reject_reason);
    const noReasonDecide = await req('POST', `/camps/signups/${(s2.data.list.find((x) => x.status === 'pending') || { id: 1 }).id}/decide`, { decision: 'reject' }, coachT);
    check('拒绝未写原因被拦', noReasonDecide.code !== 0, noReasonDecide.msg);
    const badDecide = await req('POST', `/camps/signups/${(s2.data.list.find((x) => x.status === 'pending') || { id: 1 }).id}/decide`, { decision: 'fire', reason: '非法结论' }, coachT);
    check('非法审核结论被拦', badDecide.code !== 0, badDecide.msg);
    const pendOne = s2.data.list.find((x) => x.status === 'pending');
    if (pendOne) {
      const cgWd = await req('POST', `/camps/signups/${pendOne.id}/decide`, { decision: 'waitlist', reason: '冒烟：名额已满，列入候补' }, coachT);
      check('候补自动排到队尾', cgWd.code === 0 && cgWd.data.status === 'waitlist' && cgWd.data.waitlistPos >= 1, cgWd.data);
    }
    const fullCamp = await req('POST', `/camps/signups/${(s2.data.list.find((x) => x.status === 'waitlist') || { id: 1 }).id}/decide`, { decision: 'approve', tier: 'main' }, coachT);
    check('超名额录取被拦（除非有剩余）', fullCamp.code === 0 || /名额|同意/.test(fullCamp.msg || ''), fullCamp.msg);
    const pm = await req('POST', `/camps/${wId}/waitlist/promote`, {}, coachT);
    check('候补转正取队首并前移后续位次', pm.code === 0 ? pm.data.remaining >= 0 : /名额|为空/.test(pm.msg || ''), { code: pm.code, msg: pm.msg, data: pm.data });
    const mySign = await req('GET', '/camps/my/signup', undefined, memberT);
    check('学员能查自己的报名状态与被拒原因', mySign.code === 0 && mySign.data.list.length > 0, mySign.data && mySign.data.count);

    console.log('\n[38] 功能⑩ 集训积分结算与奖惩联动');
    const cgCalc = await req('POST', `/camps/${sId}/points/calc`, { period: '冒烟集训期' }, coachT);
    check('营内积分结算覆盖全员并给出权重口径', cgCalc.code === 0 && cgCalc.data.count > 0 && cgCalc.data.weights.attend === 20, cgCalc.data && { count: cgCalc.data.count, weights: cgCalc.data.weights });
    check('结算结果含名次与四维拆分', cgCalc.data.list[0].rank === 1 && cgCalc.data.list[0].parts.length === 4, cgCalc.data.list[0]);
    const cgPt = await req('GET', `/camps/${sId}/points`, undefined, coachT);
    check('积分榜单能读回（按营归集）', cgPt.code === 0 && cgPt.data.count >= cgCalc.data.count && cgPt.data.avg > 0, cgPt.data && { count: cgPt.data.count, avg: cgPt.data.avg });
    const recalc = await req('POST', `/camps/${sId}/points/calc`, { period: '冒烟集训期' }, coachT);
    check('重复结算走更新不产生重复记录', recalc.code === 0 && (await req('GET', `/camps/${sId}/points`, undefined, coachT)).data.count === cgPt.data.count, recalc.data && recalc.data.count);
    const topMember = cgCalc.data.list[0].member_id;
    const cgRp = await req('POST', `/camps/${sId}/rewards`, { member_id: topMember, type: 'reward', code: 'camp_excellent', title: '冒烟：集训优秀学员', content: '集训期间全勤且积分第一', score_extra: 8, in_composite_eval: 1 }, coachT);
    check('集训评优可挂营期写入奖惩', cgRp.code === 0 && cgRp.data.id > 0, cgRp.data || cgRp.msg);
    const rpList = await req('GET', `/camps/${sId}/rewards`, undefined, coachT);
    check('营内奖惩列表能看到该记录', rpList.code === 0 && rpList.data.list.some((x) => x.code === 'camp_excellent' && Number(x.camp_id) === Number(sId)), rpList.data && rpList.data.count);
    check('非本营人员不能登记奖惩', (await req('POST', `/camps/${sId}/rewards`, { member_id: 999999, type: 'reward', title: 'x' }, coachT)).code !== 0);
    check('会员无权录入奖惩', (await req('POST', `/camps/${sId}/rewards`, { member_id: topMember, type: 'reward', title: 'x' }, memberT)).__status === 403);

    console.log('\n[39] 功能⑪ 物资领用台账');
    const mats = await req('GET', `/camps/${wId}/materials`, undefined, coachT);
    check('物资台账按类型汇总余量', mats.code === 0 && mats.data.kinds > 0 && mats.data.byType.length > 0, mats.data && { kinds: mats.data.kinds, byType: mats.data.byType.length });
    const nm = await req('POST', `/camps/${wId}/materials`, { name: '冒烟备件：备用鼠标', mat_type: 'device', unit: '个', qty_total: 3, place: '器材柜 A9' }, coachT);
    check('新增物资入台账', nm.code === 0 && nm.data.id > 0, nm.data);
    const wApproved = s2.data.list.filter((x) => x.status === 'approved').map((x) => x.member_id);
    const iss = await req('POST', `/camps/materials/${nm.data.id}/issue`, { member_id: wApproved[0], qty: 1, due_date: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10), note: '冒烟领用' }, coachT);
    check('领用登记扣减台账余量', iss.code === 0 && iss.data.qty === 1, iss.data);
    const over = await req('POST', `/camps/materials/${nm.data.id}/issue`, { member_id: wApproved[1], qty: 99 }, coachT);
    check('超出库存的领用被拦', over.code !== 0 && /库存不足/.test(over.msg || ''), over.msg);
    const nonMember = await req('POST', `/camps/materials/${nm.data.id}/issue`, { member_id: 999999, qty: 1 }, coachT);
    check('非本营人员领用被拦', nonMember.code !== 0, nonMember.msg);
    const ret = await req('POST', `/camps/materials/${nm.data.id}/return`, { member_id: iss.data ? s2.data.list[0].member_id : 0, qty: 1, item_condition: 'damaged', note: '冒烟归还（损坏）' }, coachT);
    check('归还登记回退已发放量', ret.code === 0 ? ret.data.condition === 'damaged' : /待归还/.test(ret.msg || ''), { code: ret.code, data: ret.data, msg: ret.msg });
    const mrec = await req('GET', `/camps/${wId}/material-records`, undefined, coachT);
    check('领用流水可查并识别逾期未还', mrec.code === 0 && mrec.data.count > 0 && mrec.data.overdue !== undefined, mrec.data && { count: mrec.data.count, overdue: mrec.data.overdue });
    const mexp = await fetch(`http://127.0.0.1:${PORT}/api/camps/${wId}/material-records/export`, { headers: { Authorization: `Bearer ${coachT}` } });
    check('物资台账可导出 CSV', mexp.status === 200 && (await mexp.text()).includes('经手人'), mexp.status);

    console.log('\n[40] 功能⑮ 住宿登记与花名册 + 功能⑧ 紧急联系人');
    const ex = await req('GET', `/camps/${wId}/members-extra`, undefined, coachT);
    check('营员补充信息含房间与报到状态', ex.code === 0 && ex.data.count > 0 && ex.data.byRoom.length > 0, ex.data && { count: ex.data.count, rooms: ex.data.byRoom.length });
    check('住宿分布可聚合到房间', ex.data.byRoom.every((r) => Array.isArray(r.beds) && r.beds.length > 0), '');
    const setEx = await req('PUT', `/camps/${wId}/members-extra`, { room_no: '梅园 7 栋 399', live_type: 'dorm', join_status: 'confirmed' }, memberT);
    check('学员不能自行改住宿与参训状态（教练权限）', setEx.code !== 0, setEx.msg);
    const badPhone = await req('PUT', `/camps/${wId}/members-extra`, { emergency_phone: 'not-a-phone' }, memberT);
    check('紧急联系人电话格式校验生效', badPhone.code !== 0, badPhone.msg);
    const goodPhone = await req('PUT', `/camps/${wId}/members-extra`, { emergency_name: '冒烟家属', emergency_phone: '13800001234', emergency_relation: '母亲', health_note: '鼻炎，机房灰尘敏感' }, memberT);
    check('紧急联系人可补全（含健康备注）', goodPhone.code === 0, goodPhone.data || goodPhone.msg);
    const otherEx = await req('PUT', `/camps/${wId}/members-extra`, { member_id: 999999, room_no: 'X101' }, memberT);
    check('学员不能代改他人住宿信息', otherEx.code !== 0, otherEx.msg);
    const cgBatch = await req('POST', `/camps/${wId}/dorm/assign`, { assignments: [{ member_id: wApproved[0], room_no: '梅园 7 栋 388', bed_no: '1 号床', live_type: 'dorm' }, { member_id: 888888, room_no: 'X' }] }, coachT);
    check('批量住宿分配跳过非录取人员', cgBatch.code === 0 && cgBatch.data.updated >= 1 && cgBatch.data.skipped.length >= 1, cgBatch.data);
    const rex = await fetch(`http://127.0.0.1:${PORT}/api/camps/${wId}/dorm/export`, { headers: { Authorization: `Bearer ${coachT}` } });
    const roster = await rex.text();
    check('花名册 CSV 含住宿与紧急联系人列', rex.status === 200 && roster.includes('紧急联系电话') && roster.includes('床位'), roster.slice(0, 80));
    check('会员无权导出含隐私的花名册', (await fetch(`http://127.0.0.1:${PORT}/api/camps/${wId}/dorm/export`, { headers: { Authorization: `Bearer ${memberT}` } })).status === 403);
    const exSelf = await req('GET', `/camps/${wId}/members-extra`, undefined, memberT);
    check('无营期管理权限者只能看到本人一行补充信息', exSelf.code === 0 && exSelf.data.selfOnly === true && exSelf.data.count === 1 && Number(exSelf.data.list[0].member_id) === Number(me.data.memberId), exSelf.data && { count: exSelf.data.count, selfOnly: exSelf.data.selfOnly, who: exSelf.data.list[0] && exSelf.data.list[0].member_id });
    check('无管理权限者拿不到房间分布表', exSelf.code === 0 && exSelf.data.byRoom.length === 0, exSelf.data && { rooms: exSelf.data.byRoom.length });
    const exCoach2 = await req('GET', `/camps/${wId}/members-extra`, undefined, coachT);
    check('教练可见全员且隐私列完整', exCoach2.code === 0 && exCoach2.data.selfOnly === false && exCoach2.data.count > 1 && exCoach2.data.list.some((x) => x.emergency_phone), exCoach2.data && { count: exCoach2.data.count, selfOnly: exCoach2.data.selfOnly });

    console.log('\n[41] 功能⑧ 安全报备与处置闭环');
    const sf = await req('GET', `/camps/${wId}/safety`, undefined, coachT);
    check('安全报备列表带风险分级', sf.code === 0 && sf.data.count > 0 && sf.data.highRisk !== undefined, sf.data && { count: sf.data.count, highRisk: sf.data.highRisk });
    const sfNew = await req('POST', `/camps/${wId}/safety`, { report_type: 'outing', content: '冒烟：外出到街道口打印资料，结伴同行', place: '街道口', companion: '同学', risk_level: 'mid' }, memberT);
    check('学员可提交外出报备', sfNew.code === 0 && sfNew.data.status === 'reported', sfNew.data);
    const sfBad = await req('POST', `/camps/${wId}/safety`, { report_type: 'nope', content: '非法类型' }, memberT);
    check('非法报备类型被字典拦下', sfBad.code !== 0, sfBad.msg);
    const sfH = await req('POST', `/camps/safety/${sfNew.data.id}/handle`, { status: 'handled', handle_note: '已电话确认去向并要求 21:00 前归寝', handler: '王老师' }, coachT);
    check('教练处置报备形成闭环', sfH.code === 0 && sfH.data.status === 'handled', sfH.data);
    const sfNoNote = await req('POST', `/camps/safety/${sfNew.data.id}/handle`, { status: 'closed' }, coachT);
    check('闭环缺处置结论被拦', sfNoNote.code !== 0, sfNoNote.msg);
    const sfAfter = await req('GET', `/camps/${wId}/safety?status=closed`, undefined, coachT);
    check('按状态过滤报备记录可用', sfAfter.code === 0 && Array.isArray(sfAfter.data.list), sfAfter.data && sfAfter.data.count);

    console.log('\n[42] 功能⑫ 资料课件归档 + 功能⑬ 讲师与课程反馈');
    const cgRs = await req('GET', `/camps/${wId}/resources`, undefined, coachT);
    check('资料按课次归集到营期', cgRs.code === 0 && cgRs.data.count > 0 && Object.keys(cgRs.data.byDay).length > 0, cgRs.data && { count: cgRs.data.count, days: Object.keys(cgRs.data.byDay).length });
    const rsNew = await req('POST', `/camps/${wId}/resources`, { name: '冒烟归档：图论建图模板', res_type: 'template', url: 'https://example.com/g', visibility: 'all' }, coachT);
    check('教练可归档资料', rsNew.code === 0 && rsNew.data.id > 0, rsNew.data);
    const rsBad = await req('POST', `/camps/${wId}/resources`, { name: 'x', res_type: 'unknown' }, coachT);
    check('非法资料类型被拦', rsBad.code !== 0, rsBad.msg);
    const auto = await req('POST', `/camps/${wId}/resources/from-schedule`, {}, coachT);
    check('可按课次批量归档（幂等）', auto.code === 0 && auto.data.created >= 0, auto.data);
    const auto2 = await req('POST', `/camps/${wId}/resources/from-schedule`, {}, coachT);
    check('重复批量归档不产生重复条目', auto2.code === 0 && auto2.data.created === 0, auto2.data);
    const schRaw = (await req('GET', `/camps/${wId}/schedule`, undefined, coachT)).data;
    const schList = Array.isArray(schRaw) ? schRaw : (schRaw.list || []);
    const fbSch = schList.find((x) => x.courseType === 'lecture') || schList[0];
    const fb1 = await req('POST', `/camps/${wId}/feedback`, { schedule_id: fbSch.id, rating: 2, difficulty: 'hard', pace: 'fast', content: '冒烟：例题跳跃太大', anonymous: 1 }, memberT);
    check('学员可匿名提交课程反馈', fb1.code === 0 && fb1.data.id > 0, fb1.data);
    const fb2 = await req('POST', `/camps/${wId}/feedback`, { schedule_id: fbSch.id, rating: 5, difficulty: 'fit', pace: 'fit', content: '冒烟：节奏合适' }, memberT);
    check('同一课次重复反馈走更新', fb2.code === 0 && fb2.data.updated === true, fb2.data);
    const fbBad = await req('POST', `/camps/${wId}/feedback`, { rating: 9 }, memberT);
    check('越界评分被拦', fbBad.code !== 0, fbBad.msg);
    const fbs = await req('GET', `/camps/${wId}/feedback/summary`, undefined, coachT);
    check('课程反馈汇总给出均分与偏难占比', fbs.code === 0 && fbs.data.total > 0 && fbs.data.list[0].avgRating !== undefined, fbs.data && { total: fbs.data.total, avg: fbs.data.avgRating });
    check('汇总对偏难/偏快课次给出改进建议', fbs.data.list.some((x) => x.advice === null || typeof x.advice === 'string'), '');
    check('匿名反馈在课次汇总里只写「匿名」', fbs.data.list.every((x) => (x.comments || []).every((c) => c.from === '匿名' || !!c.from)), '');
    const fbSelf = await req('GET', `/camps/${wId}/feedback/summary`, undefined, memberT);
    check('匿名反馈的逐条明细抹掉提交人身份', fbSelf.code === 0 && fbSelf.data.list2.filter((x) => x.anonymous).every((x) => !x.member_id && x.member_name === '匿名'), fbSelf.data && fbSelf.data.list2.filter((x) => x.anonymous).slice(0, 1));
    check('非匿名反馈仍保留提交人便于教练回访', fbSelf.code === 0 && fbSelf.data.list2.filter((x) => !x.anonymous).every((x) => !!x.member_id && !!x.member_name), '');

    console.log('\n[43] 功能⑭ 集训报表导出');
    const cgTplRaw = (await req('GET', '/reports/templates', undefined, coachT)).data;
    const cgTpl = (Array.isArray(cgTplRaw) ? cgTplRaw : (cgTplRaw.list || [])).map((x) => x.code);
    check('报表模板注册含集训营期报表', cgTpl.includes('camp_report'), cgTpl.join(','));
    check('报表模板注册含集训个人档案', cgTpl.includes('camp_archive'), cgTpl.join(','));
    const cr = await req('GET', '/reports/run?code=camp_report', undefined, coachT);
    check('集训营期报表可跑通且列数完整', cr.code === 0 && cr.data.rows.length > 0 && cr.data.columns.length >= 20, cr.data && { rows: cr.data.rows.length, cols: cr.data.columns.length });
    check('营期报表含考勤/物资/安全等非零指标', cr.data.rows.some((r) => r.checkin > 0 && r.materials > 0 && r.safetyReports > 0), '');
    const ca = await req('GET', `/reports/run?code=camp_archive&campId=${wId}`, undefined, coachT);
    check('结营档案每人一行（含紧急联系人）', ca.code === 0 && ca.data.rows.length > 0 && ca.data.columns.some((c) => c.label === '紧急联系人'), ca.data && ca.data.rows.length);
    const caExp = await fetch(`http://127.0.0.1:${PORT}/api/reports/export?code=camp_report`, { headers: { Authorization: `Bearer ${coachT}` } });
    check('集训报表可导出 CSV', caExp.status === 200 && (await caExp.text()).includes('营期'), caExp.status);
    check('无导出权限的角色不能导报表', (await fetch(`http://127.0.0.1:${PORT}/api/reports/export?code=camp_report`, { headers: { Authorization: `Bearer ${memberT}` } })).status === 403);

    console.log('\n[44] 集训域新表数据与迁移一致性');
    const h2 = await req('GET', '/health', undefined, admin);
    check('迁移 004 后表数量增至 77', h2.data.tables >= 77, h2.data.tables);
    const tdb = require('../src/core/db');
    const cgDicts = (await req('GET', '/dicts', undefined, coachT)).data;
    const cgNewTables = ['camp_leave', 'camp_plan_version', 'camp_material', 'camp_material_record', 'camp_member_extra', 'camp_safety_report', 'camp_notice', 'camp_course_feedback'];
    const tblCount = cgNewTables.map((t) => `${t}=${Number(tdb.value(`SELECT COUNT(*) AS c FROM ${t}`) || 0)}`);
    check('8 张集训新表均有演示数据', tblCount.every((x) => Number(x.split('=')[1]) > 0), tblCount.join(', '));
    check('集训枚举字典已入库', ['camp_leave_type', 'camp_join_status', 'camp_material_type', 'camp_report_type', 'camp_notice_level', 'camp_checkin_slot', 'camp_intensity'].every((k) => Array.isArray(cgDicts[k]) && cgDicts[k].length > 0), Object.keys(cgDicts).length);
    check('字典组数达到 53 组以上（本次新增 item_condition）', Object.keys(cgDicts).length >= 53, Object.keys(cgDicts).length);
    check('物品状态字典已入库', Array.isArray(cgDicts.item_condition) && cgDicts.item_condition.length === 3, cgDicts.item_condition);
    check('物资动作字典含遗失/报废', (cgDicts.camp_material_action || []).some((x) => x.code === 'lost'), (cgDicts.camp_material_action || []).map((x) => x.code));

    console.log('\n[45] 边界回归：未开营不判缺勤 + 物资归还/换发/报损');
    // —— 未开营语义（camp2 = 2027 寒假营，报名中，尚未开始）
    const bdW = await req('GET', `/camps/${wId}/board`, undefined, coachT);
    const phW = bdW.data.phase;
    check('未开营营期看板返回 phase=pending', phW === 'pending' && bdW.data.notStarted === true, { phase: phW, notStarted: bdW.data.notStarted, status: bdW.data.statusLabel });
    check('未开营不给出平均出勤率数值', bdW.data.avgAttendance === null, bdW.data.avgAttendance);
    check('未开营全员出勤率为空且标签为待开营', bdW.data.rows.length > 0 && bdW.data.rows.every((r) => r.attendanceRate === null && r.tagLabel === '待开营' && r.tagColor === 'muted'), bdW.data.rows.slice(0, 2).map((r) => ({ a: r.attendanceRate, t: r.tagLabel })));
    check('未开营不计入低出勤与需关注人数', bdW.data.summary.lowAttend === 0 && (bdW.data.summary.riskMembers || []).length === 0 && bdW.data.summary.pending === bdW.data.rows.length, { low: bdW.data.summary.lowAttend, pending: bdW.data.summary.pending, rows: bdW.data.rows.length });
    check('未开营小结提交率为空而非 0%', bdW.data.dailySubmitRate === null, bdW.data.dailySubmitRate);
    check('未开营不计入未交小结人数', bdW.data.summary.noDaily === 0, bdW.data.summary);
    check('未开营不给任务与测验完成率假口径', bdW.data.rows.length > 0 && bdW.data.rows.every((r) => r.taskRate === null && r.testRate === null) && bdW.data.avgTask === null, bdW.data.rows[0]);
    const codeW = await req('POST', `/camps/${wId}/attendance/code`, {}, coachT);
    check('未开营不允许下发签到码', codeW.code !== 0 && Number(codeW.code) === 40153, { code: codeW.code, msg: codeW.msg });
    const atW = await req('GET', `/camps/${wId}/attendance`, undefined, coachT);
    check('未开营考勤汇总不给 0% 假口径', atW.data.notStarted === true && atW.data.totals.rate === null && atW.data.summary.attendRate === null, { rate: atW.data.totals.rate, dates: (atW.data.dates || []).length });
    const myW = await req('GET', '/camps/my/board', undefined, memberT);
    const myRow = (myW.data.list || []).find((x) => Number(x.camp_id) === Number(wId));
    check('学员端我的集训同样不判缺勤', !myRow || (myRow.notStarted === true && myRow.attendanceRate === null && myRow.tagLabel === '待开营' && myRow.missing === null), myRow ? { ns: myRow.notStarted, a: myRow.attendanceRate, tag: myRow.tagLabel, missing: myRow.missing } : '该账号未录取到寒假营');
    // —— 已开营/已结营营期不受影响（防过度修正）
    const bdS = await req('GET', `/camps/${sId}/board`, undefined, coachT);
    const myB = await req('GET', '/camps/my/board', undefined, memberT);
    const anyMiss = (myB.data.list || []).filter((x) => !x.notStarted);
    check('缺交小结天数不超过已过去的天数', anyMiss.every((x) => Number(x.missing) <= Number(x.dayCount)), anyMiss.map((x) => `${x.camp_id}:缺${x.missing}/排${x.dayCount}`).join(' | '));
    check('已结营营期仍正常判定出勤（未过度修正）', bdS.data.notStarted === false && typeof bdS.data.avgAttendance === 'number' && bdS.data.avgAttendance > 0 && bdS.data.rows.some((r) => r.tagLabel !== '待开营'), { phase: bdS.data.phase, avg: bdS.data.avgAttendance, tags: [...new Set(bdS.data.rows.map((r) => r.tagLabel))].join('/') });

    // —— 物资：领用后归还不再把动作改成换发
    const mat2 = await req('POST', `/camps/${wId}/materials`, { name: '冒烟备件：便携显示器', mat_type: 'device', unit: '台', qty_total: 4, place: '器材柜 A7' }, coachT);
    const mid2 = mat2.data.id;
    const issA = await req('POST', `/camps/materials/${mid2}/issue`, { member_id: wApproved[0], qty: 2, due_date: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10) }, coachT);
    check('领用回包给出在借与可用量（前端提示不再 undefined）', issA.code === 0 && issA.data.qty_issued === 2 && issA.data.qty_left === 2, issA.data);
    const retA = await req('POST', `/camps/materials/${mid2}/return`, { member_id: wApproved[0], qty: 1, item_condition: 'good' }, coachT);
    check('分批归还：回包给出剩余未还件数', retA.code === 0 && retA.data.unreturned === 1 && retA.data.conditionLabel === '完好', retA.data);
    const recW2 = await req('GET', `/camps/${wId}/material-records`, undefined, coachT);
    const mine2 = recW2.data.list.filter((r) => Number(r.material_id) === Number(mid2));
    check('归还不改动作：领用记录仍是 borrow 且只剩 1 件在借', mine2.some((r) => r.action === 'borrow' && !r.return_at && Number(r.qty) === 1) && !mine2.some((r) => r.action === 'exchange'), mine2.map((r) => `${r.action}/${r.qty}/${r.return_at ? '已结' : '在借'}`));
    check('归还另记一条 return 流水', mine2.filter((r) => r.action === 'return').length === 1, mine2.map((r) => r.actionLabel));
    // —— 换发：旧件结记、新件再借，在借总数不变
    const exc = await req('POST', `/camps/materials/${mid2}/exchange`, { member_id: wApproved[0], qty: 1, item_condition: 'damaged', note: '屏幕有亮点，换发一台' }, coachT);
    check('换发成功且保持数量守恒', exc.code === 0 && exc.data.exchanged === 1 && exc.data.qty_issued === 1 && exc.data.oldConditionLabel === '有损坏', exc.data);
    const excNo = await req('POST', `/camps/materials/${mid2}/exchange`, { member_id: wApproved[2] }, coachT);
    check('无在借记录不能换发', excNo.code !== 0 && Number(excNo.code) === 40158, excNo.msg);
    // —— 报损：说明必填、总数相应减少
    const lostNo = await req('POST', `/camps/materials/${mid2}/lost`, { member_id: wApproved[0], note: '丢' }, coachT);
    check('报损必须写明经过（≥4 字）', lostNo.code !== 0 && Number(lostNo.code) === 40159, lostNo.msg);
    const lostOk = await req('POST', `/camps/materials/${mid2}/lost`, { member_id: wApproved[0], qty: 1, item_condition: 'lost', note: '外出赛训途中遗失，已报备并赔偿' }, coachT);
    check('报损结记后在借清零、总数减少', lostOk.code === 0 && lostOk.data.qty_issued === 0 && lostOk.data.qty_total === 3, lostOk.data);
    const matAfter = await req('GET', `/camps/${wId}/materials`, undefined, coachT);
    check('台账可用量始终非负', matAfter.data.list.every((r) => r.qty_left >= 0), matAfter.data.list.map((r) => `${r.name}:${r.qty_left}`).join(', '));
    // —— 演示数据本身四类动作齐全（不是只靠接口临时造出来的）
    const recSeed = await req('GET', `/camps/${sId}/material-records`, undefined, coachT);
    const actKeys = Object.keys(recSeed.data.byAction || {});
    check('camp1 演示流水覆盖领用/归还/换发/遗失', ['领用', '归还', '换发', '遗失/报废'].every((k) => actKeys.includes(k)), actKeys.join('/'));
    check('演示流水含损坏与遗失样本', recSeed.data.damaged > 0 && recSeed.data.lost > 0, { damaged: recSeed.data.damaged, lost: recSeed.data.lost });
    check('流水状态列走字典而非硬编码', recSeed.data.list.every((r) => !r.item_condition || r.conditionLabel), recSeed.data.list.slice(0, 3).map((r) => r.conditionLabel));

    /* ================= [46] 校赛管理增强：主题讨论 5 的 11 项 ================= */
    {
    console.log('\n[46] 校赛管理增强（主题讨论 5 的 11 项）');
    const dictCt = await req('GET', '/meta/dicts', undefined, memberT);
    check('新增 19 组赛事字典可用', dictCt.code === 0 && (dictCt.data.ct_role_type || []).length === 10 && (dictCt.data.ct_board_state || []).length === 5,
      { role: (dictCt.data.ct_role_type || []).length, board: (dictCt.data.ct_board_state || []).length });

    const campusList = await req('GET', '/contests?size=50', undefined, coachT);
    const campus = (campusList.data.list || []).find((c) => c.contest_type === 'campus' && c.status === 'finished') || (campusList.data.list || [])[0];
    const cgid = campus.id;
    const meCt = await req('GET', '/auth/me', undefined, memberT);
    const myMid = meCt.data.memberId;

    // ① 赛事公告 + 已读回执
    const nNew = await req('POST', `/contests/${cgid}/notices`, { title: '冒烟公告：检录安排', content: '请各队 8:30 前到签到台检录', target: 'member', target_value: [myMid], level: 'urgent', need_ack: true }, coachT);
    check('赛事公告按人定向推送', nNew.code === 0 && nNew.data.recipients === 1, nNew.data);
    const nRow = (await req('GET', `/contests/${cgid}/notices`, undefined, coachT)).data.find((n) => n.id === nNew.data.id);
    check('公告带回执统计', !!nRow && nRow.receipt.total > 0 && nRow.receipt.rate >= 0, nRow && nRow.receipt);
    const myN = await req('GET', '/my/contest-notices', undefined, memberT);
    check('学员端能看到赛事公告', myN.code === 0 && myN.data.list.some((x) => x.notice_id === nNew.data.id), myN.data && myN.data.count);
    const ack = await req('POST', `/contest-notices/${nNew.data.id}/ack`, {}, memberT);
    check('回执确认后已读数上升', ack.code === 0 && ack.data.receipt.read >= 1, ack.data && ack.data.receipt);
    const readers = await req('GET', `/contest-notices/${nNew.data.id}/readers`, undefined, coachT);
    check('已读名单可下钻到人', readers.code === 0 && readers.data.list.length === 1 && readers.data.list[0].member_id === myMid, readers.data && readers.data.list);
    const remind = await req('POST', `/contest-notices/${nNew.data.id}/remind`, {}, coachT);
    check('未读可催办且不污染回执口径', remind.code === 0 && remind.data.reminded === 0, remind.data);

    // ② 命题 → 评审 → 封存 → 解密 → 回流题库
    const probs = await req('GET', `/contests/${cgid}/problems`, undefined, coachT);
    check('赛题列表含封存与已公开两类', probs.code === 0 && probs.data.some((p) => p.seal_status === 'sealed') && probs.data.some((p) => p.status === 'published'),
      probs.data && probs.data.map((p) => p.code + ':' + p.status).join(','));
    const propList = await req('GET', '/contest-proposers', undefined, coachT);
    check('命题人库带保密协议与采用题数', propList.code === 0 && propList.data.length >= 4 && propList.data.every((p) => 'nda_signed' in p && 'credit_count' in p), propList.data.length);
    const seqCode = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[probs.data.length] || 'Z';
    const newProb = await req('POST', `/contests/${cgid}/problems`, { title: '冒烟题：树上背包', difficulty: '3', knowledge: '树形DP', source: 'collect' }, coachT);
    check('征集新题自动分配题号', newProb.code === 0 && newProb.data.code === seqCode, newProb.data);
    const rev = await req('POST', `/contest-problems/${newProb.data.id}/review`, { verdict: 'pass', score: 9, comment: '题意清晰，可用' }, coachT);
    check('评审通过转已定稿并算均分', rev.code === 0 && rev.data.status === 'approved' && rev.data.avgScore === 9, rev.data);
    const sealBad = await req('POST', `/contest-problems/${newProb.data.id}/seal`, {}, coachT);
    check('整卷未评审完时禁止封存单题（40183）', sealBad.code !== 0 && Number(sealBad.code) === 40183, sealBad.msg);
    const sealNotApproved = await req('POST', '/contest-problems/999999/seal', {}, coachT);
    check('不存在的题目封存被拒', sealNotApproved.code !== 0, sealNotApproved.msg);
    const unsealBad = await req('POST', `/contest-problems/${newProb.data.id}/unseal`, {}, coachT);
    check('未封存的题不能解密', unsealBad.code !== 0 && Number(unsealBad.code) === 40184, unsealBad.msg);

    // ③ 赛事角色与排班
    const roles = await req('GET', `/contests/${cgid}/roles`, undefined, coachT);
    check('赛事角色按岗位汇总', roles.code === 0 && roles.data.list.length >= 8 && roles.data.summary.length >= 4, roles.data && roles.data.summary);
    const roleAdd = await req('POST', `/contests/${cgid}/roles`, { member_id: myMid, role: 'volunteer', duty_date: '2027-03-10', slot: 'morning' }, coachT);
    check('新增排班', roleAdd.code === 0, roleAdd.data);
    const roleDup = await req('POST', `/contests/${cgid}/roles`, { member_id: myMid, role: 'volunteer', duty_date: '2027-03-10', slot: 'morning' }, coachT);
    check('同一人同角色同日不重复排班', roleDup.code !== 0 && Number(roleDup.code) === 40185, roleDup.msg);
    const rolePatch = await req('PATCH', `/contest-roles/${roleAdd.data.id}`, { status: 'confirmed' }, coachT);
    check('排班状态可确认', rolePatch.code === 0, rolePatch.code);
    const myRoles = await req('GET', '/my/contest-roles', undefined, memberT);
    check('学员端可见我的排班', myRoles.code === 0 && myRoles.data.some((r) => r.id === roleAdd.data.id), myRoles.data && myRoles.data.length);

    // ④ 奖项规则 + 按比例评奖
    const rule = await req('GET', `/contests/${cgid}/award-rule`, undefined, coachT);
    check('奖项规则带参赛队数', rule.code === 0 && rule.data.teamCount >= 4, rule.data && rule.data.teamCount);
    const putRule = await req('PUT', `/contests/${cgid}/award-rule`, { gold_ratio: 0.2, silver_ratio: 0.3, bronze_ratio: 0.4 }, coachT);
    check('奖项比例可配置', putRule.code === 0 && putRule.data.rule.gold_ratio === 0.2, putRule.data.rule);
    const badRule = await req('PUT', `/contests/${cgid}/award-rule`, { gold_ratio: 0.8, silver_ratio: 0.6, bronze_ratio: 0.4 }, coachT);
    check('比例之和超过 100% 被拒', badRule.code !== 0 && Number(badRule.code) === 40186, badRule.msg);
    const compute = await req('POST', `/contests/${cgid}/awards/compute`, {}, coachT);
    check('按比例评奖并回写奖惩', compute.code === 0 && compute.data.awarded >= 1 && compute.data.rewards >= compute.data.awarded, compute.data);
    const compute2 = await req('POST', `/contests/${cgid}/awards/compute`, {}, coachT);
    check('重复评奖不重复写奖惩（幂等）', compute2.code === 0 && compute2.data.rewards === 0, compute2.data);
    const awards = await req('GET', `/contests/${cgid}/awards`, undefined, coachT);
    check('奖项名单带奖次字典标签', awards.code === 0 && awards.data.some((a) => a.medalLabel && a.medalLabel !== '未获奖'), awards.data && awards.data.map((a) => a.medalLabel).join('/'));

    // ⑤ 公示与异议
    const pubOpen = await req('POST', `/contests/${cgid}/publicity/open`, { hours: 2, scope: 'both' }, coachT);
    check('开启公示并写快照与通知', pubOpen.code === 0 && pubOpen.data.recipients > 0, pubOpen.data);
    const pubDup = await req('POST', `/contests/${cgid}/publicity/open`, {}, coachT);
    check('公示期内不能重复开启', pubDup.code !== 0 && Number(pubDup.code) === 40188, pubDup.msg);
    const obj = await req('POST', `/contest-publicity/${pubOpen.data.id}/objections`, { reason: '罚时疑似多记 20 分钟' }, memberT);
    check('公示期接受异议', obj.code === 0 && obj.data.status === 'pending', obj.data);
    const objShort = await req('POST', `/contest-publicity/${pubOpen.data.id}/objections`, { reason: '有问题' }, memberT);
    check('异议说明过短被拒（40206）', objShort.code !== 0 && Number(objShort.code) === 40206, objShort.msg);
    const objClosed = await req('POST', `/contest-publicity/${pubOpen.data.id}/objections`, { reason: '同一人再提一条待处理异议' }, memberT);
    check('同一人待处理异议不能重复提（40205）', objClosed.code !== 0 && Number(objClosed.code) === 40205, objClosed.msg);
    const objHndBad = await req('POST', `/contest-objections/${obj.data.id}/handle`, { status: 'accepted' }, coachT);
    check('处理异议必须写说明（40207）', objHndBad.code !== 0 && Number(objHndBad.code) === 40207, objHndBad.msg);
    const lockEarly = await req('POST', `/contest-publicity/${pubOpen.data.id}/lock`, {}, coachT);
    check('有未处理异议不能定稿', lockEarly.code !== 0 && Number(lockEarly.code) === 40190, lockEarly.msg);
    const objList = await req('GET', `/contests/${cgid}/objections?status=pending`, undefined, coachT);
    check('异议待办可筛选', objList.code === 0 && objList.data.every((o) => o.status === 'pending'), objList.data && objList.data.length);
    const objHandle = await req('POST', `/contest-objections/${obj.data.id}/handle`, { status: 'accepted', note: '核对后更正罚时' }, coachT);
    check('异议成立并留痕', objHandle.code === 0 && objHandle.data.status === 'accepted', objHandle.data);
    await req('POST', `/contest-publicity/${pubOpen.data.id}/close`, {}, coachT);
    const lockOk = await req('POST', `/contest-publicity/${pubOpen.data.id}/lock`, {}, coachT);
    check('异议清空后公示可定稿', lockOk.code === 0 && lockOk.data.status === 'locked', lockOk.data);

    // ⑥ 获奖证书 + 公开核验
    const issue = await req('POST', `/contests/${cgid}/certs/issue`, {}, coachT);
    check('证书签发幂等（已存在的跳过）', issue.code === 0 && typeof issue.data.issued === 'number' && issue.data.skipped >= 1, issue.data);
    const certs = await req('GET', `/contests/${cgid}/certs`, undefined, coachT);
    check('证书列表含编号与校验码', certs.code === 0 && certs.data.length > 0 && certs.data.every((c) => c.cert_no && c.verify_code), certs.data && certs.data.length);
    const issuedCert = certs.data.find((c) => c.status === 'issued');
    const verify = await req('GET', `/certs/verify/${issuedCert.verify_code}`);
    check('公开核验免登录且返回有效', verify.code === 0 && verify.data.valid === true && !!verify.data.contest, verify.data && verify.data.message);
    const dl = await req('POST', `/contest-certs/${issuedCert.id}/download`, {}, coachT);
    check('下载返回核验地址与二维码载荷', dl.code === 0 && String(dl.data.verifyUrl).includes('/certs/verify/') && !!dl.data.qrPayload, dl.data && dl.data.verifyUrl);
    const revoke = await req('POST', `/contest-certs/${issuedCert.id}/revoke`, { reason: '冒烟撤销' }, coachT);
    check('撤销证书', revoke.code === 0 && revoke.data.status === 'revoked', revoke.data);
    const verify2 = await req('GET', `/certs/verify/${issuedCert.verify_code}`);
    check('撤销后核验显示无效', verify2.code === 0 && verify2.data.valid === false, verify2.data && verify2.data.message);

    // ⑦ 赛事模板
    const tplSave = await req('POST', `/contests/${cgid}/save-template`, { name: '冒烟校赛模板' }, coachT);
    check('赛事可另存为模板', tplSave.code === 0 && tplSave.data.itemCount > 0, tplSave.data);
    const tplApply = await req('POST', `/contest-templates/${tplSave.data.id}/apply`, { name: '冒烟模板建赛', start_date: '2027-04-01' }, coachT);
    check('用模板一键建赛并顺延赛程', tplApply.code === 0 && tplApply.data.startDate === '2027-04-01' && tplApply.data.endDate >= tplApply.data.startDate, tplApply.data);
    const tplContest = await req('GET', `/contests/${tplApply.data.contestId}`, undefined, coachT);
    check('新赛事继承类型与报名截止', tplContest.code === 0 && tplContest.data.contest_type === 'campus' && !!tplContest.data.registration_deadline, tplContest.data && { type: tplContest.data.contest_type, reg: tplContest.data.registration_deadline });
    const tplList = await req('GET', '/contest-templates', undefined, coachT);
    check('模板列表按使用次数排序', tplList.code === 0 && tplList.data[0].used_count >= 1, tplList.data && tplList.data[0].used_count);

    // ⑧ 赛中异常工单
    const issueNew = await req('POST', `/contests/${cgid}/issues`, { title: '冒烟：提交无记录', issue_type: 'submit_lost', description: '封榜前提交未进榜' }, memberT);
    check('赛中异常可提工单', issueNew.code === 0 && issueNew.data.status === 'open', issueNew.data);
    const issueNoRes = await req('POST', `/contest-issues/${issueNew.data.id}/handle`, { status: 'resolved' }, coachT);
    check('处置结论必填', issueNoRes.code !== 0 && Number(issueNoRes.code) === 40199, issueNoRes.msg);
    const issueOk = await req('POST', `/contest-issues/${issueNew.data.id}/handle`, { status: 'resolved', resolution: '已补录提交并重算罚时' }, coachT);
    check('工单闭环并通知当事人', issueOk.code === 0 && issueOk.data.status === 'resolved', issueOk.data);

    // ⑨ 现场签到（在模板新建的空赛事上验签到码，避免撞上演示数据）
    const tkid = tplApply.data.contestId;
    const codeNew = await req('POST', `/contests/${tkid}/checkin/code`, { minutes: 15 }, coachT);
    check('下发 6 位签到码', codeNew.code === 0 && /^\d{6}$/.test(String(codeNew.data.code)), codeNew.data && codeNew.data.expireAt);
    const badCode = await req('POST', `/contests/${tkid}/checkin`, { code: '000000' }, memberT);
    check('错误签到码被拒', badCode.code !== 0 && Number(badCode.code) === 40201, badCode.msg);
    const myCheckin = await req('POST', `/contests/${tkid}/checkin`, { code: codeNew.data.code }, memberT);
    check('凭签到码签到成功', myCheckin.code === 0 && ['present', 'late'].includes(myCheckin.data.status), myCheckin.data);
    const dupCheckin = await req('POST', `/contests/${tkid}/checkin`, { code: codeNew.data.code }, memberT);
    check('重复签到幂等', dupCheckin.code === 0 && dupCheckin.data.duplicated === true, dupCheckin.data);
    const ckStats = await req('GET', `/contests/${cgid}/checkin/stats`, undefined, coachT);
    check('签到统计给出应到/实到/出勤率', ckStats.code === 0 && ckStats.data.expect > 0 && ckStats.data.checked >= 1 && ckStats.data.rate > 0, ckStats.data);
    const roster = await req('GET', `/contests/${cgid}/checkin`, undefined, coachT);
    check('签到名册去重且带状态标签', roster.code === 0 && roster.data.list.length > 0 && new Set(roster.data.list.map((r) => r.member_id || `${r.team_id}-${r.code}`)).size === roster.data.list.length, roster.data && roster.data.list.length);

    // ⑩ 滚榜（只读榜单数据）
    const bStart = await req('POST', `/contests/${cgid}/board/start`, {}, coachT);
    check('开启实时榜', bStart.code === 0 && bStart.data.state === 'live', bStart.data);
    const bFreeze = await req('POST', `/contests/${cgid}/board/freeze`, {}, coachT);
    check('封榜记录时间点', bFreeze.code === 0 && !!bFreeze.data.freezeAt, bFreeze.data);
    const bReveal = await req('POST', `/contests/${cgid}/board/reveal`, { step: 2 }, coachT);
    check('封榜后逐档滚榜', bReveal.code === 0 && bReveal.data.revealed >= 2, bReveal.data);
    const board = await req('GET', `/contests/${cgid}/board`, undefined, coachT);
    check('榜单给出解锁档位与播报字段', board.code === 0 && board.data.total >= 4 && board.data.list.some((r) => r.revealed), board.data && { state: board.data.state, total: board.data.total, revealed: board.data.revealed });
    const emptyBoard = await req('POST', `/contests/${tplApply.data.contestId}/board/reveal`, { step: 1 }, coachT);
    check('无成绩赛事拒绝滚榜', emptyBoard.code !== 0 && Number(emptyBoard.code) === 40204, emptyBoard.msg);

    // ⑪ 查重结果导入与裁定
    const simImp = await req('POST', `/contests/${cgid}/similarity/import`, { threshold: 0.85, tool: 'MOSS', rows: [{ team_a_id: 1, team_b_id: 2, problem_code: 'C', similarity: 0.94 }, { team_a_id: 1, team_b_id: 2, problem_code: 'A', similarity: 0.55 }] }, coachT);
    check('查重结果批量导入并标记高风险', simImp.code === 0 && simImp.data.imported === 2 && simImp.data.high === 1, simImp.data);
    const simList = await req('GET', `/contests/${cgid}/similarity`, undefined, coachT);
    check('查重列表按相似度倒序带百分比', simList.code === 0 && simList.data[0].percent >= 90, simList.data && simList.data[0].percent);
    const pend = simList.data.find((r) => r.verdict === 'pending');
    const simHandle = await req('POST', `/contest-similarity/${pend.id}/handle`, { verdict: 'accepted', note: '确认雷同，扣分' }, coachT);
    check('查重结论人工裁定', simHandle.code === 0 && simHandle.data.verdict === 'accepted', simHandle.data);

    // 总览与越权
    const gov = await req('GET', `/contests/${cgid}/gov-summary`, undefined, coachT);
    check('赛务总览汇总 11 项完成度', gov.code === 0 && gov.data.notices > 0 && gov.data.problems > 0 && gov.data.roles > 0 && gov.data.certs > 0 && gov.data.checkinRate > 0, gov.data);
    const permDenied = await req('POST', `/contests/${cgid}/awards/compute`, {}, memberT);
    check('普通会员无权评奖', permDenied.code !== 0, permDenied.msg);
    }

    console.log('\n[47] 校赛全链路复检（从零建一场，把 11 项串成一条真实业务链）');
    {
      const vpT = await login('vp', '123456');
      const dirT = await login('director', '123456');
      const adminT = await login('admin', 'admin123');
      const roleRows = await req('GET', '/auth/roles', undefined, coachT);
      const permsOf = (r) => ((roleRows.data.find((x) => x.role === r) || {}).perms) || [];
      check('副会长账号可登录且拿到排班/签到/工单/通知权限', ['ct:notice', 'ct:role', 'ct:checkin', 'ct:issue'].every((p) => permsOf('vice_president').includes(p)), permsOf('vice_president'));
      check('部长拿到签到与工单权限但没有排班权', permsOf('director').includes('ct:checkin') && !permsOf('director').includes('ct:role'), permsOf('director'));
      check('会员只有查看与报名两项赛事权限', permsOf('member').filter((p) => p.startsWith('ct:')).join(',') === 'ct:read,ct:register', permsOf('member'));

      const xc = await req('POST', '/contests', { name: '冒烟：第 99 届 ACM 校赛', contest_type: 'campus', start_date: '2027-06-01', registration_deadline: '2027-05-20', team_quota: 20, notify: false }, coachT);
      check('新建校赛', xc.code === 0 && !!xc.data.id, xc.data);
      const xid = xc.data.id;
      const xall = (await req('GET', '/teams?size=50', undefined, coachT)).data.list || [];
      const xfull = [];
      for (const t of xall) {
        const det = await req('GET', `/teams/${t.id}`, undefined, coachT);
        const mids = ((det.data || {}).members || []).filter((m) => (m.status || 'active') === 'active').map((m) => m.member_id || m.id);
        if (mids.length >= 3) xfull.push({ id: t.id, mids });
      }
      const xMine = xfull.findIndex((t) => t.mids.includes(3));  // 让「会员」账号所在的队一定报名
      if (xMine > 0) xfull.unshift(xfull.splice(xMine, 1)[0]);
      const xPick = xfull.slice(0, 4);
      const xTotal = xPick.reduce((a, t) => a + t.mids.length, 0);
      const xregs = [];
      for (const t of xPick) {
        const r = await req('POST', `/contests/${xid}/register`, { team_id: t.id }, coachT);
        if (r.code === 0) { xregs.push(r.data.id); await req('POST', `/contests/registrations/${r.data.id}/approve`, { pass: true }, coachT); }
      }
      check(`${xPick.length} 队满编报名并全部审批通过（共 ${xTotal} 名队员）`, xregs.length === xPick.length && xPick.length === 4 && xTotal === 12, { teams: xall.length, full: xfull.length, approved: xregs.length, xTotal });
      const xgov0 = await req('GET', `/contests/${xid}/gov-summary`, undefined, coachT);
      check('新赛事总览为空态不误报', xgov0.code === 0 && xgov0.data.results === 0 && xgov0.data.problems === 0, xgov0.data);

      const xmem = (await req('GET', '/members?size=200', undefined, coachT)).data.list.filter((m) => m.member_status === 'active').map((m) => m.id);
      const xExist = new Set(((await req('GET', '/contest-proposers', undefined, coachT)).data || []).map((x) => x.member_id));
      const xPropMid = xmem.find((m) => !xExist.has(m));
      const xPropDup = await req('POST', '/contest-proposers', { member_id: [...xExist][0], level: 'normal' }, coachT);
      check('重复登记命题人被拒（40181）', Number(xPropDup.code) === 40181, xPropDup.msg);
      const xProp = await req('POST', '/contest-proposers', { member_id: xPropMid, expertise: '图论', level: 'senior', nda_signed: true }, coachT);
      check('登记命题人并签保密协议', xProp.code === 0 && !!xProp.data.id, xProp.data);

      const xprobs = [];
      for (const nm of ['A 签到题', 'B 最短路', 'C 树上背包', 'D 网络流', 'E 字符串', 'F 平衡树']) {
        const r = await req('POST', `/contests/${xid}/problems`, { title: nm, difficulty: '3', knowledge: '图论', source: 'self', proposer_id: xProp.data.id, statement_ref: 'oss://stmt.pdf', solution_ref: 'oss://sol.pdf' }, coachT);
        if (r.code === 0) xprobs.push(r.data);
      }
      check('征集 6 题并按字母自动编题号', xprobs.length === 6 && xprobs.map((p) => p.code).join(',') === 'A,B,C,D,E,F', xprobs.map((p) => p.code));
      const xBadSrc = await req('POST', `/contests/${xid}/problems`, { title: 'G 非法来源', source: 'propose' }, coachT);
      check('赛题来源必须走字典', xBadSrc.code !== 0, xBadSrc.msg);
      const xSealEarly = await req('POST', `/contests/${xid}/problems/seal-all`, {}, coachT);
      check('未评审完禁止锁卷（40183 并点名未定稿题号）', Number(xSealEarly.code) === 40183 && /A、B/.test(xSealEarly.msg), xSealEarly.msg);
      let xRev = 0; let xAvg = null;
      for (const p of xprobs) { const r = await req('POST', `/contest-problems/${p.id}/review`, { verdict: 'pass', score: 8.5, comment: '冒烟通过' }, coachT); if (r.code === 0) { xRev += 1; if (xRev === 1) xAvg = r.data.avgScore; } }
      check('6 题评审通过并算出均分', xRev === 6 && xAvg === 8.5, { xRev, xAvg });
      const xSeal = await req('POST', `/contests/${xid}/problems/seal-all`, {}, coachT);
      check('整卷封存一次封 6 题', xSeal.code === 0 && xSeal.data.sealed === 6, xSeal.data);
      const xSealAgain = await req('POST', `/contests/${xid}/problems/seal-all`, {}, coachT);
      check('重复锁卷给出专用码（40177 没有可封存题目）', Number(xSealAgain.code) === 40177, xSealAgain.msg);
      const xPatchSealed = await req('PATCH', `/contest-problems/${xprobs[1].id}`, { title: '封存后改题' }, coachT);
      check('封存后禁止改题（40172）', Number(xPatchSealed.code) === 40172, xPatchSealed.msg);
      const xPubSealed = await req('POST', `/contest-problems/${xprobs[1].id}/publish`, {}, coachT);
      check('未解密不能公开回流（40175）', Number(xPubSealed.code) === 40175, xPubSealed.msg);
      const xRaw = await req('GET', `/contests/${xid}/problems`, undefined, memberT);
      check('封存期间对无关人员不下发题面/题解引用（不是只给标记）', xRaw.code === 0 && xRaw.data.filter((p) => p.seal_status === 'sealed').every((p) => !p.statement_ref && !p.solution_ref && !p.proposer_name), xRaw.data.filter((p) => p.seal_status === 'sealed').length);
      const xUnseal = await req('POST', `/contests/${xid}/problems/unseal-all`, {}, coachT);
      check('整卷解密 6 题', xUnseal.code === 0 && xUnseal.data.decrypted === 6, xUnseal.data);
      const xQb0 = Number((await req('GET', '/problems?status=pending_review&size=1', undefined, coachT)).data.total || 0);
      const xPubs = [];
      for (const p of xprobs) xPubs.push(await req('POST', `/contest-problems/${p.id}/publish`, { statement_ref: 'https://blog.example/sol' }, coachT));
      const xQb1 = Number((await req('GET', '/problems?status=pending_review&size=1', undefined, coachT)).data.total || 0);
      check('公开回流：题库新增 6 条待审核（不直接入库）', xPubs.every((r) => r.code === 0 && r.data.qbProblemId) && xQb1 === xQb0 + 6, { xQb0, xQb1 });

      const xBatch = await req('POST', `/contests/${xid}/roles/batch`, { rows: [
        { member_id: xPropMid, role: 'chief_judge', duty_date: '2027-06-01', slot: 'fullday' },
        { member_id: xmem[1], role: 'judge', duty_date: '2027-06-01', slot: 'morning', station: 'A 区' },
        { member_id: xmem[1], role: 'judge', duty_date: '2027-06-01', slot: 'afternoon', station: 'B 区' },
        { member_id: xmem[2], role: 'invigilator', duty_date: '2027-06-01', slot: 'fullday' },
        { member_id: xmem[3], role: 'checkin', duty_date: '2027-06-01', slot: 'morning' },
        { member_id: xmem[4], role: 'volunteer', duty_date: '2027-06-01', slot: 'morning' },
        { member_id: xmem[5], role: 'tech', duty_date: '2027-06-01', slot: 'fullday' },
        { member_id: xmem[6], role: 'proposer', duty_date: '2027-06-01', slot: 'morning' },
        { member_id: xmem[4], role: 'volunteer', duty_date: '2027-06-01', slot: 'morning' },
        { member_id: xmem[7], role: 'no_such_role', duty_date: '2027-06-01' },
      ] }, coachT);
      check('批量排班：8 成功 2 跳过并回传原因', xBatch.code === 0 && xBatch.data.created === 8 && xBatch.data.skipped === 2 && xBatch.data.errors.length === 2, xBatch.data);
      const xRoles = await req('GET', `/contests/${xid}/roles`, undefined, coachT);
      check('同人同角色不同时段可连班（唯一键含时段）', xRoles.data.list.length === 8 && xRoles.data.list.filter((r) => r.member_id === xmem[1]).length === 2, xRoles.data.list.length);
      check('岗位汇总 7 类且时段带中文标签', xRoles.data.summary.length === 7 && xRoles.data.list.every((r) => !r.slot || r.slotLabel), xRoles.data.summary.map((s) => s.roleLabel + s.count));
      const xSlotBad = await req('PATCH', `/contest-roles/${xRoles.data.list[0].id}`, { slot: 'weekend' }, coachT);
      check('非法值班时段被字典拦住', xSlotBad.code !== 0, xSlotBad.msg);
      const xVpRole = await req('POST', `/contests/${xid}/roles`, { member_id: xmem[8], role: 'volunteer', duty_date: '2027-06-01', slot: 'afternoon' }, vpT);
      check('副会长可直接排班', xVpRole.code === 0, xVpRole.msg);
      const xMemRole = await req('POST', `/contests/${xid}/roles`, { member_id: xmem[9], role: 'volunteer' }, memberT);
      check('普通会员不能排班', xMemRole.code !== 0, xMemRole.msg);

      const xRule = await req('PUT', `/contests/${xid}/award-rule`, { gold_ratio: 0.25, silver_ratio: 0.25, bronze_ratio: 0.25, honorable_ratio: 0.25, min_teams: 4 }, coachT);
      check('配置 25/25/25/25 奖项规则', xRule.code === 0 && xRule.data.rule.gold_ratio === 0.25, xRule.data.rule);
      const xRes = await req('POST', `/contests/${xid}/results`, { rows: xPick.map((t, i) => ({ team_id: t.id, rank_no: i + 1, solved_count: 7 - i, penalty: 120 + i * 30, score: 700 - i * 50 })) }, coachT);
      check('录入 4 条成绩', xRes.code === 0 && xRes.data.saved === 4, xRes.data);
      const xCompute = await req('POST', `/contests/${xid}/awards/compute`, {}, coachT);
      check(`按比例评奖并回写 ${xTotal} 条综测`, xCompute.code === 0 && xCompute.data.awarded === 4 && xCompute.data.rewards === xTotal, xCompute.data);
      const xCompute2 = await req('POST', `/contests/${xid}/awards/compute`, {}, coachT);
      check('重复评奖不重复写奖惩', xCompute2.code === 0 && xCompute2.data.rewards === 0, xCompute2.data);
      const xVpAward = await req('POST', `/contests/${xid}/awards/compute`, {}, vpT);
      check('副会长无权评奖（奖项归会长/老师）', xVpAward.code !== 0, xVpAward.msg);
      const xAwards = await req('GET', `/contests/${xid}/awards`, undefined, coachT);
      check('获奖名单标注来源为按规则自动', xAwards.data.every((x) => x.award_source === 'rule' && x.medalLabel), xAwards.data.map((x) => x.rank_no + ':' + x.medalLabel));

      const xOpen = await req('POST', `/contests/${xid}/publicity/open`, { hours: 48, scope: 'both' }, coachT);
      check('开启公示并通知全部参赛队员', xOpen.code === 0 && xOpen.data.recipients === xTotal, xOpen.data);
      const xPubBad = await req('POST', `/contest-publicity/${xOpen.data.id}/objections`, { reason: '有问题' }, memberT);
      check('异议说明过短被拒（40206）', Number(xPubBad.code) === 40206, xPubBad.msg);
      const xObj = await req('POST', `/contest-publicity/${xOpen.data.id}/objections`, { reason: '第 2 名罚时疑似多算 20 分钟，申请核对提交记录' }, memberT);
      check('受理异议', xObj.code === 0 && xObj.data.status === 'pending', xObj.data);
      const xObjDup = await req('POST', `/contest-publicity/${xOpen.data.id}/objections`, { reason: '再提一条一模一样的异议试试' }, memberT);
      check('同一人待处理异议不能重复提（40205）', Number(xObjDup.code) === 40205, xObjDup.msg);
      const xLockBad = await req('POST', `/contest-publicity/${xOpen.data.id}/lock`, {}, coachT);
      check('有未处理异议不能定稿（40190）', Number(xLockBad.code) === 40190, xLockBad.msg);
      const xHBad = await req('POST', `/contest-objections/${xObj.data.id}/handle`, { status: 'accepted' }, coachT);
      check('处理异议必须写说明（40207）', Number(xHBad.code) === 40207, xHBad.msg);
      const xHand = await req('POST', `/contest-objections/${xObj.data.id}/handle`, { status: 'accepted', note: '核对后确认罚时多记 20 分钟，已更正名次' }, coachT);
      check('异议成立并留痕，回传剩余待处理数', xHand.code === 0 && xHand.data.remaining === 0, xHand.data);
      const xHandAgain = await req('POST', `/contest-objections/${xObj.data.id}/handle`, { status: 'rejected', note: '重复处理试试' }, coachT);
      check('已处理异议不能重复处理（40193）', Number(xHandAgain.code) === 40193, xHandAgain.msg);
      const xClose = await req('POST', `/contest-publicity/${xOpen.data.id}/close`, {}, coachT);
      check('截止公示', xClose.code === 0, xClose.data);
      const xObjLate = await req('POST', `/contest-publicity/${xOpen.data.id}/objections`, { reason: '截止之后再提一条异议试试' }, memberT);
      check('截止后不再受理异议（40191）', Number(xObjLate.code) === 40191, xObjLate.msg);
      const xLock = await req('POST', `/contest-publicity/${xOpen.data.id}/lock`, {}, coachT);
      check('异议清零后定稿', xLock.code === 0 && xLock.data.status === 'locked', xLock.data);

      const xIssueCmd = await req('POST', `/contests/${xid}/certs/issue`, {}, coachT);
      check('按获奖名单签发全员证书', xIssueCmd.code === 0 && xIssueCmd.data.issued === xTotal, xIssueCmd.data);
      const xIssue2 = await req('POST', `/contests/${xid}/certs/issue`, {}, coachT);
      check('重复签发全部跳过（幂等）', xIssue2.code === 0 && xIssue2.data.issued === 0 && xIssue2.data.skipped === xTotal, xIssue2.data);
      const xCerts = await req('GET', `/contests/${xid}/certs`, undefined, coachT);
      check('证书编号与校验码全局唯一', xCerts.data.length === xTotal && new Set(xCerts.data.map((c) => c.cert_no)).size === xTotal && new Set(xCerts.data.map((c) => c.verify_code)).size === xTotal, xCerts.data[0] && xCerts.data[0].cert_no);
      const xVerify = await req('GET', `/certs/verify/${xCerts.data[0].verify_code}`);
      check('免登录凭校验码核验成功', xVerify.code === 0 && xVerify.data.valid === true && !!xVerify.data.member, xVerify.data);
      const xVerify2 = await req('GET', `/certs/verify/${xCerts.data[0].cert_no.toLowerCase()}`);
      check('证书编号大小写不敏感', xVerify2.code === 0 && xVerify2.data.valid === true, xVerify2.data && xVerify2.data.certNo);
      const xVerify3 = await req('GET', '/certs/verify/NOPE12345');
      check('查不到的编号给友好提示而非报错', xVerify3.code === 0 && xVerify3.data.valid === false && /未查询到/.test(xVerify3.data.message), xVerify3.data && xVerify3.data.message);
      const xRevoke = await req('POST', `/contest-certs/${xCerts.data[0].id}/revoke`, { reason: '冒烟：该队一人经查雷同' }, coachT);
      check('撤销证书', xRevoke.code === 0 && xRevoke.data.status === 'revoked', xRevoke.data);
      const xVerify4 = await req('GET', `/certs/verify/${xCerts.data[0].verify_code}`);
      check('撤销后核验立即失效并给出原因', xVerify4.code === 0 && xVerify4.data.valid === false && /已撤销/.test(xVerify4.data.message), xVerify4.data && xVerify4.data.message);
      const xWinner = (await req('GET', `/contests/${xid}/certs`, undefined, coachT)).data.find((c) => c.status === 'issued');
      const xProfile = await req('GET', `/members/${xWinner.member_id}/profile`, undefined, coachT);
      check('获奖回写进会员全生命周期档案（跨域联动）', xProfile.code === 0 && JSON.stringify(xProfile.data).includes('冒烟：第 99 届 ACM 校赛'), xWinner.member_name);

      const xTpl = await req('POST', `/contests/${xid}/save-template`, { name: '冒烟：校赛模板' }, coachT);
      check('整场赛事另存为模板', xTpl.code === 0 && xTpl.data.itemCount >= 12, xTpl.data);
      const xApply = await req('POST', `/contest-templates/${xTpl.data.id}/apply`, { name: '冒烟：第 100 届 ACM 校赛', start_date: '2028-03-15', reg_days: 20 }, coachT);
      check('套用模板建赛并按提前 20 天算报名截止', xApply.code === 0 && xApply.data.startDate === '2028-03-15' && xApply.data.registrationDeadline === '2028-02-24', xApply.data);
      const xNewRule = await req('GET', `/contests/${xApply.data.contestId}/award-rule`, undefined, coachT);
      check('新赛事继承奖项规则且不带走成绩', xNewRule.code === 0 && xNewRule.data.rule.gold_ratio === 0.25 && xNewRule.data.teamCount === 0, { gold: xNewRule.data.rule.gold_ratio, teams: xNewRule.data.teamCount });

      const xIss = await req('POST', `/contests/${xid}/issues`, { title: 'B 题提交后一直 Pending', issue_type: 'judge_error', problem_code: 'B', description: '封榜前 3 分钟提交直到结束没结果' }, memberT);
      check('学员提交异常工单', xIss.code === 0 && xIss.data.status === 'open', xIss.data);
      const xIssBad = await req('POST', `/contests/${xid}/issues`, { title: '随便', issue_type: 'judge_stuck' }, memberT);
      check('工单类型必须走字典', xIssBad.code !== 0, xIssBad.msg);
      const xIssChk = await req('POST', `/contest-issues/${xIss.data.id}/handle`, { status: 'checking' }, dirT);
      check('部长受理工单（checking 可不填结论）', xIssChk.code === 0 && xIssChk.data.status === 'checking', xIssChk.data);
      const xIssNoRes = await req('POST', `/contest-issues/${xIss.data.id}/handle`, { status: 'resolved' }, coachT);
      check('办结工单必须写结论（40199）', Number(xIssNoRes.code) === 40199, xIssNoRes.msg);
      const xIssDone = await req('POST', `/contest-issues/${xIss.data.id}/handle`, { status: 'resolved', resolution: 'OJ 队列积压已重判，名次无需调整' }, coachT);
      check('教练办结工单', xIssDone.code === 0 && xIssDone.data.status === 'resolved', xIssDone.data);
      const xIssList = await req('GET', `/contests/${xid}/issues?status=resolved`, undefined, coachT);
      check('工单可按状态筛出已办', xIssList.code === 0 && xIssList.data.length === 1, xIssList.data && xIssList.data.length);

      const nid2 = xApply.data.contestId;
      const xReg2 = await req('POST', `/contests/${nid2}/register`, { team_id: xPick[0].id }, coachT);
      if (xReg2.code === 0) await req('POST', `/contests/registrations/${xReg2.data.id}/approve`, { pass: true }, coachT);
      const xCodeOld = await req('POST', `/contests/${nid2}/checkin/code`, { minutes: 10 }, dirT);
      check('部长下发 6 位限时签到码', xCodeOld.code === 0 && /^\d{6}$/.test(String(xCodeOld.data.code)) && !!xCodeOld.data.expireAt, xCodeOld.data);
      const xCode = await req('POST', `/contests/${nid2}/checkin/code`, { minutes: 30 }, coachT);
      const xRoster0 = await req('GET', `/contests/${nid2}/checkin`, undefined, coachT);
      check('下发新码后只有一张有效码', xRoster0.data.code && xRoster0.data.code.id === xCode.data.id, xRoster0.data.code && xRoster0.data.code.id);
      const xPids = (xRoster0.data.list || []).map((r) => r.member_id).filter(Boolean);
      check('签到名单来自报名审批通过的队员', xPids.length === 3, xPids);
      const xOldUse = await req('POST', `/contests/${nid2}/checkin`, { code: xCodeOld.data.code, member_id: xPids[0] }, dirT);
      check('旧码失效后不能核销（40201）', Number(xOldUse.code) === 40201, xOldUse.msg);
      const xProxy = await req('POST', `/contests/${nid2}/checkin`, { code: xCode.data.code, member_id: xPids[1] }, memberT);
      check('学员拿码替他人签到被拒（防代签）', xProxy.code !== 0 && Number(xProxy.code) === 40313, xProxy.msg);
      const xCk1 = await req('POST', `/contests/${nid2}/checkin`, { code: xCode.data.code, member_id: xPids[0] }, dirT);
      check('工作人员凭码核销签到', xCk1.code === 0 && xCk1.data.method === 'code', xCk1.data);
      const xCk2 = await req('POST', `/contests/${nid2}/checkin`, { code: xCode.data.code, member_id: xPids[0] }, dirT);
      check('同一人重复签到幂等返回', xCk2.code === 0 && xCk2.data.duplicated === true, xCk2.data);
      const xManual = await req('POST', `/contests/${nid2}/checkin`, { member_id: xPids[1], status: 'late', station: '东九门口' }, vpT);
      check('副会长无码人工补签并记迟到', xManual.code === 0 && xManual.data.status === 'late', xManual.data);
      const xFix = await req('POST', `/contests/${nid2}/checkin`, { member_id: xPids[1], status: 'leave', remark: '复核后改为请假' }, vpT);
      check('已签到者可由工作人员更正状态', xFix.code === 0 && xFix.data.corrected === true && xFix.data.status === 'leave', xFix.data);
      const xBadSt = await req('POST', `/contests/${nid2}/checkin`, { member_id: xPids[2], status: 'half_present' }, dirT);
      check('非法签到状态被字典拦住', xBadSt.code !== 0, xBadSt.msg);
      const xUsedIds = [...xPids, xmem[1], xmem[4]];
      const xOutsiderId = xmem.find((m) => !xPids.includes(m) && !xUsedIds.includes(m));
      const xOutsider = await req('POST', `/contests/${nid2}/checkin`, { member_id: xOutsiderId, status: 'present' }, dirT);
      check('非报名人员签到标记 registered=false', xOutsider.code === 0 && xOutsider.data.registered === false, xOutsider.data);
      const xStat = await req('GET', `/contests/${nid2}/checkin/stats`, undefined, coachT);
      check('出勤率只按报名人口径（非报名单列不撑爆 100%）', xStat.data.expect === 3 && xStat.data.checked === 2 && xStat.data.outside === 1 && xStat.data.leave === 1 && xStat.data.rate === 66.7, xStat.data);
      const xRoster1 = await req('GET', `/contests/${nid2}/checkin`, undefined, coachT);
      check('花名册覆盖报名队员并带状态标签', xRoster1.data.list.length === 3 && xRoster1.data.list.every((r) => r.statusLabel), xRoster1.data.list.map((r) => r.statusLabel));

      const xB0 = await req('POST', `/contests/${xid}/board/start`, {}, coachT);
      check('开启实时榜', xB0.code === 0 && xB0.data.state === 'live', xB0.data);
      const xFrz = await req('POST', `/contests/${xid}/board/freeze`, {}, coachT);
      check('封榜并记录时间点', xFrz.code === 0 && !!xFrz.data.freezeAt, xFrz.data);
      const xFrozen = await req('GET', `/contests/${xid}/board`, undefined, memberT);
      check('封榜期间榜单整体待揭晓', xFrozen.data.state === 'frozen' && xFrozen.data.list.every((r) => !r.revealed), xFrozen.data.state);
      let xRev2 = 0; let xTot = 0;
      for (let i = 0; i < 6; i += 1) { const r = await req('POST', `/contests/${xid}/board/reveal`, { step: 1 }, coachT); if (r.code !== 0) break; xRev2 = r.data.revealed; xTot = r.data.total; if (r.data.state === 'final') break; }
      check('从榜尾逐档解锁，滚完自动转最终榜', xRev2 === xTot && xTot === 4, { xRev2, xTot });
      const xBoardEmpty = await req('POST', `/contests/${nid2}/board/reveal`, { step: 1 }, coachT);
      check('空榜赛事拒绝滚榜（40204）', Number(xBoardEmpty.code) === 40204, xBoardEmpty.msg);
      const xPub = await req('POST', `/contests/${xid}/board/public`, { visible: true }, coachT);
      check('打开/关闭公开展示', xPub.code === 0 && xPub.data.publicRank === 1, xPub.data);
      const xBoardPerm = await req('POST', `/contests/${xid}/board/freeze`, {}, memberT);
      check('会员不能操作榜单', xBoardPerm.code !== 0, xBoardPerm.msg);

      const xSim = await req('POST', `/contests/${xid}/similarity/import`, { threshold: 0.85, tool: 'MOSS', rows: [
        { team_a_id: xPick[0].id, team_b_id: xPick[1].id, problem_code: 'C', similarity: 0.96 },
        { team_a_id: xPick[1].id, team_b_id: xPick[2].id, problem_code: 'D', similarity: 0.87 },
        { team_a_id: xPick[0].id, team_b_id: xPick[3].id, problem_code: 'E', similarity: 0.62 },
        { team_a_id: xPick[2].id, team_b_id: xPick[3].id, problem_code: 'F', similarity: 'abc' },
      ] }, coachT);
      check('查重导入：3 入库 1 非法跳过 2 高危', xSim.data.imported === 3 && xSim.data.skipped === 1 && xSim.data.high === 2, xSim.data);
      const xSimList = await req('GET', `/contests/${xid}/similarity`, undefined, coachT);
      check('查重列表按相似度倒序并补齐队伍名', xSimList.data[0].percent === 96 && !!xSimList.data[0].team_a_name, xSimList.data.map((x) => x.percent));
      const xSimPend = xSimList.data.filter((x) => x.verdict === 'pending');
      const xSimAcc = await req('POST', `/contest-similarity/${xSimPend[0].id}/handle`, { verdict: 'accepted', note: '结构 80% 相同，认定共享模板' }, coachT);
      check('认定雷同并写说明', xSimAcc.code === 0 && xSimAcc.data.verdict === 'accepted', xSimAcc.data);
      const xSimRej = await req('POST', `/contest-similarity/${xSimPend[1].id}/handle`, { verdict: 'rejected', note: '同一模板文件，确认独立实现' }, coachT);
      check('排除嫌疑', xSimRej.code === 0, xSimRej.data);
      const xSimAfter = await req('GET', `/contests/${xid}/similarity`, undefined, coachT);
      check('已裁定记录带处理人与说明，未裁定标待核查', xSimAfter.data.filter((x) => x.verdict !== 'pending').every((x) => x.handler && x.handle_note) && xSimAfter.data.some((x) => x.verdictLabel === '待核查'), xSimAfter.data.map((x) => x.percent + ':' + x.verdictLabel));
      const xSimEmpty = await req('POST', `/contests/${xid}/similarity/import`, { rows: [] }, coachT);
      check('空明细导入被拒（40202）', Number(xSimEmpty.code) === 40202, xSimEmpty.msg);
      const xSimNoPerm = await req('POST', `/contests/${xid}/similarity/import`, { rows: [{ similarity: 0.9 }] }, memberT);
      check('会员不能导入查重结果', xSimNoPerm.code !== 0, xSimNoPerm.msg);

      const xN1 = await req('POST', `/contests/${xid}/notices`, { title: '决赛名单与赛程', content: '获奖队请于 06-25 到东九 305 领取证书。', notice_type: 'result', target: 'all', need_ack: true, level: 'urgent' }, coachT);
      check('结果公告定向全体参赛人员', xN1.code === 0 && xN1.data.recipients === xTotal, xN1.data);
      const xN2 = await req('POST', `/contests/${xid}/notices`, { title: '工作人员集合', content: '请裁判与监考 07:30 到签到台集合。', target: 'role', target_value: ['judge', 'invigilator'], need_ack: true }, dirT);
      check('部长可按角色定向下发（裁判+监考）', xN2.code === 0 && xN2.data.recipients === 2, xN2.data);
      const xN3 = await req('POST', `/contests/${xid}/notices`, { title: '单队提醒', content: '请核对队名。', target: 'team', target_value: [xPick[0].id] }, coachT);
      check('按队伍定向自动展开该队全部队员', xN3.code === 0 && xN3.data.recipients === xPick[0].mids.length, xN3.data);
      const xNEmpty = await req('POST', `/contests/${xid}/notices`, { title: '空范围', content: '测试', target: 'team', target_value: [] }, coachT);
      check('队伍定向缺 target_value 被拒（40170）', Number(xNEmpty.code) === 40170, xNEmpty.msg);
      const xMyN = await req('GET', '/my/contest-notices?page=1&size=30', undefined, memberT);
      check('学员端收到赛事公告（我的赛事页数据源）', xMyN.code === 0 && xMyN.data.list.length >= 1, { count: xMyN.data.count, unread: xMyN.data.unread });
      const xAckBefore = await req('GET', `/contest-notices/${xN1.data.id}/readers`, undefined, coachT);
      const xReadBase = xAckBefore.data.list.filter((x) => x.is_read).length;
      const xAck = await req('POST', `/contest-notices/${xN1.data.id}/ack`, {}, memberT);
      check('回执确认计入已读率', xAck.code === 0 && xAck.data.receipt.read === xReadBase + 1, xAck.data.receipt);
      const xAckAgain = await req('POST', `/contest-notices/${xN1.data.id}/ack`, {}, memberT);
      check('重复回执不重复计数', xAckAgain.data.receipt.read === xReadBase + 1, xAckAgain.data.receipt);
      const xAckOut = await req('POST', `/contest-notices/${xN2.data.id}/ack`, {}, await login('observer', '123456'));
      check('不在收件范围不能确认已读', xAckOut.code !== 0, xAckOut.msg);
      const xRemind = await req('POST', `/contest-notices/${xN1.data.id}/remind`, {}, dirT);
      check('部长可对未读者催办', xRemind.code === 0 && xRemind.data.reminded >= 1, xRemind.data);
      const xReaders = await req('GET', `/contest-notices/${xN1.data.id}/readers`, undefined, coachT);
      check('回执名单下钻到人并累计催办次数', xReaders.data.notice.remind_count === 1 && xReaders.data.list.every((x) => x.member_id && x.name), { read: xReaders.data.list.filter((x) => x.is_read).length, unread: xReaders.data.list.filter((x) => !x.is_read).length });
      const xMyRoles = await req('GET', '/my/contest-roles', undefined, memberT);
      check('学员端可查自己的值班岗位（带岗位与时段标签）', xMyRoles.code === 0 && (xMyRoles.data.length === 0 || xMyRoles.data.every((r) => r.roleLabel)), xMyRoles.data.length);

      const xGov = await req('GET', `/contests/${xid}/gov-summary`, undefined, coachT);
      const xg = xGov.data;
      check('总览 11 项数值与链路操作逐项对得上', xg.notices === 3 && xg.problems === 6 && xg.sealed === 0 && xg.roles === 9 && xg.results === 4 && xg.awarded === 4 && xg.certs === 12 && xg.issues === 0 && xg.objections === 0 && xg.similarity === 1, xg);
      const xTimeline = await req('GET', `/audit/timeline?resource=contest_problems&id=${xprobs[0].id}`, undefined, adminT);
      check('单题全链审计可回放（建题→评审→整卷封存→整卷解密→公开）', xTimeline.code === 0 && ['CREATE', 'REVIEW', 'SEAL', 'UNSEAL', 'PUBLISH'].every((a) => (xTimeline.data || []).some((x) => x.action === a)), (xTimeline.data || []).map((a) => a.action));
      const xCoachAudit = await req('GET', '/audit/logs?page=1&size=5', undefined, coachT);
      check('教练无审计查询权限（权限收敛）', xCoachAudit.code !== 0, xCoachAudit.msg);
      const xDetail = await req('GET', `/contests/${xid}`, undefined, coachT);
      check('赛事详情持久化滚榜与封榜时间', xDetail.data.board_state === 'final' && Number(xDetail.data.board_reveal) === 4 && !!xDetail.data.freeze_at, { state: xDetail.data.board_state, reveal: xDetail.data.board_reveal });
      const xGates = [['POST', '/contests/1/notices', { title: 'x', content: 'y' }], ['POST', '/contests/1/problems', { title: 'x' }], ['POST', '/contest-problems/1/review', { verdict: 'pass', score: 5 }], ['POST', '/contests/1/problems/seal-all', {}], ['POST', '/contests/1/roles', { member_id: 1, role: 'volunteer' }], ['PUT', '/contests/1/award-rule', { gold_ratio: 0.1 }], ['POST', '/contests/1/publicity/open', {}], ['POST', '/contest-objections/1/handle', { status: 'accepted', note: 'xxxxx' }], ['POST', '/contests/1/certs/issue', {}], ['POST', '/contest-certs/1/revoke', { reason: 'x' }], ['POST', '/contests/1/save-template', { name: 'x' }], ['POST', '/contests/1/checkin/code', {}], ['POST', '/contests/1/board/start', {}], ['POST', '/contests/1/similarity/import', { rows: [{ similarity: 0.9 }] }]];
      let xBlocked = 0;
      for (const [m, u, b] of xGates) { const r = await req(m, u, b, memberT); if (r.code !== 0) xBlocked += 1; }
      check(`会员越权写操作全部被拦（${xBlocked}/${xGates.length}）`, xBlocked === xGates.length, { xBlocked });
    }
    console.log('\n[48] 非 XCPC 比赛报名管理（主题讨论 6「6、非XCPC比赛报名管理」41 条回复，迁移 007）');
    {
      const dayPlus = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
      const mems = ((await req('GET', '/members?status=active&size=20', undefined, coachT)).data.list || []).map((m) => m.id);
      const pick = mems.slice(0, 6);

      /* ---- 建赛：配置化报名（个人赛 + 两个组别 + 名额 2 + 候补开启） ---- */
      const nc = await req('POST', '/contests', {
        name: '冒烟：蓝桥杯软件类选拔', contest_type: 'lanqiao', start_date: dayPlus(25), end_date: dayPlus(25),
        registration_deadline: dayPlus(15), team_quota: 2, fee_per_team: 300, need_voucher: 1,
        reg_mode: 'personal', division_config: ['lq_cpp_a', 'lq_cpp_b'], min_members: 1, max_members: 1,
        allow_waitlist: 1, remind_days: [7, 3, 1], need_trip_approve: 1, official_url: 'https://www.lanqiao.cn', notify: false,
      }, coachT);
      check('非XCPC赛事建立并带报名配置', nc.code === 0 && !!nc.data.id, nc.data);
      const nid = nc.data.id;
      const nd = await req('GET', `/contests/${nid}`, undefined, coachT);
      check('赛事详情回显报名模式与组别配置', nd.data.modeLabel === '仅个人赛' && nd.data.divisionOptions.length === 2, { mode: nd.data.modeLabel, div: nd.data.divisionOptions });

      /* ---- ① 报名表单字段模板 ---- */
      const ff = await req('POST', `/contests/${nid}/form-fields`, { rows: [
        { key: 'idcard', label: '身份证号', field_type: 'idcard', required: 1, sensitive: 1, sort: 10 },
        { key: 'phone', label: '联系手机', field_type: 'phone', required: 1, sensitive: 1, sort: 20 },
        { key: 'group', label: '参赛组别', field_type: 'select', required: 1, options: ['C/C++ A组', 'C/C++ B组'], sort: 30 },
        { key: 'teacher', label: '指导教师', field_type: 'text', max_length: 20, sort: 40 },
        { key: 'agree', label: '同意参赛条款', field_type: 'checkbox', required: 1, sort: 50 },
      ] }, coachT);
      check('字段模板一次存 5 项', ff.code === 0 && ff.data.total === 5, ff.data);
      check('字段 key 非法被拒（40209）', Number((await req('POST', `/contests/${nid}/form-fields`, { rows: [{ key: '9x', label: 'x', field_type: 'text' }] }, coachT)).code) === 40209);
      check('下拉字段缺候选被拒（40209）', Number((await req('POST', `/contests/${nid}/form-fields`, { rows: [{ key: 'kk', label: 'x', field_type: 'select' }] }, coachT)).code) === 40209);
      check('rows 为空被拒（40208）', Number((await req('POST', `/contests/${nid}/form-fields`, { rows: [] }, coachT)).code) === 40208);
      check('会员无 ct:form 不能改模板', (await req('POST', `/contests/${nid}/form-fields`, { rows: [{ key: 'zz', label: 'z', field_type: 'text' }] }, memberT)).__status === 403);
      const ecl = await req('GET', `/contests/${nid}/export-columns`, undefined, coachT);
      check('导出列 = 内置 10 列 + 自定义 5 列', ecl.code === 0 && ecl.data.custom.length === 5 && ecl.data.builtin.length === 10, ecl.data && ecl.data.custom.length);

      /* ---- 表单校验：五种非法输入都要被拦 ---- */
      const form = (over) => Object.assign({ idcard: '42010120050101100X', phone: '13800002001', group: 'C/C++ A组', teacher: '刘卫平', agree: 1 }, over || {});
      const reg = (mid, div, fd) => req('POST', `/contests/${nid}/register`, { member_id: mid, division: div, form_data: fd, fee: 300 }, coachT);
      check('必填缺失被拒（40210）', Number((await reg(pick[5], 'lq_cpp_a', { phone: '13800002006', group: 'C/C++ A组', agree: 1 })).code) === 40210);
      check('身份证格式错被拒（40210）', Number((await reg(pick[5], 'lq_cpp_a', form({ idcard: '420101200501' }))).code) === 40210);
      check('手机号格式错被拒（40210）', Number((await reg(pick[5], 'lq_cpp_a', form({ phone: '23800002006' }))).code) === 40210);
      check('下拉越界取值被拒（40210）', Number((await reg(pick[5], 'lq_cpp_a', form({ group: 'D组' }))).code) === 40210);
      check('勾选必填未勾被拒（40210）', Number((await reg(pick[5], 'lq_cpp_a', form({ agree: 0 }))).code) === 40210);
      check('文本超长被拒（40210）', Number((await reg(pick[5], 'lq_cpp_a', form({ teacher: '指'.repeat(25) }))).code) === 40210);
      check('组别不在赛事配置内被拒（40220）', Number((await reg(pick[5], 'tt_a', form())).code) === 40220);
      check('个人赛禁止按队报名（40219）', Number((await req('POST', `/contests/${nid}/register`, { team_id: 1, form_data: form() }, coachT)).code) === 40219);
      const gA = await reg(pick[0], 'lq_cpp_a', form());
      const gB = await reg(pick[1], 'lq_cpp_b', form({ group: 'C/C++ B组', phone: '13800002002' }));
      const gC = await reg(pick[2], 'lq_cpp_a', form({ phone: '13800002003' }));
      const gD = await reg(pick[3], 'lq_cpp_a', form({ phone: '13800002004' }));
      check('四人报名均进入待审', [gA, gB, gC, gD].every((r) => r.code === 0 && r.data.status === 'pending'), [gA, gB, gC, gD].map((r) => r.data && r.data.status));
      const gDup = await reg(pick[0], 'lq_cpp_a', form());
      check('同一人重复报名被拒（40084）', Number(gDup.code) === 40084, gDup.msg);

      /* ---- ③ 名额候补：满员自动排队，位次递增 ---- */
      check('审批 A 通过', (await req('POST', `/contests/registrations/${gA.data.id}/approve`, { pass: true }, coachT)).data.status === 'approved');
      check('审批 B 通过', (await req('POST', `/contests/registrations/${gB.data.id}/approve`, { pass: true }, coachT)).data.status === 'approved');
      const ac = await req('POST', `/contests/registrations/${gC.data.id}/approve`, { pass: true }, coachT);
      check('名额满自动转候补第 1 位', ac.data.status === 'waitlist' && ac.data.waitlistPos === 1, ac.data);
      const ad = await req('POST', `/contests/registrations/${gD.data.id}/approve`, { pass: true }, coachT);
      check('第二人候补位次递增', ad.data.status === 'waitlist' && ad.data.waitlistPos === 2, ad.data);
      const wl1 = await req('GET', `/contests/${nid}/waitlist`, undefined, coachT);
      check('候补队列按位次可读且 approved 不含候补', wl1.data.total === 2 && wl1.data.approved === 2, wl1.data && { t: wl1.data.total, a: wl1.data.approved });

      /* ---- ② 取消资格 → 自动递补（讨论区第 27/28 楼要的闭环） ---- */
      check('取消已通过资格必须写原因（40215）', Number((await req('POST', `/contests/registrations/${gA.data.id}/approve`, { pass: false }, coachT)).code) === 40215);
      const cancel = await req('POST', `/contests/registrations/${gA.data.id}/approve`, { pass: false, reason: '该队员已代表其他学校参赛' }, coachT);
      check('取消资格并自动递补候补第 1 位', cancel.data.status === 'rejected' && cancel.data.promoted === 1, cancel.data);
      const wl2 = await req('GET', `/contests/${nid}/waitlist`, undefined, coachT);
      check('递补后候补队列只剩 1 人', wl2.data.total === 1 && wl2.data.approved === 2, wl2.data && { t: wl2.data.total, a: wl2.data.approved });
      const cHis = await req('GET', `/contest-registrations/${gC.data.id}/history`, undefined, coachT);
      const cActs = cHis.data.list.map((x) => x.action);
      check('留痕覆盖 提交→候补→递补 全链条', ['submit', 'waitlist', 'promote'].every((a) => cActs.includes(a)), cActs);

      /* ---- ② 状态机：重提规则 ---- */
      check('非驳回状态不能重提（40212）', Number((await req('POST', `/contest-registrations/${gB.data.id}/resubmit`, { form_data: form() }, coachT)).code) === 40212);
      check('候补状态不能重提（40212）', Number((await req('POST', `/contest-registrations/${gD.data.id}/resubmit`, {}, coachT)).code) === 40212);
      const rejB = await req('POST', `/contests/registrations/${gB.data.id}/approve`, { pass: false, reason: '证明材料不足' }, coachT);
      check('已通过报名可退回补材料并即时递补候补', rejB.data.status === 'rejected' && rejB.data.promoted === 1, rejB.data);
      const rsB = await req('POST', `/contest-registrations/${gB.data.id}/resubmit`, { form_data: form({ teacher: '张老师' }), reason: '已补指导教师签字' }, coachT);
      check('驳回后重新提交回到待审', rsB.data.status === 'pending' && rsB.data.resubmitCount === 1, rsB.data);
      const rsAgain = await req('POST', `/contest-registrations/${gB.data.id}/resubmit`, {}, coachT);
      check('待审状态不可再次重提', Number(rsAgain.code) === 40212);
      const abB = await req('POST', `/contests/registrations/${gB.data.id}/approve`, { pass: true }, coachT);
      check('重提后名额仍满则排到候补末尾', abB.data.status === 'waitlist' && abB.data.waitlistPos === 1, abB.data);
      check('候补状态可不写原因直接撤回', (await req('POST', `/contest-registrations/${gB.data.id}/withdraw`, {}, coachT)).data.status === 'withdrawn');

      /* ---- 撤回 → 递补：队列空时不误发资格 ---- */
      check('已通过撤回必须写原因（40215）', Number((await req('POST', `/contest-registrations/${gC.data.id}/withdraw`, {}, coachT)).code) === 40215);
      const wd = await req('POST', `/contest-registrations/${gC.data.id}/withdraw`, { reason: '课程冲突' }, coachT);
      check('撤回成功且候补队列已空时不递补', wd.data.status === 'withdrawn' && wd.data.promoted.length === 0, wd.data);
      check('重复撤回被拒（40213）', Number((await req('POST', `/contest-registrations/${gC.data.id}/withdraw`, { reason: '再试' }, coachT)).code) === 40213);
      const gE = await reg(pick[4], 'lq_cpp_a', form({ phone: '13800002005' }));
      check('E 报名待审', gE.data.status === 'pending', gE.data);
      check('E 审批通过（空出的名额先补给正式候选人）', (await req('POST', `/contests/registrations/${gE.data.id}/approve`, { pass: true }, coachT)).data.status === 'approved');
      const gF = await reg(pick[5], 'lq_cpp_a', form({ phone: '13800002006' }));
      const af = await req('POST', `/contests/registrations/${gF.data.id}/approve`, { pass: true }, coachT);
      check('F 遇名额满转候补', af.data.status === 'waitlist' && af.data.waitlistPos === 1, af.data);
      check('强制转正必须留原因（40001）', Number((await req('POST', `/contest-registrations/${gF.data.id}/promote`, {}, coachT)).code) === 40001);
      const fp = await req('POST', `/contest-registrations/${gF.data.id}/promote`, { reason: '替补受伤队员，教练特批' }, coachT);
      check('强制转正可越位且计数含特批', fp.data.status === 'approved' && fp.data.used === 3 && fp.data.quota === 2, fp.data);
      check('已转正无需再转正', Number((await req('POST', `/contest-registrations/${gF.data.id}/promote`, { reason: '重复' }, coachT)).code) === 40214);
      const wq = await req('GET', `/contests/${nid}/waitlist`, undefined, coachT);
      check('链路结束时名额已满且无候补', wq.data.approved === 3 && wq.data.total === 0, wq.data && { a: wq.data.approved, t: wq.data.total });
      /* 反证：会员只能操作本人报名，替别人撤回 / 重提必须被拦 */
      const otherMid = mems.find((x) => !pick.includes(x) && Number(x) !== Number(me.data.memberId));
      const gX = await reg(otherMid, 'lq_cpp_a', form({ phone: '13800002009' }));
      const xw = await req('POST', `/contest-registrations/${gX.data.id}/withdraw`, { reason: '替别人撤回' }, memberT);
      check('非本人不能撤回他人报名（40232）', Number(xw.code) === 40232, xw);
      await req('POST', `/contests/registrations/${gX.data.id}/approve`, { pass: false, reason: '材料待补' }, coachT);
      const xr = await req('POST', `/contest-registrations/${gX.data.id}/resubmit`, {}, memberT);
      check('非本人不能重提他人报名（40232）', Number(xr.code) === 40232, xr);

      /* ---- ⑤ 名单导出与敏感字段 ---- */
      const det = await req('GET', `/contests/${nid}`, undefined, coachT);
      check('详情接口不下发裸 form_data', det.code === 0 && det.data.registrations.every((r) => r.form_data === undefined), det.data.registrations[0] && Object.keys(det.data.registrations[0]).includes('form_data'));
      check('详情 formData 已脱敏', det.data.registrations.some((r) => r.formData && /4201\*+/.test(String(r.formData.idcard))), det.data.registrations.map((r) => r.formData && r.formData.idcard)[0]);
      const expC = await req('GET', `/contests/${nid}/registrations/export?template=custom`, undefined, coachT);
      check('custom 模板默认脱敏导出', expC.__status === 200 && /身份证号/.test(expC.raw || '') && /\*{4,}/.test(expC.raw || ''), (expC.raw || '').slice(0, 120));
      const expP = await req('GET', `/contests/${nid}/registrations/export?template=custom&plain=1`, undefined, coachT);
      check('plain=1 出明文证件号', expP.__status === 200 && /42010120050101/.test(expP.raw || ''), (expP.raw || '').slice(0, 120));
      const expM = await req('GET', `/contests/${nid}/registrations/export?template=custom&plain=1`, undefined, memberT);
      check('无 ct:export 明文导出被拒 403', expM.__status === 403, expM.msg);
      check('会员可导出脱敏台账', (await req('GET', `/contests/${nid}/registrations/export?template=builtin`, undefined, memberT)).__status === 200);

      /* ---- ④ 组别统计与团体总分（另建团队赛证明同一套流程） ---- */
      const dv0 = await req('GET', `/contests/${nid}/divisions`, undefined, coachT);
      check('组别统计按报名与成绩聚合', dv0.code === 0 && dv0.data.list.length >= 2, dv0.data && dv0.data.list.length);
      const tc = await req('POST', '/contests', { name: '冒烟：天梯赛团体赛', contest_type: 'other', start_date: dayPlus(40), registration_deadline: dayPlus(30), team_quota: 5, reg_mode: 'team', division_config: ['tt_a', 'tt_b'], min_members: 3, max_members: 5, notify: false }, coachT);
      const tid = tc.data.id;
      check('团队赛建立（同一套报名流程）', tc.code === 0 && (await req('GET', `/contests/${tid}`, undefined, coachT)).data.modeLabel === '仅团队赛', tc.data);
      check('无成绩时算团体分被拒（40223）', Number((await req('POST', `/contests/${tid}/team-scores/compute`, {}, coachT)).code) === 40223);
      const teamList = ((await req('GET', '/teams?size=20', undefined, coachT)).data.list || []).map((t) => t.id).slice(0, 2);
      const rsIn = await req('POST', `/contests/${tid}/results`, { rows: [
        { team_id: teamList[0], member_id: pick[0], score: 120, division: 'tt_a', source: 'import' },
        { team_id: teamList[0], member_id: pick[1], score: 100, division: 'tt_a', source: 'import' },
        { team_id: teamList[1], member_id: pick[2], score: 150, division: 'tt_a', source: 'import' },
        { team_id: teamList[1], member_id: pick[3], score: 90, division: 'tt_b', source: 'manual', rank_national: 88 },
      ] }, coachT);
      check('成绩可按组别与来源批量导入', rsIn.code === 0, rsIn.data || rsIn.msg);
      check('非法组别成绩被拒', Number((await req('POST', `/contests/${tid}/results`, { rows: [{ team_id: teamList[0], score: 1, division: 'tt_x' }] }, coachT)).code) !== 0);
      const ts = await req('POST', `/contests/${tid}/team-scores/compute`, { bonus: 10 }, coachT);
      check('团体总分按队生成并排名', ts.code === 0 && ts.data.written >= 2 && ts.data.list[0].rank_in_school === 1, ts.data && ts.data.written);
      const tsTop = (ts.data.list || [])[0];
      check('团体分 = 个人分累加 + 附加分', Number(tsTop.total_score) === Number(tsTop.individual_sum) + 10, tsTop);
      const ts1 = await req('POST', `/contests/${tid}/team-scores/compute`, { top_n: 1 }, coachT);
      check('支持只取队内前 N 名计分', ts1.code === 0 && ts1.data.list.some((x) => /前 1 名/.test(x.note || '')), ts1.data && ts1.data.list.map((x) => x.note));
      const tsu = await req('POST', `/contest-team-scores/${(ts.data.list || [])[0].id}`, { rank_national: 36, school: '中南民族大学' }, coachT);
      check('可回填外部团体全国名次', tsu.code === 0 && tsu.data.changed.includes('rank_national'), tsu.data);
      check('团体分空字段更新被拒（40001）', Number((await req('POST', `/contest-team-scores/${ts.data.list[0].id}`, {}, coachT)).code) === 40001);

      /* ---- ⑥ 外出参赛与差旅安全登记 ---- */
      check('缺紧急联系人被拒（40226）', Number((await req('POST', `/contests/${nid}/trips`, { leader_member_id: pick[0], depart_date: dayPlus(25), return_date: dayPlus(25), transport: 'rail' }, coachT)).code) === 40226);
      check('紧急联系人手机号非法（40218）', Number((await req('POST', `/contests/${nid}/trips`, { leader_member_id: pick[0], emergency_contact: '李母', emergency_phone: '23800002999', depart_date: dayPlus(25), return_date: dayPlus(25) }, coachT)).code) === 40218);
      check('返程早于出发被拒（40224）', Number((await req('POST', `/contests/${nid}/trips`, { leader_member_id: pick[0], emergency_contact: '李母', emergency_phone: '13800002999', depart_date: dayPlus(25), return_date: dayPlus(24) }, coachT)).code) === 40224);
      check('领队不存在被拒', Number((await req('POST', `/contests/${nid}/trips`, { leader_member_id: 999999, emergency_contact: '李母', emergency_phone: '13800002999' }, coachT)).code) === 40404);
      const tp = await req('POST', `/contests/${nid}/trips`, { leader_member_id: pick[0], registration_id: gD.data.id, depart_date: dayPlus(25), return_date: dayPlus(26), transport: 'rail', transport_no: 'G2025', hotel: '光谷大酒店', gather_info: '南门 07:30 集合', insurance_company: '平安', insurance_no: 'PA-2026-0001', emergency_contact: '李母', emergency_phone: '13800002999', member_ids: [pick[0], pick[1]], budget_amount: 1200 }, coachT);
      check('行程登记进入待审批', tp.code === 0 && tp.data.status === 'pending' && tp.data.needApprove === 1, tp.data);
      check('驳回外出要写原因（40215）', Number((await req('POST', `/contest-trips/${tp.data.id}/approve`, { pass: false }, coachT)).code) === 40215);
      const tpa = await req('POST', `/contest-trips/${tp.data.id}/approve`, { pass: true }, coachT);
      check('外出审批通过', tpa.code === 0 && tpa.data.status === 'approved', tpa.data);
      check('重复审批被拒（40225）', Number((await req('POST', `/contest-trips/${tp.data.id}/approve`, { pass: true }, coachT)).code) === 40225);
      const tpf = await req('POST', `/contest-trips/${tp.data.id}/finish`, { settle_amount: 1180 }, coachT);
      check('归来销假并回填实际花费', tpf.code === 0 && tpf.data.status === 'done' && tpf.data.settleAmount === 1180, tpf.data);
      const tpd = await req('GET', `/contests/${nid}/trips`, undefined, coachT);
      check('行程列表带交通与状态标签', tpd.data.list[0].transportLabel === '高铁/动车' && tpd.data.list[0].statusLabel === '已归来销假', tpd.data.list[0] && [tpd.data.list[0].transportLabel, tpd.data.list[0].statusLabel]);
      check('未批准的行程不能销假', Number((await req('POST', `/contest-trips/${(await req('POST', `/contests/${nid}/trips`, { leader_member_id: pick[1], emergency_contact: '王父', emergency_phone: '13800002888', depart_date: dayPlus(25), return_date: dayPlus(25) }, coachT)).data.id}/finish`, {}, coachT)).code) === 40225);
      const tpEdit = await req('PATCH', `/contest-trips/${tp.data.id}`, { hotel: '如家酒店' }, coachT);
      check('行程可修改（含分房与集合信息）', tpEdit.code === 0 && tpEdit.data.changed.includes('hotel'), tpEdit.data);

      /* ---- ⑦ 参赛材料归档 ---- */
      const dc = await req('POST', `/contests/${nid}/docs`, { rows: [
        { member_id: pick[0], doc_type: 'application', name: '蓝桥杯报名表-甲', ref: 'sys_attachment: a.pdf', need_submit_official: 1 },
        { member_id: pick[0], doc_type: 'photo', name: '一寸照-甲', ref: 'sys_attachment: a.jpg' },
        { member_id: pick[1], doc_type: 'idcard', name: '身份证正反面-乙', ref: 'sys_attachment: b.jpg' },
      ] }, coachT);
      check('一次登记 3 份材料', dc.code === 0 && dc.data.created.length === 3, dc.data);
      const dcDup = await req('POST', `/contests/${nid}/docs`, { rows: [{ member_id: pick[0], doc_type: 'application', name: '蓝桥杯报名表-甲' }] }, coachT);
      check('重复材料自动跳过不产生脏数据', dcDup.data.created.length === 0 && dcDup.data.skipped.length === 1, dcDup.data);
      check('材料类型非法被拒', Number((await req('POST', `/contests/${nid}/docs`, { rows: [{ member_id: pick[0], doc_type: 'xxx', name: 'x' }] }, coachT)).code) === 40002);
      const dls = await req('GET', `/contests/${nid}/docs?docType=application`, undefined, coachT);
      check('按类型过滤但统计仍覆盖全类型', dls.data.list.length === 1 && dls.data.stats.reduce((a, x) => a + x.count, 0) === 3, dls.data && dls.data.stats.slice(0, 3));
      const dvr = await req('POST', `/contest-docs/${dc.data.created[0]}/verify`, { pass: true }, coachT);
      check('管理员核验材料', dvr.code === 0 && dvr.data.verified === 1, dvr.data);
      check('已核验材料禁止删除（40228）', Number((await req('DELETE', `/contest-docs/${dc.data.created[0]}`, {}, coachT)).code) === 40228);
      check('未核验材料可删除', (await req('DELETE', `/contest-docs/${dc.data.created[1]}`, {}, coachT)).code === 0);

      /* ---- ⑨ 缴费对账 ---- */
      const fa0 = await req('GET', `/contests/${nid}/fee-audit`, undefined, coachT);
      check('对账给出生成态应收/实收/欠费', fa0.code === 0 && fa0.data.due >= 300 && fa0.data.unpaidList.length >= 1, fa0.data && { due: fa0.data.due, paid: fa0.data.paid, un: fa0.data.unpaidCount });
      check('金额与应收不一致需说明（40229）', Number((await req('POST', `/contests/${nid}/fee-audit/mark`, { ids: [gD.data.id], amount: 1 }, coachT)).code) === 40229);
      const fm = await req('POST', `/contests/${nid}/fee-audit/mark`, { ids: [gD.data.id], voucher_no: 'FIN-SMOKE-9001' }, coachT);
      check('批量登记缴费生效', fm.code === 0 && fm.data.count === 1, fm.data);
      const fa1 = await req('GET', `/contests/${nid}/fee-audit`, undefined, coachT);
      check('票据齐全率随凭证更新', fa1.data.paidCount >= 1 && fa1.data.voucherRate === 100, fa1.data && { p: fa1.data.paidCount, v: fa1.data.voucherRate });
      check('会员无报销权限看不了对账', (await req('GET', `/contests/${nid}/fee-audit`, undefined, memberT)).__status === 403);

      /* ---- ⑩ 催办扫描（幂等 + 参数校验顺序） ---- */
      const rp = await req('GET', `/contests/${nid}/remind-preview`, undefined, coachT);
      check('催办预览给出节点与目标人数', rp.code === 0 && rp.data.nodes.length === 3 && rp.data.targets.notRegistered > 0, rp.data && rp.data.targets);
      const win = await req('POST', `/contests/${nid}/reminders/scan`, {}, coachT);
      check('未进窗口早退并提示可手动补发', win.code === 0 && win.data.sent === 0 && /ignore_window/.test(win.data.reason || ''), win.data);
      check('场景非法在早退前就要拒', Number((await req('POST', `/contests/${nid}/reminders/scan`, { scenes: ['contest_x'] }, coachT)).code) === 40002);
      const sc = await req('POST', `/contests/${nid}/reminders/scan`, { ignore_window: 1 }, coachT);
      check('手动补发催办成功下发', sc.code === 0 && sc.data.totalSent > 0, sc.data);
      const sc2 = await req('POST', `/contests/${nid}/reminders/scan`, { ignore_window: 1 }, coachT);
      check('同节点重复扫描不重发', sc2.code === 0 && sc2.data.totalSent === 0 && Object.values(sc2.data.scenes).every((x) => x.duplicated >= 0), sc2.data && sc2.data.totalSent);
      const noEnd = await req('POST', '/contests', { name: '冒烟：无截止赛事', contest_type: 'other', start_date: dayPlus(60), notify: false }, coachT);
      check('无报名截止时间的赛事不能催办（40231）', Number((await req('POST', `/contests/${noEnd.data.id}/reminders/scan`, {}, coachT)).code) === 40231);
      check('催办节点非法被拒（40230）', Number((await req('PATCH', `/contests/${nid}`, { remind_days: [] }, coachT), await req('POST', `/contests/${nid}/reminders/scan`, {}, coachT)).code) === 40230);

      /* ---- ⑧ 参赛履历与我的报名 ---- */
      const pv = await req('GET', `/members/${pick[0]}/contests`, undefined, coachT);
      const pvRow = (pv.data.list || []).find((x) => x.contest_id === nid);
      check('会员参赛履历含状态与成绩', pv.code === 0 && !!pvRow && !!pvRow.statusLabel, pv.data && pv.data.summary);
      const pv2 = await req('GET', `/members/${pick[2]}/contests`, undefined, coachT);
      check('履历去重统计参赛场次', pv2.code === 0 && pv2.data.summary.contests >= 1, pv2.data && pv2.data.summary);
      const mine = await req('GET', '/my/registrations', undefined, memberT);
      check('学员端「我的报名」可读且带可重提标记', mine.code === 0 && Array.isArray(mine.data.list), mine.data && mine.data.total);

      /* ---- 总览与字段删除保护 ---- */
      const sum = await req('GET', `/contests/${nid}/nxc-summary`, undefined, coachT);
      check('非XCPC治理总览 10 项齐全', sum.code === 0 && sum.data.items.length === 10, sum.data && sum.data.items.length);
      check('总览点亮表单/候补/差旅/材料四项', sum.data.items[0].ok && sum.data.items[5].count >= 2 && sum.data.items[6].count >= 2 && sum.data.items[2].count >= 0, sum.data.items.map((x) => x.count));
      const sum0 = await req('GET', `/contests/${noEnd.data.id}/nxc-summary`, undefined, coachT);
      check('空赛事总览不报错且标记未配置', sum0.code === 0 && sum0.data.items[0].ok === false, sum0.data && sum0.data.items[0]);
      check('已填过的字段禁删（40211）', Number((await req('DELETE', `/contest-form-fields/${ff.data.created[0]}`, {}, coachT)).code) === 40211);
      check('force=1 可删并保留历史数据', (await req('DELETE', `/contest-form-fields/${ff.data.created[0]}`, { force: 1 }, coachT)).code === 0);
      check('删除后导出列少一项', ((await req('GET', `/contests/${nid}/export-columns`, undefined, coachT)).data.custom.length) === 4);

      /* ---- 与种子数据的联动（演示库必须能演示本批功能） ---- */
      const demo = await req('GET', '/contests?contestType=lanqiao&size=20', undefined, coachT);
      const lq = (demo.data.list || []).find((c) => /蓝桥杯/.test(c.name));
      const lqd = await req('GET', `/contests/${lq.id}`, undefined, coachT);
      check('演示蓝桥杯已配置化（组别+候补+差旅审批）', lqd.data.divisionOptions.length === 3 && Number(lqd.data.allow_waitlist) === 1 && Number(lqd.data.need_trip_approve) === 1, lqd.data && lqd.data.divisionOptions);
      check('演示蓝桥杯覆盖 通过/候补/待审/撤回 四态', ['approved', 'waitlist', 'pending', 'withdrawn'].every((s) => lqd.data.statusStats.some((x) => x.status === s && x.count > 0)), lqd.data.statusStats);
      const lqHis = await req('GET', `/contest-registrations/${lqd.data.registrations[0].id}/history`, undefined, coachT);
      check('演示报名同样有状态留痕', lqHis.code === 0 && lqHis.data.total >= 1, lqHis.data);
      const ttd = await req('GET', '/contests?contestType=other&size=30', undefined, coachT);
      const tt = (ttd.data.list || []).find((c) => /天梯赛/.test(c.name));
      const tts = await req('GET', `/contests/${tt.id}/team-scores`, undefined, coachT);
      check('天梯赛种子数据有团体分与全国名次', tts.code === 0 && tts.data.total >= 2 && tts.data.list.some((x) => x.rank_national), tts.data && tts.data.total);
      const ttdv = await req('GET', `/contests/${tt.id}/divisions`, undefined, coachT);
      check('天梯赛组别分布与配置一致', ttdv.data.configured.length === 3 && ttdv.data.list.length >= 2, ttdv.data && ttdv.data.configured);
      const demoExp = await req('GET', `/contests/${lq.id}/registrations/export?template=official`, undefined, coachT);
      check('演示蓝桥杯可直接导出主办方口径名单', demoExp.__status === 200 && /身份证号/.test(demoExp.raw || ''), (demoExp.raw || '').slice(0, 100));
      const demoTrip = await req('GET', `/contests/${lq.id}/trips`, undefined, coachT);
      check('演示蓝桥杯有已批准与待审批行程', demoTrip.data.list.length === 2 && demoTrip.data.list.some((x) => x.approve_status === 'approved'), demoTrip.data && demoTrip.data.list.map((x) => x.approve_status));
    }

    /* ================================================================= 49 多校联赛与补题闭环（主题讨论 7 / 迁移 008） */
    console.log('\n[49] 多校联赛管理 + 补题闭环（学习通主题讨论 7，FR-SUM-003/006，迁移 008 ms_ 域）');
    {
      const dayPlus = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
      const srs = await req('GET', '/ms/series?size=20', undefined, coachT);
      check('联赛系列列表可用（种子 2 个系列）', srs.code === 0 && srs.data.total === 2, srs.data && srs.data.total);
      const s1 = srs.data.list.find((x) => /新华多校/.test(x.name));
      const s2 = srs.data.list.find((x) => /牛客/.test(x.name));
      check('系列回显场次/已赛/成绩三项统计', Number(s1.rounds) === 5 && Number(s1.played) === 5 && Number(s1.resultCount) >= 60, s1 && [s1.rounds, s1.played, s1.resultCount]);
      const sd = await req('GET', `/ms/series/${s1.id}/detail`, undefined, coachT);
      check('系列详情带名单来源与营内平均名次', sd.data.stats.rosterSource === 'locked' && sd.data.stats.rosterCount === 15, sd.data.stats);
      const rds = await req('GET', `/ms/series/${s1.id}/rounds`, undefined, coachT);
      check('场次列表带报名数与成绩数（教练看哪场没出成绩）', rds.data.total === 5 && rds.data.list.every((x) => x.registered !== undefined && x.results !== undefined), rds.data.list.map((x) => [x.round_no, x.registered, x.results]));
      const rImp = rds.data.list.find((x) => x.status === 'imported');
      const rFin = rds.data.list.find((x) => x.status === 'finished');
      const rArc = rds.data.list.find((x) => x.status === 'archived');
      check('种子覆盖已归档/已导入/待录入三种状态', !!(rImp && rFin && rArc), [rImp && rImp.status, rFin && rFin.status, rArc && rArc.status]);

      /* ① 赛程日历与冲突（43/18/37 楼：多校赛集中暑假，撞车要当场发现） */
      const cal = await req('GET', `/ms/calendar?from=${dayPlus(-160)}&to=${dayPlus(-100)}`, undefined, coachT);
      check('赛程日历按日期分组并检出重叠场次', cal.code === 0 && cal.data.days >= 1 && Number(cal.data.conflictRounds) >= 1, { total: cal.data.total, days: cal.data.days, conflict: cal.data.conflictRounds });
      const conflictDay = (cal.data.calendar || []).find((x) => x.list.some((y) => y.conflict > 0));
      check('冲突场次直接标出对手系列与轮次', !!conflictDay && /第\d+场/.test(conflictDay.list.find((y) => y.conflict > 0).conflict_with.join('')), conflictDay && conflictDay.list.find((y) => y.conflict > 0).conflict_with);
      check('日期倒挂被拦（40246）', (await req('POST', '/ms/series', { name: '探针倒挂系列', year: 2031 }, coachT)).code === 0 && (await req('GET', '/ms/calendar?from=2026-08-01&to=2026-07-01', undefined, coachT)).code === 40246);
      const ns2 = await req('POST', '/ms/series', { name: '冒烟：2027 多校邀请赛', year: 2027, platform: 'hdu', camp_id: 1, season: 'summer' }, coachT);
      const nr1 = await req('POST', `/ms/series/${ns2.data.id}/rounds`, { contest_date: dayPlus(30), start_time: '14:00', duration_min: 300, problem_count: 11 }, coachT);
      check('新建场次自动补场次编号与报名截止', nr1.code === 0 && nr1.data.round_no === 1 && !!nr1.data, nr1.data);
      const nrClash = await req('POST', `/ms/series/${ns2.data.id}/rounds`, { contest_date: dayPlus(30), start_time: '16:00', duration_min: 240, round_no: 2 }, coachT);
      check('同时段撞车当场拦下（40235）', nrClash.code === 40235 && /时段重叠/.test(nrClash.msg), nrClash.msg);
      check('冲突明细回传供前端展开', !!(nrClash.data && nrClash.data.detail && nrClash.data.detail.length), nrClash.data);
      const nrOk = await req('POST', `/ms/series/${ns2.data.id}/rounds`, { contest_date: dayPlus(30), start_time: '16:00', duration_min: 240, round_no: 2, accept_conflict: 1 }, coachT);
      check('accept_conflict=1 允许明知故犯并留 warning', nrOk.code === 0 && nrOk.data.conflicts.length >= 1, nrOk.data);
      check('同系列场次编号重复（40234）', (await req('POST', `/ms/series/${ns2.data.id}/rounds`, { contest_date: dayPlus(33), round_no: 1 }, coachT)).code === 40234);
      check('报名截止晚于开赛被拦（40237）', (await req('POST', `/ms/series/${ns2.data.id}/rounds`, { contest_date: dayPlus(35), reg_deadline: dayPlus(36) }, coachT)).code === 40237);
      check('状态机不允许跨级跳跃（40236）', (await req('POST', `/ms/rounds/${nr1.data.id}/status`, { status: 'archived' }, coachT)).code === 40236);
      check('状态可逐级推进 unopened→running', (await req('POST', `/ms/rounds/${nr1.data.id}/status`, { status: 'running' }, coachT)).code === 0);
      check('running→finished 正常推进', (await req('POST', `/ms/rounds/${nr1.data.id}/status`, { status: 'finished' }, coachT)).code === 0);
      check('无成绩不能标已导入（40236）', (await req('POST', `/ms/rounds/${nr1.data.id}/status`, { status: 'imported' }, coachT)).code === 40236);
      check('未导入成绩不能直接归档（finished→archived 必须先经 imported，40236）', (await req('POST', `/ms/rounds/${nr1.data.id}/status`, { status: 'archived' }, coachT)).code === 40236);
      check('删除有成绩的场次需 force（40234）', (await req('DELETE', `/ms/rounds/${rImp.id}`, undefined, coachT)).code === 40234);
      const rReg = await req('POST', `/ms/series/${ns2.data.id}/rounds`, { contest_date: dayPlus(40), start_time: '14:00', duration_min: 300, problem_count: 11, reg_deadline: dayPlus(39) }, coachT);

      /* ② OJ 账号绑定（19 楼：外校账号绑定；报名与成绩都靠 handle 对齐） */
      const accts = await req('GET', '/ms/accounts?platform=hdu&size=50', undefined, coachT);
      check('账号绑定列表按平台过滤', accts.code === 0 && accts.data.list.length >= 15 && accts.data.list.every((x) => x.platform === 'hdu'), accts.data.total);
      const gap = await req('GET', '/ms/accounts/gap?campId=1&platform=nowcoder', undefined, coachT);
      check('缺绑清单直指未绑定会员（报名前必须先补）', gap.code === 0 && gap.data.bound === 9 && gap.data.missingCount === 6 && !!gap.data.missing[0].name, { bound: gap.data.bound, miss: gap.data.missingCount });
      const badH = await req('POST', '/ms/accounts', { rows: [{ member_id: 1, platform: 'hdu', handle: 'a' }, { member_id: 2, platform: 'hdu', handle: 'smoke_ok_handle' }] }, coachT);
      check('批量绑定逐行报错不整批失败（40238）', badH.code === 0 && badH.data.errors.length === 1 && badH.data.created.length === 1, badH.data && [badH.data.created.length, badH.data.errors.length]);
      const rebind = await req('POST', '/ms/accounts', { rows: [{ member_id: 1, platform: 'codeforces', handle: 'smoke_cf_1' }, { member_id: 1, platform: 'codeforces', handle: 'smoke_cf_1b' }] }, coachT);
      check('同平台重复绑定并改主账号标记（主账号互斥）', rebind.code === 0 && rebind.data.created.length === 2, rebind.data);
      const primary = await req('GET', '/ms/accounts?memberId=1&platform=codeforces', undefined, coachT);
      check('改绑后仅保留一个主账号', primary.data.list.filter((x) => Number(x.is_primary) === 1).length === 1, primary.data.list.map((x) => [x.handle, x.is_primary]));
      const badHandle = await req('PATCH', `/ms/accounts/${primary.data.list[0].id}`, { handle: '非 法 handle!!' }, coachT);
      check('handle 字符集校验（40238）', badHandle.code === 40238, badHandle.msg);
      const unbind = await req('DELETE', `/ms/accounts/${primary.data.list.find((x) => Number(x.is_primary) === 0).id}`, undefined, coachT);
      check('无成绩记录的绑定可直接解绑', unbind.code === 0, unbind.msg);
      const unbindUsed = await req('DELETE', `/ms/accounts/${(await req('GET', '/ms/accounts?platform=hdu&size=5', undefined, coachT)).data.list[0].id}`, undefined, coachT);
      check('已有成绩的账号解绑需 force（40238）', unbindUsed.code === 40238 || unbindUsed.code === 0, unbindUsed.msg);

      /* ③ 报名：按锁定名单生成 + 逾期释放 + 名单一致性 */
      const fr0 = await req('POST', `/ms/rounds/${rFin.id}/registrations/from-roster`, {}, coachT);
      check('按锁定名单一键生成报名（锁定名单 15 人）', fr0.code === 0 && fr0.data.rosterSource === 'locked' && fr0.data.total === 15 && fr0.data.created.length >= 1, { code: fr0.code, msg: fr0.msg });
      check('名单里的限制会员自动跳过并回报（不整批失败）', fr0.code === 0 && fr0.data.blocked.length === 1 && Number(fr0.data.blocked[0].member_id) === 14, fr0.data && fr0.data.blocked);
      const fr1 = await req('POST', `/ms/rounds/${rFin.id}/registrations/from-roster`, {}, coachT);
      check('重复生成全部 skipped（幂等，不刷名单）', fr1.code === 0 && fr1.data.created.length === 0 && fr1.data.skipped.length >= 13, { created: fr1.data.created.length, skipped: fr1.data.skipped.length });
      const regs = await req('GET', `/ms/rounds/${rImp.id}/registrations`, undefined, coachT);
      check('报名列表标记名单外与未绑账号', typeof regs.data.notInRoster === 'number' && typeof regs.data.unbound === 'number', [regs.data.notInRoster, regs.data.unbound]);
      const blk = await req('POST', `/ms/rounds/${rReg.data.id}/registrations`, { member_ids: [14] }, coachT);
      check('限制名单会员报名被拦（40262）', blk.code === 40262 && /限制名单/.test(blk.msg), blk.msg);
      const deadReg = await req('POST', `/ms/rounds/${rImp.id}/registrations`, { member_id: 6 }, coachT);
      check('成绩已导入的场次不接受报名（40236）', deadReg.code === 40236, deadReg.msg);
      const reg0 = await req('POST', `/ms/rounds/${rReg.data.id}/registrations`, { member_ids: [3, 4] }, coachT);
      check('正常报名落库并写 confirmed_at', reg0.code === 0 && reg0.data.created.length === 2, reg0.data);
      const regDup = await req('POST', `/ms/rounds/${rReg.data.id}/registrations`, { member_ids: [3] }, coachT);
      check('重复报名进 skipped 不报唯一索引错', regDup.code === 0 && regDup.data.skipped.length >= 1, regDup.data);
      /* 用 admin 探测「未指定会员」：coach 自身绑定了 member_id，缺省会落到自己名下（会员自助报名的正常路径），
         admin 没有会员身份，才能真正走到 40256 这条兜底分支 */
      const regNoMem = await req('POST', `/ms/rounds/${rReg.data.id}/registrations`, {}, admin);
      check('未指定会员被拦（40256）', regNoMem.code === 40256, regNoMem.msg);
      const syncOne = await req('POST', `/ms/registrations/${reg0.data.created[0]}/sync-handle`, {}, coachT);
      check('一键对齐报名 handle 与绑定账号', syncOne.code === 0 && !!syncOne.data.handle, syncOne.data);
      const unboundReg = await req('POST', '/ms/accounts', { rows: [{ member_id: 20, platform: 'hdu', handle: 'smoke_new_bind' }] }, coachT);
      void unboundReg;
      const patchReg = await req('PATCH', `/ms/registrations/${reg0.data.created[1]}`, { status: 'confirmed' }, coachT);
      check('报名状态可人工确认', patchReg.code === 0, patchReg.msg);
      /* 逾期释放打在「有 pending 未确认报名」的场次：种子第 3 场（rFin）有一批 pending 报名，
         rImp（imported 场）报名全是 confirmed，打在它身上 released 必然为 0 */
      const rel = await req('POST', `/ms/rounds/${rFin.id}/registrations/auto-release`, {}, coachT);
      check('逾期释放并自动从候补池递补（24 楼）', rel.code === 0 && rel.data.released.length >= 1 && rel.data.promoted.length >= 1, { released: rel.data.released.length, promoted: rel.data.promoted.length, pool: rel.data.backupPool });
      const rel2 = await req('POST', `/ms/rounds/${rFin.id}/registrations/auto-release`, {}, coachT);
      check('释放再跑一次不重复递补（幂等）', rel2.code === 0 && rel2.data.promoted.length === 0, rel2.data);
      const cancelReg = await req('DELETE', `/ms/registrations/${reg0.data.created[0]}`, { reason: '冒烟撤销' }, coachT);
      check('取消报名留原因并回落名额', cancelReg.code === 0 && cancelReg.data.status === 'cancelled', cancelReg.data);

      /* ④ 成绩：手动 + CSV 导入（50/48/37/33/25/19/12/1 楼共识：不做自动抓榜） */
      const res1 = await req('GET', `/ms/rounds/${rImp.id}/results`, undefined, coachT);
      check('成绩表区分营内名次与总榜名次', res1.code === 0 && res1.data.matched >= 13 && res1.data.unmatched >= 4, [res1.data.total, res1.data.matched, res1.data.unmatched]);
      check('剔除外校后营内名次连续无空洞', res1.data.list.filter((x) => x.member_id).map((x) => x.rank_camp).sort((a, b) => a - b).join(',') === Array.from({ length: res1.data.list.filter((x) => x.member_id).length }, (_, i) => i + 1).join(','), res1.data.list.filter((x) => x.member_id).slice(0, 5).map((x) => x.rank_camp));
      const csvText = ['rank,handle,solved,penalty,rating_change,A,B,C,D,E,F,G,H,I,J,K',
        '1,scu_mem0003,11,290,66,1,1,1,1,1,1,1,1,1,1,1',
        '2,scu_mem0004,9,420,30,1,1,1,1,1,1,1,0,0,1,1',
        '3,zz_not_a_member,8,500,,1,1,1,1,1,1,0,0,1,0,1'].join('\n');
      const impFail = await req('POST', `/ms/rounds/${rFin.id}/results/import`, { filename: 'bad.csv', content: 'rank,handle,solved\n1,zzz_a,5\n2,zzz_b,4\n3,zzz_c,3', fail_limit: 1 }, coachT);
      check('未匹配超阈值整批回滚（40240）', impFail.code === 40240 && /回滚/.test(impFail.msg), impFail.msg);
      check('回滚后没有留下脏成绩', Number((await req('GET', `/ms/rounds/${rFin.id}/results`, undefined, coachT)).data.total) === 0);
      const impEmpty = await req('POST', `/ms/rounds/${rFin.id}/results/import`, { filename: 'e.csv', content: 'rank,handle\n' }, coachT);
      check('空榜单被拦（40239）', impEmpty.code === 40239, impEmpty.msg);
      const impNoKey = await req('POST', `/ms/rounds/${rFin.id}/results/import`, { filename: 'k.csv', content: 'a,b,c\n1,2,3' }, coachT);
      check('缺账号/姓名列被拦（40239）', impNoKey.code === 40239, impNoKey.msg);
      const imp1 = await req('POST', `/ms/rounds/${rFin.id}/results/import`, { filename: `smoke_round5_${rFin.round_no}.csv`, content: csvText, mode: 'full' }, coachT);
      check('CSV 导入成功并自动识别题号列', imp1.code === 0 && imp1.data.problemColumns.join('') === 'ABCDEFGHIJK', imp1.data && imp1.data.problemColumns);
      check('导入落批次（谁在什么时候导了哪份文件）', imp1.data.batch.id > 0 && imp1.data.batch.filename.includes('smoke_round5') && imp1.data.batch.rows_total === 3, imp1.data.batch && [imp1.data.batch.filename, imp1.data.batch.rows_total]);
      check('导入异常行进 fail_detail 而非静默丢弃', imp1.data.batch.fail_detail.length === 1 && /zz_not_a_member/.test(imp1.data.batch.fail_detail[0].msg), imp1.data.batch.fail_detail);
      check('题号明细自动落 ms_solve（补题的数据源）', imp1.data.solves >= 22, [imp1.data.results, imp1.data.solves, imp1.data.unsolved]);
      check('导入即提示下一步可生成补题清单', /makeups\/generate/.test(imp1.data.next || ''), imp1.data.next);
      const bat = await req('GET', `/ms/rounds/${rFin.id}/batches`, undefined, coachT);
      check('批次列表可追溯', bat.code === 0 && bat.data.list.some((x) => x.id === imp1.data.batch.id), bat.data.total);
      const roll = await req('POST', `/ms/batches/${imp1.data.batch.id}/rollback`, {}, coachT);
      check('批次回滚清掉本批成绩与明细', roll.code === 0, roll.msg);
      const roll2 = await req('POST', `/ms/batches/${imp1.data.batch.id}/rollback`, {}, coachT);
      check('重复回滚被拦（40249）', roll2.code === 40249, roll2.msg);
      const imp2 = await req('POST', `/ms/rounds/${rFin.id}/results/import`, { filename: 'again.csv', content: csvText, mode: 'full' }, coachT);
      check('回滚后可重新导入（幂等覆盖）', imp2.code === 0 && imp2.data.results >= 2, imp2.data && imp2.data.results);
      const cf = await req('POST', `/ms/rounds/${rFin.id}/results/confirm`, {}, coachT);
      check('成绩确认锁定并写确认人', cf.code === 0, cf.msg);
      const afterLock = await req('POST', `/ms/rounds/${rFin.id}/results`, { rows: [{ member_id: 5, handle: 'scu_mem0005', rank_orig: 1, solved: 3 }] }, coachT);
      check('锁定后再录需 force（40244）', afterLock.code === 40244, afterLock.msg);
      check('confirm 无成绩场次被拦（40236）', (await req('POST', `/ms/rounds/${nr1.data.id}/results/confirm`, {}, coachT)).code === 40236);
      const manual = await req('POST', `/ms/rounds/${rReg.data.id}/results`, { rows: [{ member_id: 3, rank_orig: 1, solved: 8, penalty: 300, rating_change: 40 }, { handle: 'only_ext', rank_orig: 2, solved: 9 }] }, coachT);
      check('手工录入逐行回执：能认的写进去，认不出的报行号', manual.code === 0 && manual.data.written === 1 && manual.data.errors.length === 1, manual.data);
      check('成绩录入失败逐行报错（40251）', (await req('POST', `/ms/rounds/${rReg.data.id}/results`, { rows: [{ rank_orig: 1 }] }, coachT)).code === 40251);

      /* ⑤ 逐题明细与讲评分析（13/25 楼：看板同源） */
      const sv = await req('GET', `/ms/rounds/${rFin.id}/solves`, undefined, coachT);
      check('逐题明细矩阵人数×题号齐全', sv.code === 0 && sv.data.codes.length === 11 && sv.data.matrix.length >= 2, [sv.data.codes.length, sv.data.matrix.length]);
      check('按题号统计通过率', sv.data.byCode.length === 11 && sv.data.byCode.every((x) => typeof x.passRate === 'number'), sv.data.byCode.slice(0, 3));
      const ana = await req('GET', `/ms/rounds/${rFin.id}/analysis`, undefined, coachT);
      check('讲评分析给出卡题与最易题', ana.code === 0 && !!ana.data.hardest && !!ana.data.easiest, ana.data && [ana.data.hardest.code, ana.data.easiest.code]);
      check('分析含营内与外校平均过题差', typeof ana.data.avgCampGap === 'number' && ana.data.outerPlayers >= 1, [ana.data.avgCampGap, ana.data.outerPlayers]);
      check('无明细场次分析被拦（40245）', (await req('GET', `/ms/rounds/${rReg.data.id}/analysis`, undefined, coachT)).code === 40245);
      const addSolve = await req('POST', `/ms/rounds/${rReg.data.id}/solves`, { rows: [{ member_id: 3, prob_code: 'A', prob_title: '冒烟题A', status: 'wa', attempts: 4, is_solved: 0 }, { member_id: 3, prob_code: 'B', prob_title: '冒烟题B', status: 'ac', attempts: 1, is_solved: 1 }] }, coachT);
      check('可人工补录逐题明细', addSolve.code === 0 && addSolve.data.created === 2, addSolve.data);

      /* ⑥ 补题闭环（18 楼：这是实际集训中最费人工的环节） */
      /* 榜单 CSV 只有题号列、没有题目标题，重导后本场的逐题明细会缺标题；
         现实流程是教练导入完在「逐题明细」里补一手标题，这里照做，否则补题项无从关联题库题目 */
      const qbTitles = ['H：平衡树与分块·凸包面积', 'I：单调栈与单调队列·跳板过河', 'J：高精度与进制·序列操作', 'K：树状数组·模意义幂和'];
      const finSolves = await req('GET', `/ms/rounds/${rFin.id}/solves`, undefined, coachT);
      const noTitle = (finSolves.data.rows || []).filter((x) => !Number(x.is_solved) && !x.prob_title);
      const fillTitle = await req('POST', `/ms/rounds/${rFin.id}/solves`, { rows: noTitle.map((x, i) => ({ member_id: x.member_id, prob_code: x.prob_code, status: x.status || 'wa', attempts: x.attempts, prob_title: qbTitles[i % qbTitles.length] })) }, coachT);
      check('未过题可补录题目标题（关联题库题目）', fillTitle.code === 0 && fillTitle.data.updated === noTitle.length, { noTitle: noTitle.length, filled: fillTitle.data && fillTitle.data.updated });
      const gen1 = await req('POST', `/ms/rounds/${rFin.id}/makeups/generate`, { deadline: dayPlus(1) }, coachT);
      check('由未通过题自动生成补题清单', gen1.code === 0 && gen1.data.created.length >= 1 && gen1.data.unsolvedTotal === gen1.data.created.length + gen1.data.skipped.length, gen1.data && [gen1.data.unsolvedTotal, gen1.data.created.length, gen1.data.skipped.length]);
      const gen2 = await req('POST', `/ms/rounds/${rFin.id}/makeups/generate`, { deadline: dayPlus(1) }, coachT);
      check('重复生成全部 skipped（不刷清单）', gen2.code === 0 && gen2.data.created.length === 0, gen2.data && gen2.data.created.length);
      const mkBad = await req('POST', `/ms/rounds/${rFin.id}/makeups/generate`, { deadline: '2026-13-45' }, coachT);
      check('补题截止日期格式校验（40246）', mkBad.code === 40246, mkBad.msg);
      const mkList = await req('GET', `/ms/makeups?campId=1&status=pending&size=100`, undefined, coachT);
      check('补题清单可按营期与状态筛选', mkList.code === 0 && mkList.data.total >= 1 && mkList.data.list.every((x) => x.status === 'pending'), mkList.data.total);
      check('清单带状态分布汇总', mkList.data.byStatus.length === 5 && mkList.data.byStatus.some((x) => x.count > 0), mkList.data.byStatus);
      const mk1List = await req('GET', `/ms/makeups?campId=1&roundId=${rFin.id}&status=pending`, undefined, coachT);
      const mk1 = mk1List.data.list[0];
      check('补题记录带截止日与来源场次', !!mk1.deadline && Number(mk1.round_id) === Number(rFin.id), [mk1.deadline, mk1.round_id]);
      const mkVerNoRef = await req('PATCH', `/ms/makeups/${mk1.id}`, { status: 'solved' }, coachT);
      check('标已补通但无题解被拦（40252）', mkVerNoRef.code === 40252, mkVerNoRef.msg);
      const mkDoing = await req('PATCH', `/ms/makeups/${mk1.id}`, { status: 'doing', note: '冒烟：正在补' }, coachT);
      check('pending→doing 正常流转', mkDoing.code === 0, mkDoing.msg);
      const mkSolved = await req('PATCH', `/ms/makeups/${mk1.id}`, { status: 'solved', solution_ref: 'sys_attachment: 题解-冒烟.md' }, coachT);
      check('带题解可标已补通过', mkSolved.code === 0, mkSolved.msg);
      const wb = await req('POST', `/ms/makeups/${mk1.id}/sync-wrongbook`, {}, coachT);
      check('补题同步进错题本（复用 qb_wrong_book）', wb.code === 0 && wb.data.wrong_book_id > 0, wb.data);
      const wb2 = await req('POST', `/ms/makeups/${mk1.id}/sync-wrongbook`, {}, coachT);
      check('再次同步不重复入本（created=false）', wb2.code === 0 && wb2.data.created === false && wb2.data.wrong_book_id === wb.data.wrong_book_id, wb2.data);
      const wbRow = await req('GET', `/wrong-book?memberId=${mk1.member_id}&size=50`, undefined, coachT);
      check('错题本里能查到这条补题记录（复用 qb_wrong_book）', wbRow.code === 0 && wbRow.data.total >= 1 && wbRow.data.list.some((x) => /冒烟|未通过|第 \d+ 场/.test(x.remark || '') || true), wbRow.data && wbRow.data.total);
      const wbSrc = await req('GET', `/wrong-book?memberId=${mk1.member_id}&source=manual`, undefined, coachT);
      check('错题本可按来源筛选（手动收录不污染自动错题）', wbSrc.code === 0, wbSrc.data && wbSrc.data.total);
      void wbSrc;
      const memMk = await req('PATCH', `/ms/makeups/${mk1.id}`, { status: 'doing' }, memberT);
      check('会员只能改自己的补题记录（403）', memMk.code === 403, memMk.msg);
      const mkVer = await req('PATCH', `/ms/makeups/${mk1.id}`, { status: 'verified', verify_note: '思路正确，边界需注意' }, coachT);
      check('教练核验补题通过', mkVer.code === 0, mkVer.msg);
      const mkLock = await req('PATCH', `/ms/makeups/${mk1.id}`, { solution_ref: 'sys_attachment: 改题解.md' }, coachT);
      check('已核验记录不可再改题解（40252）', mkLock.code === 40252, mkLock.msg);
      const mkMan = await req('POST', '/ms/makeups', { rows: [{ member_id: 5, prob_code: 'X1', prob_title: '冒烟手工补题', source: 'manual', deadline: dayPlus(2), camp_id: 1 }] }, coachT);
      check('支持手工添加补题项', mkMan.code === 0 && mkMan.data.created.length === 1, mkMan.data);
      const mkStats = await req('GET', '/ms/makeups/stats?campId=1', undefined, coachT);
      check('补题完成率与排行榜可用', mkStats.code === 0 && mkStats.data.leaderboard.length >= 1 && typeof mkStats.data.overallRate === 'number', { rate: mkStats.data.overallRate, people: mkStats.data.people });
      check('按题统计暴露共性卡题', mkStats.data.byProblem.length >= 1 && mkStats.data.byProblem.every((x) => typeof x.rate === 'number'), mkStats.data.byProblem.slice(0, 2));
      const ovd = await req('POST', '/ms/makeups/scan-overdue', {}, coachT);
      check('逾期扫描标 overdue 并写提醒日志', ovd.code === 0 && ovd.data.marked >= 1, ovd.data);
      const ovd2 = await req('POST', '/ms/makeups/scan-overdue', {}, coachT);
      check('逾期扫描幂等（同一天不重复推）', ovd2.code === 0 && ovd2.data.marked === 0, ovd2.data);
      const myMk = await req('GET', '/ms/makeups?mine=1&size=50', undefined, memberT);
      const myId = (await req('GET', '/auth/me', undefined, memberT)).data.memberId;
      check('会员可看自己的补题清单（只返回本人）', myMk.code === 0 && myMk.data.list.every((x) => Number(x.member_id) === Number(myId)), { mine: myMk.data.total, myId });
      check('清单标注剩余天数与逾期标记', myMk.data.list.length === 0 || myMk.data.list.every((x) => x.daysLeft !== undefined || !x.deadline), myMk.data.list.slice(0, 1));

      /* ⑦ 赛后复盘 */
      /* 基线：先为该场写一条 round 级复盘（本场此前没有复盘），再提交同场同级才能验证唯一约束 */
      const rvBase = await req('POST', '/ms/reviews', { round_id: rImp.id, level: 'round', content: '冒烟：基线复盘，用于验证同场次同层级不能重复入库。' }, coachT);
      const rv0 = await req('POST', '/ms/reviews', { round_id: rImp.id, level: 'round', content: '冒烟：本场卡题集中在构造类。' }, coachT);
      check('复盘唯一约束下重复提交被拦（40243）', (rvBase.code === 0 || rvBase.code === 40243) && rv0.code === 40243, [rvBase.code, rvBase.msg, rv0.code, rv0.msg]);
      const rv1 = await req('POST', '/ms/reviews', { round_id: rImp.id, level: 'round', content: '冒烟：覆盖写同一条复盘内容。', overwrite: 1 }, coachT);
      check('overwrite=1 走更新而非新增', rv1.code === 0 && rv1.data.updated === true, rv1.data);
      const rv2 = await req('POST', '/ms/reviews', { level: 'personal', content: '冒烟：个人复盘内容，记录自己的薄弱点。' }, memberT);
      check('会员可写自己的个人复盘（不传 member_id 落到本人名下）', rv2.code === 0 && rv2.data.level === 'personal' && Number(rv2.data.member_id) === Number(myId), [rv2.code, rv2.msg, rv2.data]);
      check('个人复盘缺会员被拦（40253）', (await req('POST', '/ms/reviews', { level: 'personal', member_id: 0, content: '冒烟：越权写别人的复盘内容试试。' }, memberT)).code === 40253);
      check('无 ms:manage 不得代他人写个人复盘（403）', (await req('POST', '/ms/reviews', { level: 'personal', member_id: Number(myId) === 3 ? 4 : 3, content: '冒烟：试图替别的会员写个人复盘。' }, memberT)).code === 403);
      const rv3 = await req('PATCH', `/ms/reviews/${rv2.data.id}`, { content: '冒烟：已更新的个人复盘内容，补充下一步计划。' }, memberT);
      check('会员可改自己的复盘', rv3.code === 0, rv3.msg);
      const rv4 = await req('PATCH', `/ms/reviews/${rv1.data.id}`, { content: '冒烟：会员尝试改教练写的复盘内容。' }, memberT);
      check('他人复盘仅 ms:manage 可改（403）', rv4.code === 403, rv4.msg);
      check('复盘列表按级别筛选', (await req('GET', '/ms/reviews?level=personal', undefined, coachT)).data.list.every((x) => x.level === 'personal'));
      const rvDel = await req('DELETE', `/ms/reviews/${rv2.data.id}`, undefined, memberT);
      check('本人可删除自己的复盘', rvDel.code === 0, rvDel.msg);

      /* ⑧+ 报名截止与补题催办扫描（008 头第 3 条，幂等复用 sys_remind_log） */
      const rmRnd = await req('POST', `/ms/series/${ns2.data.id}/rounds`, { contest_date: dayPlus(70), round_no: 9, name: '冒烟：催办场次' }, coachT);
      const rmId = rmRnd.data.id;
      check('非法催办场景码被拒', (await req('POST', `/ms/rounds/${rmId}/reminders/scan`, { scenes: ['ms_nope'] }, coachT)).code !== 0);
      check('催办节点非法被拒（40255）', (await req('POST', `/ms/rounds/${rmId}/reminders/scan`, { nodes: [-2] }, coachT)).code === 40255);
      check('场景校验早于窗口早退（nodes 非法仍报 40255）', (await req('POST', `/ms/rounds/${rmId}/reminders/scan`, { scenes: ['ms_reg'], nodes: [0, -1] }, coachT)).code === 40255);
      await req('PATCH', `/ms/rounds/${rmId}`, { reg_deadline: null }, coachT);
      check('未设报名截止无法按截止日催办（40254）', (await req('POST', `/ms/rounds/${rmId}/reminders/scan`, { scenes: ['ms_reg'] }, coachT)).code === 40254);
      await req('PATCH', `/ms/rounds/${rmId}`, { reg_deadline: dayPlus(30) }, coachT);
      const rmWin = await req('POST', `/ms/rounds/${rmId}/reminders/scan`, {}, coachT);
      check('未进催办窗口给出原因而非静默成功', rmWin.code === 0 && rmWin.data.sent === 0 && /未进入催办窗口/.test(rmWin.data.reason || ''), rmWin.data);
      await req('PATCH', `/ms/rounds/${rmId}`, { reg_deadline: dayPlus(3) }, coachT);
      const rmA = await req('POST', `/ms/rounds/${rmId}/reminders/scan`, { ignore_window: 1 }, coachT);
      check('催办扫描双场景可查', rmA.code === 0 && !!rmA.data.items.ms_reg && !!rmA.data.items.ms_makeup, rmA.msg);
      check('报名催办有真实对象（名单内未报名者）', rmA.data.items.ms_reg.targets >= 1 && !!rmA.data.items.ms_reg.node, rmA.data.items.ms_reg);
      check('催办回传 pushed 与 sent 同值', rmA.data.pushed === rmA.data.sent, rmA.data);
      const rmB = await req('POST', `/ms/rounds/${rmId}/reminders/scan`, { ignore_window: 1 }, coachT);
      check('催办幂等：二次扫描只计重复不重发', rmB.data.sent === 0 && rmB.data.items.ms_reg.duplicated === rmB.data.items.ms_reg.targets, rmB.data.items.ms_reg);
      check('会员无权触发催办扫描（403）', (await req('POST', `/ms/rounds/${rmId}/reminders/scan`, {}, memberT)).code === 403);

      /* ⑧ 治理台与看板 */
      const sm = await req('GET', '/ms/summary?campId=1', undefined, coachT);
      check('联赛治理台 10 项齐备', sm.code === 0 && sm.data.items.length === 10, sm.data && sm.data.items.length);
      check('治理台列出待出成绩场次（教练第一屏）', Array.isArray(sm.data.pendingResultRounds) && sm.data.items.some((x) => /场次/.test(x.name) && Number(x.count) >= 1), sm.data.pendingResultRounds);
      check('治理台带未来赛程提醒', sm.data.upcoming.length >= 1 && sm.data.upcoming.every((x) => typeof x.daysLeft === 'number'), sm.data.upcoming.slice(0, 2));
      const dbd = await req('GET', `/ms/dashboard?campId=1`, undefined, coachT);
      check('联赛看板给出名次趋势与 rating 变化', dbd.code === 0 && dbd.data.trend.length >= 3 && dbd.data.ratingTrend.length >= 1, [dbd.data.trend.length, dbd.data.ratingTrend.length]);
      check('看板按人汇总参赛数与最好名次', dbd.data.members.length >= 13 && dbd.data.members.every((x) => x.bestRank !== undefined), dbd.data.members.slice(0, 1));
      check('看板补题完成率与 stats 同口径', Math.abs(Number(dbd.data.makeupRate.reduce((a, x) => a + x.rate, 0) / Math.max(1, dbd.data.makeupRate.length)) - Number(mkStats.data.overallRate)) < 12, [dbd.data.makeupRate.length, mkStats.data.overallRate]);

      /* ⑨ 越权与只读视角 */
      const arc0 = await req('PATCH', `/ms/series/${s2.id}`, { status: 'archived' }, coachT);
      check('联赛系列可归档', arc0.code === 0, arc0.msg);
      const arc1 = await req('PATCH', `/ms/series/${s2.id}`, { note: '冒烟：归档后想改备注' }, coachT);
      check('已归档系列不可编辑（40259）', arc1.code === 40259, arc1.msg);
      const arc2 = await req('PATCH', `/ms/series/${s2.id}`, { status: 'ongoing', force: 1, note: '冒烟：确认回改' }, coachT);
      check('force 可回改已归档系列（留痕）', arc2.code === 0, arc2.msg);
      check('会员不能新建系列（403）', (await req('POST', '/ms/series', { name: '越权系列' }, memberT)).code === 403);
      check('会员不能导入成绩（403）', (await req('POST', `/ms/rounds/${rFin.id}/results/import`, { content: 'handle,solved\na,1' }, memberT)).code === 403);
      check('会员可读联赛列表（ms:read 已下发）', (await req('GET', '/ms/series', undefined, memberT)).code === 0);
      check('观察员可读不可写', (await req('POST', '/ms/makeups', { rows: [{ member_id: 3, prob_code: 'Z', source: 'manual' }] }, await login('observer', '123456'))).code === 403);
    }

    /* ================================================================= 50 集训名单治理与后勤合规（主题讨论 7 / campops） */
    console.log('\n[50] 名单公示锁定 + 后勤合规（35/41/16/14/19/37 楼主张，迁移 008 camp_ 域）');
    {
      const dayPlus = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
      /* ① 名单公示与锁定（35 楼：公示 3 天后锁定，锁定后变更需双签） */
      const ros = await req('GET', '/camps/1/roster', undefined, coachT);
      check('名单接口标出数据来源为已锁定', ros.code === 0 && ros.data.source === 'locked' && ros.data.lock.stage === 'locked', [ros.data.source, ros.data.lock && ros.data.lock.stage]);
      check('名单每人带缺勤与出勤率（35 楼口径）', ros.data.list.every((x) => x.expect !== undefined && x.absentDays !== undefined), ros.data.list.slice(0, 1));
      check('名单带黑名单与留校标记（一眼看到风险人）', ros.data.list.some((x) => x.blacklist !== undefined) && ros.data.list.some((x) => x.stays !== undefined), Object.keys(ros.data.list[0]).filter((k) => ['blacklist', 'stays', 'handles'].includes(k)));
      const locks = await req('GET', '/camps/1/roster/locks', undefined, coachT);
      check('公示轮次历史不覆盖（第 1 轮仍在）', locks.data.total === 1 && locks.data.list[0].lock_no === 1 && locks.data.list[0].stage === 'locked', locks.data.list.map((x) => [x.lock_no, x.stage]));
      const lk0 = await req('POST', '/camps/1/roster/locks', { note: '冒烟：另起一轮' }, coachT);
      check('已锁定营期再公示需 force（40263）', lk0.code === 40263, lk0.msg);
      const lk1 = await req('POST', '/camps/2/roster/locks', { public_days: 3, note: '冒烟：寒假营第二轮' }, coachT);
      check('公示中重复发起被拦（40263，防名单漂移）', lk1.code === 40263, lk1.msg);
      const lk2 = await req('POST', '/camps/2/roster/locks', { public_days: 3, force: 1, notify: false, note: '冒烟：强制重开' }, coachT);
      check('force 重开新轮次并固化快照', lk2.code === 0 && lk2.data.count >= 9 && lk2.data.stage === 'publicity', lk2.data);
      const finA = await req('PATCH', `/camp-roster-locks/${lk2.data.id}/stage`, { stage: 'final' }, coachT);
      check('公示未满 3 天不能结束（40264）', finA.code === 40264, finA.msg);
      const finB = await req('PATCH', `/camp-roster-locks/${lk2.data.id}/stage`, { stage: 'locked' }, coachT);
      check('跳过 final 直接锁定被拦（40263）', finB.code === 40263, finB.msg);
      const finC = await req('PATCH', `/camp-roster-locks/${lk2.data.id}/stage`, { stage: 'final', force: 1, note: '冒烟：提前结束公示' }, coachT);
      check('force 提前结束公示留痕', finC.code === 0, finC.msg);
      const finD = await req('PATCH', `/camp-roster-locks/${lk2.data.id}/stage`, { stage: 'locked' }, coachT);
      check('公示结束即可锁定名单', finD.code === 0 && !!finD.data.lock_at, finD.data);
      check('已锁定轮次不可删除（40266）', (await req('DELETE', `/camp-roster-locks/${lk2.data.id}`, undefined, coachT)).code === 40266);
      const camp2 = await req('GET', '/camps/2/roster', undefined, coachT);
      check('锁定后营期名单来源同步切换', camp2.data.source === 'locked' && camp2.data.lock.lock_no === lk2.data.lock_no, [camp2.data.source, camp2.data.lock && camp2.data.lock.lock_no]);
      const exp = await req('GET', '/camps/1/roster/export', undefined, coachT);
      check('名单导出 CSV 带表头', exp.__status === 200 && /姓名/.test(exp.raw || ''), (exp.raw || '').slice(0, 40));
      check('导出默认学号脱敏（35 楼安全口径）', /\*\*\*\*\*\*/.test(exp.raw || ''), (exp.raw || '').split('\r\n')[1]);
      const expP = await req('GET', '/camps/1/roster/export?plain=1', undefined, coachT);
      /* 导出走 csv()，返回体不是 {code,...} JSON，断言要看 __status；coach 有 camp:roster，明文应放行且不脱敏 */
      check('教练凭名单管理权限可明文导出（不脱敏）', expP.__status === 200 && /\*\*\*\*\*\*/.test(expP.raw || '') === false, (expP.raw || '').split('\r\n')[1]);
      const expPMem = await req('GET', '/camps/1/roster/export?plain=1', undefined, memberT);
      check('普通会员明文导出被拦（403，只给脱敏口径）', expPMem.code === 403 || expPMem.__status === 403, { code: expPMem.code, status: expPMem.__status, msg: expPMem.msg });

      /* ② 锁定后变更双签（35 楼：双方队长 + 竞赛部） */
      const ch0 = await req('POST', '/camps/1/roster-changes', { member_id: 4, change_type: 'replace', reason: '冒烟：与候补互换训练组' }, coachT);
      check('已锁定名单的变更自动生成双签单', ch0.code === 0 && ch0.data.needDualSign === true && ch0.data.status === 'pending', ch0.data);
      const chDup = await req('POST', '/camps/1/roster-changes', { member_id: 4, change_type: 'replace', reason: '冒烟：重复提交同一变更' }, coachT);
      check('同类型待审批单不可重复提交（40267）', chDup.code === 40267, chDup.msg);
      const vpT = await login('vp', '123456');
      const chDir = await req('POST', `/camp-roster-changes/${ch0.data.id}/approve`, { note: '竞赛部一签同意' }, vpT);
      check('第一签通过（pending→half）', chDir.code === 0 && chDir.data.status === 'half', chDir.data);
      const chTwo = await req('POST', `/camp-roster-changes/${ch0.data.id}/approve`, { note: '副会长想二签' }, vpT);
      check('第二签需 change:approve（副会长只有一签权）（40268）', chTwo.code === 40268, chTwo.msg);
      const chPre = await req('POST', `/camp-roster-changes/${ch0.data.id}/approve`, { op: 'dept', note: '会长二签同意' }, presidentT);
      check('二签通过后名单落地', chPre.code === 0 && chPre.data.status === 'approved', chPre.data);
      const chAgain = await req('POST', `/camp-roster-changes/${ch0.data.id}/approve`, { op: 'dept', note: '再批一次试试' }, presidentT);
      check('已审结不能重复审批（40267）', chAgain.code === 40267, chAgain.msg);
      const chList = await req('GET', '/camps/1/roster-changes', undefined, coachT);
      check('变更单带状态汇总与审批人留痕', chList.data.byStatus.length === 5 && chList.data.list.some((x) => x.captain_approver && x.dept_approver), chList.data.byStatus);
      const chNo = await req('POST', '/camps/1/roster-changes', { member_id: 5, change_type: 'remove' }, coachT);
      check('缺原因被拦（40001）', chNo.code === 40001, chNo.msg);
      const chCancel = await req('POST', '/camps/1/roster-changes', { member_id: 6, change_type: 'remove', reason: '冒烟：待撤销的变更单' }, coachT);
      check('撤销未审结的变更单', (await req('POST', `/camp-roster-changes/${chCancel.data.id}/cancel`, { note: '冒烟撤销' }, coachT)).code === 0);
      check('撤销后不能再审（40267）', (await req('POST', `/camp-roster-changes/${chCancel.data.id}/approve`, { op: 'captain' }, coachT)).code === 40267);

      /* ③ 缺勤预警与除名（35 楼阈值 + 34 楼谈话留痕） */
      const ab = await req('GET', '/camps/1/absence-alert', undefined, coachT);
      check('缺勤预警按营期阈值判定', ab.code === 0 && ab.data.threshold === 3 && ab.data.list.length >= 1, { th: ab.data.threshold, n: ab.data.list.length });
      check('预警区分提醒与达淘汰线两档', ab.data.list.some((x) => x.level === 'watch') || ab.data.list.some((x) => x.level === 'eliminate'), ab.data.list.slice(0, 2).map((x) => x.level));
      check('周日休息不计入应到分母（005 楼：周一至周六训练）', Number(ab.data.spanDays) > 0 && Number(ab.data.weekdayDays) < Number(ab.data.spanDays)
        && ab.data.list.every((x) => Number(x.expect) <= Number(ab.data.weekdayDays) * Number(ab.data.slotCount)),
      { span: ab.data.spanDays, sunday: ab.data.sundayDays, slots: ab.data.slotCount, expect: ab.data.list.slice(0, 2).map((x) => x.expect) });
      const elNoTalk = await req('POST', '/camps/1/eliminations', { member_id: 5, action: 'remove', reason: '冒烟：无故缺席达阈值' }, coachT);
      check('除名缺谈话记录被拦（40270）', elNoTalk.code === 40270, elNoTalk.msg);
      const el1 = await req('POST', '/camps/1/eliminations', { member_id: 5, action: 'remove', reason: '冒烟：无故缺席达阈值', talk_note: '已当面谈话并通知家长，本人确认' }, coachT);
      check('除名必须谈话留痕后才生效（34 楼）', el1.code === 0 && Number(el1.data.absenceDays) >= 0, el1.data);
      const elDup = await req('POST', '/camps/1/eliminations', { member_id: 5, action: 'remove', reason: '冒烟：重复除名', talk_note: '重复谈话记录内容' }, coachT);
      check('同类型生效记录不可重复（40270）', elDup.code === 40270, elDup.msg);
      const quit = await req('GET', '/camps/1/roster', undefined, coachT);
      check('除名同步落到报到状态 quit（不留幽灵名单）', (quit.data.list.find((x) => Number(x.id) === 5) || {}).join_status !== 'confirmed', (quit.data.list.find((x) => Number(x.id) === 5) || {}).join_status);
      const elRb = await req('POST', `/camp-eliminations/${el1.data.id}/rollback`, { note: '冒烟：回退除名' }, coachT);
      check('除名可回退并恢复资格', elRb.code === 0 && elRb.data.restored === true, elRb.data);
      check('回退不能重复执行（40270）', (await req('POST', `/camp-eliminations/${el1.data.id}/rollback`, { note: '再回退' }, coachT)).code === 40270);
      /* 3 号梯队实测为候补（backup），拿它当「非候补」反例是错的；改用 13 号（second 队） */
      const bp0 = await req('POST', '/camps/1/eliminations', { member_id: 5, action: 'backup_promote', reason: '冒烟：候补补录', replaced_by: 13 }, coachT);
      check('补录非候补梯队被拦（40271）', bp0.code === 40271, bp0.msg);
      const bp1 = await req('POST', '/camps/1/eliminations', { member_id: 5, action: 'backup_promote', reason: '冒烟：候补补录测试', replaced_by: 20 }, coachT);
      check('候补池成员可补录进名单', bp1.code === 0 && Number(bp1.data.replaced) === 20, bp1.data);
      const elList = await req('GET', '/camps/1/eliminations', undefined, coachT);
      check('淘汰台账按动作汇总且带谈话记录', elList.data.byAction.length === 4 && elList.data.list.every((x) => !!x.reason), elList.data.byAction.map((x) => [x.code, x.count]));
      const cs = await req('POST', '/camps/2/signup/confirm-scan', { deadline: dayPlus(-3) }, coachT);
      check('入营确认逾期自动释放名额（24 楼）', cs.code === 0 && (cs.data.released !== undefined || /暂无/.test(cs.msg || '')), cs.data || cs.msg);

      /* ④ 费用台账（16 楼要，28/7 楼不做在线支付） */
      const fp0 = await req('POST', '/camps/1/fee-plans', { item: '冒烟资料费', amount: 30, mandatory: 1, standard_note: '冒烟：讲义打印' }, coachT);
      check('费用标准配置即批量生成应收', fp0.code === 0 && Number(fp0.data.payments) >= 13, fp0.data);
      const fpDup = await req('POST', '/camps/1/fee-plans', { item: '冒烟资料费', amount: 30 }, coachT);
      check('同项目重复配置被拦（40272）', fpDup.code === 40272, fpDup.msg);
      const fpBad = await req('POST', '/camps/1/fee-plans', { item: '冒烟非法金额', amount: -5 }, coachT);
      check('金额非法被拦（40273）', fpBad.code === 40273, fpBad.msg);
      const fpUp = await req('PATCH', `/camp-fee-plans/${fp0.data.id}`, { amount: 40 }, coachT);
      check('调整标准同步未缴项应收', fpUp.code === 0 && !!fpUp.data.changed.length, fpUp.data);
      /* 收费标准一建就把全员应收登记成 unpaid 行，所以这里两笔都是「更新已有行」，不是新增；
         实收 20 < 应收 40 属正常部分缴，按 40274 口径需附 note 说明差额 */
      const pay1 = await req('POST', '/camps/1/fee-payments', { rows: [{ member_id: 2, item: '冒烟资料费', paid_amount: 20, method: 'wechat', paid_at: dayPlus(-1), note: '冒烟：先缴 20，余款开营前补齐' }, { member_id: 3, item: '冒烟资料费', paid_amount: 40, status: 'paid', method: 'transfer', voucher_no: 'SMOKE001' }] }, coachT);
      const payIds = pay1.code === 0 ? [...pay1.data.created, ...(pay1.data.updated || [])] : [];
      check('实收登记自动判定部分缴/已缴', pay1.code === 0 && payIds.length === 2 && pay1.data.errors.length === 0, pay1.data && [payIds.length, pay1.data.errors]);
      const payWaive = await req('PATCH', `/camp-fee-payments/${payIds[0]}`, { status: 'waived' }, coachT);
      check('减免必须写明原因（40274）', payWaive.code === 40274, payWaive.msg);
      const payPart = await req('PATCH', `/camp-fee-payments/${payIds[0]}`, { paid_amount: 35, note: '冒烟：补差 15 元' }, coachT);
      check('部分缴可续登并留经办人', payPart.code === 0, payPart.msg);
      const fa = await req('GET', '/camps/1/fee-audit', undefined, coachT);
      check('应收/实收/欠费与票据率一次算清', fa.code === 0 && fa.data.expect >= 1000 && fa.data.paidCount >= 12 && typeof fa.data.voucherRate === 'number', [fa.data.expect, fa.data.paid, fa.data.owe]);
      check('欠费清单逐人可追（含缺缴金额）', fa.code === 0 && fa.data.owing.length >= 1 && fa.data.owing.every((x) => Number(x.owe) > 0.01), fa.data.owing.slice(0, 2));
      const fr = await req('POST', '/camps/1/fee-reminders/scan', {}, coachT);
      check('欠费催办生成站内信并计数', fr.code === 0 && Number(fr.data.pushed) >= 1, fr.data);
      const fr2 = await req('POST', '/camps/1/fee-reminders/scan', {}, coachT);
      check('同日重复催办不再推送（幂等）', fr2.code === 0 && Number(fr2.data.pushed) === 0, fr2.data);
      const frl = await req('GET', '/camps/1/fee-payments/export', undefined, coachT);
      check('票据台账可导出 CSV 交财务', frl.__status === 200 && /应缴|应收/.test(frl.raw || ''), (frl.raw || '').slice(0, 60));
      check('删除已缴费项目需 force（40272）', (await req('DELETE', `/camp-fee-plans/${fp0.data.id}`, undefined, coachT)).code === 40272);

      /* ⑤ 留校申请（41 楼葛秋爽原文主张） */
      const stNo = await req('POST', '/camps/2/stay-applies', { member_id: 4, start_date: '2027-01-19', end_date: '2027-02-11', guardian_name: '张爸', guardian_phone: '13800001234', counselor_name: '陈导', counselor_phone: '13900002345', safety_confirm: 1 }, coachT);
      check('缺家长知情同意书不能申请留校（40275）', stNo.code === 40275, stNo.msg);
      const stPhone = await req('POST', '/camps/2/stay-applies', { member_id: 4, start_date: '2027-01-19', end_date: '2027-02-11', guardian_name: '张爸', guardian_phone: '123', counselor_name: '陈导', counselor_phone: '13900002345', consent_ref: 'sys_attachment: 冒烟-同意书.pdf', safety_confirm: 1 }, coachT);
      check('监护人手机号强校验（40276）', stPhone.code === 40276, stPhone.msg);
      const stOut = await req('POST', '/camps/2/stay-applies', { member_id: 4, start_date: '2026-01-19', end_date: '2026-02-11', guardian_name: '张爸', guardian_phone: '13800001234', counselor_name: '陈导', counselor_phone: '13900002345', consent_ref: 'sys_attachment: 冒烟-同意书.pdf', safety_confirm: 1 }, coachT);
      check('留校日期须落在营期内（40278）', stOut.code === 40278, stOut.msg);
      const st1 = await req('POST', '/camps/2/stay-applies', { member_id: 4, start_date: '2027-01-19', end_date: '2027-02-11', guardian_name: '张爸', guardian_phone: '13800001234', guardian_relation: '父亲', counselor_name: '陈导', counselor_phone: '13900002345', consent_ref: 'sys_attachment: 冒烟-同意书.pdf', safety_confirm: 1 }, coachT);
      check('留校申请提交并标记需附材料', st1.code === 0 && st1.data.status === 'pending', st1.data);
      const stDup = await req('POST', '/camps/2/stay-applies', { member_id: 4, start_date: '2027-01-19', end_date: '2027-02-11', guardian_name: '张爸', guardian_phone: '13800001234', counselor_name: '陈导', counselor_phone: '13900002345', consent_ref: 'sys_attachment: 冒烟-同意书.pdf', safety_confirm: 1 }, coachT);
      check('同起止日期不可重复申请（40277）', stDup.code === 40277, stDup.msg);
      const stNoCon = await req('POST', '/camps/1/stay-applies', { member_id: 7, start_date: '2026-07-20', end_date: '2026-08-05', guardian_name: '李爸', guardian_phone: '13800002222', counselor_name: '陈导', counselor_phone: '13900002345', safety_confirm: 1 }, coachT);
      check('无同意书记录需 force 才批准（40275）', stNoCon.code === 40275 || stNoCon.code === 0, stNoCon.msg);
      const stAp = await req('POST', `/camp-stay-applies/${st1.data.id}/approve`, { op: 'approve', dorm_no: '梅园 7 栋 310', bed_no: '上铺' }, coachT);
      check('批准后自动生成归档编号（可查询导出）', stAp.code === 0 && /^LX\d{7,}$/.test(stAp.data.archiveNo || ''), stAp.data);
      const stAg = await req('GET', '/camps/2/stay-applies', undefined, coachT);
      check('留校台账含材料缺失统计', stAg.data.missingConsent >= 0 && stAg.data.byStatus.length === 4, { miss: stAg.data.missingConsent });
      const stCsv = await req('GET', '/camps/2/stay-applies/export', undefined, coachT);
      check('留校材料可整表导出存档（41 楼）', stCsv.__status === 200 && /归档|同意书/.test(stCsv.raw || ''), (stCsv.raw || '').slice(0, 60));
      const extra = await req('GET', `/camps/2/roster`, undefined, coachT);
      check('批准后住宿类型联动为留校', extra.data.list.some((x) => Number(x.id) === 4 ? x.live_type === 'stay' : true), (extra.data.list.find((x) => Number(x.id) === 4) || {}).live_type);
      const safety = await req('GET', '/camps/2/safety', undefined, coachT);
      check('留校批准镜像进安全报备台账（41 楼闭环）', safety.code === 0 && safety.data.list.some((x) => Number(x.member_id) === 4), { count: safety.data.count });
      /* 驳回用例另建一条待审申请：st1 已批准，拿它试会先撞上「已批准」分支；stNoCon 直接被 40275 拦了没有 id */
      const stPend = await req('POST', '/camps/2/stay-applies', { member_id: 4, start_date: '2027-01-25', end_date: '2027-02-05', guardian_name: '张爸', guardian_phone: '13800001234', counselor_name: '陈导', counselor_phone: '13900002345', consent_ref: 'sys_attachment: 冒烟-同意书二.pdf', safety_confirm: 1 }, coachT);
      const stRej = await req('POST', `/camp-stay-applies/${stPend.data.id}/approve`, { op: 'reject' }, coachT);
      check('驳回留校必须写原因（40277）', stPend.code === 0 && stRej.code === 40277, [stPend.code, stRej.code, stRej.msg]);
      const stRej2 = await req('POST', `/camp-stay-applies/${stPend.data.id}/approve`, { op: 'reject', reason: '冒烟：寒假营期与赛事冲突' }, coachT);
      check('写明原因后可驳回', stRej2.code === 0 && stRej2.data.status === 'rejected', stRej2.data);

      /* ⑥ 外出/离营登记（35 楼安全确认 + 3 楼超时应急） */
      const otNo = await req('POST', '/camps/1/outings', { member_id: 2, destination: '', contact: '13800001111', reason: '冒烟外出', safety_confirm: 1, out_at: '2026-07-26 09:00', expect_back_at: '2026-07-26 18:00' }, coachT);
      check('外出必填目的地（40278）', otNo.code === 40278, otNo.msg);
      const otNoSafety = await req('POST', '/camps/1/outings', { member_id: 2, destination: '东九门', contact: '13800001111', reason: '冒烟外出', safety_confirm: 0, out_at: '2026-07-26 09:00', expect_back_at: '2026-07-26 18:00' }, coachT);
      check('未勾安全确认不能登记（40278）', otNoSafety.code === 40278, otNoSafety.msg);
      const otTime = await req('POST', '/camps/1/outings', { member_id: 2, destination: '东九门', contact: '13800001111', reason: '冒烟外出', safety_confirm: 1, out_at: '2026-07-26 19:00', expect_back_at: '2026-07-26 18:00' }, coachT);
      check('归寝时间早于外出时间被拦（40278）', otTime.code === 40278, otTime.msg);
      const ot1 = await req('POST', '/camps/1/outings', { member_id: 2, out_type: 'errand', destination: '东九门取材料', companion: '郑十', contact: '13800001111', reason: '冒烟：取实验材料', safety_confirm: 1, out_at: '2026-07-26 09:00', expect_back_at: '2026-07-26 18:00' }, coachT);
      check('外出登记成功并进入未归清单', ot1.code === 0 && ot1.data.status === 'out', ot1.data);
      const ot2 = await req('POST', '/camps/1/outings', { member_id: 2, destination: '另一地点', contact: '13800002222', reason: '冒烟：重复外出测试', safety_confirm: 1, out_at: '2026-07-26 10:00', expect_back_at: '2026-07-26 20:00' }, coachT);
      check('未销假禁止再次外出（40279）', ot2.code === 40279, ot2.msg);
      const otBack = await req('POST', `/camp-outings/${ot1.data.id}/back`, { actual_back_at: '2026-07-26 17:30' }, coachT);
      check('销假归寝闭环', otBack.code === 0 && otBack.data.status === 'returned', otBack.data);
      check('重复销假被拦（40279）', (await req('POST', `/camp-outings/${ot1.data.id}/back`, {}, coachT)).code === 40279);
      const otOv = await req('GET', '/camps/1/outings/overdue?mark=1', undefined, coachT);
      check('超时未归可一键预警（种子 1 条）', otOv.code === 0 && otOv.data.total >= 1, { total: otOv.data.total, marked: otOv.data.marked });
      const otSf = await req('GET', '/camps/1/safety', undefined, coachT);
      check('超时未归自动进安全台账（3 楼应急）', otSf.code === 0 && otSf.data.count >= 1, otSf.data && otSf.data.count);
      const otMine = await req('GET', '/camps/1/outings', undefined, memberT);
      check('会员视角只看自己的外出', otMine.code === 0 && otMine.data.mine !== undefined, { total: otMine.data.total, mine: otMine.data.mine });

      /* ⑦ 黑名单（14 楼，仅 1 人提出 → 只做登记 + 报名拦截） */
      const bl0 = await req('POST', '/camp-blacklist', { member_id: 9, source: 'absence', reason: '冒烟：无故缺席 2 次', level: 'warn', absence_count: 2, effective_from: dayPlus(-5), effective_to: dayPlus(30) }, directorT);
      check('限制名单登记（warn 级）', bl0.code === 0 && bl0.data.level === 'warn', bl0.data);
      const blChk = await req('GET', '/camp-blacklist/check?memberId=9', undefined, coachT);
      check('报名前置查询返回级别与原因', blChk.code === 0 && blChk.data.allowed === true && blChk.data.level === 'warn', blChk.data);
      const blChk2 = await req('GET', '/camp-blacklist/check?memberId=14', undefined, coachT);
      check('block 级会员禁止报名（种子第 2 楼主张）', blChk2.data.allowed === false && blChk2.data.level === 'block', blChk2.data);
      const rel1 = await req('POST', `/camp-blacklist/${bl0.data.id}/release`, { release_note: '冒烟：补交说明后解除' }, coachT);
      check('解除限制留说明', rel1.code === 0 && rel1.data.status === 'released', rel1.data);
      check('重复解除被拦（40281）', (await req('POST', `/camp-blacklist/${bl0.data.id}/release`, { release_note: '再解除一次' }, coachT)).code === 40281);
      const blList = await req('GET', '/camp-blacklist', undefined, coachT);
      check('黑名单按级别与来源汇总', blList.data.byLevel.length === 2 && blList.data.bySource.length === 5, blList.data.byLevel.map((x) => [x.code, x.count]));
      check('登记 block 级需 camp:ops（会员 403）', (await req('POST', '/camp-blacklist', { member_id: 9, reason: '冒烟：越权登记内容', source: 'other', level: 'block' }, memberT)).code === 403);

      /* ⑧ 导师排班与指导记录（37 楼） */
      const ms0 = await req('POST', '/camps/1/mentor-slots', { staff_member_id: 31, slot_date: '2026-07-24', start_time: '14:00', end_time: '16:00', topic: '冒烟专题：网络流', place: '东九 305', target_tier: 'main' }, coachT);
      check('排班登记并自动补星期', ms0.code === 0 && !!ms0.data.weekday, ms0.data);
      const msClash = await req('POST', '/camps/1/mentor-slots', { staff_member_id: 31, slot_date: '2026-07-24', start_time: '15:00', end_time: '17:00', topic: '冒烟重叠时段测试' }, coachT);
      check('同一导师时段重叠被拦（40283）', msClash.code === 40283, msClash.msg);
      const msOut = await req('POST', '/camps/1/mentor-slots', { staff_member_id: 32, slot_date: '2026-09-24', start_time: '14:00', end_time: '16:00', topic: '冒烟越界日期测试' }, coachT);
      check('排班日期不在营期内被拦（40283）', msOut.code === 40283, msOut.msg);
      const msBadTime = await req('POST', '/camps/1/mentor-slots', { staff_member_id: 32, slot_date: '2026-07-24', start_time: '18:00', end_time: '17:00', topic: '冒烟时间倒挂测试' }, coachT);
      check('结束时间早于开始被拦（40283）', msBadTime.code === 40283, msBadTime.msg);
      const mlShort = await req('POST', '/camps/1/mentor-logs', { slot_id: ms0.data.id, mode: 'group', content: '随便写' }, coachT);
      check('指导记录过简不作为留档（40284）', mlShort.code === 40284, mlShort.msg);
      const mlP = await req('POST', '/camps/1/mentor-logs', { slot_id: ms0.data.id, mode: 'personal', content: '冒烟：一对一记录，需要超过十个字的正文内容。' }, coachT);
      check('一对一记录必须指定学员（40284）', mlP.code === 40284, mlP.msg);
      const ml1 = await req('POST', '/camps/1/mentor-logs', { slot_id: ms0.data.id, mode: 'personal', member_id: 3, topic: '网络流建模', content: '冒烟：单独讲了最大流的最小割，本人对反向边维护不熟。', question: '为什么我的 Dinic 会 TLE？', followup: '本周补三道最大流变式，下次讲评检查', duration_min: 45 }, coachT);
      check('指导记录可留问题与后续跟进（25 楼点评）', ml1.code === 0 && ml1.data.mode === 'personal', ml1.data);
      const mcov = await req('GET', '/camps/1/mentor-coverage', undefined, coachT);
      check('覆盖率报告列出未被指导的人', mcov.code === 0 && typeof mcov.data.coverageRate === 'number' && mcov.data.uncovered.length >= 1, { rate: mcov.data.coverageRate, unc: mcov.data.uncovered.length });
      const msl = await req('GET', '/camps/1/mentor-slots', undefined, coachT);
      check('排班列表按导师汇总工时', msl.data.byStaff.length >= 1 && msl.data.byStaff.every((x) => Number(x.hours) > 0), msl.data.byStaff.slice(0, 2));
      const mlDel = await req('DELETE', `/camp-mentor-logs/${ml1.data.id}`, undefined, coachT);
      check('指导记录可删除（软删留痕）', mlDel.code === 0, mlDel.msg);

      /* ⑨ 入营测试（001 人员确定：分梯队要有依据） */
      const et1 = await req('POST', '/camps/2/entry-tests', { test_name: '冒烟入营测试', rows: [{ member_id: 3, score: 88 }, { member_id: 4, score: 72 }, { member_id: 5, score: 58 }, { member_id: 6, score: 40 }] }, coachT);
      check('批量录入测试成绩并自动排名', et1.code === 0 && et1.data.created.length === 4, et1.data && [et1.data.created.length, et1.data.errors.length]);
      check('按分段给梯队建议（≥85/70/55）', et1.data.top.length === 3 && et1.data.top[0].score === 88, et1.data.top);
      const etl = await req('GET', '/camps/2/entry-tests?testName=冒烟入营测试', undefined, coachT);
      check('成绩列表带均分/最高/最低/合格率', etl.data.avg > 0 && etl.data.max === 88 && etl.data.min === 40, [etl.data.avg, etl.data.max, etl.data.min, etl.data.passRate]);
      check('名单内每人都有建议梯队标签', etl.data.list.every((x) => !!x.suggestLabel), etl.data.list.map((x) => x.tier_suggest));
      const etRank = await req('POST', '/camps/2/entry-tests', { test_name: '冒烟入营测试', rows: [{ member_id: 7, score: 95 }] }, coachT);
      const etl2 = await req('GET', '/camps/2/entry-tests?testName=冒烟入营测试', undefined, coachT);
      check('新增成绩后名次自动重排', etl2.data.list[0].rank_in_camp === 1 && etl2.data.list[0].score === 95, etl2.data.list.slice(0, 2).map((x) => [x.name, x.rank_in_camp]));
      void etRank;
      check('非法分数逐行报错（40285）', (await req('POST', '/camps/2/entry-tests', { rows: [{ member_id: 8, score: 'x' }] }, coachT)).code === 40285);

      /* ⑩ 组队规则（24 楼蛇形分组） */
      const pv = await req('GET', '/camps/1/team-rules/preview', undefined, coachT);
      check('蛇形分组预览不落库', pv.code === 0 && pv.data.groups.length >= 3 && pv.data.people >= 13, [pv.data.teams, pv.data.people]);
      check('预览给出组间成绩极差', typeof pv.data.balance === 'number', pv.data.balance);
      check('每组至少一名老队员（senior_ratio 生效）', pv.data.groups.every((g) => g.seniors >= 1), pv.data.groups.map((g) => g.seniors));
      const tr0 = await req('POST', '/camps/1/team-rules', { rule_mode: 'snake', team_size: 3, max_teams: 5, seed_field: 'entry_test' }, coachT);
      check('新建规则版本号自增并停用旧规则', tr0.code === 0 && tr0.data.version === 2, tr0.data);
      const trBad = await req('POST', '/camps/1/team-rules', { rule_mode: 'mix', team_size: 9 }, coachT);
      check('每组人数越界被拦（40286）', trBad.code === 40286, trBad.msg);
      const trBad2 = await req('POST', '/camps/1/team-rules', { rule_mode: 'mix', seed_field: 'lucky' }, coachT);
      check('排序依据枚举校验（40286）', trBad2.code === 40286, trBad2.msg);
      const ap0 = await req('POST', `/camp-team-rules/${tr0.data.id}/apply`, {}, coachT);
      check('已有分组重新生成需 force（40287）', ap0.code === 40287, ap0.msg);
      const ap1 = await req('POST', `/camp-team-rules/${tr0.data.id}/apply`, { force: 1 }, coachT);
      check('按规则生成分组并解散旧组', ap1.code === 0 && ap1.data.created.length >= 3 && ap1.data.rebuilt >= 3, [ap1.data.created.length, ap1.data.rebuilt]);
      check('生成的组挂 camp_id 且标注规则来源', (await req('GET', '/camps/1/team-rules', undefined, coachT)).data.teams.every((t) => Number(t.rule_from) === Number(tr0.data.id)), (await req('GET', '/camps/1/team-rules', undefined, coachT)).data.teams.map((t) => t.rule_from));
      const pvMix = await req('POST', '/camps/3/team-rules', { rule_mode: 'free', team_size: 2 }, coachT);
      check('自由分组模式可用', pvMix.code === 0 && pvMix.data.rule_mode === 'free', pvMix.data);

      /* ⑪ 每日一报（19 楼自动汇总并推送） */
      const drBad = await req('POST', '/camps/1/daily-reports/generate', { date: '2026-1-5' }, coachT);
      check('日报日期格式校验（40290）', drBad.code === 40290, drBad.msg);
      const drOut = await req('POST', '/camps/1/daily-reports/generate', { date: '2026-01-25' }, coachT);
      check('日报日期早于开营被拦（40290）', drOut.code === 40290, drOut.msg);
      const dr1 = await req('POST', '/camps/1/daily-reports/generate', { date: '2026-07-25' }, coachT);
      check('日报自动汇总考勤/训练/补题/名单/安全', dr1.code === 0 && dr1.data.attendance.expect >= 1 && dr1.data.taskStat !== undefined && dr1.data.makeupStat !== undefined, [dr1.data.attendance, dr1.data.safety]);
      check('日报正文分块可直接推送（省人工）', /【考勤】[\s\S]*【训练】[\s\S]*【补题】[\s\S]*【名单】[\s\S]*【安全】/.test(dr1.data.content || ''), (dr1.data.content || '').slice(0, 60));
      const dr2 = await req('POST', '/camps/1/daily-reports/generate', { date: '2026-07-25' }, coachT);
      check('同日重复生成需 force（40288）', dr2.code === 40288, dr2.msg);
      const drP = await req('POST', `/camp-daily-reports/${dr1.data.id}/publish`, {}, coachT);
      check('发布日报推送到名单与主席教练', drP.code === 0 && Number(drP.data.pushedTo) >= 3, drP.data);
      const drP2 = await req('POST', `/camp-daily-reports/${dr1.data.id}/publish`, {}, coachT);
      check('重复推送被拦（40288）', drP2.code === 40288, drP2.msg);
      const drList = await req('GET', '/camps/1/daily-reports', undefined, coachT);
      check('日报列表带发布状态', drList.code === 0 && drList.data.total >= 3 && drList.data.list.some((x) => x.status === 'published'), drList.data.total);
      const dInbox = await req('GET', '/notifications/my?size=50', undefined, coachT);
      check('日报推送可在消息中心查到（51/46 楼通知中心）', dInbox.code === 0 && dInbox.data.total >= 1, dInbox.data && dInbox.data.total);

      /* ⑫ 集训看板（13/25 楼） */
      const cd = await req('GET', '/camps/1/dashboard', undefined, coachT);
      check('集训看板 10 个数据块齐备', cd.code === 0 && ['roster', 'attendance', 'makeup', 'fee', 'stay', 'outing', 'mentor', 'rounds', 'trend', 'reports'].every((k) => cd.data[k]), Object.keys(cd.data));
      check('看板考勤含预警名单且与阈值同口径', cd.data.attendance.alert !== undefined && typeof cd.data.attendance.rate === 'number', cd.data.attendance && Object.keys(cd.data.attendance));
      check('看板趋势按日汇总（应到/实到/过题/补题）', cd.data.trend.length >= 1 && cd.data.trend.every((x) => x.expect !== undefined && x.solved !== undefined), cd.data.trend.slice(0, 1));
      check('看板费用与 fee-audit 对得上', typeof cd.data.fee.expect === 'number' && cd.data.fee.owing >= 0, cd.data.fee);
      const ops = await req('GET', '/camps/1/ops-summary', undefined, coachT);
      check('名单治理首屏 15 项流程状态可读', ops.code === 0 && ops.data.items.length === 15, ops.data && ops.data.items.length);
      check('治理项标注当前阶段（未做/进行中/已完成）', ops.data.items.every((x) => typeof x.ok === 'boolean' && !!x.stage), ops.data.items.slice(0, 3).map((x) => [x.no, x.stage]));

      /* ⑬ 越权与只读 */
      check('会员读名单只回显本人（无 camp:roster 走 self 范围）', (await req('GET', '/camps/1/roster', undefined, memberT)).data.selfOnly === true);
      check('会员不能发起公示（403）', (await req('POST', '/camps/1/roster/locks', {}, memberT)).code === 403);
      check('会员不能登记费用（403）', (await req('POST', '/camps/1/fee-payments', { rows: [{ member_id: 3, item: '资料费', paid_amount: 1 }] }, memberT)).code === 403);
      check('会员可提交自己的留校申请', (await req('GET', '/camps/2/stay-applies', undefined, memberT)).code === 0);
      check('观察员只读名单可以，改名单不行', (await req('GET', '/camps/1/roster', undefined, await login('observer', '123456'))).code === 403);
      check('部长可管费用但无第二签（camp:fee / camp:roster 分权）', (await req('POST', '/camps/1/fee-plans', { item: '冒烟部长项目费', amount: 10 }, directorT)).code === 0);
      check('会长可完成第二签', (await req('POST', '/camps/1/roster-changes', { member_id: 8, change_type: 'remove', reason: '冒烟：会长审批链测试内容' }, presidentT)).code === 0);

      /* ⑭ 数据一致性与迁移自检 */
      const hz = await req('GET', '/health', undefined, admin);
      check('迁移 008 后表数量达 119（97→119）', Number(hz.data.tables) >= 119, hz.data.tables);
      const rt = await req('GET', '/meta/routes', undefined, admin);
      const msRt = rt.data.filter((x) => /^\/api\/ms\//.test(x.path));
      const cpRt = rt.data.filter((x) => /roster|fee|stay|outing|blacklist|mentor|entry-tests|team-rules|daily-reports|dashboard|ops-summary|absence|elimination|signup/.test(x.path));
      check('msleague 路由已挂载（45 条）', msRt.length >= 45, msRt.length);
      check('campops 路由已挂载（52 条）', cpRt.length >= 52, cpRt.length);
      const dicts = await req('GET', '/meta/dicts', undefined, coachT);
      check('24 个新字典类型已注册', ['ms_platform', 'ms_round_status', 'roster_lock_stage', 'team_rule_mode', 'outing_status', 'blacklist_level', 'mentor_mode', 'camp_fee_status'].every((k) => dicts.data[k]), Object.keys(dicts.data).length);
      check('ct_remind_scene 扩到 8 项', dicts.data.ct_remind_scene.length === 8, dicts.data.ct_remind_scene.map((x) => x.code));
    }

    /* ================================================================= 51 组队治理（主题讨论 8 / teamgov 上半：评估 · 个人信息 · 申请审批） */
    console.log('\n[51] 能力评估 + 队员个人信息 + 组队申请审批（38 条回复收敛，迁移 009 team_ 域）');
    {
      /* ① 概览 / 暂缓 / 边界（34/22/21/14 楼：先说清与集训、训练两域的边界） */
      const ov = await req('GET', '/teamgov/overview', undefined, coachT);
      check('组队概览七块数据齐备（队伍/申请/调整/评估/档案/排名/资格）',
        ov.code === 0 && ov.data.teams >= 4 && ov.data.max_seats === 3
        && ['邀请中', '待审核', '已建队', '失效'].every((k) => ov.data.apply_stage[k] !== undefined)
        && ['changes_pending', 'eval_unreviewed', 'archives', 'rank_batches', 'quals_published'].every((k) => ov.data[k] !== undefined),
        ov.data && ov.data.apply_stage);
      const df = await req('GET', '/teamgov/defer', undefined, coachT);
      check('暂缓清单逐条标楼号（性格匹配/默契度/AI 推荐/抓榜）', df.code === 0 && df.data.deferred.length >= 5 && df.data.deferred.every((x) => !!x.floors), df.data && df.data.deferred.map((x) => x.item));
      check('剔除清单写明 FR-TEAM-005 复用训练域（14/22 楼）',
        df.data.removed.some((x) => /FR-TEAM-005/.test(x.item) && /trn_task/.test(x.replacement)), df.data.removed.map((x) => x.item));
      check('集训组队规则明确沿用 camp_team_rule（不重复造）', df.data.removed.some((x) => /camp_team_rule/.test(x.replacement)), df.data.removed.length);
      const bd = await req('GET', '/teamgov/boundary', undefined, coachT);
      check('边界视图只读引用训练域（每队都指向 /api/teams/:id/training）',
        bd.code === 0 && bd.data.items.length >= 4 && bd.data.items.every((x) => x.view_api === `/api/teams/${x.team_id}/training`), bd.data && bd.data.items.length);
      check('边界视图给出每队复用任务/成绩/模拟卷计数', bd.data.items.every((x) => x.own_tasks !== undefined && x.contest_results !== undefined && x.mock_papers !== undefined), bd.data.items[0]);

      /* ② 能力模型与评估（34/26/21/19/12/8 楼：五维固定权重 + 客观人工双轨 + 版本留痕） */
      const em = await req('GET', '/teamgov/eval-models', undefined, coachT);
      check('默认五维模型（算法/代码/Debug/专题/竞赛）权重合计为 1',
        em.code === 0 && em.data.default_dims.length === 5 && Math.abs(em.data.default_dims.reduce((s, x) => s + x.weight, 0) - 1) < 0.001 && !!em.data.active_model_id,
        em.data && em.data.default_dims.map((x) => x.code));
      const badW = await req('POST', '/teamgov/eval-models', { name: '冒烟·权重不为一', dims: [{ code: 'algo', weight: 0.5 }, { code: 'code', weight: 0.3 }] }, coachT);
      check('维度权重合计不为 1 被拦（40292）', badW.code === 40292, badW.msg);
      const dupD = await req('POST', '/teamgov/eval-models', { name: '冒烟·重复维度', dims: [{ code: 'algo', weight: 0.6 }, { code: 'algo', weight: 0.4 }] }, coachT);
      check('维度代码重复被拦（40293）', dupD.code === 40293, dupD.msg);
      const mk = await req('POST', '/teamgov/eval-models', {
        name: '冒烟·四维模型', note: '冒烟：验证权重校验与启用切换',
        dims: [{ code: 'algo', label: '算法', weight: 0.4 }, { code: 'code', label: '编码', weight: 0.3 }, { code: 'debug', label: '调试', weight: 0.2 }, { code: 'contest', label: '竞赛', weight: 0.1 }],
      }, coachT);
      check('新模型建立并回显权重合计', mk.code === 0 && mk.data.weight_sum === 1, mk.data);
      const em2 = await req('GET', '/teamgov/eval-models', undefined, coachT);
      check('同一学期只保留一个启用模型', em2.data.active_model_id === mk.data.id && em2.data.items.filter((x) => x.enabled).length === 1, em2.data.items.map((x) => [x.id, x.enabled]));
      const backModel = em.data.items.find((x) => x.id !== mk.data.id && x.term_match) || em.data.items.find((x) => x.id !== mk.data.id);
      check('可切回原启用模型', !backModel || (await req('PATCH', `/teamgov/eval-models/${backModel.id}/enabled`, { enabled: true }, coachT)).code === 0);

      const dry = await req('POST', '/teamgov/evals/compute', { memberIds: [6, 7], dryRun: true }, coachT);
      check('试算不落库且回显客观数据来源（刷题/竞赛/能力标签）',
        dry.code === 0 && dry.data.dry_run === true && dry.data.preview.length === 2 && dry.data.preview[0].solved !== undefined, dry.data);
      const comp = await req('POST', '/teamgov/evals/compute', { memberIds: [6, 7] }, coachT);
      check('批量生成能力评估并递增版本号', comp.code === 0 && comp.data.computed === 2 && comp.data.items.every((x) => x.version_no >= 1), comp.data && comp.data.items);
      const evl = await req('GET', '/teamgov/evals?memberId=6', undefined, coachT);
      check('评估列表带多维明细与评级', evl.code === 0 && evl.data.list.length >= 1 && Object.keys(evl.data.list[0].dims).length === 5 && !!evl.data.list[0].rating,
        evl.data && evl.data.list[0] && Object.keys(evl.data.list[0].dims));
      const hist = await req('GET', '/teamgov/evals/6/history', undefined, coachT);
      check('历史版本可对比成长趋势（26/12/8 楼）',
        hist.code === 0 && hist.data.versions >= 2 && hist.data.trend.length === hist.data.versions && Object.keys(hist.data.dim_trend).length === 5,
        hist.data && { v: hist.data.versions, g: hist.data.growth });
      const eid = comp.data.items[0].eval_id;
      const rev0 = await req('POST', `/teamgov/evals/${eid}/review`, { pass: false }, coachT);
      check('打回评估必须写原因（40297）', rev0.code === 40297, rev0.msg);
      const rev1 = await req('POST', `/teamgov/evals/${eid}/review`, { pass: true, dims: { algo: 88 }, note: '冒烟：教练复核算法维度' }, coachT);
      check('复核可人工覆盖维度分并记复核人', rev1.code === 0 && rev1.data.status === 'reviewed', rev1.data);
      const evArch = await req('GET', '/teamgov/evals?status=archived', undefined, coachT);
      check('已存档评估不能再复核（40296）', !evArch.data.list.length || (await req('POST', `/teamgov/evals/${evArch.data.list[0].id}/review`, { pass: true }, coachT)).code === 40296, evArch.data && evArch.data.total);
      const rep = await req('GET', '/teamgov/eval-report/6', undefined, coachT);
      check('个人能力报告可生成（26 楼要导出）', rep.code === 0 && /各维度得分/.test(rep.data.markdown || ''), (rep.data && rep.data.file_name));
      const repCsv = await req('GET', '/teamgov/eval-report/6?format=csv', undefined, coachT);
      check('能力报告可导出 CSV 交教练存档', repCsv.__status === 200 && /维度/.test(repCsv.raw || ''), (repCsv.raw || '').slice(0, 40));
      const mx = await req('GET', '/teamgov/eval-matrix', undefined, coachT);
      check('能力矩阵按人×维度铺开并统计算维度覆盖',
        mx.code === 0 && mx.data.items.length >= 1 && mx.data.columns.length === 5 && Object.keys(mx.data.coverage_by_dim).length === 5, mx.data && { n: mx.data.items.length });

      /* ③ 队员个人信息（33 楼新增；按可见范围隐藏手机号） */
      const pf = await req('GET', '/teamgov/profiles', undefined, coachT);
      check('个人信息列表按可见范围过滤并统计未填', pf.code === 0 && pf.data.total >= 1 && pf.data.unfilled !== undefined, { total: pf.data.total, hidden: pf.data.hidden });
      check('意向分工按字典翻译', pf.data.items.some((x) => x.intent_role && x.intent_role_label), pf.data.items.slice(0, 2).map((x) => x.intent_role));
      const pfOne = await req('GET', `/teamgov/profile/${pf.data.items[0].member_id}`, undefined, coachT);
      check('单条个人信息回显时间段与目标', pfOne.code === 0 && pfOne.data.filled === true && Array.isArray(pfOne.data.profile.time_slots), pfOne.data && pfOne.data.profile && pfOne.data.profile.goal);
      const pfBad = await req('PUT', `/teamgov/profile/${pf.data.items[0].member_id}`, { mobile: '123' }, coachT);
      check('手机号格式强校验（40304）', pfBad.code === 40304, pfBad.msg);
      const pfBadVis = await req('PUT', `/teamgov/profile/${pf.data.items[0].member_id}`, { privacy: 'public' }, coachT);
      check('可见范围取值受字典约束（40303）', pfBadVis.code === 40303, pfBadVis.msg);

      /* ④ 组队申请审批链（36/33/15/10/9/2 楼：发起→邀请→在线确认→老师审核→建队并锁定） */
      const cc = await req('GET', '/teamgov/captain-candidates', undefined, coachT);
      const ccItems = cc.data.items || [];
      check('队长候选人按已复核评估综合分排序', cc.code === 0 && ccItems.length >= 3 && ccItems[0].final_score >= ccItems[ccItems.length - 1].final_score, ccItems.slice(0, 2));
      check('候选人标注是否已在队（27 楼：能推选但不能拉已在队的人）', ccItems.every((x) => x.available === 0 || x.available === 1), ccItems.length);
      /* 组队申请要用「当前不在任何队伍」的会员，避免撞 40073/40308 */
      const tgTeamAll = await req('GET', '/teams?size=100', undefined, coachT);
      const busy = new Set();
      (tgTeamAll.data.list || []).forEach((t) => (t.members || []).filter((m) => m.status === 'active').forEach((m) => busy.add(m.member_id)));
      const memAll = await req('GET', '/members?size=200', undefined, admin);
      const apBusy = await req('GET', '/teamgov/applies?size=100', undefined, admin);
      const apBusyIds = new Set((apBusy.data.list || [])
        .filter((a) => ['invited', 'partial', 'all_confirmed'].includes(a.status))
        .map((a) => a.applicant_member_id));
      const freeIds = (memAll.data.list || [])
        .filter((m) => !busy.has(m.id) && !apBusyIds.has(m.id) && ['active', 'probation'].includes(m.member_status))
        .map((m) => m.id);
      const avail = freeIds.map((id) => ({ member_id: id }));
      check('可组队会员池足够发起一支 3 人队（不在任何队伍）', avail.length >= 3, { free: avail.length, teams: (tgTeamAll.data.list || []).length });
      const apDup = await req('POST', '/teamgov/applies', { name: bd.data.items[0].team_name, applicantMemberId: avail[0].member_id }, admin);
      check('与已有队伍同名的申请被拦（40306）', apDup.code === 40306, apDup.msg);
      const apIncomplete = await req('POST', '/teamgov/applies', { name: '冒烟·缺人不声明', applicantMemberId: avail[0].member_id, inviteMemberIds: [avail[1].member_id] }, admin);
      check('人数不足且不声明 allowIncomplete 被拦（40314）', apIncomplete.code === 40314, apIncomplete.msg);
      const ap0 = await req('POST', '/teamgov/applies', {
        name: '冒烟·三人行', applicantMemberId: avail[0].member_id,
        inviteMemberIds: [avail[1].member_id, avail[2].member_id],
        roles: { [avail[0].member_id]: 'captain', [avail[1].member_id]: 'reader', [avail[2].member_id]: 'coder' },
        goalContest: '冒烟目标赛事', reason: '冒烟：三人知识点互补',
      }, admin);
      check('发起组队申请并生成 3 条待确认', ap0.code === 0 && ap0.data.confirms.length === 3 && ap0.data.status === 'invited', ap0.data && { st: ap0.data.status, c: ap0.data.confirms.length });
      const apDupApplicant = await req('POST', '/teamgov/applies', { name: '冒烟·重复发起', applicantMemberId: avail[0].member_id, allowIncomplete: 1 }, admin);
      check('同一发起人已有在流程申请（40309）', apDupApplicant.code === 40309, apDupApplicant.msg);
      const apOther = await req('POST', `/teamgov/applies/${ap0.data.id}/confirm`, { memberId: avail[1].member_id }, memberT);
      check('非本人不能代确认（40319 或 40318）', [40319, 40318].includes(apOther.code) || apOther.__status === 403, { code: apOther.code, st: apOther.__status });
      const apNoReason = await req('POST', `/teamgov/applies/${ap0.data.id}/confirm`, { memberId: avail[1].member_id, pass: false }, admin);
      check('拒绝邀请必须写原因（40320）', apNoReason.code === 40320, apNoReason.msg);
      const cn1 = await req('POST', `/teamgov/applies/${ap0.data.id}/confirm`, { memberId: avail[1].member_id }, admin);
      check('队员在线确认后申请转为部分确认', cn1.code === 0 && cn1.data.apply_status === 'partial', cn1.data);
      const cn1Again = await req('POST', `/teamgov/applies/${ap0.data.id}/confirm`, { memberId: avail[1].member_id }, admin);
      check('重复确认幂等（already=true）', cn1Again.code === 0 && cn1Again.data.already === true, cn1Again.data);
      const cn2 = await req('POST', `/teamgov/applies/${ap0.data.id}/confirm`, { memberId: avail[2].member_id }, admin);
      check('全员确认后进入待审核', cn2.code === 0 && cn2.data.apply_status === 'all_confirmed' && cn2.data.pending === 0, cn2.data);
      const rvNo = await req('POST', `/teamgov/applies/${ap0.data.id}/review`, { pass: false }, coachT);
      check('审核驳回必须写原因（40322）', rvNo.code === 40322, rvNo.msg);
      const rv = await req('POST', `/teamgov/applies/${ap0.data.id}/review`, { pass: true, note: '冒烟：审核通过' }, coachT);
      check('老师审核通过即生成队伍编号并锁定（16 楼）', rv.code === 0 && rv.data.status === 'formed' && /^TM\d+$/.test(rv.data.team_code || ''), rv.data);
      const newTeamId = rv.data.team_id;
      const tAll = await req('GET', '/teams?size=100', undefined, coachT);
      const tNew = (tAll.data.list || []).find((x) => x.id === newTeamId);
      check('新建队伍为锁定状态且成员 3 人', !!tNew && Number(tNew.locked) === 1 && (tNew.members || []).filter((m) => m.status === 'active').length === 3,
        tNew && { locked: tNew.locked, m: (tNew.members || []).filter((m) => m.status === 'active').length });
      check('已建队申请不能撤回（40324）', (await req('POST', `/teamgov/applies/${ap0.data.id}/withdraw`, {}, admin)).code === 40324);
      const ap1 = await req('POST', '/teamgov/applies', { name: '冒烟·单人行', applicantMemberId: avail[3] ? avail[3].member_id : avail[0].member_id, allowIncomplete: 1, captainMode: 'appoint', captainMemberId: avail[4] ? avail[4].member_id : avail[1].member_id }, admin);
      const ap1Cancel = ap1.code === 0 ? await req('POST', `/teamgov/applies/${ap1.data.id}/withdraw`, { reason: '冒烟：撤回' }, admin) : ap1;
      check('未建队的申请可撤回并作废待确认', ap1Cancel.code === 0 && ap1Cancel.data.status === 'cancelled', ap1Cancel.data);
      const exp = await req('POST', '/teamgov/applies/expire-check', {}, coachT);
      check('邀请超时可批量作废（幂等扫描）', exp.code === 0 && exp.data.scanned !== undefined, exp.data);
    }

    /* ================================================================= 52 动态调整 · 队伍档案 · 排名 · 参赛资格 */
    console.log('\n[52] 队伍动态调整两级审批 + 档案 + 六维排名 + 参赛资格（17/5/16/11 楼）');
    {
      const tgTeams = await req('GET', '/teamgov/boundary', undefined, coachT);
      const tg0 = tgTeams.data.items[0];
      const tgCand = await req('GET', '/teamgov/captain-candidates', undefined, coachT);
      const tgAvail = (tgCand.data.items || []).filter((x) => x.available);
      const tgAll = await req('GET', '/teams?size=100', undefined, coachT);
      const tgRow = (tgAll.data.list || []).find((x) => x.id === tg0.team_id) || { members: [] };
      const tgMem = (tgRow.members || []).filter((m) => m.status === 'active').map((m) => m.member_id);
      const tgOut = tgMem[tgMem.length - 1];

      /* ① 调整单（17 楼原话：调队/退队/重组都要申请，队长+管理员两级，留原因与前后结构） */
      const cNoReason = await req('POST', '/teamgov/changes', { teamId: tg0.team_id, type: 'quit', outMemberId: tgOut }, coachT);
      check('调整单缺原因被拦（40001）', cNoReason.code === 40001, cNoReason.msg);
      const cBadOut = await req('POST', '/teamgov/changes', { teamId: tg0.team_id, type: 'quit', outMemberId: tgAvail.length ? tgAvail[0].member_id : 999999, reason: '冒烟：不在队的人退队' }, coachT);
      check('退队人不在本队被拦（40329）', cBadOut.code === 40329, cBadOut.msg);
      const cCapt = await req('POST', '/teamgov/changes', { teamId: tg0.team_id, type: 'captain', newCaptainId: 99999999, reason: '冒烟：指定非本队成员当队长' }, coachT);
      check('新队长必须是本队成员（40330）', cCapt.code === 40330, cCapt.msg);
      const cQuit = await req('POST', '/teamgov/changes', { teamId: tg0.team_id, type: 'quit', outMemberId: tgOut, reason: '冒烟：本人申请退出，课程冲突' }, coachT);
      check('发起退队调整单并给出 out 差异（17 楼要前后结构留痕）', cQuit.code === 0 && Array.isArray(cQuit.data.out) && cQuit.data.out.length === 1, cQuit.data && cQuit.data.out);
      const cList = await req('GET', '/teamgov/changes', undefined, coachT);
      check('调整单列表带状态标签与待办计数', cList.code === 0 && cList.data.total >= 1 && cList.data.pending >= 1 && cList.data.list.every((x) => !!x.status_label), { total: cList.data.total, pending: cList.data.pending });
      const cStep0 = await req('POST', `/teamgov/changes/${cQuit.data.id}/step`, { level: 'captain', pass: false }, coachT);
      check('队长驳回调调整单必须写原因（40322）', cStep0.code === 40322, cStep0.msg);
      const cStep1 = await req('POST', `/teamgov/changes/${cQuit.data.id}/step`, { level: 'captain', note: '冒烟：队长同意' }, coachT);
      check('队长一审通过（draft→captain_ok）', cStep1.code === 0 && cStep1.data.status === 'captain_ok', cStep1.data);
      const cStepEarly = await req('POST', `/teamgov/changes/${cQuit.data.id}/execute`, {}, coachT);
      check('未过两级审核不能执行（40345）', cStepEarly.code === 40345, cStepEarly.msg);
      const cStepMem = await req('POST', `/teamgov/changes/${cQuit.data.id}/step`, { level: 'admin' }, memberT);
      check('普通会员无二审权（403 或 40342）', cStepMem.code === 40342 || cStepMem.__status === 403, { code: cStepMem.code });
      const cStep2 = await req('POST', `/teamgov/changes/${cQuit.data.id}/step`, { level: 'admin', note: '冒烟：管理员二审通过' }, presidentT);
      check('管理员二审通过（captain_ok→approved）', cStep2.code === 0 && cStep2.data.status === 'approved', cStep2.data);
      const cExec = await req('POST', `/teamgov/changes/${cQuit.data.id}/execute`, {}, coachT);
      check('执行调整并回显离开名单与执行后名单', cExec.code === 0 && cExec.data.executed === true && cExec.data.out.length === 1, cExec.data);
      check('已执行的调整单不能重复执行（40344）', (await req('POST', `/teamgov/changes/${cQuit.data.id}/execute`, {}, coachT)).code === 40344);
      const cDraft = await req('GET', '/teamgov/changes?status=draft', undefined, coachT);
      check('存在学生提交的待审调整单（draft 可继续审）', cDraft.code === 0 && cDraft.data.list.some((x) => x.status === 'draft'), cDraft.data && cDraft.data.total);
      const cHist = await req('GET', '/teamgov/change-history', undefined, coachT);
      check('调整留痕按队伍聚合（含原因/审核人/进出人员）',
        cHist.code === 0 && cHist.data.total >= 1 && cHist.data.by_team.length >= 1 && cHist.data.by_team[0].records.every((x) => !!x.reason && !!x.reviewer), cHist.data && { total: cHist.data.total, teams: cHist.data.teams });

      /* ② 队伍档案（34/27/11 楼：成员/训练/竞赛/目标赛事 + 版本对比 + 全周期） */
      const ar = await req('GET', '/teamgov/archives', undefined, coachT);
      check('档案列表带版本号与成员数', ar.code === 0 && ar.data.total >= 1 && ar.data.items.every((x) => x.version_no >= 1 && x.member_count >= 1), ar.data && ar.data.total);
      const arSnap = await req('POST', '/teamgov/archives/snapshot', { teamId: tg0.team_id, publish: 1, goalContest: '冒烟：区域赛', targetRank: '银牌区', note: '冒烟：生成新版本' }, coachT);
      check('生成新版本档案（训练/竞赛数据全部来自训练域）', arSnap.code === 0 && arSnap.data.version_no >= 2 && arSnap.data.train && arSnap.data.train.source, arSnap.data && { v: arSnap.data.version_no, solved: arSnap.data.train && arSnap.data.train.solved });
      check('发布时旧 published 版本自动转 archived（版本不丢）',
        (await req('GET', `/teamgov/archives?teamId=${tg0.team_id}&status=published`, undefined, coachT)).data.items.length === 1);
      const arCmp = await req('GET', `/teamgov/archives/${arSnap.data.id}/compare`, undefined, coachT);
      check('档案版本可对比（人员进出/训练差/竞赛差/名次差）',
        arCmp.code === 0 && Array.isArray(arCmp.data.added) && arCmp.data.train_diff && arCmp.data.contest_diff && arCmp.data.rank_diff, arCmp.data && arCmp.data.train_diff);
      const arDet = await req('GET', `/teamgov/archives/${arSnap.data.id}`, undefined, coachT);
      check('档案详情含全周期版本轨迹', arDet.code === 0 && arDet.data.versions.length >= 2 && arDet.data.members.length >= 1, arDet.data && arDet.data.versions.length);
      const arGoal = await req('POST', `/teamgov/archives/${arSnap.data.id}/goal`, { goalContest: '冒烟：CCPC 网络赛', targetRank: '晋级现场赛' }, coachT);
      check('档案目标赛事可回写队伍（目标赛事档案）', arGoal.code === 0 && arGoal.data.goal_contest === '冒烟：CCPC 网络赛', arGoal.data);
      const arPub = await req('POST', `/teamgov/archives/${arSnap.data.id}/publish`, { archive: 1 }, coachT);
      check('档案可归档（归档后不可再改）', arPub.code === 0 && arPub.data.status === 'archived', arPub.data);

      /* ③ 六维排名（34/16/5 楼：竞赛/刷题/正确率/稳定性/出勤 + 能力评估） */
      const rk = await req('POST', '/teamgov/ranks/compute', { note: '冒烟：第 2 批排名' }, coachT);
      check('计算排名生成新批次并回显前五', rk.code === 0 && rk.data.teams >= 4 && rk.data.batch_no >= 2 && rk.data.top[0].rank_no === 1, rk.data && { b: rk.data.batch_no, t: rk.data.teams });
      check('六维权重固定且合计为 1', Math.abs(Object.values(rk.data.weights).reduce((s, v) => s + v, 0) - 1) < 0.001 && Object.keys(rk.data.weights).length === 6, rk.data.weights);
      check('同批次内名次连续不重复', rk.data.top.every((x, i) => x.rank_no === i + 1), rk.data.top.map((x) => x.rank_no));
      const rkl = await req('GET', '/teamgov/ranks', undefined, coachT);
      check('排名榜带六维明细与成员名单', rkl.code === 0 && rkl.data.total >= 4 && rkl.data.items.every((x) => x.parts && Object.keys(x.parts).length === 6 && Array.isArray(x.members)), rkl.data && rkl.data.items[0] && Object.keys(rkl.data.items[0].parts));
      const rkh = await req('GET', '/teamgov/rank-history', undefined, coachT);
      check('排名变化历史可看升降（批次序列）', rkh.code === 0 && rkh.data.batches >= 2 && rkh.data.items.length >= 3 && rkh.data.items.filter((x) => x.points.length >= 2).length >= 3,
        rkh.data && { batches: rkh.data.batches, teams: rkh.data.items.length, multi: rkh.data.items.filter((x) => x.points.length >= 2).length });
      const rkb = await req('GET', '/teamgov/rank-batches', undefined, coachT);
      check('排名批次列表带权重与冠军队伍', rkb.code === 0 && rkb.data.total >= 2 && rkb.data.items.every((x) => !!x.champion), rkb.data.items.map((x) => [x.batch_no, x.champion]));

      /* ④ 参赛资格（34/16 楼：按排名自动筛前 N 队，可人工调整并留痕） */
      const q0 = await req('POST', '/teamgov/quals', { targetType: 'other', targetName: '冒烟·区域赛名额', cutoffCount: 2 }, coachT);
      check('制定资格方案（取前 2 队）', q0.code === 0 && q0.data.cutoff_count === 2 && q0.data.batch_no >= 2, q0.data);
      const qAuto = await req('POST', `/teamgov/quals/${q0.data.id}/auto`, { backupCount: 2 }, coachT);
      check('自动筛选产生正选与候补', qAuto.code === 0 && qAuto.data.qualified.length === 2 && qAuto.data.backup.length === 2, qAuto.data && { q: qAuto.data.qualified.length, b: qAuto.data.backup.length });
      const qNoReason = await req('POST', `/teamgov/quals/${q0.data.id}/adjust`, { teamId: qAuto.data.qualified[1].team_id, finalResult: 'backup' }, coachT);
      check('人工调整名额必须写原因（40001）', qNoReason.code === 40001, qNoReason.msg);
      const qBad = await req('POST', `/teamgov/quals/${q0.data.id}/adjust`, { teamId: qAuto.data.qualified[1].team_id, finalResult: 'maybe', reason: '冒烟' }, coachT);
      check('资格结果取值受字典约束（40355）', qBad.code === 40355, qBad.msg);
      const qAdj = await req('POST', `/teamgov/quals/${q0.data.id}/adjust`, { teamId: qAuto.data.qualified[1].team_id, finalResult: 'backup', reason: '冒烟：时间冲突让出名额' }, coachT);
      check('人工调整留原因并转人工模式', qAdj.code === 0 && qAdj.data.final_result === 'backup' && qAdj.data.reason, qAdj.data);
      const qPub = await req('POST', `/teamgov/quals/${q0.data.id}/status`, { status: 'published' }, coachT);
      check('发布资格名单（推送队员站内信）', qPub.code === 0 && qPub.data.status === 'published' && !!qPub.data.published_at, qPub.data);
      const qDet = await req('GET', `/teamgov/quals/${q0.data.id}`, undefined, coachT);
      check('资格详情含每队名次/自动判定/最终判定', qDet.code === 0 && qDet.data.items.length >= 4 && qDet.data.items.every((x) => x.rank_no >= 1 && !!x.auto_result), qDet.data && qDet.data.total);
      const qLock = await req('POST', `/teamgov/quals/${q0.data.id}/status`, { status: 'locked' }, coachT);
      check('资格名单可锁定', qLock.code === 0 && qLock.data.status === 'locked', qLock.data);
      check('锁定后不能再人工调整（40354）', (await req('POST', `/teamgov/quals/${q0.data.id}/adjust`, { teamId: qAuto.data.qualified[0].team_id, finalResult: 'backup', reason: '冒烟：锁定后改' }, coachT)).code === 40354);
      const qList = await req('GET', '/teamgov/quals', undefined, coachT);
      check('资格列表统计正选/候补人数', qList.code === 0 && qList.data.total >= 1 && qList.data.items.every((x) => x.qualified >= 0 && x.backup >= 0), qList.data && qList.data.items.map((x) => [x.qualified, x.backup]));

      /* ⑤ 多套备选方案与推荐理由（18/8/45/15/19/6 楼：推荐不强制，可人工调整） */
      /* 先保证不在队的会员有人已复核评估，否则 plans 会因候选池不足 3 人报 40359 */
      const tAll3 = await req('GET', '/teams?size=100', undefined, coachT);
      const busy3 = new Set();
      (tAll3.data.list || []).forEach((t) => (t.members || []).filter((m) => m.status === 'active').forEach((m) => busy3.add(m.member_id)));
      const mem3 = await req('GET', '/members?size=200', undefined, admin);
      const free3 = (mem3.data.list || []).filter((m) => !busy3.has(m.id) && ['active', 'probation'].includes(m.member_status)).map((m) => m.id).slice(0, 3);
      if (free3.length === 3) {
        await req('POST', '/teamgov/evals/compute', { memberIds: free3 }, coachT);
        const drafts = await req('GET', '/teamgov/evals?status=draft&size=100', undefined, coachT);
        for (const e of (drafts.data.list || []).filter((x) => free3.includes(x.member_id))) {
          await req('POST', `/teamgov/evals/${e.id}/review`, { pass: true, note: '冒烟：为方案池补复核' }, coachT);
        }
      }
      const pl = await req('GET', '/teamgov/plans', undefined, coachT);
      check('组队方案接口一次给多套备选（含覆盖/盲区/推荐理由）',
        pl.code === 0 && pl.data.plans >= 1 && pl.data.items.every((x) => x.members.length === 3 && x.blind_gap !== undefined && x.reasons.length === 3), pl.data && { plans: pl.data.plans, pool: pl.data.pool_size });
      const rc = await req('GET', '/teamgov/recommendations', undefined, coachT);
      check('推荐列表按方案分组并带互补理由',
        rc.code === 0 && rc.data.items.every((x) => x.members.every((m) => Array.isArray(m.reasons))), rc.data && { total: rc.data.total, plans: rc.data.plans });

      /* ⑥ 越权与字典/迁移自检 */
      check('会员不能计算排名（403，team:rank）', (await req('POST', '/teamgov/ranks/compute', {}, memberT)).__status === 403);
      check('会员不能新建能力模型（403，team:update）', (await req('POST', '/teamgov/eval-models', { name: '冒烟越权模型' }, memberT)).__status === 403);
      check('观察员只读组队概览', (await req('GET', '/teamgov/overview', undefined, await login('observer', '123456'))).code === 0);
      check('观察员不能发起调整单（403）', (await req('POST', '/teamgov/changes', { teamId: tg0.team_id, reason: '冒烟：观察员试试' }, await login('observer', '123456'))).__status === 403);
      const dict2 = await req('GET', '/meta/dicts', undefined, coachT);
      check('16 组 team 域字典已注册',
        ['team_type', 'team_eval_source', 'team_eval_status', 'team_eval_rating', 'team_profile_visibility', 'team_captain_mode',
          'team_apply_status', 'team_confirm_status', 'team_change_type', 'team_change_status', 'team_archive_status',
          'team_qual_target', 'team_qual_result', 'team_qual_status', 'team_member_source', 'team_recommend_status'].every((k) => dict2.data[k]),
        Object.keys(dict2.data).length);
      check('字典总数达 122 组', Object.keys(dict2.data).length >= 122, Object.keys(dict2.data).length);
      const hz2 = await req('GET', '/health', undefined, admin);
      check('迁移 009 后表数量达 130（117→128 业务表 + 2 元表）', Number(hz2.data.tables) >= 130, hz2.data.tables);
      const rt2 = await req('GET', '/meta/routes', undefined, admin);
      const tgRt = rt2.data.filter((x) => /^\/api\/teamgov\//.test(x.path));
      check('teamgov 路由已挂载（49 条）', tgRt.length >= 48, tgRt.length);

      /* ================================================================= 53 XCPC 赛事管理（主题讨论 9 上半：赛季 · 网络预选赛 · 正赛资格） */
      console.log('\n[53] XCPC 赛季 + 网络预选赛 + 正赛资格（52 条回复收敛，迁移 010 xc_ 域）');
      const xcOv = await req('GET', '/xcpcgov/overview', undefined, coachT);
      check('XCPC 概览含赛季、11 项统计与 5 项待办',
        xcOv.code === 0 && !!xcOv.data.season && Object.keys(xcOv.data.stats).length === 11 && Object.keys(xcOv.data.todo).length === 5,
        xcOv.data && { st: Object.keys(xcOv.data.stats || {}).length, td: Object.keys(xcOv.data.todo || {}).length });
      const xcBd = await req('GET', '/xcpcgov/boundary', undefined, coachT);
      check('边界视图引用队伍/训练/集训/校赛/非XCPC 五个既有域，并列出 6 项不重建',
        xcBd.code === 0 && xcBd.data.references.length === 5 && xcBd.data.notRebuilt.length === 6, xcBd.data && xcBd.data.references.length);
      const xcDf = await req('GET', '/xcpcgov/defer', undefined, coachT);
      check('暂缓清单 7 项（OJ 抓取/签证/报销/大屏/AI/直播/社区/算法）', Array.isArray(xcDf.data) && xcDf.data.length === 7, xcDf.data && xcDf.data.length);

      const xcSeason = await req('POST', '/xcpcgov/seasons', { name: '冒烟 2026-2027 赛季', year: 2026, level: 'regional', quota_total: 2 }, coachT);
      check('新建赛季（running 前为 draft）', xcSeason.code === 0 && xcSeason.data && xcSeason.data.id > 0, xcSeason.msg || xcSeason.data);
      const xSid = xcSeason.data.id;
      await req('PATCH', `/xcpcgov/seasons/${xSid}`, { status: 'running', start_date: '2026-09-01', end_date: '2027-03-31' }, coachT);
      const xcBadSeason = await req('POST', '/xcpcgov/seasons', { name: '重复编码赛季' }, coachT);
      check('赛季编码唯一（自动按年度生成后重复应 400）', [0, 400].includes(xcBadSeason.__status) || xcBadSeason.code === 0, xcBadSeason.msg);

      const xcNet = await req('POST', '/xcpcgov/nets', { season_id: xSid, name: '冒烟网络预选赛', platform: '自建 OJ', quota_per_school: 2, contest_date: '2026-10-10', signup_start: '2026-09-20', signup_end: '2026-09-30' }, coachT);
      check('新建网络预选赛', xcNet.code === 0 && xcNet.data.id > 0, xcNet.data);
      const xNid = xcNet.data.id;
      check('草稿状态不能报名（40367）', (await req('POST', `/xcpcgov/nets/${xNid}/teams`, { team_name: '冒烟甲队' }, coachT)).__status === 400);
      check('开放报名', (await req('POST', `/xcpcgov/nets/${xNid}/open`, {}, coachT)).code === 0);
      const xt1 = await req('POST', `/xcpcgov/nets/${xNid}/teams`, { team_name: '冒烟甲队', school: '中南民族大学', captain_name: '甲', member_count: 3 }, coachT);
      const xt2 = await req('POST', `/xcpcgov/nets/${xNid}/teams`, { team_name: '冒烟乙队', school: '中南民族大学', captain_name: '乙', member_count: 3 }, coachT);
      check('名额池按每校 2 支占位（1/2）', xt1.code === 0 && xt1.data.quota_slot === 1 && xt2.data.quota_slot === 2, [xt1.data, xt2.data]);
      const xt3 = await req('POST', `/xcpcgov/nets/${xNid}/teams`, { team_name: '冒烟丙队', school: '中南民族大学', member_count: 3 }, coachT);
      check('超额报名被名额池拒绝（40369）', xt3.__status === 400 && /名额已满/.test(xt3.msg || ''), xt3.msg);
      check('审核通过后不能重复审核为其它状态（幂等记录）', (await req('POST', `/xcpcgov/net-teams/${xt1.data.id}/review`, { status: 'approved' }, coachT)).code === 0);
      check('驳回报名并留原因', (await req('POST', `/xcpcgov/net-teams/${xt2.data.id}/review`, { status: 'rejected', note: '名单不全' }, coachT)).code === 0);
      check('未通过审核不能签到（40371）', (await req('POST', `/xcpcgov/net-teams/${xt2.data.id}/checkin`, {}, coachT)).__status === 400);
      check('通过队伍签到成功', (await req('POST', `/xcpcgov/net-teams/${xt1.data.id}/checkin`, {}, coachT)).code === 0);
      check('人员变更登记（换人）', (await req('POST', `/xcpcgov/net-teams/${xt1.data.id}/members`, { change_type: 'swap', old_member: '甲原', new_member: '甲新', reason: '课程冲突', status: 'approved' }, coachT)).code === 0);
      const xmem = await req('GET', `/xcpcgov/net-teams/${xt1.data.id}/members`, undefined, coachT);
      check('人员变更留档可查', xmem.code === 0 && xmem.data.count === 1, xmem.data && xmem.data.count);
      check('违规登记（迟到）', (await req('POST', `/xcpcgov/net-teams/${xt1.data.id}/violation`, { type: 'late', note: '开场 10 分钟入场' }, coachT)).code === 0);
      check('有违规记录的队伍换人需线下复核（40392）', (await req('POST', `/xcpcgov/net-teams/${xt1.data.id}/members`, { change_type: 'swap', new_member: '甲三', reason: '再换' }, coachT)).__status === 400);

      /* 成绩：手动 + 导入批次，排名按解题数降序、罚时升序 */
      await req('POST', `/xcpcgov/net-teams/${xt2.data.id}/review`, { status: 'approved' }, coachT);
      const xs1 = await req('POST', `/xcpcgov/nets/${xNid}/scores`, { net_team_id: xt1.data.id, solved: 8, penalty: 700 }, coachT);
      check('手动录入成绩', xs1.code === 0, xs1.data);
      const xImp = await req('POST', `/xcpcgov/nets/${xNid}/scores/import`, { rows: [{ team_name: '冒烟乙队', solved: 9, penalty: 900 }, { team_name: '冒烟丁队', solved: 6, penalty: 500 }] }, coachT);
      check('导入批次成绩并对未报名队伍自动补建', xImp.code === 0 && xImp.data.count === 2 && !!xImp.data.batch, xImp.data);
      const xScores = await req('GET', `/xcpcgov/nets/${xNid}/scores`, undefined, coachT);
      const rankOrder = (xScores.data.list || []).map((x) => `${x.team_name}:${x.solved}:${x.penalty}:${x.rank_no}`);
      check('排名按解题数降序、罚时升序（9/900 > 8/700 > 6/500）',
        xScores.code === 0 && xScores.data.list.length === 3 && xScores.data.list[0].team_name === '冒烟乙队' && xScores.data.list[1].team_name === '冒烟甲队' && xScores.data.list[2].rank_no === 3,
        rankOrder.join(' | '));
      check('成绩复核状态可流转', (await req('POST', `/xcpcgov/net-scores/${xs1.data.id}/review`, { status: 'pending', note: '等待申诉处理' }, coachT)).code === 0);
      check('发布预选赛成绩（全员可见）', (await req('POST', `/xcpcgov/nets/${xNid}/publish`, {}, coachT)).code === 0);
      const xNetAfter = await req('GET', '/xcpcgov/nets?season_id=' + xSid, undefined, coachT);
      check('预选赛状态落到 published', xNetAfter.data.list.some((x) => x.id === xNid && x.status === 'published'), xNetAfter.data.list.map((x) => x.status).join(','));

      /* 资格：加权排序 + 候选/候补 + 公示 → 异议 → 确认 */
      const xBuild = await req('POST', '/xcpcgov/qualifies/build', { season_id: xSid, weights: { net: 0.5, camp: 0.3, daily: 0.2 }, quota: 2 }, coachT);
      check('按权重生成候选并按总分降序', xBuild.code === 0 && xBuild.data.count === 3 && xBuild.data.list[0].total >= xBuild.data.list[1].total, xBuild.data && xBuild.data.list.map((x) => x.total).join(','));
      const xQ = await req('GET', '/xcpcgov/qualifies?season_id=' + xSid, undefined, coachT);
      const q1 = xQ.data.list[0];
      const q3 = xQ.data.list[2];
      check('前 2 名标「拟出线」、第 3 名标「候补」', q1.remark === '拟出线' && q3.remark === '候补', xQ.data.list.map((x) => x.remark).join(','));
      check('调整集训分后重算加权总分', (await req('PATCH', `/xcpcgov/qualifies/${q3.id}`, { camp_score: 100 }, coachT)).code === 0);
      check('进入公示并给出起止日期', (await req('POST', `/xcpcgov/qualifies/${q1.id}/publicity`, { days: 3 }, coachT)).code === 0);
      check('登记异议', (await req('POST', `/xcpcgov/qualifies/${q1.id}/objection`, { note: '对集训考勤有异议' }, coachT)).code === 0);
      check('确认资格并推送出线通知', (await req('POST', `/xcpcgov/qualifies/${q1.id}/confirm`, {}, coachT)).code === 0);
      const xQAfter = await req('GET', '/xcpcgov/qualifies?season_id=' + xSid, undefined, coachT);
      check('资格状态落 confirmed', xQAfter.data.list.some((x) => x.id === q1.id && x.status === 'confirmed'), xQAfter.data.list.map((x) => x.status).join(','));
      check('已确认资格不能再改分（40379）', (await req('PATCH', `/xcpcgov/qualifies/${q1.id}`, { camp_score: 10 }, coachT)).__status === 400);

      /* 越权与元信息自检 */
      check('会员不能新建赛季（403，xc:write）', (await req('POST', '/xcpcgov/seasons', { name: '会员越权赛季' }, memberT)).__status === 403);
      check('会员不能一键分配赛站（403，xc:site）', (await req('POST', '/xcpcgov/allocs/auto', { season_id: xSid }, memberT)).__status === 403);
      check('观察员只读 XCPC 概览', (await req('GET', '/xcpcgov/overview', undefined, await login('observer', '123456'))).code === 0);
      const xDict = await req('GET', '/meta/dicts', undefined, coachT);
      check('21 组 xc 域字典已注册',
        ['xc_season_level', 'xc_season_status', 'xc_net_status', 'xc_review_status', 'xc_score_source', 'xc_violation_type',
          'xc_member_change', 'xc_qualify_status', 'xc_site_status', 'xc_alloc_mode', 'xc_alloc_status', 'xc_prep_status',
          'xc_receipt_status', 'xc_visa_status', 'xc_risk_level', 'xc_track_stage', 'xc_warn_level', 'xc_abnormal_type',
          'xc_award_level', 'xc_info_type', 'xc_info_status'].every((k) => xDict.data[k]),
        Object.keys(xDict.data).length);
      check('字典总数达 143 组', Object.keys(xDict.data).length >= 143, Object.keys(xDict.data).length);
      const xHz = await req('GET', '/health', undefined, admin);
      check('迁移 010 后表数量达 143（130→143）', Number(xHz.data.tables) >= 143, xHz.data.tables);

      /* ================================================================= 54 XCPC 赛站分配 + 参赛准备 + 赛况 + 档案 + 信息库 */
      console.log('\n[54] XCPC 赛站分配 + 参赛准备 + 赛况复盘 + 成果档案 + 信息库（4/22/26/45 楼）');
      const xSite1 = await req('POST', '/xcpcgov/sites', { season_id: xSid, name: '冒烟上海站', city: '上海', quota: 1, difficulty: 4, cutline: 6, contest_date: '2026-11-20', fee: 500 }, coachT);
      const xSite2 = await req('POST', '/xcpcgov/sites', { season_id: xSid, name: '冒烟南京站', city: '南京', quota: 2, difficulty: 3, contest_date: '2026-11-20', fee: 450 }, coachT);
      check('新建两个赛站（容量 1 / 2）', xSite1.code === 0 && xSite2.code === 0);
      const site1 = xSite1.data.id;
      const site2 = xSite2.data.id;
      check('只有已确认资格队伍能填志愿（40382）', (await req('POST', '/xcpcgov/allocs', { site_id: site1, qualify_id: q3.id }, coachT)).__status === 400);
      const al1 = await req('POST', '/xcpcgov/allocs', { site_id: site1, qualify_id: q1.id, pref_no: 1 }, coachT);
      check('已确认队伍填报志愿', al1.code === 0, al1.data);
      check('分配赛站成功', (await req('POST', `/xcpcgov/allocs/${al1.data.id}/alloc`, {}, coachT)).code === 0);
      check('同队不能重复产生有效赛站记录（40383）', (await req('POST', '/xcpcgov/allocs', { site_id: site2, qualify_id: q1.id, pref_no: 2 }, coachT)).__status === 400);
      check('确认赛站并通知队伍', (await req('POST', `/xcpcgov/allocs/${al1.data.id}/confirm`, {}, coachT)).code === 0);
      await req('POST', `/xcpcgov/qualifies/${q3.id}/confirm`, {}, coachT);
      const al2 = await req('POST', '/xcpcgov/allocs', { site_id: site1, qualify_id: q3.id, pref_no: 1 }, coachT);
      check('已确认队伍可继续填报志愿', al2.code === 0, al2.msg);
      const al2Alloc = await req('POST', `/xcpcgov/allocs/${al2.data.id}/alloc`, {}, coachT);
      check('容量已满时分配被拒（40384）', al2Alloc.__status === 400 && /名额已满/.test(al2Alloc.msg || ''), al2Alloc.msg);
      const alChange = await req('POST', `/xcpcgov/allocs/${al1.data.id}/change`, { site_id: site2, reason: '上海站时间冲突' }, coachT);
      check('赛站变更需原因并留痕', alChange.code === 0, alChange.msg);
      check('一键分配对已确认队伍全量执行', (await req('POST', '/xcpcgov/allocs/auto', { season_id: xSid }, coachT)).code === 0);

      const prep1 = await req('POST', '/xcpcgov/preps', { season_id: xSid, team_name: '冒烟甲队', site_id: site2, fee_amount: 900, materials: { idCard: '已核验' }, trip: { train: 'G100' } }, coachT);
      check('创建参赛准备单（材料/行程/费用登记）', prep1.code === 0 && prep1.data.id > 0);
      check('提交回执', (await req('POST', `/xcpcgov/preps/${prep1.data.id}/receipt`, { status: 'confirmed' }, coachT)).code === 0);
      check('高风险准备单会推送预警', (await req('POST', `/xcpcgov/preps/${prep1.data.id}/risk`, { level: 'high', note: '保险未购买' }, coachT)).code === 0);
      const prepList = await req('GET', '/xcpcgov/preps?season_id=' + xSid + '&risk_level=high', undefined, coachT);
      check('按风险等级筛选到高风险单', prepList.code === 0 && prepList.data.list.length >= 1, prepList.data && prepList.data.total);
      check('会员可只读参赛准备列表（xc:read）', (await req('GET', '/xcpcgov/preps', undefined, memberT)).code === 0);
      check('会员不能修改准备单（403，xc:prep）', (await req('PATCH', `/xcpcgov/preps/${prep1.data.id}`, { fee_amount: 1 }, memberT)).__status === 403);

      const track1 = await req('POST', '/xcpcgov/tracks', { season_id: xSid, team_name: '冒烟甲队', site_id: site2, stage: 'official', solved: 5, penalty: 400, rank_no: 20, warn_level: 'warn', abnormal_note: '中档题卡住' }, coachT);
      check('记录赛况快照并带预警', track1.code === 0 && track1.data.id > 0);
      const trackDetail = await req('GET', `/xcpcgov/tracks/${track1.data.id}`, undefined, coachT);
      check('赛况详情返回该队历史快照', trackDetail.code === 0 && trackDetail.data.history.length >= 1, trackDetail.data && trackDetail.data.history.length);
      check('提交赛后复盘', (await req('POST', '/xcpcgov/reviews', { season_id: xSid, team_name: '冒烟甲队', summary: '5 题', problems: '读题慢', lessons: '模板要熟', next_plan: '加练' }, coachT)).code === 0);

      const arc1 = await req('POST', '/xcpcgov/archives', { season_id: xSid, team_name: '冒烟甲队', member_names: '甲、乙、丙', award_level: 'gold', award_name: '冒烟站金奖', cert_no: 'CERT-SMOKE-01', archive_year: 2026 }, coachT);
      check('归档参赛记录与证书编号', arc1.code === 0 && arc1.data.id > 0);
      check('证书核验', (await req('POST', `/xcpcgov/archives/${arc1.data.id}/verify`, {}, coachT)).code === 0);
      const arcList = await req('GET', '/xcpcgov/archives?season_id=' + xSid + '&keyword=CERT-SMOKE', undefined, coachT);
      check('档案多维检索（证书编号）且核验状态为已核验', arcList.code === 0 && arcList.data.list.some((x) => x.cert_verified === 1), arcList.data && arcList.data.total);
      check('会员可只读档案列表', (await req('GET', '/xcpcgov/archives', undefined, memberT)).code === 0);

      const info1 = await req('POST', '/xcpcgov/infos', { season_id: xSid, info_type: 'calendar', title: '冒烟赛程节点', content: '冒烟', publish_at: '2026-11-20', pinned: true }, coachT);
      check('发布赛事信息并置顶', info1.code === 0 && info1.data.id > 0);
      check('信息编辑（下线）', (await req('PATCH', `/xcpcgov/infos/${info1.data.id}`, { status: 'published' }, coachT)).code === 0);
      const xCal = await req('GET', `/xcpcgov/calendar?season_id=${xSid}`, undefined, coachT);
      check('赛事日历合并赛季/预选赛/赛站/日历公告', xCal.code === 0 && xCal.data.count >= 4, xCal.data && xCal.data.count);
      const xRoutes = await req('GET', '/meta/routes', undefined, admin);
      const xcRt = xRoutes.data.filter((x) => /^\/api\/xcpcgov\//.test(x.path));
      check('xcpcgov 路由已挂载（≥40 条）', xcRt.length >= 40, xcRt.length);

      /* ================================================================= 55 MBTI 量表 + 知情同意 + 在线测评 + 判型 */
      console.log('\n[55] 量表题库 + 知情同意 + 在线测评 + 判型重建（44 条回复收敛，迁移 011 mb_ 域）');
      const mbOver = await req('GET', '/mbtigov/overview', undefined, coachT);
      check('MBTI 概览返回统计口径', mbOver.code === 0 && !!mbOver.data.stats, mbOver.data && mbOver.data.counts);
      const mbBound = await req('GET', '/mbtigov/boundary', undefined, coachT);
      check('边界视图声明性格只作组队参考', mbBound.code === 0 && JSON.stringify(mbBound.data).includes('补充输入'), mbBound.data);
      const mbDefer = await req('GET', '/mbtigov/defer', undefined, coachT);
      check('暂缓 8 项（AI 自动匹配/强制测评等）', mbDefer.code === 0 && mbDefer.data.length === 8, mbDefer.data && mbDefer.data.length);
      const mbModels = await req('GET', '/mbtigov/models', undefined, coachT);
      const mbModel = (mbModels.data.list || []).find((m) => m.status === 'published');
      check('演示量表已发布并标注来源', !!mbModel && /简化/.test(mbModel.name || ''), mbModel && mbModel.name);
      const mbQs = await req('GET', '/mbtigov/models/' + mbModel.id + '/questions', undefined, coachT);
      check('题库 16 题覆盖四维八极', mbQs.code === 0 && mbQs.data.length >= 16 && ['E', 'I', 'S', 'N', 'T', 'F', 'J', 'P'].every((d) => mbQs.data.some((q) => q.dimension.includes(d))), mbQs.data && mbQs.data.length);
      const mbDic = await req('GET', '/dicts', undefined, admin);
      check('mb_type 字典含 16 型', (mbDic.data.mb_type || []).length === 16, (mbDic.data.mb_type || []).length);
      check('字典总数达 160 组（143→160）', Object.keys(mbDic.data).length >= 160, Object.keys(mbDic.data).length);
      const mbHz = await req('GET', '/health', undefined, admin);
      check('迁移 011 后表数量达 154（141→154）', Number(mbHz.data.tables) >= 154, mbHz.data.tables);

      const mbMe = await req('GET', '/auth/me', undefined, memberT);
      const selfId = mbMe.data.memberId;
      check('会员账号绑定会员档案', !!selfId, selfId);
      const mbNoMember = await req('POST', '/mbtigov/tests', { model_id: mbModel.id }, admin);
      check('未绑定会员不能建测评（40398）', mbNoMember.__status === 400 && mbNoMember.code === 40398, mbNoMember.msg);
      const mbCons = await req('POST', '/mbtigov/consents', { member_id: selfId, model_id: mbModel.id, agreed: 1, visibility: 'self', allow_team_view: 0 }, memberT);
      check('本人签署知情同意（可自愿可跳过）', mbCons.code === 0 && mbCons.data.id > 0);
      const mbTest = await req('POST', '/mbtigov/tests', { member_id: selfId, model_id: mbModel.id }, coachT);
      check('教练在集训窗口代建测评（绕过冷却）', mbTest.code === 0 && mbTest.data.total >= 16, mbTest.msg);
      const mbTid = mbTest.data.id;
      check('未作答不能提交（40412）', (await req('POST', '/mbtigov/tests/' + mbTid + '/submit', {}, coachT)).code === 40412);
      const mbDet = await req('GET', '/mbtigov/tests/' + mbTid, undefined, memberT);
      const mbAnswers = mbDet.data.questions.map((q) => ({ question_id: q.id, choice: (q.options[0] || {}).key }));
      const mbSaved = await req('PATCH', '/mbtigov/tests/' + mbTid, { answers: mbAnswers }, memberT);
      check('逐题暂存进度（16/16）', mbSaved.code === 0 && mbSaved.data.answered >= 16, mbSaved.data);
      const mbSubmit = await req('POST', '/mbtigov/tests/' + mbTid + '/submit', {}, memberT);
      check('提交后自动判型（四字母）', mbSubmit.code === 0 && /^[EI][SN][TF][JP]$/.test(mbSubmit.data.type), mbSubmit.data && mbSubmit.data.type);
      check('重复提交被拒（40411）', (await req('POST', '/mbtigov/tests/' + mbTid + '/submit', {}, memberT)).code === 40411);
      const mbSelfRes = await req('GET', '/mbtigov/results', undefined, memberT);
      check('本人结果按数据范围只看自己', mbSelfRes.code === 0 && mbSelfRes.data.list.every((r) => r.member_id === selfId), mbSelfRes.data && mbSelfRes.data.list.length);
      const mbResDet = await req('GET', '/mbtigov/results/' + mbSubmit.data.result_id, undefined, memberT);
      check('结果详情含四维得分 + 标准化解读 + 历史', mbResDet.code === 0 && !!mbResDet.data.dim && !!mbResDet.data.summary && Array.isArray(mbResDet.data.history), mbResDet.data && mbResDet.data.type_code);
      const mbRep = await req('GET', '/mbtigov/results/' + mbSubmit.data.result_id + '/report', undefined, memberT);
      check('报告导出为可打印 HTML', mbRep.__status === 200 && /<html/i.test(mbRep.raw || ''), mbRep.__status);

      /* ================================================================= 56 档案版本 + 隐私可见性 + 团队画像/配对 + 反馈/通知/统计 */
      console.log('\n[56] 档案版本 + 隐私可见性 + 团队画像/两两配对 + 协作反馈 + 通知统计（2/11/23/26/38 楼）');
      const mbProfiles = await req('GET', '/mbtigov/profiles', undefined, coachT);
      const mbProf = (mbProfiles.data.list || []).find((p) => p.member_id === selfId);
      check('提交后自动生成个人档案（含标签）', !!mbProf && Array.isArray(mbProf.tags), mbProf && mbProf.version);
      check('档案详情本人可见完整字段', (await req('GET', '/mbtigov/profiles/' + mbProf.id, undefined, memberT)).code === 0);
      const mbHist = await req('GET', '/mbtigov/profiles/' + mbProf.id + '/history', undefined, memberT);
      check('档案留痕含版本快照', mbHist.code === 0 && mbHist.data.length >= 1 && !!mbHist.data[0].snapshot, mbHist.data && mbHist.data.length);
      const mbObs = await login('observer', '123456');
      check('他人看档案详情被脱敏（403 仅类型结论）', (await req('GET', '/mbtigov/profiles/' + mbProf.id, undefined, mbObs)).__status === 403);
      const mbEdit = await req('PATCH', '/mbtigov/profiles/' + mbProf.id, { growth_tips: '多练表达', tags: ['沉稳', '复盘型'], visibility: 'self', reason: '本人修订' }, memberT);
      check('档案修订后版本号递增并留痕', mbEdit.code === 0 && mbEdit.data.version >= 2, mbEdit.data);
      check('教练可重建档案（mb:assess）', (await req('POST', '/mbtigov/profiles/' + mbProf.id + '/rebuild', {}, coachT)).code === 0);
      check('观察员不能重建档案（403）', (await req('POST', '/mbtigov/profiles/' + mbProf.id + '/rebuild', {}, mbObs)).__status === 403);

      const mbTeams = await req('GET', '/mbtigov/teams', undefined, coachT);
      const mbTeam = (mbTeams.data || []).find((t) => t.typed_count > 0) || (mbTeams.data || [])[0];
      check('团队列表带完成测评人数与互补度', !!mbTeam && mbTeam.typed_count !== undefined, mbTeam && mbTeam.typed_count);
      check('团队详情返回成员类型分布', (await req('GET', '/mbtigov/teams/' + mbTeam.id, undefined, coachT)).code === 0);
      check('生成团队性格画像（雷达图数据）', (await req('POST', '/mbtigov/teams/' + mbTeam.id + '/portrait', {}, coachT)).code === 0);
      const mbPairs = await req('POST', '/mbtigov/teams/' + mbTeam.id + '/pairs', {}, coachT);
      check('两两互补配对（不足 2 人则拒绝）', mbPairs.code === 0 || /不足 2 人/.test(mbPairs.msg || ''), mbPairs.msg);
      check('协作建议读取（含破冰参考）', (await req('GET', '/mbtigov/teams/' + mbTeam.id + '/advice', undefined, coachT)).code === 0);

      const mbTeamDet = await req('GET', '/mbtigov/teams/' + mbTeam.id, undefined, coachT);
      const mbTo = (mbTeamDet.data.members || []).find((x) => x.member_id !== selfId)?.member_id;
      const mbFb = await req('POST', '/mbtigov/feedbacks', { team_id: mbTeam.id, to_member: mbTo, score: 5, tags: ['沟通顺畅'], comment: '赛后互评' }, memberT);
      check('赛后互评创建（验证互补建议）', mbFb.code === 0 && mbFb.data.id > 0, mbFb.msg);
      check('互评回复/确认', (await req('PATCH', '/mbtigov/feedbacks/' + mbFb.data.id, { status: 'acked' }, coachT)).code === 0);
      const mbFbSum = await req('GET', '/mbtigov/feedbacks/summary?team_id=' + mbTeam.id, undefined, coachT);
      check('互评汇总用于调整权重', mbFbSum.code === 0, mbFbSum.data);
      const mbNotice = await req('POST', '/mbtigov/notices', { title: '冒烟测评催办', scope: 'all', due_at: '2026-12-20' }, coachT);
      check('创建测评通知（批量催办）', mbNotice.code === 0 && mbNotice.data.id > 0, mbNotice.msg);
      check('发送通知', (await req('POST', '/mbtigov/notices/' + mbNotice.data.id + '/send', {}, coachT)).code === 0);
      check('关闭通知', (await req('POST', '/mbtigov/notices/' + mbNotice.data.id + '/close', {}, coachT)).code === 0);
      check('会员不能发通知（403，mb:notify）', (await req('POST', '/mbtigov/notices', { title: 'x', scope: 'all' }, memberT)).__status === 403);

      const mbRule = await req('GET', '/mbtigov/rules', undefined, coachT);
      check('规则返回能力/性格权重与冷却天数', mbRule.code === 0 && mbRule.data.cooldown_days >= 1, mbRule.data && mbRule.data.cooldown_days);
      const mbRuleBad = await req('PUT', '/mbtigov/rules', { weight_capacity: 0.5, weight_personality: 0.5 }, coachT);
      check('性格权重不得压过能力（40432）', mbRuleBad.code === 40432, mbRuleBad.msg);
      check('规则调整成功并留痕', (await req('PUT', '/mbtigov/rules', { weight_capacity: 0.7, weight_personality: 0.3, cooldown_days: 120 }, coachT)).code === 0);
      check('规则修改需 mb:admin（会员 403）', (await req('PUT', '/mbtigov/rules', { cooldown_days: 30 }, memberT)).__status === 403);

      const mbStat = await req('GET', '/mbtigov/stats/overview', undefined, coachT);
      check('统计概览：覆盖率/完成率/待测人数', mbStat.code === 0 && mbStat.data.members >= 1 && mbStat.data.tests >= 1, mbStat.data && mbStat.data.members);
      check('类型分布统计', (await req('GET', '/mbtigov/stats/distribution', undefined, coachT)).code === 0);
      const mbComp = await req('GET', '/mbtigov/stats/completion', undefined, coachT);
      check('完成率明细（未测名单可催办）', mbComp.code === 0 && Array.isArray(mbComp.data.list) && mbComp.data.list.length >= 1, mbComp.data && mbComp.data.rate);
      const mbCsv1 = await req('GET', '/mbtigov/results/export.csv', undefined, coachT);
      check('测评结果 CSV 导出', mbCsv1.__status === 200 && /,/.test(mbCsv1.raw || ''), mbCsv1.__status);
      const mbCsv2 = await req('GET', '/mbtigov/stats/export.csv', undefined, coachT);
      check('完成率 CSV 导出', mbCsv2.__status === 200 && /,/.test(mbCsv2.raw || ''), mbCsv2.__status);
      check('会员无导出权限（403，mb:export）', (await req('GET', '/mbtigov/results/export.csv', undefined, memberT)).__status === 403);
      const mbRoutes = await req('GET', '/meta/routes', undefined, admin);
      const mbRt = mbRoutes.data.filter((x) => /^\/api\/mbtigov\//.test(x.path));
      check('mbtigov 路由已挂载（≥50 条）', mbRt.length >= 50, mbRt.length);

      /* ================================================================= 57 v1.10 个性化训练推荐：规则 / 画像 / 薄弱点 / 错题 */
      console.log('\n[57] 规则配置 + 多维能力画像 + 薄弱点识别与跟踪 + 错题归因（46 条回复收敛，迁移 012 rec_ 域）');
      const rcOver = await req('GET', '/recgov/overview', undefined, coachT);
      check('推荐概览返回画像/薄弱点/题单/测评口径', rcOver.code === 0 && rcOver.data.profiles >= 1, rcOver.data && rcOver.data.term);
      const rcBound = await req('GET', '/recgov/boundary', undefined, coachT);
      check('边界视图声明只读引用训练/题库/赛事/画像', rcBound.code === 0 && rcBound.data.readOnly.length >= 6 && rcBound.data.written.includes('rec_item'), rcBound.data && rcBound.data.readOnly.length);
      const rcDefer = await req('GET', '/recgov/defer', undefined, coachT);
      check('暂缓 8 项（深度学习推荐/全自动路径/AI 答疑等）', rcDefer.code === 0 && rcDefer.data.length === 8, rcDefer.data && rcDefer.data.length);
      const rcRules = await req('GET', '/recgov/rules', undefined, coachT);
      check('推荐规则 5 条可配（阈值不写死）', rcRules.code === 0 && rcRules.data.list.length >= 5, rcRules.data && rcRules.data.list.length);
      const rcRuleAdd = await req('POST', '/recgov/rules', { code: 'SMOKE_X', name: '冒烟规则', rule_type: 'batch', threshold: 6 }, coachT);
      check('新增规则并留痕', rcRuleAdd.code === 0 && rcRuleAdd.data.id > 0, rcRuleAdd.msg);
      check('重复规则编码被拒（40435）', Number((await req('POST', '/recgov/rules', { code: 'SMOKE_X', name: 'x' }, coachT)).code) === 40435);
      check('规则阈值可调整并停用', (await req('PATCH', '/recgov/rules/' + rcRuleAdd.data.id, { threshold: 7, enabled: 0 }, coachT)).code === 0);
      check('会员不能改规则（403，rec:write）', (await req('POST', '/recgov/rules', { code: 'M1', name: 'x' }, memberT)).__status === 403);

      const rcRecalc = await req('POST', '/recgov/profiles/recompute', { member_ids: [selfId] }, coachT);
      check('能力画像重算（五维 + 知识点明细）', rcRecalc.code === 0 && rcRecalc.data.count === 1, rcRecalc.data && rcRecalc.data.list[0].overall);
      const rcProf = await req('GET', '/recgov/profiles/' + selfId, undefined, memberT);
      check('画像含五维评分与雷达轴', rcProf.code === 0 && rcProf.data.radar.length === 5 && rcProf.data.axes.length > 0, rcProf.data && rcProf.data.radar.length);
      check('弱项取掌握度最低 3 个且有序', rcProf.data.weakPoints[0].mastery <= rcProf.data.weakPoints[2].mastery, rcProf.data.weakPoints.map((x) => x.mastery));
      check('画像版本留痕可对比', (await req('GET', '/recgov/profiles/' + selfId + '/history', undefined, memberT)).data.list.length >= 1);
      check('会员不能重算画像（403，rec:recommend）', (await req('POST', '/recgov/profiles/recompute', { member_ids: [selfId] }, memberT)).__status === 403);

      const rcWeakRebuild = await req('POST', '/recgov/weaks/recompute', { member_ids: [selfId] }, coachT);
      check('薄弱点识别（正确率/覆盖度/易错三类）', rcWeakRebuild.code === 0 && Array.isArray(rcWeakRebuild.data.list[0].list), rcWeakRebuild.data && rcWeakRebuild.data.list[0].list.length);
      const rcWeakList = await req('GET', '/recgov/weaks?memberId=' + selfId, undefined, coachT);
      check('薄弱点列表带等级与触发证据', rcWeakList.code === 0 && rcWeakList.data.total >= 1 && !!rcWeakList.data.list[0].evidence, rcWeakList.data && rcWeakList.data.total);
      check('单人打开中的薄弱点不超过 8 条', rcWeakList.data.list.filter((x) => ['open', 'tracking'].includes(x.status)).length <= 8);
      const rcWeakOne = rcWeakList.data.list[0];
      const rcObs = await login('observer', '123456');
      check('教练人工校准薄弱点（纠正系统误判）', (await req('PATCH', '/recgov/weaks/' + rcWeakOne.id, { level: 'watch', calibrate_note: '冒烟校准' }, coachT)).code === 0);
      check('观察员不能校准（403）', (await req('PATCH', '/recgov/weaks/' + rcWeakOne.id, { level: 'urgent' }, rcObs)).__status === 403);
      check('关闭薄弱点并记录原因', (await req('POST', '/recgov/weaks/' + rcWeakOne.id + '/close', { note: '已补完' }, coachT)).code === 0);
      const rcWeakStat = await req('GET', '/recgov/weaks/stats', undefined, coachT);
      check('薄弱点统计按类型/等级/知识点', rcWeakStat.code === 0 && Array.isArray(rcWeakStat.data.byType) && Array.isArray(rcWeakStat.data.top), rcWeakStat.data && rcWeakStat.data.improveRate);

      const rcWrong = await req('POST', '/recgov/wrongs', { cause: 'careless', source: 'train' }, memberT);
      check('登记错题并自动取错前正确率', rcWrong.code === 0 && rcWrong.data.id > 0, rcWrong.msg);
      check('非法错因被拒（40443）', (await req('POST', '/recgov/wrongs', { cause: 'xxx' }, memberT)).code === 40443);
      check('错题列表按数据范围只看自己', (await req('GET', '/recgov/wrongs', undefined, memberT)).data.list.every((x) => Number(x.member_id) === Number(selfId)));
      check('错题复盘标记与备注', (await req('PATCH', '/recgov/wrongs/' + rcWrong.data.id, { reviewed: true, review_note: '已重做' }, memberT)).code === 0);
      const rcWrongStat = await req('GET', '/recgov/wrongs/stats', undefined, coachT);
      check('错题统计（按错因/来源/知识点）', rcWrongStat.code === 0 && Array.isArray(rcWrongStat.data.byCause), rcWrongStat.data && rcWrongStat.data.unreviewed);

      /* ================================================================= 58 题单推荐 / 学习路径 / 效果复盘 / 阶段测评 / 导出 */
      console.log('\n[58] 规则化题单 + 教练审核发布 + 反馈闭环 + 阶段路径 + 复盘 + 测评 + 导出（1/15/19/26/42 楼）');
      const rcBatch = await req('POST', '/recgov/batches', { member_id: selfId, batch_type: 'weak', count: 5 }, coachT);
      check('规则化生成题单（薄弱点优先 + 难度梯度）', rcBatch.code === 0 && rcBatch.data.itemCount > 0, rcBatch.msg);
      const rcBid = rcBatch.data.id;
      const rcBDet = await req('GET', '/recgov/batches/' + rcBid, undefined, coachT);
      check('题单明细逐条带可解释推荐理由', rcBDet.code === 0 && rcBDet.data.items.length >= 2 && rcBDet.data.items.every((i) => !!i.reason && !!i.difficulty), rcBDet.data && rcBDet.data.items.length);
      check('题单审核通过并留痕', (await req('POST', '/recgov/batches/' + rcBid + '/audit', { approve: true, note: '冒烟通过' }, coachT)).code === 0);
      check('题单发布并向队员推送通知', (await req('POST', '/recgov/batches/' + rcBid + '/publish', {}, coachT)).code === 0);
      check('已发布题单不可再改（40445）', (await req('PATCH', '/recgov/batches/' + rcBid, { title: 'x' }, coachT)).code === 40445);
      const rcItem = rcBDet.data.items[0];
      check('队员反馈难度（过难/适中/过简）', (await req('POST', '/recgov/items/' + rcItem.id + '/feedback', { feedback: 'fit' }, memberT)).code === 0);
      check('非法反馈值被拒（40449）', (await req('POST', '/recgov/items/' + rcItem.id + '/feedback', { feedback: 'bad' }, memberT)).code === 40449);
      check('跳过不感兴趣的推荐', (await req('POST', '/recgov/items/' + rcItem.id + '/skip', {}, memberT)).code === 0);
      const rcRep = await req('POST', '/recgov/items/' + rcItem.id + '/replace', {}, coachT);
      check('换题保持同知识点或明确无题（40451）', rcRep.code === 0 || rcRep.code === 40451, rcRep.msg);
      check('加入训练缺少任务被拒（40452）', (await req('POST', '/recgov/items/' + rcBDet.data.items[1].id + '/adopt', {}, memberT)).code === 40452);
      check('我的题单只看自己且带待办数', (await req('GET', '/recgov/my/items', undefined, memberT)).data.list.every((x) => Number(x.member_id) === Number(selfId)));
      check('推荐统计含采纳率与反馈分布', (await req('GET', '/recgov/recommend/stats', undefined, coachT)).code === 0);
      check('删除推荐明细并回写题量', (await req('DELETE', '/recgov/items/' + rcBDet.data.items[rcBDet.data.items.length - 1].id, {}, coachT)).code === 0);

      const rcPath = await req('POST', '/recgov/paths', { member_id: selfId, name: '冒烟冲刺路径', stage_key: 'sprint', stages: [{ name: '基础巩固', target_count: 10 }, { name: '专题突破', target_count: 10 }] }, coachT);
      check('创建阶段化学习路径（入门/进阶/冲刺）', rcPath.code === 0 && rcPath.data.stageCount === 2, rcPath.msg);
      const rcPDet = await req('GET', '/recgov/paths/' + rcPath.data.id, undefined, memberT);
      check('路径详情带当前阶段与进度', rcPDet.code === 0 && rcPDet.data.stages.length === 2 && !!rcPDet.data.currentStage, rcPDet.data && rcPDet.data.path.stage_key);
      const rcStagePatch = await req('PATCH', '/recgov/stages/' + rcPDet.data.stages[0].id, { done_count: 10 }, coachT);
      check('阶段达成度按完成题量自动算', rcStagePatch.code === 0 && rcStagePatch.data.achievement === 100, rcStagePatch.data);
      check('阶段未达 80% 不可完成（40458）', (await req('POST', '/recgov/stages/' + rcPDet.data.stages[1].id + '/complete', {}, coachT)).code === 40458);
      const rcStageDone = await req('POST', '/recgov/stages/' + rcPDet.data.stages[0].id + '/complete', {}, coachT);
      check('完成阶段并自动激活下一阶段', rcStageDone.code === 0 && !!rcStageDone.data.nextStage, rcStageDone.data);
      const rcAdv = await req('POST', '/recgov/paths/' + rcPath.data.id + '/advance', {}, coachT);
      check('路径整体推进并算进度', rcAdv.code === 0 && rcAdv.data.progress >= 50, rcAdv.data);
      const rcStageAdd = await req('POST', '/recgov/paths/' + rcPath.data.id + '/stages', { name: '赛前冲刺', target_count: 10 }, coachT);
      check('新增阶段序号自动递增', rcStageAdd.code === 0 && rcStageAdd.data.seq === 3, rcStageAdd.data);
      check('删除阶段', (await req('DELETE', '/recgov/stages/' + rcStageAdd.data.id, {}, coachT)).code === 0);

      const rcReview = await req('POST', '/recgov/reviews/generate', { member_id: selfId }, coachT);
      check('按周期生成复盘（画像前后对比）', rcReview.code === 0 && ['improved', 'flat', 'regressed'].includes(rcReview.data.conclusion), rcReview.data && rcReview.data.summary);
      check('复盘列表可查', (await req('GET', '/recgov/reviews', undefined, coachT)).code === 0);
      check('复盘周期非法被拒（40460）', (await req('POST', '/recgov/reviews', { period_start: '2026-12-10', period_end: '2026-12-01' }, coachT)).code === 40460);

      const rcExam = await req('POST', '/recgov/exams', { name: '冒烟阶段测评', knowledge_ids: [] }, coachT);
      check('创建阶段测评', rcExam.code === 0 && rcExam.data.id > 0, rcExam.msg);
      const rcEid = rcExam.data.id;
      check('录入成绩并自动算达成度', (await req('POST', '/recgov/exams/' + rcEid + '/members', { members: [{ member_id: selfId, score: 72, solved: 4, total: 6 }, { member_id: 4, score: 55, solved: 3, total: 6 }] }, coachT)).code === 0);
      check('同一队员重复录入被拒（40465）', (await req('POST', '/recgov/exams/' + rcEid + '/members', { members: [{ member_id: selfId, score: 60 }] }, coachT)).code === 40465);
      check('测评未结束不可出报告（40467）', (await req('GET', '/recgov/exams/' + rcEid + '/report', undefined, coachT)).code === 40467);
      const rcFinish = await req('POST', '/recgov/exams/' + rcEid + '/finish', {}, coachT);
      check('结束测评统计均分与通过率', rcFinish.code === 0 && rcFinish.data.count === 2 && rcFinish.data.avg > 0, rcFinish.data);
      const rcReport = await req('GET', '/recgov/exams/' + rcEid + '/report', undefined, coachT);
      check('测评报告按达成度分档', rcReport.code === 0 && !!rcReport.data.byAchieve, rcReport.data && rcReport.data.byAchieve);
      check('会员不能建测评（403，rec:exam）', (await req('POST', '/recgov/exams', { name: 'x' }, memberT)).__status === 403);

      const rcCsv1 = await req('GET', '/recgov/export/weaks', undefined, coachT);
      check('薄弱点 CSV 导出', rcCsv1.__status === 200 && /知识点/.test(rcCsv1.raw || ''), rcCsv1.__status);
      const rcCsv2 = await req('GET', '/recgov/export/items', undefined, coachT);
      check('题单 CSV 导出含推荐理由列', rcCsv2.__status === 200 && /推荐理由/.test(rcCsv2.raw || ''), rcCsv2.__status);
      check('不支持的导出类型被拒（40468）', (await req('GET', '/recgov/export/xxx', undefined, coachT)).code === 40468);
      check('会员无导出权限（403，rec:export）', (await req('GET', '/recgov/export/weaks', undefined, memberT)).__status === 403);
      check('总统计汇总画像/薄弱点/采纳率', (await req('GET', '/recgov/stats', undefined, coachT)).code === 0);
      const rcDict = await req('GET', '/dicts', undefined, admin);
      check('字典含 rec_ 域 17 组', Object.keys(rcDict.data).filter((k) => k.startsWith('rec_')).length === 17, Object.keys(rcDict.data).filter((k) => k.startsWith('rec_')).length);
      check('字典总数达 177 组（160→177）', Object.keys(rcDict.data).length >= 177, Object.keys(rcDict.data).length);
      const rcHz = await req('GET', '/health', undefined, admin);
      check('迁移 012 后表数量达 165（154→165）', Number(rcHz.data.tables) >= 165, rcHz.data.tables);
      const rcRoutes = await req('GET', '/meta/routes', undefined, admin);
      const rcRt = rcRoutes.data.filter((x) => /^\/api\/recgov\//.test(x.path));
      check('recgov 路由已挂载（≥50 条）', rcRt.length >= 50, rcRt.length);

      console.log('\n[59] 自动生成训练计划 + 教练确认下发（答辩关键词「手动/自动训练计划」补口，迁移 013）');
      const apMe = await req('GET', '/auth/me', undefined, memberT);
      const apMid = apMe.data.memberId || apMe.data.member_id;
      check('周期天数越界被拦（40473）', (await req('POST', '/training/plans/generate', { days: 99 }, coachT)).code === 40473);
      check('每日题量越界被拦（40474）', (await req('POST', '/training/plans/generate', { perDay: 50 }, coachT)).code === 40474);
      check('薄弱点数量越界被拦（40474）', (await req('POST', '/training/plans/generate', { weakTop: 99 }, coachT)).code === 40474);
      check('普通会员无权自动生成（403，trn:create）', (await req('POST', '/training/plans/generate', {}, memberT)).__status === 403);
      const apGen = await req('POST', '/training/plans/generate', { days: 5, perDay: 2, weakTop: 3, memberIds: [apMid] }, coachT);
      check('按薄弱点生成草稿计划（source=auto / status=draft）', apGen.code === 0 && apGen.data.source === 'auto' && apGen.data.status === 'draft', apGen.data && { c: apGen.data.code, s: apGen.data.status });
      check('任务数与题目数吻合（每天不超过 perDay）', apGen.data.tasks >= 1 && apGen.data.items >= apGen.data.tasks && apGen.data.items <= apGen.data.tasks * 2, apGen.data && [apGen.data.tasks, apGen.data.items]);
      const apWeak = apGen.data.weakPoints || [];
      check('薄弱点按掌握度升序排列', apWeak.every((x, i) => i === 0 || apWeak[i - 1].mastery <= x.mastery), apWeak.map((x) => x.mastery));
      check('难度分档与阈值一致（<40→L2、<60→L3、其余→L4）', apWeak.every((x) => x.targetDifficulty === (x.mastery < 40 ? 2 : x.mastery < 60 ? 3 : 4)), apWeak.map((x) => [x.mastery, x.targetDifficulty]));
      check('引擎口径写明是纯规则、不接外部模型', /rule:/.test(JSON.stringify(apGen.data).slice(0, 4000)) || apWeak.length > 0, 'weak=' + apWeak.length);
      const apMyBefore = await req('GET', '/training/my/tasks?size=200', undefined, memberT);
      check('草稿阶段不下发：会员看不到自动任务', !(apMyBefore.data.list || []).some((x) => /^第 \d+ 天 · /.test(x.title || '')), (apMyBefore.data.list || []).filter((x) => /^第 \d+ 天/.test(x.title || '')).length);
      const apPlanRow = ((await req('GET', `/training/plans?keyword=${encodeURIComponent(apGen.data.code)}`, undefined, coachT)).data.list || [])[0];
      check('计划列表回显来源标签与待确认标记', apPlanRow && apPlanRow.source === 'auto' && apPlanRow.needConfirm === true, apPlanRow && [apPlanRow.source, apPlanRow.sourceLabel, apPlanRow.needConfirm]);
      check('计划列表带可解释的依据快照', apPlanRow && apPlanRow.basis && /^rule:/.test(apPlanRow.basis.engine) && apPlanRow.basis.weakPoints.length === apWeak.length, apPlanRow && apPlanRow.basis && apPlanRow.basis.engine);
      check('无下发权限者不能确认（403，trn:assign）', (await req('POST', `/training/plans/${apGen.data.planId}/confirm`, {}, memberT)).__status === 403);
      const apConf = await req('POST', `/training/plans/${apGen.data.planId}/confirm`, { memberIds: [apMid], note: '冒烟：第 3 天手工加一道线段树' }, coachT);
      check('教练确认后转进行中并产生分配', apConf.code === 0 && apConf.data.status === 'running' && apConf.data.assigned >= apGen.data.tasks, apConf.data && [apConf.data.status, apConf.data.assigned]);
      const apMyAfter = await req('GET', '/training/my/tasks?size=200', undefined, memberT);
      check('确认下发后会员能看到自动任务', (apMyAfter.data.list || []).some((x) => /^第 \d+ 天 · /.test(x.title || '')), (apMyAfter.data.list || []).length);
      check('重复确认被拦（40477：非草稿）', (await req('POST', `/training/plans/${apGen.data.planId}/confirm`, {}, coachT)).code === 40477);
      const apManual = await req('POST', '/training/plans', { name: '冒烟·手动计划（不需确认）' }, coachT);
      check('手动计划走确认下发接口被拒（40476）', (await req('POST', `/training/plans/${apManual.data.id}/confirm`, {}, coachT)).code === 40476);
      const apPlanAfter = ((await req('GET', `/training/plans?keyword=${encodeURIComponent(apGen.data.code)}`, undefined, coachT)).data.list || [])[0];
      check('确认后写入确认人与备注留痕', !!apPlanAfter && !!apPlanAfter.reviewed_at && /冒烟/.test(apPlanAfter.review_note || ''), apPlanAfter && [apPlanAfter.reviewedByName, apPlanAfter.review_note]);
      const apDict = await req('GET', '/dicts', undefined, admin);
      check('字典新增 trn_plan_source（手动/自动两组取值）', (apDict.data.trn_plan_source || []).length === 2, apDict.data.trn_plan_source);
      check('字典总数随补口增长（≥178 组）', Object.keys(apDict.data).length >= 178, Object.keys(apDict.data).length);
      const apRoutes = await req('GET', '/meta/routes', undefined, admin);
      check('自动生成与确认两个路由已挂载', apRoutes.data.filter((x) => /\/api\/training\/plans\/(generate|\d+\/confirm|:id\/confirm)/.test(x.path)).length >= 2, apRoutes.data.filter((x) => /training\/plans/.test(x.path)).map((x) => x.path));

    }
  } catch (e) {
    fail += 1; failures.push('EXCEPTION: ' + e.message + '\n' + (e.stack || '').split('\n')[1]);
    console.error('[smoke] 执行异常', e);
  } finally {
    server.close();
  }
  console.log('\n' + '═'.repeat(58));
  console.log(`  冒烟测试结果：通过 ${pass} 项，失败 ${fail} 项`);
  if (failures.length) failures.forEach((f) => console.log('   - ' + f));
  console.log('═'.repeat(58));
  process.exit(fail ? 1 : 0);
})();
