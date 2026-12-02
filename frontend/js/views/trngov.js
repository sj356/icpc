/**
 * W5+ 训练治理台 + 我的训练成长
 * 对应学习通主题讨论 3「训练管理子系统」49 条回复整理出的 12 项功能：
 *   教练/会长视角 #/trngov ：阶段、预警、补卡审批、复盘、个人规划、梯队、资源库、积分权重
 *   会员视角     #/mygrowth：我的预警、我的周规划、我的复盘、我的积分、补卡申请
 */
import * as api from '../api.js';
import { h, clear, card, table, badge, statusBadge, kv, modal, formModal, confirmBox, toast, listView, statCards, barList, tabs, softRefresh } from '../ui.js';

const pct = (v) => (v === null || v === undefined ? '-' : v + '%');
const tone = (v, a = 80, b = 60) => (v >= a ? 'ok' : v >= b ? 'warn' : 'danger');
const today = () => new Date().toISOString().slice(0, 10);
const tierSel = async () => (await api.dictOptions('member_tier')).map((d) => ({ value: d.code, label: d.label }));

/* ==================================================== 教练视角：训练治理台 */

/* ---------------------------------------------------- 功能① 训练阶段管理 */

function lagardBox(stage) {
  const rows = (stage.stat && stage.stat.lagards) || [];
  const head = kv([['任务数', stage.stat.taskCount], ['下发人次', stage.stat.assignTotal], ['完成人次', stage.stat.assignDone], ['完成率', pct(stage.stat.doneRate)], ['逾期人次', stage.stat.overdue]]);
  const body = rows.length
    ? card('未完成 / 滞后（按落后程度排序）', table([
      { label: '会员', get: (r) => `${r.name}（${r.code}）` },
      { label: '完成', get: (r) => `${r.done}/${r.total}`, align: 'right' },
      { label: '完成率', get: (r) => badge(pct(r.rate), tone(r.rate, 90, 70)), align: 'right' },
      { label: '其中逾期', get: (r) => (r.overdue ? badge(r.overdue + ' 项', 'danger') : '-'), align: 'right' },
      { label: '操作', get: (r) => h('button', { class: 'btn btn-sm', text: '查看该会员任务', onclick: () => { location.hash = '#/mygrowth?member=' + r.id; } }) },
    ], rows))
    : card('全部按期完成', [h('div', { class: 'muted', text: '该阶段暂无滞后会员。' })]);
  modal({ title: `阶段滞后名单：${stage.name}`, wide: true, body: h('div', {}, head, body) });
}

async function stageSummary(stage) {
  const s = await api.post(`/training/stages/${stage.id}/summary`, {});
  const cards = statCards([
    { k: '任务数', v: s.taskCount }, { k: '参与人数', v: s.memberCount },
    { k: '完成率', v: pct(s.doneRate), t: s.conclusion, tone: tone(s.doneRate) },
    { k: '逾期人次', v: s.overdue, tone: s.overdue ? 'danger' : 'ok' },
    { k: '复盘数', v: s.reviewCount }, { k: '滞后人数', v: s.lagardCount, tone: s.lagardCount ? 'warn' : 'ok' }]);
  const info = kv([['所属计划', s.plan], ['起止', s.period], ['计划题次', s.plannedItems], ['生成时间', s.generatedAt]]);
  const concl = card('结论', [h('div', { style: 'font-size:14px;line-height:1.9', text: s.conclusion })]);
  const lags = (s.lagards && s.lagards.length)
    ? card('阶段滞后名单（前 8 人）', barList(s.lagards.slice(0, 8).map((r) => ({ label: `${r.name} ${r.done}/${r.total}`, value: r.rate })), { suffix: '%' }))
    : null;
  const bar = h('div', { class: 'bar', style: 'margin-top:12px' },
    h('button', { class: 'btn primary', text: '归档该阶段', onclick: () => confirmBox('归档后阶段进入历史，任务仍可查看。确认归档？', async () => { await api.patch(`/training/stages/${stage.id}`, { status: 'archived' }); toast('已归档', 'ok'); softRefresh(); }) }),
    h('button', { class: 'btn', text: '导出阶段报表 CSV', onclick: () => api.download('/reports/export', { code: 'training_stage' }) }));
  modal({ title: `阶段小结：${s.name}`, wide: true, body: h('div', {}, cards, info, concl, lags, bar) });
}


const stageTab = async () => listView({
  title: '训练阶段（计划内分层）',
  desc: '把一个学期计划切成基础/强化/冲刺等阶段，每段有起止日期、目标与考核要求；阶段可一键出小结并归档。',
  params: {},
  filters: [{ key: 'status', label: '全部状态', options: await api.dictOptions('stage_status') }],
  fetch: (q) => api.get('/training/stages', q),
  columns: [
    { label: '阶段', get: (r) => h('div', {}, h('b', { text: r.name }), h('div', { class: 'muted', text: `${r.code} · ${r.plan ? r.plan.name : '未归属计划'}` })) },
    { label: '类型', get: (r) => badge(r.stageTypeLabel, 'info') },
    { label: '起止', get: (r) => h('div', {}, h('div', { text: `${r.start_date || '-'} ~ ${r.end_date || '进行中'}` }), r.isEnded && r.status === 'active' ? badge('到期未归档', 'warn') : null) },
    { label: '目标/要求', get: (r) => h('div', {}, h('div', { text: r.goal || '-' }), h('div', { class: 'muted', text: r.require_note || '' })) },
    { label: '任务', get: (r) => r.stat.taskCount, align: 'right' },
    { label: '人数', key: 'memberCount', align: 'right' },
    { label: '完成率', get: (r) => badge(pct(r.stat.doneRate), tone(r.stat.doneRate)), align: 'right' },
    { label: '逾期', get: (r) => (r.stat.overdue ? badge(r.stat.overdue, 'danger') : '-'), align: 'right' },
    { label: '复盘', get: (r) => r.reviewCount, align: 'right' },
    { label: '状态', get: (r) => statusBadge(r.status, r.statusLabel) },
  ],
  rowActions: [
    { label: '小结', perm: 'trn:assign', run: (row) => stageSummary(row) },
    { label: '滞后名单', run: (row) => lagardBox(row) },
    { label: '看任务', run: (row) => { location.hash = '#/training?stage_id=' + row.id; } },
    { label: '归档', perm: 'trn:update', show: (row) => row.status !== 'archived', run: (row, reload) => confirmBox(`归档阶段「${row.name}」？`, async () => { await api.patch(`/training/stages/${row.id}`, { status: 'archived' }); toast('已归档', 'ok'); reload(); }) },
    { label: '停用', perm: 'trn:update', show: (row) => row.status === 'active', run: (row, reload) => api.patch(`/training/stages/${row.id}`, { status: 'paused' }).then(() => { toast('已暂停', 'ok'); reload(); }) },
  ],
  create: { perm: 'trn:create', title: '新建训练阶段', wide: true, fields: async () => [
    { name: 'plan_id', label: '所属计划', type: 'select', required: true, options: (await api.get('/training/plans', { size: 50 })).list.map((p) => ({ value: p.id, label: p.name })) },
    { name: 'name', label: '阶段名称', required: true },
    { name: 'stage_type', label: '阶段类型', type: 'select', options: await api.dictOptions('stage_type') },
    { name: 'start_date', label: '起始日期', type: 'date' }, { name: 'end_date', label: '结束日期', type: 'date' },
    { name: 'target_count', label: '阶段目标题量', type: 'number' },
    { name: 'goal', label: '阶段目标说明', full: true },
    { name: 'require_note', label: '考核要求', full: true, hint: '如：任务完成率≥85%，错题掌握率≥60%' }],
  body: (v) => api.post('/training/stages', v) },
});

/* ---------------------------------------------------- 功能② 落后预警 */

async function runScan(dryRun, reload) {
  const r = await api.post('/training/alerts/scan', dryRun ? { dryRun: true } : {});
  const msg = `${dryRun ? '试算' : '扫描'}：命中 ${r.rules} 条规则 / ${r.hits} 人次，新增预警 ${r.created} 条，推送 ${r.notified} 人`;
  if (dryRun) { toast(msg, 'info'); return; }
  modal({ title: '预警扫描结果', body: h('div', {}, kv([['启用规则', r.rules], ['命中人次', r.hits], ['新增预警', r.created], ['已推送', r.notified]]),
    barList(Object.entries(r.byType || {}).map(([k, v]) => ({ label: api.dictLabel('alert_type', k), value: v }))),
    h('div', { class: 'note', text: msg })) });
  reload && reload();
}

const alertTab = async () => h('div', {},
  listView({
    title: '预警规则（阈值/对象/范围可配）',
    desc: '临期、逾期、连续缺练、阶段滞后四类规则；可分别设置提醒会员、提醒教练，扫描后写站内信并留台账。',
    fetch: (q) => api.get('/training/alerts/rules', q),
    columns: [
      { label: '规则', key: 'name' },
      { label: '类型', get: (r) => badge(r.ruleTypeLabel, 'info') },
      { label: '阈值', get: (r) => `${r.threshold}${r.rule_type === 'stage_lag' ? ' % 完成率' : ' 天'}`, align: 'right' },
      { label: '范围', get: (r) => `${r.deptName || '全部门'} / ${r.tierLabel || '全部梯队'}` },
      { label: '提醒对象', get: (r) => h('div', {}, r.to_member ? badge('会员', 'info') : null, ' ', r.to_coach ? badge('教练', 'info') : null) },
      { label: '累计命中', key: 'hitCount', align: 'right' },
      { label: '上次扫描', get: (r) => r.last_run_at || '-' },
      { label: '状态', get: (r) => (r.enabled ? badge('启用', 'ok') : badge('停用', 'muted')) },
    ],
    rowActions: [
      { label: '试算', perm: 'trn:assign', run: (row, reload) => runScan(true, reload) },
      { label: '启停', perm: 'trn:update', run: (row, reload) => api.patch(`/training/alerts/rules/${row.id}`, { enabled: !row.enabled }).then(() => { toast(row.enabled ? '已停用' : '已启用', 'ok'); reload(); }) },
      { label: '删除', perm: 'trn:update', confirm: '删除规则会同时把未处理预警置为忽略，确认？', run: (row, reload) => api.del(`/training/alerts/rules/${row.id}`).then(() => { toast('已删除', 'ok'); reload(); }) },
    ],
    create: { perm: 'trn:update', title: '新建预警规则', fields: async () => [
      { name: 'name', label: '规则名', required: true, value: '逾期 2 天提醒' },
      { name: 'rule_type', label: '规则类型', type: 'select', required: true, options: await api.dictOptions('alert_type') },
      { name: 'threshold', label: '阈值', type: 'number', required: true, value: 2, hint: '天；阶段滞后填完成率百分比' },
      { name: 'tier', label: '限定梯队', type: 'select', options: await tierSel() },
      { name: 'to_member', label: '提醒会员本人', type: 'checkbox', value: true },
      { name: 'to_coach', label: '提醒教练/会长', type: 'checkbox', value: true },
      { name: 'remark', label: '备注', full: true }],
    body: (v) => api.post('/training/alerts/rules', { ...v, to_member: v.to_member ? 1 : 0, to_coach: v.to_coach ? 1 : 0 }) },
    toolbar: [() => (api.can('trn:assign') ? h('button', { class: 'btn primary', text: '立即扫描并推送', onclick: () => runScan(false, () => softRefresh()) }) : null),
      () => (api.can('trn:assign') ? h('button', { class: 'btn', text: '先试算不写库', onclick: () => runScan(true) }) : null)],
  }),
  listView({
    title: '预警台账与处理',
    desc: '扫描产生的预警在此跟进：已督促（会同步给会员）或忽略，全部留痕可追溯。',
    params: { status: 'open' },
    filters: [{ key: 'status', label: '全部状态', options: await api.dictOptions('alert_status') },
      { key: 'alertType', label: '全部类型', options: await api.dictOptions('alert_type') }],
    fetch: (q) => api.get('/training/alerts', q),
    columns: [
      { label: '级别', get: (r) => statusBadge(r.level, { danger: '严重', warn: '警告', info: '提示' }[r.level] || r.level) },
      { label: '会员', get: (r) => `${r.member_name}（${r.member_code}）` },
      { label: '梯队', get: (r) => badge(r.tierLabel, 'muted') },
      { label: '类型', get: (r) => badge(r.alertTypeLabel, 'info') },
      { label: '内容', key: 'content', nowrap: false },
      { label: '规则', get: (r) => r.rule_name || '-' },
      { label: '时间', get: (r) => (r.created_at || '').slice(0, 16) },
      { label: '状态', get: (r) => statusBadge(r.status, r.statusLabel) },
      { label: '处理', get: (r) => (r.status === 'handled' ? `${r.handled_by || '-'} ${r.handle_note || ''}` : '-') },
    ],
    rowActions: [
      { label: '已督促', perm: 'trn:assign', show: (row) => row.status === 'open', run: (row, reload) => formModal({ title: '处理预警', fields: [{ name: 'note', label: '跟进说明（会同步给会员）', full: true, value: '已单独提醒，本周内补齐' }, { name: 'notify', label: '同时给会员发提醒', type: 'checkbox', value: true }], onSubmit: async (v) => { await api.post(`/training/alerts/${row.id}/handle`, { accept: true, note: v.note, notify: v.notify ? 1 : 0 }); toast('已记录处理', 'ok'); reload(); } }) },
      { label: '忽略', perm: 'trn:assign', show: (row) => row.status === 'open', run: (row, reload) => api.post(`/training/alerts/${row.id}/handle`, { accept: false }).then(() => { toast('已忽略', 'ok'); reload(); }) },
    ],
  }),
  await (async () => {
    const s = await api.get('/training/alerts/summary');
    return card('逾期汇总表（教练端）', [
      statCards([{ k: '未处理', v: s.counts.open, tone: s.counts.open ? 'warn' : 'ok' }, { k: '严重', v: s.counts.danger, tone: s.counts.danger ? 'danger' : 'ok' }, { k: '近 7 天新增', v: s.counts.weekNew }, { k: '已督促', v: s.counts.handled, tone: 'ok' }]),
      h('div', { class: 'grid2' },
        card('按任务（完成最差的 10 个）', table([
          { label: '任务', key: 'title' }, { label: '截止', key: 'deadline' },
          { label: '完成', get: (r) => `${r.done}/${r.total}`, align: 'right' },
          { label: '完成率', get: (r) => badge(pct(r.rate), tone(r.rate, 90, 70)), align: 'right' },
          { label: '逾期', get: (r) => (r.overdue ? badge(r.overdue + ' 人', 'danger') : '-'), align: 'right' }], s.byTask.slice(0, 10))),
        card('按人（逾期最多的 10 人）', table([
          { label: '会员', get: (r) => `${r.name}（${r.code}）` }, { label: '梯队', key: 'tierLabel' },
          { label: '逾期', get: (r) => badge(r.overdue + ' 项', 'danger'), align: 'right' },
          { label: '完成', get: (r) => `${r.done}/${r.total}`, align: 'right' },
          { label: '完成率', get: (r) => badge(pct(r.rate), tone(r.rate, 90, 70)), align: 'right' }], s.byMember.slice(0, 10)))),
      barList(s.byType.map((x) => ({ label: x.label, value: x.count }))),
      h('div', { class: 'note', text: `统计口径：任务截止日已过而完成情况未登记即为逾期；汇总表与预警台账同源（${s.generatedAt}）。` })]);
  })());

/* ---------------------------------------------------- 功能③ 补卡申请与审批 */

const makeupTab = async () => h('div', {},
  listView({
    title: '补卡 / 请假审批',
    desc: '会员对历史日期申请补卡，须写清事由；部长或教练审批通过后考勤自动改写，驳回则维持原状态，全程留痕。',
    params: { status: 'pending' },
    filters: [{ key: 'status', label: '全部状态', options: (await api.dictOptions('apply_status')).filter((d) => d.code !== 'none') }],
    fetch: (q) => api.get('/training/checkin/approvals', q),
    columns: [
      { label: '日期', key: 'checkin_date' },
      { label: '会员', get: (r) => r.member_name || ('#' + r.member_id) },
      { label: '申请补成', get: (r) => badge(api.dictLabel('checkin_status', r.want_status || 'present'), 'info') },
      { label: '当前考勤', get: (r) => statusBadge(r.status, api.dictLabel('checkin_status', r.status)) },
      { label: '事由', key: 'apply_reason', nowrap: false },
      { label: '申请时间', get: (r) => (r.apply_at || '').slice(0, 16) },
      { label: '审批', get: (r) => statusBadge(r.apply_status, r.apply_status === 'pending' ? '待审批' : r.apply_status === 'approved' ? '已批准' : '已驳回') },
      { label: '审批人/意见', get: (r) => (r.approver ? `${r.approver}：${r.approve_note || ''}` : '-') },
    ],
    rowActions: [
      { label: '通过', perm: 'trn:assign', show: (row) => row.apply_status === 'pending', run: (row, reload) => formModal({ title: `批准补卡：${row.member_name} ${row.checkin_date}`, fields: [{ name: 'status', label: '补为', type: 'select', options: api.dictOptions('checkin_status'), value: row.want_status || 'present' }, { name: 'note', label: '审批意见', full: true, value: '已核实佐证材料' }], onSubmit: async (v) => { await api.post(`/training/checkin/${row.id}/approve`, { accept: true, ...v }); toast('已通过，考勤已更新', 'ok'); reload(); } }) },
      { label: '驳回', perm: 'trn:assign', show: (row) => row.apply_status === 'pending', run: (row, reload) => formModal({ title: `驳回补卡：${row.member_name} ${row.checkin_date}`, fields: [{ name: 'note', label: '驳回理由（必填，会通知本人）', required: true, full: true, value: '未提供佐证材料，下次请提前报备' }], onSubmit: async (v) => { await api.post(`/training/checkin/${row.id}/approve`, { accept: false, ...v }); toast('已驳回', 'warn'); reload(); } }) },
    ],
    toolbar: [() => h('button', { class: 'btn', text: '会员端补卡入口 → 我的训练成长', onclick: () => { location.hash = '#/mygrowth'; } })],
  }),
  await (async () => {
    const s = await api.get('/training/checkin/stats');
    return h('div', {},
      card('训练时长与内容统计', [
        statCards([{ k: '打卡人次', v: s.totals.days }, { k: '参与人数', v: s.totals.people }, { k: '总时长', v: s.totals.hours + ' h' }, { k: '完成题数', v: s.totals.solved }]),
        table([
          { label: '会员', get: (r) => r.member_name }, { label: '有效天数', key: 'days', align: 'right' },
          { label: '时长(h)', get: (r) => r.hours, align: 'right' }, { label: '日均(min)', key: 'avgMinPerDay', align: 'right' },
          { label: '完成题数', key: 'solved', align: 'right' },
          { label: '出勤/迟到/请假', get: (r) => `${r.present}/${r.late}/${r.leave_cnt}` },
          { label: '补卡通过', get: (r) => (r.makeup ? badge(r.makeup + ' 次', 'warn') : '-'), align: 'right' }], s.byMember.slice(0, 20)),
        h('div', { class: 'note', text: '时长/题数来自打卡时填写的结构化内容（讨论区 21/49 楼：只打卡不写内容，统计没意义）。' })]),
      barList(s.byDate.slice(-21).map((r) => ({ label: r.day.slice(5), value: r.people })), { suffix: ' 人' }));
  })());

/* ---------------------------------------------------- 功能④ 训练复盘 */

const reviewTab = async () => h('div', {},
  listView({
    title: '训练复盘与教练点评',
    desc: '会员按任务/阶段/模拟赛提交复盘（完成情况、失误原因、改进措施、关联知识点与题目），教练点评后本人不可再改。',
    params: {},
    filters: [{ key: 'kind', label: '全部类型', options: await api.dictOptions('review_kind') },
      { key: 'status', label: '全部状态', options: await api.dictOptions('review_status') }],
    fetch: (q) => api.get('/training/reviews', q),
    columns: [
      { label: '标题', get: (r) => h('div', {}, h('b', { text: r.title }), h('div', { class: 'muted', text: `${r.memberName || ''} · ${(r.created_at || '').slice(0, 10)}` })) },
      { label: '类型', get: (r) => badge(r.kindLabel, 'info') },
      { label: '关联', get: (r) => h('div', {}, r.taskTitle ? h('div', { class: 'muted', text: '任务：' + r.taskTitle }) : null, r.stageName ? h('div', { class: 'muted', text: '阶段：' + r.stageName }) : null) },
      { label: '知识点', get: (r) => (r.knowledgeNames || []).map((n) => badge(n, 'muted')) },
      { label: '时长', get: (r) => (r.hours ? r.hours + ' h' : '-'), align: 'right' },
      { label: '状态', get: (r) => statusBadge(r.status, r.statusLabel) },
      { label: '教练点评', get: (r) => (r.coach_note ? h('div', {}, h('div', { text: r.coach_note }), h('div', { class: 'muted', text: (r.coachName || '') + ' ' + (r.reviewed_at || '').slice(0, 10) })) : badge('待点评', 'warn')) },
    ],
    rowActions: [
      { label: '全文', run: (row) => reviewBox(row) },
      { label: '点评', perm: 'trn:assign', show: (row) => row.status !== 'reviewed', run: (row, reload) => formModal({ title: '点评复盘：' + row.title, fields: [{ name: 'coach_note', label: '点评意见', required: true, full: true, placeholder: '指出关键问题并给出下一步练法' }], onSubmit: async (v) => { await api.post(`/training/reviews/${row.id}/review`, v); toast('已点评并通知本人', 'ok'); reload(); } }) },
    ],
    toolbar: [() => (api.can('trn:do') ? h('button', { class: 'btn primary', text: '我来写一篇复盘', onclick: () => reviewForm(null, () => softRefresh()) }) : null)],
  }),
  await (async () => {
    const s = await api.get('/training/reviews/stats');
    return card('复盘统计', [
      statCards([{ k: '复盘总数', v: s.total }, { k: '待点评', v: s.pending, tone: s.pending ? 'warn' : 'ok' }, { k: '已点评', v: s.reviewed, tone: 'ok' }, { k: '参与人数', v: `${s.writerCount}/${s.memberCount}` }, { k: '人均时长', v: s.avgHours + ' h' }]),
      h('div', { class: 'grid2' },
        card('常见失误 TOP', s.topReasons.length ? barList(s.topReasons.map((r) => ({ label: r.label, value: r.count })), { suffix: ' 次' }) : [h('div', { class: 'muted', text: '暂无标注' })]),
        card('暴露的薄弱知识点', s.topKnowledge.length ? barList(s.topKnowledge.map((r) => ({ label: r.name, value: r.count })), { suffix: ' 次' }) : [h('div', { class: 'muted', text: '暂无关联知识点' })])),
      s.noReviewMembers && s.noReviewMembers.length ? h('div', { class: 'note', text: '一篇复盘都没写的会员：' + s.noReviewMembers.map((m) => m.name).join('、') }) : null]);
  })());

async function reviewBox(row) {
  modal({ title: row.title, wide: true, body: h('div', {},
    kv([['会员', row.memberName], ['类型', row.kindLabel], ['关联任务', row.taskTitle || '-'], ['关联阶段', row.stageName || '-'], ['训练时长', (row.hours || 0) + ' 小时'], ['提交时间', row.created_at]]),
    card('完成情况与收获', [h('div', { style: 'white-space:pre-wrap;line-height:1.9', text: row.content || '-' })]),
    row.mistakes ? card('失误原因', [barList(parseList(row.mistakes).map((x) => ({ label: x, value: 1 })))]) : null,
    row.improvements ? card('改进措施', [h('ul', {}, parseList(row.improvements).map((x) => h('li', { text: x })))]) : null,
    (row.knowledgeNames && row.knowledgeNames.length) ? card('关联知识点', row.knowledgeNames.map((n) => badge(n, 'info'))) : null,
    row.coach_note ? card('教练点评', [h('div', { style: 'line-height:1.9', text: row.coach_note }), h('div', { class: 'muted', text: `${row.coachName || ''} · ${row.reviewed_at || ''}` })]) : badge('教练尚未点评', 'warn'),
    h('div', { class: 'bar', style: 'margin-top:10px' },
      (row.problemIds && row.problemIds.length && api.can('trn:do')) ? h('button', { class: 'btn', text: '把关联题目加入我的错题本', onclick: async () => { const r = await api.post(`/training/reviews/${row.id}/to-wrongbook`, {}); toast(`已加入 ${r.added} 题`, 'ok'); } }) : null)) });
}
const parseList = (v) => { try { const p = JSON.parse(v); return Array.isArray(p) ? p : String(v).split(/[;；,，\n]/).filter(Boolean); } catch (_) { return String(v || '').split(/[;；,，\n]/).filter(Boolean); } };

function reviewForm(row, reload) {
  formModal({ title: row ? '修改复盘' : '提交训练复盘', wide: true, fields: async () => {
    const tasks = (await api.get('/training/my/tasks', { size: 50 }).catch(() => ({ list: [] }))).list || [];
    const stages = (await api.get('/training/stages', { size: 20 }).catch(() => ({ list: [] }))).list || [];
    const kn = await knOptions();   // 知识树展平成缩进选项（原来这里是一行死代码，永远给空数组，导致复盘根本选不了知识点）
    return [
      { name: 'title', label: '标题', required: true, value: row ? row.title : '' },
      { name: 'kind', label: '复盘类型', type: 'select', options: api.dictOptions('review_kind'), value: row ? row.kind : 'task' },
      { name: 'task_id', label: '关联任务', type: 'select', options: tasks.map((t) => ({ value: t.task_id, label: t.title })) },
      { name: 'stage_id', label: '关联阶段', type: 'select', options: stages.map((s) => ({ value: s.id, label: s.name })) },
      { name: 'hours', label: '投入时长(小时)', type: 'number', step: '0.5', value: row ? row.hours : '' },
      { name: 'content', label: '完成情况与收获', type: 'textarea', required: true, full: true, value: row ? row.content : '' },
      { name: 'mistakes', label: '失误原因', type: 'textarea', full: true, value: row ? row.mistakes : '', placeholder: '每行一条，或分号分隔' },
      { name: 'improvements', label: '改进措施', type: 'textarea', full: true, value: row ? row.improvements : '' },
      { name: 'knowledge_ids', label: '关联知识点（按知识树选）', type: 'multiselect', options: kn, value: row ? JSON.parse(row.knowledge_ids || '[]') : [], full: true, hint: '缩进即层级；复盘看板的「高频薄弱知识点」就统计这个字段' },
      { name: 'problem_ids', label: '关联题目 id', full: true, value: row ? (row.problemIds || []).join(',') : '', hint: '逗号分隔；提交后可一键进错题本' }];
  }, onSubmit: async (v) => {
    const body = { ...v, hours: Number(v.hours || 0), problem_ids: String(v.problem_ids || '').split(',').map((x) => Number(x)).filter(Boolean), knowledge_ids: (v.knowledge_ids || []).map(Number) };
    if (!body.knowledge_ids.length) delete body.knowledge_ids;
    if (!body.task_id) delete body.task_id;
    if (!body.stage_id) delete body.stage_id;
    if (!body.problem_ids.length) delete body.problem_ids;
    if (row) await api.patch(`/training/reviews/${row.id}`, body); else await api.post('/training/reviews', body);
    toast(row ? '已保存' : '复盘已提交，教练会收到待查阅提醒', 'ok'); reload();
  } });
}

/* ---------------------------------------------------- 功能⑥ 个人训练规划 */

const personalTab = async () => h('div', {},
  await (async () => {
    const b = await api.get('/training/personal/board');
    return card('本周规划看板（' + b.weekStart + ' 起）', [
      statCards([{ k: '在册会员', v: b.memberCount }, { k: '已制定', v: b.submittedCount }, { k: '提交率', v: pct(b.submitRate), tone: tone(b.submitRate) }, { k: '教练已确认', v: b.approvedCount, tone: 'ok' }, { k: '待教练确认', v: b.pendingReview, tone: b.pendingReview ? 'warn' : 'ok' }, { k: '平均达成率', v: pct(b.avgReach), tone: tone(b.avgReach) }, { k: '达成率<40%', v: b.under40, tone: b.under40 ? 'danger' : 'ok' }]),
      b.noPlan && b.noPlan.length ? h('div', { class: 'note', text: '本周还没定目标的会员：' + b.noPlan.map((x) => x.name).join('、') }) : null]);
  })(),
  listView({
    title: '会员个人训练规划',
    desc: '每人每周自填目标题量/时长/目标知识点，提交教练确认后执行；每次修改都保留旧版本，系统自动算实际达成率。',
    params: {},
    filters: [{ key: 'status', label: '全部状态', options: await api.dictOptions('personal_plan_status') }],
    fetch: (q) => api.get('/training/personal', q),
    columns: [
      { label: '会员', get: (r) => `${r.memberName}（${r.memberCode}）` },
      { label: '周次', get: (r) => h('div', {}, h('div', { text: r.week_start }), h('div', { class: 'muted', text: '第 ' + r.revision + ' 版' })) },
      { label: '目标', get: (r) => `${r.target_count} 题 / ${r.hour_count} 小时` },
      { label: '目标知识点', get: (r) => (r.knowledgeNames || []).map((n) => badge(n, 'info')) },
      { label: '目标描述', get: (r) => r.goal || '-', nowrap: false },
      { label: '实际', get: (r) => (r.achievement ? `${r.achievement.acceptedCount} AC / ${r.achievement.hours} h` : '-'), align: 'right' },
      { label: '达成率', get: (r) => (r.reachRate === null ? '-' : badge(pct(r.reachRate), tone(r.reachRate, 80, 50))), align: 'right' },
      { label: '状态', get: (r) => statusBadge(r.status, r.statusLabel) },
      { label: '教练意见', get: (r) => (r.coach_note ? `${r.coachName || ''}：${r.coach_note}` : '-') },
    ],
    rowActions: [
      { label: '确认', perm: 'trn:assign', show: (row) => row.status === 'submitted', run: (row, reload) => formModal({ title: `确认个人规划：${row.memberName} ${row.week_start}`, fields: [{ name: 'coach_note', label: '意见（选填）', full: true, value: '目标合理，周末抽查完成质量' }], onSubmit: async (v) => { await api.post(`/training/personal/${row.id}/review`, { accept: true, ...v }); toast('已确认', 'ok'); reload(); } }) },
      { label: '打回', perm: 'trn:assign', show: (row) => row.status !== 'draft', run: (row, reload) => formModal({ title: `打回个人规划：${row.memberName}`, fields: [{ name: 'coach_note', label: '调整意见（必填）', required: true, full: true, value: '题量偏高，先保证正确率再提量' }], onSubmit: async (v) => { await api.post(`/training/personal/${row.id}/review`, { accept: false, ...v }); toast('已打回并通知本人', 'warn'); reload(); } }) },
      { label: '版本', run: (row) => historyBox(row) },
    ],
  }));

async function historyBox(row) {
  const h2 = await api.get(`/training/personal/${row.id}/history`);
  modal({ title: `个人规划修改留痕：${row.memberName}`, body: h('div', {},
    table([{ label: '版本', get: (r) => '第 ' + r.revision + ' 版' }, { label: '目标题量', key: 'target_count', align: 'right' }, { label: '时长', key: 'hour_count', align: 'right' }, { label: '状态', key: 'status' }, { label: '修改时间', key: 'at' }, { label: '修改人', key: 'by' }], h2.versions),
    h2.logs.length ? card('操作流水', table([{ label: '动作', key: 'action' }, { label: '说明', get: (r) => r.summary || '-' }, { label: '操作人', key: 'created_by' }, { label: '时间', key: 'created_at' }], h2.logs)) : null) });
}

/* ---------------------------------------------------- 功能⑦ 训练梯队 */

const tierTab = async () => h('div', {},
  await (async () => {
    const t = await api.get('/training/tiers');
    return card('梯队分布与训练表现', [
      statCards(t.list.map((x) => ({ k: `${x.tierLabel} ${x.memberCount} 人`, v: pct(x.doneRate), t: `${x.taskDone}/${x.taskTotal} 人次 · 人均 ${x.avgSolved} 题 · 打卡 ${x.checkinDays} 人天`, tone: x.memberCount ? tone(x.doneRate) : 'muted' }))),
      table([{ label: '梯队', key: 'tierLabel' }, { label: '人数', key: 'memberCount', align: 'right' }, { label: '下发人次', key: 'taskTotal', align: 'right' }, { label: '完成人次', key: 'taskDone', align: 'right' }, { label: '完成率', get: (r) => badge(pct(r.doneRate), tone(r.doneRate)), align: 'right' }, { label: '人均通过题', key: 'avgSolved', align: 'right' }, { label: '打卡人天', key: 'checkinDays', align: 'right' }], t.list),
      h('div', { class: 'bar', style: 'margin-top:10px' },
        h('button', { class: 'btn primary', text: '导出梯队对比报表', onclick: () => api.download('/reports/export', { code: 'training_tier' }) }))]);
  })(),
  listView({
    title: '会员梯队归属',
    desc: '梯队（主力/二队/梯队后备/新秀/荣誉）决定任务定向下发范围与统计口径，可按 rating 快速成组。',
    params: {},
    search: true,
    fetch: async (q) => {
      const d = await api.get('/members', q);
      d.list = d.list.map((m) => ({ ...m, tierLabel: api.dictLabel('member_tier', m.tier || 'rookie') }));
      return d;
    },
    columns: [
      { label: '会员', get: (r) => h('div', {}, h('b', { text: r.name }), h('div', { class: 'muted', text: `${r.code} · ${r.grade || ''}` })) },
      { label: '梯队', get: (r) => badge(r.tierLabel, r.tier === 'main' ? 'danger' : r.tier === 'second' ? 'warn' : 'info') },
      { label: 'rating', get: (r) => r.rating || '-', align: 'right' },
      { label: '身份', get: (r) => badge(api.dictLabel('member_type', r.member_type), 'muted') },
      { label: '状态', get: (r) => statusBadge(r.member_status, api.dictLabel('member_status', r.member_status)) },
    ],
    rowActions: [
      { label: '调梯队', perm: 'trn:update', run: (row, reload) => formModal({ title: '调整梯队：' + row.name, fields: [{ name: 'tier', label: '梯队', type: 'select', required: true, options: tierSel(), value: row.tier || 'rookie' }], onSubmit: async (v) => { await api.patch(`/training/tiers/${row.id}`, v); toast('已调整', 'ok'); reload(); } }) },
    ],
    toolbar: [() => (api.can('trn:update') ? h('button', { class: 'btn', text: '按 rating 一键分层', onclick: () => autoTier() }) : null)],
  }));

async function autoTier() {
  const ms = (await api.get('/members', { size: 200 })).list;
  const groups = { main: [], second: [], backup: [], rookie: [] };
  ms.filter((m) => ['active', 'probation'].includes(m.member_status)).forEach((m) => {
    const r = Number(m.rating || 0);
    groups[r >= 1900 ? 'main' : r >= 1550 ? 'second' : r >= 1200 ? 'backup' : 'rookie'].push(m.id);
  });
  confirmBox(`将按平台 rating 自动分层：主力 ${groups.main.length} 人、二队 ${groups.second.length} 人、梯队 ${groups.backup.length} 人、新秀 ${groups.rookie.length} 人。确认执行？`, async () => {
    let moved = 0;
    for (const [tier, ids] of Object.entries(groups)) { if (ids.length) moved += (await api.post('/training/tiers/batch', { member_ids: ids, tier })).moved || 0; }
    toast(`分层完成，实际调整 ${moved} 人`, 'ok'); setTimeout(() => softRefresh(), 700);
  });
}

/* ---------------------------------------------------- 功能⑧ 训练资源库 */

const resourceTab = async () => h('div', {},
  listView({
    title: '训练资源库（讲义 / 模板 / 录屏 / 题单）',
    desc: '沉淀可复用的训练资料，可绑知识点、阶段与任务，支持按梯队限定可见范围，取用次数计入热度。',
    params: {},
    search: true,
    filters: [{ key: 'resType', label: '全部类型', options: await api.dictOptions('resource_type') }],
    fetch: (q) => api.get('/training/resources', q),
    columns: [
      { label: '资源', get: (r) => h('div', {}, h('b', { text: r.name }), h('div', { class: 'muted', text: r.description || '' })) },
      { label: '类型', get: (r) => badge(r.typeLabel, 'info') },
      { label: '知识点', get: (r) => (r.knowledgeName ? badge(r.knowledgeName, 'muted') : '-') },
      { label: '所属阶段', get: (r) => r.stageName || '-' },
      { label: '推荐梯队', get: (r) => (r.recommendedFor || []).map((n) => badge(n, 'warn')) },
      { label: '可见范围', get: (r) => badge(r.visibilityLabel, r.visibility === 'internal' ? 'danger' : 'muted') },
      { label: '取用', key: 'download_count', align: 'right' },
      { label: '上传', get: (r) => `${r.created_by || '-'} ${(r.created_at || '').slice(0, 10)}` },
    ],
    rowActions: [
      { label: '打开', run: async (row) => { const r = await api.post(`/training/resources/${row.id}/open`, {}); if (r.url) window.open(r.url, '_blank'); else if (r.file) toast('附件：' + r.file.fileName, 'info'); else toast('该资源未配置地址', 'warn'); } },
      { label: '编辑', perm: 'trn:update', run: (row, reload) => resourceForm(row, reload) },
      { label: '删除', perm: 'trn:update', confirm: '确认删除该资源？', run: (row, reload) => api.del(`/training/resources/${row.id}`).then(() => { toast('已删除', 'ok'); reload(); }) },
    ],
    create: { perm: 'trn:create', title: '新增训练资源', wide: true, fields: async () => [
      { name: 'name', label: '资源名称', required: true },
      { name: 'res_type', label: '类型', type: 'select', required: true, options: await api.dictOptions('resource_type') },
      { name: 'url', label: '链接地址', full: true, placeholder: 'https://… 或内网录屏地址' },
      { name: 'knowledge_id', label: '关联知识点', type: 'select', options: knOptions() },
      { name: 'visibility', label: '可见范围', type: 'select', options: await api.dictOptions('resource_visibility'), value: 'all' },
      { name: 'recommended_for', label: '推荐梯队（逗号分隔 code）', full: true, placeholder: 'main,second' },
      { name: 'description', label: '说明', type: 'textarea', full: true }],
    body: (v) => api.post('/training/resources', { ...v, recommended_for: String(v.recommended_for || '').split(',').map((x) => x.trim()).filter(Boolean) }) },
  }),
  await (async () => {
    const s = await api.get('/training/resources/stats');
    return card('资源覆盖情况', [
      statCards([{ k: '资源总数', v: s.total }, { k: '未归类', v: s.orphan, tone: s.orphan ? 'warn' : 'ok' }]),
      h('div', { class: 'grid2' },
        barList(s.byType.map((x) => ({ label: x.label, value: x.count }))),
        card('按知识点覆盖', table([{ label: '知识点', key: 'name' }, { label: '资料数', key: 'c', align: 'right' }, { label: '取用次数', key: 'downloads', align: 'right' }], s.byKnowledge)))]);
  })());

async function knOptions() {
  const tree = await api.get('/knowledge/tree');
  const out = [];
  (function walk(nodes, depth) { (nodes || []).forEach((n) => { out.push({ value: n.id, label: `${'　'.repeat(depth)}${n.name}` }); walk(n.children, depth + 1); }); })(Array.isArray(tree) ? tree : (tree.list || []), 0);
  return out;
}

function resourceForm(row, reload) {
  formModal({ title: '编辑资源：' + row.name, wide: true, fields: async () => [
    { name: 'name', label: '名称', required: true, value: row.name },
    { name: 'res_type', label: '类型', type: 'select', options: await api.dictOptions('resource_type'), value: row.res_type },
    { name: 'url', label: '链接地址', full: true, value: row.url || '' },
    { name: 'knowledge_id', label: '关联知识点', type: 'select', options: knOptions(), value: row.knowledge_id || '' },
    { name: 'visibility', label: '可见范围', type: 'select', options: await api.dictOptions('resource_visibility'), value: row.visibility },
    { name: 'description', label: '说明', type: 'textarea', full: true, value: row.description || '' }],
  onSubmit: async (v) => { await api.patch(`/training/resources/${row.id}`, v); toast('已保存', 'ok'); reload(); } });
}

/* ---------------------------------------------------- 功能⑨ 训练积分权重 */

const pointTab = async () => h('div', {},
  listView({
    title: '训练积分权重（可配置）',
    desc: '四项权重合计必须为 100。同一时刻只有一套规则启用，结算按启用规则执行并留档，历史可回溯。',
    fetch: (q) => api.get('/training/points/rules', q),
    columns: [
      { label: '规则名', key: 'name' },
      { label: '考勤', get: (r) => r.w_attend, align: 'right' }, { label: '题单', get: (r) => r.w_task, align: 'right' },
      { label: '周赛', get: (r) => r.w_contest, align: 'right' }, { label: '测试', get: (r) => r.w_test, align: 'right' },
      { label: '合计', get: (r) => badge(r.wSum + '%', r.wSum === 100 ? 'ok' : 'danger'), align: 'right' },
      { label: '周期', get: (r) => r.period || '全周期' },
      { label: '已结算', get: (r) => (r.periods || []).join(' / ') || '-' },
      { label: '状态', get: (r) => (r.enabled ? badge('启用', 'ok') : badge('备用', 'muted')) },
      { label: '备注', get: (r) => r.note || '-' },
    ],
    rowActions: [
      { label: '启用', perm: 'asm:manage', show: (row) => !row.enabled, run: (row, reload) => api.patch(`/training/points/rules/${row.id}`, { enabled: 1 }).then(() => { toast('已启用该权重', 'ok'); reload(); }) },
      { label: '删除', perm: 'asm:manage', confirm: '确认删除该权重方案？', run: (row, reload) => api.del(`/training/points/rules/${row.id}`).then(() => { toast('已删除', 'ok'); reload(); }) },
    ],
    create: { perm: 'asm:manage', title: '新建权重方案', fields: [
      { name: 'name', label: '方案名', required: true, value: '考勤20/题单30/周赛30/测试20' },
      { name: 'w_attend', label: '考勤权重', type: 'number', required: true, value: 20 },
      { name: 'w_task', label: '题单权重', type: 'number', required: true, value: 30 },
      { name: 'w_contest', label: '周赛权重', type: 'number', required: true, value: 30 },
      { name: 'w_test', label: '测试权重', type: 'number', required: true, value: 20 },
      { name: 'note', label: '适用说明', full: true }],
    body: (v) => api.post('/training/points/rules', v) },
    toolbar: [() => (api.can('trn:assign') ? h('button', { class: 'btn primary', text: '立即结算本期积分', onclick: calcPoints }) : null),
      () => h('button', { class: 'btn', text: '导出积分表', onclick: () => api.download('/training/points/export', {}) })],
  }),
  await (async () => {
    const p = await api.get('/training/points');
    return card(`训练积分排行（${p.period}，规则：${p.activeRule.name}）`, [
      statCards([{ k: '参与人数', v: p.memberCount }, { k: '平均分', v: p.avg }, { k: '第一名', v: p.list[0] ? p.list[0].name : '-', t: p.list[0] ? p.list[0].total + ' 分' : '' }]),
      table([
        { label: '名次', get: (r) => (r.rank <= 3 ? badge('第 ' + r.rank, r.rank === 1 ? 'danger' : 'warn') : r.rank), align: 'right' },
        { label: '会员', get: (r) => `${r.name}（${r.code}）` }, { label: '梯队', key: 'tierLabel' }, { label: '部门', key: 'dept' },
        { label: '考勤', key: 'attend_point', align: 'right' }, { label: '题单', key: 'task_point', align: 'right' },
        { label: '周赛', key: 'contest_point', align: 'right' }, { label: '测试', key: 'test_point', align: 'right' },
        { label: '总分', get: (r) => h('b', { text: r.total }), align: 'right' },
        { label: '结算时间', get: (r) => (r.calc_at || '').slice(0, 16) }], p.list.slice(0, 30)),
      h('div', { class: 'note', text: '四项原始分均折算到 0~100 再按权重加权，避免某一项数值口径不一致导致排名失真。' })]);
  })());

async function calcPoints() {
  formModal({ title: '结算训练积分', fields: [{ name: 'period', label: '结算周期', value: api.store.me && api.store.me.scope === 'all' ? '' : '', hint: '留空使用当前学期；可填 2026-2027秋季学期' }, { name: 'scopeAll', label: '忽略周期，按全部历史记录算', type: 'checkbox' }],
  onSubmit: async (v) => { const r = await api.post('/training/points/calc', { period: v.period || undefined, scopeAll: v.scopeAll ? 1 : 0 }); toast(`已结算 ${r.count} 人，第一名 ${r.list[0].name}（${r.list[0].total} 分）`, 'ok'); setTimeout(() => softRefresh(), 800); } });
}

/* ---------------------------------------------------- 功能⑪ 队伍合练看板 */

async function teamTrainingBox(team) {
  const d = await api.get(`/teams/${team.id}/training`);
  modal({ title: `队伍合练看板：${d.team.name}`, wide: true, body: h('div', {},
    statCards([{ k: '在册队员', v: d.overall.memberCount }, { k: '完成人次', v: `${d.overall.tasksDone}/${d.overall.tasksTotal}` }, { k: '完成率', v: pct(d.overall.doneRate), tone: tone(d.overall.doneRate) }, { k: 'AC 题次', v: d.overall.accepted }, { k: '训练时长', v: d.overall.hours + ' h' }, { k: '复盘数', v: d.overall.reviews }, { k: '未完成任务', v: d.overall.openTasks, tone: d.overall.openTasks ? 'warn' : 'ok' }]),
    card('队员与分工', table([
      { label: '席位', key: 'seat', align: 'right' },
      { label: '会员', get: (r) => `${r.name}（${r.code}）` },
      { label: '分工', get: (r) => badge(r.roleLabel, r.role === 'captain' ? 'danger' : 'info') },
      { label: '任务完成', get: (r) => `${r.tasksDone}/${r.tasksTotal}` },
      { label: '完成率', get: (r) => badge(pct(r.doneRate), tone(r.doneRate)), align: 'right' },
      { label: 'AC', key: 'accepted', align: 'right' }, { label: '时长(h)', key: 'hours', align: 'right' },
      { label: '复盘', key: 'reviews', align: 'right' }, { label: '规划', key: 'personalPlans', align: 'right' },
      { label: '最近打卡', key: 'lastCheckin' }, { label: '强项', key: 'strength' },
      { label: '操作', get: (r) => (api.can('team:update') ? h('button', { class: 'btn btn-sm', text: '改分工', onclick: async () => { const nv = await new Promise((res) => formModal({ title: `${r.name} 的分工`, fields: [{ name: 'role', label: '分工', type: 'select', options: api.dictOptions('team_role'), value: r.role }], onSubmit: async (v) => res(v.role) })); if (nv) { await api.patch(`/teams/${team.id}/roles`, { member_id: r.member_id, role: nv }); toast('已更新分工', 'ok'); } } }) : '-'),
    }, ], d.members)),
    d.tasks.length ? card('队内训练任务', table([
      { label: '任务', key: 'title' }, { label: '类型', key: 'taskTypeLabel' }, { label: '截止', key: 'deadline' },
      { label: '完成', get: (r) => `${r.done}/${r.total}`, align: 'right' },
      { label: '完成率', get: (r) => badge(pct(r.rate), tone(r.rate, 90, 60)), align: 'right' },
      { label: '逾期', get: (r) => (r.overdue ? badge(r.overdue, 'danger') : '-'), align: 'right' }], d.tasks)) : null,
    h('div', { class: 'note', text: `互补度评分 ${d.matchScore}；已覆盖分工：${(d.rolesCovered || []).map((x) => api.dictLabel('team_role', x)).join('、') || '未设置'}。分工建议：队长统筹 + 1 读题 + 1 主编码 + 1 调试对拍。` })) });
}

/* ==================================================== 会员视角：我的训练成长 */

const mygrowth = async () => tabs([
  { key: 'alert', label: '我的预警', render: async () => {
    const d = await api.get('/training/alerts/my');
    const pt = await api.get('/training/points/my').catch(() => ({ list: [] }));
    const last = pt.list[0];
    return h('div', {},
      statCards([
        { k: '未处理预警', v: d.open, tone: d.open ? 'danger' : 'ok' },
        { k: '本期积分', v: last ? last.total : '-', t: last ? `第 ${last.rank}/${last.periodCount} 名` : '', tone: 'info' }]),
      d.list.length ? card('待办', table([
        { label: '级别', get: (r) => statusBadge(r.level, { danger: '严重', warn: '警告', info: '提示' }[r.level] || r.level) },
        { label: '内容', key: 'content', nowrap: false },
        { label: '类型', get: (r) => badge(r.alertTypeLabel, 'info') },
        { label: '时间', get: (r) => (r.created_at || '').slice(0, 16) }], d.list)) : card('状态良好', [h('div', { class: 'muted', text: '当前没有未处理的训练预警，继续保持。' })]),
      last && last.detail && last.detail.raw ? card('积分构成', kv([['考勤原始分', last.detail.raw.attend.rate + '%（' + last.detail.raw.attend.days + ' 次打卡，补卡通过 ' + last.detail.raw.attend.makeup + ' 次）'],
        ['题单完成', `${last.detail.raw.task.done}/${last.detail.raw.task.total}（AC ${last.detail.raw.task.ac} 题次）`],
        ['周赛/平台', `通过 ${last.detail.raw.contest.solved} 题，排名 ${last.detail.raw.contest.rank}/${last.detail.raw.contest.of}，rating ${last.detail.raw.contest.rating || '-'}`],
        ['测试/考核', last.detail.raw.test.finalTotal ? `最近考核 ${last.detail.raw.test.finalTotal} 分` : `任务平均分 ${last.detail.raw.test.taskAvg || '-'}`],
        ['本期总分', last.total + ' 分']])) : null);
  } },
  { key: 'plan', label: '我的周规划', render: async () => listView({
    title: '我的个人训练规划',
    desc: '自己定目标、自己盯达成：每周填目标题量与知识点，提交教练确认；修改会保留历史版本。',
    fetch: (q) => api.get('/training/personal/my', q),
    columns: [
      { label: '周次', get: (r) => r.week_start },
      { label: '目标', get: (r) => `${r.target_count} 题 / ${r.hour_count} 小时` },
      { label: '重点知识点', get: (r) => (r.knowledgeNames || []).map((n) => badge(n, 'info')) },
      { label: '目标描述', get: (r) => r.goal || '-', nowrap: false },
      { label: '实际', get: (r) => (r.achievement ? `${r.achievement.acceptedCount} AC / ${r.achievement.hours} h` : '-'), align: 'right' },
      { label: '达成率', get: (r) => (r.reachRate === null ? '-' : badge(pct(r.reachRate), tone(r.reachRate, 80, 50))), align: 'right' },
      { label: '版本', get: (r) => '第 ' + r.revision + ' 版', align: 'right' },
      { label: '状态', get: (r) => statusBadge(r.status, r.statusLabel) },
      { label: '教练意见', get: (r) => r.coach_note || '-' },
    ],
    rowActions: [
      { label: '提交给教练', show: (row) => row.status === 'draft' || row.status === 'rejected', run: (row, reload) => api.post(`/training/personal/${row.id}/submit`, {}).then(() => { toast('已提交', 'ok'); reload(); }) },
      { label: '改目标', run: (row, reload) => formModal({ title: '修改本周规划：' + row.week_start, fields: [
        { name: 'target_count', label: '目标题量', type: 'number', required: true, value: row.target_count },
        { name: 'hour_count', label: '目标时长(小时)', type: 'number', required: true, value: row.hour_count },
        { name: 'goal', label: '目标描述', full: true, value: row.goal || '' },
        { name: 'knowledge_ids', label: '目标知识点（按知识树选）', type: 'multiselect', options: knOptions(), value: row.knowledge_ids || [], full: true }],
      onSubmit: async (v) => { await api.patch(`/training/personal/${row.id}`, { ...v, knowledge_ids: (v.knowledge_ids || []).map(Number) }); toast('已保存新版本', 'ok'); reload(); } }) },
      { label: '留痕', run: (row) => historyBox(row) },
    ],
    toolbar: [() => h('button', { class: 'btn primary', text: '制定本周规划', onclick: () => formModal({ title: '本周训练规划', fields: [
      { name: 'week_start', label: '周起始日', type: 'date', value: monday() },
      { name: 'target_count', label: '目标题量', type: 'number', required: true, value: 15 },
      { name: 'hour_count', label: '目标时长(小时)', type: 'number', required: true, value: 12 },
      { name: 'goal', label: '目标描述', full: true, placeholder: '例：把背包类 DP 吃透，本周错题清零' },
      { name: 'knowledge_ids', label: '目标知识点（按知识树选）', type: 'multiselect', options: knOptions(), full: true }],
    onSubmit: async (v) => { const r = await api.post('/training/personal', { ...v, knowledge_ids: (v.knowledge_ids || []).map(Number) }); toast(`已保存（第 ${r.revision} 版）`, 'ok'); softRefresh(); } }) })],
  }) },
  { key: 'review', label: '我的复盘', render: async () => {
    const d = await api.get('/training/reviews/my');
    return h('div', {}, listView({
      title: '我的训练复盘',
      desc: '任务、阶段、模拟赛都可以写复盘；写清失误原因与改进措施，教练点评后即为定稿。',
      fetch: async (q) => ({ list: d.list, total: d.total, page: q.page || 1, size: 20 }),
      columns: [
        { label: '标题', key: 'title' }, { label: '类型', get: (r) => badge(r.kindLabel, 'info') },
        { label: '关联', get: (r) => r.taskTitle || r.stageName || '-' },
        { label: '时长', get: (r) => (r.hours ? r.hours + ' h' : '-'), align: 'right' },
        { label: '提交时间', get: (r) => (r.created_at || '').slice(0, 16) },
        { label: '状态', get: (r) => statusBadge(r.status, r.statusLabel) },
        { label: '教练点评', get: (r) => r.coach_note || badge('待点评', 'warn') },
      ],
      rowActions: [
        { label: '全文', run: (row) => reviewBox(row) },
        { label: '进错题本', show: (row) => (row.problemIds || []).length > 0, run: async (row) => { const r = await api.post(`/training/reviews/${row.id}/to-wrongbook`, {}); toast(`已收录 ${r.added} 道错题`, 'ok'); } },
        { label: '修改', show: (row) => row.status !== 'reviewed', run: (row, reload) => reviewForm(row, reload) },
        { label: '删除', confirm: '确认删除这篇复盘？', run: (row, reload) => api.del(`/training/reviews/${row.id}`).then(() => { toast('已删除', 'ok'); reload(); }) },
      ],
      toolbar: [() => h('button', { class: 'btn primary', text: '写复盘', onclick: () => reviewForm(null, () => softRefresh()) })],
    }));
  } },
  { key: 'makeup', label: '补卡申请', render: async () => {
    const rows = (await api.get('/training/checkin', { size: 30 })).list.map((r) => ({ ...r, applyStatusLabel: api.dictLabel('apply_status', r.apply_status || 'none') }));
    return h('div', {},
      card('申请补卡 / 请假', [h('div', { class: 'muted', style: 'margin-bottom:10px', text: '训练系统只对历史日期的考勤开放“申请 + 审批”，当天可自己打卡；申请必须写清事由，教练核实后自动改写考勤状态。' }),
        h('button', { class: 'btn primary', text: '提交补卡申请', onclick: () => formModal({ title: '补卡申请', fields: [
          { name: 'checkin_date', label: '要补的日期', type: 'date', required: true },
          { name: 'want_status', label: '申请补为', type: 'select', required: true, options: api.dictOptions('checkin_status'), value: 'present' },
          { name: 'reason', label: '事由（教练据此审批）', type: 'textarea', required: true, full: true, placeholder: '例：11 月 25 日代表学校参加数学建模竞赛，附通知截图' }],
        onSubmit: async (v) => { await api.post('/training/checkin/apply', v); toast('已提交，等待部长或教练审批', 'ok'); setTimeout(() => softRefresh(), 700); } }) })]),
      card('我的打卡记录（近 30 条）', table([
        { label: '日期', key: 'checkin_date' },
        { label: '类型', get: (r) => badge(api.dictLabel('task_type', r.checkin_type), 'muted') },
        { label: '状态', get: (r) => statusBadge(r.status, r.statusLabel || api.dictLabel('checkin_status', r.status)) },
        { label: '时长', get: (r) => (r.duration_min ? (r.duration_min / 60).toFixed(1) + ' h' : '-'), align: 'right' },
        { label: '完成题数', get: (r) => (r.solved_count === null || r.solved_count === undefined ? '-' : r.solved_count), align: 'right' },
        { label: '遇到的问题', get: (r) => r.problem_note || '-', nowrap: false },
        { label: '补卡审批', get: (r) => (r.apply_status && r.apply_status !== 'none' ? badge(r.applyStatusLabel, r.apply_status === 'approved' ? 'ok' : r.apply_status === 'rejected' ? 'danger' : 'warn') : '-') },
        { label: '审批意见', get: (r) => (r.approve_note ? `${r.approver || ''}：${r.approve_note}` : '-') }], rows)));
  } },
  { key: 'task', label: '我的任务', render: async () => listView({
    title: '我的训练任务',
    desc: '含阶段归属、权重与是否定时下发；登记完成情况后会自动联动错题本。',
    fetch: (q) => api.get('/training/my/tasks', q),
    columns: [
      { label: '任务', get: (r) => h('div', {}, h('b', { text: r.title || ('任务 #' + r.task_id) }), h('div', { class: 'muted', text: `${r.taskTypeLabel || ''} · 截止 ${r.deadline || '-'}` })) },
      { label: '题数', get: (r) => (r.problems ? r.problems.length : 0), align: 'right' },
      { label: '状态', get: (r) => statusBadge(r.status, { done: '已完成', doing: '进行中', pending: '未开始' }[r.status] || r.status) },
      { label: '逾期', get: (r) => (r.isOverdue ? badge('已逾期', 'danger') : '-') },
      { label: '操作', get: (r) => (r.status !== 'done' ? h('button', { class: 'btn btn-sm primary', text: '登记完成', onclick: () => mySubmit(r) }) : badge('已提交', 'ok')) },
    ] }) },
].map((t) => ({ ...t, render: () => t.render().catch((e) => card(t.label, [h('div', { class: 'muted', text: '加载失败：' + (e && e.message) })])) })), {});

const monday = () => { const t = new Date(); const off = (t.getDay() + 6) % 7; return new Date(t.getTime() - off * 864e5).toISOString().slice(0, 10); };

function mySubmit(a) {
  formModal({ title: '登记完成情况：' + (a.title || '#' + a.id), fields: [
    { name: 'submit_count', label: '提交次数', type: 'number', value: a.submit_count || 0 },
    { name: 'accepted_count', label: '通过次数', type: 'number', value: a.accepted_count || 0 },
    { name: 'score', label: '得分（选填）', type: 'number', step: '0.1' },
    { name: 'failed_problem_ids', label: '未通过的题目 id（自动进错题本）', full: true, placeholder: '逗号分隔' },
    { name: 'remark', label: '备注', full: true }],
  onSubmit: async (v) => {
    const body = { ...v, failed_problem_ids: String(v.failed_problem_ids || '').split(',').map((x) => Number(x)).filter(Boolean) };
    const r = await api.post(`/training/assignments/${a.id}/submit`, body);
    toast(r.wrongAdded ? `已登记，${r.wrongAdded} 题自动进错题本` : '已登记', 'ok'); setTimeout(() => softRefresh(), 700);
  } });
}

/* ---------------------------------------------------- 页面装配 */

const trngov = async () => tabs([
  { key: 'stage', label: '① 训练阶段', render: stageTab },
  { key: 'alert', label: '② 落后预警', render: alertTab },
  { key: 'makeup', label: '③ 补卡审批', render: makeupTab },
  { key: 'review', label: '④ 训练复盘', render: reviewTab },
  { key: 'personal', label: '⑥ 个人规划', render: personalTab },
  { key: 'tier', label: '⑦ 训练梯队', render: tierTab },
  { key: 'resource', label: '⑧ 资源库', render: resourceTab },
  { key: 'point', label: '⑨ 积分权重', render: pointTab },
].map((t) => ({ ...t, render: () => t.render().catch((e) => card(t.label, [h('div', { class: 'muted', text: '加载失败：' + (e && e.message) })])) })), {});

export default { trngov, mygrowth };
export { teamTrainingBox };
