const base = 'http://localhost:5178/api';
const login = await (await fetch(base + '/auth/login', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'admin123' }),
})).json();
const tok = login?.data?.token;
if (!tok) { console.log('LOGIN FAIL', JSON.stringify(login)); process.exit(1); }
const H = { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' };
const G = async (p) => {
  const r = await fetch(base + p, { headers: H });
  const j = await r.json();
  const d = j.data || {};
  const n = Array.isArray(d.list) ? d.list.length : (d.count !== undefined ? d.count : '-');
  console.log((r.ok ? 'OK ' : 'ERR') + ' ' + p + ' http=' + r.status + ' code=' + j.code + ' n=' + n);
  return j;
};
const P = async (p, body) => {
  const r = await fetch(base + p, { method: 'POST', headers: H, body: JSON.stringify(body) });
  const j = await r.json();
  console.log((r.ok ? 'OK ' : 'ERR') + ' POST ' + p + ' http=' + r.status + ' code=' + j.code + ' msg=' + j.msg);
  return j;
};
const ov = await G('/xcpcgov/overview');
await G('/xcpcgov/boundary'); await G('/xcpcgov/defer'); await G('/xcpcgov/seasons');
const nets = await G('/xcpcgov/nets');
const netId = nets.data?.list?.[0]?.id;
await G('/xcpcgov/nets/' + netId + '/teams');
await G('/xcpcgov/nets/' + netId + '/scores');
await G('/xcpcgov/qualifies'); await G('/xcpcgov/sites'); await G('/xcpcgov/allocs');
await G('/xcpcgov/preps'); await G('/xcpcgov/tracks'); await G('/xcpcgov/reviews');
await G('/xcpcgov/archives'); await G('/xcpcgov/infos'); await G('/xcpcgov/calendar');
const sid = ov.data?.season?.id;
await P('/xcpcgov/qualifies/build', { season_id: sid, weights: { net: 0.5, camp: 0.3, daily: 0.2 }, quota: 2 });
await P('/xcpcgov/allocs/auto', { season_id: sid });
await P('/xcpcgov/nets', { season_id: sid, name: 'Probe Net', platform: 'Self OJ', quota_per_school: 3 });
await P('/xcpcgov/sites', { season_id: sid, name: 'Probe Site', city: 'Wuhan', quota: 5, difficulty: 2 });
await P('/xcpcgov/infos', { season_id: sid, info_type: 'notice', title: 'Probe Notice', content: 'probe' });
await P('/xcpcgov/reviews', { season_id: sid, team_name: 'Probe Team', summary: 'probe review' });
const ex = await fetch(base + '/xcpcgov/qualifies/export?season_id=' + sid, { headers: H });
console.log('export http=' + ex.status + ' bytes=' + (await ex.text()).length);
const bad = await fetch(base + '/xcpcgov/seasons', { method: 'POST', headers: H, body: JSON.stringify({ name: '' }) });
console.log('validation http=' + bad.status + ' body=' + JSON.stringify(await bad.json()));
