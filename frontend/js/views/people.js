/** W1–W4：会员档案、招新流程、异动与申诉、组织架构、电子会员证 */
import * as api from '../api.js';
import { h, card, table, badge, statusBadge, kv, modal, formModal, confirmBox, toast, pager, listView, flowBar, barList } from '../ui.js';

let deptCache = null;
const depts = async () => (deptCache = deptCache || await api.get('/depts'));
const deptName = (id) => { const d = (deptCache || []).find((x) => x.id === id); return d ? d.name : '-'; };

/* ------------------------------------------------------------------ 会员 */

const memberFields = (row = {}) => [
  { name: 'name', label: '姓名', required: true, value: row.name },
  { name: 'student_no', label: '学号', required: true, value: row.student_no, hint: '唯一，用于查重与招新建档' },
  { name: 'college', label: '学院', value: row.college },
  { name: 'major', label: '专业', value: row.major },
  { name: 'grade', label: '年级', value: row.grade, placeholder: '如 2024 / 教师' },
  { name: 'class_name', label: '班级', value: row.class_name },
  { name: 'gender', label: '性别', type: 'select', value: row.gender, options: [{ value: '', label: '未填' }, { value: 'M', label: '男' }, { value: 'F', label: '女' }] },
  { name: 'phone', label: '手机号', value: row.phone },
  { name: 'email', label: '邮箱', value: row.email },
  { name: 'qq', label: 'QQ', value: row.qq },
  { name: 'member_type', label: '会员类型', type: 'select', value: row.member_type, options: () => api.dictOptions('member_type') },
  { name: 'member_status', label: '会籍状态', type: 'select', value: row.member_status, options: () => api.dictOptions('member_status') },
  { name: 'dept_id', label: '所属部门', type: 'select', value: row.dept_id, options: async () => [{ value: '', label: '未分配' }].concat((await depts()).map((d) => ({ value: d.id, label: d.name }))) },
  { name: 'direction', label: '竞赛方向', value: row.direction, placeholder: '如 图论 / DP' },
  { name: 'rating', label: '平台 rating', value: row.rating },
  { name: 'school_status', label: '在校状态', value: row.school_status, placeholder: '在读 / 毕业 / 休学' },
  { name: 'tags', label: '标签', value: row.tags, full: true, hint: '逗号分隔，用于组队互补推荐' },
  { name: 'emergency_contact', label: '紧急联系人', value: row.emergency_contact },
  { name: 'emergency_phone', label: '紧急联系电话', value: row.emergency_phone },
  { name: 'remark', label: '备注', type: 'textarea', value: row.remark, full: true },
];

const members = async (query) => {
  await depts();
  return listView({
    title: '会员档案',
    desc: '一人一档：基本信息 + 部门岗位 + 训练/竞赛/考核记录聚合展示；手机号、学号按角色数据范围自动脱敏。',
    search: true, searchPlaceholder: '搜姓名 / 学号 / 编号',
    params: query || {},
    filters: [
      { key: 'member_status', label: '全部会籍状态', options: await api.dictOptions('member_status') },
      { key: 'member_type', label: '全部会员类型', options: await api.dictOptions('member_type') },
      { key: 'dept_id', label: '全部部门', options: (await depts()).map((d) => ({ value: d.id, label: d.name })) },
    ],
    fetch: (q) => api.get('/members', q),
    columns: async () => [
      { label: '编号', key: 'code' },
      { label: '姓名', get: (r) => h('div', {}, h('b', { text: r.name }), h('div', { class: 'muted', text: r.college || '' })) },
      { label: '学号', key: 'student_no' },
      { label: '年级', key: 'grade' },
      { label: '部门', get: (r) => deptName(r.dept_id) },
      { label: '类型', get: (r) => badge(api.dictLabel('member_type', r.member_type), 'info') },
      { label: '会籍', get: (r) => statusBadge(r.member_status, api.dictLabel('member_status', r.member_status)) },
      { label: '手机号', key: 'phone' },
      { label: '入会时间', key: 'join_at' },
    ],
    onRow: true,
    detail: (row) => memberDetail(row),
    rowActions: [
      { label: '编辑', perm: 'member:update', show: (r) => api.isAllScope() || r.id === api.store.me.memberId,
        run: (row, reload) => formModal({ title: '编辑会员：' + row.name, wide: true, fields: memberFields(row).map(fixSelect),
          onSubmit: async (v) => { const d = await api.patch(`/members/${row.id}`, v); toast(d && d.changed && d.changed.length ? `已更新 ${d.changed.length} 个字段（已留痕）` : '已保存', 'ok'); reload(); } }) },
      { label: '状态', perm: 'member:status', run: (row, reload) => formModal({ title: '变更会籍状态：' + row.name, fields: [
        { name: 'member_status', label: '目标状态', type: 'select', required: true, options: api.dictOptions('member_status'), value: row.member_status, full: true },
        { name: 'withdraw_reason', label: '原因（退会/除名必填）', type: 'select', options: api.dictOptions('withdraw_reason') },
        { name: 'remark', label: '说明', full: true }],
      onSubmit: async (v) => { await api.patch(`/members/${row.id}/status`, v); toast('状态已变更', 'ok'); reload(); } }) },
      { label: '发起异动', perm: 'change:create', run: (row, reload) => changeModal({ member_id: row.id }, reload) },
      { label: '删除', perm: 'member:delete', tone: 'danger', confirm: (r) => `删除会员「${r.name}」？（逻辑删除，历史数据保留，可在回收站恢复）`,
        run: async (row, reload) => { await api.del(`/members/${row.id}`); toast('已删除', 'ok'); reload(); } },
    ],
    create: { perm: 'member:create', title: '新增会员', fields: async () => memberFields().map(fixSelect), body: (v) => api.post('/members', v) },
    toolbar: [
      () => h('button', { class: 'btn', text: '批量导入', onclick: () => importBox() }),
      () => (api.can('member:export') ? h('button', { class: 'btn', text: '导出 CSV', onclick: () => api.download('/members/export', {}) }) : null),
      () => h('button', { class: 'btn', text: '结构统计', onclick: async () => {
        const s = await api.get('/members/stats/overview');
        modal({ title: '会员结构与规模', wide: true, body: h('div', { class: 'grid g2' },
          card('按会籍状态', barList(s.byStatus.map((x) => ({ label: x.label, value: x.c })))),
          card('按会员类型', barList(s.byType.map((x) => ({ label: x.label, value: x.c }), { tone: 'info' }))),
          card('按部门', barList(s.byDept.map((x) => ({ label: x.dept || '未分配', value: x.c }), { tone: 'ok' }))),
          card('按年级', barList(s.byGrade.map((x) => ({ label: x.k, value: x.c }))))),
        }); } }),
    ],
  });
};

/** formModal 目前只吃静态 options，这里把函数型 options 预先解析 */
async function fixSelect(f) { return f; }

const memberDetail = (row) => {
  const box = h('div', {}, h('div', { class: 'bar' }, h('span', { class: 'spin' }), ' 正在聚合全生命周期档案…'));
  Promise.all([api.get(`/members/${row.id}/profile`), api.get('/certs', { keyword: row.code }).catch(() => ({ list: [] }))])
    .then(([p, certs]) => {
      box.innerHTML = '';
      box.appendChild(card(`${row.name}（${row.code}）`, kv([
        ['学号', row.student_no], ['学院/专业', `${row.college || '-'} / ${row.major || '-'}`],
        ['年级/班级', `${row.grade || '-'} / ${row.class_name || '-'}`],
        ['会籍', `${api.dictLabel('member_status', row.member_status)} · ${api.dictLabel('member_type', row.member_type)}`],
        ['部门', deptName(row.dept_id)], ['方向 / rating', `${row.direction || '-'} / ${row.rating || '-'}`],
        ['手机 / 邮箱', `${row.phone} / ${row.email || '-'}`], ['入会 / 观察期至', `${row.join_at} / ${row.probation_end_at || '-'}`],
        ['标签', row.tags], ['备注', row.remark],
      ])));
      box.appendChild(card('招募与录取', table([
        { label: '报名号', key: 'apply_no' }, { label: '来源', key: 'source' },
        { label: '阶段', get: (r) => statusBadge(r.stage, api.dictLabel('apply_stage', r.stage)) },
        { label: '笔试', key: 'written_score' }, { label: '面试', key: 'interview_score' }, { label: '综合', key: 'total_score' },
      ], p.applies || [])));
      box.appendChild(card('训练与考核', h('div', { class: 'grid g2' },
        table([{ label: '任务', key: 'title' }, { label: '状态', get: (r) => statusBadge(r.status, r.status === 'done' ? '已完成' : '进行中') }, { label: '得分', key: 'score' }], (p.tasks || []).slice(0, 8)),
        table([{ label: '学期', key: 'term_code' }, { label: '总分', key: 'final_total' }, { label: '等级', get: (r) => badge(r.grade, r.grade === 'A' ? 'ok' : r.grade === 'D' ? 'danger' : '') }, { label: '结论', key: 'result' }], p.assessments || []))));
      box.appendChild(card('竞赛与集训', h('div', { class: 'grid g2' },
        table([{ label: '赛事', key: 'contest_name' }, { label: '名次', key: 'rank_no' }, { label: '奖项', get: (r) => badge(api.dictLabel('medal', r.medal), r.medal === 'gold' ? 'ok' : '') }], p.results || []),
        table([{ label: '营期', key: 'camp_name' }, { label: '出勤%', key: 'attendance_rate' }, { label: '完成率%', key: 'task_done_rate' }, { label: '结论', get: (r) => badge(r.conclusion, r.conclusion === '优秀' ? 'ok' : '') }], p.camps || []))));
      box.appendChild(card('异动 / 申诉 / 奖惩', h('div', { class: 'grid g3' },
        table([{ label: '类型', get: (r) => badge(api.dictLabel('change_type', r.change_type)) }, { label: '状态', key: 'status' }], p.changes || []),
        table([{ label: '对象', key: 'target_type' }, { label: '状态', key: 'status' }, { label: '结果', key: 'handle_result' }], p.appeals || []),
        table([{ label: '事项', key: 'title' }, { label: '类型', get: (r) => badge(api.dictLabel('rp_type', r.type), r.type === 'reward' ? 'ok' : 'danger') }, { label: '加分', key: 'score_extra' }], p.rewards || []))));
      box.appendChild(card('电子会员证 / 岗位履历', h('div', { class: 'grid g2' },
        table([{ label: '证号', key: 'cert_no' }, { label: '发证日', key: 'issued_at' }, { label: '下载', key: 'download_count', align: 'right' }],
          (certs.list || []).filter((c) => c.member_id === row.id)),
        table([{ label: '岗位', key: 'position_code' }, { label: '届次', key: 'term_code' }, { label: '起始', key: 'appointed_at' }, { label: '状态', key: 'status' }], row.positions || p.positions || []))));
    })
    .catch((e) => { box.innerHTML = ''; box.appendChild(h('div', { class: 'note', text: '档案聚合失败：' + e.message })); });
  return box;
};

function changeModal(prefill, done) {
  formModal({
    title: '发起会员异动（退会 / 除名 / 转部门等）',
    fields: [
      { name: 'member_id', label: '会员 id', type: 'number', required: true, value: prefill.member_id },
      { name: 'change_type', label: '异动类型', type: 'select', required: true, options: api.dictOptions('change_type') },
      { name: 'reason_type', label: '原因分类', type: 'select', options: api.dictOptions('withdraw_reason') },
      { name: 'reason', label: '具体原因', required: true, full: true },
      { name: 'evidence', label: '佐证材料', full: true, hint: '违规除名必填（如聊天记录、考勤截图编号）' },
    ],
    onSubmit: async (v) => { await api.post('/changes', v); toast('已发起，待部长复核 → 会长/指导老师审批', 'ok'); done && done(); },
  });
}

async function importBox() {
  const body = h('div', {},
    h('div', { class: 'note', style: 'margin-bottom:10px', text: '支持 CSV 文本直接粘贴，表头需含 name,student_no，可选 grade,college,major,phone,dept。逐行校验，失败行返回原因，绝不全量回滚。' }),
    h('div', { class: 'field' }, h('label', { text: 'CSV 内容' }),
      h('textarea', { id: 'imp', rows: 10, placeholder: 'name,student_no,grade,college\n张三,20231100000,2023,计算机学院' })),
    h('button', { class: 'btn primary', text: '开始导入', onclick: async () => {
      const text = document.getElementById('imp').value.trim();
      if (!text) return toast('请粘贴内容', 'err');
      const [head, ...rows] = text.split(/\r?\n/).map((l) => l.split(',').map((s) => s.trim()));
      const list = rows.filter((r) => r.length > 1).map((r) => Object.fromEntries(head.map((k, i) => [k, r[i]])));
      const res = await api.post('/members/import', { rows: list });
      modal({ title: '导入结果', body: h('div', {}, kv([['成功', res.imported], ['失败', (res.failed || []).length]]),
        (res.failed || []).length ? card('失败明细', table([{ label: '行', key: 'row' }, { label: '原因', key: 'msg', nowrap: false }], res.failed)) : null) });
    } }));
  modal({ title: '会员批量导入', body });
}

/* ------------------------------------------------------------------ 招新 */

const applies = async () => {
  const flow = await api.get('/applies/flow');
  return h('div', {},
    card(`入会流程（共 ${flow.nodes.length} 个节点 · 综合成绩＝笔试 ${flow.weights.written * 100}% + 面试 ${flow.weights.interview * 100}%）`,
      flowBar(flow.nodes, 'submitted'), { sub: '任一节点驳回即终止；公示期 3 天，接受异议申诉' }),
    listView({
      title: '招新报名',
      desc: '报名查重（学号/手机号）→ 资格初审 → 笔试 → 面试 → 综合成绩排名 → 公示 → 本人确认（缴会费）→ 录取建档并发电子会员证。',
      search: true, searchPlaceholder: '搜姓名 / 学号 / 报名号',
      filters: [{ key: 'stage', label: '全部阶段', options: flow.nodes.map((n) => ({ value: n.node, label: n.label })) }],
      fetch: (q) => api.get('/applies', q),
      columns: [
        { label: '报名号', key: 'apply_no' },
        { label: '姓名', get: (r) => h('div', {}, h('b', { text: r.name }), h('div', { class: 'muted', text: `${r.college || ''} ${r.major || ''}` })) },
        { label: '学号', key: 'student_no' },
        { label: '意向方向', key: 'direction' },
        { label: '阶段', get: (r) => statusBadge(r.stage, api.dictLabel('apply_stage', r.stage)) },
        { label: '笔试', key: 'written_score', align: 'right' },
        { label: '面试', key: 'interview_score', align: 'right' },
        { label: '综合', get: (r) => (r.total_score === null ? '-' : h('b', { text: r.total_score })) },
        { label: '排名', key: 'rank_no', align: 'right' },
        { label: '查重', get: (r) => (r.duplicate_flag ? badge('疑似重复', 'danger') : badge('正常', 'muted')) },
      ],
      rowActions: [
        { label: '查重', run: async (row) => { const d = await api.get('/applies/dedup-check', { student_no: row.student_no, phone: row.phone });
          modal({ title: '报名查重：' + row.name, body: kv([['是否重复', d.duplicated ? '是' : '否'], ['命中报名', d.exist ? d.exist.apply_no : '-'], ['已会员', d.member ? `${d.member.name}（${d.member.code}）` : '-']]) }); } },
        { label: '初审', perm: 'apply:review', show: (r) => r.stage === 'submitted', run: (row, reload) => formModal({ title: '资格初审：' + row.name, fields: [
          { name: 'pass', label: '结论', type: 'select', required: true, options: [{ value: '1', label: '通过，进入笔试' }, { value: '0', label: '驳回' }] },
          { name: 'opinion', label: '意见', full: true, placeholder: '如：已修 C++，无违纪记录' }],
        onSubmit: async (v) => { await api.post(`/applies/${row.id}/first-review`, { pass: v.pass === '1', opinion: v.opinion }); toast('已流转到笔试', 'ok'); reload(); } }) },
        { label: '录成绩', perm: 'apply:score', show: (r) => ['written', 'interview', 'score'].includes(r.stage), run: (row, reload) => formModal({ title: '录入考核成绩：' + row.name, fields: [
          { name: 'written_score', label: '笔试成绩', type: 'number', value: row.written_score, step: '0.1' },
          { name: 'interview_score', label: '面试成绩', type: 'number', value: row.interview_score, step: '0.1' },
          { name: 'note', label: '备注', full: true, hint: '保存后自动按 40/60 加权并排名' }],
        onSubmit: async (v) => { await api.post(`/applies/${row.id}/score`, v); toast('成绩已保存并重排', 'ok'); reload(); } }) },
        { label: '公示', perm: 'apply:publicity', show: (r) => r.stage === 'score', run: async (row, reload) => { const r = await api.post(`/applies/${row.id}/publicity`, { days: 3 }); toast(`公示至 ${r.publicityEnd}，触达 ${r.touched} 人`, 'ok'); reload(); } },
        { label: '本人确认', show: (r) => r.stage === 'publicity' || r.stage === 'confirm', run: (row, reload) => formModal({ title: '本人确认：' + row.name, fields: [
          { name: 'fee_paid', label: '是否缴纳会费', type: 'select', options: [{ value: '1', label: '已缴' }, { value: '0', label: '未缴' }] },
          { name: 'remark', label: '备注', full: true }], onSubmit: async (v) => { await api.post(`/applies/${row.id}/confirm`, { fee_paid: v.fee_paid === '1', remark: v.remark }); toast('已确认', 'ok'); reload(); } }) },
        { label: '录取', perm: 'apply:admit', show: (r) => r.stage === 'confirm', run: async (row, reload) => { const d = await api.post(`/applies/${row.id}/admit`, {}); toast(`已录取：${d.memberCode || ''} ${d.certNo ? '/ 会员证 ' + d.certNo : ''}`, 'ok'); reload(); } },
        { label: '驳回', perm: 'apply:review', tone: 'danger', show: (r) => r.stage !== 'admitted' && r.stage !== 'rejected',
          confirm: (r) => `驳回「${r.name}」的入会申请？`, run: (row, reload) => formModal({ title: '驳回原因', fields: [{ name: 'reason', label: '原因', required: true, full: true }],
            onSubmit: async (v) => { await api.post(`/applies/${row.id}/reject`, v); toast('已驳回', 'ok'); reload(); } }) },
      ],
      create: { perm: 'apply:create', title: '代录报名表', fields: [
        { name: 'name', label: '姓名', required: true }, { name: 'student_no', label: '学号', required: true },
        { name: 'phone', label: '手机号', required: true }, { name: 'college', label: '学院' }, { name: 'major', label: '专业' },
        { name: 'grade', label: '年级' }, { name: 'direction', label: '意向方向' },
        { name: 'source', label: '来源', type: 'select', options: [{ value: '宣讲', label: '宣讲' }, { value: '学长推荐', label: '学长推荐' }, { value: '扫码', label: '扫码' }, { value: '现场报名', label: '现场报名' }] },
        { name: 'self_intro', label: '自我介绍', type: 'textarea', full: true }],
      body: (v) => api.post('/applies', v) },
    }));
};

/* -------------------------------------------------------------- 异动与申诉 */

const changes = async () => h('div', { class: 'grid g2' },
  listView({
    title: '异动审批（退会 / 除名 / 转部门）',
    desc: '除名必须附佐证材料；流程为发起 → 部长复核 → 会长或指导老师审批 → 回收权限、退还资产 → 归档（含申诉期）。',
    fetch: (q) => api.get('/changes', q),
    columns: [
      { label: '会员', get: (r) => (r.member ? r.member.name : '#' + r.member_id) },
      { label: '类型', get: (r) => badge(r.typeLabel || api.dictLabel('change_type', r.change_type), 'info') },
      { label: '原因', key: 'reason', nowrap: false },
      { label: '佐证', get: (r) => (r.evidence ? badge('已附', 'ok') : badge('无', 'muted')) },
      { label: '状态', get: (r) => statusBadge(r.status, { pending: '待复核', director_passed: '待审批', approved: '已生效', rejected: '已驳回', archived: '已归档' }[r.status] || r.status) },
      { label: '申诉期至', key: 'appeal_deadline' },
    ],
    rowActions: [
      { label: '部长复核', perm: 'change:review', show: (r) => r.status === 'pending', run: (row, reload) => formModal({ title: '部长复核：异动 #' + row.id, fields: [
        { name: 'pass', label: '结论', type: 'select', options: [{ value: '1', label: '属实，转审批' }, { value: '0', label: '不属实，驳回' }] },
        { name: 'opinion', label: '复核意见', full: true }],
      onSubmit: async (v) => { await api.post(`/changes/${row.id}/director-review`, { pass: v.pass === '1', opinion: v.opinion }); toast('已复核', 'ok'); reload(); } }) },
      { label: '审批', perm: 'change:approve', show: (r) => r.status === 'director_passed', run: (row, reload) => formModal({ title: '终审：异动 #' + row.id, fields: [
        { name: 'pass', label: '结论', type: 'select', options: [{ value: '1', label: '同意并执行' }, { value: '0', label: '驳回' }] },
        { name: 'appeal_days', label: '申诉窗口(天)', type: 'number', value: 7 },
        { name: 'opinion', label: '审批意见', full: true }],
      onSubmit: async (v) => { const d = await api.post(`/changes/${row.id}/approve`, { pass: v.pass === '1', appeal_days: v.appeal_days, opinion: v.opinion }); toast(`已${v.pass === '1' ? '生效，会员状态 → ' + d.memberStatus : '驳回'}`, 'ok'); reload(); } }) },
      { label: '直接审批', perm: 'change:approve', show: (r) => r.status === 'pending', run: (row, reload) => formModal({ title: '小协会快速通道（跳过复核）', fields: [
        { name: 'opinion', label: '审批意见', required: true, full: true, hint: '需为会长/指导老师，并说明跳过复核原因' }],
      onSubmit: async (v) => { await api.post(`/changes/${row.id}/approve`, { skip_review: true, ...v }); toast('已生效', 'ok'); reload(); } }) },
    ],
    create: { perm: 'change:create', title: '发起异动', fields: async () => [
      { name: 'member_id', label: '会员 id', type: 'number', required: true },
      { name: 'change_type', label: '异动类型', type: 'select', required: true, options: api.dictOptions('change_type') },
      { name: 'reason_type', label: '原因分类', type: 'select', options: api.dictOptions('withdraw_reason') },
      { name: 'reason', label: '具体原因', required: true, full: true },
      { name: 'evidence', label: '佐证材料', full: true, hint: '违规除名必填' }],
    body: (v) => api.post('/changes', v) },
  }),
  listView({
    title: '申诉处理',
    desc: '会员对除名/考核结果等提出申诉，须在规定期限内处理并回复，处理结果留痕。',
    fetch: (q) => api.get('/appeals', q),
    columns: [
      { label: 'ID', key: 'id', align: 'right' },
      { label: '对象', get: (r) => `${api.dictLabel('appeal_target', r.target_type) || r.target_type}#${r.target_id}` },
      { label: '申诉人', key: 'applicant' },
      { label: '理由', key: 'reason', nowrap: false },
      { label: '截止', get: (r) => (r.deadline ? badge(r.deadline, r.status === 'pending' ? 'warn' : 'muted') : '-') },
      { label: '状态', get: (r) => statusBadge(r.status, { pending: '待处理', done: '已处理', rejected: '已驳回' }[r.status] || r.status) },
    ],
    rowActions: [{ label: '处理', perm: 'appeal:handle', show: (r) => r.status === 'pending', run: (row, reload) => formModal({ title: '处理申诉 #' + row.id, fields: [
      { name: 'result', label: '结论', type: 'select', required: true, options: [{ value: '同意撤回', label: '同意（撤回原决定）' }, { value: '维持原决定', label: '维持原决定' }, { value: '部分调整', label: '部分调整' }] },
      { name: 'opinion', label: '处理意见', type: 'textarea', required: true, full: true }],
    onSubmit: async (v) => { await api.post(`/appeals/${row.id}/handle`, v); toast('已回复', 'ok'); reload(); } }) }],
    create: { perm: 'appeal:create', title: '提交申诉', fields: async () => [
      { name: 'target_type', label: '申诉对象', type: 'select', required: true, options: await api.dictOptions('appeal_target') },
      { name: 'target_id', label: '对象 id', type: 'number', required: true },
      { name: 'reason', label: '申诉理由', type: 'textarea', required: true, full: true },
      { name: 'evidence', label: '佐证', full: true }],
    body: (v) => api.post('/appeals', v) },
  }));

/* ---------------------------------------------------------------- 组织架构 */

const org = async () => {
  const [ds, ps, ts] = await Promise.all([depts(), api.get('/positions'), api.get('/terms')]);
  return h('div', {},
    card('部门与在编', table([
      { label: '部门', get: (r) => h('div', {}, h('b', { text: r.name }), h('div', { class: 'muted', text: r.duty || '' })) },
      { label: '负责人', get: (r) => (r.leader ? r.leader.name : '-') },
      { label: '在编人数', key: 'memberCount', align: 'right' },
      { label: '状态', get: (r) => statusBadge(r.status, r.status === 'active' ? '启用' : '停用') },
      { label: '操作', get: (r) => h('div', { class: 'bar' },
        api.can('org:manage') ? h('button', { class: 'btn btn-sm', text: '编辑', onclick: () => formModal({ title: '编辑部门', fields: [
          { name: 'name', label: '名称', required: true, value: r.name }, { name: 'code', label: '编码', value: r.code },
          { name: 'duty', label: '职责', full: true, value: r.duty },
          { name: 'leader_member_id', label: '负责人会员 id', type: 'number', value: r.leader_member_id }],
        onSubmit: async (v) => { await api.patch(`/depts/${r.id}`, v); toast('已保存', 'ok'); location.reload(); } }) }) : null,
        api.can('org:manage') ? h('button', { class: 'btn btn-sm danger', text: '停用', onclick: () => confirmBox(`停用部门「${r.name}」？在编会员需先调整。`, async () => { await api.del(`/depts/${r.id}`); location.reload(); }, 'danger') }) : null) },
    ], ds), { actions: api.can('org:manage') ? h('button', { class: 'btn primary btn-sm', text: '+ 新建部门', onclick: () => formModal({ title: '新建部门', fields: [
      { name: 'name', label: '名称', required: true }, { name: 'code', label: '编码' },
      { name: 'duty', label: '职责', full: true }, { name: 'leader_member_id', label: '负责人会员 id', type: 'number' }],
    onSubmit: async (v) => { await api.post('/depts', v); location.reload(); } }) }) : null }),
    h('div', { class: 'grid g2' },
      card('岗位字典', table([{ label: '编码', key: 'code' }, { label: '岗位', key: 'name' }, { label: '层级', key: 'level', align: 'right' }, { label: '职责', key: 'duty', nowrap: false }], ps),
        { actions: api.can('org:manage') ? h('button', { class: 'btn btn-sm', text: '+ 岗位', onclick: () => formModal({ title: '新增岗位', fields: [
          { name: 'code', label: '编码', required: true }, { name: 'name', label: '名称', required: true },
          { name: 'level', label: '层级', type: 'number', value: 2 }, { name: 'duty', label: '职责', full: true }],
        onSubmit: async (v) => { await api.post('/positions', v); location.reload(); } }) }) : null }),
      card('届次（换届周期）', table([
        { label: '届次', key: 'term_code' }, { label: '起止', get: (r) => `${r.start_at} ~ ${r.end_at}` },
        { label: '状态', get: (r) => statusBadge(r.status, r.status === 'current' ? '现任' : r.status === 'closed' ? '已完结' : '未开始') },
        { label: '备注', key: 'remark' }], ts),
      { actions: api.can('org:manage') ? h('button', { class: 'btn btn-sm', text: '+ 新一届', onclick: () => formModal({ title: '新增届次', fields: [
        { name: 'term_code', label: '届次编码', required: true, placeholder: '2027-2028年度' }, { name: 'year', label: '年度', placeholder: '2027-2028' },
        { name: 'start_at', label: '起始', type: 'date' }, { name: 'end_at', label: '截止', type: 'date' }],
      onSubmit: async (v) => { await api.post('/terms', v); location.reload(); } }) }) : null })),
    listView({ title: '任命与交接', pageSize: 10,
      desc: '任免留痕；交接时登记物资/账号移交，避免「人走号丢」。',
      fetch: (q) => api.get('/appointments', q),
      columns: [
        { label: '届次', key: 'term_code' }, { label: '人员', key: 'memberName' }, { label: '岗位', key: 'position_code' },
        { label: '部门', key: 'deptName' }, { label: '任职日', key: 'appointed_at' }, { label: '离任日', key: 'ended_at' },
        { label: '状态', get: (r) => statusBadge(r.status, r.status === 'active' ? '在任' : '已离任') },
      ],
      toolbar: [() => (api.can('org:appoint') ? h('button', { class: 'btn', text: '+ 任命', onclick: () => formModal({ title: '新任命', fields: [
        { name: 'member_id', label: '会员 id', type: 'number', required: true },
        { name: 'position_code', label: '岗位', type: 'select', required: true, options: ps.map((p) => ({ value: p.code, label: p.name })) },
        { name: 'dept_id', label: '部门', type: 'select', options: ds.map((d) => ({ value: d.id, label: d.name })) },
        { name: 'term_code', label: '届次', type: 'select', options: ts.map((t) => ({ value: t.term_code, label: t.term_code })) }],
      onSubmit: async (v) => { await api.post('/appointments', v); location.reload(); } }) }) : null),
      () => (api.can('org:handover') ? h('button', { class: 'btn', text: '交接', onclick: () => formModal({ title: '换届交接登记', fields: [
        { name: 'from_member_id', label: '移交人 id', type: 'number', required: true },
        { name: 'to_member_id', label: '接收人 id', type: 'number', required: true },
        { name: 'position_code', label: '岗位', type: 'select', options: ps.map((p) => ({ value: p.code, label: p.name })) },
        { name: 'items', label: '移交清单', full: true, placeholder: '公众号管理员、OJ 管理账号、物资钥匙…' }],
      onSubmit: async (v) => { await api.post('/appointments/handover', v); toast('交接已登记', 'ok'); location.reload(); } }) }) : null)] }) );
};

/* ------------------------------------------------------------ 电子会员证 */

const certs = async () => listView({
  title: '电子会员证',
  desc: '按讨论区共识，以电子会员证替代实体证：证号规则 ICPC-<年>-<流水>，附校验 payload，支持下载留档；实体证与电子签章列入剔除/暂缓。',
  search: true, searchPlaceholder: '搜证号',
  fetch: (q) => api.get('/certs', q),
  columns: [
    { label: '证号', get: (r) => h('b', { text: r.cert_no }) },
    { label: '会员', get: (r) => (r.member_name || '#' + r.member_id) },
    { label: '类型', get: (r) => badge(r.cert_type === 'electronic' ? '电子证' : r.cert_type, 'info') },
    { label: '发证日', key: 'issued_at' },
    { label: '下载次数', key: 'download_count', align: 'right' },
    { label: '状态', get: (r) => (r.revoked_at ? badge('已注销 ' + r.revoked_at, 'danger') : badge('有效', 'ok')) },
  ],
  rowActions: [
    { label: '查看', run: async (row) => {
      const m = await api.get(`/members/${row.member_id}`).catch(() => null);
      modal({ title: '会员证预览 · ' + row.cert_no, body: h('div', { style: 'text-align:center' },
        h('div', { style: 'background:linear-gradient(135deg,#1b2333,#2f6fed);color:#fff;border-radius:12px;padding:22px' },
          h('div', { style: 'font-size:12px;letter-spacing:3px;opacity:.8', text: '中南民族大学 · ICPC 协会' }),
          h('div', { style: 'font-size:22px;font-weight:700;margin:10px 0 4px', text: (m && m.name) || '会员' }),
          h('div', { style: 'opacity:.85;font-size:13px', text: `${(m && m.college) || ''} ${(m && m.grade) || ''}` }),
          h('div', { style: 'margin-top:14px;font-family:ui-monospace,monospace', text: row.cert_no }),
          h('div', { style: 'margin-top:6px;font-size:11px;opacity:.7', text: row.qr_payload })),
        h('div', { class: 'muted', style: 'margin-top:10px;font-size:12px', text: '证号可由 payload 在系统内反查校验，替代实体证的真伪核验。' })) }); } },
    { label: '下载', run: async (row, reload) => { await api.post(`/certs/${row.id}/download`, {}); toast('已记录下载', 'ok'); reload(); } },
  ],
});

export default { members, applies, changes, org, certs };
