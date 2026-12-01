/**
 * W1 身份认证 / RBAC 权限矩阵 / 枚举字典 / 审计日志 / 附件登记
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const { ok, wrap, required, ApiError, csv, pick } = require('../core/http');
const db = require('../core/db');
const auth = require('../core/auth');
const audit = require('../core/audit');
const dict = require('../core/dict');

const router = express.Router();
const UPLOAD_DIR = path.join(__dirname, '..', '..', 'data', 'uploads');

/* ------------------------------------------------------------------ 登录 */

router.post('/auth/login', wrap((req, res) => {
  required(req.body, ['username', 'password']);
  const user = db.get('SELECT * FROM sys_user WHERE username=? AND is_deleted=0', [req.body.username]);
  if (!user || !auth.verifyPassword(req.body.password, user.password_hash)) {
    throw new ApiError('账号或密码错误', 40101, 401);
  }
  if (user.status !== 'active') throw new ApiError('账号已停用，请联系管理员', 40301, 403);
  db.update('sys_user', user.id, { last_login_at: new Date().toISOString().slice(0, 19).replace('T', ' ') }, user);
  const member = user.member_id ? db.get('SELECT * FROM mem_member WHERE id=?', [user.member_id]) : null;
  const token = auth.issueToken({ uid: user.id, username: user.username, role: user.role_code });
  audit.log({ id: user.id, username: user.username, name: user.real_name, role: user.role_code }, 'LOGIN', 'auth', user.id, { summary: '登录成功' }, req);
  return ok(res, {
    token,
    user: {
      id: user.id, username: user.username, name: user.real_name, role: user.role_code,
      scope: auth.dataScope(user.role_code),
      deptId: member ? member.dept_id : null,
      memberId: member ? member.id : null,
      perms: auth.PERMS[user.role_code] || [],
    },
  });
}));

router.get('/auth/me', auth.authMiddleware, wrap((req, res) => ok(res, {
  ...req.user,
  roleLabel: dict.dictLabel('role_code', req.user.role),
  memberNo: req.user.memberId ? (db.get('SELECT code,name FROM mem_member WHERE id=?', [req.user.memberId]) || {}) : null,
})));

/** 权限矩阵（前端菜单/按钮渲染依据，也是答辩要展示的「角色-权限」表） */
router.get('/auth/roles', wrap((req, res) => {
  const list = Object.keys(auth.PERMS).map((role) => ({
    role,
    roleLabel: dict.dictLabel('role_code', role),
    scope: auth.dataScope(role),
    perms: auth.PERMS[role],
  }));
  return ok(res, list);
}));

/* ---------------------------------------------------------------- 字典 */

router.get('/dicts', wrap((req, res) => {
  if (!db.get('SELECT id FROM sys_dict LIMIT 1')) {
    Object.entries(dict.DICTS).forEach(([type, items], ti) => items.forEach((it, ii) =>
      db.insert('sys_dict', { dict_type: type, dict_code: it.code, dict_label: it.label, sort: ti * 100 + ii }, null)));
  }
  return ok(res, req.query.type ? dict.dictOptions(req.query.type) : dict.DICTS);
}));

/* ---------------------------------------------------------------- 账号 */

router.get('/users', auth.authMiddleware, auth.requirePerm('user:read'), wrap((req, res) => {
  const result = db.page('sys_user', {
    order: 'id ASC', query: req.query, keyword: req.query.keyword, keywordCols: ['username', 'real_name'],
  });
  return ok(res, result);
}));

router.post('/users', auth.authMiddleware, auth.requirePerm('user:manage'), wrap((req, res) => {
  required(req.body, ['username', 'password', 'role_code']);
  if (db.get('SELECT id FROM sys_user WHERE username=?', [req.body.username])) throw new ApiError('账号已存在', 40010);
  const data = pick(req.body, ['username', 'real_name', 'member_id', 'role_code', 'status']);
  data.password_hash = auth.hashPassword(req.body.password);
  data.status = data.status || 'active';
  const id = db.insert('sys_user', data, req.user);
  audit.log(req.user, 'CREATE', 'users', id, { after: { username: data.username, role: data.role_code } }, req);
  return ok(res, { id });
}));

router.patch('/users/:id/role', auth.authMiddleware, auth.requirePerm('user:manage'), wrap((req, res) => {
  required(req.body, ['role_code']);
  const user = db.get('SELECT * FROM sys_user WHERE id=?', [req.params.id]);
  if (!user) throw new ApiError('账号不存在', 40404, 404);
  db.update('sys_user', user.id, { role_code: req.body.role_code }, req.user);
  audit.log(req.user, 'CHANGE_ROLE', 'users', user.id, { before: { role: user.role_code }, after: { role: req.body.role_code } }, req);
  return ok(res, { id: user.id });
}));

router.patch('/users/:id/status', auth.authMiddleware, auth.requirePerm('user:manage'), wrap((req, res) => {
  required(req.body, ['status']);
  const user = db.get('SELECT * FROM sys_user WHERE id=?', [req.params.id]);
  if (!user) throw new ApiError('账号不存在', 40404, 404);
  db.update('sys_user', user.id, { status: req.body.status }, req.user);
  audit.log(req.user, 'CHANGE_STATUS', 'users', user.id, { before: { status: user.status }, after: { status: req.body.status } }, req);
  return ok(res, { id: user.id });
}));

router.post('/users/:id/reset-password', auth.authMiddleware, auth.requirePerm('user:manage'), wrap((req, res) => {
  required(req.body, ['password']);
  const user = db.get('SELECT * FROM sys_user WHERE id=?', [req.params.id]);
  if (!user) throw new ApiError('账号不存在', 40404, 404);
  db.update('sys_user', user.id, { password_hash: auth.hashPassword(req.body.password) }, req.user);
  audit.log(req.user, 'RESET_PASSWORD', 'users', user.id, { summary: '重置密码' }, req);
  return ok(res, { id: user.id });
}));

/* ---------------------------------------------------------------- 审计 */

router.get('/audit/logs', auth.authMiddleware, auth.requirePerm('audit:read'), wrap((req, res) =>
  ok(res, audit.query(req.query))));

router.get('/audit/timeline', auth.authMiddleware, auth.requirePerm('audit:read'), wrap((req, res) => {
  required(req.query, ['resource', 'id']);
  return ok(res, audit.timeline(req.query.resource, req.query.id));
}));

router.get('/audit/export', auth.authMiddleware, auth.requirePerm('audit:export'), wrap((req, res) => {
  const rows = audit.query({ ...req.query, size: 5000, page: 1 }).list;
  return csv(res, 'audit-log.csv', [
    { label: 'ID', key: 'id' }, { label: '操作人', key: 'real_name' }, { label: '账号', key: 'username' },
    { label: '角色', key: 'role_code' }, { label: '动作', key: 'action' }, { label: '对象', key: 'resource' },
    { label: '对象ID', key: 'resource_id' }, { label: '摘要', key: 'summary' },
    { label: '变更前', key: 'before_data' }, { label: '变更后', key: 'after_data' },
    { label: 'IP', key: 'ip' }, { label: '时间', key: 'created_at' },
  ], rows);
}));

/* ------------------------------------------------------------ 附件登记 */

router.post('/attachments', auth.authMiddleware, wrap((req, res) => {
  required(req.body, ['bizType', 'bizId', 'fileName']);
  let filePath = req.body.filePath || null;
  if (req.body.dataBase64) {
    if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    const safe = `${Date.now()}_${path.basename(req.body.fileName).replace(/[^\w.\-\u4e00-\u9fa5]/g, '_')}`;
    filePath = path.join('uploads', safe);
    fs.writeFileSync(path.join(__dirname, '..', '..', 'data', filePath), Buffer.from(req.body.dataBase64, 'base64'));
  }
  const id = db.insert('sys_attachment', {
    biz_type: req.body.bizType, biz_id: String(req.body.bizId), file_name: req.body.fileName,
    file_path: filePath, mime: req.body.mime || null, size: req.body.size || null,
    remark: req.body.remark || null, uploader: req.user.name,
  }, req.user);
  return ok(res, { id, filePath });
}));

router.get('/attachments', auth.authMiddleware, wrap((req, res) =>
  ok(res, db.page('sys_attachment', {
    query: req.query, order: 'id DESC',
    where: req.query.bizType ? ['biz_type=?'] : [], params: req.query.bizType ? [req.query.bizType] : [],
  }))));

module.exports = router;
