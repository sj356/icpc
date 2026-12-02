/** W9：能力画像与推荐、考核与综测、报表导出 */
import * as api from '../api.js';
import { h, clear, card, table, badge, statusBadge, kv, modal, formModal, confirmBox, toast, pager, listView, radarChart, barList, lineChart, statCards, softRefresh } from '../ui.js';

/* ------------------------------------------------------------ 能力画像 */

const profile = async (query) => {
  let memberId = query.memberId || api.store.me.memberId;
  let picker = null;
  /* 原来只有「账号没绑会员」才给下拉框：王老师这种既绑了会员又是管理员的账号就永远只能看自己那份全 0 的图，
     看上去跟「生成不了」一模一样。数据范围是全域的角色，一律给切换入口。 */
  if (api.isAllScope()) {
    const ms = await api.get('/members', { size: 200, member_status: 'active' });
    if (ms.list.length) {
      if (!memberId) memberId = ms.list[0].id;
      picker = h('select', {
        onchange: (e) => { location.hash = '#/profile?memberId=' + e.target.value; },
      }, ms.list.map((m) => h('option', { value: m.id, text: `${m.name}（${m.code}）`, selected: String(m.id) === String(memberId) })));
    }
  }
  const box = h('div', {}, picker ? h('div', { class: 'bar', style: 'margin-bottom:10px' }, h('b', { text: '查看会员：' }), picker,
    h('span', { class: 'muted', text: '管理员/老师可切换查看任意会员画像；会员本人只看自己。' })) : null);
  /* 原来这里把「加载中」和上面的下拉框塞在同一个 box 里，随后 clear(box) 一起清掉——
     结果 loading 消失的同时「查看会员」也没了，谁都只能看到自己绑定的那份画像。 */
  const loading = h('div', { class: 'bar' }, h('span', { class: 'spin' }), ' 生成画像…');
  box.appendChild(loading);
  let data = null;
  try { data = await api.get('/profile/radar', { memberId }); } catch (e) { data = { error: e.message }; }
  loading.remove();
  if (data.error) { box.appendChild(h('div', { class: 'note', text: '画像不可用：' + data.error + '（该账号可能未绑定会员，可用管理员身份指定 memberId）' })); return box; }
  /* 画像算成功了但一个点都画不出来：这个账号名下确实没有答题与训练成绩，全 0 的雷达图看起来像坏了，所以这里补一句人话 */
  const noData = !(Number(data.solved) > 0) && !(Number(data.avgMastery) > 0) && !(Number(data.rating) > 0);

  box.appendChild(h('div', { class: 'grid g2' },
    card(`能力雷达 · ${data.member.name}（${data.member.code}）`, [
      radarChart(data.axes),
      noData ? h('div', { class: 'note', style: 'margin:6px 0', text: '这个账号还没有答题记录和训练成绩，所以各维度掌握度都是 0，雷达图收成一个点属于正常现象（不是生成失败）。等会员做过题、导入过训练成绩之后，点下面的「重算本人画像」就会张开；想看有数据的样例，用上方「查看会员」切一位正式队员即可。' }) : null,
      h('div', { class: 'bar', style: 'justify-content:center' },
        badge('rating ' + (data.rating || '-')), badge('累计通过 ' + data.solved), badge('平均掌握度 ' + data.avgMastery, 'info')),
      api.can('pf:recompute') ? h('div', { class: 'bar', style: 'margin-top:8px;justify-content:center' },
        h('button', { class: 'btn btn-sm', text: '重算本人画像', onclick: async () => { await api.post('/profile/capability/recompute', { member_ids: [data.member.id] }); toast('已重算', 'ok'); softRefresh(); } }),
        h('button', { class: 'btn btn-sm', text: '全量重算', onclick: async () => { const d = await api.post('/profile/capability/recompute', {}); toast(`重算 ${d.count} 人`, 'ok'); } })) : null]),
    card('强项 / 薄弱点（推荐依据，可解释）', [
      h('div', { class: 'note', text: '掌握度 = 正确率 60% + 知识点覆盖 40%；数据来自训练成绩导入与任务完成情况，不采集课堂监控等额外数据。' }),
      barList((data.strongPoints || []).slice(0, 6).map((x) => ({ label: x.name, value: x.mastery, tone: 'ok' }))),
      h('div', { style: 'height:10px' }),
      barList((data.weakPoints || []).slice(0, 6).map((x) => ({ label: x.name, value: x.mastery, tone: 'warn' }))),
      data.mbti && data.mbti.result_type ? h('div', { style: 'margin-top:10px' }, badge('竞赛协作倾向 ' + data.mbti.result_type, 'info'), h('div', { class: 'muted', text: data.mbti.interpreted || '' })) : null])));

  box.appendChild(h('div', {},
    listView({
      title: '个性化推题（规则引擎 + 可解释理由）',
      desc: '按薄弱知识点 → 未练过 → 难度分层挑题；每条都写明「因为哪个知识点掌握度多少」，采纳后进任务清单。',
      fetch: async (q) => {
        const d = await api.get('/profile/recommendations', { ...q, memberId: api.isAllScope() ? memberId : undefined });
        return d;
      },
      columns: [
        { label: '题目', get: (r) => h('div', {}, h('b', { text: (r.problem || {}).title || '#' + r.problem_id }), h('div', { class: 'muted', text: `${(r.problem || {}).code || ''} · ${api.dictLabel('difficulty', (r.problem || {}).difficulty)}` })) },
        { label: '知识点', key: 'knowledgeName' },
        { label: '匹配分', get: (r) => badge(r.score, r.score > 70 ? 'warn' : 'ok'), align: 'right' },
        { label: '推荐理由', key: 'reason', nowrap: false },
        { label: '状态', get: (r) => statusBadge(r.status, { unseen: '未处理', assigned: '已进任务', done: '已完成', ignored: '已忽略' }[r.status] || r.status) },
      ],
      rowActions: [
        { label: '采纳', perm: 'pf:recommend', show: (r) => r.status === 'unseen', run: async (row, reload) => { await api.post(`/profile/recommendations/${row.id}/adopt`, { status: 'assigned' }); toast('已加入任务', 'ok'); reload(); } },
        { label: '忽略', show: (r) => r.status === 'unseen', run: async (row, reload) => { await api.post(`/profile/recommendations/${row.id}/adopt`, { status: 'ignored' }); reload(); } },
        { label: '完成', run: async (row, reload) => { await api.post(`/profile/recommendations/${row.id}/adopt`, { status: 'done' }); reload(); } },
      ],
      toolbar: [
        () => (api.can('pf:recommend') ? h('button', { class: 'btn primary', text: '生成推荐', onclick: () => formModal({ title: '生成个性化推荐', fields: [
          { name: 'member_id', label: '会员 id', type: 'number', value: memberId, required: true },
          { name: 'count', label: '推荐题数', type: 'number', value: 5, hint: '上限 20' }],
        onSubmit: async (v) => { const d = await api.post('/profile/recommend/generate', v); toast(`生成 ${d.list.length} 条（依据：${d.weakPoints.map((w) => w.name).join('/')}）`, 'ok'); softRefresh(); } }) }) : null),
        () => h('button', { class: 'btn', text: 'MBTI 测评（不参与录取）', onclick: mbtiBox }),
      ],
    })));
  return box;
};

async function mbtiBox() {
  const qs = await api.get('/profile/mbti/questions');
  const body = h('div', {}, h('div', { class: 'note', style: 'margin-bottom:10px', text: '按讨论区共识：MBTI 只用于组队协作参考，明确不作为录取依据、不写入档案结论。' }));
  const answers = new Array(qs.length).fill(1);
  qs.forEach((q, i) => body.appendChild(h('div', { class: 'field' },
    h('label', { text: `${i + 1}. ${q.text}` }),
    h('div', { class: 'bar' }, [['1', '很符合'], ['2', '比较符合'], ['4', '不太符合'], ['5', '很不符合']].map(([v, l]) => h('label', { style: 'font-weight:400' },
      h('input', { type: 'radio', name: 'q' + i, value: v, onchange: () => { answers[i] = Number(v); }, checked: i >= 0 && v === '1' }), ' ' + l))))));
  modal({ title: '竞赛协作风格量表（8 题 / 4 维）', wide: true, body, footer: [
    h('button', { class: 'btn primary', text: '提交', onclick: async () => {
      const d = await api.post('/profile/mbti', { answers });
      modal({ title: '你的类型：' + d.type, body: h('div', {}, kv([['类型', d.type], ['维度', (d.dims || []).join(' / ')]], ), card('协作建议', h('div', { text: d.interpreted || '' }))) });
    } })] });
}

/* ------------------------------------------------------------ 考核与综测 */

const assessment = async () => {
  const rules = await api.get('/asm/rules');
  return h('div', {},
    card('考核规则（权重可配置，之和须为 1）', [
      table([
        { label: '编码', key: 'code' }, { label: '名称', key: 'name' }, { label: '学期', key: 'term_code' },
        { label: '权重', get: (r) => Object.entries(r.weights || {}).map(([k, v]) => `${k} ${Math.round(v * 100)}%`).join(' / ') },
        { label: '达标线', key: 'pass_line' }, { label: '公示天数', key: 'public_days' },
        { label: '启用', get: (r) => (r.enabled ? badge('启用', 'ok') : badge('停用', 'muted')) },
        { label: '操作', get: (r) => (api.can('asm:manage') ? h('button', { class: 'btn btn-sm', text: '调整', onclick: () => formModal({ title: '考核规则：' + r.name, fields: [
          { name: 'attendance', label: '出勤权重', type: 'number', step: '0.01', value: (r.weights || {}).attendance },
          { name: 'task', label: '任务权重', type: 'number', step: '0.01', value: (r.weights || {}).task },
          { name: 'monthly', label: '月测权重', type: 'number', step: '0.01', value: (r.weights || {}).monthly },
          { name: 'season', label: '赛季权重', type: 'number', step: '0.01', value: (r.weights || {}).season },
          { name: 'pass_line', label: '达标线', type: 'number', value: r.pass_line },
          { name: 'public_days', label: '公示天数', type: 'number', value: r.public_days }],
        onSubmit: async (v) => { await api.patch(`/asm/rules/${r.id}`, { weights: { attendance: v.attendance, task: v.task, monthly: v.monthly, season: v.season }, pass_line: v.pass_line, public_days: v.public_days }); toast('已保存', 'ok'); softRefresh(); } }) }) : null) }],
        rules),
      h('div', { class: 'note', style: 'margin-top:8px', text: '结果映射：≥85 转正(promote) / 60-85 保持(keep) / 50-60 进观察(observe) / <50 劝退或除名建议，均须人工复核后公示。' })]),
    await (async () => {
      const b = await api.get('/asm/probation/board').catch(() => null);
      if (!b) return h('div');
      const ad = { promote: ['建议转正', 'ok'], extend: ['建议续观察', 'warn'], quit: ['建议退会/除名', 'danger'] };
      return card('观察期成员转正看板（按训练表现自动给建议）', [
        statCards([
          { k: '观察中', v: b.total },
          { k: '建议转正', v: b.counters.promote, tone: b.counters.promote ? 'ok' : 'muted' },
          { k: '建议续观察', v: b.counters.extend, tone: b.counters.extend ? 'warn' : 'muted' },
          { k: '建议退会', v: b.counters.quit, tone: b.counters.quit ? 'danger' : 'muted' },
          { k: '已超考察期', v: b.counters.overdue, tone: b.counters.overdue ? 'danger' : 'ok' },
          { k: '在跟踪观察记录', v: b.counters.ongoingObserve }]),
        b.list.length ? table([
          { label: '#', get: (r) => (r.rank <= 3 ? badge('第 ' + r.rank, r.rank === 1 ? 'danger' : 'warn') : r.rank), align: 'right' },
          { label: '会员', get: (r) => h('div', {}, h('b', { text: r.name }), h('div', { class: 'muted', text: `${r.code} · ${r.grade || ''}` })) },
          { label: '梯队', get: (r) => badge(r.tierLabel, 'muted') },
          { label: '考察截止', get: (r) => h('div', {}, h('div', { text: r.probation_end_at || '-' }), r.remainDays !== null ? badge(r.remainDays < 0 ? '已超期 ' + (-r.remainDays) + ' 天' : '剩 ' + r.remainDays + ' 天', r.remainDays < 0 ? 'danger' : r.remainDays <= 7 ? 'warn' : 'muted') : null) },
          { label: '任务完成率', get: (r) => badge(r.taskRate + '%', r.taskRate >= 80 ? 'ok' : r.taskRate >= 50 ? 'warn' : 'danger'), align: 'right' },
          { label: '考勤达标', get: (r) => `${r.attendRate}%（${r.checkinDays} 次）`, align: 'right' },
          { label: '错题掌握', get: (r) => (r.masterRate === null ? '-' : r.masterRate + '%（' + r.mastered + '/' + r.wrong + '）'), align: 'right' },
          { label: '复盘/规划', get: (r) => `${r.reviews} 篇 / ${r.approvedPlans} 份`, align: 'right' },
          { label: '最近考核', get: (r) => (r.asmScore || '-'), align: 'right' },
          { label: '综合指数', get: (r) => h('b', { text: String(r.indexScore) }), align: 'right' },
          { label: '系统建议', get: (r) => badge((ad[r.advice] || [r.advice])[0], (ad[r.advice] || ['', 'muted'])[1]) },
          { label: '依据', get: (r) => h('div', { class: 'muted', style: 'max-width:260px;white-space:normal', text: (r.reasons || []).join('；') }) },
          { label: '操作', get: (r) => (api.can('asm:apply') ? h('div', { class: 'bar' },
            h('button', { class: 'btn btn-sm primary', text: '转正式', onclick: () => decideProbation(r.member_id, r.name, 'promote') }),
            h('button', { class: 'btn btn-sm', text: '续观察', onclick: () => decideProbation(r.member_id, r.name, 'extend') }),
            h('button', { class: 'btn btn-sm danger', text: '走退会审批', onclick: () => decideProbation(r.member_id, r.name, 'quit') })) : '-') },
        ], b.list) : h('div', { class: 'muted', text: '当前没有处于观察期的会员。' }),
        h('div', { class: 'note', style: 'margin-top:8px', text: b.note })]);
    })(),
    h('div', { class: 'grid g2' },
      listView({
        title: '考核记录（算分 / 复核 / 公示 / 应用）',
        pageSize: 12,
        fetch: (q) => api.get('/asm/records', q),
        filters: [{ key: 'status', label: '全部状态', options: [{ value: 'calculated', label: '已算分' }, { value: 'adjusted', label: '已复核' }, { value: 'publicity', label: '公示中' }, { value: 'applied', label: '已应用' }] }],
        columns: [
          { label: '会员', key: 'memberName' }, { label: '学期', key: 'term_code' },
          { label: '出勤', key: 'attendance_score', align: 'right' }, { label: '任务', key: 'task_score', align: 'right' },
          { label: '月测', key: 'monthly_test_score', align: 'right' }, { label: '赛季', key: 'season_score', align: 'right' },
          { label: '自动', key: 'auto_total', align: 'right' },
          { label: '调整', get: (r) => (r.manual_adjust ? badge(r.manual_adjust, r.manual_adjust < 0 ? 'danger' : 'ok') : '-'), align: 'right' },
          { label: '总分', get: (r) => h('b', { text: r.final_total }) },
          { label: '等级', get: (r) => badge(r.grade, r.grade === 'A' ? 'ok' : r.grade === 'D' ? 'danger' : '') },
          { label: '状态', get: (r) => statusBadge(r.status, { draft: '未算分', calculated: '已算分', adjusted: '已复核', publicity: '公示中', applied: '已应用' }[r.status] || r.status) },
        ],
        rowActions: [
          { label: '复核', perm: 'asm:adjust', run: (row, reload) => formModal({ title: `人工复核：${row.memberName}`, fields: [
            { name: 'manual_adjust', label: '加减分', type: 'number', step: '0.1', value: row.manual_adjust },
            { name: 'reason', label: '理由', required: true, full: true, hint: '必须写清依据（如缺勤 3 次），系统留痕' }],
          onSubmit: async (v) => { await api.post(`/asm/records/${row.id}/adjust`, v); toast('已调整并重算等级', 'ok'); reload(); } }) },
          { label: '应用结果', perm: 'asm:apply', run: (row, reload) => formModal({ title: `结果应用：${row.memberName}`, fields: [
            { name: 'action', label: '动作', type: 'select', required: true, options: [{ value: 'promote', label: '转正式会员' }, { value: 'keep', label: '保持' }, { value: 'observe', label: '进观察名单' }, { value: 'advise_quit', label: '劝退' }, { value: 'expel_suggest', label: '除名建议' }] },
            { name: 'reason', label: '说明', required: true, full: true }],
          onSubmit: async (v) => { await api.post(`/asm/records/${row.id}/apply`, v); toast('已应用（除名建议会转成异动单）', 'ok'); reload(); } }) },
        ],
        toolbar: [
          () => (api.can('asm:calculate') ? h('button', { class: 'btn primary', text: '批量自动算分', onclick: () => formModal({ title: '批量算分', fields: [
            { name: 'rule_id', label: '使用规则', type: 'select', required: true, options: rules.map((r) => ({ value: r.id, label: `${r.name}（${r.term_code}）` })) },
            { name: 'member_ids', label: '指定会员 id（留空全部在会）', full: true }],
          onSubmit: async (v) => { if (v.member_ids) v.member_ids = String(v.member_ids).split(',').map(Number).filter(Boolean); const d = await api.post('/asm/records/calculate', v); toast(`已算分 ${d.count} 人`, 'ok'); softRefresh(); } }) }) : null),
          () => (api.can('asm:publish') ? h('button', { class: 'btn', text: '公示（含异议期）', onclick: () => confirmBox('公示后会员可查看结果并在异议期内申诉，确认执行？', async () => { const d = await api.post('/asm/records/publish', { days: 3 }); toast(`已公示 ${d.count} 条，触达 ${d.touched} 人`, 'ok'); softRefresh(); }) }) : null),
          () => h('button', { class: 'btn', text: '导出综测清单', onclick: () => api.download('/asm/composite-export', {}) }),
        ],
      }),
      h('div', {},
        listView({
          title: '观察名单', pageSize: 8,
          desc: '考核不达标者进入观察期（默认 45 天），到期给出结论：转正 / 继续观察 / 建议劝退。',
          fetch: (q) => api.get('/asm/observations', q),
          columns: [
            { label: '会员', key: 'memberName' }, { label: '原因', key: 'reason', nowrap: false },
            { label: '起止', get: (r) => `${r.start_at} ~ ${r.end_at}` },
            { label: '状态', get: (r) => statusBadge(r.status, { observing: '观察中', graduated: '已转正', closed: '已结束' }[r.status] || r.status) },
            { label: '结论', key: 'conclusion' },
          ],
          rowActions: [{ label: '给结论', perm: 'asm:apply', run: (row, reload) => formModal({ title: '观察期结论：' + row.memberName, fields: [
            { name: 'conclusion', label: '结论', type: 'select', required: true, options: [{ value: 'graduated', label: '观察达标，转正式' }, { value: 'extended', label: '延长观察' }, { value: 'advise_quit', label: '建议劝退（转异动流程）' }] },
            { name: 'remark', label: '备注', full: true }],
          onSubmit: async (v) => { await api.post(`/asm/observations/${row.id}/conclude`, v); toast('已归档', 'ok'); reload(); } }) }],
        }),
        listView({
          title: '奖惩登记（综测线索）', pageSize: 8,
          desc: '赛事获奖、集训优秀、志愿服务等自动或手工登记，须审核并公示后才计入综测；毕业时归档不可再调整。',
          fetch: (q) => api.get('/asm/reward-punish', q),
          filters: [{ key: 'status', label: '全部状态', options: [{ value: 'pending', label: '待审' }, { value: 'publicity', label: '公示中' }, { value: 'archived', label: '已归档' }, { value: 'rejected', label: '已驳回' }] }],
          columns: [
            { label: '会员', key: 'memberName' },
            { label: '类型', get: (r) => badge(r.typeLabel || api.dictLabel('rp_type', r.type), r.type === 'reward' ? 'ok' : 'danger') },
            { label: '项目', get: (r) => h('div', {}, h('b', { text: r.title }), h('div', { class: 'muted', text: r.codeLabel || r.code })) },
            { label: '建议加分', get: (r) => (r.score_extra > 0 ? '+' : '') + r.score_extra, align: 'right' },
            { label: '计入综测', get: (r) => (r.in_composite_eval ? badge('是', 'info') : badge('否', 'muted')) },
            { label: '状态', get: (r) => statusBadge(r.status, { pending: '待审', publicity: '公示中', archived: '已归档', rejected: '已驳回' }[r.status] || r.status) },
          ],
          rowActions: [
            { label: '审核通过', perm: 'asm:rp:review', show: (r) => r.status === 'pending', run: async (row, reload) => { await api.post(`/asm/reward-punish/${row.id}/approve`, { pass: true }); toast('已进入公示', 'ok'); reload(); } },
            { label: '驳回', perm: 'asm:rp:review', show: (r) => r.status === 'pending', tone: 'danger', run: (row, reload) => formModal({ title: '驳回奖惩登记', fields: [{ name: 'reason', label: '理由', required: true, full: true }],
              onSubmit: async (v) => { await api.post(`/asm/reward-punish/${row.id}/approve`, { pass: false, reason: v.reason }); reload(); } }) },
            { label: '撤销', perm: 'asm:rp:review', show: (r) => r.status !== 'archived', tone: 'danger', run: (row, reload) => formModal({ title: '撤销（需说明原因）', fields: [{ name: 'reason', label: '原因', required: true, full: true }],
              onSubmit: async (v) => { await api.post(`/asm/reward-punish/${row.id}/revoke`, v); toast('已撤销', 'ok'); reload(); } }) },
          ],
          create: { perm: 'asm:rp:create', title: '登记奖惩', fields: async () => [
            { name: 'member_id', label: '会员 id', type: 'number', required: true },
            { name: 'type', label: '类型', type: 'select', required: true, options: await api.dictOptions('rp_type') },
            { name: 'code', label: '项目', type: 'select', required: true, options: await api.dictOptions('rp_code') },
            { name: 'title', label: '事项', required: true },
            { name: 'content', label: '内容', full: true },
            { name: 'score_extra', label: '建议加分', type: 'number', step: '0.1', value: 1 },
            { name: 'in_composite_eval', label: '计入综测', type: 'checkbox', value: true },
            { name: 'evidence', label: '佐证材料', full: true, hint: '获奖需证书编号/公示链接' }],
          body: async (v) => { v.in_composite_eval = v.in_composite_eval ? 1 : 0; return api.post('/asm/reward-punish', v); } },
          toolbar: [() => (api.can('asm:rp:review') ? h('button', { class: 'btn', text: '归档本学期', onclick: () => confirmBox('归档后不可再调整（需走申诉），确认？', async () => { const d = await api.post('/asm/reward-punish/archive', {}); toast(`已归档 ${d.archived} 条`, 'ok'); softRefresh(); }) }) : null)],
        }),
        listView({ title: '学期注册（自动识别失联/毕业）', pageSize: 8,
          desc: '每学期要求会员确认在校状态；N 天未响应自动标记失联，毕业自动转荣誉会员（不删除档案）。',
          fetch: (q) => api.get('/asm/registers', q),
          columns: [
            { label: '会员', key: 'memberName' }, { label: '学期', key: 'term_code' },
            { label: '状态', get: (r) => statusBadge(r.status, { active: '已注册', lost: '失联', graduated: '已转荣誉' }[r.status] || r.status) },
            { label: '登记日', key: 'registered_at' }, { label: '方式', get: (r) => (r.is_auto ? badge('系统自动', 'muted') : badge('本人确认', 'ok')) },
          ],
          toolbar: [() => (api.can('asm:manage') ? h('button', { class: 'btn', text: '批量生成注册要求', onclick: () => formModal({ title: '学期注册', fields: [
            { name: 'term_code', label: '学期', required: true, placeholder: '2026-2027秋季学期' },
            { name: 'days', label: '响应期限(天)', type: 'number', value: 14 }],
          onSubmit: async (v) => { const d = await api.post('/asm/registers/batch', v); toast(`生成 ${d.created} 条，标记失联 ${d.lost} 人`, 'ok'); softRefresh(); } }) }) : null)] }),
      )));
};

/* ---------------------------------------------------------------- 报表 */

const reports = async () => {
  const [tpls, dash] = await Promise.all([api.get('/reports/templates'), api.get('/reports/dashboard')]);
  const holder = h('div');
  const run = async (code) => {
    const d = await api.get('/reports/run', { code });
    clear(holder);
    holder.appendChild(card(`${d.name}`, [
      d.summary ? h('div', { class: 'grid g4', style: 'margin-bottom:10px' }, Object.entries(d.summary).map(([k, v]) =>
        h('div', { class: 'stat' }, h('div', { class: 'k', text: k }), h('div', { class: 'v', text: String(v) })))) : null,
      table(d.columns.map((c) => ({ label: c.label, get: c.get ? (row) => c.get(row) : (row) => row[c.key] })), d.rows),
      h('div', { class: 'bar', style: 'margin-top:8px' },
        h('span', { class: 'muted', text: `生成时间 ${d.ranAt} · 共 ${d.rows.length} 行` }),
        h('button', { class: 'btn', text: '导出 CSV', onclick: () => api.download('/reports/export', { code }) }))],
      { actions: h('div', { class: 'bar' }, tpls.map((t) => h('button', { class: 'btn btn-sm' + (t.code === code ? ' primary' : ''), text: t.name, onclick: () => run(t.code) }))) }));
  };
  await run(tpls[0].code);
  return h('div', {},
    h('div', { class: 'grid g4', style: 'margin-bottom:14px' },
      statCards([
        { k: '在册会员', v: dash.members.total, t: `在会 ${dash.members.active}` },
        { k: '题库已审', v: dash.problems.approved, t: `共 ${dash.problems.total} 题` },
        { k: '待办审批', v: Object.values(dash.approval).reduce((a, b) => a + Number(b || 0), 0), tone: 'warn' },
        { k: '未读消息', v: dash.unread, t: dash.term }])),
    holder);
};

export default { profile, assessment, reports };

/** 观察期处置：转正式 / 延长观察 / 生成退会异动审批 */
function decideProbation(memberId, name, decision) {
  const title = { promote: '转为正式会员', extend: '延长观察期', quit: '建议退会/除名' }[decision];
  formModal({ title: `${name}：${title}`, fields: [
    { name: 'note', label: '结论说明', type: 'textarea', full: true, required: decision !== 'promote',
      value: decision === 'promote' ? '观察期训练、考勤、错题掌握均达标，同意转正。' : '',
      hint: decision === 'promote' ? '留空则按综合表现自动生成结论' : '延长观察与退会建议必须写明理由（≥4 字）' },
    ...(decision === 'extend' ? [{ name: 'extend_days', label: '延长天数', type: 'number', value: 30 }] : []),
    { name: 'tip', type: 'group', label: { promote: '转正会直接改写会员状态与身份，并留一条观察结业记录。', extend: '续观察会顺延考察截止日期。', quit: '退会不直接删除会员，而是生成一条待审批的异动单，走审批流程。' }[decision] }],
  onSubmit: async (v) => {
    const r = await api.post(`/asm/probation/${memberId}/decide`, { decision, note: v.note, extend_days: v.extend_days });
    toast(r.changeId ? `已生成退会异动单 #${r.changeId}，等待审批` : '已处理并留痕', 'ok');
    setTimeout(() => softRefresh(), 600);
  } });
}
