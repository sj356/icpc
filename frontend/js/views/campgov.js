/**
 * 集训治理台 #/campgov ＋ 我的集训 #/mycamp
 * 对应学习通主题讨论 4「寒假集训管理」50 条回复整理出的 15 项功能（编号与后端迁移 004 一致）：
 *   ①营内模拟赛 ②请假审批 ③参训看板 ④定向公告回执 ⑤分时段考勤 ⑥课表版本留痕
 *   ⑦每日小结 ⑧安全报备闭环 ⑨报名候补 ⑩积分评优 ⑪物资台账 ⑫资料归档
 *   ⑬课程反馈 ⑭集训报表 ⑮住宿花名册
 * 教练/领队视角 #/campgov；学员视角 #/mycamp
 */
import * as api from '../api.js';
import { h, clear, card, table, badge, statusBadge, kv, modal, formModal, confirmBox, toast, statCards, barList } from '../ui.js';

const pctv = (v) => (v === null || v === undefined || v === '' ? '-' : v + '%');
const tone = (v, a = 90, b = 75) => (v === null || v === undefined || v === '' ? '' : (v >= a ? 'ok' : v >= b ? 'warn' : 'danger'));
const today = () => new Date().toISOString().slice(0, 10);
const dopts = async (key) => (await api.dictOptions(key)).map((d) => ({ value: d.code, label: d.label }));
const sum = (arr, k) => (arr || []).reduce((a, b) => a + (Number(b[k]) || 0), 0);
/* 未入字典的取值（后端为白名单校验，不占字典组） */
const RISK = [{ value: 'low', label: '低' }, { value: 'mid', label: '中' }, { value: 'high', label: '高' }];
const COND = [{ value: 'good', label: '完好' }, { value: 'damaged', label: '有损坏' }, { value: 'lost', label: '丢失' }];
const DIFF = [{ value: 'easy', label: '偏易' }, { value: 'fit', label: '适中' }, { value: 'hard', label: '偏难' }];
const PACE = [{ value: 'slow', label: '偏慢' }, { value: 'fit', label: '合适' }, { value: 'fast', label: '偏快' }];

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

/* ------------------------------------------------------------- 营期选择器 */

let campCache = null;
async function loadCamps(force) {
  if (!campCache || force) campCache = (await api.get('/camps', { size: 50 })).list || [];
  return campCache;
}

const state = { campId: Number(sessionStorage.getItem('campgov.camp') || 0) };

async function campBar(onChange) {
  const list = await loadCamps(true);
  if (!list.length) return h('div', { class: 'empty', text: '还没有营期，请先在「寒暑假集训」里新建。' });
  if (!list.find((c) => c.id === state.campId)) {
    // 默认进入第一个「已排课且有报名」的营期，保证打开就能看到完整数据
    const full = list.filter((c) => c.signupCount > 0 && c.scheduleCount > 0).sort((a, b) => a.id - b.id);
    state.campId = (full[0] || list.find((c) => c.signupCount > 0) || list[0]).id;
  }
  const cur = list.find((c) => c.id === state.campId);
  const selEl = h('select', {
    onchange: (e) => { state.campId = Number(e.target.value); sessionStorage.setItem('campgov.camp', state.campId); onChange(); },
  }, list.map((c) => h('option', { value: c.id, selected: c.id === state.campId, text: `${c.name}（${c.campTypeLabel || api.dictLabel('camp_type', c.camp_type)}）` })));
  return h('div', { class: 'bar', style: 'align-items:center' },
    h('b', { text: '当前营期' }), selEl,
    statusBadge(cur.status, cur.statusLabel || api.dictLabel('camp_status', cur.status)),
    h('span', { class: 'muted', text: `${cur.start_date} ~ ${cur.end_date} · ${cur.days || '-'} 天 · 报名 ${cur.signupCount || 0}/${cur.quota || '-'} · 课表 ${cur.scheduleCount || 0} 节` }),
    h('span', { class: 'grow' }),
    h('button', { class: 'btn btn-sm', text: '刷新', onclick: onChange }));
}

/* ==================================================================== 主视图 */

const campgov = async () => {
  const root = h('div', {});
  const rebuild = async () => {
    clear(root);
    const bar = await campBar(rebuild);
    const defs = [
      { label: '① 参训看板', render: boardTab },
      { label: '② 考勤签到', render: attendTab },
      { label: '③ 请假审批', render: leaveTab },
      { label: '④ 通知公告', render: noticeTab },
      { label: '⑤ 课表与版本', render: planTab },
      { label: '⑥ 营内模拟赛', render: mockTab },
      { label: '⑦ 每日小结', render: dailyTab },
      { label: '⑧ 报名与候补', render: signupTab },
      { label: '⑨ 安全报备', render: safetyTab },
      { label: '⑩ 物资台账', render: materialTab },
      { label: '⑪ 住宿花名册', render: dormTab },
      { label: '⑫ 资料归档', render: resourceTab },
      { label: '⑬ 课程反馈', render: feedbackTab },
      { label: '⑭ 积分评优', render: pointTab },
      { label: '⑮ 报表导出', render: reportTab },
    ];
    const s = shell(defs, () => ({ id: state.campId }));
    root.appendChild(bar);
    root.appendChild(s.box);
  };
  await rebuild();
  return root;
};

/* ------------------------------------------------ 功能③ 参训看板（含画像） */

const boardTab = async (ctx) => {
  const d = await api.get(`/camps/${ctx.id}/board`);
  const rows = (d.rows || d.list || []).slice().sort((a, b) => (Number(b.point) || 0) - (Number(a.point) || 0))
    .map((r, i) => ({ ...r, pointRank: i + 1 }));
  const can = api.can('camp:update');
  return h('div', {},
    statCards([
      { k: '在册营员', v: d.memberCount },
      { k: '平均出勤率', v: pctv(d.avgAttendance), t: '按分时段应到折算', tone: tone(d.avgAttendance, 90, 75) },
      { k: '任务完成率', v: pctv(d.avgTask), tone: tone(d.avgTask, 85, 60) },
      { k: '小结提交率', v: pctv(d.dailySubmitRate), tone: tone(d.dailySubmitRate, 85, 60) },
      { k: '课次/天数', v: `${rows.length ? d.dayCount : d.dayCount}`, t: `已排 ${d.taskCount || 0} 个任务 · ${d.mockCount || 0} 场模拟赛` },
      { k: '需关注', v: (d.summary && d.summary.riskMembers || []).length, t: (d.summary && d.summary.pending) ? `未开营 ${d.summary.pending} 人不参与判定` : '缺勤偏低 / 小结缺交', tone: (d.summary && d.summary.riskMembers || []).length ? 'danger' : '' },
    ]),
    d.notStarted ? h('div', { class: 'note', style: 'margin:8px 0', text: `本营当前「${d.statusLabel}」，尚未开营：系统没有应到时段，因此出勤率显示为「-」、学员统一标为「待开营」，不会把没人打卡误判成缺勤；开营后自动恢复判定。` }) : null,
    d.intensityLabel ? h('div', { class: 'note', style: 'margin:8px 0', text: `本营强度：${d.intensityLabel}（签到时段 ${d.slots.map((s) => api.dictLabel('camp_checkin_slot', s)).join(' / ')}）` }) : null,
    can ? h('div', { class: 'bar' },
      h('button', { class: 'btn btn-sm', text: '调整签到时段 / 强度', onclick: () => ruleForm(ctx) }),
      h('button', { class: 'btn btn-sm', text: '下发本轮签到码', onclick: () => codeForm(ctx) })) : null,
    (d.summary && d.summary.riskMembers || []).length ? card('风险名单（系统自动打标）', table([
      { label: '会员', get: (r) => `${r.name}（${(rows.find((x) => Number(x.member_id) === Number(r.member_id)) || {}).code || '-'}）` },
      { label: '标签', get: (r) => badge(r.tagLabel, r.tagColor) },
      { label: '依据', get: (r) => h('span', { class: 'muted', text: (r.reasons || []).join('；') }) },
      { label: '操作', get: (r) => h('button', { class: 'btn btn-sm', text: '查看该人考勤', onclick: () => memberDetail(ctx, r.member_id) }) },
    ], d.summary.riskMembers)) : null,
    card('梯队分布', barList(Object.entries(d.tiers || {}).map(([k, v]) => ({ label: k, value: v })))),
    card('营员画像明细', table([
      { label: '名次', get: (r) => (r.pointRank ? '#' + r.pointRank : '-'), align: 'right' },
      { label: '会员', get: (r) => `${r.name}（${r.code}）` },
      { label: '梯队', get: (r) => badge(r.tierLabel || r.tier) },
      { label: '出勤率', get: (r) => badge(pctv(r.attendanceRate), tone(r.attendanceRate, 90, 75)), align: 'right' },
      { label: '任务', get: (r) => `${r.taskDone}/${r.taskTotal}`, align: 'right' },
      { label: '小结', get: (r) => r.dailies, align: 'right' },
      { label: '训练时长', get: (r) => (r.hours ? r.hours + 'h' : '-'), align: 'right' },
      { label: '解题', get: (r) => r.solved, align: 'right' },
      { label: '测评', get: (r) => (r.lastScore === null || r.lastScore === undefined ? '-' : r.lastScore), align: 'right' },
      { label: '集训积分', get: (r) => (r.point || 0), align: 'right' },
      { label: '标签', get: (r) => badge(r.tagLabel, r.tagColor) },
      { label: '判定依据', get: (r) => h('span', { class: 'muted', style: 'font-size:12px', text: (r.reasons || []).join('；') }) },
    ], rows)));
};

function ruleForm(ctx) {
  formModal({
    title: '考勤规则（分时段 + 强度）', wide: true,
    fields: [
      { name: 'slots', label: '每日签到时段', type: 'multiselect', options: dopts('camp_checkin_slot'), full: true, hint: '讨论区反馈：集训不能只按“一天一次”算考勤，上午/下午/晚间分开打卡' },
      { name: 'intensity', label: '训练强度', type: 'select', options: dopts('camp_intensity') },
      { name: 'room', label: '默认教室' },
      { name: 'contact_note', label: '带队联系人/备注', full: true },
    ],
    submitText: '保存',
    onSubmit: async (v) => {
      const d = await api.patch(`/camps/${ctx.id}/rule`, v);
      toast(`已保存，签到时段：${(d.checkinSlots || []).join('/')}`, 'ok');
      ctx.reload();
    },
  });
}

async function codeForm(ctx) {
  const d = await api.get(`/camps/${ctx.id}/attendance`);
  const slots = (d.slots || ['morning']).map((s) => ({ value: s, label: api.dictLabel('camp_checkin_slot', s) }));
  formModal({
    title: '下发签到码（限时有效）',
    fields: [
      { name: 'date', label: '日期', type: 'date', value: today() },
      { name: 'slot', label: '时段', type: 'select', options: slots },
      { name: 'ttl_min', label: '有效分钟数', type: 'number', value: 20 },
    ],
    onSubmit: async (v) => {
      const r = await api.post(`/camps/${ctx.id}/attendance/code`, v);
      modal({
        title: '签到码已下发',
        body: h('div', {},
          h('div', { style: 'font-size:34px;letter-spacing:6px;text-align:center;font-weight:700', text: r.code }),
          kv([['日期', r.date], ['时段', r.slotLabel], ['有效期至', r.expiresAt || `${r.ttl} 分钟内`]]),
          h('div', { class: 'note', text: '把签到码投屏或发到集训群，营员在「我的集训」页面输入即可打卡；过期后需重新下发。' })),
      });
      ctx.reload();
    },
  });
}

function memberDetail(ctx, memberId) {
  const m = modal({ title: '加载中…', body: h('div', { class: 'muted', text: '正在汇总该营员的看板与考勤数据…' }) });
  Promise.all([api.get(`/camps/${ctx.id}/board`), api.get(`/camps/${ctx.id}/attendance`)]).then(([b, a]) => {
    const row = (b.rows || b.list || []).find((x) => Number(x.member_id) === Number(memberId));
    const att = (a.byMember || []).find((x) => Number(x.member_id) === Number(memberId));
    if (!row) { clear(m.body).appendChild(h('div', { class: 'empty', text: '该会员不在本营名单内' })); return; }
    clear(m.body).appendChild(h('div', {},
      kv([['会员', `${row.name}（${row.code}）`], ['梯队', row.tierLabel || row.tier], ['状态标签', row.tagLabel || '-'],
        ['出勤率', pctv(row.attendanceRate)], ['任务完成', `${row.taskDone}/${row.taskTotal}`], ['每日小结', row.dailies],
        ['训练时长', (row.hours || 0) + 'h'], ['解题数', row.solved], ['最近测评', row.lastScore === null || row.lastScore === undefined ? '-' : row.lastScore],
        ['集训积分', row.point || 0], ['判定依据', (row.reasons || []).join('；') || '-']]),
      att ? card('考勤明细', table([
        { label: '应打卡次', key: 'expect', align: 'right' }, { label: '实到', key: 'present', align: 'right' },
        { label: '迟到', key: 'late', align: 'right' }, { label: '请假', key: 'leave', align: 'right' },
        { label: '缺勤', key: 'absent', align: 'right' }, { label: '补卡', key: 'makeup', align: 'right' },
        { label: '时长', key: 'hours', align: 'right' }, { label: '出勤率', get: (r) => pctv(r.rate), align: 'right' },
        { label: '备注', get: (r) => h('span', { class: 'muted', text: r.note || '-' }) },
      ], [att])) : null));
    m.box.querySelector('h4').firstChild.textContent = `营员画像 · ${row.name}`;
  }).catch((e) => clear(m.body).appendChild(h('div', { class: 'empty', text: '加载失败：' + e.message })));
}

/* ---------------------------------------------------- 功能⑤ 分时段考勤 */

const attendTab = async (ctx) => {
  const a = await api.get(`/camps/${ctx.id}/attendance`);
  const s = a.summary || {};
  const slots = a.slots || [];
  const canUp = api.can('camp:update');
  const roll = a.dates && a.dates.length ? await api.get(`/camps/${ctx.id}/attendance/roll`, { date: a.dates[a.dates.length - 1] }) : null;
  const pick = { date: (a.dates && a.dates.length ? a.dates[a.dates.length - 1] : today()), slot: slots[0] || 'morning' };
  const holder = h('div');
  const draw = async () => {
    clear(holder).appendChild(h('div', { class: 'bar' }, h('span', { class: 'spin' })));
    const r = await api.get(`/camps/${ctx.id}/attendance/roll`, { date: pick.date, slot: pick.slot });
    clear(holder).appendChild(card(`点名册 · ${pick.date} · ${api.dictLabel('camp_checkin_slot', pick.slot)}`, [
      h('div', { class: 'bar' },
        h('label', { class: 'muted', text: ' 日期 ' }),
        h('input', { type: 'date', value: pick.date, onchange: (e) => { pick.date = e.target.value; draw(); } }),
        h('label', { class: 'muted', text: ' 时段 ' }),
        h('select', { onchange: (e) => { pick.slot = e.target.value; draw(); } }, slots.map((sl) => h('option', { value: sl, selected: sl === pick.slot, text: api.dictLabel('camp_checkin_slot', sl) }))),
        h('span', { class: 'grow' }),
        canUp ? h('button', { class: 'btn btn-sm', text: '全员标到', onclick: () => markAll(ctx, pick, 'present', draw) }) : null,
        canUp ? h('button', { class: 'btn btn-sm', text: '批量补记…', onclick: () => rollForm(ctx, pick, draw) }) : null),
      table([
        { label: '学号', key: 'code' }, { label: '姓名', key: 'name' },
        { label: '梯队', get: (r) => badge(r.tier) },
        { label: '当日状态', get: (r) => (r.onLeave ? badge('请假中', 'warn') : '-') },
        { label: '签到', get: (r) => h('span', {}, ...['present', 'late', 'leave', 'absent'].map((st) => h('button', {
          class: 'btn btn-sm' + ((r.cells || {})[st] ? ' primary' : ''), style: 'margin-right:4px',
          text: api.dictLabel('checkin_status', st), disabled: !canUp,
          onclick: () => api.post(`/camps/${ctx.id}/attendance/roll`, { date: pick.date, slot: pick.slot, status: st, member_ids: [r.member_id] }).then(() => { toast('已记录', 'ok'); draw(); }),
        }))) },
      ], r.rows || []),
      h('div', { class: 'note', style: 'margin-top:8px', text: '点名册仅登记“该时段是否到场”；打卡仍写统一考勤表（trn_checkin）并带营期与时段，会员日常考勤与集训考勤同口径，不再另建一套。' }),
    ]));
  };
  await draw();
  return h('div', {},
    statCards([
      { k: '应打卡次', v: s.expect }, { k: '实到', v: s.present }, { k: '迟到', v: s.late },
      { k: '请假', v: s.leaves }, { k: '缺勤', v: s.absent }, { k: '补卡', v: s.makeup },
    ]),
    h('div', { class: 'bar', style: 'margin:8px 0' },
      badge(`整体出勤率 ${pctv(s.attendRate)}`, tone(s.attendRate, 90, 75)),
      badge(`训练时长 ${s.hours}h`, ''), badge(`日均解题 ${s.solved}`, ''),
      h('span', { class: 'grow' }),
      canUp ? h('button', { class: 'btn btn-sm', text: '导出考勤 CSV', onclick: () => api.download(`/camps/${ctx.id}/attendance/export`) }) : null),
    card('按人汇总', table([
      { label: '姓名', get: (r) => `${r.name}（${r.code}）` },
      { label: '应/实', get: (r) => `${r.expect}/${r.present}` },
      { label: '迟到', key: 'late', align: 'right' }, { label: '请假', key: 'leave', align: 'right' },
      { label: '缺勤', key: 'absent', align: 'right' }, { label: '补卡', key: 'makeup', align: 'right' },
      { label: '时长', key: 'hours', align: 'right' }, { label: '解题', key: 'solved', align: 'right' },
      { label: '出勤率', get: (r) => badge(pctv(r.rate), tone(r.rate, 90, 75)), align: 'right' },
    ], a.byMember || [])),
    (a.dates || []).length ? card('按日出勤趋势', barList(a.dates.slice(-14).map((dt) => {
      const row = (a.byDate || []).find((x) => x.date === dt) || {};
      return { label: dt.slice(5), value: Number(row.rate || 0), tone: tone(row.rate, 90, 75), suffix: '%' };
    }))) : null,
    holder);
};

function markAll(ctx, pick, status, draw) {
  confirmBox(`把 ${pick.date} ${api.dictLabel('camp_checkin_slot', pick.slot)} 全员标记为「${api.dictLabel('checkin_status', status)}」？`, async () => {
    const d = await api.post(`/camps/${ctx.id}/attendance/roll`, { date: pick.date, slot: pick.slot, status });
    toast(`已记录 ${d.count || d.written || 0} 人`, 'ok'); draw();
  });
}

function rollForm(ctx, pick, draw) {
  formModal({
    title: '批量补记考勤（教练代打）', wide: true,
    fields: [
      { name: 'date', label: '日期', type: 'date', value: pick.date },
      { name: 'slot', label: '时段', type: 'select', options: dopts('camp_checkin_slot'), value: pick.slot },
      { name: 'status', label: '状态', type: 'select', options: dopts('checkin_status'), value: 'present' },
      { name: 'member_ids', label: '会员 id（逗号分隔，留空=全部录取营员）', full: true },
      { name: 'note', label: '备注（如：机房停电统一补卡）', full: true },
    ],
    onSubmit: async (v) => {
      v.member_ids = v.member_ids ? String(v.member_ids).split(/[，,\s]+/).filter(Boolean).map(Number) : undefined;
      const d = await api.post(`/camps/${ctx.id}/attendance/roll`, v);
      toast(`已补记 ${d.count || d.written || 0} 条`, 'ok'); draw(); ctx.reload();
    },
  });
}

/* ------------------------------------------------------ 功能② 请假审批 */

const leaveTab = async (ctx) => {
  const [mine, pending] = await Promise.all([api.get(`/camps/${ctx.id}/leaves`), api.can('camp:approve') ? api.get('/camps/leaves/pending') : Promise.resolve({ list: [] })]);
  const canAp = api.can('camp:approve');
  const cnt = mine.counts || {};
  return h('div', {},
    statCards([{ k: '待审批', v: cnt.pending, tone: 'warn' }, { k: '已通过', v: cnt.approved, tone: 'ok' }, { k: '已驳回', v: cnt.rejected, tone: 'danger' }, { k: '已销假', v: cnt.cancel }, { k: '本营合计', v: cnt.total }]),
    canAp && (pending.list || []).length ? card(`跨营期待审批（${pending.list.length} 条，涉及 ${pending.camps.length} 个营期）`, table([
      { label: '营期', key: 'camp_name' }, { label: '姓名', get: (r) => `${r.member ? r.member.name : r.member_id}（${r.member ? r.member.code : ''}）` },
      { label: '类型', get: (r) => badge(r.leaveTypeLabel) }, { label: '起止', get: (r) => `${r.start_date} ~ ${r.end_date}（${r.days} 天）` },
      { label: '事由', get: (r) => h('span', { class: 'muted', text: r.reason }) },
      { label: '操作', get: (r) => h('span', {}, h('button', { class: 'btn btn-sm primary', text: '通过', onclick: () => approveLeave(r, true, ctx) }), ' ', h('button', { class: 'btn btn-sm', text: '驳回', onclick: () => approveLeave(r, false, ctx) })) },
    ], pending.list)) : null,
    card('本营请假台账', [
      h('div', { class: 'bar' },
        h('button', { class: 'btn btn-sm primary', text: '+ 代学员登记请假', onclick: () => leaveForm(ctx) },),
        h('span', { class: 'muted', text: '审批通过后，对应时段的考勤自动记为「请假」，不计入缺勤。' })),
      table([
        { label: '姓名', get: (r) => `${r.member ? r.member.name : r.member_id}（${r.member ? r.member.code : ''}）` },
        { label: '类型', get: (r) => badge(r.leaveTypeLabel) },
        { label: '起止', get: (r) => `${r.start_date} ~ ${r.end_date}` },
        { label: '天数', key: 'days', align: 'right' },
        { label: '影响时段', get: (r) => h('span', { class: 'muted', text: (r.slots || []).map((s) => api.dictLabel('camp_checkin_slot', s)).join('/') || '全部' }) },
        { label: '事由', get: (r) => h('span', { class: 'muted', style: 'font-size:12px', text: r.reason }) },
        { label: '状态', get: (r) => statusBadge(r.status, r.statusLabel) },
        { label: '审批', get: (r) => (r.approver ? `${r.approver} ${r.approve_at || ''}` : '-') },
        { label: '审批意见', get: (r) => h('span', { class: 'muted', text: r.approve_note || '-' }) },
        { label: '操作', get: (r) => h('span', {},
          r.status === 'pending' && canAp ? h('button', { class: 'btn btn-sm primary', text: '通过', onclick: () => approveLeave(r, true, ctx) }) : null,
          r.status === 'pending' && canAp ? h('button', { class: 'btn btn-sm', text: '驳回', onclick: () => approveLeave(r, false, ctx) }) : null,
          r.status === 'approved' ? h('button', { class: 'btn btn-sm', text: '销假归队', onclick: () => approveLeave(r, null, ctx) }) : null)},
      ], mine.list || []),
      h('div', { class: 'note', style: 'margin-top:8px', text: '请假类型走字典（事假/病假/返乡/比赛/课程冲突等），终态单据不可重复审批；驳回必须写意见，学员端可见。' }),
    ]));
};

function approveLeave(row, pass, ctx) {
  if (pass === null) {
    formModal({ title: '销假归队', fields: [{ name: 'note', label: '归队说明', full: true, value: '已按时归队' }],
      onSubmit: async (v) => { await api.post(`/camps/leaves/${row.id}/cancel`, v); toast('已销假', 'ok'); ctx.reload(); } });
    return;
  }
  formModal({
    title: `${pass ? '通过' : '驳回'}请假申请（${row.days} 天）`,
    fields: [
      { name: 'note', label: pass ? '审批意见（可留空）' : '驳回原因（必填）', full: true, required: !pass, value: pass ? '同意，回来后补上训练内容' : '' },
      ...(pass ? [{ name: 'remind', label: '提醒', type: 'static', value: `通过后 ${row.start_date} ~ ${row.end_date} 对应时段考勤记为请假，同时把待补内容提示给学员。` }] : []),
    ],
    onSubmit: async (v) => { const d = await api.post(`/camps/leaves/${row.id}/approve`, { pass, note: v.note }); toast(d.msg || '已处理', 'ok'); ctx.reload(); },
  });
}

function leaveForm(ctx) {
  formModal({
    title: '登记请假', wide: true,
    fields: [
      { name: 'member_id', label: '会员 id（留空=本人）', type: 'number' },
      { name: 'leave_type', label: '请假类型', type: 'select', options: dopts('camp_leave_type'), value: 'affair' },
      { name: 'start_date', label: '开始日期', type: 'date', required: true },
      { name: 'end_date', label: '结束日期', type: 'date', required: true },
      { name: 'slots', label: '影响时段', type: 'multiselect', options: dopts('camp_checkin_slot'), full: true, hint: '留空表示全天各时段' },
      { name: 'reason', label: '事由', type: 'textarea', full: true, required: true },
      { name: 'evidence', label: '证明材料（附件编号/说明）', full: true },
    ],
    onSubmit: async (v) => { const d = await api.post(`/camps/${ctx.id}/leaves`, v); toast(`已提交 #${d.id}，等待审批`, 'ok'); ctx.reload(); },
  });
}

/* --------------------------------------------- 功能④ 定向公告与已读回执 */

const noticeTab = async (ctx) => {
  const d = await api.get(`/camps/${ctx.id}/notices`);
  const canUp = api.can('camp:update');
  return h('div', {},
    h('div', { class: 'bar' },
      canUp ? h('button', { class: 'btn primary', text: '+ 发布公告', onclick: () => noticeForm(ctx) }) : null,
      badge(`共 ${d.count} 条`, ''), d.urgent ? badge(`紧急 ${d.urgent} 条`, 'danger') : null, d.needAck ? badge(`待回执 ${d.needAck} 条`, 'warn') : null),
    table([
      { label: '标题', get: (r) => h('span', {}, r.level === 'urgent' ? badge('紧急', 'danger') : null, ' ', r.need_ack ? badge('需回执', 'warn') : null, ' ', h('b', { text: r.title })) },
      { label: '对象', get: (r) => badge(r.targetLabel + (r.target_value ? `：${r.target_value}` : '')) },
      { label: '发布人', key: 'publisher' }, { label: '时间', get: (r) => (r.published_at || '').slice(0, 16) },
      { label: '已读', get: (r) => `${r.read_count}/${r.total_count}` },
      { label: '已读率', get: (r) => badge(pctv(r.readRate), tone(r.readRate, 90, 70)), align: 'right' },
      { label: '催办', get: (r) => (r.remind_count ? `${r.remind_count} 次` : '-'), align: 'right' },
      { label: '操作', get: (r) => h('span', {},
        h('button', { class: 'btn btn-sm', text: '阅读名单', onclick: () => readers(r) }), ' ',
        canUp ? h('button', { class: 'btn btn-sm', text: '催办', onclick: () => confirmBox(`向未读人员发送催办？（同一条公告最多催 3 次）`, async () => { const x = await api.post(`/camps/notices/${r.id}/remind`, {}); toast(x.msg || `已催办 ${x.reminded} 人`, 'ok'); ctx.reload(); }) }) : null) },
      { label: '正文', get: (r) => h('button', { class: 'btn btn-sm', text: '查看', onclick: () => modal({ title: r.title, wide: true, body: h('div', {}, kv([['对象', r.targetLabel], ['级别', r.levelLabel], ['发布', `${r.publisher} ${r.published_at || ''}`]]), h('div', { style: 'white-space:pre-wrap', text: r.content })) }) }) },
    ], d.list || []),
    h('div', { class: 'note', style: 'margin-top:8px', text: '公告按梯队/名单定向推送，写入站内信；标记“需回执”后学员必须确认，教练端可看未读名单并一键催办。' }));
};

function readers(n) {
  api.get(`/camps/notices/${n.id}/readers`).then((d) => {
    modal({
      title: `已读回执 · ${n.title}`, wide: true,
      body: h('div', {}, statCards([{ k: '应读', v: d.total }, { k: '已读', v: d.readCount, tone: 'ok' }, { k: '未读', v: d.unreadCount, tone: 'danger' }, { k: '已读率', v: pctv(d.rate), tone: d.level === 'urgent' ? 'danger' : '' }]),
        (d.unread || []).length ? card('未读人员（可催办）', h('div', { class: 'flow' }, d.unread.map((x) => h('span', { class: 'node', text: `${x.name}（${x.code}）` })))) : null,
        card('已读人员', h('div', { class: 'flow' }, (d.read || []).map((x) => h('span', { class: 'node done', text: `${x.name}（${x.code}）${(x.read_at || '').slice(5, 16)}` }))))),
    });
  });
}

function noticeForm(ctx) {
  formModal({
    title: '发布集训公告', wide: true,
    fields: [
      { name: 'title', label: '标题', required: true, full: true },
      { name: 'content', label: '正文', type: 'textarea', required: true, full: true },
      { name: 'target', label: '发送对象', type: 'select', options: dopts('camp_notice_target'), value: 'all', hint: '选「按梯队」需填梯队名；选「指定名单」填会员 id 逗号分隔' },
      { name: 'target_value', label: '对象取值', full: true, placeholder: '例如：主力队 或 1,3,5' },
      { name: 'level', label: '级别', type: 'select', options: dopts('camp_notice_level'), value: 'normal' },
      { name: 'need_ack', label: '需要学员回执确认', type: 'checkbox', value: true },
    ],
    onSubmit: async (v) => { const d = await api.post(`/camps/${ctx.id}/notices`, v); toast(`已推送 ${d.total} 人`, 'ok'); ctx.reload(); },
  });
}

/* ---------------------------------------- 功能⑥ 课表 + 版本留痕 / 模板复用 */

const planTab = async (ctx) => {
  const [sch, ver] = [await api.get(`/camps/${ctx.id}/schedule`), await api.get(`/camps/${ctx.id}/versions`)];
  const rows = Array.isArray(sch) ? sch : (sch.list || []);
  const byDay = {};
  rows.forEach((r) => { (byDay[r.camp_date] = byDay[r.camp_date] || []).push(r); });
  const days = Object.keys(byDay).sort();
  const canSch = api.can('camp:schedule');
  return h('div', {},
    h('div', { class: 'bar' },
      badge(`共 ${rows.length} 节课 / ${days.length} 天`, ''),
      ver.currentVersion ? badge(`当前版本 v${ver.currentVersion}`, 'ok') : null,
      h('span', { class: 'grow' }),
      canSch ? h('button', { class: 'btn btn-sm', text: '按模板批量排课', onclick: () => batchForm(ctx) }) : null,
      canSch ? h('button', { class: 'btn btn-sm', text: '+ 单节课', onclick: () => courseForm(ctx) }) : null,
      canSch ? h('button', { class: 'btn btn-sm primary', text: '保存为版本 / 模板', onclick: () => saveVersion(ctx) }) : null),
    card('计划版本留痕', [
      table([
        { label: '版本', get: (r) => badge('v' + r.version_no, r.version_no === ver.currentVersion ? 'ok' : '') },
        { label: '标题', key: 'title' },
        { label: '变更说明', get: (r) => h('span', { class: 'muted', text: r.change_note }) },
        { label: '课次', key: 'item_count', align: 'right' },
        { label: '模板', get: (r) => (r.isTemplate ? badge(`可复用 ${r.used_count || 0} 次`, 'ok') : '-') },
        { label: '发布', get: (r) => `${r.published_by || ''} ${(r.published_at || '').slice(0, 16)}` },
        { label: '操作', get: (r) => h('span', {}, h('button', { class: 'btn btn-sm', text: '快照', onclick: () => showSnapshot(r) }), ' ',
          canSch ? h('button', { class: 'btn btn-sm', text: '回滚到此版', onclick: () => confirmBox(`回滚到 v${r.version_no}？当前课表将先存为新版本，历史不丢。`, async () => { const d = await api.post(`/camps/${ctx.id}/versions/${r.id}/rollback`, {}); toast(`已回滚，恢复 ${d.restored} 节课`, 'ok'); ctx.reload(); }) }) : null) },
      ], ver.list || []),
      (ver.templates || []).length ? card('可复用计划模板（下一届直接套用）', table([
        { label: '模板编号', key: 'code' }, { label: '来源营期', key: 'camp' }, { label: '课次数', key: 'items', align: 'right' },
        { label: '已用次数', key: 'used', align: 'right' },
        { label: '操作', get: (r) => h('span', {},
          h('button', { class: 'btn btn-sm', text: '查看内容', onclick: () => showSnapshot(r, true) }), ' ',
          api.can('camp:create') ? h('button', { class: 'btn btn-sm primary', text: '用它建营', onclick: () => fromTemplate(r) }) : null) },
      ], ver.templates)) : null,
    ]),
    card('课表（按天）', days.map((dt) => h('div', { style: 'margin-bottom:10px' },
      h('div', { class: 'sub-h', text: `${dt}　第 ${(days.indexOf(dt) + 1)} 天` }),
      table([
        { label: '时间', get: (r) => `${r.start_time}–${r.end_time}` },
        { label: '类型', get: (r) => badge(r.courseTypeLabel || api.dictLabel('task_type', r.course_type)) },
        { label: '内容', get: (r) => h('b', { text: r.topic }) },
        { label: '讲师', get: (r) => (r.teacher ? r.teacher.name : '-') },
        { label: '教室', key: 'room' },
        { label: '冲突', get: (r) => (r.conflict ? badge('有冲突', 'danger') : badge('无', 'ok')) },
        { label: '备注', get: (r) => h('span', { class: 'muted', text: r.remark || '-' }) },
      ], byDay[dt])))),
    h('div', { class: 'note', style: 'margin-top:8px', text: '每次改课表都可存版本；回滚=先快照当前再按历史版本重建，不会删记录。上一届计划可存成模板，下一届一键复用并按新起止日期自动平移。' }));
};

function showSnapshot(v, isTpl) {
  api.get(isTpl ? `/camps/${v.camp_id || v.id}/versions` : `/camps/${v.camp_id}/versions`).then((d) => {
    const hit = (d.list || []).find((x) => x.id === v.id) || v;
    const items = hit.items || [];
    modal({
      title: `版本快照 · ${hit.title || v.title}`, wide: true,
      body: h('div', {}, kv([['变更说明', hit.change_note || v.change_note || '-'], ['课次数', hit.item_count || items.length], ['快照体积', hit.snapshotSize || '-']]),
        items.length ? table([
          { label: '天序', key: 'day_no', align: 'right' }, { label: '日期', key: 'camp_date' },
          { label: '时间', get: (r) => `${r.start_time}–${r.end_time}` }, { label: '类型', get: (r) => api.dictLabel('task_type', r.course_type) },
          { label: '内容', key: 'topic' }, { label: '教室', key: 'room' },
        ], items) : h('div', { class: 'muted', text: '该版本快照未随列表返回，可回滚后查看课表。' })),
    });
  });
}

function batchForm(ctx) {
  formModal({
    title: '按每日模板批量排课', wide: true,
    fields: [
      { name: 'start_date', label: '开始日期', type: 'date', required: true },
      { name: 'end_date', label: '结束日期', type: 'date', required: true },
      { name: 'skip_weekend', label: '跳过周末', type: 'checkbox', value: true },
      { name: 'room', label: '默认教室', placeholder: '东九 302' },
      { name: 'teacher_member_id', label: '默认讲师 id', type: 'number' },
      { name: 'template', label: '每日模板（JSON）', type: 'json', full: true, value: [
        { start_time: '09:30', end_time: '11:30', course_type: 'lecture', topic: '专题讲解' },
        { start_time: '14:00', end_time: '17:00', course_type: 'train', topic: '自主训练 / 题单' },
        { start_time: '19:00', end_time: '21:00', course_type: 'mock', topic: '营内模拟赛' }] }],
    onSubmit: async (v) => {
      v.template = Array.isArray(v.template) ? v.template : undefined;
      const d = await api.post(`/camps/${ctx.id}/schedule/batch`, v);
      toast(`生成 ${d.created} 节课${d.conflicts && d.conflicts.length ? `，冲突 ${d.conflicts.length} 处` : ''}`, d.conflicts && d.conflicts.length ? '' : 'ok');
      ctx.reload();
    },
  });
}

function courseForm(ctx) {
  formModal({
    title: '新增课次', fields: [
      { name: 'camp_date', label: '日期', type: 'date', required: true, value: today() },
      { name: 'course_type', label: '课程类型', type: 'select', options: dopts('task_type'), value: 'lecture' },
      { name: 'topic', label: '主题', required: true, full: true },
      { name: 'start_time', label: '开始', value: '09:30' }, { name: 'end_time', label: '结束', value: '11:30' },
      { name: 'room', label: '教室' }, { name: 'teacher_member_id', label: '讲师 id', type: 'number' },
      { name: 'force', label: '明知冲突仍要排', type: 'checkbox' },
    ],
    onSubmit: async (v) => { const d = await api.post(`/camps/${ctx.id}/schedule`, v); toast(d.conflict ? '已保存（存在冲突提醒）' : '已保存', d.conflict ? '' : 'ok'); ctx.reload(); },
  });
}

function saveVersion(ctx) {
  formModal({
    title: '保存当前计划版本',
    fields: [
      { name: 'change_note', label: '本次变更说明（必填，留痕用）', type: 'textarea', full: true, required: true, placeholder: '例如：把图论专题从第 6 天挪到第 9 天，晚间增加一场模拟赛' },
      { name: 'title', label: '版本标题', full: true },
      { name: 'as_template', label: '同时存为可复用模板', type: 'checkbox' },
    ],
    onSubmit: async (v) => { const d = await api.post(`/camps/${ctx.id}/versions`, v); toast(`已保存 v${d.version || d.version_no}`, 'ok'); ctx.reload(); },
  });
}

function fromTemplate(t) {
  formModal({
    title: `用模板「${t.name || t.code}」新建营期`, wide: true,
    fields: [
      { name: 'template_id', label: '模板 id', type: 'number', required: true, value: t.id },
      { name: 'name', label: '新营期名称', required: true, full: true, placeholder: '例如：2028 寒假集训' },
      { name: 'camp_type', label: '营期类型', type: 'select', options: dopts('camp_type'), value: 'winter' },
      { name: 'start_date', label: '开始日期', type: 'date', required: true },
      { name: 'quota', label: '招募名额', type: 'number' },
    ],
    onSubmit: async (v) => {
      const d = await api.post('/camps/from-template', v);
      toast(`已建营 ${d.code}，课表平移生成 ${d.scheduleCount || d.created || 0} 节课`, 'ok');
      campCache = null;
      location.hash = '#/campgov';
      setTimeout(() => location.reload(), 500);
    },
  });
}

/* ----------------------------------------- 功能① 营内模拟赛 + 营内总榜 */

const mockTab = async (ctx) => {
  const [mp, st] = [await api.get(`/camps/${ctx.id}/mock-papers`), await api.get(`/camps/${ctx.id}/standings`)];
  const canUp = api.can('camp:update');
  const all = (await api.get('/mock-papers?size=100')).list || [];
  return h('div', {},
    statCards([{ k: '营内套题', v: mp.count }, { k: '已归档场次', v: (st.papers || []).length }, { k: '在册营员', v: mp.memberCount }]),
    card('本营模拟赛场次', table([
      { label: '轮次', get: (r) => (r.round_no ? '第 ' + r.round_no + ' 轮' : '-'), align: 'right' },
      { label: '套题', get: (r) => h('b', { text: r.name }) },
      { label: '编号', key: 'code' }, { label: '题数', get: (r) => (r.items || []).length, align: 'right' },
      { label: '时长', get: (r) => r.duration_min + ' 分钟', align: 'right' },
      { label: '绑定的训练任务', get: (r) => (r.task_id ? '#' + r.task_id : badge('未绑定', 'warn')) },
      { label: '参与率', get: (r) => badge(pctv(r.joinRate), tone(r.joinRate, 90, 70)), align: 'right' },
      { label: '状态', get: (r) => statusBadge(r.status, r.statusLabel || api.dictLabel('paper_status', r.status)) },
      { label: '榜', get: (r) => paperStandBtn(ctx, r) },
      { label: '操作', get: (r) => (canUp ? bindCampBtn(ctx, r) : '-') },
    ], mp.list || []),
      mp.schedule && mp.schedule.length ? h('div', { class: 'note', style: 'margin-top:6px', text: `课表里标记为模拟赛的课次：${mp.schedule.map((s) => `${s.camp_date} ${s.topic}`).join('；')}` }) : null),
    card('营内总榜（多轮累计）', (st.list || []).length ? table([
      { label: '名次', key: 'rank', align: 'right' },
      { label: '姓名', get: (r) => `${r.name}（${r.code}）` },
      { label: '梯队', get: (r) => badge(r.tier) },
      { label: '总分', get: (r) => h('b', { text: r.total }), align: 'right' },
      { label: '场均', key: 'avg', align: 'right' }, { label: '最高', key: 'best', align: 'right' },
      { label: '场次', get: (r) => `${r.rounds}/${st.papers.length}`, align: 'right' },
    ], st.list) : h('div', { class: 'muted', text: st.note || '暂无榜单' }),
      st.note2 ? h('div', { class: 'note', text: st.note2 }) : null),
    canUp ? h('div', { class: 'bar' }, h('button', { class: 'btn btn-sm', text: '把已有套题批量打包进本营', onclick: () => batchMock(ctx, all) })) : null);
};

function batchMock(ctx, all) {
  const free = all.filter((p) => !p.camp_id);
  modal({
    title: '可打包的套题', wide: true,
    body: h('div', {}, h('div', { class: 'muted', text: '勾选后统一绑定到本营并按顺序编轮次（讨论区诉求：集训模拟赛要能一整套挂到营期下，而不是每场手填）。' }),
      table([
        { label: '选择', get: (r) => h('input', { type: 'checkbox', value: r.id, class: 'mpick' }) },
        { label: '编号', key: 'code' }, { label: '名称', key: 'name' }, { label: '题数', get: (r) => (r.items || []).length },
        { label: '状态', get: (r) => statusBadge(r.status, r.statusLabel || api.dictLabel('paper_status', r.status)) },
      ], free),
      h('div', { class: 'bar' }, h('button', { class: 'btn primary', text: '打包到本营', onclick: () => confirmBox('确认把勾选的套题绑定到本营？', async () => {
        const ids = [...document.querySelectorAll('.mpick:checked')].map((x) => Number(x.value));
        if (!ids.length) return toast('没有勾选', '');
        let i = 0;
        for (const id of ids) { await api.patch(`/camps/mock-papers/${id}/camp`, { camp_id: ctx.id, round_no: ++i }); }
        toast(`已打包 ${ids.length} 场`, 'ok'); modal.close && modal.close(); ctx.reload();
      }) }))) });
}

/* ---------------------------------------------- 功能⑦ 每日小结 + 教练点评 */

const dailyTab = async (ctx) => {
  const q = { day: '' };
  const holder = h('div');
  const draw = async () => {
    clear(holder).appendChild(h('div', { class: 'bar' }, h('span', { class: 'spin' })));
    const d = await api.get(`/camps/${ctx.id}/dailies`, q.day ? { day: q.day } : undefined);
    const canCmt = api.can('trn:assign');
    clear(holder).appendChild(h('div', {},
      card('各天提交率', barList((d.byDay || []).map((x) => ({ label: `第 ${x.day_no} 天`, value: x.rate, suffix: '%', tone: tone(x.rate, 90, 60) })))),
      q.day && (d.notSubmitted || []).length ? card(`第 ${q.day} 天未提交（${d.notSubmitted.length} 人）`, h('div', { class: 'flow' }, d.notSubmitted.map((m) => h('span', { class: 'node', text: m.name })))) : null,
      card('小结列表', table([
        { label: '天序', key: 'day_no', align: 'right' },
        { label: '姓名', get: (r) => `${r.name}（${r.code}）` },
        { label: '标题', key: 'title' },
        { label: '今日内容', get: (r) => h('span', { class: 'muted', style: 'font-size:12px', text: (r.content || '').slice(0, 40) + ((r.content || '').length > 40 ? '…' : '') }) },
        { label: '时长', get: (r) => (r.hours ? r.hours + 'h' : '-'), align: 'right' },
        { label: '踩坑', get: (r) => (r.mistakes || []).length, align: 'right' },
        { label: '改进', get: (r) => (r.improvements || []).length, align: 'right' },
        { label: '状态', get: (r) => statusBadge(r.status, api.dictLabel('review_status', r.status)) },
        { label: '教练点评', get: (r) => h('span', { class: 'muted', text: r.coach_note || '-' }) },
        { label: '操作', get: (r) => dailyOps(ctx, r, canCmt, draw) },
      ], d.list || []))));
  };
  await draw();
  const d0 = await api.get(`/camps/${ctx.id}/dailies`);
  return h('div', {},
    h('div', { class: 'bar' },
      h('label', { class: 'muted', text: '只看某天 ' }),
      h('select', { onchange: (e) => { q.day = e.target.value; draw(); } }, [h('option', { value: '', text: '全部' })].concat((d0.byDay || []).map((x) => h('option', { value: x.day_no, text: `第 ${x.day_no} 天` })))),
      badge(`已提交 ${d0.count} 份 / ${d0.memberCount} 人`, '')),
    holder,
    h('div', { class: 'note', style: 'margin-top:8px', text: '小结复用训练复盘表（同一份数据既进集训档案也进个人成长记录）；教练点评后自动发站内信，缺交名单可按天导出。' }));
};

/* ------------------------------------------------- 局部构件（避免深层嵌套） */

function paperStandBtn(ctx, r) {
  return h('button', {
    class: 'btn btn-sm', text: '看该场排名',
    onclick: async () => {
      const x = await api.get(`/camps/${ctx.id}/standings`, { paper: r.id });
      const cols = [{ label: '名次', key: 'rank', align: 'right' }, { label: '姓名', key: 'name' }, { label: '账号', key: 'code' },
        { label: 'AC', key: 'ac', align: 'right' }, { label: '罚时', key: 'penalty', align: 'right' }, { label: '得分', key: 'score', align: 'right' }];
      const body = (x.list || []).length ? h('div', {},
        x.note ? h('div', { class: 'note', style: 'margin-bottom:8px', text: x.note }) : null,
        table(cols, x.list)) : h('div', { class: 'muted', text: x.note || '该场还没有成绩' });
      modal({ title: `${r.name} 榜单`, wide: true, body });
    },
  });
}

function bindCampBtn(ctx, r) {
  return h('button', {
    class: 'btn btn-sm', text: r.camp_id ? '改归属' : '绑到本营',
    onclick: () => formModal({
      title: `套题归属：${r.name}`,
      fields: [
        { name: 'camp_id', label: '归属营期 id', type: 'number', value: ctx.id },
        { name: 'round_no', label: '营内轮次', type: 'number', value: r.round_no || 1 },
        { name: 'standings_note', label: '榜单说明', full: true, placeholder: '如：封榜后按 AC 数 + 罚时排名' },
      ],
      onSubmit: async (v) => { await api.patch(`/camps/mock-papers/${r.id}/camp`, v); toast('已更新', 'ok'); ctx.reload(); },
    }),
  });
}

function dailyOps(ctx, r, canCmt, draw) {
  const li = (x) => h('li', { text: typeof x === 'string' ? x : JSON.stringify(x) });
  const show = () => modal({
    title: `${r.name} · 第 ${r.day_no} 天小结`, wide: true,
    body: h('div', {},
      kv([['标题', r.title], ['训练时长', r.hours ? r.hours + 'h' : '-'], ['提交时间', r.created_at], ['状态', api.dictLabel('review_status', r.status)]]),
      h('p', { style: 'white-space:pre-wrap', text: r.content || '' }),
      (r.mistakes || []).length ? card('踩的坑', h('ul', {}, r.mistakes.map(li))) : null,
      (r.improvements || []).length ? card('明日改进', h('ul', {}, r.improvements.map(li))) : null,
      r.coach_note ? card('教练点评', h('p', { style: 'white-space:pre-wrap;color:#2a7', text: r.coach_note })) : null),
  });
  const cmt = () => formModal({
    title: `点评 ${r.name} 第 ${r.day_no} 天小结`,
    fields: [{ name: 'coach_note', label: '点评内容', type: 'textarea', full: true, required: true, value: r.coach_note || '' }],
    onSubmit: async (v) => { await api.post(`/camps/dailies/${r.id}/comment`, v); toast('已点评并通知本人', 'ok'); draw(); },
  });
  return h('span', {},
    h('button', { class: 'btn btn-sm', text: '全文', onclick: show }),
    canCmt ? h('button', { class: 'btn btn-sm primary', style: 'margin-left:6px', text: '点评', onclick: cmt }) : null);
}

/* ------------------------------------------ 功能⑨ 报名审核 / 候补 / 拒绝原因 */

const signupTab = async (ctx) => {
  const d = await api.get(`/camps/${ctx.id}/signup-board`);
  const canAp = api.can('camp:approve');
  const toneOf = (s) => ({ pending: 'warn', approved: 'ok', rejected: 'danger', waitlist: '', cancelled: '' }[s] || '');
  return h('div', {},
    statCards([
      { k: '名额', v: d.quota }, { k: '已录取', v: d.approved, tone: 'ok' }, { k: '剩余名额', v: d.remaining },
      { k: '待审', v: d.pending, tone: 'warn' }, { k: '候补', v: d.waitlist }, { k: '报名合计', v: (d.list || []).length },
    ]),
    canAp && d.waitlist ? h('div', { class: 'bar' }, h('button', { class: 'btn btn-sm primary', text: '名额释放后转正候补第 1 位', onclick: () => promoteForm(ctx) })) : null,
    card('报名台账（候补按位次排序，拒绝原因可回查）', table([
      { label: '姓名', get: (r) => `${r.name || r.member_name}（${r.code || ''}）` },
      { label: '梯队意向', get: (r) => badge(r.tierLabel || r.tier || '-') },
      { label: '状态', get: (r) => badge(r.statusLabel, toneOf(r.status)) },
      { label: '候补位次', get: (r) => (r.waitlist_pos ? '#' + r.waitlist_pos : '-'), align: 'right' },
      { label: '报名理由', get: (r) => h('span', { class: 'muted', style: 'font-size:12px', text: r.apply_reason || '-' }) },
      { label: '请假/冲突', get: (r) => h('span', { class: 'muted', style: 'font-size:12px', text: [r.leave_declare, r.internship_info].filter(Boolean).join('；') || '-' }) },
      { label: '家长知情同意', get: (r) => (r.parent_consent_ref ? badge('已提交', 'ok') : badge('缺', 'danger')) },
      { label: '冲突提醒', get: (r) => h('span', { class: 'muted', text: r.conflict_warning || '-' }) },
      { label: '结论/原因', get: (r) => h('b', { style: 'color:' + (r.status === 'rejected' ? '#d43' : '#2a7'), text: r.reject_reason || r.approved_by || '-' }) },
      { label: '操作', get: (r) => (canAp && ['pending', 'waitlist'].includes(r.status) ? h('span', {},
        h('button', { class: 'btn btn-sm primary', text: '录取', onclick: () => decide(r, 'approve', ctx) }), ' ',
        h('button', { class: 'btn btn-sm', text: '候补', onclick: () => decide(r, 'waitlist', ctx) }), ' ',
        h('button', { class: 'btn btn-sm', text: '拒绝', onclick: () => decide(r, 'reject', ctx) })) : '-') },
    ], d.list || [])),
    h('div', { class: 'note', style: 'margin-top:8px', text: '留校集训录取前必须先有家长知情同意书；候补自动排位，名额释放可一键转正；拒绝必填原因并同步到学员端「我的集训」。' }));
};

function decide(s, decision, ctx) {
  formModal({
    title: `${{ approve: '录取', waitlist: '列入候补', reject: '拒绝报名' }[decision]}：${s.name || s.member_name}`,
    wide: true,
    fields: [
      ...(decision === 'approve' ? [
        { name: 'tier', label: '入营梯队', type: 'select', options: dopts('member_tier'), hint: '录取即确定梯队，梯队决定后续分组训练强度' },
        { name: 'waive_consent', label: '同意书后补（留校集训需慎重）', type: 'checkbox' },
      ] : []),
      { name: 'reason', label: decision === 'approve' ? '备注' : '原因（必填，学员可见）', type: 'textarea', full: true, required: decision !== 'approve' },
    ],
    onSubmit: async (v) => { const d = await api.post(`/camps/signups/${s.id}/decide`, { decision, ...v }); toast(d.msg || '已处理', 'ok'); ctx.reload(); },
  });
}

function promoteForm(ctx) {
  api.get(`/camps/${ctx.id}/signup-board`).then((d) => {
    const q = (d.list || []).filter((x) => x.status === 'waitlist');
    formModal({
      title: '候补转正',
      fields: [
        { name: 'signup_id', label: '选择候补学员', type: 'select', options: q.map((x) => ({ value: x.id, label: `#${x.waitlist_pos} ${x.name || x.member_name}` })), required: true },
        { name: 'tier', label: '入营梯队', type: 'select', options: dopts('member_tier') },
      ],
      onSubmit: async (v) => { const r = await api.post(`/camps/${ctx.id}/waitlist/promote`, v); toast(`已转正：${r.name || ''}`, 'ok'); ctx.reload(); },
    });
  });
}

/* ----------------------------------------- 功能⑧ 安全报备与处置闭环 */

const safetyTab = async (ctx) => {
  const d = await api.get(`/camps/${ctx.id}/safety`);
  const canUp = api.can('camp:update');
  return h('div', {},
    statCards([
      { k: '报备总数', v: d.count }, { k: '待处理', v: d.pending, tone: 'warn' }, { k: '高风险', v: d.highRisk, tone: 'danger' },
      { k: '入营报到', v: (d.byType || {})['入营报到'] || 0 }, { k: '外出/晚归', v: ((d.byType || {})['外出报备'] || 0) + ((d.byType || {})['晚归/未归'] || 0) },
    ]),
    h('div', { class: 'bar' }, h('button', { class: 'btn btn-sm primary', text: '+ 新增报备（代学员登记）', onclick: () => safetyForm(ctx) }),
      h('span', { class: 'muted', text: '报备类型含入营报到、外出、晚归未归、身体不适、设施隐患、突发事件。' })),
    table([
      { label: '日期', get: (r) => `${r.occur_date || ''} ${r.occur_time || ''}` },
      { label: '类型', get: (r) => badge(r.reportTypeLabel) },
      { label: '报备人', get: (r) => (r.member_name ? `${r.member_name}（${r.member_code}）` : '带队老师') },
      { label: '地点/同行', get: (r) => h('span', { class: 'muted', text: [r.place, r.companion].filter(Boolean).join(' / ') || '-' }) },
      { label: '内容', get: (r) => h('span', { class: 'muted', style: 'font-size:12px', text: r.content }) },
      { label: '风险', get: (r) => badge(r.riskLabel, { high: 'danger', mid: 'warn', low: '' }[r.risk_level]) },
      { label: '状态', get: (r) => statusBadge(r.status, r.statusLabel) },
      { label: '处置', get: (r) => (r.handler ? `${r.handler} ${(r.handled_at || '').slice(5, 16)}` : '-') },
      { label: '处置结论', get: (r) => h('span', { class: 'muted', text: r.handle_note || '-' }) },
      { label: '操作', get: (r) => (canUp ? h('button', { class: 'btn btn-sm' + (r.needHandle ? ' primary' : ''), text: r.needHandle ? '处置' : '更新处置', onclick: () => handleForm(r, ctx) }) : '-') },
    ], d.list || []),
    h('div', { class: 'note', style: 'margin-top:8px', text: '高风险与晚归未归自动置顶；闭环必须写处置结论（≥4 字），处理进展会以站内信回给报备学员。' }));
};

function safetyForm(ctx) {
  formModal({
    title: '新增安全报备', wide: true,
    fields: [
      { name: 'report_type', label: '报备类型', type: 'select', options: dopts('camp_report_type'), required: true },
      { name: 'member_id', label: '涉及学员 id（留空=带队老师登记）', type: 'number' },
      { name: 'occur_date', label: '日期', type: 'date', value: today() },
      { name: 'occur_time', label: '时间', placeholder: '22:10' },
      { name: 'place', label: '地点' }, { name: 'companion', label: '同行人员' }, { name: 'contact', label: '联系方式' },
      { name: 'risk_level', label: '风险等级', type: 'select', options: RISK },
      { name: 'content', label: '情况说明', type: 'textarea', full: true, required: true },
    ],
    onSubmit: async (v) => { await api.post(`/camps/${ctx.id}/safety`, v); toast('已登记', 'ok'); ctx.reload(); },
  });
}

function handleForm(r, ctx) {
  formModal({
    title: `处置报备 #${r.id}（${r.reportTypeLabel}）`, wide: true,
    fields: [
      { name: 'status', label: '处置状态', type: 'select', options: dopts('camp_report_status'), value: r.status === 'pending' ? 'handling' : r.status, required: true },
      { name: 'risk_level', label: '风险等级', type: 'select', options: RISK, value: r.risk_level },
      { name: 'handler', label: '处置人', value: api.store.me ? api.store.me.name : '' },
      { name: 'handle_note', label: '处置结论（闭环必填）', type: 'textarea', full: true, required: ['handled', 'closed'].includes(r.status), value: r.handle_note || '' },
    ],
    onSubmit: async (v) => { await api.post(`/camps/safety/${r.id}/handle`, v); toast('已更新处置', 'ok'); ctx.reload(); },
  });
}

/* ---------------------------------------------- 功能⑪ 物资台账 + 领用流水 */

const materialTab = async (ctx) => {
  const [m, rec] = [await api.get(`/camps/${ctx.id}/materials`), await api.get(`/camps/${ctx.id}/material-records`)];
  const canUp = api.can('camp:update');
  return h('div', {},
    statCards([
      { k: '品类', v: m.kinds }, { k: '总件数', v: sum(m.list, 'qty_total') }, { k: '已发放', v: sum(m.list, 'qty_issued'), t: '含一次性发放的耗材' },
      { k: '未归还', v: sum(m.list, 'unreturned'), tone: 'warn' }, { k: '流水条数', v: rec.count },
      { k: '逾期未还', v: rec.overdue, tone: rec.overdue ? 'danger' : '' },
      { k: '损坏 / 遗失', v: `${rec.damaged || 0} / ${rec.lost || 0}`, t: Object.entries(rec.byAction || {}).map(([k, v]) => `${k} ${v}`).join(' · '), tone: (rec.damaged || rec.lost) ? 'danger' : '' },
    ]),
    h('div', { class: 'bar' },
      canUp ? h('button', { class: 'btn btn-sm primary', text: '+ 新增物资', onclick: () => matForm(ctx) }) : null,
      h('button', { class: 'btn btn-sm', text: '导出领用归还表', onclick: () => api.download(`/camps/${ctx.id}/material-records/export`) }),
      h('span', { class: 'muted', text: '只做“台账 + 流水”，不做采购/报废/库存预警（讨论区里呼声有，但超出集训范围）。' })),
    card('物资台账', table([
      { label: '编号', key: 'code' }, { label: '名称', get: (r) => h('b', { text: r.name }) },
      { label: '类别', get: (r) => badge(r.matTypeLabel) }, { label: '规格', key: 'spec' },
      { label: '总数', get: (r) => `${r.qty_total} ${r.unit}`, align: 'right' },
      { label: '已发放', key: 'qty_issued', align: 'right' }, { label: '在借未还', get: (r) => (r.unreturned ? badge(r.unreturned, 'warn') : '-'), align: 'right' }, { label: '可用', get: (r) => badge(r.qty_left, r.qty_left > 0 ? 'ok' : 'danger'), align: 'right' },
      { label: '逾期未还', get: (r) => (r.unreturned ? badge(r.unreturned + ' 件', 'danger') : '-'), align: 'right' },
      { label: '保管人', get: (r) => (r.keeper ? r.keeper.name : '-') }, { label: '存放', key: 'place' },
      { label: '状态', get: (r) => statusBadge(r.status, r.statusLabel) },
      { label: '操作', get: (r) => h('span', {}, canUp ? h('button', { class: 'btn btn-sm', text: '借出', onclick: () => ioForm(r, 'issue', ctx) }) : null, ' ',
        canUp ? h('button', { class: 'btn btn-sm', text: '归还', onclick: () => ioForm(r, 'return', ctx) }) : null, ' ',
        canUp ? h('button', { class: 'btn btn-sm', text: '换发', onclick: () => ioForm(r, 'exchange', ctx) }) : null, ' ',
        canUp ? h('button', { class: 'btn btn-sm', text: '报损', onclick: () => ioForm(r, 'lost', ctx) }) : null, ' ',
        canUp ? h('button', { class: 'btn btn-sm', text: '改数量', onclick: () => formModal({ title: `调整总数：${r.name}`, fields: [{ name: 'qty_total', label: '总件数', type: 'number', value: r.qty_total, required: true }], onSubmit: async (v) => { await api.patch(`/camps/materials/${r.id}`, v); toast('已调整', 'ok'); ctx.reload(); } }) }) : null) },
    ], m.list || []),
      (m.byType || []).length ? h('div', { style: 'margin-top:8px' }, barList(m.byType.map((x) => ({ label: `${x.label}（${x.kinds} 种）`, value: x.issued, tone: '' })), { suffix: ' 件在借' })) : null),
    card('领用 / 归还流水', table([
      { label: '时间', get: (r) => (r.return_at || r.borrow_at || '').slice(5, 16) },
      { label: '物资', get: (r) => r.material_name },
      { label: '动作', get: (r) => badge(r.actionLabel, { borrow: 'warn', return: 'ok', exchange: 'info', lost: 'danger' }[r.action] || '') },
      { label: '数量', get: (r) => `${r.qty} ${r.unit || ''}`, align: 'right' },
      { label: '经手人', get: (r) => `${r.member_name}（${r.member_code}）` },
      { label: '应还/实还', get: (r) => `${r.due_date || '-'} / ${(r.return_at || '').slice(0, 10) || '-'}` },
      { label: '物品状态', get: (r) => (r.item_condition ? badge(r.conditionLabel || api.dictLabel('item_condition', r.item_condition), r.item_condition === 'good' ? 'ok' : 'danger') : '-') },
      { label: '备注', get: (r) => h('span', { class: 'muted', text: r.note || '-' }) },
    ], rec.list || []),
      (rec.overdueList || []).length ? h('div', { class: 'note', text: '逾期：' + rec.overdueList.map((x) => `${x.material_name}·${x.member_name}`).join('；') }) : null));
};

function matForm(ctx) {
  formModal({
    title: '新增物资', fields: [
      { name: 'name', label: '物资名称', required: true, full: true },
      { name: 'mat_type', label: '类别', type: 'select', options: dopts('camp_material_type'), value: 'other' },
      { name: 'spec', label: '规格' }, { name: 'unit', label: '单位', value: '件' },
      { name: 'qty_total', label: '总数量', type: 'number', required: true, value: 1 },
      { name: 'keeper_member_id', label: '保管人 id', type: 'number' }, { name: 'place', label: '存放位置' },
      { name: 'remark', label: '备注', full: true },
    ],
    onSubmit: async (v) => { const d = await api.post(`/camps/${ctx.id}/materials`, v); toast(`已入库 ${d.code || ''}`, 'ok'); ctx.reload(); },
  });
}

const IOTITLE = { issue: '借出', return: '归还', exchange: '换发（以旧换新）', lost: '遗失 / 报废登记' };
function ioForm(m, kind, ctx) {
  const conds = dopts('item_condition');          // Promise，交给 formModal 内部 await
  const lostOpts = [{ value: 'damaged', label: '有损坏' }, { value: 'lost', label: '遗失/报废' }];
  formModal({
    title: `${IOTITLE[kind]}：${m.name}（可用 ${m.qty_left} · 在借 ${m.qty_issued}）`,
    fields: [
      { name: 'member_id', label: '学员 id', type: 'number', required: true, hint: '必须是本营已录取名单内的人，否则接口直接拒绝' },
      { name: 'qty', label: '数量', type: 'number', value: 1 },
      ...(kind === 'issue'
        ? [{ name: 'due_date', label: '应归还日期', type: 'date', value: today() }]
        : kind === 'lost' ? [
          { name: 'item_condition', label: '报损类型', type: 'select', options: lostOpts, value: 'lost' },
          { name: 'note', label: '经过说明（必填，≥4 字）', type: 'textarea', full: true, required: true, hint: '遗失/报废要能向带队老师交代，接口对少于 4 字的说明直接返回 40159' },
        ] : [
          { name: 'item_condition', label: '物品状态', type: 'select', options: conds, value: kind === 'exchange' ? 'damaged' : 'good' },
          { name: 'note', label: kind === 'exchange' ? '备注（旧件情况）' : '备注（损坏说明）', full: true },
        ]),
    ],
    submitText: IOTITLE[kind],
    onSubmit: async (v) => {
      const d = await api.post(`/camps/materials/${m.id}/${kind}`, v);
      const msg = kind === 'issue' ? `已借出 ${d.qty} 件，当前在借 ${d.qty_issued}，可用 ${d.qty_left}`
        : kind === 'return' ? `已归还 ${d.returned} 件（${d.conditionLabel || d.condition}），该物资仍有 ${d.unreturned} 件未还`
        : kind === 'exchange' ? `已换发 ${d.exchanged} 件，旧件「${d.oldConditionLabel || d.oldCondition}」结记，在借数量不变`
        : `已登记${d.conditionLabel || d.condition} ${d.lost} 件，台账剩余 ${d.qty_total}，在借 ${d.qty_issued}`;
      toast(msg, 'ok'); ctx.reload();
    },
  });
}

/* --------------------------------- 功能⑮ 住宿床位分配 + 花名册（含紧急联系人） */

const dormTab = async (ctx) => {
  const d = await api.get(`/camps/${ctx.id}/members-extra`);
  const canUp = api.can('camp:update');
  return h('div', {},
    statCards([
      { k: '在册人数', v: d.count }, { k: '已分房间', v: (d.byRoom || []).length },
      { k: '已确认参训', v: (d.joinSummary || {}).confirmed || 0, tone: 'ok' },
      { k: '待确认', v: (d.joinSummary || {}).pending || 0, tone: 'warn' },
      { k: '请假/退出', v: (d.joinSummary || {}).leave || 0 },
      { k: '缺紧急联系人', v: (d.list || []).filter((x) => !x.emergency_phone).length, tone: 'danger' },
    ]),
    h('div', { class: 'bar' },
      canUp ? h('button', { class: 'btn btn-sm primary', text: '批量分配床位', onclick: () => dormAssign(ctx) }) : null,
      canUp ? h('button', { class: 'btn btn-sm', text: '导出花名册 CSV', onclick: () => api.download(`/camps/${ctx.id}/dorm/export`) }) : null,
      h('span', { class: 'muted', text: '花名册含宿舍、紧急联系人、健康备注，属隐私字段，仅带队老师可导出。' })),
    card('房间分布', (d.byRoom || []).length ? table([
      { label: '房间', key: 'room_no' }, { label: '床位', key: 'beds', align: 'right' },
      { label: '住宿类型', get: (r) => badge(r.live_type ? api.dictLabel('camp_live_type', r.live_type) : '-') },
      { label: '入住人', get: (r) => h('span', { class: 'muted', text: (d.list || []).filter((x) => x.room_no === r.room_no).map((x) => `${x.name}(${x.bed_no})`).join('、') }) },
    ], d.byRoom) : h('div', { class: 'muted', text: '尚未分配住宿' })),
    card('营员住宿与应急信息', table([
      { label: '姓名', get: (r) => `${r.name}（${r.code}）` },
      { label: '梯队', get: (r) => badge(r.tier) },
      { label: '房间/床位', get: (r) => (r.room_no ? `${r.room_no} · ${r.bed_no || '-'}` : badge('未分配', 'warn')) },
      { label: '住宿类型', get: (r) => r.liveTypeLabel || '-' },
      { label: '参训状态', get: (r) => badge(r.joinStatusLabel, r.join_status === 'confirmed' ? 'ok' : 'warn') },
      { label: '紧急联系人', get: (r) => h('span', {}, r.emergency_name || badge('缺', 'danger'), r.emergency_relation ? h('span', { class: 'muted', text: `（${r.emergency_relation}）` }) : null) },
      { label: '电话', get: (r) => r.emergency_phone || badge('缺', 'danger') },
      { label: '健康/饮食', get: (r) => h('span', { class: 'muted', style: 'font-size:12px', text: [r.health_note, r.diet_note].filter(Boolean).join('；') || '-' }) },
      { label: '往返交通', get: (r) => h('span', { class: 'muted', text: r.bus_info || '-' }) },
      { label: '操作', get: (r) => h('button', { class: 'btn btn-sm', text: '完善信息', onclick: () => extraForm(ctx, r, !canUp) }) },
    ], d.list || [])));
};

function extraForm(ctx, r, selfOnly) {
  formModal({
    title: `完善 ${r.name} 的住宿与应急信息`, wide: true,
    fields: [
      { name: 'member_id', label: '会员 id', type: 'number', value: r.member_id, disabled: true },
      { name: 'live_type', label: '住宿类型', type: 'select', options: dopts('camp_live_type'), value: r.live_type },
      { name: 'room_no', label: '房间号', value: r.room_no || '', hint: selfOnly ? '学员只能改联系方式，房间由带队老师分配' : '' },
      { name: 'bed_no', label: '床位号', value: r.bed_no || '' },
      { name: 'join_status', label: '参训状态', type: 'select', options: dopts('camp_join_status'), value: r.join_status },
      { name: 'emergency_name', label: '紧急联系人姓名', value: r.emergency_name || '', required: true },
      { name: 'emergency_phone', label: '紧急联系人电话', value: r.emergency_phone || '', required: true },
      { name: 'emergency_relation', label: '与本人关系', value: r.emergency_relation || '', placeholder: '父亲/母亲/辅导员' },
      { name: 'health_note', label: '健康备注（过敏/慢病/用药）', full: true, value: r.health_note || '' },
      { name: 'diet_note', label: '饮食备注', value: r.diet_note || '' },
      { name: 'bus_info', label: '往返车次/时间', full: true, value: r.bus_info || '' },
      { name: 'remark', label: '其它备注', full: true, value: r.remark || '' },
    ],
    onSubmit: async (v) => { v.member_id = r.member_id; await api.req('PUT', `/camps/${ctx.id}/members-extra`, v); toast('已保存', 'ok'); ctx.reload(); },
  });
}

function dormAssign(ctx) {
  api.get(`/camps/${ctx.id}/members-extra`).then((d) => {
    formModal({
      title: '批量分配床位', wide: true,
      fields: [
        { name: 'plan', label: '分配方案（每行：会员id,房间,床位[,住宿类型]）', type: 'textarea', full: true, required: true, value: (d.list || []).map((x) => `${x.member_id},${x.room_no || ''},${x.bed_no || ''},${x.live_type || 'dorm'}`).filter((l) => !/^(\d+),,/.test(l) || true).join('\n') },
        { name: 'tip', label: '提示', type: 'static', value: '房间留空表示暂不分配；留校集训建议先按梯队集中安排，方便晚间查房。', full: true },
      ],
      onSubmit: async (v) => {
        const assignments = String(v.plan).split(/\n+/).map((ln) => {
          const a = ln.split(/[,，\t]+/).map((x) => x.trim());
          return a[0] ? { member_id: Number(a[0]), room_no: a[1] || null, bed_no: a[2] || null, live_type: a[3] || undefined } : null;
        }).filter(Boolean);
        const r = await api.post(`/camps/${ctx.id}/dorm/assign`, { assignments });
        toast(`已写入 ${r.applied || assignments.length} 条${r.skipped ? `，跳过 ${r.skipped} 条` : ''}`, 'ok'); ctx.reload();
      },
    });
  });
}

/* ------------------------------------------------ 功能⑫ 资料课件归档 */

const resourceTab = async (ctx) => {
  const d = await api.get(`/camps/${ctx.id}/resources`);
  const canUp = api.can('camp:update');
  const days = Object.keys(d.byDay || {}).sort();
  return h('div', {},
    statCards([{ k: '资料数', v: d.count }, { k: '已归档课次', v: days.length }, { k: '未挂课次', v: (d.list || []).filter((x) => !x.schedule_id).length }, { k: '总下载', v: sum(d.list, 'download_count') }]),
    (d.list || []).length ? null : h('div', { class: 'empty', text: '本营期还没有归档资料：可点「按课表批量建档」按课次生成占位，或逐条「归档资料」把讲义/题单/录播链接挂到具体课次。' }),
    h('div', { class: 'bar' },
      canUp ? h('button', { class: 'btn btn-sm primary', text: '+ 归档资料', onclick: () => resForm(ctx) }) : null,
      canUp ? h('button', { class: 'btn btn-sm', text: '按课表批量建档', onclick: () => confirmBox('按本营课表逐节课建立资料占位条目（已存在的不重复创建）？', async () => { const r = await api.post(`/camps/${ctx.id}/resources/from-schedule`, {}); toast(`新建 ${r.created} 条，跳过 ${r.skipped} 条`, 'ok'); ctx.reload(); }) }) : null,
      h('span', { class: 'muted', text: '训练资源库共用，加营期+课次归属，营员按天找课件。' })),
    days.map((dt) => card(`${dt}　${(d.byDay[dt][0] || {}).schedule_topic || ''}`, table([
      { label: '课次', get: (r) => `${r.start_time || ''} ${(r.schedule_topic || '').slice(0, 20)}` },
      { label: '资料', get: (r) => h('b', { text: r.name }) },
      { label: '类型', get: (r) => badge(r.resTypeLabel || api.dictLabel('resource_type', r.res_type)) },
      { label: '链接', get: (r) => (r.url ? h('a', { href: r.url, target: '_blank', text: r.url.replace(/^https?:\/\//, '').slice(0, 28) }) : r.attach_id ? badge('附件 #' + r.attach_id) : '-') },
      { label: '知识点', get: (r) => (r.knowledge_name ? badge(r.knowledge_name) : '-') },
      { label: '可见范围', get: (r) => r.visibilityLabel || api.dictLabel('resource_visibility', r.visibility) },
      { label: '下载', key: 'download_count', align: 'right' },
      { label: '说明', get: (r) => h('span', { class: 'muted', style: 'font-size:12px', text: r.description || '-' }) },
    ], d.byDay[dt]))),
    (d.list || []).filter((x) => !x.schedule_id).length ? card('未挂课次的资料', table([
      { label: '名称', key: 'name' }, { label: '类型', get: (r) => badge(r.resTypeLabel || api.dictLabel('resource_type', r.res_type)) },
      { label: '链接', get: (r) => (r.url ? h('a', { href: r.url, target: '_blank', text: '打开' }) : '-') },
      { label: '说明', get: (r) => h('span', { class: 'muted', text: r.description || '-' }) },
    ], d.list.filter((x) => !x.schedule_id))) : null);
};

function resForm(ctx) {
  api.get(`/camps/${ctx.id}/schedule`).then((sch) => {
    const rows = Array.isArray(sch) ? sch : (sch.list || []);
    formModal({
      title: '归档资料到课次', wide: true,
      fields: [
        { name: 'name', label: '资料名称', required: true, full: true, placeholder: '例如：第 3 天 图论专题 讲义.pdf' },
        { name: 'schedule_id', label: '归属课次', type: 'select', options: rows.map((s) => ({ value: s.id, label: `${s.camp_date} ${s.start_time} ${s.topic}` })) },
        { name: 'res_type', label: '类型', type: 'select', options: dopts('resource_type'), value: 'doc' },
        { name: 'url', label: '链接', full: true },
        { name: 'knowledge_id', label: '关联知识点 id', type: 'number' },
        { name: 'visibility', label: '可见范围', type: 'select', options: dopts('resource_visibility'), value: 'all' },
        { name: 'description', label: '说明', type: 'textarea', full: true },
      ],
      onSubmit: async (v) => { await api.post(`/camps/${ctx.id}/resources`, v); toast('已归档', 'ok'); ctx.reload(); },
    });
  });
}

/* ------------------------------------------------ 功能⑬ 讲师与课程反馈 */

const feedbackTab = async (ctx) => {
  const d = await api.get(`/camps/${ctx.id}/feedback/summary`);
  const canUp = api.can('camp:update');
  return h('div', {},
    statCards([
      { k: '反馈条数', v: d.total }, { k: '课程均分', v: d.avgRating, tone: d.avgRating >= 4 ? 'ok' : 'warn' },
      { k: '已覆盖课次', v: d.coverage }, { k: '讲师数', v: (d.teachers || []).length },
      { k: '偏难课次', v: (d.list || []).filter((x) => x.hardRatio >= 40).length, tone: 'danger' },
      { k: '偏快课次', v: (d.list || []).filter((x) => x.fastRatio >= 40).length, tone: 'warn' },
    ]),
    h('div', { class: 'bar' },
      canUp ? h('button', { class: 'btn btn-sm', text: '导出报表（含反馈列）', onclick: () => api.download('/reports/export?code=camp_report') }) : null,
      h('span', { class: 'muted', text: '营员对每节课评分（难度/节奏/内容），匿名提交只出统计，不暴露到人。' })),
    card('按课次汇总（含改进建议）', table([
      { label: '日期', key: 'date' }, { label: '课次', get: (r) => h('b', { text: r.topic }) },
      { label: '讲师', key: 'teacher' }, { label: '份数', key: 'count', align: 'right' },
      { label: '均分', get: (r) => badge(r.avgRating, r.avgRating >= 4 ? 'ok' : r.avgRating >= 3 ? 'warn' : 'danger'), align: 'right' },
      { label: '难度', get: (r) => (r.hardRatio >= 40 ? badge(`偏难 ${r.hardRatio}%`, 'danger') : badge('适中', 'ok')), align: 'right' },
      { label: '节奏', get: (r) => (r.fastRatio >= 40 ? badge(`偏快 ${r.fastRatio}%`, 'warn') : badge('合适', 'ok')), align: 'right' },
      { label: '改进建议', get: (r) => h('span', { class: 'muted', style: 'font-size:12px', text: r.advice || '-' }) },
      { label: '原始留言', get: (r) => h('button', { class: 'btn btn-sm', text: '查看', onclick: () => modal({ title: `${r.date} ${r.topic}`, wide: true, body: (r.comments || []).length ? table([{ label: '评分', key: 'rating' }, { label: '难度', key: 'difficultyLabel' }, { label: '节奏', key: 'paceLabel' }, { label: '来自', get: (c) => c.from }, { label: '留言', get: (c) => c.content }], r.comments) : h('div', { class: 'muted', text: '无文字留言' }) }) }) },
    ], d.list || [])),
    card('逐条反馈', table([
      { label: '日期', get: (r) => r.camp_date }, { label: '课次', get: (r) => r.topic }, { label: '讲师', get: (r) => r.teacher_name || '-' },
      { label: '评分', get: (r) => badge(r.rating + ' 分', r.rating >= 4 ? 'ok' : 'warn'), align: 'right' },
      { label: '难度', get: (r) => r.difficultyLabel }, { label: '节奏', get: (r) => r.paceLabel },
      { label: '匿名', get: (r) => (r.anonymous ? badge('匿名', '') : (r.member_name || '-')) },
      { label: '内容', get: (r) => h('span', { class: 'muted', style: 'font-size:12px', text: r.content || '-' }) },
    ], d.list2 || [])));
};

/* ------------------------------------------------ 功能⑩ 集训积分与评优 */

const pointTab = async (ctx) => {
  const [p, rw] = [await api.get(`/camps/${ctx.id}/points`), await api.get(`/camps/${ctx.id}/rewards`)];
  const canClose = api.can('camp:close');
  const canAp = api.can('camp:approve');
  return h('div', {},
    statCards([{ k: '已结算人数', v: p.count }, { k: '人均积分', v: p.avg }, { k: '奖励', v: (rw.counts && rw.counts.reward) || 0, tone: 'ok' }, { k: '惩处', v: (rw.counts && rw.counts.punish) || 0, tone: 'danger' }]),
    h('div', { class: 'bar' },
      canClose ? h('button', { class: 'btn primary', text: '按营内四维重算集训积分', onclick: () => confirmBox('将按「考勤达成 / 任务完成 / 每日小结 / 模拟赛成绩」加权重算本营集训积分，已有记录会被覆盖。继续？', async () => { const d = await api.post(`/camps/${ctx.id}/points/calc`, {}); toast(`已结算 ${d.count || 0} 人`, 'ok'); ctx.reload(); }) }) : null,
      canAp ? h('button', { class: 'btn btn-sm', text: '+ 登记营内奖惩', onclick: () => rewardForm(ctx) }) : null,
      h('span', { class: 'muted', text: '集训积分复用主题 3 的积分权重规则，评优线索同步综测，仍需综测页审核。' })),
    card('集训积分排名', table([
      { label: '名次', get: (r) => '#' + r.rank, align: 'right' },
      { label: '姓名', get: (r) => `${r.name || r.member_name}（${r.code || r.member_code || ''}）` },
      { label: '梯队', get: (r) => badge(r.tier || r.tierLabel) },
      { label: '考勤', get: (r) => (r.d_attend === undefined ? '-' : r.d_attend), align: 'right' },
      { label: '任务', get: (r) => (r.d_task === undefined ? '-' : r.d_task), align: 'right' },
      { label: '小结', get: (r) => (r.d_review === undefined ? '-' : r.d_review), align: 'right' },
      { label: '竞赛', get: (r) => (r.d_contest === undefined ? (r.d_test === undefined ? '-' : r.d_test) : r.d_contest), align: 'right' },
      { label: '合计', get: (r) => h('b', { text: r.total === undefined ? (r.point === undefined ? '-' : r.point) : r.total }), align: 'right' },
      { label: '评优', get: (r) => (r.excellent ? badge('优秀营员候选', 'ok') : '-') },
    ], (p.list || []).map((r, i) => ({ ...r, rank: i + 1 })))),
    card('营内奖惩记录', table([
      { label: '类型', get: (r) => badge(r.type === 'reward' ? '奖励' : '惩处', r.type === 'reward' ? 'ok' : 'danger') },
      { label: '姓名', get: (r) => (r.member_name || r.name || r.member_id) },
      { label: '事项', get: (r) => h('b', { text: r.title }) },
      { label: '说明', get: (r) => h('span', { class: 'muted', text: r.content || '-' }) },
      { label: '分值', get: (r) => (r.score_extra > 0 ? '+' : '') + r.score_extra, align: 'right' },
      { label: '依据', get: (r) => h('span', { class: 'muted', text: r.evidence || '-' }) },
      { label: '计入综测', get: (r) => (r.in_composite_eval ? badge('是', 'ok') : badge('否')) },
    ], rw.list || [])));
};

function rewardForm(ctx) {
  formModal({
    title: '登记营内奖惩', wide: true,
    fields: [
      { name: 'member_id', label: '会员 id', type: 'number', required: true },
      { name: 'type', label: '类型', type: 'select', options: [{ value: 'reward', label: '奖励' }, { value: 'punish', label: '惩处' }], value: 'reward' },
      { name: 'title', label: '事项', required: true, full: true, placeholder: '例如：连续 10 天零缺勤 / 晚间查房迟到' },
      { name: 'content', label: '说明', full: true },
      { name: 'score_extra', label: '积分增减（正=奖励）', type: 'number', value: 1 },
      { name: 'evidence', label: '事实依据', full: true, hint: '讨论区诉求：奖惩要能追溯到具体事件，避免评纠纷' },
      { name: 'in_composite_eval', label: '计入综测', type: 'checkbox', value: true },
    ],
    onSubmit: async (v) => { await api.post(`/camps/${ctx.id}/rewards`, v); toast('已登记', 'ok'); ctx.reload(); },
  });
}

/* -------------------------------------------------- 功能⑭ 集训报表导出 */

const reportTab = async (ctx) => {
  const raw = await api.get('/reports/templates');
  const tpls = Array.isArray(raw) ? raw : (raw.list || []);
  const campTpl = tpls.filter((t) => ['camp_report', 'camp_archive'].includes(t.code));
  return h('div', {},
    card('集训报表', table([
      { label: '编号', key: 'code' }, { label: '名称', get: (t) => h('b', { text: t.name }) },
      { label: '说明', get: (t) => h('span', { class: 'muted', text: t.description || t.desc || '-' }) },
      { label: '列数', get: (t) => (t.columns || []).length, align: 'right' },
      { label: '操作', get: (t) => h('button', { class: 'btn btn-sm primary', text: '导出当前营期 CSV', onclick: () => api.download('/reports/export', { code: t.code, camp_id: ctx.id }) }) },
    ], campTpl),
      h('div', { class: 'note', style: 'margin-top:8px', text: '「集训营期报表」按营期出行数（报名/录取/课次/出勤率/请假/小结/模拟赛/资料/物资/安全/课程均分/积分）；「结营个人档案」按人生成，可直接作为结营材料与综测线索。' })),
    tpls.length !== campTpl.length ? card('系统内全部报表模板', table([
      { label: '编号', key: 'code' }, { label: '名称', key: 'name' },
      { label: '操作', get: (t) => h('button', { class: 'btn btn-sm', text: '导出', onclick: () => api.download('/reports/export', { code: t.code }) }) },
    ], tpls)) : null,
    h('div', { class: 'bar', style: 'margin-top:10px' },
      h('button', { class: 'btn btn-sm', text: '导出考勤表', onclick: () => api.download(`/camps/${ctx.id}/attendance/export`) }),
      h('button', { class: 'btn btn-sm', text: '导出物资领用表', onclick: () => api.download(`/camps/${ctx.id}/material-records/export`) }),
      api.can('camp:update') ? h('button', { class: 'btn btn-sm', text: '导出住宿花名册', onclick: () => api.download(`/camps/${ctx.id}/dorm/export`) }) : null));
};

/* ================================================== 学员视角：我的集训 */

const mycamp = async () => {
  const [board, notices, signups] = await Promise.all([api.get('/camps/my/board'), api.get('/camps/my/notices'), api.get('/camps/my/signup')]);
  const rows = board.list || [];
  return h('div', {},
    card('我要报名的营期', [
      h('div', { class: 'bar' },
        (signups.list || []).filter((s) => s.status === 'pending').length ? badge(`${(signups.list || []).filter((s) => s.status === 'pending').length} 条报名待审`, 'warn') : null,
        (signups.list || []).filter((s) => s.status === 'waitlist').length ? badge(`${(signups.list || []).filter((s) => s.status === 'waitlist').length} 条候补中`, '') : null,
        h('span', { class: 'grow' }),
        api.can('camp:signup') ? h('button', { class: 'btn btn-sm primary', text: '报名 / 查看可报营期', onclick: () => { location.hash = '#/camps'; } }) : null),
      table([
        { label: '营期', get: (s) => h('b', { text: s.camp_name }) },
        { label: '起止', get: (s) => `${s.start_date} ~ ${s.end_date || ''}` },
        { label: '状态', get: (s) => statusBadge(s.status, s.statusLabel) },
        { label: '候补位次', get: (s) => (s.waitlist_pos ? '#' + s.waitlist_pos : '-'), align: 'right' },
        { label: '结论/原因', get: (s) => h('span', { style: 'color:' + (s.status === 'rejected' ? '#d43' : '#2a7'), text: s.reject_reason || s.approved_by || '-' }) },
        { label: '操作', get: (s) => (s.status === 'approved' ? h('button', { class: 'btn btn-sm', text: '看我的营内数据', onclick: () => myCampDetail(s.camp_id) }) : '-') },
      ], signups.list || []),
    ]),
    card('集训公告（需回执的请先确认）', [
      h('div', { class: 'bar' }, badge(`未读 ${notices.unread}`, notices.unread ? 'warn' : 'ok'), notices.needAck ? badge(`${notices.needAck} 条待回执`, 'danger') : null),
      table([
        { label: '级别', get: (r) => badge(r.levelLabel, r.level === 'urgent' ? 'danger' : '') },
        { label: '标题', get: (r) => h('b', { text: r.title }) },
        { label: '营期', key: 'camp_name' }, { label: '发布', get: (r) => `${r.publisher} ${(r.published_at || '').slice(5, 16)}` },
        { label: '回执', get: (r) => (r.need_ack ? badge(r.ack ? '已确认' : '待确认', r.ack ? 'ok' : 'danger') : '不需要') },
        { label: '操作', get: (r) => h('span', {},
          h('button', { class: 'btn btn-sm', text: '全文', onclick: () => modal({ title: r.title, wide: true, body: h('div', {}, kv([['营期', r.camp_name], ['发布', `${r.publisher} ${r.published_at || ''}`], ['级别', r.levelLabel]]), h('p', { style: 'white-space:pre-wrap', text: r.content })) }) }),
          r.need_ack && !r.ack ? h('button', { class: 'btn btn-sm primary', style: 'margin-left:6px', text: '回执确认', onclick: () => api.post(`/camps/notices/${r.id}/ack`, {}).then(() => { toast('已确认', 'ok'); location.reload(); }) }) : null) },
      ], notices.list || []),
    ]),
    card('我的营内数据', rows.length ? table([
      { label: '营期', get: (r) => h('b', { text: r.name }) },
      { label: '强度', get: (r) => badge(r.intensityLabel, '') },
      { label: '第几天', get: (r) => `${Math.min(r.dayCount || 0, 999)}`, align: 'right' },
      { label: '出勤率', get: (r) => badge(pctv(r.attendanceRate), tone(r.attendanceRate, 90, 75)), align: 'right' },
      { label: '任务', get: (r) => `${r.taskDone}/${r.taskTotal}`, align: 'right' },
      { label: '小结', get: (r) => h('span', {}, r.dailies + ' 份 ', r.notStarted ? badge('未开营', 'muted') : (Number(r.missing) > 0 ? badge('缺 ' + r.missing + ' 天', 'danger') : badge('齐', 'ok'))), align: 'left' },
      { label: '请假', get: (r) => r.leaveCount, align: 'right' },
      { label: '住宿', get: (r) => (r.room_no ? `${r.room_no}-${r.bed_no || ''}（${r.liveTypeLabel || ''}）` : badge('未分配', 'warn')) },
      { label: '紧急联系人', get: (r) => r.emergency_name || badge('待补', 'danger') },
      { label: '集训积分', get: (r) => (r.point || 0), align: 'right' },
      { label: '标签', get: (r) => badge(r.tagLabel, r.tagColor) },
      { label: '操作', get: (r) => h('button', { class: 'btn btn-sm primary', text: '写今日小结 / 打卡', onclick: () => myCampDetail(r.camp_id) }) },
    ], rows) : h('div', { class: 'muted', text: '你还没有被录取的营期。' })));
};

function myCampDetail(campId) {
  const m = modal({ title: '加载中…', wide: true, body: h('div', { class: 'muted', text: '正在汇总你的营内数据…' }) });
  Promise.all([
    api.get('/camps', { size: 50 }),
    api.get(`/camps/${campId}/dailies`),
    api.get(`/camps/${campId}/attendance`),
    api.get(`/camps/${campId}/members-extra`).catch(() => ({ list: [] })),
  ]).then(([cs, dl, at, ex]) => {
    const c = (cs.list || []).find((x) => Number(x.id) === Number(campId)) || {};
    const meId = api.store.me.memberId;
    const mine = (at.byMember || []).find((x) => Number(x.member_id) === Number(meId)) || {};
    const extra = (ex.list || []).find((x) => Number(x.member_id) === Number(meId));
    const mineDailies = (dl.list || []).filter((x) => Number(x.member_id) === Number(meId));
    const days = (dl.byDay || []).map((x) => x.day_no);
    const missing = at.notStarted || c.notStarted ? 0 : Math.max(0, (at.dayCount || c.days || 0) - days.length);
    clear(m.body).appendChild(h('div', {},
      kv([['营期', c.name || '-'], ['起止', `${c.start_date || ''} ~ ${c.end_date || ''}`], ['我的出勤率', pctv(mine.rate)],
        ['应/实打卡', `${mine.expect || 0}/${mine.present || 0}`], ['请假单', mine.leave || 0], ['训练时长', (mine.hours || 0) + 'h'],
        ['已交小结', `${mineDailies.length} 份（第 ${days.slice(0, 8).join('、') || '—'} 天）`],
        ['住宿', extra && extra.room_no ? `${extra.room_no}-${extra.bed_no || ''}` : '待分配'],
        ['紧急联系人', extra && extra.emergency_name ? `${extra.emergency_name} ${extra.emergency_phone || ''}` : '待补全']]),
      h('div', { class: 'bar', style: 'margin-top:10px' },
        h('button', { class: 'btn primary', text: '我要打卡（输入签到码）', onclick: () => checkinForm(campId) }),
        h('button', { class: 'btn', text: '写每日小结', onclick: () => dailyForm(campId, (at.dayCount || 1)) }),
        h('button', { class: 'btn', text: '提交请假', onclick: () => leaveForm({ id: campId, reload: () => location.reload() }) }),
        h('button', { class: 'btn', text: '安全报备', onclick: () => safetyForm({ id: campId, reload: () => location.reload() }) }),
        h('button', { class: 'btn', text: '课程反馈', onclick: () => fbForm(campId) }),
        h('button', { class: 'btn', text: '补全应急/住宿信息', onclick: () => extraForm({ id: campId, reload: () => location.reload() },
          extra || { member_id: meId, name: api.store.me.name, live_type: 'dorm', join_status: 'pending' }, !api.can('camp:update')) }),
        h('button', { class: 'btn', text: '看本营资料', onclick: () => showCampResources(campId, c.name) })),
      mineDailies.length ? card('我提交过的小结', table([
        { label: '天序', key: 'day_no', align: 'right' }, { label: '标题', key: 'title' },
        { label: '时长', get: (r) => (r.hours ? r.hours + 'h' : '-'), align: 'right' },
        { label: '状态', get: (r) => statusBadge(r.status, api.dictLabel('review_status', r.status)) },
        { label: '教练点评', get: (r) => h('span', { style: 'color:#2a7', text: r.coach_note || '-' }) },
        { label: '时间', get: (r) => (r.created_at || '').slice(5, 16) },
      ], mineDailies)) : null,
      missing > 0 ? h('div', { class: 'note', text: `本营已排 ${at.dayCount || c.days || 0} 天，你还有 ${missing} 天没交小结，可在「写每日小结」里按天补交。` }) : null,
      at.notStarted ? h('div', { class: 'note', text: '营期尚未开始，考勤与小结暂不统计；开营后按签到时段自动折算。' }) : null));
    m.box.querySelector('h4').firstChild.textContent = `我在「${c.name || '营期'}」的情况`;
  }).catch((e) => clear(m.body).appendChild(h('div', { class: 'empty', text: '加载失败：' + e.message })));
}

function showCampResources(campId, name) {
  api.get(`/camps/${campId}/resources`).then((d) => {
    const cols = [{ label: '日期', key: 'camp_date' }, { label: '课次', key: 'schedule_topic' }, { label: '资料', key: 'name' },
      { label: '类型', get: (r) => r.resTypeLabel || api.dictLabel('resource_type', r.res_type) },
      { label: '可见', get: (r) => r.visibilityLabel || api.dictLabel('resource_visibility', r.visibility) },
      { label: '链接', get: (r) => (r.url ? h('a', { href: r.url, target: '_blank', text: '打开' }) : r.attach_id ? badge('附件 #' + r.attach_id) : '-') }];
    modal({ title: `${name} 资料（${(d.list || []).length} 份）`, wide: true, body: (d.list || []).length ? table(cols, d.list) : h('div', { class: 'muted', text: '本营还没有归档资料' }) });
  });
}

function checkinForm(campId) {
  api.get(`/camps/${campId}/attendance`).then((a) => {
    formModal({
      title: '集训打卡',
      fields: [
        { name: 'slot', label: '时段', type: 'select', options: (a.slots || ['morning']).map((s) => ({ value: s, label: api.dictLabel('camp_checkin_slot', s) })) },
        { name: 'date', label: '日期', type: 'date', value: today() },
        { name: 'code', label: '签到码（带队老师下发）', required: true, full: true, hint: '限时有效，过期需重新下发' },
      ],
      onSubmit: async (v) => { const d = await api.post(`/camps/${campId}/attendance/checkin`, v); toast(d.msg || '打卡成功', 'ok'); },
    });
  });
}

function dailyForm(campId, maxDay) {
  formModal({
    title: '提交每日小结', wide: true,
    fields: [
      { name: 'day_no', label: '第几天', type: 'number', required: true, value: Math.max(1, Number(maxDay) || 1) },
      { name: 'hours', label: '今日训练时长（小时）', type: 'number', value: 6 },
      { name: 'content', label: '今天练了什么', type: 'textarea', full: true, required: true },
      { name: 'mistakes', label: '踩的坑（每行一条）', type: 'textarea', full: true },
      { name: 'improvements', label: '明天怎么改（每行一条）', type: 'textarea', full: true },
    ],
    parse: (v) => v,
    onSubmit: async (v) => {
      const toArr = (s) => String(s || '').split(/\n+/).map((x) => x.trim()).filter(Boolean);
      v.mistakes = toArr(v.mistakes); v.improvements = toArr(v.improvements);
      const d = await api.post(`/camps/${campId}/dailies`, v);
      toast(d.updated ? '已更新当天小结' : '已提交', 'ok');
    },
  });
}

function fbForm(campId) {
  api.get(`/camps/${campId}/schedule`).then((sch) => {
    const rows = Array.isArray(sch) ? sch : (sch.list || []);
    formModal({
      title: '课程反馈', wide: true,
      fields: [
        { name: 'schedule_id', label: '评价哪节课', type: 'select', options: rows.map((s) => ({ value: s.id, label: `${s.camp_date} ${s.topic}` })), required: true, full: true },
        { name: 'rating', label: '总体评分（1~5）', type: 'number', required: true, value: 4 },
        { name: 'difficulty', label: '难度感受', type: 'select', options: DIFF, value: 'fit' },
        { name: 'pace', label: '节奏感受', type: 'select', options: PACE, value: 'fit' },
        { name: 'anonymous', label: '匿名提交', type: 'checkbox', value: true },
        { name: 'content', label: '具体建议', type: 'textarea', full: true },
      ],
      onSubmit: async (v) => { await api.post(`/camps/${campId}/feedback`, v); toast('已反馈，谢谢！', 'ok'); },
    });
  });
}

export default { campgov, mycamp };
