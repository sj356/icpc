/**
 * W15 集训域增强 B（来源：学习通《UML与软件工程建模》主题讨论 4「寒假集训管理」50 条回复）
 *   功能⑪ 物资领用台账            34/50 楼：明确"只做简易台账，库存预警/采购/报废暂缓"
 *   功能⑫ 资料课件归档            23/50 楼
 *   功能⑬ 讲师与课程反馈          9/50 楼
 *   功能⑮ 住宿登记与花名册导出    28/50 楼：只做登记与导出，不做智能排房
 *
 * 设计取舍：
 *  - 物资表只记 qty_total / qty_issued，不做采购计划、报废、库存阈值预警（讨论区一致暂缓）；
 *  - 住宿与紧急联系人合并成 camp_member_extra 一张"营员补充信息"表，避免为集训另建人员档案
 *    （第 31 楼：UML 上是关联不是泛化，营员必须引用 mem_member）；
 *  - 心理/健康只保留 health_note 自由文本，不建量表、不留测评记录（第 32 楼隐私提醒）；
 *  - 课程反馈可匿名，但匿名只影响展示，不写"讲师评价入考核"这类衍生结论。
 */
const express = require('express');
const db = require('../core/db');
const { ok, wrap, required, one, ApiError, csv } = require('../core/http');
const auth = require('../core/auth');
const audit = require('../core/audit');
const dict = require('../core/dict');
const notify = require('../core/notify');

const router = express.Router();
const nowStr = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const pj = (v, dft) => { try { return v ? JSON.parse(v) : (dft === undefined ? null : dft); } catch (_) { return dft === undefined ? null : dft; } };

function campOf(id) {
  return one(db.get('SELECT * FROM camp_camp WHERE id=? AND is_deleted=0', [id]), '集训营期不存在');
}
function approvedMembers(campId) {
  return db.all(`SELECT s.member_id AS id, m.name, m.code, m.tier, s.tier AS camp_tier, s.status
      FROM camp_signup s JOIN mem_member m ON m.id=s.member_id
      WHERE s.camp_id=? AND s.is_deleted=0 AND s.status='approved' ORDER BY m.code`, [campId]);
}
function mustBeMember(c, memberId) {
  const s = db.get("SELECT * FROM camp_signup WHERE camp_id=? AND member_id=? AND is_deleted=0", [c.id, memberId]);
  if (!s) throw new ApiError('该会员不在本营名单内（需先报名并通过审核）', 40140);
  return s;
}

/* ================================================= 功能⑪ 物资领用台账 */

function matView(r) {
  const left = Number(r.qty_total || 0) - Number(r.qty_issued || 0);
  return {
    ...r,
    matTypeLabel: dict.dictLabel('camp_material_type', r.mat_type),
    statusLabel: dict.dictLabel('camp_join_status', r.status) === r.status ? r.status : ({ in_stock: '在库', issued: '已发放', returned: '已归还', broken: '损坏' }[r.status] || r.status),
    qty_left: left,
    keeper: r.keeper_member_id ? db.get('SELECT id,name FROM mem_member WHERE id=?', [r.keeper_member_id]) : null,
    borrowCount: Number(db.value("SELECT COUNT(*) AS c FROM camp_material_record WHERE material_id=? AND action IN ('borrow','exchange') AND is_deleted=0", [r.id]) || 0),
    unreturned: Number(db.value("SELECT COUNT(*) AS c FROM camp_material_record WHERE material_id=? AND action IN ('borrow','exchange') AND return_at IS NULL AND is_deleted=0", [r.id]) || 0),
    returnedCount: Number(db.value("SELECT COUNT(*) AS c FROM camp_material_record WHERE material_id=? AND action='return' AND is_deleted=0", [r.id]) || 0),
    lostCount: Number(db.value("SELECT COUNT(*) AS c FROM camp_material_record WHERE material_id=? AND action='lost' AND is_deleted=0", [r.id]) || 0),
  };
}

router.get('/camps/:id/materials', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const where = ['camp_id=?', 'is_deleted=0']; const params = [c.id];
  if (req.query.matType) { where.push('mat_type=?'); params.push(req.query.matType); }
  if (req.query.status) { where.push('status=?'); params.push(req.query.status); }
  const rows = db.all(`SELECT * FROM camp_material WHERE ${where.join(' AND ')} ORDER BY mat_type, id`, params);
  const list = rows.map(matView);
  const byType = list.reduce((a, r) => {
    const k = r.matTypeLabel;
    a[k] = a[k] || { type: r.mat_type, label: k, kinds: 0, total: 0, issued: 0, left: 0, unreturned: 0 };
    a[k].kinds += 1; a[k].total += Number(r.qty_total || 0); a[k].issued += Number(r.qty_issued || 0);
    a[k].left += r.qty_left; a[k].unreturned += r.unreturned;
    return a;
  }, {});
  return ok(res, { camp: c.name, kinds: list.length, list, byType: Object.values(byType) });
}));

router.post('/camps/:id/materials', auth.authMiddleware, auth.requirePerm('camp:update'), wrap((req, res) => {
  const c = campOf(req.params.id);
  required(req.body, ['name']);
  dict.validate('camp_material_type', req.body.mat_type || 'other');
  const id = db.insert('camp_material', {
    camp_id: c.id, code: db.nextCode('camp_material', 'code', 'CM', 4), name: req.body.name,
    mat_type: req.body.mat_type || 'other', spec: req.body.spec || null, unit: req.body.unit || '件',
    qty_total: Number(req.body.qty_total || 0), qty_issued: 0,
    keeper_member_id: req.body.keeper_member_id || null, place: req.body.place || c.room || c.location || null,
    status: 'in_stock', remark: req.body.remark || null,
  }, req.user);
  audit.log(req.user, 'MAT_CREATE', 'camps', c.id, { after: { id, name: req.body.name, qty: req.body.qty_total }, summary: `物资入库：${req.body.name}` }, req);
  return ok(res, { id });
}));

router.patch('/camps/materials/:mid', auth.authMiddleware, auth.requirePerm('camp:update'), wrap((req, res) => {
  const m = one(db.get('SELECT * FROM camp_material WHERE id=? AND is_deleted=0', [req.params.mid]), '物资不存在');
  const data = {};
  ['name', 'spec', 'unit', 'place', 'remark', 'keeper_member_id', 'status'].forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  if (req.body.qty_total !== undefined) {
    const v = Number(req.body.qty_total);
    if (v < Number(m.qty_issued || 0)) throw new ApiError(`当前已发放 ${m.qty_issued}，总数不能小于已发放量`, 40141);
    data.qty_total = v;
  }
  if (data.status) { if (!['in_stock', 'issued', 'returned', 'broken'].includes(data.status)) throw new ApiError('物资状态取值不合法', 40142); }
  db.update('camp_material', m.id, data, req.user);
  audit.log(req.user, 'MAT_UPDATE', 'camps', m.camp_id, { before: m, after: data }, req);
  return ok(res, { id: m.id });
}));

/** 领用 / 归还：归还自动回退已发放量 */
router.post('/camps/materials/:mid/issue', auth.authMiddleware, auth.requirePerm('camp:update'), wrap((req, res) => {
  const m = one(db.get('SELECT * FROM camp_material WHERE id=? AND is_deleted=0', [req.params.mid]), '物资不存在');
  const c = campOf(m.camp_id);
  required(req.body, ['member_id']);
  mustBeMember(c, req.body.member_id);
  const qty = Number(req.body.qty || 1);
  if (qty <= 0) throw new ApiError('数量必须大于 0', 40143);
  const out = db.tx(() => {
    const left = Number(m.qty_total || 0) - Number(m.qty_issued || 0);
    if (qty > left) throw new ApiError(`库存不足，${m.name} 仅余 ${left} ${m.unit || '件'}`, 40144);
    const rid = db.insert('camp_material_record', {
      material_id: m.id, camp_id: c.id, member_id: req.body.member_id, action: 'borrow', qty,
      borrow_at: nowStr(), due_date: req.body.due_date || null, item_condition: 'good', note: req.body.note || null,
    }, req.user);
    db.update('camp_material', m.id, { qty_issued: Number(m.qty_issued || 0) + qty, status: 'issued' }, req.user);
    return rid;
  });
  notify.push({ memberIds: [req.body.member_id], title: `物资领用：${m.name}`, content: `已登记领用 ${qty} ${m.unit || '件'}${req.body.due_date ? `，应于 ${req.body.due_date} 前归还` : '（本期一次性发放）'}。`, msgType: 'camp', bizRef: `material:${out}`, sender: req.user.name });
  audit.log(req.user, 'MAT_BORROW', 'camps', c.id, { after: { materialId: m.id, memberId: req.body.member_id, qty }, summary: `${m.name} 领用 ${qty}` }, req);
  return ok(res, { recordId: out, materialId: m.id, qty, qty_issued: Number(m.qty_issued || 0) + qty, qty_left: Number(m.qty_total || 0) - Number(m.qty_issued || 0) - qty });
}));

router.post('/camps/materials/:mid/return', auth.authMiddleware, auth.requirePerm('camp:update'), wrap((req, res) => {
  const m = one(db.get('SELECT * FROM camp_material WHERE id=? AND is_deleted=0', [req.params.mid]), '物资不存在');
  required(req.body, ['member_id']);
  const open = db.all(`SELECT * FROM camp_material_record WHERE material_id=? AND member_id=? AND action='borrow' AND return_at IS NULL AND is_deleted=0
      ORDER BY id DESC LIMIT 1`, [m.id, req.body.member_id]);
  if (!open.length) throw new ApiError('该会员没有待归还的领用记录', 40145);
  const rec = open[0];
  const qty = Math.min(Number(req.body.qty || rec.qty), Number(rec.qty));
  const partial = qty < Number(rec.qty);
  const cond = req.body.item_condition || 'good';
  if (!['good', 'damaged', 'lost'].includes(cond)) throw new ApiError('归还状态只能是 good/damaged/lost', 40146);
  db.tx(() => {
    // 原领用记录保持 action='borrow'（它记录的是「借出」这件事），不再被改写成 'exchange'——
    // 早先的改写会让每一次正常归还都在台账里显示成换发，动作列整体失真。
    if (partial) {
      // 分批归还：原记录只减数量、仍未结，另记一条归还流水；整条结掉会让剩下的在借量失去凭据
      db.update('camp_material_record', rec.id, { qty: Number(rec.qty) - qty, item_condition: cond, note: req.body.note || `分批归还 ${qty} 件，仍余 ${Number(rec.qty) - qty} 件在借` }, req.user);
    } else {
      db.update('camp_material_record', rec.id, { return_at: nowStr(), item_condition: cond, note: req.body.note || null }, req.user);
    }
    db.insert('camp_material_record', {
      material_id: m.id, camp_id: m.camp_id, member_id: req.body.member_id, action: 'return', qty,
      borrow_at: rec.borrow_at, due_date: rec.due_date, return_at: nowStr(), item_condition: cond, note: req.body.note || '归还登记',
    }, req.user);
    const left = Math.max(0, Number(m.qty_issued || 0) - qty);
    db.update('camp_material', m.id, { qty_issued: left, status: left === 0 ? 'returned' : 'issued' }, req.user);
  });
  const stillOut = Number(db.value("SELECT COUNT(*) AS c FROM camp_material_record WHERE material_id=? AND action IN ('borrow','exchange') AND return_at IS NULL AND is_deleted=0", [m.id]) || 0);
  audit.log(req.user, 'MAT_RETURN', 'camps', m.camp_id, { after: { materialId: m.id, memberId: req.body.member_id, qty, cond }, summary: `${m.name} 归还 ${qty}（${dict.dictLabel('item_condition', cond)}）` }, req);
  return ok(res, { materialId: m.id, returned: qty, condition: cond, conditionLabel: dict.dictLabel('item_condition', cond), unreturned: stillOut, issued: Math.max(0, Number(m.qty_issued || 0) - qty) });
}));

/** 换发（以旧换新）：旧件收回并结掉原领用记录，同数量再发一件，在借总数不变 */
router.post('/camps/materials/:mid/exchange', auth.authMiddleware, auth.requirePerm('camp:update'), wrap((req, res) => {
  const m = one(db.get('SELECT * FROM camp_material WHERE id=? AND is_deleted=0', [req.params.mid]), '物资不存在');
  required(req.body, ['member_id']);
  mustBeMember(campOf(m.camp_id), req.body.member_id);
  const open = db.all("SELECT * FROM camp_material_record WHERE material_id=? AND member_id=? AND action IN ('borrow','exchange') AND return_at IS NULL AND is_deleted=0 ORDER BY id DESC LIMIT 1", [m.id, req.body.member_id]);
  if (!open.length) throw new ApiError('该会员没有可换发的在借记录', 40158);
  const rec = open[0];
  const cond = req.body.item_condition || 'damaged';
  if (!['good', 'damaged', 'lost'].includes(cond)) throw new ApiError('旧件状态只能是 good/damaged/lost', 40146);
  const qty = Math.min(Number(req.body.qty || rec.qty), Number(rec.qty));
  db.tx(() => {
    db.update('camp_material_record', rec.id, { return_at: nowStr(), item_condition: cond, note: req.body.note || '换发回收' }, req.user);
    db.insert('camp_material_record', {
      material_id: m.id, camp_id: m.camp_id, member_id: req.body.member_id, action: 'exchange', qty,
      borrow_at: nowStr(), due_date: req.body.due_date || rec.due_date, return_at: null, item_condition: 'good',
      note: `换发：旧件${dict.dictLabel('item_condition', cond)}，新件同日再借出 ${qty} ${m.unit || '件'}`,
    }, req.user);
  });
  audit.log(req.user, 'MAT_EXCHANGE', 'camps', m.camp_id, { after: { materialId: m.id, memberId: req.body.member_id, qty, cond }, summary: `${m.name} 换发 ${qty}（旧件 ${dict.dictLabel('item_condition', cond)}）` }, req);
  return ok(res, { materialId: m.id, exchanged: qty, oldCondition: cond, oldConditionLabel: dict.dictLabel('item_condition', cond), qty_issued: Number(m.qty_issued || 0) });
}));

/** 遗失 / 报废：台账结记（该件不再在借、总数相应减少），不做采购与库存预警 */
router.post('/camps/materials/:mid/lost', auth.authMiddleware, auth.requirePerm('camp:update'), wrap((req, res) => {
  const m = one(db.get('SELECT * FROM camp_material WHERE id=? AND is_deleted=0', [req.params.mid]), '物资不存在');
  required(req.body, ['member_id']);
  mustBeMember(campOf(m.camp_id), req.body.member_id);
  const note = String(req.body.note || '').trim();
  if (note.length < 4) throw new ApiError('遗失/报废必须写明经过（不少于 4 字），便于向带队老师交代', 40159);
  const cond = req.body.item_condition === 'damaged' ? 'damaged' : 'lost';
  const open = db.all("SELECT * FROM camp_material_record WHERE material_id=? AND member_id=? AND action IN ('borrow','exchange') AND return_at IS NULL AND is_deleted=0 ORDER BY id DESC LIMIT 1", [m.id, req.body.member_id]);
  const qty = open.length ? Math.min(Number(req.body.qty || 1), Number(open[0].qty)) : Math.max(1, Number(req.body.qty || 1));
  if (!open.length && Number(m.qty_issued || 0) < qty) throw new ApiError('该会员没有可报损的在借记录', 40158);
  db.tx(() => {
    if (open.length) db.update('camp_material_record', open[0].id, { return_at: nowStr(), item_condition: cond, note }, req.user);
    db.insert('camp_material_record', {
      material_id: m.id, camp_id: m.camp_id, member_id: req.body.member_id, action: 'lost', qty,
      borrow_at: open.length ? open[0].borrow_at : nowStr(), due_date: open.length ? open[0].due_date : null,
      return_at: nowStr(), item_condition: cond, note,
    }, req.user);
    const issued = Math.max(0, Number(m.qty_issued || 0) - (open.length ? qty : 0));
    const total = Math.max(0, Number(m.qty_total || 0) - qty);
    db.update('camp_material', m.id, { qty_issued: issued, qty_total: total, status: total === 0 ? 'broken' : (issued ? 'issued' : 'returned') }, req.user);
  });
  notify.push({ memberIds: [req.body.member_id], title: `物资${cond === 'lost' ? '遗失' : '损坏'}登记：${m.name}`, content: `已登记 ${qty} ${m.unit || '件'}，说明：${note}。请按协会约定处理赔偿或补发。`, msgType: 'camp', bizRef: `material:${m.id}`, sender: req.user.name });
  audit.log(req.user, 'MAT_LOST', 'camps', m.camp_id, { after: { materialId: m.id, memberId: req.body.member_id, qty, cond, note }, summary: `${m.name} 报${cond === 'lost' ? '遗失' : '损坏'} ${qty} 件` }, req);
  const mv = matView(db.get('SELECT * FROM camp_material WHERE id=?', [m.id]));
  return ok(res, { materialId: m.id, lost: qty, condition: cond, conditionLabel: dict.dictLabel('item_condition', cond), qty_total: mv.qty_total, qty_issued: mv.qty_issued, reason: note });
}));

router.get('/camps/:id/material-records', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const rows = db.all(`SELECT r.*, m.name AS material_name, m.unit, mm.name AS member_name, mm.code AS member_code
      FROM camp_material_record r JOIN camp_material m ON m.id=r.material_id JOIN mem_member mm ON mm.id=r.member_id
      WHERE r.camp_id=? AND r.is_deleted=0 ORDER BY r.id DESC`, [c.id]);
  const list = rows.map((r) => ({ ...r, actionLabel: dict.dictLabel('camp_material_action', r.action), conditionLabel: dict.dictLabel('item_condition', r.item_condition) }));
  const overdue = list.filter((r) => ['borrow', 'exchange'].includes(r.action) && !r.return_at && r.due_date && r.due_date < new Date().toISOString().slice(0, 10));
  const byAction = list.reduce((a, r) => { a[r.actionLabel] = (a[r.actionLabel] || 0) + 1; return a; }, {});
  return ok(res, { camp: c.name, count: list.length, overdue: overdue.length, overdueList: overdue, byAction,
    damaged: list.filter((r) => r.item_condition === 'damaged').length, lost: list.filter((r) => r.item_condition === 'lost').length, list });
}));

router.get('/camps/:id/material-records/export', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const rows = db.all(`SELECT r.id, m.name AS material_name, r.action, r.qty, m.unit, mm.name AS member_name,
        r.borrow_at, r.due_date, r.return_at, r.item_condition, r.note
      FROM camp_material_record r JOIN camp_material m ON m.id=r.material_id JOIN mem_member mm ON mm.id=r.member_id
      WHERE r.camp_id=? AND r.is_deleted=0 ORDER BY m.name, r.id`, [c.id]);
  const columns = [
    { key: 'material_name', label: '物资' }, { key: 'action', label: '动作', get: (r) => dict.dictLabel('camp_material_action', r.action) },
    { key: 'qty', label: '数量' }, { key: 'unit', label: '单位' }, { key: 'member_name', label: '经手人' },
    { key: 'borrow_at', label: '领用时间' }, { key: 'due_date', label: '应还日期' }, { key: 'return_at', label: '归还时间' },
    { key: 'item_condition', label: '物品状态', get: (r) => dict.dictLabel('item_condition', r.item_condition) }, { key: 'note', label: '备注' },
  ];
  audit.log(req.user, 'EXPORT', 'camps', c.id, { summary: `导出物资台账 ${rows.length} 行` }, req);
  return csv(res, `camp-${c.code}-materials.csv`, columns, rows);
}));

/* ================================ 功能⑮/⑧ 营员补充信息（住宿 + 紧急联系人） */

function extraView(r) {
  return {
    ...r,
    liveTypeLabel: dict.dictLabel('camp_live_type', r.live_type),
    joinStatusLabel: dict.dictLabel('camp_join_status', r.join_status),
  };
}

router.get('/camps/:id/members-extra', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const rows = db.all(`SELECT x.*, m.name, m.code, m.tier FROM camp_member_extra x JOIN mem_member m ON m.id=x.member_id
      WHERE x.camp_id=? AND x.is_deleted=0 ORDER BY x.room_no, x.bed_no, m.code`, [c.id]);
  // 隐私口径：紧急联系电话与健康备注属于带队管理信息，无 camp:update 权限者只能看到本人那一行
  const canAll = auth.roleCan(req.user.role, 'camp:update');
  const mine = canAll ? rows : rows.filter((r) => Number(r.member_id) === Number(req.user.memberId || 0));
  const view = (r) => (canAll ? extraView(r) : { ...extraView(r), emergency_phone: null, health_note: null, diet_note: null, bus_info: null });
  const byRoom = {};
  rows.forEach((r) => {
    const k = r.room_no || '未分配';
    byRoom[k] = byRoom[k] || { room_no: k, beds: [], live_type: r.live_type };
    byRoom[k].beds.push({ member_id: r.member_id, name: r.name, bed_no: r.bed_no, join_status: r.join_status, joinStatusLabel: dict.dictLabel('camp_join_status', r.join_status) });
  });
  return ok(res, {
    camp: c.name, count: mine.length, selfOnly: !canAll,
    list: mine.map(view),
    byRoom: canAll ? Object.values(byRoom) : [],
    joinSummary: mine.reduce((a, r) => { a[r.join_status] = (a[r.join_status] || 0) + 1; return a; }, {}),
  });
}));

/** 单条登记（教练）/ 本人补全紧急联系人（学员） */
router.put('/camps/:id/members-extra', auth.authMiddleware, wrap((req, res) => {
  const c = campOf(req.params.id);
  const memberId = req.body.member_id || req.user.memberId;
  if (!memberId) throw new ApiError('当前账号未绑定会员', 40120);
  const isCoach = auth.roleCan(req.user.role, 'camp:update');
  if (!isCoach && Number(memberId) !== Number(req.user.memberId)) throw new ApiError('只能维护本人信息', 40147);
  mustBeMember(c, memberId);
  const fields = ['room_no', 'bed_no', 'live_type', 'join_status', 'emergency_name', 'emergency_phone', 'emergency_relation', 'health_note', 'diet_note', 'bus_info', 'remark'];
  const data = {};
  fields.forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });
  if (!isCoach) {
    ['room_no', 'bed_no', 'live_type', 'join_status'].forEach((k) => delete data[k]);
    if (!Object.keys(data).length) throw new ApiError('可维护字段为空（学员仅可填写紧急联系人/饮食/健康备注）', 40148);
  }
  if (data.live_type) dict.validate('camp_live_type', data.live_type);
  if (data.join_status) dict.validate('camp_join_status', data.join_status);
  if (data.emergency_phone && !/^[\d+\-() ]{6,20}$/.test(String(data.emergency_phone))) throw new ApiError('紧急联系人电话格式不正确', 40149);
  const hit = db.get('SELECT * FROM camp_member_extra WHERE camp_id=? AND member_id=? AND is_deleted=0', [c.id, memberId]);
  const id = hit ? (db.update('camp_member_extra', hit.id, data, req.user), hit.id) : db.insert('camp_member_extra', { camp_id: c.id, member_id: memberId, ...data }, req.user);
  audit.log(req.user, 'MEMBER_EXTRA', 'camps', c.id, { before: hit || null, after: { memberId, ...data }, summary: hit ? '更新营员补充信息' : '新建营员补充信息' }, req);
  return ok(res, { id, created: !hit });
}));

/** 批量入住分配（教练一次排一层楼/一组人） */
router.post('/camps/:id/dorm/assign', auth.authMiddleware, auth.requirePerm('camp:update'), wrap((req, res) => {
  const c = campOf(req.params.id);
  required(req.body, ['assignments']);
  if (!Array.isArray(req.body.assignments) || !req.body.assignments.length) throw new ApiError('分配明细不能为空', 40150);
  const out = { updated: 0, skipped: [] };
  db.tx(() => {
    req.body.assignments.forEach((a) => {
      if (!a.member_id) { out.skipped.push('缺少 member_id'); return; }
      const s = db.get("SELECT id FROM camp_signup WHERE camp_id=? AND member_id=? AND status='approved' AND is_deleted=0", [c.id, a.member_id]);
      if (!s) { out.skipped.push(`会员 ${a.member_id} 未录取`); return; }
      const hit = db.get('SELECT * FROM camp_member_extra WHERE camp_id=? AND member_id=? AND is_deleted=0', [c.id, a.member_id]);
      const data = { room_no: a.room_no || null, bed_no: a.bed_no || null, live_type: a.live_type || (hit ? hit.live_type : 'dorm') };
      if (data.live_type) dict.validate('camp_live_type', data.live_type);
      if (hit) db.update('camp_member_extra', hit.id, data, req.user); else db.insert('camp_member_extra', { camp_id: c.id, member_id: a.member_id, join_status: 'confirmed', ...data }, req.user);
      out.updated += 1;
    });
  });
  audit.log(req.user, 'DORM_ASSIGN', 'camps', c.id, { after: { count: out.updated, skipped: out.skipped.length }, summary: `住宿分配 ${out.updated} 人` }, req);
  return ok(res, out);
}));

/** 花名册导出（含住宿与紧急联系人，讨论区 28/50 楼诉求） */
router.get('/camps/:id/dorm/export', auth.authMiddleware, auth.requirePerm('camp:update'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const rows = db.all(`SELECT m.name, m.code, m.grade, m.phone, x.room_no, x.bed_no, x.live_type, x.join_status,
        x.emergency_name, x.emergency_phone, x.emergency_relation, x.health_note, x.diet_note, x.bus_info, s.approved_at
      FROM camp_signup s JOIN mem_member m ON m.id=s.member_id LEFT JOIN camp_member_extra x ON x.camp_id=s.camp_id AND x.member_id=s.member_id AND x.is_deleted=0
      WHERE s.camp_id=? AND s.status='approved' AND s.is_deleted=0 ORDER BY x.room_no, x.bed_no, m.code`, [c.id]);
  const columns = [
    { key: 'code', label: '学号/编号' }, { key: 'name', label: '姓名' }, { key: 'grade', label: '年级' }, { key: 'phone', label: '本人电话' },
    { key: 'room_no', label: '房间' }, { key: 'bed_no', label: '床位' },
    { key: 'live_type', label: '住宿方式', get: (r) => dict.dictLabel('camp_live_type', r.live_type || 'dorm') },
    { key: 'join_status', label: '参训状态', get: (r) => dict.dictLabel('camp_join_status', r.join_status || 'confirmed') },
    { key: 'emergency_name', label: '紧急联系人' }, { key: 'emergency_phone', label: '紧急联系电话' }, { key: 'emergency_relation', label: '关系' },
    { key: 'health_note', label: '健康备注' }, { key: 'diet_note', label: '饮食备注' }, { key: 'approved_at', label: '录取时间' },
  ];
  audit.log(req.user, 'EXPORT', 'camps', c.id, { summary: `导出集训花名册 ${rows.length} 人（含住宿，权限：camp:update）` }, req);
  return csv(res, `camp-${c.code}-roster.csv`, columns, rows);
}));

/* ============================================ 功能⑧ 安全报备与突发处置 */

router.get('/camps/:id/safety', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const where = ['r.camp_id=?', 'r.is_deleted=0']; const params = [c.id];
  if (req.query.type) { where.push('r.report_type=?'); params.push(req.query.type); }
  if (req.query.status) { where.push('r.status=?'); params.push(req.query.status); }
  const rows = db.all(`SELECT r.*, m.name AS member_name, m.code AS member_code FROM camp_safety_report r
      LEFT JOIN mem_member m ON m.id=r.member_id WHERE ${where.join(' AND ')} ORDER BY r.occur_date DESC, r.id DESC`, params);
  const list = rows.map((r) => ({
    ...r,
    reportTypeLabel: dict.dictLabel('camp_report_type', r.report_type),
    statusLabel: dict.dictLabel('camp_report_status', r.status),
    riskLabel: { low: '低风险', mid: '中风险', high: '高风险' }[r.risk_level] || r.risk_level,
    needHandle: r.status === 'reported' && r.risk_level !== 'low',
  }));
  return ok(res, {
    camp: c.name, count: list.length, list,
    byType: list.reduce((a, r) => { a[r.reportTypeLabel] = (a[r.reportTypeLabel] || 0) + 1; return a; }, {}),
    pending: list.filter((r) => ['reported', 'confirmed'].includes(r.status)).length,
    highRisk: list.filter((r) => r.risk_level === 'high').length,
  });
}));

router.post('/camps/:id/safety', auth.authMiddleware, wrap((req, res) => {
  const c = campOf(req.params.id);
  required(req.body, ['report_type', 'content']);
  dict.validate('camp_report_type', req.body.report_type);
  const memberId = req.body.member_id || req.user.memberId;
  if (!memberId) throw new ApiError('当前账号未绑定会员', 40120);
  const isCoach = auth.roleCan(req.user.role, 'camp:update');
  if (!isCoach) mustBeMember(c, memberId);
  const risk = req.body.risk_level || (req.body.report_type === 'incident' || req.body.report_type === 'night_absent' ? 'mid' : 'low');
  if (!['low', 'mid', 'high'].includes(risk)) throw new ApiError('风险等级只能是 low/mid/high', 40151);
  const id = db.insert('camp_safety_report', {
    camp_id: c.id, member_id: memberId, report_type: req.body.report_type,
    occur_date: req.body.occur_date || new Date().toISOString().slice(0, 10), occur_time: req.body.occur_time || null,
    place: req.body.place || null, companion: req.body.companion || null,
    contact: req.body.contact || (db.get('SELECT emergency_phone FROM camp_member_extra WHERE camp_id=? AND member_id=?', [c.id, memberId]) || {}).emergency_phone || null,
    content: req.body.content, risk_level: risk, status: 'reported',
  }, req.user);
  const m = db.get('SELECT name FROM mem_member WHERE id=?', [memberId]);
  notify.pushToRoles({ roles: ['coach', 'president'], title: `集训安全报备：${c.name}`, content: `${m ? m.name : '会员' + memberId} 提交${dict.dictLabel('camp_report_type', req.body.report_type)}（${risk === 'low' ? '低' : risk === 'mid' ? '中' : '高'}风险）：${req.body.content}`, msgType: 'camp', bizRef: `safety:${id}`, sender: req.user.name });
  audit.log(req.user, 'SAFETY_REPORT', 'camps', c.id, { after: { id, type: req.body.report_type, risk }, summary: `新增${dict.dictLabel('camp_report_type', req.body.report_type)}` }, req);
  return ok(res, { id, status: 'reported', riskLevel: risk });
}));

router.post('/camps/safety/:sid/handle', auth.authMiddleware, auth.requirePerm('camp:update'), wrap((req, res) => {
  const r = one(db.get('SELECT * FROM camp_safety_report WHERE id=? AND is_deleted=0', [req.params.sid]), '报备记录不存在');
  required(req.body, ['status']);
  dict.validate('camp_report_status', req.body.status);
  if (['handled', 'closed'].includes(req.body.status) && String(req.body.handle_note || '').trim().length < 4) throw new ApiError('处置结论至少写 4 个字，便于事后追溯', 40152);
  db.update('camp_safety_report', r.id, {
    status: req.body.status, handler: req.body.handler || req.user.name, handled_at: nowStr(),
    handle_note: req.body.handle_note || r.handle_note, risk_level: req.body.risk_level || r.risk_level,
  }, req.user);
  if (r.member_id) notify.push({ memberIds: [r.member_id], title: `集训报备处理进展：${dict.dictLabel('camp_report_status', req.body.status)}`, content: req.body.handle_note || '带队老师已跟进你的报备。', msgType: 'camp', bizRef: `safety:${r.id}`, sender: req.user.name });
  audit.log(req.user, 'SAFETY_HANDLE', 'camps', r.camp_id, { before: r, after: { status: req.body.status, note: req.body.handle_note }, summary: `报备 #${r.id} → ${dict.dictLabel('camp_report_status', req.body.status)}` }, req);
  return ok(res, { id: r.id, status: req.body.status });
}));

/* ======================================= 功能⑫ 资料课件归档（复用训练资源库） */

router.get('/camps/:id/resources', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const rows = db.all(`SELECT r.*, k.name AS knowledge_name, s.camp_date, s.topic AS schedule_topic, s.course_type,
        (SELECT COUNT(*) FROM trn_resource f WHERE f.is_deleted=0) AS total_res
      FROM trn_resource r LEFT JOIN qb_knowledge k ON k.id=r.knowledge_id
      LEFT JOIN camp_schedule s ON s.id=r.schedule_id
      WHERE r.camp_id=? AND r.is_deleted=0 ORDER BY s.camp_date, r.id`, [c.id]);
  const list = rows.map((r) => ({
    ...r,
    resTypeLabel: dict.dictLabel('resource_type', r.res_type),
    visibilityLabel: dict.dictLabel('resource_visibility', r.visibility),
    courseTypeLabel: dict.dictLabel('task_type', r.course_type),
  }));
  const byDay = {};
  list.forEach((r) => { const k = r.camp_date || '未关联课次'; (byDay[k] = byDay[k] || []).push(r); });
  return ok(res, { camp: c.name, count: list.length, list, byDay, noSchedule: list.filter((r) => !r.schedule_id).length });
}));

router.post('/camps/:id/resources', auth.authMiddleware, auth.requirePerm('camp:update'), wrap((req, res) => {
  const c = campOf(req.params.id);
  required(req.body, ['name']);
  dict.validate('resource_type', req.body.res_type || 'doc');
  dict.validate('resource_visibility', req.body.visibility || 'all');
  if (req.body.schedule_id) {
    const s = one(db.get('SELECT * FROM camp_schedule WHERE id=? AND camp_id=? AND is_deleted=0', [req.body.schedule_id, c.id]), '课次不存在或不属于本营');
    if (!req.body.name) throw new ApiError('请填写资料名称', 40154);
    req.body._schedule = s;
  }
  const id = db.insert('trn_resource', {
    name: req.body.name, code: req.body.code || null, res_type: req.body.res_type || 'doc',
    url: req.body.url || null, attach_id: req.body.attach_id || null, description: req.body.description || null,
    knowledge_id: req.body.knowledge_id || null, stage_id: req.body.stage_id || null, task_id: req.body.task_id || null,
    visibility: req.body.visibility || 'all', recommended_for: req.body.recommended_for || null,
    camp_id: c.id, schedule_id: req.body.schedule_id || null, download_count: 0,
  }, req.user);
  audit.log(req.user, 'CAMP_RES', 'camps', c.id, { after: { id, name: req.body.name, scheduleId: req.body.schedule_id || null }, summary: `归档集训资料：${req.body.name}` }, req);
  return ok(res, { id });
}));

/** 按课次批量归档（第 42 楼：晚间分享材料、课件要能沉淀） */
router.post('/camps/:id/resources/from-schedule', auth.authMiddleware, auth.requirePerm('camp:update'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const target = req.body.schedule_id ? [one(db.get('SELECT * FROM camp_schedule WHERE id=? AND camp_id=?', [req.body.schedule_id, c.id]), '课次不存在')]
    : db.all('SELECT * FROM camp_schedule WHERE camp_id=? AND is_deleted=0 ORDER BY camp_date, start_time', [c.id]);
  const out = [];
  db.tx(() => target.forEach((s) => {
    if (Number(s.course_type) === 0) return;
    const name = `${s.camp_date} ${s.topic || dict.dictLabel('task_type', s.course_type)}·课件`;
    if (db.get('SELECT id FROM trn_resource WHERE camp_id=? AND schedule_id=? AND name=?', [c.id, s.id, name])) return;
    const id = db.insert('trn_resource', {
      name, res_type: s.course_type === 'mock' ? 'link' : 'doc', description: `由课次 #${s.id} 自动归档`,
      visibility: 'all', camp_id: c.id, schedule_id: s.id, download_count: 0, recommended_for: s.course_type,
    }, req.user);
    out.push({ id, scheduleId: s.id, name });
  }));
  audit.log(req.user, 'CAMP_RES_BATCH', 'camps', c.id, { summary: `按课次归档 ${out.length} 份资料` }, req);
  return ok(res, { created: out.length, list: out });
}));

/* ========================================== 功能⑬ 讲师与课程反馈 */

router.post('/camps/:id/feedback', auth.authMiddleware, wrap((req, res) => {
  const c = campOf(req.params.id);
  const memberId = req.body.member_id || req.user.memberId;
  if (!memberId) throw new ApiError('当前账号未绑定会员，无法评价', 40120);
  mustBeMember(c, memberId);
  if (req.body.schedule_id) {
    const s = one(db.get('SELECT * FROM camp_schedule WHERE id=? AND camp_id=? AND is_deleted=0', [req.body.schedule_id, c.id]), '课次不存在');
    req.body.teacher_member_id = req.body.teacher_member_id || s.teacher_member_id;
    req.body.course_topic = req.body.course_topic || s.topic;
  }
  const rating = Number(req.body.rating || 3);
  if (!(rating >= 1 && rating <= 5)) throw new ApiError('评分范围 1~5', 40155);
  ['easy', 'fit', 'hard'].includes(req.body.difficulty || 'fit') || (() => { throw new ApiError('难度反馈只能是 easy/fit/hard', 40156); })();
  ['slow', 'fit', 'fast'].includes(req.body.pace || 'fit') || (() => { throw new ApiError('节奏反馈只能是 slow/fit/fast', 40157); })();
  const dup = db.get('SELECT * FROM camp_course_feedback WHERE camp_id=? AND member_id=? AND schedule_id=? AND is_deleted=0', [c.id, memberId, req.body.schedule_id || null]);
  const data = {
    camp_id: c.id, schedule_id: req.body.schedule_id || null, member_id: memberId,
    teacher_member_id: req.body.teacher_member_id || null, course_topic: req.body.course_topic || null,
    rating, difficulty: req.body.difficulty || 'fit', pace: req.body.pace || 'fit',
    content: req.body.content || null, anonymous: req.body.anonymous ? 1 : 0,
  };
  const id = dup ? (db.update('camp_course_feedback', dup.id, data, req.user), dup.id) : db.insert('camp_course_feedback', data, req.user);
  audit.log(req.user, 'COURSE_FEEDBACK', 'camps', c.id, { after: { scheduleId: data.schedule_id, rating, difficulty: data.difficulty }, summary: `${dup ? '修改' : '提交'}课程反馈` }, req);
  return ok(res, { id, updated: !!dup });
}));

router.get('/camps/:id/feedback/summary', auth.authMiddleware, auth.requirePerm('camp:read'), wrap((req, res) => {
  const c = campOf(req.params.id);
  const rows = db.all(`SELECT f.*, m.name AS member_name, s.camp_date, s.topic, s.course_type, t.name AS teacher_name
      FROM camp_course_feedback f LEFT JOIN mem_member m ON m.id=f.member_id
      LEFT JOIN camp_schedule s ON s.id=f.schedule_id LEFT JOIN mem_member t ON t.id=f.teacher_member_id
      WHERE f.camp_id=? AND f.is_deleted=0 ORDER BY f.schedule_id, f.id`, [c.id]);
  const bySchedule = {};
  rows.forEach((r) => {
    const k = r.schedule_id || 0;
    bySchedule[k] = bySchedule[k] || {
      schedule_id: r.schedule_id, date: r.camp_date, topic: r.topic, teacher: r.teacher_name,
      count: 0, avgRating: 0, sum: 0, difficulty: {}, pace: {}, comments: [],
    };
    const b = bySchedule[k];
    b.count += 1; b.sum += Number(r.rating);
    b.difficulty[r.difficulty] = (b.difficulty[r.difficulty] || 0) + 1;
    b.pace[r.pace] = (b.pace[r.pace] || 0) + 1;
    if (r.content) b.comments.push({ rating: r.rating, text: r.content, from: r.anonymous ? '匿名' : r.member_name });
  });
  const list = Object.values(bySchedule).map((b) => ({
    ...b,
    avgRating: Number((b.sum / b.count).toFixed(2)),
    hardRatio: Number(((((b.difficulty.hard || 0)) / b.count) * 100).toFixed(1)),
    fastRatio: Number(((((b.pace.fast || 0)) / b.count) * 100).toFixed(1)),
    advice: (b.difficulty.hard || 0) / b.count > 0.5 ? '多数人反馈偏难，建议加一场答疑或放缓进度'
      : (b.pace.fast || 0) / b.count > 0.5 ? '多数人反馈节奏偏快，建议压缩当日题量' : null,
  }));
  const total = rows.length;
  return ok(res, {
    camp: c.name, total, teachers: [...new Set(rows.map((r) => r.teacher_name).filter(Boolean))],
    avgRating: total ? Number((rows.reduce((a, r) => a + Number(r.rating), 0) / total).toFixed(2)) : 0,
    coverage: Number(db.value('SELECT COUNT(DISTINCT member_id) AS c FROM camp_course_feedback WHERE camp_id=? AND is_deleted=0', [c.id]) || 0),
    list: list.sort((a, b) => b.avgRating - a.avgRating),
    list2: rows.map((r) => ({
      ...r,
      member_id: r.anonymous ? null : r.member_id,
      member_name: r.anonymous ? '匿名' : r.member_name,
      difficultyLabel: { easy: '偏易', fit: '适中', hard: '偏难' }[r.difficulty],
      paceLabel: { slow: '偏慢', fit: '适中', fast: '偏快' }[r.pace],
    })),
  });
}));

module.exports = router;
