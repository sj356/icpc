/** 统一响应体与异常约定：{ code, msg, data }，code=0 表示成功 */
class ApiError extends Error {
  constructor(msg, code = 400, httpStatus = 400) {
    super(msg);
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

const fail = (res, msg = '请求失败', code = 400, httpStatus) =>
  res.status(httpStatus || (code >= 400 && code < 600 ? code : 400)).json({ code, msg, data: null });

const ok = (res, data = null, msg = 'ok') => res.json({ code: 0, msg, data });

const wrap = (fn) => (req, res, next) => {
  try {
    const r = fn(req, res, next);
    if (r && typeof r.then === 'function') r.catch(next);
  } catch (e) { next(e); }
};

function required(body, fields) {
  const miss = fields.filter((f) => body[f] === undefined || body[f] === null || body[f] === '');
  if (miss.length) throw new ApiError('缺少必填字段：' + miss.join(', '), 40001);
}

/** 取白名单字段，防止越权改字段 */
function pick(obj, fields) {
  const out = {};
  for (const f of fields) if (obj[f] !== undefined) out[f] = obj[f];
  return out;
}

function one(row, msg = '记录不存在或已删除') {
  if (!row) throw new ApiError(msg, 40404, 404);
  return row;
}

/** 分页参数 */
function paging(query) {
  const size = Math.min(Math.max(parseInt(query.size || 20, 10), 1), 200);
  const page = Math.max(parseInt(query.page || 1, 10), 1);
  return { page, size, offset: (page - 1) * size };
}

/** CSV 导出（Excel 可直接打开，带 BOM 防中文乱码） */
function csv(res, filename, columns, rows) {
  const esc = (v) => {
    if (v === null || v === undefined) return '';
    const s = String(typeof v === 'object' ? JSON.stringify(v) : v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const head = columns.map((c) => esc(c.label)).join(',');
  const body = rows.map((r) => columns.map((c) => esc(typeof c.get === 'function' ? c.get(r) : r[c.key])).join(','));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(filename)}"`);
  res.send('\ufeff' + [head, ...body].join('\r\n'));
}

module.exports = { ApiError, ok, fail, wrap, required, pick, one, paging, csv };
