/**
 * 生成接口清单 data/routes.txt（权威文档，README 与答辩材料以此为准）
 * 用法：node test/dump-routes.js
 */
const fs = require('fs');
const path = require('path');
const { app } = require('../src/app');

const out = [];
const push = (method, p) => { const s = String(p); out.push(`${method}\t${/[$^\\(?=]/.test(s) ? s : (s.replace(/\/+$/, '') || s)}`); };

app._router.stack.forEach((layer) => {
  const stack = layer.handle && layer.handle.stack;
  if (!stack) return;
  const mounted = String(layer.regexp).startsWith('/^\\/api');
  if (!mounted) return;
  stack.forEach((sub) => {
    if (sub.route) { Object.keys(sub.route.methods).forEach((m) => push(m.toUpperCase(), '/api' + sub.route.path)); return; }
    const inner = sub.handle && sub.handle.stack;
    if (!inner) return;
    inner.forEach((s2) => { if (s2.route) Object.keys(s2.route.methods).forEach((m) => push(m.toUpperCase(), '/api' + sub.regexp.source.replace('\\.', '.').replace(/^\\\//, '/').replace('?(=/|$)', '').replace(/(?=\/|$)/, '') + s2.route.path)); });
  });
});

app._router.stack.forEach((layer) => {
  if (layer.route) Object.keys(layer.route.methods).forEach((m) => push(m.toUpperCase(), layer.route.path));
});

const uniq = [...new Set(out)].sort((a, b) => {
  const [ma, pa] = a.split('\t'); const [mb, pb] = b.split('\t');
  return pa === pb ? ma.localeCompare(mb) : pa.localeCompare(pb);
});
const file = path.join(__dirname, '..', 'data', 'routes.txt');
fs.writeFileSync(file, uniq.join('\n') + '\n', 'utf8');
const byMod = {};
uniq.forEach((l) => { const p = l.split('\t')[1].split('/')[2] || 'root'; byMod[p] = (byMod[p] || 0) + 1; });
console.log(`[dump-routes] 共 ${uniq.length} 条 → data/routes.txt`);
console.log(Object.entries(byMod).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join('、'));
