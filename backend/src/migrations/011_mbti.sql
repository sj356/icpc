-- 011_mbti.sql —— 模块 10「MBTI 管理」（主题讨论 10，44 条回复收敛，v1.9）
-- 老师原表三项（MBTI测试集成 / 性格档案 / 组队参考）全部保留并改名，收敛为 8 项能力 + 1 个只读边界视图。
-- 讨论区共识（2/3/4/5/10/11/13/15/17/18/22/23/26/27/32/38/39 楼）：
--   1) 子系统整体降级为「性格与协作偏好管理」，MBTI 只是可选工具之一（11/19/32 楼）；
--   2) 所有结果均为参考性质，不进入考核、不作奖惩、不与参赛资格硬挂钩（11/17/23 楼）；
--   3) 性格详情属个人敏感信息，本人可见，队长/教练默认只看类型结论（11/23/26/38 楼）。
-- 因此本迁移只建 MBTI 域自有实体；队伍、队员、训练、集训一律只读引用既有域，不建副本。

/* 1. 测评模型：量表与版本（32 楼「便于后续扩展其他性格模型」） */
CREATE TABLE IF NOT EXISTS mb_model (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,               -- MBTI-S / MBTI-STD
  name TEXT NOT NULL,                      -- MBTI 简化版（68 题）
  version TEXT NOT NULL DEFAULT 'v1',
  source_note TEXT,                        -- 量表来源说明（23 楼：标准量表/简化版必须写明）
  dimension_json TEXT NOT NULL DEFAULT '{}', -- 四维定义 E/I、S/N、T/F、J/P
  question_count INTEGER NOT NULL DEFAULT 0,
  est_minutes INTEGER NOT NULL DEFAULT 15,
  status TEXT NOT NULL DEFAULT 'draft',    -- draft/published/archived（字典 mb_model_status）
  note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

/* 2. 题库：维度、题干、选项计分（3 楼内置标准题库） */
CREATE TABLE IF NOT EXISTS mb_question (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  model_id INTEGER NOT NULL,
  seq INTEGER NOT NULL DEFAULT 0,
  dimension TEXT NOT NULL,                 -- EI/SN/TF/JP（字典 mb_dimension）
  stem TEXT NOT NULL,
  options_json TEXT NOT NULL DEFAULT '[]', -- [{key,label,score}]
  reverse INTEGER NOT NULL DEFAULT 0,      -- 反向计分题
  status TEXT NOT NULL DEFAULT 'active',   -- active/disabled
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

/* 3. 知情同意与可见性（11/26/38 楼：自愿、可跳过、结果保密） */
CREATE TABLE IF NOT EXISTS mb_consent (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL,
  model_id INTEGER,
  agreed INTEGER NOT NULL DEFAULT 0,       -- 1=已签署知情同意
  agreed_at TEXT,
  visibility TEXT NOT NULL DEFAULT 'self', -- self/team/coach/all（字典 mb_visibility）
  allow_team_view INTEGER NOT NULL DEFAULT 0,
  skip_reason TEXT,                        -- 选择不参加时的说明（可空）
  valid_until TEXT,                        -- 结果有效期（11 楼）
  note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

/* 4. 测评记录：开始、暂存、提交、重测冷却（5/13/18 楼） */
CREATE TABLE IF NOT EXISTS mb_test (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL,
  model_id INTEGER NOT NULL,
  term_code TEXT,
  status TEXT NOT NULL DEFAULT 'draft',    -- draft/submitted/scored/void（字典 mb_test_status）
  source TEXT NOT NULL DEFAULT 'self',     -- self/coach/import（字典 mb_test_source）
  started_at TEXT, submitted_at TEXT, scored_at TEXT,
  duration_sec INTEGER NOT NULL DEFAULT 0,
  answered INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  batch TEXT,                              -- 教练批量组织批次
  void_reason TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

/* 5. 答题明细：逐题留痕，支持中断续答（13/18 楼） */
CREATE TABLE IF NOT EXISTS mb_answer (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  test_id INTEGER NOT NULL,
  question_id INTEGER NOT NULL,
  choice TEXT,
  score INTEGER NOT NULL DEFAULT 0,
  answered_at TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  UNIQUE (test_id, question_id)
);

/* 6. 测评结果：四维得分 + 类型 + 标准化解读（3/15/33 楼） */
CREATE TABLE IF NOT EXISTS mb_result (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  test_id INTEGER NOT NULL UNIQUE,
  member_id INTEGER NOT NULL,
  model_id INTEGER NOT NULL,
  type_code TEXT NOT NULL,                 -- INTJ / ENFP ...
  dim_json TEXT NOT NULL DEFAULT '{}',     -- {E:12,I:8,...}
  strength_json TEXT NOT NULL DEFAULT '{}',-- 各维倾向强度
  confidence REAL NOT NULL DEFAULT 0,      -- 作答完整度/一致性置信
  summary TEXT,                            -- 标准化解读
  source TEXT NOT NULL DEFAULT 'self',
  is_current INTEGER NOT NULL DEFAULT 1,   -- 仅最新一次为当前结果（23 楼重测历史）
  valid_until TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

/* 7. 个人性格档案：一人一档，类型 + 特质 + 优劣势 + 成长建议（15/22 楼） */
CREATE TABLE IF NOT EXISTS mb_profile (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL UNIQUE,
  current_result_id INTEGER,
  type_code TEXT,
  traits TEXT,
  strengths TEXT,
  weaknesses TEXT,
  growth_tips TEXT,
  tags_json TEXT NOT NULL DEFAULT '[]',    -- 性格标签分类（7 楼）
  version INTEGER NOT NULL DEFAULT 1,
  visibility TEXT NOT NULL DEFAULT 'self',
  updated_note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

/* 8. 档案版本留痕：重测、手动修订都留快照（13/23/29/35 楼） */
CREATE TABLE IF NOT EXISTS mb_profile_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL,
  member_id INTEGER NOT NULL,
  version INTEGER NOT NULL,
  action TEXT NOT NULL DEFAULT 'rebuild',  -- rebuild/retest/manual/rebind
  snapshot_json TEXT NOT NULL DEFAULT '{}',
  reason TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT,
  is_deleted INTEGER NOT NULL DEFAULT 0
);

/* 9. 队伍性格画像：只引用 team_team / team_member，不复制队伍档案（11/23 楼边界） */
CREATE TABLE IF NOT EXISTS mb_teamp (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  team_id INTEGER NOT NULL,
  term_code TEXT,
  member_count INTEGER NOT NULL DEFAULT 0,
  typed_count INTEGER NOT NULL DEFAULT 0,
  dist_json TEXT NOT NULL DEFAULT '{}',    -- 类型分布 / 四维极性分布
  complement_score REAL NOT NULL DEFAULT 0,-- 互补度评分（26 楼）
  risk_json TEXT NOT NULL DEFAULT '[]',    -- 协作风险提示
  advice TEXT,                             -- 团队协作建议（脱敏）
  generated_at TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0,
  UNIQUE (team_id, term_code)
);

/* 10. 两两互补：队伍内成员配对评分与建议（27/34 楼） */
CREATE TABLE IF NOT EXISTS mb_pair (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  team_id INTEGER NOT NULL,
  member_a INTEGER NOT NULL,
  member_b INTEGER NOT NULL,
  pair_score REAL NOT NULL DEFAULT 0,
  relation TEXT,                           -- complement/similar/conflict（字典 mb_pair_relation）
  advice TEXT,
  term_code TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0,
  UNIQUE (team_id, member_a, member_b, term_code)
);

/* 11. 协作反馈：组队后互评，验证互补建议是否有效（23 楼新增） */
CREATE TABLE IF NOT EXISTS mb_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  team_id INTEGER NOT NULL,
  from_member INTEGER NOT NULL,
  to_member INTEGER NOT NULL,
  score INTEGER NOT NULL DEFAULT 0,        -- 1~5 协作体验
  tags_json TEXT NOT NULL DEFAULT '[]',    -- 沟通顺畅/节奏互补/易冲突...
  comment TEXT,
  term_code TEXT,
  status TEXT NOT NULL DEFAULT 'open',     -- open/closed
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

/* 12. 测评通知与催办（5 楼新增测评通知、2 楼频次管理） */
CREATE TABLE IF NOT EXISTS mb_notice (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  model_id INTEGER,
  scope TEXT NOT NULL DEFAULT 'team',      -- all/team/member（字典 mb_notice_scope）
  team_id INTEGER,
  member_id INTEGER,
  term_code TEXT,
  title TEXT NOT NULL,
  content TEXT,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'pending',  -- pending/sent/closed（字典 mb_notice_status）
  sent_at TEXT,
  done_count INTEGER NOT NULL DEFAULT 0,
  target_count INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

/* 13. 规则配置：重测冷却、权重、可见性默认（11/23/38 楼「权重可配置」） */
CREATE TABLE IF NOT EXISTS mb_rule (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  term_code TEXT NOT NULL UNIQUE,
  cooldown_days INTEGER NOT NULL DEFAULT 180, -- 半年一次（2 楼）
  default_visibility TEXT NOT NULL DEFAULT 'self',
  allow_skip INTEGER NOT NULL DEFAULT 1,      -- 允许跳过（11 楼）
  weight_capacity REAL NOT NULL DEFAULT 0.8,  -- 组队参考中能力权重
  weight_personality REAL NOT NULL DEFAULT 0.2, -- 性格权重（23 楼「权重低于成绩」）
  valid_months INTEGER NOT NULL DEFAULT 12,
  note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS ix_mb_question_model ON mb_question (model_id, seq);
CREATE INDEX IF NOT EXISTS ix_mb_consent_member ON mb_consent (member_id, model_id);
CREATE INDEX IF NOT EXISTS ix_mb_test_member ON mb_test (member_id, model_id, status);
CREATE INDEX IF NOT EXISTS ix_mb_test_term ON mb_test (term_code, status);
CREATE INDEX IF NOT EXISTS ix_mb_answer_test ON mb_answer (test_id);
CREATE INDEX IF NOT EXISTS ix_mb_result_member ON mb_result (member_id, is_current);
CREATE INDEX IF NOT EXISTS ix_mb_result_type ON mb_result (type_code);
CREATE INDEX IF NOT EXISTS ix_mb_profile_member ON mb_profile (member_id);
CREATE INDEX IF NOT EXISTS ix_mb_profile_type ON mb_profile (type_code);
CREATE INDEX IF NOT EXISTS ix_mb_profile_log_profile ON mb_profile_log (profile_id, version);
CREATE INDEX IF NOT EXISTS ix_mb_teamp_team ON mb_teamp (team_id, term_code);
CREATE INDEX IF NOT EXISTS ix_mb_pair_team ON mb_pair (team_id, term_code);
CREATE INDEX IF NOT EXISTS ix_mb_feedback_team ON mb_feedback (team_id, from_member);
CREATE INDEX IF NOT EXISTS ix_mb_feedback_to ON mb_feedback (to_member, status);
CREATE INDEX IF NOT EXISTS ix_mb_notice_scope ON mb_notice (scope, team_id, status);

-- 楼号溯源：
--   FR-MBTI-001 测试集成 → 第 1 项「在线测评与自动解读」：3/5/13/15/18/22/25/28/33/41/44 楼
--   FR-MBTI-002 性格档案 → 第 2 项「个人性格档案与版本」：4/7/13/15/22/25/29/35/41/44 楼
--   FR-MBTI-003 组队参考 → 第 3 项「团队性格匹配参考」：5/8/10/13/26/27/34/38/41/44 楼
--   新增 4 测评权限与频次：2/13/18/25/38 楼；新增 5 隐私与可见性：2/3/11/17/23/26/38 楼
--   新增 6 报告导出：4/15/33 楼；新增 7 通知与统计：5/30/33 楼；新增 8 协作反馈闭环：23/38 楼
--   暂缓：AI 自动匹配与自动互补算法（13/34/38 楼）、AI 情绪预测（16 楼）、性格与成绩相关性分析（23 楼）、
--         性格课程与心理辅导（5 楼）、大五人格等其他量表（11/23/32 楼）、跨队伍性格对比（27 楼）、
--         职业发展方向建议（2 楼，二期）、全员强制测评（11 楼）
