/** W0/W10：工作台、消息中心、操作日志、账号与角色、接口地图 */
import * as api from '../api.js';
import { h, clear, card, table, badge, statusBadge, kv, formModal, toast, pager, listView, softRefresh } from '../ui.js';

const dash = async () => {
  const d = await api.get('/reports/dashboard');
  const todo = [
    ['异动待审批', d.approval.changes, '#/changes'],
    ['招新待处理', d.applies.pending, '#/applies'],
    ['集训报名待审', d.approval.signups, '#/camps'],
    ['赛事报名待审', d.approval.registrations, '#/contests'],
    ['报销待审', d.approval.fees, '#/fees'],
    ['申诉待处理', d.approval.appeals, '#/changes'],
    ['奖惩待审', d.approval.rp, '#/assessment'],
    ['题目待审', d.approval.problems, '#/problems'],
  ];
  return h('div', {},
    h('div', { class: 'grid g4', style: 'margin-bottom:14px' },
      statCard('在册会员', d.members.total, `在会 ${d.members.active} · 观察 ${d.members.probation}`),
      statCard('题库（已审/总）', `${d.problems.approved}/${d.problems.total}`, '覆盖度见题库页'),
      statCard('考核均分', d.assessment.avg === null ? '-' : d.assessment.avg, `${d.term} · ${d.assessment.total} 人`),
      statCard('未读消息', d.unread, d.unread ? '点击查看消息中心' : '全部已读', d.unread ? 'warn' : '')),

    h('div', { class: 'grid g2' },
      card('待办审批', table([
        { label: '事项', key: 'k' }, { label: '数量', key: 'n', align: 'right' },
        { label: '', get: (r) => (r.n ? h('a', { href: r.link, text: '去处理' }) : badge('无', 'muted')) },
      ], todo.map(([k, n, link]) => ({ k, n, link }))), { sub: '按角色自动收敛数据范围' }),
      card('训练任务到期', table([
        { label: '任务', key: 'title' },
        { label: '截止', key: 'deadline', nowrap: true },
        { label: '完成', get: (r) => `${r.done}/${r.total}` },
        { label: '完成率', get: (r) => badge(r.rate + '%', r.rate >= 80 ? 'ok' : r.rate >= 50 ? 'warn' : 'danger') },
      ], d.tasksDue), { sub: '仅列出进行中的任务' })),

    h('div', { class: 'grid g2' },
      card('近期赛事', table([
        { label: '名称', key: 'name' },
        { label: '类型', get: (r) => badge(api.dictLabel('contest_type', r.contest_type), 'info') },
        { label: '报名截止', key: 'registration_deadline' },
        { label: '比赛日', key: 'start_date' },
      ], d.contests)),
      card('集训营期', table([
        { label: '营期', key: 'name' },
        { label: '类型', get: (r) => badge(api.dictLabel('camp_type', r.camp_type), 'info') },
        { label: '状态', get: (r) => statusBadge(r.status, api.dictLabel('camp_status', r.status)) },
        { label: '起止', get: (r) => `${r.start_date} ~ ${r.end_date}` },
      ], d.camps))),

    card('最近操作（审计）', table([
      { label: '时间', key: 'created_at', nowrap: true },
      { label: '操作人', get: (r) => `${r.username}` },
      { label: '动作', key: 'action', nowrap: false },
      { label: '对象', get: (r) => `${r.resource}${r.resource_id ? ' #' + r.resource_id : ''}` },
      { label: '说明', key: 'summary', nowrap: false },
    ], d.recentAudit), { actions: h('a', { href: '#/audit', text: '查看全部' }) }));
};

const statCard = (k, v, t, tone) => h('div', { class: 'stat' + (tone ? ' ' + tone : '') },
  h('div', { class: 'k', text: k }), h('div', { class: 'v', text: String(v) }), t ? h('div', { class: 't', text: t }) : null);

/* ------------------------------------------------------------------ 消息 */

const notifications = async () => {
  const box = h('div');
  const load = async (page = 1, onlyUnread = false) => {
    const d = await api.get('/notifications/my', { page, size: 20, unread: onlyUnread ? 1 : undefined });
    clear(box);
    box.appendChild(card(`消息中心（未读 ${d.unread}）`, [
      h('div', { class: 'bar', style: 'margin-bottom:10px' },
        h('button', { class: 'btn', text: '全部标记已读', onclick: async () => { await api.post('/notifications/read-all', {}); toast('已全部标记已读', 'ok'); load(1, onlyUnread); } }),
        h('button', { class: 'btn', text: onlyUnread ? '显示全部' : '仅看未读', onclick: () => load(1, !onlyUnread) }),
        h('button', { class: 'btn', text: '发送通知（有权限时）', onclick: sendBox })),
      table([
        { label: '类型', get: (r) => badge(api.dictLabel('msg_type', r.msg_type), 'info') },
        { label: '标题', get: (r) => h('div', {}, r.is_read ? '' : badge('未读', 'danger'), ' ', h('b', { text: r.title }), h('div', { class: 'muted', text: r.content })) },
        { label: '来源', get: (r) => r.sender || r.created_by },
        { label: '时间', key: 'created_at', nowrap: true },
        { label: '操作', get: (r) => (r.is_read ? badge('已读', 'muted') : h('button', { class: 'btn btn-sm', text: '标记已读', onclick: async () => { await api.post(`/notifications/${r.id}/read`, {}); load(page, onlyUnread); } })) },
      ], d.list),
      pager(d, (p) => load(p, onlyUnread)),
    ]));
    return box;
  };
  await load();
  return box;
};

async function sendBox() {
  const depts = await api.get('/depts');
  formModal({
    title: '定向推送通知',
    fields: [
      { name: 'title', label: '标题', required: true, full: true },
      { name: 'content', label: '正文', type: 'textarea', required: true, full: true },
      { name: 'msg_type', label: '类型', type: 'select', options: await api.dictOptions('msg_type') },
      { name: 'channel', label: '渠道', type: 'select', options: [{ value: 'site', label: '站内信' }, { value: 'qq_group', label: 'QQ群（仅登记）' }, { value: 'email', label: '邮件（仅登记）' }] },
      { name: 'dept_id', label: '按部门定向', type: 'select', options: [{ value: '', label: '不限' }].concat(depts.map((d) => ({ value: d.id, label: d.name }))) },
      { name: 'role', label: '按角色定向', type: 'select', options: [{ value: '', label: '不限' }].concat((await api.get('/auth/roles')).map((r) => ({ value: r.role, label: r.roleLabel }))) },
      { name: 'member_ids', label: '指定会员 id', placeholder: '逗号分隔，如 1,2,3', full: true, hint: '三项都为空且无 ids 时默认发给全体在会会员' },
    ],
    onSubmit: async (v) => {
      if (v.member_ids) v.member_ids = String(v.member_ids).split(',').map((x) => Number(x)).filter(Boolean);
      const r = await api.post('/notifications/send', v);
      toast(`已送达 ${r.touched !== undefined ? r.touched : r.created} 人`, 'ok');
      softRefresh();
    },
  });
}

/* ------------------------------------------------------------------ 审计 */

const audit = async (query) => listView({
  title: '操作日志（审计留痕）',
  desc: '所有写操作都会记录前后值快照，可按操作人/动作/对象检索并导出，用于「谁在什么时候改了什么」的追溯。',
  search: true, searchPlaceholder: '搜操作人 / 说明 / 路径',
  filters: [
    { key: 'action', label: '全部动作', options: [{ value: 'CREATE', label: '新增' }, { value: 'UPDATE', label: '修改' }, { value: 'DELETE', label: '删除' }, { value: 'APPROVE', label: '审批' }, { value: 'LOGIN', label: '登录' }] },
  ],
  fetch: (q) => api.get('/audit/logs', q),
  columns: [
    { label: '时间', key: 'created_at', nowrap: true },
    { label: '操作人', get: (r) => `${r.real_name || r.username}（${r.role_code || '-'}）` },
    { label: '动作', get: (r) => badge(r.action, /DELETE|REVOKE|EXPEL/.test(r.action) ? 'danger' : /APPROVE|PUBLISH|ADMIT/.test(r.action) ? 'ok' : '') },
    { label: '对象', get: (r) => `${r.resource}${r.resource_id ? ' #' + r.resource_id : ''}` },
    { label: 'IP', key: 'ip' },
    { label: '说明', key: 'summary', nowrap: false },
  ],
  onRow: true,
  detail: (row) => h('div', {},
    kv([['时间', row.created_at], ['操作人', `${row.username} / ${row.role_code || '-'}`], ['动作', row.action], ['对象', `${row.resource}#${row.resource_id || '-'}`], ['请求', `${row.method} ${row.path}`]]),
    h('div', { class: 'grid g2', style: 'margin-top:12px' },
      card('变更前', h('pre', { class: 'mono', text: pretty(row.before_data) })),
      card('变更后', h('pre', { class: 'mono', text: pretty(row.after_data) })))),
  toolbar: () => h('button', { class: 'btn', text: '导出 CSV', onclick: () => api.download('/audit/export', {}) }),
});
const pretty = (s) => { try { return JSON.stringify(typeof s === 'string' ? JSON.parse(s) : s, null, 1); } catch { return String(s || '（无）'); } };

/* ------------------------------------------------------------ 账号与角色 */

const users = async () => {
  const roles = await api.get('/auth/roles');
  const roleOpts = roles.map((r) => ({ value: r.role, label: r.roleLabel }));
  return listView({
    title: '账号与角色',
    desc: '角色决定权限矩阵与数据范围（全部 / 本部门 / 仅本人）；录取新会员时会自动建档账号。',
    search: true, searchPlaceholder: '搜账号 / 姓名',
    fetch: (q) => api.get('/users', q),
    columns: [
      { label: 'ID', key: 'id', align: 'right' },
      { label: '账号', key: 'username' },
      { label: '姓名', key: 'real_name' },
      { label: '角色', get: (r) => badge((roles.find((x) => x.role === r.role_code) || {}).roleLabel || r.role_code, 'info') },
      { label: '绑定会员', key: 'member_id' },
      { label: '状态', get: (r) => statusBadge(r.status, r.status === 'active' ? '正常' : '停用') },
      { label: '最近登录', key: 'last_login_at' },
    ],
    rowActions: [
      { label: '改角色', perm: 'user:manage', run: (row, reload) => formModal({ title: `调整角色：${row.username}`, fields: [
        { name: 'role_code', label: '角色', type: 'select', options: roleOpts, value: row.role_code, required: true, full: true },
      ], onSubmit: async (v) => { await api.patch(`/users/${row.id}/role`, v); toast('已更新', 'ok'); reload(); } }) },
      { label: '停用/启用', perm: 'user:manage', tone: 'danger', confirm: (row) => `确定要${row.status === 'active' ? '停用' : '启用'}账号 ${row.username} 吗？`,
        run: async (row, reload) => { await api.patch(`/users/${row.id}/status`, { status: row.status === 'active' ? 'disabled' : 'active' }); toast('已更新', 'ok'); reload(); } },
      { label: '重置密码', perm: 'user:manage', run: (row, reload) => formModal({ title: `重置密码：${row.username}`, fields: [
        { name: 'password', label: '新密码', required: true, full: true, hint: '至少 6 位' }], onSubmit: async (v) => { await api.post(`/users/${row.id}/reset-password`, v); toast('已重置', 'ok'); reload(); } }) },
    ],
    create: { perm: 'user:manage', title: '新建账号', fields: [
      { name: 'username', label: '账号', required: true }, { name: 'password', label: '初始密码', required: true },
      { name: 'real_name', label: '姓名', required: true }, { name: 'role_code', label: '角色', type: 'select', options: roleOpts, required: true },
      { name: 'member_id', label: '绑定会员 id', type: 'number', hint: '留空表示非会员账号（如外部评委）' }],
    body: (v) => api.post('/users', v) },
  });
};

/* ---------------------------------------------------------------- 接口地图 */

const apiView = async () => {
  const routes = await api.get('/meta/routes');
  const groups = {};
  routes.forEach((r) => { const seg = (r.path.split('/')[2] || 'misc'); (groups[seg] = groups[seg] || []).push(r); });
  return h('div', {},
    card(`接口地图 · 共 ${routes.length} 个（按模块分组）`,
      h('div', { class: 'grid g2' }, Object.entries(groups).map(([g, list]) =>
        card('/api/' + g, table([{ label: '方法', key: 'method', width: '66px' }, { label: '路径', key: 'path', nowrap: false }], list), { sub: `${list.length} 个` }))),
      { sub: '与 WBS 各条目的功能一一对应，可直接用于答辩演示' }));
};

export default { dashboard: dash, notifications, audit, users, api: apiView };
