/**
 * W11：讨论区共识落地页（错题本 / 收藏题单 / 难度校准 / 模拟赛套题 / 纠错工单）
 * 数据契约与后端 modules/wrongbook.js、mockpaper.js、feedback.js、question.js 一致。
 */
import * as api from '../api.js';
import { h, clear, card, table, badge, statusBadge, kv, modal, formModal, confirmBox, toast, listView, barList, statCards, flowBar } from '../ui.js';

/* ------------------------------------------------------------ 公共小工具 */

// 个人视角：会员看自己；管理员/会长/教练（scope=all）可切换看任意会员
async function memberCtx(query) {
  let me = api.store.me;
  if (!me || !me.role) me = (await api.loadMe().catch(() => ({}))) || {};
  const canSeeOthers = api.can('trn:do');
  const list = canSeeOthers ? ((await api.get('/members', { size: 200 }).catch(() => ({ list: [] }))).list || []) : [];
  const self = me.memberId || (list.length ? list[0].id : 0);
  const id = query.memberId ? Number(query.memberId) : Number(self || 0);
  return { memberId: id, pick: canSeeOthers && list.length > 1, list, self: me.memberId || 0 };
}

function memberPicker(ctx, onPick) {
  if (!ctx.pick) return null;
  const sel = h('select', {});
  const list = ctx.list.length ? ctx.list : [{ id: ctx.memberId, name: '会员 #' + ctx.memberId }];
  list.forEach((m) => sel.appendChild(h('option', { value: m.id, text: m.name + (m.student_no ? '（' + m.student_no + '）' : ''), selected: Number(m.id) === Number(ctx.memberId) })));
  sel.onchange = () => onPick(Number(sel.value));
  return h('label', { class: 'field' }, h('span', { text: '看谁的' }), sel);
}

const d10 = (s) => String(s || '').slice(0, 10) || '-';
const d16 = (s) => String(s || '').slice(0, 16).replace('T', ' ') || '-';
const cut = (s, n) => { const t = String(s == null ? '' : s); return t.length > n ? t.slice(0, n) + '…' : t; };
const pctv = (v) => (v === null || v === undefined ? '-' : v + '%');
const loading = (t) => h('div', { class: 'note', text: t || '加载中…' });

/* ============================================================== 1 错题本 */

export const wrongbook = async (query) => {
  const ctx = await memberCtx(query);
  const root = h('div', {});
  if (!ctx.memberId) return card('个人错题本', h('div', { class: 'empty', text: '系统里还没有会员档案，先去「会员档案」建会员。' }));
  await paint();
  return root;

  async function paint() {
    clear(root).appendChild(loading('正在读取错题数据…'));
    const st = await api.get('/wrong-book/stats', { memberId: ctx.memberId });
    clear(root);
    root.appendChild(overview(st));
    root.appendChild(await listBlock(ctx));
  }

  function overview(st) {
    const kpi = statCards([
      { k: '错题总数', v: st.total, t: '收录自任务与比赛未通过记录' },
      { k: '待掌握', v: st.pending, t: '重做通过一次即可销账', tone: st.pending ? 'warn' : 'ok' },
      { k: '已掌握', v: st.mastered, t: '掌握率 ' + pctv(st.masteryRate), tone: 'ok' },
      { k: '累计错误次数', v: st.totalWrongTimes, t: '同题重复失手也计数' },
    ]);
    const know = (st.byKnowledge || []).slice(0, 8).map((x) => ({ label: x.knowledge + '（' + x.count + ' 题）', value: x.wrongTimes, tone: 'danger' }));
    const reason = (st.byReason || []).slice(0, 8).map((x) => ({ label: x.label, value: x.count, tone: 'warn' }));
    const two = h('div', { class: 'grid g2' });
    two.appendChild(h('div', {}, h('div', { class: 'sub-t', text: '按知识点（错误次数）' }), barList(know, { suffix: ' 次' })));
    two.appendChild(h('div', {}, h('div', { class: 'sub-t', text: '按错因（题目数）' }), barList(reason, { suffix: ' 题' })));
    const acts = h('div', { class: 'bar' });
    const mp1 = memberPicker(ctx, (id) => { ctx.memberId = id; paint(); });
  if (mp1) acts.appendChild(mp1);
    if (api.can('trn:do')) acts.appendChild(h('button', { class: 'btn btn-sm', text: '按比赛结果补录错题', onclick: () => collect(ctx, paint) }));
    if (api.can('trn:do')) acts.appendChild(h('button', { class: 'btn btn-sm primary', text: '未掌握题生成重练任务', onclick: () => retryTask(ctx, paint) }));
    if (api.can('qb:export')) acts.appendChild(h('button', { class: 'btn btn-sm ghost', text: '导出 CSV', onclick: () => api.download('/wrong-book/export', { memberId: ctx.memberId }) }));
    const body = h('div', {}, kpi, h('div', { style: 'height:12px' }), two);
    if (st.advice) body.appendChild(h('div', { class: 'note', style: 'margin-top:12px', text: '复盘建议：' + st.advice }));
    return card('错题本概览', body, { sub: '一人一本，自动收录 + 手动加练', actions: acts });
  }
};

async function collect(ctx, paint) {
  formModal({
    title: '按训练/比赛结果补录错题',
    fields: [
      { name: 'dryRun', label: '先试算？', type: 'select', value: '1', options: [{ value: '1', label: '只试算，不写库' }, { value: '0', label: '直接写入错题本' }] },
      { name: 'taskId', label: '限定任务 id（选填）', type: 'number', hint: '留空则扫描全部已下发记录' },
    ],
    submitText: '执行',
    onSubmit: async (v) => {
      const d = await api.post('/wrong-book/collect', { dryRun: v.dryRun === '1', taskId: v.taskId || undefined, memberId: ctx.memberId });
      toast('扫描 ' + (d.scanned || 0) + ' 条记录：新增 ' + (d.created || 0) + ' 条、累加 ' + (d.updated || 0) + ' 条' + (v.dryRun === '1' ? '（试算未落库）' : ''), 'ok');
      if (v.dryRun !== '1') await paint();
    },
  });
}

async function retryTask(ctx, paint) {
  formModal({
    title: '把未掌握错题生成重练任务',
    fields: [
      { name: 'limit', label: '最多取几题', type: 'number', value: 10, hint: '按错误次数倒序，上限 30' },
      { name: 'days', label: '几天内完成', type: 'number', value: 7 },
      { name: 'title', label: '任务标题（选填）', placeholder: '留空自动命名' },
    ],
    submitText: '生成任务',
    onSubmit: async (v) => {
      const d = await api.post('/wrong-book/retry-task', { memberId: ctx.memberId, limit: Number(v.limit), days: Number(v.days), title: v.title || undefined });
      toast('已生成任务 #' + (d.taskId || d.id) + '，含 ' + (d.problemCount || 0) + ' 题，截止 ' + d10(d.deadline), 'ok');
      await paint();
    },
  });
}

async function listBlock(ctx) {
  const reasonOpts = await api.dictOptions('wrong_reason');
  const diffOpts = await api.dictOptions('difficulty');
  return listView({
    title: '错题清单',
    desc: '错因归类后才能对症下药：概念不会就补知识点，边界漏就想特判，实现出错就默写模板。',
    search: true,
    searchPlaceholder: '搜题号 / 题名 / 知识点',
    pageSize: 15,
    params: { memberId: ctx.memberId },
    filters: [
      { key: 'mastered', label: '全部状态', options: [{ value: '0', label: '只看未掌握' }, { value: '1', label: '只看已掌握' }] },
      { key: 'wrongReason', label: '全部错因', options: reasonOpts },
      { key: 'difficulty', label: '全部难度', options: diffOpts },
      { key: 'source', label: '全部来源', options: [{ value: 'auto', label: '比赛/任务自动收录' }, { value: 'manual', label: '手动收录' }] },
      { key: 'sort', label: '按最近错误', options: [{ value: 'count', label: '按错误次数' }, { value: 'mastered', label: '掌握状态优先' }] },
    ],
    fetch: (q) => api.get('/wrong-book', q),
    columns: [
      { label: '题号', key: 'code', width: '86px' },
      { label: '题目', get: (r) => h('div', {}, h('b', { text: r.title }), h('div', { class: 'muted', text: (r.knowledge_path || r.knowledge_name || '未标知识点') + ' · ' + (r.origin || '-') })) },
      { label: '难度', width: '104px', get: (r) => badge(r.difficultyLabel, 'info') },
      { label: '错因 / 备注', get: (r) => h('div', {}, r.reasonLabel ? badge(r.reasonLabel, 'warn') : h('span', { class: 'muted', text: '未归因' }), h('div', { class: 'muted', text: cut(r.note, 26) })) },
      { label: '错次', width: '58px', align: 'right', key: 'wrong_count' },
      { label: '重做', width: '58px', align: 'right', get: (r) => String(r.retry_count || 0) },
      { label: '状态', width: '84px', get: (r) => (r.is_mastered ? badge('已掌握', 'ok') : badge('待掌握', 'warn')) },
      { label: '来源', width: '104px', get: (r) => h('span', { class: 'muted', text: r.sourceLabel || '-' }) },
      { label: '最近错误', width: '104px', get: (r) => d10(r.last_wrong_at) },
    ],
    rowActions: [
      { label: '标注错因', run: (r, load) => noteForm(r, ctx, load) },
      { label: '重做通过', show: (r) => !r.is_mastered, run: (r, load) => retryOne(r, true, load) },
      { label: '又错了', show: (r) => !!r.is_mastered, run: (r, load) => retryOne(r, false, load) },
      { label: '去 OJ', show: (r) => !!r.judge_link, run: (r) => window.open(r.judge_link, '_blank') },
      { label: '移出错本', tone: 'ghost', confirm: (r) => '把「' + r.title + '」从错题本移除？', run: (r, load) => delWrong(r, load) },
    ],
    create: {
      perm: 'qb:read', text: '+ 手动收录一题', title: '收一道题进错题本',
      fields: async () => [
        { name: 'problem_id', label: '题目 id', type: 'number', required: true, hint: '题库列表行首 # 后即 id' },
        { name: 'wrong_reason', label: '错因', type: 'select', value: 'concept', options: reasonOpts },
        { name: 'note', label: '备注（怎么错的）', type: 'textarea', rows: 2 },
      ],
      body: (v) => api.post('/wrong-book', { problem_id: Number(v.problem_id), wrong_reason: v.wrong_reason, note: v.note, memberId: ctx.memberId }),
    },
  });
}

async function noteForm(r, ctx, load) {
  formModal({
    title: '标注错题 ' + r.code,
    fields: [
      { name: 'wrong_reason', label: '错因归类', type: 'select', value: r.wrong_reason || 'concept', options: api.dictOptions('wrong_reason') },
      { name: 'is_mastered', label: '掌握状态', type: 'select', value: String(r.is_mastered || 0), options: [{ value: '0', label: '待掌握' }, { value: '1', label: '已掌握' }] },
      { name: 'note', label: '详细备注', type: 'textarea', rows: 3, value: r.note || '', placeholder: '写下卡在哪一步，下次直接翻这条' },
    ],
    onSubmit: async (v) => {
      await api.patch('/wrong-book/' + r.id, { wrong_reason: v.wrong_reason, is_mastered: Number(v.is_mastered), note: v.note, memberId: ctx.memberId });
      toast('已保存归因', 'ok');
      load();
    },
  });
}

async function retryOne(r, accepted, load) {
  const d = await api.post('/wrong-book/' + r.id + '/retry', { accepted });
  toast(accepted ? '已记为重做通过' + (d.is_mastered ? '，该题标记已掌握' : '') : '已改回待掌握，继续练', 'ok');
  load();
}

async function delWrong(r, load) {
  await api.del('/wrong-book/' + r.id);
  toast('已移出错题本', 'ok');
  load();
}

/* ========================================================= 2 收藏与个人题单 */

export const favorites = async (query) => {
  const ctx = await memberCtx(query);
  const root = h('div', {});
  if (!ctx.memberId) return card('我的收藏与题单', h('div', { class: 'empty', text: '还没有会员档案，先去建会员。' }));
  await paint();
  return root;

  async function paint() {
    clear(root).appendChild(loading('正在读取收藏数据…'));
    const d = await api.get('/favorites', { memberId: ctx.memberId, size: 200 });
    clear(root);
    root.appendChild(topCard(d, ctx, paint));
    root.appendChild(tableBlock(d, ctx, paint));
  }
};

function topCard(d, ctx, repaint) {
  if (ctx.group === undefined) ctx.group = '';
  const chips = h('div', { class: 'bar' });
  chips.appendChild(h('button', { class: 'btn btn-sm' + (!ctx.group ? ' primary' : ''), text: '全部（' + d.total + '）', onclick: () => { ctx.group = ''; repaint(); } }));
  (d.groups || []).forEach((g) => chips.appendChild(h('button', { class: 'btn btn-sm' + (ctx.group === g.name ? ' primary' : ''), text: g.name + '（' + g.count + '）', onclick: () => { ctx.group = g.name; repaint(); } })));
  const acts = h('div', { class: 'bar' });
  const mp2 = memberPicker(ctx, (id) => { ctx.memberId = id; repaint(); });
  if (mp2) acts.appendChild(mp2);
  acts.appendChild(chips);
  return card('我的收藏 / 题单', h('div', {},
    chips,
    h('div', { class: 'note', style: 'margin-top:10px', text: '题单就是带了分组的收藏：在题库详情页点星标加入，按「经典题 / 待复盘 / 模板题 / 考前冲刺」自己归堆，赛前一键转成自己的训练任务。' })),
  { sub: '共 ' + d.total + ' 题 · ' + (d.groups || []).length + ' 个题单', actions: api.can('trn:do') ? [h('button', { class: 'btn btn-sm primary', text: '当前题单转训练任务', onclick: () => toTask(ctx, d, repaint) })] : null });
}

function tableBlock(d, ctx, repaint) {
  const rows = ctx.group ? (d.list || []).filter((x) => x.group_name === ctx.group) : (d.list || []);
  return card(ctx.group ? '题单：' + ctx.group : '全部收藏', table([
    { label: '题号', key: 'code', width: '86px' },
    { label: '题目', get: (r) => h('div', {}, h('b', { text: r.title }), h('div', { class: 'muted', text: (r.knowledge_name || '未标知识点') + ' · ' + (r.origin || '-') })) },
    { label: '难度', width: '104px', get: (r) => badge(r.difficultyLabel, 'info') },
    { label: '所在题单', width: '150px', get: (r) => groupCell(r, ctx, repaint) },
    { label: '备注', get: (r) => h('span', { class: 'muted', text: cut(r.note, 22) }) },
    { label: '收藏时间', width: '136px', get: (r) => d16(r.created_at) },
    { label: '操作', width: '188px', get: (r) => favOps(r, ctx, repaint) },
  ], rows, { empty: '这个题单还是空的：去「题库与审核」详情页点 ☆ 收藏。' }));
}

function groupCell(r, ctx, repaint) {
  const sel = h('select', {});
  const names = [];
  (api.store.dicts.favorite_group || []).forEach((g) => names.push(g.code));
  if (names.indexOf(r.group_name) < 0) names.push(r.group_name || '默认收藏');
  names.forEach((g) => sel.appendChild(h('option', { value: g, text: g, selected: g === r.group_name })));
  sel.onchange = async () => {
    await api.patch('/favorites/' + r.id, { group_name: sel.value, memberId: ctx.memberId });
    toast('已归入「' + sel.value + '」', 'ok');
    await repaint();
  };
  return sel;
}

function favOps(r, ctx, repaint) {
  const b = h('div', { class: 'bar' });
  if (r.judge_link) b.appendChild(h('a', { class: 'btn btn-sm', href: r.judge_link, target: '_blank', text: 'OJ' }));
  b.appendChild(h('button', { class: 'btn btn-sm', text: '收进错题本', onclick: async () => {
    await api.post('/wrong-book', { problem_id: r.problem_id, memberId: ctx.memberId, note: '收藏待练' });
    toast('已加入错题本', 'ok');
  } }));
  b.appendChild(h('button', { class: 'btn btn-sm ghost', text: '取消收藏', onclick: () => confirmBox('取消收藏「' + r.title + '」？', async () => {
    await api.del('/favorites/' + r.id);
    toast('已取消收藏', 'ok');
    await repaint();
  }, 'danger') }));
  return b;
}

function toTask(ctx, d, repaint) {
  formModal({
    title: '收藏题单转成训练任务',
    fields: [
      { name: 'group', label: '哪个题单', type: 'select', value: ctx.group || '考前冲刺', options: (d.groups || []).map((g) => ({ value: g.name, label: g.name + '（' + g.count + ' 题）' })) },
      { name: 'days', label: '几天内完成', type: 'number', value: 7 },
      { name: 'title', label: '任务标题（选填）' },
    ],
    submitText: '生成任务',
    onSubmit: async (v) => {
      const out = await api.post('/favorites/to-task', { memberId: ctx.memberId, group: v.group, days: Number(v.days), title: v.title || undefined });
      toast('已生成任务 #' + (out.taskId || out.id) + '：' + (out.problemCount || 0) + ' 题，截止 ' + d10(out.deadline), 'ok');
      await repaint();
    },
  });
}

/* ============================================================ 3 难度校准台 */

export const calibrate = async (query) => {
  const root = h('div', {});
  const minBox = h('input', { type: 'number', value: Math.max(Number(query.minSamples || 5), 1), style: 'width:84px' });
  const [cov, list] = await Promise.all([api.get('/problems/stats/coverage'), api.get('/calibrate/pending', { minSamples: Number(minBox.value) })]);

  const kpi = statCards([
    { k: '题库题目数', v: cov.totalProblems, t: '未删除的题目' },
    { k: '知识点覆盖率', v: pctv(cov.coverage), t: '挂上知识点的题目占比', tone: cov.coverage >= 90 ? 'ok' : 'warn' },
    { k: '待复核建议', v: list.length, t: '样本 ≥ ' + minBox.value + ' 次作答', tone: list.length ? 'warn' : 'ok' },
    { k: '薄弱知识点', v: (cov.weakPoints || []).length, t: '错误率明显偏高的节点', tone: 'danger' },
  ]);
  const weak = (cov.weakPoints || []).slice(0, 10).map((x) => ({ label: x.name + '（' + x.problemCount + ' 题）', value: x.avgWrongRate, tone: 'danger' }));
  const acts = h('div', { class: 'bar' });
  acts.appendChild(h('label', { class: 'field' }, h('span', { text: '样本数门槛' }), minBox));
  acts.appendChild(h('button', { class: 'btn btn-sm', text: '按门槛重查', onclick: () => reload() }));
  if (api.can('qb:review')) acts.appendChild(h('button', { class: 'btn btn-sm primary', text: '重新生成建议', onclick: () => suggest(minBox, reload) }));
  acts.appendChild(h('button', { class: 'btn btn-sm ghost', text: '校准口径', onclick: () => ruleModal() }));

  async function reload() {
    const q = { minSamples: Number(minBox.value) || 5 };
    const fresh = await api.get('/calibrate/pending', q);
    clear(blk);
    blk.appendChild(listCard(fresh, reload));
    clear(top);
    top.appendChild(card('校准概览', h('div', {}, statCards([
      { k: '题库题目数', v: cov.totalProblems, t: '未删除的题目' },
      { k: '知识点覆盖率', v: pctv(cov.coverage), t: '挂上知识点的题目占比', tone: cov.coverage >= 90 ? 'ok' : 'warn' },
      { k: '待复核建议', v: fresh.length, t: '样本 ≥ ' + q.minSamples + ' 次作答', tone: fresh.length ? 'warn' : 'ok' },
      { k: '薄弱知识点', v: (cov.weakPoints || []).length, t: '错误率明显偏高的节点', tone: 'danger' },
    ]), h('div', { style: 'height:12px' }), h('div', { class: 'sub-t', text: '错误率最高的知识点' }), barList(weak, { suffix: '% 错误率' })), { actions: acts }));
  }

  const top = h('div', {});
  const blk = h('div', {});
  top.appendChild(card('校准概览', h('div', {}, kpi, h('div', { style: 'height:12px' }), h('div', { class: 'sub-t', text: '错误率最高的知识点' }), barList(weak, { suffix: '% 错误率' })), { sub: '难度不靠拍脑袋，看真实通过率', actions: acts }));
  blk.appendChild(listCard(list, reload));
  root.appendChild(top);
  root.appendChild(blk);
  return root;
};

function listCard(list, reload) {
  return listView({
    title: '待复核的难度建议（' + list.length + '）',
    desc: '通过率明显低于当前档 → 建议升难；明显高于当前档 → 建议降难。人工点「采纳」才会真的改题，改前自动存版本快照。',
    fetch: async () => list,
    columns: [
      { label: '题号', key: 'code', width: '86px' },
      { label: '题目', get: (r) => h('b', { text: r.title }) },
      { label: '现标注', width: '112px', get: (r) => badge(r.currentLabel, 'muted') },
      { label: '建议', width: '112px', get: (r) => badge(r.suggestLabel, r.suggest_difficulty > r.difficulty ? 'danger' : 'ok') },
      { label: '错误率', width: '84px', align: 'right', get: (r) => pctv(r.wrong_rate) },
      { label: '样本数', width: '78px', align: 'right', get: (r) => String(r.usage_count || 0) },
      { label: '依据', get: (r) => h('span', { class: 'muted', text: cut(r.calibrate_note, 30) }) },
      { label: '操作', width: '184px', get: (r) => (api.can('qb:review') ? reviewOps(r, reload) : h('span', { class: 'muted', text: '需 qb:review 权限' })) },
    ],
  });
}

function reviewOps(r, reload) {
  const b = h('div', { class: 'bar' });
  b.appendChild(h('button', { class: 'btn btn-sm primary', text: '采纳建议', onclick: () => confirmBox('把「' + r.title + '」难度改为 ' + r.suggestLabel + '？改前会存一版快照。', async () => {
    const d = await api.post('/problems/' + r.id + '/difficulty-review', { accept: true });
    toast('已改为 ' + (d.difficultyLabel || d.difficulty) + '，校准状态：' + (d.calibrateStatusLabel || d.calibrateStatus), 'ok');
    await reload();
  }) }));
  b.appendChild(h('button', { class: 'btn btn-sm ghost', text: '维持原样', onclick: () => confirmBox('确认「' + r.title + '」维持 ' + r.currentLabel + '？该题之后不再重复提示。', async () => {
    await api.post('/problems/' + r.id + '/difficulty-review', { accept: false, note: '人工复核维持原难度' });
    toast('已标记维持', 'ok');
    await reload();
  }) }));
  return b;
}

function suggest(minBox, reload) {
  confirmBox('按当前错误率重新扫描全库并生成建议？（不会直接改题，只产出待复核清单）', async () => {
    const d = await api.post('/calibrate/suggest', { minSamples: Number(minBox.value) || 5 });
    toast('扫描 ' + d.scanned + ' 题，产出 ' + (d.suggestions || []).length + ' 条建议；规则：' + cut(d.rule, 40), 'ok');
    await reload();
  });
}

function ruleModal() {
  modal({
    title: '难度校准口径',
    body: h('div', {},
      h('div', { class: 'note', text: '样本门槛：作答次数（usage_count）不足门槛的题不出建议，避免小样本误伤。' }),
      h('div', { class: 'sub-t', text: '错误率 → 建议难度档' }),
      table([{ label: '错误率区间', key: 'r' }, { label: '建议', key: 'd' }], [
        { r: '< 20%', d: '升一档（更难）' },
        { r: '20% ~ 45%', d: '维持提高 / 区域赛中等' },
        { r: '45% ~ 70%', d: '降一档（更易）' },
        { r: '> 70%', d: '降到入门 / 签到档' },
      ]),
      h('div', { class: 'note', style: 'margin-top:10px', text: '改题必须人工点「采纳」；每次采纳前自动写入版本快照，可在题目详情回滚。' })),
  });
}

/* ========================================================= 4 套题与模拟赛 */

export const mockpapers = async (query) => {
  const paperStatus = await api.dictOptions('paper_status');
  const paperType = await api.dictOptions('paper_type');
  return listView({
  title: '套题与模拟赛',
  desc: '选题成卷 → 发布下发 → 赛中封榜 → 揭榜复盘。封榜后除管理员外只看得到自己，避免最后半小时互相抄答案。',
  search: true,
  searchPlaceholder: '搜卷名',
  pageSize: 15,
  params: {},
  filters: [
    { key: 'status', label: '全部状态', options: paperStatus },
    { key: 'paperType', label: '全部类型', options: paperType },
  ],
  fetch: (q) => api.get('/mock-papers', q),
  columns: [
    { label: '卷号', key: 'code', width: '86px' },
    { label: '名称', get: (r) => h('div', {}, h('b', { text: r.name }), h('div', { class: 'muted', text: cut(r.issue_note, 30) })) },
    { label: '类型', width: '124px', get: (r) => badge(r.paperTypeLabel, 'info') },
    { label: '题数/总分', width: '104px', get: (r) => r.problem_count + ' 题 / ' + r.total_score + ' 分' },
    { label: '时长', width: '68px', align: 'right', get: (r) => r.duration_min + '′' },
    { label: '封榜', width: '78px', get: (r) => (r.freeze_after_min ? r.freeze_after_min + '′ 后' : '不封榜') },
    { label: '窗口', width: '186px', get: (r) => d10(r.start_at) + ' → ' + d10(r.end_at) },
    { label: '状态', width: '92px', get: (r) => statusBadge(r.status, r.statusLabel) },
    { label: '完成度', width: '150px', get: (r) => (r.participants ? r.finished + '/' + r.participants + ' 已交（' + r.progress + '%）' : h('span', { class: 'muted', text: '未下发' })) },
  ],
  rowActions: [
    { label: '组卷 / 复盘', run: (r) => paperModal(r.id) },
    { label: '发布', perm: 'qb:create', show: (r) => r.status === 'draft', run: (r, load) => publishPaper(r, load) },
    { label: '封榜', perm: 'qb:create', show: (r) => r.status === 'published' || r.status === 'running', run: (r, load) => setStatus(r, 'frozen', load, '已封榜') },
    { label: '揭榜', perm: 'qb:create', show: (r) => r.status === 'frozen', run: (r, load) => setStatus(r, 'running', load, '已揭榜，榜单公开') },
    { label: '结束', perm: 'qb:create', tone: 'ghost', show: (r) => r.status === 'running' || r.status === 'frozen', run: (r, load) => setStatus(r, 'finished', load, '已结束') },
    { label: '删除', perm: 'qb:create', tone: 'ghost', show: (r) => r.status === 'draft', confirm: (r) => '删除套题「' + r.name + '」？', run: (r, load) => delPaper(r, load) },
  ],
  create: {
    perm: 'qb:create', text: '+ 新建套题', title: '新建套题',
    fields: async () => [
      { name: 'name', label: '卷名', required: true, placeholder: '如 2026 春季选拔模拟赛' },
      { name: 'paper_type', label: '类型', type: 'select', value: 'weekly', options: paperType },
      { name: 'pick_mode', label: '选题方式', type: 'select', value: 'auto', options: await api.dictOptions('pick_mode') },
      { name: 'durationMin', label: '时长（分钟）', type: 'number', value: 150 },
      { name: 'freezeAfterMin', label: '开榜后第几分钟封榜（0=不封）', type: 'number', value: 120 },
      { name: 'startAt', label: '开始时间', placeholder: 'YYYY-MM-DD HH:mm' },
      { name: 'endAt', label: '截止时间', placeholder: 'YYYY-MM-DD HH:mm' },
      { name: 'issueNote', label: '说明（赛制、罚时规则）', type: 'textarea', rows: 2 },
    ],
    body: (v) => api.post('/mock-papers', v),
  },
  onRow: (r) => paperModal(r.id),
  });
};

async function publishPaper(r, load) {
  formModal({
    title: '发布模拟赛：' + r.name,
    fields: [
      { name: 'scopeDeptId', label: '限定部门 id（选填）', type: 'number', hint: '留空 = 全体在册会员' },
    ],
    submitText: '确认发布',
    onSubmit: async (v) => {
      const d = await api.post('/mock-papers/' + r.id + '/publish', { scopeDeptId: v.scopeDeptId || undefined });
      toast('已发布：任务 #' + d.taskId + '，' + d.problemCount + ' 题，下发 ' + d.members + ' 人，截止 ' + d10(d.deadline), 'ok');
      load();
    },
  });
}

async function setStatus(r, status, load, msg) {
  await api.post('/mock-papers/' + r.id + '/status', { status });
  toast(msg, 'ok');
  load();
}

async function delPaper(r, load) {
  await api.del('/mock-papers/' + r.id);
  toast('已删除', 'ok');
  load();
}

async function paperModal(id) {
  const m = modal({ title: '套题', body: loading('读取卷面与榜单…'), wide: true });
  let p;
  try {
    p = await api.get('/mock-papers/' + id);
  } catch (e) {
    clear(m.body).appendChild(h('div', { class: 'empty', text: e.message }));
    return;
  }
  await paintPaper(m, p);
}

async function paintPaper(m, p) {
  const [board, stats] = await Promise.all([
    api.get('/mock-papers/' + p.id + '/leaderboard').catch(() => ({ rows: [] })),
    api.get('/mock-papers/' + p.id + '/stats').catch(() => ({ problems: [] })),
  ]);
  clear(m.body);
  m.box.querySelector('h4').firstChild.textContent = '组卷与复盘 · ' + p.code + ' ' + p.name;

  const nodes = [{ node: 'draft', label: '草稿' }, { node: 'published', label: '已发布' }, { node: 'running', label: '进行中' }, { node: 'frozen', label: '已封榜' }, { node: 'finished', label: '已结束' }, { node: 'archived', label: '已归档' }];
  m.body.appendChild(flowBar(nodes, p.status));

  m.body.appendChild(kv([
    ['类型 / 选题', p.paperTypeLabel + ' · ' + p.pickModeLabel],
    ['总分 / 题数', p.total_score + ' 分 · ' + p.problem_count + ' 题'],
    ['时长 / 封榜', p.duration_min + ' 分钟 · ' + (p.freeze_after_min ? '开榜后 ' + p.freeze_after_min + ' 分钟封榜' : '不封榜')],
    ['窗口', d16(p.start_at) + ' → ' + d16(p.end_at)],
    ['下发', p.task ? '任务 ' + p.task.code + '（' + d10(p.task.deadline) + ' 截止）' : '尚未发布'],
    ['参与 / 已交', (p.participants || 0) + ' 人 / ' + (p.finished || 0) + ' 人（' + p.progress + '%）'],
  ]));

  const ops = h('div', { class: 'bar', style: 'margin:12px 0' });
  if (api.can('qb:create')) {
    ops.appendChild(h('button', { class: 'btn btn-sm primary', text: '自动抽题', onclick: () => pickForm(p, m) }));
    ops.appendChild(h('button', { class: 'btn btn-sm', text: '手动加一题', onclick: () => addItemForm(p, m) }));
    if (p.status === 'draft') ops.appendChild(h('button', { class: 'btn btn-sm', text: '发布', onclick: () => publishPaper(p, () => paintPaper(m, p)) }));
    if (p.status === 'published' || p.status === 'running') ops.appendChild(h('button', { class: 'btn btn-sm', text: '封榜', onclick: () => setStatus(p, 'frozen', () => paintPaper(m, p), '已封榜') }));
    if (p.status === 'frozen') ops.appendChild(h('button', { class: 'btn btn-sm', text: '揭榜', onclick: () => setStatus(p, 'running', () => paintPaper(m, p), '已揭榜') }));
    if (p.status === 'running' || p.status === 'frozen') ops.appendChild(h('button', { class: 'btn btn-sm ghost', text: '结束', onclick: () => setStatus(p, 'finished', () => paintPaper(m, p), '已结束') }));
  }
  if (api.can('qb:export')) ops.appendChild(h('button', { class: 'btn btn-sm ghost', text: '导出成绩 CSV', onclick: () => api.download('/mock-papers/' + p.id + '/export', {}) }));
  m.body.appendChild(ops);

  m.body.appendChild(h('div', { class: 'sub-t', text: '卷面题目（' + (p.items || []).length + '）' }));
  m.body.appendChild(table([
    { label: '#', width: '44px', key: 'sort' },
    { label: '题号', key: 'code', width: '86px' },
    { label: '题目', get: (r) => h('div', {}, h('b', { text: r.title }), h('div', { class: 'muted', text: r.knowledge_name || '未标知识点' })) },
    { label: '难度', width: '70px', get: (r) => badge(r.difficulty, 'info') },
    { label: '分值', width: '84px', align: 'right', key: 'score' },
    { label: '必答', width: '70px', get: (r) => (r.required ? badge('必答', 'ok') : badge('可选', 'muted')) },
    { label: '操作', width: '150px', get: (r) => (api.can('qb:create') ? itemOps(r, p, m) : null) },
  ], p.items || [], { empty: '卷子还空着，点上方「自动抽题」或「手动加一题」。' }));

  m.body.appendChild(h('div', { class: 'sub-t', text: '实时榜单（' + (board.rows || []).length + ' 人）' }));
  m.body.appendChild(table([
    { label: '名次', width: '64px', get: (r) => h('b', { text: String(r.rank) }) },
    { label: '队员', get: (r) => r.name || '—' },
    { label: '部门', get: (r) => r.dept || '—' },
    { label: '通过', width: '74px', align: 'right', key: 'solved' },
    { label: '提交', width: '74px', align: 'right', key: 'submissions' },
    { label: '罚时', width: '74px', align: 'right', key: 'penalty' },
    { label: '得分', width: '74px', align: 'right', key: 'score' },
    { label: '交卷', width: '130px', get: (r) => d16(r.done_at) },
  ], board.rows || [], { empty: board.note || '还没有提交数据。' }));

  m.body.appendChild(h('div', { class: 'sub-t', text: '赛后复盘 · 每题通过率' }));
  m.body.appendChild(h('div', { class: 'grid g2' },
    barList((stats.problems || []).map((x) => ({ label: x.code + ' ' + cut(x.title, 14), value: x.passRate == null ? 0 : x.passRate, tone: x.passRate < 30 ? 'danger' : 'warn' })), { suffix: '% 通过' }),
    h('div', {}, h('div', { class: 'note', text: stats.note || '' }), h('div', { class: 'note', style: 'margin-top:8px', text: '参与 ' + (stats.paper ? stats.paper.participants : 0) + ' 人；通过率可反哺「难度校准」页，形成标注闭环。' }))));
}

function itemOps(r, p, m) {
  const b = h('div', { class: 'bar' });
  b.appendChild(h('button', { class: 'btn btn-sm', text: '改分值', onclick: () => formModal({
    title: '调整分值 · ' + r.code,
    fields: [{ name: 'score', label: '分值', type: 'number', value: r.score }, { name: 'required', label: '必答？', type: 'select', value: String(r.required), options: [{ value: '1', label: '必答' }, { value: '0', label: '可选（做不出可跳过）' }] }],
    onSubmit: async (v) => {
      await api.patch('/mock-papers/items/' + r.id, { score: Number(v.score), required: Number(v.required) });
      toast('已更新', 'ok');
      await paintPaper(m, await api.get('/mock-papers/' + p.id));
    },
  }) }));
  b.appendChild(h('button', { class: 'btn btn-sm ghost', text: '移出', onclick: () => confirmBox('把「' + r.title + '」移出这套题？', async () => {
    await api.del('/mock-papers/items/' + r.id);
    toast('已移出', 'ok');
    await paintPaper(m, await api.get('/mock-papers/' + p.id));
  }, 'danger') }));
  return b;
}

function pickForm(p, m) {
  formModal({
    title: '自动抽题 · ' + p.name,
    fields: [
      { name: 'strategy', label: '策略', type: 'select', value: p.pick_mode === 'manual' ? 'auto' : p.pick_mode, options: (api.store.dicts.pick_mode || []).filter((x) => x.code !== 'manual').map((x) => ({ value: x.code, label: x.label })) },
      { name: 'count', label: '抽题数量', type: 'number', value: 5 },
      { name: 'totalScore', label: '卷面总分（平均分配）', type: 'number', value: 500 },
      { name: 'ratio', label: '难度配比（1:2:3:4:5）', value: '2:3:3:1:1', hint: '按题数比例取整，凑不满会放宽条件' },
      { name: 'origin', label: '限定出处（选填）' },
    ],
    submitText: '抽题入卷',
    onSubmit: async (v) => {
      const nums = String(v.ratio || '').split(':').map((x) => Number(x) || 0);
      const sum = nums.reduce((a, b) => a + b, 0) || 1;
      const ratio = {};
      nums.forEach((n, i) => { ratio[i + 1] = Number((n / sum).toFixed(3)); });
      const d = await api.post('/mock-papers/' + p.id + '/pick', { count: Number(v.count), strategy: v.strategy, totalScore: Number(v.totalScore), difficultyRatio: ratio, origin: v.origin || undefined });
      toast('已抽入 ' + d.added + ' 题（' + d.note + '，每题 ' + d.perScore + ' 分）', 'ok');
      await paintPaper(m, await api.get('/mock-papers/' + p.id));
    },
  });
}

function addItemForm(p, m) {
  formModal({
    title: '加一题进「' + p.name + '」',
    fields: [
      { name: 'problem_id', label: '题目 id', type: 'number', required: true },
      { name: 'score', label: '分值', type: 'number', value: 100 },
      { name: 'required', label: '必答？', type: 'select', value: '1', options: [{ value: '1', label: '必答' }, { value: '0', label: '可选' }] },
    ],
    submitText: '加入',
    onSubmit: async (v) => {
      await api.post('/mock-papers/' + p.id + '/items', { problem_id: Number(v.problem_id), score: Number(v.score), required: Number(v.required) });
      toast('已加入卷面', 'ok');
      await paintPaper(m, await api.get('/mock-papers/' + p.id));
    },
  });
}

/* ======================================================== 5 题目纠错工单 */

export const feedback = async (query) => {
  const root = h('div', {});
  await paint();
  return root;

  async function paint() {
    clear(root).appendChild(loading('读取工单看板…'));
    const st = await api.get('/feedback/stats');
    clear(root);
    root.appendChild(dash(st));
    root.appendChild(listBlock());
  }

  function dash(st) {
    const kpi = statCards([
      { k: '工单总数', v: st.total, t: '含已结' },
      { k: '待处理', v: st.pending, t: '没人认领 + 处理中', tone: st.pending ? 'warn' : 'ok' },
      { k: '闭环率', v: pctv(st.closeRate), t: '已修复 + 已答复占比', tone: st.closeRate >= 60 ? 'ok' : 'warn' },
      { k: '被反馈最多', v: (st.hotProblems || []).length ? (st.hotProblems[0].problem || '').split(' ')[0] : '-', t: (st.hotProblems || []).length ? cut(st.hotProblems[0].problem, 16) + ' 未结 ' + st.hotProblems[0].open : '暂无' },
    ]);
    const byType = (st.byType || []).slice(0, 8).map((x) => ({ label: x.label, value: x.count, tone: 'warn' }));
    const two = h('div', { class: 'grid g2' });
    two.appendChild(h('div', {}, h('div', { class: 'sub-t', text: '问题类型分布' }), barList(byType, { suffix: ' 条' })));
    two.appendChild(h('div', {}, h('div', { class: 'sub-t', text: '处理状态分布' }), barList((st.byStatus || []).map((x) => ({ label: x.label, value: x.count, tone: x.status === 'resolved' ? 'ok' : 'danger' })), { suffix: ' 条' })));
    const acts = h('div', { class: 'bar' });
    if (api.can('qb:export')) acts.appendChild(h('button', { class: 'btn btn-sm ghost', text: '导出 CSV', onclick: () => api.download('/feedback/export', {}) }));
    return card('工单看板', h('div', {}, kpi, h('div', { style: 'height:12px' }), two), { sub: '人人可提，专人闭环', actions: acts });
  }

  function listBlock() {
    return listView({
      title: '题目纠错工单',
      desc: '会员发现题面/样例/答案有问题直接提单；教练认领后改题或答复，全程留痕并通知提交人。',
      search: true,
      searchPlaceholder: '搜工单号 / 题目 / 描述',
      pageSize: 15,
      params: {},
      filters: [
        { key: 'status', label: '全部状态', options: api.store.dicts.feedback_status.map((x) => ({ value: x.code, label: x.label })) },
        { key: 'feedbackType', label: '全部类型', options: api.store.dicts.feedback_type.map((x) => ({ value: x.code, label: x.label })) },
        { key: 'sort', label: '最新在前', options: [{ value: 'oldest', label: '最老在前（别压着不处理）' }] },
      ],
      fetch: (q) => api.get('/feedback', { ...q, mine: q.mine }),
      columns: [
        { label: '单号', key: 'feedback_no', width: '96px' },
        { label: '题目', get: (r) => h('div', {}, h('b', { text: r.title }), h('div', { class: 'muted', text: r.code + ' · ' + (r.problem_status || '') })) },
        { label: '类型', width: '174px', get: (r) => badge(r.typeLabel, 'warn') },
        { label: '描述', get: (r) => h('span', { class: 'muted', text: cut(r.description, 34) }) },
        { label: '提交人', width: '92px', get: (r) => (r.mine ? badge(r.reporter + '（我）', 'info') : r.reporter) },
        { label: '状态', width: '116px', get: (r) => statusBadge(r.status, r.statusLabel) },
        { label: '处理人', width: '92px', get: (r) => r.handler || h('span', { class: 'muted', text: '未认领' }) },
        { label: '提交时间', width: '136px', get: (r) => d16(r.created_at) },
      ],
      rowActions: [
        { label: '详情', run: (r) => fbDetail(r.id) },
        { label: '认领', perm: 'qb:review', show: (r) => r.status === 'pending', run: (r, load) => claim(r, load) },
        { label: '处理', perm: 'qb:review', show: (r) => r.status === 'pending' || r.status === 'processing', run: (r, load) => handleForm(r, load) },
        { label: '撤回', perm: 'qb:read', show: (r) => r.mine && r.status === 'pending', confirm: (r) => '撤回工单 ' + r.feedback_no + '？', run: (r, load) => api.del('/feedback/' + r.id).then(() => { toast('已撤回', 'ok'); load(); }) },
      ],
      create: {
        perm: 'qb:read', text: '+ 提交纠错', title: '提交题目纠错',
        fields: async () => [
          { name: 'problem_id', label: '题目 id', type: 'number', required: true, hint: '题库列表行首 # 后即 id' },
          { name: 'feedback_type', label: '问题类型', type: 'select', value: 'statement', options: api.dictOptions('feedback_type') },
          { name: 'description', label: '问题描述（≥5 字）', type: 'textarea', rows: 3, required: true, placeholder: '哪里不对、什么数据能复现' },
          { name: 'evidence', label: '证据 / 反例输入（选填）', type: 'textarea', rows: 2 },
        ],
        body: (v) => api.post('/feedback', { problem_id: Number(v.problem_id), feedback_type: v.feedback_type, description: v.description, evidence: v.evidence }),
      },
      onRow: (r) => fbDetail(r.id),
    });
  }
};

async function claim(r, load) {
  await api.post('/feedback/' + r.id + '/claim', {});
  toast('已认领，状态转为处理中', 'ok');
  load();
}

function handleForm(r, load) {
  formModal({
    title: '处理工单 ' + r.feedback_no,
    wide: true,
    fields: [
      { name: 'status', label: '处理结论', type: 'select', value: 'resolved', options: [{ value: 'resolved', label: '已修复（可同步改题）' }, { value: 'rejected', label: '不成立（答复反馈人）' }] },
      { name: 'opinion', label: '答复意见（必填，会通知提交人）', type: 'textarea', rows: 2, required: true, placeholder: '如：核对标程后确认样例输出应为 7，题面已修' },
      { name: 'fix', label: '同步改题（选「已修复」时填）', type: 'group' },
      { name: 'statement', label: '新题面', type: 'textarea', rows: 3 },
      { name: 'hint', label: '新提示' },
      { name: 'judge_link', label: '新外链地址' },
      { name: 'difficulty', label: '新难度', type: 'select', value: '', options: [{ value: '', label: '不改难度' }].concat(api.store.dicts.difficulty.map((x) => ({ value: x.code, label: x.label }))) },
      { name: 'tags', label: '新标签（逗号分隔）' },
    ],
    submitText: '提交结论',
    onSubmit: async (v) => {
      const pu = {};
      ['statement', 'hint', 'judge_link', 'difficulty', 'tags'].forEach((k) => { if (v[k]) pu[k] = v[k]; });
      const d = await api.post('/feedback/' + r.id + '/handle', { status: v.status, opinion: v.opinion, problemUpdate: Object.keys(pu).length ? pu : undefined });
      toast(d.fixed_at ? '已修复并通知提交人' : '已答复并通知提交人', 'ok');
      load();
    },
  });
}

async function fbDetail(id) {
  const m = modal({ title: '工单详情', body: loading('读取…'), wide: true });
  let d;
  try {
    d = await api.get('/feedback/' + id);
  } catch (e) {
    clear(m.body).appendChild(h('div', { class: 'empty', text: e.message }));
    return;
  }
  clear(m.body);
  m.body.appendChild(kv([
    ['单号 / 状态', d.feedback_no + ' · ' + d.statusLabel],
    ['题目', (d.problem ? d.problem.code + ' ' + d.problem.title : d.code + ' ' + d.title)],
    ['类型', d.typeLabel],
    ['提交人 / 时间', d.reporter + ' · ' + d16(d.created_at)],
    ['处理人', d.handler || '未认领'],
    ['修复时间', d.fixed_at ? d16(d.fixed_at) : '—'],
  ]));
  m.body.appendChild(h('div', { class: 'sub-t', text: '问题描述' }));
  m.body.appendChild(h('div', { class: 'note', text: d.description }));
  if (d.evidence) {
    m.body.appendChild(h('div', { class: 'sub-t', text: '证据 / 反例' }));
    m.body.appendChild(h('pre', { class: 'code', text: d.evidence }));
  }
  if (d.handle_opinion) {
    m.body.appendChild(h('div', { class: 'sub-t', text: '处理答复' }));
    m.body.appendChild(h('div', { class: 'note', text: d.handle_opinion }));
  }
  if ((d.timeline || []).length) {
    m.body.appendChild(h('div', { class: 'sub-t', text: '流转记录' }));
    m.body.appendChild(table([
      { label: '时间', width: '140px', get: (r) => d16(r.created_at) },
      { label: '操作人', width: '110px', get: (r) => r.real_name || r.username || '-' },
      { label: '动作', width: '130px', get: (r) => badge(r.action, 'info') },
      { label: '说明', get: (r) => r.summary || '-' },
    ], d.timeline));
  }
  const acts = h('div', { class: 'bar', style: 'margin-top:12px' });
  if (api.can('qb:review') && (d.status === 'pending' || d.status === 'processing')) {
    acts.appendChild(h('button', { class: 'btn btn-sm primary', text: '处理', onclick: () => handleForm(d, () => m.close()) }));
  }
  m.body.appendChild(acts);
}

export default { wrongbook, favorites, calibrate, mockpapers, feedback };
