/* ============================================================================
 * 002_qb_ext.sql —— 知识点题库子系统增强（来源：学习通《UML与软件工程建模》
 * 主题讨论 2「知识点题库管理子系统」47 条回复的共识清单）
 *
 *  1  错题本            qb_wrong_book          （25/47 楼提及）
 *  2  难度动态校准      qb_problem 增列        （27/47 楼提及）
 *  3  知识点启用停用/合并拆分/别名  qb_knowledge 增列（13、9 楼）
 *  4  题目收藏与个人题单 qb_favorite            （24/47 楼提及）
 *  5  题目版本管理与回滚 qb_problem_version     （25/47 楼提及）
 *  6  测试用例管理      qb_testcase            （8/47 楼提及，为二期判题预留）
 *  7  模拟赛套题与封榜  qb_mock_paper / _item  （11/47 楼提及）
 *  8  题目纠错反馈工单  qb_feedback            （5/47 楼提及）
 *  9  知识点前置依赖与学习路径 qb_knowledge_prereq（11/47 楼提及）
 * 10  常用检索方案      qb_search_scheme       （10/47 楼提及）
 *
 * 一期明确不做（与讨论区一致）：外部 OJ 自动抓取与提交记录同步、在线判题引擎、
 * AI 自动出题/题解、BI 大屏。qb_problem.judge_link 与 qb_testcase 已为其预留字段。
 * ==========================================================================*/

/* ------------------------------------------------------------ 3 知识点扩展 */
ALTER TABLE qb_knowledge ADD COLUMN status TEXT DEFAULT 'enabled';      -- enabled/disabled 启用停用
ALTER TABLE qb_knowledge ADD COLUMN alias TEXT;                          -- 别名与同义词，便于检索
ALTER TABLE qb_knowledge ADD COLUMN merged_into INTEGER DEFAULT 0;       -- 被合并到的知识点 id

/* ------------------------------------------------------------ 2 题目难度校准 */
ALTER TABLE qb_problem ADD COLUMN suggest_difficulty TEXT;               -- 系统按正确率给出的建议难度
ALTER TABLE qb_problem ADD COLUMN calibrate_note TEXT;                   -- 建议依据（样本量/正确率）
ALTER TABLE qb_problem ADD COLUMN calibrate_status TEXT DEFAULT 'none';  -- none/suggested/confirmed/kept
ALTER TABLE qb_problem ADD COLUMN calibrated_by TEXT;
ALTER TABLE qb_problem ADD COLUMN calibrated_at TEXT;

/* 1. 错题本：训练答错自动收录，支持错因标注、重做掌握 */
CREATE TABLE IF NOT EXISTS qb_wrong_book (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL, problem_id INTEGER NOT NULL, knowledge_id INTEGER,
  wrong_count INTEGER DEFAULT 1, last_wrong_at TEXT, first_wrong_at TEXT,
  wrong_reason TEXT, note TEXT, source TEXT DEFAULT 'auto',
  is_mastered INTEGER DEFAULT 0, mastered_at TEXT, retry_count INTEGER DEFAULT 0,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_wrongbook_member ON qb_wrong_book(member_id, is_mastered);

/* 4. 题目收藏与个人题单（group_name 即自定义题单分组） */
CREATE TABLE IF NOT EXISTS qb_favorite (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL, problem_id INTEGER NOT NULL,
  group_name TEXT DEFAULT '默认收藏', note TEXT, sort INTEGER DEFAULT 0,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_favorite_member ON qb_favorite(member_id, group_name);

/* 10. 常用检索方案：把组合筛选条件存下来一键复用 */
CREATE TABLE IF NOT EXISTS qb_search_scheme (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL, name TEXT NOT NULL, params TEXT,
  is_public INTEGER DEFAULT 0, use_count INTEGER DEFAULT 0,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);

/* 5. 题目版本快照：改题干/换数据可回滚，多人协作不覆盖 */
CREATE TABLE IF NOT EXISTS qb_problem_version (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  problem_id INTEGER NOT NULL, version_no INTEGER DEFAULT 1,
  snapshot TEXT, changed_fields TEXT, reason TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_problemver_problem ON qb_problem_version(problem_id, version_no);

/* 6. 测试用例管理：一期只管数据与格式校验，不做判题 */
CREATE TABLE IF NOT EXISTS qb_testcase (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  problem_id INTEGER NOT NULL, name TEXT, input_text TEXT, output_text TEXT,
  is_sample INTEGER DEFAULT 0, score INTEGER DEFAULT 0, description TEXT, data_size INTEGER DEFAULT 0,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_testcase_problem ON qb_testcase(problem_id);

/* 8. 题目纠错反馈工单：队员报问题，管理员闭环处理 */
CREATE TABLE IF NOT EXISTS qb_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  feedback_no TEXT UNIQUE, problem_id INTEGER NOT NULL, member_id INTEGER, reporter TEXT,
  feedback_type TEXT, description TEXT, evidence TEXT,
  status TEXT DEFAULT 'pending', handler TEXT, handle_opinion TEXT, fixed_at TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);

/* 9. 知识点前置依赖：把孤立标签变成可学习路径（带环校验） */
CREATE TABLE IF NOT EXISTS qb_knowledge_prereq (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  knowledge_id INTEGER NOT NULL, prereq_id INTEGER NOT NULL, weight INTEGER DEFAULT 1, reason TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_prereq_knowledge ON qb_knowledge_prereq(knowledge_id, prereq_id);

/* 7. 模拟赛套题：组卷 + 定时开放 + 封榜，发布后生成训练任务复用答题数据 */
CREATE TABLE IF NOT EXISTS qb_mock_paper (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE, name TEXT NOT NULL, paper_type TEXT DEFAULT 'weekly',
  pick_mode TEXT DEFAULT 'manual', total_score INTEGER DEFAULT 0, duration_min INTEGER DEFAULT 120,
  freeze_after_min INTEGER DEFAULT 0, start_at TEXT, end_at TEXT,
  scope_dept_id INTEGER, visibility TEXT DEFAULT 'internal', status TEXT DEFAULT 'draft',
  task_id INTEGER, issue_note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS qb_mock_paper_item (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  paper_id INTEGER NOT NULL, problem_id INTEGER NOT NULL, sort INTEGER DEFAULT 0,
  score INTEGER DEFAULT 100, required INTEGER DEFAULT 1,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
