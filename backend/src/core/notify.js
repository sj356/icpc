/** 消息通知中心：站内信 + 按部门/会员类型定向推送 + 已读回执 */
const db = require('./db');
const { dictLabels } = require('./dict');

const TYPES = dictLabels('msg_type');

function push({ memberIds = [], deptId = null, memberType = null, termCode = null, title, content, msgType = 'system', bizRef = null, channel = 'inner', sender = '系统' }) {
  let ids = memberIds;
  if (!ids.length && (deptId || memberType)) {
    const where = ['is_deleted=0'];
    const params = [];
    if (deptId) { where.push('dept_id=?'); params.push(deptId); }
    if (memberType) { where.push('member_type=?'); params.push(memberType); }
    ids = db.all(`SELECT id FROM mem_member WHERE ${where.join(' AND ')}`, params).map((r) => r.id);
  }
  if (!ids.length) return 0;
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  let count = 0;
  for (const mid of new Set(ids)) {
    const user = db.get('SELECT id FROM sys_user WHERE member_id=? AND is_deleted=0', [mid]);
    db.insert('ntf_message', {
      user_id: user ? user.id : null, member_id: mid, title, content,
      msg_type: msgType, biz_ref: bizRef === null || bizRef === undefined ? null : String(bizRef), channel, is_read: 0, sender,
      created_at: now, updated_at: now, created_by: sender, updated_by: sender, is_deleted: 0,
    }, null);
    count += 1;
  }
  return count;
}

function pushToRoles({ roles = [], ...rest }) {
  const placeholders = roles.map(() => '?').join(',');
  const members = db.all(
    `SELECT m.id FROM mem_member m JOIN sys_user u ON u.member_id=m.id AND u.is_deleted=0
     WHERE m.is_deleted=0 AND u.role_code IN (${placeholders})`, roles);
  return push({ ...rest, memberIds: members.map((r) => r.id) });
}

function myInbox(userId, query) {
  return db.page('ntf_message', {
    query, order: 'id DESC',
    where: ['user_id=?'], params: [userId],
    keyword: query.keyword, keywordCols: ['title', 'content'],
  });
}

function markRead(userId, id) {
  const row = db.get('SELECT * FROM ntf_message WHERE id=? AND user_id=?', [id, userId]);
  if (!row) return 0;
  return db.update('ntf_message', id, { is_read: 1, read_at: new Date().toISOString().slice(0, 19).replace('T', ' ') }, null);
}

function unreadCount(userId) {
  return Number(db.value('SELECT COUNT(*) AS c FROM ntf_message WHERE user_id=? AND is_deleted=0 AND is_read=0', [userId]) || 0);
}

/** 兼容历史数据：TEXT 列里数字可能被写成 “27.0”，两种形态都算同一业务对象 */
function bizRefs(value) {
  const s = value === null || value === undefined ? '' : String(value);
  if (!/^-?\d+(\.0+)?$/.test(s)) return [s];
  const n = Number(s);
  return [...new Set([s, String(n), `${n}.0`])];
}

/** 已读回执统计（公示、通知必用） */
function readReceipt(messageId) {
  const refs = bizRefs(messageId);
  const all = db.all(`SELECT is_read, read_at, member_id FROM ntf_message WHERE biz_ref IN (${refs.map(() => '?').join(',')}) AND is_deleted=0`, refs);
  return {
    total: all.length,
    read: all.filter((r) => r.is_read).length,
    unread: all.filter((r) => !r.is_read).length,
    rate: all.length ? Number((all.filter((r) => r.is_read).length / all.length * 100).toFixed(1)) : 0,
    typeLabel: null,
  };
}

module.exports = { push, pushToRoles, myInbox, markRead, unreadCount, readReceipt, bizRefs, TYPES };
