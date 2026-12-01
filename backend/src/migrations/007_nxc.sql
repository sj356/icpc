/* ============================================================================
 * 007_nxc.sql —— 非 XCPC 比赛报名管理子系统增强
 * 来源：学习通《UML与软件工程建模》主题讨论 6「6、非XCPC比赛报名管理」41 条回复
 *       （老师给出 FR-NXC-001~006，其中 001~004 按比赛名称拆功能）
 *
 * 讨论区共识与本文件对应关系：
 *  1  报名字段模板化              ct_form_field + ct_contest 增列 reg_mode/division_config
 *                                （2/5/8/9/11/13/16/18/19/23/28/29/30/31/33/34/35/36/40 楼：
 *                                  不要把蓝桥杯/码蹄杯/天梯赛/百度之星拆成四个功能，
 *                                  改为「通用报名 + 赛事配置」，新增比赛只改配置不改代码）
 *  2  报名状态机与修改留痕        ct_reg_history + ct_registration 增列 form_data/resubmit_count
 *                                （25/28/31 楼：草稿→待审→通过/驳回→重提→归档，驳回要能改完再交）
 *  3  名额候补与自动递补          ct_registration 增列 waitlist_pos
 *                                （18/20/21/27/28 楼：蓝桥杯/天梯赛以学校为单位有名额，要选拔与递补）
 *  4  组别赛道与团体总分          ct_team_score + ct_result 增列 division/rank_national
 *                                （1/3/13/21 楼：天梯赛分 A/B/C 组，要团体分与校际排名）
 *  5  官方格式名单导出            无表，读 ct_form_field + ct_registration.form_data
 *                                （10/18/25/26/30 楼：管理员要一键导出主办方要的表）
 *  6  外出参赛与差旅安全登记      ct_trip
 *                                （25/29/30/31 楼：领队、集合、车次酒店、保险、紧急联系人、外出审批）
 *  7  参赛材料归档                ct_doc
 *                                （10/18/25/32 楼：报名表、证件照、准考证、回执、获奖证书扫描件）
 *  8  个人参赛履历聚合            无新表，读 ct_registration/ct_result/ct_fee_record/ct_doc
 *                                （4/8/14/16/20/26/34 楼：获奖与参赛记录进会员档案）
 *  9  缴费对账台账                ct_registration 增列 paid_at + 读 ct_fee_record
 *                                （18/29/37 楼：不做在线支付，但缴费状态、欠费与票据齐全率要有）
 * 10  节点催办扫描                sys_remind_log
 *                                （24/27/40 楼：报名截止/缴费截止倒计时提醒；系统内无定时器，
 *                                  做成幂等扫描接口，由外部 cron 或人工按钮触发）
 *
 * 与讨论区一致的暂缓/不做：外部赛事官网自动报名与爬虫（2/10/14/18/22/38 楼）、
 * 在线支付与自动退费（4/15/27/29/31/37 楼）、车辆调度与自动订票（6/8/9/16/29/30 楼）、
 * 参赛经验分享社区（1/9/16/29 楼，只保留 4.8 节已有的 /contests/experience 只读归档）、
 * 官网成绩自动同步（14/29 楼）、智能匹配队友（28/29 楼）、AI 生成赛事报告。
 * ==========================================================================*/

/* ---------------------------------------- 1 报名表单字段模板（配置化报名的核心） */
CREATE TABLE IF NOT EXISTS ct_form_field (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contest_id INTEGER NOT NULL,
  key TEXT NOT NULL,                             -- 字段标识，写入 ct_registration.form_data 的同名键
  label TEXT NOT NULL,                           -- 表单显示名，如「参赛组别」「证件照」
  field_type TEXT DEFAULT 'text',                -- text/textarea/number/date/select/phone/idcard/file/checkbox
  required INTEGER DEFAULT 0,                    -- 1=必填，缺失直接拒绝报名
  options TEXT,                                  -- select 类型的候选值（JSON 数组）
  pattern TEXT,                                  -- 可选正则，进一步约束手机号/证件号等
  max_length INTEGER DEFAULT 0,                  -- >0 时按字符数限长
  sensitive INTEGER DEFAULT 0,                   -- 1=敏感字段（身份证/手机号），列表与导出默认脱敏
  help_text TEXT,                                -- 填报提示，如「与学籍一致，用于主办方注册」
  sort INTEGER DEFAULT 0,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ctfield ON ct_form_field(contest_id, key);
CREATE INDEX IF NOT EXISTS idx_ctfield ON ct_form_field(contest_id, sort);

/* ---------------------------------------- 2 报名状态机留痕（谁在什么时候改了什么） */
CREATE TABLE IF NOT EXISTS ct_reg_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  registration_id INTEGER NOT NULL,
  contest_id INTEGER,
  from_status TEXT, to_status TEXT,
  action TEXT NOT NULL,                          -- submit/approve/reject/resubmit/withdraw/promote/waitlist/update_form
  actor TEXT, actor_role TEXT,
  reason TEXT,                                   -- 驳回原因/撤回原因/递补说明
  snapshot TEXT,                                 -- 本次变更的关键字段快照（JSON）
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_ctreghis ON ct_reg_history(registration_id, id);

/* ---------------------------------------- 6 外出参赛与差旅安全登记 */
CREATE TABLE IF NOT EXISTS ct_trip (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contest_id INTEGER NOT NULL,
  registration_id INTEGER,                       -- 可挂具体报名（个人/队伍），为空表示整队统一行程
  leader_member_id INTEGER NOT NULL,             -- 领队（讨论区反复强调要有责任人）
  depart_date TEXT, return_date TEXT,
  transport TEXT,                                -- rail/bus/charter/self/flight，字典 ct_transport
  transport_no TEXT,                             -- 车次/航班号
  hotel TEXT, room_plan TEXT,                    -- 住宿与分房方案
  gather_info TEXT,                              -- 集合时间地点
  insurance_company TEXT, insurance_no TEXT,     -- 保险登记（只做登记与到期提醒，不对接投保）
  emergency_contact TEXT, emergency_phone TEXT,  -- 紧急联系人
  member_ids TEXT,                               -- 出行人会员 id（JSON 数组）
  approve_status TEXT DEFAULT 'pending',         -- 字典 ct_trip_status
  approver TEXT, approved_at TEXT, reject_reason TEXT,
  budget_amount REAL DEFAULT 0, settle_amount REAL DEFAULT 0,   -- 预算/实际，费用明细仍归 ct_fee_record
  note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_cttrip ON ct_trip(contest_id, depart_date);

/* ---------------------------------------- 7 参赛材料归档 */
CREATE TABLE IF NOT EXISTS ct_doc (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contest_id INTEGER NOT NULL,
  registration_id INTEGER, member_id INTEGER,
  doc_type TEXT NOT NULL DEFAULT 'other',        -- 字典 ct_doc_type：报名表/证件照/准考证/回执/获奖证书/保险单/通知
  name TEXT NOT NULL,                            -- 材料名，如「2026 蓝桥杯报名表-张三」
  ref TEXT,                                      -- 外部存储引用（sys_attachment: xxx），系统不存二进制
  need_submit_official INTEGER DEFAULT 0,        -- 1=需统一提交主办方（导出打包时的判据）
  verified INTEGER DEFAULT 0, verified_by TEXT, verified_at TEXT,   -- 管理员核验状态
  remark TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_ctdoc ON ct_doc(contest_id, doc_type);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ctdoc ON ct_doc(contest_id, member_id, doc_type, name);

/* ---------------------------------------- 4 团体总分（天梯赛等按学校/组别汇总） */
CREATE TABLE IF NOT EXISTS ct_team_score (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contest_id INTEGER NOT NULL,
  division TEXT,                                 -- 组别/赛道，字典 ct_division
  team_id INTEGER,                               -- 校队/分组队伍
  school TEXT,                                   -- 校际排名场景下的学校名（本校赛可空）
  member_count INTEGER DEFAULT 0,
  individual_sum REAL DEFAULT 0,                 -- 队员个人分累加
  bonus REAL DEFAULT 0,                          -- 团体附加分
  total_score REAL DEFAULT 0,
  rank_in_school INTEGER,                        -- 校内名次
  rank_national INTEGER,                         -- 团体全国名次（外部录入）
  computed_at TEXT, note TEXT,
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_cttscore ON ct_team_score(contest_id, IFNULL(team_id, 0), IFNULL(division, ''));
CREATE INDEX IF NOT EXISTS idx_cttscore ON ct_team_score(contest_id, division);

/* ---------------------------------------- 10 催办扫描日志（保证同一节点只催一次） */
CREATE TABLE IF NOT EXISTS sys_remind_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scene TEXT NOT NULL,                           -- contest_reg / contest_pay / contest_doc
  biz_id INTEGER NOT NULL,                       -- 赛事 id
  member_id INTEGER NOT NULL,
  node TEXT NOT NULL,                            -- 去重键：如 reg_deadline_3 / unpaid / doc_missing
  sent_at TEXT, channel TEXT DEFAULT 'inner',
  created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT, is_deleted INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_remindlog ON sys_remind_log(scene, biz_id, member_id, node);

/* ---------------------------------------- 既有表增列 */
ALTER TABLE ct_contest ADD COLUMN reg_mode TEXT DEFAULT 'both';          -- both/personal/team，报名模式配置
ALTER TABLE ct_contest ADD COLUMN division_config TEXT;                  -- 本赛事启用的组别（JSON 数组，取自字典 ct_division）
ALTER TABLE ct_contest ADD COLUMN official_url TEXT;                     -- 主办方报名/通知页链接（只登记不抓取）
ALTER TABLE ct_contest ADD COLUMN need_trip_approve INTEGER DEFAULT 0;   -- 1=外出参赛需走审批
ALTER TABLE ct_contest ADD COLUMN remind_days TEXT;                      -- 催办节点（JSON 数组，如 [7,3,1]）
ALTER TABLE ct_contest ADD COLUMN min_members INTEGER DEFAULT 0;         -- 组队人数下限，0=沿用 XCPC 3 人规则
ALTER TABLE ct_contest ADD COLUMN max_members INTEGER DEFAULT 0;         -- 组队人数上限，0=不限（天梯赛可 5 人）
ALTER TABLE ct_contest ADD COLUMN allow_waitlist INTEGER DEFAULT 1;      -- 0=名额满直接拒绝，1=转候补队列

ALTER TABLE ct_registration ADD COLUMN division TEXT;                    -- 报名组别/赛道
ALTER TABLE ct_registration ADD COLUMN form_data TEXT;                   -- 自定义表单填写值（JSON 对象）
ALTER TABLE ct_registration ADD COLUMN waitlist_pos INTEGER;             -- 候补位次，非候补为 NULL
ALTER TABLE ct_registration ADD COLUMN resubmit_count INTEGER DEFAULT 0; -- 驳回后重新提交次数
ALTER TABLE ct_registration ADD COLUMN paid_at TEXT;                     -- 缴费登记时间
ALTER TABLE ct_registration ADD COLUMN withdrawn_at TEXT;                -- 撤回时间（触发递补）

ALTER TABLE ct_result ADD COLUMN division TEXT;                          -- 成绩所属组别，支持分组排名
ALTER TABLE ct_result ADD COLUMN rank_national INTEGER;                  -- 个人全国/赛道名次（外部录入）
ALTER TABLE ct_result ADD COLUMN source TEXT DEFAULT 'manual';           -- manual人工录入/import外部导入
