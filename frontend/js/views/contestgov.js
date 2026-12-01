/**
 * 赛事治理台 #/contestgov
 * 对应学习通主题讨论 5「校赛管理」49 条回复整理出的 11 项功能（编号与迁移 005 一致）：
 *   ①通知与回执 ②命题/评审/封存/解密/回流题库 ③赛事角色排班 ④奖项比例+回写奖惩
 *   ⑤公示与异议期 ⑥获奖证书与在线核验 ⑦赛事模板 ⑧赛中异常工单
 *   ⑨现场签到与签到码 ⑩滚榜 ⑪查重结果导入
 * 说明：查重只做结果导入与人工裁定，不自研查重算法；证书只做编号 + 校验码，不做电子签章。
 */
import * as api from '../api.js';
import { h, clear, card, table, badge, statusBadge, kv, modal, formModal, confirmBox, toast, statCards } from '../ui.js';

const today = () => new Date().toISOString().slice(0, 10);
const pctv = (v) => (v === null || v === undefined || v === '' ? '-' : v + '%');
const dopts = async (key) => (await api.dictOptions(key)).map((d) => ({ value: d.code, label: d.label }));
/** 会员下拉（按姓名+编号，避免手填 ID 填错） */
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

const state = { id: Number(sessionStorage.getItem('contestgov.contest') || 0) };

async function contestBar(onChange) {
  const list = await loadContests(true);
  if (!list.length) return h('div', { class: 'empty', text: '还没有赛事，请先在「竞赛与报名」里新建。' });
  if (!list.find((c) => c.id === state.id)) {
    const campus = list.find((c) => c.contest_type === 'campus' && c.resultCount > 0) || list.find((c) => c.contest_type === 'campus');
    const rich = list.filter((c) => c.resultCount > 0).sort((a, b) => b.id - a.id);
    state.id = (campus || rich[0] || list[0]).id;
  }
  const cur = list.find((c) => c.id === state.id);
  const selEl = h('select', {
    onchange: (e) => { state.id = Number(e.target.value); sessionStorage.setItem('contestgov.contest', state.id); onChange(); },
  }, list.map((c) => h('option', { value: c.id, selected: c.id === state.id, text: `${c.name}（${c.typeLabel || api.dictLabel('contest_type', c.contest_type)}）` })));
  return h('div', { class: 'bar', style: 'align-items:center' },
    h('b', { text: '当前赛事' }), selEl,
    statusBadge(cur.status, cur.statusLabel || api.dictLabel('contest_status', cur.status)),
    h('span', { class: 'muted', text: `${cur.start_date || '-'} ~ ${cur.end_date || '-'} · 报名 ${cur.registrationCount || 0}/${cur.team_quota || '-'} · 成绩 ${cur.resultCount || 0} 条` }),
    h('span', { class: 'grow' }),
    h('button', { class: 'btn btn-sm', text: '刷新', onclick: onChange }));
}

/* ==================================================================== 主视图 */

const contestgov = async () => {
  const root = h('div');
  const rebuild = async () => {
    clear(root);
    const bar = await contestBar(rebuild);
    const ctx = { id: state.id };
    const defs = [
      { label: '① 赛务总览', render: overviewTab },
      { label: '② 通知与回执', render: noticeTab },
      { label: '③ 命题与评审', render: problemTab },
      { label: '④ 角色排班', render: roleTab },
      { label: '⑤ 奖项评定', render: awardTab },
      { label: '⑥ 公示与异议', render: publicityTab },
      { label: '⑦ 证书与核验', render: certTab },
      { label: '⑧ 赛事模板', render: templateTab },
      { label: '⑨ 赛中工单', render: issueTab },
      { label: '⑩ 现场签到', render: checkinTab },
      { label: '⑪ 滚榜', render: boardTab },
      { label: '⑫ 查重', render: similarityTab },
      { label: '⑬ 我的赛事', render: mineTab },
    ];
    root.appendChild(bar);
    root.appendChild(shell(defs, ctx));
  };
  await rebuild();
  return root;
};

/* --------------------------------------------------------- ① 赛务总览 */

const overviewTab = async (ctx) => {
  const d = await api.get(`/contests/${ctx.id}/gov-summary`);
  const items = [
    { n: '① 通知与回执', v: d.notices, unit: '条公告', ok: d.notices > 0, tab: 1 },
    { n: '② 命题与评审', v: d.problems, unit: `题（封存 ${d.sealed}）`, ok: d.problems > 0, tab: 2 },
    { n: '③ 角色排班', v: d.roles, unit: '人次', ok: d.roles > 0, tab: 3 },
    { n: '④ 奖项评定', v: d.awarded, unit: '项获奖', ok: d.awarded > 0, tab: 4 },
    { n: '⑤ 公示与异议', v: d.objections, unit: '条待处理异议', ok: d.objections === 0, tab: 5 },
    { n: '⑥ 证书与核验', v: d.certs, unit: '张证书', ok: d.certs > 0, tab: 6 },
    { n: '⑦ 赛事模板', v: '—', unit: '按需另存', ok: true, tab: 7 },
    { n: '⑧ 赛中工单', v: d.issues, unit: '条未闭环', ok: d.issues === 0, tab: 8 },
    { n: '⑨ 现场签到', v: pctv(d.checkinRate), unit: '出勤率', ok: d.checkinRate > 0, tab: 9 },
    { n: '⑩ 滚榜', v: d.contest.boardState, unit: d.contest.boardState === 'idle' ? '未开启' : '已排期', ok: true, tab: 10 },
    { n: '⑪ 查重', v: d.similarity, unit: '条待裁定', ok: d.similarity === 0, tab: 11 },
  ];
  return h('div', {},
    statCards([
      { k: '参赛成绩', v: d.results },
      { k: '获奖记录', v: d.awarded },
      { k: '已发证书', v: d.certs },
      { k: '签到出勤率', v: pctv(d.checkinRate) },
      { k: '待办异议', v: d.objections },
      { k: '未闭环工单', v: d.issues },
    ]),
    card('11 项功能完成度', [
      h('div', { class: 'note', text: '数据来自各功能板块的实时统计，点右侧「去处理」直接跳到对应页签。' }),
      table([
        { label: '功能', get: (r) => r.n },
        { label: '当前数据', get: (r) => h('b', { text: String(r.v) }), align: 'right' },
        { label: '口径', get: (r) => r.unit },
        { label: '状态', get: (r) => badge(r.ok ? '已就绪' : '待补', r.ok ? 'ok' : 'warn') },
        { label: '操作', get: (r) => h('button', { class: 'btn btn-sm', text: '去处理', onclick: () => ctx.go(r.tab) }) },
      ], items),
    ]));
};

/* --------------------------------------------------- ② 通知与回执 */

const noticeTab = async (ctx) => {
  const rows = await api.get(`/contests/${ctx.id}/notices`);
  const can = api.can('ct:notice');
  const readers = (n) => api.get(`/contest-notices/${n.id}/readers`).then((d) => {
    modal({
      title: `回执名单 · ${n.title}`, wide: true,
      body: h('div', {},
        kv([['收件人', String(d.notice.total_count || d.list.length)], ['已读', String(d.notice.read_count || 0)], ['催办次数', String(d.notice.remind_count || 0)]]),
        table([
          { label: '会员号', get: (r) => r.code },
          { label: '姓名', get: (r) => r.name },
          { label: '状态', get: (r) => badge(r.is_read ? '已读' : '未读', r.is_read ? 'ok' : 'warn') },
          { label: '阅读时间', get: (r) => r.read_at },
        ], d.list)),
    });
  });
  return card('赛事公告与已读回执', [
    h('div', { class: 'bar', style: 'margin-bottom:12px' },
      h('span', { class: 'note', text: '公告走站内信下发，回执按「已读/应读」统计；催办单独记 biz_ref，不污染回执口径。' }),
      h('span', { class: 'grow' }),
      can ? h('button', { class: 'btn primary', text: '发公告', onclick: () => formModal({
        title: '发布赛事公告',
        fields: [
          { name: 'title', label: '标题', required: true },
          { name: 'content', label: '正文', type: 'textarea', required: true },
          { name: 'notice_type', label: '类型', type: 'select', options: () => dopts('ct_notice_type'), value: 'normal' },
          { name: 'level', label: '紧急程度', type: 'select', options: () => dopts('ct_notice_level'), value: 'normal' },
          { name: 'target', label: '下发范围', type: 'select', options: () => dopts('ct_notice_target'), value: 'all', hint: '指定人或指定队伍时，下方填 ID，多个用逗号分隔' },
          { name: 'target_value', label: '定向对象 ID', hint: 'target=member 填会员 ID；target=team 填队伍 ID；target=role 填角色代码' },
          { name: 'need_ack', label: '需要回执确认', type: 'checkbox', value: true },
        ],
        onSubmit: async (v) => {
          if (v.target === 'member' || v.target === 'team') v.target_value = String(v.target_value || '').split(/[,，\s]+/).filter(Boolean).map(Number);
          const r = await api.post(`/contests/${ctx.id}/notices`, v);
          toast(`已推送给 ${r.recipients} 人`, 'ok');
          ctx.reload();
        },
      }) }) : null),
    table([
      { label: '标题', get: (r) => h('div', {}, h('b', { text: r.title }), h('div', { class: 'muted', text: r.content }) ) },
      { label: '类型', get: (r) => r.typeLabel },
      { label: '级别', get: (r) => badge(r.levelLabel, r.level === 'urgent' ? 'danger' : '') },
      { label: '范围', get: (r) => r.targetLabel },
      { label: '回执', get: (r) => `${r.receipt.read}/${r.receipt.total}（${pctv(r.receipt.rate)}）` },
      { label: '发布', get: (r) => h('div', {}, r.publisher, h('div', { class: 'muted', text: r.published_at })) },
      { label: '操作', get: (r) => h('div', { class: 'bar' },
        h('button', { class: 'btn btn-sm', text: '已读名单', onclick: () => readers(r) }),
        can ? h('button', { class: 'btn btn-sm', text: '催办', onclick: async () => { const x = await api.post(`/contest-notices/${r.id}/remind`); toast(`已催办 ${x.reminded} 人`, 'ok'); ctx.reload(); } }) : null) },
    ], rows, { empty: '还没有赛事公告' }),
  ]);
};

/* ------------------------------------------------- ③ 命题 / 评审 / 封存 */

const problemTab = async (ctx) => {
  const [rows, proposers] = await Promise.all([
    api.get(`/contests/${ctx.id}/problems`),
    api.get('/contest-proposers'),
  ]);
  const can = api.can('ct:propose');
  const review = (p) => formModal({
    title: `评审 · ${p.code} ${p.title}`,
    fields: [
      { name: 'verdict', label: '结论', type: 'select', required: true, options: () => dopts('ct_review_verdict') },
      { name: 'score', label: '评分（1-10）', type: 'number', min: 1, max: 10, step: 0.5, value: 8 },
      { name: 'comment', label: '评审意见', type: 'textarea' },
    ],
    onSubmit: async (v) => { await api.post(`/contest-problems/${p.id}/review`, v); toast('评审已记录', 'ok'); ctx.reload(); },
  });
  const act = (label, path, body, okText) => h('button', {
    class: 'btn btn-sm', text: label,
    onclick: () => confirmBox(`确认${label}？`, async () => { const r = await api.post(path, body); toast(okText || '已处理', 'ok'); if (r && r.message) toast(r.message, 'ok'); ctx.reload(); }),
  });
  return h('div', {},
    card('赛题与保密流程', [
      h('div', { class: 'bar', style: 'margin-bottom:12px' },
        h('span', { class: 'note', text: '锁卷要求全卷评审通过；封存后题面/题解引用对无关人员不下发；公开会往题库插一条待审核记录，不直接入库。' }),
        h('span', { class: 'grow' }),
        can && rows.some((r) => r.seal_status !== 'sealed') ? act('整卷封存', `/contests/${ctx.id}/problems/seal-all`, {}, '已锁卷') : null,
        can && rows.some((r) => r.seal_status === 'sealed') ? act('整卷解密', `/contests/${ctx.id}/problems/unseal-all`, {}, '已解密') : null,
        can ? h('button', { class: 'btn primary', text: '征集赛题', onclick: () => formModal({
          title: '新增赛题（只存引用，不存题面正文）',
          fields: [
            { name: 'title', label: '题目名', required: true },
            { name: 'difficulty', label: '难度', type: 'select', options: () => dopts('difficulty'), value: '2' },
            { name: 'knowledge', label: '知识点' },
            { name: 'source', label: '来源', type: 'select', options: () => dopts('ct_problem_source'), value: 'collect' },
            { name: 'proposer_id', label: '命题人', type: 'select', placeholder: '不指定', options: () => Promise.resolve(proposers.map((x) => ({ value: x.id, label: `${x.name}（${x.levelLabel}）` }))) },
            { name: 'statement_ref', label: '题面文档地址' },
            { name: 'solution_ref', label: '题解文档地址' },
          ],
          onSubmit: async (v) => { const r = await api.post(`/contests/${ctx.id}/problems`, v); toast(`已建题 ${r.code}`, 'ok'); ctx.reload(); },
        }) }) : null),
      table([
        { label: '题号', get: (r) => h('b', { text: r.code }) },
        { label: '题目', get: (r) => r.title },
        { label: '难度', get: (r) => r.difficultyLabel },
        { label: '状态', get: (r) => statusBadge(r.status, r.statusLabel) },
        { label: '封存', get: (r) => badge(r.sealLabel, r.seal_status === 'sealed' ? 'danger' : r.seal_status === 'decrypted' ? 'ok' : '') },
        { label: '题面', get: (r) => (r.statementVisible ? (r.statement_ref ? h('a', { href: r.statement_ref, target: '_blank', text: '文档' }) : h('span', { class: 'muted', text: '未填' })) : h('span', { class: 'tag danger', text: '🔒 保密中' })) },
        { label: '评审', get: (r) => r.reviewCount + ' 次' },
        { label: '命题人', get: (r) => r.proposer_name },
        { label: '操作', get: (r) => h('div', { class: 'bar' },
          can ? h('button', { class: 'btn btn-sm', text: '评审', onclick: () => review(r) }) : null,
          can && r.status !== 'sealed' ? act('封存', `/contest-problems/${r.id}/seal`, {}, '已封存') : null,
          can && r.seal_status === 'sealed' ? act('解密', `/contest-problems/${r.id}/unseal`, {}, '已解密') : null,
          can ? act('公开回流', `/contest-problems/${r.id}/publish`, {}, '已公开并回流题库') : null) },
      ], rows, { empty: '还没有赛题' }),
    ]),
    card('命题人库', [
      h('div', { class: 'bar', style: 'margin-bottom:12px' }, h('span', { class: 'grow' }),
        can ? h('button', { class: 'btn', text: '登记命题人', onclick: () => formModal({
          title: '登记命题人',
          fields: [
            { name: 'member_id', label: '命题人', type: 'select', required: true, options: () => memberOpts() },
            { name: 'expertise', label: '擅长方向' },
            { name: 'level', label: '等级', type: 'select', options: () => dopts('ct_proposer_level'), value: 'normal' },
            { name: 'contact', label: '联系方式' },
            { name: 'nda_signed', label: '已签保密协议', type: 'checkbox', value: true },
          ],
          onSubmit: async (v) => { await api.post('/contest-proposers', v); toast('已登记', 'ok'); ctx.reload(); },
        }) }) : null),
      table([
        { label: '会员号', get: (r) => r.code },
        { label: '姓名', get: (r) => r.name },
        { label: '等级', get: (r) => r.levelLabel },
        { label: '方向', get: (r) => r.expertise },
        { label: '保密协议', get: (r) => badge(r.nda_signed ? '已签' : '未签', r.nda_signed ? 'ok' : 'warn') },
        { label: '采用题数', get: (r) => r.credit_count },
      ], proposers, { empty: '命题人库为空' }),
    ]));
};

/* ---------------------------------------------------------- ④ 角色排班 */

const roleTab = async (ctx) => {
  const d = await api.get(`/contests/${ctx.id}/roles`);
  const can = api.can('ct:role');
  const roles = await dopts('ct_role_type');
  const statuses = await dopts('ct_role_status');
  return card('赛事角色与人员排班', [
    h('div', { class: 'bar', style: 'margin-bottom:12px' },
      (d.summary || []).map((s) => badge(`${s.roleLabel} ${s.count}`)),
      h('span', { class: 'grow' }),
      can ? h('button', { class: 'btn primary', text: '排班', onclick: () => formModal({
        title: '新增排班',
        fields: [
          { name: 'member_id', label: '会员', type: 'select', required: true, options: () => memberOpts() },
          { name: 'role', label: '角色', type: 'select', required: true, options: roles },
          { name: 'duty_date', label: '值班日期', type: 'date', value: today() },
          { name: 'slot', label: '时段', type: 'select', options: () => dopts('ct_role_slot') },
          { name: 'station', label: '岗位位置' },
          { name: 'contact', label: '现场联系方式' },
        ],
        onSubmit: async (v) => { await api.post(`/contests/${ctx.id}/roles`, v); toast('已排班', 'ok'); ctx.reload(); },
      }) }) : null),
    table([
      { label: '姓名', get: (r) => `${r.name || '-'}（${r.code || '-'}）` },
      { label: '角色', get: (r) => r.roleLabel },
      { label: '日期', get: (r) => r.duty_date },
      { label: '时段', get: (r) => r.slotLabel || r.slot },
      { label: '岗位', get: (r) => r.station },
      { label: '状态', get: (r) => statusBadge(r.status, r.statusLabel) },
      { label: '操作', get: (r) => h('div', { class: 'bar' },
        can ? h('button', { class: 'btn btn-sm', text: '改状态', onclick: () => formModal({
          title: '调整排班状态',
          fields: [{ name: 'status', label: '状态', type: 'select', options: statuses, value: r.status }],
          onSubmit: async (v) => { await api.patch(`/contest-roles/${r.id}`, v); toast('已更新', 'ok'); ctx.reload(); },
        }) }) : null,
        can ? h('button', { class: 'btn btn-sm danger', text: '删除', onclick: () => confirmBox('确认删除这条排班？', async () => { await api.del(`/contest-roles/${r.id}`); toast('已删除', 'ok'); ctx.reload(); }) }) : null) },
    ], d.list, { empty: '还没有排班记录' }),
  ]);
};

/* ---------------------------------------------------------- ⑤ 奖项评定 */

const awardTab = async (ctx) => {
  const [ruleData, awards] = await Promise.all([
    api.get(`/contests/${ctx.id}/award-rule`),
    api.get(`/contests/${ctx.id}/awards`),
  ]);
  const r = ruleData.rule;
  const can = api.can('ct:award');
  return h('div', {},
    card('获奖比例规则', [
      kv([
        ['参赛队伍/成绩数', String(ruleData.teamCount)],
        ['金奖比例', pctv((r.gold_ratio || 0) * 100)],
        ['银奖比例', pctv((r.silver_ratio || 0) * 100)],
        ['铜奖比例', pctv((r.bronze_ratio || 0) * 100)],
        ['优秀奖比例', pctv((r.honorable_ratio || 0) * 100)],
        ['起评队数', String(r.min_teams)],
        ['奖项上限', Number(r.max_award) ? String(r.max_award) : '不限'],
        ['综测加分', `金 ${r.score_gold} / 银 ${r.score_silver} / 铜 ${r.score_bronze}`],
      ]),
      h('div', { class: 'bar', style: 'margin-top:12px' },
        can ? h('button', { class: 'btn', text: '修改规则', onclick: () => formModal({
          title: '获奖比例（0-1 之间，合计不超过 1）',
          fields: [
            { name: 'gold_ratio', label: '金奖比例', type: 'number', step: 0.05, min: 0, max: 1, value: r.gold_ratio },
            { name: 'silver_ratio', label: '银奖比例', type: 'number', step: 0.05, min: 0, max: 1, value: r.silver_ratio },
            { name: 'bronze_ratio', label: '铜奖比例', type: 'number', step: 0.05, min: 0, max: 1, value: r.bronze_ratio },
            { name: 'honorable_ratio', label: '优秀奖比例', type: 'number', step: 0.05, min: 0, max: 1, value: r.honorable_ratio },
            { name: 'min_teams', label: '起评队数', type: 'number', value: r.min_teams },
            { name: 'max_award', label: '奖项上限（0 不限）', type: 'number', value: r.max_award },
            { name: 'score_gold', label: '金奖加分', type: 'number', value: r.score_gold },
            { name: 'score_silver', label: '银奖加分', type: 'number', value: r.score_silver },
            { name: 'score_bronze', label: '铜奖加分', type: 'number', value: r.score_bronze },
          ],
          onSubmit: async (v) => { await api.req('PUT', `/contests/${ctx.id}/award-rule`, v); toast('规则已保存', 'ok'); ctx.reload(); },
        }) }) : null,
        can ? h('button', { class: 'btn primary', text: '按比例评奖', onclick: () => confirmBox('按当前规则重算奖项，并给获奖人写一条综测加分（重复执行不会重复写）？', async () => {
          const x = await api.post(`/contests/${ctx.id}/awards/compute`);
          toast(`评出 ${x.awarded} 项，新写 ${x.rewards} 条奖惩`, 'ok');
          ctx.reload();
        }) }) : null),
    ]),
    card('获奖名单', table([
      { label: '名次', get: (a) => a.rank_no, align: 'right' },
      { label: '队伍/选手', get: (a) => a.team_name || a.member_name },
      { label: '过题', get: (a) => a.solved_count, align: 'right' },
      { label: '罚时', get: (a) => a.penalty, align: 'right' },
      { label: '奖次', get: (a) => badge(a.medalLabel, a.medal === 'gold' ? 'warn' : a.medal === 'silver' ? 'info' : a.medal === 'bronze' ? 'ok' : '') },
      { label: '来源', get: (a) => (a.award_source === 'rule' ? '按规则自动' : a.award_source || '人工') },
      { label: '证书', get: (a) => (a.cert_id ? badge('已签发', 'ok') : '-') },
    ], awards, { empty: '还没有成绩记录' })));
};

/* ------------------------------------------------------- ⑥ 公示与异议 */

const publicityTab = async (ctx) => {
  const [pubs, objs] = await Promise.all([
    api.get(`/contests/${ctx.id}/publicity`),
    api.get(`/contests/${ctx.id}/objections`),
  ]);
  const can = api.can('ct:publicity');
  const handle = (o) => formModal({
    title: '处理异议',
    fields: [
      { name: 'status', label: '结论', type: 'select', required: true, options: () => dopts('ct_objection_status').then((x) => x.filter((y) => ['accepted', 'rejected'].includes(y.value))) },
      { name: 'note', label: '处理说明', type: 'textarea', required: true },
    ],
    onSubmit: async (v) => { await api.post(`/contest-objections/${o.id}/handle`, v); toast('已处理并通知提出人', 'ok'); ctx.reload(); },
  });
  return h('div', {},
    card('成绩公示', [
      h('div', { class: 'bar', style: 'margin-bottom:12px' },
        h('span', { class: 'note', text: '公示期内可受理异议；有未处理异议时不能定稿，定稿后成绩再变必须重新公示。' }),
        h('span', { class: 'grow' }),
        can ? h('button', { class: 'btn primary', text: '开启公示', onclick: () => formModal({
          title: '开启成绩公示',
          fields: [
            { name: 'hours', label: '公示时长（小时）', type: 'number', value: 24 },
            { name: 'scope', label: '公示范围', type: 'select', options: () => dopts('ct_publicity_scope'), value: 'both' },
          ],
          onSubmit: async (v) => { const x = await api.post(`/contests/${ctx.id}/publicity/open`, v); toast(`已公示，通知 ${x.recipients} 人`, 'ok'); ctx.reload(); },
        }) }) : null),
      table([
        { label: '公示期', get: (p) => h('div', {}, `${p.start_at}`, h('div', { class: 'muted', text: '至 ' + p.end_at })) },
        { label: '范围', get: (p) => p.scopeLabel },
        { label: '状态', get: (p) => statusBadge(p.status, p.statusLabel) },
        { label: '异议', get: (p) => `${p.objections} 条（待处理 ${p.pending}）` },
        { label: '发布', get: (p) => p.publisher },
        { label: '操作', get: (p) => h('div', { class: 'bar' },
          can && p.status === 'open' ? h('button', { class: 'btn btn-sm', text: '截止', onclick: () => confirmBox('截止后不再受理新异议？', async () => { await api.post(`/contest-publicity/${p.id}/close`); toast('已截止', 'ok'); ctx.reload(); }) }) : null,
          can && p.status !== 'locked' ? h('button', { class: 'btn btn-sm', text: '定稿', onclick: () => confirmBox('定稿后快照锁定，确认？', async () => { await api.post(`/contest-publicity/${p.id}/lock`); toast('已定稿', 'ok'); ctx.reload(); }) }) : null) },
      ], pubs, { empty: '还没有公示记录' }),
    ]),
    card('成绩异议', table([
      { label: '提出人', get: (o) => o.member_name || o.team_name },
      { label: '理由', get: (o) => h('div', {}, o.reason, h('div', { class: 'muted', text: o.handle_note || '' })) },
      { label: '状态', get: (o) => statusBadge(o.status, o.statusLabel) },
      { label: '处理人', get: (o) => o.handler },
      { label: '操作', get: (o) => (o.status === 'pending' && can ? h('button', { class: 'btn btn-sm primary', text: '处理', onclick: () => handle(o) }) : '-') },
    ], objs, { empty: '没有异议记录' })));
};

/* ------------------------------------------------------- ⑦ 证书与核验 */

const certTab = async (ctx) => {
  const rows = await api.get(`/contests/${ctx.id}/certs`);
  const can = api.can('ct:cert');
  const vbox = h('div', { class: 'note', text: '输入证书编号或校验码查询（该接口免登录，扫码同样走它）。' });
  const codeInput = h('input', { placeholder: '如 CTC003-001 或 A1B2C3D4', style: 'width:280px' });
  const result = h('div');
  const doVerify = async () => {
    clear(result);
    const code = codeInput.value.trim();
    if (!code) return;
    try {
      const d = await api.get(`/certs/verify/${encodeURIComponent(code)}`);
      result.appendChild(h('div', { class: 'card', style: 'margin-top:10px;padding:12px' },
        h('div', {}, badge(d.valid ? '证书有效' : '无效/已撤销', d.valid ? 'ok' : 'danger')),
        kv([['证书编号', d.certNo || '-'], ['奖次', d.award || '-'], ['赛事', d.contest || '-'], ['获奖人', d.member || '-'], ['队伍', d.team || '-'], ['签发时间', d.issuedAt || '-']]),
        h('div', { class: 'note', text: d.message || '' })));
    } catch (e) { result.appendChild(h('div', { class: 'empty', text: '查询失败：' + e.message })); }
  };
  return h('div', {},
    card('获奖证书', [
      h('div', { class: 'bar', style: 'margin-bottom:12px' },
        can ? h('button', { class: 'btn primary', text: '按获奖名单签发', onclick: () => confirmBox('给所有获奖记录签发证书（已有的会跳过）？', async () => {
          const x = await api.post(`/contests/${ctx.id}/certs/issue`);
          toast(`新签 ${x.issued} 张，跳过 ${x.skipped} 张`, 'ok');
          ctx.reload();
        }) }) : null,
        h('span', { class: 'grow' }),
        h('span', { class: 'note', text: '证书只做编号 + 校验码，不含电子签章。' })),
      table([
        { label: '证书编号', get: (c) => h('b', { text: c.cert_no }) },
        { label: '校验码', get: (c) => c.verify_code },
        { label: '获奖人', get: (c) => c.member_name },
        { label: '奖次', get: (c) => c.awardLabel },
        { label: '状态', get: (c) => statusBadge(c.status, c.statusLabel) },
        { label: '下载次数', get: (c) => c.download_count, align: 'right' },
        { label: '操作', get: (c) => h('div', { class: 'bar' },
          h('button', { class: 'btn btn-sm', text: '下载信息', onclick: async () => {
            const x = await api.post(`/contest-certs/${c.id}/download`);
            modal({ title: '证书下载', body: h('div', {}, kv([['证书编号', x.certNo], ['奖次', x.award], ['核验码', x.verifyCode], ['核验地址', x.verifyUrl], ['二维码载荷', x.qrPayload]]), h('div', { class: 'note', text: x.note })) });
          } }),
          can ? h('button', { class: 'btn btn-sm danger', text: '撤销', onclick: () => formModal({
            title: '撤销证书',
            fields: [{ name: 'reason', label: '原因', required: true, value: '赛事结果调整' }],
            onSubmit: async (v) => { await api.post(`/contest-certs/${c.id}/revoke`, v); toast('已撤销', 'ok'); ctx.reload(); },
          }) }) : null) },
      ], rows, { empty: '还没有证书，先评奖再签发' }),
    ]),
    card('在线核验', [
      h('div', { class: 'bar' }, codeInput, h('button', { class: 'btn', text: '核验', onclick: doVerify })),
      vbox, result,
    ]));
};

/* ------------------------------------------------------------ ⑧ 赛事模板 */

const templateTab = async (ctx) => {
  const rows = await api.get('/contest-templates');
  const can = api.can('ct:template');
  return card('赛事模板', [
    h('div', { class: 'bar', style: 'margin-bottom:12px' },
      h('span', { class: 'note', text: '模板保存类型、赛程天数、奖项规则、赛题数与岗位计划；套用时按新开始日期顺延。' }),
      h('span', { class: 'grow' }),
      can ? h('button', { class: 'btn', text: '当前赛事另存为模板', onclick: () => formModal({
        title: '另存为模板',
        fields: [{ name: 'name', label: '模板名称', required: true }, { name: 'note', label: '备注' }],
        onSubmit: async (v) => { await api.post(`/contests/${ctx.id}/save-template`, v); toast('模板已保存', 'ok'); ctx.reload(); },
      }) }) : null),
    table([
      { label: '模板名称', get: (t) => h('b', { text: t.name }) },
      { label: '类型', get: (t) => t.typeLabel },
      { label: '条目数', get: (t) => t.item_count, align: 'right' },
      { label: '赛程天数', get: (t) => t.payload && t.payload.duration_days },
      { label: '用过次数', get: (t) => t.used_count, align: 'right' },
      { label: '来源赛事', get: (t) => t.from_contest_id },
      { label: '操作', get: (t) => h('div', { class: 'bar' },
        api.can('ct:create') ? h('button', { class: 'btn btn-sm primary', text: '套用建赛', onclick: () => formModal({
          title: '用模板新建赛事',
          fields: [
            { name: 'name', label: '新赛事名称', required: true, value: t.name + '（副本）' },
            { name: 'start_date', label: '开始日期', type: 'date', required: true, value: today() },
            { name: 'reg_days', label: '报名提前天数', type: 'number', value: 14 },
          ],
          onSubmit: async (v) => { const x = await api.post(`/contest-templates/${t.id}/apply`, v); toast(`已建赛 #${x.contestId}，${x.startDate} ~ ${x.endDate}`, 'ok'); ctx.reload(); },
        }) }) : null,
        can ? h('button', { class: 'btn btn-sm danger', text: '删除', onclick: () => confirmBox('确认删除该模板？', async () => { await api.del(`/contest-templates/${t.id}`); toast('已删除', 'ok'); ctx.reload(); }) }) : null) },
    ], rows, { empty: '还没有模板' }),
  ]);
};

/* ------------------------------------------------------------ ⑨ 赛中工单 */

const issueTab = async (ctx) => {
  const rows = await api.get(`/contests/${ctx.id}/issues`);
  const can = api.can('ct:issue');
  const handle = (x, status) => formModal({
    title: status === 'checking' ? '受理工单' : status === 'resolved' ? '办结工单' : '驳回工单',
    fields: [{ name: 'resolution', label: '处置结论', type: 'textarea', required: status !== 'checking' }],
    onSubmit: async (v) => { await api.post(`/contest-issues/${x.id}/handle`, { status, ...v }); toast('已处理', 'ok'); ctx.reload(); },
  });
  return card('赛中异常与重判工单', [
    h('div', { class: 'bar', style: 'margin-bottom:12px' },
      h('span', { class: 'note', text: '提交丢失、评测异常、环境故障等都可走工单，处置结论必填并回通知提出人。' }),
      h('span', { class: 'grow' }),
      h('button', { class: 'btn primary', text: '提工单', onclick: () => formModal({
        title: '提交异常工单',
        fields: [
          { name: 'title', label: '标题', required: true },
          { name: 'issue_type', label: '类型', type: 'select', options: () => dopts('ct_issue_type'), value: 'other' },
          { name: 'problem_code', label: '涉及题号' },
          { name: 'description', label: '情况说明', type: 'textarea' },
          { name: 'evidence', label: '截图/日志链接' },
        ],
        onSubmit: async (v) => { await api.post(`/contests/${ctx.id}/issues`, v); toast('已提交', 'ok'); ctx.reload(); },
      }) })),
    table([
      { label: '标题', get: (x) => h('div', {}, h('b', { text: x.title }), h('div', { class: 'muted', text: x.description || '' })) },
      { label: '类型', get: (x) => x.typeLabel },
      { label: '提出人', get: (x) => x.member_name || x.team_name },
      { label: '状态', get: (x) => statusBadge(x.status, x.statusLabel) },
      { label: '结论', get: (x) => x.resolution },
      { label: '操作', get: (x) => (can && x.status !== 'resolved' && x.status !== 'rejected'
        ? h('div', { class: 'bar' },
          h('button', { class: 'btn btn-sm', text: '受理', onclick: () => handle(x, 'checking') }),
          h('button', { class: 'btn btn-sm primary', text: '办结', onclick: () => handle(x, 'resolved') }),
          h('button', { class: 'btn btn-sm', text: '驳回', onclick: () => handle(x, 'rejected') }))
        : '-') },
    ], rows, { empty: '没有工单记录' }),
  ]);
};

/* ----------------------------------------------------------- ⑩ 现场签到 */

const checkinTab = async (ctx) => {
  const [stats, roster] = await Promise.all([
    api.get(`/contests/${ctx.id}/checkin/stats`),
    api.get(`/contests/${ctx.id}/checkin`),
  ]);
  const can = api.can('ct:checkin');
  const code = roster.code;
  return h('div', {},
    statCards([
      { k: '应到', v: stats.expect },
      { k: '实到', v: stats.checked },
      { k: '出勤率', v: pctv(stats.rate) },
      { k: '迟到', v: stats.late },
      { k: '请假', v: stats.leave },
      { k: '未到', v: stats.unchecked },
      { k: '非报名到场', v: stats.outside || 0 },
    ]),
    card('签到码', [
      h('div', { class: 'bar' },
        code ? h('div', {}, '当前有效签到码：', h('b', { style: 'font-size:20px;letter-spacing:4px', text: code.code }), h('span', { class: 'muted', text: `　到期 ${code.expire_at}　已用 ${code.used_count || 0} 次` }))
          : h('span', { class: 'muted', text: '当前没有有效签到码' }),
        h('span', { class: 'grow' }),
        can ? h('button', { class: 'btn primary', text: '生成签到码', onclick: () => formModal({
          title: '生成签到码',
          fields: [{ name: 'minutes', label: '有效期（分钟）', type: 'number', value: 30 }],
          onSubmit: async (v) => { const x = await api.post(`/contests/${ctx.id}/checkin/code`, v); toast(`签到码 ${x.code}，${x.minutes} 分钟内有效`, 'ok'); ctx.reload(); },
        }) }) : null,
        can ? h('button', { class: 'btn', text: '人工补签', onclick: () => formModal({
          title: '人工补签',
          fields: [
            { name: 'member_id', label: '会员', type: 'select', required: true, options: () => memberOpts() },
            { name: 'status', label: '状态', type: 'select', options: () => dopts('checkin_status'), value: 'present' },
            { name: 'station', label: '地点/岗位' },
            { name: 'remark', label: '备注' },
          ],
          onSubmit: async (v) => { await api.post(`/contests/${ctx.id}/checkin`, v); toast('已补签', 'ok'); ctx.reload(); },
        }) }) : null),
      h('div', { class: 'note', style: 'margin-top:8px', text: '学员在小程序/页面输入 6 位签到码自助签到；没有码时只有工作人员能补签。' }),
    ]),
    card('签到花名册', table([
      { label: '会员号', get: (r) => r.code },
      { label: '姓名', get: (r) => r.name },
      { label: '队伍', get: (r) => r.team_name },
      { label: '状态', get: (r) => badge(r.statusLabel, r.status === 'present' ? 'ok' : r.status === 'late' ? 'warn' : r.status ? 'danger' : '') },
      { label: '签到时间', get: (r) => r.checked_at },
      { label: '方式', get: (r) => (r.method === 'code' ? '签到码' : r.method === 'manual' ? '人工' : r.method) },
      { label: '操作人', get: (r) => r.operator },
    ], roster.list, { empty: '还没有报名人员' })));
};

/* --------------------------------------------------------------- ⑪ 滚榜 */

const boardTab = async (ctx) => {
  const d = await api.get(`/contests/${ctx.id}/board`);
  const can = api.can('ct:board');
  const act = (label, path, body, confirmText) => h('button', {
    class: 'btn', text: label,
    onclick: () => (confirmText ? confirmBox(confirmText, async () => { await api.post(path, body); toast('已执行', 'ok'); ctx.reload(); })
      : (async () => { await api.post(path, body); toast('已执行', 'ok'); ctx.reload(); })()),
  });
  return card('滚榜', [
    h('div', { class: 'bar', style: 'margin-bottom:12px' },
      badge('当前状态：' + d.stateLabel, d.state === 'final' ? 'ok' : d.state === 'frozen' ? 'warn' : 'info')),
    h('div', { class: 'bar', style: 'margin-bottom:12px' },
      can ? act('开启实时榜', `/contests/${ctx.id}/board/start`) : null,
      can ? act('封榜', `/contests/${ctx.id}/board/freeze`, {}, '封榜后榜单停止更新，确认？') : null,
      can ? h('button', { class: 'btn primary', text: '解锁一档', onclick: async () => { const x = await api.post(`/contests/${ctx.id}/board/reveal`, { step: 1 }); toast(`已解锁 ${x.revealed}/${x.total}`, 'ok'); ctx.reload(); } }) : null,
      can ? act(d.publicRank ? '关闭公开展示' : '公开展示', `/contests/${ctx.id}/board/public`, { visible: !d.publicRank }) : null,
      h('span', { class: 'grow' }),
      h('span', { class: 'muted', text: `已解锁 ${d.revealed}/${d.total} 档${d.freezeAt ? ' · 封榜于 ' + d.freezeAt : ''}` })),
    table([
      { label: '名次', get: (r) => r.rank, align: 'right' },
      { label: '队伍/选手', get: (r) => r.team },
      { label: '过题', get: (r) => r.solved, align: 'right' },
      { label: '罚时', get: (r) => r.penalty, align: 'right' },
      { label: '奖次', get: (r) => r.medal },
      { label: '揭晓', get: (r) => badge(r.revealed ? '已揭晓' : '待揭晓', r.revealed ? 'ok' : '') },
    ], d.list, { empty: '该赛事还没有成绩' }),
  ]);
};

/* --------------------------------------------------------------- ⑫ 查重 */

const similarityTab = async (ctx) => {
  const rows = await api.get(`/contests/${ctx.id}/similarity`);
  const can = api.can('ct:sim');
  return card('代码查重结果', [
    h('div', { class: 'bar', style: 'margin-bottom:12px' },
      h('span', { class: 'note', text: '系统不做查重算法，只接收外部工具（MOSS 等）的结果，人工裁定后归档；相似度 ≥ 阈值自动标高危。' }),
      h('span', { class: 'grow' }),
      can ? h('button', { class: 'btn primary', text: '导入结果', onclick: () => formModal({
        title: '导入查重结果',
        wide: true,
        fields: [
          { name: 'threshold', label: '高危阈值（0-1）', type: 'number', step: 0.01, value: 0.85 },
          { name: 'tool', label: '查重工具', value: 'MOSS' },
          { name: 'rows', label: '结果明细（JSON 数组）', type: 'json', required: true, value: [{ team_a_id: 1, team_b_id: 2, problem_code: 'A', similarity: 0.93 }] },
        ],
        onSubmit: async (v) => { const x = await api.post(`/contests/${ctx.id}/similarity/import`, v); toast(`导入 ${x.imported} 条，高危 ${x.high} 条`, 'ok'); ctx.reload(); },
      }) }) : null),
    table([
      { label: '相似度', get: (r) => badge(pctv(r.percent), r.percent >= 85 ? 'danger' : r.percent >= 60 ? 'warn' : 'ok') },
      { label: '题号', get: (r) => r.problem_code },
      { label: 'A 方', get: (r) => r.team_a_name || r.member_a_name },
      { label: 'B 方', get: (r) => r.team_b_name || r.member_b_name },
      { label: '工具', get: (r) => r.tool },
      { label: '结论', get: (r) => statusBadge(r.verdict, r.verdictLabel) },
      { label: '裁定说明', get: (r) => r.handle_note },
      { label: '操作', get: (r) => (can && r.verdict === 'pending'
        ? h('div', { class: 'bar' },
          h('button', { class: 'btn btn-sm primary', text: '认定雷同', onclick: () => formModal({
            title: '认定雷同',
            fields: [{ name: 'note', label: '处理说明', type: 'textarea', required: true }],
            onSubmit: async (v) => { await api.post(`/contest-similarity/${r.id}/handle`, { verdict: 'accepted', ...v }); toast('已认定', 'ok'); ctx.reload(); },
          }) }),
          h('button', { class: 'btn btn-sm', text: '排除', onclick: () => formModal({
            title: '排除嫌疑',
            fields: [{ name: 'note', label: '说明', type: 'textarea' }],
            onSubmit: async (v) => { await api.post(`/contest-similarity/${r.id}/handle`, { verdict: 'rejected', ...v }); toast('已排除', 'ok'); ctx.reload(); },
          }) }))
        : '-') },
    ], rows, { empty: '还没有查重记录' }),
  ]);
};

/* ------------------------------------------------------- ⑬ 我的赛事（学员视角） */

const mineTab = async (ctx) => {
  const me = api.store.me || {};
  const meId = me.memberId;
  const [notices, roles, pubs, roster, objs] = await Promise.all([
    api.get('/my/contest-notices?page=1&size=50'),
    api.get('/my/contest-roles').catch(() => []),
    api.get(`/contests/${ctx.id}/publicity`).catch(() => []),
    api.get(`/contests/${ctx.id}/checkin`).catch(() => ({ list: [], code: null })),
    api.get(`/contests/${ctx.id}/objections`).catch(() => []),
  ]);
  const myObjs = (objs || []).filter((o) => o.member_id === meId);
  const mine = (roster.list || []).find((r) => r.member_id === meId);
  const openPub = (pubs || []).find((p) => p.status === 'open');
  const pending = (notices.list || []).filter((n) => n.need_ack && !n.is_read);
  return h('div', {},
    card('我的赛事待办', [
      h('div', { class: 'bar', style: 'margin-bottom:12px' },
        h('span', { class: 'note', text: '这一页是学员视角：收到的赛事通知、我的值班岗位、现场签到与成绩异议，都在自己账号下完成，不需要管理权限。' }),
        h('span', { class: 'grow' }),
        badge(`待回执 ${pending.length}`, pending.length ? 'warn' : 'ok'),
        badge(`我的岗位 ${roles.length}`),
        badge(mine && mine.status ? `已签到（${mine.statusLabel}）` : '未签到', mine && mine.status ? 'ok' : 'danger')),
      statCards([
        { k: '收到通知', v: notices.count || 0 },
        { k: '未读', v: notices.unread || 0 },
        { k: '我的岗位', v: roles.length },
        { k: '公示状态', v: openPub ? '异议期中' : '无进行中的公示' },
      ]),
    ]),
    card('我的签到', [
      h('div', { class: 'bar', style: 'margin-bottom:12px' },
        h('span', { class: 'note', text: mine ? `当前状态：${mine.statusLabel}${mine.checked_at ? ' · ' + mine.checked_at : ''}${mine.operator ? ' · 经办 ' + mine.operator : ''}` : '这场比赛的名单里还没有你（未报名或不在队内）。' }),
        h('span', { class: 'grow' }),
        h('button', { class: 'btn primary', text: '我有签到码', onclick: () => formModal({
          title: '凭签到码签到',
          desc: roster.code ? `现场有效码有效期至 ${roster.code.expire_at}` : '若现场没发码，请联系签到组人工补签。',
          fields: [{ name: 'code', label: '签到码（6 位）', required: true }],
          onSubmit: async (v) => {
            const r = await api.post(`/contests/${ctx.id}/checkin`, v);
            toast(r.duplicated ? `你今天已经签过（${r.status}）` : `签到成功：${api.dictLabel('checkin_status', r.status)}`, r.duplicated ? 'warn' : 'ok');
            ctx.reload();
          },
        }) })),
    ]),
    card('成绩公示与异议', [
      h('div', { class: 'bar', style: 'margin-bottom:12px' },
        h('span', { class: 'note', text: openPub ? `本轮公示 ${openPub.start_at} ~ ${openPub.end_at}，截止前可提交一次异议，处理结果会站内信通知你。` : '当前没有进行中的成绩公示；公示开启后这里会出现「提出异议」按钮。' }),
        h('span', { class: 'grow' }),
        openPub ? h('button', { class: 'btn primary', text: '提出异议', onclick: () => formModal({
          title: '对成绩提出异议',
          desc: '请写清题号/名次与依据（例如罚时计算、提交时间），至少 5 个字；同一时间只能有一条待处理异议。',
          fields: [
            { name: 'reason', label: '异议说明', type: 'textarea', required: true },
            { name: 'evidence', label: '佐证材料链接（可选）' },
          ],
          onSubmit: async (v) => { await api.post(`/contest-publicity/${openPub.id}/objections`, v); toast('已提交，等待复核', 'ok'); ctx.reload(); },
        }) }) : null),
      table([
        { label: '公示期', get: (p) => `${p.start_at} ~ ${p.end_at}` },
        { label: '范围', get: (p) => p.scopeLabel },
        { label: '状态', get: (p) => statusBadge(p.status, p.statusLabel) },
        { label: '异议', get: (p) => `${p.objections || 0} 条（待处理 ${p.pending || 0}）` },
        { label: '发布', get: (p) => p.publisher || '-' },
      ], pubs || [], { empty: '这场比赛还没有公示过成绩' }),
      myObjs.length ? table([
        { label: '我提的异议', get: (o) => o.reason },
        { label: '状态', get: (o) => statusBadge(o.status, o.statusLabel) },
        { label: '处理人', get: (o) => o.handler || '-' },
        { label: '处理说明', get: (o) => o.handle_note || h('span', { class: 'muted', text: '等待复核' }) },
      ], myObjs, { empty: '' }) : h('div', { class: 'note', text: '你在这场赛事还没有提出过异议。' }),
    ]),
    card('我的通知与回执', table([
      { label: '标题', get: (n) => h('div', {}, h('b', { text: n.title }), h('div', { class: 'muted', text: n.content })) },
      { label: '级别', get: (n) => badge(n.levelLabel || '普通', n.level === 'urgent' ? 'danger' : 'info') },
      { label: '发布', get: (n) => `${n.publisher || '-'} · ${n.published_at || ''}` },
      { label: '状态', get: (n) => n.is_read ? h('span', { class: 'tag ok', text: '已读' }) : h('span', { class: 'tag warn', text: '未读' }) },
      { label: '操作', get: (n) => (n.need_ack && !n.is_read ? h('button', { class: 'btn btn-sm primary', text: '确认已读', onclick: async () => { const r = await api.post(`/contest-notices/${n.notice_id}/ack`, {}); toast(r.message || '已回执', 'ok'); ctx.reload(); } }) : '-') },
    ], notices.list || [], { empty: '没有收到赛事通知' })),
    card('我的值班岗位', table([
      { label: '赛事', get: (r) => r.contest_name },
      { label: '岗位', get: (r) => r.roleLabel },
      { label: '时间', get: (r) => `${r.duty_date || '-'} ${r.slotLabel || ''}` },
      { label: '地点', get: (r) => r.station || r.location || '-' },
      { label: '状态', get: (r) => statusBadge(r.status, r.statusLabel) },
      { label: '操作', get: (r) => (api.can('ct:role') && r.status === 'assigned'
        ? h('button', { class: 'btn btn-sm', text: '确认到岗', onclick: async () => { await api.patch(`/contest-roles/${r.id}`, { status: 'confirmed' }); toast('已确认', 'ok'); ctx.reload(); } })
        : '-') },
    ], roles || [], { empty: '没有被排到赛事岗位' })),
  );
};

export default { contestgov };
