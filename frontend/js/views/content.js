/** W5–W6：知识点体系、题库与审核、训练计划与任务、我的训练、打卡与成绩 */
import * as api from '../api.js';
import { h, clear, card, table, badge, statusBadge, kv, modal, formModal, confirmBox, toast, pager, listView, barList, flowBar, softRefresh } from '../ui.js';

/* -------------------------------------------------------------- 知识点体系 */

const knowledge = async () => {
  const tree = await api.get('/knowledge/tree');
  const box = h('div', { class: 'grid g2' });
  let selected = null;

  const renderTree = (nodes, depth = 1) => h('div', { class: 'tree' + (depth > 1 ? ' sub' : '') }, h('ul', {}, nodes.map((n) => {
    /* 原来每层都套一个新 .tree，而 CSS 里 .tree > ul { padding-left:0 } 对所有层级生效，二三级被拉回跟一级同一条竖线，
       看上去就是一张大平铺列表；那个 ▸ 也只是文字，点不动。现在 tw 是折叠开关，kids 是子树，缩进引导线交给 CSS。 */
    const kids = n.children && n.children.length ? renderTree(n.children, depth + 1) : null;
    const tw = h('span', { class: 'tw', text: kids ? '▾' : '·' });
    if (kids) tw.onclick = (e) => { e.stopPropagation(); const off = kids.classList.toggle('off'); tw.textContent = off ? '▸' : '▾'; };
    return h('li', {},
    h('div', { class: 'tn lv' + (n.level || 1), onclick: () => select(n) },
      tw, h('span', { class: 'nm', text: n.name }),
      h('span', { class: 'c', text: `${n.problemCount || 0} 题` }),
      n.status === 'disabled' ? badge('已停用', 'muted') : null,
      api.can('qb:knowledge') ? h('span', { class: 'bar', style: 'margin-left:auto' },
        h('button', { class: 'btn btn-sm', text: '子', onclick: (e) => { e.stopPropagation(); knForm({ parent_id: n.id, level: (n.level || 1) + 1 }); } })
      ) : null),
      kids); })));

  async function select(n) {
    selected = n;
    [...box.querySelectorAll('.tn')].forEach((el) => el.classList.remove('sel'));
    const prob = await api.get('/problems', { knowledgeId: n.id, size: 50 }).catch(() => ({ list: [] }));
    const detail = box.children[1];
    clear(detail).appendChild(h('div', { class: 'bar' }, h('span', { class: 'spin' }), h('span', { class: 'muted', text: ' 取关联题目…' })));
    clear(detail).appendChild(card(`${n.path || n.name} · 关联题目 ${prob.list.length}`,
      table([{ label: '编号', key: 'code' }, { label: '题名', get: (r) => h('div', {}, h('b', { text: r.title }), h('div', { class: 'muted', text: '题目 id #' + r.id })) },
        { label: '难度', get: (r) => badge(r.difficultyLabel || api.dictLabel('difficulty', r.difficulty), 'info') },
        { label: '状态', get: (r) => statusBadge(r.status, api.dictLabel('problem_status', r.status)) },
        { label: '错误率', get: (r) => (r.wrong_rate ? badge(r.wrong_rate + '%', r.wrong_rate > 70 ? 'danger' : r.wrong_rate > 40 ? 'warn' : 'ok') : '-') },
        { label: '链接', get: (r) => (r.judge_link ? h('a', { href: r.judge_link, target: '_blank', text: 'OJ' }) : '-') }], prob.list, { empty: '此节点暂无已审通过题目（填题目 id 可直接用来做拆分）' })));
    detail.appendChild(knowGov(n));
  }

  box.appendChild(card('知识点树（多级分类，支持增删改与合并）', [
    h('div', { class: 'bar', style: 'margin-bottom:10px' },
      api.can('qb:knowledge') ? h('button', { class: 'btn primary btn-sm', text: '+ 一级知识点', onclick: () => knForm({ level: 1 }) }) : null,
      h('span', { class: 'muted', text: '建议：一级=算法大类（≥9 个），二级=具体专题；删除前需先清空子节点与题目引用' })),
    renderTree(tree)]));
  box.appendChild(card('知识点详情 / 关联题目', h('div', { class: 'empty', text: '点击左侧知识点查看' })));

  function knForm(prefill) {
    formModal({ title: '新增知识点', fields: [
      { name: 'name', label: '名称', required: true },
      { name: 'code', label: '编码', placeholder: '如 graph.sp' },
      { name: 'parent_id', label: '父节点 id', type: 'number', value: prefill.parent_id || '', hint: '留空为一级节点' },
      { name: 'level', label: '层级', type: 'number', value: prefill.level || 1 },
      { name: 'description', label: '说明', full: true }],
    onSubmit: async (v) => { await api.post('/knowledge', v); toast('已新增', 'ok'); reload(); } });
  }
  const flat = [];
  (function walk(ns) { (ns || []).forEach((x) => { flat.push(x); walk(x.children); }); })(tree);
  const knName = (id) => { const k = flat.find((x) => x.id === Number(id)); return k ? (k.path || k.name) : 'id=' + id; };

  function knowGov(n) {
    const inner = h('div', { class: 'bar' }, h('span', { class: 'spin' }), ' 加载治理信息…');
    api.get('/knowledge/prereqs', { knowledgeId: n.id }).then((rows) => {
      clear(inner);
      inner.appendChild(kv([
        ['状态', n.status === 'disabled' ? '已停用：新题不能再绑定，历史关联保留' : '启用中'],
        ['别名 / 同义词', n.alias || '无'],
        ['合并去向', n.merged_into ? `已合并到「${knName(n.merged_into)}」` : '—'],
        ['路径 / 编码', `${n.path || n.name}（L${n.level}，${n.code || '-'}）`],
        ['本节点题量', n.problemCount || 0],
      ]));
      inner.appendChild(h('div', { style: 'margin-top:12px' },
        h('div', { class: 'bar', style: 'justify-content:space-between;margin-bottom:8px' },
          h('b', { text: '前置依赖（学这个专题之前要先掌握）' }),
          api.can('qb:knowledge') ? h('button', { class: 'btn btn-sm', text: '+ 添加依赖', onclick: () => addPrereq(n) }) : null),
        table([
          { label: '前置知识点', get: (r) => h('div', {}, h('b', { text: r.prereq_name }), h('div', { class: 'muted', text: r.prereq_path || '' })) },
          { label: '重要度', get: (r) => badge(r.weightLabel, r.weight >= 3 ? 'danger' : r.weight === 2 ? 'info' : 'muted') },
          { label: '说明', get: (r) => r.reason || '-' },
          { label: '操作', get: (r) => (api.can('qb:knowledge') ? h('button', { class: 'btn btn-sm ghost', text: '删除', onclick: () => confirmBox(`删除依赖「${r.prereq_name}」？`, async () => { await api.del(`/knowledge/prereqs/${r.id}`); toast('已删除', 'ok'); knowRefresh(n, inner); }, 'danger') }) : '-') },
        ], rows, { empty: '暂无前置依赖：配好依赖后，这里能直接算出该专题的学习路径' })));
      if (rows.length) inner.appendChild(h('div', { class: 'note', style: 'margin-top:10px', text: '共 ' + rows.length + ' 条直接前置依赖；加边时后端会做环检测，循环依赖会被拒绝（40056）。' }));
    }).catch((e) => clear(inner).appendChild(h('div', { class: 'note', text: e.message })));
    return card('知识点治理：启用停用 / 别名 / 合并拆分 / 前置依赖 / 学习路径', inner, {
      actions: h('div', { class: 'bar' },
        api.can('qb:knowledge') ? h('button', { class: 'btn btn-sm', text: n.status === 'disabled' ? '启用' : '停用', onclick: () => toggleStatus(n, inner) }) : null,
        api.can('qb:knowledge') ? h('button', { class: 'btn btn-sm', text: '改名称/别名', onclick: () => editKn(n) }) : null,
        api.can('qb:knowledge') ? h('button', { class: 'btn btn-sm', text: '合并到…', onclick: () => mergeKn(n) }) : null,
        api.can('qb:knowledge') ? h('button', { class: 'btn btn-sm', text: '拆分出专题', onclick: () => splitKn(n, inner) }) : null,
        h('button', { class: 'btn btn-sm primary', text: '学习路径', onclick: () => learnPath(n) })),
      sub: '对应主题讨论 2：知识点合并拆分 13/47、启用停用 9/47、前置依赖与学习路径 11/47',
    });
  }
  async function knowRefresh(n, inner) {
    const t = await api.get('/knowledge/tree'); const nn = findIn(t, n.id) || n; Object.assign(n, nn, { children: n.children });
    clear(inner); select(n);
  }

  function toggleStatus(n, inner) {
    const next = n.status === 'disabled' ? 'enabled' : 'disabled';
    confirmBox(`${next === 'disabled' ? '停用' : '启用'}「${n.path || n.name}」？停用后新题录入与批量导入都不会再绑到它（导入时自动跳过，不整批失败）。`, async () => {
      await api.patch(`/knowledge/${n.id}/status`, { status: next, reason: next === 'disabled' ? '与专题重复，改用启用节点' : '恢复使用' });
      toast(next === 'disabled' ? '已停用' : '已启用', 'ok');
      const t = await api.get('/knowledge/tree'); const nn = findIn(t, n.id); if (nn) Object.assign(n, nn);
      select(n); reload();
    }, next === 'disabled' ? 'danger' : 'primary');
  }
  function findIn(ns, id) {
    for (const x of (ns || [])) { if (x.id === id) return x; const y = findIn(x.children, id); if (y) return y; }
    return null;
  }
  function editKn(n) {
    formModal({ title: '编辑知识点：' + (n.path || n.name), fields: [
      { name: 'name', label: '名称', required: true, value: n.name },
      { name: 'alias', label: '别名 / 同义词', value: n.alias || '', hint: '逗号分隔，例如「最短路, 单源最短路, Dijkstra」，检索与查重会一起命中' },
      { name: 'description', label: '说明', type: 'textarea', value: n.description || '', full: true }],
    onSubmit: async (v) => { await api.patch(`/knowledge/${n.id}`, v); toast('已保存', 'ok'); reload(); } });
  }
  function mergeKn(n) {
    formModal({ title: `把「${n.name}」合并到另一个知识点`, fields: [
      { name: 'toId', label: '保留的目标知识点', type: 'select', required: true, options: flat.filter((x) => x.id !== n.id).map((x) => ({ value: x.id, label: x.path })) },
      { name: 'note', label: '合并原因（写进操作日志）', value: '同义词重复建卡' }],
    onSubmit: async (v) => {
      const r = await api.post('/knowledge/merge', { fromId: n.id, toId: v.toId, note: v.note });
      toast(`已合并：迁移 ${r.movedProblems} 道题、${r.movedChildren} 个子节点，去重 ${r.dedupedLinks} 条重复关联`, 'ok');
      clear(box.children[1]).appendChild(h('div', { class: 'empty', text: `「${n.name}」已并入目标节点并停用，请在左侧查看其他知识点` }));
      reload();
    }, wide: true });
  }
  function splitKn(n, inner) {
    formModal({ title: `从「${n.name}」拆出一个新专题`, fields: [
      { name: 'tip', label: '用法', full: true, value: '适合「图论」里混了最短路/网络流/生成树的情况：先建新子专题，再把属于它的题勾过来。拆分只做迁移，不会替你判断归属。' },
      { name: 'name', label: '新子知识点名称', required: true, placeholder: '如 网络流' },
      { name: 'problemIds', label: '拆出去的题目 id（逗号分隔，必填）', required: true, full: true, hint: '题库列表行首 # 后即题目 id；下方关联题目表可对照着填' }],
    onSubmit: async (v) => {
      const ids = String(v.problemIds).split(/[,，\s]+/).map((s) => Number(s)).filter(Boolean);
      const r = await api.post('/knowledge/split', { knowledgeId: n.id, name: v.name, problemIds: ids });
      toast(`已建子节点「${v.name}」，迁移 ${r.moved} 道题（共选了 ${ids.length} 个 id）`, 'ok');
      reload();
    } });
  }
  function addPrereq(n) {
    formModal({ title: `「${n.name}」的前置依赖`, fields: [
      { name: 'prereq_id', label: '先修知识点', type: 'select', required: true, options: flat.filter((x) => x.id !== n.id).map((x) => ({ value: x.id, label: x.path })) },
      { name: 'weight', label: '重要度', type: 'select', value: 3, options: [{ value: 3, label: '必须掌握（3）' }, { value: 2, label: '建议掌握（2）' }, { value: 1, label: '了解即可（1）' }] },
      { name: 'reason', label: '说明', value: '不先掌握会看不懂这个专题' }],
    onSubmit: async (v) => {
      try { await api.post(`/knowledge/${n.id}/prereqs`, { ...v, weight: Number(v.weight) }); toast('已添加（后端已做环检测）', 'ok'); select(n); } catch (e) { toast('添加失败：' + e.message, 'danger'); }
    } });
  }
  function learnPath(n) {
    const inner = h('div', {}, h('div', { class: 'bar' }, h('span', { class: 'spin' }), ' 按前置依赖做拓扑排序…'));
    const mid = api.store.me.memberId;
    api.get(`/knowledge/${n.id}/learning-path`, mid ? { memberId: mid } : {}).then((d) => {
      clear(inner);
      const nodes = d.steps.map((s) => ({ key: s.id, label: s.name })).concat([{ key: 'target', label: d.target.name }]);
      inner.appendChild(flowBar(nodes, 'target'));
      inner.appendChild(table([
        { label: '顺序', get: (r) => (r.id === 'target' ? h('b', { text: '目标' }) : r.order) },
        { label: '知识点', get: (r) => (r.id === 'target' ? h('b', { text: r.name }) : r.name) },
        { label: '题量', get: (r) => r.problemCount, align: 'right' },
        { label: '掌握度', get: (r) => (r.mastery === null || r.mastery === undefined ? badge('未测量', 'muted') : badge(String(r.mastery), r.passed ? 'ok' : 'warn')), align: 'right' },
      ], d.steps.concat([{ id: 'target', name: d.target.name + '（目标）', problemCount: d.target.problemCount, mastery: d.target.mastery, passed: (d.target.mastery || 0) >= 60 }])))
      ;
      inner.appendChild(h('div', { class: 'note', style: 'margin-top:8px', text: d.note + (mid ? ' 掌握度取自能力模型，未做过对应专题的题显示「未测量」。' : ' 当前账号未绑定会员，掌握度列留空；用会员账号登录可看个人补齐顺序。') }));
    }).catch((e) => clear(inner).appendChild(h('div', { class: 'note', text: e.message })));
    modal({ title: `学习路径：${n.path || n.name}`, wide: true, body: inner });
  }

  async function reload() { const t = await api.get('/knowledge/tree'); clear(box.children[0].querySelector('.body')).appendChild(
    h('div', {}, h('div', { class: 'bar', style: 'margin-bottom:10px' },
      api.can('qb:knowledge') ? h('button', { class: 'btn primary btn-sm', text: '+ 一级知识点', onclick: () => knForm({ level: 1 }) }) : null,
      h('span', { class: 'muted', text: '建议：一级=算法大类（≥9 个），二级=具体专题' })), renderTree(t))); }

  return box;
};

/* -------------------------------------------------------------------- 题库 */

const problems = async () => listView({
  title: '题库与审核',
  desc: '题目录入后为草稿，需提交审核 → 老师/会审通过后进入题库；支持相似题查重（标题+知识点重合）、按知识点抽题、批量导入。',
  search: true, searchPlaceholder: '搜题名 / 编号 / 出处',
  params: { size: 20 },
  filters: [
    { key: 'status', label: '全部状态', options: await api.dictOptions('problem_status') },
    { key: 'difficulty', label: '全部难度', options: await api.dictOptions('difficulty') },
  ],
  fetch: (q) => api.get('/problems', q),
  columns: [
    { label: '编号', key: 'code' },
    { label: '题名', get: (r) => h('div', {}, h('b', { text: r.title }), h('div', { class: 'muted', text: `${r.origin || ''} ${r.tags || ''}` })) },
    { label: '难度', get: (r) => badge(r.difficultyLabel || api.dictLabel('difficulty', r.difficulty), 'info') },
    { label: '知识点', get: (r) => h('div', { class: 'bar' }, (r.knowledges || []).slice(0, 3).map((k) => badge(k.name))) },
    { label: '状态', get: (r) => statusBadge(r.status, api.dictLabel('problem_status', r.status)) },
    { label: '使用', key: 'usage_count', align: 'right' },
    { label: '错误率', get: (r) => (r.wrong_rate ? badge(r.wrong_rate + '%', r.wrong_rate > 70 ? 'danger' : r.wrong_rate > 40 ? 'warn' : 'ok') : '-'), align: 'right' },
    { label: '提交人', key: 'submitter' },
  ],
  onRow: true,
  detail: (row) => problemDetail(row),
  rowActions: [
    { label: '提审', perm: 'qb:create', show: (r) => r.status === 'draft' || r.status === 'rejected', run: async (row, reload) => { await api.post(`/problems/${row.id}/submit-review`, {}); toast('已提交审核', 'ok'); reload(); } },
    { label: '审核', perm: 'qb:review', show: (r) => r.status === 'pending', run: (row, reload) => formModal({ title: '审核：' + row.title, fields: [
      { name: 'pass', label: '结论', type: 'select', required: true, options: [{ value: '1', label: '通过入库' }, { value: '0', label: '驳回' }] },
      { name: 'reason', label: '意见/驳回理由', full: true, hint: '驳回必填，如缺少数据范围' }],
    onSubmit: async (v) => { await api.post(`/problems/${row.id}/review`, { pass: v.pass === '1', reason: v.reason }); toast('已处理', 'ok'); reload(); } }) },
    { label: '查重', run: async (row) => { const s = await api.get('/problems/similar', { title: row.title, id: row.id });
      modal({ title: '相似题：' + row.title, wide: true, body: card('按标题相似度排序', table([
        { label: '编号', key: 'code' }, { label: '题名', key: 'title' },
        { label: '相似度', get: (r) => badge((r.similarity * 100).toFixed(0) + '%', r.similarity > .7 ? 'danger' : r.similarity > .4 ? 'warn' : 'ok') },
        { label: '难度', get: (r) => api.dictLabel('difficulty', r.difficulty) }], s)) }); } },
    { label: '编辑', perm: 'qb:update', run: (row, reload) => problemForm(row, reload) },
  ],
  create: { perm: 'qb:create', title: '录入新题', wide: true, fields: async () => problemFields(), body: (v, ctx) => api.post('/problems', v).catch((e) => { throw new Error(e.code === 40055 ? e.message + '（可在知识点页把它重新启用，或改绑启用的专题）' : e.message); }) },
  toolbar: [
    (state, load) => schemeBox(state, load),
    () => h('button', { class: 'btn', text: '随机抽题（组队/模拟赛用）', onclick: async () => {
      const list = await api.get('/problems/random', { count: 8 });
      modal({ title: '随机 8 题（已计入使用次数）', wide: true, body: table([{ label: '编号', key: 'code' }, { label: '题名', key: 'title' },
        { label: '难度', get: (r) => api.dictLabel('difficulty', r.difficulty) }], list) }); } }),
    () => h('button', { class: 'btn', text: '覆盖度分析', onclick: coverageBox }),
    () => (api.can('qb:export') ? h('button', { class: 'btn', text: '导出 CSV', onclick: () => api.download('/problems/export', {}) }) : null),
    () => h('button', { class: 'btn', text: '批量导入', onclick: () => formModal({ title: '批量导入题目（JSON 数组）', wide: true, fields: [
      { name: 'rows', label: '内容', type: 'json', required: true, full: true, value: [{ title: '示例·最短路', difficulty: '3', origin: 'Codeforces', statement: '…' }] }],
    onSubmit: async (v) => { const r = await api.post('/problems/batch', { rows: v.rows }); toast(`新增 ${r.created}，跳过 ${r.skipped} 重复`, 'ok'); softRefresh(); } }) }),
  ],
});

function problemFields(row = {}) {
  return [
    { name: 'title', label: '题名', required: true, value: row.title },
    { name: 'code', label: '编号（留空自动生成）', value: row.code },
    { name: 'difficulty', label: '难度', type: 'select', required: true, value: row.difficulty, options: api.dictOptions('difficulty') },
    { name: 'origin', label: '出处', value: row.origin, placeholder: '原创 / CF / 校赛' },
    { name: 'judge_link', label: 'OJ 链接', value: row.judge_link, full: true },
    { name: 'time_limit_ms', label: '时限(ms)', type: 'number', value: row.time_limit_ms || 1000 },
    { name: 'memory_limit_mb', label: '内存(MB)', type: 'number', value: row.memory_limit_mb || 256 },
    { name: 'statement', label: '题面', type: 'textarea', required: true, value: row.statement, full: true },
    { name: 'input_desc', label: '输入说明', type: 'textarea', value: row.input_desc },
    { name: 'output_desc', label: '输出说明', type: 'textarea', value: row.output_desc },
    { name: 'sample_io', label: '样例（JSON）', type: 'json', value: row.sample_io },
    { name: 'hint', label: '提示', type: 'textarea', value: row.hint, full: true },
    { name: 'tags', label: '标签', value: row.tags },
    { name: 'knowledgeIds', label: '关联知识点 id', value: (row.knowledgeIds || []).join(','), full: true, hint: '逗号分隔；决定覆盖度与推荐' },
  ];
}

function problemForm(row, reload) {
  formModal({ title: '编辑题目：' + row.title, wide: true, fields: problemFields(row), onSubmit: async (v) => {
    if (v.knowledgeIds) v.knowledgeIds = String(v.knowledgeIds).split(',').map((x) => Number(x)).filter(Boolean);
    await api.patch(`/problems/${row.id}`, v); toast('已保存', 'ok'); reload(); } });
}

const problemDetail = (row) => {
  const box = h('div', {}, h('div', { class: 'bar' }, h('span', { class: 'spin' }), ' 加载题目与题解…'));
  api.get(`/problems/${row.id}`).then((p) => {
    clear(box);
    box.appendChild(card(`${p.code} · ${p.title}`, kv([
      ['难度', api.dictLabel('difficulty', p.difficulty)], ['状态', api.dictLabel('problem_status', p.status)],
      ['出处', p.origin], ['时限/内存', `${p.time_limit_ms}ms / ${p.memory_limit_mb}MB`],
      ['知识点', (p.knowledges || []).map((k) => k.name).join(' / ')], ['使用次数', p.usage_count],
      ['错误率', p.wrong_rate + '%'], ['审核', `${p.reviewer || '-'} ${p.reviewed_at || ''}`],
    ])));
    box.appendChild(card('题面', h('div', { style: 'white-space:pre-wrap', text: p.statement || '-' })));
    if (p.sample_io) box.appendChild(card('样例', h('pre', { class: 'mono', text: JSON.stringify(p.sample_io, null, 1) })));
    box.appendChild(card('会员题解（社区共建，可点赞/采纳）', [
      h('div', { class: 'bar', style: 'margin-bottom:8px' }, api.can('qb:solution') ? h('button', { class: 'btn btn-sm primary', text: '+ 提交题解', onclick: () => formModal({ title: '提交题解', fields: [
        { name: 'lang', label: '语言', type: 'select', options: [{ value: 'C++', label: 'C++' }, { value: 'Java', label: 'Java' }, { value: 'Python', label: 'Python' }] },
        { name: 'complexity', label: '复杂度', placeholder: 'O(n log n)' },
        { name: 'content', label: '代码/思路', type: 'textarea', required: true, full: true }],
      onSubmit: async (v) => { await api.post(`/problems/${row.id}/solutions`, v); softRefresh(); } }) }) : null),
      table([{ label: '作者', key: 'author' }, { label: '语言', key: 'lang' }, { label: '复杂度', key: 'complexity' },
        { label: '赞', key: 'likes', align: 'right' }, { label: '状态', get: (r) => statusBadge(r.status, r.status === 'adopted' ? '已采纳' : r.status === 'pending' ? '待审' : '未采纳') },
        { label: '代码', get: (r) => h('pre', { class: 'mono', style: 'max-height:120px;overflow:auto', text: r.content }) },
        { label: '操作', get: (r) => h('div', { class: 'bar' },
          h('button', { class: 'btn btn-sm', text: '👍', onclick: async () => { await api.post(`/solutions/${r.id}/like`, {}); softRefresh(); } }),
          api.can('qb:review') && r.status !== 'adopted' ? h('button', { class: 'btn btn-sm', text: '采纳', onclick: async () => { await api.post(`/solutions/${r.id}/adopt`, {}); softRefresh(); } }) : null) }],
        p.solutions || [])]));
  const ext = h('div', {}, h('div', { class: 'bar' }, h('span', { class: 'spin' }), ' 加载版本 / 测试用例…'));
  box.appendChild(card('题目治理：版本历史 · 测试用例 · 收藏 · 纠错反馈', ext, { sub: '对应主题讨论 2：版本管理 25/47、测试用例 8/47、收藏 24/47、纠错反馈 5/47' }));
  const tcBox = h('div');
  async function renderExt() {
    clear(ext).appendChild(h('div', { class: 'bar' }, h('span', { class: 'spin' }), ' 加载中…'));
    let vers, tcs, fav;
    try {
      vers = await api.get(`/problems/${row.id}/versions`);
      tcs = await api.get(`/problems/${row.id}/testcases`);
      fav = await api.get('/favorites', { size: 500 }).catch(() => ({ list: [] }));
    } catch (e) { clear(ext).appendChild(h('div', { class: 'note', text: e.message })); return; }
    const cur = vers.length ? Math.max(...vers.map((r) => Number(r.version_no))) : 0;
    const scoreSum = tcs.reduce((a, r) => a + Number(r.score || 0), 0);
    const samples = tcs.filter((r) => r.is_sample).length;
    const mine = (fav.list || []).find((x) => Number(x.problem_id) === Number(row.id));
    clear(ext);
    ext.appendChild(h('div', { class: 'bar', style: 'margin-bottom:12px' },
      h('button', { class: 'btn btn-sm' + (mine ? ' primary' : ''), text: mine ? `★ 已收藏（${mine.group_name}）` : '☆ 加入收藏', onclick: async () => {
        try { const r = await api.post('/favorites/toggle', { problem_id: row.id }); toast(r.favorited ? (r.moved ? `已移到「${r.group_name}」` : '已加入我的收藏') : '已取消收藏', 'ok'); renderExt(); } catch (e) { toast(e.message, 'danger'); }
      } }),
      h('button', { class: 'btn btn-sm', text: '提交纠错反馈', onclick: () => fbForm(p) }),
      api.can('qb:update') ? h('button', { class: 'btn btn-sm primary', text: '+ 测试用例', onclick: () => tcForm(row.id, null, renderExt) }) : null,
      api.can('qb:update') ? h('button', { class: 'btn btn-sm', text: '校验用例完整性', onclick: async () => { const x = await api.post(`/problems/${row.id}/testcases/validate`, {}); toast(x.ok ? `用例齐备：${x.count} 个（样例 ${x.samples}），分值合计 ${x.scoreSum}` : '用例待补：' + x.issues.join('；'), x.ok ? 'ok' : 'warn'); } }) : null,
      h('span', { class: 'muted', text: '改题面/难度会自动留一版快照，可回滚' })));

    ext.appendChild(h('div', {}, h('b', { text: `版本历史（最新快照 v${cur || 0}）` }),
      table([
        { label: '版本', get: (r) => h('b', { text: 'v' + r.version_no }) },
        { label: '当时的题名', get: (r) => r.title || '-' },
        { label: '变更字段', get: (r) => h('div', { class: 'bar' }, String(r.changed_fields || '').split(',').filter(Boolean).map((f) => badge(f))) },
        { label: '原因', get: (r) => (r.reason ? h('span', { class: 'muted', text: r.reason }) : '—') },
        { label: '操作人', key: 'created_by' },
        { label: '时间', get: (r) => (r.created_at || '').slice(0, 16) },
        { label: '操作', get: (r) => (api.can('qb:update') ? h('button', { class: 'btn btn-sm', text: '回滚到此版', onclick: () => confirmBox(`把题目内容回滚到 v${r.version_no}？回滚前会先把当前内容存成新版本，不会丢。`, async () => { await api.post(`/problems/${row.id}/rollback/${r.version_no}`, { reason: '版本回滚' }); toast('已回滚', 'ok'); renderExt(); }, 'danger') }) : '-') },
      ], vers, { empty: '暂无历史：题目被编辑过一次才会产生快照（可在上方改难度/题面后回来看）' })));

    ext.appendChild(h('div', { style: 'margin-top:14px' },
      h('div', { class: 'bar', style: 'justify-content:space-between' },
        h('b', { text: `测试用例（${tcs.length} 个 / 样例 ${samples} 个 / 计分合计 ${scoreSum} 分）` }),
        api.can('qb:update') ? h('button', { class: 'btn btn-sm', text: '+ 新增用例', onclick: () => tcForm(row.id, null, renderExt) }) : null),
      h('div', { class: 'muted', style: 'margin:4px 0 8px', text: '用例先入库、供人工核对与赛后复盘；在线判题引擎按讨论区共识（13/47 楼）放二期，qb_problem.judge_link 已预留。' }),
      tcBox));
    paintTc(tcs);
  }
  function paintTc(tcs) {
    clear(tcBox).appendChild(table([
      { label: '用例', get: (r) => h('div', {}, h('b', { text: r.name }), r.is_sample ? badge('样例', 'ok') : null, r.data_size ? h('span', { class: 'muted', text: ` ${r.data_size}B` }) : null) },
      { label: '分值', get: (r) => (Number(r.score) === 0 ? '仅样例' : r.score), align: 'right' },
      { label: '输入', get: (r) => h('pre', { class: 'mono', style: 'max-height:80px;overflow:auto', text: r.input_text || '(标准输入)' }) },
      { label: '期望输出', get: (r) => h('pre', { class: 'mono', style: 'max-height:80px;overflow:auto', text: r.output_text || '—' }) },
      { label: '考察点', get: (r) => r.description || '-' },
      { label: '操作', get: (r) => (api.can('qb:update') ? h('div', { class: 'bar' },
        h('button', { class: 'btn btn-sm ghost', text: '改', onclick: () => tcForm(row.id, r, renderExt) }),
        h('button', { class: 'btn btn-sm ghost', text: '删', onclick: () => confirmBox(`删除用例「${r.name}」？`, async () => { await api.del(`/testcases/${r.id}`); toast('已删除', 'ok'); renderExt(); }, 'danger') })) : '-') },
    ], tcs, { empty: '暂无测试用例，点右上「+ 新增用例」补 hack 数据（期望输出必填，否则 40059）' }));
  }
  renderExt();

  }).catch((e) => { clear(box).appendChild(h('div', { class: 'note', text: e.message })); });
  return box;
};

async function coverageBox() {
  const d = await api.get('/problems/stats/coverage');
  modal({ title: '题库覆盖度与薄弱知识点', wide: true, body: h('div', {},
    kv([['已审题目', d.totalProblems], ['知识点覆盖率', d.coverage + '%']]),
    h('div', { class: 'grid g2', style: 'margin-top:12px' },
      card('题量偏少的知识点', barList(d.weakPoints.map((k) => ({ label: k.name, value: k.problemCount, tone: 'warn' })))),
      card('全部知识点题量', barList(d.detail.slice(0, 20).map((k) => ({ label: k.name, value: k.problemCount, tone: 'ok' })))))) });
}

/* ---------------------------------------------------------------- 训练管理 */

const training = async (query) => {
  const [plans, deptList, stages, tpls] = await Promise.all([
    api.get('/training/plans', { size: 50 }), api.get('/depts'),
    api.get('/training/stages', { size: 50 }).then((d) => d.list).catch(() => []),
    api.get('/training/task-templates', { size: 30 }).then((d) => d.list).catch(() => []),
  ]);
  return h('div', {},
    listView({
      title: '训练计划（周期/专项/赛前）',
      desc: '计划是任务的容器：可手动指定负责人、起止日期与目标题量，也可按能力画像薄弱点自动生成草稿。'
        + '自动生成的计划只是草稿，教练确认后才下发给队员——选题可自动，计划不自动拍板。',
      fetch: (q) => api.get('/training/plans', q),
      toolbar: [async () => {
        if (!api.can('trn:create')) return null;
        const tierOpts = await api.dictOptions('member_tier');
        return h('button', {
          class: 'btn', text: '按薄弱点自动生成草稿',
          onclick: () => formModal({
            title: '自动生成训练计划（纯规则，不接外部模型）',
            fields: [
              { name: 'days', label: '周期天数（1~30）', type: 'number', value: 5, required: true },
              { name: 'perDay', label: '每日题量（1~10）', type: 'number', value: 2, required: true },
              { name: 'weakTop', label: '取薄弱知识点数（1~10）', type: 'number', value: 3, required: true },
              { name: 'tier', label: '限定梯队', type: 'select', options: tierOpts, placeholder: '不限（全体正式会员）' },
              { name: 'name', label: '计划名（留空自动生成）' },
              { name: 'remark', label: '备注', full: true }],
          onSubmit: async (v) => {
            const body = { days: Number(v.days), perDay: Number(v.perDay), weakTop: Number(v.weakTop) };
            if (v.tier) body.tier = v.tier;
            if (v.name) body.name = v.name;
            if (v.remark) body.remark = v.remark;
            const r = await api.post('/training/plans/generate', body);
            modal({
              title: `草稿已生成：${r.code}（未下发）`,
              body: h('div', {},
                h('div', { class: 'note', text: r.message || '' }),
                h('div', { class: 'sub-h', text: '依据的薄弱知识点' }),
                table([
                  { label: '知识点', key: 'name' },
                  { label: '平均掌握度', get: (w) => badge(String(w.mastery), w.mastery < 40 ? 'danger' : 'warn'), align: 'right' },
                  { label: '目标难度', get: (w) => 'L' + w.targetDifficulty, align: 'right' },
                  { label: '候选题数', key: 'candidates', align: 'right' },
                ], (r.weakPoints || [])),
                h('div', { class: 'muted', style: 'margin-top:8px', text: `共 ${r.tasks} 个每日任务 / ${r.items} 道题，状态草稿。在计划列表点「确认下发」才会通知队员。` })),
            });
          },
        }),
        });
      }],
      columns: [
        { label: '编号', key: 'code' },
        { label: '计划', get: (r) => h('div', {}, h('b', { text: r.name }), h('div', { class: 'muted', text: `${r.start_date} ~ ${r.end_date} · ${r.goal || ''}` })) },
        { label: '类型', get: (r) => badge(api.dictLabel('plan_type', r.plan_type), 'info') },
        { label: '来源', get: (r) => h('div', {}, badge(r.sourceLabel || '手动创建', r.source === 'auto' ? 'warn' : 'muted'), r.needConfirm ? h('div', { class: 'muted', text: '待确认' }) : null) },
        { label: '负责人', get: (r) => (r.owner ? r.owner.name : '-') },
        { label: '任务数', key: 'taskCount', align: 'right' },
        { label: '完成率', get: (r) => badge(r.doneRate + '%', r.doneRate >= 80 ? 'ok' : r.doneRate >= 50 ? 'warn' : 'danger') },
        { label: '状态', get: (r) => statusBadge(r.status, r.status === 'active' ? '进行中' : r.status) },
      ],
      rowActions: [
        { label: '查看任务', run: (row) => location.hash = '#/training?plan_id=' + row.id },
        {
          label: '确认下发', perm: 'trn:assign', show: (row) => !!row.needConfirm,
          run: (row, reload) => formModal({
            title: `确认下发自动生成计划：${row.name}`,
            fields: [{ name: 'note', label: '教练备注（会随通知发给队员）', type: 'textarea', full: true, required: true }],
            onSubmit: async (v) => {
              const r = await api.post(`/training/plans/${row.id}/confirm`, { note: v.note });
              toast(`已下发：${r.tasks} 个任务 / ${r.assigned} 条分配`, 'ok');
              reload();
            },
          }),
        },
      ],
      create: { perm: 'trn:create', title: '新建训练计划', fields: async () => [
        { name: 'name', label: '计划名称', required: true }, { name: 'code', label: '编号' },
        { name: 'plan_type', label: '类型', type: 'select', options: await api.dictOptions('plan_type') },
        { name: 'start_date', label: '起始', type: 'date' }, { name: 'end_date', label: '截止', type: 'date' },
        { name: 'target_count', label: '目标题量', type: 'number' },
        { name: 'goal', label: '训练目标', full: true }],
      body: (v) => api.post('/training/plans', v) },
    }),
    listView({
      title: '训练任务',
      desc: '任务 = 题单 + 起止时间 + 必填标记；下发后按人生成分配记录，可看完成进度与逾期。',
      params: { plan_id: (typeof query === 'object' ? query.plan_id : undefined), stage_id: (typeof query === 'object' ? query.stage_id : undefined) },
      filters: [{ key: 'plan_id', label: '全部计划', options: plans.list.map((p) => ({ value: p.id, label: p.name })) },
        { key: 'stage_id', label: '全部阶段', options: stages.map((s) => ({ value: s.id, label: s.name })) },
        { key: 'tier', label: '全部梯队', options: await api.dictOptions('member_tier') }],
      fetch: (q) => api.get('/training/tasks', q),
      columns: [
        { label: '任务', get: (r) => h('div', {}, h('b', { text: r.title }), h('div', { class: 'muted', text: `${r.items ? r.items.length : 0} 道题${r.templateName ? ' · 来自「' + r.templateName + '」' : ''}` })) },
        { label: '类型', get: (r) => badge(api.dictLabel('task_type', r.task_type), 'info') },
        { label: '阶段', get: (r) => (r.stageName ? badge(r.stageName, 'muted') : '-'), nowrap: false },
        { label: '起', key: 'start_at' }, { label: '截止', key: 'deadline' },
        { label: '必填', get: (r) => (r.required ? badge('必做', 'warn') : badge('选做', 'muted')) },
        { label: '定向', get: (r) => h('div', {}, r.teamName ? badge('队伍：' + r.teamName, 'danger') : null, r.tier ? badge(api.dictLabel('member_tier', r.tier), 'warn') : null) },
        { label: '权重', get: (r) => (r.weight && r.weight !== 1 ? badge('×' + r.weight, 'info') : '×1'), align: 'right' },
        { label: '完成', get: (r) => (r.stats ? `${r.stats.done}/${r.stats.total}` : '-'), align: 'right' },
        { label: '逾期', get: (r) => (r.stats && r.stats.overdue ? badge(r.stats.overdue + ' 人', 'danger') : badge('0', 'muted')), align: 'right' },
        { label: '状态', get: (r) => statusBadge(r.status, { scheduled: '待定时下发', published: '已发布', assigned: '已下发', closed: '已结束', ongoing: '进行中' }[r.status] || r.status) },
      ],
      rowActions: [
        { label: '题单', run: (row) => taskItems(row) },
        { label: '下发', perm: 'trn:assign', show: (row) => row.status !== 'scheduled', run: async (row, reload) => formModal({ title: '下发任务：' + row.title, fields: [
          { name: 'mode', label: '下发范围', type: 'select', required: true, options: [{ value: 'all', label: '全体在会会员' }, { value: 'dept', label: '按部门' }, { value: 'tier', label: '按训练梯队' }, { value: 'custom', label: '指定会员 id' }] },
          { name: 'dept_id', label: '部门', type: 'select', options: deptList.map((d) => ({ value: d.id, label: d.name })) },
          { name: 'tier', label: '梯队', type: 'select', options: await api.dictOptions('member_tier') },
          { name: 'member_ids', label: '会员 id 列表', full: true, placeholder: '逗号分隔' },
          { name: 'end_time', label: '个人截止时间', type: 'date', hint: '留空则用任务截止日期' }],
        onSubmit: async (v) => {
          if (v.mode === 'all') { delete v.dept_id; delete v.tier; } else if (v.mode === 'dept') { delete v.member_ids; delete v.tier; } else if (v.mode === 'tier') { delete v.member_ids; delete v.dept_id; } else { v.member_ids = String(v.member_ids || '').split(',').map((x) => Number(x)).filter(Boolean); delete v.dept_id; delete v.tier; }
          delete v.mode;
          const r = await api.post(`/training/tasks/${row.id}/assign`, v); toast(`新增 ${r.created} 条分配，已存在 ${r.exists} 条`, 'ok'); reload(); } }) },
        { label: '定时下发', perm: 'trn:assign', run: (row, reload) => formModal({ title: '定时下发：' + row.title, fields: [
          { name: 'publish_at', label: '下发时间', full: true, value: row.publish_at || '', placeholder: 'YYYY-MM-DD HH:MM:SS，留空=立即下发' },
          { name: 'tip', type: 'group', label: '说明：到点后由「扫描待下发任务」自动建分配并推送站内信；定时时间不能晚于任务截止日。' }],
        onSubmit: async (v) => { await api.patch(`/training/tasks/${row.id}/schedule`, { publish_at: v.publish_at || null }); toast(v.publish_at ? `已排定 ${v.publish_at} 自动下发` : '已改为立即下发', 'ok'); reload(); } }) },
        { label: '存为模板', perm: 'trn:create', run: (row) => formModal({ title: '把该任务的题单存成可复用模板', fields: [
          { name: 'name', label: '模板名', required: true, value: row.title + '（模板）' },
          { name: 'duration_days', label: '默认训练天数', type: 'number', value: 7 },
          { name: 'description', label: '用途说明', full: true }],
        onSubmit: async (v) => { const r = await api.post('/training/task-templates', { ...v, task_id: row.id }); toast(`已保存模板，含 ${r.itemCount} 道题`, 'ok'); } }) },
        { label: '进度', run: (row) => taskProgress(row) },
      ],
      toolbar: [() => (tpls.length ? h('button', { class: 'btn', text: `从模板生成任务（${tpls.length}）`, onclick: () => formModal({ title: '用模板新建任务', fields: [
        { name: 'tpl', label: '选择模板', type: 'select', required: true, options: tpls.map((t) => ({ value: t.id, label: `${t.name}（${t.itemCount} 题 / ${t.duration_days} 天）` })) },
        { name: 'title', label: '任务名（留空自动生成）' },
        { name: 'plan_id', label: '所属计划', type: 'select', options: plans.list.map((p) => ({ value: p.id, label: p.name })) },
        { name: 'stage_id', label: '所属阶段', type: 'select', options: stages.map((s) => ({ value: s.id, label: s.name })) },
        { name: 'publish_at', label: '定时下发', full: true, placeholder: 'YYYY-MM-DD HH:MM:SS，留空=立即发布' }],
      onSubmit: async (v) => { const r = await api.post(`/training/task-templates/${v.tpl}/apply`, { plan_id: v.plan_id, stage_id: v.stage_id, title: v.title, publish_at: v.publish_at || null }); toast(`已生成任务 ${r.code}（${r.itemCount} 题，${r.status === 'scheduled' ? '将于 ' + r.publish_at + ' 自动下发' : '已发布'}）`, 'ok'); softRefresh(); } }) }) : null),
        () => (api.can('trn:assign') ? h('button', { class: 'btn', text: '扫描待下发任务', onclick: async () => { const r = await api.post('/training/tasks/publish-due', {}); toast(r.published ? `已自动下发 ${r.published} 个任务` : '当前没有到点的定时任务', r.published ? 'ok' : 'info'); softRefresh(); } }) : null)],
      create: { perm: 'trn:create', title: '新建训练任务', fields: async () => [
        { name: 'title', label: '任务名', required: true },
        { name: 'task_type', label: '类型', type: 'select', options: await api.dictOptions('task_type') },
        { name: 'plan_id', label: '所属计划', type: 'select', required: true, options: plans.list.map((p) => ({ value: p.id, label: p.name })) },
        { name: 'stage_id', label: '训练阶段', type: 'select', options: stages.map((s) => ({ value: s.id, label: `${s.name}（${s.start_date}~${s.end_date}）` })), hint: '可不填；填写后任务纳入阶段完成率与阶段小结' },
        { name: 'start_at', label: '起始', type: 'date' }, { name: 'deadline', label: '截止', type: 'date', required: true },
        { name: 'tier', label: '面向梯队', type: 'select', options: await api.dictOptions('member_tier'), hint: '留空为全体' },
        { name: 'weight', label: '积分权重', type: 'number', value: 1, hint: '周测/模拟赛可调高' },
        { name: 'publish_at', label: '定时下发', full: true, placeholder: 'YYYY-MM-DD HH:MM:SS，留空=立即发布' },
        { name: 'required', label: '必做', type: 'checkbox', value: true },        { name: 'problemIds', label: '题单（题目 id）', full: true, placeholder: '逗号分隔，可在题库页复制' }],
      body: async (v) => {
        v.required = v.required ? 1 : 0;
        if (v.weight) v.weight = Number(v.weight);
        const ids = String(v.problemIds || '').split(',').map((x) => Number(x)).filter(Boolean);
        delete v.problemIds;
        const t = await api.post('/training/tasks', v);
        if (ids.length) await api.post(`/training/tasks/${t.id}/items`, { problemIds: ids });
        return t; },
      wide: true },
    }));
};

async function taskItems(task) {
  const list = task.items || [];
  modal({ title: `题单：${task.title}`, wide: true, body: card('共 ' + list.length + ' 题', [
    table([{ label: '题号', get: (r) => (r.problem ? r.problem.code : r.problem_id) }, { label: '题名', get: (r) => (r.problem ? r.problem.title : '-') },
      { label: '难度', get: (r) => (r.problem ? api.dictLabel('difficulty', r.problem.difficulty) : '-') },
      { label: '必做', get: (r) => (r.required ? badge('必做', 'warn') : badge('选做', 'muted')) }], list),
    h('div', { class: 'note', style: 'margin-top:10px', text: '题单可从题库「随机抽题」或按知识点筛选后复制 id 追加。' })]) });
}

async function taskProgress(task) {
  const rows = await api.get(`/training/tasks/${task.id}/progress`);
  modal({ title: `完成情况：${task.title}`, wide: true, body: h('div', {},
    kv([['应收', rows.length], ['已完成', rows.filter((r) => r.status === 'done').length], ['逾期', rows.filter((r) => r.isOverdue).length]]),
    card('明细', table([
      { label: '会员', get: (r) => `${r.name}（${r.code}）` }, { label: '部门', key: 'dept' },
      { label: '状态', get: (r) => statusBadge(r.status, r.status === 'done' ? '已完成' : r.status === 'doing' ? '进行中' : '未开始') },
      { label: '提交/通过', get: (r) => `${r.submit_count}/${r.accepted_count}` }, { label: '得分', key: 'score' },
      { label: '完成时间', key: 'done_at' }, { label: '逾期', get: (r) => (r.isOverdue ? badge('逾期', 'danger') : '-') },
    ], rows))) });
}

/* -------------------------------------------------------------- 我的训练 */

const mytasks = async () => {
  const d = await api.get('/training/my/tasks', { size: 50 });
  return h('div', {},
    card('我的训练任务', [
      h('div', { class: 'bar', style: 'margin-bottom:8px' }, h('button', { class: 'btn', text: '我的周规划 / 复盘 / 积分 / 补卡 →', onclick: () => { location.hash = '#/mygrowth'; } })),
      table([
        { label: '任务', get: (r) => h('div', {}, h('b', { text: r.title || ('任务 #' + r.task_id) }), h('div', { class: 'muted', text: `${r.taskTypeLabel || ''} · 截止 ${r.deadline || '-'}` })) },
        { label: '题数', get: (r) => (r.problems ? r.problems.length : 0), align: 'right' },
        { label: '进度', get: (r) => badge(`${r.done_count || 0}/${r.total_count || (r.problems ? r.problems.length : 0)}`) },
        { label: '阶段', get: (r) => (r.stageName ? badge(r.stageName, 'muted') : '-'), align: 'right' },
        { label: '权重', get: (r) => (r.weight && r.weight !== 1 ? badge('×' + r.weight, 'info') : '×1'), align: 'right' },
        { label: '状态', get: (r) => statusBadge(r.status, { done: '已完成', doing: '进行中', pending: '未开始' }[r.status] || r.status) },
        { label: '逾期', get: (r) => (r.isOverdue ? badge('已逾期', 'danger') : '-') },
        { label: '操作', get: (r) => (r.status !== 'done' ? h('button', { class: 'btn btn-sm primary', text: '登记完成', onclick: () => submitBox(r) }) : badge('已提交', 'ok')) },
      ], d.list),
      pager(d, () => softRefresh())],
    { sub: `共 ${d.total} 条` }));
};

function submitBox(a) {
  formModal({ title: '登记完成情况：' + (a.title || '#' + a.id), fields: [
    { name: 'submit_count', label: '提交次数', type: 'number', value: a.submit_count || 0 },
    { name: 'accepted_count', label: '通过次数', type: 'number', value: a.accepted_count || 0 },
    { name: 'score', label: '得分（选填）', type: 'number', step: '0.1' },
    { name: 'submit_url', label: '提交链接/仓库', full: true, hint: '训练系统不对接外部 OJ 自动抓取，此处登记手工凭据' },
    { name: 'remark', label: '备注', full: true }],
  onSubmit: async (v) => { await api.post(`/training/assignments/${a.id}/submit`, v); toast('已登记', 'ok'); softRefresh(); } });
}

/* ---------------------------------------------------------- 打卡与成绩 */

function schemeBox(state, load) {
  const sel = h('select', { title: '保存过的筛选条件，选中即套用' });
  let last = [];
  const fill = () => api.get('/search-schemes').then((rows) => {
    last = rows; clear(sel);
    sel.appendChild(h('option', { value: '', text: '常用检索方案（' + rows.length + '）' }));
    rows.forEach((x) => sel.appendChild(h('option', { value: x.id, text: x.name + (x.is_public ? ' · 共享' : '') + '（用 ' + (x.use_count || 0) + ' 次）' })));
  }).catch(() => {});
  fill();
  sel.onchange = async () => {
    const id = Number(sel.value); if (!id) return;
    const d = await api.post('/search-schemes/' + id + '/use', {});
    Object.entries(d.params || {}).forEach(([k, v]) => { if (k === 'keyword') state.keyword = v; else state.params[k] = v; });
    state.page = 1; load(); fill(); toast('已套用方案「' + d.name + '」', 'ok');
  };
  return h('div', { class: 'bar' }, h('span', { class: 'muted', text: '常用检索：' }), sel,
    h('button', { class: 'btn', text: '存为方案', onclick: () => formModal({ title: '把当前筛选存成常用检索方案', fields: [
      { name: 'name', label: '方案名', required: true, value: '高错误率的 4~5 级题' },
      { name: 'cond', label: '当前条件（可手改）', type: 'json', full: true, value: Object.assign({ ...state.params }, state.keyword ? { keyword: state.keyword } : {}) },
      { name: 'is_public', label: '共享给协会其他人', type: 'checkbox' }],
      onSubmit: async (v) => { await api.post('/search-schemes', { name: v.name, params: v.cond, is_public: v.is_public ? 1 : 0 }); toast('已保存，下次进题库直接选', 'ok'); fill(); } }) }),
    h('button', { class: 'btn ghost', text: '删除', onclick: async () => {
      const id = Number(sel.value); if (!id) { toast('先在左侧选中要删的方案', 'warn'); return; }
      const s2 = last.find((x) => x.id === id); if (s2 && !s2.mine && !api.can('qb:export')) { toast('只能删除自己的方案', 'warn'); return; }
      await api.del('/search-schemes/' + id); toast('已删除', 'ok'); fill(); } }));
}

const checkin = async () => h('div', {},
  listView({
    title: '日常打卡',
    desc: '支持单人登记与按名单批量登记（到/迟/请假/缺席），是考核出勤分的原始依据。',
    fetch: (q) => api.get('/training/checkin', q),
    filters: [{ key: 'status', label: '全部状态', options: await api.dictOptions('checkin_status') }],
    columns: [
      { label: '日期', key: 'checkin_date' },
      { label: '会员', get: (r) => r.member_name || ('#' + r.member_id) },
      { label: '类型', get: (r) => badge(api.dictLabel('task_type', r.checkin_type), 'info') },
      { label: '状态', get: (r) => statusBadge(r.status, api.dictLabel('checkin_status', r.status)) },
      { label: '时长', get: (r) => (r.duration_min ? (r.duration_min / 60).toFixed(1) + ' h' : '-'), align: 'right' },
      { label: '完成题数', get: (r) => (r.solved_count === null || r.solved_count === undefined ? '-' : r.solved_count), align: 'right' },
      { label: '遇到的问题', get: (r) => r.problem_note || '-', nowrap: false },
      { label: '备注', key: 'remark', nowrap: false },
      { label: '补卡审批', get: (r) => (r.applyStatusLabel && r.applyStatusLabel !== '无' ? badge(r.applyStatusLabel, r.apply_status === 'approved' ? 'ok' : r.apply_status === 'rejected' ? 'danger' : 'warn') : '-'), align: 'right' },
      { label: '审批人/意见', get: (r) => (r.approver ? `${r.approver}：${r.approve_note || ''}` : '-') },
      { label: '登记人', key: 'created_by' },
    ],
    create: { perm: 'trn:do', title: '登记打卡', fields: async () => [
      { name: 'member_id', label: '会员 id', type: 'number', required: true },
      { name: 'checkin_date', label: '日期', type: 'date', required: true, value: new Date().toISOString().slice(0, 10) },
      { name: 'checkin_type', label: '类型', type: 'select', options: api.dictOptions('task_type') },
      { name: 'status', label: '状态', type: 'select', required: true, options: api.dictOptions('checkin_status') },
      { name: 'duration_min', label: '训练时长(分钟)', type: 'number', hint: '选填，用于训练量统计' },
      { name: 'solved_count', label: '完成题数', type: 'number', hint: '选填' },
      { name: 'problem_note', label: '遇到的问题', full: true, hint: '一句话即可，复盘时可直接引用' },
      { name: 'remark', label: '备注', full: true }],
    body: (v) => api.post('/training/checkin', { ...v, duration_min: v.duration_min ? Number(v.duration_min) : null, solved_count: v.solved_count === '' || v.solved_count === undefined ? null : Number(v.solved_count) }) },
    rowActions: [{ label: '申请补卡', perm: 'trn:do', show: (row) => !row.apply_status || row.apply_status === 'none', run: (row, reload) => formModal({ title: `申请补卡：${row.member_name || row.member_id} ${row.checkin_date}`, fields: [
      { name: 'want_status', label: '申请补为', type: 'select', options: api.dictOptions('checkin_status'), value: 'present' },
      { name: 'reason', label: '事由（必填，教练据此审批）', type: 'textarea', required: true, full: true }],
    onSubmit: async (v) => { await api.post('/training/checkin/apply', { checkin_date: row.checkin_date, reason: v.reason, want_status: v.want_status, member_id: row.member_id }); toast('已提交，等待部长或教练审批', 'ok'); reload(); } }) }],
    toolbar: [() => h('button', { class: 'btn', text: '批量打卡', onclick: batchBox }),
      () => h('button', { class: 'btn', text: '补卡审批台', onclick: () => { location.hash = '#/trngov'; } }),
      () => h('button', { class: 'btn', text: '导出考勤', onclick: () => api.download('/reports/export', { code: 'checkin' }) })],
  }),
  listView({
    title: '训练成绩（可导入）',
    desc: '按平台/OJ 导入成绩，来源标注 csv/manual，供能力画像与排行使用；外部 OJ 自动抓取列入暂缓。',
    fetch: (q) => api.get('/training/scores', q),
    columns: [
      { label: '会员', get: (r) => r.memberName || ('#' + r.member_id) },
      { label: '平台', key: 'platform' }, { label: '账号', key: 'handle' },
      { label: '知识点', get: (r) => r.knowledge_name || '-' },
      { label: '通过', key: 'solved_count', align: 'right' }, { label: '提交', key: 'submit_count', align: 'right' },
      { label: 'rating', key: 'rating' }, { label: '周期', key: 'period' }, { label: '来源', key: 'source' },
    ],
    toolbar: [() => (api.can('trn:import') ? h('button', { class: 'btn primary', text: '导入成绩 CSV', onclick: importScoreBox }) : null),
      () => h('button', { class: 'btn', text: '导出排行', onclick: () => api.download('/training/ranking/export', {}) })],
  }));

async function batchBox() {
  const members = await api.get('/members', { member_status: 'active', size: 200 });
  const rows = members.list.map((m) => ({ id: m.id, name: m.name, status: 'present' }));
  const body = h('div', {},
    h('div', { class: 'field' }, h('label', { text: '打卡日期' }), h('input', { type: 'date', id: 'ci-date', value: new Date().toISOString().slice(0, 10) })),
    h('div', { class: 'note', text: '默认全部「到」，可按实际改成迟到/请假/缺席。' }),
    card('名单', table([
      { label: '会员', key: 'name' },
      { label: '状态', get: (r) => h('select', { dataset: { id: r.id }, onchange: (e) => { r.status = e.target.value; } },
        [{ value: 'present', label: '到' }, { value: 'late', label: '迟到' }, { value: 'leave', label: '请假' }, { value: 'absent', label: '缺席' }]
          .map((o) => h('option', { value: o.value, text: o.label, selected: o.value === r.status }))) },
    ], rows), { sub: `${rows.length} 人` }));
  modal({ title: '批量打卡登记', wide: true, body, footer: [
    h('button', { class: 'btn', text: '取消' }),
    h('button', { class: 'btn primary', text: '提交', onclick: async () => {
      const date = document.getElementById('ci-date').value;
      const res = await api.post('/training/checkin/batch', { checkin_date: date, rows: rows.map((r) => ({ member_id: r.id, status: r.status })) });
      toast(`已登记 ${res.created} 条${res.skipped ? '，跳过 ' + res.skipped : ''}`, 'ok'); modalClose();
    } })] });
  function modalClose() { const m = document.querySelector('.modal-mask'); if (m) m.remove(); softRefresh(); }
}

async function importScoreBox() {
  formModal({ title: '导入训练成绩', wide: true, fields: [
    { name: 'platform', label: '平台', required: true, value: 'Codeforces' },
    { name: 'rows', label: '数据（JSON 数组）', type: 'json', required: true, full: true,
      value: [{ name: '王五', solved: 12, submit: 20, rating: '1650' }, { name: '不存在的人', solved: 1 }] }],
  onSubmit: async (v) => {
    const r = await api.post('/training/scores/import', { platform: v.platform, rows: v.rows });
    modal({ title: `导入结果：成功 ${r.imported} 条`, body: h('div', {},
      kv([['成功', r.imported], ['失败', (r.failed || []).length]]),
      (r.failed || []).length ? card('失败行（按行号返回原因）', table([{ label: '行', key: 'row' }, { label: '原因', key: 'msg', nowrap: false }], r.failed)) : null) });
  } });
}

function tcForm(pid, row, after) {
  formModal({ title: (row ? '编辑' : '新增') + '测试用例', wide: true, fields: [
    { name: 'name', label: '用例名', required: true, value: (row && row.name) || 'hack-边界' },
    { name: 'input_text', label: '输入', type: 'textarea', value: (row && row.input_text) || '', full: true, hint: '留空表示无输入（标准输入场景）' },
    { name: 'output_text', label: '期望输出', type: 'textarea', required: !row, value: (row && row.output_text) || '', full: true, hint: '新增必填，否则报 40059' },
    { name: 'is_sample', label: '作为题面样例公开', type: 'checkbox', value: !!(row && row.is_sample) },
    { name: 'score', label: '分值', type: 'number', value: row ? row.score : 20, hint: '计分用例分值合计标准是 100；0 表示仅作样例' },
    { name: 'description', label: '考察点', value: (row && row.description) || '边界：n=0' }],
  onSubmit: async (v) => {
    v.is_sample = v.is_sample ? 1 : 0;
    if (row) await api.patch(`/testcases/${row.id}`, v); else await api.post(`/problems/${pid}/testcases`, v);
    toast('已保存', 'ok');
    if (after) after();
  } });
}

function fbForm(p) {
  formModal({ title: `题目纠错：${p.code || ''} ${p.title}`, wide: true, fields: [
    { name: 'feedback_type', label: '问题类型', type: 'select', required: true, options: api.dictOptions('feedback_type') },
    { name: 'description', label: '问题描述', type: 'textarea', required: true, full: true, hint: '至少 5 个字：写清在哪一步、什么数据、期望是什么' },
    { name: 'evidence', label: '佐证（hack 数据 / WA 记录）', type: 'textarea', full: true }],
  onSubmit: async (v) => {
    const r = await api.post('/feedback', { ...v, problem_id: p.id });
    toast(`工单 ${r.feedback_no} 已提交${r.duplicatedAs ? '（同类问题已有 ' + r.duplicatedAs + ' 在处理）' : ''}，处理完会自动通知你`, 'ok');
  } });
}

export default { knowledge, problems, training, mytasks, checkin };
