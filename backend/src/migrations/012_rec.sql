-- 012_rec.sql —— 模块 11「个性化训练推荐」（主题讨论 11，46 条回复收敛，v1.10）
-- 老师原表四项（能力画像 / 薄弱点识别 / 智能推荐 / 学习路径规划）全部保留，
-- 按讨论区收敛为 8 项能力 + 1 个只读边界视图。
--
-- 讨论区共识：
--   1) 四项原功能构成完整链路：数据生成画像 → 画像识别薄弱点 → 薄弱点驱动推荐 → 推荐聚合为路径，
--      全部保留，不做删减（14/37/40 楼）。
--   2) 画像不单独采集数据，完全复用训练、题库、竞赛域既有数据，雷达图维度对齐题库知识点分类，
--      保证口径一致（14/20/30 楼）。
--   3) 推荐规则化优先：以「规则 + 教练审核」为主，深度学习/协同过滤/神经网络推荐、全自动路径生成
--      一律列为暂缓，数据不足时降级为人工推荐（1/11/15/18/19/22/23/29/42 楼）。
--   4) 推荐必须可解释：每条推荐给出理由、薄弱点依据与难度梯度，支持换题、跳过、反馈、一键加入训练
--      （15/19/26/27/42 楼）。
--   5) 新增刚需：错题归因、训练闭环、推荐记录、阶段测评（1/2/11/15/19/22/33/42 楼）。
--   6) 成绩与推荐均属个人数据，队员默认只看自己，教练/队长按范围查看，不做社交排名对比（1 楼）。
--
-- 因此本迁移只建推荐域自有实体；会员、队伍、训练、集训、题库、赛事、画像（pf_*）一律只读引用。

/* 1. 推荐规则：把「可解释规则」变成可配置项（1/15/19/23/42 楼：不写死阈值） */
CREATE TABLE IF NOT EXISTS rec_rule (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,                -- WEAK_ACC / WEAK_STREAK / BATCH_SIZE / COOLDOWN / DIFF_STEP
  name TEXT NOT NULL,
  rule_type TEXT NOT NULL DEFAULT 'weak',   -- weak/difficulty/batch/cooldown（字典 rec_rule_type）
  threshold REAL NOT NULL DEFAULT 0,        -- 正确率下限、连续错题数、单批上限等
  params_json TEXT NOT NULL DEFAULT '{}',   -- 扩展参数：难度阶梯、权重、冷却天数
  scope TEXT NOT NULL DEFAULT 'global',     -- global/term
  term_code TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  remark TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

/* 2. 多维能力画像：版本化留存，支持历史对比（13/19/20/21/31/34 楼） */
CREATE TABLE IF NOT EXISTS rec_profile (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL,
  term_code TEXT,
  version_no INTEGER NOT NULL DEFAULT 1,    -- 同一学期内的画像版本号
  dims_json TEXT NOT NULL DEFAULT '{}',     -- 知识点维度明细 {名称:{id,mastery,solved,submit}}
  scores_json TEXT NOT NULL DEFAULT '{}',   -- 五维综合分：knowledge/speed/stability/contest/coverage
  overall REAL NOT NULL DEFAULT 0,          -- 综合掌握度
  rating TEXT,
  solved_count INTEGER NOT NULL DEFAULT 0,
  weak_count INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'auto',      -- auto/manual（字典 rec_profile_source）
  period TEXT,                              -- 统计周期 YYYY-MM
  prev_id INTEGER,                          -- 上一版本，形成链
  note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

/* 3. 薄弱点：识别 + 分级 + 动态追踪 + 教练校准（5/6/10/13/16/17/22/25/26/29/34/41 楼） */
CREATE TABLE IF NOT EXISTS rec_weak (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL,
  term_code TEXT,
  knowledge_id INTEGER,
  knowledge_name TEXT NOT NULL,
  weak_type TEXT NOT NULL DEFAULT 'unknown',-- unknown=完全不会 / slow=会但慢 / slip=易踩坑（字典 rec_weak_type）
  level TEXT NOT NULL DEFAULT 'watch',      -- urgent/consolidate/watch（字典 rec_weak_level）
  mastery REAL NOT NULL DEFAULT 0,
  evidence_json TEXT NOT NULL DEFAULT '{}', -- 触发证据：正确率、连续错题、耗时、失误分布
  rule_code TEXT,                           -- 命中的规则
  status TEXT NOT NULL DEFAULT 'open',      -- open/tracking/improved/closed（字典 rec_weak_status）
  first_found_at TEXT, last_hit_at TEXT,
  hit_count INTEGER NOT NULL DEFAULT 1,
  improve_rate REAL NOT NULL DEFAULT 0,     -- 追踪期内掌握度提升
  manual INTEGER NOT NULL DEFAULT 0,        -- 1=教练人工补充/修正（13/29 楼）
  calibrator TEXT, calibrate_note TEXT,
  closed_at TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

/* 4. 错题归因：归类、归因、复盘（1/9/15/16/33/42 楼） */
CREATE TABLE IF NOT EXISTS rec_wrong (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL,
  problem_id INTEGER,
  knowledge_id INTEGER,
  cause TEXT NOT NULL DEFAULT 'concept',    -- concept/careless/method/timeout（字典 rec_wrong_cause）
  source TEXT NOT NULL DEFAULT 'train',     -- train/contest/mock（字典 rec_wrong_source）
  wrong_at TEXT,
  accuracy_before REAL,                     -- 该知识点错前正确率
  reviewed INTEGER NOT NULL DEFAULT 0,      -- 是否已复盘
  review_note TEXT,
  item_id INTEGER,                          -- 关联推荐明细（可空）
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

/* 5. 推荐批次：一次生成一个题单，教练审核后发布（9/15/19/23 楼） */
CREATE TABLE IF NOT EXISTS rec_batch (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,                -- REC-2026-0001
  member_id INTEGER NOT NULL,
  term_code TEXT,
  batch_type TEXT NOT NULL DEFAULT 'weak',  -- weak/fill/daily/weekly（字典 rec_batch_type）
  title TEXT NOT NULL,
  rule_json TEXT NOT NULL DEFAULT '{}',     -- 生成时的规则快照，保证可追溯
  item_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft',     -- draft/pending/approved/published/archived（字典 rec_batch_status）
  auditor TEXT, audit_note TEXT, audited_at TEXT,
  published_at TEXT,
  start_date TEXT, end_date TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

/* 6. 推荐明细：可解释理由、难度梯度、换题/跳过/反馈/一键加入训练（15/19/26/27/42 楼） */
CREATE TABLE IF NOT EXISTS rec_item (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id INTEGER NOT NULL,
  member_id INTEGER NOT NULL,
  problem_id INTEGER,
  knowledge_id INTEGER,
  difficulty TEXT,
  rank_no INTEGER NOT NULL DEFAULT 0,
  reason TEXT,                              -- 推荐理由，必须可读
  score REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'unseen',    -- unseen/adopted/skipped/done（字典 rec_item_status）
  feedback TEXT,                            -- hard/fit/easy（字典 rec_feedback，2 楼新增反馈）
  feedback_note TEXT,
  adopted_task_id INTEGER,                  -- 一键加入训练任务后回填（26 楼）
  done_at TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

/* 7. 学习路径：阶段化路线图 + 阶段性目标（4/13/19/22/23/26/27/31/42 楼） */
CREATE TABLE IF NOT EXISTS rec_path (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,                -- PATH-2026-0001
  member_id INTEGER NOT NULL,
  term_code TEXT,
  name TEXT NOT NULL,
  stage_key TEXT NOT NULL DEFAULT 'beginner', -- beginner/advanced/sprint（字典 rec_stage_key）
  goal TEXT,
  start_date TEXT, end_date TEXT,
  status TEXT NOT NULL DEFAULT 'draft',     -- draft/running/finished/paused（字典 rec_path_status）
  progress REAL NOT NULL DEFAULT 0,
  mentor TEXT,                              -- 指导教练
  remark TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

/* 8. 路径阶段：目标、专题、题量指标、里程碑、达成度（19/23/27 楼） */
CREATE TABLE IF NOT EXISTS rec_path_stage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path_id INTEGER NOT NULL,
  seq INTEGER NOT NULL DEFAULT 1,
  name TEXT NOT NULL,
  goal TEXT,
  topics_json TEXT NOT NULL DEFAULT '[]',
  target_count INTEGER NOT NULL DEFAULT 0,
  done_count INTEGER NOT NULL DEFAULT 0,
  milestone_date TEXT,
  status TEXT NOT NULL DEFAULT 'pending',   -- pending/running/done/skipped（字典 rec_stage_status）
  achievement REAL NOT NULL DEFAULT 0,
  remark TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

/* 9. 效果复盘：训练闭环的收口，正确率与画像变化（1/15/19/22/33/42 楼） */
CREATE TABLE IF NOT EXISTS rec_review (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL,
  path_id INTEGER,
  period_start TEXT, period_end TEXT,
  done_count INTEGER NOT NULL DEFAULT 0,
  correct_rate_before REAL, correct_rate_after REAL,
  weak_improved INTEGER NOT NULL DEFAULT 0,
  weak_new INTEGER NOT NULL DEFAULT 0,
  overall_before REAL, overall_after REAL,
  conclusion TEXT NOT NULL DEFAULT 'flat',  -- improved/flat/regressed（字典 rec_review_conclusion）
  summary TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

/* 10. 阶段测评：定期检验阶段目标达成（1/15/19/42 楼） */
CREATE TABLE IF NOT EXISTS rec_exam (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,                -- EXAM-2026-0001
  name TEXT NOT NULL,
  exam_type TEXT NOT NULL DEFAULT 'stage',  -- stage/term/mock（字典 rec_exam_type）
  term_code TEXT,
  exam_date TEXT,
  knowledge_ids TEXT,                       -- 逗号分隔的知识点 id
  quota INTEGER NOT NULL DEFAULT 0,
  avg_score REAL NOT NULL DEFAULT 0,
  pass_rate REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'planning',  -- planning/ongoing/finished（字典 rec_exam_status）
  report_note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

/* 11. 测评参与人与达成度（1/42 楼） */
CREATE TABLE IF NOT EXISTS rec_exam_member (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  exam_id INTEGER NOT NULL,
  member_id INTEGER NOT NULL,
  score REAL NOT NULL DEFAULT 0,
  solved INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  pass INTEGER NOT NULL DEFAULT 0,
  rank_no INTEGER,
  achievement REAL NOT NULL DEFAULT 0,
  comment TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

/* ------------------------------------------------------------ 索引 */
CREATE INDEX IF NOT EXISTS idx_rec_profile_member ON rec_profile(member_id, term_code, version_no);
CREATE INDEX IF NOT EXISTS idx_rec_weak_member ON rec_weak(member_id, status, level);
CREATE INDEX IF NOT EXISTS idx_rec_weak_knowledge ON rec_weak(knowledge_id);
CREATE INDEX IF NOT EXISTS idx_rec_wrong_member ON rec_wrong(member_id, cause);
CREATE INDEX IF NOT EXISTS idx_rec_wrong_problem ON rec_wrong(problem_id);
CREATE INDEX IF NOT EXISTS idx_rec_batch_member ON rec_batch(member_id, status);
CREATE INDEX IF NOT EXISTS idx_rec_batch_code ON rec_batch(code);
CREATE INDEX IF NOT EXISTS idx_rec_item_batch ON rec_item(batch_id, rank_no);
CREATE INDEX IF NOT EXISTS idx_rec_item_member ON rec_item(member_id, status);
CREATE INDEX IF NOT EXISTS idx_rec_item_problem ON rec_item(problem_id);
CREATE INDEX IF NOT EXISTS idx_rec_path_member ON rec_path(member_id, status);
CREATE INDEX IF NOT EXISTS idx_rec_stage_path ON rec_path_stage(path_id, seq);
CREATE INDEX IF NOT EXISTS idx_rec_review_member ON rec_review(member_id, period_end);
CREATE INDEX IF NOT EXISTS idx_rec_exam_status ON rec_exam(status, exam_date);
CREATE INDEX IF NOT EXISTS idx_rec_exam_member ON rec_exam_member(exam_id, member_id);
CREATE INDEX IF NOT EXISTS idx_rec_rule_type ON rec_rule(rule_type, enabled);
