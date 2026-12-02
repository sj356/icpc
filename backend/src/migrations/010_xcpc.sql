-- 010_xcpc.sql —— 模块 9「XCPC 比赛管理」（主题讨论 9，52 条回复收敛，v1.8）
-- 老师原表 FR-XCPC-001~007；讨论区逐条收敛结果见文件末尾「楼号溯源」。
-- 边界（4/10/49 楼）：只做 XCPC 系列赛（网络赛→区域赛→总决赛），队伍/队员复用 team_* 与 mem_*，
-- 训练与集训数据只读引用 trn_*/camp_*，不重建队伍、训练、报名三套底座。
-- 因此本迁移只建 XCPC 赛事域自有实体，不建 team/member/training 副本。

/* 1. 赛季：一年一季，串起网络赛、赛站、资格、档案 */
CREATE TABLE IF NOT EXISTS xc_season (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,              -- XCPC-2026
  name TEXT NOT NULL,                     -- 2026-2027 赛季
  term_code TEXT NOT NULL,                -- 与 trn_plan.term_code 同口径
  year INTEGER NOT NULL,
  level TEXT NOT NULL DEFAULT 'regional', -- net/regional/final（字典 xc_season_level）
  start_date TEXT, end_date TEXT,
  quota_total INTEGER NOT NULL DEFAULT 0, -- 本赛季总参赛名额
  status TEXT NOT NULL DEFAULT 'draft',   -- draft/running/closed（字典 xc_season_status）
  note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

/* 2. 网络预选赛（FR-XCPC-001）：赛程、平台、每校名额池（23 楼） */
CREATE TABLE IF NOT EXISTS xc_net (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  season_id INTEGER NOT NULL,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  platform TEXT,                          -- 比赛平台 / OJ
  contest_date TEXT,
  signup_start TEXT, signup_end TEXT,
  quota_per_school INTEGER NOT NULL DEFAULT 0,   -- 23 楼名额池
  rule_note TEXT,
  status TEXT NOT NULL DEFAULT 'draft',   -- draft/signup/running/scored/published（字典 xc_net_status）
  leaderboard_at TEXT,                    -- 最近一次榜单刷新（13/45 楼实时榜单）
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

/* 3. 网络赛报名队伍：审核、名额位、签到、违规（52/20 楼） */
CREATE TABLE IF NOT EXISTS xc_net_team (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  net_id INTEGER NOT NULL,
  team_id INTEGER,                        -- 引用 team_team.id，不复制队伍档案
  team_name TEXT NOT NULL,
  school TEXT,
  captain_name TEXT,
  member_count INTEGER NOT NULL DEFAULT 0,
  account TEXT,                           -- 参赛账号（7/20 楼账号分配）
  signup_at TEXT,
  review_status TEXT NOT NULL DEFAULT 'pending', -- pending/approved/rejected（字典 xc_review_status）
  review_note TEXT,
  quota_slot INTEGER NOT NULL DEFAULT 0,  -- 名额池占位，0=未占
  checked_in INTEGER NOT NULL DEFAULT 0,  -- 签到（52 楼）
  checkin_at TEXT,
  violation_type TEXT,                    -- 违规类型（字典 xc_violation_type）
  violation_note TEXT,
  rank_no INTEGER,
  seed_no INTEGER,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

/* 4. 预选赛成绩：手动录入 + 导入批次，复核申诉（13/20/31 楼；OJ 自动抓取暂缓） */
CREATE TABLE IF NOT EXISTS xc_net_score (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  net_id INTEGER NOT NULL,
  net_team_id INTEGER NOT NULL,
  solved INTEGER NOT NULL DEFAULT 0,
  penalty INTEGER NOT NULL DEFAULT 0,
  score REAL NOT NULL DEFAULT 0,
  rank_no INTEGER,
  source TEXT NOT NULL DEFAULT 'manual',  -- manual/import（字典 xc_score_source）
  import_batch TEXT,
  review_status TEXT NOT NULL DEFAULT 'none', -- none/pending/approved/rejected
  appeal_note TEXT,
  published INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_xc_net_score ON xc_net_score(net_id, net_team_id);

/* 5. 正赛资格评定（FR-XCPC-002）：加权、公示、异议、确认（4/13/27/29/32/41 楼） */
CREATE TABLE IF NOT EXISTS xc_qualify (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  season_id INTEGER NOT NULL,
  team_id INTEGER,
  team_name TEXT NOT NULL,
  net_score REAL NOT NULL DEFAULT 0,
  camp_score REAL NOT NULL DEFAULT 0,     -- 集训表现（出勤/模拟赛/多校排名）
  daily_score REAL NOT NULL DEFAULT 0,    -- 日常模拟赛
  weight_json TEXT,                       -- 当次权重快照（4 楼「规则可配置」）
  total_score REAL NOT NULL DEFAULT 0,
  rank_no INTEGER,
  status TEXT NOT NULL DEFAULT 'candidate', -- candidate/publicity/objection/confirmed/rejected
  publicity_start TEXT, publicity_end TEXT,
  objection_note TEXT,
  notify_at TEXT,                         -- 出线通知（44/52 楼）
  remark TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

/* 6. 赛站（FR-XCPC-003）：名额、难度、晋级线（37/45 楼） */
CREATE TABLE IF NOT EXISTS xc_site (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  season_id INTEGER NOT NULL,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  city TEXT, host TEXT,
  quota INTEGER NOT NULL DEFAULT 0,
  difficulty INTEGER NOT NULL DEFAULT 3,  -- 1~5
  cutline INTEGER,                        -- 晋级线（45 楼）
  contest_date TEXT,
  fee REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open',    -- open/full/closed（字典 xc_site_status）
  note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

/* 7. 赛站志愿与分配：志愿号 + 自动/人工 + 变更（4/9/37/52 楼） */
CREATE TABLE IF NOT EXISTS xc_site_alloc (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id INTEGER NOT NULL,
  qualify_id INTEGER NOT NULL,
  team_id INTEGER,
  team_name TEXT NOT NULL,
  pref_no INTEGER NOT NULL DEFAULT 1,     -- 1~3 志愿
  mode TEXT NOT NULL DEFAULT 'manual',    -- auto/manual
  status TEXT NOT NULL DEFAULT 'pref',    -- pref/allocated/confirmed/changed/cancelled
  alloc_note TEXT,
  change_reason TEXT,
  confirmed_at TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_xc_alloc ON xc_site_alloc(site_id, qualify_id);

/* 8. 参赛准备（FR-XCPC-004）：回执、材料、行程、住宿、费用；签证与报销审批暂缓 */
CREATE TABLE IF NOT EXISTS xc_prep (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  season_id INTEGER NOT NULL,
  team_id INTEGER,
  team_name TEXT NOT NULL,
  site_id INTEGER,
  receipt_status TEXT NOT NULL DEFAULT 'none', -- none/submitted/confirmed
  material_json TEXT,                     -- 材料清单与核验（21/28/37 楼）
  trip_json TEXT,                         -- 交通（26 楼行程协同）
  hotel_json TEXT,                        -- 住宿
  visa_status TEXT NOT NULL DEFAULT 'na', -- na/pending/done（43/17 楼：校内赛事一般无需签证）
  fee_amount REAL NOT NULL DEFAULT 0,     -- 只登记，不走报销审批（32/47 楼）
  fee_note TEXT,
  mobilize_at TEXT,                       -- 赛前动员（19/45 楼）
  risk_level TEXT NOT NULL DEFAULT 'low', -- low/mid/high（22 楼风险预警）
  risk_note TEXT,
  status TEXT NOT NULL DEFAULT 'preparing', -- preparing/ready/traveling/done（字典 xc_prep_status）
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

/* 9. 赛况跟踪（FR-XCPC-005）：榜单快照、异常、预警 */
CREATE TABLE IF NOT EXISTS xc_track (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  season_id INTEGER NOT NULL,
  team_id INTEGER,
  team_name TEXT NOT NULL,
  site_id INTEGER,
  stage TEXT NOT NULL DEFAULT 'official', -- warmup/official/onsite（字典 xc_track_stage）
  snapshot_at TEXT,
  solved INTEGER NOT NULL DEFAULT 0,
  penalty INTEGER NOT NULL DEFAULT 0,
  rank_no INTEGER,
  abnormal_type TEXT,                     -- 字典 xc_abnormal_type
  abnormal_note TEXT,
  warn_level TEXT NOT NULL DEFAULT 'none',-- none/info/warn/urgent
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

/* 10. 赛后复盘（FR-XCPC-005 后半）：总结、问题、经验、改进计划 */
CREATE TABLE IF NOT EXISTS xc_review (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  season_id INTEGER NOT NULL,
  team_id INTEGER,
  team_name TEXT NOT NULL,
  site_id INTEGER,
  summary TEXT,
  problems TEXT,
  lessons TEXT,
  next_plan TEXT,
  report_url TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

/* 11. 竞赛档案（FR-XCPC-006）：参赛记录 + 获奖证书电子存档与核验 */
CREATE TABLE IF NOT EXISTS xc_archive (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  season_id INTEGER NOT NULL,
  team_id INTEGER,
  team_name TEXT NOT NULL,
  member_names TEXT,
  site_id INTEGER,
  award_level TEXT,                       -- gold/silver/bronze/honor/none（字典 xc_award_level）
  award_name TEXT,
  cert_no TEXT,
  cert_url TEXT,
  cert_verified INTEGER NOT NULL DEFAULT 0,
  archive_year INTEGER,
  tags TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

/* 12. 赛事信息库与日历（FR-XCPC-007）：公告、赛站资料、规则、日历、经验 */
CREATE TABLE IF NOT EXISTS xc_info (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  season_id INTEGER,
  info_type TEXT NOT NULL DEFAULT 'notice', -- notice/rule/site/calendar/result（字典 xc_info_type）
  title TEXT NOT NULL,
  content TEXT,
  site_id INTEGER,
  publish_at TEXT,
  expire_at TEXT,
  pinned INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'published', -- draft/published/offline
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

/* 13. 参赛人员变更（22 楼）：换人、退赛、补位、换队长留档备查 */
CREATE TABLE IF NOT EXISTS xc_member_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  net_team_id INTEGER NOT NULL,
  change_type TEXT NOT NULL DEFAULT 'swap', -- join/leave/swap/captain（字典 xc_member_change）
  old_member TEXT,
  new_member TEXT,
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending',   -- pending/approved/rejected
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS ix_xc_net_season ON xc_net(season_id, status);
CREATE INDEX IF NOT EXISTS ix_xc_net_team_net ON xc_net_team(net_id, review_status);
CREATE INDEX IF NOT EXISTS ix_xc_net_team_team ON xc_net_team(team_id);
CREATE INDEX IF NOT EXISTS ix_xc_score_net ON xc_net_score(net_id, rank_no);
CREATE INDEX IF NOT EXISTS ix_xc_qual_season ON xc_qualify(season_id, status);
CREATE INDEX IF NOT EXISTS ix_xc_qual_team ON xc_qualify(team_id);
CREATE INDEX IF NOT EXISTS ix_xc_site_season ON xc_site(season_id, status);
CREATE INDEX IF NOT EXISTS ix_xc_alloc_site ON xc_site_alloc(site_id, status);
CREATE INDEX IF NOT EXISTS ix_xc_alloc_qual ON xc_site_alloc(qualify_id);
CREATE INDEX IF NOT EXISTS ix_xc_prep_season ON xc_prep(season_id, status);
CREATE INDEX IF NOT EXISTS ix_xc_prep_team ON xc_prep(team_id);
CREATE INDEX IF NOT EXISTS ix_xc_track_season ON xc_track(season_id, site_id);
CREATE INDEX IF NOT EXISTS ix_xc_track_team ON xc_track(team_id);
CREATE INDEX IF NOT EXISTS ix_xc_review_season ON xc_review(season_id);
CREATE INDEX IF NOT EXISTS ix_xc_archive_season ON xc_archive(season_id, award_level);
CREATE INDEX IF NOT EXISTS ix_xc_archive_team ON xc_archive(team_id);
CREATE INDEX IF NOT EXISTS ix_xc_info_season ON xc_info(season_id, info_type, status);
CREATE INDEX IF NOT EXISTS ix_xc_member_log_team ON xc_member_log(net_team_id, status);

-- 楼号溯源（学习通「9、XCPC比赛管理」52 条回复，时间倒序）：
-- 001 网络预选赛：1/6/7/9/13/17/18/20/23/28/29/31/34/36/38/41/44/45/46/52 楼
--   拆分赛程发布/监考/防作弊（1/13/45 楼）、名额池（23 楼）、成绩导入双模式（20/28/31 楼）、
--   实时榜单与复核申诉（13/45/52 楼）、签到与违规判罚（52 楼）、OJ 自动抓取暂缓（4/19/31 楼）
-- 002 正赛资格：4/13/18/27/29/32/41/45/52 楼 → 权重可配置、加权排序、候选与候补、
--   人工复核、公示异议期、出线通知、资格变更留痕
-- 003 赛站分配：4/9/18/26/28/37/38/45/52 楼 → 赛站名额、志愿填报、自动+人工双模式、
--   冲突校验、结果锁定与公示、赛站变更审批（自动算法可暂缓，37 楼）
-- 004 参赛准备：15/18/19/21/22/26/28/37/43/45/52 楼 → 回执、材料核验、行程协同、住宿、
--   物料、费用登记、动员；签证（43/17 楼）与报销审批（32/47 楼）暂缓
-- 005 比赛跟踪：1/4/13/19/21/22/26/45/47/52 楼 → 榜单快照、异常记录、赛时预警、赛后总结
-- 006 竞赛档案：4/11/16/21/22/26/31/40/45/52 楼 → 参赛记录、成绩、获奖荣誉、证书存档核验、检索导出
-- 007 竞赛信息库：4/19/21/22/25/28/38/45/52 楼 → 赛站资料、规则、历史成绩、日历、公告；
--   经验分享社区暂缓（45 楼）、数据可视化大屏暂缓（45/52 楼）
-- 新增：赛事通知推送（15/19/21/45 楼，复用 ntf_message）、赛事申诉（7/16/52 楼）、
--   获奖证书管理（11/16/22/40/52 楼）、人员变更（22 楼）、风险预警（22 楼）、
--   赛程日历（25/38 楼）；AI 预测/赛事直播暂缓（40 楼）
