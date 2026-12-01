/**
 * 非 XCPC 报名治理台 #/nxcgov
 * 对应学习通主题讨论 6「6、非XCPC比赛报名管理」41 条回复整理出的 10 项功能（编号与迁移 007 一致）：
 *   ①报名表字段模板 ②报名状态机与留痕 ③名额候补与递补 ④组别与团体总分 ⑤名单导出
 *   ⑥外出与差旅安全登记 ⑦参赛材料归档 ⑧个人参赛履历 ⑨缴费对账 ⑩节点催办
 * 边界：报名表单只在校内收口，不自动爬官网；不做在线支付；不做车辆调度；官网成绩仍以人工录入为主。
 */
import * as api from '../api.js';
import { h, clear, card, table, badge, statusBadge, kv, modal, formModal, confirmBox, toast, statCards } from '../ui.js';

const dopts = async (key) => (await api.dictOptions(key)).map((d) => ({ value: d.code, label: d.label }));
const yn = (v) => (Number(v) ? '是' : '否');
const money = (v) => `${Number(v || 0).toFixed(2)} 元`;
const btn = (text, cls, fn) => h('button', { class: 'btn btn-sm ' + (cls || ''), text, onclick: fn });
/** 后端 JSON 列在列表接口里是原始串，这里统一成数组，避免 multiselect / join 报错 */
const arrVal = (v, def) => {
  if (Array.isArray(v)) return v;
  if (typeof v === 'string' && v.trim()) { try { const p = JSON.parse(v); return Array.isArray(p) ? p : def; } catch (e) { return v.split(/[,，]/).map((s) => s.trim()).filter(Boolean); } }
  return def;
};
let memberCache = null;
const memberOpts = async () => {
  if (!memberCache) {
    const d = await api.get('/members?status=active&size=300');
    memberCache = (d.list || []).map((m) => ({ value: m.id, label: `${m.name}（${m.code}）` }));
  }
  return memberCache;
};

/* --------------------------------------------------------------- 页面外壳 */

function shell(defs, ctx) {
  const bar = h('div', { class: 'tabs' });
  const holder = h('div');
  let cur = 0;
  const paint = async (i = cur) => {
    cur = i;
    [...bar.children].forEach((b, k) => b.classList.toggle('on', k === i));
    clear(holder).appendChild(h('div', { class: 'bar' }, h('span', { class: 'spin' }), h('span', { class: 'muted', text: ' 加载中…' })));
    try {
      const n = await defs[i].render(ctx);
      clear(holder);
      if (n instanceof Node) holder.appendChild(n);
    } catch (e) {
      clear(holder).appendChild(h('div', { class: 'empty', text: '加载失败：' + e.message }));
    }
  };
  defs.forEach((d, i) => bar.appendChild(h('button', { text: d.label, onclick: () => paint(i) })));
  ctx.reload = () => paint(cur);
  ctx.go = (i) => paint(i);
  paint(0);
  return h('div', {}, bar, holder);
}

/* ------------------------------------------------------------- 赛事选择器 */

let contestCache = null;
async function loadContests(force) {
  if (!contestCache || force) contestCache = (await api.get('/contests', { size: 100 })).list || [];
  return contestCache;
}
const state = { id: Number(sessionStorage.getItem('nxcgov.contest') || 0) };

async function contestBar(onChange) {
  const list = await loadContests(true);
  if (!list.length) return h('div', { class: 'empty', text: '还没有赛事，请先在「竞赛与报名」里新建。' });
  if (!list.find((c) => c.id === state.id)) {
    const pref = list.filter((c) => /蓝桥|码蹄|天梯|百度之星|CSP/.test(c.name));
    const rich = pref.slice().sort((a, b) => (b.registrationCount || 0) - (a.registrationCount || 0))[0];
    state.id = (rich || pref[0] || list[0]).id;
  }
  const cur = list.find((c) => c.id === state.id);
  const selEl = h('select', {
    onchange: (e) => { state.id = Number(e.target.value); sessionStorage.setItem('nxcgov.contest', state.id); onChange(); },
  }, list.map((c) => h('option', { value: c.id, selected: c.id === state.id, text: `${c.name}（${c.typeLabel || api.dictLabel('contest_type', c.contest_type)}）` })));
  return h('div', { class: 'bar', style: 'align-items:center' },
    h('b', { text: '当前赛事' }), selEl,
    statusBadge(cur.status, cur.statusLabel || api.dictLabel('contest_status', cur.status)),
    badge(api.dictLabel('ct_reg_mode', cur.reg_mode || 'both'), cur.reg_mode && cur.reg_mode !== 'both' ? '' : 'warn'),
    h('span', { class: 'muted', text: `报名截止 ${cur.registration_deadline || '未设置'} · 名额 ${cur.team_quota || '-'} · 报名 ${cur.registrationCount || 0} 条` }),
    h('span', { class: 'grow' }),
    api.can('ct:update') ? h('button', {
      class: 'btn btn-sm', text: '报名配置', onclick: () => formModal({
        title: `报名配置 · ${cur.name}`,
        desc: '这里改的是本赛事的报名口径：模式、组别、名额上下限、候补、差旅审批与催办节点。改完立刻对新报名生效。',
        fields: [
          { name: 'reg_mode', label: '报名模式', type: 'select', options: () => dopts('ct_reg_mode'), value: cur.reg_mode || 'both', hint: 'team=只允许队伍报名，person=只允许个人报名，both=两者都行' },
          { name: 'division_config', label: '开放组别', type: 'multiselect', options: () => dopts('ct_division'), value: arrVal(cur.division_config, []), hint: '留空表示不限组别；蓝桥/CSP 这类分组的比赛在这里勾' },
          { name: 'team_quota', label: '入选名额（组）', type: 'number', value: cur.team_quota, min: 0, hint: '报名审核通过达到该数后，后续通过的人自动进候补队列' },
          { name: 'min_members', label: '每人/每队最少成员', type: 'number', value: cur.min_members || 1, min: 1 },
          { name: 'max_members', label: '每人/每队最多成员', type: 'number', value: cur.max_members || 3, min: 1 },
          { name: 'fee_per_team', label: '报名费（每组，元）', type: 'number', step: '0.01', value: cur.fee_per_team },
          { name: 'allow_waitlist', label: '允许候补排队', type: 'checkbox', value: !!Number(cur.allow_waitlist) },
          { name: 'need_trip_approve', label: '外出参赛需审批', type: 'checkbox', value: !!Number(cur.need_trip_approve), hint: '勾选后校外比赛必须先登记行程与紧急联系人' },
          { name: 'remind_days', label: '催办节点（截止前天数）', value: arrVal(cur.remind_days, [7, 3, 1]).join(','), hint: '逗号分隔，如 7,3,1' },
          { name: 'official_url', label: '官方报名地址', value: cur.official_url || '', full: true, placeholder: 'https://www.lanqiao.cn  —— 只做跳转与留档，系统不代提交' },
        ],
        onSubmit: async (v) => {
          v.division_config = Array.isArray(v.division_config) ? v.division_config : [];
          v.remind_days = String(v.remind_days || '').split(/[,，\s]+/).filter(Boolean).map(Number);
          v.allow_waitlist = v.allow_waitlist ? 1 : 0;
          v.need_trip_approve = v.need_trip_approve ? 1 : 0;
          await api.patch(`/contests/${cur.id}`, v);
          toast('报名配置已保存', 'ok');
          onChange();
        },
      }),
    }) : null,
    h('button', { class: 'btn btn-sm', text: '刷新', onclick: onChange }));
}

/* ==================================================================== 主视图 */

const nxcgov = async () => {
  const root = h('div');
  const rebuild = async () => {
    clear(root);
    const bar = await contestBar(rebuild);
    const ctx = { id: state.id };
    const defs = [
      { label: '① 治理总览', render: overviewTab },
      { label: '② 报名表单', render: fieldTab },
      { label: '③ 报名审核', render: auditTab },
      { label: '④ 名额候补', render: waitlistTab },
      { label: '⑤ 组别团体分', render: divisionTab },
      { label: '⑥ 名单导出', render: exportTab },
      { label: '⑦ 外出差旅', render: tripTab },
      { label: '⑧ 材料与缴费', render: docTab },
      { label: '⑨ 催办提醒', render: remindTab },
      { label: '⑩ 我的报名', render: mineTab },
    ];
    root.appendChild(bar);
    root.appendChild(shell(defs, ctx));
  };
  await rebuild();
  return root;
};

/* --------------------------------------------------------- ① 治理总览 */

const overviewTab = async (ctx) => {
  const d = await api.get(`/contests/${ctx.id}/nxc-summary`);
  const jump = [1, 2, 3, 4, 5, 6, 7, 9, 7, 8];
  const items = d.items.map((x, i) => ({ ...x, tab: jump[i] || 0 }));
  return h('div', {},
    statCards([
      { k: '报名模式', v: d.contest.mode },
      { k: '入选名额', v: d.contest.quota },
      { k: '报名截止', v: d.contest.deadline || '未设置' },
      { k: '候补中', v: (d.items[2].count || 0) },
      { k: '待核材料', v: d.items[6].unverified || 0 },
      { k: '待批行程', v: d.items[5].pending || 0 },
    ]),
    card('10 项功能完成度', [
      h('div', { class: 'note', text: '数据来源：报名表字段、状态留痕、候补队列、团体分、行程、材料、缴费、催办记录。点「去处理」跳到对应页签。' }),
      table([
        { label: '编号', get: (r) => r.no },
        { label: '功能', get: (r) => r.name },
        { label: '当前数据', get: (r) => h('b', { text: String(r.count) }), align: 'right' },
        { label: '补充', get: (r) => (r.note || r.rejected !== undefined || r.unverified !== undefined || r.pending !== undefined
          ? h('span', { class: 'muted', text: [r.note, r.required ? `必填 ${r.required} 项` : null, r.rejected ? `待重提 ${r.rejected}` : null, r.unverified ? `未核验 ${r.unverified}` : null, r.pending ? `待批 ${r.pending}` : null].filter(Boolean).join(' · ') })
          : '—') },
        { label: '状态', get: (r) => badge(r.ok ? '已就绪' : '待补', r.ok ? 'ok' : 'warn') },
        { label: '操作', get: (r) => h('button', { class: 'btn btn-sm', text: '去处理', onclick: () => ctx.go(r.tab) }) },
      ], items),
    ]),
    d.contest.official_url ? h('div', { class: 'note', text: `官方报名地址：${d.contest.official_url}（官网报名仍需本人到官方通道提交，系统只登记与收口名单）` }) : null);
};

/* --------------------------------------------------- ② 报名表单字段模板 */

const fieldTab = async (ctx) => {
  const d = await api.get(`/contests/${ctx.id}/form-fields`);
  const can = api.can('ct:form');
  const edit = (f) => formModal({
    title: f ? `编辑字段 · ${f.label}` : '新增报名字段',
    desc: f ? '字段 key 建好后不可改，避免历史报名数据的取值错位。' : '一次只加一个字段；要批量导入用右上角「批量 JSON 导入」。',
    fields: [
      { name: 'key', label: '字段标识 key', required: !f, value: f ? f.key : '', hint: f ? '不可修改' : '英文字母开头，如 id_card / teacher / agree', full: true },
      { name: 'label', label: '显示名', required: true, value: f ? f.label : '' },
      { name: 'field_type', label: '控件类型', type: 'select', options: () => dopts('ct_reg_field_type'), value: f ? f.field_type : 'text' },
      { name: 'options', label: '候选值（select 必填）', value: f && f.options ? (Array.isArray(f.options) ? f.options.join(',') : String(f.options)) : '', hint: '逗号分隔，如：C++组,Java组,Python组', full: true },
      { name: 'required', label: '必填', type: 'checkbox', value: f ? !!Number(f.required) : false },
      { name: 'sensitive', label: '敏感字段（脱敏存储）', type: 'checkbox', value: f ? !!Number(f.sensitive) : false, hint: '身份证、手机号等，列表与导出默认打码' },
      { name: 'pattern', label: '校验正则（可选）', value: f ? f.pattern || '' : '', placeholder: '^1[3-9]\\d{9}$' },
      { name: 'max_length', label: '最大长度', type: 'number', value: f ? f.max_length || 0 : 0, min: 0 },
      { name: 'help_text', label: '填写提示', value: f ? f.help_text || '' : '', full: true },
      { name: 'sort', label: '排序', type: 'number', value: f ? f.sort : (d.list.length + 1) * 10 },
    ],
    onSubmit: async (v) => {
      v.options = String(v.options || '').split(/[,，]/).map((s) => s.trim()).filter(Boolean);
      v.required = v.required ? 1 : 0;
      v.sensitive = v.sensitive ? 1 : 0;
      if (f) await api.patch(`/contest-form-fields/${f.id}`, v);
      else await api.post(`/contests/${ctx.id}/form-fields`, { rows: [v] });
      toast(f ? '字段已更新' : '字段已保存', 'ok');
      ctx.reload();
    },
  });
  return card('报名表字段模板（报名页按此动态渲染，审核人看的是同一套字段）', [
    h('div', { class: 'bar', style: 'margin-bottom:12px' },
      h('span', { class: 'note', text: '字段被报名填过就不让删（40211），要停用请改必填或下架；批量导入按 key 幂等更新。' }),
      h('span', { class: 'grow' }),
      can ? h('button', { class: 'btn btn-sm', text: '批量 JSON 导入', onclick: () => formModal({
        title: '批量导入字段',
        desc: '粘贴字段数组，与现有 key 相同的按新值更新，其余新增。',
        fields: [{ name: 'rows', label: '字段数组', type: 'json', required: true, value: [{ key: 'teacher', label: '指导教师', field_type: 'text', required: 1 }, { key: 'id_card', label: '身份证号', field_type: 'text', sensitive: 1, pattern: '^\\d{17}[\\dXx]$' }] }],
        onSubmit: async (v) => {
          const r = await api.post(`/contests/${ctx.id}/form-fields`, { rows: v.rows });
          toast(`新增 ${r.created.length} 项，更新 ${r.updated.length} 项${r.errors.length ? `，${r.errors.length} 项被跳过` : ''}`, r.errors.length ? 'warn' : 'ok');
          if (r.errors.length) modal({ title: '导入告警', body: table([{ label: '序号', get: (x) => x.index }, { label: 'key', get: (x) => x.key }, { label: '原因', get: (x) => x.msg }], r.errors) });
          ctx.reload();
        },
      }) }) : null,
      can ? h('button', { class: 'btn primary btn-sm', text: '新增字段', onclick: () => edit(null) }) : null),
    table([
      { label: '排序', get: (r) => r.sort, align: 'right' },
      { label: '字段标识', get: (r) => h('code', { text: r.key }) },
      { label: '显示名', get: (r) => r.label },
      { label: '控件', get: (r) => badge(r.typeLabel || r.field_type, '') },
      { label: '必填', get: (r) => badge(Number(r.required) ? '必填' : '选填', Number(r.required) ? 'warn' : '') },
      { label: '敏感', get: (r) => (Number(r.sensitive) ? badge('脱敏', 'bad') : '—') },
      { label: '候选/校验', get: (r) => h('span', { class: 'muted', text: [Array.isArray(r.options) && r.options.length ? r.options.join(' / ') : null, r.pattern ? `正则 ${r.pattern}` : null, r.max_length ? `≤${r.max_length}字` : null].filter(Boolean).join(' · ') || '—' }) },
      { label: '操作', get: (r) => h('span', {},
        can ? h('button', { class: 'btn btn-sm', text: '编辑', onclick: () => edit(r) }) : null,
        can ? h('button', { class: 'btn btn-sm danger', text: '删除', onclick: () => confirmBox(`删除字段「${r.label}」？已有报名填过该字段时会被拒绝。`, async () => {
          await api.del(`/contest-form-fields/${r.id}`);
          toast('字段已删除', 'ok');
          ctx.reload();
        }) }) : null)},
    ], d.list),
  ]);
};

/* --------------------------------------------------------- 报名表弹窗（字段名用模板里的显示名） */

const fieldCache = { id: 0, map: null };
const formView = async (ctx, r) => {
  if (fieldCache.id !== ctx.id || !fieldCache.map) {
    const f = await api.get(`/contests/${ctx.id}/form-fields`);
    fieldCache.id = ctx.id;
    fieldCache.map = {};
    f.list.forEach((x) => { fieldCache.map[x.key] = x.label; });
  }
  const entries = Object.entries(r.formData || {});
  modal({
    title: `报名表 · #${r.id}`,
    body: entries.length ? h('div', {},
      kv(entries.map(([k, v]) => [fieldCache.map[k] || k, String(v)])),
      h('div', { class: 'note', text: '敏感字段按字段模板自动打码，明文只在「名单导出」里按权限输出。' }))
      : h('div', { class: 'empty', text: '本赛事还没配置报名表字段，这条报名只留了基础信息。' }),
  });
};

/* --------------------------------------------------- ③ 报名审核台（状态机） */

const histModal = (r) => api.get(`/contest-registrations/${r.id}/history`).then((d) => modal({
  title: `状态留痕 · ${r.teamName || r.contestName || '报名 #' + r.id}`,
  wide: true,
  body: h('div', {},
    h('div', { class: 'note', text: '每一次通过/驳回/撤回/递补/改表单都在这里留痕，含操作人、时间与原因，对应讨论区「谁改的、什么时候改的」诉求。' }),
    table([
      { label: '时间', get: (x) => x.created_at },
      { label: '操作', get: (x) => badge(x.action, x.action === 'approve' ? 'ok' : x.action === 'reject' ? 'bad' : '') },
      { label: '状态变化', get: (x) => `${x.fromLabel || '—'} → ${x.toLabel || '—'}` },
      { label: '操作人', get: (x) => x.operator || '—' },
      { label: '原因/说明', get: (x) => x.reason || '—' },
    ], d.list)),
}));

const auditTab = async (ctx) => {
  const d = await api.get('/contests/registrations', { contestId: ctx.id, size: 300 });
  const can = api.can('ct:approve');
  const showForm = (r) => formView(ctx, r);
  const act = (r, pass) => formModal({
    title: `${pass ? '通过' : '驳回'}报名 · ${r.teamName || (r.snapshot || []).map((s) => s.name).join('/') || '报名 #' + r.id}`,
    desc: `${pass ? '名额已满时会自动排到候补队列并保留位次，不用手动挪。' : '驳回必须写清缺什么，报名人会收到站内信并可改完重提。'}${Number(r.resubmit_count) ? `（该报名已第 ${r.resubmit_count} 次提交）` : ''}`,
    fields: [
      { name: 'reason', label: pass ? '备注（可选）' : '驳回原因', type: 'textarea', required: !pass, value: '' },
    ],
    onSubmit: async (v) => {
      const res = await api.post(`/contests/registrations/${r.id}/approve`, { pass, reason: v.reason || undefined });
      toast(pass ? `已通过${res.promoted ? '，候补递补 ' + res.promoted + ' 组' : ''}` : '已驳回，等待对方重提', pass ? 'ok' : 'warn');
      ctx.reload();
    },
  });
  const B = (text, cls, fn) => h('button', { class: 'btn btn-sm ' + (cls || ''), text, onclick: fn });
  const reasonForm = (title, desc, path, body, ok) => () => formModal({
    title,
    desc,
    fields: [
      { name: 'reason', label: '原因', type: 'textarea', required: body && body.reasonRequired !== false, value: (body && body.reasonDefault) || '' },
      body && body.withVoucher ? { name: 'voucher_no', label: '缴费凭证号' } : null,
    ].filter(Boolean),
    onSubmit: async (v) => {
      const x = await api.post(path, { ...body, reason: v.reason, voucher_no: v.voucher_no });
      toast(ok(x), 'ok');
      ctx.reload();
    },
  });
  const opBtns = (r) => {
    if (can) {
      if (r.apply_status === 'pending') return h('span', {}, B('通过', 'primary', () => act(r, true)), B('驳回', 'danger', () => act(r, false)));
      if (r.apply_status === 'waitlist') return h('span', {}, B('特批转正', '', reasonForm('候补特批转正', '越过名额上限直接给资格，必须留原因，事后要能在留痕里查到。', `/contest-registrations/${r.id}/promote`, {}, (x) => `已特批转正（名额 ${x.used}/${x.quota}）`)));
      if (r.apply_status === 'approved') return h('span', {}, B('取消资格', 'danger', reasonForm('取消已通过资格', '取消会释放名额并自动递补候补第 1 位，请务必写原因。', `/contests/registrations/${r.id}/approve`, { pass: false }, (x) => `已取消，递补 ${x.promoted} 组`)));
      if (r.apply_status === 'rejected') return h('span', {}, B('改完重提', 'primary', reasonForm('重新提交报名', '重提按当前字段模板重新校验，缺必填会被拦下（40210）。', `/contest-registrations/${r.id}/resubmit`, { withVoucher: true, reasonRequired: false }, (x) => `已第 ${x.resubmitCount} 次重提，校验通过 ${x.filled} 项`)));
      return h('span', { class: 'muted', text: '—' });
    }
    if (r.apply_status === 'rejected') return h('span', {}, B('改完重提', 'primary', reasonForm('重新提交报名', '重提按当前字段模板重新校验，缺必填会被拦下（40210）。', `/contest-registrations/${r.id}/resubmit`, { withVoucher: true }, (x) => `已第 ${x.resubmitCount} 次重提`)));
    if (['pending', 'waitlist', 'approved'].includes(r.apply_status)) return h('span', {}, B('撤回', '', reasonForm('撤回报名', '已通过的撤回必须写原因，名额会顺延给候补第一位。', `/contest-registrations/${r.id}/withdraw`, { reasonRequired: r.apply_status === 'approved' }, (x) => `已撤回${(x.promoted || []).length ? '，递补 ' + x.promoted.length + ' 组' : ''}`)));
    return h('span', { class: 'muted', text: '—' });
  };
  return card('报名审核', [
    h('div', { class: 'bar', style: 'margin-bottom:12px' },
      h('span', { class: 'note', text: `共 ${d.total} 条 · 表单字段与脱敏结果一并展示；身份证/手机号只在明文导出时可见。` }),
      h('span', { class: 'grow' }),
      can ? h('button', { class: 'btn btn-sm', text: '候补递补一次', onclick: async () => { const r = await api.post(`/contests/${ctx.id}/waitlist/promote`, { limit: 10 }); toast(`本次递补 ${r.promoted.length} 组`, 'ok'); ctx.reload(); } }) : null),
    table([
      { label: 'ID', get: (r) => r.id, align: 'right' },
      { label: '对象', get: (r) => r.teamName || (r.snapshot || []).map((s) => s.name).join('/') || (r.member_id ? `会员 #${r.member_id}` : '—') },
      { label: '组别', get: (r) => r.divisionLabel || '—' },
      { label: '状态', get: (r) => badge(r.statusLabel || api.dictLabel('ct_reg_status', r.apply_status), r.apply_status === 'approved' ? 'ok' : r.apply_status === 'rejected' ? 'bad' : r.apply_status === 'waitlist' ? 'warn' : '') },
      { label: '候补位', get: (r) => (r.apply_status === 'waitlist' ? h('b', { text: '#' + (r.waitlist_pos || '-') }) : '—'), align: 'right' },
      { label: '报名表', get: (r) => btn('查看', '', () => showForm(r)) },
      { label: '费/凭证', get: (r) => h('span', { class: 'muted', text: `${money(r.fee_amount)}${Number(r.fee_paid) ? ' 已缴' : ' 未缴'}${r.voucher_no ? ' · ' + r.voucher_no : ''}` }) },
      { label: '重提', get: (r) => (Number(r.resubmit_count) ? `第 ${r.resubmit_count} 次` : '—') },
      { label: '留痕', get: (r) => h('button', { class: 'btn btn-sm', text: '流水', onclick: () => histModal(r) }) },
      { label: '操作', get: (r) => opBtns(r) },
    ], d.list),
  ]);
};

/* --------------------------------------------------- ④ 名额与候补队列 */

const waitlistTab = async (ctx) => {
  const d = await api.get(`/contests/${ctx.id}/waitlist`);
  const can = api.can('ct:approve');
  return card('名额与候补队列', [
    kv([['入选名额', `${d.quota} 组`], ['已用名额', `${d.approved} 组`], ['候补人数', `${d.total} 组`], ['队列口径', '按递补顺序，名额空出即自动转正']]),
    h('div', { class: 'bar', style: 'margin:10px 0' },
      h('span', { class: 'note', text: '递补是幂等的：多按几次也不会把同一个人提两遍（留痕里能查）。' }),
      h('span', { class: 'grow' }),
      can ? h('button', { class: 'btn primary btn-sm', text: '按空位递补', onclick: async () => { const r = await api.post(`/contests/${ctx.id}/waitlist/promote`, { limit: 10 }); toast(`递补 ${r.promoted.length} 组`, 'ok'); ctx.reload(); } }) : null),
    table([
      { label: '位次', get: (r) => h('b', { text: '#' + (r.waitlist_pos || '-') }), align: 'right' },
      { label: '对象', get: (r) => r.team_name || r.names || (r.member_id ? `会员 #${r.member_id}` : '—') },
      { label: '组别', get: (r) => (r.division ? api.dictLabel('ct_division', r.division) : '—') },
      { label: '提交时间', get: (r) => r.created_at },
      { label: '报名表', get: (r) => (Object.keys(r.formData || {}).length ? btn('查看', '', () => formView(ctx, r)) : '—') },
      { label: '操作', get: (r) => (can ? h('button', { class: 'btn btn-sm', text: '特批转正', onclick: () => formModal({ title: '候补特批转正', desc: '越位转正需留原因，用于替补受伤/临时增补名额。', fields: [{ name: 'reason', label: '原因', type: 'textarea', required: true }], onSubmit: async (v) => { const x = await api.post(`/contest-registrations/${r.id}/promote`, v); toast(`已转正（名额 ${x.used}/${x.quota}）`, 'warn'); ctx.reload(); } }) }) : '—') },
    ], d.list),
  ]);
};

/* --------------------------------------------------- ⑤ 组别与团体总分 */

const divisionTab = async (ctx) => {
  const [dv, ts] = await Promise.all([api.get(`/contests/${ctx.id}/divisions`), api.get(`/contests/${ctx.id}/team-scores`)]);
  const can = api.can('ct:result');
  return h('div', {},
    card('组别分布（报名 + 成绩口径）', [
      h('div', { class: 'note', text: dv.configured.length ? `本赛事开放组别：${dv.configured.map((x) => x.label).join('、')}` : '本赛事未限定组别，报名可留空。' }),
      table([
        { label: '组别', get: (r) => (r.enabled ? r.divisionLabel : h('span', {}, r.divisionLabel, badge('未开放', 'warn'))) },
        { label: '报名', get: (r) => r.registrations || 0, align: 'right' },
        { label: '参赛人数', get: (r) => r.people || 0, align: 'right' },
        { label: '平均分', get: (r) => (r.avgScore === null || r.avgScore === undefined ? '—' : r.avgScore), align: 'right' },
        { label: '最高分', get: (r) => (r.topScore === null || r.topScore === undefined ? '—' : r.topScore), align: 'right' },
        { label: '奖牌', get: (r) => r.medals || 0, align: 'right' },
      ], dv.list),
    ]),
    card('团体总分（按队 × 组别累加，校内排名）', [
      h('div', { class: 'bar', style: 'margin-bottom:12px' },
        h('span', { class: 'note', text: '团体分取该队已录入的个人成绩累加；没有个人成绩的队会被跳过并提示（40223）。' }),
        h('span', { class: 'grow' }),
        can ? h('button', { class: 'btn primary btn-sm', text: '重算团体总分', onclick: async () => { const r = await api.post(`/contests/${ctx.id}/team-scores/compute`, {}); toast(`已写入 ${r.written} 条`, 'ok'); ctx.reload(); } }) : null),
      table([
        { label: '名次', get: (r) => r.rank_in_school, align: 'right' },
        { label: '队伍', get: (r) => r.team_name || `队伍 #${r.team_id}` },
        { label: '组别', get: (r) => r.divisionLabel },
        { label: '个人分合计', get: (r) => Number(r.total_score || 0), align: 'right' },
        { label: '加分', get: (r) => Number(r.bonus || 0), align: 'right' },
        { label: '最终', get: (r) => h('b', { text: String(Number(r.final_score || 0)) }), align: 'right' },
        { label: '全国名次', get: (r) => (can ? h('button', { class: 'btn btn-sm', text: r.rank_national ? `#${r.rank_national}` : '录入', onclick: () => formModal({ title: '录入团体外部成绩', desc: '主办方官网公布的全队名次与奖项，人工填，不做抓取。', fields: [{ name: 'rank_national', label: '全国名次', type: 'number' }, { name: 'school', label: '代表学校' }, { name: 'bonus', label: '加分', type: 'number', step: '0.1' }, { name: 'note', label: '备注', type: 'textarea' }], onSubmit: async (v) => { await api.post(`/contest-team-scores/${r.id}`, v); toast('已保存', 'ok'); ctx.reload(); } }) }) : (r.rank_national ? '#' + r.rank_national : '—')) },
      ], ts.list),
    ]));
};

/* --------------------------------------------------- ⑥ 名单导出 */

const exportTab = async (ctx) => {
  const d = await api.get(`/contests/${ctx.id}/export-columns`);
  return card('参赛名单导出', [
    kv([['内置列', d.builtin.join(' / ')], ['自定义字段', d.custom.length ? d.custom.map((x) => x.label + (x.sensitive ? '（脱敏）' : '')).join(' / ') : '（本赛事未配置自定义字段）'], ['脱敏说明', '默认脱敏导出；明文导出需要 ct:export 权限并写入操作审计']]),
    h('div', { class: 'bar', style: 'margin-top:12px' },
      d.templates.map((t) => h('button', {
        class: 'btn btn-sm', text: `下载 · ${t.label}`,
        onclick: () => api.download(`/contests/${ctx.id}/registrations/export`, { template: t.code }),
      })),
      api.can('ct:export') ? h('button', { class: 'btn btn-sm danger', text: '明文导出（含证件号）', onclick: () => confirmBox('明文 CSV 含身份证与手机号，仅用于向主办方报送，导出记录会进审计日志，确认继续？', () => api.download(`/contests/${ctx.id}/registrations/export`, { template: 'official', plain: 1 })) }) : null),
    h('div', { class: 'note', text: '导出状态范围默认为「已通过 + 待审 + 候补」，可在链接后加 status=approved 只导已通过名单。' }),
  ]);
};

/* --------------------------------------------------- ⑦ 外出与差旅 */

const tripTab = async (ctx) => {
  const d = await api.get(`/contests/${ctx.id}/trips`);
  const regs = await api.get('/contests/registrations', { contestId: ctx.id, applyStatus: 'approved', size: 200 });
  const opts = await memberOpts();
  const edit = (t) => formModal({
    title: t ? `编辑行程 · #${t.id}` : '登记外出参赛行程',
    desc: '校外比赛的安全前置：领队、紧急联系人、交通与住宿、保险，缺紧急联系人不给提交（40226）。',
    fields: [
      { name: 'leader_member_id', label: '领队', type: 'select', options: opts, required: !t, value: t ? t.leader_member_id : '' },
      { name: 'registration_id', label: '关联报名', type: 'select', value: t ? t.registration_id || '' : '', options: [{ value: '', label: '（不关联）' }].concat(regs.list.map((r) => ({ value: r.id, label: `#${r.id} ${r.teamName || (r.snapshot || []).map((s) => s.name).join('/')}` }))) },
      { name: 'depart_date', label: '出发日期', type: 'date', required: true, value: t ? t.depart_date : '' },
      { name: 'return_date', label: '返程日期', type: 'date', required: true, value: t ? t.return_date : '' },
      { name: 'transport', label: '交通方式', type: 'select', options: () => dopts('ct_transport'), value: t ? t.transport : 'rail' },
      { name: 'transport_no', label: '车次/航班', value: t ? t.transport_no || '' : '' },
      { name: 'hotel', label: '住宿', value: t ? t.hotel || '' : '' },
      { name: 'room_plan', label: '分房方案', value: t ? t.room_plan || '' : '' },
      { name: 'gather_info', label: '集合信息', value: t ? t.gather_info || '' : '', placeholder: '南门 07:30 集合' },
      { name: 'insurance_company', label: '保险承保方', value: t ? t.insurance_company || '' : '' },
      { name: 'insurance_no', label: '保单号', value: t ? t.insurance_no || '' : '' },
      { name: 'emergency_contact', label: '紧急联系人', required: true, value: t ? t.emergency_contact : '' },
      { name: 'emergency_phone', label: '紧急联系电话', required: true, value: t ? t.emergency_phone : '', placeholder: '11 位手机号' },
      { name: 'member_ids', label: '随行队员', type: 'multiselect', options: opts, value: t ? t.member_ids || [] : [], full: true },
      { name: 'budget_amount', label: '预算（元）', type: 'number', step: '0.01', value: t ? t.budget_amount : 0 },
      { name: 'note', label: '备注', type: 'textarea', value: t ? t.note || '' : '' },
    ],
    onSubmit: async (v) => {
      if (t) await api.patch(`/contest-trips/${t.id}`, v);
      else await api.post(`/contests/${ctx.id}/trips`, v);
      toast(t ? '行程已更新' : '行程已登记', 'ok');
      ctx.reload();
    },
  });
  return card('外出参赛与行程审批', [
    h('div', { class: 'bar', style: 'margin-bottom:12px' },
      h('span', { class: 'note', text: '流程：登记 → 主席/副会长审批 → 参赛 → 归来销假（回填实际花费，差额进报销台账）。' }),
      h('span', { class: 'grow' }),
      h('button', { class: 'btn primary btn-sm', text: '登记行程', onclick: () => edit(null) })),
    table([
      { label: 'ID', get: (r) => r.id, align: 'right' },
      { label: '领队', get: (r) => r.leader_name || `#${r.leader_member_id}` },
      { label: '出行/返程', get: (r) => `${r.depart_date} ~ ${r.return_date}（${r.days || '-'} 天）` },
      { label: '交通', get: (r) => `${r.transportLabel || '—'}${r.transport_no ? ' ' + r.transport_no : ''}` },
      { label: '住宿/集合', get: (r) => h('span', { class: 'muted', text: [r.hotel, r.gather_info].filter(Boolean).join(' · ') || '—' }) },
      { label: '紧急联系', get: (r) => `${r.emergency_contact} ${String(r.emergency_phone || '').replace(/(\d{3})\d{4}(\d{4})/, '$1****$2')}` },
      { label: '保险', get: (r) => h('span', { class: 'muted', text: [r.insurance_company, r.insurance_no].filter(Boolean).join(' ') || '未填' }) },
      { label: '预算/实销', get: (r) => `${Number(r.budget_amount || 0)} / ${r.settle_amount === null || r.settle_amount === undefined ? '—' : Number(r.settle_amount)}` },
      { label: '状态', get: (r) => badge(r.statusLabel || api.dictLabel('ct_trip_status', r.approve_status), r.approve_status === 'approved' ? 'ok' : r.approve_status === 'pending' ? 'warn' : r.approve_status === 'rejected' ? 'bad' : '') },
      { label: '操作', get: (r) => h('span', {},
        api.can('ct:trip') && r.approve_status === 'pending' ? h('button', { class: 'btn btn-sm primary', text: '批准', onclick: () => confirmBox('批准该队外出参赛？', async () => { await api.post(`/contest-trips/${r.id}/approve`, { pass: true }); toast('已批准', 'ok'); ctx.reload(); }) }) : null,
        api.can('ct:trip') && r.approve_status === 'pending' ? h('button', { class: 'btn btn-sm danger', text: '驳回', onclick: () => formModal({ title: '驳回外出申请', fields: [{ name: 'reason', label: '驳回原因', type: 'textarea', required: true }], onSubmit: async (v) => { await api.post(`/contest-trips/${r.id}/approve`, { pass: false, reason: v.reason }); toast('已驳回', 'warn'); ctx.reload(); } }) }) : null,
        api.can('ct:trip') && r.approve_status === 'approved' ? h('button', { class: 'btn btn-sm', text: '销假', onclick: () => formModal({ title: '归来销假', desc: '填写实际花费，与预算差额会自动进入报销对账口径。', fields: [{ name: 'settle_amount', label: '实际花费（元）', type: 'number', step: '0.01' }, { name: 'note', label: '说明', type: 'textarea' }], onSubmit: async (v) => { await api.post(`/contest-trips/${r.id}/finish`, v); toast('已销假', 'ok'); ctx.reload(); } }) }) : null,
        h('button', { class: 'btn btn-sm', text: '编辑', onclick: () => edit(r) })) },
    ], d.list),
  ]);
};

/* --------------------------------------------------- ⑧ 材料与缴费 */

const docTab = async (ctx) => {
  const [docs, fee] = await Promise.all([api.get(`/contests/${ctx.id}/docs`), api.can('ct:fee:read') ? api.get(`/contests/${ctx.id}/fee-audit`) : Promise.resolve(null)]);
  const opts = await memberOpts();
  const canTrip = api.can('ct:trip');
  return h('div', {},
    card('参赛材料归档与核验', [
      h('div', { class: 'bar', style: 'margin-bottom:12px' },
        h('span', { class: 'note', text: docs.stats.map((s) => `${s.label} ${s.count}`).join(' · ') }),
        h('span', { class: 'grow' }),
        h('button', { class: 'btn primary btn-sm', text: '登记材料', onclick: () => formModal({
          title: '登记参赛材料',
          desc: '可一次给多名队员登记同一类材料（重复的自动跳过，不报错）。',
          fields: [
            { name: 'doc_type', label: '材料类型', type: 'select', options: () => dopts('ct_doc_type'), required: true },
            { name: 'name', label: '材料名称', required: true, placeholder: '如：报名表截图 / 学生证照片' },
            { name: 'member_id', label: '归属会员', type: 'select', options: opts, hint: '个人材料必填；全队统一材料可留空' },
            { name: 'ref', label: '存放位置/链接', placeholder: '网盘地址或附件编号' },
            { name: 'need_submit_official', label: '需提交主办方', type: 'checkbox' },
            { name: 'remark', label: '备注', type: 'textarea' },
          ],
          onSubmit: async (v) => { const r = await api.post(`/contests/${ctx.id}/docs`, { rows: [v] }); toast(`新增 ${r.created.length} 份${r.skipped.length ? '，重复跳过 ' + r.skipped.length + ' 份' : ''}`, 'ok'); ctx.reload(); } }),
        })),
      table([
        { label: '类型', get: (r) => r.typeLabel || api.dictLabel('ct_doc_type', r.doc_type) },
        { label: '材料', get: (r) => r.name },
        { label: '归属', get: (r) => r.member_name || '（全队）' },
        { label: '位置', get: (r) => h('span', { class: 'muted', text: r.ref || '—' }) },
        { label: '交主办方', get: (r) => badge(Number(r.need_submit_official) ? '需要' : '不需要', Number(r.need_submit_official) ? 'warn' : '') },
        { label: '核验', get: (r) => badge(Number(r.verified) ? `已核验（${r.verified_by || ''}）` : '未核验', Number(r.verified) ? 'ok' : 'warn') },
        { label: '操作', get: (r) => h('span', {},
          canTrip ? btn(Number(r.verified) ? '取消核验' : '核验通过', '', async () => { await api.post(`/contest-docs/${r.id}/verify`, { pass: !Number(r.verified) }); toast('已更新核验状态', 'ok'); ctx.reload(); }) : null,
          btn('删除', 'danger', () => confirmBox('删除该材料记录？已核验通过的材料会被拒绝（40228）。', async () => { await api.del(`/contest-docs/${r.id}`); toast('已删除', 'ok'); ctx.reload(); }))) },
      ], docs.list),
    ]),
    fee ? card('缴费对账（不做在线支付，只登记状态）', [
      statCards([
        { k: '应收合计', v: money(fee.due) },
        { k: '实收合计', v: money(fee.paid) },
        { k: '未收', v: money(fee.unpaidAmount) },
        { k: '已缴笔数', v: `${fee.paidCount}/${fee.approvedCount}` },
        { k: '凭证齐全率', v: fee.voucherRate === null ? '—' : fee.voucherRate + '%' },
        { k: '报销发生额', v: money(fee.reimburseTotal) },
      ]),
      h('div', { class: 'bar', style: 'margin:10px 0' },
        h('span', { class: 'note', text: fee.unpaidCount ? `还有 ${fee.unpaidCount} 笔已通过但未登记缴费，可勾选后批量登记。` : '已通过报名的缴费都已登记。' }),
        h('span', { class: 'grow' }),
        api.can('ct:fee:review') && fee.unpaidList.length ? h('button', {
          class: 'btn primary btn-sm', text: '批量登记缴费',
          onclick: () => formModal({
            title: '批量登记缴费',
            desc: '实收金额与应收不一致时必须写差额说明（40229），说明会进留痕。',
            fields: [
              { name: 'ids', label: '选择报名记录', type: 'multiselect', required: true, options: fee.unpaidList.map((x) => ({ value: x.id, label: `#${x.id} ${x.team_name || x.names || ''} ${money(x.fee)}` })), full: true },
              { name: 'amount', label: '实收合计（元）', type: 'number', step: '0.01' },
              { name: 'voucher_no', label: '转账凭证号/流水号' },
              { name: 'reason', label: '差额说明', type: 'textarea' },
            ],
            onSubmit: async (v) => { const r = await api.post(`/contests/${ctx.id}/fee-audit/mark`, v); toast(`已登记 ${r.count} 笔`, 'ok'); ctx.reload(); } }),
        }) : null),
      table([
        { label: '报名', get: (r) => `#${r.id} ${r.team_name || r.names || ''}` },
        { label: '费用', get: (r) => money(r.fee), align: 'right' },
        { label: '提交人', get: (r) => r.submitted_by || '—' },
      ], fee.unpaidList),
      fee.reimburse.length ? h('div', {}, h('div', { class: 'note', text: '报销发生额（按科目）：' }),
        table([{ label: '科目', get: (r) => r.item }, { label: '金额', get: (r) => money(r.amount), align: 'right' }, { label: '笔数', get: (r) => r.records, align: 'right' }, { label: '带票', get: (r) => `${r.withInvoice}/${r.records}` }], fee.reimburse)) : null,
    ]) : null);
};

/* --------------------------------------------------- ⑨ 催办提醒 */

const remindTab = async (ctx) => {
  let preview = null; let err = '';
  try {
    preview = await api.get(`/contests/${ctx.id}/remind-preview`);
  } catch (e) { err = e.message; }
  const scenes = await dopts('ct_remind_scene');
  return card('报名节点催办', [
    err ? h('div', { class: 'empty', text: err }) : h('div', {},
      kv([['报名截止', preview.deadline], ['距截止', `${preview.daysLeft} 天`], ['催办节点', preview.nodes.join(' / ') + ' 天'], ['命中节点', preview.hitNode.length ? preview.hitNode.join(', ') + ' 天节点' : '未命中', ]]),
      statCards([
        { k: '未报名会员', v: preview.targets.notRegistered },
        { k: '已通过未缴费', v: preview.targets.unpaid },
        { k: '缺材料会员', v: preview.targets.missingDoc },
      ])),
    h('div', { class: 'bar', style: 'margin-top:12px' },
      h('span', { class: 'note', text: '系统内没有定时器，催办靠这个按钮或外部 cron 调用；同一人同一节点只发一次（写 sys_remind_log 去重）。' }),
      h('span', { class: 'grow' }),
      api.can('ct:notice') ? h('button', {
        class: 'btn primary btn-sm', text: '立即扫描并催办',
        onclick: () => formModal({
          title: '催办扫描',
          desc: '默认只在「距截止 ≤ 节点天数」时发送；不在窗口内可勾「忽略窗口」手动补发（节点标记为 manual）。',
          fields: [
            { name: 'scenes', label: '催办场景', type: 'multiselect', options: scenes, value: ['contest_reg', 'contest_pay', 'contest_doc'] },
            { name: 'ignore_window', label: '忽略催办窗口（手动补发）', type: 'checkbox' },
          ],
          onSubmit: async (v) => {
            const r = await api.post(`/contests/${ctx.id}/reminders/scan`, { scenes: v.scenes, ignore_window: v.ignore_window ? 1 : 0 });
            if (r.reason) { toast(r.reason, 'warn'); return; }
            modal({ title: `催办结果（节点 ${r.node}）`, body: table([{ label: '场景', get: (x) => api.dictLabel('ct_remind_scene', x.scene) }, { label: '应发', get: (x) => x.targets, align: 'right' }, { label: '实发', get: (x) => x.sent, align: 'right' }, { label: '去重跳过', get: (x) => x.duplicated, align: 'right' }], Object.entries(r.scenes).map(([scene, x]) => ({ scene, ...x }))) });
            ctx.reload();
          },
        }),
      }) : null),
  ]);
};

/* --------------------------------------------------- ⑩ 我的报名 */

const mineTab = async (ctx) => {
  const d = await api.get('/my/registrations');
  if (!d.list.length) return h('div', { class: 'empty', text: d.note || '你还没有任何赛事报名记录。' });
  return card('我的报名与材料', [
    h('div', { class: 'note', text: '被驳回的可以在这里直接改完重提；已通过的想退赛请在这里撤回（名额会自动顺延给候补）。' }),
    table([
      { label: '赛事', get: (r) => `${r.contest_name}` },
      { label: '组别', get: (r) => r.divisionLabel || '—' },
      { label: '比赛日期', get: (r) => r.start_date || '—' },
      { label: '截止', get: (r) => r.deadline || '—' },
      { label: '状态', get: (r) => badge(r.statusLabel || api.dictLabel('ct_reg_status', r.status), r.status === 'approved' ? 'ok' : r.status === 'rejected' ? 'bad' : r.status === 'waitlist' ? 'warn' : '') },
      { label: '候补位', get: (r) => (r.status === 'waitlist' ? '#' + (r.waitlist_pos || '-') : '—') },
      { label: '驳回原因', get: (r) => h('span', { class: 'muted', text: r.reject_reason || '—' }) },
      { label: '字段填写', get: (r) => `${r.filledFields} 项` },
      { label: '材料', get: (r) => (r.docs || []).map((x) => `${x.name}${Number(x.verified) ? '✓' : '⏳'}`).join(' / ') || '未上传' },
      { label: '缴费', get: (r) => `${money(r.fee_amount)}${Number(r.fee_paid) ? ' 已缴' : ' 未缴'}${r.voucher_no ? '（' + r.voucher_no + '）' : ''}` },
      { label: '操作', get: (r) => h('span', {},
        r.canResubmit ? h('button', { class: 'btn btn-sm primary', text: '改完重提', onclick: () => formModal({ title: `重新提交 · ${r.contest_name}`, desc: '重提会按当前字段模板重新校验，缺必填项会被拦下（40210）。', fields: [{ name: 'reason', label: '补充说明', type: 'textarea', required: true }, { name: 'voucher_no', label: '缴费凭证号' }], onSubmit: async (v) => { const x = await api.post(`/contest-registrations/${r.id}/resubmit`, v); toast(`已第 ${x.resubmitCount} 次重提，校验通过 ${x.filled} 项`, 'ok'); ctx.reload(); } }) }) : null,
        ['pending', 'waitlist', 'approved'].includes(r.status) ? h('button', { class: 'btn btn-sm', text: '撤回', onclick: () => formModal({ title: `撤回报名 · ${r.contest_name}`, desc: '已通过的撤回必须写原因，名额会顺延给候补第一位。', fields: [{ name: 'reason', label: '撤回原因', type: 'textarea', required: r.status === 'approved' }], onSubmit: async (v) => { const x = await api.post(`/contest-registrations/${r.id}/withdraw`, v); toast(`已撤回${(x.promoted || []).length ? '，递补 ' + x.promoted.length + ' 组' : ''}`, 'ok'); ctx.reload(); } }) }) : null,
        r.status === 'waitlist' ? h('span', { class: 'muted', text: '排队中' }) : null) },
    ], d.list),
  ]);
};

export default { nxcgov };
