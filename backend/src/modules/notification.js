/**
 * W9-A 通知与消息中心：站内信、按部门/会员类型/角色定向推送、已读回执统计
 */
const express = require('express');
const db = require('../core/db');
const { ok, wrap, required, ApiError } = require('../core/http');
const auth = require('../core/auth');
const audit = require('../core/audit');
const dict = require('../core/dict');
const notify = require('../core/notify');

const router = express.Router();

router.get('/notifications/my', auth.authMiddleware, wrap((req, res) => {
  const result = notify.myInbox(req.user.id, req.query);
  result.unread = notify.unreadCount(req.user.id);
  result.list = result.list.map((r) => ({ ...r, typeLabel: dict.dictLabel('msg_type', r.msg_type) }));
  return ok(res, result);
}));

router.post('/notifications/:id/read', auth.authMiddleware, wrap((req, res) => {
  const changed = notify.markRead(req.user.id, Number(req.params.id));
  if (!changed) throw new ApiError('消息不存在或不属于你', 40405, 404);
  return ok(res, { id: Number(req.params.id), is_read: 1 });
}));

router.post('/notifications/read-all', auth.authMiddleware, wrap((req, res) => {
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const rows = db.all('SELECT id FROM ntf_message WHERE user_id=? AND is_read=0 AND is_deleted=0', [req.user.id]);
  rows.forEach((r) => db.update('ntf_message', r.id, { is_read: 1, read_at: now }, req.user));
  return ok(res, { marked: rows.length });
}));

router.post('/notifications/send', auth.authMiddleware, auth.requirePerm('ntf:send'), wrap((req, res) => {
  required(req.body, ['title', 'content']);
  const scope = req.body.scope || {};
  let memberIds = scope.memberIds || req.body.member_ids || [];
  if (!memberIds.length && scope.deptId) {
    memberIds = db.all('SELECT id FROM mem_member WHERE dept_id=? AND is_deleted=0', [scope.deptId]).map((r) => r.id);
  }
  if (!memberIds.length && scope.memberType) {
    memberIds = db.all('SELECT id FROM mem_member WHERE member_type=? AND is_deleted=0', [scope.memberType]).map((r) => r.id);
  }
  if (!memberIds.length && scope.role) memberIds = null;
  const touched = memberIds === null
    ? notify.pushToRoles({ roles: [].concat(scope.role), title: req.body.title, content: req.body.content, msgType: req.body.msg_type || 'system', bizRef: req.body.biz_ref || null, sender: req.user.name })
    : notify.push({ memberIds, title: req.body.title, content: req.body.content, msgType: req.body.msg_type || 'system', bizRef: req.body.biz_ref || null, sender: req.user.name });
  if (!touched) throw new ApiError('没有匹配的接收人', 40110);
  audit.log(req.user, 'SEND', 'notifications', null, { after: { title: req.body.title, scope, touched }, summary: `定向推送触达 ${touched} 人` }, req);
  return ok(res, { touched });
}));

/** 已读回执：公示/重要通知必用 */
router.get('/notifications/receipt', auth.authMiddleware, auth.requirePerm('ntf:read'), wrap((req, res) => {
  required(req.query, ['bizRef']);
  const r = notify.readReceipt(req.query.bizRef);
  const refs = notify.bizRefs(req.query.bizRef);
  r.list = db.all(`SELECT member_id, is_read, read_at, title FROM ntf_message WHERE biz_ref IN (${refs.map(() => '?').join(',')}) AND is_deleted=0`, refs)
    .map((x) => ({ ...x, memberName: db.value('SELECT name FROM mem_member WHERE id=?', [x.member_id]) }));
  return ok(res, r);
}));

router.get('/notifications', auth.authMiddleware, auth.requirePerm('ntf:read'), wrap((req, res) => {
  const where = []; const params = [];
  if (req.query.msgType) { where.push('msg_type=?'); params.push(req.query.msgType); }
  if (req.query.isRead !== undefined && req.query.isRead !== '') { where.push('is_read=?'); params.push(req.query.isRead === '1' ? 1 : 0); }
  return ok(res, db.page('ntf_message', { where, params, order: 'id DESC', query: req.query, keyword: req.query.keyword, keywordCols: ['title', 'content', 'sender'] }));
}));

module.exports = router;
