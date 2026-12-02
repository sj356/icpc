/** 通用 UI 原子：DOM、表格、表单弹窗、分页、图（纯 SVG，无第三方库） */
import { can } from './api.js';

/* ---------------------------------------------------------------- DOM */

export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  Object.entries(attrs || {}).forEach(([k, v]) => {
    if (v === undefined || v === null || v === false) return;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'style') el.setAttribute('style', v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? '' : v);
  });
  flat(kids).forEach((c) => el.appendChild(c instanceof Node ? c : document.createTextNode(String(c))));
  return el;
}
const flat = (a) => a.reduce((r, x) => r.concat(Array.isArray(x) ? flat(x) : x === undefined || x === null || x === false ? [] : [x]), []);
export const clear = (el) => { while (el && el.firstChild) el.removeChild(el.firstChild); return el; };
export const esc = (s) => String(s === undefined || s === null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function card(title, body, opts = {}) {
  // 兼容 card(title, body, 追加节点/节点数组) 的写法，避免把内容参数当配置对象
  const extra = (opts instanceof Node) || Array.isArray(opts) ? opts : null;
  const o = extra ? {} : (opts || {});
  const c = h('div', { class: 'card' });
  if (title) {
    c.appendChild(h('h3', {}, h('span', {}, title, o.sub ? h('span', { class: 'sub', text: ' · ' + o.sub }) : ''),
      o.actions ? h('div', { class: 'bar' }, o.actions) : null));
  }
  c.appendChild(h('div', { class: 'body' }, body === undefined || body === null ? '' : body, extra));
  return c;
}

export function toast(msg, tone) {
  const t = h('div', { class: 'toast ' + (tone || ''), text: msg });
  document.getElementById('toast-root').appendChild(t);
  setTimeout(() => t.remove(), tone === 'err' ? 4200 : 2400);
}

export function badge(text, tone) { return h('span', { class: 'tag ' + (tone || ''), text: text === null || text === undefined || text === '' ? '-' : String(text) }); }

const TONE = {
  active: 'ok', approved: 'ok', admitted: 'ok', passed: 'ok', done: 'ok', present: 'ok', graduated: 'info',
  publicity: 'info', pending: 'warn', draft: 'muted', first_review: 'warn', written: 'warn', interview: 'warn',
  score: 'warn', confirm: 'warn', rejected: 'danger', withdrawn: 'danger', expelled: 'danger', observed: 'warn',
  probation: 'warn', unpaid: 'danger', paid: 'ok', open: 'ok', running: 'info', finished: 'muted', closed: 'muted',
  planning: 'muted', unseen: 'muted', adopted: 'ok', urgent: 'danger', late: 'warn', leave: 'warn', absent: 'danger',
};
export function statusBadge(v, label) { return badge(label || dict(v), TONE[String(v)] || ''); }
function dict(v) { return v === null || v === undefined ? '-' : String(v); }

/* ---------------------------------------------------------------- 表格 */

/**
 * columns: [{label, key, get(row), render(row), width, align, nowrap}]
 */
export function table(columns, rows, opts = {}) {
  if (!rows || !rows.length) return h('div', { class: 'empty', text: opts.empty || '暂无数据' });
  const t = h('table', { class: 'tb' });
  const head = h('thead', {}, h('tr', {}, columns.map((c) => h('th', { class: (c.align === 'right' ? 'num ' : '') + (c.nowrap === false ? '' : 'nowrap'), style: c.width ? 'width:' + c.width : '', text: c.label }))));
  t.appendChild(head);
  const tb = h('tbody');
  rows.forEach((row, i) => {
    const tr = h('tr', {}, columns.map((c) => {
      const val = c.get ? c.get(row) : c.render ? c.render(row) : row[c.key];
      const td = h('td', { class: (c.align === 'right' ? 'num' : '') + (c.nowrap === false ? '' : ' nowrap') });
      if (val instanceof Node) td.appendChild(val);
      else if (Array.isArray(val)) val.filter(Boolean).forEach((n) => td.appendChild(n instanceof Node ? n : h('span', { class: 'tag', text: String(n) })));
      else if (val === undefined || val === null || val === '') td.innerHTML = '<span class="muted">-</span>';
      else td.textContent = typeof val === 'number' ? fmtNum(val) : String(val);
      return td;
    }));
    if (opts.onRow) { tr.style.cursor = 'pointer'; tr.addEventListener('click', () => opts.onRow(row, i)); }
    tb.appendChild(tr);
  });
  t.appendChild(tb);
  return t;
}
export const fmtNum = (n) => (Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2))));
export const pct = (a, b) => (b ? Number((a / b * 100).toFixed(1)) : 0);

export function pager({ page, size, total }, onGo) {
  const pages = Math.max(1, Math.ceil((total || 0) / (size || 20)));
  return h('div', { class: 'pager' },
    `共 ${total || 0} 条 · 第 ${page || 1}/${pages} 页`,
    h('button', { class: 'btn btn-sm', disabled: (page || 1) <= 1, onclick: () => onGo((page || 1) - 1) }, '上一页'),
    h('button', { class: 'btn btn-sm', disabled: (page || 1) >= pages, onclick: () => onGo((page || 1) + 1) }, '下一页'));
}

/* ---------------------------------------------------------------- 弹窗 */

export function modal({ title, body, wide, footer, onClose }) {
  const root = document.getElementById('modal-root');
  const mask = h('div', { class: 'modal-mask' });
  const box = h('div', { class: 'modal' + (wide ? ' wide' : '') });
  const close = () => { mask.remove(); onClose && onClose(); };
  mask.addEventListener('click', (e) => { if (e.target === mask) close(); });
  box.appendChild(h('h4', {}, title || '', h('button', { class: 'btn ghost right', style: 'float:right', text: '✕', onclick: close })));
  const b = h('div', { class: 'm-body' });
  b.appendChild(body instanceof Node ? body : h('div', { html: String(body || '') }));
  box.appendChild(b);
  if (footer !== false) box.appendChild(h('div', { class: 'm-foot' }, footer || h('button', { class: 'btn', text: '关闭', onclick: close })));
  mask.appendChild(box);
  root.appendChild(mask);
  return { close, body: b, box };
}

export function confirmBox(text, onOk, tone) {
  const m = modal({ title: '请确认', body: h('div', { text }), footer: [
    h('button', { class: 'btn', text: '取消', onclick: () => m.close() }),
    h('button', { class: 'btn ' + (tone === 'danger' ? 'danger' : 'primary'), text: '确定', onclick: async () => { m.close(); await onOk(); } }),
  ] });
  return m;
}

/** 表单弹窗；fields: [{name,label,type,options,required,value,hint,rows}]，options 可为数组 / 函数 / Promise；desc 为标题下的说明文字或节点 */
export async function formModal({ title, desc, fields, submitText, onSubmit, wide }) {
  // fields 本身也允许是函数或 Promise（视图里大量写成 fields: async () => [...]，需要先取回数组）。
  // 早先这里直接 for...of 遍历，传函数时一个字段都渲染不出来——弹窗是空白的，看起来就像按钮没反应。
  if (typeof fields === 'function') fields = await fields();
  else if (fields && typeof fields.then === 'function') fields = await fields;
  for (const f of fields || []) {
    if (typeof f.options === 'function') f.options = await f.options();
    else if (f.options && typeof f.options.then === 'function') f.options = await f.options;
  }
  const form = h('form');
  if (desc) form.appendChild(typeof desc === 'string' ? h('div', { class: 'note', style: 'margin:2px 0 12px', text: desc }) : desc);
  const wrap = h('div', { class: 'fields-2' });
  const inputs = {};
  fields.filter((f) => f.group === 'half' || !f.group).forEach((f) => {
    if (f.type === 'group') { wrap.appendChild(h('div', { class: 'note', style: 'grid-column:1/-1', text: f.label })); return; }
    const holder = h('div', { class: 'field', style: f.full || f.type === 'textarea' || f.type === 'json' || f.type === 'multiselect' ? 'grid-column:1/-1' : '' });
    if (f.type === 'static') {
      holder.appendChild(h('label', { text: f.label }));
      holder.appendChild(h('div', { class: 'note', text: String(f.value || '') }));
      wrap.appendChild(holder);
      return;
    }
    let input;
    if (f.type === 'select') {
      input = h('select', { name: f.name });
      const fillOpts = (list) => {
        clear(input);
        if (f.placeholder) input.appendChild(h('option', { value: '', text: f.placeholder }));
        (list || []).forEach((o) => input.appendChild(h('option', { value: o.value, text: o.label, selected: String(o.value) === String(f.value ?? '') })));
      };
      if (f.options && typeof f.options.then === 'function') { fillOpts([]); f.options.then(fillOpts).catch(() => fillOpts([])); }
      else fillOpts(f.options || []);
    } else if (f.type === 'multiselect') {
      input = h('div', { class: 'msel', name: f.name });
      const fill = (list) => {
        clear(input);
        const have = new Set((Array.isArray(f.value) ? f.value : []).map(String));
        (list || []).forEach((o) => input.appendChild(h('label', { class: 'chk' },
          h('input', { type: 'checkbox', value: o.value, checked: have.has(String(o.value)) }), h('span', { text: o.label }))));
      };
      if (f.options && typeof f.options.then === 'function') { f.options.then(fill).catch(() => fill([])); fill([]); } else fill(f.options || []);
    } else if (f.type === 'textarea' || f.type === 'json') {
      input = h('textarea', { rows: f.rows || (f.type === 'json' ? 6 : 3), placeholder: f.placeholder || '', name: f.name, value: f.type === 'json' && typeof f.value === 'object' ? JSON.stringify(f.value, null, 2) : (f.value ?? '') });
    } else if (f.type === 'checkbox') {
      input = h('input', { type: 'checkbox', name: f.name, checked: !!f.value });
    } else {
      input = h('input', { type: f.type || 'text', name: f.name, value: f.value ?? '', placeholder: f.placeholder || '', required: !!f.required, step: f.step, min: f.min, max: f.max });
    }
    inputs[f.name] = { el: input, field: f };
    holder.appendChild(h('label', { text: f.label + (f.required ? ' *' : '') }));
    holder.appendChild(input);
    if (f.hint) holder.appendChild(h('div', { class: 'hint', text: f.hint }));
    wrap.appendChild(holder);
  });
  form.appendChild(wrap);
  const err = h('div', { class: 'form-msg' });
  form.appendChild(err);
  const m = modal({ title, body: form, wide, footer: [
    h('button', { class: 'btn', text: '取消', onclick: () => m.close() }),
    h('button', { class: 'btn primary', text: submitText || '保存', onclick: async () => {
      const val = {};
      for (const [k, { el, field }] of Object.entries(inputs)) {
        let v = field.type === 'checkbox' ? el.checked
          : field.type === 'multiselect' ? [...el.querySelectorAll('input:checked')].map((x) => x.value)
            : el.value;
        if (field.type === 'json') { if (!String(v).trim()) v = null; else { try { v = JSON.parse(v); } catch { err.textContent = `「${field.label}」不是合法 JSON`; return; } } }
        if (field.type === 'number') v = v === '' ? null : Number(v);
        if (field.required && (v === '' || v === null || v === undefined || (Array.isArray(v) && !v.length))) { err.textContent = `请填写「${field.label}」`; return; }
        if (v !== '' && v !== null && v !== undefined) val[k] = v;
      }
      try { m.close(); await onSubmit(val); } catch (e) { err.textContent = e.message; toast(e.message, 'err'); }
    } })] });
  form.addEventListener('submit', (e) => e.preventDefault());
  return m;
}

/** tabs([{key,label,render(ctx)}]) */
export function tabs(items, ctx) {
  const bar = h('div', { class: 'tabs' });
  const holder = h('div');
  let cur = items[0];
  const paint = (it) => {
    cur = it;
    [...bar.children].forEach((b, i) => b.classList.toggle('on', items[i] === it));
    const r = it.render(ctx);
    if (r && typeof r.then === 'function') {
      clear(holder).appendChild(h('div', { class: 'bar' }, h('span', { class: 'spin' }), h('span', { class: 'muted', text: ' 加载中…' })));
      r.then((n) => { if (cur === it && n instanceof Node) clear(holder).appendChild(n); }).catch((e) => { if (cur === it) clear(holder).appendChild(h('div', { class: 'empty', text: '加载失败：' + e.message })); });
      return;
    }
    clear(holder).appendChild(r instanceof Node ? r : h('div', { class: 'muted', text: '暂无内容' }));
  };
  items.forEach((it) => bar.appendChild(h('button', { text: it.label, onclick: () => paint(it) })));
  paint(items[0]);
  return h('div', {}, bar, holder);
}

/* ---------------------------------------------------------------- 图形 */

export function statCards(items) {
  return h('div', { class: 'grid g6' }, items.map((i) => h('div', { class: 'stat' + (i.tone ? ' ' + i.tone : '') },
    h('div', { class: 'k', text: i.k }), h('div', { class: 'v', text: i.v }), i.t ? h('div', { class: 't', text: i.t }) : null)));
}

export function barList(rows, opts = {}) {
  const max = Math.max(...rows.map((r) => Number(r.value) || 0), 1);
  return h('div', { class: 'bars' }, rows.map((r) => h('div', { class: 'row' },
    h('div', { class: 'muted', text: r.label }),
    h('div', { class: 'bar-o' }, h('div', { class: 'bar-i ' + (r.tone || opts.tone || ''), style: `width:${Math.max(2, r.value / max * 100)}%` })),
    h('div', { class: 'right', text: opts.suffix ? `${r.value}${opts.suffix}` : String(r.value) }))));
}

/** 折线图：points=[{x,label,y}] */
export function lineChart(points) {
  const W = 640, H = 210, P = 30;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'chart'); svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const ys = points.map((p) => Number(p.y) || 0);
  const maxY = Math.max(...ys, 1), minY = Math.min(...ys, 0);
  const px = (i) => P + (W - P * 2) * (points.length === 1 ? .5 : i / (points.length - 1));
  const py = (v) => H - P - (H - P * 2) * ((v - minY) / (maxY - minY || 1));
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${px(i).toFixed(1)},${py(p.y).toFixed(1)}`).join(' ');
  const add = (t, a) => { const e = document.createElementNS('http://www.w3.org/2000/svg', t); Object.entries(a).forEach(([k, v]) => e.setAttribute(k, v)); svg.appendChild(e); return e; };
  for (let i = 0; i <= 4; i += 1) {
    const y = P + (H - P * 2) * i / 4;
    add('line', { class: 'axis', x1: P, y1: y, x2: W - P, y2: y });
    add('text', { class: 'lbl', x: 2, y: y + 3, text: String(Math.round(maxY - (maxY - minY) * i / 4)) });
  }
  add('path', { class: 'area', d: `${path} L${px(points.length - 1)},${H - P} L${px(0)},${H - P} Z` });
  add('path', { class: 'line', d: path });
  points.forEach((p, i) => {
    add('circle', { class: 'pt', cx: px(i), cy: py(p.y), r: 3.5 });
    add('text', { class: 'lbl', x: px(i), y: H - P + 14, 'text-anchor': 'middle', text: p.label });
  });
  return svg;
}

/** 雷达图：axes=[{name,mastery}] */
export function radarChart(axes) {
  const W = 380, H = 260, cx = W / 2, cy = H / 2 + 4, R = 92;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'chart'); svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const add = (t, a, txt) => { const e = document.createElementNS('http://www.w3.org/2000/svg', t); Object.entries(a).forEach(([k, v]) => e.setAttribute(k, v)); if (txt !== undefined) e.textContent = txt; svg.appendChild(e); return e; };
  const pt = (i, r) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / axes.length; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r]; };
  [1, .75, .5, .25].forEach((f) => add('polygon', { class: 'radar-web', points: axes.map((_, i) => pt(i, R * f).join(',')).join(' ') }));
  axes.forEach((_, i) => { const [x, y] = pt(i, R); add('line', { class: 'radar-web', x1: cx, y1: cy, x2: x, y2: y }); });
  add('polygon', { class: 'radar-poly', points: axes.map((a, i) => pt(i, R * Math.min(100, Math.max(0, Number(a.mastery) || 0)) / 100).join(',')).join(' ') });
  axes.forEach((a, i) => {
    const [x, y] = pt(i, R + 14);
    add('text', { class: 'radar-txt', x, y: y + 3, 'text-anchor': x > cx + 4 ? 'start' : x < cx - 4 ? 'end' : 'middle',
      text: a.name.length > 6 ? a.name.slice(0, 6) + '…' : a.name });
  });
  return svg;
}

/** 简易流程条 */
export function flowBar(nodes, currentKey) {
  const idx = nodes.findIndex((n) => n.node === currentKey || n.key === currentKey);
  return h('div', { class: 'flow' }, nodes.map((n, i) => [
    h('div', { class: 'node' + (i < idx ? ' done' : i === idx ? ' cur' : ''), title: n.actor || '' , text: n.label || n.node }),
    i < nodes.length - 1 ? h('span', { class: 'arrow', text: '→' }) : null,
  ]));
}

export function kv(pairs) {
  return h('div', { class: 'kv' }, pairs.filter((p) => p).map(([k, v]) => [h('div', { class: 'k', text: k }),
    v instanceof Node ? v : h('div', { text: v === null || v === undefined || v === '' ? '-' : String(v) })]));
}

/* ---------------------------------------------------------------- 列表页骨架 */

/**
 * 资源型列表页的通用装配器（本系统 60% 的页面都是「列表 + 若干操作」）
 * cfg: {
 *   title, desc, url, params, columns, search:['name','code'], filters:[{key,label,type,options}],
 *   pageSize, create:{perm, fields(ctx), body(row), text}, rowActions:[{label,perm,show,row,run,confirm,tone}],
 *   toolbar:[ctx => node], detail:(row)=>node, onRow
 * }
 */
export function listView(cfg) {
  const state = { page: 1, size: cfg.pageSize || 20, params: { ...(cfg.params || {}) }, keyword: '' };
  const host = h('div');
  const listBox = h('div');
  const barLeft = h('div', { class: 'bar' });
  const barRight = h('div', { class: 'bar' });

  if (cfg.search) {
    const inp = h('input', { class: 'search', placeholder: cfg.searchPlaceholder || '搜索…', onkeydown: (e) => { if (e.key === 'Enter') { state.keyword = inp.value; state.page = 1; load(); } } });
    barLeft.appendChild(inp);
  }
  (cfg.filters || []).forEach((f) => {
    const sel = h('select', { onchange: () => { state.params[f.key] = sel.value; state.page = 1; load(); } });
    const fillF = (list) => {
      clear(sel);
      sel.appendChild(h('option', { value: '', text: f.label }));
      (list || []).forEach((o) => sel.appendChild(h('option', { value: o.value, text: o.label })));
    };
    if (f.options && typeof f.options.then === 'function') { fillF([]); f.options.then(fillF).catch(() => fillF([])); }
    else fillF(f.options || []);
    if (f.value) sel.value = f.value;
    barLeft.appendChild(sel);
  });
  flat([cfg.toolbar]).forEach((mk) => { const n = typeof mk === 'function' ? mk(state, load) : mk; if (n instanceof Node) barRight.appendChild(n); else if (n && typeof n.then === 'function') n.then((x) => { if (x instanceof Node) barRight.appendChild(x); }).catch(() => {}); });
  if (cfg.create && (cfg.create.perm === undefined || can(cfg.create.perm))) {
    barRight.appendChild(h('button', {
      class: 'btn primary', text: cfg.create.text || '+ 新建',
      onclick: async () => {
        const fields = typeof cfg.create.fields === 'function' ? await cfg.create.fields(state) : cfg.create.fields;
        formModal({ title: cfg.create.title || '新建', wide: cfg.create.wide, fields, onSubmit: async (v) => { await cfg.create.body(v, state); toast('已保存', 'ok'); load(); } });
      },
    }));
  }
  host.appendChild(card(cfg.title, [
    h('div', { class: 'bar', style: 'justify-content:space-between;margin-bottom:12px' }, barLeft, barRight),
    cfg.desc ? h('div', { class: 'note', style: 'margin-bottom:12px', text: cfg.desc }) : null,
    listBox]));

  async function load() {
    clear(listBox).appendChild(h('div', { class: 'bar' }, h('span', { class: 'spin' }), h('span', { class: 'muted', text: '加载中…' })));
    try {
      const query = { page: state.page, size: state.size, ...state.params };
      if (state.keyword) query.keyword = state.keyword;
      const data = await cfg.fetch(query);
      const columns = (typeof cfg.columns === 'function' ? await cfg.columns(data) : cfg.columns).slice();
      const acts = (cfg.rowActions || []).filter((a) => (a.perm === undefined || can(a.perm)));
      if (acts.length) columns.push({ label: '操作', width: '170px', nowrap: false, get: (row) => h('div', { class: 'bar' },
        acts.filter((a) => !a.show || a.show(row)).map((a) => h('button', {
          class: 'btn btn-sm' + (a.tone ? ' ' + a.tone : ''), text: a.label,
          onclick: async (e) => {
            e.stopPropagation();
            if (a.confirm) return confirmBox(typeof a.confirm === 'function' ? a.confirm(row) : a.confirm, () => a.run(row, load));
            await a.run(row, load);
          },
        }))) });
      clear(listBox).appendChild(table(columns, Array.isArray(data) ? data : data.list, { onRow: cfg.onRow && ((row) => (cfg.detail ? modal({ title: cfg.detailTitle || cfg.title, wide: true, body: cfg.detail(row) }) : cfg.onRow(row, load))) }));
      if (!Array.isArray(data) && cfg.pager !== false) { const pg = pager(data, (p) => { state.page = p; load(); }); if (pg) listBox.appendChild(pg); }
      if (cfg.afterRender) cfg.afterRender(data, listBox, load);
    } catch (e) {
      clear(listBox).appendChild(h('div', { class: 'empty', text: '加载失败：' + e.message }));
    }
    return host;
  }
  load();
  return host;
}

/** 让详情弹窗里的按钮能刷新外层 */
export function refresher() {
  const box = {};
  box.bind = (fn) => { box.fn = fn; };
  box.run = () => box.fn && box.fn();
  return box;
}

/**
 * 软刷新：只重跑当前视图，不整页 reload。
 * 整页 reload 会把手上刚弹出来的 toast 提示一起冲掉（2.4 秒的反馈直接消失）、
 * 把页签/滚动/筛选条件全部重置，用户点完按钮看到的就是「闪一下但没反应」。
 * 这里改成通知外壳重新渲染当前 hash 对应的视图。
 */
export function softRefresh() {
  const w = (typeof window !== 'undefined') ? window : null;
  if (!w) return;
  if (typeof w.dispatchEvent === 'function' && typeof w.Event === 'function') {
    w.dispatchEvent(new w.Event('hashchange'));
    return;
  }
  if (typeof w.onhashchange === 'function') { w.onhashchange(); return; }
}