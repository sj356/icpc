/** W7–W8：寒暑假集训、组队、竞赛与报名、报销台账 */
import * as api from '../api.js';
import { h, clear, card, table, badge, statusBadge, kv, modal, formModal, confirmBox, toast, pager, listView, flowBar, softRefresh } from '../ui.js';
import { teamTrainingBox } from './trngov.js';

/* ------------------------------------------------------------------ 集训 */

const camps = async () => {
  const list = await api.get('/camps', { size: 50 });
  return h('div', {},
    card('营期一览（寒假集训 / 暑假集训同一套模型，仅参数不同）', h('div', { class: 'grid g3' }, list.list.map((r) => h('div', { class: 'card', style: 'margin:0' },
    h('h3', {}, h('span', {}, r.name), h('span', { class: 'sub', text: r.campTypeLabel || '' })),
    h('div', { class: 'body' },
      kv([['起止', `${r.start_date} ~ ${r.end_date}`], ['天数', r.days], ['报名', `${r.signupCount}/${r.quota}`],
        ['待审', r.pendingCount], ['课表', r.scheduleCount + ' 节'], ['留校', r.on_campus ? '是' : '否']]),
      h('div', { class: 'bar', style: 'margin-top:8px' }, [
        statusBadge(r.status, r.statusLabel || api.dictLabel('camp_status', r.status)),
        h('button', { class: 'btn btn-sm', text: '进入营期', onclick: () => openCamp(r) }),
        api.can('camp:read') ? h('button', { class: 'btn btn-sm', text: '集训治理台', title: '考勤/请假/公告/物资/安全/资料/反馈/报表', onclick: () => { sessionStorage.setItem('campgov.camp', r.id); location.hash = '#/campgov'; } }) : null,
      ])))))),
    listView({
      title: '新建 / 管理营期',
      desc: '建营时自动派生一个训练计划（camp → plan），后续模拟赛、打卡、成绩都挂在营期上，结营自动生成结营报告与个人结论。',
      fetch: (q) => api.get('/camps', q),
      columns: [
        { label: '编号', key: 'code' }, { label: '营期', key: 'name' },
        { label: '类型', get: (r) => api.dictLabel('camp_type', r.camp_type) },
        { label: '起止', get: (r) => `${r.start_date} ~ ${r.end_date}` },
        { label: '名额', key: 'quota', align: 'right' },
        { label: '留校', get: (r) => (r.on_campus ? badge('是（需家长知情同意书）', 'warn') : badge('否', 'muted')) },
        { label: '状态', get: (r) => statusBadge(r.status, api.dictLabel('camp_status', r.status)) },
      ],
      create: { perm: 'camp:create', title: '新建营期', fields: async () => [
        { name: 'name', label: '营期名称', required: true },
        { name: 'camp_type', label: '类型', type: 'select', required: true, options: await api.dictOptions('camp_type') },
        { name: 'start_date', label: '开营', type: 'date', required: true },
        { name: 'end_date', label: '结营', type: 'date', required: true },
        { name: 'quota', label: '名额', type: 'number', value: 30 },
        { name: 'location', label: '地点' },
        { name: 'on_campus', label: '是否留校集训', type: 'checkbox', value: true, hint: '留校需家长知情同意书' },
        { name: 'teacher_member_id', label: '负责老师会员 id', type: 'number' },
        { name: 'goal', label: '训练目标', full: true }],
      body: async (v) => { const d = await api.post('/camps', v); toast(`已建营，并派生训练计划 #${d.planId}`, 'ok'); softRefresh(); return d; } },
    }));
};

async function campWorkspace(c) {
  const [signups, schedule, tests, summary] = await Promise.all([
    api.get(`/camps/${c.id}/signups`), api.get(`/camps/${c.id}/schedule`),
    api.get(`/camps/${c.id}/stage-tests`), api.get(`/camps/${c.id}/summary`).catch(() => []),
  ]);
  const box = h('div', {}, h('div', { class: 'bar' }, h('span', { class: 'spin' })));
  const nodes = [{ node: 'planning', label: '筹备' }, { node: 'signup', label: '报名' }, { node: 'running', label: '进行中' }, { node: 'finished', label: '已结营' }];
  clear(box);
  box.appendChild(h('div', {},
    card(`${c.name}（${c.start_date} ~ ${c.end_date}）`, [
      flowBar(nodes, c.status),
      kv([['类型', api.dictLabel('camp_type', c.camp_type)], ['地点', c.location], ['名额', `${c.signupCount}/${c.quota}`],
        ['留校', c.on_campus ? '是（报名需家长知情同意书）' : '否'], ['训练目标', c.goal], ['派生计划', c.plan_id ? '#' + c.plan_id : '-']])]),
    h('div', { class: 'grid g2' },
      listView({ title: '报名与审批', pageSize: 10,
        desc: '报名即做冲突检测（与其他营期/赛事时间重叠会预警）；名额满或留校缺同意书不予通过，老师可特批。',
        fetch: async () => ({ list: await api.get(`/camps/${c.id}/signups`), total: (await api.get(`/camps/${c.id}/signups`)).length, page: 1, size: 50 }),
        columns: [
          { label: '会员', get: (r) => `${r.name}（${r.code}）` }, { label: '年级', key: 'grade' }, { label: '部门', key: 'dept' },
          { label: '意向', key: 'apply_reason', nowrap: false },
          { label: '同意书', get: (r) => (r.parent_consent_ref ? badge('已附', 'ok') : badge('缺失', 'danger')) },
          { label: '冲突', get: (r) => (r.conflict_warning ? badge('有预警', 'warn') : badge('无', 'muted')) },
          { label: '状态', get: (r) => statusBadge(r.status, { pending: '待审', approved: '已通过', rejected: '已驳回' }[r.status] || r.status) },
        ],
        rowActions: [
          { label: '通过', perm: 'camp:approve', show: (r) => r.status === 'pending', run: (row, reload) => formModal({ title: '审批报名：' + row.name, fields: [
            { name: 'pass', label: '结论', type: 'select', required: true, options: [{ value: '1', label: '通过' }, { value: '0', label: '驳回' }] },
            { name: 'waive_consent', label: '缺同意书仍特批', type: 'checkbox', hint: '留校集训原则上必须有家长知情同意书' },
            { name: 'opinion', label: '意见', full: true }],
          onSubmit: async (v) => { const d = await api.post(`/camps/signups/${row.id}/approve`, { status: v.pass === '1' ? 'approved' : 'rejected', waive_consent: !!v.waive_consent, opinion: v.opinion }); toast(`已${v.pass === '1' ? '通过' : '驳回'}（${d.quotaUsed}/${d.quota}）`, 'ok'); reload(); } }) },
        ] }),
      listView({ title: '课表（排课与冲突）', pageSize: 20,
        desc: '支持单日排课与「按模板批量生成」，同一教室/讲师时间重叠会即时预警并标记。',
        fetch: async () => { const r = await api.get(`/camps/${c.id}/schedule`); return { list: r, total: r.length, page: 1, size: 500 }; },
        columns: [
          { label: '天', key: 'day_no', align: 'right' }, { label: '日期', key: 'camp_date' },
          { label: '时间', get: (r) => `${r.start_time}-${r.end_time}` },
          { label: '内容', get: (r) => h('div', {}, h('b', { text: r.topic }), h('div', { class: 'muted', text: `${api.dictLabel('task_type', r.course_type)} · ${r.room || '未定教室'}` })) },
          { label: '讲师', get: (r) => (r.teacher ? r.teacher.name : '-') },
          { label: '冲突', get: (r) => (r.conflict ? badge('冲突', 'danger') : badge('正常', 'ok')) },
        ],
        toolbar: [
          () => (api.can('camp:schedule') ? h('button', { class: 'btn', text: '+ 排一课', onclick: () => formModal({ title: '排课', fields: [
            { name: 'date', label: '日期', type: 'date', required: true },
            { name: 'start_time', label: '开始', required: true, placeholder: '09:00' },
            { name: 'end_time', label: '结束', required: true, placeholder: '11:30' },
            { name: 'course_type', label: '类型', type: 'select', options: api.dictOptions('task_type') },
            { name: 'topic', label: '主题', required: true },
            { name: 'room', label: '教室' }, { name: 'teacher_member_id', label: '讲师会员 id', type: 'number' }],
          onSubmit: async (v) => { const d = await api.post(`/camps/${c.id}/schedule`, v); toast(d.conflicts.length ? `已保存但有冲突：${d.conflicts.map((x) => x.msg).join(';')}` : '排课成功', d.conflicts.length ? '' : 'ok'); reloadWorkspace(); } }) }) : null),
          () => (api.can('camp:schedule') ? h('button', { class: 'btn primary', text: '按模板批量排课', onclick: () => formModal({ title: `批量排课：${c.name}`, fields: [
            { name: 'skip_weekend', label: '跳过周末', type: 'checkbox', value: true },
            { name: 'room', label: '默认教室', placeholder: '东九 305' },
            { name: 'teacher_member_id', label: '默认讲师 id', type: 'number' },
            { name: 'template', label: '每日模板（JSON）', type: 'json', full: true, value: [
              { start_time: '09:00', end_time: '11:30', course_type: 'lecture', topic: '专题讲解' },
              { start_time: '14:00', end_time: '17:00', course_type: 'train', topic: '自主训练/题单' },
              { start_time: '19:00', end_time: '21:00', course_type: 'mock', topic: '模拟赛' }] }],
          onSubmit: async (v) => { v.template = Array.isArray(v.template) ? v.template : undefined; const d = await api.post(`/camps/${c.id}/schedule/batch`, v); toast(`生成 ${d.created} 节课，冲突 ${d.conflicts.length} 处`, d.conflicts.length ? '' : 'ok'); reloadWorkspace(); } }) }) : null),
        ] }),
      card('阶段测评', [
        table([{ label: '名称', key: 'name' }, { label: '日期', key: 'test_date' }, { label: '关联任务', key: 'task_id' },
          { label: '均分', key: 'avg_score' }, { label: '通过率', get: (r) => (r.pass_rate === null ? '-' : r.pass_rate + '%') }], tests),
        api.can('camp:update') ? h('button', { class: 'btn', style: 'margin-top:8px', text: '+ 登记阶段测评', onclick: () => formModal({ title: '阶段测评统计', fields: [
          { name: 'name', label: '名称', required: true, value: `${c.name} 阶段测评` },
          { name: 'task_id', label: '统计口径：任务 id', type: 'number', required: true, hint: '取该模拟赛任务的得分算均分/通过率' },
          { name: 'test_date', label: '日期', type: 'date' },
          { name: 'pass_line', label: '合格线', type: 'number', value: 60 }],
        onSubmit: async (v) => { const d = await api.post(`/camps/${c.id}/stage-test`, v); toast(`已统计：均分 ${d.avgScore}，通过率 ${d.passRate}%`, 'ok'); reloadWorkspace(); } }) }) : null]),
      card('结营与成效', [
        kv([['参训人数', summary.length], ['优秀', summary.filter((s) => s.conclusion === '优秀').length],
          ['平均出勤', summary.length ? (summary.reduce((a, s) => a + Number(s.attendance_rate || 0), 0) / summary.length).toFixed(1) + '%' : '-'],
          ['平均完成率', summary.length ? (summary.reduce((a, s) => a + Number(s.task_done_rate || 0), 0) / summary.length).toFixed(1) + '%' : '-']]),
        table([{ label: '名次', key: 'rank_in_camp', align: 'right' }, { label: '会员', get: (r) => `${r.name}（${r.code}）` }, { label: '部门', key: 'dept' },
          { label: '出勤%', key: 'attendance_rate', align: 'right' }, { label: '任务完成%', key: 'task_done_rate', align: 'right' },
          { label: '测评', key: 'test_score', align: 'right' },
          { label: '结论', get: (r) => badge(r.conclusion, r.conclusion === '优秀' ? 'ok' : r.conclusion === '需改进' ? 'danger' : '') },
          { label: '证书', get: (r) => (r.certificate_issued ? badge('已发', 'ok') : '-') }], summary),
        api.can('camp:close') ? h('button', { class: 'btn primary', style: 'margin-top:8px', text: '执行结营（生成报告 + 个人结论 + 综测线索）',
          onclick: () => confirmBox(`确定对「${c.name}」执行结营？将生成结营报告、个人结论，并为结论「优秀」者自动生成综测奖惩线索（仍需审核）。`, async () => {
            const d = await api.post(`/camps/${c.id}/closing`, {});
            modal({ title: '结营报告', wide: true, body: h('div', {}, kv(Object.entries(d.report).map(([k, v]) => [k, typeof v === 'object' ? JSON.stringify(v) : String(v)])),
              card('个人结论', table([{ label: '名次', key: 'rank' }, { label: '会员', key: 'name' }, { label: '出勤%', key: 'attendanceRate' },
                { label: '完成率%', key: 'taskDoneRate' }, { label: '测评', key: 'testScore' }, { label: '结论', get: (r) => badge(r.conclusion) }], d.details))) });
          }) }) : null,
        h('div', { class: 'note', style: 'margin-top:10px', text: '结营后：状态置为已结营、派生计划归档；集训优秀自动生成综测奖惩线索，需老师在「考核与综测」页审核后才计入综测。' })]),
      h('div', {}, card('报名（会员视角）', [
        api.can('camp:signup') ? h('button', { class: 'btn primary', text: '我要报名本营期', onclick: () => formModal({ title: `报名：${c.name}`, fields: [
          { name: 'member_id', label: '报名会员 id', type: 'number', value: api.store.me.memberId, hint: '留默认即本人' },
          { name: 'apply_reason', label: '报名理由', full: true, placeholder: '希望系统提升图论与 DP 优化' },
          { name: 'leave_declare', label: '请假说明', full: true },
          { name: 'parent_consent_ref', label: '家长知情同意书', full: true, hint: '留校集训必填，可填附件编号' },
          { name: 'internship_info', label: '实习/课程冲突说明', full: true }],
        onSubmit: async (v) => { const d = await api.post(`/camps/${c.id}/signup`, v); toast(d.conflicts.length ? `已提交，冲突提醒：${d.conflicts.join(';')}` : '已提交，等待审批', d.conflicts.length ? '' : 'ok'); reloadWorkspace(); } }) }) : null,
        h('div', { class: 'note', style: 'margin-top:8px', text: '报名即校验：是否与其它营期/已报名赛事时间重叠、名额是否已满、是否缺必需材料。' })])))));
  async function reloadWorkspace() { if (window.__campReload) await window.__campReload(); }
  return box;
}

async function openCamp(c) {
  const holder = h('div', {}, h('div', { class: 'bar' }, h('span', { class: 'spin' }), ' 加载营期工作台…'));
  modal({ title: `营期工作台 · ${c.name}`, wide: true, body: holder });
  window.__campReload = async () => { clear(holder); holder.appendChild(await campWorkspace(c)); };
  await window.__campReload();
}

/* ------------------------------------------------------------------ 组队 */

const teams = async () => {
  const list = (await api.get('/teams', { size: 60 })).list;
  return h('div', {},
    card('组队看板（正式队 / 备用队 / 个人参赛）', h('div', { class: 'grid g3' },
      list.map((t) => {
        const act = (t.members || []).filter((m) => m.status === 'active');
        return h('div', { class: 'card', style: 'margin:0' },
          h('h3', {}, h('span', {}, t.name, ' ', badge(t.status === 'confirmed' ? '已确定' : '组队中', t.status === 'confirmed' ? 'ok' : 'warn')),
            h('span', { class: 'sub', text: `互补度 ${t.match_score}` })),
          h('div', { class: 'body' },
            h('div', { class: 'flow' }, [1, 2, 3].map((s) => {
              const m = act.find((x) => Number(x.seat) === s);
              return h('div', { class: 'node' + (m ? ' done' : ''), title: m ? m.name : '空位', text: m ? `${m.name}${(m.capability || []).length ? '·' + (m.capability || []).slice(0, 2).join('/') : ''}` : `席位 ${s} 空` });
            })),
            h('div', { class: 'bar', style: 'margin-top:8px' },
              h('button', { class: 'btn btn-sm', text: '进入队伍', onclick: () => openTeam(t) })),
            h('div', { class: 'muted', style: 'margin-top:6px;font-size:12px', text: `${act.map((m) => m.name).join(' / ') || '尚未组队'}` })));
      }))),
    listView({
      title: '队伍列表',
      desc: 'XCPC 队伍 3 个席位；一人同一届次只能在一支正式队，观察会员入队需确认。',
      search: true,
      fetch: (q) => api.get('/teams', q),
    columns: [
      { label: '编号', key: 'code' }, { label: '队名', key: 'name' },
      { label: '类型', get: (r) => badge(r.team_type === 'formal' ? '正式队' : r.team_type === 'backup' ? '备用队' : '个人', r.team_type === 'formal' ? 'ok' : '') },
      { label: '届次', key: 'term_code' },
      { label: '队员', get: (r) => (r.members || []).filter((m) => m.status === 'active').map((m) => m.name).join(' / ') },
      { label: '人数', get: (r) => `${r.memberCount}/3`, align: 'right' },
      { label: '互补度', key: 'match_score', align: 'right' },
      { label: '状态', get: (r) => statusBadge(r.status, r.status === 'confirmed' ? '已确定' : r.status === 'forming' ? '组队中' : r.status) },
    ],
    rowActions: [{ label: '进入', run: (row) => teamWorkspace(row) }, { label: '合练看板', run: (row) => teamTrainingBox(row) }],
    create: { perm: 'team:create', title: '新建队伍', fields: async () => [
      { name: 'name', label: '队名', required: true },
      { name: 'team_type', label: '类型', type: 'select', options: [{ value: 'formal', label: '正式队' }, { value: 'backup', label: '备用队' }] },
      { name: 'captain_member_id', label: '队长会员 id', type: 'number', required: true },
      { name: 'contest_type', label: '目标赛事类型', type: 'select', options: await api.dictOptions('contest_type') },
      { name: 'term_code', label: '届次' }, { name: 'remark', label: '备注', full: true }],
    body: (v) => api.post('/teams', v) },
  }));
};

async function teamWorkspace(t, focusRecommend) {
  const detail = await api.get(`/teams/${t.id}`);
  const rec = await api.get(`/teams/${t.id}/recommend`).catch(() => []);
  const box = h('div');
  box.appendChild(card(`${detail.name} · ${detail.term_code}`, [
    kv([['类型', detail.team_type], ['状态', detail.status], ['互补度', detail.match_score], ['队长', (detail.members.find((m) => m.role === 'captain') || {}).name], ['备注', detail.remark]]),
    h('div', { class: 'note', style: 'margin-top:10px', text: '互补度 = 知识点覆盖 40 + 题量规模 30 + rating 均衡 20 + 经验 10（可解释，答辩可直接讲公式）。' }),
    table([{ label: '席位', key: 'seat', align: 'right' }, { label: '姓名', key: 'name' }, { label: '编号', key: 'code' },
      { label: '年级', key: 'grade' }, { label: 'rating', key: 'rating' },
      { label: '强项', get: (r) => (r.capability || []).slice(0, 3).map((c) => badge(c, 'info')).reduce((a, b) => [a, ' ', b], []) },
      { label: '角色', get: (r) => badge(r.role === 'captain' ? '队长' : '队员', r.role === 'captain' ? 'warn' : '') },
      { label: '状态', get: (r) => statusBadge(r.status, { active: '在队', pending: '待确认', left: '已离队' }[r.status] || r.status) },
      { label: '操作', get: (r) => h('div', { class: 'bar' },
        r.status === 'pending' && api.can('team:update') ? h('button', { class: 'btn btn-sm', text: '确认', onclick: async () => { await api.post(`/teams/members/${r.id}/confirm`, { pass: true }); reload(); } }) : null,
        r.status === 'active' && api.can('team:update') ? h('button', { class: 'btn btn-sm', text: '设为队长', onclick: async () => { await api.post(`/teams/${t.id}/captain`, { member_id: r.member_id }); reload(); } }) : null,
        r.status === 'active' && api.can('team:update') ? h('button', { class: 'btn btn-sm danger', text: '离队', onclick: () => confirmBox(`${r.name} 离队？（保留历史记录）`, async () => { await api.del(`/teams/${t.id}/members/${r.member_id}`); reload(); }) }) : null) },
      ], detail.members)]));
  box.appendChild(card('互补推荐（按队伍缺口给理由）', [
    h('div', { class: 'bar', style: 'margin-bottom:8px' },
      api.can('team:update') ? h('button', { class: 'btn', text: '重新计算推荐', onclick: async () => { await api.get('/teams/recommend', { team_id: t.id }); reload(); } }) : null,
      api.can('team:update') ? h('button', { class: 'btn', text: '+ 直接加人', onclick: () => formModal({ title: '加入队员', fields: [
        { name: 'member_id', label: '会员 id', type: 'number', required: true },
        { name: 'need_approve', label: '需确认', type: 'checkbox' }],
      onSubmit: async (v) => { const d = await api.post(`/teams/${t.id}/members`, v); toast(`已入队，席位 ${d.seat}（${d.status}）`, 'ok'); reload(); } }) }) : null),
    table([{ label: '候选', get: (r) => `${(r.candidate || {}).name || '#' + r.candidate_member_id}（${(r.candidate || {}).code || ''}）` },
      { label: '年级', get: (r) => (r.candidate || {}).grade },
      { label: 'rating', get: (r) => (r.candidate || {}).rating },
      { label: '通过题量', get: (r) => (r.candidate || {}).solved, align: 'right' },
      { label: '互补分', get: (r) => badge(r.score, r.score > 70 ? 'ok' : r.score > 50 ? '' : 'warn'), align: 'right' },
      { label: '推荐理由', get: (r) => h('div', {}, (r.reasons || []).map((x) => h('div', { class: 'muted', text: '· ' + x }))), nowrap: false },
      { label: '操作', get: (r) => (api.can('team:update') ? h('button', { class: 'btn btn-sm primary', text: '采纳', onclick: async () => { await api.post(`/teams/recommendations/${r.id}/adopt`, {}); toast('已采纳入队', 'ok'); reload(); } }) : '-') }],
      rec)]));
  async function reload() { if (window.__teamReload) await window.__teamReload(); }
  return box;
}

async function openTeam(t) {
  const holder = h('div', {}, h('div', { class: 'bar' }, h('span', { class: 'spin' }), ' 加载队伍…'));
  modal({ title: `队伍工作台 · ${t.name}`, wide: true, body: holder });
  window.__teamReload = async () => { clear(holder); holder.appendChild(await teamWorkspace(t)); };
  await window.__teamReload();
}

/* ------------------------------------------------------------------ 赛事 */

const contests = async () => {
  const [list, calendar] = await Promise.all([api.get('/contests', { size: 50 }), api.get('/contests/calendar')]);
  return h('div', {},
    card('赛程日历（含报名倒计时）', table([
      { label: '赛事', get: (r) => h('div', {}, h('b', { text: r.name }), h('div', { class: 'muted', text: `${r.location || ''}` })) },
      { label: '类型', get: (r) => badge(r.typeLabel || api.dictLabel('contest_type', r.contest_type), 'info') },
      { label: '报名截止', key: 'registration_deadline' }, { label: '比赛日', key: 'start_date' },
      { label: '倒计时', get: (r) => (r.daysLeft === null ? '-' : badge(r.urgent ? `仅剩 ${r.daysLeft} 天` : `${r.daysLeft} 天`, r.urgent ? 'danger' : '')) },
      { label: '名额', get: (r) => `${r.team_quota} 队` },
      { label: '操作', get: (r) => h('button', { class: 'btn btn-sm', text: '进入', onclick: () => location.hash = '#/contests?open=' + r.id }) },
    ], calendar)),
    listView({
      title: '赛事台账',
      desc: '覆盖 XCPC 系列与非 XCPC 比赛报名；记录报名费、票据、成绩归档，成绩归档自动生成获奖奖惩线索。',
      params: {},
      filters: [{ key: 'contest_type', label: '全部类型', options: await api.dictOptions('contest_type') }],
      fetch: (q) => api.get('/contests', q),
      columns: [
        { label: '编号', key: 'code' },
        { label: '赛事', get: (r) => h('div', {}, h('b', { text: r.name }), h('div', { class: 'muted', text: r.organizer || '' })) },
        { label: '类型', get: (r) => badge(api.dictLabel('contest_type', r.contest_type), 'info') },
        { label: '起止', get: (r) => `${r.start_date} ~ ${r.end_date || ''}` },
        { label: '报名截止', key: 'registration_deadline' },
        { label: '报名/额度', get: (r) => `${r.registrationCount}/${r.team_quota}` },
        { label: '队伍费', get: (r) => `¥${r.fee_per_team}` },
        { label: '成绩', get: (r) => (r.resultCount ? badge(r.resultCount + ' 条', 'ok') : badge('未归档', 'muted')) },
        { label: '状态', get: (r) => statusBadge(r.status, { announce: '已发布', ongoing: '进行中', finished: '已结束', archived: '已归档' }[r.status] || r.status) },
      ],
      onRow: true,
      detail: (row) => contestDetail(row),
      rowActions: [
        { label: '报名审批', perm: 'ct:approve', run: (row) => regBox(row) },
        { label: '归档成绩', perm: 'ct:result', run: (row, reload) => resultBox(row, reload) },
      ],
      create: { perm: 'ct:create', title: '发布赛事', fields: async () => [
        { name: 'name', label: '赛事名称', required: true },
        { name: 'contest_type', label: '类型', type: 'select', required: true, options: await api.dictOptions('contest_type') },
        { name: 'organizer', label: '主办方' }, { name: 'location', label: '地点' },
        { name: 'start_date', label: '开始', type: 'date', required: true }, { name: 'end_date', label: '结束', type: 'date' },
        { name: 'registration_deadline', label: '报名截止', type: 'date', required: true },
        { name: 'team_quota', label: '队伍名额', type: 'number', value: 10 },
        { name: 'fee_per_team', label: '每队报名费', type: 'number', value: 0 },
        { name: 'is_paid_school', label: '学校已统一缴费', type: 'checkbox' },
        { name: 'need_voucher', label: '需要凭证', type: 'checkbox', value: true },
        { name: 'notice', label: '通知正文', type: 'textarea', full: true, hint: '发布后自动群发给会员' }],
      body: (v) => api.post('/contests', v) },
      toolbar: [() => h('button', { class: 'btn', text: '赛后经验库', onclick: expBox })],
    }));
};

async function contestDetail(row) {
  const d = await api.get(`/contests/${row.id}`);
  const box = h('div', {}, h('div', { class: 'bar' }, h('span', { class: 'spin' })));
  Promise.resolve().then(() => {
    clear(box);
    box.appendChild(card(`${d.name}`, kv([['编号', d.code], ['类型', api.dictLabel('contest_type', d.contest_type)],
      ['主办方', d.organizer], ['地点', d.location], ['起止', `${d.start_date} ~ ${d.end_date || ''}`],
      ['报名截止', d.registration_deadline], ['名额', `${d.team_quota} 队`], ['费用', `¥${d.fee_per_team}/队${d.is_paid_school ? '（学校已缴）' : ''}`],
      ['状态', d.status]])));
    if (d.notice) box.appendChild(card('通知', h('div', { style: 'white-space:pre-wrap', text: typeof d.notice === 'string' ? d.notice : JSON.stringify(d.notice) })));
    box.appendChild(card('报名记录', table([
      { label: 'ID', key: 'id', align: 'right' }, { label: '队伍', key: 'team_name' }, { label: '个人', key: 'member_name' },
      { label: '费用', get: (r) => `¥${r.fee_amount}` }, { label: '缴费', get: (r) => (r.fee_paid ? badge('已缴', 'ok') : badge('未缴', 'danger')) },
      { label: '票据', key: 'voucher_no' }, { label: '状态', get: (r) => statusBadge(r.apply_status, { pending: '待审', approved: '已通过', rejected: '已驳回' }[r.apply_status] || r.apply_status) },
      { label: '操作', get: (r) => (r.apply_status === 'pending' && api.can('ct:approve') ? h('button', { class: 'btn btn-sm', text: '审批', onclick: async () => { await api.post(`/contests/registrations/${r.id}/approve`, { pass: true }); softRefresh(); } }) : '-') }],
      d.registrations || [])));
    box.appendChild(card('成绩', table([
      { label: '名次', key: 'rank_no', align: 'right' }, { label: '队伍', key: 'team_name' }, { label: '解题数', key: 'solved_count', align: 'right' },
      { label: '罚时', key: 'penalty', align: 'right' }, { label: '奖项', get: (r) => badge(api.dictLabel('medal', r.medal), r.medal === 'gold' ? 'ok' : '') },
      { label: '备注', key: 'note' }], d.results || [])));
    if (d.result_summary && d.result_summary.brief) box.appendChild(card('赛后简报（进经验库）', kv([
      ['复盘结论', d.result_summary.brief.summary], ['失误', (d.result_summary.brief.mistakes || []).join('；')],
      ['亮点', (d.result_summary.brief.highlights || []).join('；')], ['可复用', (d.result_summary.brief.reusable || []).join('；')],
      ['素材', (d.result_summary.brief.materials || []).join('；')]])));
  });
  return box;
}

function resultBox(row, reload) {
  formModal({ title: `成绩归档：${row.name}`, wide: true, fields: [
    { name: 'rows', label: '成绩（JSON，team_id 或 member_id + 名次/解题/奖项）', type: 'json', required: true, full: true,
      value: [{ team_id: 1, rank_no: 1, solved_count: 7, penalty: 120, medal: 'gold', reward: true }] },
    { name: 'note', label: '备注', full: true, hint: '归档后自动为获奖队生成奖惩线索并通知' }],
  onSubmit: async (v) => { const d = await api.post(`/contests/${row.id}/results`, { rows: v.rows, note: v.note });
    toast(`归档 ${d.saved} 条，生成奖惩线索 ${d.awards.length} 条`, 'ok'); reload(); } });
}

async function regBox(contest) {
  const q = contest ? { contest_id: contest.id, size: 100 } : { size: 100 };
  const d = await api.get('/contests/registrations', q);
  modal({ title: `报名审批${contest ? '：' + contest.name : '（全部）'}`, wide: true, body: h('div', {},
    h('div', { class: 'note', style: 'margin-bottom:10px', text: '校验项：报名阶段与截止、名额是否已满、队伍人数是否满足赛制、重复报名、（未成年/留校）材料是否齐备；审批通过即锁定名额并通知队长。' }),
    table([
      { label: 'ID', key: 'id', align: 'right' },
      { label: '赛事', key: contest ? 'teamName' : 'contestName' },
      { label: '队伍', get: (r) => r.teamName || ('#' + r.team_id) },
      { label: '队员', get: (r) => (Array.isArray(r.snapshot) ? r.snapshot.map((s) => s.name).join(' / ') : '-') },
      { label: '费用', get: (r) => `¥${r.fee_amount}` },
      { label: '缴费', get: (r) => (r.fee_paid ? badge('已缴', 'ok') : badge('未缴', 'warn')) },
      { label: '状态', get: (r) => statusBadge(r.apply_status, { pending: '待审', approved: '已通过', rejected: '已驳回' }[r.apply_status] || r.apply_status) },
      { label: '操作', get: (r) => (r.apply_status === 'pending' && api.can('ct:approve') ? h('div', { class: 'bar' },
        h('button', { class: 'btn btn-sm primary', text: '通过', onclick: async () => { await api.post(`/contests/registrations/${r.id}/approve`, { pass: true }); toast('已通过', 'ok'); regBox(contest); document.querySelector('.modal-mask').remove(); } }),
        h('button', { class: 'btn btn-sm danger', text: '驳回', onclick: () => formModal({ title: '驳回报名 #' + r.id, fields: [{ name: 'reason', label: '原因', required: true, full: true }] , onSubmit: async (v) => { await api.post(`/contests/registrations/${r.id}/approve`, { pass: false, reason: v.reason }); toast('已驳回', 'ok'); document.querySelector('.modal-mask').remove(); regBox(contest); } }) })) : '-')
      }],
      d.list)) });
}

async function expBox() {
  const rows = await api.get('/contests/experience');
  modal({ title: '赛后经验库（新会员可查阅）', wide: true, body: rows.length ? h('div', {}, rows.map((r) =>
    card(`${r.name} · ${r.start_date}`, kv([['复盘', (r.brief || {}).summary], ['失误', ((r.brief || {}).mistakes || []).join('；')],
      ['亮点', ((r.brief || {}).highlights || []).join('；')], ['可复用模板', ((r.brief || {}).reusable || []).join('；')]])))) : h('div', { class: 'empty', text: '暂无归档成绩' }) });
}

/* ------------------------------------------------------------------ 报销 */

const fees = async () => h('div', {},
  listView({
    title: '参赛报销台账',
    desc: '登记 → 部长初审 → 会长/指导老师审批 → 打款登记（填财务凭证号）。必须关联参赛记录，住宿/交通类需附票据，不与财务系统对接。',
    fetch: (q) => api.get('/fees', q),
    columns: [
      { label: 'ID', key: 'id', align: 'right' }, { label: '赛事', key: 'contestName' }, { label: '会员', key: 'memberName' },
      { label: '费用项', key: 'item' }, { label: '金额', get: (r) => `¥${r.amount}`, align: 'right' },
      { label: '标准', get: (r) => (r.standard ? badge('按标准', 'info') : '-') },
      { label: '发票', key: 'invoice_no' }, { label: '票据', get: (r) => (r.attachment_ref ? badge('已附', 'ok') : badge('缺失', 'danger')) },
      { label: '状态', get: (r) => statusBadge(r.status, { pending: '待初审', first_passed: '待终审', approved: '已审批', paid: '已打款', rejected: '已驳回' }[r.status] || r.status) },
      { label: '审核人', key: 'reviewer' }, { label: '凭证号', key: 'finance_voucher' },
    ],
    rowActions: [
      { label: '初审', perm: 'ct:fee:review', show: (r) => r.status === 'pending', run: async (row, reload) => { await api.post(`/fees/${row.id}/review`, { action: 'director_pass' }); toast('已通过初审', 'ok'); reload(); } },
      { label: '终审', perm: 'ct:fee:review', show: (r) => r.status === 'first_passed', run: (row, reload) => formModal({ title: '报销终审 #' + row.id, fields: [
        { name: 'action', label: '结论', type: 'select', required: true, options: [{ value: 'approve', label: '同意' }, { value: 'reject', label: '驳回' }] },
        { name: 'reason', label: '意见', full: true }], onSubmit: async (v) => { await api.post(`/fees/${row.id}/review`, v); toast('已处理', 'ok'); reload(); } }) },
      { label: '打款', perm: 'ct:fee:review', show: (r) => r.status === 'approved', run: (row, reload) => formModal({ title: '登记打款', fields: [
        { name: 'action', label: '动作', type: 'select', required: true, options: [{ value: 'pay', label: '已打款' }] },
        { name: 'finance_voucher', label: '财务凭证号', required: true, full: true, hint: '转账截图/流水号' }],
      onSubmit: async (v) => { await api.post(`/fees/${row.id}/review`, v); toast('已登记打款', 'ok'); reload(); } }) },
    ],
    create: { perm: 'ct:fee:create', title: '登记报销', fields: async () => {
      const regs = (await api.get('/contests/registrations', { size: 100 })).list;
      return [
        { name: 'item', label: '费用项', required: true, placeholder: '报名费/交通费/住宿费' },
        { name: 'amount', label: '金额', type: 'number', required: true },
        { name: 'registration_id', label: '关联参赛报名', type: 'select', required: true, options: regs.map((r) => ({ value: r.id, label: `#${r.id} ${r.contestName || ''} / ${r.teamName || ''}` })) },
        { name: 'invoice_no', label: '发票号' },
        { name: 'attachment_ref', label: '票据附件', full: true, placeholder: 'sys_attachment: 发票.jpg' },
        { name: 'standard', label: '按标准', type: 'checkbox', hint: '勾选后按学校差旅标准校验' },
        { name: 'remark', label: '说明', full: true }]; },
    body: (v) => api.post('/fees', v) },
    toolbar: [() => (api.can('ct:fee:export') ? h('button', { class: 'btn', text: '导出报销明细', onclick: () => api.download('/fees/export', {}) }) : null),
      () => h('button', { class: 'btn', text: '费用标准', onclick: async () => {
        const s = await api.get('/fees/standards');
        modal({ title: '校内差旅/参赛费用标准（示例）', body: table(Object.keys(s[0] || {}).map((k) => ({ label: k, key: k })), s) }); } })],
  }));

export default { camps, teams, contests, fees };
