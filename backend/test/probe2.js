/* 第二轮勘察：补全前端要用的接口形状 */
const BASE = 'http://127.0.0.1:5178/api';
(async () => {
  const login = await (await fetch(BASE + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) })).json();
  const H = { authorization: 'Bearer ' + login.data.token };
  const paths = ['/members/stats/overview', '/certs?size=1', '/org/history', '/notifications/my', '/audit/logs?size=1',
    '/asm/registers?size=1', '/training/checkin?size=2', '/training/scores?size=1', '/training/my/tasks',
    '/reports/run?code=member_scale', '/reports/run?code=member_structure', '/reports/run?code=assessment_pass',
    '/reports/run?code=churn', '/reports/run?code=contest_trend', '/reports/run?code=knowledge_coverage',
    '/reports/run?code=training_completion', '/reports/run?code=camp_effect', '/reports/run?code=composite_eval',
    '/camps/1/signups', '/camps/1/stage-tests', '/teams/1/recommend', '/applies/dedup-check?student_no=2023',
    '/problems/random?size=2', '/solutions/1', '/attachments?size=1', '/auth/roles', '/terms'];
  for (const p of paths) {
    const r = await (await fetch(BASE + p, { headers: H })).json();
    let d = r.data;
    if (d && d.list) d = { __keys: Object.keys(d), sample: d.list[0] };
    else if (Array.isArray(d)) d = { __len: d.length, sample: d[0] };
    console.log('\n### ' + p + ' code=' + r.code);
    console.log(JSON.stringify(d, (k, v) => (typeof v === 'string' && v.length > 60 ? v.slice(0, 60) + '…' : v), 1).slice(0, 1100));
  }
})();
