/**
 * 演示数据种子脚本：node src/seed/seed.js  （加 --force 清空重建）
 * 时间基准 2026-11-30（秋季学期中），保证答辩演示时"报名截止倒计时/待办"都是活的。
 */
const db = require('../core/db');
const auth = require('../core/auth');
const dict = require('../core/dict');
const notify = require('../core/notify');

const FORCE = process.argv.includes('--force');
const TODAY = new Date('2026-11-30T10:00:00+08:00');
const d = (offsetDays, fmt = true) => {
  const dt = new Date(TODAY.getTime() + offsetDays * 864e5);
  return fmt ? dt.toISOString().slice(0, 10) : dt;
};

/* 可复现随机数 */
let seedState = 20261130;
function rnd() { seedState = (seedState * 1103515245 + 12345) % 2147483648; return seedState / 2147483648; }
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pickOne = (arr) => arr[Math.floor(rnd() * arr.length)];
const pickSome = (arr, n) => [...arr].sort(() => rnd() - 0.5).slice(0, n);

function clear() {
  const tables = db.all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name!='schema_migrations'").map((r) => r.name);
  db.tx(() => tables.forEach((t) => db.run(`DELETE FROM ${t}`)));
  db.run("DELETE FROM sqlite_sequence");
  return tables.length;
}

/* ------------------------------------------------------------------ 主体 */

function main() {
  db.migrate();
  const existing = Number(db.value('SELECT COUNT(*) AS c FROM sys_user') || 0);
  if (existing && !FORCE) {
    console.log(`[seed] 已存在 ${existing} 个账号，跳过。要重建请执行：npm run seed -- --force`);
    return;
  }
  if (existing && FORCE) console.log(`[seed] --force 清空 ${clear()} 张表`);

  /* 1. 角色 / 权限 / 字典 */
  const roleNames = dict.dictLabels('role_code');
  Object.entries(auth.PERMS).forEach(([code, perms]) => {
    db.insert('sys_role', { role_code: code, role_name: roleNames[code] || code, scope: code === 'member' || code === 'observer' ? 'self' : 'org', description: perms.join(', '), is_builtin: 1 }, null);
    perms.forEach((p) => db.insert('sys_role_perm', { role_code: code, perm_code: p }, null));
  });
  const permNames = {
    'member:read': '查看会员', 'member:create': '新增会员', 'member:update': '编辑会员', 'member:status': '会籍状态变更',
    'member:delete': '逻辑删除会员', 'member:import': '批量导入', 'member:export': '批量导出',
    'apply:read': '查看招新报名', 'apply:review': '招新初审', 'apply:score': '录入考核成绩', 'apply:publicity': '发布录取公示', 'apply:admit': '录取入会',
    'change:create': '发起异动', 'change:review': '部长复核异动', 'change:approve': '审批异动',
    'appeal:read': '查看申诉', 'appeal:handle': '处理申诉',
    'org:manage': '部门维护', 'org:appoint': '干部任免', 'org:handover': '换届交接',
    'asm:read': '查看考核', 'asm:manage': '考核规则配置', 'asm:calculate': '自动算分', 'asm:adjust': '人工复核', 'asm:publish': '考核公示', 'asm:apply': '结果应用',
    'qb:read': '查看题库', 'qb:create': '录入题目', 'qb:update': '编辑题目', 'qb:review': '题目审核', 'qb:import': '题目导入', 'qb:export': '题目导出', 'qb:knowledge': '知识点维护', 'qb:solution': '提交题解',
    'trn:read': '查看训练', 'trn:create': '创建计划', 'trn:update': '编辑任务', 'trn:assign': '任务下发', 'trn:do': '完成训练', 'trn:import': '成绩导入',
    'camp:read': '查看集训', 'camp:create': '建营', 'camp:update': '编辑营期', 'camp:signup': '集训报名', 'camp:approve': '报名审批', 'camp:schedule': '排课', 'camp:close': '结营',
    'team:read': '查看队伍', 'team:create': '建队', 'team:update': '队员调配',
    'ct:read': '查看赛事', 'ct:create': '发布赛事', 'ct:update': '编辑赛事', 'ct:register': '参赛报名', 'ct:approve': '报名审批', 'ct:result': '成绩录入', 'ct:fee:read': '查看报销', 'ct:fee:create': '登记报销', 'ct:fee:review': '报销审批', 'ct:fee:export': '导出报销',
    'ct:form': '报名表单配置', 'ct:export': '导出参赛名单', 'ct:trip': '外出与材料审批',
    'ms:read': '查看多校联赛', 'ms:manage': '联赛与场次维护', 'ms:result': '联赛成绩录入与导入',
    'camp:roster': '集训名单公示与锁定', 'camp:fee': '集训费用台账', 'camp:ops': '留校外出与名单治理审批',
    'pf:read': '查看画像', 'pf:survey': '填写量表', 'pf:recompute': '重算画像', 'pf:recommend': '生成推题',
    'ntf:read': '查看通知', 'ntf:send': '发送通知', 'rpt:read': '查看报表', 'rpt:export': '导出报表',
    'audit:read': '查看日志', 'audit:export': '导出日志', 'user:read': '查看账号', 'user:manage': '账号管理', 'trn:submit': '提交成绩',
  };
  Object.entries(permNames).forEach(([code, name]) => {
    db.insert('sys_perm', { perm_code: code, perm_name: name, domain: code.split(':')[0] }, null);
  });
  Object.entries(dict.DICTS).forEach(([type, items], ti) => items.forEach((it, ii) =>
    db.insert('sys_dict', { dict_type: type, dict_code: it.code, dict_label: it.label, sort: ti * 100 + ii }, null)));

  /* 2. 任期 / 部门 / 职务 */
  db.insert('org_term', { term_code: '2026-2027年度', year: '2026-2027', start_at: d(-150), status: 'running', remark: '现任' }, null);
  db.insert('org_term', { term_code: '2025-2026年度', year: '2025-2026', start_at: d(-515), end_at: d(-152), status: 'closed', remark: '已完成换届交接' }, null);
  ['president', 'vice_president', 'director', 'captain', 'coach'].forEach((code, i) =>
    db.insert('org_position', { code, name: roleNames[code], level: i + 1, duty: '岗位职责说明' }, null));

  const deptDefs = [
    { name: '算法竞赛组', duty: '日常训练、模拟赛、专题出题' },
    { name: '工程开发组', duty: '平台开发、判题对接、运维' },
    { name: '宣传与外联组', duty: '招新宣传、赛事宣传、企业联络' },
    { name: '后勤与财务组', duty: '报销票据、物资场地、行程登记' },
  ];
  const depts = deptDefs.map((x) => {
    const code = db.nextCode('org_dept', 'code', 'DEPT', 3);
    return { id: db.insert('org_dept', { code, name: x.name, parent_id: 0, duty: x.duty, established_at: d(-500), status: 'active' }, null), name: x.name };
  });

  /* 3. 会员 */
  const NAMES = ['张三', '李四', '王五', '赵六', '孙七', '周八', '吴九', '郑十', '冯甲', '陈乙',
    '褚丙', '卫丁', '蒋戊', '沈己', '韩庚', '杨辛', '朱壬', '秦癸', '许一', '何二',
    '吕三', '施四', '张五', '孔六', '曹七', '严八', '华九', '金十', '魏明', '王老师'];
  const COLLEGES = ['计算机学院', '电子信息工程学院', '数学与统计学院', '化学与材料科学学院'];
  const MAJORS = ['软件工程', '计算机科学与技术', '人工智能', '电子信息工程', '数学与应用数学'];
  const DIRECTIONS = ['算法', '开发', '数学', '字符串/图论'];
  const members = [];
  NAMES.forEach((name, i) => {
    const isTeacher = name === '王老师';
    const memberType = isTeacher ? 'lab' : (i < 2 ? 'formal' : (i < 20 ? 'formal' : 'observer'));
    const status = isTeacher ? 'active' : (i < 20 ? 'active' : 'probation');
    const grade = isTeacher ? '教师' : String(2023 + (i % 4));
    const data = {
      code: `MEM${String(i + 1).padStart(4, '0')}`,
      name,
      student_no: isTeacher ? null : `20${grade.slice(2)}${String(1100000 + i * 137).slice(-7)}`,
      college: isTeacher ? '计算机学院' : pickOne(COLLEGES),
      major: isTeacher ? null : pickOne(MAJORS),
      grade, class_name: isTeacher ? null : `${pickOne(['1', '2', '3'])}班`,
      phone: `13${ri(1, 9)}${ri(1000, 9999)}${ri(1000, 9999)}`,
      email: isTeacher ? 'coach@scun.edu.cn' : `stu${i + 1}@mail.scun.edu.cn`,
      qq: String(ri(100000000, 999999999)),
      gender: i % 3 === 0 ? '女' : '男',
      member_type: memberType, member_status: status,
      dept_id: isTeacher ? null : depts[i % depts.length].id,
      position_code: null, direction: isTeacher ? '教练' : pickOne(DIRECTIONS),
      rating: isTeacher ? null : String(ri(900, 2100)),
      tags: isTeacher ? '指导教师' : pickSome(['二分', 'DP', '图论', '数学', '线段树', '字符串', '模拟', '贪心', '队长的沟通力', '出题'], ri(1, 3)).join(','),
      join_at: d(-ri(60, 700)),
      school_status: isTeacher ? 'studying' : (i === 27 ? 'graduated' : 'studying'),
      emergency_contact: isTeacher ? null : '家长',
      emergency_phone: isTeacher ? null : `13${ri(1000000000, 9999999999)}`.slice(0, 11),
      remark: isTeacher ? '课程指导教师' : null,
    };
    if (data.school_status === 'graduated') { data.member_type = 'honorary'; data.member_status = 'graduated'; }
    data.id = db.insert('mem_member', data, null);
    members.push(data);
  });
  const byName = Object.fromEntries(members.map((m) => [m.name, m]));
  const coach = byName['王老师'];
  const president = byName['张三'];
  const directorSample = byName['李四'];
  const memberSample = byName['王五'];
  const observerSample = byName['赵六'];

  /* 4. 账号 */
  const accounts = [
    { username: 'admin', password: 'admin123', real_name: '系统管理员', member_id: null, role_code: 'super_admin' },
    { username: 'president', password: '123456', real_name: president.name, member_id: president.id, role_code: 'president' },
    { username: 'vp', password: '123456', real_name: byName['周八'].name, member_id: byName['周八'].id, role_code: 'vice_president' },
    { username: 'coach', password: '123456', real_name: coach.name, member_id: coach.id, role_code: 'coach' },
    { username: 'director', password: '123456', real_name: directorSample.name, member_id: directorSample.id, role_code: 'director' },
    { username: 'member', password: '123456', real_name: memberSample.name, member_id: memberSample.id, role_code: 'member' },
    { username: 'observer', password: '123456', real_name: observerSample.name, member_id: observerSample.id, role_code: 'observer' },
  ];
  accounts.forEach((a) => db.insert('sys_user', { username: a.username, password_hash: auth.hashPassword(a.password), real_name: a.real_name, member_id: a.member_id, role_code: a.role_code, status: 'active' }, null));

  /* 5. 任职与换届 */
  const appts = [
    { name: president.name, position: 'president', dept: null },
    { name: byName['周八'].name, position: 'vice_president', dept: null },
    ...depts.map((dep, i) => ({ name: members[i + 1].name, position: 'director', dept: dep.id })),
  ];
  appts.forEach((a) => {
    const m = byName[a.name];
    db.insert('org_appointment', { member_id: m.id, position_code: a.position, dept_id: a.dept, term_code: '2026-2027年度', appointed_at: d(-150), status: 'active', operator: '系统初始化' }, null);
    db.update('mem_member', m.id, { position_code: a.position }, null);
  });
  depts.forEach((dep, i) => db.update('org_dept', dep.id, { leader_member_id: members[i + 1].id }, null));
  // 上一届记录，用于展示干部沿革与换届
  ['冯甲', '陈乙', '卫丁', '吕三'].forEach((n, i) => {
    db.insert('org_appointment', { member_id: byName[n].id, position_code: i === 0 ? 'president' : 'director', dept_id: depts[i] ? depts[i].id : null, term_code: '2025-2026年度', appointed_at: d(-515), ended_at: d(-152), status: 'handed_over', handover_to_member_id: appts[i] ? byName[appts[i].name].id : null }, null);
  });

  /* 6. 知识点树 */
  const KNOWLEDGE = {
    '基础与模拟': ['高精度与进制', '位运算技巧', '前缀和与差分', '二分与三分', '构造与思维题'],
    '数据结构': ['树状数组', '线段树', '平衡树与分块', '并查集与种类并查集', 'ST表与RMQ', '单调栈与单调队列'],
    '图论': ['最短路', '最小生成树', '树上问题与LCA', '图的连通性与割点', '拓扑排序', '二分图与匹配', '网络流与费用流'],
    '动态规划': ['线性DP', '区间DP', '树形DP', '状压DP', '数位DP', '斜优与DP优化', '矩阵快速幂优化DP'],
    '数学与数论': ['快速幂与模运算', 'GCD与扩展欧几里得', '素数与筛法', '组合计数与卢卡斯', '博弈论', '莫比乌斯反演', '概率与期望DP'],
    '字符串': ['KMP与Z函数', '字符串Hash', 'Trie与01Trie', 'AC自动机', '后缀数组与SAM', '回文自动机'],
    '搜索与剪枝': ['DFS剪枝', 'BFS与状态压缩', '双向搜索', '启发式搜索A*'],
    '计算几何': ['向量与旋转', '凸包', '半平面交与扫描线'],
    '贪心与构造': ['区间贪心', '排序不等式', '字典序构造'],
  };
  const knowledges = [];
  Object.entries(KNOWLEDGE).forEach(([parent, children], pi) => {
    const pcode = `KP${String(knowledges.length + 1).padStart(4, '0')}`;
    const pid = db.insert('qb_knowledge', { code: pcode, name: parent, parent_id: 0, level: 1, path: parent, sort: pi }, null);
    knowledges.push({ id: pid, name: parent, path: parent, level: 1 });
    children.forEach((c, ci) => {
      const code = `KP${String(knowledges.length + 1).padStart(4, '0')}`;
      const id = db.insert('qb_knowledge', { code, name: c, parent_id: pid, level: 2, path: `${parent} / ${c}`, sort: ci }, null);
      knowledges.push({ id, name: c, path: `${parent} / ${c}`, level: 2, parentId: pid });
    });
  });
  const leaves = knowledges.filter((k) => k.level === 2);

  /* 7. 题目 */
  const PROBLEM_WORDS = ['序列操作', '最短路改造', '树形计数', '区间异或', '匹配代价', '模意义幂和', '回文拆分', '凸包面积', '期望步数', '字典序最小', '跳板过河', '会议安排', '网络延时', '子矩阵和', '括号序列', '石子合并', '背包方案数', '边双连通', '同余方程组', '最小割方案', '路径方案数', '染色问题', '前缀和查询', '斜率优化', '值域分块', '树上背包', '快速幂表', '单调队列窗口', '二分答案', '字符串周期'];
  const problems = [];
  for (let i = 0; i < 72; i += 1) {
    const k = leaves[i % leaves.length];
    const difficulty = String(Math.min(5, Math.max(1, ri(1, 4) + (i % 7 === 0 ? 1 : 0))));
    const statusPool = ['approved', 'approved', 'approved', 'approved', 'pending_review', 'draft', 'rejected'];
    const status = i < 60 ? 'approved' : pickOne(statusPool);
    const code = `P${String(i + 1).padStart(5, '0')}`;
    const title = `${k.name}·${PROBLEM_WORDS[i % PROBLEM_WORDS.length]}`;
    const id = db.insert('qb_problem', {
      code, title, origin: pickOne(['Codeforces', '洛谷', 'HDU', 'ICPC 区域赛真题', '原创']),
      difficulty, judge_link: `https://codeforces.com/problemset/problem/${ri(1, 1800)}/${String.fromCharCode(65 + ri(0, 5))}`,
      time_limit_ms: pickOne([1000, 2000, 3000]), memory_limit_mb: pickOne([256, 512]),
      statement: `给定 ${ri(1, 20)} 组数据，求 ${k.name} 相关的最优解。本题考察 ${k.path}。`,
      input_desc: '第一行 T，随后每组一行 n, m。', output_desc: '每组一行答案，对 998244353 取模。',
      sample_io: 'input:\n2\n3 5\noutput:\n7\n-1',
      hint: `注意 ${k.name} 的边界与取模。`, tags: k.name,
      status, submitter: pickOne(members).name,
      reviewer: status === 'approved' || status === 'rejected' ? coach.name : null,
      reviewed_at: status === 'approved' ? d(-ri(1, 200)) : null,
      reject_reason: status === 'rejected' ? '数据范围与样例不一致' : null,
      usage_count: ri(0, 18), wrong_rate: Number((ri(20, 85)).toFixed(1)),
    }, null);
    db.insert('qb_problem_knowledge', { problem_id: id, knowledge_id: k.id, is_primary: 1 }, null);
    if (rnd() > 0.6) db.insert('qb_problem_knowledge', { problem_id: id, knowledge_id: pickOne(leaves).id, is_primary: 0 }, null);
    problems.push({ id, code, title, difficulty, knowledgeId: k.id, status });
  }
  const approved = problems.filter((p) => p.status === 'approved');
  approved.slice(0, 12).forEach((p, i) => db.insert('qb_solution', {
    problem_id: p.id, member_id: members[i].id, author: members[i].name, lang: pickOne(['C++17', 'Java', 'Python3']),
    content: `// ${p.title}\n// 思路：${pickOne(leaves).name} 板子 + 二分答案，复杂度 O(n log n)`,
    complexity: 'O(n log n)', likes: ri(0, 22), status: i < 8 ? 'adopted' : 'pending', reviewer: i < 8 ? coach.name : null,
  }, null));

  /* 8. 训练计划 / 任务 / 完成 / 考勤 / 成绩 */
  const TERM = '2026-2027秋季学期';
  const plans = [
    { name: '2026 秋季学期训练计划', plan_type: 'term', start: d(-80), end: d(40), goal: '区域赛铜→银，全员完成 200 题', target: 200, status: 'running' },
    { name: '2027 寒假集训计划', plan_type: 'camp', start: d(49), end: d(74), goal: '15 天集中突破图论与DP优化', target: 120, status: 'draft' },
    { name: '2026 暑假集训计划', plan_type: 'camp', start: d(-143), end: d(-112), goal: '赛季前强度拉满', target: 150, status: 'finished' },
  ];
  const planIds = plans.map((p) => db.insert('trn_plan', {
    code: db.nextCode('trn_plan', 'code', 'TP', 4), name: p.name, plan_type: p.plan_type, term_code: TERM,
    owner_member_id: coach.id, start_date: p.start, end_date: p.end, goal: p.goal, target_count: p.target, status: p.status,
  }, null));

  const activeMembers = members.filter((m) => ['active', 'probation'].includes(m.member_status) && m.name !== coach.name);
  const tasks = [];
  for (let i = 0; i < 22; i += 1) {
    const type = i % 5 === 4 ? 'monthly' : (i % 5 === 3 ? 'mock' : (i % 3 === 0 ? 'lecture' : 'daily'));
    const deadline = d(-60 + i * 4);
    const tid = db.insert('trn_task', {
      code: db.nextCode('trn_task', 'code', 'TT', 5), plan_id: planIds[i < 14 ? 0 : 2], title: `${deadline.slice(5)} ${type === 'monthly' ? '月度测评' : (type === 'mock' ? '模拟赛' : (type === 'lecture' ? '专题讲座' : '每日题单'))}·第 ${i + 1} 期`,
      task_type: type, start_at: d(-60 + i * 4 - 2), deadline, required: type === 'daily' ? 1 : 1,
      status: deadline < d(0) ? 'closed' : 'assigned',
    }, null);
    pickSome(approved, ri(3, 6)).forEach((p, idx) => db.insert('trn_task_item', { task_id: tid, problem_id: p.id, knowledge_id: p.knowledgeId, required: 1, sort: idx }, null));
    tasks.push({ id: tid, deadline, type });
  }
  tasks.forEach((t) => {
    activeMembers.forEach((m) => {
      const closed = t.deadline < d(-2);
      const done = closed ? rnd() > 0.18 : rnd() > 0.72;
      db.insert('trn_assignment', {
        task_id: t.id, member_id: m.id, status: done ? 'done' : (t.deadline < d(0) ? 'overdue' : 'pending'),
        done_at: done ? t.deadline : null,
        submit_count: ri(2, 14), accepted_count: ri(0, 9),
        score: done ? (t.type === 'daily' ? null : ri(45, 98)) : null,
      }, null);
    });
  });
  for (let day = -70; day <= 0; day += 1) {
    if ([0, 6].includes(new Date(d(day)).getDay())) continue;
    activeMembers.forEach((m) => {
      if (rnd() > 0.72) return;
      const st = rnd();
      db.insert('trn_checkin', {
        plan_id: planIds[0], member_id: m.id, member_name: m.name, checkin_date: d(day),
        checkin_type: pickOne(['train', 'train', 'meeting', 'lecture']),
        status: st > 0.93 ? 'absent' : (st > 0.86 ? 'leave' : (st > 0.78 ? 'late' : 'present')),
        remark: st > 0.86 && st <= 0.93 ? '病假（已提交证明）' : null,
      }, null);
    });
  }
  activeMembers.forEach((m) => {
    pickSome(leaves, ri(10, 18)).forEach((k) => {
      const solved = ri(0, 22);
      db.insert('trn_score', {
        member_id: m.id, platform: pickOne(['Codeforces', '洛谷', 'NowCoder']), handle: `cf_${m.code.toLowerCase()}`,
        knowledge_id: k.id, solved_count: solved, submit_count: solved + ri(0, 16),
        rating: m.rating, source: 'csv', period: TERM, imported_at: d(-ri(0, 20)),
      }, null);
    });
  });

  /* 9. 能力画像（复用画像模块算法） */
  const profile = require('../modules/profile');
  const { currentTerm } = require('../modules/organization');
  activeMembers.forEach((m) => {
    const { dims } = profile.computeMastery(m.id);
    const entries = Object.entries(dims).map(([name, v]) => ({ name, ...v }));
    const withData = entries.filter((e) => e.solved || e.practiced || e.submit);
    const sorted = [...withData].sort((a, b) => b.mastery - a.mastery);
    const simple = Object.fromEntries(entries.map((e) => [e.name, e.mastery]));
    db.insert('pf_capability', {
      member_id: m.id, term_code: TERM, dims: JSON.stringify(simple), rating: m.rating,
      solved_count: Number(db.value('SELECT COALESCE(SUM(solved_count),0) AS c FROM trn_score WHERE member_id=?', [m.id]) || 0),
      weak_points: JSON.stringify(sorted.slice(-3).reverse().map((e) => ({ name: e.name, id: e.id, mastery: e.mastery }))),
      strong_points: JSON.stringify(sorted.slice(0, 3).map((e) => ({ name: e.name, id: e.id, mastery: e.mastery }))),
      source: 'auto', updated_period: d(0),
    }, null);
  });
  // MBTI：给 6 人预置结果（仅作参考标签）
  const TYPES = ['INTJ', 'ENTP', 'ISTP', 'ENFP', 'INTP', 'ESTJ'];
  activeMembers.slice(0, 6).forEach((m, i) => {
    const t = TYPES[i];
    db.insert('pf_mbti', {
      member_id: m.id, term_code: TERM, answers: JSON.stringify(Array.from({ length: 8 }, () => ri(-2, 2))),
      result_type: t, dims: JSON.stringify({}), interpreted: JSON.stringify(t.split('').map((c) => ({ code: c, note: '协作风格参考' }))), source: 'simplified',
    }, null);
  });
  // 个性化推题：前 10 人各 3 条
  activeMembers.slice(0, 10).forEach((m) => {
    const cap = db.get('SELECT * FROM pf_capability WHERE member_id=?', [m.id]);
    const weak = db.jsonCol(cap, 'weak_points', []);
    weak.forEach((w) => {
      const p = approved.find((x) => x.knowledgeId === w.id);
      if (!p) return;
      db.insert('pf_recommend', { member_id: m.id, problem_id: p.id, knowledge_id: w.id,
        reason: `你在「${w.name}」掌握度 ${w.mastery}，推荐 ${p.title} 强化`, score: Number((100 - w.mastery).toFixed(1)), status: 'unseen' }, null);
    });
  });

  /* 10. 考核 */
  const ruleId = db.insert('asm_rule', {
    code: 'AR001', name: `${TERM} 学期综合考核`, term_code: TERM,
    items: JSON.stringify([{ key: 'attendance', label: '日常训练考勤' }, { key: 'task', label: '训练任务完成度' }, { key: 'monthly', label: '阶段能力测试' }, { key: 'season', label: '赛季综合表现' }]),
    weights: JSON.stringify({ attendance: 0.25, task: 0.35, monthly: 0.25, season: 0.15 }),
    pass_line: 60, public_days: 3, enabled: 1, remark: '权重合计 1，达标线 60',
  }, null);
  activeMembers.forEach((m) => {
    const attend = db.all('SELECT status FROM trn_checkin WHERE member_id=?', [m.id]);
    const wmap = { present: 1, late: 0.6, leave: 0.5, absent: 0 };
    const a = attend.length ? attend.reduce((x, r) => x + (wmap[r.status] || 0), 0) / attend.length * 100 : 0;
    const asg = db.all('SELECT status, score FROM trn_assignment WHERE member_id=?', [m.id]);
    const t = asg.length ? asg.filter((x) => x.status === 'done').length / asg.length * 100 : 0;
    const ms = asg.filter((x) => x.score !== null).map((x) => Number(x.score));
    const mm = ms.length ? ms.reduce((x, y) => x + y, 0) / ms.length : 50;
    const se = ri(50, 92);
    const auto = Number((a * 0.25 + t * 0.35 + mm * 0.25 + se * 0.15).toFixed(2));
    const grade = auto >= 90 ? 'A' : auto >= 80 ? 'B' : auto >= 60 ? 'C' : 'D';
    const result = auto >= 85 ? (m.member_type === 'observer' ? 'promote' : 'keep') : (auto >= 60 ? (m.member_type === 'observer' ? 'observe' : 'keep') : 'observe');
    const st = auto >= 60 ? 'closed' : 'calculated';
    db.insert('asm_record', {
      member_id: m.id, term_code: TERM, rule_id: ruleId, attendance_score: Number(a.toFixed(2)), task_score: Number(t.toFixed(2)),
      monthly_test_score: Number(mm.toFixed(2)), season_score: se, auto_total: auto, manual_adjust: 0, final_total: auto,
      grade, result, status: st, detail: JSON.stringify({ attendanceCount: attend.length, taskCount: asg.length, contestCount: 2, term: TERM }),
      published_at: st === 'closed' ? d(-12) : null,
    }, null);
    if (result === 'observe') {
      db.insert('asm_observation', { member_id: m.id, term_code: TERM, reason: `考核 ${auto} 分未达 85 优秀线或低于达标线`, start_at: d(-10), end_at: d(50), status: 'ongoing', reviewer: coach.name }, null);
    }
  });
  db.insert('asm_record', { member_id: byName['华九'].id, term_code: TERM, rule_id: ruleId, attendance_score: 41.2, task_score: 35.5, monthly_test_score: 38, season_score: 40, auto_total: 38.6, manual_adjust: 8, adjust_reason: '担任集训助教，贡献分人工核增 8 分', final_total: 46.6, grade: 'D', result: 'advise_quit', status: 'adjusted', detail: JSON.stringify({ note: '长期缺勤' }) }, null);
  // 奖惩
  const rpSeeds = [
    { n: president.name, type: 'reward', code: 'contest_award', title: 'ICPC 区域赛银奖', score: 6, in: 1, status: 'archived' },
    { n: president.name, type: 'reward', code: 'excellent_member', title: '2026 优秀会员', score: 2, in: 1, status: 'publicity' },
    { n: byName['李四'].name, type: 'reward', code: 'excellent_staff', title: '优秀干事（招新负责人）', score: 2, in: 1, status: 'archived' },
    { n: byName['蒋戊'].name, type: 'reward', code: 'full_attendance', title: '全勤（秋季学期）', score: 1, in: 1, status: 'approved' },
    { n: byName['华九'].name, type: 'punish', code: 'warn', title: '长期缺勤警告', score: 0, in: 0, status: 'archived' },
    { n: byName['朱壬'].name, type: 'punish', code: 'notify_criticism', title: '模拟赛代打卡通报批评', score: 0, in: 0, status: 'publicity' },
  ];
  rpSeeds.forEach((r) => db.insert('asm_reward_punish', {
    member_id: byName[r.n].id, type: r.type, code: r.code, title: r.title, content: `${r.title}，依据协会章程第 4 章`,
    evidence: r.type === 'reward' ? 'sys_attachment: 获奖证书扫描件' : 'sys_attachment: 考勤记录', score_extra: r.score, in_composite_eval: r.in,
    status: r.status, applicant: '系统初始化', reviewer: coach.name, reviewed_at: d(-15), publicity_end: d(3),
  }, null));
  // 学期注册
  activeMembers.forEach((m) => {
    const last = db.value('SELECT MAX(checkin_date) AS x FROM trn_checkin WHERE member_id=?', [m.id]);
    db.insert('mem_term_register', { member_id: m.id, term_code: TERM, status: last && last < d(-30) ? 'silent' : 'active', is_auto: 1, registered_at: d(-85) }, null);
  });

  /* 11. 集训（寒假/暑假参数化） */
  const campDefs = [
    { name: '2026 暑假集训', type: 'summer', start: d(-143), end: d(-112), status: 'finished', plan: planIds[2], quota: 22, loc: '东九楼机房' },
    { name: '2027 寒假集训', type: 'winter', start: d(49), end: d(74), status: 'open', plan: planIds[1], quota: 20, loc: '东九楼机房' },
    { name: '赛季前周末短训', type: 'weekend', start: d(-30), end: d(-20), status: 'finished', plan: planIds[0], quota: 12, loc: '实验楼 305' },
  ];
  const campIds = campDefs.map((c) => db.insert('camp_camp', {
    code: db.nextCode('camp_camp', 'code', 'CP', 4), name: c.name, camp_type: c.type, plan_id: c.plan,
    start_date: c.start, end_date: c.end, location: c.loc, on_campus: 1, quota: c.quota, status: c.status,
    teacher_member_id: coach.id, goal: '赛季冲刺与薄弱点集中攻克',
  }, null));
  campIds.forEach((cid, idx) => {
    activeMembers.slice(0, idx === 1 ? 12 : 16).forEach((m, i) => {
      const conflict = idx === 1 && i === 3;
      db.insert('camp_signup', {
        camp_id: cid, member_id: m.id, apply_reason: '希望系统提升图论与DP优化',
        leave_declare: idx === 1 ? d(49) + ' ~ ' + d(74) : null,
        parent_consent_ref: conflict ? null : `sys_attachment: 知情同意书-${m.code}.pdf`,
        internship_info: i === 5 ? '2027-01-20 起有一段时间不确定的企业实习' : null,
        conflict_warning: conflict ? JSON.stringify(['未提交家长知情同意书', '与已报名赛事时间重叠']) : null,
        status: idx === 1 ? (conflict ? 'pending' : (i < 10 ? 'approved' : 'pending')) : 'approved',
        approved_by: idx === 1 ? null : coach.name, approved_at: idx === 1 ? null : d(-150),
      }, null);
    });
  });
  const scheduleTemplate = [
    { start_time: '09:00', end_time: '11:30', course_type: 'lecture', topic: '专题讲解' },
    { start_time: '14:00', end_time: '17:00', course_type: 'train', topic: '自主训练/题单' },
    { start_time: '19:00', end_time: '21:00', course_type: 'mock', topic: '模拟赛' },
  ];
  [0, 2].forEach((ci) => {
    const c = campDefs[ci];
    let day = 1;
    for (let off = 0; off <= 20; off += (ci === 2 ? 2 : 1)) {
      const date = d(Number(c.start.slice(0, 4) === '2026' ? -143 + off : -30 + off));
      scheduleTemplate.forEach((t, ti) => db.insert('camp_schedule', {
        camp_id: campIds[ci], day_no: day, camp_date: date, start_time: t.start_time, end_time: t.end_time,
        course_type: t.course_type, topic: `${t.topic}（${leaves[(day * 3 + ti) % leaves.length].name}）`,
        teacher_member_id: ti === 0 ? coach.id : null, room: ci === 0 ? '东九 305' : '实验楼 305',
        conflict: ti === 2 && day % 7 === 0 ? 1 : 0, remark: ti === 2 && day % 7 === 0 ? '与讲座时段重叠，需调整' : null,
      }, null));
      day += 1;
    }
  });
  const mockTasks = tasks.filter((t) => t.type === 'mock');
  [0, 2].forEach((ci) => {
    const tk = mockTasks[ci % mockTasks.length];
    const rows = db.all('SELECT score FROM trn_assignment WHERE task_id=? AND score IS NOT NULL', [tk.id]).map((r) => Number(r.score));
    const avg = rows.length ? Number((rows.reduce((a, b) => a + b, 0) / rows.length).toFixed(2)) : null;
    const pass = rows.length ? Number((rows.filter((s) => s >= 60).length / rows.length * 100).toFixed(1)) : null;
    db.insert('camp_stage_test', { camp_id: campIds[ci], name: `${campDefs[ci].name} 阶段测评`, test_date: campDefs[ci].end, task_id: tk.id, avg_score: avg, pass_rate: pass, stats: JSON.stringify({ participants: rows.length, avgScore: avg, passRate: pass }) }, null);
    activeMembers.slice(0, ci === 0 ? 16 : 10).forEach((m, i) => {
      const attend = db.all("SELECT status FROM trn_checkin WHERE member_id=? AND checkin_date BETWEEN ? AND ?", [m.id, campDefs[ci].start, campDefs[ci].end]);
      const okc = attend.filter((a) => ['present', 'late'].includes(a.status)).length;
      const ar = attend.length ? Number((okc / attend.length * 100).toFixed(1)) : 0;
      const tot = Number(db.value('SELECT COUNT(*) AS c FROM trn_assignment a JOIN trn_task t ON t.id=a.task_id WHERE a.member_id=? AND t.camp_id=?', [m.id, campIds[ci]]) || 0);
      const dr = Number(db.value("SELECT COUNT(*) AS c FROM trn_assignment a JOIN trn_task t ON t.id=a.task_id WHERE a.member_id=? AND t.camp_id=? AND a.status='done'", [m.id, campIds[ci]]) || 0);
      const rate = tot ? Number((dr / tot * 100).toFixed(1)) : Number((ri(60, 99)));
      const test = ri(48, 96);
      db.insert('camp_summary', { camp_id: campIds[ci], member_id: m.id, attendance_rate: ar, task_done_rate: rate, test_score: test, rank_in_camp: i + 1, conclusion: ar >= 90 && rate >= 85 ? '优秀' : (ar >= 75 ? '合格' : '需改进'), certificate_issued: ar >= 90 && rate >= 85 ? 1 : 0, comment: '按课表完成全部训练任务' }, null);
    });
  });
  db.update('camp_camp', campIds[0], { closing_report: JSON.stringify({ camp: campDefs[0].name, type: '暑假集训', period: `${campDefs[0].start} ~ ${campDefs[0].end}`, memberCount: 16, campAvgTest: 74.6, generated_at: `${campDefs[0].end} 21:30:00` }) }, null);

  /* 12. 组队 */
  const teamNames = ['银翼战队', '三旬不减', '越界访问', 'O(1) 神仙队'];
  const teamIds = teamNames.map((n, i) => db.insert('team_team', {
    code: db.nextCode('team_team', 'code', 'TM', 4), name: n, team_type: i < 2 ? 'formal' : 'temp',
    contest_type: i === 0 ? 'xcpc_regional' : (i === 1 ? 'xcpc_online' : 'campus'),
    captain_member_id: activeMembers[i * 3].id, term_code: TERM, status: i < 3 ? 'confirmed' : 'forming',
  }, null));
  teamIds.forEach((tid, i) => {
    const seats = [activeMembers[i * 3], activeMembers[i * 3 + 1], activeMembers[i * 3 + 2]].filter(Boolean);
    seats.forEach((m, s) => db.insert('team_member', { team_id: tid, member_id: m.id, seat: s + 1, role: s === 0 ? 'captain' : 'member', status: 'active', joined_at: d(-40) }, null));
    db.update('team_team', tid, { match_score: Number((ri(62, 95) + rnd()).toFixed(1)) }, null);
  });
  activeMembers.slice(12, 16).forEach((cand, i) => {
    const t = db.get('SELECT * FROM team_team WHERE id=?', [teamIds[i % teamIds.length]]);
    db.insert('team_recommend', { team_id: t.id, captain_member_id: t.captain_member_id, candidate_member_id: cand.id,
      score: Number((ri(58, 92) + rnd()).toFixed(1)), reasons: JSON.stringify([`可补强方向：${pickOne(leaves).name}`, `累计通过题量充足`, `平台 rating ${cand.rating}`, '年级错开，时间冲突概率低']),
      adopted: i === 0 ? 1 : 0, operator: '系统初始化' }, null);
  });

  /* 13. 赛事 */
  const contestDefs = [
    { name: '第 47 届 ICPC 亚洲区域赛（南京站）', type: 'xcpc_regional', start: d(-15), end: d(-13), reg: d(-60), quota: 4, fee: 680, status: 'finished', loc: '南京 · 东南大学' },
    { name: '2026 CCCC 程序设计竞赛网络预选赛', type: 'xcpc_online', start: d(6), end: d(6), reg: d(1), quota: 12, fee: 0, status: 'registering', loc: '线上' },
    { name: '中南民族大学第 12 届 ACM 校赛', type: 'campus', start: d(-22), end: d(-22), reg: d(-35), quota: 40, fee: 0, status: 'finished', loc: '东九楼机房' },
    { name: '第 16 届蓝桥杯（软件类）校内选拔', type: 'lanqiao', start: d(30), end: d(30), reg: d(14), quota: 30, fee: 300, status: 'announce', loc: '线上 + 校内' },
    { name: '第 48 届 ICPC 区域赛（网络资格）', type: 'xcpc_online', start: d(60), end: d(60), reg: d(50), quota: 8, fee: 0, status: 'announce', loc: '线上' },
  ];
  const contestIds = contestDefs.map((c) => db.insert('ct_contest', {
    code: db.nextCode('ct_contest', 'code', 'CT', 4), name: c.name, contest_type: c.type, organizer: pickOne(['ICPC Asia 组委会', 'CCF', '计算机学院']),
    start_date: c.start, end_date: c.end, location: c.loc, registration_deadline: c.reg, team_quota: c.quota,
    fee_per_team: c.fee, is_paid_school: c.fee ? 1 : 0, need_voucher: c.fee ? 1 : 0, status: c.status,
    notice: c.status === 'registering' ? '请队长在截止前完成行程登记与费用确认' : null,
  }, null));
  contestIds.forEach((cid, i) => {
    const c = contestDefs[i];
    const teams = i === 3 ? [] : teamIds.slice(0, c.type === 'campus' ? 4 : 2);
    teams.forEach((tid) => {
      const snap = db.all(`SELECT m.id,m.name,m.student_no,m.grade FROM team_member tm JOIN mem_member m ON m.id=tm.member_id WHERE tm.team_id=? AND tm.status='active' ORDER BY tm.seat`, [tid]);
      db.insert('ct_registration', {
        contest_id: cid, team_id: tid, snapshot: JSON.stringify(snap),
        apply_status: c.status === 'finished' ? 'approved' : (c.status === 'registering' ? 'approved' : 'pending'),
        fee_amount: c.fee, fee_paid: c.status === 'finished' ? 1 : 0,
        voucher_no: c.status === 'finished' ? `FIN-2026-${ri(1000, 9999)}` : null,
        travel_plan: c.status === 'finished' ? `高铁往返 + 2 晚住宿（${snap[0] ? snap[0].name : ''} 负责订票）` : null,
        submitted_by: snap[0] ? snap[0].name : '系统初始化', approved_by: c.status === 'announce' ? null : coach.name,
        approved_at: c.status === 'announce' ? null : d(-40),
      }, null);
    });
    if (i === 3) {
      activeMembers.slice(0, 6).forEach((m) => db.insert('ct_registration', {
        contest_id: cid, member_id: m.id, snapshot: JSON.stringify([{ id: m.id, name: m.name, student_no: m.student_no }]),
        apply_status: 'pending', fee_amount: 300, fee_paid: 0, submitted_by: m.name,
      }, null));
    }
    if (c.status === 'finished') {
      const medals = ['silver', 'bronze', 'honorable', 'none'];
      teamIds.slice(0, 4).forEach((tid, ti) => {
        db.insert('ct_result', {
          contest_id: cid, team_id: tid, rank_no: ti + 1 + (i === 0 ? 18 : 0), solved_count: 7 - ti, penalty: ri(30, 200),
          medal: i === 0 ? medals[ti] : pickOne(['gold', 'silver', 'bronze', 'honorable']), score: ri(60, 95), archived_at: c.start,
          note: ti === 0 && i === 0 ? '最后一题差 4 分钟罚时，复盘见简报' : null,
        }, null);
      });
    }
  });
  const regForFee = db.get('SELECT * FROM ct_registration WHERE apply_status=\'approved\' AND fee_amount>0', []);
  [
    { item: '报名费', amount: 680, status: 'paid', invoice: `INV-${ri(10000, 99999)}`, voucher: 'FIN-2026-0531' },
    { item: '交通费', amount: 1042, status: 'approved', invoice: `INV-${ri(10000, 99999)}`, voucher: null },
    { item: '住宿费', amount: 720, status: 'first_passed', invoice: `INV-${ri(10000, 99999)}`, voucher: null },
    { item: '市内交通', amount: 96, status: 'pending', invoice: null, voucher: null },
  ].forEach((f, i) => db.insert('ct_fee_record', {
    contest_id: contestIds[0], registration_id: regForFee ? regForFee.id : null, member_id: activeMembers[i].id,
    item: f.item, amount: f.amount, invoice_no: f.invoice, attachment_ref: f.invoice ? `sys_attachment: 票据-${i + 1}.jpg` : null,
    standard: f.item === '住宿费' ? '两人标间 ≤180 元/人/晚' : null, status: f.status,
    reviewer: f.status === 'pending' ? null : coach.name, reviewed_at: f.status === 'pending' ? null : d(-8),
    finance_voucher: f.voucher, remark: f.status === 'pending' ? '待补票据' : null,
  }, null));
  const summary0 = db.get('SELECT id FROM ct_result WHERE contest_id=? LIMIT 1', [contestIds[0]]);
  if (summary0) db.update('ct_contest', contestIds[0], { result_summary: JSON.stringify({ count: 4, awards: [{ medal: '银奖', members: 3 }, { medal: '铜奖', members: 3 }], brief: {
    contest: contestDefs[0].name, type: 'ICPC/CCPC 区域赛', date: contestDefs[0].start,
    materials: ['现场照片 12 张', '榜单截图', '试卷 PDF'], mistakes: ['网络流建模判断失误浪费 40 分钟', '签到题罚时 2 次'],
    highlights: ['DP 优化一题秒切', '队伍分工清晰'], reusable: ['区域赛常见结论速查表 v3', '签到题模板（前缀和+二分）'],
    summary: ' overall 表现稳中有失，银奖。建议在赛前一周专项突破网络流与计算几何。', author: coach.name, created_at: d(-12) },
  }) }, null);

  /* 13b. 校赛域增强（主题讨论 5 的 11 项，迁移 005）：让每个新表都有可演示的数据 */
  const campusId = contestIds[2];     // 已结束的校赛
  const onlineId = contestIds[1];     // 报名中的网络预选赛
  const campusTeams = db.all('SELECT DISTINCT team_id FROM ct_registration WHERE contest_id=? AND team_id IS NOT NULL', [campusId]).map((r) => r.team_id);
  const campusMembers = new Set();
  campusTeams.forEach((tid) => db.all('SELECT member_id FROM team_member WHERE team_id=? AND status=\'active\'', [tid]).forEach((m) => campusMembers.add(m.member_id)));
  const campusMemberIds = [...campusMembers];

  /* ① 赛事公告 + 已读回执 */
  const ctNoticeDefs = [
    { title: '赛前须知：机房与账号', content: '比赛在东九楼机房举行，请提前 30 分钟到场签到；账号为学号，密码赛前统一发放。', type: 'normal', level: 'urgent', ack: 1, day: -25 },
    { title: '成绩与奖项公示', content: '成绩单已公示，公示期 24 小时，如有异议请在赛事页提出。', type: 'result', level: 'normal', ack: 1, day: -21 },
  ];
  ctNoticeDefs.forEach((n) => {
    const nid = db.insert('ct_notice', {
      contest_id: campusId, title: n.title, content: n.content, notice_type: n.type, level: n.level,
      target: 'all', need_ack: n.ack, publisher: coach.name, published_at: d(n.day),
      total_count: campusMemberIds.length, read_count: 0,
    }, null);
    notify.push({ memberIds: campusMemberIds, title: `【${contestDefs[2].name}】${n.title}`, content: n.content, msgType: 'contest', bizRef: `ctnotice:${nid}`, sender: coach.name });
    const read = db.all(`SELECT id FROM ntf_message WHERE biz_ref=? ORDER BY id`, [`ctnotice:${nid}`]);
    read.forEach((m, i) => { if (i % 3 !== 0) db.update('ntf_message', m.id, { is_read: 1, read_at: d(n.day) }, null); });
    db.update('ct_notice', nid, { read_count: Math.ceil(read.length * 2 / 3) }, null);
  });

  /* ② 命题人库 + 赛题 + 评审 */
  const proposerIds = activeMembers.slice(0, 4).map((m, i) => db.insert('ct_proposer', {
    member_id: m.id, expertise: ['动态规划', '图论与网络流', '数据结构', '计算几何'][i],
    level: i === 0 ? 'chief' : (i === 1 ? 'senior' : 'normal'), nda_signed: 1, nda_at: d(-30), credit_count: 0,
    contact: `QQ 联系 ${m.code}`,
  }, null));
  const problemDefs = [
    { code: 'A', title: '签到题：区间求和', diff: '1', know: '前缀和', status: 'published', seal: 'open', prop: 0 },
    { code: 'B', title: '小球的路径', diff: '2', know: '动态规划', status: 'published', seal: 'open', prop: 0 },
    { code: 'C', title: '网络扩容', diff: '3', know: '网络流', status: 'decrypted', seal: 'open', prop: 1 },
    { code: 'D', title: '树上的询问', diff: '3', know: '树链剖分', status: 'sealed', seal: 'sealed', prop: 1 },
    { code: 'E', title: '凸包与切线', diff: '4', know: '计算几何', status: 'sealed', seal: 'sealed', prop: 3 },
    { code: 'F', title: '神秘的构造', diff: '4', know: '构造', status: 'approved', seal: 'open', prop: 2 },
  ];
  const problemIds = problemDefs.map((p) => {
    const id = db.insert('ct_problem', {
      contest_id: campusId, code: p.code, title: p.title, source: p.prop === 2 ? 'qb' : 'collect',
      proposer_id: proposerIds[p.prop], proposer_name: activeMembers[p.prop].name,
      difficulty: p.diff, knowledge: p.know,
      statement_ref: `题库/校赛${2026}/${p.code}-题面.pdf`, data_ref: `题库/校赛${2026}/${p.code}-data.zip`, solution_ref: `题库/校赛${2026}/${p.code}-题解.md`,
      status: p.status, seal_status: p.seal, sealed_at: p.seal === 'sealed' ? d(-24) : null,
      unseal_at: p.status === 'published' || p.status === 'decrypted' ? d(-22) : null,
      review_round: 1, avg_score: Number((ri(78, 96) / 10).toFixed(1)), note: null,
    }, null);
    db.update('ct_proposer', proposerIds[p.prop], { credit_count: Number(db.value('SELECT credit_count FROM ct_proposer WHERE id=?', [proposerIds[p.prop]]) || 0) + 1 }, null);
    db.insert('ct_problem_review', {
      problem_id: id, round_no: 1, reviewer_member_id: activeMembers[0].id, reviewer: activeMembers[0].name,
      verdict: 'pass', score: Number((ri(8, 10) + rnd()).toFixed(1)),
      comment: pickOne(['题意清晰，数据强度够', '样例可以再加一组边界', '难度贴合校赛中段', '建议补一档小数据']), reviewed_at: d(-27),
    }, null);
    return id;
  });

  /* ③ 赛事角色与排班 */
  const roleDefs = [
    { role: 'proposer', m: 0 }, { role: 'chief_reviewer', m: 0 }, { role: 'judge', m: 1 }, { role: 'chief_judge', m: 1 },
    { role: 'invigilator', m: 2 }, { role: 'checkin', m: 3 }, { role: 'tech', m: 2 }, { role: 'volunteer', m: 4 },
  ];
  roleDefs.forEach((r, i) => db.insert('ct_role', {
    contest_id: campusId, member_id: activeMembers[r.m].id, role: r.role,
    duty_date: contestDefs[2].start, slot: i < 4 ? 'fullday' : pickOne(['morning', 'afternoon']),
    station: r.role === 'checkin' ? '东九楼一层签到台' : (r.role === 'tech' ? '机房 A 区' : null),
    contact: activeMembers[r.m].phone || null, status: i < 5 ? 'done' : 'confirmed',
  }, null));
  db.insert('ct_role', { contest_id: onlineId, member_id: activeMembers[4].id, role: 'tech', duty_date: contestDefs[1].start, slot: 'fullday', status: 'assigned' }, null);

  /* ④ 奖项规则 + 按规则评奖（只改奖次，不重复写奖惩） */
  db.insert('ct_award_rule', {
    contest_id: campusId, gold_ratio: 0.15, silver_ratio: 0.25, bronze_ratio: 0.3, honorable_ratio: 0.1,
    min_teams: 4, max_award: 0, score_gold: 8, score_silver: 6, score_bronze: 5, score_honorable: 3,
    note: '校赛按队伍数比例评奖，小规模赛另按 min_teams 收敛',
  }, null);
  const campusResults = db.all('SELECT * FROM ct_result WHERE contest_id=? ORDER BY rank_no', [campusId]);
  campusResults.forEach((r, i) => db.update('ct_result', r.id, { medal: ['gold', 'silver', 'bronze', 'honorable'][i] || 'none', award_source: 'rule' }, null));

  /* ⑤ 公示与异议 */
  const pubId = db.insert('ct_publicity', {
    contest_id: campusId, scope: 'both', start_at: d(-22), end_at: d(-21), status: 'locked',
    snapshot: JSON.stringify({ results: campusResults.map((r) => ({ id: r.id, rank_no: r.rank_no })), takenAt: d(-22) }),
    objection_count: 1, handled_count: 1, publisher: coach.name, published_at: d(-22),
  }, null);
  db.insert('ct_objection', {
    publicity_id: pubId, contest_id: campusId, result_id: campusResults[1] ? campusResults[1].id : null,
    member_id: campusResults[1] ? db.value('SELECT member_id FROM team_member WHERE team_id=? LIMIT 1', [campusResults[1].team_id]) : null,
    reason: '封榜前最后一次提交的罚时统计疑有误差，申请核对。', status: 'accepted',
    handler: coach.name, handle_note: '核对后确认罚时多记 20 分钟，已更正排名。', handled_at: d(-21),
  }, null);

  /* ⑥ 获奖证书（含核验码） */
  campusResults.filter((r) => r.medal && r.medal !== 'none').forEach((r, i) => {
    const members = db.all('SELECT member_id FROM team_member WHERE team_id=? AND status=\'active\'', [r.team_id]).map((x) => x.member_id);
    members.forEach((mid, j) => {
      const seq = i * 3 + j + 1;
      const certNo = `CTC${String(campusId).padStart(3, '0')}-${String(seq).padStart(3, '0')}`;
      const vc = `SMOKE${String(seq).padStart(4, '0')}`;
      const cid = db.insert('ct_cert', {
        contest_id: campusId, result_id: r.id, member_id: mid, team_id: r.team_id, award: r.medal,
        cert_no: certNo, verify_code: vc, qr_payload: `icpc-contest-cert:${certNo}:${vc}`,
        template: 'campus_default', issued_at: d(-20), issued_by: coach.name, status: 'issued', download_count: ri(0, 3),
      }, null);
      if (j === 0) db.update('ct_result', r.id, { cert_id: cid }, null);
    });
  });

  /* ⑦ 赛事模板 */
  db.insert('ct_template', {
    name: '校赛标准模板（个人赛 40 队）',
    contest_type: 'campus', item_count: 8, from_contest_id: campusId, used_count: 1, is_public: 1,
    payload: JSON.stringify({ contest_type: 'campus', organizer: '计算机学院', duration_days: 1, location: '东九楼机房', team_quota: 40, fee_per_team: 0, problem_count: 6, award_rule: { gold_ratio: 0.15, silver_ratio: 0.25, bronze_ratio: 0.3, honorable_ratio: 0.1, min_teams: 4 } }),
    note: '下一届直接用，改日期即可',
  }, null);

  /* ⑧ 赛中异常工单 */
  db.insert('ct_issue', {
    contest_id: campusId, member_id: campusMemberIds[0] || null, team_id: campusTeams[0] || null,
    issue_type: 'judge_error', title: 'C 题提交后一直显示 Pending',
    description: '封榜前 3 分钟提交，直到结束都没有判题结果。', status: 'resolved',
    handler: coach.name, resolution: 'OJ 队列积压，赛后重判通过，已补记罚时。', resolved_at: d(-21),
  }, null);
  db.insert('ct_issue', {
    contest_id: campusId, member_id: campusMemberIds[3] || null, team_id: campusTeams[1] || null,
    issue_type: 'account', title: '账号无法登录比赛系统', description: '输入学号提示密码错误。', status: 'open',
  }, null);

  /* ⑨ 签到码与签到记录 */
  db.insert('ct_checkin_code', { contest_id: campusId, code: '246810', expire_at: d(-22), issued_by: coach.name, issued_at: d(-22), used_count: campusMemberIds.length, status: 'expired' }, null);
  db.insert('ct_checkin_code', { contest_id: onlineId, code: '135790', expire_at: d(6), issued_by: coach.name, issued_at: d(-1), used_count: 0, status: 'active' }, null);
  campusMemberIds.forEach((mid, i) => db.insert('ct_checkin', {
    contest_id: campusId, member_id: mid, team_id: campusTeams[Math.floor(i / 3)] || null,
    method: i % 4 === 0 ? 'manual' : 'code', code: i % 4 === 0 ? null : '246810',
    station: '东九楼一层签到台', status: i % 5 === 0 ? 'late' : 'present', checked_at: d(-22),
    operator: i % 4 === 0 ? coach.name : mid, remark: i % 5 === 0 ? '堵车迟到 10 分钟' : null,
  }, null));

  /* ⑩ 滚榜状态 */
  db.update('ct_contest', campusId, { board_state: 'final', board_reveal: campusResults.length, freeze_at: d(-22), public_rank: 1 }, null);
  db.update('ct_contest', onlineId, { board_state: 'live', board_reveal: 0, public_rank: 1 }, null);

  /* ⑪ 查重结果（外部工具导入） */
  if (campusTeams.length >= 2) {
    db.insert('ct_similarity', {
      contest_id: campusId, team_a_id: campusTeams[0], team_b_id: campusTeams[1],
      problem_code: 'C', similarity: 0.93, tool: 'MOSS', verdict: 'accepted',
      handler: coach.name, handle_note: '两份代码 80% 结构相同，认定为共享模板，扣分处理。', handled_at: d(-21),
      imported_by: coach.name, imported_at: d(-21),
    }, null);
    db.insert('ct_similarity', {
      contest_id: campusId, team_a_id: campusTeams[0], team_b_id: campusTeams[1],
      problem_code: 'A', similarity: 0.62, tool: 'MOSS', verdict: 'rejected',
      handler: coach.name, handle_note: '签到题写法趋同，属正常情况。', handled_at: d(-21),
      imported_by: coach.name, imported_at: d(-21),
    }, null);
    db.insert('ct_similarity', {
      contest_id: campusId, team_a_id: campusTeams[1], team_b_id: campusTeams[0],
      problem_code: 'E', similarity: 0.88, tool: 'MOSS', verdict: 'pending',
      imported_by: coach.name, imported_at: d(-20),
    }, null);
  }

  /* 14. 招新（覆盖各流程节点） */
  const APPLICANTS = [
    { name: '顾一', stage: 'submitted' }, { name: '钱二', stage: 'submitted' }, { name: '汤三', stage: 'first_review' },
    { name: '唐四', stage: 'written' }, { name: '贺五', stage: 'interview' }, { name: '黄六', stage: 'score' },
    { name: '林七', stage: 'publicity' }, { name: '刀八', stage: 'confirm' }, { name: '邓九', stage: 'admitted' },
    { name: '岑十', stage: 'rejected' }, { name: '莫十一', stage: 'rejected' },
  ];
  APPLICANTS.forEach((a, i) => {
    const written = ['submitted', 'first_review'].includes(a.stage) ? null : ri(40, 98);
    const interview = ['written', 'submitted', 'first_review'].includes(a.stage) ? null : ri(50, 96);
    const total = written !== null && interview !== null ? Number((written * 0.4 + interview * 0.6).toFixed(2)) : null;
    const id = db.insert('mem_apply', {
      apply_no: `AP${String(i + 1).padStart(5, '0')}`, name: a.name, student_no: `2025${String(1100000 + i * 211).slice(-7)}`,
      college: pickOne(COLLEGES), major: pickOne(MAJORS), grade: '2025',
      phone: `13${ri(1000000000, 9999999999)}`.slice(0, 11), email: `new${i + 1}@mail.scun.edu.cn`,
      direction: pickOne(DIRECTIONS), source: pickOne(['新生群', '线下宣讲', '师兄推荐']), self_intro: '高中信息学竞赛经历，希望加入协会系统训练',
      stage: a.stage === 'first_review' ? 'submitted' : a.stage,
      first_review_by: ['submitted'].includes(a.stage) ? null : directorSample.name,
      first_review_opinion: ['submitted'].includes(a.stage) ? null : '学号与年级校验通过，无重复报名',
      first_review_at: ['submitted'].includes(a.stage) ? null : d(-3),
      written_score: written, interview_score: interview, total_score: total,
      publicity_round: a.stage === 'publicity' ? '第一批' : null,
      publicity_start: a.stage === 'publicity' ? d(-1) : null, publicity_end: a.stage === 'publicity' ? d(2) : null,
      confirm_at: a.stage === 'confirm' || a.stage === 'admitted' ? d(-1) : null,
      fee_paid: a.stage === 'admitted' ? 1 : 0,
      reject_reason: a.stage === 'rejected' ? pickOne(['笔试未达 60 分', '面试缺勤']) : null,
      rank_no: total !== null ? ri(1, 11) : null,
    }, null);
    const nodes = ['submitted', 'first_review', 'written', 'interview', 'score', 'publicity', 'confirm', 'admitted'];
    const upto = nodes.indexOf(a.stage);
    nodes.slice(0, Math.max(1, upto + 1)).forEach((n, idx) => db.insert('mem_apply_log', {
      apply_id: id, node: n, operator: idx === 0 ? a.name : pickOne([directorSample.name, coach.name, president.name]),
      action: { submitted: '提交报名', first_review: '初审通过', written: '完成笔试', interview: '完成面试', score: '综合评定', publicity: '发布公示', confirm: '本人确认', admitted: '录取入会' }[n],
      opinion: n === 'score' ? `综合成绩 ${total}` : null,
    }, null));
    if (a.stage === 'admitted') {
      const mid = db.insert('mem_member', {
        code: db.nextCode('mem_member', 'code', 'MEM'), name: a.name, student_no: `2025${String(1100000 + i * 211).slice(-7)}`,
        college: pickOne(COLLEGES), major: pickOne(MAJORS), grade: '2025', phone: `13${ri(1000000000, 9999999999)}`.slice(0, 11),
        member_type: 'observer', member_status: 'probation', dept_id: pickOne(depts).id, direction: pickOne(DIRECTIONS),
        join_at: d(-1), probation_end_at: d(44), school_status: 'studying', remark: `由招新报名 AP${String(i + 1).padStart(5, '0')} 自动建档`,
      }, null);
      const certNo = `ICPC-2026-${String(mid).padStart(4, '0')}`;
      db.insert('mem_cert', { member_id: mid, cert_no: certNo, qr_payload: `icpc-member:${certNo}`, issued_at: d(-1) }, null);
      db.insert('sys_user', { username: `2025${String(mid).padStart(4, '0')}`, password_hash: auth.hashPassword('123456'), real_name: a.name, member_id: mid, role_code: 'observer', status: 'active' }, null);
      db.update('mem_apply', id, { member_id: mid }, null);
    }
  });

  /* 14.5 电子会员证：在册会员批量制证 + 补办/注销样例 */
  const certOwner = new Set(db.all('SELECT member_id FROM mem_cert WHERE is_deleted = 0').map((r) => r.member_id));
  db.all("SELECT id, join_at, member_status FROM mem_member WHERE is_deleted = 0 AND member_status IN ('active','probation') ORDER BY id").forEach((m, i) => {
    if (certOwner.has(m.id)) return;
    const year = String(m.join_at || '2026-01-01').slice(0, 4);
    const certNo = `ICPC-${year}-${String(m.id).padStart(4, '0')}`;
    db.insert('mem_cert', {
      member_id: m.id, cert_no: certNo, cert_type: 'electronic', qr_payload: `icpc-member:${certNo}`,
      issued_at: m.join_at || '2026-01-01', download_count: i % 6 === 0 ? ri(1, 8) : 0,
    }, null);
    certOwner.add(m.id);
  });
  /* 15. 异动与申诉 */
  db.insert('mem_change', {
    member_id: byName['华九'].id, change_type: 'inactivity', reason_type: 'other', reason: '连续 6 周无训练记录，考核 46.6 分',
    evidence: 'asm_record 自动触发', applicant: coach.name, director_review_by: directorSample.name, status: 'pending',
  }, null);
  db.insert('mem_change', {
    member_id: byName['朱壬'].id, change_type: 'voluntary_withdraw', reason_type: 'study', reason: '备战考研，无法保证训练时间',
    applicant: byName['朱壬'].name, director_review_by: directorSample.name, approve_by: president.name, approved_at: d(-20),
    status: 'approved', appeal_deadline: d(-13), permission_revoked: 1, asset_returned: 1, archived_at: d(-20),
  }, null);
  db.update('mem_member', byName['朱壬'].id, { member_status: 'withdrawn', withdraw_reason: 'study' }, null);
  db.insert('mem_change', {
    member_id: byName['施四'].id, change_type: 'graduate', reason_type: 'graduation', reason: '本科毕业，按章程转为荣誉会员',
    applicant: '系统自动判定', approve_by: president.name, approved_at: d(-60), status: 'approved', archived_at: d(-60),
  }, null);
  db.insert('mem_appeal', {
    member_id: byName['华九'].id, target_type: 'assessment', target_id: 1, reason: '9 月因急性肠胃炎请假 3 次，考勤分被低估，请求复核',
    evidence: '校医院证明 + 请假记录', applicant: byName['华九'].name, status: 'pending', deadline: d(5),
  }, null);
  db.insert('mem_appeal', {
    member_id: byName['朱壬'].id, target_type: 'member_change', target_id: 2, reason: '退会后希望保留资料库访问权限',
    applicant: byName['朱壬'].name, handler: president.name, handle_opinion: '可保留题库只读权限，训练任务权限不予恢复', handle_result: '部分同意', status: 'handled', handled_at: d(-12),
  }, null);

  /* 16. 通知 */
  const msgs = [
    { title: 'CCCC 网络预选赛报名截止提醒', content: `截止 ${contestDefs[1].reg}，请各队长完成行程登记。`, type: 'contest', biz: String(contestIds[1]) },
    { title: '2027 寒假集训报名开启', content: `${campDefs[1].start} ~ ${campDefs[1].end}，剩余名额 ${20 - 10}，需提交家长知情同意书。`, type: 'camp', biz: String(campIds[1]) },
    { title: '蓝桥杯校内选拔报名中', content: `截止 ${contestDefs[3].reg}，报名费 300 元/人，学校先行垫付。`, type: 'contest', biz: String(contestIds[3]) },
    { title: '学期考核结果公示', content: `已公示 ${TERM} 考核结果，异议期至 ${d(3)}。`, type: 'assessment', biz: 'asm' },
    { title: '招新第一批录取公示', content: '公示期 3 天，如有异议请通过申诉通道提交。', type: 'publicity', biz: 'applies' },
  ];
  msgs.forEach((m) => notify.push({ memberIds: activeMembers.map((x) => x.id), title: m.title, content: m.content, msgType: m.type, bizRef: m.biz, sender: coach.name }));
  db.all('SELECT id FROM ntf_message LIMIT 60').forEach((r, i) => { if (i % 3 === 0) db.update('ntf_message', r.id, { is_read: 1, read_at: d(-1) }, null); });

  /* 17. 证件回收（放在最后，确保读到最终会籍状态）：退会/除名/停权/毕业 → 注销电子证 */
  db.all("SELECT c.id, m.member_status FROM mem_cert c JOIN mem_member m ON m.id = c.member_id WHERE c.is_deleted = 0 AND c.revoked_at IS NULL AND m.is_deleted = 0 AND m.member_status IN ('withdrawn','expelled','suspended','graduated')").forEach((r) => {
    db.update('mem_cert', r.id, { revoked_at: d(-ri(5, 60)) }, null);
  });

  /* 18. 题库域增强演示数据（对应学习通主题讨论 2 的 10 项功能） */

  /* 18.1 知识点：别名（同义词检索）+ 停用（不再新绑定）+ 前置依赖 */
  leaves.forEach((k, i) => {
    if (i % 4 === 0) db.update('qb_knowledge', k.id, { alias: `${k.name}、${k.name}专题` }, null);
  });
  db.update('qb_knowledge', leaves[leaves.length - 1].id, { status: 'disabled' }, null);
  db.update('qb_knowledge', leaves[leaves.length - 2].id, { status: 'disabled' }, null);
  for (let i = 1; i < leaves.length; i += 1) {
    if (rnd() > 0.6) {
      db.insert('qb_knowledge_prereq', {
        knowledge_id: leaves[i].id, prereq_id: leaves[i - 1].id, weight: ri(1, 3),
        reason: pickOne(['需要先掌握基本写法', '是本章的预处理基础', '面试/周赛高频前置', '题面常与之一并出现']),
      }, null);
    }
  }

  /* 18.2 题目：难度动态校准（正确率驱动的建议，等待复核） */
  approved.forEach((p, i) => {
    if (i % 9 === 0) {
      const done = ri(9, 28); const passed = ri(1, Math.max(2, Math.floor(done * 0.12)));
      db.update('qb_problem', p.id, {
        suggest_difficulty: String(Math.min(5, Number(p.difficulty) + 1)), calibrate_status: 'suggested',
        calibrate_note: `样本 ${done} 人做完，一次通过 ${passed} 人（${(passed / done * 100).toFixed(1)}%）`,
      }, null);
    }
    if (i % 13 === 0) db.update('qb_problem', p.id, { calibrate_status: 'kept', calibrated_by: coach.name, calibrated_at: d(-ri(2, 40)), calibrate_note: '复核认为难度贴合实际，维持不变' }, null);
  });

  /* 18.3 题目版本快照（历史可回滚） */
  problems.slice(0, 16).forEach((p) => {
    const v = ri(1, 3);
    for (let n = 1; n <= v; n += 1) {
      db.insert('qb_problem_version', {
        problem_id: p.id, version_no: n,
        snapshot: { code: p.code, title: p.title, difficulty: p.difficulty, statement: `第 ${n} 版题面：${p.title}` },
        changed_fields: n === 1 ? 'title,statement' : pickOne(['statement', 'statement,difficulty', 'sample_io', 'hint']),
        reason: pickOne(['初始录入', '修正数据范围', '加强测试数据后改题干', '表述歧义修订', '难度重估']),
      }, null);
    }
  });

  /* 18.4 测试用例（一期只管理数据，判题留二期） */
  approved.slice(0, 24).forEach((p) => {
    const n = ri(3, 6);
    for (let j = 0; j < n; j += 1) {
      const input = j === 0 ? '2\n3 5\n1 2 3\n' : `${ri(1, 200)}\n${Array.from({ length: ri(2, 6) }, () => ri(1, 10000)).join(' ')}\n`;
      db.insert('qb_testcase', {
        problem_id: p.id, name: j === 0 ? 'sample_1' : `case_${j + 1}`,
        input_text: input, output_text: `${ri(-1, 998244352)}\n`, is_sample: j === 0 ? 1 : 0,
        score: j === 0 ? 0 : Math.round(100 / (n - 1)),
        description: j === 0 ? '题面样例' : pickOne(['边界 n=1', '随机大数据', '全相同元素', '答案为 0', '取模临界', '反样例 hack']),
        data_size: Buffer.byteLength(input, 'utf8') + 8,
      }, null);
    }
  });

  /* 18.5 错题本：从训练提交记录派生（做过但没 AC 即错题） */
  const wrongRows = db.all(`SELECT a.member_id AS mid, ti.problem_id AS pid, MAX(a.done_at) AS at,
        SUM(a.submit_count) AS sc, SUM(a.accepted_count) AS ac
      FROM trn_assignment a JOIN trn_task_item ti ON ti.task_id = a.task_id
      WHERE a.status = 'done' AND ti.problem_id IS NOT NULL AND COALESCE(a.submit_count,0) > COALESCE(a.accepted_count,0)
      GROUP BY a.member_id, ti.problem_id LIMIT 200`);
  wrongRows.forEach((r) => {
    const kn = db.get('SELECT knowledge_id FROM qb_problem_knowledge WHERE problem_id=? ORDER BY is_primary DESC LIMIT 1', [r.pid]);
    const mastered = rnd() > 0.72 ? 1 : 0;
    db.insert('qb_wrong_book', {
      member_id: r.mid, problem_id: r.pid, knowledge_id: kn ? kn.knowledge_id : null,
      wrong_count: ri(1, 4), first_wrong_at: r.at, last_wrong_at: r.at,
      wrong_reason: rnd() > 0.3 ? pickOne(['concept', 'thinking', 'impl', 'edge', 'complexity', 'careless', 'timeout']) : null,
      note: rnd() > 0.78 ? pickOne(['下次先写暴力再优化', '忘了 long long', '这题要看两份题解', '板子没背熟']) : null,
      source: 'auto', is_mastered: mastered, mastered_at: mastered ? d(-ri(1, 20)) : null, retry_count: ri(0, 3),
    }, null);
  });

  /* 18.6 题目收藏与个人题单 */
  members.slice(0, 16).forEach((m) => {
    pickSome(approved, ri(2, 7)).forEach((p, i) => db.insert('qb_favorite', {
      member_id: m.id, problem_id: p.id, group_name: pickOne(['默认收藏', '经典题', '待复盘', '模板题', '考前冲刺']),
      note: rnd() > 0.8 ? pickOne(['考前再刷', '可作为模板', '讲解用']) : null, sort: i,
    }, null));
  });

  /* 18.7 常用检索方案 */
  [
    ['周赛常用水题', { status: 'approved', difficulty: '2,3', sort: 'wrong_rate' }, 1],
    ['待复核题目', { status: 'pending_review' }, 1],
    ['图论高难题', { difficulty: '4,5', keyword: '图' }, 0],
    ['出题人我的待办', { status: 'draft' }, 0],
    ['近半年新题', { status: 'approved', origin: 'Codeforces' }, 1],
  ].forEach((x, i) => db.insert('qb_search_scheme', {
    member_id: members[i % 8].id, name: x[0], params: x[1], is_public: x[2], use_count: ri(1, 24),
  }, null));

  /* 18.8 题目纠错反馈工单 */
  const FB_CASES = [
    ['statement', '题面里 n 的范围没写清楚，第二段的 m 与第一段的 n 关系不明确'],
    ['sample', '样例输出第二组应为 -1，题面写的是 1'],
    ['weak_data', '数据只有 20 组，纯暴力的 O(n^2) 也能过，建议加 n=2e5 的 hack'],
    ['answer', '标程在 n=1 时 WA，怀疑特判漏了'],
    ['link', '外链指向的洛谷题目改版后 404 了'],
    ['knowledge_tag', '标注为「动态规划」，实际是并查集+贪心'],
    ['difficulty', '标 3 星偏低，周赛只有 2/40 人做出，建议 4 星'],
    ['duplicate', '与 P00012 完全一致，只是换了背景'],
    ['weak_data', '随机数据太强，单调栈优化没被卡'],
    ['statement', '「不超过 m」是否包含等于 m 存在歧义'],
  ];
  FB_CASES.forEach((x, i) => {
    const p = approved[(i * 7) % approved.length];
    const m = members[(i * 3) % members.length];
    const status = pickOne(['pending', 'pending', 'processing', 'resolved', 'resolved', 'rejected']);
    db.insert('qb_feedback', {
      feedback_no: `FB${String(i + 1).padStart(4, '0')}`, problem_id: p.id, member_id: m.id, reporter: m.name,
      feedback_type: x[0], description: `${p.title}：${x[1]}`,
      evidence: status === 'pending' ? null : pickOne(['附本地 3 组 hack 数据', '附 AC/WA 提交截图说明', '附两份题解对比']),
      status, handler: status === 'pending' ? null : coach.name,
      handle_opinion: status === 'resolved' ? '已补数据并更新题面，谢谢反馈' : status === 'rejected' ? '复核后原描述无误，已在 hint 中补充说明' : null,
      fixed_at: status === 'resolved' ? d(-ri(1, 25)) : null,
    }, null);
  });

  /* 18.9 模拟赛套题：已结束一场（含答题数据）+ 进行中一场 + 草稿一场 */
  const mkPaper = (name, type, status, dur, freeze, picks, offset) => {
    const pid = db.insert('qb_mock_paper', {
      code: db.nextCode('qb_mock_paper', 'code', 'MP', 4), name, paper_type: type,
      pick_mode: 'manual', duration_min: dur, freeze_after_min: freeze,
      start_at: d(offset), end_at: d(offset + 0.05), status,
      visibility: 'internal', issue_note: pickOne(['全程计时，禁止跨队讨论', '限时提交，赛后统一解封', '按正式赛流程执行']),
    }, null);
    picks.forEach((p, i) => db.insert('qb_mock_paper_item', { paper_id: pid, problem_id: p.id, sort: i + 1, score: pickOne([100, 100, 150, 200]), required: 1 }, null));
    db.update('qb_mock_paper', pid, { total_score: db.value('SELECT COALESCE(SUM(score),0) AS s FROM qb_mock_paper_item WHERE paper_id=?', [pid]) }, null);
    return pid;
  };
  const done = approved.filter((p, i) => i % 3 === 0).slice(0, 6);
  const running = approved.filter((p, i) => i % 5 === 2).slice(0, 5);
  const draft = approved.slice(60, 63);
  const p1 = mkPaper('秋季学期第 8 周模拟赛（已结束）', 'mock', 'finished', 150, 120, done, -18);
  const p2 = mkPaper('第 12 周周赛模拟（进行中）', 'weekly', 'running', 120, 90, running, -1);
  mkPaper('区域赛拉练卷（命制中）', 'special', 'draft', 300, 0, draft, 4);

  const taskFor = (paperId, title, offset, closed) => {
    const items = db.all('SELECT problem_id, sort FROM qb_mock_paper_item WHERE paper_id=? ORDER BY sort', [paperId]);
    const t = db.insert('trn_task', {
      code: db.nextCode('trn_task', 'code', 'TT', 5), title, task_type: 'mock',
      start_at: d(offset), deadline: d(offset + 0.08), required: 1, status: closed ? 'closed' : 'published',
    }, null);
    items.forEach((i) => db.insert('trn_task_item', { task_id: t, problem_id: i.problem_id, required: 1, sort: i.sort }, null));
    members.slice(0, 22).forEach((m, idx) => {
      const solved = closed ? ri(0, items.length) : (idx % 3 === 0 ? ri(0, items.length) : 0);
      const submits = solved + ri(0, 9);
      db.insert('trn_assignment', {
        task_id: t, member_id: m.id, status: closed ? 'done' : (idx % 3 === 0 ? 'done' : 'pending'),
        done_at: closed ? d(offset + 0.06) : (idx % 3 === 0 ? d(offset + 0.06) : null),
        submit_count: closed ? submits : (idx % 3 === 0 ? submits : 0),
        accepted_count: closed ? solved : (idx % 3 === 0 ? solved : 0),
        score: closed ? Math.max(solved * 100 - (submits - solved) * 20, 0) : null,
      }, null);
    });
    return t;
  };
  const t1 = taskFor(p1, `【模拟赛】${db.get('SELECT name AS n FROM qb_mock_paper WHERE id=?', [p1]).n}`, -18, true);
  db.update('qb_mock_paper', p1, { task_id: t1 }, null);
  const t2 = taskFor(p2, `【模拟赛】${db.get('SELECT name AS n FROM qb_mock_paper WHERE id=?', [p2]).n}`, -1, false);
  db.update('qb_mock_paper', p2, { task_id: t2 }, null);
  // 赛后通过率反哺难度校准：给已结束那场里通过率极端的题打建议
  db.all('SELECT problem_id FROM qb_mock_paper_item WHERE paper_id=?', [p1]).forEach((r) => {
    const solved = Number(db.value('SELECT COUNT(*) AS c FROM trn_assignment WHERE task_id=? AND accepted_count >= 1 AND is_deleted=0', [t1]) || 0);
    if (rnd() > 0.55) {
      db.update('qb_problem', r.problem_id, {
        calibrate_status: 'suggested', suggest_difficulty: String(Math.min(5, Number(db.get('SELECT difficulty AS d FROM qb_problem WHERE id=?', [r.problem_id]).d) + 1)),
        calibrate_note: `模拟赛 ${solved} 人做出，区分度偏低，建议升一级`,
      }, null);
    }
  });

  /* 19. 训练域增强演示数据（对应学习通主题讨论 3「训练管理子系统」的 12 项功能） */
  const nowIso = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
  const weekMonday = (() => { const t = new Date(); const off = (t.getDay() + 6) % 7; return new Date(t.getTime() - off * 864e5).toISOString().slice(0, 10); })();

  /* 19.1 功能① 训练阶段：秋季计划拆三段，并把已有任务归入阶段 */
  const stageDefs = [
    { name: '第一阶段·基础语法与模拟', type: 'basic', start: d(-80), end: d(-52), goal: '吃透输入输出、模拟、枚举与排序', require: '阶段任务完成率≥90%，月度测评≥60 分', target: 60 },
    { name: '第二阶段·算法专题强化', type: 'advance', start: d(-51), end: d(-14), goal: '二分 / DP / 图论三大专题过题量达标', require: '完成率≥85%，错题掌握率≥60%', target: 80 },
    { name: '第三阶段·赛前冲刺与队伍合练', type: 'sprint', start: d(-13), end: d(40), goal: '五小时全真模拟，队伍分工定型', require: '模拟赛≥4 题，个人规划连续 4 周达标', target: 60 },
  ];
  const stageIds = [];
  stageDefs.forEach((s, i) => {
    stageIds.push(db.insert('trn_stage', {
      plan_id: planIds[0], name: s.name, code: db.nextCode('trn_stage', 'code', 'TS', 4), stage_type: s.type,
      start_date: s.start, end_date: s.end, goal: s.goal, require_note: s.require, target_count: s.target,
      prev_stage_id: i ? stageIds[i - 1] : null, status: i === 2 ? 'active' : 'archived', sort: i + 1,
    }, null));
  });
  tasks.slice(0, 14).forEach((t, i) => db.update('trn_task', t.id, {
    stage_id: stageIds[i < 5 ? 0 : (i < 10 ? 1 : 2)], weight: t.type === 'monthly' ? 2 : 1,
    tier: i === 12 ? 'backup' : null,
  }, null));

  /* 19.2 功能⑦ 梯队：按平台 rating 分主力/二队/梯队/新秀，毕业转荣誉 */
  members.forEach((m) => {
    let tier;
    if (m.name === coach.name) tier = 'honor';
    else if (m.member_status === 'graduated') tier = 'honor';
    else if (m.member_status === 'withdrawn') tier = 'rookie';
    else {
      const r = Number(m.rating || 0);
      tier = r >= 1900 ? 'main' : (r >= 1550 ? 'second' : (r >= 1200 ? 'backup' : 'rookie'));
    }
    db.update('mem_member', m.id, { tier }, null);
  });
  const tierMembers = (code) => db.all("SELECT id,name FROM mem_member WHERE is_deleted=0 AND tier=?", [code]);

  /* 19.3 功能② 预警规则 + 存量预警（口径与 /training/alerts/scan 一致） */
  const alertRuleIds = [
    { name: '截止前 2 天未完成提醒', type: 'deadline_near', threshold: 2, to_member: 1, to_coach: 1, remark: '会员本人 + 教练同时收到站内信' },
    { name: '逾期满 1 天即预警', type: 'overdue', threshold: 1, to_member: 1, to_coach: 1, remark: '教练端进逾期汇总表' },
    { name: '连续 7 天无训练打卡', type: 'inactive', threshold: 7, to_member: 1, to_coach: 1, remark: '只看了没练也算落后' },
    { name: '阶段完成率低于 70%', type: 'stage_lag', threshold: 70, to_member: 0, to_coach: 1, remark: '阶段滞后只提醒教练，避免刷屏' },
  ].map((r) => db.insert('trn_alert_rule', { name: r.name, rule_type: r.type, threshold: r.threshold, to_member: r.to_member, to_coach: r.to_coach, enabled: 1, remark: r.remark, dept_id: null, tier: null }, null));
  const overHits = db.all(`SELECT a.member_id, a.task_id, t.title, t.deadline, m.name,
      CAST(julianday('now') - julianday(t.deadline) AS INTEGER) AS lag_days
      FROM trn_assignment a JOIN trn_task t ON t.id=a.task_id JOIN mem_member m ON m.id=a.member_id
      WHERE a.status!='done' AND t.is_deleted=0 AND t.deadline < date('now') ORDER BY t.deadline DESC LIMIT 12`);
  overHits.forEach((h, i) => {
    const handled = i % 4 === 0;
    db.insert('trn_alert', {
      rule_id: alertRuleIds[1], member_id: h.member_id, task_id: h.task_id, alert_type: 'overdue', level: 'danger',
      content: `逾期提醒：${h.name} 的训练任务「${h.title}」已逾期 ${h.lag_days} 天（截止 ${h.deadline}），仍未完成`,
      snapshot: JSON.stringify({ deadline: h.deadline, title: h.title }), status: handled ? 'handled' : 'open',
      handled_by: handled ? coach.name : null, handled_at: handled ? nowIso() : null,
      handle_note: handled ? '已单独约谈，本周内补完' : null,
    }, null);
  });
  const inactiveHits = db.all(`SELECT m.id AS member_id, m.name, (SELECT MAX(checkin_date) FROM trn_checkin WHERE member_id=m.id) AS last_day
      FROM mem_member m WHERE m.is_deleted=0 AND m.member_status IN ('active','probation')
        AND (SELECT MAX(checkin_date) FROM trn_checkin WHERE member_id=m.id) < date('now','-6 day') LIMIT 4`);
  inactiveHits.forEach((h) => db.insert('trn_alert', {
    rule_id: alertRuleIds[2], member_id: h.member_id, task_id: null, alert_type: 'inactive', level: 'warn',
    content: `连续缺练提醒：${h.name} 自 ${h.last_day || '无记录'} 起未再打卡`, snapshot: JSON.stringify({ last_day: h.last_day }),
    status: 'open',
  }, null));
  db.all(`SELECT a.member_id, a.task_id, t.title, t.deadline, m.name
      FROM trn_assignment a JOIN trn_task t ON t.id=a.task_id JOIN mem_member m ON m.id=a.member_id
      WHERE a.status!='done' AND t.is_deleted=0 AND t.deadline BETWEEN date('now') AND date('now','+3 day') LIMIT 6`).forEach((h) => {
    db.insert('trn_alert', { rule_id: alertRuleIds[0], member_id: h.member_id, task_id: h.task_id, alert_type: 'deadline_near', level: 'info',
      content: `临期提醒：${h.name} 的「${h.title}」将于 ${h.deadline} 截止，尚未提交完成情况`, snapshot: JSON.stringify({ deadline: h.deadline, title: h.title }), status: 'open' }, null);
  });

  /* 19.4 功能③ 补卡申请与审批（pending / approved / rejected 三种状态各留样例）+ 打卡内容结构化 */
  const applyReasons = ['急性肠胃炎在校医院输液，有就诊记录', '代表学校参加数学建模竞赛冲突', '宿舍断电导致漏打卡，实际在自习室训练'];
  db.all("SELECT c.id, c.member_id, c.checkin_date, c.status, m.name FROM trn_checkin c JOIN mem_member m ON m.id=c.member_id WHERE c.status='absent' ORDER BY c.checkin_date DESC LIMIT 6").forEach((a, i) => {
    const state = i % 3;
    const st = ['pending', 'approved', 'rejected'][state];
    db.update('trn_checkin', a.id, {
      apply_status: st, apply_reason: applyReasons[i % 3], apply_at: d(-2), want_status: st === 'rejected' ? 'leave' : 'present',
      status: st === 'approved' ? 'present' : a.status,
      approver: st === 'pending' ? null : coach.name, approve_at: st === 'pending' ? null : nowIso(),
      approve_note: st === 'pending' ? null : (st === 'approved' ? '已核实就诊记录，补为出勤' : '未提供佐证材料，维持缺勤，下次请提前报备'),
    }, null);
  });
  db.all('SELECT id FROM trn_checkin ORDER BY checkin_date DESC LIMIT 140').forEach((r, i) => db.update('trn_checkin', r.id, {
    duration_min: ri(45, 280), solved_count: ri(0, 9),
    problem_note: i % 4 === 0 ? pickOne(['线段树区间边界写崩', 'DP 状态转移漏了一种情况', '读题没注意数据范围导致爆 int', '并查集路径压缩忘了初始化']) : null,
  }, null));

  /* 19.5 功能④ 训练复盘（任务/阶段/模拟赛三类，含教练点评与待点评） */
  const mistakePool = ['读题不仔细，漏看输出格式', '边界条件没考虑空串和单元素', '贪心策略想当然，反例没验', '模板背得不熟，现场手写调了 40 分钟', '爆 int 没开 long long', '对拍脚本没写，交上去才发现'];
  const improvePool = ['每天固定 2 道题只做边界构造', '建立自己的模板本并周赛强制手写', '提交前先造 3 组极端数据', '错题 48 小时内必须重做一遍', '赛后 24 小时内补题并写复盘'];
  const doneTasks = tasks.filter((t) => t.deadline < d(-2)).map((t) => ({ ...t, title: (db.get('SELECT title FROM trn_task WHERE id=?', [t.id]) || {}).title || ('#' + t.id) }));
  pickSome(activeMembers, 12).forEach((m, i) => {
    const kind = i % 4 === 3 ? 'mockpaper' : (i % 5 === 0 ? 'stage' : 'task');
    const t = pickOne(doneTasks);
    const kn = pickSome(leaves, ri(1, 3)).map((k) => k.id);
    const reviewed = i % 3 !== 0;
    db.insert('trn_review', {
      member_id: m.id, kind, task_id: kind === 'task' ? t.id : null, stage_id: kind === 'stage' ? stageIds[i % 3] : null,
      mock_paper_id: null, contest_id: null,
      title: kind === 'stage' ? `${stageDefs[i % 3].name} 复盘` : (kind === 'mockpaper' ? `模拟赛（${t.deadline.slice(5)}）复盘` : `题单「${t.title}」复盘`),
      content: pickOne(['这一期题单以图论为主，最短路两种写法都练到了，建图还是偏慢。', '本周状态压缩 DP 从完全不会到能独立做出 2 题，主要是把枚举子集的模板吃透了。', '模拟赛暴露了心态问题：前两个小时卡在 C 题，导致后面的简单题没时间写。', '计算几何那几道题把叉积方向判断彻底弄清了，但精度处理还是要多练。']),
      mistakes: JSON.stringify(pickSome(mistakePool, ri(1, 3))),
      improvements: JSON.stringify(pickSome(improvePool, ri(1, 2))),
      knowledge_ids: JSON.stringify(kn), problem_ids: JSON.stringify(pickSome(approved, ri(1, 3)).map((p) => p.id)),
      hours: Number((ri(20, 180) / 30).toFixed(1)), status: reviewed ? 'reviewed' : 'submitted',
      coach_note: reviewed ? pickOne(['总结到位，下周把对拍脚本补上。', '心态问题很常见，建议按 40 分钟一题设上限。', '把这周的错题重做一遍，下周一抽查。']) : null,
      coach_member_id: reviewed ? coach.id : null, reviewed_at: reviewed ? d(-ri(1, 6)) : null,
    }, null);
  });

  /* 19.6 功能⑤ 任务模板复用 + 定时下发 */
  const tplDefs = [
    { name: '每日基础题单（6 题）', type: 'daily', days: 3, desc: '按知识点轮换：单点题 + 一道思维题收尾' },
    { name: '每周限时赛（5 题）', type: 'weekly', days: 5, desc: '难度 2~4 混合，限时 3 小时，赛后必须写复盘' },
    { name: '错题重练题单', type: 'daily', days: 7, desc: '从错题本未掌握项抽 8 题，一周内清零' },
  ];
  tplDefs.forEach((t) => db.insert('trn_task_template', {
    name: t.name, code: db.nextCode('trn_task_template', 'code', 'TM', 4), task_type: t.type, duration_days: t.days,
    description: t.desc, items: JSON.stringify(pickSome(approved, t.name.includes('错题') ? 8 : 6).map((p, i) => ({ problem_id: p.id, knowledge_id: p.knowledgeId, required: 1, sort: i }))),
    scope_dept_id: null, tier: t.type === 'weekly' ? null : 'rookie', use_count: ri(2, 9),
  }, null));
  const scheduledTask = db.insert('trn_task', {
    code: db.nextCode('trn_task', 'code', 'TT', 5), plan_id: planIds[0], stage_id: stageIds[2], tier: null, team_id: null,
    template_id: db.value('SELECT id FROM trn_task_template ORDER BY id LIMIT 1'), title: `每日题单·定时下发（${d(1).slice(5)}）`, task_type: 'daily',
    start_at: d(1), deadline: d(4), required: 1, status: 'scheduled', publish_at: `${d(1)} 09:00:00`, weight: 1,
  }, null);
  pickSome(approved, 6).forEach((p, i) => db.insert('trn_task_item', { task_id: scheduledTask, problem_id: p.id, knowledge_id: p.knowledgeId, required: 1, sort: i }, null));

  /* 19.7 功能⑥ 个人训练规划（含被修改过、留旧快照的样例） */
  const goalPool = ['把 DP 的背包类吃透，错题清零', '图论最短路和生成树各刷 15 题', '提高手速：周赛稳定 3 题', '补齐数论快速幂与同余方程', '专攻字符串，KMP/Hash 模板默写'];
  const planStatus = ['approved', 'submitted', 'draft', 'approved', 'rejected'];
  activeMembers.slice(0, 4).concat(pickSome(activeMembers.slice(4), 12)).forEach((m, i) => {
    const status = planStatus[i % planStatus.length];
    const kn = pickSome(leaves, ri(1, 3)).map((k) => k.id);
    db.insert('trn_personal_plan', {
      member_id: m.id, week_start: i % 5 === 4 ? d(-7) : weekMonday,
      target_count: ri(8, 26), hour_count: ri(6, 24), knowledge_ids: JSON.stringify(kn),
      goal: pickOne(goalPool), note: i % 3 === 0 ? '周三晚上有课，训练时间集中在周末' : null,
      status, revision: i % 4 === 0 ? 2 : 1,
      prev_snapshot: i % 4 === 0 ? JSON.stringify({ revision: 1, target_count: ri(4, 10), hour_count: ri(3, 8), goal: '目标定低了，本周上调', status: 'draft', at: d(-3) }) : null,
      coach_note: status === 'approved' ? '目标合理，周末抽查完成质量' : (status === 'rejected' ? '本周题量偏高，先保证正确率再提量' : null),
      coach_member_id: (status === 'approved' || status === 'rejected') ? coach.id : null,
      reviewed_at: (status === 'approved' || status === 'rejected') ? d(-1) : null,
    }, null);
  });

  /* 19.8 功能⑧ 训练资源库 */
  const resDefs = [
    { name: 'ICPC 常用代码模板（并查集/线段树/最短路）', type: 'template', kn: '线段树', vis: 'all', desc: '协会统一模板本，禁止直接在赛场手写未验证版本', rec: ['main', 'second', 'backup'] },
    { name: '动态规划专题讲义（背包/区间/状压）', type: 'doc', kn: '动态规划', vis: 'all', desc: '含 24 道经典例题与状态转移推导过程', rec: ['second', 'backup'] },
    { name: '图论专题讲解录屏', type: 'video', kn: '最短路', vis: 'formal', desc: '内部培训回放，1 小时 20 分', rec: ['second'] },
    { name: 'Codeforces 1500 分题单（30 题）', type: 'link', kn: '贪心', vis: 'all', desc: 'https://codeforces.com/problemset?order=BY_RATING_ASC&tags=greedy', rec: ['backup', 'rookie'] },
    { name: '区域赛真题逐题题解', type: 'note', kn: '模拟', vis: 'formal', desc: '含多种写法对比与坑点标注', rec: ['main'] },
    { name: '快速幂与模运算笔记', type: 'note', kn: '数论', vis: 'all', desc: '新人友好版，附 5 道入门练习', rec: ['rookie'] },
    { name: '对拍脚本模板（Windows/Linux）', type: 'template', kn: '模拟', vis: 'all', desc: '随机数据生成器 + 暴力验证，赛前排雷必备', rec: ['main', 'second'] },
    { name: '新人入门训练路径（第一阶段）', type: 'doc', kn: '枚举', vis: 'internal', desc: '观察会员 8 周入门路线，含转正考核标准', rec: ['rookie'] },
  ];
  resDefs.forEach((r, i) => {
    const kn = db.get('SELECT id FROM qb_knowledge WHERE name LIKE ? AND is_deleted=0', [`%${r.kn}%`]);
    db.insert('trn_resource', {
      name: r.name, code: db.nextCode('trn_resource', 'code', 'TR', 4), res_type: r.type,
      url: r.type === 'link' ? r.desc : (r.type === 'video' ? 'https://example-scun.internal/vod/trn-00' + (i + 1) : null),
      attach_id: null, description: r.type === 'link' ? '外部题单，登录后按顺序刷' : r.desc,
      knowledge_id: kn ? kn.id : null, stage_id: i % 3 === 0 ? stageIds[i % 3] : null, task_id: i === 1 ? tasks[3].id : null,
      visibility: r.vis, download_count: ri(3, 86), recommended_for: JSON.stringify(r.rec),
    }, null);
  });

  /* 19.9 功能⑨ 训练积分：权重可配 + 按启用规则结算留档（与 /training/points/calc 同口径） */
  const pointRuleId = db.insert('trn_point_rule', {
    name: '默认权重（讨论区第 35 楼口径）', period: TERM, w_attend: 20, w_task: 30, w_contest: 30, w_test: 20, enabled: 1,
    note: '考勤 20 / 题单 30 / 周赛 30 / 测试 20，四项合计 100',
  }, null);
  db.insert('trn_point_rule', { name: '冲刺期加大周赛权重', period: TERM, w_attend: 15, w_task: 25, w_contest: 40, w_test: 20, enabled: 0, note: '备用方案，区域赛前一个月切换' }, null);
  const resourceMod = require('../modules/resource');
  activeMembers.forEach((m) => {
    const dims = resourceMod.helpers.rawDims(m.id, TERM);
    const p = { attend: dims.attend.score * 20 / 100, task: dims.task.score * 30 / 100, contest: dims.contest.score * 30 / 100, test: dims.test.score * 20 / 100 };
    const total = Number((p.attend + p.task + p.contest + p.test).toFixed(2));
    db.insert('trn_point', {
      member_id: m.id, period: TERM, rule_id: pointRuleId,
      attend_point: Number(p.attend.toFixed(2)), task_point: Number(p.task.toFixed(2)),
      contest_point: Number(p.contest.toFixed(2)), test_point: Number(p.test.toFixed(2)), total,
      detail: JSON.stringify({ raw: dims, weighted: p, rule: { name: '默认权重（讨论区第 35 楼口径）', w: [20, 30, 30, 20] } }),
      calc_at: nowIso(),
    }, null);
  });

  /* 19.10 功能⑪ 队伍合练：每队一条队内任务 + 队内分工（读题/主编码/调试） */
  teamIds.forEach((tid, i) => {
    const rows = db.all("SELECT id, member_id, seat FROM team_member WHERE team_id=? AND status='active' AND is_deleted=0 ORDER BY seat", [tid]);
    const roles = ['captain', 'reader', 'coder'];
    rows.forEach((r, k) => db.update('team_member', r.id, { role: r.seat === 1 ? 'captain' : (roles[(k + 1) % 3] === 'captain' ? 'debugger' : roles[(k + 1) % 3]) }, null));
    const qid = db.insert('trn_task', {
      code: db.nextCode('trn_task', 'code', 'TT', 5), plan_id: planIds[0], stage_id: stageIds[2], team_id: tid, tier: 'main',
      title: `队伍合练·${db.value('SELECT name FROM team_team WHERE id=?', [tid])} 五小时模拟`, task_type: 'mock',
      start_at: d(-5 + i), deadline: d(1), required: 1, status: 'assigned', weight: 2,
    }, null);
    pickSome(approved, 6).forEach((p, idx) => db.insert('trn_task_item', { task_id: qid, problem_id: p.id, knowledge_id: p.knowledgeId, required: 1, sort: idx }, null));
    rows.forEach((r) => db.insert('trn_assignment', {
      task_id: qid, member_id: r.member_id, status: i === 0 ? 'done' : 'pending', done_at: i === 0 ? d(-1) : null,
      submit_count: ri(3, 18), accepted_count: ri(1, 5), score: i === 0 ? ri(60, 95) : null,
    }, null));
  });
  const mainIds = tierMembers('main').map((r) => r.id);
  if (mainIds.length) {
    const bt = db.insert('trn_task', {
      code: db.nextCode('trn_task', 'code', 'TT', 5), plan_id: planIds[0], stage_id: stageIds[2], tier: 'main',
      title: '主力队冲刺题单（区域赛前两周）', task_type: 'special', start_at: d(-3), deadline: d(11), required: 1, status: 'assigned', weight: 3,
    }, null);
    pickSome(approved, 10).forEach((p, idx) => db.insert('trn_task_item', { task_id: bt, problem_id: p.id, knowledge_id: p.knowledgeId, required: 1, sort: idx }, null));
    mainIds.forEach((id) => db.insert('trn_assignment', { task_id: bt, member_id: id, status: rnd() > 0.4 ? 'done' : 'pending', done_at: rnd() > 0.4 ? d(-1) : null, submit_count: ri(4, 20), accepted_count: ri(2, 8) }, null));
  }

  /* 19.11 预警与复盘推送（会员端能看到站内信） */
  const alertSample = db.all("SELECT a.id, a.member_id, a.content FROM trn_alert a WHERE a.status='open' LIMIT 6");
  alertSample.forEach((a) => notify.push({ memberIds: [a.member_id], title: '训练预警（逾期提醒）', content: a.content, msgType: 'task', bizRef: a.id, sender: '训练预警' }));
  const reviewSample = db.all("SELECT r.id, r.member_id, r.title FROM trn_review r WHERE r.status='reviewed' LIMIT 5");
  reviewSample.forEach((r) => notify.push({ memberIds: [r.member_id], title: '复盘已点评', content: `《${r.title}》：${db.value('SELECT coach_note FROM trn_review WHERE id=?', [r.id])}`, msgType: 'system', bizRef: r.id, sender: coach.name }));
  db.all('SELECT id FROM ntf_message ORDER BY id DESC LIMIT 20').forEach((r, i) => { if (i % 3 === 0) db.update('ntf_message', r.id, { is_read: 1, read_at: d(0) }, null); });

  /* ------------------------------------------------------------- 20. 集训域增强（主题讨论 4 的 15 项） */
  const winterId = campIds[1];
  const summerId = campIds[0];
  const winterApproved = db.all("SELECT member_id AS id FROM camp_signup WHERE camp_id=? AND status='approved' AND is_deleted=0", [winterId]).map((r) => r.id);
  const summerApproved = db.all("SELECT member_id AS id FROM camp_signup WHERE camp_id=? AND status='approved' AND is_deleted=0", [summerId]).map((r) => r.id);
  const nameOf = (id) => (db.get('SELECT name FROM mem_member WHERE id=?', [id]) || {}).name || ('会员' + id);

  /* 20.0 营期新增列（签到时段/强度/场地/联络说明） */
  db.update('camp_camp', summerId, { checkin_slots: JSON.stringify(['morning', 'afternoon', 'evening']), intensity: 'strong', room: '东九 305', contact_note: '带队老师手机 24 小时开机，突发情况先报带队再报学院', current_version: 2 }, null);
  db.update('camp_camp', winterId, { checkin_slots: JSON.stringify(['morning', 'evening']), intensity: 'standard', room: '东九 302', contact_note: '寒假留校，晚点名 22:00 前必须归寝', current_version: 1 }, null);
  db.update('camp_camp', campIds[2], { checkin_slots: JSON.stringify(['morning']), intensity: 'standard', room: '实验楼 305', current_version: 1 }, null);

  /* 20.1 寒假集训课表（此前 camp2 无排课，新页面会开天窗） */
  const winterTopics = [['动态规划状态设计', 'lecture'], ['图论最短路专题', 'lecture'], ['数据结构综合训练', 'lecture'], ['计算几何入门', 'lecture'],
    ['数论与组合计数', 'lecture'], ['字符串算法', 'lecture'], ['网络流与匹配', 'lecture'], ['冲刺模拟与讲评', 'mock']];
  let wDay = 0;
  for (let off = 0; off <= 25; off += 1) {
    const date = d(49 + off);
    if (new Date(date).getDay() === 0) continue; // 周日休息，符合讨论区第 12 楼节奏
    wDay += 1;
    const tp = winterTopics[(wDay - 1) % winterTopics.length];
    db.insert('camp_schedule', {
      camp_id: winterId, day_no: wDay, camp_date: date, start_time: '09:30', end_time: '11:30',
      course_type: tp[1], topic: `${tp[0]}（第 ${wDay} 天）`, teacher_member_id: wDay % 3 === 0 ? coach.id : byName['王老师'].id, room: '东九 302', conflict: 0,
      remark: wDay === 8 ? '与区域赛报名截止同日，晚间改为自由训练' : null,
    }, null);
    db.insert('camp_schedule', {
      camp_id: winterId, day_no: wDay, camp_date: date, start_time: '19:00', end_time: '21:30',
      course_type: wDay % 4 === 0 ? 'mock' : 'train', topic: wDay % 4 === 0 ? `第 ${Math.ceil(wDay / 4)} 场营内模拟赛` : '题单训练 + 每日小结',
      teacher_member_id: null, room: '东九 302', conflict: 0,
    }, null);
  }

  /* 20.2 功能②：把 7 月已有打卡归集到暑假营，并补齐时段与签到码（结营口径与日常训练一致） */
  const summerDates = [...new Set(db.all("SELECT DISTINCT checkin_date AS x FROM trn_checkin WHERE checkin_date BETWEEN ? AND ? AND is_deleted=0", [campDefs[0].start, campDefs[0].end]).map((r) => r.x))];
  if (!summerDates.length) {
    for (let i = 0; i < 12; i += 1) summerDates.push(d(-143 + i * 2));
    summerApproved.forEach((mid) => summerDates.slice(0, 6).forEach((dt) => db.insert('trn_checkin', {
      plan_id: campDefs[0].plan, member_id: mid, member_name: nameOf(mid), checkin_date: dt, checkin_type: 'morning',
      status: ['present', 'present', 'present', 'late', 'leave'][ri(0, 4)], duration_min: ri(150, 280), solved_count: ri(2, 12),
      problem_note: ri(0, 3) === 0 ? '线段树区间合并边界没吃透' : null,
    }, null)));
  }
  summerDates.forEach((dt) => {
    const rows = db.all("SELECT * FROM trn_checkin WHERE checkin_date=? AND is_deleted=0", [dt]);
    rows.forEach((r, i) => db.update('trn_checkin', r.id, { camp_id: summerId, slot: r.checkin_type || (i % 2 ? 'evening' : 'morning'), checkin_code: `S${String(dt).replace(/-/g, '').slice(4)}${(i % 2 ? 'E' : 'M')}` }, null));
  });

  /* 20.3 功能①：营内模拟赛打包（绑定营期 + 第几场 + 赛后讲评要点 + 成绩落到 trn_assignment） */
  const campPapers = [
    { camp: summerId, no: 1, name: '暑假集训第 1 场模拟赛（DP + 图论）', st: 'finished', start: -140 },
    { camp: summerId, no: 2, name: '暑假集训第 2 场模拟赛（数据结构综合）', st: 'finished', start: -130 },
    { camp: winterId, no: 1, name: '寒假集训热身赛（签到与难度校准）', st: 'draft', start: 52 },
  ];
  const campPaperIds = campPapers.map((p, idx) => {
    const pid = db.insert('qb_mock_paper', {
      code: db.nextCode('qb_mock_paper', 'code', 'MP', 4), name: p.name, paper_type: 'camp', pick_mode: 'manual',
      total_score: 500, duration_min: 300, freeze_after_min: 270, start_at: `${d(p.start)} 19:00:00`, end_at: `${d(p.start + 1)} 00:00:00`,
      visibility: 'internal', status: p.st, issue_note: '营内统一开赛，赛后当晚讲评', camp_id: p.camp, round_no: p.no,
      standings_note: p.st === 'finished' ? `本场均分 ${ri(58, 76)}，主要失分点：${pickOne(['边界条件', '状态转移漏情况', '读题误解', '超时优化'])}；讲评材料已归档到资料库` : null,
    }, null);
    const tkId = db.insert('trn_task', {
      code: db.nextCode('trn_task', 'code', 'TT', 5), plan_id: p.camp === summerId ? campDefs[0].plan : campDefs[1].plan, camp_id: p.camp,
      title: p.name, task_type: 'mock', start_at: d(p.start), deadline: d(p.start + 1), required: 1, status: p.st === 'finished' ? 'finished' : 'assigned', weight: 2, tier: 'main',
    }, null);
    db.update('qb_mock_paper', pid, { task_id: tkId }, null);
    const list = idx === 1 ? pickSome(approved, 6) : pickSome(approved, 5);
    list.forEach((q, k) => db.insert('qb_mock_paper_item', { paper_id: pid, problem_id: q.id, sort: k + 1, score: k === 0 ? 100 : 200, required: k < 4 ? 1 : 0 }, null));
    const pool = p.camp === summerId ? summerApproved : winterApproved;
    pool.forEach((mid, k) => db.insert('trn_assignment', {
      task_id: tkId, member_id: mid, status: p.st === 'finished' ? (k % 9 === 8 ? 'pending' : 'done') : 'pending',
      done_at: p.st === 'finished' ? `${d(p.start)} 21:${String(ri(10, 59)).padStart(2, '0')}:00` : null,
      submit_count: ri(8, 42), accepted_count: ri(1, 6), score: p.st === 'finished' ? ri(45, 98) : null,
    }, null));
    return pid;
  });

  /* 20.4 功能⑦：每日训练小结（trn_review kind='day'，含教练点评与提交率缺口） */
  const dailyPool = summerApproved.slice(0, 10);
  for (let day = 1; day <= 5; day += 1) {
    dailyPool.forEach((mid, i) => {
      if (day === 5 && i > 4) return; // 制造"第 5 天有人没交"的真实缺口
      db.insert('trn_review', {
        member_id: mid, kind: 'day', camp_id: summerId, day_no: day, title: `2026 暑假集训 第 ${day} 天小结`,
        content: `今天完成${pickOne(['二维前缀和', '最短路三种建图', '树状数组区间修改', '单调栈求贡献', '01 背包变形'])}相关 6 题，${pickOne(['独立 AC 4 题', '独立 AC 3 题，2 题看了题解', '只做出 2 题'])}。`,
        mistakes: JSON.stringify([pickOne(['long long 漏写导致爆 int', '数组下标从 1 开始忘了清空', '优先队列比较符号写反'])]),
        improvements: JSON.stringify(['当天错题次日重做', '模板整理进个人知识库']),
        hours: Number((ri(60, 100) / 10).toFixed(1)), status: day <= 3 ? 'reviewed' : 'submitted',
        coach_note: day <= 3 ? pickOne(['节奏可以，把错题订正做扎实', '注意边界，明天讲评重点看你这两题', '状态设计思路是对的，继续保持']) : null,
        coach_member_id: day <= 3 ? coach.id : null, reviewed_at: day <= 3 ? `${d(-140 + day)} 22:10:00` : null,
      }, null);
    });
  }

  /* 20.5 功能③：集训请假与销假（覆盖待审/通过/驳回/已销假四种状态） */
  const leaveDefs = [
    { m: summerApproved[0], type: 'sick', st: 'approved', note: '批准，返校后补交校医院证明' },
    { m: summerApproved[1], type: 'public', st: 'approved', note: '代表学校参加数学建模竞赛，注意补齐签到' },
    { m: summerApproved[2], type: 'affair', st: 'pending', note: null },
    { m: summerApproved[3], type: 'affair', st: 'rejected', note: '连续第三次同理由请假，本营不予批准' },
    { m: winterApproved[0], type: 'other', st: 'cancel', note: '批准，已提前归队销假' },
  ];
  const leaveIds = leaveDefs.map((v, i) => db.insert('camp_leave', {
    camp_id: i < 4 ? summerId : winterId, member_id: v.m, leave_type: v.type,
    start_date: d(i < 4 ? -138 + i * 3 : 55 + i), end_date: d(i < 4 ? -137 + i * 3 : 56 + i),
    slots: i === 1 ? JSON.stringify(['morning', 'afternoon']) : null,
    reason: pickOne(['发烧 38.5 度，需要就医', '代表学校参加学科竞赛', '家中有事需返乡', '需要参加驾照考试', '肠胃不适在医务室观察']),
    evidence: v.type === 'sick' ? 'sys_attachment: 校医院就诊记录.jpg' : (v.type === 'public' ? 'sys_attachment: 竞赛参赛通知.pdf' : null),
    status: v.st, approver: v.st === 'pending' ? null : coach.name,
    approve_at: v.st === 'pending' ? null : d(i < 4 ? -139 + i * 3 : 54), approve_note: v.note,
    cancel_at: v.st === 'cancel' ? d(57) : null, cancel_note: v.st === 'cancel' ? '已归队，实际请假 2 天' : null,
  }, null));

  /* 20.6 功能④：定向公告与已读回执（含紧急置顶与要求回执） */
  const noticeDefs = [
    { t: 'all', title: '寒假集训报到须知', lv: 'urgent', ack: 1, c: '1 月 18 日 08:30 东九 302 报到，携带学生证与知情同意书原件；未按时报到按弃权处理，名额顺延给候补。' },
    { t: 'tier', title: '主力队：加练安排', lv: 'normal', ack: 1, c: '每周三晚 19:00 增加一场五小时团队模拟，主力队必须参加，请假走线上审批。' },
    { t: 'all', title: '机房用电与考勤规则重申', lv: 'normal', ack: 0, c: '签到码当日有效，不得代签；发现一次代签双方均记违纪。' },
  ];
  const noticeIds = noticeDefs.map((v, i) => db.insert('camp_notice', {
    camp_id: i === 0 ? winterId : summerId, title: v.title, content: v.c, target: v.t,
    target_value: v.t === 'tier' ? JSON.stringify(['main']) : null, level: v.lv, need_ack: v.ack,
    publisher: coach.name, published_at: d(i < 2 ? -145 : 46) + ' 09:00:00',
    read_count: 0, total_count: 0, remind_count: i === 0 ? 1 : 0,
  }, null));

  /* 20.7 功能⑪：物资台账 + 领用归还流水（只做台账，不做进销存） */
  const matDefs = [
    { n: '《算法竞赛入门到进阶》讲义', t: 'book', q: 24, u: '本', place: '东九 302 器材柜', issued: 16 },
    { n: '集训每日题单打印件', t: 'handout', q: 300, u: '份', place: '东九 302', issued: 0 },
    { n: '备用机械键盘', t: 'device', q: 6, u: '把', place: '器材柜 A2', issued: 4 },
    { n: '草稿纸', t: 'consumable', q: 40, u: '本', place: '东九 302', issued: 9 },
    { n: '队服（冬款）', t: 'uniform', q: 20, u: '件', place: '器材柜 B1', issued: 6 },
  ];
  const matIds = matDefs.map((v, i) => {
    const issued = v.issued;          // 改成固定值：流水分支要可复现，不能靠随机数决定有没有归还样本
    return db.insert('camp_material', {
      camp_id: i % 2 ? winterId : summerId, code: db.nextCode('camp_material', 'code', 'CM', 4), name: v.n, mat_type: v.t,
      spec: v.t === 'book' ? '第 2 版' : (v.t === 'uniform' ? 'L/XL 各半' : null), unit: v.u,
      qty_total: v.q, qty_issued: issued, keeper_member_id: [president.id, byName['李四'].id][i % 2], place: v.place,
      status: issued ? 'issued' : 'in_stock', remark: v.t === 'device' ? '借用需在台账登记，损坏照价赔偿' : null,
    }, null);
  });
  // 流水必须把四个分支都铺出来：在借未还 / 归还完好 / 归还损坏 / 换发 / 遗失报废，
  // 否则台账只有 borrow 一种动作，答辩时看不出归还与报损链路是否真的通。
  const MODES = ['open', 'returned', 'damaged', 'exchange', 'lost'];
  matIds.forEach((mid, i) => {
    const m = db.get('SELECT * FROM camp_material WHERE id=?', [mid]);
    const pool = m.camp_id === summerId ? summerApproved : winterApproved;
    const n = Number(m.qty_issued || 0);
    const consumable = m.mat_type === 'handout' || m.mat_type === 'consumable';   // 一次性发放，不涉及归还
    const summer = m.camp_id === summerId;
    const bDay = summer ? -144 : -9;    // camp2 未开营，这段是开营前的预发（教材/队服）
    const rDay = summer ? -114 : -3;
    const dueDay = summer ? -113 : 20;
    for (let k = 0; k < n && k < pool.length; k += 1) {
      const mode = consumable ? 'returned' : MODES[k % MODES.length];
      const cond = mode === 'damaged' || mode === 'lost' ? mode : 'good';
      const closed = mode !== 'open';
      const noteByMode = {
        open: '长期使用，结营统一回收',
        returned: consumable ? '一次性发放，无需归还' : '按期归还，物品完好',
        damaged: '书角浸水 / 键帽失灵，已登记损坏并说明经过',
        exchange: '旧件故障已回收，同日换发一件',
        lost: '外出赛训期间遗失，已报备并按规定赔偿',
      };
      db.insert('camp_material_record', {
        material_id: mid, camp_id: m.camp_id, member_id: pool[k], action: 'borrow', qty: 1,
        borrow_at: `${d(bDay)} 09:20:00`, due_date: consumable ? null : d(dueDay),
        return_at: closed ? `${d(rDay)} 17:00:00` : null,
        item_condition: cond, note: noteByMode[mode],
      }, null);
      if (mode === 'returned' || mode === 'damaged') {
        db.insert('camp_material_record', {
          material_id: mid, camp_id: m.camp_id, member_id: pool[k], action: 'return', qty: 1,
          borrow_at: `${d(bDay)} 09:20:00`, due_date: consumable ? null : d(dueDay), return_at: `${d(rDay)} 17:00:00`,
          item_condition: cond, note: mode === 'damaged' ? '归还时验收为有损坏，已记入台账' : '归还验收完好',
        }, null);
      }
      if (mode === 'exchange') {
        db.insert('camp_material_record', {
          material_id: mid, camp_id: m.camp_id, member_id: pool[k], action: 'exchange', qty: 1,
          borrow_at: `${d(rDay)} 17:10:00`, due_date: d(dueDay + 30), return_at: null,
          item_condition: 'good', note: `换发：旧件${dict.dictLabel('item_condition', 'damaged')}，新件同日再借出 1 件`,
        }, null);
      }
      if (mode === 'lost') {
        db.insert('camp_material_record', {
          material_id: mid, camp_id: m.camp_id, member_id: pool[k], action: 'lost', qty: 1,
          borrow_at: `${d(bDay)} 09:20:00`, due_date: d(dueDay), return_at: `${d(rDay)} 17:00:00`,
          item_condition: 'lost', note: noteByMode.lost,
        }, null);
      }
    }
    // 台账回算：在借数 = 未结的领用/换发条数；遗失件数从总数里扣掉，保持「总数 - 在借 = 可用」
    const openCnt = Number(db.value("SELECT COUNT(*) AS c FROM camp_material_record WHERE material_id=? AND action IN ('borrow','exchange') AND return_at IS NULL AND is_deleted=0", [mid]) || 0);
    const lostCnt = Number(db.value("SELECT COUNT(*) AS c FROM camp_material_record WHERE material_id=? AND action='lost' AND is_deleted=0", [mid]) || 0);
    if (openCnt || lostCnt) {
      db.update('camp_material', mid, {
        qty_issued: openCnt,
        qty_total: Math.max(1, Number(m.qty_total || 0) - lostCnt),
        status: openCnt ? 'issued' : (lostCnt ? 'broken' : 'returned'),
      }, null);
    }
  });

  /* 20.8 功能⑮/⑧：住宿登记 + 紧急联系人 + 花名册 */
  const dormNames = ['张三', '李四', '王五', '孙七', '周八', '吴九', '郑十', '冯甲'];
  winterApproved.forEach((mid, i) => {
    const m = db.get('SELECT * FROM mem_member WHERE id=?', [mid]);
    db.insert('camp_member_extra', {
      camp_id: winterId, member_id: mid,
      room_no: i < 6 ? `梅园 7 栋 ${301 + Math.floor(i / 2)}` : null, bed_no: i < 6 ? (i % 2 ? '上铺' : '下铺') : null,
      live_type: i < 4 ? 'dorm' : (i < 6 ? 'stay' : 'commute'),
      join_status: i === 7 ? 'pending' : (i === 6 ? 'leave' : 'confirmed'),
      emergency_name: pickOne(['张建军', '李秀英', '王志强', '赵敏华']), emergency_phone: `138${String(ri(10000000, 99999999))}`,
      emergency_relation: pickOne(['父亲', '母亲']),
      health_note: i === 2 ? '有过敏性鼻炎，机房灰尘大需备口罩' : null,
      diet_note: i === 4 ? '不吃辣' : null, bus_info: i === 6 ? '腊月二十八 21:40 到武汉站，需确认留校' : null,
      remark: i < 6 ? null : '走读/留校，考勤按同一口径统计',
    }, null);
    if (m) void dormNames;
  });
  summerApproved.slice(0, 8).forEach((mid, i) => db.insert('camp_member_extra', {
    camp_id: summerId, member_id: mid, live_type: 'stay', join_status: i === 7 ? 'injury' : 'confirmed',
    emergency_name: pickOne(['陈国平', '刘桂芳', '杨涛']), emergency_phone: `139${String(ri(10000000, 99999999))}`,
    emergency_relation: pickOne(['父亲', '母亲', '兄长']),
    health_note: i === 3 ? '脚踝旧伤，避免长时间站立排队' : null, remark: null,
  }, null));

  /* 20.9 功能⑧：安全报备与处置闭环（含外出报备/夜不归宿/突发处置） */
  const safetyDefs = [
    { m: winterApproved[0], t: 'check_in', risk: 'low', st: 'confirmed', c: '08:20 到东九 302 完成报到，行李寄存后参加开幕式。' },
    { m: winterApproved[1], t: 'outing', risk: 'mid', st: 'handled', c: '需外出到校外打印店取讲义，预计 1 小时返回，结伴同行。', h: '已电话确认去向，要求 21:00 前归寝并群内报平安。' },
    { m: winterApproved[2], t: 'night_absent', risk: 'high', st: 'reported', c: '22:30 晚点名未到宿舍，室友称其未回。', h: null },
    { m: summerApproved[0], t: 'incident', risk: 'mid', st: 'closed', c: '机房停电 20 分钟，训练中断，无人员受伤。', h: '已联系后勤修复，当日 19:00 恢复；中断时间顺延到晚间时段补足。' },
    { m: summerApproved[3], t: 'stay', risk: 'low', st: 'confirmed', c: '周六留校自习，不在宿舍过夜。', h: '已登记留校名单并通知宿管。' },
  ];
  safetyDefs.forEach((v, i) => {
    const sid = db.insert('camp_safety_report', {
      camp_id: v.t === 'check_in' || v.t === 'outing' || v.t === 'night_absent' ? winterId : summerId,
      member_id: v.m, report_type: v.t, occur_date: d(v.camp_id === winterId ? 49 + i : -140 + i), occur_time: `${String(ri(8, 22)).padStart(2, '0')}:${pickOne(['00', '20', '35'])}`,
      place: v.t === 'outing' ? '校外打印店（街道口）' : (v.t === 'incident' ? '东九 305 机房' : null),
      companion: v.t === 'outing' ? nameOf(winterApproved[3]) : null, contact: `138${String(ri(10000000, 99999999))}`,
      content: v.c, risk_level: v.risk, status: v.st,
      handler: v.h ? coach.name : null, handled_at: v.h ? d(v.st === 'closed' ? -138 : 51) : null, handle_note: v.h,
    }, null);
    void sid;
  });

  /* 20.10 功能⑫：资料课件归档到营期与课次 */
  const winterSchedule = db.all('SELECT * FROM camp_schedule WHERE camp_id=? AND is_deleted=0 ORDER BY camp_date, start_time', [winterId]);
  const campResDefs = [
    { n: 'DP 状态设计讲义（含 12 道例题）', t: 'doc', kn: '动态规划' },
    { n: '最短路三种建图模板包', t: 'template', kn: '最短路' },
    { n: '第 1 场模拟赛讲评录屏要点', t: 'video', kn: '模拟赛' },
    { n: '寒假集训题单总表（v1）', t: 'link', kn: '题单' },
    { n: 'ICPC 区域赛真题精选（近 3 年）', t: 'doc', kn: '综合' },
  ];
  campResDefs.forEach((v, i) => {
    const s = winterSchedule[i * 3] || null;
    db.insert('trn_resource', {
      name: v.n, res_type: v.t, url: `https://pan.example.com/camp/${i + 1}`, description: `${v.n}，对应${s ? s.camp_date : '营内通用'}课次`,
      knowledge_id: (db.get('SELECT id FROM qb_knowledge WHERE name LIKE ?', [`%${v.kn}%`]) || {}).id || null,
      visibility: i === 4 ? 'internal' : 'all', recommended_for: v.t, camp_id: winterId, schedule_id: s ? s.id : null, download_count: ri(3, 42),
    }, null);
  });
  db.all('SELECT id FROM camp_schedule WHERE camp_id=? AND course_type=\'lecture\' AND is_deleted=0 LIMIT 4', [winterId]).forEach((s) => db.insert('trn_resource', {
    name: `${s.id} 号课件·专题讲解`, res_type: 'doc', description: '由课次自动归档', visibility: 'all', camp_id: winterId, schedule_id: s.id, download_count: ri(1, 18),
  }, null));

  /* 20.11 功能⑬：讲师与课程反馈（含匿名与偏难/偏快信号） */
  const lectureSch = db.all("SELECT * FROM camp_schedule WHERE camp_id=? AND course_type='lecture' AND is_deleted=0 ORDER BY id LIMIT 3", [winterId]);
  lectureSch.forEach((s, si) => {
    winterApproved.slice(0, 7).forEach((mid, i) => {
      if (si === 2 && i > 3) return;
      db.insert('camp_course_feedback', {
        camp_id: winterId, schedule_id: s.id, member_id: mid, teacher_member_id: s.teacher_member_id, course_topic: s.topic,
        rating: si === 0 ? ri(2, 4) : ri(4, 5),
        difficulty: si === 0 ? (i < 4 ? 'hard' : 'fit') : (si === 2 ? 'easy' : 'fit'),
        pace: si === 0 ? (i < 4 ? 'fast' : 'fit') : 'fit',
        content: si === 0 ? pickOne(['例题跳跃太大，希望中间补一道过渡题', '板书节奏快，来不及抄模板', '内容很充实，希望多给一点自由练习时间']) : pickOne(['讲得清楚，课后题单量合适', '希望增加一场答疑']),
        anonymous: i % 3 === 0 ? 1 : 0,
      }, null);
    });
  });
  summerApproved.slice(0, 5).forEach((mid) => db.insert('camp_course_feedback', {
    camp_id: summerId, member_id: mid, teacher_member_id: coach.id, course_topic: '暑期专题讲解（无课次关联）',
    rating: ri(3, 5), difficulty: 'fit', pace: 'fit', content: '总体安排合理，模拟赛场次可以再密一些', anonymous: 0,
  }, null));

  /* 20.12 功能⑨：报名候补队列与拒绝原因（名额 20，已录取 9，制造候补与拒绝样本） */
  const waitPool = activeMembers.filter((m) => !winterApproved.includes(m.id)).slice(0, 5);
  waitPool.forEach((m, i) => db.insert('camp_signup', {
    camp_id: winterId, member_id: m.id, apply_reason: '希望利用寒假系统补强图论与字符串', status: 'pending', tier: null,
  }, null));
  waitPool.slice(0, 3).forEach((m, i) => {
    const s = db.get('SELECT * FROM camp_signup WHERE camp_id=? AND member_id=?', [winterId, m.id]);
    db.update('camp_signup', s.id, { status: 'waitlist', waitlist_pos: i + 1, tier: m.tier, approved_by: coach.name, approved_at: d(47), reject_reason: '报名材料完整，但名额已满，列入候补队列' }, null);
  });
  waitPool.slice(3).forEach((m) => {
    const s = db.get('SELECT * FROM camp_signup WHERE camp_id=? AND member_id=?', [winterId, m.id]);
    db.update('camp_signup', s.id, { status: 'rejected', tier: m.tier, approved_by: coach.name, approved_at: d(47), reject_reason: pickOne(['上学期出勤率低于 60%，本期优先保障主力队员', '未提交家长知情同意书且逾期未补', '与已报名的学科竞赛时间完全冲突']) }, null);
  });

  /* 20.13 功能⑥：计划版本留痕与可复用模板 */
  const snapOf = (cid) => {
    const c = db.get('SELECT * FROM camp_camp WHERE id=?', [cid]);
    return JSON.stringify({
      camp: { id: c.id, code: c.code, name: c.name, camp_type: c.camp_type, start_date: c.start_date, end_date: c.end_date, location: c.location, quota: c.quota, room: c.room, intensity: c.intensity, checkin_slots: JSON.parse(c.checkin_slots || '[]'), goal: c.goal, on_campus: c.on_campus, contact_note: c.contact_note },
      schedule: db.all('SELECT day_no, camp_date, start_time, end_time, course_type, topic, room FROM camp_schedule WHERE camp_id=? AND is_deleted=0 ORDER BY camp_date, start_time', [cid])
        .map((s) => ({ ...s, teacher_name: coach.name, remark: null })),
    });
  };
  const v1 = db.insert('camp_plan_version', {
    camp_id: winterId, version_no: 1, title: '2027 寒假集训 计划 v1', change_note: '首版：26 天 × 每日 2 个时段，周日休息',
    snapshot: snapOf(winterId), item_count: Number(db.value('SELECT COUNT(*) AS c FROM camp_schedule WHERE camp_id=? AND is_deleted=0', [winterId]) || 0),
    is_template: 1, template_code: db.nextCode('camp_plan_version', 'template_code', 'TPL', 3), template_name: '寒假集训标准课表（26 天）',
    used_count: 1, published_by: coach.name, published_at: d(40) + ' 20:00:00',
  }, null);
  db.insert('camp_plan_version', {
    camp_id: summerId, version_no: 1, title: '2026 暑假集训 计划 v1', change_note: '首版：每天三个时段，含晚间模拟赛',
    snapshot: snapOf(summerId), item_count: Number(db.value('SELECT COUNT(*) AS c FROM camp_schedule WHERE camp_id=? AND is_deleted=0', [summerId]) || 0),
    is_template: 1, template_code: db.nextCode('camp_plan_version', 'template_code', 'TPL', 3), template_name: '暑假集训标准课表（21 天）',
    used_count: 2, published_by: coach.name, published_at: d(-150) + ' 20:00:00',
  }, null);
  db.insert('camp_plan_version', {
    camp_id: summerId, version_no: 2, title: '2026 暑假集训 计划 v2', change_note: '第 12 天与数学建模讲座冲突，模拟赛顺延一天并压缩晚间时长',
    snapshot: snapOf(summerId), item_count: Number(db.value('SELECT COUNT(*) AS c FROM camp_schedule WHERE camp_id=? AND is_deleted=0', [summerId]) || 0),
    published_by: coach.name, published_at: d(-141) + ' 21:30:00',
  }, null);
  db.update('camp_camp', summerId, { template_from: v1 }, null);

  /* 20.14 功能⑩：集训积分结算结果 + 营内奖惩联动 */
  const pointPool = summerApproved.slice(0, 10);
  pointPool.forEach((mid, i) => {
    const raw = { attend: Number((ri(700, 1000) / 10).toFixed(1)), task: Number((ri(600, 1000) / 10).toFixed(1)), contest: Number((ri(500, 1000) / 10).toFixed(1)), test: Number((ri(480, 960) / 10).toFixed(1)), checkin: ri(10, 21), taskDone: ri(6, 14), taskTotal: ri(8, 15), dailies: ri(3, 5) };
    const w = [20, 30, 30, 20];
    const parts = [raw.attend * w[0] / 100, raw.task * w[1] / 100, raw.contest * w[2] / 100, raw.test * w[3] / 100].map((x) => Number(x.toFixed(2)));
    db.insert('trn_point', {
      member_id: mid, period: '2026 暑假集训', rule_id: db.value('SELECT id FROM trn_point_rule ORDER BY id LIMIT 1'),
      attend_point: parts[0], task_point: parts[1], contest_point: parts[2], test_point: parts[3],
      total: Number(parts.reduce((a, b) => a + b, 0).toFixed(2)), camp_id: summerId, calc_at: d(-112) + ' 21:00:00',
      detail: JSON.stringify({ raw, weighted: parts, campId: summerId, camp: campDefs[0].name, rule: { id: 1, name: '默认权重（讨论区第 35 楼）', w }, calcBy: coach.name }),
    }, null);
  });
  const top = db.get('SELECT member_id, total FROM trn_point WHERE camp_id=? ORDER BY total DESC LIMIT 1', [summerId]);
  if (top) db.insert('asm_reward_punish', {
    member_id: top.member_id, type: 'reward', code: 'camp_excellent', title: '2026 暑假集训优秀学员', camp_id: summerId,
    content: `集训积分 ${top.total} 分居本营第一，考勤全勤且每日小结无缺交，授予集训优秀学员。`,
    evidence: 'sys_attachment: 集训积分结算表.csv', score_extra: 8, in_composite_eval: 1, status: 'effective',
    applicant: coach.name, reviewer: president.name, reviewed_at: d(-110), publicity_end: d(-107),
  }, null);
  db.insert('asm_reward_punish', {
    member_id: summerApproved[4], type: 'punish', code: 'camp_violation', title: '代签考勤通报批评', camp_id: summerId,
    content: '第 9 天晚间时段由他人代签，核实后双方各记一次违纪，取消本期评优资格。',
    evidence: 'sys_attachment: 签到记录核查说明.txt', score_extra: -5, in_composite_eval: 1, status: 'effective',
    applicant: coach.name, reviewer: president.name, reviewed_at: d(-133), publicity_end: d(-130),
  }, null);

  /* 20.15 公告/请假/小结的站内信（学员端能看到待办与回执要求） */
  noticeIds.forEach((nid, i) => {
    const pool = i === 0 ? winterApproved : summerApproved;
    const n = db.get('SELECT * FROM camp_notice WHERE id=?', [nid]);
    pool.forEach((mid, k) => notify.push({
      memberIds: [mid], title: `${n.level === 'urgent' ? '【紧急】' : ''}${n.title}`, content: n.content,
      msgType: 'camp', bizRef: `notice:${nid}`, sender: coach.name,
    }));
    db.update('camp_notice', nid, { total_count: pool.length, read_count: i === 0 ? pool.length - 2 : Math.ceil(pool.length / 2) }, null);
    pool.forEach((mid, k) => { const msg = db.get("SELECT id FROM ntf_message WHERE member_id=? AND biz_ref=? ORDER BY id DESC LIMIT 1", [mid, `notice:${nid}`]); if (msg && k < Number(db.value('SELECT read_count AS c FROM camp_notice WHERE id=?', [nid]))) db.update('ntf_message', msg.id, { is_read: 1, read_at: d(i === 0 ? 47 : -143) }, null); });
  });
  leaveIds.forEach((lid, i) => { if (i !== 2) notify.push({ memberIds: [leaveDefs[i].m], title: `集训请假审批结果：${leaveDefs[i].st === 'approved' ? '通过' : leaveDefs[i].st === 'rejected' ? '驳回' : '已销假'}`, content: leaveDefs[i].note || '已处理', msgType: 'camp', bizRef: `leave:${lid}`, sender: coach.name }); });
  winterApproved.forEach((mid) => notify.push({ memberIds: [mid], title: '待办：补全紧急联系人', content: '寒假集训需登记紧急联系人与住宿方式，请在集训看板内补全。', msgType: 'camp', bizRef: 'extra:emergency', sender: coach.name }));

  /* 20.16 非 XCPC 比赛报名管理（主题讨论 6「非XCPC比赛报名管理」41 条回复，迁移 007）
     蓝桥杯被当成「通用报名 + 配置」的示范赛事：不新建 nxc_ 表、不按比赛复制代码 */
  const lqId = contestIds[3];
  const idcardOf = (i) => '42010120050101' + String(100 + i) + 'X';   // 演示占位证件号：生日固定 2005-01-01，顺序码递增
  const phoneOf = (i) => '1380000' + String(2000 + i);                 // 文档通用占号段
  db.update('ct_contest', lqId, {
    reg_mode: 'both', division_config: JSON.stringify(['lq_cpp_a', 'lq_cpp_b', 'lq_java']),
    official_url: 'https://www.lanqiao.cn', need_trip_approve: 1, remind_days: JSON.stringify([7, 3, 1]),
    min_members: 1, max_members: 1, allow_waitlist: 1, team_quota: 4,
  }, null);
  [
    { key: 'idcard', label: '身份证号', field_type: 'idcard', required: 1, sensitive: 1, help_text: '主办方注册用，与学籍一致', sort: 10 },
    { key: 'phone', label: '联系手机', field_type: 'phone', required: 1, sensitive: 1, sort: 20 },
    { key: 'group', label: '参赛组别', field_type: 'select', required: 1, options: JSON.stringify(['C/C++ A组', 'C/C++ B组', 'Java 组']), sort: 30 },
    { key: 'teacher', label: '指导教师', field_type: 'text', max_length: 20, sort: 40 },
    { key: 'photo', label: '一寸证件照', field_type: 'file', help_text: '上传后系统只存引用', sort: 50 },
    { key: 'agree', label: '同意隐私与参赛条款', field_type: 'checkbox', required: 1, sort: 60 },
  ].forEach((f) => db.insert('ct_form_field', { contest_id: lqId, ...f, created_by: coach.name }, null));

  const lqRegs = db.all('SELECT * FROM ct_registration WHERE contest_id=? AND is_deleted=0 ORDER BY id', [lqId]);
  lqRegs.forEach((r, i) => {
    const m = db.jsonCol(r, 'snapshot', [])[0] || {};
    const div = ['lq_cpp_a', 'lq_cpp_b', 'lq_java'][i % 3];
    const fd = { idcard: idcardOf(i), phone: phoneOf(i), group: ['C/C++ A组', 'C/C++ B组', 'Java 组'][i % 3], teacher: coach.name, agree: 1 };
    /* 名额 4：前 3 人通过，第 4 人候补第 1 位，第 5 人曾被驳回后重提，第 6 人撤回 */
    const st = i < 3 ? 'approved' : (i === 3 ? 'waitlist' : (i === 4 ? 'pending' : 'withdrawn'));
    db.update('ct_registration', r.id, {
      apply_status: st, division: div, form_data: JSON.stringify(fd),
      waitlist_pos: i === 3 ? 1 : null, resubmit_count: i === 4 ? 1 : 0,
      approved_by: st === 'approved' ? coach.name : null, approved_at: st === 'approved' ? d(-6) : null,
      fee_paid: i < 2 ? 1 : 0, paid_at: i < 2 ? d(-5) : null,
      voucher_no: i < 2 ? `FIN-2026-${4100 + i}` : null,
      reject_reason: i === 4 ? '身份证号与学籍不一致，请核对后重提' : null,
      withdrawn_at: i === 5 ? d(-2) : null,
    }, null);
    const flow = [{ a: 'submit', f: null, t: 'pending' }];
    if (st === 'approved') flow.push({ a: 'approve', f: 'pending', t: 'approved' });
    if (st === 'waitlist') flow.push({ a: 'waitlist', f: 'pending', t: 'waitlist' });
    if (i === 4) flow.push({ a: 'reject', f: 'pending', t: 'rejected' }, { a: 'resubmit', f: 'rejected', t: 'pending' });
    if (st === 'withdrawn') flow.push({ a: 'approve', f: 'pending', t: 'approved' }, { a: 'withdraw', f: 'approved', t: 'withdrawn' });
    flow.forEach((x, k) => db.insert('ct_reg_history', {
      registration_id: r.id, contest_id: lqId, from_status: x.f, to_status: x.t, action: x.a,
      actor: k === 0 ? (m.name || r.submitted_by) : coach.name, actor_role: k === 0 ? 'member' : 'coach',
      reason: x.a === 'reject' ? '身份证号与学籍不一致，请核对后重提' : (x.a === 'waitlist' ? `正式名额已满，列入候补第 1 位` : null),
      snapshot: JSON.stringify({ division: div, step: k }),
    }, null));
  });
  notify.push({ memberIds: [lqRegs[3].member_id || lqRegs[3].id], title: '转入候补：第 16 届蓝桥杯（软件类）校内选拔', content: '正式名额 4 支已用完，你当前候补第 1 位，一旦有人退出会自动递补。', msgType: 'contest', bizRef: lqRegs[3].id, sender: coach.name });
  const lqTrip = db.insert('ct_trip', {
    contest_id: lqId, registration_id: lqRegs[0].id, leader_member_id: lqRegs[0].member_id || activeMembers[0].id,
    depart_date: d(30), return_date: d(30), transport: 'rail', transport_no: 'G2025',
    hotel: null, gather_info: '南门口 07:30 集合，统一乘地铁到考点', insurance_company: '平安学平险', insurance_no: 'PA-2026-0031',
    emergency_contact: '李母', emergency_phone: '13800002999', member_ids: JSON.stringify(lqRegs.slice(0, 4).map((r) => r.member_id).filter(Boolean)),
    approve_status: 'approved', approver: coach.name, approved_at: d(-1), budget_amount: 0,
    note: '蓝桥杯当天往返，无需住宿',
  }, null);
  db.insert('ct_trip', {
    contest_id: lqId, leader_member_id: activeMembers[2].id, depart_date: d(31), return_date: d(31), transport: 'metro',
    gather_info: '各自到考点，提前 40 分钟到场', emergency_contact: '王父', emergency_phone: '13800002888',
    member_ids: JSON.stringify([activeMembers[2].id]), approve_status: 'pending', budget_amount: 0, note: '个人赴考报备',
  }, null);
  lqRegs.slice(0, 5).forEach((r, i) => {
    db.insert('ct_doc', {
      contest_id: lqId, registration_id: r.id, member_id: r.member_id, doc_type: 'application',
      name: `蓝桥杯报名表-${(db.jsonCol(r, 'snapshot', [])[0] || {}).name || r.id}`, ref: `sys_attachment: lq-form-${i + 1}.pdf`,
      need_submit_official: 1, verified: i < 3 ? 1 : 0, verified_by: i < 3 ? coach.name : null, verified_at: i < 3 ? d(-3) : null,
    }, null);
    if (i < 2) db.insert('ct_doc', { contest_id: lqId, member_id: r.member_id, doc_type: 'photo', name: `一寸照-${(db.jsonCol(r, 'snapshot', [])[0] || {}).name}`, ref: `sys_attachment: lq-photo-${i + 1}.jpg`, need_submit_official: 1 }, null);
  });

  /* 天梯赛：证明「新增比赛只改配置」——组别、人数上下限、团体分都走同一套流程 */
  const ttId = db.insert('ct_contest', {
    code: db.nextCode('ct_contest', 'code', 'CT', 4), name: '2026 GPLT 天梯赛（团体程序设计天梯赛）', contest_type: 'other',
    organizer: '教育部高等学校计算机类专业教学指导委员会', start_date: d(45), end_date: d(45), registration_deadline: d(20),
    location: '线上（本校机房集中机考）', team_quota: 3, fee_per_team: 0, is_paid_school: 0, need_voucher: 0, status: 'registering',
    reg_mode: 'team', division_config: JSON.stringify(['tt_a', 'tt_b', 'tt_c']), official_url: 'https://pintia.cn',
    need_trip_approve: 0, remind_days: JSON.stringify([7, 3, 1]), min_members: 3, max_members: 5, allow_waitlist: 1,
    notice: '每队 3-5 人，正式名单以团体分报名口径上报',
  }, null);
  [
    { key: 'school_code', label: '学校编码', field_type: 'text', required: 1, sort: 10 },
    { key: 'coach_sign', label: '领队签字', field_type: 'file', sort: 20 },
  ].forEach((f) => db.insert('ct_form_field', { contest_id: ttId, ...f, created_by: coach.name }, null));
  const ttTeams = teamIds.slice(0, 4);
  ttTeams.forEach((tid, i) => {
    const snap = db.all(`SELECT m.id,m.name,m.student_no,m.grade FROM team_member tm JOIN mem_member m ON m.id=tm.member_id WHERE tm.team_id=? AND tm.status='active' ORDER BY tm.seat`, [tid]);
    const st = i < 3 ? 'approved' : 'waitlist';
    const id = db.insert('ct_registration', {
      contest_id: ttId, team_id: tid, snapshot: JSON.stringify(snap), apply_status: st,
      division: ['tt_a', 'tt_a', 'tt_b', 'tt_c'][i], waitlist_pos: st === 'waitlist' ? 1 : null,
      form_data: JSON.stringify({ school_code: '10422' }), fee_amount: 0, submitted_by: (snap[0] || {}).name || coach.name,
      approved_by: st === 'approved' ? coach.name : null, approved_at: st === 'approved' ? d(8) : null,
    }, null);
    db.insert('ct_reg_history', { registration_id: id, contest_id: ttId, from_status: 'pending', to_status: st, action: st === 'approved' ? 'approve' : 'waitlist', actor: coach.name, actor_role: 'coach', snapshot: JSON.stringify({ team: (db.get('SELECT name FROM team_team WHERE id=?', [tid]) || {}).name }) }, null);
    if (st === 'approved') snap.slice(0, 5).forEach((m, k) => db.insert('ct_result', {
      contest_id: ttId, team_id: tid, member_id: m.id, score: ri(60, 200), division: ['tt_a', 'tt_a', 'tt_b'][i],
      rank_national: ri(80, 1200), source: 'import', medal: 'none', archived_at: d(-20),
    }, null));
  });
  ['tt_a', 'tt_b'].forEach((dv, i) => {
    const rows = db.all(`SELECT r.team_id, COUNT(*) AS c, SUM(IFNULL(r.score,0)) AS s FROM ct_result r WHERE r.contest_id=? AND r.division=? AND r.is_deleted=0 GROUP BY r.team_id ORDER BY s DESC`, [ttId, dv]);
    rows.forEach((x, k) => db.insert('ct_team_score', {
      contest_id: ttId, team_id: x.team_id, division: dv, member_count: x.c, individual_sum: x.s, bonus: 0,
      total_score: x.s, rank_in_school: k + 1, rank_national: ri(20, 300), school: '中南民族大学',
      computed_at: d(9), note: '天梯赛按队内前 5 名累加',
    }, null));
  });
  /* 码蹄杯：另一套配置（个人 + 团队混报，无差旅），再证一次配置化 */
  const mtcId = db.insert('ct_contest', {
    code: db.nextCode('ct_contest', 'code', 'CT', 4), name: '2026 码蹄杯全国大学生程序设计大赛', contest_type: 'other',
    organizer: '中国计算机学会普及工作委员会', start_date: d(70), end_date: d(72), registration_deadline: d(40),
    location: '线上', team_quota: 6, fee_per_team: 0, status: 'announce', reg_mode: 'both',
    division_config: JSON.stringify(['mt_team', 'mt_personal']), official_url: 'https://matianbei.example.cn',
    remind_days: JSON.stringify([10, 5, 2]), min_members: 2, max_members: 3, allow_waitlist: 1,
  }, null);
  db.insert('ct_form_field', { contest_id: mtcId, key: 'team_members_confirm', label: '队员确认函', field_type: 'file', required: 1, sort: 10 }, null);

  /* 催办日志（幂等扫描的既成记录，页面上能看到「已催过」） */
  lqRegs.slice(2, 5).forEach((r, i) => db.insert('sys_remind_log', {
    scene: i === 0 ? 'contest_pay' : 'contest_reg', biz_id: lqId, member_id: r.member_id || activeMembers[i].id,
    node: 'deadline_3', sent_at: d(-3), channel: 'inner', created_by: coach.name,
  }, null));

  /* ------------------------------------------------------------------ 22. v1.6 主题讨论 7：多校联赛 + 集训名单治理演示数据 */
  const msPool = db.all(`SELECT id,name,code,grade,tier,rating FROM mem_member WHERE id IN (${summerApproved.map(() => '?').join(',')}) AND is_deleted=0 ORDER BY id`, summerApproved);
  const msBackup = activeMembers.filter((m) => !summerApproved.includes(m.id)).slice(0, 4);
  const extHandles = ['xh_dujia', 'hust_lin7', 'whu_qiushui', 'ccnu_yu5'];

  /* 22.1 集训参数（35 楼公示天数 / 缺勤阈值；3 楼归寝；16 楼收费口径） */
  db.update('camp_camp', summerId, { roster_public_days: 3, roster_status: 'locked', absence_threshold: 3, curfew_time: '22:30', stay_required: 1, fee_notice: '资料费 60 元、队服费 90 元按实收取；伙食与差旅 AA 制，未缴清单据不进入结业结算' }, null);
  db.update('camp_camp', winterId, { roster_public_days: 3, roster_status: 'draft', absence_threshold: 2, curfew_time: '22:30', stay_required: 1, fee_notice: '寒假集训不收报名费，队服自愿' }, null);

  /* 22.2 两个联赛系列（43/25 楼：杭电、牛客多校要成系列） */
  const msS1 = db.insert('ms_series', {
    camp_id: summerId, name: '2026 新华多校暑期联赛', short_name: 'XH 2026', host_school: '新华学院',
    platform: 'hdu', season: 'summer', year: 2026, website: 'https://acm.hdu.edu.cn/',
    leader_member_id: president.id, status: 'finished', note: 'FR-SUM-003/006；报名与成绩均按场次管理（50 楼：不做自动抓榜）',
  }, null);
  const msS2 = db.insert('ms_series', {
    camp_id: summerId, name: '2026 牛客暑期基础强化赛', short_name: 'NC 2026', host_school: '牛客网',
    platform: 'nowcoder', season: 'summer', year: 2026, website: 'https://ac.nowcoder.com/',
    leader_member_id: coach.id, status: 'ongoing', note: '与杭电多校同期，用于演示赛程冲突与外校成绩对比',
  }, null);

  /* 22.3 场次（S2 第 2 场与 S1 第 3 场时段重叠 = 冲突样本；S1 第 5 场未出成绩） */
  const msRoundDefs = [
    { s: msS1, no: 1, off: -141, st: '14:00', dur: 300, status: 'archived', pc: 11, locked: 1 },
    { s: msS1, no: 2, off: -134, st: '14:00', dur: 300, status: 'archived', pc: 11, locked: 1 },
    { s: msS1, no: 3, off: -127, st: '14:00', dur: 300, status: 'imported', pc: 11, locked: 0 },
    { s: msS1, no: 4, off: -120, st: '14:00', dur: 300, status: 'imported', pc: 10, locked: 0 },
    { s: msS1, no: 5, off: -114, st: '14:00', dur: 300, status: 'finished', pc: 10, locked: 0 },
    { s: msS2, no: 1, off: -130, st: '10:00', dur: 240, status: 'archived', pc: 8, locked: 1 },
    { s: msS2, no: 2, off: -127, st: '15:30', dur: 240, status: 'finished', pc: 8, locked: 0 },
  ];
  const msRounds = msRoundDefs.map((x) => db.insert('ms_round', {
    series_id: x.s, camp_id: summerId, round_no: x.no, name: `第 ${x.no} 场`,
    platform: db.value('SELECT platform FROM ms_series WHERE id=?', [x.s]),
    contest_url: `https://acm.example.cn/contest/${x.s}-${x.no}`, contest_date: d(x.off), start_time: x.st,
    duration_min: x.dur, reg_deadline: d(x.off - 1), problem_count: x.pc, status: x.status,
    need_account: 1, rank_locked: x.locked, note: x.no === 3 ? '外校选手成绩一并导入，营内名次系统重排（13 楼看板）' : null,
  }, null));

  /* 22.4 OJ 账号绑定（19 楼：外校账号绑定；故意留 3 人缺绑 → 缺绑清单样本） */
  const msAccts = msPool.map((m, i) => {
    const id = db.insert('ms_account', {
      member_id: m.id, platform: 'hdu', handle: `scu_${m.code.toLowerCase()}`, is_primary: 1,
      verified: i % 7 === 6 ? 0 : 1, verified_by: i % 7 === 6 ? null : coach.name, verified_at: i % 7 === 6 ? null : d(-150),
      rating_last: 1200 + i * 37, note: i % 7 === 6 ? ' handle 与注册邮箱不一致，待本人确认' : null,
    }, null);
    if (i < 9) db.insert('ms_account', { member_id: m.id, platform: 'nowcoder', handle: `nc_${m.code.toLowerCase()}`, is_primary: 1, verified: 1, verified_by: coach.name, verified_at: d(-150), rating_last: 1100 + i * 41, note: null }, null);
    return id;
  });
  msBackup.slice(0, 2).forEach((m) => db.insert('ms_account', { member_id: m.id, platform: 'hdu', handle: `scu_${m.code.toLowerCase()}`, is_primary: 1, verified: 1, verified_by: coach.name, verified_at: d(-60), rating_last: 1050, note: '候补梯队，随时准备递补（24 楼）' }, null));
  void msAccts;

  /* 22.5 名单公示与锁定（35 楼：公示 3 天后锁定；锁定后变更走双签） */
  const rosterSnap = msPool.slice(0, 15).map((m, i) => ({ id: m.id, name: m.name, student_no: `2024${String(1100000 + i * 137).slice(-7)}`, tier: m.tier || (i < 6 ? 'main' : i < 11 ? 'second' : 'backup') }));
  const lockId = db.insert('camp_roster_lock', {
    camp_id: summerId, lock_no: 1, stage: 'locked', member_ids: JSON.stringify(rosterSnap), member_count: rosterSnap.length,
    public_at: d(-146), lock_at: d(-143), public_days: 3, operator: coach.name, note: '公示期无异议，按 35 楼流程锁定',
  }, null);
  db.insert('camp_roster_lock', {
    camp_id: winterId, lock_no: 1, stage: 'publicity', member_ids: JSON.stringify(winterApproved.slice(0, 9).map((id, i) => ({ id, name: db.value('SELECT name FROM mem_member WHERE id=?', [id]), student_no: null, tier: i < 4 ? 'main' : 'second' }))),
    member_count: Math.min(9, winterApproved.length), public_at: d(-1), lock_at: null, public_days: 3, operator: president.name, note: '寒假营名单公示中，未满 3 天不得锁定',
  }, null);
  db.update('camp_signup', db.value('SELECT id FROM camp_signup WHERE camp_id=? AND member_id=?', [summerId, msPool[15] ? msPool[15].id : msPool[0].id]) || 0, { confirm_deadline: d(-144), confirmed_at: d(-145), auto_released: 0 }, null);

  /* 22.6 场次报名（与锁定名单一致；含候补、逾期释放、外校代报名取消各一） */
  const msRegs = [];
  [msRounds[2], msRounds[3], msRounds[4]].forEach((rid, k) => {
    rosterSnap.slice(0, 13).forEach((x, i) => {
      const handle = db.value('SELECT handle FROM ms_account WHERE member_id=? AND platform=? ORDER BY is_primary DESC LIMIT 1',
        [x.id, db.value('SELECT platform FROM ms_round WHERE id=?', [rid])]);
      msRegs.push(db.insert('ms_registration', {
        round_id: rid, member_id: x.id, handle: handle || `scu_${String(x.id).padStart(4, '0')}`,
        status: k === 2 && i > 10 ? 'pending' : (k === 2 && i === 12 ? 'released' : (k === 0 && i === 12 ? 'cancelled' : 'confirmed')),
        via: 'roster', confirmed_at: k === 2 && i > 10 ? null : d(-128 + k * 7), released: k === 2 && i === 12 ? 1 : 0,
        note: k === 2 && i === 12 ? '报名后 24 小时内未确认，名额自动释放' : null,
      }, null));
    });
    if (k === 0 && msBackup[0]) msRegs.push(db.insert('ms_registration', { round_id: rid, member_id: msBackup[0].id, handle: `scu_${msBackup[0].code.toLowerCase()}`, status: 'confirmed', via: 'manual', confirmed_at: d(-140), released: 0, note: '由候补递补进入第 1 场（24 楼顺位递补）' }, null));
  });

  /* 22.7 成绩 + 逐题明细（1/50 楼共识：手动录入 + 外部榜单 CSV 导入，导入留批次） */
  const msBatchImport = db.insert('ms_import_batch', {
    round_id: msRounds[2], filename: `hdu_summer_round3_${d(-127)}.csv`, mode: 'full',
    rows_total: 17, rows_ok: 17, rows_fail: 0, fail_detail: '[]', operator: coach.name, operated_at: `${d(-126)} 09:20:00`, rolled_back: 0,
    note: '外校 4 人一并导入，营内名次系统重排',
  }, null);
  const msBatchManual = db.insert('ms_import_batch', {
    round_id: msRounds[3], filename: '手工录入（无外部榜单）', mode: 'incremental',
    rows_total: 13, rows_ok: 13, rows_fail: 0, fail_detail: '[]', operator: president.name, operated_at: `${d(-119)} 21:40:00`, rolled_back: 0, note: null,
  }, null);
  const PROB_CODES = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K'];
  [msRounds[0], msRounds[1], msRounds[2], msRounds[3]].forEach((rid, k) => {
    const rows = [];
    rosterSnap.slice(0, 13).forEach((x, i) => {
      const solvedN = Math.max(2, Math.min(9, 9 - i - k + ri(0, 2)));
      rows.push({ member_id: x.id, handle: db.value('SELECT handle FROM ms_account WHERE member_id=? ORDER BY is_primary DESC LIMIT 1', [x.id]), rank_orig: i + 1 + 4 * k, solved: solvedN, penalty: solvedN * 46 + ri(10, 90), rating_change: ri(-38, 55), name: x.name });
    });
    extHandles.forEach((h, i) => rows.push({ member_id: null, handle: h, rank_orig: i + 1, solved: 8 + (i % 2), penalty: 400 + i * 35, rating_change: null, name: null }));
    rows.sort((a, b) => b.solved - a.solved || a.penalty - b.penalty).forEach((x, i) => x.rank_orig = i + 1);
    let campRank = 0;
    rows.forEach((x) => {
      const isExt = !x.member_id;
      const id = db.insert('ms_result', {
        round_id: rid, member_id: x.member_id, handle: x.handle, rank_orig: x.rank_orig,
        rank_camp: isExt ? null : ++campRank, solved: x.solved, penalty: x.penalty, score: x.solved * 100 - Math.floor(x.penalty / 10),
        rating_change: x.rating_change, division: isExt ? 'external' : 'camp', source: k >= 2 ? 'import' : 'manual',
        batch_id: k === 2 ? msBatchImport : (k === 3 ? msBatchManual : null),
        confirmed: k <= 2 ? 1 : 0, confirmed_by: k <= 2 ? coach.name : null, confirmed_at: k <= 2 ? d(-125 + k) : null,
        note: isExt ? '外校选手，仅参与总榜不参与营内名次' : null,
      }, null);
      void id;
      if (isExt) return;
      for (let p = 0; p < PROB_CODES.length; p += 1) {
        const solvedFlag = p < x.solved ? 1 : 0;
        db.insert('ms_solve', {
          round_id: rid, member_id: x.member_id, prob_code: PROB_CODES[p],
          prob_title: `${PROB_CODES[p]}：${(problems[(p + k * 3) % problems.length] || {}).title || '未命名题'}`,
          status: solvedFlag ? 'ac' : pickOne(['wa', 'tle', 'none']), attempts: solvedFlag ? ri(1, 6) : ri(1, 9),
          first_ac_time_min: solvedFlag ? ri(12, 250) : null, is_solved: solvedFlag,
          batch_id: k >= 2 ? (k === 2 ? msBatchImport : msBatchManual) : null,
        }, null);
      }
    });
  });

  /* 22.8 补题闭环（18 楼：当日未过题自动生成次日清单——本批系统价值最高的一条） */
  const makeupDefs = [
    { rid: msRounds[2], mi: 0, code: 'J', status: 'verified', src: 'auto_round' },
    { rid: msRounds[2], mi: 0, code: 'K', status: 'solved', src: 'auto_round' },
    { rid: msRounds[2], mi: 1, code: 'I', status: 'doing', src: 'auto_round' },
    { rid: msRounds[2], mi: 1, code: 'K', status: 'pending', src: 'auto_round' },
    { rid: msRounds[2], mi: 2, code: 'H', status: 'overdue', src: 'auto_round' },
    { rid: msRounds[3], mi: 2, code: 'J', status: 'pending', src: 'auto_round' },
    { rid: msRounds[3], mi: 3, code: 'K', status: 'doing', src: 'wrong_book' },
    { rid: null, mi: 4, code: 'D', status: 'pending', src: 'task_list' },
  ];
  makeupDefs.forEach((x, i) => {
    const m = msPool[x.mi];
    const prob = problems[(i * 5) % problems.length];
    db.insert('ms_makeup', {
      camp_id: summerId, round_id: x.rid, member_id: m.id, prob_code: x.code,
      prob_title: x.rid ? `${x.code}：${prob.title}` : prob.title, judge_link: prob.judge_link || null,
      source: x.src, status: x.status, deadline: d(x.rid ? (db.value('SELECT contest_date FROM ms_round WHERE id=?', [x.rid]) <= d(0) ? -126 + i : -1) : -3),
      solved_at: ['solved', 'verified'].includes(x.status) ? d(-120 + i) : null,
      solution_ref: x.status === 'verified' ? `sys_attachment: 题解-${m.code}-${x.code}.md` : null,
      verified_by: x.status === 'verified' ? coach.name : null, verified_at: x.status === 'verified' ? d(-119 + i) : null,
      verify_note: x.status === 'verified' ? '思路正确，边界处理需注意 n=0 的情况' : null, wrong_book_id: null,
      note: x.status === 'overdue' ? '超期未交，已计入个人考核扣分' : null,
    }, null);
  });

  /* 22.9 赛后复盘（13/25 楼：讲评要点要留档） */
  [
    { rid: msRounds[0], level: 'round', mid: null, focus: '线段树,DP 优化', next: '下周专题改为分块与树状数组对比讲评' },
    { rid: msRounds[1], level: 'personal', mid: msPool[1].id, focus: '图论最短路', next: '补做 5 道 SPFA 判负环的题' },
    { rid: msRounds[2], level: 'team', mid: null, focus: '交互题,构造', next: '队内分工重排：读题与构造交给二队练' },
  ].forEach((x) => db.insert('ms_review', {
    round_id: x.rid, camp_id: summerId, level: x.level, member_id: x.mid, team_id: x.level === 'team' ? teamIds[0] : null,
    title: x.level === 'round' ? `第 ${db.value('SELECT round_no FROM ms_round WHERE id=?', [x.rid])} 场讲评要点` : null,
    content: x.level === 'round' ? '本场卡题集中在构造类，A/B 全员通过，I 题通过率不足三成；讲评时按「先想暴力再优化」的路径重讲了 I 与 K。'
      : x.level === 'personal' ? '最短路模板记熟但变式不熟，Dijkstra 堆优化写成了队列，导致 TLE；下次先手推样例再上机。'
        : '三人同时读同一道题浪费 20 分钟，下次明确读题顺序与提交人。',
    problem_focus: x.focus, next_action: x.next, author: coach.name, review_date: d(-138 + x.rid),
  }, null));

  /* 22.10 名单变更双签与淘汰（34/35 楼：变更要有据、除名要有谈话） */
  const chgApproved = db.insert('camp_roster_change', {
    camp_id: summerId, roster_lock_id: lockId, member_id: msPool[13].id, change_type: 'remove',
    reason: '连续无故缺席 3 天，按营规移出集训名单', applicant: directorSample.name, applicant_role: 'director', apply_at: d(-125),
    captain_approver: president.name, captain_at: d(-124), dept_approver: coach.name, dept_at: d(-124),
    approve_status: 'approved', absence_count: 3,
  }, null);
  const chgPending = db.insert('camp_roster_change', {
    camp_id: summerId, roster_lock_id: lockId, member_id: msBackup[0] ? msBackup[0].id : msPool[0].id, change_type: 'add',
    reason: '候补梯队，替补移出队员进入正式名单', applicant: president.name, applicant_role: 'president', apply_at: d(-123),
    captain_approver: directorSample.name, captain_at: d(-122), dept_approver: null, dept_at: null,
    approve_status: 'half', absence_count: null,
  }, null);
  db.insert('camp_roster_change', {
    camp_id: winterId, roster_lock_id: null, member_id: msPool[2].id, change_type: 'replace',
    reason: '与实习时间冲突，申请与候补互换', applicant: memberSample.name, applicant_role: 'member', apply_at: d(-2),
    captain_approver: null, dept_approver: null, approve_status: 'pending', absence_count: null,
  }, null);
  const elimId = db.insert('camp_elimination', {
    camp_id: summerId, member_id: msPool[13].id, action: 'remove', reason: '无故缺席达 3 天（阈值 3）',
    talk_note: '已当面谈话并与家长电话沟通，本人同意退出集训，保留协会普通会员身份', absence_count: 3, threshold: 3,
    roster_change_id: chgApproved, status: 'effect', effective_at: d(-124), operator: coach.name,
  }, null);
  db.insert('camp_elimination', {
    camp_id: summerId, member_id: msBackup[1] ? msBackup[1].id : msPool[14].id, action: 'backup_promote',
    reason: '候补补录进入正式名单', talk_note: '补录前已确认训练时间与课程不冲突', replaced_by: msBackup[1] ? msBackup[1].id : msPool[14].id,
    roster_change_id: chgPending, status: 'effect', effective_at: d(-122), operator: president.name,
  }, null);
  void elimId;

  /* 22.11 费用台账（16 楼要，28/7 楼不做在线支付：只登记 + 提醒 + 导出） */
  const feePlan1 = db.insert('camp_fee_plan', { camp_id: summerId, item: '资料费', amount: 60, mandatory: 1, standard_note: '讲义打印与装订，按实际支出收取', status: 'active' }, null);
  const feePlan2 = db.insert('camp_fee_plan', { camp_id: summerId, item: '队服费', amount: 90, mandatory: 0, standard_note: '自愿订购，不参加统一队服可不缴', status: 'active' }, null);
  const feePlan3 = db.insert('camp_fee_plan', { camp_id: winterId, item: '资料费', amount: 50, mandatory: 1, standard_note: '寒假集训讲义', status: 'active' }, null);
  rosterSnap.forEach((x, i) => {
    db.insert('camp_fee_payment', {
      camp_id: summerId, plan_id: feePlan1, member_id: x.id, item: '资料费', expect_amount: 60,
      paid_amount: i === 12 ? 0 : (i === 11 ? 30 : 60),
      status: i === 12 ? 'unpaid' : (i === 11 ? 'partial' : 'paid'),
      method: i === 12 ? null : pickOne(['wechat', 'transfer', 'school']),
      paid_at: i === 12 ? null : d(-140 + i), voucher_no: i === 12 ? null : `ZJ${String(2026000 + i)}`,
      invoice_no: i % 5 === 0 && i !== 12 ? `FP2026${String(1000 + i)}` : null, recorder: directorSample.name,
      remind_count: i === 12 ? 2 : 0, last_remind_at: i === 12 ? d(-5) : null,
      note: i === 12 ? '两次催缴未回，已同步辅导员' : null,
    }, null);
    if (i < 8) db.insert('camp_fee_payment', {
      camp_id: summerId, plan_id: feePlan2, member_id: x.id, item: '队服费', expect_amount: 90,
      paid_amount: i === 7 ? 0 : 90, status: i === 7 ? 'waived' : 'paid', method: i === 7 ? null : 'wechat',
      paid_at: i === 7 ? null : d(-138), voucher_no: i === 7 ? null : `ZJ2026T${i}`, invoice_no: null,
      recorder: directorSample.name, note: i === 7 ? '自备队服，经主席同意减免' : null,
    }, null);
  });
  void feePlan3;

  /* 22.12 留校申请（41 楼原文主张：线上申请 + 家长同意书 + 辅导员 + 归档导出） */
  [
    { mi: 0, st: 'approved', ar: 'LX20260710001' }, { mi: 1, st: 'approved', ar: 'LX20260710002' },
    { mi: 2, st: 'pending', ar: null }, { mi: 3, st: 'rejected', ar: null },
  ].forEach((x, i) => {
    const m = msPool[x.mi];
    db.insert('camp_stay_apply', {
      camp_id: summerId, member_id: m.id, dorm_no: x.st === 'approved' ? `梅园 7 栋 ${305 + i}` : null, bed_no: x.st === 'approved' ? (i % 2 ? '上铺' : '下铺') : null,
      start_date: d(-143), end_date: d(-112), guardian_name: pickOne(['张建军', '李秀英', '王志强', '赵敏华']),
      guardian_phone: `1380000${String(1000 + i).slice(-4)}`, guardian_relation: pickOne(['父亲', '母亲']),
      consent_ref: x.st === 'rejected' ? null : `sys_attachment: 知情同意书-${m.code}.pdf`,
      counselor_name: '陈导', counselor_phone: '13900001234', safety_confirm: x.st === 'rejected' ? 0 : 1,
      status: x.st, reviewer: x.st === 'pending' ? null : coach.name, reviewed_at: x.st === 'pending' ? null : d(-144),
      reject_reason: x.st === 'rejected' ? '未提交家长知情同意书，且留校时段与查寝安排冲突' : null, archive_no: x.ar,
      note: x.st === 'approved' ? '已同步宿管与辅导员各一份' : null,
    }, null);
  });

  /* 22.13 外出/离营登记（35 楼安全确认 + 3 楼超时应急） */
  db.insert('camp_outing', {
    camp_id: summerId, member_id: msPool[4].id, out_type: 'errand', out_at: `${d(-125)} 18:30`, expect_back_at: `${d(-125)} 21:00`,
    actual_back_at: `${d(-125)} 20:40`, destination: '东九门取快递', companion: msPool[5].name, contact: msPool[4].phone || '13800001111',
    reason: '取实验材料快递', safety_confirm: 1, leave_id: null, status: 'returned', approver: president.name, approved_at: `${d(-125)} 18:20`,
  }, null);
  db.insert('camp_outing', {
    camp_id: summerId, member_id: msPool[6].id, out_type: 'return_home', out_at: `${d(-124)} 09:00`, expect_back_at: `${d(-124)} 19:00`,
    actual_back_at: null, destination: '武昌站回家取证件', companion: null, contact: '13800002222',
    reason: '身份证过期需回户籍地补办', safety_confirm: 1, status: 'overdue', approver: president.name, approved_at: `${d(-124)} 08:40`,
    note: '超时未归寝，系统已生成安全台账', overdue_marked: 1,
  }, null);
  db.insert('camp_outing', {
    camp_id: winterId, member_id: winterApproved[0], out_type: 'contest', out_at: `${d(50)} 07:00`, expect_back_at: `${d(50)} 20:00`,
    actual_back_at: null, destination: '华科参加邀请赛', companion: '队内 3 人', contact: '13800003333',
    reason: '外出参赛', safety_confirm: 1, status: 'out', approver: coach.name, approved_at: `${d(49)} 21:00`,
  }, null);

  /* 22.14 黑名单（14 楼，仅 1 人提出 → 只做登记 + 报名拦截，不做跨年自动判定） */
  const blWarn = db.insert('camp_blacklist', {
    member_id: msPool[12].id, camp_id: summerId, source: 'absence', reason: '第 4 场无故缺席且未请假', absence_count: 1,
    level: 'warn', effective_from: d(-119), effective_to: d(-1), status: 'released', operator: coach.name,
    release_note: '补交书面说明并完成一次志愿值班，恢复报名资格', released_by: president.name, released_at: d(-100),
  }, null);
  const blBlock = db.insert('camp_blacklist', {
    member_id: msPool[13].id, camp_id: summerId, source: 'violation', reason: '集训期间擅自外宿且伪造签到截图', absence_count: 3,
    level: 'block', effective_from: d(-124), effective_to: d(60), status: 'active', operator: coach.name, release_note: null,
  }, null);
  void blWarn; void blBlock;

  /* 22.15 导师排班与指导记录（37 楼） */
  [
    { staff: coach.id, off: -140, st: '14:00', et: '16:00', topic: '图论最短路变式', tier: 'main' },
    { staff: coach.id, off: -136, st: '10:00', et: '12:00', topic: 'DP 状态设计', tier: 'second' },
    { staff: president.id, off: -133, st: '19:00', et: '21:00', topic: '模拟赛讲评', tier: null },
    { staff: coach.id, off: -129, st: '14:00', et: '15:30', topic: '网络流建模', tier: 'main' },
    { staff: directorSample.id, off: -126, st: '15:00', et: '17:00', topic: '线段树合并实操', tier: 'backup' },
  ].forEach((x, i) => db.insert('camp_mentor_slot', {
    camp_id: summerId, staff_member_id: x.staff, slot_date: d(x.off), weekday: ['周一', '周二', '周三', '周四', '周五', '周六'][i % 6],
    start_time: x.st, end_time: x.et, topic: x.topic, place: '东九 305', hours: 2, target_tier: x.tier,
    status: i < 4 ? 'done' : 'scheduled', note: i === 1 ? '临时改为线上，钉钉群直播' : null,
  }, null));
  const slotSample = db.get('SELECT id, staff_member_id, slot_date, topic FROM camp_mentor_slot WHERE camp_id=? ORDER BY id LIMIT 1', [summerId]);
  [
    { mid: msPool[0].id, mode: 'personal', content: '单独讲了最短路判负环的两种写法，本人 SPFA 队列优化掌握较好，堆优化还需练。' },
    { mid: null, mode: 'group', content: '给二队讲 DP 状态设计，强调「先定义状态再推转移」，现场 8 人完成 3 道变式。' },
    { mid: msPool[2].id, mode: 'online', content: '线上答疑：交互题输出刷新的坑，已补进题单说明。' },
  ].forEach((x, i) => db.insert('camp_mentor_log', {
    camp_id: summerId, slot_id: slotSample ? slotSample.id : null, staff_member_id: slotSample ? slotSample.staff_member_id : coach.id,
    member_id: x.mid, team_id: x.mode === 'group' ? teamIds[1] : null, mode: x.mode, log_date: d(-140 + i * 4),
    topic: slotSample ? slotSample.topic : '专题答疑', content: x.content,
    question: x.mid ? '为什么我的堆优化比队列还慢？' : null, followup: x.mid ? '本周补 3 道堆优化变式，下次讲评检查' : '二队统一加一次线上小测',
    duration_min: x.mode === 'personal' ? 40 : 120,
  }, null));

  /* 22.16 入营测试（001 人员确定；分梯队要有依据） */
  rosterSnap.forEach((x, i) => db.insert('camp_entry_test', {
    camp_id: summerId, member_id: x.id, test_name: '2026 暑假入营测试', score: Math.max(45, 96 - i * 3.2),
    rank_in_camp: i + 1, tier_suggest: i < 5 ? 'main' : i < 10 ? 'second' : 'backup', source: 'manual',
    tested_at: d(-145), note: i === 0 ? '全场唯一 AK，直接进入主力队' : null,
  }, null));

  /* 22.17 组队规则与已生成的营内分组（24 楼蛇形分组） */
  const campRuleId = db.insert('camp_team_rule', {
    camp_id: summerId, rule_mode: 'snake', team_size: 3, max_teams: 5, seed_field: 'entry_test',
    allow_cross_grade: 1, senior_ratio: JSON.stringify({ min: 1, max: 2 }), version: 1, active: 1,
    applied_at: d(-144), applied_by: coach.name, note: '按入营测试成绩蛇形分组，每组至少 1 名 2024 级',
  }, null);
  db.insert('camp_team_rule', {
    camp_id: winterId, rule_mode: 'mix', team_size: 3, max_teams: 4, seed_field: 'rating', allow_cross_grade: 0,
    senior_ratio: JSON.stringify({ min: 1, max: 1 }), version: 1, active: 1, applied_at: null, applied_by: null,
    note: '寒假营先试算不落库，名单锁定后再应用',
  }, null);
  [[0, 1, 2], [3, 4, 5], [6, 7, 8]].forEach((g, gi) => {
    const tid = db.insert('team_team', {
      code: db.nextCode('team_team', 'code', 'TM', 4), name: `暑期第 ${gi + 1} 队`, team_type: 'camp',
      contest_type: 'xcpc_regional', captain_member_id: rosterSnap[g[0]] ? rosterSnap[g[0]].id : msPool[0].id,
      term_code: TERM, status: 'confirmed', camp_id: summerId, rule_from: campRuleId,
      remark: '按入营测试蛇形规则生成（24 楼），每组含 1 名 2024 级',
    }, null);
    g.forEach((idx, seat) => {
      const x = rosterSnap[idx];
      if (!x) return;
      db.insert('team_member', { team_id: tid, member_id: x.id, seat: seat + 1, role: seat === 0 ? 'captain' : 'member', joined_at: d(-144), status: 'active' }, null);
    });
  });

  /* 22.18 每日一报（19 楼自动汇总并推送） */
  [d(-127), d(-126)].forEach((day, i) => db.insert('camp_daily_report', {
    camp_id: summerId, report_date: day, day_no: 15 + i,
    attendance: JSON.stringify({ expect: 15, present: 13, late: 1, leave: 1, absent: 1, rate: 93.3 }),
    task_stat: JSON.stringify({ checkins: 14, solved: 96, minutes: 5040, avgSolved: 6.9 }),
    makeup_stat: JSON.stringify({ total: 12, done: 8, rate: 66.7, overdue: 1 }),
    roster_stat: JSON.stringify({ source: 'locked', add: 1, remove: 1, pending: 1 }),
    safety: JSON.stringify({ out: 1, overdue: 1, stayPending: 1 }),
    highlight: '第 3 场多校赛营内最好名次进入前十，A/B 题全员通过', issue: 'I 题通过率不足三成，已安排周四专题讲评',
    content: `【2026 暑假集训 第 ${15 + i} 天】\n【考勤】应到 15，实到 13，迟到 1，请假 1，无故缺席 1，出勤率 93.3%。\n【训练】签到记录 14 条，完成题目 96 道（在训 5040 分钟），人均过题 6.9。\n【补题】待补 12 项，已完成 8 项，完成率 66.7%，逾期 1 项。\n【名单】当前名单来自锁定版，本期新增 1、移出 1、待审 1。\n【安全】外出未归 1（已电话确认），留校待审 1。`,
    status: 'published', publisher: president.name, published_at: `${day} 22:10:00`, pushed: 1, push_at: `${day} 22:11:00`,
  }, null));

  /* 22.19 催办与预警日志（新场景，页面上能看到「已催过」且幂等不重复） */
  [
    { scene: 'ms_reg', biz: msRounds[4], mi: 12 }, { scene: 'ms_makeup', biz: msRounds[2], mi: 2 },
    { scene: 'camp_fee', biz: summerId, mi: 12 }, { scene: 'camp_outing', biz: summerId, mi: 6 },
    { scene: 'camp_confirm', biz: winterId, mi: null },
  ].forEach((x, i) => db.insert('sys_remind_log', {
    scene: x.scene, biz_id: x.biz, member_id: x.mi === null ? winterApproved[0] : msPool[x.mi].id,
    node: 'deadline_1', sent_at: d(-6 + i), channel: 'inner', created_by: '系统',
  }, null));

  /* ------------------------------------------------------------------ 22.20 v1.7 主题讨论 8：组队管理（能力评估 / 申请审批 / 档案 / 调整 / 排名 / 资格） */
  const tidList = db.all('SELECT id,name,captain_member_id,term_code FROM team_team WHERE is_deleted=0 ORDER BY id');
  const evalDims = [
    ['algo', '算法基础', 0.25], ['code', '代码实现', 0.2], ['debug', 'Debug 与对拍', 0.15],
    ['topic', '专题短板', 0.2], ['contest', '正式赛发挥', 0.2],
  ];
  const TAGS = ['DP', '图论', '字符串', '数据结构', '数学', '计算几何', '网络流', '搜索'];

  /* 22.20.1 能力模型（34/21 楼：维度与固定权重写成可配置模型，合计必须为 1） */
  const evalModelId = db.insert('team_eval_model', {
    name: '2026 秋校队能力模型 v1', term_code: TERM, enabled: 1, builtin: 1,
    dims: JSON.stringify(evalDims.map(([code, label, weight]) => ({ code, label, weight }))),
    note: '依据 34/21 楼把「算法基础、代码实现、Debug、专题短板、正式赛发挥」五维与权重固定下来；权重合计 1.00',
  }, null);

  /* 22.20.2 个人能力评估（version_no 版本化 + 复核 + 存档，37/36/27/26/19/8 楼） */
  const inTeamIds = db.all("SELECT DISTINCT member_id FROM team_member WHERE status='active' AND is_deleted=0").map((r) => r.member_id);
  const candPool = activeMembers.filter((m) => !inTeamIds.includes(m.id)).slice(0, 5);
  const evalIds = [];
  const evalStatus = ['archived', 'reviewed', 'reviewed', 'draft', 'reviewed', 'archived'];
  [...inTeamIds.slice(0, 12), ...candPool.map((m) => m.id)].forEach((mid, i) => {
    const m = db.get('SELECT id,name,rating,grade FROM mem_member WHERE id=?', [mid]);
    const base = 50 + Math.min(38, Math.max(0, (Number(m.rating || 1500) - 1150) / 16));
    const dims = {};
    let total = 0;
    evalDims.forEach(([code, label, weight], k) => {
      const score = Math.round(Math.min(98, Math.max(35, base + ri(-13, 13) + (k === 0 ? 4 : 0))) * 10) / 10;
      dims[code] = { label, weight, auto: score, manual: null, score };
      total += score * weight;
    });
    const final = Math.round(total * 10) / 10;
    const st = evalStatus[i % evalStatus.length];
    const strong = pickSome(TAGS, 3);
    evalIds.push(db.insert('team_eval', {
      member_id: mid, term_code: TERM, version_no: 1, model_id: evalModelId,
      dims: JSON.stringify(dims), radar: JSON.stringify(Object.fromEntries(Object.entries(dims).map(([k, v]) => [k, v.score]))),
      tags: JSON.stringify(strong), auto_score: final, manual_score: null, final_score: final,
      rating: final >= 85 ? 'A' : final >= 70 ? 'B' : final >= 55 ? 'C' : 'D',
      solved_count: db.value('SELECT COALESCE(SUM(solved_count),0) FROM trn_score WHERE member_id=? AND is_deleted=0', [mid]) || 0,
      accuracy: Number((0.55 + rnd() * 0.35).toFixed(3)),
      weak_points: JSON.stringify(TAGS.filter((t) => !strong.includes(t)).slice(0, 2)),
      strong_points: JSON.stringify(strong),
      data_from: JSON.stringify({ trn_score: 1, trn_assignment: 1, ct_result: 1, pf_capability: 1 }),
      source: 'auto', status: st,
      reviewer: st === 'draft' ? null : coach.name, reviewed_at: st === 'draft' ? null : d(-9),
      review_note: st === 'draft' ? null : (st === 'archived' ? '存档，作为本学期组队与资格判定依据' : '教练已复核各维度分'),
    }, null));
  });

  /* 22.20.3 队员个人信息（33 楼新增诉求：组队时能参考基础信息） */
  const ROLE_SEQ = ['reader', 'coder', 'debugger'];
  [...inTeamIds.slice(0, 12), ...candPool.map((m) => m.id)].forEach((mid, i) => {
    const m = db.get('SELECT id,name,grade,major FROM mem_member WHERE id=?', [mid]);
    db.insert('team_profile', {
      member_id: mid, term_code: TERM, grade: m.grade, major: m.major || '软件工程',
      intent_role: ROLE_SEQ[i % 3],
      time_slots: JSON.stringify(i % 4 === 0 ? ['周一晚', '周三晚', '周六全天'] : ['周二晚', '周四晚', '周日全天']),
      strengths: pickSome(TAGS, 2).join('、'), weaknesses: pickSome(TAGS, 2).join('、'),
      goal: i % 3 === 0 ? '区域赛拿奖牌' : (i % 3 === 1 ? '补齐图论与 DP 短板' : '进校队主力'),
      mobile: `138${String(25000000 + mid * 137).slice(0, 8)}`,
      privacy: i % 5 === 0 ? 'admin' : 'team', filled_at: d(-14 - (i % 5)),
    }, null);
  });

  /* 22.20.4 组队申请（学员发起 → 邀请 → 在线确认 → 待老师审核，36/33/15/9/2 楼） */
  const applyPeople = candPool.slice(0, 3).map((m) => m.id);
  if (applyPeople.length === 3) {
    const applyId = db.insert('team_apply', {
      code: db.nextCode('team_apply', 'code', 'TMA', 4), name: '待审·三分归元', team_type: 'formal',
      contest_type: 'xcpc_regional', term_code: TERM, applicant_member_id: applyPeople[0],
      captain_member_id: applyPeople[0], invite_members: JSON.stringify(applyPeople.slice(1)),
      roles: JSON.stringify({ [applyPeople[0]]: 'captain', [applyPeople[1]]: 'reader', [applyPeople[2]]: 'coder' }),
      goal_contest: '第 50 届 ICPC 亚洲区域赛（武汉站）', reason: '三人知识点互补：图论 + 字符串 + 计算几何，缺 DP 专项',
      status: 'all_confirmed', confirm_deadline: d(3),
    }, null);
    applyPeople.forEach((mid, i) => db.insert('team_apply_confirm', {
      apply_id: applyId, member_id: mid, seat: i + 1, role: i === 0 ? 'captain' : ROLE_SEQ[i],
      status: 'accepted', confirmed_at: d(-3 + i), note: i === 0 ? '发起人自带确认' : '同意入队',
    }, null));
    const applyInvite = candPool[3] ? candPool[3].id : null;
    if (applyInvite) {
      const applyId2 = db.insert('team_apply', {
        code: db.nextCode('team_apply', 'code', 'TMA', 4), name: '待确认·慢即是快', team_type: 'trial',
        contest_type: 'xcpc_online', term_code: TERM, applicant_member_id: candPool[3].id,
        captain_member_id: candPool[3].id, invite_members: JSON.stringify(candPool[4] ? [candPool[4].id] : []),
        roles: JSON.stringify({ [candPool[3].id]: 'captain' }), goal_contest: '蓝桥杯校内选拔',
        reason: '两人先拉起试训队，后续补第三人', status: 'partial', confirm_deadline: d(2),
      }, null);
      db.insert('team_apply_confirm', { apply_id: applyId2, member_id: candPool[3].id, seat: 1, role: 'captain', status: 'accepted', confirmed_at: d(-1), note: '发起人自带确认' }, null);
      if (candPool[4]) db.insert('team_apply_confirm', { apply_id: applyId2, member_id: candPool[4].id, seat: 2, role: 'reader', status: 'pending' }, null);
    }
  }

  /* 22.20.5 队伍动态调整两级审批（34/27/17 楼：队长一审 + 管理员二审，原因必填、前后结构留痕） */
  if (tidList.length) {
    const t0 = tidList[0];
    const roster0 = db.all("SELECT member_id,seat,role FROM team_member WHERE team_id=? AND status='active' ORDER BY seat", [t0.id]);
    const f0 = roster0.map((r) => ({ member_id: r.member_id, name: db.value('SELECT name FROM mem_member WHERE id=?', [r.member_id]), seat: r.seat, role: r.role }));
    const to0 = f0.map((r, i) => ({ ...r, role: i === 1 ? 'captain' : (r.role === 'captain' ? 'member' : r.role) }));
    if (f0.length === 3) {
      const capChangeId = db.insert('team_change', {
        change_no: db.nextCode('team_change', 'change_no', 'TMC', 4), team_id: t0.id, type: 'captain',
        from_members: JSON.stringify(f0), to_members: JSON.stringify(to0), applicant_member_id: f0[0].member_id,
        reason: '原队长转任主编码，改由读题手带队（课业冲突导致无法组织训练）', status: 'executed',
        captain_by: coach.name, captain_at: d(-24), captain_note: '同意，队长换人理由充分',
        admin_by: president.name, admin_at: d(-23), admin_note: '二审通过，队伍信息已重新锁定',
        executed_at: d(-23), exec_result: JSON.stringify({ out: [], in: [], role_swap: [f0[0].member_id, f0[1].member_id] }),
      }, null);
      db.update('team_team', t0.id, { captain_member_id: f0[1].member_id, captain_mode: 'assign' }, null);
      db.update('team_member', db.value("SELECT id FROM team_member WHERE team_id=? AND member_id=?", [t0.id, f0[0].member_id]), { role: 'member' }, null);
      db.update('team_member', db.value("SELECT id FROM team_member WHERE team_id=? AND member_id=?", [t0.id, f0[1].member_id]), { role: 'captain' }, null);

      db.insert('team_change', {
        change_no: db.nextCode('team_change', 'change_no', 'TMC', 4), team_id: tidList[1] ? tidList[1].id : t0.id, type: 'replace',
        from_members: JSON.stringify(f0),
        to_members: JSON.stringify([f0[0], f0[1], { member_id: candPool[0] ? candPool[0].id : f0[2].member_id, name: candPool[0] ? candPool[0].name : f0[2].name, seat: 3, role: 'member' }]),
        applicant_member_id: f0[1].member_id, reason: '第三人长期缺训且不补题，申请换成本学期评估 B 级的替补',
        status: 'draft',
      }, null);
      db.insert('team_change', {
        change_no: db.nextCode('team_change', 'change_no', 'TMC', 4), team_id: tidList[1] ? tidList[1].id : t0.id, type: 'quit',
        from_members: JSON.stringify(f0), to_members: JSON.stringify([f0[0], f0[1]].map((x, i) => ({ ...x, seat: i + 1 }))),
        applicant_member_id: f0[2].member_id, reason: '本人申请退出（转专业后课程冲突），愿意打完本学期已报名赛事',
        status: 'captain_ok', captain_by: coach.name, captain_at: d(-2), captain_note: '同意退队，待竞赛部二签',
      }, null);
    }
  }

  /* 22.20.6 队伍档案快照（34/27/11 楼：成员构成 / 训练记录 / 竞赛成绩 / 目标赛事，可版本对比） */
  tidList.slice(0, 2).forEach((t, i) => {
    const mem = db.all("SELECT tm.member_id, tm.seat, tm.role, m.name FROM team_member tm JOIN mem_member m ON m.id=tm.member_id WHERE tm.team_id=? AND tm.status='active' ORDER BY tm.seat", [t.id])
      .map((x) => ({ member_id: x.member_id, name: x.name, seat: x.seat, role: x.role, eval_score: db.value("SELECT final_score FROM team_eval WHERE member_id=? AND term_code=? ORDER BY version_no DESC", [x.member_id, TERM]) }));
    const ids = mem.map((x) => x.member_id);
    db.insert('team_archive', {
      team_id: t.id, term_code: TERM, version_no: 1, snapshot_date: d(-30),
      members: JSON.stringify(mem),
      train: JSON.stringify({
        own_tasks: db.value('SELECT COUNT(*) FROM trn_task WHERE team_id=? AND is_deleted=0', [t.id]) || 0,
        solved: ids.length ? (db.value(`SELECT COALESCE(SUM(solved_count),0) FROM trn_score WHERE member_id IN (${ids.map(() => '?').join(',')})`, ids) || 0) : 0,
        checkins: ids.length ? (db.value(`SELECT COUNT(*) FROM trn_checkin WHERE member_id IN (${ids.map(() => '?').join(',')}) AND status IN ('normal','late','present')`, ids) || 0) : 0,
        source: 'trn_task / trn_score / trn_checkin（复用训练域，不另建一套）',
      }),
      contest: JSON.stringify({
        count: db.value('SELECT COUNT(*) FROM ct_result WHERE team_id=? AND is_deleted=0', [t.id]) || 0,
        medals: db.value("SELECT COUNT(*) FROM ct_result WHERE team_id=? AND medal IN ('gold','silver','bronze')", [t.id]) || 0,
        best_rank: db.value('SELECT MIN(rank_no) FROM ct_result WHERE team_id=?', [t.id]) || null,
        source: 'ct_result / ms_result',
      }),
      rank: JSON.stringify({ rank_no: i + 1, score_total: 78.4 - i * 4.1 }),
      goal_contest: i === 0 ? '第 50 届 ICPC 亚洲区域赛（武汉站）' : '2026 CCPC 网络预选赛',
      target_rank: i === 0 ? '银牌区（前 40%）' : '晋级现场赛',
      status: i === 0 ? 'published' : 'draft', owner_member_id: t.captain_member_id,
      note: i === 0 ? '上学期结束后归档，作为本学期目标基线' : null,
    }, null);
  });

  /* 22.20.7 队伍排名批次与六维明细（34/16/5 楼：竞赛/刷题/正确率/稳定性/出勤 + 能力评估） */
  const rankWeights = { contest: 0.3, solved: 0.2, accuracy: 0.15, attendance: 0.15, stability: 0.1, eval: 0.1 };
  const rankBatchId = db.insert('team_rank_batch', {
    term_code: TERM, batch_no: 1, computed_by: coach.name, weights: JSON.stringify(rankWeights),
    note: `共 ${tidList.length} 支队伍，名单来自在队成员`,
  }, null);
  tidList.forEach((t, i) => {
    const parts = {
      contest: 92 - i * 9, solved: 86 - i * 7, accuracy: 84 - i * 6,
      attendance: 95 - i * 4, stability: 100 - i * 0, eval: 80 - i * 5,
    };
    const total = Math.round(Object.entries(parts).reduce((s, [k, v]) => s + v * rankWeights[k], 0) * 10) / 10;
    db.insert('team_rank', {
      batch_id: rankBatchId, team_id: t.id, rank_no: i + 1, prev_rank_no: null, delta: null,
      score_total: total, parts: JSON.stringify(parts), solved: 320 - i * 40,
      accuracy: parts.accuracy / 100, contest_score: parts.contest, stability: parts.stability / 100, attendance: parts.attendance,
    }, null);
    db.update('team_team', t.id, { stability: parts.stability / 100 }, null);
  });

  /* 22.20.8 参赛资格方案（34/16 楼：按排名自动筛前 N 队 + 人工调整留痕） */
  if (tidList.length >= 3) {
    const qualId = db.insert('team_qual', {
      target_type: 'other', target_id: null, target_name: '第 50 届 ICPC 区域赛（校内选拔名额）',
      term_code: TERM, rank_batch_id: rankBatchId, cutoff_count: 2, mode: 'auto', status: 'published',
      published_by: president.name, published_at: d(-5),
      note: '按第 1 批排名取前 2 队；第 3 队按候补保留，如有人放弃则顺位递补',
    }, null);
    db.all('SELECT team_id, rank_no FROM team_rank WHERE batch_id=? ORDER BY rank_no', [rankBatchId]).forEach((r, i) => {
      const res = i < 2 ? 'qualified' : 'backup';
      db.insert('team_qual_item', {
        qual_id: qualId, team_id: r.team_id, rank_no: r.rank_no, auto_result: res, final_result: res,
        confirmed_at: res === 'qualified' ? d(-4) : null,
      }, null);
    });
    const third = db.get('SELECT * FROM team_rank WHERE batch_id=? ORDER BY rank_no LIMIT 1 OFFSET 2', [rankBatchId]);
    if (third) {
      const item = db.get('SELECT * FROM team_qual_item WHERE qual_id=? AND team_id=?', [qualId, third.team_id]);
      db.update('team_qual_item', item.id, {
        final_result: 'qualified', adjust_reason: '第 2 名队伍有两人与区域赛时间冲突，竞赛部同意把名额顺延给第 3 名',
        operator: president.name, operated_at: d(-4),
      }, null);
    }
  }

  /* ------------------------------------------------------------------ 22.30 v1.8 主题讨论 9：XCPC 比赛管理（网络预选 / 资格 / 赛站 / 准备 / 跟踪 / 档案 / 信息库） */
  const xcSeasonId = db.insert('xc_season', {
    code: 'XCPC-2026', name: '2026-2027 赛季 XCPC 赛事', term_code: TERM, year: 2026,
    level: 'regional', start_date: d(-60), end_date: d(120), quota_total: 4, status: 'running',
    note: '覆盖网络预选赛 → 正赛资格 → 赛站分配 → 参赛准备 → 赛况跟踪 → 成果归档全流程',
  }, null);

  /* 22.30.1 两场网络预选赛：一场已发布成绩、一场报名中（1/4/6/34 楼） */
  const netPublishedId = db.insert('xc_net', {
    season_id: xcSeasonId, code: 'NET-2026-01', name: '2026 赛季第一场网络预选赛', platform: 'Codeforces Gym',
    contest_date: d(-30), signup_start: d(-45), signup_end: d(-38), quota_per_school: 3,
    rule_note: '5 小时 13 题，按解题数降序、罚时升序排名；同解题数按最后一次有效提交时间', status: 'published',
    leaderboard_at: d(-30),
  }, null);
  const netOpenId = db.insert('xc_net', {
    season_id: xcSeasonId, code: 'NET-2026-02', name: '2026 赛季第二场网络预选赛', platform: '牛客竞赛',
    contest_date: d(7), signup_start: d(-3), signup_end: d(3), quota_per_school: 3,
    rule_note: '校内队伍统一报名，账号由竞赛部发放', status: 'signup',
  }, null);

  const xcTeams = db.all('SELECT * FROM team_team WHERE is_deleted=0 ORDER BY id LIMIT 4');
  const xcCaptainOf = (teamId) => {
    const r = db.get("SELECT m.name FROM team_member tm JOIN mem_member m ON m.id=tm.member_id WHERE tm.team_id=? AND tm.role='captain' AND tm.status='active' AND tm.is_deleted=0 LIMIT 1", [teamId]);
    return r ? r.name : null;
  };
  const netTeams = xcTeams.map((t, i) => {
    const approved = i < 3;
    return db.insert('xc_net_team', {
      net_id: netPublishedId, team_id: t.id, team_name: t.name, school: '中南民族大学',
      captain_name: xcCaptainOf(t.id), member_count: 3,
      account: `xcpc2026_${String(i + 1).padStart(2, '0')}`, signup_at: d(-44),
      review_status: approved ? 'approved' : 'pending', quota_slot: approved ? i + 1 : 0,
      checked_in: approved ? 1 : 0, checkin_at: approved ? d(-30) : null,
      rank_no: null,
    }, null);
  });
  const scoreRows = [
    { solved: 9, penalty: 812 }, { solved: 7, penalty: 640 }, { solved: 7, penalty: 933 },
  ];
  netTeams.slice(0, 3).forEach((tid, i) => {
    const s = scoreRows[i];
    db.insert('xc_net_score', {
      net_id: netPublishedId, net_team_id: tid, solved: s.solved, penalty: s.penalty,
      score: s.solved * 100 - s.penalty, rank_no: i + 1, source: 'import', import_batch: 'IMP-2026-01',
      review_status: i === 1 ? 'pending' : 'approved', appeal_note: i === 1 ? '第 2 队申诉 D 题重判' : null, published: 1,
    }, null);
    db.update('xc_net_team', tid, { rank_no: i + 1 }, null);
  });
  const openTeam = db.insert('xc_net_team', {
    net_id: netOpenId, team_id: xcTeams[3] ? xcTeams[3].id : null, team_name: xcTeams[3] ? xcTeams[3].name : '越界访问',
    school: '中南民族大学', captain_name: '林晓', member_count: 3, account: null,
    signup_at: d(-2), review_status: 'approved', quota_slot: 1,
  }, null);
  if (netTeams[3]) db.insert('xc_member_log', {
    net_team_id: netTeams[3], change_type: 'swap', old_member: '原队员 A', new_member: '林晓',
    reason: '原队员课程冲突，赛前申请换人', status: 'approved',
  }, null);

  /* 22.30.2 正赛资格：4 队按权重排序，覆盖候选 / 公示 / 异议 / 确认（4/27/41/44 楼） */
  const xcWeights = { net: 0.5, camp: 0.3, daily: 0.2 };
  const qualDefs = [
    { rank: 1, net: 90, camp: 88, daily: 86, status: 'confirmed', remark: '拟出线' },
    { rank: 2, net: 96, camp: 82, daily: 80, status: 'publicity', remark: '拟出线' },
    { rank: 3, net: 78, camp: 90, daily: 84, status: 'objection', remark: '候补' },
    { rank: 4, net: 70, camp: 76, daily: 72, status: 'candidate', remark: '候补' },
  ];
  const qualIds = qualDefs.map((q) => {
    const team = xcTeams[q.rank - 1] || { name: `XCPC 候选队 ${q.rank}` };
    const total = Math.round((q.net * xcWeights.net + q.camp * xcWeights.camp + q.daily * xcWeights.daily) * 10) / 10;
    return db.insert('xc_qualify', {
      season_id: xcSeasonId, team_id: team.id || null, team_name: team.name, net_score: q.net,
      camp_score: q.camp, daily_score: q.daily, weight_json: JSON.stringify(xcWeights),
      total_score: total, rank_no: q.rank, status: q.status, remark: q.remark,
      publicity_start: q.status === 'publicity' ? d(-2) : null, publicity_end: q.status === 'publicity' ? d(1) : null,
      objection_note: q.status === 'objection' ? '对暑期集训考勤统计有异议，申请复核 8 月 12 日签到记录' : null,
      notify_at: q.status === 'confirmed' ? d(-1) : null,
    }, null);
  });

  /* 22.30.3 赛站与分配：上海 / 南京，一名额已满（5/9/18/26/37 楼） */
  const siteShId = db.insert('xc_site', {
    season_id: xcSeasonId, code: 'SITE-SH', name: 'ICPC 上海站', city: '上海', host: '上海大学',
    quota: 3, difficulty: 4, cutline: 6, contest_date: d(45), fee: 500, status: 'open',
    note: '区域赛正式赛站，按学校名额推荐',
  }, null);
  const siteNjId = db.insert('xc_site', {
    season_id: xcSeasonId, code: 'SITE-NJ', name: 'ICPC 南京站', city: '南京', host: '南京大学',
    quota: 2, difficulty: 3, cutline: 5, contest_date: d(52), fee: 450, status: 'open',
    note: '区域赛正式赛站，适合首次参赛队伍',
  }, null);
  const allocA = db.insert('xc_site_alloc', {
    site_id: siteShId, qualify_id: qualIds[0], team_id: xcTeams[0] ? xcTeams[0].id : null,
    team_name: qualDefs[0] ? (xcTeams[0] ? xcTeams[0].name : '银翼战队') : '', pref_no: 1, mode: 'auto',
    status: 'confirmed', alloc_note: '第一志愿录取', confirmed_at: d(-1),
  }, null);
  const allocB = db.insert('xc_site_alloc', {
    site_id: siteNjId, qualify_id: qualIds[1], team_id: xcTeams[1] ? xcTeams[1].id : null,
    team_name: xcTeams[1] ? xcTeams[1].name : '三旬不减', pref_no: 2, mode: 'auto',
    status: 'allocated', alloc_note: '第一志愿上海站名额已满，顺延第二志愿',
  }, null);
  db.insert('xc_site_alloc', {
    site_id: siteNjId, qualify_id: qualIds[2], team_id: xcTeams[2] ? xcTeams[2].id : null,
    team_name: xcTeams[2] ? xcTeams[2].name : '越界访问', pref_no: 1, mode: 'manual',
    status: 'pref', alloc_note: '资格尚在异议复核，暂不分配',
  }, null);

  /* 22.30.4 参赛准备：回执 / 材料 / 行程 / 费用登记 / 风险（15/21/26/32/43 楼） */
  db.insert('xc_prep', {
    season_id: xcSeasonId, team_id: xcTeams[0] ? xcTeams[0].id : null, team_name: xcTeams[0] ? xcTeams[0].name : '银翼战队',
    site_id: siteShId, receipt_status: 'confirmed',
    material_json: JSON.stringify({ idCard: '已核验', studentCard: '已核验', insurance: '已购买' }),
    trip_json: JSON.stringify({ train: 'G1722 武汉→上海虹桥', depart: d(44), back: d(47) }),
    hotel_json: JSON.stringify({ name: '上海大学附近协议酒店', nights: 2, rooms: 2 }),
    visa_status: 'na', fee_amount: 1500, fee_note: '报名费 500 + 住宿 700 + 交通 300，先登记后统一结算',
    mobilize_at: d(40), risk_level: 'low', status: 'ready',
  }, null);
  db.insert('xc_prep', {
    season_id: xcSeasonId, team_id: xcTeams[1] ? xcTeams[1].id : null, team_name: xcTeams[1] ? xcTeams[1].name : '三旬不减',
    site_id: siteNjId, receipt_status: 'submitted',
    material_json: JSON.stringify({ idCard: '已核验', studentCard: '待补交', insurance: '待购买' }),
    trip_json: JSON.stringify({ train: '待定', depart: d(51) }), hotel_json: JSON.stringify({ name: '待定' }),
    visa_status: 'na', fee_amount: 900, fee_note: '仅登记报名费与住宿', mobilize_at: d(48),
    risk_level: 'mid', risk_note: '学生证与保险未齐，需赛前一周补齐', status: 'preparing',
  }, null);
  db.insert('xc_prep', {
    season_id: xcSeasonId, team_id: xcTeams[2] ? xcTeams[2].id : null, team_name: xcTeams[2] ? xcTeams[2].name : '越界访问',
    site_id: null, receipt_status: 'none', material_json: '{}', trip_json: '{}', hotel_json: '{}',
    visa_status: 'na', fee_amount: 0, risk_level: 'high',
    risk_note: '资格异议未闭环、赛站未定，无法确认行程', status: 'preparing',
  }, null);

  /* 22.30.5 赛况快照与赛后复盘（1/4/21/26/45 楼） */
  db.insert('xc_track', {
    season_id: xcSeasonId, team_id: xcTeams[0] ? xcTeams[0].id : null, team_name: xcTeams[0] ? xcTeams[0].name : '银翼战队',
    site_id: siteShId, stage: 'official', snapshot_at: `${d(0)} 12:30:00`, solved: 6, penalty: 512, rank_no: 18,
    abnormal_type: 'none', warn_level: 'info', abnormal_note: '前 2 小时 4 题，节奏正常',
  }, null);
  db.insert('xc_track', {
    season_id: xcSeasonId, team_id: xcTeams[1] ? xcTeams[1].id : null, team_name: xcTeams[1] ? xcTeams[1].name : '三旬不减',
    site_id: siteNjId, stage: 'warmup', snapshot_at: `${d(-1)} 20:10:00`, solved: 3, penalty: 388, rank_no: 40,
    abnormal_type: 'penalty', warn_level: 'warn', abnormal_note: 'C 题连续 5 次罚时，疑似题意误读',
  }, null);
  db.insert('xc_review', {
    season_id: xcSeasonId, team_id: xcTeams[0] ? xcTeams[0].id : null, team_name: xcTeams[0] ? xcTeams[0].name : '银翼战队',
    site_id: siteShId, summary: '上海站 6 题，排名 18，达到赛前目标下限',
    problems: '中档题读题慢，图论题模板不熟，最后 40 分钟无有效提交',
    lessons: '赛前按题型分工，图论与数据结构模板各准备一份可打印版本',
    next_plan: '南京站前完成 3 场 5 小时模拟，重点练中档题读题与分工', report_url: null,
  }, null);

  /* 22.30.6 成果档案：金银优胜 + 证书核验状态（11/16/22/31/45 楼） */
  const awardDefs = [
    { team: xcTeams[0] ? xcTeams[0].name : '银翼战队', level: 'gold', name: 'ICPC 上海站 金奖', cert: 'CERT-2026-SH-G01', verified: 1 },
    { team: xcTeams[1] ? xcTeams[1].name : '三旬不减', level: 'silver', name: 'ICPC 南京站 银奖', cert: 'CERT-2026-NJ-S02', verified: 1 },
    { team: xcTeams[2] ? xcTeams[2].name : '越界访问', level: 'bronze', name: 'ICPC 南京站 铜奖', cert: 'CERT-2026-NJ-B03', verified: 0 },
  ];
  awardDefs.forEach((a) => db.insert('xc_archive', {
    season_id: xcSeasonId, team_id: null, team_name: a.team, member_names: '林晓、周晨、陈一',
    site_id: a.level === 'gold' ? siteShId : siteNjId, award_level: a.level, award_name: a.name,
    cert_no: a.cert, cert_url: null, cert_verified: a.verified, archive_year: 2026, tags: '区域赛,团体',
  }, null));

  /* 22.30.7 赛事信息库：公告 / 规则 / 赛站资料 / 日历（4/19/21/38/45 楼） */
  [
    { info_type: 'notice', title: '2026-2027 赛季 XCPC 报名与选拔安排', pinned: 1, content: '第一场网络预选赛已结束，第二场报名开放至本周日；正赛资格按预选赛 50% + 集训 30% + 日常模拟 20% 加权。' },
    { info_type: 'rule', title: 'XCPC 校内选拔与赛站分配规则（2026 版）', content: '名额按学校配额与加权排名确定；志愿最多填 3 个赛站；同一天赛站不可重复选择；名额满后进入候补。' },
    { info_type: 'site', title: 'ICPC 上海站参赛指南', site_id: siteShId, content: '报到地点上海大学宝山校区，需携带身份证、学生证、保险凭证；现场提供打印与热身赛。' },
    { info_type: 'calendar', title: '第二场网络预选赛（牛客）', content: '比赛时间见赛程，账号赛前一天发放。' },
  ].forEach((i) => db.insert('xc_info', { season_id: xcSeasonId, publish_at: d(-10), status: 'published', ...i }, null));

  /* ------------------------------------------------------------------ 22.31 v1.9 主题讨论 10：性格与协作偏好（MBTI） */
  /* 模型与题库：一套 16 题演示量表，四维各 4 题；正式版可按同一结构扩到 60+ 题（3/15/33 楼） */
  const mbModelId = db.insert('mb_model', {
    code: 'MBTI-DEMO', name: 'MBTI 简化量表（演示 16 题）', version: 'v1',
    source_note: '参照公开 MBTI 四维框架自编简化题，仅用于组队参考，不作为心理诊断（23 楼）',
    dimension_json: JSON.stringify({ EI: ['外向', '内向'], SN: ['实感', '直觉'], TF: ['思考', '情感'], JP: ['判断', '知觉'] }),
    question_count: 16, est_minutes: 8, status: 'published',
    note: '演示数据；正式量表需标注来源与适用人群',
  }, null);
  const mbStems = [
    ['EI', '在陌生的竞赛讨论中，你更愿意先主动结识队友'],
    ['EI', '连续几天独自刷题后，你会明显想找人聊聊'],
    ['EI', '比赛现场你更习惯把思路说出来再动手'],
    ['EI', '等待评测结果时，你更愿意和队友一起等'],
    ['SN', '读题时你先关注样例与数据范围等具体信息'],
    ['SN', '你更相信做过题型的经验而不是临场联想'],
    ['SN', '复盘时你习惯逐行核对代码细节'],
    ['SN', '你更愿意按既定模板推进而不是边做边改'],
    ['TF', '队友提出明显更慢的做法时，你会直接指出问题'],
    ['TF', '分工争议时你优先看方案是否公平一致'],
    ['TF', '你更容易被数据与复杂度说服，而不是情绪'],
    ['TF', '复盘时你倾向先讲事实再讲感受'],
    ['JP', '赛前你会把时间切块并写清每段目标'],
    ['JP', '你更喜欢提前定好谁写哪题再开始'],
    ['JP', '训练计划被打乱时你会明显不适应'],
    ['JP', '你习惯在截止前留出固定缓冲'],
  ];
  const mbQIds = mbStems.map((s, i) => db.insert('mb_question', {
    model_id: mbModelId, seq: i + 1, dimension: s[0], stem: s[1],
    options_json: JSON.stringify([
      { key: 'A', label: '更符合', score: 1 },
      { key: 'B', label: '更不符合', score: 0 },
    ]),
    reverse: 0, status: 'active',
  }, null));

  /* 22.31.1 知情同意：5 名同学已签署，1 人选择自愿跳过（11 楼） */
  const mbSample = members.filter((m) => m.member_status === 'active').slice(1, 7);
  mbSample.forEach((m, i) => {
    db.insert('mb_consent', {
      member_id: m.id, model_id: mbModelId, agreed: i < 5 ? 1 : 0, agreed_at: i < 5 ? d(-20) : null,
      visibility: i % 2 === 0 ? 'self' : 'coach', allow_team_view: i % 2 === 0 ? 0 : 1,
      skip_reason: i < 5 ? null : '本期时间冲突，自愿跳过', valid_until: d(345),
      note: i < 5 ? '已知晓结果仅作组队参考' : null,
    }, null);
  });

  /* 22.31.2 三次已完成测评（INTJ / ENFP / ISTJ）+ 一次作答中（13/15/33 楼） */
  const mbTypes = [
    { code: 'INTJ', dim: { E: 1, I: 3, S: 1, N: 3, T: 4, F: 0, J: 3, P: 1 }, conf: 1 },
    { code: 'ENFP', dim: { E: 4, I: 0, S: 1, N: 3, T: 1, F: 3, J: 1, P: 3 }, conf: 1 },
    { code: 'ISTJ', dim: { E: 0, I: 4, S: 4, N: 0, T: 3, F: 1, J: 4, P: 0 }, conf: 0.94 },
  ];
  const mbTestIds = mbTypes.map((t, i) => {
    const m = mbSample[i];
    const tid = db.insert('mb_test', {
      member_id: m.id, model_id: mbModelId, term_code: TERM, status: 'scored', source: 'self',
      started_at: d(-18 + i), submitted_at: d(-18 + i), scored_at: d(-18 + i),
      duration_sec: 480 + i * 60, answered: 16, total: 16,
    }, null);
    return tid;
  });
  const mbResultIds = mbTypes.map((t, i) => db.insert('mb_result', {
    test_id: mbTestIds[i], member_id: mbSample[i].id, model_id: mbModelId, type_code: t.code,
    dim_json: JSON.stringify(t.dim), strength_json: JSON.stringify({ EI: 0.5, SN: 0.5, TF: 1, JP: 0.5 }),
    confidence: t.conf, summary: `${t.code}：演示解读，仅作组队与协作参考，不作为能力评价依据。`,
    source: 'self', is_current: 1, valid_until: d(345),
  }, null));
  const mbTraits = {
    INTJ: ['战略思维', '独立自主', '长期规划', '对低效不耐烦'],
    ENFP: ['热情外放', '联想丰富', '破冰能力强', '执行延续性弱'],
    ISTJ: ['稳健可靠', '流程严谨', '细节扎实', '变化适应偏慢'],
  };
  mbResultIds.forEach((rid, i) => {
    const t = mbTypes[i];
    const tr = mbTraits[t.code];
    const pid = db.insert('mb_profile', {
      member_id: mbSample[i].id, current_result_id: rid, type_code: t.code,
      traits: tr.slice(0, 3).join('、'), strengths: tr.slice(0, 3).join('、'), weaknesses: tr[3],
      growth_tips: `围绕 ${t.code} 的偏好安排分工：优先承担${tr[0]}相关任务，协作前先约定沟通节奏。`,
      tags_json: JSON.stringify(tr), version: 1, visibility: i % 2 === 0 ? 'self' : 'coach',
      updated_note: '由测评结果自动更新',
    }, null);
    db.insert('mb_profile_log', {
      profile_id: pid, member_id: mbSample[i].id, version: 1, action: 'rebuild',
      snapshot_json: JSON.stringify({ type_code: t.code, traits: tr.join('、'), version: 1 }),
      reason: `测评 #${mbTestIds[i]}`, created_by: 'system',
    }, null);
  });
  /* 作答中：1 人已答 6 题，用于演示「暂存续答」 */
  const mbDraftId = db.insert('mb_test', {
    member_id: mbSample[3].id, model_id: mbModelId, term_code: TERM, status: 'draft', source: 'coach',
    started_at: d(-2), answered: 6, total: 16, batch: '2026 秋季集训前测评',
  }, null);
  mbQIds.slice(0, 6).forEach((qid, i) => db.insert('mb_answer', {
    test_id: mbDraftId, question_id: qid, choice: i % 2 ? 'A' : 'B', score: i % 2 ? 1 : 0, answered_at: d(-2),
  }, null));

  /* 22.31.3 队伍画像与两两互补：第一支队伍 3 人已测（26/27/34 楼） */
  const mbTeam = db.get('SELECT * FROM team_team WHERE is_deleted=0 ORDER BY id LIMIT 1');
  if (mbTeam) {
    db.insert('mb_teamp', {
      team_id: mbTeam.id, term_code: TERM, member_count: 3, typed_count: 3,
      dist_json: JSON.stringify({
        types: { INTJ: 1, ENFP: 1, ISTJ: 1 },
        polar: { EI: { E: 1, I: 2 }, SN: { S: 2, N: 1 }, TF: { T: 2, F: 1 }, JP: { J: 2, P: 1 } },
      }),
      complement_score: 75,
      risk_json: JSON.stringify(['全队 67% 偏判断 J，临场调整时需刻意留出试错空间']),
      advice: '性格分布较均衡：按能力与角色分工组队，性格仅作沟通方式参考。',
      generated_at: d(-5),
    }, null);
    const mbPairs = [
      { a: 0, b: 1, score: 100, rel: 'complement', advice: '偏好差异大，适合分工互补；提前约定沟通与复盘节奏。' },
      { a: 0, b: 2, score: 50, rel: 'balanced', advice: '两维相同两维不同，协作基础稳，分歧维度明确决策方式。' },
      { a: 1, b: 2, score: 75, rel: 'complement', advice: '节奏与信息偏好互补，注意把点子落到可执行清单。' },
    ];
    mbPairs.forEach((p) => db.insert('mb_pair', {
      team_id: mbTeam.id, member_a: mbSample[p.a].id, member_b: mbSample[p.b].id,
      pair_score: p.score, relation: p.rel, advice: p.advice, term_code: TERM,
      created_at: d(-5), updated_at: d(-5),
    }, null));
    /* 22.31.4 协作反馈：组队后互评，用于验证互补建议（23/38 楼） */
    [
      { from: 0, to: 1, score: 4, tags: ['communicate', 'rhythm'], comment: '讨论节奏快，能补上我没想到的方向' },
      { from: 1, to: 0, score: 5, tags: ['support', 'handoff'], comment: '收尾和检查很稳，交接清楚' },
      { from: 0, to: 2, score: 4, tags: ['handoff'], comment: '流程清楚，按清单推进很省心' },
      { from: 2, to: 1, score: 3, tags: ['silent', 'conflict'], comment: '点子多，但需要更早确认分工' },
    ].forEach((f) => db.insert('mb_feedback', {
      team_id: mbTeam.id, from_member: mbSample[f.from].id, to_member: mbSample[f.to].id,
      score: f.score, tags_json: JSON.stringify(f.tags), comment: f.comment, term_code: TERM, status: 'open',
    }, null));
  }

  /* 22.31.5 测评通知与规则（2/5/11 楼） */
  db.insert('mb_notice', {
    model_id: mbModelId, scope: 'all', term_code: TERM,
    title: '2026 秋季学期性格测评（自愿参加）',
    content: '测评约 8 分钟，结果仅作组队与协作参考，可随时跳过；详情仅本人可见。',
    due_date: d(14), status: 'sent', sent_at: d(-16), target_count: 30, done_count: 3,
  }, null);
  db.insert('mb_notice', {
    model_id: mbModelId, scope: 'team', team_id: mbTeam ? mbTeam.id : null, term_code: TERM,
    title: '集训前请完成性格测评',
    content: '便于教练给出协作建议，不影响参赛资格。',
    due_date: d(7), status: 'pending', target_count: mbTeam ? 3 : 0,
  }, null);
  db.insert('mb_rule', {
    term_code: TERM, cooldown_days: 180, default_visibility: 'self', allow_skip: 1,
    weight_capacity: 0.8, weight_personality: 0.2, valid_months: 12,
    note: '性格只作参考：能力权重 0.8、性格权重 0.2，允许自愿跳过（11/23 楼）',
  }, null);


  /* ------------------------------------------------------------------ 22.32 v1.10 主题讨论 11：个性化训练推荐（画像 / 薄弱点 / 错题 / 题单 / 路径 / 复盘 / 测评） */
  /* 22.32.1 规则配置：阈值可调，不写死在代码里（1/15/19/23/42 楼） */
  [
    ['WEAK_ACC', '薄弱点正确率阈值', 'weak', 40, { unit: '%', min_submit: 3 }, '正确率低于 40% 且提交不少于 3 次判为薄弱点（5/6/42 楼）'],
    ['WEAK_STREAK', '连续错题触发数', 'weak', 3, { window: 5 }, '近 5 次提交连续错 3 题触发预警（26 楼）'],
    ['BATCH_SIZE', '单批推题上限', 'batch', 8, { min: 3 }, '一次生成题单最多 8 题（42 楼）'],
    ['COOLDOWN', '推荐冷却天数', 'cooldown', 7, { skip_days: 3 }, '同一题 7 天内不重复进题单（19 楼）'],
    ['DIFF_STEP', '难度梯度', 'difficulty', 1, { base: { low: 2, mid: 3, high: 4 } }, '按掌握度映射难度，允许上下浮动 1 级（20/42 楼）'],
  ].forEach(([code, name, ruleType, threshold, params, remark]) => db.insert('rec_rule', {
    code, name, rule_type: ruleType, threshold, params_json: JSON.stringify(params),
    scope: 'global', enabled: 1, remark,
  }, null));

  const recKnows = db.all("SELECT id,name FROM qb_knowledge WHERE is_deleted=0 AND level=2 ORDER BY id LIMIT 8");
  const recMembers = members.filter((m) => m.member_status === 'active').slice(0, 4);
  const recProblems = db.all(`SELECT p.id, p.code, p.title, p.difficulty, k.knowledge_id FROM qb_problem p
      LEFT JOIN qb_problem_knowledge k ON k.problem_id=p.id
      WHERE p.is_deleted=0 AND p.status='approved' GROUP BY p.id ORDER BY p.id LIMIT 20`);

  /* 22.32.2 能力画像：五维综合分 + 知识点明细，留存 v1（13/14/20/21/31/34 楼） */
  const recDims = (base) => Object.fromEntries(recKnows.map((k, i) => [k.name, {
    id: k.id, mastery: Math.max(18, Math.min(96, base + ((i * 13) % 41) - 20)),
    solved: 3 + (i % 5), submit: 6 + (i % 7),
  }]));
  const recProfiles = recMembers.map((m, i) => {
    const base = [38, 52, 66, 74][i];
    const dims = recDims(base);
    const vals = Object.values(dims).map((v) => v.mastery);
    const knowledge = Math.round((vals.reduce((a, x) => a + x, 0) / Math.max(vals.length, 1)) * 10) / 10;
    const scores = { knowledge, speed: [42, 55, 68, 80][i], stability: [50, 62, 71, 84][i], contest: [30, 48, 65, 78][i], coverage: [45, 58, 70, 86][i] };
    const overall = Math.round((knowledge * 0.35 + scores.speed * 0.2 + scores.stability * 0.2 + scores.contest * 0.15 + scores.coverage * 0.1) * 10) / 10;
    const id = db.insert('rec_profile', {
      member_id: m.id, term_code: TERM, version_no: 1, dims_json: JSON.stringify(dims), scores_json: JSON.stringify(scores),
      overall, rating: m.rating || '1500', solved_count: 26 + i * 9, weak_count: 3 - (i > 2 ? 1 : 0),
      source: 'auto', period: d(0).slice(0, 7), note: '演示画像：由训练与题库数据规则汇总',
    }, null);
    return { member: m, id, dims, scores, overall };
  });

  /* 22.32.3 薄弱点：第一人「完全不会 / 会但慢 / 易踩坑」各一条，含追踪记录（5/6/10/13/16/25/26/29/34 楼） */
  const recWeakDefs = [
    { type: 'unknown', level: 'urgent', idx: 0, mastery: 22, status: 'open', hit: 4, improve: 0, note: '正确率 21%，连续错 4 题，判为零基础' },
    { type: 'slow', level: 'consolidate', idx: 1, mastery: 48, status: 'tracking', hit: 3, improve: 6.5, note: '正确率尚可但覆盖度不足 30%，练得少' },
    { type: 'slip', level: 'watch', idx: 2, mastery: 63, status: 'open', hit: 2, improve: 0, note: '两次因边界条件与超时失分，易踩坑' },
  ];
  const recWeakIds = [];
  if (recProfiles.length && recKnows.length) {
    recWeakDefs.forEach((w) => {
      const k = recKnows[w.idx % recKnows.length];
      const m = recProfiles[0].member;
      recWeakIds.push(db.insert('rec_weak', {
        member_id: m.id, term_code: TERM, knowledge_id: k.id, knowledge_name: k.name,
        weak_type: w.type, level: w.level, mastery: w.mastery,
        evidence_json: JSON.stringify({ accuracy: w.mastery, submit: 8, threshold: 40, note: w.note }),
        rule_code: w.type === 'slow' ? 'COVER' : 'WEAK_ACC', status: w.status,
        first_found_at: d(-21), last_hit_at: d(-2), hit_count: w.hit, improve_rate: w.improve,
        manual: w.type === 'slip' ? 1 : 0, calibrator: w.type === 'slip' ? '教练组' : null,
        calibrate_note: w.type === 'slip' ? '教练补充：非知识缺口，属实现细节问题' : null,
      }, null));
    });
    /* 第二人两条，用于统计分布 */
    const m2 = recProfiles[1].member;
    [0, 3].forEach((idx, i) => {
      const k = recKnows[idx % recKnows.length];
      db.insert('rec_weak', {
        member_id: m2.id, term_code: TERM, knowledge_id: k.id, knowledge_name: k.name,
        weak_type: i === 0 ? 'unknown' : 'slip', level: i === 0 ? 'consolidate' : 'watch',
        mastery: i === 0 ? 37 : 58, evidence_json: JSON.stringify({ accuracy: i === 0 ? 37 : 58, submit: 6 }),
        rule_code: 'WEAK_ACC', status: 'tracking', first_found_at: d(-14), last_hit_at: d(-1), hit_count: 2, improve_rate: 3.2,
      }, null);
    });
  }

  /* 22.32.4 错题归因：概念不清 / 粗心 / 方法不当 / 时间不够 各有样本（1/9/15/16/33 楼） */
  const recCauses = ['concept', 'careless', 'method', 'timeout'];
  if (recProblems.length && recMembers.length) {
    recMembers.slice(0, 3).forEach((m, mi) => {
      recProblems.slice(mi, mi + 4).forEach((p, pi) => {
        db.insert('rec_wrong', {
          member_id: m.id, problem_id: p.id, knowledge_id: p.knowledge_id,
          cause: recCauses[pi % recCauses.length], source: pi === 3 ? 'contest' : 'train',
          wrong_at: d(-10 + pi), accuracy_before: 42 + pi * 6, reviewed: pi < 2 ? 1 : 0,
          review_note: pi < 2 ? '已重做并补题' : null,
        }, null);
      });
    });
  }

  /* 22.32.5 题单：一份已发布（3 题）、一份待审核（2 题），含推荐理由与反馈（1/15/19/23/26/42 楼） */
  if (recProfiles.length && recProblems.length) {
    const owner = recProfiles[0].member;
    const batchDefs = [
      { code: 'REC-2026-0001', type: 'weak', status: 'published', title: '薄弱点专项题单（第 12 周）', count: 3, base: 0 },
      { code: 'REC-2026-0002', type: 'daily', status: 'pending', title: '每日题单（12-01）', count: 2, base: 3 },
    ];
    batchDefs.forEach((b) => {
      const batchId = db.insert('rec_batch', {
        code: b.code, member_id: owner.id, term_code: TERM, batch_type: b.type, title: b.title,
        rule_json: JSON.stringify({ WEAK_ACC: 40, WEAK_STREAK: 3, BATCH_SIZE: 8, COOLDOWN: 7, DIFF_STEP: 1 }),
        item_count: b.count, status: b.status, auditor: b.status === 'published' ? '教练组' : null,
        audit_note: b.status === 'published' ? '题量与难度合适，同意发布' : null,
        audited_at: b.status === 'published' ? d(-6) : null, published_at: b.status === 'published' ? d(-6) : null,
        start_date: d(-5), end_date: d(2),
      }, null);
      for (let i = 0; i < b.count; i += 1) {
        const p = recProblems[(b.base + i) % recProblems.length];
        const kn = recKnows.find((k) => k.id === p.knowledge_id) || recKnows[0] || { name: '综合' };
        db.insert('rec_item', {
          batch_id: batchId, member_id: owner.id, problem_id: p.id, knowledge_id: p.knowledge_id,
          difficulty: String(p.difficulty), rank_no: i + 1,
          reason: `「${kn.name}」掌握度偏低，按难度梯度推荐 ${p.difficulty} 级《${p.title}》，用于补基础`,
          score: 88 - i * 7, status: b.status === 'published' ? (i === 0 ? 'done' : i === 1 ? 'adopted' : 'unseen') : 'unseen',
          feedback: b.status === 'published' && i === 0 ? 'fit' : null,
          done_at: b.status === 'published' && i === 0 ? d(-3) : null,
        }, null);
      }
    });
  }

  /* 22.32.6 学习路径：入门 → 进阶 → 冲刺三阶段，第一段已完成（4/13/19/22/23/27/42 楼） */
  if (recProfiles.length) {
    const owner = recProfiles[0].member;
    const pathId = db.insert('rec_path', {
      code: 'PATH-2026-0001', member_id: owner.id, term_code: TERM, name: '区域赛铜牌冲刺路径',
      stage_key: 'advanced', goal: '寒假前完成 120 题，薄弱知识点掌握度全部过 60',
      start_date: d(-40), end_date: d(50), status: 'running', progress: 33, mentor: '教练组',
      remark: '阶段目标由教练设定，未达标允许自动延长（19 楼）',
    }, null);
    [
      { seq: 1, name: '基础巩固', goal: '补齐数据结构与模拟题', topics: ['数组与字符串', '模拟', '排序'], target: 40, done: 40, status: 'done', ach: 100 },
      { seq: 2, name: '专题突破', goal: '动态规划与图论各 20 题', topics: ['动态规划', '图论', '最短路'], target: 40, done: 16, status: 'running', ach: 40 },
      { seq: 3, name: '赛前冲刺', goal: '整套模拟赛与复盘', topics: ['综合模拟', '赛后复盘'], target: 40, done: 0, status: 'pending', ach: 0 },
    ].forEach((st) => db.insert('rec_path_stage', {
      path_id: pathId, seq: st.seq, name: st.name, goal: st.goal, topics_json: JSON.stringify(st.topics),
      target_count: st.target, done_count: st.done, milestone_date: d(-40 + st.seq * 30),
      status: st.status, achievement: st.ach,
    }, null));

    /* 22.32.7 效果复盘：上一周期整体有提升（1/15/19/22/33 楼） */
    db.insert('rec_review', {
      member_id: owner.id, path_id: pathId, period_start: d(-30), period_end: d(-1),
      done_count: 24, correct_rate_before: 41.5, correct_rate_after: 53.2, weak_improved: 2, weak_new: 1,
      overall_before: 46.8, overall_after: 54.1, conclusion: 'improved',
      summary: '周期内完成推荐题 24 道，综合掌握度 46.8 → 54.1；动态规划薄弱点已改善，图论新增待巩固。',
    }, null);
  }

  /* 22.32.8 阶段测评：一场已结束（8 人）、一场筹备中（1/15/19/42 楼） */
  if (recMembers.length) {
    const examId = db.insert('rec_exam', {
      code: 'EXAM-2026-0001', name: '第 12 周阶段测评（动态规划 + 图论）', exam_type: 'stage',
      term_code: TERM, exam_date: d(-5), knowledge_ids: recKnows.slice(0, 4).map((k) => k.id).join(','),
      quota: 30, avg_score: 0, pass_rate: 0, status: 'finished',
      report_note: '达成度 = 通过题数 / 总题数，通过线 60 分',
    }, null);
    const scores = [86, 78, 72, 65, 58, 52, 47, 41];
    scores.forEach((sc, i) => {
      const m = recMembers[i % recMembers.length];
      db.insert('rec_exam_member', {
        exam_id: examId, member_id: m.id, score: sc, solved: Math.round((sc / 100) * 6), total: 6,
        pass: sc >= 60 ? 1 : 0, rank_no: i + 1, achievement: Math.min(100, sc),
        comment: sc >= 60 ? '达标' : '需补强',
      }, null);
    });
    db.insert('rec_exam', {
      code: 'EXAM-2026-0002', name: '第 13 周阶段测评（字符串 + 数论）', exam_type: 'stage',
      term_code: TERM, exam_date: d(7), knowledge_ids: recKnows.slice(4, 8).map((k) => k.id).join(','),
      quota: 30, status: 'planning', report_note: '待教练确认题单',
    }, null);
  }

  console.log('[seed] 完成，数据量统计：');
  ['mem_member', 'mem_apply', 'mem_cert', 'qb_knowledge', 'qb_problem', 'trn_task', 'trn_assignment', 'trn_checkin', 'trn_score',
    'camp_camp', 'camp_schedule', 'team_team', 'ct_contest', 'ct_result', 'ct_fee_record', 'asm_record',
    'pf_capability', 'pf_recommend', 'ntf_message', 'sys_audit', 'sys_user',
    'qb_wrong_book', 'qb_favorite', 'qb_search_scheme', 'qb_problem_version', 'qb_testcase', 'qb_feedback', 'qb_knowledge_prereq', 'qb_mock_paper',
    'trn_stage', 'trn_alert_rule', 'trn_alert', 'trn_review', 'trn_task_template', 'trn_personal_plan', 'trn_resource', 'trn_point_rule', 'trn_point',
    'camp_leave', 'camp_plan_version', 'camp_material', 'camp_material_record', 'camp_member_extra', 'camp_safety_report', 'camp_notice', 'camp_course_feedback',
    'ct_form_field', 'ct_reg_history', 'ct_trip', 'ct_doc', 'ct_team_score', 'sys_remind_log',
    'ms_series', 'ms_round', 'ms_account', 'ms_registration', 'ms_result', 'ms_solve', 'ms_import_batch', 'ms_makeup', 'ms_review',
    'camp_roster_lock', 'camp_roster_change', 'camp_elimination', 'camp_fee_plan', 'camp_fee_payment', 'camp_stay_apply',
    'camp_outing', 'camp_blacklist', 'camp_mentor_slot', 'camp_mentor_log', 'camp_entry_test', 'camp_team_rule', 'camp_daily_report',
    'team_eval_model', 'team_eval', 'team_profile', 'team_apply', 'team_apply_confirm', 'team_change', 'team_archive',
    'team_rank_batch', 'team_rank', 'team_qual', 'team_qual_item',
    'xc_season', 'xc_net', 'xc_net_team', 'xc_net_score', 'xc_qualify', 'xc_site', 'xc_site_alloc',
    'xc_prep', 'xc_track', 'xc_review', 'xc_archive', 'xc_info', 'xc_member_log',
    'mb_model', 'mb_question', 'mb_consent', 'mb_test', 'mb_answer', 'mb_result', 'mb_profile',
    'mb_profile_log', 'mb_teamp', 'mb_pair', 'mb_feedback', 'mb_notice', 'mb_rule',
    'rec_rule', 'rec_profile', 'rec_weak', 'rec_wrong', 'rec_batch', 'rec_item', 'rec_path', 'rec_path_stage', 'rec_review', 'rec_exam', 'rec_exam_member'].forEach((t) =>
    console.log(`   ${t.padEnd(20)} ${db.value(`SELECT COUNT(*) AS c FROM ${t}`)}`));
  console.log('\n[seed] 演示账号：admin/admin123, president/123456, coach/123456, director/123456, member/123456, observer/123456');
  console.log('[seed] 启动服务：npm start  →  http://localhost:5178');
}

main();
