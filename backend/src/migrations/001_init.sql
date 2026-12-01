-- =====================================================================
-- ICPC 竞赛训练与协会管理平台 · 初始化 schema（SQLite / node:sqlite）
-- 域前缀：sys_ 平台  mem_ 会员  org_ 组织  asm_ 考核  qb_ 题库
--         trn_ 训练  camp_ 集训  team_ 组队  ct_ 赛事  pf_ 画像
--         ntf_ 通知  rpt_ 报表
-- 约定：全部表带审计字段 + is_deleted 逻辑删除，禁止物理删除。
-- =====================================================================

/* ---------------------------------------------------------- 平台/身份域 */
CREATE TABLE IF NOT EXISTS sys_user (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  real_name TEXT,
  member_id INTEGER,
  role_code TEXT NOT NULL DEFAULT 'member',
  status TEXT NOT NULL DEFAULT 'active',
  last_login_at TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sys_role (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  role_code TEXT NOT NULL UNIQUE, role_name TEXT NOT NULL,
  scope TEXT DEFAULT 'org', description TEXT, is_builtin INTEGER DEFAULT 0,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sys_perm (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  perm_code TEXT NOT NULL UNIQUE, perm_name TEXT, domain TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sys_role_perm (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  role_code TEXT NOT NULL, perm_code TEXT NOT NULL,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sys_dict (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dict_type TEXT NOT NULL, dict_code TEXT NOT NULL, dict_label TEXT NOT NULL,
  parent_code TEXT, ext TEXT, sort INTEGER DEFAULT 0,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sys_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER, username TEXT, real_name TEXT, role_code TEXT,
  action TEXT, resource TEXT, resource_id TEXT,
  method TEXT, path TEXT, ip TEXT,
  before_data TEXT, after_data TEXT, summary TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sys_attachment (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  biz_type TEXT NOT NULL, biz_id TEXT, file_name TEXT, file_path TEXT,
  mime TEXT, size INTEGER, remark TEXT, uploader TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);

/* ------------------------------------------------------------ 会员域 */
CREATE TABLE IF NOT EXISTS mem_member (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE, name TEXT NOT NULL, student_no TEXT,
  college TEXT, major TEXT, grade TEXT, class_name TEXT,
  phone TEXT, email TEXT, qq TEXT, avatar TEXT, gender TEXT,
  member_type TEXT DEFAULT 'observer', member_status TEXT DEFAULT 'probation',
  dept_id INTEGER, position_code TEXT, direction TEXT,
  rating TEXT, tags TEXT, join_at TEXT, probation_end_at TEXT,
  school_status TEXT DEFAULT 'studying', emergency_contact TEXT, emergency_phone TEXT,
  withdraw_reason TEXT, remark TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS mem_apply (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  apply_no TEXT UNIQUE, name TEXT, student_no TEXT, college TEXT, major TEXT, grade TEXT,
  phone TEXT, email TEXT, direction TEXT, source TEXT, self_intro TEXT,
  stage TEXT DEFAULT 'submitted',
  first_review_by TEXT, first_review_opinion TEXT, first_review_at TEXT,
  written_score REAL, interview_score REAL, total_score REAL, rank_no INTEGER,
  duplicate_flag INTEGER DEFAULT 0, publicity_round TEXT, publicity_start TEXT, publicity_end TEXT,
  objection TEXT, confirm_at TEXT, fee_paid INTEGER DEFAULT 0,
  member_id INTEGER, reject_reason TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS mem_apply_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  apply_id INTEGER NOT NULL, node TEXT, operator TEXT, action TEXT, opinion TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS mem_change (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL, change_type TEXT NOT NULL, reason_type TEXT, reason TEXT,
  evidence TEXT, applicant TEXT, director_review_by TEXT, approve_by TEXT, approved_at TEXT,
  appeal_deadline TEXT, status TEXT DEFAULT 'pending',
  permission_revoked INTEGER DEFAULT 0, asset_returned INTEGER DEFAULT 0,
  archived_at TEXT, created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS mem_appeal (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER, target_type TEXT NOT NULL, target_id INTEGER,
  reason TEXT, evidence TEXT, applicant TEXT, handler TEXT,
  handle_opinion TEXT, handle_result TEXT, status TEXT DEFAULT 'pending',
  deadline TEXT, handled_at TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS mem_cert (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL, cert_no TEXT UNIQUE, cert_type TEXT DEFAULT 'electronic',
  qr_payload TEXT, issued_at TEXT, revoked_at TEXT, download_count INTEGER DEFAULT 0,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS mem_term_register (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL, term_code TEXT NOT NULL,
  status TEXT DEFAULT 'active', is_auto INTEGER DEFAULT 0, registered_at TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);

/* ------------------------------------------------------------ 组织域 */
CREATE TABLE IF NOT EXISTS org_dept (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE, name TEXT NOT NULL, parent_id INTEGER DEFAULT 0,
  leader_member_id INTEGER, duty TEXT, established_at TEXT, status TEXT DEFAULT 'active',
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS org_position (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE, name TEXT NOT NULL, dept_id INTEGER, level INTEGER DEFAULT 3, duty TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS org_term (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  term_code TEXT UNIQUE NOT NULL, year TEXT, start_at TEXT, end_at TEXT,
  status TEXT DEFAULT 'running', remark TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS org_appointment (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL, position_code TEXT, dept_id INTEGER, term_code TEXT,
  appointed_at TEXT, ended_at TEXT, handover_to_member_id INTEGER,
  status TEXT DEFAULT 'active', operator TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);

/* ------------------------------------------------------------ 考核域 */
CREATE TABLE IF NOT EXISTS asm_rule (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE, name TEXT, term_code TEXT,
  items TEXT, weights TEXT, pass_line REAL DEFAULT 60, public_days INTEGER DEFAULT 3,
  enabled INTEGER DEFAULT 1, remark TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS asm_record (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL, term_code TEXT, rule_id INTEGER,
  attendance_score REAL, task_score REAL, monthly_test_score REAL, season_score REAL,
  auto_total REAL, manual_adjust REAL, adjust_reason TEXT, final_total REAL,
  grade TEXT, result TEXT, status TEXT DEFAULT 'draft',
  detail TEXT, published_at TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS asm_observation (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL, term_code TEXT, reason TEXT,
  start_at TEXT, end_at TEXT, status TEXT DEFAULT 'ongoing', reviewer TEXT, conclusion TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS asm_reward_punish (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL, type TEXT NOT NULL, code TEXT, title TEXT, content TEXT,
  evidence TEXT, score_extra REAL DEFAULT 0, in_composite_eval INTEGER DEFAULT 0,
  status TEXT DEFAULT 'pending', applicant TEXT, reviewer TEXT, reviewed_at TEXT,
  publicity_end TEXT, revoked_reason TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);

/* ------------------------------------------------------------ 题库域 */
CREATE TABLE IF NOT EXISTS qb_knowledge (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE, name TEXT NOT NULL, parent_id INTEGER DEFAULT 0,
  level INTEGER DEFAULT 1, path TEXT, sort INTEGER DEFAULT 0, description TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS qb_problem (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE, title TEXT NOT NULL, origin TEXT DEFAULT '原创',
  difficulty TEXT DEFAULT '2', judge_link TEXT, time_limit_ms INTEGER DEFAULT 1000,
  memory_limit_mb INTEGER DEFAULT 256,
  statement TEXT, input_desc TEXT, output_desc TEXT, sample_io TEXT,
  hint TEXT, tags TEXT, status TEXT DEFAULT 'draft',
  submitter TEXT, reviewer TEXT, reviewed_at TEXT, reject_reason TEXT,
  usage_count INTEGER DEFAULT 0, wrong_rate REAL DEFAULT 0, similar_ref INTEGER DEFAULT 0,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS qb_problem_knowledge (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  problem_id INTEGER NOT NULL, knowledge_id INTEGER NOT NULL, is_primary INTEGER DEFAULT 0,
  sort INTEGER DEFAULT 0,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS qb_solution (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  problem_id INTEGER NOT NULL, member_id INTEGER, author TEXT, lang TEXT,
  content TEXT, complexity TEXT, likes INTEGER DEFAULT 0,
  status TEXT DEFAULT 'pending', reviewer TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);

/* ------------------------------------------------------------ 训练域 */
CREATE TABLE IF NOT EXISTS trn_plan (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE, name TEXT NOT NULL, plan_type TEXT DEFAULT 'term', term_code TEXT,
  owner_member_id INTEGER, start_date TEXT, end_date TEXT, goal TEXT,
  target_count INTEGER DEFAULT 0, status TEXT DEFAULT 'draft', remark TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS trn_task (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE, plan_id INTEGER, camp_id INTEGER, title TEXT NOT NULL,
  task_type TEXT DEFAULT 'daily', start_at TEXT, deadline TEXT,
  required INTEGER DEFAULT 1, status TEXT DEFAULT 'draft', scope_dept_id INTEGER,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS trn_task_item (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL, problem_id INTEGER, knowledge_id INTEGER,
  required INTEGER DEFAULT 1, sort INTEGER DEFAULT 0,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS trn_assignment (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL, member_id INTEGER NOT NULL,
  status TEXT DEFAULT 'pending', done_at TEXT, submit_count INTEGER DEFAULT 0,
  accepted_count INTEGER DEFAULT 0, score REAL, remark TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS trn_checkin (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id INTEGER, task_id INTEGER, member_id INTEGER NOT NULL, member_name TEXT,
  checkin_date TEXT, checkin_type TEXT DEFAULT 'train',
  status TEXT DEFAULT 'present', remark TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS trn_score (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL, platform TEXT, handle TEXT, knowledge_id INTEGER,
  solved_count INTEGER DEFAULT 0, submit_count INTEGER DEFAULT 0, rating TEXT,
  source TEXT DEFAULT 'csv', period TEXT, imported_at TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);

/* ------------------------------------------------------------ 集训域 */
CREATE TABLE IF NOT EXISTS camp_camp (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE, name TEXT NOT NULL, camp_type TEXT DEFAULT 'winter', plan_id INTEGER,
  start_date TEXT, end_date TEXT, location TEXT, on_campus INTEGER DEFAULT 1,
  quota INTEGER DEFAULT 30, status TEXT DEFAULT 'planning', teacher_member_id INTEGER,
  goal TEXT, closing_report TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS camp_signup (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  camp_id INTEGER NOT NULL, member_id INTEGER NOT NULL, apply_reason TEXT,
  leave_declare TEXT, parent_consent_ref TEXT, internship_info TEXT,
  conflict_warning TEXT, status TEXT DEFAULT 'pending', approved_by TEXT, approved_at TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS camp_schedule (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  camp_id INTEGER NOT NULL, day_no INTEGER, camp_date TEXT,
  start_time TEXT, end_time TEXT, course_type TEXT DEFAULT 'train',
  topic TEXT, teacher_member_id INTEGER, room TEXT, conflict INTEGER DEFAULT 0, remark TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS camp_stage_test (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  camp_id INTEGER NOT NULL, name TEXT, test_date TEXT, task_id INTEGER,
  avg_score REAL, pass_rate REAL, stats TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS camp_summary (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  camp_id INTEGER NOT NULL, member_id INTEGER NOT NULL,
  attendance_rate REAL, task_done_rate REAL, test_score REAL, rank_in_camp INTEGER,
  conclusion TEXT, certificate_issued INTEGER DEFAULT 0, comment TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);

/* ------------------------------------------------------------ 组队域 */
CREATE TABLE IF NOT EXISTS team_team (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE, name TEXT NOT NULL, team_type TEXT DEFAULT 'formal', contest_type TEXT,
  captain_member_id INTEGER, term_code TEXT, status TEXT DEFAULT 'forming',
  match_score REAL, remark TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS team_member (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  team_id INTEGER NOT NULL, member_id INTEGER NOT NULL, seat INTEGER,
  role TEXT DEFAULT 'member', joined_at TEXT, left_at TEXT, status TEXT DEFAULT 'active',
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS team_recommend (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  team_id INTEGER, captain_member_id INTEGER, candidate_member_id INTEGER NOT NULL,
  score REAL, reasons TEXT, adopted INTEGER DEFAULT 0, operator TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);

/* ------------------------------------------------------------ 赛事域 */
CREATE TABLE IF NOT EXISTS ct_contest (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE, name TEXT NOT NULL, contest_type TEXT DEFAULT 'xcpc_online',
  organizer TEXT, start_date TEXT, end_date TEXT, location TEXT,
  registration_deadline TEXT, team_quota INTEGER DEFAULT 10, fee_per_team REAL DEFAULT 0,
  is_paid_school INTEGER DEFAULT 0, need_voucher INTEGER DEFAULT 1,
  status TEXT DEFAULT 'announce', result_summary TEXT, notice TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS ct_registration (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contest_id INTEGER NOT NULL, team_id INTEGER, member_id INTEGER,
  snapshot TEXT, apply_status TEXT DEFAULT 'pending', fee_amount REAL DEFAULT 0,
  fee_paid INTEGER DEFAULT 0, voucher_no TEXT, travel_plan TEXT,
  submitted_by TEXT, approved_by TEXT, approved_at TEXT, reject_reason TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS ct_result (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contest_id INTEGER NOT NULL, team_id INTEGER, member_id INTEGER,
  rank_no INTEGER, solved_count INTEGER, penalty INTEGER, medal TEXT, score REAL,
  archived_at TEXT, note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS ct_fee_record (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contest_id INTEGER, registration_id INTEGER, member_id INTEGER,
  item TEXT, amount REAL, invoice_no TEXT, attachment_ref TEXT,
  standard TEXT, status TEXT DEFAULT 'pending', reviewer TEXT, reviewed_at TEXT,
  finance_voucher TEXT, remark TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);

/* ------------------------------------------------------------ 画像域 */
CREATE TABLE IF NOT EXISTS pf_mbti (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL, term_code TEXT, answers TEXT, result_type TEXT,
  dims TEXT, interpreted TEXT, source TEXT DEFAULT 'simplified',
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS pf_capability (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL, term_code TEXT, dims TEXT,
  rating TEXT, solved_count INTEGER DEFAULT 0, weak_points TEXT, strong_points TEXT,
  source TEXT DEFAULT 'auto', updated_period TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS pf_recommend (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL, problem_id INTEGER, knowledge_id INTEGER,
  reason TEXT, score REAL, status TEXT DEFAULT 'unseen', adopted_by TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);

/* ------------------------------------------------------------ 通知与报表 */
CREATE TABLE IF NOT EXISTS ntf_message (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER, member_id INTEGER, title TEXT NOT NULL, content TEXT,
  msg_type TEXT DEFAULT 'system', biz_ref TEXT, channel TEXT DEFAULT 'inner',
  is_read INTEGER DEFAULT 0, read_at TEXT, sender TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS rpt_saved (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE, name TEXT NOT NULL, dims TEXT, sql_ref TEXT,
  last_run_at TEXT, last_result TEXT, remark TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_member_status ON mem_member(member_status, dept_id);
CREATE INDEX IF NOT EXISTS idx_apply_stage ON mem_apply(stage);
CREATE INDEX IF NOT EXISTS idx_problem_status ON qb_problem(status, difficulty);
CREATE INDEX IF NOT EXISTS idx_assignment_member ON trn_assignment(member_id, task_id);
CREATE INDEX IF NOT EXISTS idx_checkin_member ON trn_checkin(member_id, checkin_date);
CREATE INDEX IF NOT EXISTS idx_audit_resource ON sys_audit(resource, resource_id);
CREATE INDEX IF NOT EXISTS idx_ntf_user ON ntf_message(user_id, is_read);
