/**
 * XCPC 比赛管理台 #/xcpcgov
 * 对应学习通主题讨论 9「9、XCPC比赛管理」52 条回复（第 52~1 楼）收敛出的功能，
 * 后端 src/modules/xcpcgov.js，接口前缀 /api/xcpcgov，迁移 src/migrations/010_xcpc.sql。
 *
 *   ① 概览与边界：赛季、待办、暂缓清单、与队伍/训练/集训/校赛/非 XCPC 的只读边界
 *   ② 网络预选赛：赛程发布、报名审核、名额池、签到与违规、成绩录入与导入、排名、复核、发布
 *   ③ 正赛资格：权重可配置、加权排序、候选与候补、公示异议期、出线通知、导出
 *   ④ 赛站分配：赛站名额与难度、志愿填报、一键分配、容量与同天冲突校验、确认与变更
 *   ⑤ 参赛准备：回执、材料、行程、住宿、费用登记、动员、风险预警
 *   ⑥ 赛况复盘：榜单快照、异常与预警、赛后总结报告
 *   ⑦ 成果档案：参赛记录、获奖荣誉、证书核验、多维检索与导出
 *   ⑧ 信息库与日历：公告、规则、赛站资料、赛事日历
 *
 * 权限显隐：xc:read 可看；xc:write 维护赛季与预选赛；xc:review 审核与成绩；xc:qualify 资格；
 * xc:site 赛站与分配；xc:prep 参赛准备；xc:track 赛况复盘；xc:archive 档案；xc:publish 发布与通知；
 * xc:export 导出。队伍、队员、训练、集训数据一律引用既有域，不在此重复录入。
 */
import * as api from '../api.js';
import { h, clear, card, table, badge, statusBadge, kv, modal, formModal, confirmBox, toast, statCards, barList, lineChart } from '../ui.js';

const can = api.can;
const num = (v) => (v === null || v === undefined || v === '' ? 0 : Number(v));
const btn = (text, cls, fn, cond) => (cond === false ? null : h('button', { class: 'btn btn-sm ' + (cls || ''), text, onclick: fn }));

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
      const n = await cur.render({ reload: paint });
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

async function renderOverview() {
  const [ov, df, bd] = await Promise.all([
    api.get('/xcpcgov/overview'), api.get('/xcpcgov/defer'), api.get('/xcpcgov/boundary'),
  ]);
  const st = ov.stats || {};
  const td = ov.todo || {};
  const season = ov.season || {};
  return h('div', {},
    statCards([
      { k: '当前赛季', v: season.name || '未建赛季', t: `${ov.term || '-'} · ${season.status || '-'}`, tone: season.status === 'running' ? 'ok' : '' },
      { k: '网络预选赛', v: st.nets || 0, t: `报名 ${st.signups || 0} / 成绩 ${st.scores || 0}` },
      { k: '正赛资格', v: st.qualifies || 0, t: `已确认 ${st.confirmed || 0}`, tone: (td.pendingPublicity || 0) > 0 ? 'warn' : '' },
      { k: '赛站 / 分配', v: `${st.sites || 0} / ${st.allocs || 0}`, t: `待分配 ${td.pendingAlloc || 0}` },
      { k: '参赛准备', v: st.preps || 0, t: `高风险 ${td.highRisk || 0}`, tone: (td.highRisk || 0) > 0 ? 'danger' : '' },
      { k: '档案 / 证书', v: `${st.archives || 0} / ${td.pendingCert || 0}`, t: `待核验证书 ${td.pendingCert || 0}` },
    ]),
    h('div', { class: 'grid' },
      card('待办', [
        barList([
          { label: '待审报名', value: td.pendingReview || 0, tone: (td.pendingReview || 0) > 0 ? 'warn' : '' },
          { label: '待公示/异议资格', value: td.pendingPublicity || 0, tone: (td.pendingPublicity || 0) > 0 ? 'warn' : '' },
          { label: '待分配赛站', value: td.pendingAlloc || 0 },
          { label: '待核验证书', value: td.pendingCert || 0 },
          { label: '高风险准备单', value: td.highRisk || 0, tone: (td.highRisk || 0) > 0 ? 'danger' : '' },
        ]),
        h('div', { class: 'note', text: '主线：网络预选赛 → 正赛资格 → 赛站分配 → 参赛准备 → 赛况跟踪 → 成果归档（1/30/43 楼）。' }),
      ], { sub: '按当前赛季统计' }),
      card('与既有域的边界（只读引用，不建第二套）', [
        table([
          { label: '领域', get: (r) => r.domain },
          { label: '来源表', get: (r) => r.source },
          { label: '现有量', align: 'right', get: (r) => r.count },
          { label: '引用方式', nowrap: false, get: (r) => r.usage },
        ], bd.references || [], { empty: '无' }),
        h('div', { class: 'note', text: bd.principle || '' }),
      ], { sub: '4/10/49 楼' }),
    ),
    card('讨论区明确暂缓（二期）', [
      table([
        { label: '条目', width: '26%', nowrap: false, get: (r) => r.item },
        { label: '理由', nowrap: false, get: (r) => r.reason },
        { label: '阶段', get: (r) => badge(r.phase, 'warn') },
      ], df || [], { empty: '无' }),
      h('div', { class: 'note', text: '一期先把报名、资格、分配、准备、跟踪、归档主链路跑通，二期再补自动抓取与审批流。' }),
    ], { sub: `${(df || []).length} 项` }));
}

/* ------------------------------------------------------------------ ② 网络预选赛 */

async function renderNets(ctx) {
  const seasons = await api.get('/xcpcgov/seasons');
  const seasonOpts = () => (seasons.list || []).map((s) => ({ value: s.id, label: `${s.name}（${s.code}）` }));
  const canW = can('xc:write');
  const canR = can('xc:review');
  const box = h('div');

  const teamsModal = async (r) => {
    const d = await api.get(`/xcpcgov/nets/${r.id}/teams`, { size: 100 });
    const body = h('div', {},
      table([
        { label: '队伍', get: (x) => x.team_name },
        { label: '学校', get: (x) => x.school || '-' },
        { label: '队长', get: (x) => x.captain_name || '-' },
        { label: '账号', get: (x) => x.account || '未分配' },
        { label: '名额位', align: 'right', get: (x) => x.quota_slot || '-' },
        { label: '签到', get: (x) => (x.checked_in ? badge('已签到', 'ok') : badge('未签到')) },
        { label: '审核', get: (x) => statusBadge(x.review_status) },
        { label: '排名', align: 'right', get: (x) => x.rank_no || '-' },
        { label: '操作', nowrap: false, get: (x) => h('span', {},
          canR && x.review_status === 'pending' ? btn('通过', 'primary', async () => { await api.post(`/xcpcgov/net-teams/${x.id}/review`, { status: 'approved' }); toast('已通过', 'ok'); teamsModal(r); }) : null,
          canR && x.review_status === 'pending' ? btn('驳回', '', async () => { await api.post(`/xcpcgov/net-teams/${x.id}/review`, { status: 'rejected', note: '资料不全' }); toast('已驳回', 'ok'); teamsModal(r); }) : null,
          canR && x.review_status === 'approved' && !x.checked_in ? btn('签到', '', async () => { await api.post(`/xcpcgov/net-teams/${x.id}/checkin`, {}); toast('已签到', 'ok'); teamsModal(r); }) : null,
          canR ? btn('违规', '', () => formModal({
            title: `登记违规 · ${x.team_name}`,
            fields: [
              { name: 'type', label: '违规类型', type: 'select', required: true, options: () => api.dictOptions('xc_violation_type') },
              { name: 'note', label: '说明', type: 'textarea' },
            ],
            onSubmit: async (v) => { await api.post(`/xcpcgov/net-teams/${x.id}/violation`, v); toast('已记录', 'ok'); teamsModal(r); },
          })) : null) },
      ], d.list, { empty: '还没有队伍报名' }),
      h('div', { class: 'note', text: `名额池：每校 ${r.quota_per_school || '不限'} 支；超额自动进入候补，不占名额位。` }));
    modal({ title: `${r.name} · 报名队伍（${d.total}）`, wide: true, body });
  };

  const scoresModal = async (r) => {
    const d = await api.get(`/xcpcgov/nets/${r.id}/scores`);
    const body = h('div', {},
      table([
        { label: '排名', align: 'right', get: (x) => x.rank_no || '-' },
        { label: '队伍', get: (x) => x.team_name },
        { label: '解题', align: 'right', get: (x) => x.solved },
        { label: '罚时', align: 'right', get: (x) => x.penalty },
        { label: '得分', align: 'right', get: (x) => Math.round(x.score * 10) / 10 },
        { label: '来源', get: (x) => (x.source === 'import' ? badge('导入', '') : badge('手动')) },
        { label: '复核', get: (x) => statusBadge(x.review_status) },
        { label: '操作', get: (x) => (canR ? btn('复核通过', '', async () => { await api.post(`/xcpcgov/net-scores/${x.id}/review`, { status: 'approved' }); toast('已复核', 'ok'); scoresModal(r); }) : null) },
      ], d.list || [], { empty: '还没有成绩' }),
      h('div', { class: 'note', text: `最近刷新：${r.leaderboard_at || '未刷新'}；排名规则：解题数降序、罚时升序。` }));
    modal({ title: `${r.name} · 成绩榜`, wide: true, body });
  };

  const draw = async () => {
    const d = await api.get('/xcpcgov/nets', { size: 50 });
    const el = table([
      { label: '赛项', nowrap: false, get: (r) => h('div', {}, h('b', { text: r.name }), h('div', { class: 'muted', text: `${r.code} · ${r.platform || '平台待定'}` })) },
      { label: '比赛日期', get: (r) => r.contest_date || '-' },
      { label: '报名窗口', nowrap: false, get: (r) => `${r.signup_start || '-'} ~ ${r.signup_end || '-'}` },
      { label: '队伍', align: 'right', get: (r) => `${r.approved_count}/${r.team_count}` },
      { label: '名额池', align: 'right', get: (r) => `${r.quota_used}/${r.quota_per_school || '∞'}` },
      { label: '状态', get: (r) => statusBadge(r.status) },
      { label: '操作', width: '300px', nowrap: false, get: (r) => h('span', {},
        btn('队伍', '', () => teamsModal(r)),
        btn('成绩', '', () => scoresModal(r)),
        canW && r.status === 'draft' ? btn('开放报名', 'primary', async () => { await api.post(`/xcpcgov/nets/${r.id}/open`, {}); toast('已开放报名', 'ok'); draw(); }) : null,
        canW && r.status === 'signup' ? btn('截止报名', '', async () => { await api.post(`/xcpcgov/nets/${r.id}/close`, {}); toast('已截止', 'ok'); draw(); }) : null,
        canR ? btn('录入成绩', '', () => formModal({
          title: `录入成绩 · ${r.name}`,
          fields: [
            { name: 'team_name', label: '队伍名称（与报名一致）', required: true },
            { name: 'solved', label: '解题数', type: 'number', value: 0 },
            { name: 'penalty', label: '罚时（分钟）', type: 'number', value: 0 },
          ],
          onSubmit: async (v) => { await api.post(`/xcpcgov/nets/${r.id}/scores`, v); toast('已录入并重算排名', 'ok'); draw(); },
        })) : null,
        canR ? btn('导入', '', () => formModal({
          title: `批量导入成绩 · ${r.name}`,
          desc: 'JSON 数组，每行 {team_name, solved, penalty}；未报名的队伍会自动补建为已通过。',
          fields: [{ name: 'rows', label: '成绩行（JSON 数组）', type: 'json', value: [{ team_name: '', solved: 0, penalty: 0 }], required: true }],
          onSubmit: async (v) => { const x = await api.post(`/xcpcgov/nets/${r.id}/scores/import`, { rows: v.rows }); toast(`已导入 ${x.count} 条`, 'ok'); draw(); },
        })) : null,
        can('xc:publish') ? btn('发布', 'primary', () => confirmBox('发布后成绩对全员可见，复核仍可继续。', async () => { await api.post(`/xcpcgov/nets/${r.id}/publish`, {}); toast('已发布', 'ok'); draw(); })) : null) },
    ], d.list, { empty: '还没有网络预选赛' });
    clear(box).appendChild(card('网络预选赛（FR-XCPC-001）', [el, h('div', { class: 'note', text: '外部 OJ 自动抓取与实时看板按讨论区暂缓，一期用导入批次与手动录入（4/19/31 楼）。' })], {
      sub: `${d.total} 场`,
      actions: canW ? btn('新建预选赛', 'primary', () => formModal({
        title: '新建网络预选赛',
        fields: [
          { name: 'season_id', label: '赛季', type: 'select', required: true, options: seasonOpts },
          { name: 'name', label: '赛项名称', required: true },
          { name: 'platform', label: '比赛平台 / OJ' },
          { name: 'contest_date', label: '比赛日期（YYYY-MM-DD）' },
          { name: 'signup_start', label: '报名开始' },
          { name: 'signup_end', label: '报名截止' },
          { name: 'quota_per_school', label: '每校名额（0=不限）', type: 'number', value: 3 },
          { name: 'rule_note', label: '规则说明', type: 'textarea' },
        ],
        onSubmit: async (v) => { await api.post('/xcpcgov/nets', v); toast('已创建，草稿状态', 'ok'); draw(); },
      })) : null,
    }));
  };
  draw();

  return h('div', {},
    card('赛季', [
      table([
        { label: '赛季', get: (r) => r.name },
        { label: '编码', get: (r) => r.code },
        { label: '年度', align: 'right', get: (r) => r.year },
        { label: '级别', get: (r) => api.dictLabel('xc_season_level', r.level) },
        { label: '周期', nowrap: false, get: (r) => `${r.start_date || '-'} ~ ${r.end_date || '-'}` },
        { label: '总名额', align: 'right', get: (r) => r.quota_total || '-' },
        { label: '状态', get: (r) => statusBadge(r.status) },
        { label: '操作', get: (r) => (canW ? btn('切换状态', '', () => formModal({
          title: `更新赛季 · ${r.name}`,
          fields: [{ name: 'status', label: '状态', type: 'select', value: r.status, options: () => api.dictOptions('xc_season_status') }],
          onSubmit: async (v) => { await api.patch(`/xcpcgov/seasons/${r.id}`, v); toast('已更新', 'ok'); ctx.reload(); },
        })) : null) },
      ], seasons.list || [], { empty: '还没有赛季' }),
    ], {
      sub: `${seasons.total} 个`,
      actions: canW ? btn('新建赛季', 'primary', () => formModal({
        title: '新建赛季',
        fields: [
          { name: 'name', label: '赛季名称', required: true },
          { name: 'year', label: '年度', type: 'number', value: new Date().getFullYear() },
          { name: 'level', label: '级别', type: 'select', value: 'regional', options: () => api.dictOptions('xc_season_level') },
          { name: 'start_date', label: '开始日期' },
          { name: 'end_date', label: '结束日期' },
          { name: 'quota_total', label: '总参赛名额', type: 'number', value: 4 },
          { name: 'note', label: '说明', type: 'textarea' },
        ],
        onSubmit: async (v) => { await api.post('/xcpcgov/seasons', v); toast('已创建', 'ok'); ctx.reload(); },
      })) : null,
    }),
    box);
}

/* ------------------------------------------------------------------ ③ 正赛资格 */

async function renderQualifies(ctx) {
  const seasons = await api.get('/xcpcgov/seasons');
  const canQ = can('xc:qualify');
  const canP = can('xc:publish');
  const box = h('div');

  const draw = async () => {
    const d = await api.get('/xcpcgov/qualifies', { size: 100 });
    const el = table([
      { label: '排名', align: 'right', get: (r) => r.rank_no || '-' },
      { label: '队伍', get: (r) => r.team_name },
      { label: '预选赛', align: 'right', get: (r) => r.net_score },
      { label: '集训', align: 'right', get: (r) => r.camp_score },
      { label: '日常模拟', align: 'right', get: (r) => r.daily_score },
      { label: '加权总分', align: 'right', get: (r) => h('b', { text: r.total_score }) },
      { label: '状态', get: (r) => statusBadge(r.status) },
      { label: '备注', get: (r) => r.remark || '-' },
      { label: '操作', width: '280px', nowrap: false, get: (r) => h('span', {},
        canQ && !['confirmed', 'rejected'].includes(r.status) ? btn('改分', '', () => formModal({
          title: `调整资格分值 · ${r.team_name}`,
          fields: [
            { name: 'camp_score', label: '集训分（0-100）', type: 'number', value: r.camp_score },
            { name: 'daily_score', label: '日常模拟分（0-100）', type: 'number', value: r.daily_score },
            { name: 'remark', label: '备注（拟出线/候补）', value: r.remark || '' },
          ],
          onSubmit: async (v) => { await api.patch(`/xcpcgov/qualifies/${r.id}`, v); toast('已重算总分', 'ok'); draw(); },
        })) : null,
        canP && r.status === 'candidate' ? btn('公示', 'primary', () => formModal({
          title: `资格公示 · ${r.team_name}`,
          fields: [{ name: 'days', label: '公示天数', type: 'number', value: 3 }],
          onSubmit: async (v) => { await api.post(`/xcpcgov/qualifies/${r.id}/publicity`, v); toast('已进入公示并推送', 'ok'); draw(); },
        })) : null,
        canQ ? btn('异议', '', () => formModal({
          title: `登记异议 · ${r.team_name}`,
          fields: [{ name: 'note', label: '异议内容', type: 'textarea', required: true }],
          onSubmit: async (v) => { await api.post(`/xcpcgov/qualifies/${r.id}/objection`, v); toast('已登记', 'ok'); draw(); },
        })) : null,
        canQ && !['confirmed', 'rejected'].includes(r.status) ? btn('确认', 'primary', () => confirmBox(`确认 ${r.team_name} 的正赛资格？确认后推送通知。`, async () => { await api.post(`/xcpcgov/qualifies/${r.id}/confirm`, {}); toast('已确认并通知', 'ok'); draw(); })) : null,
        canQ && !['confirmed', 'rejected'].includes(r.status) ? btn('不通过', '', () => confirmBox(`标记 ${r.team_name} 未通过？`, async () => { await api.post(`/xcpcgov/qualifies/${r.id}/confirm`, { status: 'rejected', note: '综合排名未进入名额' }); toast('已标记', 'ok'); draw(); })) : null) },
    ], d.list || [], { empty: '还没有候选，点「生成候选」' });
    clear(box).appendChild(card('正赛资格候选（FR-XCPC-002）', [el,
      h('div', { class: 'note', text: '权重默认 预选赛 50% + 集训 30% + 日常模拟 20%，可按赛季调整；确认后自动推送出线通知（4/27/41/44 楼）。' }),
    ], {
      sub: `${d.total} 支`,
      actions: [
        canQ ? btn('生成候选', 'primary', () => formModal({
          title: '按加权分生成候选',
          desc: '取本赛季已发布的网络赛成绩，按权重归一后排序；已有记录保留集训/日常分。',
          fields: [
            { name: 'season_id', label: '赛季', type: 'select', required: true, options: () => (seasons.list || []).map((s) => ({ value: s.id, label: s.name })) },
            { name: 'net', label: '预选赛权重', type: 'number', value: 0.5 },
            { name: 'camp', label: '集训权重', type: 'number', value: 0.3 },
            { name: 'daily', label: '日常模拟权重', type: 'number', value: 0.2 },
            { name: 'quota', label: '出线名额（前 N 名标拟出线）', type: 'number', value: 4 },
          ],
          onSubmit: async (v) => {
            const r = await api.post('/xcpcgov/qualifies/build', { season_id: v.season_id, weights: { net: v.net, camp: v.camp, daily: v.daily }, quota: v.quota });
            toast(`已生成 ${r.count} 条候选`, 'ok'); draw();
          },
        })) : null,
        can('xc:export') ? btn('导出 CSV', '', () => api.download('/xcpcgov/qualifies/export', {})) : null,
      ],
    }));
  };
  draw();
  return box;
}

/* ------------------------------------------------------------------ ④ 赛站分配 */

async function renderSites(ctx) {
  const seasons = await api.get('/xcpcgov/seasons');
  const canS = can('xc:site');
  const box = h('div');
  const siteBox = h('div');

  const drawSites = async () => {
    const d = await api.get('/xcpcgov/sites');
    const el = table([
      { label: '赛站', get: (r) => h('div', {}, h('b', { text: r.name }), h('div', { class: 'muted', text: `${r.code} · ${r.city || '-'}` })) },
      { label: '承办', get: (r) => r.host || '-' },
      { label: '容量', align: 'right', get: (r) => `${r.used}/${r.quota || '∞'}` },
      { label: '难度', get: (r) => '★'.repeat(num(r.difficulty)) },
      { label: '晋级线', align: 'right', get: (r) => r.cutline || '-' },
      { label: '日期', get: (r) => r.contest_date || '-' },
      { label: '费用', align: 'right', get: (r) => (r.fee ? `¥${r.fee}` : '-') },
      { label: '状态', get: (r) => statusBadge(r.status) },
      { label: '操作', get: (r) => (canS ? btn('编辑', '', () => formModal({
        title: `编辑赛站 · ${r.name}`,
        fields: [
          { name: 'quota', label: '容量', type: 'number', value: r.quota },
          { name: 'difficulty', label: '难度 1-5', type: 'number', value: r.difficulty },
          { name: 'cutline', label: '晋级线（解题数）', type: 'number', value: r.cutline },
          { name: 'fee', label: '报名费', type: 'number', value: r.fee },
          { name: 'status', label: '状态', type: 'select', value: r.status, options: () => api.dictOptions('xc_site_status') },
          { name: 'note', label: '备注', type: 'textarea', value: r.note || '' },
        ],
        onSubmit: async (v) => { await api.patch(`/xcpcgov/sites/${r.id}`, v); toast('已更新', 'ok'); drawSites(); },
      })) : null) },
    ], d.list || [], { empty: '还没有赛站' });
    clear(siteBox).appendChild(card('赛站与名额（FR-XCPC-003）', [el], {
      sub: `${d.count} 个`,
      actions: canS ? btn('新建赛站', 'primary', () => formModal({
        title: '新建赛站',
        fields: [
          { name: 'season_id', label: '赛季', type: 'select', required: true, options: () => (seasons.list || []).map((s) => ({ value: s.id, label: s.name })) },
          { name: 'name', label: '赛站名称', required: true },
          { name: 'city', label: '城市' },
          { name: 'host', label: '承办学校' },
          { name: 'quota', label: '容量', type: 'number', value: 3 },
          { name: 'difficulty', label: '难度 1-5', type: 'number', value: 3 },
          { name: 'cutline', label: '晋级线（解题数）', type: 'number' },
          { name: 'contest_date', label: '比赛日期' },
          { name: 'fee', label: '报名费', type: 'number', value: 0 },
        ],
        onSubmit: async (v) => { await api.post('/xcpcgov/sites', v); toast('已创建', 'ok'); drawSites(); },
      })) : null,
    }));
  };

  const drawAllocs = async () => {
    const d = await api.get('/xcpcgov/allocs', { size: 100 });
    const el = table([
      { label: '队伍', get: (r) => r.team_name },
      { label: '赛站', get: (r) => r.site_name || '-' },
      { label: '志愿', align: 'right', get: (r) => r.pref_no },
      { label: '方式', get: (r) => (r.mode === 'auto' ? badge('系统', '') : badge('人工')) },
      { label: '状态', get: (r) => statusBadge(r.status) },
      { label: '说明', nowrap: false, get: (r) => r.alloc_note || r.change_reason || '-' },
      { label: '操作', width: '210px', nowrap: false, get: (r) => h('span', {},
        canS && r.status === 'pref' ? btn('分配', 'primary', async () => { await api.post(`/xcpcgov/allocs/${r.id}/alloc`, {}); toast('已分配', 'ok'); drawAllocs(); }) : null,
        canS && ['allocated', 'changed'].includes(r.status) ? btn('确认', 'primary', async () => { await api.post(`/xcpcgov/allocs/${r.id}/confirm`, {}); toast('已确认并通知', 'ok'); drawAllocs(); }) : null,
        canS ? btn('变更', '', () => formModal({
          title: `赛站变更 · ${r.team_name}`,
          fields: [
            { name: 'site_id', label: '新赛站（留空=仅记录原因）', type: 'select', options: () => (d.list || []).map((x) => ({ value: x.site_id, label: x.site_name })) },
            { name: 'reason', label: '变更原因', type: 'textarea', required: true },
          ],
          onSubmit: async (v) => { await api.post(`/xcpcgov/allocs/${r.id}/change`, v); toast('已记录', 'ok'); drawAllocs(); },
        })) : null) },
    ], d.list || [], { empty: '还没有分配记录' });
    clear(box).appendChild(card('志愿与分配', [el,
      h('div', { class: 'note', text: '分配校验：赛站容量、同一天不可重复；一键分配按资格排名 + 志愿顺序贪心，未中自动调剂（37 楼一期只做贪心，二期再优化）。' }),
    ], {
      sub: `${d.total} 条`,
      actions: [
        canS ? btn('填报志愿', '', () => formModal({
          title: '填报赛站志愿',
          fields: [
            { name: 'qualify_id', label: '已确认资格队伍 ID', type: 'number', required: true },
            { name: 'site_id', label: '赛站ID', type: 'number', required: true },
            { name: 'pref_no', label: '志愿序（1-3）', type: 'number', value: 1 },
            { name: 'note', label: '说明', type: 'textarea' },
          ],
          onSubmit: async (v) => { await api.post('/xcpcgov/allocs', v); toast('已填报', 'ok'); drawAllocs(); },
        })) : null,
        canS ? btn('一键分配', 'primary', () => formModal({
          title: '按排名与志愿一键分配',
          fields: [{ name: 'season_id', label: '赛季', type: 'select', required: true, options: () => (seasons.list || []).map((s) => ({ value: s.id, label: s.name })) }],
          onSubmit: async (v) => { const r = await api.post('/xcpcgov/allocs/auto', v); toast(`已分配 ${r.count} 支队伍`, 'ok'); drawAllocs(); },
        })) : null,
      ],
    }));
  };

  drawSites(); drawAllocs();
  return h('div', {}, siteBox, box);
}

/* ------------------------------------------------------------------ ⑤ 参赛准备 */

async function renderPreps(ctx) {
  const canP = can('xc:prep');
  const box = h('div');
  const draw = async () => {
    const d = await api.get('/xcpcgov/preps', { size: 100 });
    const el = table([
      { label: '队伍', get: (r) => r.team_name },
      { label: '赛站', get: (r) => r.site_name || '待定' },
      { label: '回执', get: (r) => statusBadge(r.receipt_status) },
      { label: '材料', nowrap: false, get: (r) => {
        const m = r.material_json ? JSON.parse(r.material_json) : {};
        const keys = Object.keys(m);
        return keys.length ? keys.map((k) => `${k}:${m[k]}`).join(' / ') : '-';
      } },
      { label: '行程', nowrap: false, get: (r) => {
        const t = r.trip_json ? JSON.parse(r.trip_json) : {};
        return t.train ? `${t.train}${t.depart ? ' · ' + t.depart : ''}` : '-';
      } },
      { label: '费用', align: 'right', get: (r) => (r.fee_amount ? `¥${r.fee_amount}` : '-') },
      { label: '风险', get: (r) => badge(api.dictLabel('xc_risk_level', r.risk_level), r.risk_level === 'high' ? 'danger' : r.risk_level === 'mid' ? 'warn' : 'ok') },
      { label: '状态', get: (r) => statusBadge(r.status) },
      { label: '操作', width: '250px', nowrap: false, get: (r) => h('span', {},
        canP ? btn('回执', '', async () => { await api.post(`/xcpcgov/preps/${r.id}/receipt`, { status: 'confirmed' }); toast('回执已确认', 'ok'); draw(); }) : null,
        canP ? btn('风险', '', () => formModal({
          title: `风险预警 · ${r.team_name}`,
          fields: [
            { name: 'level', label: '风险等级', type: 'select', value: r.risk_level, options: () => api.dictOptions('xc_risk_level') },
            { name: 'note', label: '风险说明', type: 'textarea', value: r.risk_note || '' },
          ],
          onSubmit: async (v) => { await api.post(`/xcpcgov/preps/${r.id}/risk`, v); toast('已更新', 'ok'); draw(); },
        })) : null,
        canP ? btn('编辑', '', () => formModal({
          title: `参赛准备 · ${r.team_name}`,
          fields: [
            { name: 'receipt_status', label: '回执状态', type: 'select', value: r.receipt_status, options: () => api.dictOptions('xc_receipt_status') },
            { name: 'materials', label: '材料清单（JSON）', type: 'json', value: r.material_json ? JSON.parse(r.material_json) : {} },
            { name: 'trip', label: '行程（JSON）', type: 'json', value: r.trip_json ? JSON.parse(r.trip_json) : {} },
            { name: 'hotel', label: '住宿（JSON）', type: 'json', value: r.hotel_json ? JSON.parse(r.hotel_json) : {} },
            { name: 'fee_amount', label: '费用登记（元）', type: 'number', value: r.fee_amount },
            { name: 'fee_note', label: '费用说明', type: 'textarea', value: r.fee_note || '' },
            { name: 'mobilize_at', label: '赛前动员日期', value: r.mobilize_at || '' },
            { name: 'status', label: '准备状态', type: 'select', value: r.status, options: () => api.dictOptions('xc_prep_status') },
          ],
          onSubmit: async (v) => { await api.patch(`/xcpcgov/preps/${r.id}`, v); toast('已更新', 'ok'); draw(); },
        })) : null) },
    ], d.list || [], { empty: '还没有参赛准备单' });
    clear(box).appendChild(card('参赛报名与后勤（FR-XCPC-004）', [el,
      h('div', { class: 'note', text: '签证与财务报销审批按讨论区暂缓；一期只做材料核验、行程协同、物料与费用登记（17/21/32/43 楼）。' }),
    ], {
      sub: `${d.total} 支`,
      actions: canP ? btn('新建准备单', 'primary', () => formModal({
        title: '新建参赛准备单',
        fields: [
          { name: 'season_id', label: '赛季', type: 'number', required: true, value: 1 },
          { name: 'team_name', label: '队伍名称', required: true },
          { name: 'site_id', label: '赛站ID（可空）', type: 'number' },
          { name: 'fee_amount', label: '费用登记（元）', type: 'number', value: 0 },
          { name: 'risk_level', label: '风险等级', type: 'select', value: 'low', options: () => api.dictOptions('xc_risk_level') },
        ],
        onSubmit: async (v) => { await api.post('/xcpcgov/preps', v); toast('已创建', 'ok'); draw(); },
      })) : null,
    }));
  };
  draw();
  return box;
}

/* ------------------------------------------------------------------ ⑥ 赛况复盘 */

async function renderTracks(ctx) {
  const canT = can('xc:track');
  const box = h('div');
  const reviewBox = h('div');
  const draw = async () => {
    const d = await api.get('/xcpcgov/tracks', { size: 100 });
    const el = table([
      { label: '时间', get: (r) => r.snapshot_at },
      { label: '队伍', get: (r) => r.team_name },
      { label: '赛站', get: (r) => r.site_name || '-' },
      { label: '阶段', get: (r) => api.dictLabel('xc_track_stage', r.stage) },
      { label: '解题', align: 'right', get: (r) => r.solved },
      { label: '罚时', align: 'right', get: (r) => r.penalty },
      { label: '名次', align: 'right', get: (r) => r.rank_no || '-' },
      { label: '异常', get: (r) => (r.abnormal_type && r.abnormal_type !== 'none' ? badge(api.dictLabel('xc_abnormal_type', r.abnormal_type), 'warn') : '-') },
      { label: '预警', get: (r) => badge(api.dictLabel('xc_warn_level', r.warn_level), r.warn_level === 'urgent' ? 'danger' : r.warn_level === 'warn' ? 'warn' : '') },
      { label: '说明', nowrap: false, get: (r) => r.abnormal_note || '-' },
    ], d.list || [], { empty: '还没有赛况快照' });
    clear(box).appendChild(card('赛况跟踪（FR-XCPC-005）', [el,
      h('div', { class: 'note', text: '实时抓取按讨论区暂缓，一期由现场记录人按节点写入快照；异常与预警会自动推送（19/21/45 楼）。' }),
    ], {
      sub: `${d.total} 条`,
      actions: canT ? btn('记录快照', 'primary', () => formModal({
        title: '记录赛况快照',
        fields: [
          { name: 'season_id', label: '赛季ID', type: 'number', required: true, value: 1 },
          { name: 'team_name', label: '队伍', required: true },
          { name: 'site_id', label: '赛站ID', type: 'number' },
          { name: 'stage', label: '阶段', type: 'select', value: 'official', options: () => api.dictOptions('xc_track_stage') },
          { name: 'solved', label: '解题数', type: 'number', value: 0 },
          { name: 'penalty', label: '罚时', type: 'number', value: 0 },
          { name: 'rank_no', label: '当前名次', type: 'number' },
          { name: 'warn_level', label: '预警级别', type: 'select', value: 'none', options: () => api.dictOptions('xc_warn_level') },
          { name: 'abnormal_note', label: '异常说明', type: 'textarea' },
        ],
        onSubmit: async (v) => { await api.post('/xcpcgov/tracks', v); toast('已记录', 'ok'); draw(); },
      })) : null,
    }));
  };
  const drawReviews = async () => {
    const d = await api.get('/xcpcgov/reviews');
    const el = table([
      { label: '队伍', get: (r) => r.team_name },
      { label: '赛站', get: (r) => r.site_name || '-' },
      { label: '总结', nowrap: false, get: (r) => r.summary || '-' },
      { label: '问题', nowrap: false, get: (r) => r.problems || '-' },
      { label: '改进', nowrap: false, get: (r) => r.lessons || '-' },
      { label: '下一步', nowrap: false, get: (r) => r.next_plan || '-' },
    ], d.list || [], { empty: '还没有复盘' });
    clear(reviewBox).appendChild(card('赛后复盘', [el], {
      sub: `${d.count} 份`,
      actions: canT ? btn('写复盘', 'primary', () => formModal({
        title: '赛后复盘',
        fields: [
          { name: 'season_id', label: '赛季ID', type: 'number', required: true, value: 1 },
          { name: 'team_name', label: '队伍', required: true },
          { name: 'summary', label: '总体表现', type: 'textarea' },
          { name: 'problems', label: '暴露问题', type: 'textarea' },
          { name: 'lessons', label: '经验教训', type: 'textarea' },
          { name: 'next_plan', label: '下一步计划', type: 'textarea' },
        ],
        onSubmit: async (v) => { await api.post('/xcpcgov/reviews', v); toast('已提交', 'ok'); drawReviews(); },
      })) : null,
    }));
  };
  draw(); drawReviews();
  return h('div', {}, box, reviewBox);
}

/* ------------------------------------------------------------------ ⑦ 成果档案 */

async function renderArchives(ctx) {
  const canA = can('xc:archive');
  const box = h('div');
  const draw = async () => {
    const d = await api.get('/xcpcgov/archives', { size: 100 });
    const el = table([
      { label: '年度', get: (r) => r.archive_year },
      { label: '队伍', get: (r) => r.team_name },
      { label: '队员', nowrap: false, get: (r) => r.member_names || '-' },
      { label: '赛站', get: (r) => r.site_name || '-' },
      { label: '获奖', get: (r) => badge(api.dictLabel('xc_award_level', r.award_level), r.award_level === 'gold' ? 'ok' : r.award_level === 'none' ? '' : 'warn') },
      { label: '奖项', nowrap: false, get: (r) => r.award_name || '-' },
      { label: '证书编号', get: (r) => r.cert_no || '-' },
      { label: '核验', get: (r) => (r.cert_verified ? badge('已核验', 'ok') : badge('待核验', 'warn')) },
      { label: '操作', get: (r) => (canA && !r.cert_verified ? btn('核验', 'primary', async () => { await api.post(`/xcpcgov/archives/${r.id}/verify`, {}); toast('已核验', 'ok'); draw(); }) : null) },
    ], d.list || [], { empty: '还没有归档记录' });
    clear(box).appendChild(card('竞赛成果档案（FR-XCPC-006）', [el,
      h('div', { class: 'note', text: '证书批量导出按讨论区暂缓；一期支持单条核验与 CSV 台账导出（16/22/31 楼）。' }),
    ], {
      sub: `${d.total} 条`,
      actions: [
        canA ? btn('归档记录', 'primary', () => formModal({
          title: '归档参赛记录',
          fields: [
            { name: 'season_id', label: '赛季ID', type: 'number', required: true, value: 1 },
            { name: 'team_name', label: '队伍', required: true },
            { name: 'member_names', label: '队员（顿号分隔）' },
            { name: 'award_level', label: '获奖等级', type: 'select', value: 'none', options: () => api.dictOptions('xc_award_level') },
            { name: 'award_name', label: '奖项名称' },
            { name: 'cert_no', label: '证书编号' },
            { name: 'archive_year', label: '归档年度', type: 'number', value: new Date().getFullYear() },
          ],
          onSubmit: async (v) => { await api.post('/xcpcgov/archives', v); toast('已归档', 'ok'); draw(); },
        })) : null,
        can('xc:export') ? btn('导出 CSV', '', () => api.download('/xcpcgov/archives/export', {})) : null,
      ],
    }));
  };
  draw();
  return box;
}

/* ------------------------------------------------------------------ ⑧ 信息库与日历 */

async function renderInfos(ctx) {
  const canP = can('xc:publish');
  const box = h('div');
  const calBox = h('div');
  const draw = async () => {
    const d = await api.get('/xcpcgov/infos', { size: 100 });
    const el = table([
      { label: '类型', get: (r) => badge(api.dictLabel('xc_info_type', r.info_type), '') },
      { label: '标题', nowrap: false, get: (r) => h('span', {}, r.pinned ? badge('置顶', 'warn') : null, ' ', r.title) },
      { label: '内容', nowrap: false, get: (r) => (r.content || '').slice(0, 60) + ((r.content || '').length > 60 ? '…' : '') },
      { label: '发布', get: (r) => r.publish_at || '-' },
      { label: '状态', get: (r) => statusBadge(r.status) },
      { label: '操作', get: (r) => (canP ? btn('编辑', '', () => formModal({
        title: `编辑信息 · ${r.title}`,
        fields: [
          { name: 'title', label: '标题', value: r.title },
          { name: 'content', label: '内容', type: 'textarea', value: r.content || '' },
          { name: 'status', label: '状态', type: 'select', value: r.status, options: () => api.dictOptions('xc_info_status') },
          { name: 'pinned', label: '置顶', type: 'checkbox', value: !!r.pinned },
        ],
        onSubmit: async (v) => { await api.patch(`/xcpcgov/infos/${r.id}`, v); toast('已更新', 'ok'); draw(); },
      })) : null) },
    ], d.list || [], { empty: '还没有信息' });
    clear(box).appendChild(card('赛事信息库（FR-XCPC-007）', [el], {
      sub: `${d.total} 条`,
      actions: canP ? btn('发布信息', 'primary', () => formModal({
        title: '发布赛事信息',
        fields: [
          { name: 'info_type', label: '类型', type: 'select', value: 'notice', options: () => api.dictOptions('xc_info_type') },
          { name: 'title', label: '标题', required: true },
          { name: 'content', label: '内容', type: 'textarea' },
          { name: 'publish_at', label: '发布日期', value: new Date().toISOString().slice(0, 10) },
          { name: 'pinned', label: '置顶', type: 'checkbox', value: false },
        ],
        onSubmit: async (v) => { await api.post('/xcpcgov/infos', v); toast('已发布', 'ok'); draw(); },
      })) : null,
    }));
  };
  const drawCal = async () => {
    const d = await api.get('/xcpcgov/calendar');
    const list = (d.list || []).map((x) => ({ label: `${x.date} · ${x.title}`, value: 1 }));
    clear(calBox).appendChild(card('赛事日历', [
      list.length ? barList(list) : h('div', { class: 'empty', text: '本赛季还没有排期' }),
      h('div', { class: 'note', text: '日历合并赛季起止、网络赛报名与比赛、赛站正赛、日历类公告（4/38 楼）。' }),
    ], { sub: `${(d.list || []).length} 个节点` }));
  };
  draw(); drawCal();
  return h('div', {}, box, calBox);
}

/* ------------------------------------------------------------------ 入口 */

const defs = [
  { key: 'overview', label: '概览与边界', render: renderOverview },
  { key: 'nets', label: '网络预选赛', render: renderNets },
  { key: 'qualifies', label: '正赛资格', render: renderQualifies },
  { key: 'sites', label: '赛站分配', render: renderSites },
  { key: 'preps', label: '参赛准备', render: renderPreps },
  { key: 'tracks', label: '赛况复盘', render: renderTracks },
  { key: 'archives', label: '成果档案', render: renderArchives },
  { key: 'infos', label: '信息库日历', render: renderInfos },
];

async function xcpcgov() {
  return shell(defs);
}

export default { xcpcgov };
