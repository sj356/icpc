/**
 * 组队治理台 #/teamgov
 * 对应学习通主题讨论 8「8、组队管理」38 条回复（第 37~1 楼）收敛出的功能，后端 src/modules/teamgov.js，
 * 接口前缀 /api/teamgov，迁移 src/migrations/009_team.sql。
 *
 *   ① 概览与边界：队伍/申请/调整/评估/档案/排名/资格一屏；暂缓清单（性格匹配、默契度、AI 推荐、抓榜）
 *      与剔除清单（FR-TEAM-005 训练功能复用 trn_ / camp_ / ms_ 前缀表，本域只给只读边界视图）
 *   ② 能力评估：可配置五维模型（权重合计必须 1）+ 客观数据自动算 + 教练人工补录复核 + 版本历史/成长趋势
 *      + 个人能力报告（Markdown/CSV）+ 人×维度能力矩阵
 *   ③ 队员信息：年级/专业/意向分工/可训练时段/优势短板/目标，按可见范围隐藏手机号
 *   ④ 组队申请：发起 → 邀请 → 队员在线确认 → 老师审核 → 生成队伍编号并锁定
 *   ⑤ 调整审批：换人/退队/补位/拆分/重组/换队长，队长一审 + 管理员二审，原因必填、前后结构留痕
 *   ⑥ 队伍档案：学期快照（成员/训练/竞赛/目标赛事）+ 版本对比 + 全周期
 *   ⑦ 排名与资格：六维加权出榜（竞赛/刷题/正确率/稳定性/出勤/评估）+ 升降历史 + 按排名自动筛资格并人工调整
 *
 * 边界：队伍 CRUD、加人、分工、互补度推荐仍走 #/teams（原有 team.js）；训练与竞赛数据全部来自训练域/集训域，
 * 本视图不重复录入。权限显隐：team:read 可看，team:update 维护与档案，team:approve 审核/执行，
 * team:rank 排名与资格，team:apply 申请与调整单（学员自助）。
 */
import * as api from '../api.js';
import { h, clear, card, table, badge, statusBadge, kv, modal, formModal, confirmBox, toast, statCards, barList, radarChart, pct } from '../ui.js';

const can = api.can;
const today = () => new Date().toISOString().slice(0, 10);
const num = (v) => (v === null || v === undefined || v === '' ? 0 : Number(v));
const j = (v, def) => {
  if (Array.isArray(v) || (v && typeof v === 'object')) return v;
  if (typeof v === 'string' && v.trim()) { try { return JSON.parse(v); } catch (e) { return def === undefined ? [] : def; } }
  return def === undefined ? [] : def;
};
const btn = (text, cls, fn, cond) => (cond === false ? null : h('button', { class: 'btn btn-sm ' + (cls || ''), text, onclick: fn }));
const link = (text, href) => h('a', { href, text });
const pctv = (v) => (v === null || v === undefined || v === '' ? '-' : `${Math.round(Number(v) * 1000) / 10}%`);

let cacheMembers = null;
async function memberOpts() {
  if (!cacheMembers) {
    const d = await api.get('/members', { size: 300 });
    cacheMembers = (d.list || []).map((m) => ({ value: m.id, label: `${m.name}（${m.code || m.student_no || m.id}）` }));
  }
  return cacheMembers;
}
let cacheTeams = null;
async function teamOpts() {
  if (!cacheTeams) {
    const d = await api.get('/teams', { size: 100 });
    cacheTeams = (d.list || []).map((t) => ({ value: t.id, label: `${t.name}（${t.code}）` }));
  }
  return cacheTeams;
}

/* ------------------------------------------------------------------ 页面外壳 */

function shell(defs) {
  const bar = h('div', { class: 'tabs' });
  const holder = h('div');
  const hash = (typeof window !== 'undefined' && window.location && window.location.hash) || '';
  let cur = defs.find((d) => hash.includes(d.key)) || defs[0];
  const paint = async () => {
    [...bar.children].forEach((b, i) => b.classList.toggle('on', defs[i] === cur));
    clear(holder).appendChild(h('div', { class: 'bar' }, h('span', { class: 'spin' }), h('span', { class: 'muted', text: ' 加载中…' })));
    try {
      const n = await cur.render({ reload: paint, go: (k) => { cur = defs.find((d) => d.key === k) || cur; paint(); } });
      clear(holder);
      if (n instanceof Node) holder.appendChild(n);
    } catch (e) {
      clear(holder).appendChild(h('div', { class: 'empty', text: '加载失败：' + e.message }));
    }
  };
  defs.forEach((d) => bar.appendChild(h('button', { class: 'tab', text: d.label, onclick: () => { cur = d; paint(); } })));
  paint();
  return h('div', {}, bar, holder);
}

/* ------------------------------------------------------------------ ① 概览与边界 */

async function renderOverview(ctx) {
  const [ov, df, bd] = await Promise.all([
    api.get('/teamgov/overview'), api.get('/teamgov/defer'), api.get('/teamgov/boundary'),
  ]);
  const stage = ov.apply_stage || {};
  return h('div', {},
    statCards([
      { k: '在册队伍', v: ov.teams, t: `活跃 ${ov.active_teams} · 已锁定 ${ov.locked_teams}` },
      { k: '未组队会员', v: ov.teamless_members, t: `最大席位 ${ov.max_seats} 人/队`, tone: ov.teamless_members > 0 ? 'warn' : '' },
      { k: '待审组队申请', v: stage.待审核 || 0, t: `邀请中 ${stage.邀请中 || 0} · 已建队 ${stage.已建队 || 0}` },
      { k: '待审调整单', v: ov.changes_pending, t: `已通过待执行 ${ov.changes_approved}` },
      { k: '评估 / 待复核', v: `${ov.evals} / ${ov.eval_unreviewed}`, t: `已复核 ${ov.eval_reviewed}` },
      { k: '档案 / 已发布', v: `${ov.archives} / ${ov.archives_published}`, t: `资格方案 ${ov.quals}（已发布 ${ov.quals_published}）` },
    ]),
    h('div', { class: 'grid' },
      card(`本期学期：${ov.term_code}`, [
        barList(Object.entries(stage).map(([k, v]) => ({ label: k, value: v, tone: k === '待审核' ? 'warn' : '' }))),
        h('div', { class: 'note', text: '申请流转：发起 → 邀请 → 队员在线确认 → 老师审核 → 生成队伍编号并锁定（33/10/16 楼）。' }),
      ], { sub: '申请阶段' }),
      card('讨论区明确不做 / 暂缓', [
        table([
          { label: '条目', width: '30%', nowrap: false, get: (r) => r.item },
          { label: '理由', nowrap: false, get: (r) => r.reason || r.replacement },
          { label: '楼号', get: (r) => r.floors },
        ], [...(df.deferred || []).map((x) => ({ ...x, kind: '暂缓' })), ...(df.removed || []).map((x) => ({ ...x, kind: '剔除' }))], { empty: '无' }),
        h('div', { class: 'note', text: '剔除项都有替代实现，见下方边界视图；不另建第二套训练/竞赛数据。' }),
      ], { sub: `${(df.deferred || []).length} 暂缓 / ${(df.removed || []).length} 剔除` })),
    card('FR-TEAM-005 边界视图（训练与成绩全部只读引用）', [
      table([
        { label: '队伍', get: (r) => `${r.team_name}（${r.code}）` },
        { label: '成员', nowrap: false, get: (r) => (r.members || []).join('、') },
        { label: '本队训练任务', align: 'right', get: (r) => r.own_tasks },
        { label: '关联集训任务', align: 'right', get: (r) => r.camp_tasks },
        { label: '竞赛成绩', align: 'right', get: (r) => r.contest_results },
        { label: '模拟卷', align: 'right', get: (r) => r.mock_papers },
        { label: '详情', get: (r) => link('训练记录 →', `#/teams?id=${r.team_id}`) },
      ], bd.items, { empty: '本学期还没有队伍' }),
      h('div', { class: 'note', text: bd.note }),
    ], { sub: `${bd.items.length} 支队伍`, actions: btn('刷新', '', ctx.reload) }));
}

/* ------------------------------------------------------------------ ② 能力评估 */

async function renderEvals(ctx) {
  const models = await api.get('/teamgov/eval-models');
  const canU = can('team:update');
  const box = h('div');

  const detail = async (r) => {
    const e = await api.get(`/teamgov/evals/${r.id}`);
    const body = h('div', {},
      radarChart(Object.values(e.dims).map((x) => ({ label: x.label, value: x.score }))),
      kv([['综合分', e.final_score], ['评级', e.rating], ['刷题', e.solved_count], ['正确率', pctv(e.accuracy)], ['优势', (e.strong_points || []).join('、') || '-'], ['短板', (e.weak_points || []).join('、') || '-']]),
      h('pre', { style: 'white-space:pre-wrap', text: JSON.stringify(e.objective, null, 2) }));
    modal({ title: `${e.member_name} · v${e.version_no}`, wide: true, body });
  };
  const history = async (r) => {
    const x = await api.get(`/teamgov/evals/${r.member_id}/history`);
    const body = h('div', {},
      kv([['版本数', x.versions], ['成长', x.growth === null ? '-' : x.growth]]),
      table([
        { label: '学期', key: 'term_code' },
        { label: '版本', get: (y) => 'v' + y.version_no },
        { label: '分数', align: 'right', key: 'score' },
        { label: '评级', key: 'rating' },
      ], x.trend || []));
    modal({ title: `${x.member_name} 评估历史`, wide: true, body });
  };

  const draw = async () => {
    const d = await api.get('/teamgov/evals', { size: 50 });
    const tableEl = table([
      { label: '队员', get: (r) => r.member_name },
      { label: '版本', get: (r) => `v${r.version_no}` },
      { label: '综合分', align: 'right', get: (r) => r.final_score },
      { label: '评级', get: (r) => badge(r.rating || '-', r.rating === 'A' ? 'ok' : r.rating === 'D' ? 'danger' : '') },
      { label: '五维', nowrap: false, get: (r) => Object.values(r.dims || {}).map((x) => `${x.label} ${x.score}`).join(' / ') },
      { label: '来源', get: (r) => r.source_label },
      { label: '状态', get: (r) => statusBadge(r.status, r.status_label) },
      { label: '操作', width: '210px', nowrap: false, get: (r) => h('span', {},
        btn('详情', '', () => detail(r)),
        canU ? btn('复核', 'primary', () => review(r)) : null,
        canU && r.status !== 'archived' ? btn('存档', '', () => archive(r)) : null,
        btn('历史', '', () => history(r))) },
    ], d.list, { empty: '还没有评估，点「生成评估」' });
    clear(box).appendChild(card(`评估列表（v${d.latest_version}）`, [tableEl], { sub: `学期 ${d.term_code}`, actions: actions() }));
  };

  const review = (r) => formModal({
    title: `复核 ${r.member_name} v${r.version_no}`,
    fields: [
      { name: 'dims', label: '人工维度分（JSON，键为维度代码）', type: 'json', value: Object.fromEntries(Object.entries(r.dims || {}).map(([k, v]) => [k, v.score])) },
      { name: 'note', label: '复核说明', type: 'textarea' },
    ],
    onSubmit: async (v) => { await api.post(`/teamgov/evals/${r.id}/review`, { pass: true, dims: v.dims, note: v.note }); toast('已复核', 'ok'); draw(); },
  });
  const archive = (r) => confirmBox('存档后该版本作为组队依据固化，不能再改。', async () => {
    await api.post(`/teamgov/evals/${r.id}/archive`, {}); toast('已存档', 'ok'); draw();
  });
  const matrix = async () => {
    const m = await api.get('/teamgov/eval-matrix');
    const cols = (m.columns || []).map((c) => ({ label: c.label, align: 'right', get: (r) => (r.scores || {})[c.code] }));
    modal({ title: '能力矩阵（人 × 维度）', wide: true, body: table([{ label: '队员', key: 'member_name' }, ...cols, { label: '综合', align: 'right', key: 'score' }, { label: '评级', key: 'rating' }], m.items) });
  };
  const actions = () => (canU ? [
    btn('生成评估', 'primary', () => formModal({
      title: '批量生成能力评估', desc: '按固定权重从刷题、正确率、竞赛成绩等客观数据自动算；生成后为草稿，需复核。',
      fields: [
        { name: 'memberIds', label: '指定会员（留空=全部在册会员）', type: 'multiselect', options: memberOpts },
        { name: 'limit', label: '最多生成人数', type: 'number', value: 50 },
      ],
      onSubmit: async (v) => { const r = await api.post('/teamgov/evals/compute', v); toast(`已生成 ${r.computed} 条`, 'ok'); draw(); },
    })),
    btn('能力矩阵', '', matrix),
  ] : null);

  draw();

  return h('div', {},
    card('能力模型（维度与权重固定下来，合计必须 1）', [
      table([
        { label: '模型', get: (r) => r.name },
        { label: '学期', get: (r) => r.term_code || '通用' },
        { label: '维度', nowrap: false, get: (r) => (r.dims || []).map((d) => `${d.label} ${d.weight}`).join(' / ') },
        { label: '权重和', align: 'right', get: (r) => r.weight_sum },
        { label: '启用', get: (r) => (r.enabled ? badge('启用中', 'ok') : badge('停用')) },
        { label: '操作', get: (r) => (canU ? btn(r.enabled ? '停用' : '启用', '', async () => { await api.post(`/teamgov/eval-models/${r.id}/enabled`, { enabled: !r.enabled }); toast('已切换', 'ok'); ctx.reload(); }) : null) },
      ], models.items, { empty: '无模型' }),
      h('div', { class: 'note', text: `默认五维：${(models.default_dims || []).map((d) => `${d.label} ${d.weight}`).join(' / ')}` }),
    ], {
      actions: canU ? btn('新建模型', 'primary', () => formModal({
        title: '新建能力模型', desc: '五个维度权重合计必须等于 1，否则后端 40292 拦截。',
        fields: [
          { name: 'name', label: '模型名称', required: true },
          { name: 'dims', label: '维度与权重（JSON）', type: 'json', value: (models.default_dims || []).map((d) => ({ code: d.code, label: d.label, weight: d.weight })) },
          { name: 'note', label: '说明', type: 'textarea' },
        ],
        onSubmit: async (v) => { await api.post('/teamgov/eval-models', v); toast('已新建', 'ok'); ctx.reload(); },
      })) : null,
    }),
    box);
}

/* ------------------------------------------------------------------ ③ 队员信息 */

async function renderProfiles(ctx) {
  const d = await api.get('/teamgov/profiles');
  const canU = can('team:apply') || can('team:update');
  return card(`队员个人信息（33 楼新增）`, [
    table([
      { label: '队员', get: (r) => r.member_name },
      { label: '年级/专业', get: (r) => `${r.grade || '-'} / ${r.major || '-'}` },
      { label: '意向分工', get: (r) => r.intent_role_label || '-' },
      { label: '可训练时段', nowrap: false, get: (r) => (r.time_slots || []).join('、') || '-' },
      { label: '优势 / 短板', nowrap: false, get: (r) => `${r.strengths || '-'} / ${r.weaknesses || '-'}` },
      { label: '目标', get: (r) => r.goal || '-' },
      { label: '可见范围', get: (r) => r.privacy_label },
      { label: '手机号', get: (r) => r.mobile },
      { label: '操作', get: (r) => canU ? btn('编辑', '', () => formModal({
        title: `编辑 ${r.member_name} 的信息`,
        fields: [{ name: 'grade', label: '年级', value: r.grade }, { name: 'major', label: '专业', value: r.major }, { name: 'intentRole', label: '意向分工', type: 'select', value: r.intent_role, options: () => api.dictOptions('team_role') }, { name: 'timeSlots', label: '可训练时段（逗号分隔）', value: (r.time_slots || []).join('，'), full: true }, { name: 'strengths', label: '优势', value: r.strengths }, { name: 'weaknesses', label: '短板', value: r.weaknesses }, { name: 'goal', label: '目标', value: r.goal }, { name: 'mobile', label: '手机号', value: r.mobile, hint: '格式 1[3-9]xxxxxxxxx' }, { name: 'privacy', label: '可见范围', type: 'select', value: r.privacy, options: () => api.dictOptions('team_profile_visibility') }],
        onSubmit: async (v) => { if (v.timeSlots) v.timeSlots = String(v.timeSlots).split(/[,，]/).map((s) => s.trim()).filter(Boolean); await api.req('PUT', `/teamgov/profile/${r.member_id}`, v); toast('已保存', 'ok'); ctx.reload(); },
      })) : null },
    ], d.items, { empty: '还没有队员填写个人信息' }),
    h('div', { class: 'note', text: `已填 ${d.total} 人，未填 ${d.unfilled} 人，因可见范围隐藏 ${d.hidden} 人；手机号按可见范围显示或隐藏。` }),
  ], { sub: d.term_code });
}

/* ------------------------------------------------------------------ ④ 组队申请 */

async function renderApplies(ctx) {
  const d = await api.get('/teamgov/applies', { size: 50 });
  const canA = can('team:apply');
  const canAp = can('team:approve');
  const reload = ctx.reload;

  const detail = async (r) => {
    const a = await api.get(`/teamgov/applies/${r.id}`);
    const body = h('div', {},
      kv([['队名', a.name], ['类型', a.team_type], ['目标赛事', a.goal_contest || '-'], ['理由', a.reason || '-'], ['状态', a.status_label], ['截止', a.confirm_deadline]]),
      table([
        { label: '队员', key: 'name' },
        { label: '席位', key: 'seat' },
        { label: '分工', get: (x) => x.role_label || x.role || '-' },
        { label: '确认', get: (x) => statusBadge(x.status, x.status_label) },
        { label: '时间', get: (x) => x.confirmed_at || '-' },
      ], a.confirms || []));
    modal({ title: `组队申请 ${a.code}`, wide: true, body });
  };
  const confirmForm = (r) => formModal({
    title: `确认入队 · ${r.name}`,
    fields: [
      { name: 'memberId', label: '本人会员', type: 'select', required: true, options: memberOpts },
      { name: 'pass', label: '同意', type: 'select', value: '1', options: [{ value: '1', label: '同意入队' }, { value: '0', label: '婉拒' }] },
      { name: 'reason', label: '婉拒原因（婉拒必填）', type: 'textarea' },
    ],
    onSubmit: async (v) => {
      await api.post(`/teamgov/applies/${r.id}/confirm`, { memberId: v.memberId, pass: v.pass === '1', reason: v.reason });
      toast('已提交', 'ok'); reload();
    },
  });
  const reviewForm = (r) => formModal({
    title: `审核组队申请 · ${r.name}`, desc: '至少 2 人已确认才能通过；通过后生成队伍编号并锁定队伍信息。',
    fields: [
      { name: 'pass', label: '结论', type: 'select', value: '1', options: [{ value: '1', label: '通过建队' }, { value: '0', label: '驳回' }] },
      { name: 'reason', label: '驳回原因（驳回必填）', type: 'textarea' },
      { name: 'note', label: '审核备注' },
    ],
    onSubmit: async (v) => {
      const x = await api.post(`/teamgov/applies/${r.id}/review`, { pass: v.pass === '1', reason: v.reason, note: v.note });
      toast(x.team_code ? `已建队 ${x.team_code}` : '已驳回', 'ok'); reload();
    },
  });
  const withdraw = (r) => confirmBox('撤回后待确认邀请全部作废。', async () => {
    await api.post(`/teamgov/applies/${r.id}/withdraw`, { reason: '发起人撤回' }); toast('已撤回', 'ok'); reload();
  });

  return card('组队申请与审批', [
    table([
      { label: '编号', get: (r) => r.code },
      { label: '队名', get: (r) => r.name },
      { label: '发起人 / 队长', nowrap: false, get: (r) => `${r.applicant_name || '-'} / ${r.captain_name || '-'}` },
      { label: '确认进度', get: (r) => `${r.accepted}/${(r.confirms || []).length}` },
      { label: '截止', get: (r) => (r.confirm_deadline || '').slice(0, 16) },
      { label: '状态', get: (r) => statusBadge(r.status, r.status_label) },
      { label: '操作', width: '250px', nowrap: false, get: (r) => h('span', {},
        btn('详情', '', () => detail(r)),
        canA && ['invited', 'partial'].includes(r.status) ? btn('确认/婉拒', '', () => confirmForm(r)) : null,
        canAp && ['all_confirmed', 'partial'].includes(r.status) ? btn('审核', 'primary', () => reviewForm(r)) : null,
        canA && !['formed', 'rejected', 'cancelled', 'expired'].includes(r.status) ? btn('撤回', '', () => withdraw(r)) : null) },
    ], d.list, { empty: '还没有组队申请' }),
    h('div', { class: 'note', text: '流程依据 33/10/16 楼：队员必须本人确认，人数上限 3 人，老师审核通过后锁定队伍信息。' }),
  ], {
    sub: `共 ${d.total} 条`,
    actions: canA ? [
      btn('发起组队', 'primary', () => formModal({
        title: '发起组队申请', desc: '队长可由发起人自任，或按能力评估排行推选（27 楼）。',
        fields: [
          { name: 'name', label: '队名', required: true },
          { name: 'applicantMemberId', label: '发起人', type: 'select', required: true, options: memberOpts },
          { name: 'captainMode', label: '队长产生方式', type: 'select', value: 'self', options: () => api.dictOptions('team_captain_mode') },
          { name: 'captainMemberId', label: '队长（邀请/指定时填）', type: 'select', options: memberOpts },
          { name: 'inviteMemberIds', label: '邀请队员（最多 2 人）', type: 'multiselect', options: memberOpts },
          { name: 'goalContest', label: '目标赛事' },
          { name: 'reason', label: '组队理由（互补点）', type: 'textarea' },
          { name: 'allowIncomplete', label: '允许人数不足先发起', type: 'checkbox' },
        ],
        onSubmit: async (v) => { await api.post('/teamgov/applies', { ...v, inviteMemberIds: v.inviteMemberIds || [] }); toast('已发起，等待队员确认', 'ok'); reload(); },
      })),
      btn('超时扫描', '', async () => { const r = await api.post('/teamgov/applies/expire-check', {}); toast(`扫描 ${r.scanned} 条，作废 ${r.expired} 条`, 'ok'); reload(); }),
    ] : null,
  });
}

/* ------------------------------------------------------------------ ⑤ 调整审批 */

async function renderChanges(ctx) {
  const d = await api.get('/teamgov/changes', { size: 50 });
  const canA = can('team:apply');
  const canAp = can('team:approve');
  const reload = ctx.reload;
  const diffBody = async (id) => {
    const x = await api.get(`/teamgov/changes/${id}/diff`);
    modal({ title: `调整单 ${x.change_no} · ${x.type_label}`, wide: true, body: h('div', {},
      kv([['队伍', x.team_name], ['状态', x.status_label], ['原因', x.reason]]),
      table([{ label: '调整前', get: (r) => `${r.name}（${r.role}）` }], x.before || []),
      table([{ label: '调整后', get: (r) => `${r.name}（${r.role}）` }], x.after || []),
      h('div', { class: 'note', text: `离开：${(x.out || []).map((m) => m.name).join('、') || '无'}；加入：${(x.in || []).map((m) => m.name).join('、') || '无'}；保留：${(x.kept || []).map((m) => m.name).join('、') || '无'}` })) });
  };
  const history = await api.get('/teamgov/change-history');
  return h('div', {},
    card('调整单（队长一审 + 管理员二审）', [
      table([
        { label: '单号', get: (r) => r.change_no },
        { label: '队伍', get: (r) => r.team_name },
        { label: '类型', get: (r) => r.type_label },
        { label: '原因', nowrap: false, get: (r) => r.reason },
        { label: '状态', get: (r) => statusBadge(r.status, r.status_label) },
        { label: '操作', width: '270px', nowrap: false, get: (r) => h('span', {},
          btn('差异', '', () => diffBody(r.id)),
          r.status === 'draft' ? btn('一审', 'primary', () => formModal({ title: `队长一审 · ${r.change_no}`, fields: [{ name: 'pass', label: '结论', type: 'select', value: '1', options: [{ value: '1', label: '同意' }, { value: '0', label: '驳回' }] }, { name: 'reason', label: '驳回原因（驳回必填）', type: 'textarea' }], onSubmit: async (v) => { await api.post(`/teamgov/changes/${r.id}/step`, { level: 'captain', pass: v.pass === '1', reason: v.reason }); toast('已一审', 'ok'); reload(); } })) : null,
          canAp && r.status === 'captain_ok' ? btn('二审', 'primary', () => formModal({ title: `管理员二审 · ${r.change_no}`, fields: [{ name: 'pass', label: '结论', type: 'select', value: '1', options: [{ value: '1', label: '同意' }, { value: '0', label: '驳回' }] }, { name: 'reason', label: '驳回原因（驳回必填）', type: 'textarea' }], onSubmit: async (v) => { await api.post(`/teamgov/changes/${r.id}/step`, { level: 'admin', pass: v.pass === '1', reason: v.reason }); toast('已二审', 'ok'); reload(); } })) : null,
          canAp && r.status === 'approved' ? btn('执行', 'primary', () => confirmBox('执行后立即变更队伍名单并通知相关队员，不可撤销。', async () => { const x = await api.post(`/teamgov/changes/${r.id}/execute`, {}); toast(`已执行：离开 ${(x.out || []).join('、') || '无'}，加入 ${(x.in || []).join('、') || '无'}`, 'ok'); reload(); })) : null) },
      ], d.list, { empty: '没有调整单' }),
      h('div', { class: 'note', text: '17 楼原话：调队、退队、重组都要走申请，队长与管理员两级审核，原因与前后队员结构全程留痕，杜绝私自换队。' }),
    ], {
      sub: `共 ${d.total} 条 · 待处理 ${d.pending}`,
      actions: canA ? btn('发起调整', 'primary', () => formModal({
        title: '发起队伍调整',
        fields: [
          { name: 'teamId', label: '队伍', type: 'select', required: true, options: teamOpts },
          { name: 'type', label: '调整类型', type: 'select', required: true, options: () => api.dictOptions('team_change_type') },
          { name: 'outMemberId', label: '退队/被换下的人（退队、换人时填）', type: 'select', options: memberOpts },
          { name: 'newCaptainId', label: '新队长（换队长时填）', type: 'select', options: memberOpts },
          { name: 'toMemberIds', label: '调整后名单（换人/补位/重组时填）', type: 'multiselect', options: memberOpts },
          { name: 'newTeamName', label: '新队名（拆分时填）' },
          { name: 'reason', label: '原因', type: 'textarea', required: true },
        ],
        onSubmit: async (v) => { await api.post('/teamgov/changes', { ...v, toMemberIds: v.toMemberIds || [] }); toast('已提交，等待队长一审', 'ok'); reload(); },
      })) : null,
    }),
    card('调整留痕（按队伍聚合）', [
      table([
        { label: '队伍', get: (r) => r.team_name },
        { label: '单号', get: (r) => r.change_no },
        { label: '类型', get: (r) => r.type_label },
        { label: '进出', nowrap: false, get: (r) => `出 ${(r.out || []).join('、') || '无'} / 进 ${(r.in || []).join('、') || '无'}` },
        { label: '审核链', get: (r) => r.reviewer || '-' },
        { label: '时间', get: (r) => (r.at || '').slice(0, 16) },
        { label: '原因', nowrap: false, get: (r) => r.reason },
      ], (history.by_team || []).flatMap((t) => t.records), { empty: '还没有已执行/驳回的调整记录' }),
    ], { sub: `${history.teams} 支队伍 / ${history.total} 条` }));
}

/* ------------------------------------------------------------------ ⑥ 队伍档案 */

async function renderArchives(ctx) {
  const d = await api.get('/teamgov/archives');
  const canU = can('team:update');
  const reload = ctx.reload;
  return card('队伍档案（成员 / 训练 / 竞赛 / 目标赛事）', [
    table([
      { label: '队伍', get: (r) => `${r.team_name}（${r.team_code}）` },
      { label: '版本', get: (r) => `v${r.version_no}` },
      { label: '快照日期', get: (r) => r.snapshot_date },
      { label: '成员数', align: 'right', get: (r) => r.member_count },
      { label: '目标赛事', nowrap: false, get: (r) => r.goal_contest || '-' },
      { label: '目标名次', get: (r) => r.target_rank || '-' },
      { label: '状态', get: (r) => statusBadge(r.status, r.status_label) },
      { label: '操作', width: '260px', nowrap: false, get: (r) => h('span', {},
        btn('详情', '', () => api.get(`/teamgov/archives/${r.id}`).then((a) => modal({ title: `${a.team_name} · v${a.version_no}`, wide: true, body: h('div', {},
          kv([['成员', (a.members || []).map((m) => m.name).join('、')], ['训练题量', (a.train || {}).solved], ['竞赛场次', (a.contest || {}).count], ['获奖', (a.contest || {}).medals], ['名次', (a.rank || {}).rank_no || '-'], ['目标赛事', a.goal_contest], ['全周期版本', (a.full_cycle || []).map((x) => `${x.term_code} v${x.version_no}`).join(' → ')]])) }))),
        btn('对比', '', () => api.get(`/teamgov/archives/${r.id}/compare`).then((x) => modal({ title: '档案版本对比', wide: true, body: h('div', {}, kv([['基线', `${x.base.term_code} v${x.base.version_no}`], ['当前', `${x.current.term_code} v${x.current.version_no}`], ['新增成员', (x.added || []).join('、') || '无'], ['移出成员', (x.removed || []).join('、') || '无'], ['训练题量差', `${x.train_diff.base} → ${x.train_diff.current}（${x.train_diff.delta >= 0 ? '+' : ''}${x.train_diff.delta}）`], ['竞赛差', `${x.contest_diff.base} → ${x.contest_diff.current}`], ['名次差', x.rank_diff.delta === null ? '-' : x.rank_diff.delta]])) })).catch((e) => toast(e.message, 'err'))),
        canU ? btn('目标', '', () => formModal({ title: '设定目标赛事', fields: [{ name: 'goalContest', label: '目标赛事', required: true, value: r.goal_contest }, { name: 'targetRank', label: '目标名次', value: r.target_rank }], onSubmit: async (v) => { await api.post(`/teamgov/archives/${r.id}/goal`, v); toast('已回写队伍', 'ok'); reload(); } })) : null,
        canU && r.status !== 'archived' ? btn('发布/归档', '', () => confirmBox('发布后同队旧 published 版本自动转 archived；归档后不可再改。', async () => { await api.post(`/teamgov/archives/${r.id}/publish`, { archive: r.status === 'published' }); toast('已更新', 'ok'); reload(); })) : null) },
    ], d.items, { empty: '还没有档案快照' }),
    h('div', { class: 'note', text: '训练与竞赛数字全部来自 trn_* / ct_result / ms_result，档案只做学期快照，不二次录入。' }),
  ], {
    sub: `${d.total} 份`,
    actions: canU ? btn('生成快照', 'primary', () => formModal({
      title: '生成队伍档案快照',
      fields: [{ name: 'teamId', label: '队伍', type: 'select', required: true, options: teamOpts }, { name: 'goalContest', label: '目标赛事' }, { name: 'targetRank', label: '目标名次' }, { name: 'publish', label: '生成后直接发布', type: 'checkbox' }, { name: 'note', label: '备注', type: 'textarea' }],
      onSubmit: async (v) => { const r = await api.post('/teamgov/archives/snapshot', v); toast(`已生成 v${r.version_no}`, 'ok'); reload(); },
    })) : null,
  });
}

/* ------------------------------------------------------------------ ⑦ 排名与资格 */

async function renderRanks(ctx) {
  const [ranks, batches, quals, plans, recs] = await Promise.all([
    api.get('/teamgov/ranks'), api.get('/teamgov/rank-batches'), api.get('/teamgov/quals'), api.get('/teamgov/plans').catch(() => ({ items: [] })), api.get('/teamgov/recommendations').catch(() => ({ items: [] })),
  ]);
  const canR = can('team:rank');
  const canU = can('team:update');
  const reload = ctx.reload;
  const w = (ranks.batch && ranks.batch.weights) || {};

  const qualList = async (r) => {
    const q = await api.get(`/teamgov/quals/${r.id}`);
    const body = h('div', {}, table([
      { label: '#', key: 'rank_no' },
      { label: '队伍', key: 'team_name' },
      { label: '自动判定', get: (x) => x.auto_label || '-' },
      { label: '最终判定', get: (x) => x.final_label || '-' },
      { label: '调整原因', nowrap: false, key: 'adjust_reason' },
    ], q.items || []));
    modal({ title: `${q.target_name} · 参赛资格名单`, wide: true, body });
  };
  const adjustForm = (r) => formModal({
    title: '人工调整资格',
    fields: [
      { name: 'teamId', label: '队伍', type: 'select', required: true, options: teamOpts },
      { name: 'finalResult', label: '最终判定', type: 'select', required: true, options: () => api.dictOptions('team_qual_result') },
      { name: 'reason', label: '原因', type: 'textarea', required: true },
    ],
    onSubmit: async (v) => { await api.post(`/teamgov/quals/${r.id}/adjust`, v); toast('已调整并通知队员', 'ok'); reload(); },
  });
  return h('div', {},
    card('六维排名榜', [
      table([
        { label: '#', get: (r) => r.rank_no },
        { label: '队伍', get: (r) => `${r.team_name}（${r.team_code}）` },
        { label: '综合分', align: 'right', get: (r) => r.score_total },
        { label: '竞赛', align: 'right', get: (r) => (r.parts || {}).contest },
        { label: '刷题', align: 'right', get: (r) => (r.parts || {}).solved },
        { label: '正确率', align: 'right', get: (r) => (r.parts || {}).accuracy },
        { label: '稳定性', align: 'right', get: (r) => (r.parts || {}).stability },
        { label: '出勤', align: 'right', get: (r) => (r.parts || {}).attendance },
        { label: '评估', align: 'right', get: (r) => (r.parts || {}).eval },
        { label: '升降', get: (r) => (r.delta === null || r.delta === undefined ? '-' : badge(r.delta > 0 ? `↑${r.delta}` : r.delta < 0 ? `↓${-r.delta}` : '持平', r.delta > 0 ? 'ok' : r.delta < 0 ? 'danger' : '')) },
        { label: '成员', nowrap: false, get: (r) => (r.members || []).join('、') },
      ], ranks.items, { empty: '还没有排名，点「计算排名」' }),
      h('div', { class: 'note', text: `权重：${Object.entries(w).map(([k, v]) => `${k} ${v}`).join(' / ')}（固定口径，不另设第二套统计）` }),
    ], {
      sub: ranks.batch ? `第 ${ranks.batch.batch_no} 批 · ${ranks.batch.computed_at}` : '尚未计算',
      actions: canR ? btn('计算排名', 'primary', () => confirmBox('按六维固定权重生成新批次，旧批次保留可对比。', async () => { const r = await api.post('/teamgov/ranks/compute', { note: '页面发起' }); toast(`第 ${r.batch_no} 批完成，共 ${r.teams} 队`, 'ok'); reload(); })) : null,
    }),
    card('排名批次与升降历史', [
      table([
        { label: '批次', get: (r) => `第 ${r.batch_no} 批` },
        { label: '计算时间', get: (r) => r.computed_at },
        { label: '队伍数', align: 'right', get: (r) => r.teams },
        { label: '冠军', get: (r) => r.champion },
        { label: '备注', nowrap: false, get: (r) => r.note },
      ], batches.items, { empty: '无批次' }),
    ], { sub: `${batches.total} 批` }),
    card('参赛资格方案（按排名自动筛 + 人工调整留痕）', [
      table([
        { label: '对象', get: (r) => r.target_name },
        { label: '批次', get: (r) => `第 ${r.batch_no} 批` },
        { label: '取前', align: 'right', get: (r) => r.cutoff_count },
        { label: '正选 / 候补', get: (r) => `${r.qualified} / ${r.backup}` },
        { label: '状态', get: (r) => statusBadge(r.status, r.status_label) },
        { label: '操作', width: '300px', nowrap: false, get: (r) => h('span', {},
          btn('名单', '', () => qualList(r)),
          canR && r.status !== 'locked' ? btn('重筛', '', async () => { await api.post(`/teamgov/quals/${r.id}/auto`, { backupCount: 2 }); toast('已重筛', 'ok'); reload(); }) : null,
          canR && r.status !== 'locked' ? btn('调整', '', () => adjustForm(r)) : null,
          canR && r.status !== 'locked' ? btn('发布', '', async () => { await api.post(`/teamgov/quals/${r.id}/status`, { status: 'published' }); toast('已发布并推送', 'ok'); reload(); }) : null) },
      ], quals.items, { empty: '还没有资格方案' }),
    ], {
      sub: `${quals.total} 个方案`,
      actions: canR ? btn('新建方案', 'primary', () => formModal({
        title: '新建参赛资格方案',
        fields: [{ name: 'targetType', label: '对象类型', type: 'select', value: 'other', options: () => api.dictOptions('team_qual_target') }, { name: 'targetName', label: '对象名称（如：区域赛校内名额）', required: true }, { name: 'cutoffCount', label: '取前 N 队', type: 'number', value: 2, required: true }, { name: 'note', label: '说明', type: 'textarea' }],
        onSubmit: async (v) => { const r = await api.post('/teamgov/quals', v); await api.post(`/teamgov/quals/${r.id}/auto`, { backupCount: 2 }); toast('已按排名自动筛选', 'ok'); reload(); },
      })) : null,
    }),
    card('组队方案与推荐（能力互补，不强制）', [
      table([
        { label: '方案', get: (r) => r.plan_no },
        { label: '成员', nowrap: false, get: (r) => (r.members || []).map((m) => `${m.name}(${m.role_label || m.role})`).join(' / ') },
        { label: '覆盖度', align: 'right', get: (r) => pctv(r.coverage) },
        { label: '盲区', nowrap: false, get: (r) => (r.blind_gap || []).join('、') || '无' },
        { label: '综合分', align: 'right', get: (r) => r.avg_score },
        { label: '操作', get: (r) => canU ? btn('存为建议', '', async () => { await api.post('/teamgov/plans/save', { plan: r }); toast('已存为组队建议', 'ok'); reload(); }) : null },
      ], plans.items || [], { empty: '候选池不足 3 人或还没复核评估' }),
      table([
        { label: '方案', get: (r) => r.plan_no },
        { label: '队长', get: (r) => r.captain_name || '-' },
        { label: '成员', nowrap: false, get: (r) => (r.members || []).map((m) => m.name).join('、') },
        { label: '理由', nowrap: false, get: (r) => ((r.members || [])[0] && (r.members[0].reasons || []).join('；')) || '-' },
        { label: '调整', get: (r) => (r.members || []).filter((m) => m.manual_adjusted).length },
      ], recs.items || [], { empty: '还没有保存的组队建议' }),
      h('div', { class: 'note', text: '性格匹配、协作默契度、AI 自动推荐按讨论区共识暂缓二期；推荐结果只作参考，教练可人工调整。' }),
    ], { sub: `方案 ${plans.plans || 0} 套 / 建议 ${recs.plans || 0} 组` }));
}

/* ------------------------------------------------------------------ 入口 */

const defs = [
  { key: 'overview', label: '概览与边界', render: renderOverview },
  { key: 'evals', label: '能力评估', render: renderEvals },
  { key: 'profiles', label: '队员信息', render: renderProfiles },
  { key: 'applies', label: '组队申请', render: renderApplies },
  { key: 'changes', label: '调整审批', render: renderChanges },
  { key: 'archives', label: '队伍档案', render: renderArchives },
  { key: 'ranks', label: '排名与资格', render: renderRanks },
];

async function teamgov() {
  return shell(defs);
}

export default { teamgov };
