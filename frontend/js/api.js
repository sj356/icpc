/** 与后端唯一的数据边界：登录态、请求封装、字典缓存、权限判定 */
const BASE = '/api';
const TOKEN_KEY = 'icpc_token';

export const store = {
  get token() { return localStorage.getItem(TOKEN_KEY) || ''; },
  set token(v) { v ? localStorage.setItem(TOKEN_KEY, v) : localStorage.removeItem(TOKEN_KEY); },
  me: null,
  dicts: null,
};

/** 统一请求：自动带 Bearer、拆 {code,msg,data}、错误抛异常 */
export async function req(method, path, body, opt = {}) {
  const headers = { ...(opt.headers || {}) };
  if (store.token) headers.Authorization = 'Bearer ' + store.token;
  if (body !== undefined && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  const res = await fetch(BASE + path, { method, headers, body });
  if (res.status === 401) {
    const hadToken = !!store.token;          // 带 token 却被拒 = 会话过期；没带 token 被拒 = 账密错
    store.token = '';
    const j = await res.json().catch(() => null);
    const msg = (j && j.msg) || (hadToken ? '登录状态已失效，请重新登录' : '账号或密码错误');
    throw Object.assign(new Error(msg), { code: 401, expired: hadToken });
  }
  const json = await res.json().catch(() => ({ code: res.status, msg: '响应不是合法 JSON' }));
  if (json.code !== 0) throw Object.assign(new Error(json.msg || '请求失败'), { code: json.code, data: json.data });
  return opt.raw ? json : json.data;
}

export const get = (p, query, opt) => req('GET', p + qs(query), undefined, opt);
export const post = (p, body, opt) => req('POST', p, body || {}, opt);
export const patch = (p, body, opt) => req('PATCH', p, body || {}, opt);
export const del = (p, opt) => req('DELETE', p, undefined, opt);

/** 拼 query，忽略空值 */
export function qs(obj) {
  if (!obj) return '';
  const u = new URLSearchParams();
  Object.entries(obj).forEach(([k, v]) => {
    if (v === undefined || v === null || v === '') return;
    u.set(k, Array.isArray(v) ? v.join(',') : v);
  });
  const s = u.toString();
  return s ? '?' + s : '';
}

export async function login(username, password) {
  const d = await req('POST', '/auth/login', { username, password });
  store.token = d.token;
  store.me = null;
  return d;
}

export async function loadMe() {
  store.me = await get('/auth/me');
  return store.me;
}

/** 字典缓存（下拉框、标签翻译同源，保证与后端枚举一致） */
export async function dicts(force) {
  if (!store.dicts || force) store.dicts = await get('/dicts');
  return store.dicts;
}

/** 字典 → [{code,label}] */
export async function dictOptions(key) {
  const d = await dicts();
  return (d[key] || []).map((x) => ({ value: x.code, label: x.label }));
}

/** 单个 code → 中文 */
export function dictLabel(key, code) {
  const list = (store.dicts || {})[key] || [];
  const hit = list.find((x) => x.code === code);
  return hit ? hit.label : (code === null || code === undefined ? '-' : String(code));
}

/* ---------------------------------------------------------------- 权限 */

export function can(perm) {
  const me = store.me;
  if (!me) return false;
  return (me.perms || []).some((p) => p === '*' || p === perm || (p.endsWith(':*') && perm.startsWith(p.slice(0, -1))));
}

export const isAllScope = () => store.me && store.me.scope === 'all';

/* ---------------------------------------------------------------- 文件 */

export async function uploadFiles(files, refType, refId) {
  const fd = new FormData();
  [...files].forEach((f) => fd.append('files', f));
  fd.append('ref_type', refType || 'common');
  if (refId) fd.append('ref_id', refId);
  return req('POST', '/attachments', fd);
}

/** 导出类接口直接开新窗口下载（后端返回 text/csv） */
export function download(path, query) {
  const a = document.createElement('a');
  a.href = BASE + path + qs({ ...query, token: store.token });
  a.target = '_blank';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
