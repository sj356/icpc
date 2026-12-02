/**
 * 个性化训练推荐 #/recgov
 * 对应学习通主题讨论 11「11、个性化训练推荐」46 条回复（1 楼老师 + 42 楼分期 + 15 楼命名）收敛出的功能，
 * 后端 src/modules/recgov.js，接口前缀 /api/recgov，迁移 src/migrations/012_rec.sql。
 *
 * 定位（19 楼）：辅助训练模块，优先级低于题库与竞赛管理核心模块；
 * 不建第二套画像数据（14 楼），完全复用训练/题库/竞赛既有数据，重算后回写 pf_capability。
 *
 *   ① 概览与边界：五维画像/薄弱点/题单/测评口径、只读边界、暂缓清单、推荐规则
 *   ② 能力画像：五维雷达 + 知识点明细 + 版本留痕对比（画像=数据看板，不单独采集）
 *   ③ 薄弱点与错题：三类薄弱（完全不会/会但慢/易踩坑）、三级紧急度、教练校准、错题归因
 *   ④ 推荐题单：规则化生成（薄弱点优先 + 难度梯度 ±1 + 去重）、教练审核发布、反馈闭环
 *   ⑤ 学习路径：入门/进阶/冲刺阶段模板 + 目标题量 + 里程碑 + 达成度推进
 *   ⑥ 效果复盘：周期内完成题量、画像前后对比、薄弱点改善/新增
 *   ⑦ 测评与统计：阶段测评分档报告、推荐采纳率、CSV 导出
 *
 * 权限显隐：rec:read 看自己；rec:do 反馈/跳过/加入训练/登记错题；
 * rec:recommend 生成与审核题单、建路径；rec:audit 审核发布；rec:exam 测评；rec:export 导出；rec:write 规则。
 * 暂缓（讨论区明确）：深度学习/协同过滤推荐、全自动路径、AI 一对一答疑、效果预测、习惯分析、社交排名、跨届预测。
 */
import * as api from '../api.js';
import { h, clear, card, table, badge, statusBadge, kv, modal, formModal, confirmBox, toast, statCards, barList, radarChart, lineChart } from '../ui.js';

const can = api.can;
const num = (v) => (v === null || v === undefined || v === '' ? 0 : Number(v));
const btn = (text, cls, fn, cond) => (cond === false ? null : h('button', { class: 'btn btn-sm ' + (cls || ''), text, onclick: fn }));
const fmtDate = (s) => (s ? String(s).slice(0, 10) : '-');
const DIM_LABEL = { knowledge: '知识掌握', speed: '解题速度', stability: '稳定性', contest: '竞赛能力', coverage: '知识点覆盖' };
const dimName = (k) => DIM_LABEL[k] || k;
const DIFF_LABEL = { 1: '入门', 2: '校赛签到', 3: '区域赛中等', 4: '区域赛困难', 5: 'WorldFinal' };
const diffName = (v) => DIFF_LABEL[v] || v;
const gradeOf = (a) => (num(a) >= 80 ? ['优秀', ''] : num(a) >= 60 ? ['达标', 'warn'] : ['待补', 'danger']);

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

async function memberOptions() {
  const d = await api.get('/members', { size: 300, member_status: 'active' });
  return (d.list || []).map((m) => ({ value: String(m.id), label: `${m.name}（${m.student_no || m.code || m.id}）` }));
}

/* ------------------------------------------------------------------ ① 概览与边界 */

async function renderOverview() {
  const [ov, df, bd, rules] = await Promise.all([
    api.get('/recgov/overview'), api.get('/recgov/defer'), api.get('/recgov/boundary'), api.get('/recgov/rules'),
  ]);
  const rc = (code) => (rules.list || []).find((x) => x.code === code) || (rules.defaults || []).find((x) => x.code === code) || {};
  return h('div', {},
    statCards([
      { k: '能力画像', v: ov.profiles || 0, t: `覆盖队员 ${ov.membersProfiled || 0} 人` },
      { k: '待补薄弱点', v: ov.openWeaks || 0, t: `紧急 ${ov.urgentWeaks || 0} 个`, tone: (ov.urgentWeaks || 0) > 0 ? 'danger' : '' },
      { k: '推荐题单', v: ov.batches || 0, t: `待审核 ${ov.pendingBatches || 0}` },
      { k: '推荐明细', v: ov.items || 0, t: `已采纳 ${ov.adoptedItems || 0}` },
      { k: '学习路径', v: ov.paths || 0, t: '进行中' },
      { k: '阶段测评', v: ov.exams || 0, t: `复盘 ${ov.reviews || 0} 份` },
    ]),
    h('div', { class: 'grid' },
      card('使用边界（14/19 楼）', [
        h('div', { class: 'note', text: bd.note || bd.principle || '' }),
        table([
          { label: '领域', get: (r) => r.domain },
          { label: '来源表', nowrap: false, get: (r) => (r.tables || []).join('、') },
          { label: '引用方式', nowrap: false, get: (r) => r.usage },
        ], bd.readOnly || [], { empty: '无' }),
        h('div', { class: 'note', text: '本模块只读引用训练/题库/竞赛/画像数据，写入仅限 rec_ 域；不重复建第二套画像（14 楼）。' }),
      ], { sub: '辅助训练模块，优先级低于题库与竞赛管理' }),
      card('当前推荐规则', [
        kv([
          ['薄弱点正确率线', (rc('WEAK_ACC').threshold ?? 40) + '%'],
          ['连续作答触发', (rc('WEAK_STREAK').threshold ?? 3) + ' 题'],
          ['单次题单上限', (rc('BATCH_SIZE').threshold ?? 8) + ' 题'],
          ['推荐冷却', (rc('COOLDOWN').threshold ?? 7) + ' 天'],
          ['难度梯度', '±' + (rc('DIFF_STEP').threshold ?? 1) + ' 级'],
        ]),
        h('div', { class: 'note', text: '阈值全部走规则表，不写死在代码里（15/26 楼要求可解释、可调）。' }),
      ], { sub: `学期 ${ov.term || '-'}` }),
    ),
    card('讨论区明确暂缓（二期）', [
      table([
        { label: '条目', width: '32%', nowrap: false, get: (r) => r.item },
        { label: '理由', nowrap: false, get: (r) => r.reason },
        { label: '来源', get: (r) => r.source },
      ], df || [], { empty: '无' }),
      h('div', { class: 'note', text: '一期只做规则化推荐 + 教练审核；算法推荐、全自动路径、AI 答疑均列为二期。' }),
    ], { sub: `${(df || []).length} 项` }));
}

/* ------------------------------------------------------------------ ② 能力画像 */

async function renderProfiles() {
  const box = h('div');
  const canW = can('rec:recommend');
  const draw = async () => {
    const d = await api.get('/recgov/profiles', { size: 50 });
    clear(box).appendChild(card('多维度能力画像（五维 + 知识点明细，版本留痕）', [
      table([
        { label: '队员', get: (r) => h('b', { text: (r.member && r.member.name) || r.member_id }) },
        { label: '学号', get: (r) => (r.member && r.member.student_no) || '-' },
        { label: '综合掌握度', align: 'right', get: (r) => h('b', { text: num(r.overall).toFixed(1) }) },
        { label: '五维', nowrap: false, get: (r) => Object.entries(r.scores || {}).map(([k, v]) => badge(`${dimName(k)} ${num(v).toFixed(0)}`, num(v) < 50 ? 'danger' : num(v) < 70 ? 'warn' : '')) },
        { label: '已解/薄弱', align: 'right', get: (r) => `${num(r.solved_count)} / ${num(r.weak_count)}` },
        { label: '版本', get: (r) => `v${num(r.version_no) || 1}` },
        { label: '更新时间', get: (r) => fmtDate(r.updated_at) },
        { label: '操作', width: '150px', nowrap: false, get: (r) => btn('详情', 'primary', () => showProfile(r.member_id)) },
      ], d.list || [], { empty: '还没有能力画像，点右上角重算' }),
      h('div', { class: 'note', text: '画像不单独采集数据：知识点掌握度复用训练成绩与题库知识点分类，雷达维度即题库知识点分类（14/20 楼）。' }),
    ], {
      sub: `${d.total} 份 · ${d.term || ''}`,
      actions: [canW ? btn('重算全部画像', 'primary', () => confirmBox('按当前训练/题库数据重算可见队员的能力画像？重算后写回 pf_capability 汇总。', async () => {
        try { const x = await api.post('/recgov/profiles/recompute', {}); toast(`已重算 ${x.count} 人`, 'ok'); draw(); } catch (e) { toast(e.message, 'danger'); }
      })) : null],
    }));
  };
  draw();
  return box;
}

async function showProfile(memberId) {
  const [p, hst] = await Promise.all([
    api.get('/recgov/profiles/' + memberId), api.get('/recgov/profiles/' + memberId + '/history'),
  ]);
  const axes = (p.radar || []).map((x) => ({ name: dimName(x.key), mastery: x.score }));
  const body = h('div', {},
    h('div', { class: 'grid' },
      card('能力雷达', [radarChart(axes)], { sub: `v${p.version} · 综合 ${num(p.overall).toFixed(1)}` }),
      card('五维评分', [
        kv((p.radar || []).map((x) => [dimName(x.key), num(x.score).toFixed(1)])),
        h('div', { class: 'note', text: '五维：知识掌握 / 解题速度 / 稳定性 / 竞赛能力 / 知识点覆盖（21 楼细化建议）。' }),
      ]),
    ),
    h('div', { class: 'grid' },
      card('待补知识点（掌握度最低 3 个）', [table([
        { label: '知识点', get: (r) => r.name },
        { label: '掌握度', align: 'right', get: (r) => num(r.mastery).toFixed(1) },
        { label: '通过/提交', align: 'right', get: (r) => `${num(r.solved)} / ${num(r.submit)}` },
      ], p.weakPoints || [], { empty: '无' })], { sub: '自动进入薄弱点候选' }),
      card('优势知识点', [table([
        { label: '知识点', get: (r) => r.name },
        { label: '掌握度', align: 'right', get: (r) => num(r.mastery).toFixed(1) },
      ], p.strongPoints || [], { empty: '无' })]),
    ),
    card('版本趋势（能力变化）', [
      (hst.list || []).length > 1
        ? lineChart([...hst.list].reverse().map((r, i) => ({ label: 'v' + r.version_no, y: num(r.overall) })))
        : h('div', { class: 'note', text: '当前仅一个版本，重算后自动生成新版本，可对比能力变化趋势（5/21 楼）。' }),
    ], { sub: `${(hst.list || []).length} 个版本` }),
    card('知识点明细', [table([
      { label: '知识点', get: (r) => r.name },
      { label: '掌握度', align: 'right', get: (r) => num(r.mastery).toFixed(1) },
      { label: '已解', align: 'right', get: (r) => num(r.solved) },
      { label: '提交', align: 'right', get: (r) => num(r.submit) },
    ], p.axes || [], { empty: '无' })], { sub: `${(p.axes || []).length} 个知识点` }));
  modal(`能力画像 · ${(p.member && p.member.name) || memberId}`, body, { wide: true });
}

/* ------------------------------------------------------------------ ③ 薄弱点与错题 */

async function renderWeaks() {
  const box = h('div');
  const wrongBox = h('div');
  const canW = can('rec:recommend');
  const canDo = can('rec:do');
  const draw = async () => {
    const [d, st] = await Promise.all([api.get('/recgov/weaks', { size: 50 }), api.get('/recgov/weaks/stats')]);
    clear(box).appendChild(h('div', {},
      h('div', { class: 'grid' },
        card('薄弱点分布', [
          barList((st.byType || []).map((r) => ({ label: api.dictLabel('rec_weak_type', r.weak_type) || r.weak_type, value: r.c }))),
          h('div', { class: 'note', text: `改善率 ${st.improveRate || 0}% · 待观察 ${st.watch || 0} 个` }),
        ], { sub: '完全不会 / 会但慢 / 易踩坑' }),
        card('高频薄弱知识点', [
          barList((st.top || []).map((r) => ({ label: r.knowledgeName || r.knowledge_id, value: r.c }))),
        ], { sub: '按命中次数' }) ),
      card('薄弱点识别与动态追踪', [
        table([
          { label: '队员', get: (r) => h('b', { text: r.member_name || r.member_id }) },
          { label: '知识点', nowrap: false, get: (r) => r.knowledge_name },
          { label: '类型', get: (r) => badge(api.dictLabel('rec_weak_type', r.weak_type) || r.weak_type, r.weak_type === 'unknown' ? 'danger' : r.weak_type === 'slow' ? 'warn' : '') },
          { label: '紧急度', get: (r) => badge(api.dictLabel('rec_weak_level', r.level) || r.level, r.level === 'urgent' ? 'danger' : r.level === 'consolidate' ? 'warn' : '') },
          { label: '掌握度', align: 'right', get: (r) => num(r.mastery).toFixed(1) },
          { label: '命中', align: 'right', get: (r) => num(r.hit_count) },
          { label: '改善', align: 'right', get: (r) => (num(r.improve_rate) > 0 ? '+' : '') + num(r.improve_rate).toFixed(1) },
          { label: '状态', get: (r) => statusBadge(r.status) },
          { label: '操作', width: '210px', nowrap: false, get: (r) => h('span', {},
            canW && ['open', 'tracking'].includes(r.status) ? btn('校准', '', () => formModal({
              title: `校准薄弱点 · ${r.knowledge_name}`,
              desc: '系统识别可能误判，教练可人工修正等级或关闭（13 楼）。',
              fields: [
                { name: 'level', label: '紧急度', type: 'select', value: r.level, options: () => api.dictOptions('rec_weak_level') },
                { name: 'calibrate_note', label: '校准说明', type: 'textarea', value: r.calibrate_note || '' },
              ],
              onSubmit: async (v) => { await api.patch('/recgov/weaks/' + r.id, v); toast('已校准', 'ok'); draw(); },
            })) : null,
            canW && ['open', 'tracking'].includes(r.status) ? btn('关闭', '', () => confirmBox('确认该薄弱点已补完并关闭？', async () => {
              await api.post(`/recgov/weaks/${r.id}/close`, { note: '教练确认已补完' }); toast('已关闭', 'ok'); draw();
            })) : null) },
        ], d.list || [], { empty: '还没有薄弱点，先重算画像' }),
        h('div', { class: 'note', text: '触发规则：连续 3 题同标签错误或正确率低于 40% 判「完全不会」；练习覆盖不足判「会但慢」；粗心/超时反复判「易踩坑」（26/28 楼）。' }),
      ], {
        sub: `${d.total} 条 · 单人上限 8 条`,
        actions: [canW ? btn('重算薄弱点', 'primary', () => confirmBox('按训练成绩与错题记录重算可见队员的薄弱点？', async () => {
          try { const x = await api.post('/recgov/weaks/recompute', {}); toast(`识别 ${x.count} 个知识点`, 'ok'); draw(); } catch (e) { toast(e.message, 'danger'); }
        })) : null],
      })));
  };
  const drawWrong = async () => {
    const [w, st] = await Promise.all([api.get('/recgov/wrongs', { size: 50 }), api.get('/recgov/wrongs/stats')]);
    clear(wrongBox).appendChild(card('错题归因（概念不清 / 粗心 / 方法不当 / 时间不够）', [
      table([
        { label: '队员', get: (r) => r.member_name || r.member_id },
        { label: '知识点', nowrap: false, get: (r) => r.knowledge_name || '-' },
        { label: '错因', get: (r) => badge(api.dictLabel('rec_wrong_cause', r.cause) || r.cause, r.cause === 'concept' ? 'danger' : '') },
        { label: '来源', get: (r) => api.dictLabel('rec_wrong_source', r.source) || r.source },
        { label: '错前正确率', align: 'right', get: (r) => (r.accuracy_before === null ? '-' : num(r.accuracy_before).toFixed(1) + '%') },
        { label: '时间', get: (r) => fmtDate(r.wrong_at) },
        { label: '复盘', get: (r) => statusBadge(r.reviewed ? 'done' : 'pending') },
        { label: '操作', width: '110px', nowrap: false, get: (r) => (canDo && !num(r.reviewed) ? btn('标记复盘', '', async () => {
          await api.patch(`/recgov/wrongs/${r.id}`, { reviewed: true }); toast('已标记', 'ok'); drawWrong();
        }) : null) },
      ], w.list || [], { empty: '还没有错题记录' }),
      h('div', { class: 'note', text: `未复盘 ${st.unreviewed || 0} 条；错题会作为薄弱点识别的直接证据，并进入定向补强题单。` }),
    ], {
      sub: `${w.total} 条`,
      actions: [canDo ? btn('登记错题', 'primary', () => formModal({
        title: '登记错题',
        desc: '错因用于归因分析，并直接影响薄弱点等级（28/42 楼）。',
        fields: [
          { name: 'cause', label: '错因', type: 'select', required: true, value: 'concept', options: () => api.dictOptions('rec_wrong_cause') },
          { name: 'source', label: '来源', type: 'select', value: 'train', options: () => api.dictOptions('rec_wrong_source') },
          { name: 'problem_id', label: '题目 ID（可空）', type: 'number' },
          { name: 'review_note', label: '备注', type: 'textarea' },
        ],
        onSubmit: async (v) => { await api.post('/recgov/wrongs', v); toast('已登记', 'ok'); drawWrong(); },
      })) : null],
    }));
  };
  draw();
  drawWrong();
  return h('div', {}, box, wrongBox);
}

/* ------------------------------------------------------------------ ④ 推荐题单 */

async function renderBatches() {
  const box = h('div');
  const canR = can('rec:recommend');
  const canA = can('rec:audit');
  const draw = async () => {
    const d = await api.get('/recgov/batches', { size: 50 });
    clear(box).appendChild(card('规则化推荐题单（薄弱点优先 + 难度梯度 ±1 + 去重）', [
      table([
        { label: '编号', get: (r) => r.code },
        { label: '队员', get: (r) => r.member_name || r.member_id },
        { label: '标题', nowrap: false, get: (r) => r.title },
        { label: '类型', get: (r) => api.dictLabel('rec_batch_type', r.batch_type) || r.batch_type },
        { label: '题量', align: 'right', get: (r) => num(r.item_count) },
        { label: '周期', get: (r) => `${fmtDate(r.start_date)} ~ ${fmtDate(r.end_date)}` },
        { label: '状态', get: (r) => statusBadge(r.status) },
        { label: '操作', width: '230px', nowrap: false, get: (r) => h('span', {},
          btn('明细', 'primary', () => showBatch(r.id, draw)),
          canA && r.status === 'draft' ? btn('通过', '', async () => { await api.post(`/recgov/batches/${r.id}/audit`, { approve: true }); toast('已审核通过', 'ok'); draw(); }) : null,
          canA && r.status === 'audited' ? btn('发布', '', async () => {
            try { const x = await api.post(`/recgov/batches/${r.id}/publish`, {}); toast(`已发布，通知 ${x.notified} 人`, 'ok'); draw(); } catch (e) { toast(e.message, 'danger'); }
          }) : null,
          canR && ['draft', 'audited'].includes(r.status) ? btn('删除', '', () => confirmBox('删除该题单？', async () => {
            await api.del(`/recgov/batches/${r.id}`); toast('已删除', 'ok'); draw();
          })) : null) },
      ], d.list || [], { empty: '还没有题单，点右上角生成' }),
      h('div', { class: 'note', text: '推荐必须先过教练审核再发布（15/19/23 楼）：复杂算法一期暂缓，规则化推荐保证可解释、可控。' }),
    ], {
      sub: `${d.total} 个`,
      actions: [canR ? btn('生成题单', 'primary', () => formModal({
        title: '生成个性化题单',
        desc: '按薄弱点优先、难度梯度 ±1 生成；已练过或冷却期内的题自动排除。',
        fields: async () => [
          { name: 'member_id', label: '队员', type: 'select', required: true, options: await memberOptions() },
          { name: 'batch_type', label: '类型', type: 'select', value: 'weak', options: () => api.dictOptions('rec_batch_type') },
          { name: 'count', label: '题量（≤8）', type: 'number', value: 5 },
        ],
        onSubmit: async (v) => { const x = await api.post('/recgov/batches', v); toast(`已生成 ${x.itemCount} 题，待审核`, 'ok'); draw(); },
      })) : null],
    }));
  };
  draw();
  return box;
}

async function showBatch(id, reload) {
  const d = await api.get('/recgov/batches/' + id);
  const b = d.batch || {};
  const canR = can('rec:recommend');
  const canDo = can('rec:do');
  const body = h('div', {},
    kv([
      ['编号', b.code],
      ['队员', (d.member && d.member.name) || b.member_id],
      ['生成规则', Object.entries(b.rule || {}).map(([k, v]) => `${k}=${v}`).join('，')],
      ['周期', `${fmtDate(b.start_date)} ~ ${fmtDate(b.end_date)}`],
      ['状态', statusBadge(b.status)],
      ['说明', b.note || b.title],
    ]),
    card('推荐明细', [table([
      { label: '#', align: 'right', get: (r) => r.rank_no },
      { label: '题目', nowrap: false, get: (r) => h('b', { text: (r.problem && r.problem.title) || r.problem_id }) },
      { label: '知识点', get: (r) => r.knowledgeName || '-' },
      { label: '难度', get: (r) => diffName(r.difficulty) },
      { label: '推荐理由', nowrap: false, get: (r) => r.reason },
      { label: '状态', get: (r) => statusBadge(r.status) },
      { label: '操作', width: '150px', nowrap: false, get: (r) => h('span', {},
        canDo ? btn('反馈', '', () => formModal({
          title: '反馈推荐难度',
          fields: [{ name: 'feedback', label: '难度感受', type: 'select', value: 'fit', options: () => api.dictOptions('rec_feedback') }],
          onSubmit: async (v) => { await api.post(`/recgov/items/${r.id}/feedback`, v); toast('已反馈', 'ok'); },
        })) : null,
        canDo && r.status !== 'skipped' ? btn('跳过', '', async () => { await api.post(`/recgov/items/${r.id}/skip`, {}); toast('已跳过', 'ok'); }) : null,
        canR ? btn('换题', '', async () => {
          try { await api.post(`/recgov/items/${r.id}/replace`, {}); toast('已换题', 'ok'); } catch (e) { toast(e.message, 'danger'); }
        }) : null) },
    ], d.items || [], { empty: '无明细' })], { sub: `${(d.items || []).length} 题` }));
  modal('题单明细 · ' + (b.code || id), body, { wide: true });
}

/* ------------------------------------------------------------------ ⑤ 学习路径 */

async function renderPaths() {
  const box = h('div');
  const canR = can('rec:recommend');
  const draw = async () => {
    const d = await api.get('/recgov/paths', { size: 50 });
    clear(box).appendChild(card('分阶段学习路径（入门 / 进阶 / 冲刺）', [
      table([
        { label: '编号', get: (r) => r.code },
        { label: '队员', get: (r) => r.member_name || r.member_id },
        { label: '名称', nowrap: false, get: (r) => h('b', { text: r.name }) },
        { label: '阶段', get: (r) => badge(api.dictLabel('rec_stage_key', r.stage_key) || r.stage_key, '') },
        { label: '进度', align: 'right', get: (r) => `${num(r.doneStages)}/${num(r.stages)} 阶段 · ${num(r.progress).toFixed(0)}%` },
        { label: '周期', get: (r) => `${fmtDate(r.start_date)} ~ ${fmtDate(r.end_date)}` },
        { label: '状态', get: (r) => statusBadge(r.status) },
        { label: '操作', width: '160px', nowrap: false, get: (r) => h('span', {},
          btn('详情', 'primary', () => showPath(r.id, draw)),
          canR ? btn('删除', '', () => confirmBox('删除该学习路径？', async () => { await api.del(`/recgov/paths/${r.id}`); toast('已删除', 'ok'); draw(); })) : null) },
      ], d.list || [], { empty: '还没有学习路径' }),
      h('div', { class: 'note', text: '路径基于知识点前置依赖排序，阶段达成度按完成题量自动算；自动动态调整列二期（19/23/28 楼）。' }),
    ], {
      sub: `${d.total} 条`,
      actions: [canR ? btn('新建路径', 'primary', () => formModal({
        title: '新建学习路径',
        fields: async () => [
          { name: 'member_id', label: '队员', type: 'select', required: true, options: await memberOptions() },
          { name: 'name', label: '路径名称', required: true, value: '秋季冲刺训练计划' },
          { name: 'stage_key', label: '起点阶段', type: 'select', value: 'beginner', options: () => api.dictOptions('rec_stage_key') },
          { name: 'goal', label: '总体目标', type: 'textarea', value: '按知识点前置依赖逐级补齐，学期末综合掌握度提升 10 分' },
          { name: 'stages', label: '阶段（每行：名称|目标题量）', type: 'textarea', value: '基础巩固|20\n专题突破|20\n赛前冲刺|15' },
        ],
        onSubmit: async (v) => {
          const stages = String(v.stages || '').split(/\n+/).filter(Boolean).map((line) => {
            const [name, cnt] = line.split('|');
            return { name: (name || '').trim(), target_count: num((cnt || '').trim()) };
          });
          const x = await api.post('/recgov/paths', { ...v, stages });
          toast(`已创建 ${x.stageCount} 个阶段`, 'ok'); draw();
        },
      })) : null],
    }));
  };
  draw();
  return box;
}

async function showPath(id, reload) {
  const d = await api.get('/recgov/paths/' + id);
  const canR = can('rec:recommend');
  const p = d.path || {};
  const body = h('div', {},
    kv([
      ['编号', p.code],
      ['队员', (d.member && d.member.name) || p.member_id],
      ['阶段定位', api.dictLabel('rec_stage_key', p.stage_key) || p.stage_key],
      ['进度', `${num(d.progress).toFixed(0)}%`],
      ['当前阶段', d.currentStage ? d.currentStage.name : '全部完成'],
      ['目标', p.goal || '-'],
    ]),
    card('阶段路线图', [table([
      { label: '序', align: 'right', get: (r) => r.seq },
      { label: '阶段', nowrap: false, get: (r) => h('b', { text: r.name }) },
      { label: '目标题量', align: 'right', get: (r) => num(r.target_count) },
      { label: '已完成', align: 'right', get: (r) => num(r.done_count) },
      { label: '达成度', align: 'right', get: (r) => num(r.achievement).toFixed(0) + '%' },
      { label: '里程碑', get: (r) => fmtDate(r.milestone_date) },
      { label: '状态', get: (r) => statusBadge(r.status) },
      { label: '操作', width: '220px', nowrap: false, get: (r) => h('span', {},
        canR && r.status !== 'done' ? btn('登记题量', '', () => formModal({
          title: `登记完成题量 · ${r.name}`,
          fields: [{ name: 'done_count', label: '已完成题量', type: 'number', value: num(r.done_count) }],
          onSubmit: async (v) => { await api.patch('/recgov/stages/' + r.id, v); toast('已更新达成度', 'ok'); reload(); },
        })) : null,
        canR && r.status !== 'done' ? btn('完成', '', () => confirmBox(`确认「${r.name}」已完成？达成度需 ≥80%。`, async () => {
          try { await api.post(`/recgov/stages/${r.id}/complete`, {}); toast('阶段已完成', 'ok'); reload(); } catch (e) { toast(e.message, 'danger'); }
        })) : null) },
    ], d.stages || [], { empty: '无阶段' })], { sub: `${(d.stages || []).length} 个阶段` }),
    canR ? h('div', { class: 'bar' },
      btn('新增阶段', '', () => formModal({
        title: '新增阶段',
        fields: [
          { name: 'name', label: '阶段名称', required: true },
          { name: 'target_count', label: '目标题量', type: 'number', value: 10 },
          { name: 'goal', label: '阶段目标', type: 'textarea' },
        ],
        onSubmit: async (v) => { await api.post(`/recgov/paths/${id}/stages`, v); toast('已新增', 'ok'); reload(); },
      })),
      btn('推进路径', 'primary', async () => {
        const x = await api.post(`/recgov/paths/${id}/advance`, {}); toast(`进度 ${x.progress}%（${x.done}/${x.total} 阶段）`, 'ok'); reload();
      })) : null);
  modal('学习路径 · ' + (p.name || id), body, { wide: true });
}

/* ------------------------------------------------------------------ ⑥ 效果复盘 */

async function renderReviews() {
  const box = h('div');
  const canR = can('rec:recommend');
  const draw = async () => {
    const d = await api.get('/recgov/reviews', { size: 50 });
    clear(box).appendChild(card('训练效果复盘（周期收口）', [
      table([
        { label: '队员', get: (r) => r.member_name || r.member_id },
        { label: '周期', get: (r) => `${fmtDate(r.period_start)} ~ ${fmtDate(r.period_end)}` },
        { label: '完成题量', align: 'right', get: (r) => num(r.done_count) },
        { label: '掌握度', get: (r) => `${num(r.overall_before).toFixed(1)} → ${num(r.overall_after).toFixed(1)}` },
        { label: '薄弱点改善/新增', get: (r) => `${num(r.weak_improved)} / ${num(r.weak_new)}` },
        { label: '结论', get: (r) => badge(api.dictLabel('rec_review_conclusion', r.conclusion) || r.conclusion, r.conclusion === 'improved' ? '' : r.conclusion === 'regressed' ? 'danger' : 'warn') },
        { label: '操作', width: '90px', nowrap: false, get: (r) => btn('详情', 'primary', () => {
          modal('复盘详情', h('div', {}, kv([
            ['周期', `${fmtDate(r.period_start)} ~ ${fmtDate(r.period_end)}`],
            ['完成推荐题', num(r.done_count)],
            ['综合掌握度', `${num(r.overall_before).toFixed(1)} → ${num(r.overall_after).toFixed(1)}`],
            ['薄弱点', `改善 ${num(r.weak_improved)} / 新增 ${num(r.weak_new)}`],
            ['结论', api.dictLabel('rec_review_conclusion', r.conclusion) || r.conclusion],
            ['摘要', r.summary || '-'],
          ])), { wide: true });
        }) },
      ], d.list || [], { empty: '还没有复盘记录' }),
      h('div', { class: 'note', text: '复盘是训练闭环的收口（1/42 楼）：完成题量 + 画像前后对比 + 薄弱点改善，作为下一周期路径调整依据。' }),
    ], {
      sub: `${d.total} 条`,
      actions: [canR ? btn('生成复盘', 'primary', () => formModal({
        title: '生成周期复盘',
        fields: async () => [
          { name: 'member_id', label: '队员', type: 'select', required: true, options: await memberOptions() },
          { name: 'period_start', label: '周期开始', type: 'text', value: '' },
          { name: 'period_end', label: '周期结束（留空为今天）', type: 'text', value: '' },
        ],
        onSubmit: async (v) => {
          const x = await api.post('/recgov/reviews/generate', v);
          toast('已生成：' + x.summary, 'ok'); draw();
        },
      })) : null],
    }));
  };
  draw();
  return box;
}

/* ------------------------------------------------------------------ ⑦ 测评与统计 */

async function renderExams() {
  const box = h('div');
  const canE = can('rec:exam');
  const canX = can('rec:export');
  const draw = async () => {
    const [d, st] = await Promise.all([api.get('/recgov/exams', { size: 50 }), api.get('/recgov/stats')]);
    clear(box).appendChild(h('div', {},
      statCards([
        { k: '覆盖画像', v: st.profiles || 0, t: `平均掌握度 ${st.avgOverall || 0}` },
        { k: '待补薄弱点', v: st.weakOpen || 0, t: `已改善 ${st.weakImproved || 0}`, tone: (st.weakOpen || 0) > 0 ? 'warn' : '' },
        { k: '推荐题单', v: st.batches || 0, t: `已发布 ${st.published || 0}` },
        { k: '采纳率', v: (st.adoptRate || 0) + '%', t: `采纳 ${st.adopted || 0}/${st.items || 0} 题` },
        { k: '学习路径', v: st.pathsRunning || 0, t: '进行中' },
        { k: '测评与复盘', v: st.examsFinished || 0, t: `复盘 ${st.reviews || 0} 份` },
      ]),
      card('阶段测评', [
        table([
          { label: '编号', get: (r) => r.code },
          { label: '名称', nowrap: false, get: (r) => h('b', { text: r.name }) },
          { label: '类型', get: (r) => api.dictLabel('rec_exam_type', r.exam_type) || r.exam_type },
          { label: '日期', get: (r) => fmtDate(r.exam_date) },
          { label: '参考人数', align: 'right', get: (r) => num(r.member_count) },
          { label: '状态', get: (r) => statusBadge(r.status) },
          { label: '操作', width: '230px', nowrap: false, get: (r) => h('span', {},
            btn('详情', 'primary', () => showExam(r.id, draw)),
            canE && r.status !== 'finished' ? btn('录入', '', () => entryScores(r.id, draw)) : null,
            canE && r.status !== 'finished' ? btn('结束', '', () => confirmBox('结束该测评并统计成绩？', async () => {
              const x = await api.post(`/recgov/exams/${r.id}/finish`, {}); toast(`已结束：均分 ${x.avg}，通过率 ${x.passRate}%`, 'ok'); draw();
            })) : null) },
        ], d.list || [], { empty: '还没有阶段测评' }),
        h('div', { class: 'note', text: '阶段测评输出达成度与分档报告，用于验证推荐与路径效果；排名仅教练可见，不做公开对比（1/42 楼）。' }),
      ], {
        sub: `${d.total} 场`,
        actions: [canE ? btn('新建测评', 'primary', () => formModal({
          title: '新建阶段测评',
          fields: [
            { name: 'name', label: '名称', required: true, value: '阶段能力测评' },
            { name: 'exam_type', label: '类型', type: 'select', value: 'stage', options: () => api.dictOptions('rec_exam_type') },
            { name: 'exam_date', label: '测评日期', type: 'text', value: '' },
            { name: 'report_note', label: '说明', type: 'textarea' },
          ],
          onSubmit: async (v) => { await api.post('/recgov/exams', v); toast('已创建', 'ok'); draw(); },
        })) : null,
        canX ? btn('导出薄弱点', '', () => api.download('/recgov/export/weaks')) : null,
        canX ? btn('导出题单', '', () => api.download('/recgov/export/items')) : null],
      })));
  };
  draw();
  return box;
}

async function entryScores(examId, reload) {
  const ms = await memberOptions();
  formModal({
    title: '录入测评成绩',
    desc: '按 得分/解题数/总题数 录入，达成度自动计算。',
    wide: true,
    fields: [
      { name: 'member_id', label: '队员', type: 'select', required: true, options: ms },
      { name: 'score', label: '得分', type: 'number', required: true, value: 70 },
      { name: 'solved', label: '解题数', type: 'number', value: 4 },
      { name: 'total', label: '总题数', type: 'number', value: 6 },
    ],
    onSubmit: async (v) => {
      await api.post(`/recgov/exams/${examId}/members`, { members: [v] });
      toast('已录入', 'ok'); reload();
    },
  });
}

async function showExam(id, reload) {
  const d = await api.get('/recgov/exams/' + id);
  const e = d.exam || {};
  const body = h('div', {},
    kv([
      ['编号', e.code],
      ['名称', e.name],
      ['类型', api.dictLabel('rec_exam_type', e.exam_type) || e.exam_type],
      ['日期', fmtDate(e.exam_date)],
      ['状态', statusBadge(e.status)],
      ['统计', `参考 ${num(d.stats && d.stats.count)} 人 · 均分 ${num(d.stats && d.stats.avg)} · 通过率 ${num(d.stats && d.stats.passRate)}%`],
    ]),
    card('成绩与达成度', [table([
      { label: '#', align: 'right', get: (r) => r.rank_no },
      { label: '队员', get: (r) => r.member_name || r.member_id },
      { label: '得分', align: 'right', get: (r) => num(r.score) },
      { label: '解题', align: 'right', get: (r) => `${num(r.solved)}/${num(r.total)}` },
      { label: '达成度', align: 'right', get: (r) => num(r.achievement).toFixed(0) + '%' },
      { label: '档位', get: (r) => { const g = gradeOf(r.achievement); return badge(g[0], g[1]); } },
    ], d.members || [], { empty: '还没有录入成绩' })], { sub: `${(d.members || []).length} 人` }));
  modal('测评详情 · ' + (e.name || id), body, { wide: true });
}

/* ------------------------------------------------------------------ 入口 */

function recgov() {
  return shell([
    { key: 'overview', label: '概览与边界', render: renderOverview },
    { key: 'profiles', label: '能力画像', render: renderProfiles },
    { key: 'weaks', label: '薄弱点与错题', render: renderWeaks },
    { key: 'batches', label: '推荐题单', render: renderBatches },
    { key: 'paths', label: '学习路径', render: renderPaths },
    { key: 'reviews', label: '效果复盘', render: renderReviews },
    { key: 'exams', label: '测评与统计', render: renderExams },
  ]);
}

export default { recgov };
