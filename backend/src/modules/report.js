/**
 * W9-B 报表域：一期只做固定模板报表 + CSV 导出（自定义 BI / 可视化大屏列为暂缓实现）
 */
const express = require('express');
const db = require('../core/db');
const { ok, wrap, csv, ApiError, one } = require('../core/http');
const auth = require('../core/auth');
const dict = require('../core/dict');
const { currentTerm } = require('./organization');

const router = express.Router();

const TEMPLATES = {
  member_scale: {
    name: '会员规模趋势',
    run() {
      const rows = db.all(`SELECT substr(join_at,1,4) AS year, COUNT(*) AS joined FROM mem_member
          WHERE is_deleted=0 AND join_at IS NOT NULL GROUP BY year ORDER BY year`);
      let acc = 0;
      const list = rows.map((r) => { acc += Number(r.joined); return { ...r, total: acc }; });
      return {
        columns: [{ label: '年度', key: 'year' }, { label: '当年新增', key: 'joined' }, { label: '累计在册', key: 'total' }],
        rows: list,
        summary: { 当前在册: Number(db.value('SELECT COUNT(*) AS c FROM mem_member WHERE is_deleted=0') || 0), 在会正式: Number(db.value("SELECT COUNT(*) AS c FROM mem_member WHERE is_deleted=0 AND member_status='active'") || 0) },
      };
    },
  },
  member_structure: {
    name: '梯队与结构分布',
    run() {
      const rows = db.all(`SELECT d.name AS dept, m.member_type, COUNT(*) AS c FROM mem_member m
          LEFT JOIN org_dept d ON d.id=m.dept_id WHERE m.is_deleted=0 GROUP BY m.dept_id, m.member_type`);
      return {
        columns: [{ label: '部门', key: 'dept' }, { label: '会员类型', get: (r) => dict.dictLabel('member_type', r.member_type) }, { label: '人数', key: 'c' }],
        rows,
        summary: { 部门数: Number(db.value('SELECT COUNT(*) AS c FROM org_dept WHERE is_deleted=0') || 0) },
      };
    },
  },
  assessment_pass: {
    name: '考核达标率',
    run() {
      const rows = db.all(`SELECT term_code AS term, COUNT(*) AS total,
          SUM(CASE WHEN final_total >= 60 THEN 1 ELSE 0 END) AS passed,
          ROUND(AVG(final_total),2) AS avg_score,
          SUM(CASE WHEN result='promote' THEN 1 ELSE 0 END) AS promoted,
          SUM(CASE WHEN result IN ('observe') THEN 1 ELSE 0 END) AS observed,
          SUM(CASE WHEN result IN ('advise_quit','expel_suggest') THEN 1 ELSE 0 END) AS risked
          FROM asm_record WHERE is_deleted=0 GROUP BY term_code ORDER BY term_code DESC`);
      return {
        columns: [{ label: '学期', key: 'term' }, { label: '考核人数', key: 'total' }, { label: '达标人数', key: 'passed' },
          { label: '达标率%', get: (r) => (r.total ? (r.passed / r.total * 100).toFixed(1) : '0') },
          { label: '平均分', key: 'avg_score' }, { label: '转正', key: 'promoted' }, { label: '进观察', key: 'observed' }, { label: '劝退/除名建议', key: 'risked' }],
        rows, summary: { 当前学期: currentTerm() },
      };
    },
  },
  churn: {
    name: '流失率与原因',
    run() {
      const totalAll = Number(db.value('SELECT COUNT(*) AS c FROM mem_member') || 0);
      const rows = db.all(`SELECT change_type, reason_type, COUNT(*) AS c FROM mem_change
          WHERE is_deleted=0 AND status='approved' GROUP BY change_type, reason_type`);
      const left = Number(db.value("SELECT COUNT(*) AS c FROM mem_member WHERE member_status IN ('withdrawn','expelled')") || 0);
      return {
        columns: [{ label: '异动类型', get: (r) => dict.dictLabel('change_type', r.change_type) }, { label: '原因分类', get: (r) => dict.dictLabel('withdraw_reason', r.reason_type) }, { label: '人数', key: 'c' }],
        rows,
        summary: { 历史建档总数: totalAll, 已离开: left, 流失率: totalAll ? `${(left / totalAll * 100).toFixed(1)}%` : '0%' },
      };
    },
  },
  contest_trend: {
    name: '竞赛成绩趋势',
    run() {
      const rows = db.all(`SELECT substr(c.start_date,1,4) AS year, c.contest_type, r.medal, COUNT(*) AS c
          FROM ct_result r JOIN ct_contest c ON c.id=r.contest_id WHERE r.is_deleted=0
          GROUP BY year, c.contest_type, r.medal ORDER BY year DESC`);
      const gold = rows.filter((r) => r.medal === 'gold').reduce((a, b) => a + b.c, 0);
      return {
        columns: [{ label: '年度', key: 'year' }, { label: '赛事类型', get: (r) => dict.dictLabel('contest_type', r.contest_type) },
          { label: '奖项', get: (r) => dict.dictLabel('medal', r.medal) }, { label: '数量', key: 'c' }],
        rows, summary: { 金奖合计: gold, 成绩记录: Number(db.value('SELECT COUNT(*) AS c FROM ct_result WHERE is_deleted=0') || 0) },
      };
    },
  },
  knowledge_coverage: {
    name: '题库覆盖度与薄弱点',
    run() {
      const rows = db.all('SELECT id, name, path, level FROM qb_knowledge WHERE is_deleted=0 ORDER BY level, id').map((k) => {
        const cnt = Number(db.value(`SELECT COUNT(DISTINCT pk.problem_id) AS c FROM qb_problem_knowledge pk
            JOIN qb_problem p ON p.id=pk.problem_id AND p.is_deleted=0 AND p.status='approved' WHERE pk.knowledge_id=?`, [k.id]) || 0);
        const rec = Number(db.value('SELECT COUNT(*) AS c FROM pf_recommend WHERE knowledge_id=?', [k.id]) || 0);
        return { name: k.name, path: k.path, problems: cnt, recommended: rec, weak: cnt < 2 ? '题量偏少' : (rec > 5 ? '会员普遍薄弱' : '') };
      });
      return {
        columns: [{ label: '知识点', key: 'path' }, { label: '入库题数', key: 'problems' }, { label: '被推荐次数', key: 'recommended' }, { label: '提示', key: 'weak' }],
        rows, summary: { 知识点总数: rows.length, 覆盖数: rows.filter((r) => r.problems > 0).length },
      };
    },
  },
  training_completion: {
    name: '训练完成情况排行',
    run() {
      const rows = db.all(`SELECT m.name, m.code, m.grade, d.name AS dept,
          SUM(CASE WHEN a.status='done' THEN 1 ELSE 0 END) AS done, COUNT(*) AS total,
          ROUND(AVG(a.score),2) AS avg_score
          FROM trn_assignment a JOIN mem_member m ON m.id=a.member_id LEFT JOIN org_dept d ON d.id=m.dept_id
          WHERE m.is_deleted=0 GROUP BY m.id ORDER BY done*1.0/total DESC LIMIT 30`);
      return {
        columns: [{ label: '姓名', key: 'name' }, { label: '编号', key: 'code' }, { label: '年级', key: 'grade' }, { label: '部门', key: 'dept' },
          { label: '已完成', key: 'done' }, { label: '总任务', key: 'total' }, { label: '完成率%', get: (r) => (r.total ? (r.done / r.total * 100).toFixed(1) : '0') }, { label: '平均分', key: 'avg_score' }],
        rows, summary: { 任务总数: Number(db.value('SELECT COUNT(*) AS c FROM trn_assignment') || 0) },
      };
    },
  },
  camp_effect: {
    name: '集训成效',
    run() {
      const rows = db.all(`SELECT c.name, c.camp_type, c.start_date, c.end_date,
          COUNT(DISTINCT s.member_id) AS members, ROUND(AVG(s.attendance_rate),1) AS attend,
          ROUND(AVG(s.task_done_rate),1) AS task, ROUND(AVG(s.test_score),2) AS test,
          SUM(CASE WHEN s.conclusion='优秀' THEN 1 ELSE 0 END) AS excellent
          FROM camp_camp c LEFT JOIN camp_summary s ON s.camp_id=c.id
          WHERE c.is_deleted=0 GROUP BY c.id ORDER BY c.start_date DESC`);
      return {
        columns: [{ label: '营期', key: 'name' }, { label: '类型', get: (r) => dict.dictLabel('camp_type', r.camp_type) },
          { label: '起止', get: (r) => `${r.start_date}~${r.end_date}` }, { label: '参训人数', key: 'members' },
          { label: '平均出勤%', key: 'attend' }, { label: '平均完成率%', key: 'task' }, { label: '平均测评', key: 'test' }, { label: '优秀人数', key: 'excellent' }],
        rows, summary: { 营期数: rows.length },
      };
    },
  },
  composite_eval: {
    name: '综测加分清单',
    run() {
      const rows = db.all(`SELECT m.student_no, m.name, m.college, r.title, r.type, r.code, r.score_extra, r.status, r.reviewer
          FROM asm_reward_punish r JOIN mem_member m ON m.id=r.member_id
          WHERE r.is_deleted=0 AND r.in_composite_eval=1 AND r.status IN ('publicity','archived') ORDER BY m.id, r.id`);
      return {
        columns: [{ label: '学号', key: 'student_no' }, { label: '姓名', key: 'name' }, { label: '学院', key: 'college' },
          { label: '事项', key: 'title' }, { label: '类型', get: (r) => dict.dictLabel('rp_type', r.type) },
          { label: '项目', get: (r) => dict.dictLabel('rp_code', r.code) }, { label: '建议加分', key: 'score_extra' },
          { label: '状态', key: 'status' }, { label: '审核人', key: 'reviewer' }],
        rows, summary: { 合计加分: Number(rows.reduce((a, r) => a + Number(r.score_extra || 0), 0).toFixed(1)), 说明: '不对接教务系统，仅导出可提交材料' },
      };
    },
  },
  /* ---- 功能⑧ 训练统计报表补齐（主题讨论 3，20/49 楼：按周/月/学期 + 按计划或阶段维度） ---- */
  training_period: {
    name: '训练汇总（周/月/学期/计划）',
    run(query) {
      const g = query.granularity || 'month';
      const FMT = { week: '%Y-W%W', month: '%Y-%m', day: '%Y-%m-%d' };
      const isPlan = g === 'plan';
      const bucket = isPlan ? 'IFNULL(t.plan_id, 0)' : `strftime('${FMT[g] || FMT.month}', t.deadline)`;
      const raw = db.all(`SELECT ${bucket} AS bucket, COUNT(DISTINCT t.id) AS tasks, COUNT(a.id) AS assigns,
          SUM(CASE WHEN a.status='done' THEN 1 ELSE 0 END) AS done,
          SUM(CASE WHEN a.status!='done' AND t.deadline<date('now') THEN 1 ELSE 0 END) AS overdue,
          COALESCE(SUM(a.accepted_count),0) AS accepted
        FROM trn_task t LEFT JOIN trn_assignment a ON a.task_id=t.id
        WHERE t.is_deleted=0 AND t.deadline IS NOT NULL GROUP BY bucket ORDER BY bucket`);
      const rows = raw.map((r) => ({
        ...r,
        doneRate: r.assigns ? Number((r.done / r.assigns * 100).toFixed(1)) : 0,
        bucketLabel: isPlan ? (db.value('SELECT name FROM trn_plan WHERE id=?', [Number(r.bucket)]) || '未归属计划') : r.bucket,
        checkins: isPlan
          ? Number(db.value('SELECT COUNT(*) AS c FROM trn_checkin WHERE is_deleted=0 AND (plan_id=? OR (? IS NULL AND plan_id IS NULL))', [Number(r.bucket), Number(r.bucket)]) || 0)
          : Number(db.value(`SELECT COUNT(*) AS c FROM trn_checkin WHERE is_deleted=0 AND strftime('${FMT[g] || FMT.month}', checkin_date)=?`, [r.bucket]) || 0),
      }));
      return {
        columns: [{ label: isPlan ? '训练计划' : ({ week: '周次', day: '日期' }[g] || '月份'), key: 'bucketLabel' },
          { label: '任务数', key: 'tasks' }, { label: '下发人次', key: 'assigns' }, { label: '完成人次', key: 'done' },
          { label: '完成率%', key: 'doneRate' }, { label: '逾期人次', key: 'overdue' },
          { label: 'AC 题次', key: 'accepted' }, { label: '打卡次数', key: 'checkins' }],
        rows,
        summary: { 统计粒度: { week: '按周', month: '按月', day: '按日', plan: '按训练计划' }[g] || '按月',
          任务总数: rows.reduce((a, b) => a + Number(b.tasks), 0), 逾期人次: rows.reduce((a, b) => a + Number(b.overdue), 0),
          整体完成率: rows.length ? Number((rows.reduce((a, b) => a + b.done, 0) / Math.max(1, rows.reduce((a, b) => a + b.assigns, 0)) * 100).toFixed(1)) : 0 },
      };
    },
  },
  training_stage: {
    name: '训练阶段执行情况',
    run(query) {
      const stage = require('./stage');
      const where = ['is_deleted=0']; const params = [];
      if (query.planId) { where.push('plan_id=?'); params.push(query.planId); }
      const rows = db.all(`SELECT * FROM trn_stage WHERE ${where.join(' AND ')} ORDER BY plan_id, sort, id`, params).map((s) => {
        const st = stage.helpers.stageStat(s.id);
        return {
          plan: db.value('SELECT name FROM trn_plan WHERE id=?', [s.plan_id]) || '', name: s.name,
          type: dict.dictLabel('stage_type', s.stage_type), period: `${s.start_date || '—'} ~ ${s.end_date || '进行中'}`,
          status: dict.dictLabel('stage_status', s.status), tasks: st.taskCount,
          assigns: st.assignTotal, done: st.assignDone, doneRate: st.doneRate, overdue: st.overdue,
          lagards: st.lagards.length,
          reviews: Number(db.value('SELECT COUNT(*) AS c FROM trn_review WHERE stage_id=? AND is_deleted=0', [s.id]) || 0),
          resources: Number(db.value('SELECT COUNT(*) AS c FROM trn_resource WHERE stage_id=? AND is_deleted=0', [s.id]) || 0),
        };
      });
      return {
        columns: [{ label: '所属计划', key: 'plan' }, { label: '阶段', key: 'name' }, { label: '类型', key: 'type' },
          { label: '起止', key: 'period' }, { label: '状态', key: 'status' }, { label: '任务数', key: 'tasks' },
          { label: '下发人次', key: 'assigns' }, { label: '完成人次', key: 'done' }, { label: '完成率%', key: 'doneRate' },
          { label: '逾期人次', key: 'overdue' }, { label: '滞后人数', key: 'lagards' }, { label: '复盘数', key: 'reviews' },
          { label: '资源数', key: 'resources' }],
        rows,
        summary: { 阶段数: rows.length, 平均完成率: rows.length ? Number((rows.reduce((a, b) => a + b.doneRate, 0) / rows.length).toFixed(1)) : 0, 滞后人次: rows.reduce((a, b) => a + b.lagards, 0) },
      };
    },
  },
  training_tier: {
    name: '梯队训练对比',
    run() {
      const rows = dict.dictOptions('member_tier').map((d) => {
        const ms = db.all("SELECT id FROM mem_member WHERE is_deleted=0 AND IFNULL(tier,'rookie')=?", [d.code]).map((r) => r.id);
        const empty = { tier: d.label, people: 0, tasks: 0, done: 0, rate: 0, avgSolved: 0, hours: 0, reviews: 0, points: 0 };
        if (!ms.length) return empty;
        const q = ms.join(',');
        const tasks = Number(db.value(`SELECT COUNT(*) AS c FROM trn_assignment WHERE member_id IN (${q})`) || 0);
        const done = Number(db.value(`SELECT COUNT(*) AS c FROM trn_assignment WHERE member_id IN (${q}) AND status='done'`) || 0);
        return {
          tier: d.label, people: ms.length, tasks, done, rate: tasks ? Number((done / tasks * 100).toFixed(1)) : 0,
          avgSolved: Number(db.value(`SELECT ROUND(AVG(x),1) FROM (SELECT SUM(solved_count) AS x FROM trn_score WHERE member_id IN (${q}) GROUP BY member_id)`) || 0),
          hours: Number(db.value(`SELECT ROUND(COALESCE(SUM(duration_min),0)/60.0,1) FROM trn_checkin WHERE member_id IN (${q}) AND is_deleted=0`) || 0),
          reviews: Number(db.value(`SELECT COUNT(*) AS c FROM trn_review WHERE member_id IN (${q}) AND is_deleted=0`) || 0),
          points: Number(db.value(`SELECT ROUND(AVG(total),1) FROM trn_point WHERE member_id IN (${q}) AND is_deleted=0`) || 0),
        };
      });
      return {
        columns: [{ label: '梯队', key: 'tier' }, { label: '人数', key: 'people' }, { label: '下发人次', key: 'tasks' },
          { label: '完成人次', key: 'done' }, { label: '完成率%', key: 'rate' }, { label: '人均通过题', key: 'avgSolved' },
          { label: '训练小时', key: 'hours' }, { label: '复盘数', key: 'reviews' }, { label: '平均积分', key: 'points' }],
        rows,
        summary: { 有人的梯队: rows.filter((r) => r.people).length, 总人数: rows.reduce((a, b) => a + b.people, 0) },
      };
    },
  },
  /* ---------------- 功能⑭ 集训报表（主题讨论 4：31/50 楼要求"结营能一键出表"） */
  camp_report: {
    name: '集训营期报表',
    run(query = {}) {
      const camps = query.campId ? db.all('SELECT * FROM camp_camp WHERE id=? AND is_deleted=0', [Number(query.campId)])
        : db.all('SELECT * FROM camp_camp WHERE is_deleted=0 ORDER BY start_date DESC');
      const rows = camps.map((c) => {
        const q = (sql, p = []) => Number(db.value(sql, p) || 0);
        const signups = q('SELECT COUNT(*) AS c FROM camp_signup WHERE camp_id=? AND is_deleted=0', [c.id]);
        const approved = q("SELECT COUNT(*) AS c FROM camp_signup WHERE camp_id=? AND status='approved' AND is_deleted=0", [c.id]);
        const ck = db.all('SELECT status FROM trn_checkin WHERE camp_id=? AND is_deleted=0', [c.id]);
        const good = ck.filter((r) => ['present', 'late', 'leave'].includes(r.status)).length;
        const leaves = q("SELECT COUNT(*) AS c FROM camp_leave WHERE camp_id=? AND status='approved' AND is_deleted=0", [c.id]);
        const dailies = q("SELECT COUNT(*) AS c FROM trn_review WHERE camp_id=? AND kind='day' AND is_deleted=0", [c.id]);
        const papers = q('SELECT COUNT(*) AS c FROM qb_mock_paper WHERE camp_id=? AND is_deleted=0', [c.id]);
        const res = q('SELECT COUNT(*) AS c FROM trn_resource WHERE camp_id=? AND is_deleted=0', [c.id]);
        const mat = q('SELECT COUNT(*) AS c FROM camp_material WHERE camp_id=? AND is_deleted=0', [c.id]);
        const unret = q("SELECT COUNT(*) AS c FROM camp_material_record WHERE camp_id=? AND action='borrow' AND return_at IS NULL AND is_deleted=0", [c.id]);
        const safety = q('SELECT COUNT(*) AS c FROM camp_safety_report WHERE camp_id=? AND is_deleted=0', [c.id]);
        const fb = db.all('SELECT rating FROM camp_course_feedback WHERE camp_id=? AND is_deleted=0', [c.id]).map((r) => Number(r.rating));
        const pts = db.all('SELECT total FROM trn_point WHERE camp_id=? AND is_deleted=0', [c.id]).map((r) => Number(r.total));
        const sum = db.all('SELECT attendance_rate AS a, test_score AS t FROM camp_summary WHERE camp_id=? AND is_deleted=0', [c.id]);
        return {
          camp: c.name, code: c.code, type: dict.dictLabel('camp_type', c.camp_type), status: dict.dictLabel('camp_status', c.status),
          period: `${c.start_date || '-'} ~ ${c.end_date || '-'}`, quota: c.quota, signups, approved,
          admitRate: signups ? Number((approved / signups * 100).toFixed(1)) : 0,
          schedule: q('SELECT COUNT(*) AS c FROM camp_schedule WHERE camp_id=? AND is_deleted=0', [c.id]),
          checkin: ck.length, attendRate: ck.length ? Number((good / ck.length * 100).toFixed(1)) : 0, leaves,
          dailies, dailyRate: approved ? Number((dailies / (approved * (dailies ? 5 : 0 || 1))).toFixed(1)) : 0,
          mockPapers: papers, resources: res, materials: mat, unreturned: unret, safetyReports: safety,
          feedbackAvg: fb.length ? Number((fb.reduce((a, b) => a + b, 0) / fb.length).toFixed(2)) : 0,
          pointsAvg: pts.length ? Number((pts.reduce((a, b) => a + b, 0) / pts.length).toFixed(2)) : 0,
          summaryAvgTest: sum.filter((r) => r.t != null).length ? Number((sum.filter((r) => r.t != null).reduce((a, r) => a + Number(r.t), 0) / sum.filter((r) => r.t != null).length).toFixed(1)) : 0,
        };
      });
      return {
        columns: [{ label: '营期', key: 'camp' }, { label: '编号', key: 'code' }, { label: '类型', key: 'type' }, { label: '状态', key: 'status' },
          { label: '周期', key: 'period' }, { label: '名额', key: 'quota' }, { label: '报名', key: 'signups' }, { label: '录取', key: 'approved' },
          { label: '录取率%', key: 'admitRate' }, { label: '课次数', key: 'schedule' }, { label: '打卡人次', key: 'checkin' },
          { label: '出勤率%', key: 'attendRate' }, { label: '批准请假', key: 'leaves' }, { label: '每日小结', key: 'dailies' },
          { label: '模拟赛', key: 'mockPapers' }, { label: '归档资料', key: 'resources' }, { label: '物资种类', key: 'materials' },
          { label: '未归还', key: 'unreturned' }, { label: '安全报备', key: 'safetyReports' }, { label: '课程均分', key: 'feedbackAvg' },
          { label: '积分均分', key: 'pointsAvg' }, { label: '结营测试均分', key: 'summaryAvgTest' }],
        rows,
        summary: { 营期数: rows.length, 总报名: rows.reduce((a, b) => a + b.signups, 0), 总录取: rows.reduce((a, b) => a + b.approved, 0), 未归还物资笔数: rows.reduce((a, b) => a + b.unreturned, 0) },
      };
    },
  },
  /* ---------------- 功能⑭ 结营档案（每人一行，直接给学院/存档用） */
  camp_archive: {
    name: '集训个人档案',
    run(query = {}) {
      const cid = Number(query.campId) || Number(db.value('SELECT id FROM camp_camp WHERE is_deleted=0 ORDER BY start_date DESC LIMIT 1'));
      const c = db.get('SELECT * FROM camp_camp WHERE id=?', [cid]);
      if (!c) return { columns: [], rows: [], summary: { 提示: '没有集训营期' } };
      const rows = db.all(`SELECT s.member_id, m.name, m.code, m.tier, s.tier AS camp_tier, s.status AS signup_status,
            x.room_no, x.live_type, x.join_status, x.emergency_name,
            (SELECT COUNT(*) FROM trn_checkin k WHERE k.camp_id=s.camp_id AND k.member_id=s.member_id AND k.is_deleted=0) AS ck,
            (SELECT COUNT(*) FROM trn_checkin k WHERE k.camp_id=s.camp_id AND k.member_id=s.member_id AND k.status IN ('present','late') AND k.is_deleted=0) AS okc,
            (SELECT COUNT(*) FROM trn_review r WHERE r.camp_id=s.camp_id AND r.member_id=s.member_id AND r.kind='day' AND r.is_deleted=0) AS dailies,
            (SELECT COUNT(*) FROM camp_leave l WHERE l.camp_id=s.camp_id AND l.member_id=s.member_id AND l.status='approved' AND l.is_deleted=0) AS leaves,
            (SELECT COUNT(*) FROM camp_safety_report f WHERE f.camp_id=s.camp_id AND f.member_id=s.member_id AND f.is_deleted=0) AS safety,
            (SELECT total FROM trn_point p WHERE p.camp_id=s.camp_id AND p.member_id=s.member_id AND p.is_deleted=0 ORDER BY p.id DESC LIMIT 1) AS points,
            (SELECT COUNT(*) FROM camp_material_record mr WHERE mr.camp_id=s.camp_id AND mr.member_id=s.member_id AND mr.action='borrow' AND mr.return_at IS NULL AND mr.is_deleted=0) AS unreturned,
            sm.attendance_rate, sm.task_done_rate, sm.test_score, sm.rank_in_camp, sm.conclusion, sm.certificate_issued
        FROM camp_signup s JOIN mem_member m ON m.id=s.member_id
        LEFT JOIN camp_member_extra x ON x.camp_id=s.camp_id AND x.member_id=s.member_id AND x.is_deleted=0
        LEFT JOIN camp_summary sm ON sm.camp_id=s.camp_id AND sm.member_id=s.member_id AND sm.is_deleted=0
        WHERE s.camp_id=? AND s.is_deleted=0 ORDER BY sm.rank_in_camp, m.code`, [cid]);
      const list = rows.map((r) => ({
        name: r.name, code: r.code, tier: dict.dictLabel('member_tier', r.camp_tier || r.tier) || '-',
        signup: { approved: '已录取', pending: '待审', waitlist: '候补', rejected: '未通过' }[r.signup_status] || r.signup_status,
        joinStatus: dict.dictLabel('camp_join_status', r.join_status) || '-', live: dict.dictLabel('camp_live_type', r.live_type) || '-',
        room: r.room_no || '-', emergency: r.emergency_name || '未登记',
        ck: Number(r.ck), attendRate: Number(r.ck) ? Number((Number(r.okc) / Number(r.ck) * 100).toFixed(1)) : 0,
        dailies: Number(r.dailies), leaves: Number(r.leaves), safety: Number(r.safety),
        points: r.points === null ? '-' : Number(r.points), unreturned: Number(r.unreturned),
        attendance_rate: r.attendance_rate === null ? '-' : r.attendance_rate,
        task_done_rate: r.task_done_rate === null ? '-' : r.task_done_rate,
        test_score: r.test_score === null ? '-' : r.test_score,
        rank: r.rank_in_camp === null ? '-' : r.rank_in_camp,
        conclusion: r.conclusion || '未评定', certificate: r.certificate_issued ? '已发证' : '未发证',
      }));
      return {
        columns: [{ label: '姓名', key: 'name' }, { label: '编号', key: 'code' }, { label: '梯队', key: 'tier' }, { label: '报名状态', key: 'signup' },
          { label: '参训状态', key: 'joinStatus' }, { label: '住宿方式', key: 'live' }, { label: '房间', key: 'room' }, { label: '紧急联系人', key: 'emergency' },
          { label: '打卡次数', key: 'ck' }, { label: '本营出勤率%', key: 'attendRate' }, { label: '每日小结', key: 'dailies' }, { label: '请假单', key: 'leaves' },
          { label: '安全报备', key: 'safety' }, { label: '集训积分', key: 'points' }, { label: '未还物资', key: 'unreturned' },
          { label: '结营考勤%', key: 'attendance_rate' }, { label: '结营任务%', key: 'task_done_rate' }, { label: '结营测试分', key: 'test_score' },
          { label: '营内名次', key: 'rank' }, { label: '结论', key: 'conclusion' }, { label: '证书', key: 'certificate' }],
        rows: list,
        summary: { 营期: c.name, 在册人数: list.length, 已发证: list.filter((r) => r.certificate === '已发证').length, 未登记紧急联系人: list.filter((r) => r.emergency === '未登记').length },
      };
    },
  },
};

router.get('/reports/templates', auth.authMiddleware, auth.requirePerm('rpt:read'), wrap((req, res) => {
  const list = Object.keys(TEMPLATES).map((code) => ({ code, name: TEMPLATES[code].name }));
  return ok(res, list);
}));

function run(code, query) {
  const t = TEMPLATES[code];
  if (!t) throw new ApiError(`报表模板不存在：${code}。可用：${Object.keys(TEMPLATES).join(', ')}`, 40406, 404);
  const out = t.run(query || {});
  // columns 里的 get() 是函数，JSON 序列化会丢失：这里在服务端预先算成普通字段，保证前端/导出一致
  const columns = (out.columns || []).map((c, i) => {
    if (typeof c.get !== 'function') return { label: c.label, key: c.key };
    const key = c.key || ('_' + i);
    (out.rows || []).forEach((r) => { r[key] = c.get(r); });
    return { label: c.label, key };
  });
  return { code, name: t.name, ranAt: new Date().toISOString().slice(0, 19).replace('T', ' '), ...out, columns };
}

router.get('/reports/run', auth.authMiddleware, auth.requirePerm('rpt:read'), wrap((req, res) => ok(res, run(req.query.code, req.query))));

router.get('/reports/export', auth.authMiddleware, auth.requirePerm('rpt:export'), wrap((req, res) => {
  const data = run(req.query.code, req.query);
  return csv(res, `report-${data.code}.csv`, data.columns, data.rows);
}));

/* --------------------------------------------------------- 首页仪表盘 */

router.get('/reports/dashboard', auth.authMiddleware, wrap((req, res) => {
  const term = currentTerm();
  const memberStats = {
    total: Number(db.value('SELECT COUNT(*) AS c FROM mem_member WHERE is_deleted=0') || 0),
    active: Number(db.value("SELECT COUNT(*) AS c FROM mem_member WHERE is_deleted=0 AND member_status='active'") || 0),
    probation: Number(db.value("SELECT COUNT(*) AS c FROM mem_member WHERE is_deleted=0 AND member_status='probation'") || 0),
  };
  const tasksDue = db.all(`SELECT t.id, t.title, t.deadline, t.task_type,
      (SELECT COUNT(*) FROM trn_assignment a WHERE a.task_id=t.id) AS total,
      (SELECT COUNT(*) FROM trn_assignment a WHERE a.task_id=t.id AND a.status='done') AS done
      FROM trn_task t WHERE t.is_deleted=0 AND t.deadline >= date('now','-7 day') ORDER BY t.deadline LIMIT 8`);
  return ok(res, {
    term,
    members: memberStats,
    applies: { pending: Number(db.value("SELECT COUNT(*) AS c FROM mem_apply WHERE is_deleted=0 AND stage IN ('submitted','written','interview','score')") || 0), publicity: Number(db.value("SELECT COUNT(*) AS c FROM mem_apply WHERE is_deleted=0 AND stage='publicity'") || 0) },
    approval: {
      changes: Number(db.value("SELECT COUNT(*) AS c FROM mem_change WHERE is_deleted=0 AND status='pending'") || 0),
      signups: Number(db.value("SELECT COUNT(*) AS c FROM camp_signup WHERE is_deleted=0 AND status='pending'") || 0),
      registrations: Number(db.value("SELECT COUNT(*) AS c FROM ct_registration WHERE is_deleted=0 AND apply_status='pending'") || 0),
      fees: Number(db.value("SELECT COUNT(*) AS c FROM ct_fee_record WHERE is_deleted=0 AND status IN ('pending','first_passed')") || 0),
      appeals: Number(db.value("SELECT COUNT(*) AS c FROM mem_appeal WHERE is_deleted=0 AND status='pending'") || 0),
      rp: Number(db.value("SELECT COUNT(*) AS c FROM asm_reward_punish WHERE is_deleted=0 AND status='pending'") || 0),
      problems: Number(db.value("SELECT COUNT(*) AS c FROM qb_problem WHERE is_deleted=0 AND status='pending_review'") || 0),
    },
    problems: { approved: Number(db.value("SELECT COUNT(*) AS c FROM qb_problem WHERE is_deleted=0 AND status='approved'") || 0), total: Number(db.value('SELECT COUNT(*) AS c FROM qb_problem WHERE is_deleted=0') || 0) },
    contests: db.all("SELECT id, name, contest_type, start_date, registration_deadline FROM ct_contest WHERE is_deleted=0 AND status NOT IN ('archived') ORDER BY start_date LIMIT 5"),
    camps: db.all("SELECT id, name, camp_type, status, start_date, end_date FROM camp_camp WHERE is_deleted=0 AND status IN ('open','running') ORDER BY start_date LIMIT 5"),
    tasksDue: tasksDue.map((t) => ({ ...t, rate: t.total ? Number((t.done / t.total * 100).toFixed(1)) : 0 })),
    assessment: db.get(`SELECT COUNT(*) AS total, ROUND(AVG(final_total),2) AS avg FROM asm_record WHERE term_code=? AND is_deleted=0`,
      [db.value('SELECT term_code FROM asm_record WHERE is_deleted=0 GROUP BY term_code ORDER BY MAX(id) DESC LIMIT 1') || term]),
    unread: req.user.id ? Number(db.value('SELECT COUNT(*) AS c FROM ntf_message WHERE user_id=? AND is_read=0 AND is_deleted=0', [req.user.id]) || 0) : 0,
    recentAudit: db.all('SELECT username, action, resource, summary, created_at FROM sys_audit WHERE is_deleted=0 ORDER BY id DESC LIMIT 10'),
  });
}));

module.exports = router;
module.exports.TEMPLATES = TEMPLATES;
