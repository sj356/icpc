/* ============================================================================
 * 005_contest_ext.sql —— 校赛管理子系统增强（来源：学习通《UML与软件工程建模》
 * 主题讨论 5「5、校赛管理」49 条回复的共识清单）
 *
 *  1  赛事定向通知与已读回执    ct_notice                       （8 楼提到，通知域只在集训有，赛事缺）
 *  2  赛事命题管理              ct_proposer / ct_problem / ct_problem_review
 *                                                               （003 原 4 条子项全在讨论区被反复细化，系统原先只有通用题目审核）
 *  3  赛事角色与人员排班        ct_role                         （5/8/21/23/24/26/29/41 楼：评委、裁判、监考、签到组、志愿者）
 *  4  奖项规则与成绩回写        ct_award_rule + ct_result 增列  （8/23/26/38 楼：按比例评奖并同步会员档案）
 *  5  成绩公示与异议期          ct_publicity / ct_objection      （24/26 楼：公示期可提异议，逾期定稿）
 *  6  获奖证书与在线核验        ct_cert                          （26 楼「带编号和二维码，可扫码验真」，37/41 楼建议先导 PDF）
 *  7  赛事模板复用              ct_template                      （30/50 楼：方案与赛程模板，下一届直接用）
 *  8  赛中异常与重判工单        ct_issue                         （23/38/43 楼：异常提交、重判、申诉前置登记）
 *  9  现场签到与签到码          ct_checkin / ct_checkin_code      （24 楼扫码检录；26/33 楼把座位分配列为暂缓）
 * 10  滚榜数据                  ct_contest 增列 board_*           （24/41 楼：封榜后逐队解锁；大屏只做只读页）
 * 11  查重结果导入              ct_similarity                    （26/27/44 楼：不自研查重算法，只接收外部工具结果）
 *
 * 与讨论区一致的暂缓/不做：自研评测机与在线判题内核（几乎每层都写「对接现有 OJ」）、
 * AI 自动排赛程/自动审题/自动生成报告、电子签章与实体证书打印、报名缴费、
 * 人脸识别签到与座位自动分配、直播弹幕与赛时播报、复杂 BI 看板。
 * ==========================================================================*/

/* ------------------------------------------------ 1 赛事定向通知 + 回执 */
CREATE TABLE IF NOT EXISTS ct_notice (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contest_id INTEGER NOT NULL,
  title TEXT NOT NULL, content TEXT NOT NULL,
  notice_type TEXT DEFAULT 'normal',                -- normal赛务/schedule赛程变更/result结果/cert证书
  level TEXT DEFAULT 'normal',                      -- normal普通/urgent紧急（置顶 + 强提醒）
  target TEXT DEFAULT 'all',                        -- all全体/team参赛队伍/member指定人员/role工作人员
  target_value TEXT,                                -- 目标值（队伍 id JSON / 会员 id JSON / 角色码）
  need_ack INTEGER DEFAULT 0,                       -- 1=要求回执确认
  publisher TEXT, published_at TEXT,
  read_count INTEGER DEFAULT 0, total_count INTEGER DEFAULT 0,
  remind_count INTEGER DEFAULT 0,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_ctnotice ON ct_notice(contest_id, published_at);

/* ------------------------------------------------ 2 命题人库 / 赛题 / 评审 */
CREATE TABLE IF NOT EXISTS ct_proposer (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL,
  expertise TEXT,                                   -- 擅长方向（字符串，逗号分隔）
  level TEXT DEFAULT 'normal',                      -- normal普通/senior资深/chief主审
  nda_signed INTEGER DEFAULT 0, nda_at TEXT,        -- 保密协议签署（讨论区：赛前保密的关键）
  credit_count INTEGER DEFAULT 0,                   -- 累计被采用题数
  contact TEXT, remark TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ctprop ON ct_proposer(member_id);

CREATE TABLE IF NOT EXISTS ct_problem (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contest_id INTEGER NOT NULL, code TEXT,           -- 赛事内题号 A/B/C…
  title TEXT NOT NULL,
  source TEXT DEFAULT 'collect',                    -- collect征集/self自建/qb题库抽取
  proposer_id INTEGER, proposer_name TEXT,
  difficulty TEXT DEFAULT '2', knowledge TEXT,      -- 难度与知识点标注，赛后随题回流题库
  statement_ref TEXT, data_ref TEXT, solution_ref TEXT,  -- 题面/数据/题解的外部存储引用，系统只做登记
  status TEXT DEFAULT 'draft',                      -- draft草稿/submitted待审/reviewing评审中/approved已定稿/sealed已封存/decrypted已解密/published已公开/withdrawn已撤回
  seal_status TEXT DEFAULT 'open',                  -- open未封存/sealed封存中
  sealed_at TEXT, unseal_at TEXT,
  review_round INTEGER DEFAULT 0, avg_score REAL,
  qb_problem_id INTEGER,                            -- 赛后回流题库后的题目 id
  note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_ctprob ON ct_problem(contest_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ctprob_code ON ct_problem(contest_id, code);

CREATE TABLE IF NOT EXISTS ct_problem_review (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  problem_id INTEGER NOT NULL, round_no INTEGER DEFAULT 1,
  reviewer_member_id INTEGER, reviewer TEXT,
  verdict TEXT DEFAULT 'pass',                      -- pass通过/reject驳回/revise需修改
  score REAL, comment TEXT, reviewed_at TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_ctprev ON ct_problem_review(problem_id, round_no);

/* ------------------------------------------------ 3 赛事角色与排班 */
CREATE TABLE IF NOT EXISTS ct_role (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contest_id INTEGER NOT NULL, member_id INTEGER NOT NULL,
  role TEXT DEFAULT 'volunteer',                    -- proposer命题人/chief_reviewer主审/judge裁判/chief_judge裁判长/invigilator监考/checkin签到组/tech技术支持/volunteer志愿者/announcer主持/photo摄影
  duty_date TEXT, slot TEXT,                        -- 值班日期与时段（morning/afternoon/evening/fullday）
  station TEXT,                                     -- 岗位/机位/区域
  contact TEXT,
  status TEXT DEFAULT 'assigned',                   -- assigned待确认/confirmed已确认/absent缺岗/done已完成
  remark TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ctrole ON ct_role(contest_id, member_id, role, IFNULL(duty_date, ''), IFNULL(slot, ''));
CREATE INDEX IF NOT EXISTS idx_ctrole_c ON ct_role(contest_id, role);

/* ------------------------------------------------ 4 奖项规则 */
CREATE TABLE IF NOT EXISTS ct_award_rule (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contest_id INTEGER NOT NULL,
  gold_ratio REAL DEFAULT 0.1, silver_ratio REAL DEFAULT 0.2, bronze_ratio REAL DEFAULT 0.3, honorable_ratio REAL DEFAULT 0,
  min_teams INTEGER DEFAULT 6,                      -- 参赛队伍少于该数只评一等奖（讨论区：小规模赛事按比例会全拿奖）
  max_award INTEGER DEFAULT 0,                      -- 0=不限
  score_gold REAL DEFAULT 8, score_silver REAL DEFAULT 6, score_bronze REAL DEFAULT 5, score_honorable REAL DEFAULT 3,
  note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ctaward ON ct_award_rule(contest_id);

/* ------------------------------------------------ 5 公示与异议 */
CREATE TABLE IF NOT EXISTS ct_publicity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contest_id INTEGER NOT NULL,
  scope TEXT DEFAULT 'results',                     -- results成绩/awards奖项/both
  start_at TEXT, end_at TEXT,
  status TEXT DEFAULT 'open',                       -- open公示中/closed已截止/locked已定稿
  snapshot TEXT,                                    -- 公示时的榜单与奖项快照 JSON（定稿口径）
  objection_count INTEGER DEFAULT 0, handled_count INTEGER DEFAULT 0,
  publisher TEXT, published_at TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_ctpub ON ct_publicity(contest_id, status);

CREATE TABLE IF NOT EXISTS ct_objection (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  publicity_id INTEGER, contest_id INTEGER NOT NULL, result_id INTEGER,
  member_id INTEGER, team_id INTEGER,
  reason TEXT NOT NULL, evidence TEXT,
  status TEXT DEFAULT 'pending',                    -- pending待处理/accepted成立/rejected不成立
  handler TEXT, handle_note TEXT, handled_at TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_ctobj ON ct_objection(contest_id, status);

/* ------------------------------------------------ 6 获奖证书 */
CREATE TABLE IF NOT EXISTS ct_cert (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contest_id INTEGER NOT NULL, result_id INTEGER, member_id INTEGER NOT NULL,
  team_id INTEGER, award TEXT,                      -- 与 ct_result.medal 同口径
  cert_no TEXT NOT NULL, verify_code TEXT NOT NULL,
  qr_payload TEXT,                                  -- 扫码内容（后台核验地址）
  template TEXT DEFAULT 'campus_default',           -- 证书模板（只做 PDF 导出，不做电子签章）
  issued_at TEXT, issued_by TEXT,
  download_count INTEGER DEFAULT 0,
  status TEXT DEFAULT 'issued',                     -- issued已签发/revoked已撤销
  revoke_reason TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ctcert_no ON ct_cert(cert_no);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ctcert_vc ON ct_cert(verify_code);
CREATE INDEX IF NOT EXISTS idx_ctcert_c ON ct_cert(contest_id, member_id);

/* ------------------------------------------------ 7 赛事模板 */
CREATE TABLE IF NOT EXISTS ct_template (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, contest_type TEXT DEFAULT 'campus',
  payload TEXT NOT NULL,                            -- 赛事方案/赛程/奖项/报名规则 JSON
  item_count INTEGER DEFAULT 0,
  from_contest_id INTEGER,
  used_count INTEGER DEFAULT 0,
  is_public INTEGER DEFAULT 1,
  note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_cttpl ON ct_template(contest_type, is_public);

/* ------------------------------------------------ 8 赛中异常与重判工单 */
CREATE TABLE IF NOT EXISTS ct_issue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contest_id INTEGER NOT NULL, registration_id INTEGER, member_id INTEGER, team_id INTEGER,
  issue_type TEXT DEFAULT 'other',                  -- submit_lost提交丢失/judge_error判题错误/account账号/problem题面/other其他
  title TEXT NOT NULL, description TEXT, evidence TEXT,
  problem_code TEXT,
  status TEXT DEFAULT 'open',                       -- open待处理/checking处理中/resolved已处置/rejected不成立
  handler TEXT, resolution TEXT, resolved_at TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_ctissue ON ct_issue(contest_id, status);

/* ------------------------------------------------ 9 现场签到与签到码 */
CREATE TABLE IF NOT EXISTS ct_checkin_code (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contest_id INTEGER NOT NULL, code TEXT NOT NULL,
  expire_at TEXT, issued_by TEXT, issued_at TEXT,
  used_count INTEGER DEFAULT 0, status TEXT DEFAULT 'active',   -- active有效/expired已失效/revoked已撤销
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_ctcc ON ct_checkin_code(contest_id, status);

CREATE TABLE IF NOT EXISTS ct_checkin (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contest_id INTEGER NOT NULL, member_id INTEGER NOT NULL, team_id INTEGER,
  method TEXT DEFAULT 'manual',                     -- code签到码/manual人工补签
  code TEXT, station TEXT,
  status TEXT DEFAULT 'present',                    -- present已签到/late迟到/absent缺勤/leave请假
  checked_at TEXT, operator TEXT, remark TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ctcheckin ON ct_checkin(contest_id, member_id);

/* ------------------------------------------------ 11 查重结果导入 */
CREATE TABLE IF NOT EXISTS ct_similarity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contest_id INTEGER NOT NULL,
  team_a_id INTEGER, team_b_id INTEGER,
  member_a_id INTEGER, member_b_id INTEGER,
  problem_code TEXT, similarity REAL,
  tool TEXT DEFAULT 'external',                     -- 外部查重工具名（MOSS/JPlag 等），系统只接收结果
  verdict TEXT DEFAULT 'pending',                   -- pending待核查/accepted认定/rejected排除
  handler TEXT, handle_note TEXT, handled_at TEXT,
  imported_by TEXT, imported_at TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_ctsim ON ct_similarity(contest_id, verdict);

/* ------------------------------------------------ 4/6/10 增列 */
ALTER TABLE ct_result ADD COLUMN award_source TEXT;         -- 4 rule系统按比例/manual人工
ALTER TABLE ct_result ADD COLUMN cert_id INTEGER;           -- 6 关联获奖证书
ALTER TABLE ct_contest ADD COLUMN board_state TEXT DEFAULT 'idle';   -- 10 idle/live/frozen/rolling/final
ALTER TABLE ct_contest ADD COLUMN board_reveal INTEGER DEFAULT 0;    -- 10 滚榜已解锁到第几档（0=未开始）
ALTER TABLE ct_contest ADD COLUMN freeze_at TEXT;                    -- 10 封榜时间点
ALTER TABLE ct_contest ADD COLUMN public_rank INTEGER DEFAULT 1;     -- 10 榜单是否对外可见
ALTER TABLE ct_contest ADD COLUMN template_id INTEGER;               -- 7 由哪个模板创建
