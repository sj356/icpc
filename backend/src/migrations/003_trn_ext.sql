/* ============================================================================
 * 003_trn_ext.sql —— 训练管理子系统增强（来源：学习通《UML与软件工程建模》
 * 主题讨论 3「训练管理子系统」49 条回复的共识清单）
 *
 *  1  训练阶段管理        trn_stage + trn_task.stage_id           （38/49 楼）
 *  2  落后预警与提醒      trn_alert_rule / trn_alert              （40/49 楼，新增呼声第一）
 *  3  补卡申请与审批      trn_checkin 增列 + 打卡内容结构化        （20/49 楼）
 *  4  训练复盘与总结      trn_review                              （21/49 楼）
 *  5  任务模板复用/定时下发 trn_task_template + trn_task 增列      （10/49 楼）
 *  6  个人训练规划        trn_personal_plan                       （39/49 楼，AI 部分暂缓）
 *  7  训练梯队维度        mem_member.tier + trn_task.tier         （8/49 楼）
 *  8  训练资源库          trn_resource                            （12/49 楼）
 *  9  训练积分权重可配    trn_point_rule / trn_point              （第35楼 20/30/30/20）
 * 10  队伍合练维度       trn_task.team_id（role 复用 team_member）（14/49 楼）
 * 11  观察会员转正打通    无新表，assessment 侧只读汇总 + 建议落库 mem_change
 * 12  训练报表补齐        无新表，report.js 增加阶段/梯队两个模板
 *
 * 与讨论区一致的暂缓项：外部 OJ 自动同步（46/49 楼提及且以暂缓为主，
 * 一期用 trn_score 手动录入 + 教练核验）、AI 自动生成训练方案（15/49 楼）、
 * 自研判题引擎、训练社交 PK 榜。
 * ==========================================================================*/

/* ---------------------------------------------------- 1 训练阶段（计划下再分层） */
CREATE TABLE IF NOT EXISTS trn_stage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id INTEGER NOT NULL, name TEXT NOT NULL, code TEXT,
  stage_type TEXT DEFAULT 'basic',                 -- basic基础/advance强化/sprint冲刺/adjust调整/custom自定义
  start_date TEXT, end_date TEXT, goal TEXT, require_note TEXT,
  target_count INTEGER DEFAULT 0, prev_stage_id INTEGER,
  status TEXT DEFAULT 'active',                    -- active进行中/paused暂停/archived已归档
  sort INTEGER DEFAULT 0,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_stage_plan ON trn_stage(plan_id, status);

ALTER TABLE trn_task ADD COLUMN stage_id INTEGER;               -- 归属训练阶段
ALTER TABLE trn_task ADD COLUMN tier TEXT;                      -- 面向梯队（功能点 7）
ALTER TABLE trn_task ADD COLUMN team_id INTEGER;                -- 队伍合练任务（功能点 10）
ALTER TABLE trn_task ADD COLUMN template_id INTEGER;            -- 由哪个模板生成（功能点 5）
ALTER TABLE trn_task ADD COLUMN publish_at TEXT;                -- 定时下发时间（功能点 5）
ALTER TABLE trn_task ADD COLUMN weight INTEGER DEFAULT 1;       -- 任务权重，算训练积分用

/* ---------------------------------------------------- 7 会员梯队 */
ALTER TABLE mem_member ADD COLUMN tier TEXT DEFAULT 'rookie';   -- main主力/second二队/backup梯队/rookie新秀/honor荣誉

/* ---------------------------------------------------- 2 落后预警与提醒 */
CREATE TABLE IF NOT EXISTS trn_alert_rule (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  rule_type TEXT NOT NULL,                         -- deadline_near临近截止/overdue已逾期/inactive长期未练/stage_lag阶段进度滞后
  threshold INTEGER DEFAULT 2,                     -- 单位随 rule_type：天 / 天 / 天 / 完成率%
  dept_id INTEGER, tier TEXT, member_ids TEXT,      -- 生效范围（JSON 数组）
  to_member INTEGER DEFAULT 1, to_coach INTEGER DEFAULT 1,
  enabled INTEGER DEFAULT 1, last_run_at TEXT, remark TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS trn_alert (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rule_id INTEGER, member_id INTEGER NOT NULL, task_id INTEGER, stage_id INTEGER,
  alert_type TEXT NOT NULL, level TEXT DEFAULT 'warn',          -- info/warn/danger
  content TEXT, snapshot TEXT,                                   -- 触发时的关键数字（JSON）
  status TEXT DEFAULT 'open',                                    -- open/handled/ignored
  handled_by TEXT, handled_at TEXT, handle_note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_alert_member ON trn_alert(member_id, status);

/* ---------------------------------------------------- 3 补卡申请与打卡内容结构化 */
ALTER TABLE trn_checkin ADD COLUMN apply_status TEXT DEFAULT 'none';  -- none/pending/approved/rejected
ALTER TABLE trn_checkin ADD COLUMN apply_reason TEXT;
ALTER TABLE trn_checkin ADD COLUMN apply_at TEXT;
ALTER TABLE trn_checkin ADD COLUMN approver TEXT;
ALTER TABLE trn_checkin ADD COLUMN approve_at TEXT;
ALTER TABLE trn_checkin ADD COLUMN approve_note TEXT;
ALTER TABLE trn_checkin ADD COLUMN want_status TEXT;   -- 申请补成什么状态：present/leave/late
ALTER TABLE trn_checkin ADD COLUMN duration_min INTEGER DEFAULT 0;    -- 本次训练时长（分钟）
ALTER TABLE trn_checkin ADD COLUMN solved_count INTEGER;              -- 完成题数
ALTER TABLE trn_checkin ADD COLUMN problem_note TEXT;                 -- 遇到的问题

/* ---------------------------------------------------- 4 训练复盘与总结 */
CREATE TABLE IF NOT EXISTS trn_review (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL,
  kind TEXT DEFAULT 'task',                        -- task任务/stage阶段/mockpaper模拟赛/contest赛事/self自主
  task_id INTEGER, stage_id INTEGER, mock_paper_id INTEGER, contest_id INTEGER,
  title TEXT NOT NULL, content TEXT,               -- 完成情况与收获
  mistakes TEXT, improvements TEXT,                -- 失误原因 / 改进措施
  knowledge_ids TEXT, problem_ids TEXT,            -- 关联知识点与题目（JSON 数组）
  hours REAL DEFAULT 0, status TEXT DEFAULT 'submitted',   -- submitted草稿? /submitted/reviewed
  coach_note TEXT, coach_member_id INTEGER, reviewed_at TEXT, like_count INTEGER DEFAULT 0,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_review_member ON trn_review(member_id, kind);

/* ---------------------------------------------------- 5 训练任务模板 */
CREATE TABLE IF NOT EXISTS trn_task_template (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, code TEXT, task_type TEXT DEFAULT 'daily',
  duration_days INTEGER DEFAULT 7, description TEXT,
  items TEXT,                                      -- JSON：[{problem_id,knowledge_id,required,sort}]
  scope_dept_id INTEGER, tier TEXT, use_count INTEGER DEFAULT 0,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);

/* ---------------------------------------------------- 6 个人训练规划（会员自定 + 教练审核 + 留痕） */
CREATE TABLE IF NOT EXISTS trn_personal_plan (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL, week_start TEXT NOT NULL,
  target_count INTEGER DEFAULT 0, hour_count INTEGER DEFAULT 0,
  knowledge_ids TEXT, goal TEXT, note TEXT,
  status TEXT DEFAULT 'draft',                     -- draft草稿/submitted待教练看/approved已通过/rejected被打回
  coach_note TEXT, coach_member_id INTEGER, reviewed_at TEXT,
  revision INTEGER DEFAULT 1, prev_snapshot TEXT,  -- 每次修改前的整份快照，做「修改留痕」
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_personal_plan ON trn_personal_plan(member_id, week_start);

/* ---------------------------------------------------- 8 训练资源库 */
CREATE TABLE IF NOT EXISTS trn_resource (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, code TEXT,
  res_type TEXT DEFAULT 'doc',                     -- doc讲义/template代码模板/video录屏/link题单链接/note题解
  url TEXT, attach_id INTEGER, description TEXT,
  knowledge_id INTEGER, stage_id INTEGER, task_id INTEGER,
  visibility TEXT DEFAULT 'all',                   -- all全体/formal正式会员/internal内部
  download_count INTEGER DEFAULT 0, recommended_for TEXT,       -- 推荐梯队（JSON 数组）
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_resource_knowledge ON trn_resource(knowledge_id, res_type);

/* ---------------------------------------------------- 9 训练积分：权重可配 + 结算留档 */
CREATE TABLE IF NOT EXISTS trn_point_rule (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, period TEXT,
  w_attend INTEGER DEFAULT 20, w_task INTEGER DEFAULT 30, w_contest INTEGER DEFAULT 30, w_test INTEGER DEFAULT 20,
  enabled INTEGER DEFAULT 1, note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS trn_point (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL, period TEXT NOT NULL, rule_id INTEGER,
  attend_point REAL DEFAULT 0, task_point REAL DEFAULT 0, contest_point REAL DEFAULT 0, test_point REAL DEFAULT 0,
  total REAL DEFAULT 0, detail TEXT,
  calc_at TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_point ON trn_point(member_id, period);

