/* ============================================================================
 * 009_team.sql —— 组队管理增强（队伍治理域 team_）
 * 来源：学习通《UML与软件工程建模》主题讨论 8「8、组队管理」38 条回复
 *       （老师给出 FR-TEAM-001~007：能力评估 / 组队建议 / 队伍组建 / 队伍档案 /
 *         组队训练管理 / 队伍调整 / 队伍排名；并要求「可添加新功能、修改功能名称、
 *         细化功能工作流、剔除功能或者列为暂缓实现」）
 *
 * 与本文件对应关系（括号内为讨论区楼号，逐条可回溯）：
 *  1  能力评估模型与固定权重      team_eval_model
 *                                （34/21/19/16 楼：把「算法基础、代码实现、Debug、
 *                                  专题短板」等维度与权重固定下来写成可配置模型，
 *                                  而不是每次口头约定）
 *  2  个人能力评估版本化          team_eval
 *                                （37/36/27/25/19/13/8 楼：改名「个人能力评估与能力模型 /
 *                                  个人能力画像」，要历史版本对比、成长趋势、能力标签、
 *                                  评估记录存档作为组队依据）
 *  3  客观数据 + 人工补录双轨     team_eval.auto_score / manual_score / final_score
 *                                （26/13/19 楼：由平时训练、模拟赛、校赛客观数据自动计算，
 *                                  同时支持教练与本人手动补录修正）
 *  4  队员个人信息维护            team_profile
 *                                （33 楼新增诉求「增加队员个人信息维护功能，方便组队时
 *                                  参考基础信息」；15/9 楼：意向分工、可参训时段）
 *  5  组队申请与在线审批链        team_apply
 *                                （15/36/33/9/2 楼：由学员发起组队申请、队长可依据个人赛
 *                                  实力排行推选、人数上限校验、锁定队伍信息、生成队伍编号）
 *  6  被邀请人在线确认            team_apply_confirm
 *                                （33/9/10 楼：邀请后队员要能接受/拒绝，双方确认后队伍成立）
 *  7  队伍动态调整两级审批        team_change
 *                                （34/27/16/12 楼：换人/退队/拆分/重组/换队长要走队长一审
 *                                  + 管理员二审，杜绝私自换队；调整记录留存）
 *  8  队伍档案快照                team_archive
 *                                （34/27/11/10 楼：改名「队伍档案管理」，归档成员构成、
 *                                  训练记录、竞赛成绩、目标赛事，支持查询与全周期留存）
 *  9  队伍排名批次与六维明细      team_rank_batch + team_rank
 *                                （34/27/16/5 楼：综合得分、竞赛成绩、刷题总量、正确率、
 *                                  团队稳定性、出勤率，并保留排名变化历史）
 * 10  参赛资格方案与人工调整留痕  team_qual + team_qual_item
 *                                （34/16/5 楼：按排名自动筛选高级赛事/外出赛参赛资格，
 *                                  允许人工微调并写明原因）
 * 11  组队建议补分维与盲区        ALTER team_recommend（plan_no/coverage/blind_gap/dim_scores）
 *                                （34/18/8/4 楼：给出多套备选方案、量化知识点覆盖率与
 *                                  剩余盲区、逐维理由展示；30/29/26/21/11/17/16/6/5/9 楼
 *                                  多次要求「性格匹配、协作默契度」暂缓二期）
 * 12  队伍主表扩展                ALTER team_team（apply_id/goal_contest/target_rank/
 *                                  locked/locked_at/stability/captain_mode）
 *                                （36 楼「锁定队伍信息」；34 楼「队伍目标与规划」；
 *                                  27 楼「团队稳定性」；33 楼「历史版本对比」）
 * 13  队员来源与技能标签          ALTER team_member（source/apply_id/skill_tags）
 *                                （33 楼组队时要看基础信息与擅长方向）
 *
 * 剔除与暂缓（讨论区共识，本文件不建表、在 README 4.11 与 /api/teamgov/defer 说明）：
 *  A  FR-TEAM-005「组队训练管理」训练任务/模拟赛/签到等实体功能全部剔除：
 *     与训练管理子系统（trn_task/trn_assignment/trn_checkin/trn_review）和集训子系统
 *     （camp_*、ms_*）重复，本域只做 team_id 归属查询看板（沿用主题 3 的
 *     GET /api/teams/:id/training）——14 楼「剔除与集训子系统重复的训练、比赛功能，
 *     保证子系统职责独立」，22/21 楼「首要问题：与集训子系统的边界划分」。
 *  B  FR-TEAM-002 的「性格匹配（MBTI）/协作默契度/AI 复杂算法自动打分」暂缓二期：
 *     30/29/26/21/11/17/16/6/5/9/44/24 楼点名，34 楼建议「列为暂缓实现」；
 *     MBTI 数据仍由模块 10 保存，但不参与一期组队打分。
 *  C  「自动抓取外校榜单/自动抓 OJ 数据」暂缓：与主题 7 的 33/50 楼同口径，
 *     一期用手动录入 + CSV 导入。
 *==========================================================================*/

/* ==================================== 1 能力评估模型（维度 + 固定权重，可配置可版本化） */
CREATE TABLE IF NOT EXISTS team_eval_model (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,                              -- 如「2025-2026 校队能力模型 v1」
  term_code TEXT,                                  -- 适用学期
  dims TEXT NOT NULL DEFAULT '[]',                 -- JSON [{code,label,weight,target}]，权重合计须为 1
  note TEXT,
  enabled INTEGER DEFAULT 1,                       -- 同一时刻只有一个启用模型给训练看板供分
  builtin INTEGER DEFAULT 0,
  created_by TEXT, created_at TEXT DEFAULT (datetime('now','localtime')),
  updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_teamevalmodel ON team_eval_model(name, term_code);

/* ==================================== 2 个人能力评估记录（版本化：历史对比 + 成长趋势 + 存档） */
CREATE TABLE IF NOT EXISTS team_eval (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL,
  term_code TEXT NOT NULL,
  version_no INTEGER NOT NULL,                     -- 同一学期内第几次评估（34 楼「保留历史版本」）
  model_id INTEGER,                                -- 依据的能力模型
  dims TEXT DEFAULT '{}',                          -- JSON 各维度原始分
  radar TEXT DEFAULT '{}',                         -- JSON 雷达图归一化数据（0~100）
  tags TEXT DEFAULT '[]',                          -- JSON 能力标签，如「图论强/DP 短板」（36 楼）
  auto_score REAL,                                 -- 客观数据自动计算分（26 楼）
  manual_score REAL,                               -- 教练/本人补录分（26/19 楼）
  final_score REAL,                                -- 加权后的综合分
  rating TEXT,                                     -- 能力评级（字典 team_eval_rating：A/B/C/D）
  solved_count INTEGER DEFAULT 0,
  accuracy REAL,                                   -- 正确率（0~1）
  weak_points TEXT DEFAULT '[]', strong_points TEXT DEFAULT '[]',
  data_from TEXT DEFAULT '{}',                     -- JSON 数据来源构成：训练/模拟赛/校赛/人工
  source TEXT DEFAULT 'auto',                      -- 字典 team_eval_source：auto/manual/mixed
  status TEXT DEFAULT 'draft',                     -- 字典 team_eval_status：draft 自评草稿/reviewed 教练已复核/archived 已存档
  reviewer TEXT, reviewed_at TEXT, review_note TEXT,
  note TEXT,
  created_by TEXT, created_at TEXT DEFAULT (datetime('now','localtime')),
  updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_teameval ON team_eval(member_id, term_code, version_no);
CREATE INDEX IF NOT EXISTS idx_teameval ON team_eval(term_code, status);

/* ==================================== 4 队员个人信息维护（组队时参考的基础信息，33 楼新增诉求） */
CREATE TABLE IF NOT EXISTS team_profile (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL,
  term_code TEXT NOT NULL,
  grade TEXT,                                      -- 年级，如 2024 级
  major TEXT,                                      -- 专业
  intent_role TEXT,                                -- 意向分工（字典 team_role：reader/coder/debugger…）
  time_slots TEXT DEFAULT '[]',                    -- JSON 可参训时段（33/15 楼「训练时间」）
  strengths TEXT, weaknesses TEXT,
  goal TEXT,                                       -- 个人竞赛目标（如「打进区域赛银」）
  mobile TEXT,                                     -- 联系方式（仅队长/管理员可见，见 privacy）
  privacy TEXT DEFAULT 'team',                     -- 字典 team_privacy：self 仅自己/team 本队/all 全协会
  filled_at TEXT,                                  -- 本人填写/更新时间
  note TEXT,
  created_by TEXT, created_at TEXT DEFAULT (datetime('now','localtime')),
  updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_teamprofile ON team_profile(member_id, term_code);
CREATE INDEX IF NOT EXISTS idx_teamprofile_role ON team_profile(intent_role);

/* ==================================== 5 组队申请与在线审批链（学员发起，15/36/33/2 楼） */
CREATE TABLE IF NOT EXISTS team_apply (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL,                              -- 组队申请编号 TM-A-0001
  team_id INTEGER,                                 -- 审核成立后回填正式队伍 id
  name TEXT,                                       -- 拟用队名
  team_type TEXT DEFAULT 'formal',                 -- 字典 team_type
  contest_type TEXT,                               -- 字典 contest_type
  camp_id INTEGER,                                 -- 若挂在某次集训/学期下
  term_code TEXT NOT NULL,
  applicant_member_id INTEGER NOT NULL,            -- 发起人（一般是队长候选人）
  captain_member_id INTEGER,                       -- 队长候选人（27 楼：可按个人赛实力排行推选）
  invite_members TEXT DEFAULT '[]',                -- JSON 拟邀请队员
  roles TEXT DEFAULT '{}',                         -- JSON 分工（读题手/代码手/思路推演）
  goal_contest TEXT,                               -- 目标赛事（34 楼「队伍目标与规划」）
  reason TEXT,                                     -- 组队理由 / 互补说明
  status TEXT DEFAULT 'pending',                   -- 字典 team_apply_status
  confirm_deadline TEXT,                           -- 邀请确认截止（过期作废）
  reviewer TEXT, reviewed_at TEXT, review_note TEXT, reject_reason TEXT,
  locked INTEGER DEFAULT 0, locked_at TEXT,        -- 36 楼：成立后锁定队伍信息
  created_by TEXT, created_at TEXT DEFAULT (datetime('now','localtime')),
  updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_teamapplycode ON team_apply(code);
CREATE INDEX IF NOT EXISTS idx_teamapply ON team_apply(term_code, status);
CREATE INDEX IF NOT EXISTS idx_teamapply_mem ON team_apply(applicant_member_id);

/* ==================================== 6 被邀请人在线确认流水（33/9/10 楼「队员确认入队」） */
CREATE TABLE IF NOT EXISTS team_apply_confirm (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  apply_id INTEGER NOT NULL,
  member_id INTEGER NOT NULL,
  seat INTEGER,                                    -- 拟占席位
  role TEXT,                                       -- 拟任分工
  status TEXT DEFAULT 'pending',                   -- 字典 team_confirm_status：pending/accepted/refused/expired
  confirmed_at TEXT, note TEXT,
  created_by TEXT, created_at TEXT DEFAULT (datetime('now','localtime')),
  updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_teamapplyconfirm ON team_apply_confirm(apply_id, member_id);

/* ==================================== 7 队伍动态调整两级审批（34/27/16 楼「队长一审 + 管理员二审」） */
CREATE TABLE IF NOT EXISTS team_change (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  change_no TEXT NOT NULL,                         -- 调整单号 TM-C-0001
  team_id INTEGER NOT NULL,
  type TEXT NOT NULL DEFAULT 'swap',               -- 字典 team_change_type：swap/leave/split/rebuild/captain
  from_members TEXT DEFAULT '[]',                  -- 调整前队员结构 JSON（34 楼「记录调整前后队员构成」）
  to_members TEXT DEFAULT '[]',                    -- 调整后队员结构 JSON
  applicant_member_id INTEGER,                     -- 申请人（队员本人或队长代提）
  reason TEXT NOT NULL,                            -- 调整原因（必填，34 楼）
  status TEXT DEFAULT 'pending',                   -- 字典 team_change_status
  captain_by TEXT, captain_at TEXT, captain_note TEXT,   -- 队长一审
  admin_by TEXT, admin_at TEXT, admin_note TEXT,          -- 管理员二审
  executed_at TEXT, exec_result TEXT,              -- 通过后实际执行结果 JSON
  created_by TEXT, created_at TEXT DEFAULT (datetime('now','localtime')),
  updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_teamchange ON team_change(change_no);
CREATE INDEX IF NOT EXISTS idx_teamchange ON team_change(team_id, status);

/* ==================================== 8 队伍档案快照（成员构成/训练记录/竞赛成绩/目标赛事，34/27 楼） */
CREATE TABLE IF NOT EXISTS team_archive (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  team_id INTEGER NOT NULL,
  term_code TEXT NOT NULL,
  version_no INTEGER DEFAULT 1,                    -- 档案版本（34 楼「保留历史版本」）
  snapshot_date TEXT,
  members TEXT DEFAULT '[]',                       -- JSON 成员构成快照
  train TEXT DEFAULT '{}',                         -- JSON 训练记录汇总（复用 trn_*，不另建一套）
  contest TEXT DEFAULT '{}',                       -- JSON 竞赛成绩（复用 ct_*/ms_*）
  rank TEXT DEFAULT '{}',                          -- JSON 当期排名快照
  goal_contest TEXT, target_rank TEXT,             -- 34 楼「队伍目标与规划」
  status TEXT DEFAULT 'draft',                     -- 字典 team_archive_status：draft/published/archived
  owner_member_id INTEGER,                         -- 档案责任人（默认队长）
  note TEXT,
  created_by TEXT, created_at TEXT DEFAULT (datetime('now','localtime')),
  updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_teamarchive ON team_archive(team_id, term_code, version_no);
CREATE INDEX IF NOT EXISTS idx_teamarchive_st ON team_archive(status);

/* ==================================== 9 队伍排名计算批次（34/5 楼「排名变化历史」的载体） */
CREATE TABLE IF NOT EXISTS team_rank_batch (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  term_code TEXT NOT NULL,
  batch_no INTEGER NOT NULL,                       -- 第几次排名计算（同一学期唯一）
  computed_at TEXT DEFAULT (datetime('now','localtime')),
  computed_by TEXT,
  weights TEXT DEFAULT '{}',                       -- JSON 本次使用的六维权重
  note TEXT,
  created_by TEXT, created_at TEXT DEFAULT (datetime('now','localtime')),
  updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_teamrankbatch ON team_rank_batch(term_code, batch_no);

/* ==================================== 9b 队伍排名明细（综合得分/竞赛/刷题/正确率/稳定性/出勤） */
CREATE TABLE IF NOT EXISTS team_rank (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id INTEGER NOT NULL,
  team_id INTEGER NOT NULL,
  rank_no INTEGER,
  prev_rank_no INTEGER,                            -- 上一批次名次（34 楼「排名变化」）
  delta INTEGER,                                   -- 名次升降（正数=上升）
  score_total REAL,
  parts TEXT DEFAULT '{}',                         -- JSON 六维得分构成
  solved INTEGER DEFAULT 0, accuracy REAL, contest_score REAL,
  stability REAL,                                  -- 团队稳定性（近 N 学期成员不变比例）
  attendance REAL,                                 -- 出勤率（复用 trn_checkin/camp_attendance）
  note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_teamrank ON team_rank(batch_id, team_id);
CREATE INDEX IF NOT EXISTS idx_teamrank ON team_rank(team_id);

/* ==================================== 10 参赛资格方案（按排名自动筛选，34/16/5 楼） */
CREATE TABLE IF NOT EXISTS team_qual (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_type TEXT NOT NULL DEFAULT 'ct_contest',  -- 字典 team_qual_target：ct_contest/ms_round/camp/other
  target_id INTEGER,                               -- 关联对象 id
  target_name TEXT,                                -- 赛事名称快照（如「25 年 CCPC 女生赛」）
  term_code TEXT NOT NULL,
  rank_batch_id INTEGER,                           -- 依据的排名批次
  cutoff_count INTEGER DEFAULT 3,                  -- 自动取前 N 队
  mode TEXT DEFAULT 'auto',                        -- 字典 team_qual_mode：auto/manual
  status TEXT DEFAULT 'draft',                     -- 字典 team_qual_status：draft/published/appeal/locked
  published_by TEXT, published_at TEXT,
  note TEXT,
  created_by TEXT, created_at TEXT DEFAULT (datetime('now','localtime')),
  updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_teamqual ON team_qual(target_type, target_id, term_code);

/* ==================================== 10b 资格名单明细（自动判定 + 人工调整留痕，34 楼） */
CREATE TABLE IF NOT EXISTS team_qual_item (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  qual_id INTEGER NOT NULL,
  team_id INTEGER NOT NULL,
  rank_no INTEGER,
  auto_result TEXT,                                -- 自动判定（字典 team_qual_result）
  final_result TEXT,                               -- 最终结果（人工调整后）
  adjust_reason TEXT, operator TEXT, operated_at TEXT,
  confirmed_at TEXT,                               -- 队伍确认时间
  note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_teamqualitem ON team_qual_item(qual_id, team_id);

/* ==================================== 11 组队建议：备选方案 + 知识点覆盖率 + 剩余盲区 + 逐维理由 */
ALTER TABLE team_recommend ADD COLUMN plan_no TEXT;                    -- 方案编号，如「方案 A/方案 B」（18 楼「给出多套备选」）
ALTER TABLE team_recommend ADD COLUMN coverage REAL;                   -- 组合知识点覆盖率 0~1
ALTER TABLE team_recommend ADD COLUMN blind_gap TEXT DEFAULT '[]';     -- 剩余知识盲区 JSON
ALTER TABLE team_recommend ADD COLUMN dim_scores TEXT DEFAULT '{}';    -- 逐维得分与权重 JSON（展示依据）
ALTER TABLE team_recommend ADD COLUMN manual_adjusted INTEGER DEFAULT 0; -- 是否被人工调整（15/19 楼「推荐不强制」）
ALTER TABLE team_recommend ADD COLUMN adjust_reason TEXT;
ALTER TABLE team_recommend ADD COLUMN status TEXT DEFAULT 'pending';   -- 字典 team_recommend_status

/* ==================================== 12 队伍主表：申请来源 / 目标 / 锁定 / 稳定性 / 队长产生方式 */
ALTER TABLE team_team ADD COLUMN apply_id INTEGER;                     -- 由哪条组队申请成立
ALTER TABLE team_team ADD COLUMN goal_contest TEXT;                    -- 目标赛事（34 楼）
ALTER TABLE team_team ADD COLUMN target_rank TEXT;                     -- 预期名次/奖牌目标
ALTER TABLE team_team ADD COLUMN locked INTEGER DEFAULT 0;             -- 1=队伍信息已锁定，改队需走调整单（36 楼）
ALTER TABLE team_team ADD COLUMN locked_at TEXT;
ALTER TABLE team_team ADD COLUMN stability REAL;                       -- 团队稳定性指数（34 楼排名维度）
ALTER TABLE team_team ADD COLUMN captain_mode TEXT;                    -- 字典 team_captain_mode：elect 推选 / assign 教练指定 / apply 申请人自任

/* ==================================== 13 队员：入队来源与技能标签（33 楼「参考基础信息」） */
ALTER TABLE team_member ADD COLUMN source TEXT DEFAULT 'direct';       -- 字典 team_member_source：direct 直接添加 / apply 组队申请 / rule 分组规则 / camp 集训调剂
ALTER TABLE team_member ADD COLUMN apply_id INTEGER;
ALTER TABLE team_member ADD COLUMN skill_tags TEXT DEFAULT '[]';       -- JSON 擅长方向标签
