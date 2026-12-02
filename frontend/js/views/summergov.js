/**
 * 暑假集训治理台 #/summergov
 * 对应学习通主题讨论 7「7、暑假集训管理」51 条回复整理出的两组功能：
 *   联赛与补题闭环（后端 src/modules/msleague.js，接口前缀 /api/ms）
 *     ①联赛系列与场次 ②赛程日历与冲突 ③OJ账号绑定与缺口 ④报名与逾期释放递补
 *     ⑤成绩录入与CSV导入(批次可回滚) ⑥逐题明细与本场分析 ⑦补题清单与错题本同步
 *     ⑧赛后复盘 ⑨看板与趋势
 *   名单治理与后勤合规（后端 src/modules/campops.js，接口前缀 /api/camps）
 *     ⑩名单公示锁定与变更双签 ⑪缺勤预警与淘汰调队 ⑫集训费用台账 ⑬留校申请
 *     ⑭离营外出与黑名单 ⑮导师排班与指导记录 ⑯入营测试与分组规则 ⑰集训每日一报
 * 边界（README 第 9 节）：不做跨平台自动抓榜、不做在线支付、不做人脸/定位打卡、
 * 不做心理量表测评、不做自动评优；每日训练与考勤仍走 #/campgov，本视图只做主题 7 的增量。
 *
 * 权限显隐：读接口 ms:read / camp:read 全角色可见；写操作按 ms:manage、ms:result、
 * camp:roster、camp:fee、camp:ops、camp:update、camp:notice、camp:signup 逐按钮控制，
 * 学员/队长登录时只保留自助入口（报名、补题状态、复盘、留校、外出、名单变更申请）。
 */
import * as api from '../api.js';
import { h, clear, card, table, badge, statusBadge, kv, modal, formModal, confirmBox, toast, statCards, barList, lineChart, pct } from '../ui.js';

const dopts = async (key) => (await api.dictOptions(key)).map((d) => ({ value: d.code, label: d.label }));
const today = () => new Date().toISOString().slice(0, 10);
const dayPlus = (base, n) => new Date(Date.parse(base || today()) + n * 864e5).toISOString().slice(0, 10);
const pctv = (v) => (v === null || v === undefined || v === '' ? '-' : (Number(v) || 0) + '%');
const money = (v) => `${(Number(v) || 0).toFixed(2)} 元`;
const yn = (v) => (Number(v) ? '是' : '否');
const btn = (text, cls, fn, cond) => (cond === false ? null : h('button', { class: 'btn btn-sm ' + (cls || ''), text, onclick: fn }));
const rate = (v) => badge(pctv(v), v >= 90 ? 'ok' : v >= 75 ? 'warn' : 'danger');
/** 后端 JSON 列在列表接口里可能是原始串，统一成数组，避免 multiselect / join 报错 */
const arrVal = (v, def) => {
  if (Array.isArray(v)) return v;
  if (typeof v === 'string' && v.trim()) { try { const p = JSON.parse(v); return Array.isArray(p) ? p : def; } catch (e) { return v.split(/[,，]/).map((s) => s.trim()).filter(Boolean); } }
  return def;
};

let memberCache = null;
async function memberOpts() {
  if (!memberCache) {
    const d = await api.get('/members', { status: 'active', size: 300 });
    memberCache = (d.list || []).map((m) => ({ value: m.id, label: `${m.name}（${m.code || m.student_no}）` }));
  }
  return memberCache;
}

/* --------------------------------------------------------------- 页面外壳 */

function shell(defs, makeCtx) {
  const bar = h('div', { class: 'tabs' });
  const holder = h('div');
  let ctx = makeCtx();
  let cur = defs[0];
  const paint = async () => {
    clear(holder).appendChild(h('div', { class: 'bar' }, h('span', { class: 'spin' }), h('span', { class: 'muted', text: ' 加载中…' })));
    [...bar.children].forEach((b, i) => b.classList.toggle('on', defs[i] === cur));
    try {
      const n = await cur.render(ctx);
      clear(holder);
      if (n instanceof Node) holder.appendChild(n);
    } catch (e) {
      clear(holder).appendChild(h('div', { class: 'empty', text: '加载失败：' + e.message }));
    }
  };
  ctx.reload = paint;
  defs.forEach((d) => bar.appendChild(h('button', { text: d.label, onclick: () => { cur = d; paint(); } })));
  const box = h('div', {}, bar, holder);
  paint();
  return { box, setCtx(next) { ctx = Object.assign(makeCtx(), next); ctx.reload = paint; } };
}

/* ------------------------------------------------------- 营期 / 系列 / 场次 */

let campCache = null;
async function loadCamps(force) {
  if (!campCache || force) campCache = (await api.get('/camps', { size: 50 })).list || [];
  return campCache;
}

const state = {
  campId: Number(sessionStorage.getItem('summergov.camp') || 0),
  seriesId: Number(sessionStorage.getItem('summergov.series') || 0),
  roundId: Number(sessionStorage.getItem('summergov.round') || 0),
};

let seriesCache = [];
async function loadSeries(campId) {
  seriesCache = (await api.get('/ms/series', { campId: campId || undefined, size: 50 })).list || [];
  if (!seriesCache.find((s) => s.id === state.seriesId)) state.seriesId = (seriesCache[0] || {}).id || 0;
  sessionStorage.setItem('summergov.series', state.seriesId);
  return seriesCache;
}

async function loadRounds(seriesId) {
  if (!seriesId) return [];
  const list = (await api.get(`/ms/series/${seriesId}/rounds`, { size: 60 })).list || [];
  if (!list.find((r) => r.id === state.roundId)) {
    const pref = list.filter((r) => r.results > 0) || [];
    state.roundId = (pref[pref.length - 1] || list[0] || {}).id || 0;
  }
  sessionStorage.setItem('summergov.round', state.roundId);
  return list;
}

async function topBar(rebuild) {
  /* 只持 ms:read 的身份（如 observer）没有 camp:read，不能碰 /camps，否则整页报错 */
  const hasCamp = api.can('camp:read');
  const camps = hasCamp ? await loadCamps(true) : [];
  if (hasCamp && !camps.length) return h('div', { class: 'empty', text: '还没有营期，请先在「寒暑假集训」里新建。' });
  if (hasCamp && !camps.find((c) => c.id === state.campId)) {
    const summer = camps.filter((c) => c.camp_type === 'summer');
    state.campId = ((summer[0] || camps.find((c) => c.signupCount > 0) || camps[0]) || {}).id || 0;
  }
  const camp = camps.find((c) => c.id === state.campId);
  const series = await loadSeries(state.campId);
  const rounds = await loadRounds(state.seriesId);
  const round = rounds.find((r) => r.id === state.roundId);

  const campSel = h('select', { onchange: (e) => { state.campId = Number(e.target.value); sessionStorage.setItem('summergov.camp', state.campId); state.seriesId = 0; state.roundId = 0; rebuild(); } },
    camps.map((c) => h('option', { value: c.id, selected: c.id === state.campId, text: `${c.name}（${c.campTypeLabel || api.dictLabel('camp_type', c.camp_type)}）` })));
  const seriesSel = h('select', { onchange: async (e) => { state.seriesId = Number(e.target.value); sessionStorage.setItem('summergov.series', state.seriesId); state.roundId = 0; await loadRounds(state.seriesId); rebuild(); } },
    series.length ? series.map((s) => h('option', { value: s.id, selected: s.id === state.seriesId, text: `${s.name}（${s.rounds || 0} 场）` })) : [h('option', { value: '', text: '本营期暂无联赛系列' })]);
  const roundSel = h('select', { onchange: (e) => { state.roundId = Number(e.target.value); sessionStorage.setItem('summergov.round', state.roundId); rebuild(); } },
    rounds.length ? rounds.map((r) => h('option', { value: r.id, selected: r.id === state.roundId, text: `第 ${r.round_no} 场 · ${r.contest_date}（${r.statusLabel}）` })) : [h('option', { value: '', text: '该系列暂无场次' })]);

  return h('div', {},
    h('div', { class: 'bar', style: 'align-items:center;flex-wrap:wrap' },
      camp ? h('b', { text: '营期' }) : null, camp ? campSel : null,
      camp ? statusBadge(camp.status, camp.statusLabel || api.dictLabel('camp_status', camp.status)) : null,
      h('b', { text: '联赛系列' }), seriesSel,
      h('b', { text: '当前场次' }), roundSel,
      round ? statusBadge(round.status, round.statusLabel) : null,
      h('span', { class: 'grow' }),
      h('button', { class: 'btn btn-sm', text: '刷新', onclick: rebuild })),
    h('div', { class: 'note', style: 'margin:6px 0 0' },
      (camp ? `营期 ${camp.start_date} ~ ${camp.end_date}（${camp.days || '-'} 天）· 报名 ${camp.signupCount || 0}/${camp.quota || '-'} · `
        + `名单阶段 ${camp.roster_status ? api.dictLabel('roster_lock_stage', camp.roster_status) : '未公示'} · 缺勤阈值 ${camp.absence_threshold || '-'} 次 · `
        : '当前身份只读联赛数据（无营期权限），名单、费用、后勤等 Tab 已隐藏。')
      + (round ? `本场 ${round.contest_date} ${round.start_time || ''} 时长 ${round.duration_min || '-'} 分钟，报名 ${round.registered || 0} 人，成绩 ${round.results || 0} 条，补题 ${round.makeups || 0} 条` : ' · 尚未选择场次')));
}

/* ==================================================================== 主视图 */

const summergov = async () => {
  const root = h('div');
  const rebuild = async () => {
    clear(root);
    const bar = await topBar(rebuild);
    const defs = [
      { label: '① 治理总览', render: overviewTab },
      { label: '② 系列与场次', render: seriesTab },
      { label: '③ 赛程日历', render: calendarTab },
      { label: '④ OJ账号', render: accountTab },
      { label: '⑤ 报名与递补', render: regTab },
      { label: '⑥ 成绩与导入', render: resultTab },
      { label: '⑦ 逐题明细', render: solveTab },
      { label: '⑧ 补题闭环', render: makeupTab },
      { label: '⑨ 赛后复盘', render: reviewTab },
      { label: '⑩ 看板趋势', perm: 'ms:read', render: boardTab },
      { label: '⑪ 名单与变更', perm: 'camp:read', render: rosterTab },
      { label: '⑫ 缺勤与淘汰', perm: 'camp:read', render: absenceTab },
      { label: '⑬ 费用台账', perm: ['camp:read', 'camp:fee'], render: feeTab },
      { label: '⑭ 留校与外出', perm: 'camp:read', render: stayTab },
      { label: '⑮ 黑名单', perm: 'camp:read', render: blacklistTab },
      { label: '⑯ 导师排班', perm: 'camp:read', render: mentorTab },
      { label: '⑰ 入营与分组', perm: 'camp:read', render: entryTab },
      { label: '⑱ 每日一报', perm: 'camp:read', render: reportTab },
    ].filter((d) => !d.perm || (Array.isArray(d.perm) ? d.perm.every((p) => api.can(p)) : api.can(d.perm)));
    root.appendChild(bar);
    root.appendChild(shell(defs, () => ({ campId: state.campId, seriesId: state.seriesId, roundId: state.roundId })).box);
  };
  await rebuild();
  return root;
};

/* ------------------------------------------------ 功能① 治理总览（两套清单） */

const STAGE_TONE = { done: 'ok', doing: 'warn', todo: 'danger' };

const overviewTab = async (ctx) => {
  const canCamp = api.can('camp:read') && ctx.campId;
  const [ops, ms] = await Promise.all([
    canCamp ? api.get(`/camps/${ctx.campId}/ops-summary`).catch((e) => ({ items: [], camp: {}, err: e.message })) : Promise.resolve({ items: [], camp: null, skip: true }),
    api.get('/ms/summary').catch((e) => ({ items: [], err: e.message })),
  ]);
  const stage = (it) => (it.stageLabel || it.stageCode || (it.ok ? 'done' : it.count ? 'doing' : 'todo'));
  const toRow = (it) => ({ label: `${it.no} ${it.name}`, value: Number(it.count) || 0, tone: STAGE_TONE[stage(it)] || '', note: it.note || '' });
  const msRows = (ms.items || []).map((it) => ({ label: it.name, value: Number(it.count) || 0, tone: it.ok ? 'ok' : 'danger', note: it.note || '' }));
  return h('div', {},
    h('div', { class: 'grid' },
      card('联赛与补题闭环 · 待办清单', [
        ms.err ? h('div', { class: 'empty', text: '无权读取：' + ms.err }) : null,
        msRows.length ? barList(msRows) : h('div', { class: 'empty', text: '暂无系列数据' }),
        (ms.upcoming || []).length ? h('div', { style: 'margin-top:10px' }, h('b', { text: '即将开赛' }),
          table([
            { label: '系列', get: (r) => r.name },
            { label: '场次', get: (r) => `第 ${r.round_no} 场` },
            { label: '开赛', get: (r) => r.date },
            { label: '报名截止', get: (r) => r.deadline },
            { label: '剩余', get: (r) => badge(`${r.daysLeft} 天`, Number(r.daysLeft) <= 2 ? 'danger' : Number(r.daysLeft) <= 5 ? 'warn' : 'ok') },
          ], ms.upcoming)) : null,
        (ms.pendingResultRounds || []).length ? h('div', { class: 'note', style: 'margin-top:8px' },
          `已开赛但未导入成绩的场次：${ms.pendingResultRounds.map((r) => `第 ${r.round_no} 场（${r.date}）`).join('、')}——这类场次会被 ⑦ 补题清单卡在「无逐题明细」。`) : null,
      ], { sub: 'msleague.js · 9 项' }),
      card('名单治理与后勤 · 待办清单', [
        ops.skip ? h('div', { class: 'empty', text: '当前身份没有营期数据权限（camp:read），此处不展示。' }) : null,
        ops.err ? h('div', { class: 'empty', text: '无权读取：' + ops.err }) : null,
        (ops.items || []).length ? table([
          { label: '#', width: '34px', get: (r) => r.no },
          { label: '事项', get: (r) => r.name },
          { label: '状态', width: '86px', get: (r) => badge(r.stageLabel || api.dictLabel('ops_stage', stage(r)) || stage(r), STAGE_TONE[stage(r)] || '') },
          { label: '待办数', align: 'right', width: '70px', get: (r) => Number(r.count) || 0 },
          { label: '口径说明', get: (r) => h('span', { class: 'muted', text: r.note || '-' }) },
        ], ops.items) : h('div', { class: 'empty', text: '暂无数据' }),
      ], { sub: `campops.js · 15 项 · ${ops.camp ? ops.camp.name : ''}` })));
};

/* ------------------------------------------- 功能② 联赛系列与场次（FR-SUM-003） */

const seriesTab = async (ctx) => {
  const d = await api.get(`/ms/series/${ctx.seriesId || 0}/detail`).catch(() => null);
  const list = (await api.get('/ms/series', { campId: ctx.campId })).list || [];
  const canM = api.can('ms:manage');

  const seriesForm = (s) => formModal({
    title: s ? `编辑联赛系列 · ${s.name}` : '新建联赛系列',
    desc: '系列=一届多场的暑假联赛（如「2026 暑假多校联合训练」）。归属营期后可直接按该营名单生成报名（③5 楼）。',
    fields: [
      { name: 'name', label: '系列名称', required: true, value: s && s.name, hint: '同名同年会被拒绝' },
      { name: 'short_name', label: '简称', value: s && s.short_name },
      { name: 'camp_id', label: '归属营期', type: 'select', options: () => loadCamps().then((cs) => cs.map((c) => ({ value: c.id, label: c.name }))), value: (s && s.camp_id) || ctx.campId },
      { name: 'platform', label: '主要 OJ', type: 'select', options: dopts('ms_platform'), value: s && s.platform },
      { name: 'season', label: '季节', type: 'select', options: [{ value: 'summer', label: '暑假' }, { value: 'winter', label: '寒假' }, { value: 'term', label: '学期内' }], value: (s && s.season) || 'summer' },
      { name: 'year', label: '年份', type: 'number', value: (s && s.year) || new Date().getFullYear() },
      { name: 'host_school', label: '主办方/牵头学校', value: s && s.host_school },
      { name: 'website', label: '官网/入口', value: s && s.website },
      { name: 'leader_member_id', label: '负责人', type: 'select', options: memberOpts, value: s && s.leader_member_id, placeholder: '（可选）' },
      { name: 'note', label: '备注', type: 'textarea', value: s && s.note },
    ],
    onSubmit: async (v) => {
      if (s) await api.patch(`/ms/series/${s.id}`, v); else await api.post('/ms/series', v);
      toast(s ? '系列已更新' : '系列已创建', 'ok'); ctx.reload();
    },
  });

  const roundForm = (r) => formModal({
    title: r ? `编辑场次 · 第 ${r.round_no} 场` : '新增场次',
    desc: '开赛日期与报名截止都会做真实日历校验（2026-13-45 这类会被拒 40246）；时段与其它系列冲突时先提示，确认无误再勾「已知冲突，仍然保存」。',
    fields: [
      { name: 'contest_date', label: '开赛日期', required: true, type: 'date', value: r && r.contest_date },
      { name: 'round_no', label: '场序', type: 'number', value: r && r.round_no, hint: '留空自动接续' },
      { name: 'name', label: '场次名称', value: r && r.name },
      { name: 'reg_deadline', label: '报名截止', type: 'date', value: r && r.reg_deadline, hint: '默认开赛前一天' },
      { name: 'start_time', label: '开始时间', value: (r && r.start_time) || '09:00' },
      { name: 'duration_min', label: '时长（分钟）', type: 'number', value: (r && r.duration_min) || 300 },
      { name: 'problem_count', label: '题目数', type: 'number', value: r && r.problem_count },
      { name: 'platform', label: 'OJ 平台', type: 'select', options: dopts('ms_platform'), value: r && r.platform },
      { name: 'contest_url', label: '比赛链接', value: r && r.contest_url },
      { name: 'need_account', label: '报名须先绑定 OJ 账号', type: 'checkbox', value: r ? !!Number(r.need_account) : true },
      { name: 'accept_conflict', label: '已知赛程冲突，仍然保存', type: 'checkbox', value: false, hint: '仅在上一轮提示冲突后勾选' },
      { name: 'note', label: '备注', type: 'textarea', value: r && r.note },
    ],
    onSubmit: async (v) => {
      if (r) await api.patch(`/ms/rounds/${r.id}`, v); else await api.post(`/ms/series/${ctx.seriesId}/rounds`, v);
      toast('已保存', 'ok'); ctx.reload();
    },
  });

  const advance = (r) => formModal({
    title: `推进场次状态 · 第 ${r.round_no} 场`,
    desc: '状态机：未开赛 → 报名中 → 已开赛 → 成绩已导入 → 已结束 → 已归档，不允许跳档（40236）；标「成绩已导入」前必须已有成绩记录。',
    fields: [
      { name: 'status', label: '目标状态', type: 'select', required: true, options: dopts('ms_round_status'), value: r.status },
      { name: 'note', label: '说明', type: 'textarea', value: r.note },
    ],
    onSubmit: async (v) => { await api.post(`/ms/rounds/${r.id}/status`, v); toast('状态已更新', 'ok'); ctx.reload(); },
  });

  return h('div', {},
    h('div', { class: 'grid' },
      card('联赛系列', [
        table([
          { label: '系列', get: (s) => h('b', { text: s.name }) },
          { label: '营期', get: (s) => s.camp_name || '-' },
          { label: '平台', get: (s) => badge(s.platformLabel || api.dictLabel('ms_platform', s.platform)) },
          { label: '状态', get: (s) => statusBadge(s.status, s.statusLabel) },
          { label: '场次/已赛', align: 'right', get: (s) => `${s.rounds || 0} / ${s.played || 0}` },
          { label: '成绩行', align: 'right', get: (s) => s.resultCount || 0 },
          { label: '负责人', get: (s) => s.leader_name || '-' },
          { label: '操作', width: '210px', nowrap: false, get: (s) => h('span', {},
            btn('查看场次', '', () => { state.seriesId = s.id; sessionStorage.setItem('summergov.series', s.id); state.roundId = 0; ctx.reload(); }),
            canM ? btn('编辑', '', () => seriesForm(s)) : null,
            canM ? btn('删除', 'danger', () => confirmBox(`删除系列「${s.name}」？若下面已有场次或成绩，需要再次确认强制删除。`, async () => { await api.del(`/ms/series/${s.id}`); toast('已删除', 'ok'); ctx.reload(); }, 'danger')) : null) },
        ], list, { empty: '本营期还没有联赛系列，点右上「新建系列」。' }),
      ], {
        actions: canM ? h('button', { class: 'btn primary btn-sm', text: '+ 新建系列', onclick: () => seriesForm(null) }) : null,
        sub: 'FR-SUM-003 多校训练管理（赛前部分）',
      }),
      d ? card(`场次列表 · ${d.series.name}`, [
        h('div', { class: 'note', style: 'margin-bottom:8px' },
          `系列共 ${d.stats.roundTotal} 场，已赛 ${d.stats.played} 场，待录成绩 ${d.stats.pendingResult} 场；名单来源：${d.stats.rosterSource === 'locked' ? '已锁定名单' : '审批通过报名'}（${d.stats.rosterCount} 人），营内平均名次 ${d.stats.avgCampRank || '-'}`),
        table([
          { label: '场序', width: '52px', get: (r) => `第 ${r.round_no} 场` },
          { label: '日期', width: '96px', get: (r) => `${r.contest_date}${r.daysLeft > 0 ? badge(`还有 ${r.daysLeft} 天`, 'info') : ''}` },
          { label: '时段', get: (r) => `${r.start_time || '-'} · ${r.duration_min || '-'}′` },
          { label: '报名截止', get: (r) => r.reg_deadline },
          { label: '状态', get: (r) => statusBadge(r.status, r.statusLabel) },
          { label: '榜单', get: (r) => Number(r.rank_locked) ? badge('已公示锁定', 'warn') : badge('未锁定') },
          { label: '报名', align: 'right', get: (r) => r.registered || 0 },
          { label: '成绩', align: 'right', get: (r) => r.results || 0 },
          { label: '补题', align: 'right', get: (r) => (r.makeups ? badge(r.makeups, 'warn') : '0') },
          { label: '操作', width: '250px', nowrap: false, get: (r) => h('span', {},
            btn('设为当前场次', 'primary', () => { state.roundId = r.id; sessionStorage.setItem('summergov.round', r.id); ctx.reload(); }),
            canM ? btn('编辑', '', () => roundForm(r)) : null,
            canM ? btn('推进状态', '', () => advance(r)) : null,
            canM ? btn('删除', 'danger', () => confirmBox(`删除第 ${r.round_no} 场？已有成绩时会被拒（40234），确需删除请在后端带 force。`, async () => { await api.del(`/ms/rounds/${r.id}`); toast('已删除', 'ok'); ctx.reload(); }, 'danger')) : null) },
        ], d.rounds, { empty: '该系列还没有场次' }),
      ], {
        actions: canM ? h('button', { class: 'btn primary btn-sm', text: '+ 新增场次', onclick: () => roundForm(null) }) : null,
        sub: '同一时段与其它系列重叠会提示（40235）',
      }) : null));
};

/* ------------------------------------------------------- 功能③ 赛程日历与冲突 */

const calendarTab = async (ctx) => {
  const from = today().slice(0, 8) + '01';
  const d = await api.get('/ms/calendar', { from, to: dayPlus(from, 75) });
  const busy = (d.calendar || []).filter((x) => (x.list || []).length);
  const goRound = (r) => { state.seriesId = r.series_id; state.roundId = r.id; sessionStorage.setItem('summergov.series', r.series_id); sessionStorage.setItem('summergov.round', r.id); ctx.reload(); };
  return h('div', {},
    h('div', { class: 'grid' },
      card('赛程日历', [
        h('div', { class: 'note', style: 'margin-bottom:8px' }, `${d.from} ~ ${d.to} 共 ${d.total} 场；同期跨系列冲突 ${d.conflictRounds || 0} 场（冲突在场次里以红标提示，新增/改期时后端会拦 40235）`),
        busy.length ? table([
          { label: '日期', width: '110px', get: (x) => `${x.date} 周${x.weekday}` },
          { label: '当天场次', get: (x) => (x.list || []).map((r) => h('div', { style: 'margin:2px 0' },
            h('a', { href: 'javascript:;', style: 'margin-right:6px', onclick: () => goRound(r), text: `${r.series_name || r.series || ''} 第 ${r.round_no} 场 · ${r.name || ''}` }),
            statusBadge(r.status, r.statusLabel || api.dictLabel('ms_round_status', r.status)),
            r.conflict ? badge('时段冲突', 'danger') : null)) },
        ], busy, { empty: '' }) : h('div', { class: 'empty', text: '该区间暂无排期' }),
      ], { sub: 'FR-SUM-003 赛程编排' }),
      card('近 30 天待办', [
        (() => {
          const soon = busy.filter((x) => x.date <= dayPlus(today(), 30));
          const rows = soon.flatMap((x) => (x.list || []).map((r) => ({ ...r, date: x.date, weekday: x.weekday })));
          if (!rows.length) return h('div', { class: 'empty', text: '近 30 天没有场次' });
          return table([
            { label: '日期', get: (r) => `${r.date} 周${r.weekday}` },
            { label: '场次', get: (r) => `第 ${r.round_no} 场` },
            { label: '报名截止', get: (r) => r.reg_deadline || '-' },
            { label: '状态', get: (r) => statusBadge(r.status, r.statusLabel) },
            { label: '该做的事', get: (r) => ({ unopened: '开赛前核对账号绑定与名单', opening: '确认报名并开放签到', running: '赛后 24h 内导入榜单', imported: '复核成绩并生成补题清单', finished: '写赛后复盘', archived: '已归档，只读' }[r.status] || '-') },
          ], rows);
        })(),
      ], { sub: '按状态给出的动作提示' })));
};

/* --------------------------------------- 功能④ OJ 账号绑定与缺口（19 楼） */

const accountTab = async (ctx) => {
  const [d, gap] = await Promise.all([
    api.get('/ms/accounts', { size: 300 }),
    api.get('/ms/accounts/gap', { campId: ctx.campId }).catch(() => null),
  ]);
  const canM = api.can('ms:manage');
  const mine = api.store.me && api.store.me.memberId;

  const accForm = (a) => formModal({
    title: a ? `改绑账号 · ${a.name}` : '登记 OJ 账号',
    desc: '报名要求先有绑定账号（19 楼）。主账号唯一，二次绑定同一平台会自动顶替；教练/部长可点「核验」，核验前系统只按 handle 文本对齐会员。',
    fields: [
      { name: 'member_id', label: '会员', type: 'select', required: !a, options: memberOpts, value: a && a.member_id, hint: a ? '改归属需走解绑后重绑' : undefined },
      { name: 'platform', label: '平台', type: 'select', required: !a, options: dopts('ms_platform'), value: a && a.platform },
      { name: 'handle', label: '账号 handle', required: true, value: a && a.handle },
      { name: 'is_primary', label: '设为该平台主账号', type: 'checkbox', value: a ? !!Number(a.is_primary) : true },
      { name: 'rating_last', label: '最近 rating', type: 'number', value: a && a.rating_last },
      { name: 'verified', label: '已核验（部长/教练）', type: 'checkbox', value: a ? !!Number(a.verified) : false },
      { name: 'note', label: '备注', type: 'textarea', value: a && a.note },
    ],
    onSubmit: async (v) => {
      if (a) await api.patch(`/ms/accounts/${a.id}`, v); else await api.post('/ms/accounts', v);
      toast('已保存', 'ok'); ctx.reload();
    },
  });

  return h('div', {},
    h('div', { class: 'grid' },
      card('账号台账', [
        h('div', { class: 'bar', style: 'margin-bottom:8px' },
          (d.platforms || []).map((p) => badge(`${p.label} ${p.bound}`, p.bound ? 'ok' : 'danger'))),
        table([
          { label: '会员', get: (a) => `${a.name}${a.id === mine ? '（我）' : ''}` },
          { label: '学号', get: (a) => a.student_no },
          { label: '梯队', get: (a) => badge(a.tierLabel || api.dictLabel('member_tier', a.tier), a.tier === 'main' ? 'ok' : a.tier === 'backup' ? 'warn' : '') },
          { label: '平台', get: (a) => a.platformLabel || api.dictLabel('ms_platform', a.platform) },
          { label: 'handle', get: (a) => h('b', { text: a.handle }) },
          { label: '主账号', get: (a) => (Number(a.is_primary) ? badge('主', 'info') : '-') },
          { label: '核验', get: (a) => (Number(a.verified) ? badge('已核验', 'ok') : badge('未核验', 'warn')) },
          { label: 'rating', align: 'right', get: (a) => a.rating_last },
          { label: '操作', width: '150px', nowrap: false, get: (a) => h('span', {},
            (canM || a.member_id === mine) ? btn('编辑', '', () => accForm(a)) : null,
            canM ? btn('解绑', 'danger', () => confirmBox(`解绑 ${a.name} 的 ${a.platformLabel || a.platform} 账号？已有成绩时后端会要求 force（40238）。`, async () => { await api.req('DELETE', `/ms/accounts/${a.id}`, { force: 1 }); toast('已解绑', 'ok'); ctx.reload(); }, 'danger')) : null) },
        ], d.list, { empty: '还没有账号绑定记录' }),
      ], {
        actions: h('span', {},
          btn('批量导入', 'btn-sm', () => formModal({
            title: '批量登记账号',
            desc: '一行一条：会员ID,平台,handle,主账号(1/0)。可从报名表复制。重复的 handle 会被拒。',
            fields: [
              { name: 'text', label: '内容', type: 'textarea', required: true, rows: 8, placeholder: '13,hdu,alice,1\n14,codeforces,bob,1' },
            ],
            onSubmit: async (v) => {
              const rows = String(v.text).split(/\n+/).map((l) => l.split(/[,，\t]/)).filter((x) => x.length >= 3)
                .map((x) => ({ member_id: Number(x[0]), platform: x[1].trim(), handle: x[2].trim(), is_primary: x[3] !== '0' }));
              if (!rows.length) return toast('没有解析到有效行', 'err');
              const r = await api.post('/ms/accounts', { rows });
              toast(`已登记 ${Array.isArray(r) ? r.length : (r.created ? r.created.length : rows.length)} 条`, 'ok'); ctx.reload();
            },
          }), canM),
          h('button', { class: 'btn primary btn-sm', text: '+ 新增账号', onclick: () => accForm(null), style: 'margin-left:6px', hidden: !canM }),
        ),
        sub: 'ms_account · 绑定后即可一键对齐报名 handle',
      }),
      gap ? card('账号绑定缺口', [
        h('div', { class: 'note', style: 'margin-bottom:8px' },
          `${gap.platformLabel || gap.platform} 平台：名单来源 ${gap.rosterSource === 'locked' ? '已锁定名单' : '审批通过报名'}（${gap.rosterCount} 人），已绑定 ${gap.bound} 人，未绑定 ${gap.missingCount} 人`),
        table([
          { label: '会员', get: (m) => m.name },
          { label: '学号', get: (m) => m.student_no },
          { label: '梯队', get: (m) => badge(m.tierLabel || api.dictLabel('member_tier', m.tier)) },
          { label: '操作', get: (m) => btn('去登记', 'primary', () => accForm({ member_id: m.id, name: m.name, platform: gap.platform, is_primary: 1 }), canM) },
        ], gap.missing || [], { empty: '名单内已全部绑定，可以直接生成报名' }),
      ], { sub: '报名前必须补齐的缺口（40238）' }) : null));
};

/* ------------------------------ 功能⑤ 报名、逾期释放与递补（24 楼 / 35 楼） */

const regTab = async (ctx) => {
  if (!ctx.roundId) return h('div', { class: 'empty', text: '请先在上方选择一个场次。' });
  const d = await api.get(`/ms/rounds/${ctx.roundId}/registrations`);
  const canM = api.can('ms:manage');
  const canReg = api.can('ct:register');
  const mine = api.store.me && api.store.me.memberId;
  const r = d.round || {};

  const regForm = () => formModal({
    title: '报名本场联赛',
    desc: `名单来源：${d.rosterSource === 'locked' ? '已锁定名单' : '审批通过报名'}（${d.rosterCount} 人）。非名单内会员报名会被提示（notInRoster）；截止已过需教练强制（40237）。`,
    fields: [
      { name: 'member_ids', label: '报名会员', type: 'multiselect', required: true, options: memberOpts, hint: '自己报名只勾自己' },
      { name: 'status', label: '报名状态', type: 'select', options: [{ value: 'confirmed', label: '直接确认' }, { value: 'pending', label: '待本人确认' }], value: 'confirmed' },
      { name: 'seat', label: '座位/机位', value: '', hint: '可留空' },
      { name: 'note', label: '备注', type: 'textarea' },
      { name: 'force', label: '已过期，教练强制补报', type: 'checkbox', value: false },
    ],
    onSubmit: async (v) => {
      const body = { member_ids: arrVal(v.member_ids, []).map(Number), status: v.status, seat: v.seat, note: v.note, force: v.force ? 1 : 0 };
      const x = await api.post(`/ms/rounds/${ctx.roundId}/registrations`, body);
      toast(`已提交 ${x.created ? x.created.length : body.member_ids.length} 人报名`, 'ok'); ctx.reload();
    },
  });

  return h('div', {},
    statCards([
      { k: '报名', v: d.total },
      { k: '名单人数', v: d.rosterCount, t: d.rosterSource === 'locked' ? '已锁定' : '审批通过' },
      { k: '名单外报名', v: d.notInRoster || 0, tone: d.notInRoster ? 'warn' : '' },
      { k: '未绑定账号', v: d.unbound || 0, tone: d.unbound ? 'danger' : '' },
      { k: '截止', v: r.reg_deadline || '-', t: r.statusLabel },
    ]),
    card('报名名单', [
      table([
        { label: '会员', get: (g) => `${g.name}${g.member_id === mine ? '（我）' : ''}` },
        { label: '学号', get: (g) => g.student_no },
        { label: '梯队', get: (g) => badge(g.tierLabel || api.dictLabel('member_tier', g.tier), g.tier === 'main' ? 'ok' : g.tier === 'backup' ? 'warn' : '') },
        { label: 'handle', get: (g) => g.handle || badge('未绑定', 'danger') },
        { label: '机位', get: (g) => g.seat },
        { label: '状态', get: (g) => statusBadge(g.status, g.statusLabel || api.dictLabel('ms_reg_status', g.status)) },
        { label: '来源', get: (g) => ({ roster: '按名单', manual: '人工', waitlist: '候补递补' }[g.via] || g.via || '-') },
        { label: '确认时间', get: (g) => g.confirmed_at || '-' },
        { label: '备注', get: (g) => h('span', { class: 'muted', text: g.note || '-' }) },
        { label: '操作', width: '180px', nowrap: false, get: (g) => h('span', {},
          btn('对齐账号', 'primary', async () => { const x = await api.post(`/ms/registrations/${g.id}/sync-handle`); toast(`已同步为 ${x.handle}`, 'ok'); ctx.reload(); }, (canM || g.member_id === mine) && !g.handle),
          (canM || g.member_id === mine) ? btn(g.status === 'pending' ? '确认' : '改机位', '', () => formModal({
            title: `报名记录 · ${g.name}`,
            desc: '代他人确认报名需要 ms:manage（队长/会员只能改自己的）。',
            fields: [
              { name: 'status', label: '状态', type: 'select', options: dopts('ms_reg_status'), value: g.status },
              { name: 'handle', label: 'handle', value: g.handle },
              { name: 'seat', label: '机位', value: g.seat },
              { name: 'note', label: '备注', value: g.note },
            ],
            onSubmit: async (v) => { await api.patch(`/ms/registrations/${g.id}`, v); toast('已更新', 'ok'); ctx.reload(); },
          })) : null,
          (canM || g.member_id === mine) ? btn('取消', 'danger', () => formModal({
            title: `取消报名 · ${g.name}`,
            desc: '取消后名额统计立即回落；代他人取消必须写原因（40256）。',
            fields: [{ name: 'reason', label: '取消原因', type: 'textarea', required: !canM || g.member_id !== mine }],
            onSubmit: async (v) => { await api.req('DELETE', `/ms/registrations/${g.id}`, v); toast('已取消', 'ok'); ctx.reload(); },
          })) : null) },
      ], d.list, { empty: '本场还没有报名记录' }),
    ], {
      actions: h('span', {},
        btn('按名单生成报名', 'btn-sm', () => confirmBox(`按${d.rosterSource === 'locked' ? '锁定' : '审批通过'}名单为 ${d.rosterCount} 人批量生成报名（已在名单外的旧报名会被标记释放）？`, async () => {
          const x = await api.post(`/ms/rounds/${ctx.roundId}/registrations/from-roster`, {});
          toast(`新增 ${x.created ? x.created.length : 0} 人，跳过 ${x.skipped ? x.skipped.length : 0}，释放 ${x.released ? x.released.length : 0}${x.blocked && x.blocked.length ? '，黑名单拦截 ' + x.blocked.length : ''}`, 'ok'); ctx.reload();
        }), canM),
        btn('逾期释放与递补', 'btn-sm', async () => {
          const x = await api.post(`/ms/rounds/${ctx.roundId}/registrations/auto-release`, {});
          if (x.released && x.released.length) toast(`释放 ${x.released.length} 个名额，递补 ${x.promoted.length} 人（候补池 ${x.backupPool}）`, 'ok');
          else toast(x.note || '暂无逾期记录', 'err');
          ctx.reload();
        }, canM),
        btn('报名截止催办', 'btn-sm', async () => {
          const x = await api.post(`/ms/rounds/${ctx.roundId}/reminders/scan`, { ignore_window: 1 });
          if (x.reason) { toast(x.reason, 'err'); return; }
          const a = x.items.ms_reg; const b = x.items.ms_makeup || {};
          toast(`报名催办 ${a.sent}（重复 ${a.duplicated}）· 补题催办 ${b.sent || 0}（重复 ${b.duplicated || 0}）`, 'ok'); ctx.reload();
        }, canM),
        h('button', { class: 'btn primary btn-sm', text: '+ 报名', onclick: regForm, style: 'margin-left:6px', hidden: !canReg }),
      ),
      sub: `第 ${r.round_no} 场 · ${r.contest_date} · ${r.statusLabel || ''}`,
    }));
};

/* --------------------------- 功能⑥ 成绩：人工录入 + CSV 导入 + 批次回滚（50 楼） */

const resultTab = async (ctx) => {
  if (!ctx.roundId) return h('div', { class: 'empty', text: '请先在上方选择一个场次。' });
  const [d, bs] = await Promise.all([
    api.get(`/ms/rounds/${ctx.roundId}/results`),
    api.get(`/ms/rounds/${ctx.roundId}/batches`).catch(() => ({ list: [] })),
  ]);
  const canR = api.can('ms:result');
  const r = d.round || {};

  const importCsv = () => formModal({
    title: '导入榜单 CSV',
    desc: '把 OJ 导出的榜单整段粘进来（首行表头，需含 handle 列；有 A-K 之类的题号列会同时生成逐题明细，供 ⑦⑧ 使用）。'
      + '全量模式会先软删本场旧行再写入，且保留旧行的题目标题；未匹配率超过阈值可自动回滚（40245 系列错误会逐条列在批次明细里）。',
    wide: true,
    fields: [
      { name: 'csv', label: 'CSV 内容', type: 'textarea', required: true, rows: 12, placeholder: 'rank,handle,solved,A,B,C\n1,alice,7,20:01,-,/\n2,bob,6,-,12:30,/' },
      { name: 'filename', label: '文件名（留痕用）', value: 'paste.csv' },
      { name: 'mode', label: '导入模式', type: 'select', options: [{ value: 'full', label: '全量覆盖（先清本场）' }, { value: 'incremental', label: '增量追加' }], value: 'full' },
      { name: 'fail_limit', label: '未匹配行数阈值', type: 'number', hint: '超过则整批回滚，留空不启用' },
      { name: 'force', label: '已公示锁定仍要导入', type: 'checkbox', value: false },
    ],
    onSubmit: async (v) => {
      const x = await api.post(`/ms/rounds/${ctx.roundId}/results/import`, { csv: v.csv, filename: v.filename, mode: v.mode, fail_limit: v.fail_limit, force: v.force ? 1 : 0 });
      toast(`批次 #${x.batch_id || x.id || ''}：成功 ${x.rowsOk ?? x.ok ?? '-'} 行，失败 ${x.rowsFail ?? x.fail ?? '-'} 行`, 'ok');
      ctx.reload();
    },
  });

  const manualResult = () => formModal({
    title: '人工录入成绩',
    desc: '适合线下赛/没有 CSV 的情况。可一次填多人，用「会员,名次,过题数,罚时」每行一条。',
    fields: [
      { name: 'text', label: '成绩行', type: 'textarea', required: true, rows: 6, placeholder: '13,4,7,840\n14,9,6,1020' },
      { name: 'force', label: '已公示锁定仍要录入', type: 'checkbox', value: false },
    ],
    onSubmit: async (v) => {
      const rows = String(v.text).split(/\n+/).map((l) => l.split(/[,，]/)).filter((x) => x.length >= 2)
        .map((x) => ({ member_id: Number(x[0]), rank_camp: Number(x[1]), solved: Number(x[2] || 0), penalty: Number(x[3] || 0) }));
      const x = await api.post(`/ms/rounds/${ctx.roundId}/results`, { rows, force: v.force ? 1 : 0 });
      toast(`已写入 ${x.created ? x.created.length : rows.length} 条`, 'ok'); ctx.reload();
    },
  });

  return h('div', {},
    h('div', { class: 'grid' },
      card('本场榜单', [
        h('div', { class: 'note', style: 'margin-bottom:8px' },
          `共 ${d.total} 条，handle 对齐会员 ${d.matched} 条，未匹配 ${d.unmatched} 条${d.unmatched ? '（未匹配不会写成绩，需在账号绑定里补 handle 后重导）' : ''}，已公示 ${d.confirmed} 条；${Number(r.rank_locked) ? '榜单已锁定，再录入/删除需强制' : '榜单未锁定'}`),
        table([
          { label: '营内名次', align: 'right', get: (x) => x.rank_camp === null || x.rank_camp === undefined ? '-' : x.rank_camp },
          { label: '原榜名次', align: 'right', get: (x) => x.rank_orig },
          { label: '会员', get: (x) => x.name || badge('未匹配', 'danger') },
          { label: '梯队', get: (x) => badge(x.tierLabel || api.dictLabel('member_tier', x.tier)) },
          { label: 'handle', get: (x) => x.handle },
          { label: '过题', align: 'right', get: (x) => x.solved },
          { label: '罚时', align: 'right', get: (x) => x.penalty },
          { label: 'rating变化', align: 'right', get: (x) => (x.rating_change ? badge((Number(x.rating_change) > 0 ? '+' : '') + x.rating_change, Number(x.rating_change) > 0 ? 'ok' : 'danger') : '-') },
          { label: '与上一名差', align: 'right', get: (x) => (x.gap === null || x.gap === undefined ? '-' : x.gap) },
          { label: '来源', get: (x) => badge(x.sourceLabel || api.dictLabel('ms_result_source', x.source), x.source === 'import' ? 'info' : '') },
          { label: '公示', get: (x) => (Number(x.confirmed) ? badge('已公示', 'ok') : '-') },
          { label: '操作', width: '90px', get: (x) => btn('删除', 'danger', () => confirmBox(`删除 ${x.name || x.handle} 的本场成绩？已公示的需强制（40244）。`, async () => { await api.req('DELETE', `/ms/results/${x.id}`, { force: 1 }); toast('已删除', 'ok'); ctx.reload(); }, 'danger'), canR) },
        ], d.list, { empty: '还没有成绩，先导入 CSV 或人工录入' }),
      ], {
        actions: h('span', {},
          btn('导入 CSV', 'primary', importCsv, canR),
          btn('人工录入', '', manualResult, canR),
          btn(Number(r.rank_locked) ? '解除公示' : '确认公示榜单', '', async () => {
            const pass = !Number(r.rank_locked);
            await api.post(`/ms/rounds/${ctx.roundId}/results/confirm`, { pass });
            toast(pass ? '榜单已公示并锁定' : '已解除锁定', 'ok'); ctx.reload();
          }, canR),
        ),
        sub: 'FR-SUM-006 多校赛成绩管理',
      }),
      card('导入批次（可回滚）', [
        table([
          { label: '批次', align: 'right', get: (b) => '#' + b.id },
          { label: '文件', get: (b) => b.filename },
          { label: '模式', get: (b) => (b.mode === 'incremental' ? '增量' : '全量') },
          { label: '总行', align: 'right', get: (b) => b.rows_total },
          { label: '成功', align: 'right', get: (b) => badge(b.rows_ok, 'ok') },
          { label: '失败', align: 'right', get: (b) => (Number(b.rows_fail) ? badge(b.rows_fail, 'danger') : '0') },
          { label: '操作人', get: (b) => b.operator },
          { label: '时间', get: (b) => (b.operated_at || '').slice(0, 16) },
          { label: '状态', get: (b) => (Number(b.rolled_back) ? badge('已回滚', 'muted') : badge('生效中', 'ok')) },
          { label: '操作', width: '120px', get: (b) => h('span', {},
            btn('失败明细', '', () => modal({ title: `批次 #${b.id} 失败明细`, wide: true, body: h('pre', { style: 'white-space:pre-wrap', text: b.fail_detail || '本批无失败行' }) })),
            Number(b.rolled_back) ? null : btn('回滚', 'danger', () => formModal({
              title: `回滚批次 #${b.id}`,
              desc: '回滚会把本批次导入的成绩与逐题明细标记失效，其它批次不动；已公示锁定的场次需强制。',
              fields: [{ name: 'reason', label: '回滚原因', type: 'textarea', required: true }, { name: 'force', label: '已公示仍要回滚', type: 'checkbox', value: false }],
              onSubmit: async (v) => { await api.post(`/ms/batches/${b.id}/rollback`, { reason: v.reason, force: v.force ? 1 : 0 }); toast('已回滚', 'ok'); ctx.reload(); },
            }), canR)) },
        ], bs.list, { empty: '还没有导入批次' }),
      ], { sub: `共 ${bs.total || 0} 批 · 自动抓榜一律不做（50/48/37 楼共识）` })));
};

/* ------------------------------- 功能⑦ 逐题明细（矩阵）与本场分析（18 楼） */

const SOLVE_TONE = { ac: 'ok', wa: 'warn', tle: 'warn', re: 'danger', ce: 'danger', none: 'muted' };

const solveTab = async (ctx) => {
  if (!ctx.roundId) return h('div', { class: 'empty', text: '请先在上方选择一个场次。' });
  const [d, an] = await Promise.all([
    api.get(`/ms/rounds/${ctx.roundId}/solves`),
    api.get(`/ms/rounds/${ctx.roundId}/analysis`).catch(() => null),
  ]);
  const canR = api.can('ms:result');
  const codes = d.codes || [];

  const patchCell = (m, code) => formModal({
    title: `${m.name} · ${code} 题`,
    desc: '补录/修正单个题号的通过状态。补录时会带上题库标题，避免 ⑧ 生成补题清单时匹配不到题（这是之前 CSV 导入丢标题的坑）。',
    fields: [
      { name: 'status', label: '状态', type: 'select', required: true, options: dopts('ms_solve_status'), value: (m.cells || {})[code] && (m.cells || {})[code].status || 'none' },
      { name: 'prob_title', label: '题目标题', value: (m.cells || {})[code] && (m.cells || {})[code].title, hint: '留空则沿用本场已有标题' },
      { name: 'attempts', label: '提交次数', type: 'number', value: (m.cells || {})[code] && (m.cells || {})[code].attempts },
      { name: 'first_ac_time_min', label: '首过用时（分钟）', type: 'number', value: (m.cells || {})[code] && (m.cells || {})[code].time },
    ],
    onSubmit: async (v) => {
      await api.post(`/ms/rounds/${ctx.roundId}/solves`, { rows: [{ member_id: m.member_id, prob_code: code, ...v }] });
      toast('已补录', 'ok'); ctx.reload();
    },
  });

  return h('div', {},
    an ? statCards([
      { k: '参赛会员', v: an.members, t: `场外 ${an.outerPlayers} 人` },
      { k: '人均过题', v: an.avgSolved },
      { k: '完赛率', v: pctv(an.solvedRate), tone: an.solvedRate >= 60 ? 'ok' : 'warn' },
      { k: '最难', v: an.hardest ? an.hardest.code : '-', t: an.hardest ? `通过率 ${pctv(an.hardest.rate)}` : '' },
      { k: '最易', v: an.easiest ? an.easiest.code : '-', t: an.easiest ? `通过率 ${pctv(an.easiest.rate)}` : '' },
      { k: '卡题人数', v: (an.stuck || []).length, tone: (an.stuck || []).length ? 'warn' : '' },
    ]) : null,
    h('div', { class: 'grid' },
      card('逐题矩阵（点格子可补录）', [
        table([
          { label: '会员', get: (m) => m.name },
          ...codes.map((c) => ({
            label: c, width: '46px', get: (m) => {
              const cell = (m.cells || {})[c];
              const key = cell ? (cell.status || (Number(cell.solved) ? 'ac' : 'none')) : 'none';
              return btn(cell ? (key === 'ac' ? '✓' : key.toUpperCase()) : '·', SOLVE_TONE[key] === 'ok' ? 'btn-sm' : 'btn-sm ghost', () => patchCell(m, c), canR) || badge(cell ? key : '-', SOLVE_TONE[key]);
            },
          })),
          { label: '过题', align: 'right', get: (m) => m.solved },
          { label: '未过', align: 'right', get: (m) => (m.unsolved ? badge(m.unsolved, 'warn') : '0') },
        ], d.matrix || [], { empty: '本场还没有逐题明细：导入含题号列的 CSV，或在这里逐格补录' }),
      ], { sub: `${d.total || 0} 条明细 · 题号 ${codes.join(' ') || '-'}` }),
      an ? h('div', {},
        card('题目通过率', barList((an.passRate || []).map((p) => ({ label: `${p.code}${p.hard ? '（难）' : ''}`, value: Number(p.rate) || 0, tone: p.rate >= 60 ? 'ok' : p.rate >= 30 ? 'warn' : 'danger' }))), { sub: '会员内部口径，不含场外选手' }),
        card('卡住最久的人（未过题数）', table([
          { label: '会员', get: (s) => s.name },
          { label: '未过题', align: 'right', get: (s) => badge(s.unsolved, 'danger') },
        ], an.stuck || [], { empty: '没有会员有明显卡题' })),
        card('提交状态分布', (an.statusDist || []).length ? table([{ label: '状态', get: (x) => x.label || x.code }, { label: '题次数', align: 'right', get: (x) => x.count }], an.statusDist) : h('div', { class: 'empty', text: '暂无' }))) : null));
};

/* ------------------------- 功能⑧ 补题闭环：生成 → 完成 → 核验 → 同步错题本（18 楼） */

const makeupTab = async (ctx) => {
  const canM = api.can('ms:manage');
  const isMember = !canM;
  const d = await api.get('/ms/makeups', isMember ? { mine: 1, campId: ctx.campId } : { campId: ctx.campId, roundId: state.roundId || undefined, size: 200 });
  const st = await api.get('/ms/makeups/stats', { campId: ctx.campId }).catch(() => null);

  const flow = (m) => formModal({
    title: `补题流转 · ${m.name} ${m.prob_code}`,
    desc: '状态：未开始 → 进行中 → 已补通过（须附题解/提交记录引用，40252）→ 已核验（只有教练/部长能点，核验后同步错题本）。',
    fields: [
      { name: 'status', label: '目标状态', type: 'select', required: true, options: dopts('ms_makeup_status'), value: m.status },
      { name: 'solution_ref', label: '题解 / 提交记录链接', value: m.solution_ref, hint: '标记「已补通过」必填' },
      { name: 'verify_note', label: '核验意见', type: 'textarea', value: m.verify_note, hint: '核验时可写错因与后续动作' },
      { name: 'deadline', label: '顺延截止（可选）', type: 'date', value: m.deadline },
    ],
    onSubmit: async (v) => { await api.patch(`/ms/makeups/${m.id}`, v); toast('已更新', 'ok'); ctx.reload(); },
  });

  return h('div', {},
    h('div', { class: 'grid' },
      card(isMember ? '我的补题' : '补题清单', [
        h('div', { class: 'bar', style: 'margin-bottom:8px' },
          (d.byStatus || []).map((x) => badge(`${x.label} ${x.count}`, x.code === 'overdue' || x.code === 'pending' ? 'warn' : x.code === 'verified' ? 'ok' : '')),
          Number(d.overdue) ? badge(`逾期 ${d.overdue} 条`, 'danger') : null),
        table([
          { label: '会员', get: (m) => m.name },
          { label: '场次', get: (m) => (m.series_name ? `${m.series_name} R${m.round_no}` : '手补/自训') },
          { label: '题号', width: '52px', get: (m) => h('b', { text: m.prob_code }) },
          { label: '题目标题', get: (m) => m.prob_title || badge('无标题（同步错题本会被拦 40245）', 'danger') },
          { label: '来源', get: (m) => badge(m.sourceLabel || api.dictLabel('ms_makeup_source', m.source), m.source === 'auto_round' ? 'info' : '') },
          { label: '状态', get: (m) => statusBadge(m.status, m.statusLabel) },
          { label: '截止', get: (m) => (Number(m.isOverdue) ? badge(`${m.deadline} 已逾期`, 'danger') : `${m.deadline}${m.daysLeft > 0 ? `（剩 ${m.daysLeft} 天）` : ''}`) },
          { label: '题解引用', get: (m) => (m.solution_ref ? h('a', { href: m.solution_ref, target: '_blank', text: m.solution_ref.length > 22 ? m.solution_ref.slice(0, 22) + '…' : m.solution_ref }) : badge('未填', 'warn')) },
          { label: '错题本', get: (m) => (m.wrong_book_id ? badge(`#${m.wrong_book_id}`, 'ok') : '-') },
          { label: '操作', width: '190px', nowrap: false, get: (m) => h('span', {},
            btn('推进状态', 'primary', () => flow(m)),
            canM && !m.wrong_book_id ? btn('同步错题本', '', async () => { const x = await api.post(`/ms/makeups/${m.id}/sync-wrongbook`); toast(`已写入错题本 #${x.wrongBookId || x.wrong_book_id || x.id || ''}`, 'ok'); ctx.reload(); }) : null) },
        ], d.list, { empty: isMember ? '你目前没有待补的题，保持住' : '还没有补题项：赛后可点「生成补题清单」' }),
      ], {
        actions: h('span', {},
          btn('生成补题清单', 'primary', () => formModal({
            title: '由本场未通过题自动生成补题清单',
            desc: '取当前场次的逐题明细里所有「未通过」行生成补题项，默认截止=开赛次日；同一会员同一题不重复；生成后自动推送给相关会员。',
            fields: [
              { name: 'deadline', label: '补题截止日期', type: 'date', hint: '留空=开赛日期+1 天' },
            ],
            onSubmit: async (v) => {
              const x = await api.post(`/ms/rounds/${ctx.roundId}/makeups/generate`, v);
              toast(`新增 ${x.created.length} 条，跳过 ${x.skipped.length} 条（未过题 ${x.unsolvedTotal}，涉及 ${x.members} 人）`, 'ok'); ctx.reload();
            },
          }), canM && ctx.roundId),
          btn('手工补录', '', () => formModal({
            title: '手工登记补题项',
            desc: '适合自训弱项、课堂遗留题。一行一条：会员ID,题号,标题,截止日期。',
            fields: [
              { name: 'text', label: '内容', type: 'textarea', required: true, rows: 6, placeholder: '13,D,线段树合并,2026-08-05' },
              { name: 'source', label: '来源', type: 'select', options: dopts('ms_makeup_source'), value: 'manual' },
              { name: 'overwrite', label: '已存在则覆盖', type: 'checkbox', value: false },
            ],
            onSubmit: async (v) => {
              const rows = String(v.text).split(/\n+/).map((l) => l.split(/[,，]/)).filter((x) => x.length >= 2)
                .map((x) => ({ member_id: Number(x[0]), prob_code: x[1].trim(), prob_title: (x[2] || '').trim() || null, deadline: (x[3] || '').trim() || undefined, camp_id: ctx.campId, source: v.source }));
              const x = await api.post('/ms/makeups', { rows, overwrite: v.overwrite ? 1 : 0 });
              toast(`已登记 ${x.created.length} 条，跳过 ${x.skipped.length} 条`, 'ok'); ctx.reload();
            },
          }), canM),
          btn('扫描逾期', '', async () => { const x = await api.post('/ms/makeups/scan-overdue', {}); toast(`标记逾期 ${x.marked ? x.marked.length : (x.overdue || 0)} 条`, 'ok'); ctx.reload(); }, canM),
        ),
        sub: 'FR-SUM-006 补题闭环 · 未过题自动进清单',
      }),
      st ? h('div', {},
        statCards([
          { k: '补题总数', v: st.items },
          { k: '涉及人数', v: st.people },
          { k: '完成率', v: pctv(st.overallRate), tone: st.overallRate >= 80 ? 'ok' : st.overallRate >= 50 ? 'warn' : 'danger' },
          { k: '逾期', v: st.overdueCount, tone: st.overdueCount ? 'danger' : 'ok' },
        ]),
        card('补题完成榜', table([
          { label: '#', align: 'right', width: '40px', get: (x) => x.rank },
          { label: '会员', get: (x) => x.name },
          { label: '梯队', get: (x) => badge(x.tierLabel || api.dictLabel('member_tier', x.tier)) },
          { label: '总数', align: 'right', get: (x) => x.total },
          { label: '已补', align: 'right', get: (x) => x.done },
          { label: '已核验', align: 'right', get: (x) => x.verified },
          { label: '逾期', align: 'right', get: (x) => (x.overdue ? badge(x.overdue, 'danger') : '0') },
          { label: '完成率', align: 'right', get: (x) => rate(x.rate) },
        ], st.leaderboard || [], { empty: '暂无补题数据' }), { sub: '按完成率排序' }),
        card('题目维度补题情况', table([
          { label: '题号', get: (x) => x.prob_code },
          { label: '标题', get: (x) => x.prob_title || '-' },
          { label: '布置', align: 'right', get: (x) => x.total },
          { label: '已补', align: 'right', get: (x) => x.solved },
          { label: '完成率', align: 'right', get: (x) => rate(x.rate) },
        ], (st.byProblem || []).slice(0, 15), { empty: '暂无' }), { sub: '完成率低 = 共性薄弱点，回⑦看板复盘' })) : null));
};

/* -------------------------------- 功能⑨ 赛后复盘 + ⑩ 看板趋势（13 楼 / 18 楼） */

const reviewTab = async (ctx) => {
  const canM = api.can('ms:manage');
  const d = await api.get('/ms/reviews', { campId: ctx.campId, roundId: state.roundId || undefined });
  const mine = api.store.me && api.store.me.memberId;
  const form = async (v) => formModal({
    title: v ? `编辑复盘 · ${v.title || v.levelLabel}` : '写赛后复盘',
    desc: '三种层级：场次（全场总结，需 ms:manage）、队伍（须选队伍）、个人（默认落到当前登录会员，代他人写个人复盘需要 ms:manage，403）。同层级重复提交会被拦（40243），可勾选覆盖。',
    wide: true,
    fields: [
      { name: 'level', label: '层级', type: 'select', required: true, options: dopts('ms_review_level'), value: (v && v.level) || (canM ? 'round' : 'personal') },
      { name: 'round_id', label: '关联场次', type: 'select', options: (await loadRounds(state.seriesId)).map((r) => ({ value: r.id, label: `第 ${r.round_no} 场 · ${r.contest_date}` })), value: (v && v.round_id) || ctx.roundId },
      { name: 'member_id', label: '个人复盘归属', type: 'select', options: memberOpts, value: v && v.member_id, hint: canM ? '留空=本人；代他人需 ms:manage' : '只能写自己的' },
      { name: 'team_id', label: '队伍（队伍复盘必填）', hint: '可在「组队管理」里查队伍 ID' },
      { name: 'review_date', label: '复盘日期', type: 'date', value: (v && v.review_date) || today() },
      { name: 'title', label: '标题', value: v && v.title },
      { name: 'content', label: '复盘正文', type: 'textarea', required: true, rows: 6, value: v && v.content },
      { name: 'problem_focus', label: '问题聚焦', type: 'textarea', value: v && v.problem_focus },
      { name: 'next_action', label: '下一步动作', type: 'textarea', value: v && v.next_action },
      { name: 'overwrite', label: '已存在同级复盘则覆盖', type: 'checkbox', value: false },
    ],
    onSubmit: async (x) => {
      if (v) await api.patch(`/ms/reviews/${v.id}`, x); else await api.post('/ms/reviews', x);
      toast('已保存', 'ok'); ctx.reload();
    },
  });
  return h('div', {},
    card('复盘归档', [
      table([
        { label: '日期', width: '96px', get: (v) => v.review_date },
        { label: '层级', get: (v) => badge(v.levelLabel || v.level, v.level === 'round' ? 'info' : v.level === 'team' ? '' : 'ok') },
        { label: '场次', get: (v) => (v.series_name ? `${v.series_name} R${v.round_no}` : '未关联') },
        { label: '对象', get: (v) => v.member_name || v.team_name || '全场' },
        { label: '标题', get: (v) => v.title || h('span', { class: 'muted', text: (v.content || '').slice(0, 18) + '…' }) },
        { label: '问题聚焦', get: (v) => h('span', { class: 'muted', text: v.problem_focus || '-' }) },
        { label: '下一步', get: (v) => h('span', { class: 'muted', text: v.next_action || '-' }) },
        { label: '作者', get: (v) => v.author },
        { label: '操作', width: '120px', get: (v) => h('span', {},
          (canM || v.member_id === mine || v.created_by === (api.store.me && api.store.me.username)) ? btn('编辑', '', () => form(v)) : null,
          btn('查看', '', () => modal({ title: `复盘 · ${v.review_date}`, wide: true, body: h('div', {}, kv([['层级', v.levelLabel], ['场次', `${v.series_name || ''} 第 ${v.round_no || '-'} 场`], ['对象', v.member_name || v.team_name || '全场'], ['作者', v.author], ['日期', v.review_date]]), h('h4', { text: '正文' }), h('div', { style: 'white-space:pre-wrap', text: v.content }), v.problem_focus ? h('h4', { text: '问题聚焦' }) : null, v.problem_focus ? h('div', { style: 'white-space:pre-wrap', text: v.problem_focus }) : null, v.next_action ? h('h4', { text: '下一步动作' }) : null, v.next_action ? h('div', { style: 'white-space:pre-wrap', text: v.next_action }) : null) }))) },
      ], d.list, { empty: '还没有复盘，赛后可点「写复盘」' }),
    ], {
      /* 后端 POST /ms/reviews 只要 ms:read，且非 ms:manage 只能写自己的个人复盘（越权 403）；
         入口按同一口径显隐，避免点下去才被后端拦 */
      actions: api.can('ms:read') ? h('button', { class: 'btn primary btn-sm', text: '+ 写复盘', onclick: () => form(null) }) : null,
      sub: 'FR-SUM-006 赛后复盘 · 个人/队伍/场次三级',
    }));
};

const boardTab = async (ctx) => {
  const [d, an] = await Promise.all([
    api.get('/ms/dashboard', { campId: ctx.campId }),
    api.get(`/ms/rounds/${ctx.roundId || 0}/analysis`).catch(() => null),
  ]);
  const trend = (d.trend || []).map((t) => ({ x: t.round_no, label: `R${t.round_no}`, y: Number(t.avgCampRank) || 0 }));
  const solved = (d.trend || []).map((t) => ({ x: t.round_no, label: `R${t.round_no}`, y: Number(t.avgSolved) || 0 }));
  return h('div', {},
    statCards([
      { k: '系列场次', v: d.rounds, t: '本营期累计' },
      { k: '参与会员', v: (d.members || []).length },
      { k: '补题完成率', v: pctv(d.makeupRate && d.makeupRate.overall ? d.makeupRate.overall.rate : (d.makeupRate || []).length ? Math.round((d.makeupRate || []).reduce((a, b) => a + (Number(b.rate) || 0), 0) / (d.makeupRate || []).length) : 0) },
      { k: '待录成绩', v: (d.rounds || 0) - (d.trend || []).length, tone: (d.rounds || 0) > (d.trend || []).length ? 'warn' : 'ok' },
    ]),
    h('div', { class: 'grid' },
      card('营内平均名次走势（越低越好）', trend.length ? h('div', {}, lineChart(trend), h('div', { class: 'muted', text: '横轴为场序，纵轴为营内平均名次' })) : h('div', { class: 'empty', text: '还没有成绩走势数据' })),
      card('人均过题数走势', solved.length ? h('div', {}, lineChart(solved)) : h('div', { class: 'empty', text: '暂无' }),
        { sub: (d.trend || []).length ? `最新一场 ${d.trend[d.trend.length - 1].series_name || ''} R${d.trend[d.trend.length - 1].round_no}：人均 ${d.trend[d.trend.length - 1].avgSolved} 题，最好名次 ${d.trend[d.trend.length - 1].bestRank || '-'}，场外 ${d.trend[d.trend.length - 1].outerPlayers || 0} 人` : '' }),
      card('会员累计表现', table([
        { label: '会员', get: (m) => m.name },
        { label: '梯队', get: (m) => badge(m.tierLabel || api.dictLabel('member_tier', m.tier)) },
        { label: '出场', align: 'right', get: (m) => m.played },
        { label: '累计过题', align: 'right', get: (m) => m.totalSolved },
        { label: '最好名次', align: 'right', get: (m) => m.bestRank },
        { label: 'rating 变化', align: 'right', get: (m) => (m.ratingChange ? badge((Number(m.ratingChange) > 0 ? '+' : '') + m.ratingChange, Number(m.ratingChange) > 0 ? 'ok' : 'danger') : '-') },
      ], (d.members || []).slice().sort((a, b) => (b.totalSolved || 0) - (a.totalSolved || 0)).slice(0, 25), { empty: '暂无会员数据' }), { sub: '13 楼：数据看板要能横向比较，但不做跨校同题排行' }),
      card('补题完成率（按人）', barList((d.makeupRate || []).slice().sort((a, b) => (Number(a.rate) || 0) - (Number(b.rate) || 0)).slice(0, 12).map((x) => ({ label: x.name, value: Number(x.rate) || 0, tone: x.rate >= 80 ? 'ok' : x.rate >= 50 ? 'warn' : 'danger' }))), { sub: '垫底的先找谈话，配合 ⑫ 缺勤一起看' })),
    an ? card(`当前场次结论 · 第 ${an.round.round_no} 场（${an.round.contest_date}）`, kv([
      ['会员数', `${an.members}（场外 ${an.outerPlayers}）`],
      ['人均过题', an.avgSolved],
      ['完赛率', pctv(an.solvedRate)],
      ['平均与上一名差', an.avgCampGap],
      ['最难', an.hardest ? `${an.hardest.code}（${pctv(an.hardest.rate)}）` : '-'],
      ['最易', an.easiest ? `${an.easiest.code}（${pctv(an.easiest.rate)}）` : '-'],
    ])) : null);
};

/* ------------------- 功能⑪ 名单公示、锁定与变更双签（35 楼：锁定后变更需双方队长+竞赛部） */

const rosterTab = async (ctx) => {
  const [d, lk, ch] = await Promise.all([
    api.get(`/camps/${ctx.campId}/roster`),
    api.get(`/camps/${ctx.campId}/roster/locks`),
    api.get(`/camps/${ctx.campId}/roster-changes`).catch(() => ({ list: [], byStatus: [] })),
  ]);
  const canR = api.can('camp:roster');
  const canSign = api.can('camp:signup');
  const lock = d.lock;

  const newLock = () => formModal({
    title: '发起名单公示',
    desc: '按当前可用名单（已锁定 or 审批通过报名）生成第 N 轮公示快照，公示期默认取营期设置的天数；公示会给全员推送核对提醒。',
    fields: [
      { name: 'stage', label: '初始阶段', type: 'select', options: [{ value: 'draft', label: '草稿（先内部核对）' }, { value: 'publicity', label: '公示中（推送全员）' }], value: 'publicity' },
      { name: 'public_at', label: '公示起始日', type: 'date', value: today() },
      { name: 'public_days', label: '公示天数', type: 'number', value: d.camp.public_days || 3 },
      { name: 'notify', label: '同时推送核对提醒', type: 'checkbox', value: true },
      { name: 'note', label: '说明', type: 'textarea' },
    ],
    onSubmit: async (v) => { const x = await api.post(`/camps/${ctx.campId}/roster/locks`, v); toast(`已生成公示快照 ${x.memberCount || x.member_count || ''} 人`, 'ok'); ctx.reload(); },
  });

  const advanceLock = (L) => formModal({
    title: `推进公示轮次 #${L.lock_no}`,
    desc: '阶段流：公示中 → 已锁定 → 已归档；锁定后报名名单冻结，变更必须走「名单变更」双签（队长 + 竞赛部）。',
    fields: [
      { name: 'stage', label: '目标阶段', type: 'select', required: true, options: dopts('roster_lock_stage'), value: L.stage },
      { name: 'note', label: '说明', type: 'textarea', value: L.note },
    ],
    onSubmit: async (v) => { await api.patch(`/camp-roster-locks/${L.id}/stage`, v); toast('阶段已更新', 'ok'); ctx.reload(); },
  });

  const newChange = () => formModal({
    title: '提交名单变更申请',
    desc: '锁定后的增/减/换人都走这里：填原因，队长一签、竞赛部二签；移出名单会同步把报名置为驳回并写进个人备注。',
    fields: [
      { name: 'member_id', label: '会员', type: 'select', required: true, options: memberOpts },
      { name: 'change_type', label: '变更类型', type: 'select', required: true, options: dopts('roster_change_type') },
      { name: 'reason', label: '原因', type: 'textarea', required: true, hint: '35 楼要求留痕，驳回也要写原因' },
    ],
    onSubmit: async (v) => { await api.post(`/camps/${ctx.campId}/roster-changes`, v); toast('已提交，等待队长/竞赛部审批', 'ok'); ctx.reload(); },
  });

  const signChange = (x, pass) => formModal({
    title: `${pass ? '同意' : '驳回'}变更申请 · ${x.name}`,
    desc: x.approve_status === 'half' ? '本单队长已一签，这里提交即第二签（需 camp:roster + 主席/教练权限）。' : '通过后会进入第二签或直接生效（未锁定名单的单子一签即生效）。',
    fields: [
      { name: 'reason', label: pass ? '备注' : '驳回原因', type: 'textarea', required: !pass },
      { name: 'note', label: '审批说明', type: 'textarea' },
    ],
    onSubmit: async (v) => { await api.post(`/camp-roster-changes/${x.id}/approve`, { ...v, pass }); toast(pass ? '已签署' : '已驳回', 'ok'); ctx.reload(); },
  });

  return h('div', {},
    h('div', { class: 'grid' },
      card('集训名单', [
        h('div', { class: 'note', style: 'margin-bottom:8px' },
          `名单来源：${d.sourceLabel}（${d.total}/${d.campTotal} 人）· 当前阶段 ${api.dictLabel('roster_lock_stage', d.camp.roster_status) || d.camp.roster_status}`
          + `${lock ? ` · 第 ${lock.lock_no} 轮，公示 ${lock.public_at} 起 ${lock.public_days} 天${lock.lock_at ? `，${lock.lock_at} 锁定` : ''}` : ' · 尚未发起公示'}`
          + `${d.pendingChanges ? ` · 待审变更 ${d.pendingChanges} 单` : ''}${d.selfOnly ? ' · 当前仅显示本人（数据范围 self）' : ''}`),
        table([
          { label: '姓名', get: (m) => `${m.name}${m.blacklist ? badge(' 黑名单', 'danger') : ''}` },
          { label: '学号', get: (m) => m.student_no },
          { label: '年级', get: (m) => m.grade },
          { label: '梯队', get: (m) => badge(m.tierLabel || api.dictLabel('member_tier', m.tier), m.tier === 'main' ? 'ok' : m.tier === 'backup' ? 'warn' : '') },
          { label: '报名状态', get: (m) => statusBadge(m.signup_status, api.dictLabel('camp_signup_status', m.signup_status) || m.signup_status) },
          { label: '确认情况', get: (m) => (m.auto_released ? badge('逾期已释放', 'danger') : m.confirmed_at ? badge('已确认', 'ok') : m.signup_status === 'approved' ? badge('待确认', 'warn') : '-') },
          { label: '候补位', get: (m) => (m.waitlist_pos ? `#${m.waitlist_pos}` : '-') },
          { label: '住宿', get: (m) => (m.room_no ? `${m.room_no}-${m.bed_no || '-'}` : '-') },
          { label: '留校/离家', get: (m) => `${m.liveTypeLabel || api.dictLabel('camp_live_type', m.live_type) || '-'}${m.joinStatusLabel ? `/${m.joinStatusLabel}` : ''}` },
          { label: 'OJ 账号', get: (m) => ((m.handles || []).length ? (m.handles || []).map((x) => x.handle || x).join('、') : badge('未绑定', 'warn')) },
          { label: '出勤率', align: 'right', get: (m) => rate(m.rate) },
          { label: '缺勤', align: 'right', get: (m) => (Number(m.absentDays) >= Number(d.camp.threshold) ? badge(`${m.absentDays}/${d.camp.threshold}`, 'danger') : `${m.absentDays}/${d.camp.threshold}`) },
          { label: '紧急联系人', get: (m) => (m.emergency_name ? `${m.emergency_name} ${m.emergency_phone || ''}` : badge('未填', 'warn')) },
        ], d.list, { empty: d.selfOnly ? '仅显示本人，名单未公示' : '名单为空' }),
      ], {
        actions: h('span', {},
          btn('导出名单 CSV', '', () => api.download(`/camps/${ctx.campId}/roster/export`, { plain: 0 }), canR || canSign),
          btn('发起公示', 'primary', newLock, canR),
        ),
        sub: 'camp_roster_lock · 公示/锁定/归档',
      }),
      h('div', {},
        card('公示轮次', table([
          { label: '轮次', get: (L) => `#${L.lock_no}` },
          { label: '阶段', get: (L) => statusBadge(L.stage, L.stageLabel) },
          { label: '人数', align: 'right', get: (L) => L.member_count },
          { label: '公示起', get: (L) => `${L.public_at}（${L.public_days} 天）` },
          { label: '锁定于', get: (L) => L.lock_at || '-' },
          { label: '操作', width: '130px', nowrap: false, get: (L) => h('span', {},
            btn('推进阶段', 'primary', () => advanceLock(L), canR),
            btn('快照', '', () => modal({ title: `第 ${L.lock_no} 轮名单（${L.member_count} 人）`, wide: true, body: h('div', { text: (L.names || []).join('、') || '无' }) }))) },
        ], lk.list, { empty: '还没有公示轮次' }), { sub: `共 ${lk.total} 轮` }),
        card('名单变更申请', [
          h('div', { class: 'bar', style: 'margin-bottom:8px' }, (ch.byStatus || []).map((x) => badge(`${x.label} ${x.count}`, x.code === 'pending' || x.code === 'half' ? 'warn' : x.code === 'approved' ? 'ok' : x.code === 'rejected' ? 'danger' : ''))),
          table([
            { label: '会员', get: (x) => x.name },
            { label: '类型', get: (x) => badge(x.typeLabel || api.dictLabel('roster_change_type', x.change_type), ['remove', 'replace'].includes(x.change_type) ? 'danger' : 'ok') },
            { label: '原因', get: (x) => h('span', { class: 'muted', text: x.reason }) },
            { label: '申请人', get: (x) => `${x.applicant}${x.applicant_role ? `（${x.applicant_role}）` : ''}` },
            { label: '一签', get: (x) => x.captain_approver || badge('待签', 'warn') },
            { label: '二签', get: (x) => x.dept_approver || (x.approve_status === 'half' ? badge('待签', 'warn') : '-') },
            { label: '状态', get: (x) => statusBadge(x.approve_status, x.statusLabel) },
            { label: '操作', width: '150px', nowrap: false, get: (x) => h('span', {},
              ['pending', 'half'].includes(x.approve_status) ? btn('同意', 'primary', () => signChange(x, true), canR) : null,
              ['pending', 'half'].includes(x.approve_status) ? btn('驳回', 'danger', () => signChange(x, false), canR) : null,
              ['pending', 'half'].includes(x.approve_status) && (canSign || x.applicant === (api.store.me || {}).name) ? btn('撤销', '', () => confirmBox('撤销这张变更单？', async () => { await api.post(`/camp-roster-changes/${x.id}/cancel`, {}); toast('已撤销', 'ok'); ctx.reload(); })) : null) },
          ], ch.list, { empty: '没有变更申请' }),
        ], {
          actions: btn('申请变更', 'primary', newChange, canSign),
          sub: '锁定后必须双签；未锁定一签即生效',
        }))));
};

/* -------------------------- 功能⑫ 缺勤预警与淘汰调队（35 楼 / 34 楼「淘汰要有人情味」） */

const absenceTab = async (ctx) => {
  const [ab, el] = await Promise.all([
    api.get(`/camps/${ctx.campId}/absence-alert`),
    api.get(`/camps/${ctx.campId}/eliminations`).catch(() => ({ list: [], byAction: [] })),
  ]);
  const canR = api.can('camp:roster');

  const eliminate = (row) => formModal({
    title: `处理 ${row.name} 的出勤问题`,
    desc: '除名/警告/候补补录三档。除名必须写原因与谈话记录（34 楼），候补补录要指定补入的人；操作后可回退。',
    fields: [
      { name: 'action', label: '动作', type: 'select', required: true, options: dopts('elimination_type'), value: row.level === 'eliminate' ? 'remove' : 'warn' },
      { name: 'reason', label: '原因', type: 'textarea', required: true },
      { name: 'talk_note', label: '谈话记录', type: 'textarea', hint: '除名必填才符合 34 楼口径，后端会校验' },
      { name: 'replaced_by', label: '候补补入（候补补录时必填）', type: 'select', options: memberOpts, placeholder: '（不补录留空）' },
      { name: 'effective_at', label: '生效日期', type: 'date', value: today() },
    ],
    onSubmit: async (v) => { await api.post(`/camps/${ctx.campId}/eliminations`, { ...v, member_id: row.member_id }); toast('已记录', 'ok'); ctx.reload(); },
  });

  return h('div', {},
    statCards([
      { k: '统计窗口', v: `${ab.spanDays || '-'} 天`, t: `${(ab.window && ab.window.start) || ''} ~ ${(ab.window && ab.window.end) || ''}` },
      { k: '签到时段', v: ab.slotCount, t: `工作日 ${ab.weekdayDays} 天 / 周日 ${ab.sundayDays} 天不计` },
      { k: '阈值', v: ab.threshold, t: '达到进淘汰预警' },
      { k: '应淘汰', v: (ab.summary || {}).eliminate || 0, tone: (ab.summary || {}).eliminate ? 'danger' : 'ok' },
      { k: '观察中', v: (ab.summary || {}).watch || 0, tone: 'warn' },
      { k: '已处置', v: el.total, t: '含警告与补录' },
    ]),
    h('div', { class: 'grid' },
      card('缺勤预警名单', table([
        { label: '会员', get: (r) => r.name },
        { label: '梯队', get: (r) => badge(r.tierLabel || api.dictLabel('member_tier', r.tier)) },
        { label: '应到', align: 'right', get: (r) => r.expect },
        { label: '实到', align: 'right', get: (r) => r.present },
        { label: '迟到', align: 'right', get: (r) => r.late },
        { label: '请假', align: 'right', get: (r) => r.leave },
        { label: '缺勤天', align: 'right', get: (r) => (Number(r.absentDays) >= Number(r.threshold || ab.threshold) ? badge(`${r.absentDays}`, 'danger') : r.absentDays) },
        { label: '出勤率', align: 'right', get: (r) => rate(r.rate) },
        { label: '预警级别', get: (r) => (r.level === 'eliminate' ? badge('建议淘汰', 'danger') : r.level === 'watch' ? badge('观察', 'warn') : badge('正常', 'ok')) },
        { label: '已处置', get: (r) => (r.hasElimination ? badge('已有记录', 'info') : '-') },
        { label: '操作', width: '110px', get: (r) => btn('发起处置', 'primary', () => eliminate(r), canR && !r.hasElimination) },
      ], ab.list, { empty: '暂无缺勤达阈值的人' }), { sub: `口径：${ab.roster} 人名单，缺勤天数=窗口内未签到的日历日` }),
      card('淘汰与调队记录', [
        h('div', { class: 'bar', style: 'margin-bottom:8px' }, (el.byAction || []).map((x) => badge(`${x.label} ${x.count}`))),
        table([
          { label: '会员', get: (x) => x.name },
          { label: '动作', get: (x) => badge(x.actionLabel || api.dictLabel('elimination_type', x.action), x.action === 'remove' ? 'danger' : 'warn') },
          { label: '原因', get: (x) => h('span', { class: 'muted', text: x.reason }) },
          { label: '谈话记录', get: (x) => x.talk_note ? h('a', { href: 'javascript:;', onclick: () => modal({ title: `谈话记录 · ${x.name}`, body: h('div', { style: 'white-space:pre-wrap', text: x.talk_note }) }), text: '查看' }) : badge('缺失', 'warn') },
          { label: '缺勤/阈值', align: 'right', get: (x) => `${x.absence_count}/${x.threshold}` },
          { label: '补入', get: (x) => x.replaced_name || '-' },
          { label: '生效', get: (x) => x.effective_at },
          { label: '状态', get: (x) => statusBadge(x.status, x.statusLabel) },
          { label: '操作人', get: (x) => x.operator },
          { label: '操作', width: '90px', get: (x) => btn('回退', 'danger', () => formModal({
            title: `回退处置 · ${x.name}`,
            desc: '回退会把报名恢复、个人备注写回，并留回退说明（必填）。',
            fields: [{ name: 'note', label: '回退说明', type: 'textarea', required: true }],
            onSubmit: async (v) => { await api.post(`/camp-eliminations/${x.id}/rollback`, v); toast('已回退', 'ok'); ctx.reload(); },
          }), canR && x.status === 'effect') },
        ], el.list, { empty: '暂无淘汰/调队记录' }),
      ], {
        actions: btn('逾期确认扫描', '', async () => { const x = await api.post(`/camps/${ctx.campId}/signup/confirm-scan`, {}); toast(`释放 ${x.released ? x.released.length : 0} 人，递补 ${x.promoted ? x.promoted.length : 0} 人`, 'ok'); ctx.reload(); }, canR),
        sub: 'camp_elimination · 除名必附谈话记录',
      })));
};

/* ----------------------- 功能⑬ 集训费用台账（16 楼：标准配置/缴费登记/欠费提醒/票据导出） */

const feeTab = async (ctx) => {
  const [pl, au] = await Promise.all([
    api.get(`/camps/${ctx.campId}/fee-plans`),
    api.get(`/camps/${ctx.campId}/fee-audit`),
  ]);
  const canF = api.can('camp:fee');

  const planForm = (p) => formModal({
    title: p ? `编辑收费项目 · ${p.item}` : '新增收费项目',
    desc: '配置后系统会给名单内每人自动生成一条应收记录（状态未缴）。不做在线支付（28/7 楼共识），只登记实收与票据。',
    fields: [
      { name: 'item', label: '项目名', required: true, value: p && p.item, hint: '如「资料费」「队服费」' },
      { name: 'amount', label: '标准金额（元）', type: 'number', step: '0.01', required: true, value: p && p.amount },
      { name: 'mandatory', label: '必缴项', type: 'checkbox', value: p ? !!Number(p.mandatory) : true },
      { name: 'standard_note', label: '口径说明', type: 'textarea', value: p && p.standard_note },
      { name: 'status', label: '状态', type: 'select', options: [{ value: 'active', label: '启用' }, { value: 'closed', label: '停用' }], value: (p && p.status) || 'active' },
    ],
    onSubmit: async (v) => { if (p) await api.patch(`/camp-fee-plans/${p.id}`, v); else await api.post(`/camps/${ctx.campId}/fee-plans`, v); toast('已保存', 'ok'); ctx.reload(); },
  });

  const payForm = (row) => formModal({
    title: `缴费登记 · ${row ? row.name : '批量'}`,
    desc: '实收与应收不一致时必须写说明（40274），减免同样要写原因，否则财务复核过不去。',
    fields: [
      row ? { name: 'static', label: '会员', type: 'static', value: row.name } : { name: 'text', label: '批量内容（每行：会员ID,项目,实收金额,方式,凭证号）', type: 'textarea', required: true, rows: 6 },
      row ? { name: 'item', label: '项目', value: row.item || '', required: !!row } : null,
      { name: 'paid_amount', label: '实收金额（元）', type: 'number', step: '0.01', value: row && row.expect, hidden: !row },
      { name: 'method', label: '方式', type: 'select', options: dopts('camp_fee_method'), value: row && row.method },
      { name: 'voucher_no', label: '凭证号', value: row && row.voucher_no },
      { name: 'invoice_no', label: '发票号', value: row && row.invoice_no },
      { name: 'paid_at', label: '缴费日期', type: 'date', value: (row && row.paid_at) || today() },
      { name: 'note', label: '差额/减免说明', type: 'textarea' },
    ].filter(Boolean),
    onSubmit: async (v) => {
      if (row) { await api.patch(`/camp-fee-payments/${row.id}`, v); toast('已更新', 'ok'); } else {
        const rows = String(v.text).split(/\n+/).map((l) => l.split(/[,，]/)).filter((x) => x.length >= 3)
          .map((x) => ({ member_id: Number(x[0]), item: x[1].trim(), paid_amount: Number(x[2]), method: (x[3] || '').trim() || undefined, voucher_no: (x[4] || '').trim() || undefined, note: v.note }));
        const r = await api.post(`/camps/${ctx.campId}/fee-payments`, { rows });
        toast(`新增 ${r.created.length} 笔，更新 ${r.updated.length} 笔${r.errors.length ? `，失败 ${r.errors.length} 笔：${r.errors[0].msg}` : ''}`, 'ok');
      }
      ctx.reload();
    },
  });

  return h('div', {},
    statCards([
      { k: '应收', v: money(au.expect) },
      { k: '实收', v: money(au.paid), tone: 'ok' },
      { k: '欠缴', v: money(au.owe), tone: Number(au.owe) ? 'danger' : 'ok' },
      { k: '已缴笔数', v: au.paidCount, t: `${au.paidPeople}/${au.people} 人缴清` },
      { k: '凭证齐全率', v: pctv(au.voucherRate), tone: au.voucherRate >= 90 ? 'ok' : 'warn' },
      { k: '开票率', v: pctv(au.invoiceRate), tone: au.invoiceRate >= 80 ? 'ok' : 'warn' },
    ]),
    h('div', { class: 'grid' },
      card('收费项目', [
        au.fee_notice ? h('div', { class: 'note', style: 'margin-bottom:8px', text: '营期口径：' + au.fee_notice }) : null,
        table([
          { label: '项目', get: (p) => p.item },
          { label: '标准', align: 'right', get: (p) => money(p.amount) },
          { label: '必缴', get: (p) => (Number(p.mandatory) ? badge('必缴', 'info') : '选缴') },
          { label: '应收', align: 'right', get: (p) => money((Number(p.amount) || 0) * pl.rosterCount) },
          { label: '已收', align: 'right', get: (p) => money(p.paid) },
          { label: '未收', align: 'right', get: (p) => (Number(p.amountDue) ? badge(money(p.amountDue), 'danger') : money(0)) },
          { label: '状态', get: (p) => statusBadge(p.status, api.dictLabel('camp_fee_plan_status', p.status) || p.status) },
          { label: '口径说明', get: (p) => h('span', { class: 'muted', text: p.standard_note || '-' }) },
          { label: '操作', width: '70px', get: (p) => btn('编辑', '', () => planForm(p), canF) },
        ], pl.list, { empty: `还没有收费项目；名单 ${pl.rosterCount} 人` }),
      ], {
        actions: h('span', {},
          btn('催办扫描', '', async () => { const x = await api.post(`/camps/${ctx.campId}/fee-reminders/scan`, {}); toast(`已推送 ${x.pushed || x.sent || 0} 人，涉及 ${x.items || 0} 笔`, 'ok'); ctx.reload(); }, canF),
          btn('导出票据', '', () => api.download(`/camps/${ctx.campId}/fee-payments/export`, { plain: 0 }), canF),
          btn('新增项目', 'primary', () => planForm(null), canF)),
        sub: `应收合计 ${money(pl.totalDue)} · camp_fee_plan`,
      }),
      h('div', {},
        card('按人收缴台账', table([
          { label: '会员', get: (r) => r.name },
          { label: '梯队', get: (r) => badge(r.tierLabel || api.dictLabel('member_tier', r.tier)) },
          { label: '应收', align: 'right', get: (r) => money(r.expect) },
          { label: '已缴', align: 'right', get: (r) => money(r.paid) },
          { label: '欠缴', align: 'right', get: (r) => (Number(r.owe) ? badge(money(r.owe), 'danger') : money(0)) },
          { label: '状态', get: (r) => statusBadge(r.status, r.oweLabel || api.dictLabel('camp_fee_status', r.status)) },
        ], au.list, { empty: '暂无' }), { sub: `合计 ${au.people} 人，${au.owingCount} 人有欠缴` }),
        card('缴费流水', table([
          { label: '会员', get: (x) => x.name },
          { label: '项目', get: (x) => x.item },
          { label: '应收', align: 'right', get: (x) => money(x.expect_amount) },
          { label: '实收', align: 'right', get: (x) => money(x.paid_amount) },
          { label: '方式', get: (x) => x.methodLabel || api.dictLabel('camp_fee_method', x.method) || '-' },
          { label: '缴费日', get: (x) => x.paid_at || '-' },
          { label: '凭证/发票', get: (x) => `${x.voucher_no || '-'} / ${x.invoice_no || '-'}` },
          { label: '已催', align: 'right', get: (x) => (x.remind_count ? badge(`${x.remind_count} 次`, 'warn') : '-') },
          { label: '状态', get: (x) => statusBadge(x.status, x.statusLabel) },
          { label: '操作', width: '70px', get: (x) => btn('改', '', () => payForm({ ...x, id: x.id, name: x.name }), canF) },
        ], (au.detail || []).slice(0, 40), { empty: '还没有缴费流水' }), {
          actions: btn('批量登记', 'primary', () => payForm(null), canF),
          sub: `共 ${au.items} 笔 · 实收≠应收必须写说明`,
        }))));
};

/* ---------------------- 功能⑭ 留校申请与离营外出（41 楼：知情同意书 + 辅导员 + 审核存档） */

const stayTab = async (ctx) => {
  const [sy, ot, od] = await Promise.all([
    api.get(`/camps/${ctx.campId}/stay-applies`),
    api.get(`/camps/${ctx.campId}/outings`),
    api.get(`/camps/${ctx.campId}/outings/overdue`).catch(() => ({ list: [] })),
  ]);
  const canO = api.can('camp:ops');
  const canSign = api.can('camp:signup');

  const stayForm = (a) => formModal({
    title: a ? `修改留校申请 · ${a.name}` : '提交留校申请',
    desc: '必填：起止日期、监护人姓名与电话、辅导员姓名与电话；知情同意书（consent_ref）没上传时管理员批准会被拦（40275），除非线下已收并注明。',
    fields: [
      !a && canO ? { name: 'member_id', label: '代谁提交', type: 'select', options: memberOpts, hint: '留空=本人' } : null,
      { name: 'start_date', label: '留校起始', type: 'date', required: true, value: a && a.start_date },
      { name: 'end_date', label: '留校截止', type: 'date', required: true, value: a && a.end_date },
      { name: 'dorm_no', label: '宿舍号', value: a && a.dorm_no },
      { name: 'bed_no', label: '床位', value: a && a.bed_no },
      { name: 'guardian_name', label: '监护人姓名', required: true, value: a && a.guardian_name },
      { name: 'guardian_phone', label: '监护人电话', required: true, value: a && a.guardian_phone },
      { name: 'guardian_relation', label: '与本人关系', value: a && a.guardian_relation },
      { name: 'counselor_name', label: '辅导员姓名', required: true, value: a && a.counselor_name },
      { name: 'counselor_phone', label: '辅导员电话', required: true, value: a && a.counselor_phone },
      { name: 'consent_ref', label: '家长知情同意书（编号/链接）', value: a && a.consent_ref, hint: '线下纸质也写编号，便于回溯' },
      { name: 'safety_confirm', label: '本人已做安全承诺', type: 'checkbox', value: a ? !!Number(a.safety_confirm) : false, required: !a },
      { name: 'note', label: '备注', type: 'textarea', value: a && a.note },
    ].filter(Boolean),
    onSubmit: async (v) => {
      if (a) await api.patch(`/camp-stay-applies/${a.id}`, v); else await api.post(`/camps/${ctx.campId}/stay-applies`, v);
      toast('已提交', 'ok'); ctx.reload();
    },
  });

  const reviewStay = (a, pass) => formModal({
    title: `${pass ? '批准' : '驳回'}留校申请 · ${a.name}`,
    desc: pass ? '批准后自动生成存档号（LX 开头）并写入住宿台账；缺同意书/安全承诺需强制并注明。' : '驳回必须写原因。',
    fields: [
      { name: 'reason', label: pass ? '说明' : '驳回原因', type: 'textarea', required: !pass },
      { name: 'note', label: '存档备注', type: 'textarea' },
      { name: 'force', label: '材料不齐仍批准（需说明）', type: 'checkbox', value: false, hidden: !pass },
    ],
    onSubmit: async (v) => { await api.post(`/camp-stay-applies/${a.id}/approve`, { ...v, op: pass ? 'approve' : 'reject', force: v.force ? 1 : 0 }); toast(pass ? '已批准并存档' : '已驳回', 'ok'); ctx.reload(); },
  });

  const outingForm = () => formModal({
    title: '登记离营外出',
    desc: `必须写目的地与可联系的手机号；预计归寝时间默认取营期门禁 ${ot.curfew || '22:30'}。归寝后要来做销假，超时自动进安全台账。`,
    fields: [
      canO ? { name: 'member_id', label: '代谁登记', type: 'select', options: memberOpts, hint: '留空=本人' } : null,
      { name: 'out_type', label: '外出类型', type: 'select', options: dopts('outing_type'), value: 'errand' },
      { name: 'destination', label: '目的地', required: true },
      { name: 'out_at', label: '出发时间', value: '', hint: '留空=现在，可填 2026-08-01 14:00' },
      { name: 'expect_back_at', label: '预计归寝', value: '', hint: `留空=当天门禁 ${ot.curfew || '22:30'}` },
      { name: 'companion', label: '同行人', hint: '3 楼：结伴出行' },
      { name: 'contact', label: '可联系电话', required: true },
      { name: 'reason', label: '事由', type: 'textarea', required: true },
      { name: 'safety_confirm', label: '本人安全确认', type: 'checkbox', required: true, value: false },
    ].filter(Boolean),
    onSubmit: async (v) => { await api.post(`/camps/${ctx.campId}/outings`, { ...v, safety_confirm: v.safety_confirm ? 1 : 0 }); toast('已登记', 'ok'); ctx.reload(); },
  });

  return h('div', {},
    h('div', { class: 'grid' },
      card('留校申请', [
        h('div', { class: 'note', style: 'margin-bottom:8px' },
          `营期要求留校申报：${yn(sy.stay_required)} · 门禁 ${sy.curfew || '-'} · 已批准 ${(sy.byStatus || []).find((x) => x.code === 'approved') ? (sy.byStatus.find((x) => x.code === 'approved').count) : 0} 份，缺知情同意书 ${sy.missingConsent} 份${sy.mine ? ` · 我提交的 ${sy.mine} 份` : ''}`),
        table([
          { label: '会员', get: (a) => `${a.name}` },
          { label: '年级', get: (a) => a.grade },
          { label: '留校区间', get: (a) => `${a.start_date} ~ ${a.end_date}` },
          { label: '宿舍', get: (a) => (a.dorm_no ? `${a.dorm_no}-${a.bed_no || '-'}` : '-') },
          { label: '监护人', get: (a) => `${a.guardian_name}${a.guardian_relation ? `（${a.guardian_relation}）` : ''} ${a.guardian_phone}` },
          { label: '辅导员', get: (a) => `${a.counselor_name} ${a.counselor_phone}` },
          { label: '同意书', get: (a) => (a.consent_ref ? badge('已附', 'ok') : badge('缺失', 'danger')) },
          { label: '安全承诺', get: (a) => (Number(a.safety_confirm) ? badge('已确认', 'ok') : badge('未确认', 'danger')) },
          { label: '状态', get: (a) => statusBadge(a.status, a.statusLabel) },
          { label: '存档号', get: (a) => a.archive_no || '-' },
          { label: '审核', get: (a) => (a.reviewer ? `${a.reviewer} ${(a.reviewed_at || '').slice(5, 10)}` : '-') },
          { label: '操作', width: '170px', nowrap: false, get: (a) => h('span', {},
            a.status === 'pending' ? btn('批准', 'primary', () => reviewStay(a, true), canO && a.canReview !== false) : null,
            a.status === 'pending' ? btn('驳回', 'danger', () => reviewStay(a, false), canO) : null,
            (canO || a.status === 'pending') ? btn(a.status === 'approved' ? '查看' : '修改', '', () => (a.status === 'approved' ? modal({ title: `留校存档 ${a.archive_no}`, body: h('div', {}, kv([['会员', a.name], ['区间', `${a.start_date} ~ ${a.end_date}`], ['监护人', `${a.guardian_name} ${a.guardian_phone}`], ['辅导员', `${a.counselor_name} ${a.counselor_phone}`], ['同意书', a.consent_ref || '无'], ['审核人', a.reviewer || '-'], ['备注', a.note || '-']])) }) : stayForm(a))) : null) },
        ], sy.list, { empty: '还没有留校申请' }),
      ], {
        actions: h('span', {},
          btn('导出留校表', '', () => api.download(`/camps/${ctx.campId}/stay-applies/export`, { plain: 0 }), canO),
          btn('提交申请', 'primary', () => stayForm(null), canSign)),
        sub: 'camp_stay_apply · 41 楼要求全程可查可导出',
      }),
      h('div', {},
        od.list.length ? card('逾期未归（可一键预警）', [
          h('div', { class: 'note', style: 'margin-bottom:8px' }, `服务器时间 ${od.nowTime} · 门禁 ${od.curfew || '-'} · 命中 ${od.total} 人`),
          table([
            { label: '会员', get: (x) => x.name },
            { label: '外出时间', get: (x) => x.out_at },
            { label: '应归', get: (x) => badge(x.expect_back_at, 'danger') },
            { label: '超时', align: 'right', get: (x) => badge(`${x.overdueHours} 小时`, x.overdueHours > 2 ? 'danger' : 'warn') },
            { label: '目的地', get: (x) => x.destination },
            { label: '联系方式', get: (x) => x.contact },
            { label: '操作', width: '120px', nowrap: false, get: (x) => h('span', {},
              btn('销假', 'primary', async () => { await api.post(`/camp-outings/${x.id}/back`, {}); toast('已销假', 'ok'); ctx.reload(); }, canSign || canO),
              btn('标记逾期', '', async () => { const y = await api.get(`/camps/${ctx.campId}/outings/overdue`, { mark: 1 }); toast(`已预警 ${y.marked} 人`, 'ok'); ctx.reload(); }, canO)) },
          ], od.list),
        ], { sub: 'camp_outing.status=overdue' }) : null,
        card('外出/离营登记', [
          h('div', { class: 'bar', style: 'margin-bottom:8px' },
            (ot.byStatus || []).map((x) => badge(`${x.label} ${x.count}`, x.code === 'overdue' ? 'danger' : x.code === 'returned' ? 'ok' : 'warn')),
            Number(ot.outNow) ? badge(`在营外 ${ot.outNow} 人`, 'warn') : null,
            Number(ot.overdue) ? badge(`逾期 ${ot.overdue} 人`, 'danger') : null),
          table([
            { label: '会员', get: (x) => x.name },
            { label: '类型', get: (x) => badge(x.typeLabel || api.dictLabel('outing_type', x.out_type)) },
            { label: '目的地', get: (x) => x.destination },
            { label: '同行', get: (x) => x.companion || '-' },
            { label: '外出时间', get: (x) => x.out_at },
            { label: '应归', get: (x) => x.expect_back_at },
            { label: '实际归寝', get: (x) => (x.actual_back_at ? (x.actual_back_at > x.expect_back_at ? badge(x.actual_back_at, 'warn') : x.actual_back_at) : badge('未归', 'danger')) },
            { label: '联系方式', get: (x) => x.contact },
            { label: '事由', get: (x) => h('span', { class: 'muted', text: x.reason }) },
            { label: '状态', get: (x) => statusBadge(x.status, x.statusLabel) },
            { label: '操作', width: '110px', nowrap: false, get: (x) => (x.status === 'out' || x.status === 'overdue')
              ? btn('销假', 'primary', () => formModal({
                title: `归寝销假 · ${x.name}`,
                desc: '留空按当前时间登记；晚于应归时间会自动写入安全台账并推给主席/教练。',
                fields: [{ name: 'actual_back_at', label: '实际归寝时间', value: '', hint: '如 2026-08-01 23:10' }, { name: 'note', label: '说明', type: 'textarea' }],
                onSubmit: async (v) => { const y = await api.post(`/camp-outings/${x.id}/back`, v); toast(y.late ? `已销假，超时 ${y.actualBackAt}` : '已销假', y.late ? 'err' : 'ok'); ctx.reload(); },
              }), canO || canSign) : null },
          ], ot.list, { empty: '还没有外出登记' }),
        ], {
          actions: btn('登记外出', 'primary', outingForm, canSign),
          sub: `门禁 ${ot.curfew || '-'} · 未归 ${ot.outNow || 0} 人`,
        }))));
};

/* --------------------- 功能⑮ 黑名单（14 楼：往年无故缺席限制报名，只登记与提示不静默拒绝） */

const blacklistTab = async (ctx) => {
  const bl = await api.get('/camp-blacklist');
  const canO = api.can('camp:ops');
  let check = null;

  const addForm = () => formModal({
    title: '登记报名限制',
    desc: '级别：提醒 warn / 限制 limit / 禁止 block。block 会在报名环节直接拦下（含按名单生成报名），warn/limit 只提示。',
    fields: [
      { name: 'member_id', label: '会员', type: 'select', required: true, options: memberOpts },
      { name: 'level', label: '级别', type: 'select', required: true, options: dopts('blacklist_level'), value: 'warn' },
      { name: 'source', label: '来源', type: 'select', required: true, options: dopts('blacklist_source'), value: 'absence' },
      { name: 'reason', label: '事由', type: 'textarea', required: true },
      { name: 'absence_count', label: '关联缺勤次数', type: 'number' },
      { name: 'effective_from', label: '生效起', type: 'date', value: today() },
      { name: 'effective_to', label: '生效止', type: 'date', hint: '留空=长期' },
    ],
    onSubmit: async (v) => { await api.post('/camp-blacklist', { ...v, camp_id: ctx.campId }); toast('已登记', 'ok'); ctx.reload(); },
  });

  return h('div', {},
    h('div', { class: 'grid' },
      card('报名限制名单', [
        h('div', { class: 'bar', style: 'margin-bottom:8px' },
          (bl.byLevel || []).map((x) => badge(`${x.label} ${x.count}`, x.code === 'block' ? 'danger' : x.code === 'limit' ? 'warn' : '')),
          (bl.bySource || []).map((x) => badge(`${x.label} ${x.count}`))),
        table([
          { label: '会员', get: (b) => `${b.name}` },
          { label: '梯队', get: (b) => badge(b.tierLabel || api.dictLabel('member_tier', b.tier)) },
          { label: '级别', get: (b) => statusBadge(b.level, b.levelLabel || api.dictLabel('blacklist_level', b.level)) },
          { label: '来源', get: (b) => b.sourceLabel || api.dictLabel('blacklist_source', b.source) },
          { label: '事由', get: (b) => h('span', { class: 'muted', text: b.reason }) },
          { label: '缺勤', align: 'right', get: (b) => b.absence_count },
          { label: '关联营期', get: (b) => b.camp_name || '-' },
          { label: '有效期', get: (b) => `${b.effective_from || '-'} ~ ${b.effective_to || '长期'}` },
          { label: '状态', get: (b) => statusBadge(b.status, b.statusLabel) },
          { label: '解除说明', get: (b) => h('span', { class: 'muted', text: b.release_note || '-' }) },
          { label: '操作', width: '90px', get: (b) => btn('解除', 'danger', () => formModal({
            title: `解除限制 · ${b.name}`,
            desc: '解除要写说明（谁承诺了什么、依据是什么），留档可查。',
            fields: [{ name: 'release_note', label: '解除说明', type: 'textarea', required: true }],
            onSubmit: async (v) => { await api.post(`/camp-blacklist/${b.id}/release`, v); toast('已解除', 'ok'); ctx.reload(); },
          }), canO && b.status !== 'released') },
        ], bl.list, { empty: '没有限制记录' }),
      ], { actions: btn('登记限制', 'primary', addForm, canO), sub: `共 ${bl.total} 条 · camp_blacklist` }),
      card('报名前自查', [
        h('div', { class: 'note', style: 'margin-bottom:10px' }, '输入会员 ID 查这个人现在能不能报名、被哪几条记录挡着（对应报名环节的拦截提示口径）。'),
        h('div', { class: 'bar' },
          h('input', { id: 'blq', placeholder: '会员 ID，如 3', style: 'width:150px' }),
          h('button', { class: 'btn btn-sm primary', text: '查询', onclick: async (e) => {
            const box = e.target.parentNode.parentNode.querySelector('#blqout');
            const id = Number(e.target.parentNode.querySelector('#blq').value);
            if (!id) { box.textContent = '请输入会员 ID'; return; }
            const r = await api.get('/camp-blacklist/check', { memberId: id });
            check = r;
            clear(box).appendChild(h('div', {},
              kv([['会员', r.name], ['可否报名', r.allowed ? badge('可以', 'ok') : badge('受限', 'danger')], ['最高级别', r.level === 'none' ? '无记录' : (api.dictLabel('blacklist_level', r.level) || r.level)]]),
              (r.records || []).length ? table([
                { label: '级别', get: (x) => badge(x.levelLabel || x.level, x.level === 'block' ? 'danger' : 'warn') },
                { label: '事由', get: (x) => x.reason },
                { label: '有效期', get: (x) => `${x.effective_from || '-'} ~ ${x.effective_to || '长期'}` },
              ], r.records) : h('div', { class: 'muted', text: r.note || '无限制记录' })));
          } }),
          h('div', { id: 'blqout' })),
      ], { sub: 'GET /camp-blacklist/check' })));
};

/* -------------------- 功能⑯ 导师排班与指导记录（37 楼排班 / 25 楼导师点评） */

const mentorTab = async (ctx) => {
  const [sl, lg, cv] = await Promise.all([
    api.get(`/camps/${ctx.campId}/mentor-slots`, { from: dayPlus(today(), -14), to: dayPlus(today(), 30) }),
    api.get(`/camps/${ctx.campId}/mentor-logs`),
    api.get(`/camps/${ctx.campId}/mentor-coverage`),
  ]);
  const canU = api.can('camp:update');

  const slotForm = (s) => formModal({
    title: s ? '编辑排班' : '新增导师排班',
    desc: '同一导师同一时段重叠会被拦（40283）；地点默认取营期教室。',
    fields: [
      { name: 'staff_member_id', label: '导师/教练', type: 'select', required: !s, options: memberOpts, value: s && s.staff_member_id },
      { name: 'slot_date', label: '日期', type: 'date', required: !s, value: s && s.slot_date },
      { name: 'start_time', label: '开始', value: (s && s.start_time) || '14:00' },
      { name: 'end_time', label: '结束', value: (s && s.end_time) || '16:00' },
      { name: 'topic', label: '主题', value: s && s.topic },
      { name: 'place', label: '地点', value: s && s.place },
      { name: 'target_tier', label: '面向梯队', type: 'select', options: dopts('member_tier'), value: s && s.target_tier, placeholder: '不限' },
      { name: 'hours', label: '折算课时', type: 'number', step: '0.5', value: s && s.hours, hint: '留空按起止时间自动算' },
      { name: 'note', label: '备注', type: 'textarea', value: s && s.note },
    ],
    onSubmit: async (v) => { if (s) await api.patch(`/camp-mentor-slots/${s.id}`, v); else await api.post(`/camps/${ctx.campId}/mentor-slots`, v); toast('已保存', 'ok'); ctx.reload(); },
  });

  const logForm = (fromSlot) => formModal({
    title: fromSlot ? `补指导记录 · ${fromSlot.staff_name} ${fromSlot.slot_date}` : '登记指导记录',
    desc: '选排班即可带出导师，不用重复填；记录类型：一对一/小组/集中点评。',
    fields: [
      { name: 'slot_id', label: '关联排班', type: 'select', options: (sl.list || []).map((x) => ({ value: x.id, label: `${x.slot_date} ${x.staff_name} ${x.topic || ''}` })), value: fromSlot && fromSlot.id },
      { name: 'member_id', label: '被指导会员', type: 'select', options: memberOpts, placeholder: '（集体记录留空）' },
      { name: 'mode', label: '类型', type: 'select', options: dopts('mentor_mode'), value: 'one' },
      { name: 'topic', label: '主题', value: fromSlot && fromSlot.topic },
      { name: 'content', label: '指导内容', type: 'textarea', required: true, rows: 5 },
      { name: 'question', label: '遗留问题', type: 'textarea' },
      { name: 'followup', label: '后续动作', type: 'textarea', hint: '25 楼：点评要能落到下一步' },
      { name: 'duration_min', label: '时长（分钟）', type: 'number', value: 60 },
    ],
    onSubmit: async (v) => { await api.post(`/camps/${ctx.campId}/mentor-logs`, v); toast('已记录', 'ok'); ctx.reload(); },
  });

  return h('div', {},
    statCards([
      { k: '排班', v: sl.total, t: `${(sl.byStaff || []).length} 位导师` },
      { k: '指导记录', v: lg.total, t: `累计 ${(cv.totalMinutes || 0) / 60} 课时` },
      { k: '被覆盖会员', v: cv.covered, t: `名单 ${cv.roster} 人` },
      { k: '覆盖率', v: pctv(cv.coverageRate), tone: cv.coverageRate >= 80 ? 'ok' : cv.coverageRate >= 50 ? 'warn' : 'danger' },
      { k: '未覆盖', v: (cv.uncovered || []).length, tone: 'danger' },
    ]),
    h('div', { class: 'grid' },
      card('导师排班', table([
        { label: '日期', get: (x) => `${x.slot_date} 周${x.weekday}` },
        { label: '导师', get: (x) => x.staff_name },
        { label: '时段', get: (x) => `${x.start_time}-${x.end_time}` },
        { label: '课时', align: 'right', get: (x) => x.hours },
        { label: '主题', get: (x) => x.topic || '-' },
        { label: '地点', get: (x) => x.place || '-' },
        { label: '面向', get: (x) => (x.tierLabel ? badge(x.tierLabel) : '不限') },
        { label: '已记记录', align: 'right', get: (x) => (Number(x.logs) ? badge(`${x.logs}`, 'ok') : badge('0', 'warn')) },
        { label: '操作', width: '140px', nowrap: false, get: (x) => h('span', {},
          btn('补记录', 'primary', () => logForm(x), canU),
          btn('编辑', '', () => slotForm(x), canU)) },
      ], sl.list, { empty: '还没有排班' }), {
        actions: btn('新增排班', 'primary', () => slotForm(null), canU),
        sub: 'camp_mentor_slot · 同导师同时段重叠会被拦',
      }),
      h('div', {},
        card('指导记录', table([
          { label: '日期', get: (x) => x.log_date },
          { label: '导师', get: (x) => x.staff_name },
          { label: '类型', get: (x) => badge(x.modeLabel || api.dictLabel('mentor_mode', x.mode)) },
          { label: '对象', get: (x) => x.member_name || x.team_name || '集体' },
          { label: '主题', get: (x) => x.topic || '-' },
          { label: '内容', get: (x) => h('a', { href: 'javascript:;', text: (x.content || '').slice(0, 16) + ((x.content || '').length > 16 ? '…' : ''), onclick: () => modal({ title: `指导记录 · ${x.log_date}`, body: h('div', {}, kv([['导师', x.staff_name], ['对象', x.member_name || x.team_name || '集体'], ['时长', x.duration_min + ' 分钟'], ['内容', x.content], ['遗留问题', x.question || '-'], ['后续', x.followup || '-']])) }) }) },
        ], lg.list, { empty: '暂无记录' }), { sub: `按导师：${(lg.byStaff || []).map((x) => `${x.name} ${x.logs}条/${x.minutes}分钟`).join('、') || '-'}` }),
        card('覆盖盲区（名单里从没被指导过的人）', table([
          { label: '会员', get: (x) => x.name },
          { label: '年级', get: (x) => x.grade },
          { label: '梯队', get: (x) => badge(x.tierLabel || api.dictLabel('member_tier', x.tier)) },
          { label: '操作', width: '110px', get: (x) => btn('安排一次', 'primary', () => logForm(null), canU) },
        ], cv.uncovered || [], { empty: '名单已全部覆盖' }), { sub: `TOP：${(cv.top || []).map((x) => `${x.name}×${x.times}`).join('、') || '-'}` }))));
};

/* ------------------- 功能⑰ 入营测试与分组规则（24 楼蛇形分组 / 19 楼入营摸底） */

const entryTab = async (ctx) => {
  const [et, tr, pv] = await Promise.all([
    api.get(`/camps/${ctx.campId}/entry-tests`),
    api.get(`/camps/${ctx.campId}/team-rules`),
    api.get(`/camps/${ctx.campId}/team-rules/preview`).catch(() => null),
  ]);
  const canU = api.can('camp:update');

  const testForm = () => formModal({
    title: '录入入营测试成绩',
    desc: '每行：会员ID,分数（0-100）。系统按分数自动排名并给出梯队建议（≥85 主力 / ≥70 二队 / ≥55 候补 / 其余新人），可手工改建议。',
    fields: [
      { name: 'test_name', label: '测试名称', value: et.testName || '入营测试' },
      { name: 'text', label: '成绩内容', type: 'textarea', required: true, rows: 8, placeholder: '13,88\n14,72' },
    ],
    onSubmit: async (v) => {
      const rows = String(v.text).split(/\n+/).map((l) => l.split(/[,，]/)).filter((x) => x.length >= 2)
        .map((x) => ({ member_id: Number(x[0]), score: Number(x[1]) }));
      const r = await api.post(`/camps/${ctx.campId}/entry-tests`, { test_name: v.test_name, rows });
      toast(`已写入 ${r.created.length + r.updated.length} 人${r.errors.length ? `，拒绝 ${r.errors.length} 行（${r.errors[0].msg}）` : ''}`, 'ok'); ctx.reload();
    },
  });

  const ruleForm = () => formModal({
    title: '配置分组规则',
    desc: '蛇形分组按种子成绩降序 S 形排布；也可选随机或按梯队分层。保存后先「预览」再生成正式队伍。',
    fields: [
      { name: 'rule_mode', label: '规则', type: 'select', required: true, options: dopts('team_rule_mode'), value: 'snake' },
      { name: 'team_size', label: '每组人数', type: 'number', required: true, value: 3, min: 2, max: 6 },
      { name: 'max_teams', label: '最多几队', type: 'number', hint: '留空=不限' },
      { name: 'seed_field', label: '种子依据', type: 'select', options: [{ value: 'entry_test', label: '入营测试成绩' }, { value: 'rating', label: 'OJ rating' }, { value: 'random', label: '随机' }], value: 'entry_test' },
      { name: 'allow_cross_grade', label: '允许跨年级', type: 'checkbox', value: true },
      { name: 'note', label: '备注', type: 'textarea' },
    ],
    onSubmit: async (v) => { await api.post(`/camps/${ctx.campId}/team-rules`, v); toast('规则已保存并置为生效版本', 'ok'); ctx.reload(); },
  });

  return h('div', {},
    h('div', { class: 'grid' },
      card('入营测试', [
        et.total ? statCards([
          { k: '均分', v: et.avg }, { k: '最高', v: et.max }, { k: '最低', v: Math.round(et.min * 10) / 10 },
          { k: '及格率', v: pctv(et.passRate), tone: et.passRate >= 80 ? 'ok' : 'warn' },
        ]) : null,
        table([
          { label: '名次', align: 'right', width: '46px', get: (x) => x.rank_in_camp },
          { label: '会员', get: (x) => x.name },
          { label: '年级', get: (x) => x.grade },
          { label: '当前梯队', get: (x) => badge(x.tierLabel || api.dictLabel('member_tier', x.tier)) },
          { label: '分数', align: 'right', get: (x) => x.score },
          { label: '建议梯队', get: (x) => badge(x.suggestLabel || api.dictLabel('member_tier', x.tier_suggest), x.tier_suggest !== x.tier ? 'warn' : 'ok') },
          { label: '测试名', get: (x) => x.test_name },
          { label: '来源', get: (x) => x.sourceLabel || api.dictLabel('entry_test_source', x.source) },
          { label: '操作', width: '70px', get: (x) => btn('删除', 'danger', () => confirmBox(`删除 ${x.name} 的这条测试记录？删除后名次自动重排。`, async () => { await api.del(`/camp-entry-tests/${x.id}`); toast('已删除', 'ok'); ctx.reload(); }, 'danger'), canU) },
        ], et.list, { empty: '还没有入营测试成绩' }),
      ], { actions: btn('录入成绩', 'primary', testForm, canU), sub: `${et.testName || '入营测试'} · ${et.total} 人` }),
      h('div', {},
        card('分组规则', table([
          { label: '版本', align: 'right', get: (r) => `v${r.version}` },
          { label: '规则', get: (r) => badge(r.modeLabel || api.dictLabel('team_rule_mode', r.rule_mode), Number(r.active) ? 'ok' : 'muted') },
          { label: '每组', align: 'right', get: (r) => r.team_size },
          { label: '上限', align: 'right', get: (r) => (r.max_teams || '不限') },
          { label: '种子', get: (r) => r.seedLabel || r.seed_field },
          { label: '跨年级', get: (r) => yn(r.allow_cross_grade) },
          { label: '已应用', get: (r) => (r.applied_at ? `${r.applied_by} ${r.applied_at.slice(5, 10)}` : '未应用') },
          { label: '操作', width: '150px', nowrap: false, get: (r) => h('span', {},
            btn('预览', '', async () => {
              const p = await api.get(`/camps/${ctx.campId}/team-rules/preview`, { ruleId: r.id });
              modal({
                title: `规则 v${r.version}（${p.rule.modeLabel || p.rule.mode}）分组预览`,
                wide: true,
                body: h('div', {},
                  h('div', { class: 'note', style: 'margin-bottom:8px' }, `${p.people} 人 → ${p.teams} 队 · 每组 ${p.rule.team_size} 人 · 种子依据 ${p.rule.seedLabel || p.rule.seed_field} · 组间偏差 ${p.balance}`),
                  table([
                    { label: '组', width: '60px', get: (g) => g.name },
                    { label: '成员', get: (g) => (g.members || []).map((m) => `${typeof m === 'string' ? m : (m.name || '')}${Number(m.score) ? `(${m.score})` : ''}`).join('、') },
                    { label: '均分', align: 'right', get: (g) => g.avgScore },
                    { label: '老队员', align: 'right', get: (g) => g.seniors || 0 },
                  ], p.groups || [], { empty: '暂无可分组名单' })),
              });
            }),
            btn('生成队伍', 'primary', () => confirmBox(`按规则 v${r.version} 正式生成分组？会写入组队管理（team_type=camp），已有 camp 队伍时需强制。`, async () => { const x = await api.post(`/camp-team-rules/${r.id}/apply`, { force: 1 }); toast(`已生成 ${x.teams ? x.teams.length : (x.created || 0)} 队`, 'ok'); ctx.reload(); }), canU && Number(r.active))) },
        ], tr.list, { empty: '还没有分组规则' }), {
          actions: btn('新建规则', 'primary', ruleForm, canU),
          sub: `当前 camp 队伍 ${tr.list.reduce((a, b) => a + ((b.teams || []).length), 0)} 支`,
        }),
        pv ? card(`分组预览（${pv.rule.modeLabel || pv.rule.mode} · 每组 ${pv.rule.team_size} 人）`, [
          h('div', { class: 'note', style: 'margin-bottom:8px' }, `${pv.people} 人 → ${pv.teams} 队，组间平均分配偏差 ${pv.balance}`),
          table([
            { label: '组', width: '60px', get: (g) => g.name },
            { label: '成员', get: (g) => (g.members || []).map((m) => `${typeof m === 'string' ? m : (m.name || '')}${Number(m.score) ? `(${m.score})` : ''}`).join('、') },
            { label: '均分', align: 'right', get: (g) => g.avgScore },
            { label: '老队员', align: 'right', get: (g) => (g.seniors ? badge(`${g.seniors} 人`, 'info') : '0') },
          ], pv.groups || [], { empty: '暂无可分组名单（入营测试后预览更准）' }),
        ], { sub: 'pv.groups · 正式生成前先看均衡度' }) : null)));
};

/* --------------------------- 功能⑱ 集训每日一报（19 楼自动生成 / 13 楼看板） */

const reportTab = async (ctx) => {
  const [rp, dash] = await Promise.all([
    api.get(`/camps/${ctx.campId}/daily-reports`),
    api.get(`/camps/${ctx.campId}/dashboard`).catch(() => null),
  ]);
  const canU = api.can('camp:update');
  const canN = api.can('camp:notice');
  const j = (v) => { if (v && typeof v === 'object') return v; try { return JSON.parse(v); } catch (e) { return {}; } };

  const genForm = () => formModal({
    title: '生成每日一报',
    desc: '按日期汇总出勤、任务完成、补题进度、名单与异常，自动出草稿；同一天重复生成必须显式确认（force），否则会覆盖人工写过的亮点与问题。',
    fields: [
      { name: 'date', label: '日期', type: 'date', required: true, value: today() },
      { name: 'force', label: '已存在同日草稿也覆盖重建', type: 'checkbox', value: false },
    ],
    onSubmit: async (v) => { await api.post(`/camps/${ctx.campId}/daily-reports/generate`, v); toast('已生成草稿', 'ok'); ctx.reload(); },
  });

  const editForm = (r) => formModal({
    title: `编辑日报 · ${r.report_date}（第 ${r.day_no} 天）`,
    desc: '亮点与问题是人工补充段，自动生成不会覆盖已发布版本；发布即推送全员与主席/教练，重复发布需强制。',
    wide: true,
    fields: [
      { name: 'highlight', label: '今日亮点', type: 'textarea', rows: 4, value: r.highlight },
      { name: 'issue', label: '存在问题', type: 'textarea', rows: 4, value: r.issue },
      { name: 'content', label: '正文（结构化摘要）', type: 'textarea', rows: 6, value: r.content },
    ],
    onSubmit: async (v) => { await api.post(`/camps/${ctx.campId}/daily-reports/generate`, { date: r.report_date, ...v, force: 1 }); toast('已更新草稿', 'ok'); ctx.reload(); },
  });

  /** 日报详情弹窗：亮点/问题是人工段，正文是自动摘要，三段一起看 */
  const reportModal = (r) => modal({
    title: `日报 ${r.report_date}（第 ${r.day_no} 天）`,
    wide: true,
    body: h('div', {},
      kv([
        ['日期', r.report_date],
        ['状态', r.statusLabel || r.status],
        ['发布', r.publisher ? `${r.publisher} ${(r.published_at || '').slice(5, 16)}` : '未发布'],
        ['推送', Number(r.pushed) ? `已推送 ${r.push_at || ''}` : '未推送'],
      ]),
      h('h4', { text: '今日亮点' }),
      h('div', { style: 'white-space:pre-wrap', text: r.highlight || '-' }),
      h('h4', { text: '存在问题' }),
      h('div', { style: 'white-space:pre-wrap', text: r.issue || '-' }),
      h('h4', { text: '正文摘要' }),
      h('div', { style: 'white-space:pre-wrap', text: r.content || '-' })),
  });

  return h('div', {},
    dash ? h('div', {},
      statCards([
        { k: '名单', v: dash.roster.count, t: `${dash.roster.sourceLabel}${dash.roster.quit ? ` · 退出 ${dash.roster.quit}` : ''}` },
        { k: '出勤率', v: pctv(dash.attendance.rate), tone: dash.attendance.rate >= 90 ? 'ok' : dash.attendance.rate >= 75 ? 'warn' : 'danger' },
        { k: '补题完成率', v: pctv(dash.makeup.rate), t: `逾期 ${dash.makeup.overdue} 条`, tone: dash.makeup.rate >= 80 ? 'ok' : 'warn' },
        { k: '费用收缴', v: money(dash.fee.paid), t: `欠缴 ${dash.fee.owing} 笔` },
        { k: '留校待审', v: dash.stay.pending, tone: dash.stay.pending ? 'warn' : 'ok' },
        { k: '外出逾期', v: dash.outing.overdue, tone: dash.outing.overdue ? 'danger' : 'ok' },
      ]),
      (dash.trend || []).length ? card('出勤与补题趋势', h('div', {},
        lineChart(dash.trend.map((t) => ({ x: t.date, label: (t.date || '').slice(5), y: Number(t.rate) || 0 }))),
        h('div', { class: 'muted', text: '纵轴为当日出勤率 %；补题新增/关闭见下表列' })), { sub: `${dash.trend.length} 天` }) : null) : null,
    h('div', { class: 'grid' },
      card('每日一报', [
        table([
          { label: '日期', get: (r) => `${r.report_date}（第 ${r.day_no} 天）` },
          { label: '出勤', get: (r) => { const a = j(r.attendance); return a.expect === undefined ? '-' : `${a.present}/${a.expect} ${pctv(a.rate)}`; } },
          { label: '任务', get: (r) => { const a = j(r.task_stat); return a.total === undefined ? '-' : `${a.done}/${a.total}`; } },
          { label: '补题', get: (r) => { const a = j(r.makeup_stat); return a.total === undefined ? '-' : `新 ${a.created || 0} / 关 ${a.closed || 0} / 逾 ${a.overdue || 0}`; } },
          { label: '名单', get: (r) => { const a = j(r.roster_stat); return a.count === undefined ? '-' : `${a.count} 人`; } },
          { label: '安全', get: (r) => { const a = j(r.safety); return a.count === undefined ? (r.safety || '-') : `${a.count} 条`; } },
          { label: '亮点/问题', get: (r) => h('a', { href: 'javascript:;', text: [r.highlight ? '亮点' : '', r.issue ? '问题' : '', r.content ? '摘要' : ''].filter(Boolean).join(' / ') || '空', onclick: () => reportModal(r) }) },
          { label: '状态', get: (r) => statusBadge(r.status, r.statusLabel) },
          { label: '操作', width: '150px', nowrap: false, get: (r) => h('span', {},
            btn('编辑', '', () => editForm(r), canU),
            r.status !== 'published' ? btn('发布', 'primary', () => confirmBox(`发布 ${r.report_date} 的日报？会推送全体与主席/教练。`, async () => { await api.post(`/camp-daily-reports/${r.id}/publish`, {}); toast('已发布并推送', 'ok'); ctx.reload(); }), canN)
              : btn('重发', '', () => confirmBox('该日报已发布，重新发布会给全员再推一次。', async () => { await api.post(`/camp-daily-reports/${r.id}/publish`, { force: 1 }); toast('已重发', 'ok'); ctx.reload(); }), canN)) },
        ], rp.list, { empty: '还没有日报，点「生成每日一报」' }),
      ], {
        actions: btn('生成每日一报', 'primary', genForm, canU),
        sub: `camp_daily_report · 共 ${rp.total} 份`,
      })));
};

export default { summergov };
