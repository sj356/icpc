/**
 * 认证与鉴权：本地账号 + 权限矩阵 + 数据范围（会员身份 / 组织职务 / 系统角色 三层分离）。
 * Token 采用 HMAC 签名的紧凑格式（headerless JWT-like），密钥持久化在 data/secret.key。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { get, insert } = require('./db');
const { ApiError } = require('./http');

const SECRET_FILE = path.join(__dirname, '..', '..', 'data', 'secret.key');
function secret() {
  if (process.env.ICPC_SECRET) return process.env.ICPC_SECRET;
  if (!fs.existsSync(SECRET_FILE)) {
    fs.mkdirSync(path.dirname(SECRET_FILE), { recursive: true });
    fs.writeFileSync(SECRET_FILE, crypto.randomBytes(32).toString('hex'));
  }
  return fs.readFileSync(SECRET_FILE, 'utf8').trim();
}

const b64u = (s) => Buffer.from(s).toString('base64url');
const sign = (s) => crypto.createHmac('sha256', secret()).update(s).digest('base64url');

function issueToken(payload, ttlHours = 24 * 7) {
  const body = b64u(JSON.stringify({ ...payload, exp: Date.now() + ttlHours * 3600 * 1000 }));
  return `${body}.${sign(body)}`;
}

function readToken(token) {
  if (!token || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  if (sign(body) !== sig) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (payload.exp && payload.exp < Date.now()) return null;
    return payload;
  } catch (_) { return null; }
}

function hashPassword(pwd, salt = crypto.randomBytes(8).toString('hex')) {
  const h = crypto.scryptSync(String(pwd), salt, 32).toString('hex');
  return `scrypt$${salt}$${h}`;
}

function verifyPassword(pwd, stored) {
  if (!stored || !stored.startsWith('scrypt$')) return false;
  const [, salt, h] = stored.split('$');
  const calc = crypto.scryptSync(String(pwd), salt, 32).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(h, 'hex'), Buffer.from(calc, 'hex'));
}

/* ---------------------------------------------------------------- 权限矩阵 */

const PERMS = {
  super_admin: ['*'],
  president: [
    'member:*', 'org:*', 'asm:*', 'qb:read', 'qb:review', 'trn:*', 'camp:*', 'team:*',
    'ct:*', 'xc:*', 'mb:*', 'ms:*', 'rec:*', 'pf:read', 'ntf:*', 'rpt:*', 'audit:read', 'apply:*',
    'change:create', 'change:approve', 'appeal:read', 'appeal:handle',
  ],
  vice_president: [
    'member:read', 'member:update', 'org:read', 'asm:read', 'asm:calculate', 'qb:read',
    'trn:read', 'trn:assign', 'camp:read', 'camp:signup', 'camp:roster', 'camp:fee', 'team:read',
    'team:update', 'team:approve', 'team:rank', 'ct:read', 'ct:register', 'ct:approve',
    'ct:fee:read', 'ct:fee:review', 'ct:notice', 'ct:role', 'ct:checkin', 'ct:issue',
    'ct:form', 'ct:export', 'ct:trip',
    'xc:read', 'xc:write', 'xc:review', 'xc:qualify', 'xc:site', 'xc:prep', 'xc:track', 'xc:archive', 'xc:publish', 'xc:export',
    'mb:read', 'mb:write', 'mb:assess', 'mb:profile', 'mb:team', 'mb:notify', 'mb:export',
    'rec:read', 'rec:write', 'rec:recommend', 'rec:audit', 'rec:exam', 'rec:export',
    'ms:read', 'ms:manage', 'ms:result',
    'pf:read', 'ntf:send', 'rpt:read', 'apply:read', 'apply:review',
    'change:create', 'change:review', 'appeal:read',
  ],
  director: [
    'member:read', 'member:update', 'org:read', 'asm:read', 'qb:read', 'trn:read',
    'trn:assign', 'camp:read', 'camp:signup', 'camp:fee', 'camp:ops', 'team:read', 'ct:read', 'ct:register',
    'ct:fee:read', 'ct:fee:review', 'ct:notice', 'ct:checkin', 'ct:issue', 'ct:form', 'ct:trip',
    'xc:read', 'xc:write', 'xc:review', 'xc:prep', 'xc:track', 'xc:archive',
    'mb:read', 'mb:assess', 'mb:profile', 'mb:team', 'mb:notify',
    'rec:read', 'rec:recommend', 'rec:audit', 'rec:exam',
    'ms:read', 'ms:manage',
    'ntf:send', 'rpt:read', 'apply:read', 'apply:review',
    'change:create', 'change:review', 'appeal:read',
  ],
  coach: [
    'member:read', 'org:read', 'asm:*', 'qb:*', 'trn:*', 'camp:*', 'team:*', 'ct:*', 'xc:*', 'mb:*', 'ms:*',
    'rec:*', 'pf:*', 'ntf:send', 'rpt:*', 'apply:read', 'apply:review', 'apply:score',
    'apply:publicity', 'apply:admit', 'change:create', 'change:review', 'change:approve', 'appeal:read', 'appeal:handle',
  ],
  captain: [
    'member:read', 'qb:read', 'trn:read', 'trn:assign', 'camp:read', 'camp:signup',
    'team:read', 'team:update', 'team:apply', 'team:approve', 'ct:read', 'ct:register', 'xc:read', 'xc:prep', 'mb:read', 'mb:team', 'ms:read', 'pf:read', 'rec:read', 'rec:do', 'rpt:read', 'change:create',
  ],
  member: [
    'member:read', 'qb:read', 'qb:solution', 'trn:read', 'trn:do', 'camp:read', 'camp:signup',
    'team:read', 'team:apply', 'ct:read', 'ct:register', 'xc:read', 'mb:read', 'ms:read', 'pf:read', 'pf:survey', 'rec:read', 'rec:do', 'ntf:read', 'rpt:read',
    'appeal:create', 'change:create',
  ],
  observer: ['member:read', 'qb:read', 'trn:read', 'ms:read', 'pf:read', 'rec:read', 'ntf:read', 'appeal:create', 'change:create', 'team:read', 'xc:read', 'mb:read'],
};

function roleCan(role, perm) {
  const list = PERMS[role] || [];
  return list.some((p) => p === '*' || p === perm || (p.endsWith(':*') && perm.startsWith(p.slice(0, -1))));
}

/** 数据范围：部长看本部门、教练看全部训练数据、普通会员只看自己 */
function dataScope(role) {
  if (role === 'super_admin' || role === 'president' || role === 'coach') return 'all';
  if (role === 'vice_president' || role === 'director') return 'dept';
  if (role === 'captain') return 'dept';
  return 'self';
}

/* ---------------------------------------------------------------- 中间件 */

function authMiddleware(req, res, next) {
  const raw = req.headers.authorization || '';
  const token = raw.startsWith('Bearer ') ? raw.slice(7) : (req.query.token || '');
  const payload = readToken(token);
  if (!payload) return next(new ApiError('未登录或登录已过期', 401, 401));
  const user = get('SELECT * FROM sys_user WHERE id=? AND is_deleted=0', [payload.uid]);
  if (!user || user.status !== 'active') return next(new ApiError('账号不存在或已停用', 401, 401));
  const member = user.member_id ? get('SELECT * FROM mem_member WHERE id=?', [user.member_id]) : null;
  req.user = {
    id: user.id,
    username: user.username,
    name: user.real_name || user.username,
    role: user.role_code,
    scope: dataScope(user.role_code),
    deptId: member ? member.dept_id : null,
    memberId: member ? member.id : null,
    perms: PERMS[user.role_code] || [],
  };
  return next();
}

const requirePerm = (perm) => (req, res, next) => {
  if (!req.user) return next(new ApiError('未登录', 401, 401));
  if (!roleCan(req.user.role, perm)) return next(new ApiError(`无此操作权限：${perm}`, 403, 403));
  return next();
};

/** 把「部长/副会长」的部门范围注入查询条件 */
function scopeFilter(req, { deptColumn, memberColumn }) {
  if (!req.user) return [];
  if (req.user.scope === 'all') return [];
  if (req.user.scope === 'dept' && req.user.deptId) return [`${deptColumn} = ?`, req.user.deptId];
  if (req.user.scope === 'dept') return [];
  return [`${memberColumn} = ?`, req.user.memberId || -1];
}

module.exports = {
  issueToken, readToken, hashPassword, verifyPassword,
  authMiddleware, requirePerm, roleCan, dataScope, scopeFilter, PERMS,
  createUser: (data) => insert('sys_user', data, null),
};
