/**
 * 性格与协作偏好管理台 #/mbtigov
 * 对应学习通主题讨论 10「10、MBTI 管理」44 条回复（第 44~1 楼）收敛出的功能，
 * 后端 src/modules/mbtigov.js，接口前缀 /api/mbtigov，迁移 src/migrations/011_mbti.sql。
 *
 * 命名口径（11/19/32 楼）：子系统不叫「MBTI 管理」，叫「性格与协作偏好管理」；
 * MBTI 只是可选量表之一，后续可扩展其他模型。
 *
 *   ① 概览与边界：覆盖率、待测、暂缓清单、与队员/队伍/训练/集训的只读边界
 *   ② 量表与题库：量表来源说明、发布、题目与维度、选项分值
 *   ③ 在线测评：开始/继续、进度暂存、逐题作答、提交判型、重测冷却与教练窗口
 *   ④ 结果与档案：结果详情、四维得分、标准解读、报告导出、档案版本留痕
 *   ⑤ 团队参考：团队画像、两两互补、协作建议（仅教练/队长）
 *   ⑥ 协作反馈：赛后互评、标签、汇总（验证互补建议，为权重提供依据）
 *   ⑦ 通知与统计：批量催办、完成率、类型分布、权重规则（能力为主、性格为辅）
 *
 * 权限显隐：mb:read 可看自己的；mb:write 维护量表；mb:assess 代建/作废/重建；
 * mb:profile 档案修订；mb:team 团队画像与配对；mb:notify 通知；mb:export 导出；mb:admin 规则。
 * 结果默认仅本人可见详情，队长/教练只看类型结论；测评自愿、可跳过、结果不进考核。
 */
import * as api from '../api.js';
import { h, clear, card, table, badge, statusBadge, kv, modal, formModal, confirmBox, toast, statCards, barList } from '../ui.js';

const can = api.can;
const num = (v) => (v === null || v === undefined || v === '' ? 0 : Number(v));
const btn = (text, cls, fn, cond) => (cond === false ? null : h('button', { class: 'btn btn-sm ' + (cls || ''), text, onclick: fn }));
const fmtDate = (s) => (s ? String(s).slice(0, 10) : '-');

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
    api.get('/mbtigov/overview'), api.get('/mbtigov/defer'), api.get('/mbtigov/boundary'),
  ]);
  const st = ov.stats || {};
  const td = ov.todo || {};
  const mine = ov.mine || {};
  const profile = mine.profile || null;
  return h('div', {},
    statCards([
      { k: '我的类型', v: profile?.type_code || '未测评', t: profile ? `档案 v${profile.version || 1} · 更新 ${fmtDate(profile.updated_at)}` : '自愿参与，可跳过' },
      { k: '已完成测评', v: st.scored || 0, t: `总测评 ${st.tests || 0} / 草稿 ${td.draft || 0}` },
      { k: '性格档案', v: st.profiles || 0, t: `待建档 ${td.untyped || 0}` },
      { k: '团队画像', v: st.teams || 0, t: `风险队伍 ${td.riskTeams || 0}`, tone: (td.riskTeams || 0) > 0 ? 'danger' : '' },
      { k: '协作反馈', v: st.feedbacks || 0, t: '赛后互评' },
      { k: '测评通知', v: st.notices || 0, t: `待发送 ${td.pendingNotice || 0}`, tone: (td.pendingNotice || 0) > 0 ? 'warn' : '' },
    ]),
    h('div', { class: 'grid' },
      card('使用边界（11/23/41 楼）', [
        h('div', { class: 'note', text: bd.principle || '' }),
        table([
          { label: '领域', get: (r) => r.domain },
          { label: '来源表', get: (r) => r.source },
          { label: '现有量', align: 'right', get: (r) => r.count },
          { label: '引用方式', nowrap: false, get: (r) => r.usage },
        ], bd.references || [], { empty: '无' }),
      ], { sub: '只读引用，不建第二套队伍/训练数据' }),
      card('当前规则', [
        kv([
          ['能力权重 / 性格权重', `${ov.rule?.weight_capacity ?? '-'} / ${ov.rule?.weight_personality ?? '-'}`],
          ['重测冷却', `${ov.rule?.cooldown_days ?? '-'} 天`],
          ['默认可见性', api.dictLabel('mb_visibility', ov.rule?.default_visibility) || ov.rule?.default_visibility || '-'],
          ['允许跳过', num(ov.rule?.allow_skip) ? '是（可写原因）' : '否'],
          ['结果有效期', `${ov.rule?.valid_months ?? '-'} 个月`],
        ]),
        h('div', { class: 'note', text: '能力定人选、性格定搭配：性格权重上限 0.4，不能压过能力（23 楼）。' }),
      ], { sub: `学期 ${ov.term || '-'}` }),
    ),
    card('讨论区明确暂缓（二期）', [
      table([
        { label: '条目', width: '30%', nowrap: false, get: (r) => r.item },
        { label: '理由', nowrap: false, get: (r) => r.reason },
        { label: '阶段', get: (r) => badge(r.phase, 'warn') },
      ], df || [], { empty: '无' }),
      h('div', { class: 'note', text: '一期先把量表、测评、档案、团队参考、反馈闭环跑通，二期再评估算法与更多量表。' }),
    ], { sub: `${(df || []).length} 项` }));
}

/* ------------------------------------------------------------------ ② 量表与题库 */

async function renderModels() {
  const canW = can('mb:write');
  const box = h('div');
  const draw = async () => {
    const d = await api.get('/mbtigov/models', { size: 100 });
    clear(box).appendChild(card('性格量表（MBTI 简化版为演示，可扩展其他模型）', [
      table([
        { label: '编码', get: (r) => r.code },
        { label: '名称', get: (r) => h('b', { text: r.name }) },
        { label: '版本', get: (r) => r.version || '-' },
        { label: '题量', align: 'right', get: (r) => r.question_count || 0 },
        { label: '预计用时', align: 'right', get: (r) => `${r.est_minutes || '-'} 分` },
        { label: '来源说明', nowrap: false, get: (r) => r.source_note || '-' },
        { label: '状态', get: (r) => statusBadge(r.status) },
        { label: '操作', width: '260px', nowrap: false, get: (r) => h('span', {},
          btn('题目', '', () => showQuestions(r)),
          canW && r.status !== 'published' ? btn('发布', 'primary', () => confirmBox(`发布「${r.name}」？发布后学生可开始测评。`, async () => {
            try { await api.post(`/mbtigov/models/${r.id}/publish`, {}); toast('已发布', 'ok'); draw(); } catch (e) { toast(e.message, 'danger'); }
          })) : null,
          canW ? btn('编辑', '', () => formModal({
            title: `编辑量表 · ${r.name}`,
            fields: [
              { name: 'name', label: '名称', required: true, value: r.name },
              { name: 'version', label: '版本', value: r.version || 'v1' },
              { name: 'est_minutes', label: '预计用时（分钟）', type: 'number', value: r.est_minutes || 15 },
              { name: 'source_note', label: '来源说明（标准量表/简化版）', type: 'textarea', value: r.source_note || '' },
              { name: 'note', label: '备注', type: 'textarea', value: r.note || '' },
            ],
            onSubmit: async (v) => { await api.patch(`/mbtigov/models/${r.id}`, v); toast('已保存', 'ok'); draw(); },
          })) : null) },
      ], d.list || [], { empty: '还没有量表' }),
      h('div', { class: 'note', text: '量表必须标注来源与题量；题目不足 8 题不能发布（28/33 楼）。' }),
    ], {
      sub: `${d.total} 个`,
      actions: [canW ? btn('新建量表', 'primary', () => formModal({
        title: '新建性格量表',
        fields: [
          { name: 'name', label: '名称', required: true },
          { name: 'code', label: '编码（留空自动生成）' },
          { name: 'version', label: '版本', value: 'v1' },
          { name: 'source_note', label: '来源说明', type: 'textarea', value: '简化版演示量表，非临床诊断工具' },
          { name: 'est_minutes', label: '预计用时（分钟）', type: 'number', value: 15 },
        ],
        onSubmit: async (v) => { await api.post('/mbtigov/models', v); toast('已创建，请补题目后发布', 'ok'); draw(); },
      })) : null],
    }));
  };

  const showQuestions = async (m) => {
    const qs = await api.get(`/mbtigov/models/${m.id}/questions`);
    const body = h('div', {},
      table([
        { label: '#', align: 'right', get: (r) => r.seq },
        { label: '题干', nowrap: false, get: (r) => r.text || r.title },
        { label: '维度', get: (r) => badge(r.dimension, '') },
        { label: '选项（分值）', nowrap: false, get: (r) => (r.options || []).map((o) => `${o.label || o.key}(${o.score})`).join(' / ') },
      ], qs || [], { empty: '该量表还没有题目' }),
      h('div', { class: 'note', text: 'score 表示偏向题干维度左字母的程度，右字母按补集计分。' }));
    modal({ title: `题库 · ${m.name}`, body, wide: true });
  };
  draw();
  return box;
}

/* ------------------------------------------------------------------ ③ 在线测评 */

async function renderTests(ctx) {
  const models = await api.get('/mbtigov/models', { size: 50 });
  const published = (models.list || []).filter((m) => m.status === 'published');
  const me = await api.get('/auth/me').catch(() => null);
  const selfId = me?.memberId || null;
  const box = h('div');

  const startTest = () => formModal({
    title: '开始性格测评',
    desc: '测评自愿、可跳过；结果默认仅本人可见，队长和教练只看类型结论，不进考核、不作奖惩。',
    fields: [
      { name: 'model_id', label: '量表', type: 'select', required: true, options: published.map((m) => ({ value: m.id, label: `${m.name}（${m.question_count || 0} 题）` })) },
      { name: 'agreed', label: '我已阅读并同意《知情同意说明》', type: 'checkbox', value: true },
    ],
    onSubmit: async (v) => {
      if (!v.agreed) { toast('需先同意知情说明；也可选择跳过', 'warn'); return; }
      try {
        await api.post('/mbtigov/consents', { agreed: 1, model_id: v.model_id, visibility: 'self', allow_team_view: 0 });
        const r = await api.post('/mbtigov/tests', { model_id: v.model_id });
        toast('已创建测评，开始作答', 'ok');
        openAnswer(r.id, draw);
      } catch (e) { toast(e.message, 'danger'); }
    },
  });

  const openAnswer = async (id, reload) => {
    const t = await api.get(`/mbtigov/tests/${id}`);
    const picked = {};
    (t.questions || []).forEach((q) => { if (q.chosen) picked[q.id] = q.chosen; });
    const body = h('div');
    const list = h('div', { class: 'grid' });
    (t.questions || []).forEach((q, i) => {
      const row = h('div', { class: 'field', style: 'grid-column:1/-1' },
        h('label', { text: `${i + 1}. ${q.text || q.title || ''}（${q.dimension}）` }));
      (q.options || []).forEach((o) => {
        const rb = h('input', { type: 'radio', name: 'q' + q.id, value: o.key, checked: picked[q.id] === o.key, onchange: () => { picked[q.id] = o.key; } });
        row.appendChild(h('label', { style: 'display:block;font-weight:400;margin:4px 0' }, rb, h('span', { text: ' ' + (o.label || o.key) })));
      });
      list.appendChild(row);
    });
    body.appendChild(list);
    const m = modal({
      title: `作答 · ${t.model_name || ''}（${t.answered || 0}/${t.total || 0}）`,
      body,
      wide: true,
      footer: [
        h('button', { class: 'btn', text: '暂存退出', onclick: async () => {
          const answers = Object.entries(picked).map(([qid, choice]) => ({ question_id: Number(qid), choice }));
          if (!answers.length) { m.close(); return; }
          await api.patch(`/mbtigov/tests/${id}`, { answers });
          toast('已暂存，可下次继续', 'ok'); m.close(); reload && reload();
        } }),
        h('button', { class: 'btn primary', text: '提交并出结果', onclick: async () => {
          const answers = Object.entries(picked).map(([qid, choice]) => ({ question_id: Number(qid), choice }));
          if (answers.length < (t.total || 0)) { toast(`还有 ${(t.total || 0) - answers.length} 题未答`, 'warn'); return; }
          try {
            await api.patch(`/mbtigov/tests/${id}`, { answers });
            const r = await api.post(`/mbtigov/tests/${id}/submit`, {});
            toast(`测评完成：${r.type}`, 'ok');
            m.close(); reload && reload();
          } catch (e) { toast(e.message, 'danger'); }
        } }),
      ],
    });
  };

  const draw = async () => {
    const d = await api.get('/mbtigov/tests', { size: 50 });
    clear(box).appendChild(card('我的测评记录', [
      table([
        { label: '量表', get: (r) => r.model_name || '-' },
        { label: '状态', get: (r) => statusBadge(r.status) },
        { label: '进度', align: 'right', get: (r) => `${r.answered || 0}/${r.total || 0}` },
        { label: '来源', get: (r) => api.dictLabel('mb_test_source', r.source) || r.source },
        { label: '开始', get: (r) => fmtDate(r.started_at) },
        { label: '提交', get: (r) => fmtDate(r.submitted_at) },
        { label: '操作', width: '180px', nowrap: false, get: (r) => h('span', {},
          r.status === 'draft' ? btn('继续作答', 'primary', () => openAnswer(r.id, draw)) : null,
          r.status === 'scored' ? btn('看结果', '', () => { toast('到「结果与档案」查看详细解读', ''); }) : null) },
      ], (d.list || []).filter((r) => !selfId || r.member_id === selfId), { empty: '还没有测评记录' }),
      h('div', { class: 'note', text: '重测冷却 180 天（可在集训初/中期由教练开放窗口）；草稿可随时暂存，换设备续答。' }),
    ], {
      sub: `${(d.list || []).length} 条`,
      actions: [published.length ? btn('开始测评', 'primary', startTest) : null],
    }));
  };
  draw();
  return box;
}

/* ------------------------------------------------------------------ ④ 结果与档案 */

async function renderResults() {
  const box = h('div');
  const profBox = h('div');
  const drawResults = async () => {
    const d = await api.get('/mbtigov/results', { size: 50 });
    const detail = async (r) => {
      const x = await api.get(`/mbtigov/results/${r.id}`);
      const dim = x.dim || {};
      const rows = Object.keys(dim).map((k) => ({ k, v: dim[k] }));
      modal({
        title: `测评结果 · ${x.type_code}`,
        body: h('div', {},
          kv([
            ['类型', x.type_code],
            ['置信度', x.confidence],
            ['来源', api.dictLabel('mb_result_source', x.source) || x.source],
            ['测评时间', fmtDate(x.created_at)],
            ['有效期至', fmtDate(x.valid_until)],
          ]),
          h('h5', { text: '四维得分' }),
          table([
            { label: '维度', get: (q) => q.k },
            { label: '得分', align: 'right', get: (q) => q.v },
          ], rows, { empty: '无' }),
          h('h5', { text: '标准化解读' }),
          h('div', { class: 'note', text: x.summary || '-' }),
          h('h5', { text: '使用边界' }),
          h('div', { class: 'note', text: '仅作组队与协作参考，不进入考核、不作奖惩、不与参赛资格挂钩；详情仅本人可见。' }),
        ),
        wide: true,
        footer: [
          h('button', { class: 'btn', text: '打印/导出报告', onclick: () => window.open(`/api/mbtigov/results/${r.id}/report`, '_blank') }),
          h('button', { class: 'btn', text: '关闭', onclick: () => document.querySelector('.modal-mask:last-child')?.remove() }),
        ],
      });
    };
    clear(box).appendChild(card('测评结果', [
      table([
        { label: '姓名', get: (r) => r.member_name || '-' },
        { label: '类型', get: (r) => h('b', { text: r.type_code }) },
        { label: '置信度', align: 'right', get: (r) => r.confidence },
        { label: '来源', get: (r) => api.dictLabel('mb_result_source', r.source) || r.source },
        { label: '当前', get: (r) => (r.is_current ? badge('当前', 'ok') : badge('历史', '')) },
        { label: '时间', get: (r) => fmtDate(r.created_at) },
        { label: '操作', width: '160px', nowrap: false, get: (r) => btn('详情', '', () => detail(r)) },
      ], d.list || [], { empty: '还没有结果' }),
      h('div', { class: 'note', text: '他人只能看到类型结论，看不到四维得分与详细描述（2/23/26 楼）。' }),
    ], {
      sub: `${d.total} 条`,
      actions: [can('mb:export') ? btn('导出 CSV', '', () => api.download('/mbtigov/results/export.csv', {})) : null],
    }));
  };

  const drawProfiles = async () => {
    const d = await api.get('/mbtigov/profiles', { size: 50 });
    const hist = async (p) => {
      const rows = await api.get(`/mbtigov/profiles/${p.id}/history`);
      modal({
        title: `档案版本 · ${p.member_name || ''}`,
        body: table([
          { label: '版本', align: 'right', get: (r) => 'v' + r.version },
          { label: '动作', get: (r) => api.dictLabel('mb_profile_action', r.action) || r.action },
          { label: '原因', nowrap: false, get: (r) => r.reason || '-' },
          { label: '时间', get: (r) => fmtDate(r.created_at) },
        ], rows || [], { empty: '无历史版本' }),
        wide: true,
      });
    };
    const edit = (p) => formModal({
      title: `修订档案 · ${p.member_name || ''}`,
      desc: '修订会生成新版本并留痕；成长建议与标签属于主观补充，不影响测评结论。',
      fields: [
        { name: 'traits', label: '特点描述', type: 'textarea', value: p.traits || '' },
        { name: 'strengths', label: '优势', type: 'textarea', value: p.strengths || '' },
        { name: 'weaknesses', label: '待提升', type: 'textarea', value: p.weaknesses || '' },
        { name: 'growth_tips', label: '成长建议', type: 'textarea', value: p.growth_tips || '' },
        { name: 'tags', label: '标签（逗号分隔）', value: (p.tags || []).join(',') },
        { name: 'visibility', label: '可见性', type: 'select', value: p.visibility || 'self', options: () => api.dictOptions('mb_visibility') },
        { name: 'reason', label: '修订原因', value: '本人修订' },
      ],
      onSubmit: async (v) => {
        await api.patch(`/mbtigov/profiles/${p.id}`, { ...v, tags: String(v.tags || '').split(',').map((x) => x.trim()).filter(Boolean) });
        toast('已修订并生成新版本', 'ok'); drawProfiles();
      },
    });
    clear(profBox).appendChild(card('个人性格档案', [
      table([
        { label: '姓名', get: (r) => r.member_name || '-' },
        { label: '类型', get: (r) => h('b', { text: r.type_code || '-' }) },
        { label: '标签', nowrap: false, get: (r) => (r.tags || []).map((t) => badge(t, '')) },
        { label: '版本', align: 'right', get: (r) => 'v' + (r.version || 1) },
        { label: '可见性', get: (r) => api.dictLabel('mb_visibility', r.visibility) || r.visibility || '-' },
        { label: '更新', get: (r) => fmtDate(r.updated_at) },
        { label: '操作', width: '220px', nowrap: false, get: (r) => h('span', {},
          btn('版本', '', () => hist(r)),
          can('mb:profile') || can('mb:assess') ? btn('修订', '', () => edit(r)) : null,
          can('mb:assess') ? btn('重建', '', () => confirmBox(`按最新结果重建 ${r.member_name || ''} 的档案？`, async () => {
            try { await api.post(`/mbtigov/profiles/${r.id}/rebuild`, {}); toast('已重建', 'ok'); drawProfiles(); } catch (e) { toast(e.message, 'danger'); }
          })) : null) },
      ], d.list || [], { empty: '还没有档案' }),
      h('div', { class: 'note', text: '档案与账号绑定长期留存；每次重测/修订都会追加版本，可回看历史（13/25/33/35 楼）。' }),
    ], { sub: `${d.total} 份` }));
  };

  drawResults();
  drawProfiles();
  return h('div', {}, box, profBox);
}

/* ------------------------------------------------------------------ ⑤ 团队参考 */

async function renderTeams() {
  const teams = await api.get('/mbtigov/teams');
  const canT = can('mb:team');
  const box = h('div');
  const detail = async (t) => {
    const d = await api.get(`/mbtigov/teams/${t.id}`);
    const portrait = d.portrait || {};
    modal({
      title: `团队性格参考 · ${t.name}`,
      body: h('div', {},
        kv([
          ['队伍', `${d.team.code || ''} ${d.team.name}`],
          ['成员数', (d.members || []).length],
          ['已完成测评', (d.members || []).filter((m) => m.type_code).length],
          ['互补度', portrait.complement_score != null ? portrait.complement_score : '-'],
        ]),
        h('h5', { text: '成员类型' }),
        table([
          { label: '姓名', get: (m) => m.name },
          { label: '学号', get: (m) => m.student_no },
          { label: '类型', get: (m) => (m.type_code ? badge(m.type_code, 'ok') : badge('未测', '')) },
          { label: '档案版本', align: 'right', get: (m) => (m.version ? 'v' + m.version : '-') },
        ], d.members || [], { empty: '队伍暂无成员' }),
        portrait.advice ? h('div', { class: 'note', text: portrait.advice }) : null,
        h('div', { class: 'note', text: '只展示类型结论，不展示个人详细描述；是否对全队公开由成员本人在隐私设置中决定（26 楼）。' }),
      ),
      wide: true,
      footer: [
        btn('生成画像', 'primary', async () => {
          try { await api.post(`/mbtigov/teams/${t.id}/portrait`, {}); toast('画像已生成', 'ok'); draw(); } catch (e) { toast(e.message, 'danger'); }
        }, canT),
        btn('两两配对', '', async () => {
          try { const r = await api.post(`/mbtigov/teams/${t.id}/pairs`, {}); toast(`已生成 ${r.count} 对`, 'ok'); showPairs(t); } catch (e) { toast(e.message, 'danger'); }
        }, canT),
        btn('协作建议', '', () => showAdvice(t), canT),
        h('button', { class: 'btn', text: '关闭', onclick: () => document.querySelector('.modal-mask:last-child')?.remove() }),
      ],
    });
  };
  const showPairs = async (t) => {
    const rows = await api.get(`/mbtigov/teams/${t.id}/pairs`);
    modal({
      title: `两两互补 · ${t.name}`,
      body: table([
        { label: '成员 A', get: (r) => r.name_a },
        { label: '成员 B', get: (r) => r.name_b },
        { label: '互补度', align: 'right', get: (r) => r.pair_score },
        { label: '关系', get: (r) => badge(api.dictLabel('mb_pair_relation', r.relation) || r.relation, '') },
        { label: '建议', nowrap: false, get: (r) => r.advice },
      ], rows || [], { empty: '还没有配对结果' }),
      wide: true,
    });
  };
  const showAdvice = async (t) => {
    try {
      const r = await api.get(`/mbtigov/teams/${t.id}/advice`);
      modal({ title: `协作建议 · ${t.name}`, body: h('div', { class: 'note', text: typeof r === 'string' ? r : JSON.stringify(r, null, 2) }), wide: true });
    } catch (e) { toast(e.message, 'danger'); }
  };

  const draw = async () => {
    const list = await api.get('/mbtigov/teams');
    clear(box).appendChild(card('团队性格参考（能力定人选、性格定搭配）', [
      table([
        { label: '队伍', get: (r) => h('b', { text: r.name }) },
        { label: '编码', get: (r) => r.code || '-' },
        { label: '成员', align: 'right', get: (r) => r.member_count || 0 },
        { label: '已测评', align: 'right', get: (r) => r.typed_count || 0 },
        { label: '学期', get: (r) => r.term_code || '-' },
        { label: '状态', get: (r) => statusBadge(r.status) },
        { label: '操作', width: '180px', nowrap: false, get: (r) => btn('查看', 'primary', () => detail(r)) },
      ], list || [], { empty: '还没有队伍（先在组队管理建档）' }),
      h('div', { class: 'note', text: '补充输入，不替代能力评估；复杂度更高的自动互补算法、跨队伍对比暂缓（13/27/34/38 楼）。' }),
    ], { sub: `${(list || []).length} 支` }));
  };
  draw();
  return box;
}

/* ------------------------------------------------------------------ ⑥ 协作反馈 */

async function renderFeedbacks() {
  const box = h('div');
  const draw = async () => {
    const d = await api.get('/mbtigov/feedbacks', { size: 50 });
    clear(box).appendChild(card('赛后协作反馈（互评）', [
      table([
        { label: '队伍', get: (r) => r.team_name || r.team_id },
        { label: '评价人', get: (r) => r.from_name || '-' },
        { label: '被评价人', get: (r) => r.to_name || '-' },
        { label: '评分', align: 'right', get: (r) => r.score },
        { label: '标签', nowrap: false, get: (r) => (r.tags || []).map((t) => badge(api.dictLabel('mb_feedback_tag', t) || t, '')) },
        { label: '说明', nowrap: false, get: (r) => r.comment || '-' },
        { label: '状态', get: (r) => statusBadge(r.status) },
        { label: '操作', width: '120px', nowrap: false, get: (r) => (r.status === 'open' ? btn('确认', '', () => confirmBox('标记该反馈已处理？', async () => {
          await api.patch(`/mbtigov/feedbacks/${r.id}`, { status: 'acked' }); toast('已确认', 'ok'); draw();
        })) : null) },
      ], d.list || [], { empty: '还没有反馈' }),
      h('div', { class: 'note', text: '互评用于验证互补建议是否有效，并作为调整权重/建议的依据；不公开排名、不与考核挂钩（23/38 楼）。' }),
    ], { sub: `${d.total} 条` }));
  };
  draw();
  return box;
}

/* ------------------------------------------------------------------ ⑦ 通知与统计 */

async function renderStats() {
  const [ov, dist, comp, notices, rule] = await Promise.all([
    api.get('/mbtigov/stats/overview'), api.get('/mbtigov/stats/distribution'),
    api.get('/mbtigov/stats/completion'), api.get('/mbtigov/notices', { size: 50 }), api.get('/mbtigov/rules'),
  ]);
  const noticeBox = h('div');
  const canN = can('mb:notify');
  const drawNotices = async () => {
    const d = await api.get('/mbtigov/notices', { size: 50 });
    clear(noticeBox).appendChild(card('测评通知与催办', [
      table([
        { label: '标题', get: (r) => h('b', { text: r.title }) },
        { label: '范围', get: (r) => api.dictLabel('mb_notice_scope', r.scope) || r.scope },
        { label: '对象数', align: 'right', get: (r) => r.target_count || 0 },
        { label: '完成', align: 'right', get: (r) => r.done_count || 0 },
        { label: '截止', get: (r) => fmtDate(r.due_at) },
        { label: '状态', get: (r) => statusBadge(r.status) },
        { label: '操作', width: '200px', nowrap: false, get: (r) => h('span', {},
          canN && r.status === 'pending' ? btn('发送', 'primary', async () => {
            try { const x = await api.post(`/mbtigov/notices/${r.id}/send`, {}); toast(`已通知 ${x.sent} 人`, 'ok'); drawNotices(); } catch (e) { toast(e.message, 'danger'); }
          }) : null,
          canN && r.status !== 'closed' ? btn('关闭', '', async () => { await api.post(`/mbtigov/notices/${r.id}/close`, {}); toast('已关闭并统计完成数', 'ok'); drawNotices(); }) : null) },
      ], d.list || [], { empty: '还没有通知' }),
    ], {
      sub: `${d.total} 条`,
      actions: [canN ? btn('新建通知', 'primary', () => formModal({
        title: '新建测评通知',
        fields: [
          { name: 'title', label: '标题', required: true, value: '本季度性格测评开放' },
          { name: 'content', label: '内容', type: 'textarea', value: '测评自愿参与，约 15 分钟；结果仅本人可见，可随时暂停。' },
          { name: 'scope', label: '范围', type: 'select', value: 'all', options: () => api.dictOptions('mb_notice_scope') },
          { name: 'due_at', label: '截止日期', type: 'text', value: '' },
        ],
        onSubmit: async (v) => { await api.post('/mbtigov/notices', v); toast('已创建，待发送', 'ok'); drawNotices(); },
      })) : null],
    }));
  };
  drawNotices();

  return h('div', {},
    statCards([
      { k: '覆盖会员', v: ov.members || 0, t: `已测评 ${ov.scored || 0}` },
      { k: '完成率', v: (ov.members ? (ov.scored / ov.members * 100).toFixed(1) : '0') + '%', t: `档案 ${ov.profiles || 0}` },
      { k: '知情同意', v: ov.consent || 0, t: '已签署' },
      { k: '团队画像', v: ov.teams || 0, t: `反馈 ${ov.feedbacks || 0}` },
    ]),
    h('div', { class: 'grid' },
      card('类型分布', [
        barList((dist || []).map((r) => ({ label: r.type_code, value: r.n }))),
      ], { sub: '按当前档案' }),
      card('完成率', [
        kv([
          ['应测', comp.total || 0],
          ['已测', comp.done || 0],
          ['完成率', (comp.rate || 0) + '%'],
        ]),
        h('div', { class: 'note', text: `未测 ${Math.max(0, (comp.total || 0) - (comp.done || 0))} 人，可用上方通知批量催办。` }),
      ]),
    ),
    noticeBox,
    card('权重与频次规则', [
      kv([
        ['能力权重', rule.weight_capacity],
        ['性格权重', rule.weight_personality],
        ['重测冷却', (rule.cooldown_days || 0) + ' 天'],
        ['结果有效期', (rule.valid_months || 0) + ' 个月'],
      ]),
      h('div', { class: 'note', text: '性格权重上限 0.4；超过会被拒绝，确保「能力定人选、性格定搭配」。' }),
    ], {
      sub: 'mb:admin 可改',
      actions: [can('mb:admin') ? btn('调整规则', 'primary', () => formModal({
        title: '调整测评规则',
        fields: [
          { name: 'weight_capacity', label: '能力权重', type: 'number', value: rule.weight_capacity ?? 0.8 },
          { name: 'weight_personality', label: '性格权重（≤0.4）', type: 'number', value: rule.weight_personality ?? 0.2 },
          { name: 'cooldown_days', label: '重测冷却（天）', type: 'number', value: rule.cooldown_days ?? 180 },
          { name: 'valid_months', label: '结果有效期（月）', type: 'number', value: rule.valid_months ?? 12 },
          { name: 'note', label: '说明', type: 'textarea', value: rule.note || '' },
        ],
        onSubmit: async (v) => {
          try { await api.req('PUT', '/mbtigov/rules', v); toast('规则已更新', 'ok'); } catch (e) { toast(e.message, 'danger'); }
        },
      })) : null],
    }));
}

/* ------------------------------------------------------------------ 入口 */

function mbtigov() {
  return shell([
    { key: 'overview', label: '概览与边界', render: renderOverview },
    { key: 'models', label: '量表与题库', render: renderModels },
    { key: 'tests', label: '在线测评', render: renderTests },
    { key: 'results', label: '结果与档案', render: renderResults },
    { key: 'teams', label: '团队参考', render: renderTeams },
    { key: 'feedbacks', label: '协作反馈', render: renderFeedbacks },
    { key: 'stats', label: '通知与统计', render: renderStats },
  ]);
}

export default { mbtigov };
