/* ============================================================================
 * 008_summer.sql —— 暑假集训管理增强（多校联赛域 ms_ + 集训名单治理域 camp_）
 * 来源：学习通《UML与软件工程建模》主题讨论 7「7、暑假集训管理」51 条回复
 *       （老师给出 FR-SUM-001~008：人员确定 / 队伍组织 / 多校训练管理 / 每日训练安排 /
 *         集训考勤 / 多校赛成绩管理 / 集体活动 / 集训总结）
 *
 * 与本文件对应关系（括号内为讨论区楼号，逐条可回溯）：
 *  1  多校联赛系列与场次           ms_series + ms_round
 *                                （老师 FR-SUM-003/006；43/25/37/18/33/50 楼：杭电、牛客多校
 *                                  要成系列管理，赛程要能排；33 楼建议自动抓榜整体推后）
 *  2  赛程日历与冲突校验          ms_round.contest_date/start_time + 接口内跨场次比对
 *                                （43/18/37 楼：多校赛集中在暑假，撞车要当场发现）
 *  3  报名截止与催办              ms_round.reg_deadline + 复用 sys_remind_log（scene=ms_reg）
 *                                （43/30/27/20 楼：报名截止无人提醒是最大痛点）
 *  4  OJ 账号绑定                ms_account
 *                                （19 楼「外校账号绑定」；43/25 楼：报名与成绩都要 handle）
 *  5  场次报名与名单一致性        ms_registration
 *                                （35 楼：报名名单必须与锁定名单一致，不能报名了又不在名单里）
 *  6  成绩双模式录入              ms_result（source=manual/import）
 *                                （50/48/37/33/25/19/12/1 楼共识：自动抓榜不做，
 *                                  改为「手动录入 + 外部榜单 CSV 导入」，导入必须留批次）
 *  7  成绩导入批次与可回滚        ms_import_batch
 *                                （1/22 楼：导入要能追溯谁在什么时候导了哪份文件）
 *  8  逐题明细（补题的数据源）    ms_solve
 *                                （18 楼：由当日未通过题目自动生成次日补题清单——
 *                                  「这是实际集训中最费人工的环节，系统价值很高」）
 *  9  补题闭环                   ms_makeup（pending→doing→solved→verified，逾期单列）
 *                                （39/44/35/18/10/17/22/7/4 楼：题单与补题管理，含完成率与排行榜）
 * 10  赛后复盘                   ms_review
 *                                （18 楼 008 简化并入 006；13/25 楼：排名趋势与讲评要点要留档）
 * 11  名单公示与锁定             camp_roster_lock
 *                                （35 楼「公示 3 天后锁定名单」；34/35 楼：动态调队要有据）
 * 12  锁定后变更审批             camp_roster_change
 *                                （35 楼：锁定后变更需双方队长与竞赛部双重审批）
 * 13  营内淘汰与候补补录          camp_elimination
 *                                （35 楼：缺勤达阈值触发淘汰预警、除名与候补补录；
 *                                  34 楼：淘汰要有人情味，除名要写清原因与谈话）
 * 14  集训费用台账               camp_fee_plan + camp_fee_payment
 *                                （16 楼：标准配置/缴费登记/欠费提醒/票据台账导出；
 *                                  28/7 楼：不做在线支付，只登记台账——与主题 6 口径一致）
 * 15  留校申请与材料管理          camp_stay_apply
 *                                （41 楼原文主张：线上提交留校申请 + 家长知情同意书 +
 *                                  辅导员联系方式 + 管理员审核 + 存档可查询导出）
 * 16  离营/外出登记与归寝闭环      camp_outing
 *                                （35 楼：签到附安全确认 + 离营登记；3 楼：伤病应急与家校推送）
 * 17  黑名单与报名限制           camp_blacklist
 *                                （14 楼：往年无故缺席限制报名——仅 1 人提出，故只做到
 *                                  「登记 + 报名时拦截提示」，不做跨年度自动判定）
 * 18  教练/导师排班与指导记录      camp_mentor_slot + camp_mentor_log
 *                                （37 楼「教练/导师排班与指导记录」；25 楼「导师点评」）
 * 19  入营测试成绩               camp_entry_test
 *                                （001 人员确定；34/35 楼：分梯队要有依据，不能只凭印象）
 * 20  组队规则配置               camp_team_rule（蛇形/新老搭配/自由/指定）
 *                                （002 队伍组织；24 楼「组队规则配置（蛇形分组/新老搭配）」）
 * 21  集训每日一报               camp_daily_report
 *                                （19 楼「集训每日一报自动生成并推送」；13/25 楼数据看板同源）
 *
 * 既有表增列：
 *  - camp_camp：公示天数/名单状态/缺勤阈值/归寝时间/留校是否必填/缴费说明（16/35/41/3 楼）
 *  - camp_signup：确认时限与逾期自动释放（24 楼「逾期未确认自动释放名额并顺位递补」）
 * ==========================================================================*/

/* ==================================== 1 多校联赛系列（杭电/牛客多校一个系列挂 N 场） */
CREATE TABLE IF NOT EXISTS ms_series (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  camp_id INTEGER,                                 -- 归属营期（多校赛通常挂在暑假集训营下）
  name TEXT NOT NULL,                              -- 如「2026 杭电多校暑期联赛」
  short_name TEXT,                                 -- 列表页短名，如「HDU 2026」
  host_school TEXT,                                -- 主办方学校/组织（讨论区要求写清是谁办的）
  platform TEXT DEFAULT 'hdu',                     -- 字典 ms_platform：hdu/nowcoder/codeforces/luogu/other
  season TEXT DEFAULT 'summer',                    -- summer/winter，与 camp_type 口径一致
  year INTEGER,
  website TEXT,                                    -- 官方页面链接（只登记不抓取）
  leader_member_id INTEGER,                        -- 对接负责人（领队/竞赛部部长）
  status TEXT DEFAULT 'preparing',                 -- 字典 ms_series_status
  note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_msname ON ms_series(name, year);
CREATE INDEX IF NOT EXISTS idx_msseries ON ms_series(camp_id, status);

/* ==================================== 2 场次（含赛程日历与报名截止） */
CREATE TABLE IF NOT EXISTS ms_round (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  series_id INTEGER NOT NULL,
  camp_id INTEGER,                                 -- 冗余归属营期，方便按营统计
  round_no INTEGER NOT NULL,                       -- 第几场（系列内唯一）
  name TEXT,                                       -- 场次名，如「第 3 场」
  platform TEXT,                                   -- 缺省继承系列
  contest_url TEXT,                                -- 比赛页面链接
  contest_date TEXT NOT NULL,                      -- 开赛日期
  start_time TEXT,                                 -- 开赛时刻 HH:MM（冲突校验用）
  duration_min INTEGER DEFAULT 300,                -- 时长（分钟），默认 5 小时
  reg_deadline TEXT,                               -- 报名截止（早于 contest_date）
  problem_count INTEGER DEFAULT 0,                 -- 题目数，导入校验用
  status TEXT DEFAULT 'unopened',                  -- 字典 ms_round_status
  need_account INTEGER DEFAULT 1,                  -- 1=报名前必须绑定该平台 OJ 账号
  rank_locked INTEGER DEFAULT 0,                   -- 1=成绩已确认锁定，再导入需 force
  note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_msround ON ms_round(series_id, round_no);
CREATE INDEX IF NOT EXISTS idx_msround ON ms_round(contest_date, status);

/* ==================================== 4 OJ 账号绑定（队员 ↔ handle，成绩靠它对齐） */
CREATE TABLE IF NOT EXISTS ms_account (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL,
  platform TEXT NOT NULL,                          -- 字典 ms_platform
  handle TEXT NOT NULL,                            -- OJ 用户名，导入成绩时按它匹配会员
  is_primary INTEGER DEFAULT 1,                    -- 同平台多账号时标记主账号
  verified INTEGER DEFAULT 0, verified_by TEXT, verified_at TEXT,
  rating_last INTEGER,                             -- 最近一次平台 rating（仅登记，不抓取）
  note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_msacct ON ms_account(member_id, platform, handle);
CREATE INDEX IF NOT EXISTS idx_msacct_handle ON ms_account(platform, handle);

/* ==================================== 5 场次报名（与锁定名单强一致） */
CREATE TABLE IF NOT EXISTS ms_registration (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  round_id INTEGER NOT NULL,
  member_id INTEGER NOT NULL,
  handle TEXT,                                     -- 报名使用的账号（快照，改绑不影响历史）
  team_id INTEGER,                                 -- 队伍报名场景（如校队联队）
  seat TEXT,                                       -- 机房座位/考号
  status TEXT DEFAULT 'confirmed',                 -- 字典 ms_reg_status
  via TEXT DEFAULT 'manual',                       -- manual人工/roster按锁定名单导入
  confirmed_at TEXT, released INTEGER DEFAULT 0,    -- 1=逾期释放后被递补者顶替（第 24 楼）
  note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_msreg ON ms_registration(round_id, member_id);
CREATE INDEX IF NOT EXISTS idx_msreg ON ms_registration(round_id, status);

/* ==================================== 6 个人成绩（手动录入 / CSV 导入双模式） */
CREATE TABLE IF NOT EXISTS ms_result (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  round_id INTEGER NOT NULL,
  member_id INTEGER,                               -- 匹配不到会员时为空，进异常清单
  team_id INTEGER,
  handle TEXT,                                     -- 导入时的原始账号（留证）
  rank_orig INTEGER,                               -- 榜单原始名次（外校选手也在内）
  rank_camp INTEGER,                               -- 营内名次（剔除外校后重排，13 楼看板用）
  solved INTEGER, penalty INTEGER, score REAL,
  rating_change INTEGER,                           -- rating 变化（24 楼：计入会员档案）
  division TEXT,                                   -- 组别，沿用字典 ct_division（可空）
  source TEXT DEFAULT 'manual',                    -- 字典 ms_result_source
  batch_id INTEGER,                                -- 导入批次
  confirmed INTEGER DEFAULT 0, confirmed_by TEXT, confirmed_at TEXT,
  note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_msres ON ms_result(round_id, IFNULL(member_id, 0), IFNULL(handle, ''));
CREATE INDEX IF NOT EXISTS idx_msres ON ms_result(round_id, rank_camp);

/* ==================================== 8 逐题明细（补题清单与完成率的唯一数据源） */
CREATE TABLE IF NOT EXISTS ms_solve (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  round_id INTEGER NOT NULL,
  member_id INTEGER NOT NULL,
  prob_code TEXT NOT NULL,                         -- 题号 A/B/C…或平台题号
  prob_title TEXT,
  status TEXT DEFAULT 'none',                      -- 字典 ms_solve_status
  attempts INTEGER DEFAULT 0,                      -- 提交次数
  first_ac_time_min INTEGER,                       -- AC 用时（分钟），讲评看卡题
  is_solved INTEGER DEFAULT 0,
  batch_id INTEGER,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_mssolve ON ms_solve(round_id, member_id, prob_code);
CREATE INDEX IF NOT EXISTS idx_mssolve ON ms_solve(round_id, is_solved);

/* ==================================== 7 成绩导入批次（谁在什么时候导了哪份文件） */
CREATE TABLE IF NOT EXISTS ms_import_batch (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  round_id INTEGER NOT NULL,
  filename TEXT NOT NULL,
  mode TEXT DEFAULT 'full',                        -- full全量覆盖/incremental增量
  rows_total INTEGER DEFAULT 0, rows_ok INTEGER DEFAULT 0, rows_fail INTEGER DEFAULT 0,
  fail_detail TEXT,                                -- 失败行明细（JSON 数组，页面上可展开）
  operator TEXT, operated_at TEXT, rolled_back INTEGER DEFAULT 0, rolled_back_at TEXT,
  note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_msbatch ON ms_import_batch(round_id, id);

/* ==================================== 9 补题清单（自动生成 + 状态流转 + 核验） */
CREATE TABLE IF NOT EXISTS ms_makeup (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  camp_id INTEGER,
  round_id INTEGER,                                -- 来源场次；手工添加可为空
  member_id INTEGER NOT NULL,
  prob_code TEXT NOT NULL,
  prob_title TEXT,
  judge_link TEXT,
  source TEXT DEFAULT 'auto_round',                -- 字典 ms_makeup_source
  status TEXT DEFAULT 'pending',                   -- 字典 ms_makeup_status：pending/doing/solved/verified/overdue
  deadline TEXT,                                   -- 次日截止（18 楼：自动生成次日补题清单）
  solved_at TEXT, solution_ref TEXT,               -- 题解/提交记录引用（sys_attachment: xxx）
  verified_by TEXT, verified_at TEXT, verify_note TEXT,
  wrong_book_id INTEGER,                           -- 同步进错题本后的回链（避免重复入本）
  note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_msmakeup ON ms_makeup(member_id, prob_code, IFNULL(round_id, 0));
CREATE INDEX IF NOT EXISTS idx_msmakeup ON ms_makeup(member_id, status);
CREATE INDEX IF NOT EXISTS idx_msmakeup_r ON ms_makeup(round_id, status);

/* ==================================== 10 赛后复盘记录 */
CREATE TABLE IF NOT EXISTS ms_review (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  round_id INTEGER, camp_id INTEGER,
  level TEXT DEFAULT 'round',                      -- 字典 ms_review_level：round/team/personal
  team_id INTEGER, member_id INTEGER,
  title TEXT, content TEXT NOT NULL,
  problem_focus TEXT,                              -- 本场暴露的知识点（逗号分隔，字典 qb 知识点可对齐）
  next_action TEXT,                                -- 下次训练要改什么
  author TEXT, review_date TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_msreview ON ms_review(IFNULL(round_id, 0), level, IFNULL(team_id, 0), IFNULL(member_id, 0));
CREATE INDEX IF NOT EXISTS idx_msreview ON ms_review(camp_id, review_date);

/* ==================================== 11 名单公示与锁定（35 楼核心主张） */
CREATE TABLE IF NOT EXISTS camp_roster_lock (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  camp_id INTEGER NOT NULL,
  lock_no INTEGER NOT NULL,                        -- 第几轮公示（同营可多轮，历史不覆盖）
  stage TEXT DEFAULT 'publicity',                  -- 字典 roster_lock_stage：draft/publicity/final/locked
  member_ids TEXT,                                 -- 名单快照（JSON 数组 [{id,name,student_no,tier}]）
  member_count INTEGER DEFAULT 0,
  public_at TEXT, lock_at TEXT, public_days INTEGER DEFAULT 3,
  operator TEXT, note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_rosterlock ON camp_roster_lock(camp_id, lock_no);
CREATE INDEX IF NOT EXISTS idx_rosterlock ON camp_roster_lock(camp_id, stage);

/* ==================================== 12 锁定后的变更申请（双签） */
CREATE TABLE IF NOT EXISTS camp_roster_change (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  camp_id INTEGER NOT NULL, roster_lock_id INTEGER,
  member_id INTEGER NOT NULL,
  change_type TEXT NOT NULL,                       -- 字典 roster_change_type：add/remove/replace/restore
  reason TEXT NOT NULL,
  applicant TEXT, applicant_role TEXT, apply_at TEXT,
  captain_approver TEXT, captain_at TEXT,          -- 第一签：队长/竞赛部负责人
  dept_approver TEXT, dept_at TEXT,                -- 第二签：副会长/主席
  approve_status TEXT DEFAULT 'pending',           -- 字典 roster_change_status
  reject_reason TEXT,
  note TEXT,                                       -- 审批备注（通过时也要留话，35 楼「有据可依」）
  absence_count INTEGER,                           -- 触发变更时的缺勤统计（有据可依）
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_rosterchg ON camp_roster_change(camp_id, approve_status);

/* ==================================== 13 营内淘汰与动态调队（除名/候补补录/回退） */
CREATE TABLE IF NOT EXISTS camp_elimination (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  camp_id INTEGER NOT NULL,
  member_id INTEGER NOT NULL,
  action TEXT NOT NULL,                            -- 字典 elimination_type：remove/backup_promote/transfer/restore
  reason TEXT NOT NULL,                            -- 除名原因（无故缺席达阈值/主动退出/违纪）
  talk_note TEXT,                                  -- 谈话记录（34 楼：不能一删了之）
  absence_count INTEGER, threshold INTEGER,        -- 缺勤次数与阈值（预警依据）
  replaced_by INTEGER,                             -- 候补补录时顶替进来的人
  roster_change_id INTEGER,                        -- 关联变更审批单
  status TEXT DEFAULT 'effect',                    -- 字典 elimination_status：effect/rolled_back
  effective_at TEXT, operator TEXT, rollback_note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_campelim ON camp_elimination(camp_id, action, status);

/* ==================================== 14 集训费用：标准配置 + 缴费登记 */
CREATE TABLE IF NOT EXISTS camp_fee_plan (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  camp_id INTEGER NOT NULL,
  item TEXT NOT NULL,                              -- 资料费/住宿费/伙食补贴/报名费/队服
  amount REAL DEFAULT 0,
  mandatory INTEGER DEFAULT 1,                     -- 0=自愿项目，不计入欠费
  standard_note TEXT,                              -- 收费标准说明（公示用）
  status TEXT DEFAULT 'active',
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_campfeeplan ON camp_fee_plan(camp_id, item);

CREATE TABLE IF NOT EXISTS camp_fee_payment (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  camp_id INTEGER NOT NULL, plan_id INTEGER,
  member_id INTEGER NOT NULL,
  item TEXT NOT NULL,
  expect_amount REAL DEFAULT 0, paid_amount REAL DEFAULT 0,
  status TEXT DEFAULT 'unpaid',                    -- 字典 camp_fee_status：unpaid/partial/paid/waived
  method TEXT,                                     -- 字典 camp_fee_method
  paid_at TEXT, voucher_no TEXT, invoice_no TEXT,
  recorder TEXT, remind_count INTEGER DEFAULT 0, last_remind_at TEXT,
  note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_campfeepay ON camp_fee_payment(camp_id, member_id, item);
CREATE INDEX IF NOT EXISTS idx_campfeepay ON camp_fee_payment(camp_id, status);

/* ==================================== 15 留校申请与材料管理（41 楼原文主张） */
CREATE TABLE IF NOT EXISTS camp_stay_apply (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  camp_id INTEGER NOT NULL, member_id INTEGER NOT NULL,
  dorm_no TEXT, bed_no TEXT,
  start_date TEXT, end_date TEXT,
  guardian_name TEXT, guardian_phone TEXT, guardian_relation TEXT,
  consent_ref TEXT,                                -- 家长知情同意书（sys_attachment: xxx）
  counselor_name TEXT, counselor_phone TEXT,       -- 辅导员联系方式（留校必须留到人）
  safety_confirm INTEGER DEFAULT 0,                -- 学生本人安全承诺
  status TEXT DEFAULT 'pending',                   -- 字典 stay_apply_status
  reviewer TEXT, reviewed_at TEXT, reject_reason TEXT,
  archive_no TEXT,                                 -- 审核通过后的归档编号（可查询导出）
  note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_campstay ON camp_stay_apply(camp_id, member_id, start_date);
CREATE INDEX IF NOT EXISTS idx_campstay ON camp_stay_apply(camp_id, status);

/* ==================================== 16 离营/外出登记（事前申请 + 归寝闭环） */
CREATE TABLE IF NOT EXISTS camp_outing (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  camp_id INTEGER NOT NULL, member_id INTEGER NOT NULL,
  out_type TEXT DEFAULT 'errand',                  -- 字典 outing_type
  out_at TEXT, expect_back_at TEXT, actual_back_at TEXT,
  destination TEXT, companion TEXT, contact TEXT,
  reason TEXT NOT NULL,
  safety_confirm INTEGER DEFAULT 0,                -- 35 楼：外出附安全确认
  leave_id INTEGER,                                -- 关联 camp_leave（请假单）
  status TEXT DEFAULT 'out',                       -- 字典 outing_status
  approver TEXT, approved_at TEXT,
  overdue_marked INTEGER DEFAULT 0,                -- 超时已预警（幂等标记）
  note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_campouting ON camp_outing(camp_id, status, expect_back_at);
CREATE UNIQUE INDEX IF NOT EXISTS uq_campout ON camp_outing(member_id, out_at);

/* ==================================== 17 黑名单（无故缺席限制报名，14 楼） */
CREATE TABLE IF NOT EXISTS camp_blacklist (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL,
  camp_id INTEGER,                                 -- 触发限制的营期（可空=历史累计）
  source TEXT DEFAULT 'absence',                   -- 字典 blacklist_source
  reason TEXT NOT NULL,
  absence_count INTEGER,
  level TEXT DEFAULT 'warn',                       -- 字典 blacklist_level：warn提醒/block禁止报名
  effective_from TEXT, effective_to TEXT,
  status TEXT DEFAULT 'active',                    -- 字典 blacklist_status
  operator TEXT, release_note TEXT, released_by TEXT, released_at TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_campbl ON camp_blacklist(member_id, effective_from);
CREATE INDEX IF NOT EXISTS idx_campbl ON camp_blacklist(member_id, status, level);

/* ==================================== 18 教练/导师排班与指导记录（37 楼） */
CREATE TABLE IF NOT EXISTS camp_mentor_slot (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  camp_id INTEGER NOT NULL,
  staff_member_id INTEGER NOT NULL,                -- 教练/导师（会员表内的教师或高年级）
  slot_date TEXT NOT NULL,
  weekday TEXT, start_time TEXT, end_time TEXT,
  topic TEXT, place TEXT, hours REAL DEFAULT 2,
  target_tier TEXT,                                -- 面向梯队（集训一组/二组）
  status TEXT DEFAULT 'scheduled',
  note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_mentorslot ON camp_mentor_slot(camp_id, staff_member_id, slot_date, start_time);
CREATE INDEX IF NOT EXISTS idx_mentorslot ON camp_mentor_slot(slot_date, status);

CREATE TABLE IF NOT EXISTS camp_mentor_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  camp_id INTEGER NOT NULL, slot_id INTEGER,
  staff_member_id INTEGER NOT NULL,
  member_id INTEGER, team_id INTEGER,              -- 空表示面向全组
  mode TEXT DEFAULT 'group',                       -- 字典 mentor_mode：group/personal/online
  log_date TEXT, topic TEXT, content TEXT NOT NULL,
  question TEXT,                                   -- 学员提出的问题
  followup TEXT,                                   -- 后续跟进事项（25 楼「导师点评」）
  duration_min INTEGER DEFAULT 60,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_mentorlog ON camp_mentor_log(camp_id, log_date);
CREATE INDEX IF NOT EXISTS idx_mentorlog_m ON camp_mentor_log(member_id, log_date);

/* ==================================== 19 入营测试成绩（分梯队要有依据） */
CREATE TABLE IF NOT EXISTS camp_entry_test (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  camp_id INTEGER NOT NULL, member_id INTEGER NOT NULL,
  test_name TEXT NOT NULL DEFAULT '入营测试',
  score REAL, rank_in_camp INTEGER,
  tier_suggest TEXT,                               -- 建议梯队，字典 member_tier
  source TEXT DEFAULT 'manual',                    -- 字典 ms_result_source
  tested_at TEXT, note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_entrytest ON camp_entry_test(camp_id, member_id, test_name);
CREATE INDEX IF NOT EXISTS idx_entrytest ON camp_entry_test(camp_id, score);

/* ==================================== 20 组队/分组规则配置（24 楼蛇形分组） */
CREATE TABLE IF NOT EXISTS camp_team_rule (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  camp_id INTEGER NOT NULL,
  rule_mode TEXT DEFAULT 'snake',                  -- 字典 team_rule_mode
  team_size INTEGER DEFAULT 3, max_teams INTEGER DEFAULT 0,
  seed_field TEXT DEFAULT 'entry_test',            -- 排序依据：entry_test/rating/total_score
  allow_cross_grade INTEGER DEFAULT 1,             -- 0=同年级优先
  senior_ratio TEXT,                               -- 新老搭配约束（JSON {min,max}）
  version INTEGER DEFAULT 1, active INTEGER DEFAULT 1,
  applied_at TEXT, applied_by TEXT,                -- 已按本规则生成分组的记录
  note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_teamrule ON camp_team_rule(camp_id, version);

/* ==================================== 21 集训每日一报（19 楼自动汇总并推送） */
CREATE TABLE IF NOT EXISTS camp_daily_report (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  camp_id INTEGER NOT NULL,
  report_date TEXT NOT NULL, day_no INTEGER,
  attendance TEXT,                                 -- 应到/实到/请假/缺勤（JSON）
  task_stat TEXT,                                  -- 交题量/人均 AC/未过题（JSON）
  makeup_stat TEXT,                                -- 补题完成率与逾期数（JSON）
  roster_stat TEXT,                                -- 名单变动（JSON）
  safety TEXT,                                     -- 外出未归/留校异常（JSON）
  highlight TEXT, issue TEXT,
  content TEXT,                                    -- 渲染后的正文（推送与导出用）
  status TEXT DEFAULT 'draft',                     -- draft/published
  publisher TEXT, published_at TEXT, pushed INTEGER DEFAULT 0, push_at TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_dailyreport ON camp_daily_report(camp_id, report_date);
CREATE INDEX IF NOT EXISTS idx_dailyreport ON camp_daily_report(report_date, status);

/* ==================================== 既有表增列 */
ALTER TABLE camp_camp ADD COLUMN roster_public_days INTEGER DEFAULT 3;   -- 35 楼：公示 3 天
ALTER TABLE camp_camp ADD COLUMN roster_status TEXT DEFAULT 'draft';     -- 字典 roster_lock_stage
ALTER TABLE camp_camp ADD COLUMN absence_threshold INTEGER DEFAULT 3;    -- 35 楼：缺勤达阈值触发淘汰预警
ALTER TABLE camp_camp ADD COLUMN curfew_time TEXT DEFAULT '22:30';       -- 3 楼：归寝与查寝时间
ALTER TABLE camp_camp ADD COLUMN stay_required INTEGER DEFAULT 1;        -- 41 楼：留校必须走申请
ALTER TABLE camp_camp ADD COLUMN fee_notice TEXT;                        -- 16 楼：收费口径公示说明

ALTER TABLE camp_signup ADD COLUMN confirm_deadline TEXT;                -- 24 楼：确认时限
ALTER TABLE camp_signup ADD COLUMN confirmed_at TEXT;
ALTER TABLE camp_signup ADD COLUMN auto_released INTEGER DEFAULT 0;      -- 1=逾期未确认被自动释放

/* 集训分组直接复用队伍域（不新建 camp_group）：按规则生成的组挂 camp_id 与来源规则版本 */
ALTER TABLE team_team ADD COLUMN camp_id INTEGER;
ALTER TABLE team_team ADD COLUMN rule_from INTEGER;
CREATE INDEX IF NOT EXISTS idx_team_camp ON team_team(camp_id, team_type);
