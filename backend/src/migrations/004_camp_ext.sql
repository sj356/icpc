/* ============================================================================
 * 004_camp_ext.sql —— 集训管理子系统增强（来源：学习通《UML与软件工程建模》
 * 主题讨论 4「寒假集训管理」50 条回复的共识清单）
 *
 *  1  集训模拟赛打包      qb_mock_paper.camp_id / round_no          （39/50 楼，新增呼声第一）
 *  2  考勤按营归集        trn_checkin.camp_id / slot + 营内考勤规则  （22/50 楼：考勤唯一归训练，集训只是应用场景）
 *  3  集训请假与销假审批  camp_leave                                （39/50 楼）
 *  4  定向公告与已读回执  camp_notice                               （31/50 楼）
 *  5  学员集训状态看板    无新表，跨表聚合 camp_camp.join_tag 结果缓存
 *  6  计划版本与模板复用  camp_plan_version                         （22/50 楼留痕 + 7/50 楼复制往年）
 *  7  每日小结            trn_review.camp_id / day_no               （25/50 楼：产生在每日训练，汇总在总结）
 *  8  紧急联系人与安全报备 camp_member_extra / camp_safety_report    （17/50 + 5/50 楼）
 *  9  报名候补与拒绝原因  camp_signup.reject_reason / waitlist_pos   （18/50 楼）
 * 10  集训积分与奖惩联动  trn_point.camp_id / asm_reward_punish.camp_id（9/50 楼）
 * 11  物资领用台账        camp_material / camp_material_record       （34/50 楼：只做台账，进销存暂缓）
 * 12  资料课件归档        trn_resource.camp_id / schedule_id         （23/50 楼）
 * 13  讲师与课程反馈      camp_course_feedback                       （9/50 楼）
 * 14  集训报表导出        无新表，report.js 增加 camp_report / camp_archive 两个模板
 * 15  住宿登记与花名册    camp_member_extra.room_no / bed_no          （28/50 楼：仅登记，不自动排房）
 *
 * 与讨论区一致的暂缓/剔除项：家长沟通平台（8 楼提及，6 楼建议剔除，大学生不适用）、
 * 心理辅导档案（32 楼指出隐私风险，只留 health_note 文本备注，不建心理量表）、
 * 费用报销与食宿结算（5 处提及即暂缓）、物资进销存/采购/报废/RFID、
 * 人脸识别与 GPS 定位打卡（一期用签到码 + 手动补签）、AI 自动排课与自动生成总结、
 * 外部 OJ 自动拉取（与主题 3 同口径，继续用 camp_stage_test / trn_score 手动录入）。
 * ==========================================================================*/

/* ---------------------------------------------------- 3 集训请假与销假 */
CREATE TABLE IF NOT EXISTS camp_leave (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  camp_id INTEGER NOT NULL, member_id INTEGER NOT NULL,
  leave_type TEXT DEFAULT 'affair',                 -- sick病假/affair事假/public公假/contest比赛外出/other其他
  start_date TEXT NOT NULL, end_date TEXT NOT NULL,
  slots TEXT,                                       -- 涉及签到时段 JSON，空表示全天
  reason TEXT NOT NULL, evidence TEXT,              -- 事由 + 证明附件
  status TEXT DEFAULT 'pending',                    -- pending待审/approved通过/rejected驳回/cancelled已销假/void作废
  approver TEXT, approve_at TEXT, approve_note TEXT,
  cancel_at TEXT, cancel_note TEXT,                 -- 销假（提前归队）
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_cleave_camp ON camp_leave(camp_id, status, start_date);
CREATE INDEX IF NOT EXISTS idx_cleave_member ON camp_leave(member_id, start_date);

/* ------------------------------------------- 6 集训计划版本快照与模板 */
CREATE TABLE IF NOT EXISTS camp_plan_version (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  camp_id INTEGER NOT NULL, version_no INTEGER NOT NULL,
  title TEXT, change_note TEXT,
  snapshot TEXT NOT NULL,                           -- 该版本的计划+课表 JSON 快照
  item_count INTEGER DEFAULT 0,
  is_template INTEGER DEFAULT 0,                    -- 1=另存为可复用模板
  template_code TEXT, template_name TEXT,
  used_count INTEGER DEFAULT 0,                     -- 被复用了多少次
  published_by TEXT, published_at TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_cver ON camp_plan_version(camp_id, version_no);
CREATE INDEX IF NOT EXISTS idx_cver_tpl ON camp_plan_version(is_template, camp_id);

/* ------------------------------------------- 11 物资台账 + 领用归还流水 */
CREATE TABLE IF NOT EXISTS camp_material (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  camp_id INTEGER NOT NULL, code TEXT, name TEXT NOT NULL,
  mat_type TEXT DEFAULT 'book',                     -- book教材/handout打印资料/device设备/consumable耗材/other其他
  spec TEXT, unit TEXT DEFAULT '件',
  qty_total INTEGER DEFAULT 0, qty_issued INTEGER DEFAULT 0,   -- 台账余量（不做采购/报废/库存预警）
  keeper_member_id INTEGER, place TEXT,
  status TEXT DEFAULT 'in_stock',                   -- in_stock在库/issued已发放/returned已归还/broken损坏
  remark TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_cmat_camp ON camp_material(camp_id, mat_type);

CREATE TABLE IF NOT EXISTS camp_material_record (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  material_id INTEGER NOT NULL, camp_id INTEGER NOT NULL, member_id INTEGER NOT NULL,
  action TEXT DEFAULT 'borrow',                     -- borrow领用/return归还/exchange换发
  qty INTEGER DEFAULT 1,
  borrow_at TEXT, due_date TEXT, return_at TEXT,
  item_condition TEXT DEFAULT 'good',               -- good完好/damaged损坏/lost丢失
  note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_cmrec_camp ON camp_material_record(camp_id, member_id, action);

/* --------------------------- 8/15 营员补充信息（住宿 + 紧急联系人 + 健康备注） */
CREATE TABLE IF NOT EXISTS camp_member_extra (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  camp_id INTEGER NOT NULL, member_id INTEGER NOT NULL,
  room_no TEXT, bed_no TEXT, live_type TEXT DEFAULT 'dorm',   -- dorm集中住宿/commute走读/stay留校
  join_status TEXT DEFAULT 'confirmed',                       -- pending待确认/confirmed已确认/leave请假/injury伤病/quit退出/checked_in已报到/checked_out已离营
  emergency_name TEXT, emergency_phone TEXT, emergency_relation TEXT,
  health_note TEXT, diet_note TEXT,                           -- 只做文本备注，不建心理/健康量表
  bus_info TEXT,                                              -- 交通/接送信息
  remark TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_cextra ON camp_member_extra(camp_id, member_id);

/* ------------------------------------------- 8 安全报备（外出/留校/突发处置） */
CREATE TABLE IF NOT EXISTS camp_safety_report (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  camp_id INTEGER NOT NULL, member_id INTEGER,
  report_type TEXT DEFAULT 'outing',                -- outing外出报备/stay留校申报/night_absent夜不归宿/incident突发处置/check_in报到/check_out离营
  occur_date TEXT, occur_time TEXT, place TEXT, companion TEXT,
  contact TEXT, content TEXT NOT NULL,
  risk_level TEXT DEFAULT 'low',                    -- low低/mid中/high高
  status TEXT DEFAULT 'reported',                   -- reported已报备/confirmed已确认/handled已处置/closed已闭环
  handler TEXT, handled_at TEXT, handle_note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_csafe_camp ON camp_safety_report(camp_id, report_type, status);

/* ------------------------------------------- 4 集训定向公告 + 已读回执 */
CREATE TABLE IF NOT EXISTS camp_notice (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  camp_id INTEGER NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL,
  target TEXT DEFAULT 'all',                        -- all全体/tier按梯队/group按分组/member定向
  target_value TEXT,                                -- 目标值（梯队码/组名/会员 id JSON）
  level TEXT DEFAULT 'normal',                      -- normal普通/urgent紧急（置顶 + 强提醒）
  need_ack INTEGER DEFAULT 0,                       -- 1=要求回执确认
  publisher TEXT, published_at TEXT,
  read_count INTEGER DEFAULT 0, total_count INTEGER DEFAULT 0,
  remind_count INTEGER DEFAULT 0,                   -- 催办次数
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_cnotice_camp ON camp_notice(camp_id, published_at);

/* ------------------------------------------- 13 讲师与课程反馈 */
CREATE TABLE IF NOT EXISTS camp_course_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  camp_id INTEGER NOT NULL, schedule_id INTEGER, member_id INTEGER NOT NULL,
  teacher_member_id INTEGER, course_topic TEXT,
  rating INTEGER DEFAULT 3,                         -- 1~5 星
  difficulty TEXT DEFAULT 'fit',                    -- easy偏易/fit适中/hard偏难
  pace TEXT DEFAULT 'fit',                          -- slow偏慢/fit适中/fast偏快
  content TEXT,                                     -- 建议内容（可空）
  anonymous INTEGER DEFAULT 0,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_cfb_camp ON camp_course_feedback(camp_id, schedule_id);

/* ---------------------------------------------------- 增列：关联到具体营期 */
ALTER TABLE qb_mock_paper ADD COLUMN camp_id INTEGER;             -- 1 营内模拟赛归属
ALTER TABLE qb_mock_paper ADD COLUMN round_no INTEGER;            -- 1 集训第几场
ALTER TABLE qb_mock_paper ADD COLUMN standings_note TEXT;         -- 1 赛后讲评与复盘要点

ALTER TABLE trn_checkin ADD COLUMN camp_id INTEGER;               -- 2 考勤按营归集
ALTER TABLE trn_checkin ADD COLUMN slot TEXT;                     -- 2 morning/afternoon/evening（每日多次签到）
ALTER TABLE trn_checkin ADD COLUMN checkin_code TEXT;             -- 2 签到码（防代签，一期不做人脸/定位）

ALTER TABLE trn_review ADD COLUMN camp_id INTEGER;                -- 7 每日小结归属营期
ALTER TABLE trn_review ADD COLUMN day_no INTEGER;                 -- 7 集训第几天

ALTER TABLE trn_resource ADD COLUMN camp_id INTEGER;              -- 12 资料归档到营
ALTER TABLE trn_resource ADD COLUMN schedule_id INTEGER;          -- 12 关联到具体课次

ALTER TABLE trn_point ADD COLUMN camp_id INTEGER;                 -- 10 集训期积分结算
ALTER TABLE asm_reward_punish ADD COLUMN camp_id INTEGER;         -- 10 集训奖惩/违纪

ALTER TABLE camp_signup ADD COLUMN reject_reason TEXT;            -- 9 拒绝原因落库
ALTER TABLE camp_signup ADD COLUMN waitlist_pos INTEGER;          -- 9 候补排位
ALTER TABLE camp_signup ADD COLUMN tier TEXT;                     -- 9 入营梯队（与 mem_member.tier 口径一致）

ALTER TABLE camp_camp ADD COLUMN current_version INTEGER DEFAULT 0;   -- 6 当前计划版本号
ALTER TABLE camp_camp ADD COLUMN template_from INTEGER;               -- 6 由哪个模板复制而来
ALTER TABLE camp_camp ADD COLUMN checkin_slots TEXT;                  -- 2 本营签到时段配置 JSON
ALTER TABLE camp_camp ADD COLUMN intensity TEXT DEFAULT 'standard';   -- 2 训练强度分级 standard/strong/sprint
ALTER TABLE camp_camp ADD COLUMN room TEXT;                           -- 15 主场地/教室
ALTER TABLE camp_camp ADD COLUMN contact_note TEXT;                   -- 8 带队联络与应急说明
