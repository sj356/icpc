/* 一次性勘察脚本：打印各接口返回对象的字段名，供前端列定义使用 */
const BASE = 'http://127.0.0.1:5178/api';

async function call(path, opt = {}) {
  const res = await fetch(BASE + path, opt);
  const json = await res.json();
  return json;
}

function shape(v, depth = 0) {
  if (Array.isArray(v)) return v.length ? (typeof v[0] === 'object' && v[0] ? { __arr: shape(v[0], depth + 1) } : `arr<${typeof v[0]}>len=${v.length}`) : 'arr[]';
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      if (depth >= 1) { out[k] = Array.isArray(x) ? 'arr' : typeof x; continue; }
      out[k] = x && typeof x === 'object' ? shape(x, depth + 1) : typeof x;
    }
    return out;
  }
  return typeof v;
}

(async () => {
  const login = await call('/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) });
  const H = { authorization: 'Bearer ' + login.data.token, 'content-type': 'application/json' };
  const list = [
    ['GET', '/auth/me'], ['GET', '/dicts'], ['GET', '/meta/routes'],
    ['GET', '/reports/dashboard'], ['GET', '/reports/templates'],
    ['GET', '/members?size=1'], ['GET', '/members/1'], ['GET', '/members/1/timeline'], ['GET', '/members/1/cert'],
    ['GET', '/applies?size=1'], ['GET', '/applies/flow'], ['GET', '/changes?size=1'], ['GET', '/appeals?size=1'],
    ['GET', '/depts'], ['GET', '/positions?size=1'], ['GET', '/terms'], ['GET', '/appointments?size=1'], ['GET', '/org/chart'],
    ['GET', '/asm/records?size=1'], ['GET', '/asm/rules'], ['GET', '/asm/observations?size=1'], ['GET', '/asm/reward-punish?size=1'],
    ['GET', '/knowledge/tree'], ['GET', '/problems?size=1'], ['GET', '/problems/stats/coverage'],
    ['GET', '/training/plans?size=1'], ['GET', '/training/tasks?size=1'], ['GET', '/training/tasks/1/progress'], ['GET', '/training/ranking?limit=3'], ['GET', '/training/checkin/stats'],
    ['GET', '/camps?size=1'], ['GET', '/camps/1'], ['GET', '/camps/1/schedule'], ['GET', '/camps/1/summary'],
    ['GET', '/teams?size=1'], ['GET', '/teams/1'], ['GET', '/teams/recommend'],
    ['GET', '/contests?size=1'], ['GET', '/contests/1'], ['GET', '/contests/calendar'], ['GET', '/contests/registrations?size=1'], ['GET', '/fees?size=1'],
    ['GET', '/profile/capability?memberId=1'], ['GET', '/profile/radar?memberId=1'], ['GET', '/profile/recommendations?size=1'], ['GET', '/profile/mbti/questions'],
    ['GET', '/notifications?size=1'], ['GET', '/notifications/unread'], ['GET', '/audit?size=1'], ['GET', '/users?size=1'],
  ];
  for (const [m, p] of list) {
    try {
      const r = await call(p, { method: m, headers: H });
      console.log('\n=== ' + m + ' ' + p + '  code=' + r.code);
      console.log(JSON.stringify(shape(r.data), null, 1).slice(0, 1600));
    } catch (e) {
      console.log('\n=== ' + m + ' ' + p + '  ERROR ' + e.message);
    }
  }
})();
