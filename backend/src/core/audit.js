/** 操作日志与审计留痕（讨论区 8 人以上共同要求：关键操作全程可追溯、不可篡改） */
const { insert, all, page, value } = require('./db');

/** 记录一次操作；detail 为对象时自动 JSON 化 */
function log(user, action, resource, resourceId, detail, req) {
  try {
    insert('sys_audit', {
      user_id: user ? user.id : null,
      username: user ? user.username : 'system',
      real_name: user ? user.name : '系统',
      role_code: user ? user.role : null,
      action,
      resource,
      resource_id: resourceId === undefined || resourceId === null ? null : String(resourceId),
      method: req ? req.method : null,
      path: req ? req.originalUrl || req.url : null,
      ip: req ? (req.headers['x-forwarded-for'] || req.ip || '').toString() : null,
      before_data: detail && detail.before !== undefined ? detail.before : null,
      after_data: detail && detail.after !== undefined ? detail.after : (detail && !detail.before ? detail : null),
      summary: detail && detail.summary ? detail.summary : null,
    }, user);
  } catch (e) {
    console.error('[audit] 写日志失败:', e.message);
  }
}

/** 业务链路追溯：按业务对象聚合日志 */
function timeline(resource, resourceId) {
  return all(
    'SELECT id, username, real_name, action, summary, created_at FROM sys_audit ' +
    'WHERE resource=? AND resource_id=? ORDER BY id ASC',
    [resource, String(resourceId)],
  );
}

function query(queryObj) {
  const where = [];
  const params = [];
  if (queryObj.username) { where.push('username LIKE ?'); params.push(`%${queryObj.username}%`); }
  if (queryObj.action) { where.push('action = ?'); params.push(queryObj.action); }
  if (queryObj.resource) { where.push('resource = ?'); params.push(queryObj.resource); }
  if (queryObj.from) { where.push('created_at >= ?'); params.push(queryObj.from); }
  if (queryObj.to) { where.push('created_at <= ?'); params.push(queryObj.to + ' 23:59:59'); }
  return page('sys_audit', {
    where, params, order: 'id DESC',
    keyword: queryObj.keyword, keywordCols: ['action', 'resource', 'summary', 'real_name'],
    query: queryObj,
  });
}

/** 自动审计中间件：所有写操作留痕（业务码可再补更细的 before/after） */
function auditMiddleware(req, res, next) {
  if (req.method === 'GET' || req.path.startsWith('/api/auth/login')) return next();
  const send = res.send.bind(res);
  res.send = (body) => {
    let parsed = null;
    try { parsed = typeof body === 'string' ? JSON.parse(body) : body; } catch (_) { /* ignore */ }
    if (parsed && parsed.code === 0) {
      const resource = (req.originalUrl || '').split('/')[2] || 'unknown';
      log(req.user, `${req.method} ${req.path}`, resource, req.params && req.params.id,
        { summary: `HTTP ${req.method} ${req.originalUrl}`, body: req.body || null }, req);
    }
    return send(body);
  };
  return next();
}

module.exports = { log, timeline, query, auditMiddleware };
