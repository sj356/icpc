/**
 * 前端视图验收：不起浏览器，用最小 DOM 垫片加载 frontend/js 的真实模块，
 * 逐角色（coach / member）渲染 #/summergov 并点开每个 Tab，断言：
 *   ① 没有 Tab 落到「加载失败」（接口路径/字段名错了会在这里暴露）
 *   ② 渲染期抛出的异常（含 appendChild(null)、读 undefined 属性）为 0
 *   ③ 权限显隐：无权角色看不到写操作按钮，有权角色能看到
 * 用法：node test/uismoke.js [coach|member|all]
 */
const path = require('node:path');

const ROLE = process.argv[2] || 'coach';
/* all：每个身份单开一个子进程。视图模块里的 state / campCache 是模块级单例，
   同一进程里连跑两个身份会串数据，结论不可信 */
if (ROLE === 'all') {
  const { spawnSync } = require('child_process');
  const list = ['coach', 'vice_president', 'director', 'member', 'observer'];
  let bad = 0;
  for (const r of list) {
    console.log(`\n########## 身份 ${r} ##########`);
    if (spawnSync(process.execPath, [__filename, r], { stdio: 'inherit' }).status !== 0) bad++;
  }
  console.log(`\n多角色汇总：${bad === 0 ? list.length + ' 个身份全部通过' : bad + ' 个身份未通过'}`);
  process.exit(bad ? 1 : 0);
}
const ROLES = [ROLE];
const PORT = 5299;
process.env.ICPC_DB = path.join(__dirname, '..', 'data', 'smoke.db');

/* ------------------------------------------------------------ DOM 垫片 */

class Node {}
class Text extends Node {
  constructor(v) { super(); this.nodeValue = String(v === null || v === undefined ? '' : v); }
  get textContent() { return this.nodeValue; }
  set textContent(v) { this.nodeValue = String(v); }
}
class ClassList {
  constructor() { this._s = new Set(); }
  add(...c) { c.forEach((x) => this._s.add(x)); }
  remove(...c) { c.forEach((x) => this._s.delete(x)); }
  contains(c) { return this._s.has(c); }
  toggle(c, force) { if (force === undefined) { this._s.has(c) ? this._s.delete(c) : this._s.add(c); } else { force ? this._s.add(c) : this._s.delete(c); } }
  get length() { return this._s.size; }
  get value() { return [...this._s].join(' '); }
  set value(v) { this._s = new Set(String(v || '').split(/\s+/).filter(Boolean)); }
}
const ALL = new Set();
class El extends Node {
  constructor(tag) { super(); this.tagName = String(tag).toUpperCase(); this.childNodes = []; this.attrs = {}; this.dataset = {}; this._on = {}; this.classList = new ClassList(); this.style = {}; this._text = ''; this._html = ''; ALL.add(this); }
  get className() { return this.classList.value; }
  set className(v) { this.classList.value = v; }
  setAttribute(k, v) { this.attrs[k] = v === true ? '' : String(v); if (k === 'id') this.id = String(v); if (k === 'class') this.classList.value = v; }
  getAttribute(k) { return this.attrs[k] === undefined ? null : this.attrs[k]; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(t, f) { (this._on[t] = this._on[t] || []).push(f); }
  removeEventListener(t, f) { this._on[t] = (this._on[t] || []).filter((x) => x !== f); }
  appendChild(n) { if (!(n instanceof Node)) throw new TypeError(`appendChild 收到非法节点：${String(n)}`); n.parentNode = this; this.childNodes.push(n); return n; }
  removeChild(n) { const i = this.childNodes.indexOf(n); if (i >= 0) this.childNodes.splice(i, 1); return n; }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  get firstChild() { return this.childNodes[0] || null; }
  get children() { return this.childNodes.filter((c) => c instanceof El); }
  set textContent(v) { this.childNodes = []; this._text = String(v === null || v === undefined ? '' : v); }
  get textContent() { return this.childNodes.length ? this.childNodes.map((c) => (c instanceof El ? c.textContent : String(c.nodeValue ?? ''))).join('') : this._text; }
  set innerHTML(v) { this.childNodes = []; this._html = String(v); }
  get innerHTML() { return this._html; }
  fire(type, ev = {}) { (this._on[type] || []).forEach((f) => f(Object.assign({ target: this, currentTarget: this, stopPropagation() {}, preventDefault() {} }, ev))); }
  query(sel) { return queryAll(this, sel); }
  querySelectorAll(sel) { return queryAll(this, sel); }
  querySelector(sel) { return queryAll(this, sel)[0] || null; }
}
function queryAll(rootEl, sel) {
  const out = [];
  const parts = String(sel).trim().split(/\s+/);
  const last = parts[parts.length - 1];
  const m = /^([a-zA-Z]+)?(?:#([\w-]+))?(?:\.([\w-]+))?/.exec(last) || [];
  const tag = m[1] ? m[1].toUpperCase() : null; const id = m[2]; const cls = m[3];
  (function walk(n) { (n.childNodes || []).forEach((c) => { if (c instanceof El) { if ((!tag || c.tagName === tag) && (!id || c.id === id) && (!cls || c.classList.contains(cls))) out.push(c); walk(c); } }); })(rootEl);
  return out;
}
function makeDoc() {
  const byId = {};
  const mk = (id, tag) => { const e = new El(tag || 'div'); e.id = id; byId[id] = e; return e; };
  const doc = {
    createElement: (t) => new El(t),
    createElementNS: (ns, t) => new El(t),
    createTextNode: (v) => new Text(v),
    getElementById: (id) => byId[id] || null,
    querySelectorAll: (sel) => queryAll(doc.documentElement, sel),
    querySelector: (sel) => queryAll(doc.documentElement, sel)[0] || null,
    documentElement: new El('html'),
    addEventListener() {},
  };
  doc.body = mk('body', 'body');
  doc.documentElement.appendChild(doc.body);
  ['login', 'app', 'view', 'nav', 'crumb', 'me-card', 'toast-root', 'modal-root', 'unread-dot', 'login-msg'].forEach((id) => mk(id).appendChild(doc.body.firstChild || new El('i')) && 0);
  const reg = (id, tag) => { const e = mk(id, tag); doc.body.appendChild(e); return e; };
  ['login', 'app', 'view', 'nav', 'crumb', 'me-card', 'toast-root', 'modal-root', 'unread-dot', 'login-msg'].forEach((id) => { delete byId[id]; reg(id); });
  byId.body = doc.body;
  reg('login-form', 'form'); reg('btn-logout', 'button'); reg('btn-api', 'button'); reg('btn-bell', 'button'); reg('global-search', 'input');
  doc.body.appendChild(new El('div'));
  return doc;
}
const storage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), clear: () => m.clear() }; };

/* ------------------------------------------------------------- 断言器 */

let pass = 0; let fail = 0; const problems = [];
const check = (name, cond, extra) => { if (cond) { pass++; console.log(`  ✔ ${name}`); } else { fail++; problems.push(name); console.log(`  ✘ ${name}${extra ? ' :: ' + String(extra).slice(0, 180) : ''}`); } };

const allText = (n) => (n instanceof El ? n.textContent + n.childNodes.map(allText).join('') : '');
const buttonsOf = (n, out = []) => { if (n instanceof El) { if (n.tagName === 'BUTTON') out.push(n); n.childNodes.forEach((c) => buttonsOf(c, out)); } return out; };

/* ------------------------------------ 源码级守护（v1.12：防止「点了没反应」回归） */

function runStatic() {
  const fs = require('node:fs');
  const VDIR = path.join(__dirname, '..', '..', 'frontend', 'js', 'views');
  const uip = path.join(__dirname, '..', '..', 'frontend', 'js', 'ui.js');
  const ui = fs.readFileSync(uip, 'utf8');
  const files = fs.readdirSync(VDIR).filter((f) => f.endsWith('.js'));
  const src = {}; files.forEach((f) => { src[f] = fs.readFileSync(path.join(VDIR, f), 'utf8'); });

  check('ui.js 提供 softRefresh（就地重绘，不整页刷新）', /export function softRefresh/.test(ui));
  check('softRefresh 走 hashchange 且对无 Event 环境安全', /dispatchEvent\(new w\.Event\('hashchange'\)\)/.test(ui) && /typeof w\.Event/.test(ui) && /typeof w\.onhashchange/.test(ui));
  check('formModal 允许 fields 传函数/Promise', /typeof fields === 'function'/.test(ui));
  const reloadFiles = files.filter((f) => /location\.reload\s*\(/.test(src[f]));
  check('全部视图不再出现 location.reload()', reloadFiles.length === 0, reloadFiles.join(','));
  const softCallers = files.filter((f) => /softRefresh\s*\(/.test(src[f]));
  const notImported = softCallers.filter((f) => !new RegExp("import\\s*\\{[^}]*\\bsoftRefresh\\b", 's').test(src[f]));
  check('用到 softRefresh 的文件都已 import', notImported.length === 0, notImported.join(','));
  check('softRefresh 已被实际调用（≥40 处）', Object.values(src).reduce((a, s) => a + (s.match(/softRefresh\(\)/g) || []).length, 0) >= 40);
  const trg = src['trngov.js'];
  check('复盘表单可选关联知识点（知识树多选）', /name: 'knowledge_ids'[\s\S]{0,120}multiselect/.test(trg));
  check('复盘表单不再是死代码 kn 常量', !/\.flat \? \[\] : \[\]/.test(trg));
  check('个人规划目标知识点也改为知识树多选', (trg.match(/目标知识点（按知识树选）/g) || []).length === 2);
  check('知识点提交前转成数字数组', (trg.match(/knowledge_ids: \(v\.knowledge_ids \|\| \[\]\)\.map\(Number\)/g) || []).length === 3);
  check('知识树渲染带层级与折叠开关', /renderTree = \(nodes, depth = 1\)/.test(src['content.js']) && /class: 'tree' \+ \(depth > 1 \? ' sub' : ''\)/.test(src['content.js']) && /classList\.toggle\('off'\)/.test(src['content.js']));
  const cssTxt = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'css', 'app.css'), 'utf8');
  check('知识树缩进与引导线样式已补齐', /\.tree \.sub ul \{ padding-left: 20px/.test(cssTxt) && /\.tree \.sub \{/.test(cssTxt) && /\.tree \.off \{ display: none/.test(cssTxt));
  const int = src['intel.js'];
  check('画像页查看会员下拉框对全域角色恒开', /if \(api\.isAllScope\(\)\) \{/.test(int) && !/if \(!memberId && api\.isAllScope\(\)\)/.test(int));
  check('画像页不再用 clear(box) 连带清掉下拉框', /loading\.remove\(\)/.test(int) && !/clear\(box\);/.test(int));
  check('全 0 画像有空数据说明', /这个账号还没有答题记录/.test(int));
}

async function runRole(role) {
  console.log(`\n===== 身份 ${role} =====`);
  ALL.clear();
  const doc = makeDoc();
  const win = { location: { hash: '#/summergov' }, addEventListener() {}, onhashchange: null };
  globalThis.document = doc; globalThis.window = win; globalThis.Node = Node; globalThis.Element = El;
  globalThis.localStorage = storage(); globalThis.sessionStorage = storage();
  globalThis.HTMLFormElement = El;
  const errs = [];
  const onErr = (e) => errs.push((e && e.stack) || String(e));
  process.on('unhandledRejection', onErr);

  const base = `http://127.0.0.1:${PORT}`;
  /* 注意：这里必须和 summergov.js 内部 import 的是同一个模块实例，
     一旦加 ?r=xxx 变成两份 api.js，视图侧的 store.me 就是空的，can() 全 false，权限显隐结论失真 */
  const FJ = path.join(__dirname, '..', '..', 'frontend', 'js').replace(/\\/g, '/');
  const api = await import(`file:///${FJ}/api.js`);
  const orig = globalThis.fetch;
  globalThis.fetch = (u, o) => orig(String(u).startsWith('/') ? base + u : u, o);

  const d = await api.req('POST', '/auth/login', { username: ({ vice_president: 'vp' })[role] || role, password: '123456' });
  api.store.token = d.token;
  await api.loadMe();
  await api.dicts();
  check(`${role} 登录并拿到权限集`, api.store.me.perms.length > 0, api.store.me.perms.length);

  /* 挑一个「有系列、有场次」的营期写进 sessionStorage：
     否则视图一进来停在空态，依赖系列/场次的 Tab 根本不发请求，验收等于没测。
     只持 ms:read 的身份没有 camp:read，不能碰 /camps，跳过即可（正是要验它能不能只看联赛） */
  const hasCampRead = api.can('camp:read');
  let pick = null;
  const camps = hasCampRead ? ((await api.get('/camps', { size: 50 })).list) || [] : [];
  for (const c of camps) {
    for (const s of (((await api.get('/ms/series', { campId: c.id, size: 50 })).list) || [])) {
      const rs = ((await api.get(`/ms/series/${s.id}/rounds`, { size: 60 })).list) || [];
      if (rs.length) { pick = { camp: String(c.id), series: String(s.id), round: String((rs.find((r) => r.results > 0) || rs[0]).id) }; break; }
    }
    if (pick) break;
  }
  check(`${role} 侧存在带场次的系列`, !hasCampRead || !!pick, '没有可用系列');
  if (hasCampRead && !pick) return;
  if (pick) {
    sessionStorage.setItem('summergov.camp', pick.camp);
    sessionStorage.setItem('summergov.series', pick.series);
    sessionStorage.setItem('summergov.round', pick.round);
  }

  const views = await import(`file:///${FJ}/views/summergov.js`);
  check(`${role} 视图模块已导出 summergov`, typeof views.default.summergov === 'function');

  const root = await views.default.summergov({});
  await new Promise((r) => setTimeout(r, 400));
  /* 各角色应见的 Tab 数（依据 auth.js 权限矩阵算出，写死用于反证权限显隐） */
  const EXPECT = { admin: 18, coach: 18, president: 18, vice_president: 18, vp: 18, director: 18, member: 17, observer: 10 };
  const tabBtns = (root.querySelector('.tabs') || { children: [] }).children.filter((c) => c.tagName === 'BUTTON');
  check(`${role} 顶部栏与 Tab 渲染（应 ${EXPECT[role]} 个）`, tabBtns.length === EXPECT[role], `实际 ${tabBtns.length}：${tabBtns.map((x) => x.textContent).join('|')}`);

  const seen = [];
  const present = new Set();
  for (const b of tabBtns) {
    errs.length = 0;
    b.fire('click');
    await new Promise((r) => setTimeout(r, 500));
    const txt = allText(root);
    buttonsOf(root).forEach((x) => present.add(x.textContent));
    const bad = /加载失败：/.exec(txt);
    seen.push(b.textContent);
    if (process.env.UIVERBOSE) console.log(`  · ${b.textContent} 按钮[${buttonsOf(root).length}]：` + buttonsOf(root).slice(0, 12).map((x) => x.textContent).join(' | ') + '\n    文本：' + txt.replace(/\s+/g, ' ').slice(0, 150));
    check(`Tab「${b.textContent}」渲染无接口/字段错误`, !bad && !errs.length, bad ? bad[0] + txt.slice(txt.indexOf(bad[0]), txt.indexOf(bad[0]) + 120) : errs[0]);
  }

  /* 权限显隐：按钮级。按 auth.js 权限矩阵 + 各 Tab 里的 can* 变量逐角色列出「必须有 / 必须无」
     （按钮文案带「+ / ✕」前缀，故按包含匹配） */
  const has = (kw) => [...present].some((t) => t.includes(kw));
  const WANT = {
    coach: ['新建系列', '导入 CSV', '生成补题清单', '按名单生成报名', '报名截止催办', '发起公示', '批量登记', '新增排班', '生成每日一报', '登记外出', '提交申请', '写复盘'],
    president: ['新建系列', '导入 CSV', '报名截止催办', '发起公示', '批量登记', '新增排班', '生成每日一报'],
    admin: ['新建系列', '导入 CSV', '发起公示', '批量登记'],
    vice_president: ['新建系列', '导入 CSV', '发起公示', '批量登记', '按名单生成报名', '报名截止催办', '提交申请'],
    vp: ['新建系列', '导入 CSV', '发起公示', '批量登记', '按名单生成报名', '报名截止催办', '提交申请'],
    director: ['新建系列', '批量登记', '按名单生成报名', '报名截止催办', '提交申请'],
    member: ['写复盘', '提交申请', '登记外出'],
    observer: ['写复盘'],
  };
  const FORBID = {
    vice_president: ['新增排班', '生成每日一报'],
    vp: ['新增排班', '生成每日一报'],
    director: ['导入 CSV', '发起公示', '生成每日一报', '新增排班'],
    member: ['新建系列', '导入 CSV', '发起公示', '批量登记', '新增排班', '生成每日一报', '登记限制', '报名截止催办', '按名单生成报名'],
    observer: ['新建系列', '导入 CSV', '发起公示', '批量登记', '新增排班', '生成每日一报', '提交申请', '按名单生成报名', '报名截止催办'],
  };
  /* 口径对齐后端接口 requirePerm：登记外出＝camp:signup（会员自助，后端即此口径）；
     新增排班＝camp:update（director 无此权限）；写复盘＝ms:read（后端允许可读角色写本人复盘） */
  const want = (WANT[role] || []).filter((x) => !has(x));
  check(`${role} 应有入口可见（${(WANT[role] || []).length} 项）`, want.length === 0, 'missing: ' + want.join(','));
  const leak = (FORBID[role] || []).filter((x) => has(x));
  check(`${role} 越权入口隐藏（${(FORBID[role] || []).length} 项）`, leak.length === 0, 'leak: ' + leak.join(','));
  check(`${role} 费用台账 Tab 显隐正确`, seen.some((s) => s.includes('费用台账')) === api.can('camp:fee'), seen.join('|'));

  /* ---------------------------------------------------------------- 主题 8：组队治理台 #/teamgov */
  const tviews = await import(`file:///${FJ}/views/teamgov.js`);
  check(`${role} 视图模块已导出 teamgov`, typeof tviews.default.teamgov === 'function');
  const troot = await tviews.default.teamgov({});
  await new Promise((r) => setTimeout(r, 600));
  const tTabs = (troot.querySelector('.tabs') || { children: [] }).children.filter((c) => c.tagName === 'BUTTON');
  check(`${role} 组队治理台 7 个 Tab`, tTabs.length === 7, tTabs.map((x) => x.textContent).join('|'));
  const tPresent = new Set();
  for (const b of tTabs) {
    errs.length = 0;
    b.fire('click');
    await new Promise((r) => setTimeout(r, 600));
    const txt = allText(troot);
    buttonsOf(troot).forEach((x) => tPresent.add(x.textContent));
    const bad = /加载失败：/.exec(txt);
    if (process.env.UIVERBOSE) console.log(`  · [teamgov] ${b.textContent} 按钮[${buttonsOf(troot).length}]：` + buttonsOf(troot).slice(0, 10).map((x) => x.textContent).join(' | '));
    check(`${role} 组队治理 Tab「${b.textContent}」渲染无接口/字段错误`, !bad && !errs.length, bad ? bad[0] + txt.slice(txt.indexOf(bad[0]), txt.indexOf(bad[0]) + 120) : errs[0]);
  }
  const tHas = (kw) => [...tPresent].some((t) => t.includes(kw));
  check(`${role} 组队治理写入口随权限显隐（team:update）`, tHas('生成评估') === api.can('team:update'), `生成评估=${tHas('生成评估')} can=${api.can('team:update')}`);
  check(`${role} 组队申请入口随权限显隐（team:apply）`, tHas('发起组队') === api.can('team:apply'), `发起组队=${tHas('发起组队')} can=${api.can('team:apply')}`);
  check(`${role} 排名/资格入口随权限显隐（team:rank）`, tHas('计算排名') === api.can('team:rank'), `计算排名=${tHas('计算排名')} can=${api.can('team:rank')}`);

  /* ---------------------------------------------------------------- 主题 9：XCPC 赛事管理 #/xcpcgov */
  const xviews = await import(`file:///${FJ}/views/xcpcgov.js`);
  check(`${role} 视图模块已导出 xcpcgov`, typeof xviews.default.xcpcgov === 'function');
  const xroot = await xviews.default.xcpcgov({});
  await new Promise((r) => setTimeout(r, 700));
  const xTabs = (xroot.querySelector('.tabs') || { children: [] }).children.filter((c) => c.tagName === 'BUTTON');
  check(`${role} XCPC 赛事管理 8 个 Tab`, xTabs.length === 8, xTabs.map((x) => x.textContent).join('|'));
  const xPresent = new Set();
  for (const b of xTabs) {
    errs.length = 0;
    b.fire('click');
    await new Promise((r) => setTimeout(r, 700));
    const txt = allText(xroot);
    buttonsOf(xroot).forEach((x) => xPresent.add(x.textContent));
    const bad = /加载失败：/.exec(txt);
    if (process.env.UIVERBOSE) console.log(`  · [xcpcgov] ${b.textContent} 按钮[${buttonsOf(xroot).length}]：` + buttonsOf(xroot).slice(0, 10).map((x) => x.textContent).join(' | '));
    check(`${role} XCPC Tab「${b.textContent}」渲染无接口/字段错误`, !bad && !errs.length, bad ? bad[0] + txt.slice(txt.indexOf(bad[0]), txt.indexOf(bad[0]) + 120) : errs[0]);
  }
  const xHas = (kw) => [...xPresent].some((t) => t.includes(kw));
  check(`${role} XCPC 预选赛写入口随权限显隐（xc:write）`, xHas('新建预选赛') === api.can('xc:write'), `新建预选赛=${xHas('新建预选赛')} can=${api.can('xc:write')}`);
  check(`${role} XCPC 赛站分配入口随权限显隐（xc:site）`, xHas('一键分配') === api.can('xc:site'), `一键分配=${xHas('一键分配')} can=${api.can('xc:site')}`);
  check(`${role} XCPC 档案入口随权限显隐（xc:archive）`, xHas('归档记录') === api.can('xc:archive'), `归档记录=${xHas('归档记录')} can=${api.can('xc:archive')}`);
  check(`${role} XCPC 信息发布入口随权限显隐（xc:publish）`, xHas('发布信息') === api.can('xc:publish'), `发布信息=${xHas('发布信息')} can=${api.can('xc:publish')}`);


  /* ---------------------------------------------------------------- 主题 10：性格与协作偏好 #/mbtigov */
  const mviews = await import(`file:///${FJ}/views/mbtigov.js`);
  check(`${role} 视图模块已导出 mbtigov`, typeof mviews.default.mbtigov === 'function');
  const mroot = await mviews.default.mbtigov({});
  await new Promise((r) => setTimeout(r, 700));
  const mTabs = (mroot.querySelector('.tabs') || { children: [] }).children.filter((c) => c.tagName === 'BUTTON');
  check(`${role} 性格与协作偏好 7 个 Tab`, mTabs.length === 7, mTabs.map((x) => x.textContent).join('|'));
  const mPresent = new Set();
  for (const b of mTabs) {
    errs.length = 0;
    b.fire('click');
    await new Promise((r) => setTimeout(r, 700));
    const txt = allText(mroot);
    buttonsOf(mroot).forEach((x) => mPresent.add(x.textContent));
    const bad = /加载失败：/.exec(txt);
    if (process.env.UIVERBOSE) console.log(`  · [mbtigov] ${b.textContent} 按钮[${buttonsOf(mroot).length}]：` + buttonsOf(mroot).slice(0, 10).map((x) => x.textContent).join(' | '));
    check(`${role} 性格 Tab「${b.textContent}」渲染无接口/字段错误`, !bad && !errs.length, bad ? bad[0] + txt.slice(txt.indexOf(bad[0]), txt.indexOf(bad[0]) + 120) : errs[0]);
  }
  const mHas = (kw) => [...mPresent].some((t) => t.includes(kw));
  check(`${role} 量表维护入口随权限显隐（mb:write）`, mHas('新建量表') === api.can('mb:write'), `新建量表=${mHas('新建量表')} can=${api.can('mb:write')}`);
  check(`${role} 结果导出入口随权限显隐（mb:export）`, mHas('导出 CSV') === api.can('mb:export'), `导出 CSV=${mHas('导出 CSV')} can=${api.can('mb:export')}`);
  check(`${role} 测评通知入口随权限显隐（mb:notify）`, mHas('新建通知') === api.can('mb:notify'), `新建通知=${mHas('新建通知')} can=${api.can('mb:notify')}`);
  check(`${role} 规则调整入口随权限显隐（mb:admin）`, mHas('调整规则') === api.can('mb:admin'), `调整规则=${mHas('调整规则')} can=${api.can('mb:admin')}`);


  /* ---------------------------------------------------------------- 主题 11：个性化训练推荐 #/recgov */
  const rviews = await import(`file:///${FJ}/views/recgov.js`);
  check(`${role} 视图模块已导出 recgov`, typeof rviews.default.recgov === 'function');
  const rroot = await rviews.default.recgov({});
  await new Promise((r) => setTimeout(r, 700));
  const rTabs = (rroot.querySelector('.tabs') || { children: [] }).children.filter((c) => c.tagName === 'BUTTON');
  check(`${role} 个性化训练推荐 7 个 Tab`, rTabs.length === 7, rTabs.map((x) => x.textContent).join('|'));
  const rPresent = new Set();
  for (const b of rTabs) {
    errs.length = 0;
    b.fire('click');
    await new Promise((r) => setTimeout(r, 700));
    const txt = allText(rroot);
    buttonsOf(rroot).forEach((x) => rPresent.add(x.textContent));
    const bad = /加载失败：/.exec(txt);
    if (process.env.UIVERBOSE) console.log(`  · [recgov] ${b.textContent} 按钮[${buttonsOf(rroot).length}]：` + buttonsOf(rroot).slice(0, 10).map((x) => x.textContent).join(' | '));
    check(`${role} 推荐 Tab「${b.textContent}」渲染无接口/字段错误`, !bad && !errs.length, bad ? bad[0] + txt.slice(txt.indexOf(bad[0]), txt.indexOf(bad[0]) + 120) : errs[0]);
  }
  const rHas = (kw) => [...rPresent].some((t) => t.includes(kw));
  check(`${role} 生成题单入口随权限显隐（rec:recommend）`, rHas('生成题单') === api.can('rec:recommend'), `生成题单=${rHas('生成题单')} can=${api.can('rec:recommend')}`);
  check(`${role} 重算画像入口随权限显隐（rec:recommend）`, rHas('重算全部画像') === api.can('rec:recommend'), `重算=${rHas('重算全部画像')}`);
  check(`${role} 新建路径入口随权限显隐（rec:recommend）`, rHas('新建路径') === api.can('rec:recommend'), `新建路径=${rHas('新建路径')}`);
  check(`${role} 新建测评入口随权限显隐（rec:exam）`, rHas('新建测评') === api.can('rec:exam'), `新建测评=${rHas('新建测评')}`);
  check(`${role} 导出入口随权限显隐（rec:export）`, rHas('导出薄弱点') === api.can('rec:export'), `导出=${rHas('导出薄弱点')}`);
  check(`${role} 登记错题入口随权限显隐（rec:do）`, rHas('登记错题') === api.can('rec:do'), `登记错题=${rHas('登记错题')}`);

  /* v1.11：训练计划页——自动生成草稿 / 确认下发 / 新建按钮显隐 */
  const cviews = await import(`file:///${FJ}/views/content.js`);
  const croot = await cviews.default.training({});
  await new Promise((r) => setTimeout(r, 600));
  const cBtns = buttonsOf(croot).map((x) => x.textContent);
  const cHas = (kw) => cBtns.some((t) => String(t).includes(kw));
  check(`${role} 自动生成计划入口随权限显隐（trn:create）`, cHas('按薄弱点自动生成草稿') === api.can('trn:create'), `自动=${cHas('按薄弱点自动生成草稿')} can=${api.can('trn:create')}`);
  check(`${role} 新建计划按钮随权限显隐（trn:create）`, cHas('+ 新建') === api.can('trn:create'), `新建=${cHas('+ 新建')} can=${api.can('trn:create')}`);
  check(`${role} 计划列表已渲染来源列`, /手动创建|自动生成/.test(croot.textContent), croot.textContent.slice(0, 60));

  check(`${role} 全程无未捕获异常`, errs.length === 0, errs[0]);
  process.off('unhandledRejection', onErr);
  globalThis.fetch = orig;
}

(async () => {
  const { app, bootstrap } = require('../src/app');
  bootstrap();
  const server = app.listen(PORT);
  await new Promise((r) => setTimeout(r, 300));
  try { if (ROLE === 'coach') runStatic(); for (const r of ROLES) await runRole(r); } catch (e) { console.log('运行期异常：' + ((e && e.stack) || e)); fail++; problems.push('视图渲染抛异常'); } finally { server.close(); }
  console.log('\n══════════════════════════════════════════════════════════');
  console.log(`  前端视图验收：通过 ${pass} 项，失败 ${fail} 项`);
  problems.forEach((p) => console.log('   - ' + p));
  console.log('══════════════════════════════════════════════════════════');
  process.exit(fail ? 1 : 0);
})();
