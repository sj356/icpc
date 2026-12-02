/** 应用装配：中间件、路由挂载、审计、静态前端托管、统一异常处理 */
const path = require('path');
const fs = require('fs');
const express = require('express');
const cors = require('cors');
const db = require('./core/db');
const auth = require('./core/auth');
const audit = require('./core/audit');
const dict = require('./core/dict');
const { ApiError } = require('./core/http');

const app = express();
app.use(cors({ origin: true, exposedHeaders: ['Content-Disposition'] }));
app.use(express.json({ limit: '8mb' }));
app.use(express.urlencoded({ extended: true, limit: '8mb' }));

/** 软认证：有 token 就解析出 req.user，供审计中间件记录操作人 */
function softAuth(req, res, next) {
  const raw = req.headers.authorization || '';
  const token = raw.startsWith('Bearer ') ? raw.slice(7) : (req.query.token || '');
  const payload = auth.readToken(token);
  if (payload) {
    const user = db.get('SELECT * FROM sys_user WHERE id=? AND is_deleted=0', [payload.uid]);
    if (user && user.status === 'active') {
      const member = user.member_id ? db.get('SELECT dept_id FROM mem_member WHERE id=?', [user.member_id]) : null;
      req.user = {
        id: user.id, username: user.username, name: user.real_name || user.username, role: user.role_code,
        scope: auth.dataScope(user.role_code), deptId: member ? member.dept_id : null,
        memberId: user.member_id, perms: auth.PERMS[user.role_code] || [],
      };
    }
  }
  return next();
}

app.use('/api', softAuth, audit.auditMiddleware);

app.get('/api/health', (req, res) => res.json({
  code: 0, msg: 'ok',
  data: {
    service: 'icpc-system-backend', node: process.version, time: new Date().toISOString(),
    tables: Number(db.value("SELECT COUNT(*) AS c FROM sqlite_master WHERE type='table'") || 0),
    db: db.DB_FILE,
  },
}));

app.get('/api/meta/dicts', (req, res) => res.json({ code: 0, msg: 'ok', data: dict.DICTS }));

/**
 * 由 Express 挂载正则还原真实前缀。
 * 注意顺序：source 里的斜杠是转义形态（\/），必须先把 \/ 还原成 /，
 * 再截断 Express 自动补的可选段/前瞻（?(/|$)、(?!api/)），否则还原后剩下 "/api/?(?=/|$)" 这种脏前缀，
 * 拼出来的路由路径就没法用 ^/api/ms/ 这类前缀判断了。
 */
function mountPrefix(layer) {
  if (!layer.regexp || !layer.regexp.source) return '';
  let s = layer.regexp.source.replace(/^\^/, '').replace(/\$$/, '').replace(/\\\//g, '/');
  const stop = s.search(/\?\(|\(\?=|\(\?!/);
  if (stop >= 0) s = s.slice(0, stop);
  if (s === '/' || s === '') return '';
  return s.replace(/\/+$/, '');   // 前缀末尾不带斜杠，否则和路由自身的 / 拼成 //
}

app.get('/api/meta/routes', (req, res) => {
  const rows = [];
  const walk = (stack, prefix) => (stack || []).forEach((l) => {
    if (l.route) {
      Object.keys(l.route.methods).forEach((m) => rows.push({ method: m.toUpperCase(), path: prefix + l.route.path }));
    } else if (l.handle && l.handle.stack) {
      walk(l.handle.stack, prefix + mountPrefix(l));
    }
  });
  walk(app._router ? app._router.stack : [], '');
  const uniq = Object.values(rows.reduce((acc, r) => { acc[`${r.method} ${r.path}`] = r; return acc; }, {}));
  return res.json({ code: 0, msg: 'ok', data: uniq.sort((a, b) => a.path.localeCompare(b.path)) });
});

const modules = ['identity', 'member', 'organization', 'assessment', 'question', 'wrongbook', 'mockpaper', 'feedback', 'training', 'stage', 'alert', 'review', 'resource', 'camp', 'campgov', 'campsup', 'camplan', 'team', 'teamgov', 'xcpcgov', 'mbtigov', 'recgov', 'contest', 'contestgov', 'contestnxc', 'msleague', 'campops', 'profile', 'notification', 'report'];
modules.forEach((name) => app.use('/api', require(`./modules/${name}`)));

/* ------------------------------------------------------- 托管前端静态文件 */
const FRONTEND = path.join(__dirname, '..', '..', 'frontend');
if (fs.existsSync(FRONTEND)) {
  app.use(express.static(FRONTEND, {
    // 前端是零构建的原生 ES Module，改完刷新要能立刻看到，禁止缓存 js/css/html
    setHeaders: (res, file) => { if (/\.(js|css|html)$/i.test(file)) res.setHeader('Cache-Control', 'no-store'); },
  }));
  app.get(/^\/(?!api\/).*/, (req, res, next) => {
    const index = path.join(FRONTEND, 'index.html');
    if (fs.existsSync(index)) return res.sendFile(index);
    return next();
  });
}

/* ------------------------------------------------------------ 404 / 异常 */
app.use('/api/*', (req, res, next) => next(new ApiError(`接口不存在：${req.method} ${req.originalUrl}`, 40404, 404)));

app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  const isApiError = err && typeof err.code === 'number' && err.code !== 500;
  const code = isApiError ? err.code : 500;
  const status = err && err.httpStatus ? err.httpStatus : (isApiError ? 400 : 500);
  if (!isApiError) console.error('[500]', req.method, req.originalUrl, err && err.stack);
  // 业务异常可携带 detail（如赛程冲突清单、导入失败行），一并回传供前端展开
  const data = err && err.detail !== undefined ? { detail: err.detail } : null;
  return res.status(status).json({ code, msg: (err && err.message) ? err.message : '服务器内部错误', data });
});

function bootstrap() {
  const applied = db.migrate();
  if (applied.length) console.log('[migrate] 已应用：', applied.join(', '));
  return app;
}

module.exports = { app, bootstrap, modules };
