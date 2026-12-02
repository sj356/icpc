/** 应用外壳：登录态、按权限渲染菜单、hash 路由 */
import * as api from './api.js';
import { h, clear } from './ui.js';
import core from './views/core.js';
import people from './views/people.js';
import content from './views/content.js';
import events from './views/events.js';
import intel from './views/intel.js';
import library from './views/library.js';
import trngov from './views/trngov.js';
import campgov from './views/campgov.js';
import contestgov from './views/contestgov.js';
import nxcgov from './views/nxcgov.js';
import summergov from './views/summergov.js';
import teamgov from './views/teamgov.js';
import xcpcgov from './views/xcpcgov.js';
import mbtigov from './views/mbtigov.js';
import recgov from './views/recgov.js';

const VIEWS = { ...core, ...people, ...content, ...events, ...intel, ...library, ...trngov, ...campgov, ...contestgov, ...nxcgov, ...summergov, ...teamgov, ...xcpcgov, ...mbtigov, ...recgov };

const MENU = [
  { group: '总览', items: [{ key: 'dashboard', label: '工作台' }] },
  { group: '组织与人员', items: [
    { key: 'members', label: '会员档案', any: ['member:read'] },
    { key: 'applies', label: '招新流程', any: ['apply:read'] },
    { key: 'changes', label: '异动与申诉', any: ['change:create', 'appeal:read', 'member:read'] },
    { key: 'org', label: '组织架构', any: ['org:manage', 'org:appoint'] },
    { key: 'certs', label: '电子会员证', any: ['member:read'] },
  ] },
  { group: '知识与内容', items: [
    { key: 'knowledge', label: '知识点体系', any: ['qb:read'] },
    { key: 'problems', label: '题库与审核', any: ['qb:read'] },
    { key: 'wrongbook', label: '错题本', any: ['qb:read'] },
    { key: 'favorites', label: '收藏与题单', any: ['qb:read'] },
    { key: 'mockpapers', label: '模拟赛套题', any: ['qb:read'] },
    { key: 'calibrate', label: '难度校准', any: ['qb:read'] },
    { key: 'feedback', label: '题目纠错工单', any: ['qb:read'] },
  ] },
  { group: '训练与集训', items: [
    { key: 'training', label: '训练计划与任务', any: ['trn:read'] },
    { key: 'checkin', label: '打卡与成绩', any: ['trn:read'] },
    { key: 'mytasks', label: '我的训练', any: ['trn:read'] },
    { key: 'trngov', label: '训练治理台', any: ['trn:read'] },
    { key: 'mygrowth', label: '我的训练成长', any: ['trn:read'] },
    { key: 'campgov', label: '集训治理台', any: ['camp:read'] },
    { key: 'summergov', label: '暑假集训治理', any: ['ms:read', 'camp:read'] },
    { key: 'mycamp', label: '我的集训', any: ['camp:read', 'camp:signup'] },
    { key: 'camps', label: '寒暑假集训', any: ['camp:read'] },
  ] },
  { group: '赛事', items: [
    { key: 'teams', label: '组队管理', any: ['team:read'] },
    { key: 'teamgov', label: '组队治理台', any: ['team:read'] },
    { key: 'contests', label: '竞赛与报名', any: ['ct:read'] },
    { key: 'fees', label: '报销台账', any: ['ct:fee:read'] },
    { key: 'contestgov', label: '赛事治理台', any: ['ct:read'] },
    { key: 'xcpcgov', label: 'XCPC 赛事管理', any: ['xc:read'] },
    { key: 'nxcgov', label: '非 XCPC 报名治理', any: ['ct:read'] },
  ] },
  { group: '画像与考核', items: [
    { key: 'mbtigov', label: '性格与协作偏好', any: ['mb:read'] },
    { key: 'recgov', label: '个性化训练推荐', any: ['rec:read'] },
    { key: 'profile', label: '能力画像与推荐', any: ['pf:read', 'trn:read'] },
    { key: 'assessment', label: '考核与综测', any: ['asm:read'] },
    { key: 'reports', label: '报表导出', any: ['rpt:read'] },
  ] },
  { group: '系统', items: [
    { key: 'notifications', label: '消息中心' },
    { key: 'audit', label: '操作日志', any: ['audit:read'] },
    { key: 'users', label: '账号与角色', any: ['user:read'] },
    { key: 'api', label: '接口地图' },
  ] },
];

const el = { login: document.getElementById('login'), app: document.getElementById('app'), view: document.getElementById('view') };
let unreadTimer = null;   // 未读轮询的定时器句柄，登录时重建、退出时清掉

function showLogin(msg) {
  api.store.token = '';
  el.app.classList.add('hidden');
  el.login.classList.remove('hidden');
  const f = document.getElementById('login-form');
  const box = document.getElementById('login-msg');
  const btn = document.getElementById('login-btn');
  setLoginMsg(box, msg);

  // 每次回到登录页都把按钮恢复成可点状态（否则上一次失败会把它永久卡在「正在登录…」）
  btn.disabled = false;
  btn.textContent = '登 录';

  // 先断掉路由监听和未读轮询，再清地址栏——不然改 hash 会触发一次带空 token 的页面请求，弹一串 401
  window.onhashchange = null;
  clearInterval(unreadTimer);
  unreadTimer = null;
  if (location.hash) location.replace('#/');

  // 演示账号 chip：点一下就把账号密码填进输入框，免得手敲
  el.login.querySelectorAll('.acc-chip').forEach((chip) => {
    chip.onclick = () => {
      el.login.querySelectorAll('.acc-chip').forEach((c) => c.classList.remove('on'));
      chip.classList.add('on');
      f.username.value = chip.dataset.u;
      f.password.value = chip.dataset.p;
      setLoginMsg(box, '');
      btn.focus();
    };
  });

  f.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(f);
    setLoginMsg(box, '');
    btn.disabled = true;
    btn.textContent = '正在登录…';
    try {
      await api.login(fd.get('username'), fd.get('password'));
      await boot();
    } catch (err) {
      // 只有「带着旧 token 被踢回来」（会话过期，boot 里已经换成新的登录页）才需要提前退出，
      // 单纯密码错不能走这条——否则按钮就永久卡在「正在登录…」，什么提示都不给。
      if (err && err.code === 401 && err.expired) return;
      setLoginMsg(box, err.message);
      btn.disabled = false;
      btn.textContent = '登 录';
      f.password.select();
    }
  };
}

/* 登录提示框默认不占位，有内容才显示（错误态由 .on 控制） */
function setLoginMsg(box, msg) {
  box.textContent = msg || '';
  box.classList.toggle('on', !!msg);
}

async function boot() {
  if (!api.store.token) return showLogin();
  try {
    await api.loadMe();
    await api.dicts();
  } catch (e) { return showLogin(e.message); }
  el.login.classList.add('hidden');
  el.app.classList.remove('hidden');
  renderNav();
  renderMe();
  window.onhashchange = route;
  await route();
  pollUnread();
  clearInterval(unreadTimer);          // 反复登录会叠加定时器，先清再设
  unreadTimer = setInterval(pollUnread, 60000);
}

function renderNav() {
  const nav = clear(document.getElementById('nav'));
  MENU.forEach((g) => {
    const items = g.items.filter((it) => !it.any || it.any.some((p) => api.can(p)));
    if (!items.length) return;
    nav.appendChild(h('div', { class: 'nav-group', text: g.group }));
    items.forEach((it) => nav.appendChild(h('a', { href: '#/' + it.key, dataset: { key: it.key }, text: it.label })));
  });
}

function renderMe() {
  const me = api.store.me;
  clear(document.getElementById('me-card')).appendChild(h('div', {},
    h('div', {}, h('b', { text: me.name || me.username }), ' ', h('span', { class: 'tag info', text: me.roleLabel })),
    h('div', { style: 'margin-top:4px' }, '数据范围：' + ({ all: '全部', dept: '本部门', self: '仅本人' }[me.scope] || me.scope)),
    me.memberNo ? h('div', { class: 'muted', text: '会员号 ' + (typeof me.memberNo === 'object' ? me.memberNo.code : me.memberNo) }) : null));
  document.getElementById('btn-logout').onclick = () => showLogin('已退出登录');
  document.getElementById('btn-api').onclick = () => { location.hash = '#/api'; };
  document.getElementById('btn-bell').onclick = () => { location.hash = '#/notifications'; };
  document.getElementById('global-search').onkeydown = (e) => {
    if (e.key !== 'Enter') return;
    const kw = e.target.value.trim();
    if (kw) location.hash = '#/members?keyword=' + encodeURIComponent(kw);
  };
}

async function pollUnread() {
  if (!api.store.token) { clearInterval(unreadTimer); unreadTimer = null; return; }   // 已退出就别再发请求
  try {
    const d = await api.get('/notifications/my', { size: 1 });
    const dot = document.getElementById('unread-dot');
    dot.textContent = d.unread > 99 ? '99+' : d.unread;
    dot.classList.toggle('hidden', !d.unread);
  } catch { /* 静默 */ }
}

async function route() {
  const raw = location.hash.replace(/^#\/?/, '') || 'dashboard';
  const key = raw.split('?')[0];
  const query = Object.fromEntries(new URLSearchParams(raw.split('?')[1] || ''));
  const fn = VIEWS[key];
  const label = (MENU.flatMap((g) => g.items).find((i) => i.key === key) || {}).label || key;
  [...document.querySelectorAll('#nav a')].forEach((a) => a.classList.toggle('on', a.dataset.key === key));
  clear(document.getElementById('crumb')).appendChild(h('span', {}, label, h('small', { text: api.store.me ? `当前身份：${api.store.me.name || api.store.me.username}` : '' })));
  clear(el.view).appendChild(h('div', { class: 'bar' }, h('span', { class: 'spin' }), h('span', { class: 'muted', text: ' 正在加载 ' + label + ' …' })));
  if (!fn) { clear(el.view).appendChild(h('div', { class: 'empty', text: '页面不存在：' + key })); return; }
  try {
    const node = await fn(query);
    clear(el.view).appendChild(node || h('div', { class: 'muted', text: '（空页面）' }));
  } catch (e) {
    clear(el.view).appendChild(h('div', { class: 'card' }, h('div', { class: 'body' },
      h('div', { class: 'err-box', text: '加载失败：' + e.message }),
      h('button', { class: 'btn', text: '重试', onclick: route }))));
  }
}

window.addEventListener('unhandledrejection', (e) => {
  const msg = e.reason && e.reason.message ? e.reason.message : String(e.reason);
  const t = h('div', { class: 'toast err', text: msg });
  document.getElementById('toast-root').appendChild(t);
  setTimeout(() => t.remove(), 4000);
});

boot();
