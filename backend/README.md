# ICPC 协会管理系统 · 后端说明文档

> 课程：《UML 与软件工程建模》软件需求分析实践（学习通讨论区主题 1「ICPC 协会管理功能」）
> 需求来源：老师功能表 FR-MEM-001~008 + 30 条同学回复 + AI 助教示范答案（FR-MEM-009~012）
> 交付：`backend/`（Express + node:sqlite，30 个模块 / **776 条接口** / **165 张业务表**）与 `frontend/`（零构建单页应用，13 个视图 / **38 个页面**）；回归 **58 段 1332 项冒烟断言全绿**，另有 **5 身份 421 项前端渲染验收**（`node test/uismoke.js all`）
> 需求来源含九次讨论的共识清单，功能已全部落地：主题讨论 2「知识点题库管理子系统」47 条回复 → 10 项（4.5 节）、主题讨论 3「训练管理子系统」49 条回复 → 12 项（4.6 节）、主题讨论 4「寒假集训管理」50 条回复 → 15 项（4.7 节）、主题讨论 5「校赛管理」49 条回复 → 11 项（4.8 节）、主题讨论 6「非 XCPC 比赛报名管理」41 条回复 → 10 项（4.9 节）、主题讨论 7「暑假集训管理」51 条回复 → 21 项（4.10 节）、主题讨论 8「组队管理」38 条回复 → 8 项（4.11 节）、主题讨论 9「XCPC比赛管理」52 条回复 → 8 项 + 1 边界视图（4.12 节）
> 时间基准：演示数据以 2026-11-30 为「今天」生成

---

## 1. 技术选型与理由

| 项 | 选择 | 为什么 |
| --- | --- | --- |
| 运行时 | Node.js ≥ 22.5 | 课程只要求可运行原型，Node 22 内置 `node:sqlite`，无需编译原生模块 |
| Web 框架 | Express 4.21 + cors 2.8 | 依赖只有 2 个，答辩现场 `npm install` 30 秒完成 |
| 数据库 | `node:sqlite`（单文件 `data/icpc.db`） | 零安装、零配置、拷贝即走；MySQL 版另出同构 DDL 供迁移参考 |
| MySQL | 仅交付 `sql/schema-mysql.sql` | 本机无 MySQL 服务；字段/索引/域前缀与 SQLite 一一对应，切换成本可控 |
| 前端 | 原生 ES Module + 手写 SVG 图表，不引入 Vue/React/构建器 | 答辩不依赖打包链路，`open http://localhost:5178` 直接演示 |
| 鉴权 | 自签 HMAC token + scrypt 口令散列 | 不引入 JWT 库也能演示签发、过期（12h）、权限校验 |

---

## 2. 快速开始

```powershell
cd D:\icpc-system\backend
npm install          # 仅 express + cors
npm run reset        # 删库 → 建表(117) → 灌演示数据 → 输出统计
npm start            # 监听 http://localhost:5178（同源托管 frontend 静态目录）
```

打开 <http://localhost:5178> 即可；接口清单页在右上角 `API` 按钮（`#/api`），数据体检在 `#/dashboard`。

其他脚本：

| 命令 | 作用 |
| --- | --- |
| `npm run migrate` | 只跑迁移建表 |
| `npm run seed` | 只灌演示数据 |
| `npm run smoke` | 冒烟测试（**独立 `data/smoke.db`**，不污染演示库） |
| `node test/probe.js` | 抓 60 个 GET 的返回形状 → `data/probe.txt`（前端照此写） |
| `node test/probe2.js` | 报表/集训/组队/通知/审计/账号形状 → `data/probe2.txt` |
| `node test/mysql-ddl.js` | 由运行库镜像生成 `sql/schema-mysql.sql`（当前 117 张表 / 2033 个列定义） |
| `node test/dump-routes.js` | 导出接口清单 → `data/routes.txt`（当前 555 条，README 第 7 节以此对账） |
| `node test/uismoke.js all` | 前端视图渲染验收：零依赖 DOM 垫片起真实服务，跑 coach / vice_president / director / member / observer 五个身份（421 项，含 v1.12 起的 15 项源码守护） |

### 演示账号（密码见括号）

| 账号 | 密码 | 角色 | 数据范围 | 用途 |
| --- | --- | --- | --- | --- |
| admin | admin123 | super_admin | all | 全功能演示 |
| president | 123456 | president | all | 会长审批、异动终审、公示 |
| vp | 123456 | vice_president | dept | 副会长（化名「周八」）：赛事通知/排班/签到/工单，无评奖与命题权 |
| coach | 123456 | coach | all | 教练/指导老师：题库审核、成绩、综测 |
| director | 123456 | director | dept | 部长：本部门初审、报销初审 |
| member | 123456 | member | self | 会员本人：我的训练、报名、申诉 |
| observer | 123456 | observer | self | 荣誉会员：只读 |

除上述 7 个角色演示账号，演示库里还有 **1 个由业务流程自动开出的账号** `20250031 / 123456`（邓九，观察期荣誉会员）——它不是手工建的，是「招新第 ⑦ 节点确认入会」时代码顺带开通的学号式账号（见第 6 节规则 1），答辩演示入会全流程到自动开号这一步可以直接拿它验证。

数据范围（scope）决定脱敏与可见行：`all = super_admin/president/coach`，`dept = vice_president/director/captain`，`self = member/observer`。手机号、学号仅在 `all` 范围下明文返回。

---

## 3. WBS 分工 ↔ 系统实现映射

课程要求「按功能点拆到人」。下表把 WBS（W0–W12）与实际落地的模块、接口前缀、数据表、前端页面对齐，**答辩时可直接照此说明每人负责哪一段代码**。按 **4 人 / 4 周**排布，责任人用 A/B/C/D 表示。WBS 表合计 74 人日（A 14 / B 15 / C 24 / D 21），是在最初 68 人日的基础上，逐次追加 W13 题库治理（C，5 人日）、W14 训练治理（C，5 人日）、W15 集训治理（D，6 人日）三个增强包后重算的，单人周均不超过 6 人日。

| WBS | 工作包 | 后端模块（`src/modules/`） | 接口前缀 | 主要数据表 | 前端页面 | 人日 | 责任人 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| W0 | 公共底座：DB/HTTP 约定/鉴权/字典/审计/通知 | `core/{db,http,auth,dict,audit,notify}.js` | `/api/auth`、`/api/meta` | sys_user, sys_role, sys_perm, sys_role_perm, sys_dict, sys_audit, sys_attachment | 登录页、`#/api` 接口地图 | 4 | A |
| W4 | 组织架构与换届（部门/岗位/届次/任命交接） | `organization.js` | `/api/org`、`/api/depts`、`/api/positions`、`/api/terms`、`/api/appointments` | org_dept, org_position, org_term, org_appointment | `#/org` | 3 | A |
| W12 | 消息通知中心 + 操作日志审计 + 报表导出 | `notification.js`、`report.js` | `/api/notifications`、`/api/audit`、`/api/reports` | ntf_message, rpt_saved, sys_audit | `#/notifications`、`#/audit`、`#/reports` | 3 | A |
| — | 前端框架：请求层/组件装配器/路由与菜单权限 | `frontend/js/{api,ui,main}.js` | — | — | 全站外壳 | 4 | A |
| W1 | 会员档案（FR-MEM-001/002/003） | `identity.js`、`member.js` | `/api/members`、`/api/users` | mem_member, mem_cert | `#/members`、`#/users`、`#/certs` | 4 | B |
| W2 | 招新流程（FR-MEM-004，8 节点状态机） | `member.js` | `/api/applies` | mem_apply, mem_apply_log | `#/applies` | 4 | B |
| W3 | 异动与申诉（FR-MEM-005/006，除名需证据） | `member.js` | `/api/changes`、`/api/appeals` | mem_change, mem_appeal | `#/changes` | 3 | B |
| W11 | 考核与综测（权重可配、公示、奖惩归档） | `assessment.js` | `/api/asm` | asm_rule, asm_record, asm_observation, asm_reward_punish, mem_term_register | `#/assessment` | 4 | B |
| W5 | 知识点体系与题库审核（主题 2） | `question.js` | `/api/knowledge`、`/api/problems`、`/api/solutions` | qb_knowledge, qb_problem, qb_problem_knowledge, qb_solution | `#/knowledge`、`#/problems` | 5 | C |
| W6 | 训练计划/任务/打卡/成绩（主题 3 基础盘） | `training.js` | `/api/training` | trn_plan, trn_task, trn_task_item, trn_assignment, trn_checkin, trn_score | `#/training`、`#/checkin`、`#/mytasks` | 5 | C |
| W10 | 能力画像与个性化推题（主题 10/11，MBTI 8 题） | `profile.js` | `/api/profile` | pf_capability, pf_recommend, pf_mbti | `#/profile` | 4 | C |
| W13 | 题库治理增强：主题讨论 2 的 P0/P1 十条功能（见 4.5 节） | `modules/{wrongbook,mockpaper,feedback}.js`、`question.js` 扩展、`migrations/002_qb_ext.sql` | `/api/wrong-book`、`/api/favorites`、`/api/mock-papers`、`/api/feedback`、`/api/calibrate`、`/api/search-schemes`、`/api/testcases`、`/api/knowledge/*` | qb_wrong_book, qb_favorite, qb_mock_paper(+item), qb_feedback, qb_knowledge_prereq, qb_problem_version, qb_testcase, qb_search_scheme | `#/wrongbook`、`#/favorites`、`#/mockpapers`、`#/calibrate`、`#/feedback` + 知识点/题库详情面板 | 5 | C |
| W7 | 寒暑假集训（主题 4/7，冲突检测、结营报告） | `camp.js` | `/api/camps` | camp_camp, camp_signup, camp_schedule, camp_stage_test, camp_summary | `#/camps` | 4 | D |
| W8 | 组队管理（主题 8，3 席位 + 互补推荐） | `team.js` | `/api/teams` | team_team, team_member, team_recommend | `#/teams` | 3 | D |
| W9 | 竞赛报名/成绩归档/报销（主题 6/9） | `contest.js` | `/api/contests`、`/api/fees` | ct_contest, ct_registration, ct_result, ct_fee_record | `#/contests`、`#/fees` | 4 | D |
| W15 | 集训治理增强：主题讨论 4 的 15 项功能（见 4.7 节） | `campgov.js`、`campsup.js`、`camplan.js`、`camp.js`/`report.js` 扩展、`migrations/004_camp_ext.sql` | `/api/camps/:id/attendance`、`/leaves`、`/notices`、`/board`、`/points`、`/materials`、`/members-extra`、`/safety`、`/resources`、`/feedback`、`/versions`、`/mock-papers`、`/dailies`、`/signup-board`、`/camps/from-template` | camp_leave, camp_plan_version, camp_material, camp_material_record, camp_member_extra, camp_safety_report, camp_notice, camp_course_feedback | `#/campgov`（教练 15 页签）、`#/mycamp`（学员视角） | 6 | D |
| W14 | 训练治理增强：主题讨论 3 的 12 项功能（见 4.6 节） | `modules/{stage,alert,review,resource}.js`、`training.js`/`team.js`/`assessment.js`/`report.js` 扩展、`migrations/003_trn_ext.sql` | `/api/training/stages`、`/alerts`、`/reviews`、`/personal`、`/resources`、`/points`、`/tiers`、`/task-templates`、`/teams/:id/training`、`/asm/probation` | trn_stage, trn_alert_rule, trn_alert, trn_review, trn_task_template, trn_personal_plan, trn_resource, trn_point_rule, trn_point | `#/trngov`（教练八页签）、`#/mygrowth`（会员五页签）+ 训练/打卡/组队/考核页增强 | 5 | C |
| — | 测试与质量：冒烟用例、接口探针、MySQL DDL | `test/{smoke,probe,probe2,mysql-ddl}.js` | — | — | — | 2 | D |
| — | 部署与答辩：演示脚本、README、需求边界说明 | `README.md`、`sql/` | — | — | — | 2 | D |

**四条线的划分逻辑（为什么这样切给 4 个人）**

1. **A｜平台与治理线（14 人日）**：底座 + 组织 + 通知审计报表 + 前端框架。全是横向能力，先行一周把响应约定、权限模型、`listView` 装配器定下来，其余三人套模板写页面，避免四人各写一套 UI。
2. **B｜会员与会籍线（15 人日）**：`mem_` + `asm_` 两个域一竿子插到底——档案、招新 8 节点、异动申诉、考核综测。这条线完整覆盖老师功能表 FR-MEM-001~008，答辩主讲建议由 B 承担。
3. **C｜知识与训练线（24 人日，含题库治理 5 人日 + 训练治理 5 人日）**：`qb_` + `trn_` + `pf_`，即「知识点 → 题库 → 任务下发 → 打卡成绩 → 能力画像 → 推题」的闭环，数据依赖最强，交给一个人不容易出现字段对不上。
4. **D｜赛事运营线 + 质量（21 人日）**：`camp_` + `team_` + `ct_`，外加冒烟测试、答辩演示与本次的 W15 集训治理（6 人日：请假与销假 1.5、考勤归集与签到码 1.5、公告回执 1、物资台账 1、住宿与报备 0.5、报表与冒烟 0.5）。集训依赖 C 的训练计划、组队依赖 C 的画像数据，因此 D 的第 1 周先做 WBS/原型与测试脚手架，第 2 周起接入。

**4 周排布**：第 1 周 A 交底座与框架，其余三人各交自己域的建表 + 3 个只读接口；第 2 周全员各自竖切推进（B 优先打通入会 8 节点，C 优先题单下发）；第 3 周联调 + 冒烟必须全绿（当前 503 项，见第 7 节与第 11 节测试记录），D 组织交叉验收；第 4 周冻结功能，只做文档、演示数据、答辩排练。

**4 人比 6 人紧，建议主动砍/推迟（写进文档反而加分）**：W10 的 MBTI 只保留问卷与结果展示，不做组队联动推荐（省 1.5 人日）；W12 的自定义报表配置器不做，只交 9 个固定模板 + CSV 导出（省 2 人日）；BI 大屏、教务直连、短信网关维持暂缓。

**接口总量**：357 条（`data/routes.txt` 由 `node test/dump-routes.js` 机器生成，为权威清单）。前 12 个域：training 77、camps 72、asm 20、problems 18、mock-papers 17、teams 13、contests 12、applies 11、knowledge 11、members 10、wrong-book 9、feedback 8（合计 278），其余 24 个域合计 79 条（profile / favorites / notifications / fees / users / reports / changes / depts / search-schemes / appeals / appointments / audit / auth / attachments / calibrate / certs / meta / org / positions / solutions / terms / testcases / dicts / health）。分批次增量：主题讨论 2 带来 61 条（wrong-book 9、mock-papers 17、feedback 8、favorites 6、search-schemes 4、calibrate 2、testcases 2，以及 problems / knowledge 由 18 条扩到 31 条）；主题讨论 3 带来 65 条（阶段 6、预警 9、补卡与统计 4、复盘 7、模板与梯队 9、个人规划 7、资源库 6、积分 7、队伍 2、转正 2、训练任务扩展 2，另报表 3 个模板走 `/reports`）；主题讨论 4 把 camps 域从 13 条做到 **72 条**（`campgov` 24 + `camplan` 14 + `campsup` 19 + 本轮新增物资换发、报损 2 条 + 其余归属调整）。

---

## 4. 数据模型

共 **117 张业务表**，按域前缀分组。`/api/health` 返回的是 **119**——多出的两张是 `schema_migrations`（迁移台账）与 `sqlite_sequence`（SQLite 自增内部表），不计入业务表；`sql/schema-mysql.sql` 的 117 个 `CREATE TABLE` 与这里的业务表一一对应。

| 域 | 前缀 | 表数 | 表清单 |
| --- | --- | --- | --- |
| 系统 | `sys_` | 8 | sys_user, sys_role, sys_perm, sys_role_perm, sys_dict, sys_audit, sys_attachment, sys_remind_log（催办去重台账，主题讨论 6 新增） |
| 会员 | `mem_` | 7 | mem_member, mem_apply, mem_apply_log, mem_change, mem_appeal, mem_cert, mem_term_register |
| 组织 | `org_` | 4 | org_dept, org_position, org_term, org_appointment |
| 考核 | `asm_` | 4 | asm_rule, asm_record, asm_observation, asm_reward_punish |
| 题库 | `qb_` | 13 | qb_knowledge, qb_problem, qb_problem_knowledge, qb_solution, qb_wrong_book, qb_favorite, qb_mock_paper, qb_mock_paper_item, qb_feedback, qb_knowledge_prereq, qb_problem_version, qb_testcase, qb_search_scheme |
| 训练 | `trn_` | 15 | trn_plan, trn_task, trn_task_item, trn_assignment, trn_checkin, trn_score, trn_stage, trn_alert_rule, trn_alert, trn_review, trn_task_template, trn_personal_plan, trn_resource, trn_point_rule, trn_point |
| 集训 | `camp_` | 26 | camp_camp, camp_signup, camp_schedule, camp_stage_test, camp_summary, camp_leave, camp_plan_version, camp_material, camp_material_record, camp_member_extra, camp_safety_report, camp_notice, camp_course_feedback（后 8 张为主题讨论 4 新增）+ **主题讨论 7 新增 13 张**：camp_roster_lock, camp_roster_change, camp_elimination, camp_fee_plan, camp_fee_payment, camp_stay_apply, camp_outing, camp_blacklist, camp_mentor_slot, camp_mentor_log, camp_entry_test, camp_team_rule, camp_daily_report |
| 联赛 | `ms_` | 9 | **主题讨论 7 新增**：ms_series（联赛系列）, ms_round（场次）, ms_account（OJ 账号）, ms_registration（场次报名）, ms_result（成绩）, ms_solve（逐题明细）, ms_import_batch（导入批次与回滚）, ms_makeup（补题）, ms_review（三级复盘） |
| 组队 | `team_` | 3 | team_team, team_member, team_recommend |
| 赛事 | `ct_` | 23 | ct_contest, ct_registration, ct_result, ct_fee_record（主体 4 张）+ 主题讨论 5 新增 14 张：ct_notice, ct_proposer, ct_problem, ct_problem_review, ct_role, ct_award_rule, ct_publicity, ct_objection, ct_cert, ct_template, ct_issue, ct_checkin_code, ct_checkin, ct_similarity + 主题讨论 6 新增 5 张：ct_form_field, ct_reg_history, ct_trip, ct_doc, ct_team_score（赛事域实测 **23** 张；第 6 批另有 1 张 `sys_remind_log` 记在系统域，旧版此处写作 24 系重复计数，已订正） |
| 画像 | `pf_` | 3 | pf_capability, pf_mbti, pf_recommend |
| 通知 | `ntf_` | 1 | ntf_message |
| 报表 | `rpt_` | 1 | rpt_saved |

统一约定：

- **审计字段**：所有表含 `created_by / created_at / updated_by / updated_at`，写操作经 `core/audit.js` 自动留痕（含 before/after JSON，可时间线回放）。
- **逻辑删除**：所有表含 `is_deleted`，所有查询强制带 `is_deleted=0`；除名、退会、成绩更正都是「改状态 + 留痕」，不物理删。
- **枚举字典化**：`sys_dict` 表 + `core/dict.js` 同源（代码内 **106 组**枚举，接口 `/api/meta/dicts` 全量下发），覆盖会籍、会员类型、入会节点、异动类型、退会原因、角色、难度、题目状态、计划/任务/打卡类型、营期类型与状态、赛事类型、奖项、奖惩类型与项目、申诉对象、消息类型，阶段类型/阶段状态/训练梯队/预警类型/预警状态/补卡审批状态/复盘类型/复盘状态/个人规划状态/资源类型/资源可见范围/队内分工；再加集训治理的 12 组：`camp_checkin_slot`（上午/下午/晚间）、`camp_intensity`（常规/强化/赛前冲刺）、`camp_join_status`（待确认/正常参训/请假中/伤病调整/中途退出/已报到/已离营）、`camp_leave_type`（病假/事假/公假/外出比赛/其他）、`camp_leave_status`（待审批/已通过/已驳回/已销假/已过期未处理）、`camp_notice_level`（普通/紧急置顶）、`camp_notice_target`（全体/按梯队/按分组/指定人员）、`camp_material_type`（教材/讲义/设备/耗材/队服/其他）、`camp_material_action`（领用/归还/换发）、`camp_live_type`（集中住宿/留校/走读/线上参训）、`camp_report_type`（入营报到/离营登记/外出报备/留校申报/晚归未归/突发处置）、`camp_report_status`（已报备/带队已确认/已处置/已闭环）；再加赛事治理的 **20 组**：`ct_notice_type`（赛务通知/赛程变更/结果公示/证书发放）、`ct_notice_level`（普通/紧急置顶）、`ct_notice_target`（全体/按队伍/按人员/按角色）、`ct_proposer_level`（普通/资深/首席）、`ct_problem_source`（征集/自出/题库）、`ct_problem_status`、`ct_seal_status`（未封存/已封存/已解密）、`ct_review_verdict`（通过/修改/驳回）、`ct_role_type`（命题人/评审/裁判/裁判长/监考/签到组/技术支持/志愿者/播报/摄影 共 10 项）、`ct_role_status`（待确认/已确认/已到岗/已离岗/取消）、**`ct_role_slot`（上午场/下午场/晚上/全天，v1.4.1 补）**、`ct_publicity_scope`、`ct_publicity_status`（公示中/已结束/已定稿）、`ct_objection_status`（待处理/已受理/已驳回）、`ct_issue_type`（提交丢失/判题异常/账号机位/题目/其他）、`ct_issue_status`（待处理/处理中/已办结/已驳回）、`ct_checkin_method`（扫码/人工补签）、`ct_board_state`（未开始/实时榜/已封榜/已揭晓/最终榜 共 5 项）、`ct_cert_status`、`ct_similarity_verdict`；再加非 XCPC 报名治理的 **9 组**：`ct_reg_mode`（两者都可/仅个人/仅队伍/不通过系统报名）、`ct_reg_field_type`（单行/多行/数字/日期/单选/多选/附件）、`ct_division`（C++A/C++B/Java/C/Python/软件类个人/软件类团队/团队程序设计/其他 共 9 项）、`ct_transport`（高铁动车/普速火车/长途大巴/飞机/自驾/学校统一包车）、`ct_trip_status`（待审批/已批准/已驳回/出行中/已归来销假）、`ct_doc_type`（报名表/证件照/身份证明/准考证参赛证/参赛回执/保险凭证/获奖证书扫描件/赛事通知文件/其他）、`ct_result_source`（人工录入/批量导入/校内赛同步）、`ct_remind_scene`（报名截止催办/缴费催办/参赛材料催办/行程确认催办，**主题 7 复用本组并补 `ms_reg` 多校赛报名截止催办 / `ms_makeup` 补题逾期催办两个取值**）、以及扩了 `waitlist` 取值的 `ct_reg_status`（草稿/待审/已通过/候补/已驳回/已撤回/已确认参赛）；**再加暑假集训治理的 24 组**：`ms_platform`（杭电/牛客/Codeforces/洛谷/其他）、`ms_series_status`（筹备中/进行中/已结束/已归档）、`ms_round_status`（未开始/进行中/已结束/成绩已导入/已归档）、`ms_reg_status`（待确认/已确认/已取消/候补/缺席）、`ms_solve_status`（未过/已过/补题中/已补过/已核验）、`ms_result_source`（人工录入/榜单导入）、`ms_makeup_status`（待补/补题中/已补过/已核验/已逾期）、`ms_makeup_source`（自动生成/人工补录）、`ms_review_level`（个人/队伍/场次）、`roster_lock_stage`（拟定/公示中/已锁定/已归档）、`roster_change_type`（加入/移出/换人/梯队调整）、`roster_change_status`（待一审/待二签/已通过/已驳回/已撤销）、`elimination_type`（缺勤淘汰/自愿退出/违纪除名/其它）、`elimination_status`（预警中/已确认/已回滚）、`camp_fee_status`（未缴/部分/已缴/减免/退款）、`camp_fee_method`（现金/转账/支付宝/微信/校园卡/其他）、`stay_apply_status`（待审/已通过/已驳回/已撤销）、`outing_type`（离校办事/就医/回家/参赛/其他）、`outing_status`（在途/已归/逾期/异常）、`blacklist_source`（无故缺席/迟到累计/违纪/申诉/其它）、`blacklist_level`（提醒/限制报名/禁止报名）、`blacklist_status`（生效中/已解除）、`mentor_mode`（一对一/小组/集中讲评）、`team_rule_mode`（蛇形分组/新老搭配/自由组队/指定组队）；后端 `validate()` 拦截非法取值（统一 **40002**），前端下拉、表格中文回显与报表表头复用同一份。
- **索引**：迁移 001~013 全量应用后共 **166 条**带定义索引（**120 条普通 + 46 条业务唯一约束**），按域分布 `camp_ 32 / ct_ 26 / team_ 19 / ms_ 18 / rec_ 16 / mb_ 15 / xc_ 12 / trn_ 9 / qb_ 6 / mem_ 2 / sys_ 2 / ntf_ 1`（`trn_ 9` 含 v1.11 新增的 `idx_plan_source(source, status)`；另有 8 条 `IFNULL` 表达式唯一索引按 `ON <表>` 归类，未计入上面的域前缀分布）。代表性普通索引如 `idx_member_status`、`idx_checkin_member`、`idx_assignment_member`、`idx_problem_status`、`idx_apply_stage`、`idx_ntf_user`、`idx_audit_resource`、`idx_wrongbook_member`、`idx_favorite_member`、`idx_problemver_problem`、`idx_testcase_problem`、`idx_prereq_knowledge`、`idx_stage_plan`、`idx_alert_member`、`idx_review_member`、`idx_resource_knowledge`，集训域另有 `idx_cleave_camp`、`idx_cleave_member`、`idx_cmat_camp`、`idx_cmrec_camp`、`idx_cnotice_camp`、`idx_csafe_camp`、`idx_cfb_camp`、`idx_cver_tpl`。33 条唯一约束：`uq_personal_plan(member_id,week_start)`、`uq_point(member_id,period)`、`uq_cver(camp_id,version_no)`、`uq_cextra(camp_id,member_id)`，赛事域 7 条 `uq_ctprop(contest_id,member_id)`、`uq_ctprob_code(contest_id,code)`、`uq_ctaward(contest_id,member_id)`、`uq_ctcert_no(cert_no)`、`uq_ctcert_vc(verify_code)`、`uq_ctcheckin(contest_id,member_id)`、**`uq_ctrole(contest_id,member_id,role,IFNULL(duty_date,''),IFNULL(slot,''))`**——最后一条是 v1.4.1 修正版：初版漏 `slot`，导致同一裁判「上午场 + 下午场」连班被库直接拒；用 `IFNULL` 归一是因为 NULL 不参与唯一性判断，可空列不包就会让约束静默失效。MySQL 版同名同列（函数索引按 MySQL 8.0.13+ 函数键写法导出）。**主题讨论 7 新增 41 条（普通 23 + 唯一 18）**：ms 域 `uq_msname(name, year)`、`uq_msround(series_id, round_no)`、`uq_msacct(member_id, platform, handle)`、`uq_msreg(round_id, member_id)`、`uq_msres(round_id, IFNULL(member_id,0), IFNULL(handle,''))`、`uq_mssolve(round_id, member_id, prob_code)`、`uq_msmakeup(member_id, prob_code, IFNULL(round_id,0))`、`uq_msreview(IFNULL(round_id,0), level, IFNULL(team_id,0), IFNULL(member_id,0))`；camp 域 `uq_rosterlock(camp_id, lock_no)`、`uq_campfeeplan(camp_id, item)`、`uq_campfeepay(camp_id, member_id, item)`、`uq_campstay(camp_id, member_id, start_date)`、`uq_campout(member_id, out_at)`、`uq_campbl(member_id, effective_from)`、`uq_mentorslot(camp_id, staff_member_id, slot_date, start_time)`、`uq_entrytest(camp_id, member_id, test_name)`、`uq_teamrule(camp_id, version)`、`uq_dailyreport(camp_id, report_date)`。其中 `uq_msres` / `uq_msmakeup` / `uq_msreview` 三条是**表达式唯一索引**（把可空列用 `IFNULL(x,'')` / `IFNULL(x,0)` 包起来）——NULL 不参与唯一性判断，可空列不包就会让约束静默失效，这是 `uq_ctrole` 那次教训（见上）在这批表上的推广应用；`ms_review` 与 `ms_makeup` 的 `round_id / team_id / member_id` 都可能为空（个人复盘 / 队伍复盘 / 场次复盘同表，非场次补题为长期未 AC 记录），不包 `IFNULL` 就会出现「同一人同一层的重复记录库拦不住」的问题。
- **迁移分八支**：`001_init.sql` 建主体 49 表；`002_qb_ext.sql` 为题库域增量（9 张新表 + `qb_knowledge` 加 3 列 + `qb_problem` 加 5 列 + 5 条索引）；`003_trn_ext.sql` 为训练域增量（9 张新表 + `trn_task` 加 6 列 stage_id/tier/team_id/template_id/publish_at/weight + `trn_checkin` 加 10 列补卡与内容结构化字段 + mem_member.tier` + 6 条索引）；`004_camp_ext.sql` 为集训域增量：**8 张新表**（camp_leave、camp_plan_version、camp_material、camp_material_record、camp_member_extra、camp_safety_report、camp_notice、camp_course_feedback）+ **21 列扩展**（camp_camp 6 列 current_version / template_from / checkin_slots / intensity / room / contact_note；camp_signup 3 列 reject_reason / waitlist_pos / tier；qb_mock_paper 3 列 camp_id / round_no / standings_note；trn_checkin 3 列 camp_id / slot / checkin_code；trn_review 2 列 camp_id / day_no；trn_resource 2 列 camp_id / schedule_id；trn_point、asm_reward_punish 各 1 列 camp_id）+ **10 条索引**；`005_contest_ext.sql` 为赛事域增量：**14 张新表**（ct_notice、ct_proposer、ct_problem、ct_problem_review、ct_role、ct_award_rule、ct_publicity、ct_objection、ct_cert、ct_template、ct_issue、ct_checkin_code、ct_checkin、ct_similarity）+ **7 列扩展**（`ct_result.award_source / cert_id`；`ct_contest.board_state / board_reveal / freeze_at / public_rank / template_id`）+ **18 条索引（含 7 条唯一约束）**；`006_ct_role_slot.sql` 为 v1.4.1 的索引兜底修正（`DROP INDEX IF EXISTS uq_ctrole` + 含 `slot` 重建），保证已建库与新库结构收敛一致；`007_nxc.sql` 为非 XCPC 报名域增量：**6 张新表**（ct_form_field 报名字段模板、ct_reg_history 报名状态留痕、ct_trip 外出行程与保险、ct_doc 参赛材料、ct_team_score 团体总分、sys_remind_log 催办去重）+ **17 列扩展**（`ct_contest` 8 列 reg_mode / division_config / official_url / need_trip_approve / remind_days / min_members / max_members / allow_waitlist；`ct_registration` 6 列 division / form_data / waitlist_pos / resubmit_count / paid_at / withdrawn_at；`ct_result` 3 列 division / rank_national / source）+ **9 条索引（含 4 条唯一约束）**；`008_summer.sql`（456 行）为暑假集训域增量（主题讨论 7）：**22 张新表 = `ms_` 域 9 张**（ms_series、ms_round、ms_account、ms_registration、ms_result、ms_solve、ms_import_batch、ms_makeup、ms_review）**+ `camp_` 域 13 张**（camp_roster_lock、camp_roster_change、camp_elimination、camp_fee_plan、camp_fee_payment、camp_stay_apply、camp_outing、camp_blacklist、camp_mentor_slot、camp_mentor_log、camp_entry_test、camp_team_rule、camp_daily_report）+ **11 条 ALTER 增列**（`camp_camp` 6 列 roster_public_days / roster_status / absence_threshold / curfew_time / stay_required / fee_notice；`camp_signup` 3 列 confirm_deadline / confirmed_at / auto_released；`team_team` 2 列 camp_id / rule_from）+ **41 条索引（普通 23 + 唯一 18，其中 3 条为 `IFNULL` 表达式唯一索引）**。这批的表头注释是 4.10 节 21 项功能对照与暂缓清单的唯一楼号来源。各支文件头逐条标注「功能编号 ↔ 表列 ↔ 讨论区热度」与暂缓清单，是统一的溯源口径；迁移台账记在 `schema_migrations`，**每支只执行一次**，重复执行安全（因此改结构必须新开一支，见 12.4 规则 9）。
- **无数据库级外键**：全部迁移里 `REFERENCES` 出现 **0 次**，165 张业务表没有一条外键，关联完整性放在服务层事务里校验（便于分库与演示期改结构），`sql/schema-mysql.sql` 头部注释已说明。代价是「关系只能靠约定」，所以 v1.11 补了两样东西把它变成可检查的口径：① `node test/schema-relations.js` 从后端真实 SQL 的 `JOIN ... ON` 取证关系并实测悬空引用（当前 **128 条有证据关系 / 悬空 0**）；② `data/relations.txt` 与 `data/relations-er.md`（Mermaid ER）成文，回答「表与表之间的关系」不再靠嘴说。迁 MySQL 前若要补外键，先处理 `relations.txt` 第二节的「一列多目标」（`xc_site_alloc.site_id` 同时出现在 `xc_site` 与 `xc_net_team` 的 JOIN 里）与第三节 4 个多态列（`mem_appeal.target_id`、`team_qual.target_id`、`sys_attachment.biz_id`、`sys_remind_log.biz_id`），否则外键没法加。

演示库规模（`npm run reset` 后）：会员 31、入会申请 11、知识点 57、题目 72、任务 22、任务下发 616、打卡 1032、成绩 407、营期 3、课表 96、队伍 4、赛事 5、成绩 8、报销 4、考核记录 29、能力画像 28、推题 30、消息 140、账号 7；题库治理增量——错题本 200 条、收藏题单 75 条、模拟赛套题 3 套（含 14 个条目）、纠错工单 10 单、前置依赖 18 条、题目版本快照 28 版、测试用例 115 个、常用检索方案 5 条；训练治理增量——训练阶段 3 段、预警规则 4 条 + 预警台账 18 条、补卡申请样例 6 条（待审/批准/驳回各有）、训练复盘 12 篇、任务模板 3 个 + 1 个定时下发任务、个人周规划 16 份（含改过版本留痕）、训练资源 8 条、集训治理增量——3 个营期全部配好签到时段与训练强度、营内模拟赛 3 场（含 2 场已出榜 1 场草稿）、每日小结 45 篇（覆盖 5 天）、请假 5 单（待审/已通过/已驳回/已销假各有）、公告 3 条（全员回执 / 按梯队定向 / 无需回执各一）、物资 5 类 388 件 + 领用流水 20 条、营员扩展档案 17 人（床位与应急联系人全覆盖，含集中住宿/留校/走读三种）、安全报备 5 条（高中低风险与已报备→已确认→已处置→已闭环四档状态）、课程反馈 23 条（匿名 8 条）、课表版本快照 3 版（含 2 个可复用模板）、候补 3 人 + 带原因的拒绝 2 条、集训积分结算 10 人、营期奖惩 2 条、按营归集打卡 96 条（全部带时段与签到码）、归档到课次的资料 9 份；**校赛治理增量**——2 条赛事公告（含回执）、4 名命题人（含 NDA 签署与采用题数）、6 道赛题（2 道封存、2 道已公开回流）+ 6 条评审记录、9 条角色排班（覆盖签到组/裁判长/主审/监考/裁判/命题人/技术支持/志愿者，含同时段连班用例）、1 份奖项比例规则并据此评出 4 条奖次、1 次成绩公示 + 1 条已处理异议、12 张获奖证书（编号 `CTC003-001..` / 校验码 `SMOKE0001..` 可直接用于免登录核验）、1 个「校赛标准模板（个人赛 40 队）」、2 条赛中工单（待处理 + 已办结）、2 个签到码 + 12 条签到（含 3 条迟到）、滚榜状态置 `final` 且 4 档全解锁、3 条查重结果（93% 认定 / 88% 待核查 / 62%）；**非 XCPC 报名治理增量**——赛事总数 7 场（新增「2026 GPLT 天梯赛」= 仅队伍报名、「2026 码蹄杯」= 个人 + 队伍都可，均配好开放组别），蓝桥杯改造成「配置化通用报名」示范赛：报名字段模板 9 项（蓝桥杯 6 项 + 天梯赛 2 项 + 码蹄杯 1 项，含身份证号、手机号 2 个敏感脱敏字段与组别单选项）、报名 20 条覆盖已通过 14 / 待审 3 / 候补 2（带位次）/ 已撤回 1 四种状态（另有 1 条被驳回后已改完重提回到待审）、状态留痕 18 条（提交 6 / 通过 7 / 转候补 2 / 驳回 1 / 重提 1 / 撤回 1，驳回与递补均带原因）、外出行程 2 条（1 条已批准、1 条待审批，均带紧急联系人脱敏电话、车次酒店与保单号）、参赛材料 7 份（已核验 3 份 / 待核验 4 份）、团体总分 3 条（天梯赛按队 × 组别，含校内名次）、催办去重记录 3 条（2 条未报名 + 1 条未缴费）；天梯赛个人成绩 9 条按 `import` 来源 + 组别入库，验证分组排名；账号 **8 个**（7 个角色演示账号 + 1 个招新流程自动开出的学号式账号）。

### 4.5 主题讨论 2「知识点题库管理子系统」· P0/P1 十条功能落地

需求取自讨论区 47 条回复的共识热度（括号内为提及楼层数），一期全部实现，不做「假界面」——每条都有表、有接口、有页面、有校验规则。

| # | 级别 | 功能 | 共识热度 | 数据表 / 字段 | 关键接口 | 前端入口 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | P0 | 难度按真实正确率动态校准 | 27/47 | `qb_problem.suggest_difficulty / calibrate_note / calibrate_status / calibrated_by / calibrated_at` | `POST /calibrate/suggest`、`GET /calibrate/pending`、`POST /problems/:id/difficulty-review` | `#/calibrate`、`#/problems` 详情 |
| 2 | P0 | 题目版本管理与回滚 | 25/47 | `qb_problem_version`（snapshot + changed_fields + reason） | `GET /problems/:id/versions`、`POST /problems/:id/rollback/:version` | `#/problems` 详情「题目治理」 |
| 3 | P0 | 个人错题本（自动收录 + 错因归类） | 25/47 | `qb_wrong_book`（wrong_count / is_mastered / wrong_reason / retry_count / source） | `GET /wrong-book`、`/wrong-book/stats`、`POST /wrong-book`、`PATCH /wrong-book/:id`、`POST /wrong-book/:id/retry`、`POST /wrong-book/collect`、`POST /wrong-book/retry-task` | `#/wrongbook` |
| 4 | P0 | 题目收藏与个人题单 | 24/47 | `qb_favorite`（group_name / note / sort） | `GET /favorites`、`POST /favorites`、`PATCH /favorites/:id`、`DELETE /favorites/:id`、`POST /favorites/to-task` | `#/favorites`、题库详情星标 |
| 5 | P1 | 知识点启用停用 + 别名 + 合并拆分 | 9/13/30/47 | `qb_knowledge.status / alias / merged_into` | `PATCH /knowledge/:id/status`、`POST /knowledge/merge`、`POST /knowledge/split` | `#/knowledge` 详情「知识点治理」 |
| 6 | P1 | 前置依赖与学习路径 | 11/47 | `qb_knowledge_prereq`（weight 1~3 + reason，加边做环检测 40056） | `GET /knowledge/prereqs`、`POST /knowledge/:id/prereqs`、`DELETE /knowledge/prereqs/:id`、`GET /knowledge/:id/learning-path` | `#/knowledge` 详情「学习路径」 |
| 7 | P1 | 测试用例管理与完整性校验 | 8/47 | `qb_testcase`（input_text / output_text / is_sample / score / description / data_size） | `GET /problems/:id/testcases`、`POST /problems/:id/testcases`、`PATCH/DELETE /problems/testcases/:id`、`POST /problems/:id/testcases/validate` | `#/problems` 详情「题目治理」 |
| 8 | P1 | 组卷、模拟赛与封榜 | 11/47 | `qb_mock_paper` + `qb_mock_paper_item`（paper_type / pick_mode / freeze_after_min / visibility） | `GET/POST /mock-papers`、`/mock-papers/:id/items`、`POST /:id/pick`、`/publish`、`/freeze`、`/unfreeze`、`/:id/status`、`GET /:id/leaderboard`、`/:id/stats`、`/:id/export` | `#/mockpapers` |
| 9 | P1 | 题目纠错工单闭环 | 5/47 | `qb_feedback`（feedback_type / status / handler / handle_opinion / fixed_at，工单号 FBxxxx） | `GET/POST /feedback`、`GET /feedback/:id`（含处理留痕）、`POST /feedback/:id/claim`、`POST /feedback/:id/handle`、`/feedback/stats`、`/feedback/export` | `#/feedback`、题库详情「提交纠错」 |
| 10 | P1 | 保存常用检索方案 | 10/47 | `qb_search_scheme`（params JSON + is_public + use_count） | `GET /search-schemes`、`POST /search-schemes`、`POST /search-schemes/:id/use`、`DELETE /search-schemes/:id` | `#/problems` 工具条「常用检索」 |

**几条值得在答辩时点出来的设计取舍**

- 难度校准只**建议**不自动改：`POST /calibrate/suggest` 按样本量门槛（默认 ≥5 次作答）算建议档，人工点「采纳」才写入，写之前自动补一条版本快照，改错了可回滚。
- 知识点合并是「搬家 + 停用」，不删数据：题目关联、子节点、统计一起迁到目标节点，来源节点置 `disabled` 并记 `merged_into`，历史训练记录仍可追溯。
- 套题状态机固定为 `draft → published → running → frozen → finished → archived`，非法跃迁返回 40097；封榜后非管理员只看得到自己，对应讨论区「最后半小时不能互相看榜」的诉求。
- 错题本自动收录依赖已有的判题/成绩数据（`POST /wrong-book/collect` 支持 `dryRun` 预览），重做通过一次即销账并保留 `retry_count`，符合「错题要反复练而不是刷掉」。
- 在线判题引擎、外部 OJ 题目抓取、AI 自动出题按共识放二期，本期只保留 `qb_problem.judge_link` 外链与用例结构，接口与表都已给二期留位。

### 4.6 主题讨论 3「训练管理子系统」· 12 项功能落地

需求取自讨论区 49 条回复的共识热度（括号内为提及楼层数），一期全部实现，同样是「有表、有接口、有页面、有校验」，不做假界面。

| # | 级别 | 功能 | 共识热度 | 数据表 / 字段 | 关键接口 | 前端入口 |
| --- | --- | --- | --- | --- | --- | --- |
| ① | P0 | 训练阶段管理（计划内分层 + 阶段小结） | 38/49 | `trn_stage`（stage_type / status / goal / require_note / target_count / sort）+ `trn_task.stage_id` | `GET /training/stages`、`GET/POST/PATCH/DELETE /training/stages/:id`、`POST /training/stages/:id/summary` | `#/trngov`「① 训练阶段」、`#/training` 阶段筛选 |
| ② | P0 | 落后预警（规则可配 + 扫描推送 + 台账） | 40/49 | `trn_alert_rule`（rule_type / threshold / dept_id / tier / to_member / to_coach）+ `trn_alert`（snapshot 留档） | `GET/POST/PATCH/DELETE /training/alerts/rules`、`POST /training/alerts/scan`、`GET /training/alerts`、`GET /training/alerts/my`、`POST /training/alerts/:id/handle`、`GET /training/alerts/summary` | `#/trngov`「② 落后预警」、`#/mygrowth`「我的预警」 |
| ③ | P1 | 补卡申请与审批（当天自助、历史走审批） | 20/49 | `trn_checkin` 增 apply_status / apply_reason / apply_at / approver / approve_at / approve_note / want_status | `POST /training/checkin/apply`、`GET /training/checkin/approvals`、`POST /training/checkin/:id/approve` | `#/checkin`「申请补卡」、`#/trngov`「③ 补卡审批」、`#/mygrowth`「补卡申请」 |
| ④ | P1 | 训练复盘（任务/阶段/模拟赛 + 教练点评） | 21/49 | `trn_review`（kind / content / mistakes / improvements / knowledge_ids / problem_ids / hours / status / coach_note） | `GET/POST /training/reviews`、`GET /training/reviews/my`、`PATCH/DELETE /training/reviews/:id`、`POST /training/reviews/:id/review`、`/:id/to-wrongbook`、`GET /training/reviews/stats` | `#/trngov`「④ 训练复盘」、`#/mygrowth`「我的复盘」 |
| ⑤ | P1 | 任务模板复用 + 定时下发 | 10/49 | `trn_task_template`(+item 快照) + `trn_task.template_id / publish_at` | `GET/POST/PATCH/DELETE /training/task-templates`、`POST /training/task-templates/:id/apply`、`PATCH /training/tasks/:id/schedule`、`POST /training/tasks/publish-due` | `#/training`「从模板生成任务」「定时下发」「扫描待下发任务」 |
| ⑥ | P1 | 个人训练周规划（自定目标 + 教练确认 + 版本留痕） | 39/49 | `trn_personal_plan`（week_start / target_count / hour_count / knowledge_ids / status / revision / prev_snapshot） | `POST /training/personal`（upsert）、`GET /training/personal/my`、`PATCH /training/personal/:id`、`POST /:id/submit`、`POST /:id/review`、`GET /:id/history`、`GET /training/personal/board` | `#/mygrowth`「我的周规划」、`#/trngov`「⑥ 个人规划」 |
| ⑦ | P2 | 训练梯队（主力/二队/梯队/新秀，按梯队定向下发） | 8/49 | `mem_member.tier` + `trn_task.tier` + `POST /training/tasks/:id/assign-scope` | `GET /training/tiers`、`POST /training/tiers/batch`、`PATCH /training/tiers/:memberId`、`POST /training/tasks/:id/assign-scope` | `#/trngov`「⑦ 训练梯队」（含按 rating 一键分层） |
| ⑧ | P2 | 训练资源库（讲义/模板/录屏/题单 + 可见范围） | 12/49 | `trn_resource`（res_type / url / knowledge_id / stage_id / visibility / recommended_for / download_count） | `GET/POST/PATCH/DELETE /training/resources`、`POST /training/resources/:id/open`、`GET /training/resources/stats` | `#/trngov`「⑧ 资源库」 |
| ⑨ | P2 | 训练积分排行（四项权重可配） | 8/49（第 35 楼给出 20/30/30/20 口径） | `trn_point_rule`（四项权重合计须为 100，互斥启用）+ `trn_point`（detail 存原始分与加权明细） | `GET/POST/PATCH/DELETE /training/points/rules`、`POST /training/points/calc`、`GET /training/points`、`/training/points/my`、`/training/points/export` | `#/trngov`「⑨ 积分权重」、`#/mygrowth` 积分构成、`#/profile` metric=points |
| ⑩ | P0 | 训练时长与完成内容统计 | 21/49 | `trn_checkin` 增 duration_min / solved_count / problem_note | `GET /training/checkin/stats`（按人/按日/汇总） | `#/checkin` 时长与题数列、`#/trngov`「③ 补卡审批」下方统计 |
| ⑪ | P1 | 队伍合练与队内分工 | 14/49 | `team_member.role`（复用 team_role 枚举）+ `trn_task.team_id` | `GET /teams/:id/training`、`PATCH /teams/:id/roles` | `#/teams` 行操作「合练看板」 |
| ⑫ | P2 | 观察期成员按训练表现转正 | 36/49 | 复用 `asm_observation` + `mem_change`，四维加权：任务完成 40% + 考勤 20% + 错题掌握 20% + 复盘 10% + 规划 10% | `GET /asm/probation/board`、`POST /asm/probation/:memberId/decide` | `#/assessment`「观察期成员转正看板」 |

**值得在答辩时点出来的设计取舍**

- **阶段不重复造计划**：`trn_stage` 只是 `trn_plan` 的时间切片，任务通过 `stage_id` 归属；阶段完成率的口径是「下发人次」而不是题目数，这样按梯队定向下发时不会因为有人没收到任务而被摊薄。
- **预警只提醒不惩罚**：扫描默认只写台账 + 发站内信，且同一会员同一类型在 24 小时内幂等（`POST /training/alerts/scan` 支持 `dryRun` 先试算不写库），避免讨论区担心的「刷屏招人烦」。预警行会存一份 `snapshot`，事后规则改了也不会让历史记录失真。
- **补卡分当天与历史**：当天会员可自己打卡；改历史日期一律走申请-审批，通过后 `status` 才改写，且原始申请事由、审批人、审批时间全部留在 `trn_checkin` 上，考勤可追溯到「谁批的、凭什么批」。
- **复盘教练点评后即锁**：会员在 `submitted` 状态可改，教练写 `coach_note` 后转 `reviewed`，会员不能再编辑；`POST /:id/to-wrongbook` 把复盘中关联的题目一键并入错题本，形成「练 → 错 → 复盘 → 重练」闭环。
- **个人规划是 upsert + 版本链**：`(member_id, week_start)` 唯一，重复提交生成 `revision+1` 并把旧内容存进 `prev_snapshot`；讨论区提到「目标定太低要改」，所以留痕而不是覆盖。看板还会算达成率（用实际 AC 数 / 目标题量）并把连续低于 40% 的人挑出来。
- **积分四项先归一再加权**：考勤、题单、周赛、测试四类原始分都折算到 0~100 再乘权重，避免「打卡 39 次」压过「AC 85 题」；`detail` 里同时保存原始口径与加权结果，换成别的规则重算即可复现，规则本身启用互斥（只能一套），历史结算记录不删。
- **梯队不做权限，只做范围与统计**：`tier` 决定任务下发范围和报表分组，不改变权限；按 rating 一键分层只是初始值，教练可随时手工调。
- **外部 OJ 自动同步、AI 自动生成训练方案、自研判题引擎、训练社交 PK 榜**按讨论区共识明确不做，一期用「成绩手工导入 + 结构化打卡」替代，接口层已预留 `trn_score.source` 字段。

### 4.7 主题讨论 4「寒假集训管理」· 15 项功能落地

需求取自主题讨论 4 的 50 条回复，按提及楼层数排共识热度，P0 四项 / P1 六项 / P2 五项，一期全部实现。功能编号即 `004_camp_ext.sql` 文件头与三个后端模块注释里的编号，迁移、后端、前端、文档共用这一套口径；「治理台页签」是页面 `#/campgov` 上实际的页签名（页签按使用频率排序，所以顺序与编号不一致）。

| # | 级别 | 功能 | 共识热度 | 数据表 / 字段 | 关键接口 | 治理台页签 |
| --- | --- | --- | --- | --- | --- | --- |
| ① | P1 | 集训模拟赛打包与营内总榜 | **39/50（新增呼声第一）** | `qb_mock_paper.camp_id / round_no / standings_note`（复用主题 2 的套题与封榜，不新建赛事实体） | `GET /camps/:id/mock-papers`、`PATCH /camps/mock-papers/:pid/camp`、`GET /camps/:id/standings` | 营内模拟赛 |
| ② | P0 | 考勤按营归集 + 每日多次签到 + 签到码 + 点名册 | 22/50（共识：考勤唯一归训练引擎，集训只是应用场景） | `trn_checkin.camp_id / slot / checkin_code` + `camp_camp.checkin_slots / intensity` | `GET /camps/:id/attendance`、`POST /attendance/code`、`POST /attendance/checkin`、`GET/POST /attendance/roll`、`PATCH /camps/:id/rule`、`GET /attendance/export` | 考勤签到 |
| ③ | P0 | 集训请假与销假审批 | 39/50 | `camp_leave`（leave_type / start_date / end_date / slots / reason / evidence / status / approver / approve_note / cancel_at） | `GET /camps/:id/leaves`、`GET /camps/leaves/pending`、`POST /camps/:id/leaves`、`POST /camps/leaves/:lid/approve`、`POST /camps/leaves/:lid/cancel` | 请假审批 |
| ④ | P0 | 定向公告与已读回执 | 31/50 | `camp_notice`（target / target_value / level / need_ack / read_count / total_count / remind_count），回执复用 `ntf_message.read_at` | `GET/POST /camps/:id/notices`、`GET /camps/notices/:nid/readers`、`POST /notices/:nid/remind`、`POST /notices/:nid/ack`、`GET /camps/my/notices` | 通知公告 |
| ⑤ | P0 | 学员集训状态看板（画像 + 风险名单） | 33/50（第 33 楼列为「本模块最核心功能」） | 无新表，跨 `trn_checkin / trn_assignment / trn_review / camp_leave / qb_mock_paper / trn_point` 聚合 | `GET /camps/:id/board`、`GET /camps/my/board` | 参训看板 |
| ⑥ | P1 | 课表版本留痕与模板复用 | 22/50（留痕）+ 7/50（复制往年课表） | `camp_plan_version`（version_no / change_note / snapshot / item_count / is_template / template_code / used_count）+ `camp_camp.current_version / template_from` | `GET/POST /camps/:id/versions`、`POST /versions/:vid/rollback`、`POST /camps/from-template` | 课表与版本 |
| ⑦ | P1 | 每日训练小结 | 25/50（共识：产生在每日训练，汇总在总结） | `trn_review.camp_id / day_no`（复用主题 3 的复盘实体） | `GET/POST /camps/:id/dailies`、`POST /camps/dailies/:rid/comment` | 每日小结 |
| ⑧ | P1 | 紧急联系人 + 安全报备与处置闭环 | 17/50（紧急联系人）+ 5/50（安全报备） | `camp_member_extra.emergency_name / emergency_phone / emergency_relation / health_note`、`camp_safety_report`（report_type / risk_level / status / handler / handled_at / handle_note） | `GET/PUT /camps/:id/members-extra`、`GET/POST /camps/:id/safety`、`POST /camps/safety/:sid/handle` | 安全报备 |
| ⑨ | P1 | 报名候补队列与拒绝原因 | 18/50 | `camp_signup.reject_reason / waitlist_pos / tier` | `GET /camps/:id/signup-board`、`POST /camps/signups/:sid/decide`、`POST /camps/:id/waitlist/promote`、`GET /camps/my/signup` | 报名与候补 |
| ⑩ | P2 | 集训积分结算与奖惩联动 | 9/50 | `trn_point.camp_id`、`asm_reward_punish.camp_id`（复用主题 3 的 `trn_point_rule` 权重） | `POST /camps/:id/points/calc`、`GET /camps/:id/points`、`POST/GET /camps/:id/rewards` | 积分评优 |
| ⑪ | P2 | 物资领用台账 | 34/50（共识：只做台账，进销存暂缓） | `camp_material`（mat_type / spec / unit / qty_total / qty_issued / keeper_member_id / place / status）、`camp_material_record`（action / qty / borrow_at / due_date / return_at / item_condition） | `GET/POST /camps/:id/materials`、`PATCH /camps/materials/:mid`、`POST /materials/:mid/issue`、`POST /materials/:mid/return`、`GET /camps/:id/material-records`、`GET /material-records/export` | 物资台账 |
| ⑫ | P2 | 资料课件按课次归档 | 23/50 | `trn_resource.camp_id / schedule_id`（复用主题 3 资源库实体） | `GET/POST /camps/:id/resources`、`POST /camps/resources/from-schedule` | 资料归档 |
| ⑬ | P2 | 讲师与课程反馈 | 9/50 | `camp_course_feedback`（schedule_id / teacher_member_id / course_topic / rating / difficulty / pace / content / anonymous） | `POST /camps/:id/feedback`、`GET /camps/:id/feedback/summary` | 课程反馈 |
| ⑭ | P1 | 集训报表导出 | 12/50（结营材料要能直接交） | 无新表，`report.js` 增 `camp_report`（22 列）与 `camp_archive`（21 列）两个模板 | `GET /reports/templates`、`GET/POST /reports/data?template=camp_report`、`GET /reports/export` + 考勤、流水、花名册三个明细 CSV | 报表导出 |
| ⑮ | P2 | 住宿登记与花名册 | 28/50（共识：仅登记，不自动排房） | `camp_member_extra.room_no / bed_no / live_type / join_status / diet_note / bus_info` | `GET /camps/:id/members-extra`、`POST /camps/:id/dorm/assign`、`GET /camps/:id/dorm/export` | 住宿花名册 |

**这一期的设计取舍（答辩要能答上来）**

- **不另建一套考勤**：22 楼的原话是「考勤唯一归训练引擎，集训只是应用场景」，所以集训打卡仍然写 `trn_checkin`，只加 `camp_id / slot / checkin_code` 三列。结营时的出勤率和平时训练的口径完全一致，不会出现两套数字打架。
- **签到码解决「代签」，但一期不做人脸识别与定位**：8 楼提过人脸与 GPS，下面的回复普遍建议暂缓。现在由带队老师 `POST /attendance/code` 下发限时口令（默认 20 分钟，随站内信发出），学员提交时同一人同一时段重复打卡直接 40127；漏签走点名册批量补记并必填原因，补记同样留审计。
- **请假先审批、后影响考勤**：审批通过才把对应时段计成 `leave` 而不是 `absent`，同时把 `camp_member_extra.join_status` 置为 `leave`（病假置 `injury`）；「销假」把状态改回 `confirmed` 并允许该时段重新打卡，避免学生因病因假被系统算成缺勤。驳回必须写 4 个字以上的理由（否则 40133），通过时可不填（默认记「同意」），两种结果都留审批人与时间并站内信通知本人。跨营期的待审批集中在 `GET /camps/leaves/pending` 处理，旧营期不会遗留无人管的申请。
- **公告只加「已读回执」这一层**：31 楼要的是「发了能不能知道谁看了」。`camp_notice` 存 `need_ack` 与已读/应收计数，具体谁看过用 `ntf_message.read_at` 反查，不建第三张关系表；催办只补发给未读的人并累加 `remind_count`，已读的人不会被重复打扰。
- **课表版本化存整份快照而不是逐行 diff**：`camp_plan_version.snapshot` 是当时整份课表的 JSON（一版 46~63 条），回滚 = 用旧快照覆盖当前 + 再记一个新版本，和主题 2 的题目版本回滚同构。好处是回滚行为本身可追，代价是占空间，按集训营 60 条课次的量级完全可接受。模板只是同一张表上加 `is_template / template_code / used_count` 三个字段，`POST /camps/from-template` 建营时把 `template_from` 记下来，两届课表差异可直接对比。
- **录取与候补都要留话**：`POST /camps/signups/:sid/decide` 只有 approve 允许不填理由，waitlist 与 reject 必须写 `reason`（否则 40167），并且把原因原文推送到学员站内信；置候补时按当前候补最大值 +1 写 `waitlist_pos`，`POST /:id/waitlist/promote` 只转正队首一人并把后续位次前移，名额没释放就 40064，杜绝「谁关系好谁先上」。
- **心理与健康只留文本备注**：32 楼指出心理健康档案有隐私风险。一期只在 `camp_member_extra.health_note / diet_note` 存带队必需的说明文字，不做量表、不做评分，并且这两列和紧急联系电话一起对无 `camp:update` 权限的账号整行屏蔽（见第 6 节规则 31）。
- **物资只做台账不做进销存**：34 楼要的是「谁借走了、什么时候还、有没有坏」。`camp_material` 记品类与在借数量，`camp_material_record` 记领用/归还/换发流水并按 `due_date` 算超期，采购与报废流程明确暂缓。
- **报表两个模板对应两类交付**：`camp_report` 是结营时交给学院的营期总报表（22 列：出勤、任务、小结、模拟赛、请假、反馈各项口径），`camp_archive` 是归档用的一营一行简表（21 列），两者都走通用 `/reports/export` 出 CSV，再加考勤、物资流水、住宿花名册三个明细导出，一共 5 种出口。

### 4.8 主题讨论 5「校赛管理」· 11 项功能落地

需求取自主题讨论 5 的 49 条回复（含老师逐条点评与打分），按「提到的人次 + 是否与现有赛事模块冲突」收敛成 11 项，一期全部实现。功能编号与 `005_contest_ext.sql` 文件头、`contestgov.js` 模块注释、`#/contestgov` 页签共用同一套口径。总览页 `GET /contests/:id/gov-summary` 把 11 项的完成度一次算完，答辩时先看这一屏。

| # | 功能 | 讨论区出处 | 数据表 / 字段 | 关键接口 | 页签 |
| --- | --- | --- | --- | --- | --- |
| ① | 赛事定向通知 + 已读回执 | 第 8 楼等（此前只有集训有公告） | `ct_notice`（target / target_value / level / need_ack / total_count / read_count / remind_count），回执复用 `ntf_message.biz_ref=ctnotice:<id>` | `GET/POST /contests/:id/notices`、`GET /contest-notices/:nid/readers`、`POST /:nid/remind`、`POST /:nid/ack`、`GET /my/contest-notices` | ② 通知与回执 |
| ② | 命题 → 评审 → 封存 → 解密 → 回流题库 | 「003 条」被几乎每层反复细化 | `ct_proposer`（nda_signed / credit_count）、`ct_problem`（statement_ref / data_ref / solution_ref / seal_status）、`ct_problem_review` | `GET/POST /contest-proposers`、`GET/POST /contests/:id/problems`、`POST /contest-problems/:id/review\|seal\|unseal\|publish`、**`POST /contests/:id/problems/seal-all\|unseal-all`**（v1.4.1 整卷锁卷/解密） | ③ 命题与评审 |
| ③ | 赛事角色与人员排班 | 第 5/8/21/23/24/26/29/41 楼（评委、裁判、监考、签到组、志愿者） | `ct_role`（role / duty_date / **slot** / station / status），**同人同角色同日同时段唯一**（`uq_ctrole` 含 slot，v1.4.1 修正） | `GET/POST /contests/:id/roles`、`POST /roles/batch`、`PATCH/DELETE /contest-roles/:id`、`GET /my/contest-roles` | ④ 角色排班 |
| ④ | 奖项比例规则 + 成绩回写会员档案 | 第 8/23/26/38 楼 | `ct_award_rule`（金/银/铜/优秀比例、起评队数、奖项上限、综测加分）、`ct_result.medal / award_source` | `GET/PUT /contests/:id/award-rule`、`POST /contests/:id/awards/compute`、`GET /contests/:id/awards` | ⑤ 奖项评定 |
| ⑤ | 成绩公示与异议期 | 第 24/26 楼 | `ct_publicity`（start_at / end_at / status / snapshot / pending）、`ct_objection`（reason / evidence / status / handler / handle_note） | `GET /contests/:id/publicity`、`POST /publicity/open`、`POST /contest-publicity/:pid/close\|lock`、`POST /:pid/objections`、`GET /contests/:id/objections`、`POST /contest-objections/:id/handle` | ⑥ 公示与异议 |
| ⑥ | 获奖证书 + 在线核验 | 第 26 楼「带编号和二维码，可扫码验真」 | `ct_cert`（cert_no / verify_code / qr_payload / status / revoke_reason / download_count） | `POST /contests/:id/certs/issue`、`GET /contests/:id/certs`、`GET /certs/verify/:code`（免登录）、`POST /contest-certs/:id/download\|revoke` | ⑦ 证书与核验 |
| ⑦ | 赛事模板复用 | 第 30/50 楼 | `ct_template`（payload 整份快照 / item_count / used_count / from_contest_id）、`ct_contest.template_id` | `GET /contest-templates`、`POST /contests/:id/save-template`、`POST /contest-templates/:tid/apply`、`DELETE /:tid` | ⑧ 赛事模板 |
| ⑧ | 赛中异常与重判工单 | 第 23/38/43 楼 | `ct_issue`（issue_type / title / description / evidence / status / handler / resolution） | `GET/POST /contests/:id/issues`、`POST /contest-issues/:id/handle` | ⑨ 赛中工单 |
| ⑨ | 现场签到与签到码 | 第 24 楼（座位分配按第 33 楼意见不做） | `ct_checkin_code`（code / expire_at / used_count / status）、`ct_checkin`（member_id / method / status / operator） | `POST /contests/:id/checkin/code`、`POST /contests/:id/checkin`、`GET /contests/:id/checkin`、`GET /checkin/stats`（学员侧自助签到走 **⑬**） | ⑩ 现场签到 + ⑬ 我的赛事 |
| ⑩ | 滚榜数据 | 第 24/41 楼（只读页，不做大屏推流） | `ct_contest.board_state / board_reveal / freeze_at / public_rank` | `POST /contests/:id/board/start\|freeze\|reveal\|public`、`GET /contests/:id/board` | ⑪ 滚榜 |
| ⑪ | 查重结果导入 | 第 26/27/44 楼：不自研算法，只接外部工具结果 | `ct_similarity`（team_a/b、member_a/b、problem_code、similarity、tool、verdict、handle_note） | `POST /contests/:id/similarity/import`、`GET /contests/:id/similarity`、`POST /contest-similarity/:id/handle` | ⑫ 查重 |

**这一期的设计取舍**

- **不自研评测机与判题内核**：提交、判题仍由外部 OJ 负责，本模块只做赛务编排。赛题只登记「引用」（`statement_ref / data_ref / solution_ref`），系统不存题面与测试数据大文件，赛后按引用把题回流题库，且回流仍是 `pending_review` 状态，不绕过题库审核。
- **封存是硬口径，且真的脱敏**（v1.4.1 复检后重写口径）：校赛是「赛前一次性锁卷」，因此主入口是整卷封存 `POST /contests/:id/problems/seal-all`——先检查同场是否还有未通过评审的题目（40183，msg 直接点名题号），再在事务里逐题置 `sealed` 并写审计；单题封存 `/contest-problems/:id/seal` 只作例外入口，同样要求全卷已定稿。**「已定稿」白名单是 `approved / reviewing / withdrawn / sealed / published`**——初版漏了后两个，导致封完第一题后其余题目永远封不上（自锁），复检时抓到。解密走 `unseal-all`（无封存题目 40184）。
- **题面保密不是打个标记**：`GET /contests/:id/problems` 对无 `ct:propose` 权限的调用者，把 `statement_ref / solution_ref / data_ref / proposer_name` **四个字段直接置 null**，而不是返回 `statementVisible:false` 却把引用原样下发；初版还有一条「`start_date <= today` 就放开」的旁路，等于开赛即泄题，复检时删除。前端「题面」列相应显示 `🔒 保密中`。
- **签到三层守卫**（v1.4.1）：状态必须走 `checkin_status` 字典（非法值 40002，初版 `half_present` 能直接入库污染统计）；**签到码只能本人核销**，非本人且无 `ct:checkin` 返回 HTTP 403 + 40313（初版拿到码就能替全班签到）；现场先扫了 `present`、事后要改「迟到/请假」不再被幂等分支吞掉——工作人员带 `status` 重新提交视为**更正**，回包 `corrected:true` 并记 `CHECKIN_FIX` 审计。非报名人员（工作人员/观众）允许到场但单列 `registered:false` 并记 `CHECKIN_OUTSIDER` 审计。
- **出勤率不得大于 100%**：`/checkin/stats` 与 `/gov-summary` 共用同一个 `checkinStats()`，分母固定为报名人数，非报名到场另列 `outside`。初版两处各算一套，总览出现过 **133.3%** 这种不可能值。
- **学员侧要有入口**：后端 5 个「我的」接口（通知回执、值班岗位、本人签到、提异议、提工单）若只在管理端页签里出现，普通会员根本点不到。新增第 13 页签 **「⑬ 我的赛事」**，一屏给待回执数 / 岗位数 / 我的签到状态，并按当前公示状态决定是否出现「提出异议」。
- **评奖按比例算、可人工复核**：`POST /contests/:id/awards/compute` 按 `gold/silver/bronze/honorable` 比例乘参赛队数向上取整，`max_award` 可截断；队伍数少于 `min_teams` 时只评一等奖（默认 1 个），不搞「人人有奖」。写奖惩时以 `evidence=ct_result#<id>` 去重，重复点不会重复加分。
- **公示定稿后成绩再变必须重新公示**：公示时把成绩与奖项规则整份存进 `snapshot`，`lock` 时若还有 pending 异议直接 40190；成绩后续调整需要重新走一次公示，保证「贴出去的那版」可回溯。
- **证书只做编号 + 校验码 + 二维码载荷**：`CTC<赛事id>-<序号>` + 8 位随机码，`qr_payload=icpc-contest-cert:<cert_no>:<code>`，核验接口免登录（扫码即查），撤销后核验返回「证书已撤销」；不做电子签章与实体打印（讨论区共识）。
- **签到码限时、重复签到幂等**：下发新码时旧码自动置 `expired`，默认 30 分钟；学员凭码签到，同一人同场重复提交返回 `duplicated:true` 而不是报错，避免现场重复点击；没有码时只有 `ct:checkin` 权限者可人工补签。
- **滚榜是「逐档解锁」而不是大屏推流**：`board_reveal` 记录已解锁档数，从榜尾往上点亮，解锁完自动转 `final`；没有成绩记录时直接 40204，避免空榜演示翻车。
- **查重只做「导入 + 人工裁定」**：外部工具（MOSS 等）跑完把 `team/member/problem/similarity` 导入，相似度 ≥ 阈值自动标高危，认定或排除都要写说明；系统不实现查重算法，也不自动处罚。

**本期暂缓（讨论区提到但按共识不做）**：座位自动分配（第 33 楼建议人工排）、大屏推流与实时动画、电子签章与实体证书打印、自研查重算法、自研在线评测机、赛事直播、跨校联赛编排、按成绩自动生成省赛名额。

### 4.9 主题讨论 6「非 XCPC 比赛报名管理」· 6 条需求收敛为 10 项功能

需求取自主题讨论 6：老师给出 **FR-NXC-001 蓝桥杯报名 / 002 码蹄杯报名 / 003 天梯赛报名 / 004 百度之星报名 / 005 其他高校比赛报名 / 006 赛事信息库**，要求「可增加新功能、修改功能名称、细化工作流、剔除或暂缓」。41 条回复里最集中的一条意见是 **001~004 不该按比赛名字拆成四个功能**（第 2/5/8/9/11/13/16/18/19/23/28/29/30/31/33/34/35/36/40 楼反复提到），因此本批的落点是**「一套通用报名 + 每个赛事一份配置」**：新增一外部比赛只需在 `#/nxcgov` 改配置、加字段，不新建表也不改代码。功能编号与 `007_nxc.sql` 文件头、`contestnxc.js` 模块注释、`#/nxcgov` 页签（①~⑩）共用同一套口径；总览屏 `GET /contests/:id/nxc-summary` 一次算完 10 项完成度。

| # | 功能 | 讨论区出处 | 数据表 / 字段 | 关键接口 | 页签 |
| --- | --- | --- | --- | --- | --- |
| ① | 报名表字段模板化（配置化报名的核心） | FR-NXC-001~005 + 第 2/5/8/9/11/13/16/18/19/23/28/29/30/31/33/34/35/36/40 楼 | `ct_form_field`（key / label / field_type / required / options / pattern / max_length / **sensitive** / help_text / sort，`uq_ctfield(contest_id,key)`）；`ct_contest.reg_mode / division_config / official_url / min_members / max_members / allow_waitlist` | `GET/POST /contests/:id/form-fields`、`PATCH/DELETE /contest-form-fields/:fid`、`PATCH /contests/:id`（白名单加 8 列） | ② 报名表单 |
| ② | 报名状态机与修改留痕 | 第 25/28/31 楼（草稿→待审→通过/驳回→**改完能重提**） | `ct_reg_history`（from_status / to_status / action / operator / reason / snapshot）；`ct_registration.form_data / resubmit_count`；`ct_reg_status` 增 `waitlist` | `POST /contests/:id/register`（复用，不新开入口）、`POST /contest-registrations/:rid/resubmit\|withdraw`、`PATCH /contest-registrations/:rid`、`GET /contest-registrations/:rid/history` | ③ 报名审核 |
| ③ | 名额候补与自动递补 | 第 18/20/21/27/28 楼（蓝桥/天梯以学校为单位有名额） | `ct_registration.waitlist_pos`、`ct_contest.team_quota / allow_waitlist` | `GET /contests/:id/waitlist`、`POST /contests/:id/waitlist/promote`、`POST /contest-registrations/:rid/promote`（特批越位）、`approve` 回包带 `promoted` | ④ 名额候补 |
| ④ | 组别赛道与团体总分 | 第 1/3/13/21 楼（天梯赛分 A/B/C 组、要团体分与校际排名） | `ct_team_score`（`uq_cttscore(contest_id,IFNULL(team_id,0),IFNULL(division,''))`）；`ct_result.division / rank_national / source` | `GET /contests/:id/divisions`、`GET/POST /contests/:id/team-scores[/compute]`、`POST /contest-team-scores/:sid` | ⑤ 组别团体分 |
| ⑤ | 官方格式名单导出 | 第 10/18/25/26/30 楼（一键导出主办方要的表） | 无新表，读 `ct_form_field` + `ct_registration.form_data`；内置 10 列 + 自定义字段列 | `GET /contests/:id/export-columns`、`GET /contests/:id/registrations/export?template=builtin\|official\|custom&plain=0\|1` | ⑥ 名单导出 |
| ⑥ | 外出参赛与差旅安全登记 | 第 25/29/30/31 楼（领队、集合、车次酒店、保险、紧急联系人、外出审批） | `ct_trip`（approve_status / emergency_contact / emergency_phone / insurance_* / member_ids / budget_amount / settle_amount）；`ct_contest.need_trip_approve` | `GET/POST /contests/:id/trips`、`PATCH /contest-trips/:tid`、`POST /contest-trips/:tid/approve\|finish` | ⑦ 外出差旅 |
| ⑦ | 参赛材料归档 | 第 10/18/25/32 楼（报名表、证件照、准考证、回执、获奖证书扫描件） | `ct_doc`（doc_type / ref / need_submit_official / verified，`uq_ctdoc` 四列去重） | `GET/POST /contests/:id/docs`、`POST /contest-docs/:did/verify`、`DELETE /contest-docs/:did` | ⑧ 材料与缴费 |
| ⑧ | 个人参赛履历聚合 | 第 4/8/14/16/20/26/34 楼（获奖与参赛记录进会员档案） | 无新表，联查 `ct_registration / ct_result / ct_doc / ct_fee_record` | `GET /members/:id/contests`、`GET /my/registrations` | ⑩ 我的报名 |
| ⑨ | 缴费对账台账 | 第 18/29/37 楼（不做在线支付，但欠费与票据齐全率要有） | `ct_registration.paid_at`（+ 已有 `fee_amount / fee_paid / voucher_no`）、`ct_fee_record` | `GET /contests/:id/fee-audit`、`POST /contests/:id/fee-audit/mark`（批量登记，差额必须写 `reason`） | ⑧ 材料与缴费 |
| ⑩ | 报名节点催办 | 第 24/27/40 楼（截止倒计时提醒） | `sys_remind_log`（`uq_remindlog(scene,biz_id,member_id,node)` 幂等去重）；`ct_contest.remind_days` | `GET /contests/:id/remind-preview`、`POST /contests/:id/reminders/scan`（支持 `scenes` 与 `ignore_window`） | ⑨ 催办提醒 |

**这一期的设计取舍**

- **不新开第二套报名入口**：讨论区最容易被做歪的地方，是给每场比赛各写一个 `lanqiao_register`。本批把 ①②③ 全部挂到已有的 `POST /contests/:id/register` 与 `POST /contests/registrations/:rid/approve` 上，内部调用 `core/regflow.js`，XCPC 与外部比赛共用同一条状态机——同一业务对象只允许一套实现，否则两侧规则必然漂移。
- **候补不是把人拒了**：初版沿用「名额满 → 40082 报错」，但蓝桥/天梯是「学校有名额上限、后面还在报」的真实场景，因此改为名额满自动转 `waitlist` 并记位次（`allow_waitlist=0` 时才回退为直接拒绝）。撤回、取消资格、驳回**三种释放名额的动作都会触发一次幂等递补**（`regflow.promote`），且必须在事务外调用——初版在 `db.tx` 里嵌套调用自带事务的 `promote`，SQLite 直接报 nested transaction 500，探针跑出来才修掉。
- **已通过不是终点**：`approve` 的可操作状态从 `pending/waitlist` 扩到 `IN ('pending','waitlist','approved')`，取消已通过资格必须写原因（40215）并自动递补候补第一位，对应「报名通过了又去上别的课」的现实。
- **表单值脱敏是硬约束**：`ct_form_field.sensitive=1` 的字段（身份证号、手机号）在 `GET /contests/:id`、`GET /contests/registrations`、候补列表里一律只下发 `formData`（打码后），原始 `form_data` 用 `form_data: undefined` 从响应里剔除。初版用 `{...r}` 透传，等于把明文证件号发给任何有 `ct:read` 的账号——这是本批唯一的高危缺陷，探针断言「列表响应里不得出现完整证件号」才拦住。
- **催办做成幂等扫描接口，而不是定时器**：系统内没有常驻调度（`node src/server.js` 单进程），因此 `POST /contests/:id/reminders/scan` 由页面按钮或外部 cron 调用；同一 `(scene, contest, member, node)` 只发一条（`sys_remind_log` 唯一约束兜底）。「未到催办窗口」的早退必须晚于 `scenes` 参数校验，否则非法场景码会被早退吞掉、看起来像成功。
- **导出不落库**：三种模板（通用台账 / 主办方口径 / 仅自定义字段）都是即时拼列，明文导出需要 `ct:export` 且写 `EXPORT` 审计，避免「谁把带身份证的名单拿走过」无据可查。
- **权限面新开三个点**：`ct:form`（字段模板）、`ct:export`（明文名单）、`ct:trip`（外出审批与材料核验），`vice_president` 得 `ct:approve / ct:form / ct:export / ct:trip`，`director` 得 `ct:form / ct:trip`；会员侧仍只有 `ct:read / ct:register`，看不到他人明文报名信息。

**本期暂缓（讨论区提到但按共识不做）**：外部赛事官网自动报名与爬虫（第 2/10/14/18/22/38 楼，官网有账号与验证码，且代提交存在合规风险，系统只登记 `official_url` 并跳转）、在线支付与自动退费（第 4/15/27/29/31/37 楼）、车辆调度与自动订票（第 6/8/9/16/29/30 楼，只做行程登记与审批）、参赛经验分享社区（第 1/9/16/29 楼，沿用 4.8 节已有的 `/contests/experience` 只读归档）、官网成绩自动同步（第 14/29 楼，成绩仍走 `ct_result.source=import` 批量录入）、智能匹配队友（第 28/29 楼，已有 4.6 节的互补度推荐，不重复做）、AI 生成赛事报告。

### 4.10 主题讨论 7「暑假集训管理」· 8 条需求展开为 21 项落地

需求取自主题讨论 7：老师给出 **FR-SUM-001 人员确定 / 002 队伍组织 / 003 多校训练管理 / 004 每日训练安排 / 005 集训考勤 / 006 多校赛成绩管理 / 007 集体活动 / 008 集训总结**，51 条回复。落点分两个域：**多校联赛域 `ms_`（9 张表 / 48 条接口）**承接 003 与 006，**集训名单治理与后勤域 `camp_`（本批新增 13 张表）**承接 001、005 与集体活动、总结。讨论区最集中的三条诉求决定了本批的骨架——「杭电、牛客这类多校赛要成系列管，赛程要能排」（43/25/37/18/33/50 楼）、「自动抓榜不要做，改成手动录入 + 榜单 CSV 导入且能回滚」（50/48/37/33/25/19/12/1 楼）、「名单必须公示满 N 天后锁定，锁定后变更要双签」（34/35 楼）。功能编号与 `008_summer.sql` 文件头、`msleague.js` / `campops.js` 模块注释、`#/summergov` 页签（①~⑱）共用同一套口径；治理台两套清单 `GET /ms/summary`（10 项）+ `GET /camps/:id/ops-summary`（15 项）一次算完 21 项落地度。

| # | 功能 | 讨论区出处 | 数据表 / 字段 | 关键接口 | 页签 |
| --- | --- | --- | --- | --- | --- |
| ① | 多校联赛系列与场次 | FR-SUM-003/006 + 43/25/37/18/33/50 楼 | `ms_series`（`uq_msname(name,year)`）+ `ms_round`（`round_no / contest_date / start_time / duration_min / problem_count / reg_deadline`） | `GET/POST /ms/series`、`GET /ms/series/:sid/detail`、`GET/POST /ms/series/:sid/rounds`、`GET/PATCH/DELETE /ms/rounds/:rid` | ② 系列与场次 |
| ② | 赛程日历与冲突校验 | 43/18/37 楼（多校赛集中在暑假，撞车要当场发现） | `ms_round.contest_date / start_time / duration_min`，接口内跨场次比对时段 | `GET /ms/calendar?from=&to=`（返回 `calendar[].list` 与 `conflictRounds`）、`POST /ms/rounds/:rid`（撞车 40235，`accept_conflict=1` 放行并回 `conflicts`） | ③ 赛程日历 |
| ③ | 报名截止与催办 | 43/30/27/20 楼（截止无人提醒是最大痛点） | `ms_round.reg_deadline` + 复用 `sys_remind_log`（`scene=ms_reg / ms_makeup`，`uq_remindlog` 四列去重） | `POST /ms/rounds/:rid/reminders/scan`（幂等扫描，支持 `scenes / nodes / ignore_window`，回 `items + pushed`） | ⑤ 报名与递补 |
| ④ | OJ 账号绑定 | 19 楼「外校账号绑定」；43/25 楼（报名与成绩都要 handle） | `ms_account`（`uq_msacct(member_id,platform,handle)`） | `GET/POST /ms/accounts`、`PATCH/DELETE /ms/accounts/:aid`、`GET /ms/accounts/gap`（缺 handle 名单，供导入前补号） | ④ OJ 账号 |
| ⑤ | 场次报名与名单一致性 | 35 楼（报名名单必须与锁定名单一致） | `ms_registration`（`status` 走 `ms_reg_status`，含 `waitlist`）、`ms_round.capacity` | `GET/POST /ms/rounds/:rid/registrations`、`POST /ms/rounds/:rid/registrations/from-roster`、`GET/PATCH /ms/registrations/:id`、`POST /ms/registrations/:id/sync-handle` | ⑤ 报名与递补 |
| ⑥ | 成绩双模式录入 | 50/48/37/33/25/19/12/1 楼共识（不做抓榜） | `ms_result`（`source=manual/import`）、`ms_solve` | `GET/POST /ms/rounds/:rid/results`（已确认再录需 `force=1`，40244）、`POST /ms/rounds/:rid/results/confirm` | ⑥ 成绩与导入 |
| ⑦ | 成绩导入批次与可回滚 | 1/22 楼（导入要能追溯谁在何时导了哪份文件） | `ms_import_batch`（`file_name / row_count / matched / unmatched / rollback_at`） | `POST /ms/rounds/:rid/results/import`（未匹配超阈值 40240 整批回滚）、`GET /ms/rounds/:rid/batches`、`POST /ms/batches/:bid/rollback` | ⑥ 成绩与导入 |
| ⑧ | 逐题明细（补题数据源） | 18 楼（未过题自动生成次日补题清单，最费人工） | `ms_solve`（`uq_mssolve(round_id,member_id,prob_code)`，`status` 走 `ms_solve_status`） | `GET/POST /ms/rounds/:rid/solves`（补录保留全字段，不静默清零）、`GET /ms/rounds/:rid/analysis`（无明细 40245） | ⑦ 逐题明细 |
| ⑨ | 补题闭环 | 39/44/35/18/10/17/22/7/4 楼（题单、完成率、排行榜） | `ms_makeup`（`pending→doing→solved→verified`，逾期单列 `status=overdue`、`due_at / source`） | `POST /ms/rounds/:rid/makeups/generate`、`GET/POST /ms/makeups`、`PATCH /ms/makeups/:id`、`POST /ms/makeups/scan-overdue`、`POST /ms/makeups/:id/sync-wrongbook`、`GET /ms/makeups/stats` | ⑧ 补题闭环 |
| ⑩ | 赛后复盘 | 18 楼（并入 006）；13/25 楼（讲评要点要留档） | `ms_review`（`level` 走 `ms_review_level`：personal/team/round，`uq_msreview` 防同级重复） | `GET/POST /ms/reviews`（重复 40243，`overwrite=1` 覆盖）、`GET/PATCH/DELETE /ms/reviews/:vid` | ⑨ 赛后复盘 |
| ⑪ | 名单公示与锁定 | 35 楼「公示 3 天后锁定名单」 | `camp_roster_lock`（`lock_no / stage` 走 `roster_lock_stage`、`public_days / member_ids / member_count`） | `GET/POST /camps/:id/roster/locks`（无通过报名 40265）、`PATCH /camp-roster-locks/:lid/stage`（未满公示天数 40264、重开 40263） | ⑪ 名单与变更 |
| ⑫ | 锁定后变更审批（双签） | 35 楼（需双方队长与竞赛部双重审批） | `camp_roster_change`（`change_type / approve_status`，`type+member+待审` 唯一） | `GET/POST /camps/:id/roster-changes`（重复提交 40267）、`POST /camp-roster-changes/:cid/approve`（二签越权 40268）、`POST /camp-roster-changes/:cid/cancel` | ⑪ 名单与变更 |
| ⑬ | 营内淘汰与候补补录 | 35 楼（缺勤达阈值触发预警与除名）；34 楼（除名要写原因与谈话） | `camp_elimination`（`elimination_type / talk_note / replaced_by / roster_change_id`）；缺勤口径 `absenceOf` 回 `slotCount / spanDays / sundayDays / weekdayDays / window` | `GET /camps/:id/absence-alert`（阈值取 `camp_camp.absence_threshold`）、`GET/POST /camps/:id/eliminations`（除名缺谈话 40270）、`POST /camp-eliminations/:eid/rollback` | ⑫ 缺勤与淘汰 |
| ⑭ | 集训费用台账 | 16 楼（标准配置 / 缴费登记 / 欠费提醒 / 票据导出）；28/7 楼（不做在线支付） | `camp_fee_plan`（`amount / standard_note / status`）+ `camp_fee_payment`（`expect_amount / paid_amount / method / voucher_no / remind_count`） | `GET/POST /camps/:id/fee-plans`（重名 40272）、`GET /camps/:id/fee-audit`（`paidCount` 按笔、`paidPeople` 按人、`owing` 欠额）、`POST /camps/:id/fee-payments` + `/export`、`POST /camps/:id/fee-reminders/scan` | ⑬ 费用台账 |
| ⑮ | 留校申请与材料管理 | 41 楼原文主张（线上申请 + 家长知情同意书 + 辅导员联系方式 + 审核存档） | `camp_stay_apply`（`consent_ref / counselor_name / counselor_phone / safety_confirm / status / reviewer`） | `GET/POST /camps/:id/stay-applies`（缺同意书 40275、手机号 40276）、`PATCH /camp-stay-applies/:aid`（含 `op:'reject'` 兼容）、`POST /camp-stay-applies/:aid/approve`、`GET /camps/:id/stay-applies/export` | ⑭ 留校与外出 |
| ⑯ | 离营 / 外出登记与归寝闭环 | 35 楼（签到附安全确认 + 离营登记）；3 楼（伤病应急与家校推送） | `camp_outing`（`outing_type / out_at / expect_back_at / actual_back_at / status / approver`） | `GET/POST /camps/:id/outings`（同时段重复 40279）、`POST /camp-outings/:oid/back`（销假）、`GET /camps/:id/outings/overdue`（回 `nowTime / overdueHours`，供前端红牌） | ⑭ 留校与外出 |
| ⑰ | 黑名单与报名限制 | 14 楼（往年无故缺席限制报名，仅 1 人提出，故只做登记 + 拦截提示） | `camp_blacklist`（`level` 走 `blacklist_level`：warn/block，`source / effective_from / to / status / release_note`） | `GET/POST /camp-blacklist`（block 级越权 40282）、`POST /camp-blacklist/check`、`POST /camp-blacklist/:bid/release`（已解除 40281）、报名侧拦截 40262 | ⑮ 黑名单 |
| ⑱ | 教练 / 导师排班与指导记录 | 37 楼「排班与指导记录」；25 楼「导师点评」 | `camp_mentor_slot`（`slot_date / time_start / time_end / mentor_* / status`）+ `camp_mentor_log`（`slot_id / mode / log_date / followup / duration_min`） | `GET/POST /camps/:id/mentor-slots`（日期非法 40283，重叠检测补传 `slot_date`）、`GET/POST /camps/:id/mentor-logs`（缺学员 40284，导师由 `slot_id` 带出）、`GET /camps/:id/mentor-coverage` | ⑯ 导师排班 |
| ⑲ | 入营测试成绩 | 001 人员确定；34/35 楼（分梯队要有依据） | `camp_entry_test`（`score / rank_in_camp / tier / source / tested_at`） | `GET/POST /camps/:id/entry-tests`（批量返回 id 数组）、`DELETE /camp-entry-tests/:eid` | ⑰ 入营与分组 |
| ⑳ | 组队规则配置 | 002 队伍组织；24 楼「蛇形分组 / 新老搭配」 | `camp_team_rule`（`mode` 走 `team_rule_mode`、`team_size / allow_cross_grade / senior_ratio / version`） | `GET/POST /camps/:id/team-rules`（每组 2-6 人 40286）、`POST /camps/:id/team-rules/preview`（真实预览不落库）、`POST /camp-team-rules/:trid/apply`（已存在分组 40287 需 `force=1`） | ⑰ 入营与分组 |
| ㉑ | 集训每日一报 | 19 楼「自动生成并推送」；13/25 楼（数据看板同源） | `camp_daily_report`（`report_date / attendance / task_stat / makeup_stat / roster_stat / safety` 五段 JSON、`status / publisher / pushed`） | `GET /camps/:id/daily-reports`、`POST /camps/:id/daily-reports/generate`（同日重复 40288 需 `force=1`，`date` 非法 40290）、`POST /camp-daily-reports/:dr/publish` | ⑱ 每日一报 |

**这一期的设计取舍**

- **抓榜一律不做**：50/48/37/33/25/19/12/1 楼一致的判断是「外站有账号与验证码，抓取既不合规也不稳定」。因此成绩走「人工录入 + 榜单 CSV 导入」双模式，导入行强制 `source=import` 并落 `ms_import_batch`，可整批回滚；`website` 字段只登记链接，后端不发起任何外呼。
- **补题的根在逐题明细**：`ms_makeup` 不是独立表，而是 `ms_solve` 里未通过题目的投影。因此 ⑦ 分析接口在没有明细时直接 40245 早退，而不是回一张空表——「看起来能用、实际没数据」是这一期最容易出的错。补题核验通过后同步错题本（`sync-wrongbook`）按「题号 → 标题 → 模糊标题」三级匹配，因此导入环节必须保住题目标题：`keepTitle` 从本场历史明细回捞同名题号的标题（**故意不带 `is_deleted=0`**，因为 full 模式先软删旧行），否则三级匹配全落空、补题永远同步不进错题本。
- **名单是唯一的报名来源**：`rosterOf(camp_id)` 先取 `stage='locked'` 的最新一轮名单，没有锁定才回落到 `camp_signup.status='approved'`，两者都没有则 40250。逾期未确认的报名由 `registrations/auto-release` 释放名额并按候补顺位递补，**递补结果直接写 `confirmed` + `confirmed_at`**（初版写 `pending`，导致再扫一次又被当成待确认重复递补，幂等不成立）。
- **锁定不是死档**：`stage` 走 `draft→publicizing→locked→archived`，未满公示天数 40264、重开已公示轮次 40263、删除已锁定名单 40266（引导去提交变更单）、变更单必须双签（二签需 `camp:roster`，越权 40268）。除名强制附 `talk_note`（40270），对应 34 楼「淘汰要有人情味」。
- **时间字段统一归一化**：`camp_camp.checkin_slots` 有两代格式（数组 与 `{slots,codes}`），用 `slotListOf()` 统一；`hhmm()` 只吃纯时刻，早期被喂 `new Date().toISOString()` 截出 `"2026-"` 污染落库，现改由 `dtOf()/timeOf()/hrsDiff()` 三个助手统一处理「纯时刻补当天、日期补 00:00、跨天按 Date.parse 算小时」。
- **催办仍是幂等扫描接口**：系统内没有常驻调度，`POST /ms/rounds/:rid/reminders/scan` 由页面按钮或外部 cron 调用，`(scene, biz_id, member_id, node)` 唯一键去重，二次扫描只增 `duplicated`。场景码与节点参数的校验必须早于「不在催办窗口」的早退，否则非法入参会被早退吞掉、看起来像成功。
- **权限面本批实际用到 10 个点**：联赛域 `ms:read`（18 处守卫）/ `ms:manage`（14）/ `ms:result`（6），治理域 `camp:read`（21）/ `camp:fee`（9）/ `camp:update`（9）/ `camp:roster`（7）/ `camp:ops`（3）/ `camp:signup`（3）/ `camp:notice`（1）。`auth.js` 的角色矩阵里 **`camp:update` 与 `camp:notice` 只通过 `camp:*` 通配授给 coach / president / super_admin**——即导师排班、每日一报、通知发布这三类写操作目前刻意只对教练与主席开放，部长（director）能排班以外的费用与后勤，副会长能名单与费用但不能改排班；这是有意的收敛而非遗漏（全仓权限点实测 61 个、角色 8 个）。
- **`observer` 只有 `ms:read`**，却能从侧栏进入本页（菜单条件是 `ms:read OR camp:read`）。前端必须在「无营期权限」下也能渲染：顶部栏不打 `/camps`，只读联赛的 10 个页签保留，8 个营期治理页签整体隐藏，总览屏的营期待办卡片显示「当前身份没有营期数据权限」而不是抛 403（见 11.21 第 4 条）。

**本期暂缓（讨论区提到但按共识不做）**：跨平台自动抓榜与实时状态轮询（33/50 楼，改为 CSV 导入 + 批次回滚）、跨校同题对比排行（25/37 楼，缺全站数据口径）、集训直播与 GIF 打卡（9/12 楼，只保留签到与日报）、自动组队算法（24 楼，沿用 4.6 节已有的互补度推荐，不在本域重复实现）、在线支付与自动退费（28/7 楼，只登记台账）、家长端小程序与短信推送（3/41 楼，站内信 + 导出为准）、AI 生成训练总结（13/25 楼，日报只汇总真实统计）。

---

### 4.11 主题讨论 8「组队管理」· 7 条需求收敛为 8 项功能 + 1 个只读边界视图

需求取自主题讨论 8：老师 09-29 给出 **FR-TEAM-001 能力评估 / 002 组队建议 / 003 队伍组建 / 004 队伍档案 / 005 组队训练管理 / 006 队伍调整 / 007 队伍排名**，38 条回复（第 37~1 楼）逐条讨论「可添加、可改名、可细化流程、可剔除或暂缓」。收敛结论是：**001 改名并固定模型、002 只留「能力互补」、005 整体剔除只留只读边界、004 改名「队伍档案管理」、006 改名「队伍动态调整审批」、007 改名「队伍积分与排名管理」并把资格筛选并进来**。落点是 `009_team.sql`（11 表 + 17 列 + 18 索引）、`teamgov.js`（1561 行 / 53 条 `/api/teamgov/*`）、前端 `#/teamgov` 7 个页签。**楼号逐条溯源写在 `009_team.sql` 文件头**，本表只摘关键出处。

| # | 功能 | 讨论区出处 | 数据表 / 字段 | 关键接口 | 页签 |
| --- | --- | --- | --- | --- | --- |
| ① | 个人能力评估与能力模型（001 改名） | 34/21/19/16 楼（五维与权重固定成可配置模型）；37/36/27/25/19/13/8 楼（要历史版本与成长趋势） | `team_eval_model`（`dims` JSON 五维：algo .25 / code .2 / debug .15 / topic .2 / contest .2，`enabled` 同学期互斥）+ `team_eval`（`version_no / auto_score / manual_score / final_score / rating / strong_points / weak_points / objective`） | `GET/POST /teamgov/eval-models`、`PATCH /teamgov/eval-models/:mid/enabled`、`GET/POST /teamgov/evals`、`GET /teamgov/evals/:eid`、`GET /teamgov/evals/:mid/history`、`GET /teamgov/eval-matrix`、`GET /teamgov/eval-report/:mid` | ② 能力评估 |
| ② | 客观数据 + 人工补录双轨 | 26/13/19 楼（训练、模拟赛、校赛客观算，允许教练与本人修正） | `team_eval.auto_score / manual_score / final_score`、`source` 走 `team_eval_source` | `POST /teamgov/evals/compute`（批量按权重算）、`POST /teamgov/evals/:eid/review`（人工复核，打回需原因 40297）、`POST /teamgov/evals/:eid/archive`（已存档不可再复核 40296） | ② 能力评估 |
| ③ | 队员个人信息维护 | 33 楼新增诉求；15/9 楼（意向分工、可参训时段） | `team_profile`（`grade / major / intent_role / time_slots / strengths / weaknesses / goal / mobile / privacy`），`privacy` 走 `team_profile_visibility` | `GET /teamgov/profiles`、`GET/PUT /teamgov/profile/:mid`（非本人维护 40301，手机号格式 40304，可见范围外 40300） | ③ 队员信息 |
| ④ | 能力互补组队建议（002 只留互补） | 34/18/8/4 楼（多套备选、覆盖率、剩余盲区、逐维理由）；性格/默契/AI 见本节末尾暂缓 | ALTER `team_recommend`（`plan_no / coverage / blind_gap / dim_scores / manual_adjusted / adjust_reason / status`） | `GET /teamgov/plans`（候选池不足 3 人 40359）、`POST /teamgov/plans/save`、`GET /teamgov/recommendations`、`POST /teamgov/recommendations/:rid/adjust`、`GET /teamgov/captain-candidates` | ⑦ 排名与资格 |
| ⑤ | 组队申请全流程（003） | 15/36/33/9/2 楼（学员发起、按个人赛排行推选队长、人数上限、锁定、生成编号）；33/9/10 楼（被邀请人本人确认） | `team_apply`（`code / captain_mode / apply_id / confirm_deadline / accepted`）+ `team_apply_confirm`（`uq_teamapplyconfirm`，拒绝值 `declined`）+ ALTER `team_team`（`apply_id / locked / locked_at`）+ ALTER `team_member`（`source / apply_id / skill_tags`） | `GET/POST /teamgov/applies`、`GET /teamgov/applies/:aid`、`POST /teamgov/applies/:aid/confirm`（非本人 40319、婉拒需原因 40320）、`POST /teamgov/applies/:aid/review`（至少 2 人确认 40323）、`POST /teamgov/applies/:aid/withdraw`（已建队 40324）、`POST /teamgov/applies/expire-check` | ④ 组队申请 |
| ⑥ | 队伍档案管理（004 改名） | 34/27/11/10 楼（成员构成、训练记录、竞赛成绩、目标赛事、全周期留存） | `team_archive`（`version_no / snapshot_date / members / train / contest / rank / goal_contest / target_rank / status`，同队单版本 `uq_teamarchive`） | `GET /teamgov/archives`、`GET /teamgov/archives/:id`、`GET /teamgov/archives/:id/compare`（无更早档案 40347）、`POST /teamgov/archives/snapshot`、`POST /teamgov/archives/:id/goal`、`POST /teamgov/archives/:id/publish`（已归档不可变 40348） | ⑥ 队伍档案 |
| ⑦ | 队伍动态调整审批（006 改名） | 34/27/16/12 楼（换人/退队/拆分/重组/换队长走队长一审 + 管理员二审，杜绝私自换队，全程留痕） | `team_change`（`change_no / change_type / reason / before / after / captain_ok / admin_ok / status`，`uq_teamchange`） | `GET/POST /teamgov/changes`、`GET /teamgov/changes/:cid`、`GET /teamgov/changes/:cid/diff`、`POST /teamgov/changes/:cid/step`（一审需队长 40341、无二审权 40342、需先一审 40343）、`POST /teamgov/changes/:cid/execute`（未过审 40345、已执行 40344）、`GET /teamgov/change-history` | ⑤ 调整审批 |
| ⑧ | 队伍积分与排名管理（007 改名）+ 参赛资格 | 34/27/16/5 楼（综合得分、竞赛、刷题、正确率、稳定性、出勤 + 排名变化历史；按排名筛资格可人工微调并写原因） | `team_rank_batch`（`batch_no / weights` 六维 contest .3 / solved .2 / accuracy .15 / attendance .15 / stability .1 / eval .1）+ `team_rank`（`rank_no / score_total / parts / delta`）+ `team_qual` + `team_qual_item`（`auto_result / final_result / adjust_reason`） | `POST /teamgov/ranks/compute`、`GET /teamgov/ranks`、`GET /teamgov/rank-batches`、`GET /teamgov/rank-history`、`GET/POST /teamgov/quals`、`GET /teamgov/quals/:qid`、`POST /teamgov/quals/:qid/auto`、`POST /teamgov/quals/:qid/adjust`、`POST /teamgov/quals/:qid/status`（已锁定 40354） | ⑦ 排名与资格 |
| — | FR-TEAM-005 只读边界视图（剔除） | 14 楼（剔除与集训子系统重复的训练、比赛功能，保证子系统职责独立）；22/21 楼（首要问题是边界划分） | **不建表**；复用 `trn_task / trn_checkin / trn_review / camp_* / ms_* / ct_result / ms_result`，按 `team_id` 归属聚合 | `GET /teamgov/boundary`（每队训练任务、集训任务、竞赛成绩、模拟卷计数）、沿用 `GET /api/teams/:id/training` | ① 概览与边界 |

**这一期的设计取舍**

- **模型权重必须锁死**：五维权重合计不等于 1 直接 **40292**，维度重复 **40293**，纯人工分非法 **40294/40295**。启用新模型时把同学期或 `term IS NULL` 的其它模型置 `enabled=0`——初版用 `WHERE term_code IS ?`，`term=null` 时匹配不到其它行，出现两个「启用中」模型，已改为「term 有值关同学期或通用；term 为空关全部其它」。
- **客观分与人工分分开存**：`auto_score` 由训练、模拟赛、校赛客观数据算，`manual_score` 由教练复核写入，`final_score` 才进排名。这样「为什么这个人分高」能拆开解释，也避免复核把客观口径覆盖掉。
- **005 一行训练数据都不重复存**：边界视图只按 `team_id` 聚合已有表；`/teamgov/boundary` 里模拟卷要走 `qb_mock_paper.task_id → trn_task.team_id`（`qb_mock_paper` 没有 `team_id`，初版直接 join 报 `no such column`）。
- **人数与锁定是硬约束**：队员确认后人数超上限 **40313**、不足 3 人未声明 **40314**、分工非法 **40315**、审核通过即生成队伍编号并 `locked=1`（**36 楼「锁定队伍信息」**）；撤回已建队申请 **40324**、已终结 **40325**。
- **调整单必须两级都过才能执行**：`draft → captain_ok → approved → executed`，一审需队长 **40341**、二审需 `team:approve` **40342**、跳级 **40343**；执行时同步改 `team_member` 与 `team_team.captain_member_id`，前后名单写进 diff（`before / after / out / in / kept`）。
- **排名口径全仓只有一套**：六维权重写在 `team_rank_batch.weights` 里随批次固化，页面提示与 README 同源；`ranks/compute` 取 `status IN ('active','forming','confirmed')`——初版只取前两个，seed 里 `confirmed` 的队伍全部落榜，榜单只剩 2 队，资格名单随之失真。
- **学期口径以教学运行学期为准**：`teamgov` 的 `termOf()` 先取 `trn_plan.status='running'` 的 `term_code`（`2026-2027秋季学期`），取不到才回退 `currentTerm()`（`2026-2027年度`）。两套学期码并存是历史事实，但治理域必须跟训练域对齐，否则评估、档案、排名全查不到种子数据。
- **权限面新增 6 个点**：`team:read / create / update / approve / rank / apply`；`vice_president` 得 `update/approve/rank`，`captain` 得 `apply/approve`，`member` 得 `apply`，`observer` 补 `team:read`（否则侧栏进得来、页签全 403）。学员只能自助发起申请与调整单，审核与排名在教练/主席侧。

**本期暂缓与剔除（讨论区共识）**：性格匹配（MBTI）与协作默契度（30/29/26/21/11/17/16/6/5/9/44/24 楼点名，34 楼建议列为暂缓；MBTI 数据仍在模块 10，不参与一期打分）、AI 复杂算法自动推荐（同段楼号，只做可解释的互补度打分）、自动抓取外校榜单与 OJ 数据（与主题 7 的 33/50 楼同口径，一律不抓）、FR-TEAM-005 的训练/模拟赛/签到/复盘实体功能（14 楼明确剔除，改只读边界视图）、队伍即时聊天与文件柜（讨论区未形成共识，站内信替代）。以上清单在 `GET /api/teamgov/defer` 与 `#/teamgov` 概览页「讨论区明确不做 / 暂缓」卡片同源展示。

### 4.12 主题讨论 9「XCPC比赛管理」· 7 条需求收敛为 8 项功能 + 1 个只读边界视图

需求取自主题讨论 9：老师 09-29 给出 **FR-XCPC-001 网络预选赛组织 / 002 正赛资格确定 / 003 赛站分配 / 004 参赛准备与后勤 / 005 比赛跟踪与复盘 / 006 竞赛成果归档 / 007 赛事信息库**，52 条回复（第 52~1 楼）逐条讨论「可添加、可改名、可细化流程、可剔除或暂缓」。收敛结论：**001 改名「网络预选赛组织」、002 改名「正赛资格评定与公示」、003 改名「赛站志愿与分配」、004 改名「参赛报名与后勤」、005 改名「赛况跟踪与复盘」、006 改名「竞赛成果档案」、007 改名「赛事信息库与日历」**；七条全部保留，另加一项**赛事治理**（申诉 + 通知 + 人员变更 + 风险预警）。落点是 `010_xcpc.sql`（13 表 + 18 索引）、`xcpcgov.js`（约 900 行 / 57 条 `/api/xcpcgov/*`）、前端 `#/xcpcgov` 8 个页签。**楼号逐条溯源写在 `010_xcpc.sql` 文件头**，本表只摘关键出处。

| 功能 | 名称（讨论区改名结论） | 关键出处 | 数据表 | 主要接口 | 页签 |
| --- | --- | --- | --- | --- | --- |
| ① | 网络预选赛组织（FR-XCPC-001） | 1/6/9/13/17/20/23/28/31/34/36/38/45/46/52 楼（赛程发布、监考签到、防作弊、名额池、成绩导入、实时榜单、复核申诉、违规判罚） | `xc_season` + `xc_net` + `xc_net_team` + `xc_net_score` + `xc_member_log` | `GET/POST/PATCH /xcpcgov/nets`、`POST /xcpcgov/nets/:id/open\|close\|publish`、`GET/POST /xcpcgov/nets/:id/teams`、`POST /xcpcgov/net-teams/:id/review\|checkin\|violation\|members`、`GET/POST /xcpcgov/nets/:id/scores`、`POST /xcpcgov/nets/:id/scores/import`、`POST /xcpcgov/net-scores/:id/review` | ② 网络预选赛 |
| ② | 正赛资格评定与公示（FR-XCPC-002） | 4/13/18/27/29/32/41/44/45/52 楼（权重可配置、预选 + 集训 + 日常加权、候选与候补、人工复核、公示异议、出线通知） | `xc_qualify`（`net_score / camp_score / daily_score / weight_json / total_score / rank_no / status / publicity_* / objection_note / notify_at`） | `GET/PATCH /xcpcgov/qualifies`、`POST /xcpcgov/qualifies/build`（归一 + 加权 + 排序 + 拟出线/候补）、`POST /xcpcgov/qualifies/:id/publicity\|objection\|confirm`、`GET /xcpcgov/qualifies/export` | ③ 正赛资格 |
| ③ | 赛站志愿与分配（FR-XCPC-003） | 4/9/18/26/28/37/45/52 楼（赛站名额与难度、志愿 1~3、自动 + 人工、容量与同天冲突、确认锁定、变更审批） | `xc_site` + `xc_site_alloc`（`pref_no / mode / status / change_reason`） | `GET/POST/PATCH /xcpcgov/sites`、`GET/POST /xcpcgov/allocs`、`POST /xcpcgov/allocs/:id/alloc\|confirm\|change`、`POST /xcpcgov/allocs/auto`（志愿优先 + 容量贪心 + 未中调剂） | ④ 赛站分配 |
| ④ | 参赛报名与后勤（FR-XCPC-004） | 15/18/19/21/22/26/28/37/45/52 楼（回执、材料核验、行程协同、住宿、物料、费用登记、动员、风险）；签证与报销按 43/17/32/47 楼暂缓 | `xc_prep`（`receipt_status / material_json / trip_json / hotel_json / visa_status / fee_amount / risk_level`） | `GET/POST/PATCH /xcpcgov/preps`、`POST /xcpcgov/preps/:id/receipt\|risk` | ⑤ 参赛准备 |
| ⑤ | 赛况跟踪与复盘（FR-XCPC-005） | 1/4/13/19/21/22/26/45/47/52 楼（榜单快照、异常与违规记录、赛时预警、总结报告、复盘模板） | `xc_track`（`stage / snapshot_at / solved / penalty / rank_no / abnormal_type / warn_level`）+ `xc_review` | `GET/POST /xcpcgov/tracks`、`GET /xcpcgov/tracks/:id`（同队历史）、`GET/POST /xcpcgov/reviews` | ⑥ 赛况复盘 |
| ⑥ | 竞赛成果档案（FR-XCPC-006） | 4/11/16/21/22/26/31/40/45/52 楼（参赛记录、成绩、获奖荣誉、证书存档与核验、多维检索导出） | `xc_archive`（`award_level / award_name / cert_no / cert_url / cert_verified / archive_year`） | `GET/POST /xcpcgov/archives`、`POST /xcpcgov/archives/:id/verify`、`GET /xcpcgov/archives/export` | ⑦ 成果档案 |
| ⑦ | 赛事信息库与日历（FR-XCPC-007） | 4/19/21/22/25/28/38/45/52 楼（赛站资料、规则文档、历史成绩、公告、日历） | `xc_info`（`info_type / pinned / publish_at / expire_at / status`） | `GET/POST/PATCH /xcpcgov/infos`、`GET /xcpcgov/calendar`（赛季 + 预选赛 + 赛站 + 日历公告合并） | ⑧ 信息库日历 |
| ⑧ | 赛事治理（新增） | 7/15/16/19/21/22/45/52 楼（赛事申诉、通知推送、人员变更、风险预警；通知复用 `ntf_message`） | 复用 `xc_member_log` + `xc_prep.risk_level` + `ntf_message` | 人员变更 `GET/POST /xcpcgov/net-teams/:id/members`、风险 `POST /xcpcgov/preps/:id/risk`、资格/赛站/证书节点推送 | ②③④⑤⑥ |
| — | 只读边界视图（不建第二套） | 4/10/49 楼（与校赛、非 XCPC 报名、集训、组队边界必须写清） | **不建表**；按 `team_id / season_id` 引用 `team_team`、`trn_plan`、`camp_camp`、`ct_contest` | `GET /xcpcgov/boundary`（五个域 + 6 项不重建）、`GET /xcpcgov/overview`（11 项统计 + 5 项待办） | ① 概览与边界 |

**核心规则（答辩口径）**

- **排名只有一套口径**：网络赛成绩先按「解题数降序、罚时升序」排 `rank_no`，再按 `100 × 得分 / 最高分` 归一到百分制；资格加权默认 `预选赛 0.5 + 集训 0.3 + 日常模拟 0.2`，权重随 `weight_json` 固化在每条资格记录上，改权重只影响新生成的候选。
- **名额池先占位再审核**：报名时按 `quota_per_school` 分配 `quota_slot`，超额直接 40369 拒绝，不让「先报后审」把名额撑爆（23 楼）。
- **赛站分配三道校验**：只有 `status='confirmed'` 的资格能填志愿（40382）；一队只能有一条有效赛站记录（40383）；分配时校验容量（40384）与同一天冲突（40385）。一期按志愿号贪心，未中自动调剂（37 楼，二期再上最优算法）。
- **成绩导入替代抓榜**：`POST /nets/:id/scores/import` 一次导入整批（`import_batch` 可回溯），未报名的队伍按队名自动补建为已通过，避免「榜单一改就重抓」的脆弱链路（4/19/31 楼）。
- **只读边界不是空话**：`#/xcpcgov` 概览页直接展示五个域的表名与现有量，说明队伍、训练、集训、校赛、非 XCPC 报名一律引用、不复制（49 楼）。

**本期暂缓（讨论区共识，`GET /api/xcpcgov/defer` 与概览页卡片同源）**：外部 OJ 自动抓取与实时看板（4/19/31 楼）、签证办理（43/17 楼）、财务报销审批流（32/47 楼，只做费用登记）、数据可视化大屏（45/52 楼）、AI 赛果预测与赛事直播（40 楼）、参赛经验分享社区（45 楼）、赛站自动分配最优算法（37 楼，一期只做贪心）。

---

### 4.13 主题讨论 10「MBTI 管理」· 三块需求降级为「性格与协作偏好管理」8 项 + 1 个只读边界视图

需求取自主题讨论 10：老师给出 **MBTI 测试集成（在线测试、结果自动解读）/ 性格档案（类型记录、特点描述、优劣势分析）/ 组队参考（性格互补分析、协作建议、队伍性格搭配建议）**，44 条回复（第 44~1 楼）逐条讨论「可添加、可改名、可细化流程、可剔除或暂缓」。收敛结论分两层：

1. **命名先降级**（11/19/32 楼）：MBTI 信效度有争议，只是可选工具之一，子系统不叫「MBTI 管理」，改叫「性格与协作偏好管理」；模块 `mbtigov`、表前缀 `mb_`、路由 `/api/mbtigov/*`、页面 `#/mbtigov` 全部按「可扩展多种量表」设计，量表本身必须标注来源（标准量表 / 简化版）。
2. **功能再细化**：老师给的三块全部保留并改名——「在线测评与自动解读」「个人性格档案与版本」「团队性格匹配参考」；另新增五项治理能力：测评权限与频次、隐私与可见性、报告导出、测评通知与统计、协作反馈闭环。

落点是 `011_mbti.sql`（13 表 + 15 索引）、`mbtigov.js`（52 条 `/api/mbtigov/*`）、前端 `#/mbtigov` 7 个页签。**楼号逐条溯源写在 `011_mbti.sql` 文件头**，本表只摘关键出处。

| 功能 | 名称（讨论区改名结论） | 关键出处 | 数据表 | 主要接口 | 页签 |
| --- | --- | --- | --- | --- | --- |
| ① | 在线测评与自动解读（原 FR-MBTI-001 测试集成） | 1/3/7/13/15/18/22/25/28/33/41/44 楼（内置题库、在线自答、自动计时判分、四维判定、标准化解读、进度保存、历史对比） | `mb_model` + `mb_question` + `mb_test` + `mb_answer` + `mb_result` | `GET/POST/PATCH /mbtigov/models`、`POST /mbtigov/models/:id/publish`、`GET/POST /mbtigov/models/:id/questions`、`GET/POST /mbtigov/tests`、`PATCH /mbtigov/tests/:id`（暂存）、`POST /mbtigov/tests/:id/submit`（判型 + 重建档案）、`POST /mbtigov/tests/:id/void` | ② 量表与题库 / ③ 在线测评 |
| ② | 个人性格档案与版本（原 FR-MBTI-002 性格档案） | 4/7/13/15/22/25/29/35/41/44 楼（类型、特质、优劣势、成长建议、标签分类、版本留痕与历史回滚） | `mb_profile` + `mb_profile_log` | `GET /mbtigov/profiles`、`GET /mbtigov/profiles/mine`、`GET/PATCH /mbtigov/profiles/:id`、`GET /mbtigov/profiles/:id/history`、`POST /mbtigov/profiles/:id/rebuild` | ④ 结果与档案 |
| ③ | 团队性格匹配参考（原 FR-MBTI-003 组队参考） | 5/8/10/13/26/27/34/38/41/44 楼（互补度评分、两两配对、团队画像、协作风险提示、破冰参考） | `mb_teamp` + `mb_pair`（只引用 `team_team` / `team_member`） | `GET /mbtigov/teams`、`GET /mbtigov/teams/:id`、`POST /mbtigov/teams/:id/portrait`、`GET/POST /mbtigov/teams/:id/pairs`、`GET /mbtigov/teams/:id/advice` | ⑤ 团队参考 |
| ④ | 测评权限与频次（新增） | 2/13/18/25/38 楼（半年一次或教练在集训初/中期开放重测、批量组织、防重复提交） | `mb_rule`（`cooldown_days / allow_skip / valid_months`）+ `mb_test.source` | `GET /mbtigov/rules`、`PUT /mbtigov/rules`、`POST /mbtigov/tests`（冷却校验 40406） | ⑦ 通知与统计 |
| ⑤ | 隐私与可见性（新增） | 2/3/11/17/23/26/38 楼（知情同意、自愿可跳过、本人可见详情、队长/教练仅看类型结论、是否对全队公开由本人决定） | `mb_consent`（`visibility / allow_team_view / skip_reason`） | `GET/POST /mbtigov/consents`、`PATCH /mbtigov/consents/:id`、`GET /mbtigov/profiles/:id`（越权 40416） | ① 概览与边界 / ④ 结果与档案 |
| ⑥ | 报告导出（新增） | 4/15/33 楼（PDF/打印便于线下查阅归档） | 不建表 | `GET /mbtigov/results/:id/report`（打印友好 HTML）、`GET /mbtigov/results/export.csv`、`GET /mbtigov/stats/export.csv` | ④ 结果与档案 / ⑦ 通知与统计 |
| ⑦ | 测评通知与统计（新增） | 5/30/33 楼（测评通知、完成率、类型分布、数据统计） | `mb_notice` | `GET/POST /mbtigov/notices`、`POST /mbtigov/notices/:id/send\|close`、`GET /mbtigov/stats/overview\|distribution\|completion` | ⑦ 通知与统计 |
| ⑧ | 协作反馈闭环（新增） | 11/23/38 楼（赛后互评、验证互补建议、为权重调整提供依据） | `mb_feedback` | `GET/POST /mbtigov/feedbacks`、`PATCH /mbtigov/feedbacks/:id`、`GET /mbtigov/feedbacks/summary` | ⑥ 协作反馈 |
| — | 只读边界视图（不建第二套） | 11/23/41 楼（性格只作组队补充输入，不重建队员、队伍、训练、集训） | **不建表**；按 `member_id / team_id` 引用 `mem_member`、`team_team`、`team_member`、`trn_plan`、`camp_camp` | `GET /mbtigov/boundary`（5 个域引用 + 不重建说明）、`GET /mbtigov/overview`（8 项统计 + 4 项待办） | ① 概览与边界 |

**核心规则（答辩口径）**

- **能力定人选、性格定搭配**：权重规则强制 `weight_capacity + weight_personality = 1`，且性格权重上限 **0.4**，超过直接 **40432** 拒绝；所有解读页固定展示「仅作组队与协作参考，不进入考核、不作奖惩、不与参赛资格挂钩」（23 楼）。
- **判型只有一套口径**：每题 `options[].score` 表示「偏向题干维度左字母的分值」，右字母按 `1 - score` 计；四维各自比较大小得字母，差值占比作为 `strength`，`answered / total` 作为 `confidence`；结果与档案都由 `POST /tests/:id/submit` 一次事务写入，不允许前端另算。
- **隐私分三层**：本人 → 四维得分 + 详细描述 + 报告；队长 / 教练 → 默认只看类型结论（`maskProfile`）；全队 → 由成员在知情同意里勾 `allow_team_view` 才可见。越权看详情统一 **40416**，不是前端隐藏。
- **测评自愿可跳过**：没有 `mb_consent.agreed=1` 不能开始（40404）；规则允许时成员可写 `skip_reason` 跳过；重测冷却默认 180 天（40406），教练在集训窗口代建（`mb:assess`）可绕过冷却。
- **边界不是空话**：`#/mbtigov` 概览页直接列出 `mem_member`、`team_team`、`team_member`、`trn_plan`、`camp_camp` 五个来源表的现有量，说明队伍构成、训练、集训一律引用、不复制（11/23 楼）。

**本期暂缓（讨论区共识，`GET /api/mbtigov/defer` 与概览页卡片同源）**：AI 自动匹配与自动互补算法（13/34/38 楼）、AI 情绪预测（16 楼）、性格与成绩相关性分析（23 楼）、性格课程与心理辅导（5 楼）、大五人格等其他量表（11/23/32 楼，本期只留 `mb_model` 扩展位）、跨队伍性格对比（27 楼）、职业发展方向建议（2 楼）、全员强制测评（11/17 楼）。

### 4.14 主题讨论 11「个性化训练推荐」· 四块需求收敛为 8 项 + 1 个只读边界视图

需求取自主题讨论 11：主贴给出 **能力画像（基于训练数据生成个人能力雷达图）/ 薄弱点识别（自动识别知识薄弱点与提升空间）/ 智能推荐（按画像推荐题目与学习路径）/ 学习路径规划（分阶段路线图与阶段目标）**，46 条回复逐条讨论「保留、改名、细化流程、新增、暂缓」。收敛分三层：

1. **保留四条主链**（1/14/15/19/20/42 楼）：能力画像、薄弱点识别、智能推荐、学习路径规划构成一条完整链路，全部一期上线；命名按 15 楼改为「能力画像与数据看板 / 薄弱点诊断 / 训练推荐与题单 / 阶段训练计划」，子系统名保留「个性化训练推荐」，模块 `recgov`、表前缀 `rec_`、路由 `/api/recgov/*`、页面 `#/recgov`。
2. **推荐一律规则化**（1/15/22/23/29/42 楼）：深度学习、协同过滤、神经网络在课设阶段没有数据与算力支撑，且不可解释，统一改规则引擎（薄弱点优先 + 错题优先 + 难度梯度 ±1 + 已练/冷却去重），每条推荐必须带可解释 `reason`，并强制教练审核后才发布；复杂算法列二期。
3. **新增四项治理能力**（2/13/15/19/26/42 楼）：训练效果复盘、分层难度适配、教练工作台与推荐记录、阶段测评；同时补齐推荐反馈与「一键加入训练」闭环（26 楼）、薄弱点人工校准（13 楼）、错题归因（1/42 楼）。

落点是 `012_rec.sql`（11 表 + 16 索引）、`recgov.js`（57 条 `/api/recgov/*`）、前端 `#/recgov` 7 个页签。**楼号逐条溯源写在 `012_rec.sql` 文件头**，本表只摘关键出处。

| 功能 | 名称（讨论区改名结论） | 关键出处 | 数据表 | 主要接口 | 页签 |
| --- | --- | --- | --- | --- | --- |
| ① | 多维度能力画像（原「能力画像」） | 1/7/14/20/21/28 楼（五维 + 知识点明细、复用训练数据、历史对比、可导出） | `rec_profile` | `POST /recgov/profiles/recompute`、`GET /recgov/profiles`、`GET /recgov/profiles/:memberId`、`GET /recgov/profiles/:memberId/history` | ② 能力画像 |
| ② | 薄弱点识别与动态追踪（原「薄弱点识别」） | 1/5/6/13/20/26/28 楼（三类薄弱、三级紧急度、规则写死、教练校准、单人上限 8 条） | `rec_weak` | `GET /recgov/weaks`、`POST /recgov/weaks/recompute`、`PATCH /recgov/weaks/:id`、`POST /recgov/weaks/:id/close`、`GET /recgov/weaks/stats` | ③ 薄弱点与错题 |
| ③ | 错题归因（原「错题分析」，1/19/42 楼补齐） | 1/19/22/28/42 楼（概念不清 / 粗心 / 方法不当 / 时间不够，错前正确率留证） | `rec_wrong` | `GET/POST /recgov/wrongs`、`PATCH /recgov/wrongs/:id`、`GET /recgov/wrongs/stats` | ③ 薄弱点与错题 |
| ④ | 规则化训练题单（原「智能推荐」） | 1/15/19/23/26/29/42 楼（薄弱点优先、难度梯度、去重、理由可解释、教练审核、队员反馈与跳过） | `rec_batch` + `rec_item` | `GET/POST /recgov/batches`、`GET/PATCH /recgov/batches/:id`、`POST /recgov/batches/:id/audit\|publish\|archive`、`GET /recgov/my/items`、`POST /recgov/items/:id/feedback\|skip\|adopt\|replace` | ④ 推荐题单 |
| ⑤ | 阶段学习路径（原「学习路径规划」） | 15/19/23/28 楼（入门/进阶/冲刺、目标题量、里程碑、达成度、手动调整） | `rec_path` + `rec_path_stage` | `GET/POST /recgov/paths`、`GET/PATCH/DELETE /recgov/paths/:id`、`POST /recgov/paths/:id/stages\|advance`、`PATCH/POST/DELETE /recgov/stages/:id` | ⑤ 学习路径 |
| ⑥ | 训练效果复盘（新增） | 1/19/26/42 楼（周期收口、画像前后对比、薄弱点改善/新增） | `rec_review` | `GET/POST /recgov/reviews`、`POST /recgov/reviews/generate`、`GET /recgov/reviews/:id` | ⑥ 效果复盘 |
| ⑦ | 推荐记录与教练工作台（新增） | 15/19/26/42 楼（审核、采纳率、反馈分布、可换题可删除） | 复用 `rec_batch` / `rec_item` | `GET /recgov/recommend/stats`、`DELETE /recgov/items/:id` | ④ 推荐题单 / ⑦ 测评与统计 |
| ⑧ | 阶段测评（新增） | 1/19/42 楼（达成度、分档报告、排名仅教练可见） | `rec_exam` + `rec_exam_member` | `GET/POST /recgov/exams`、`PATCH/DELETE /recgov/exams/:id`、`POST /recgov/exams/:id/members\|finish`、`GET /recgov/exams/:id/report` | ⑦ 测评与统计 |
| — | 只读边界视图（不建第二套） | 14/19 楼（画像不单独采集数据，完全复用训练/题库/竞赛/画像域） | **不建表**；按 `member_id` 引用 `mem_member`、`team_*`、`trn_*`、`qb_*`、`ct_*`、`pf_*`、`camp_*` | `GET /recgov/boundary`（7 个域引用 + 写入白名单）、`GET /recgov/overview`（6 项统计） | ① 概览与边界 |

**核心规则（答辩口径）**

- **辅助模块定位**（19 楼）：本模块优先级低于题库与竞赛管理核心模块，只在「已有训练数据」之上做增量推荐；`#/recgov` 概览页第一张卡就是使用边界，说明 7 个来源域只读、写入只落 `rec_` 11 张表。
- **画像只有一套口径**（14 楼）：`recgov` 直接调用 `profile.computeMastery` 取知识点掌握度，重算后把五维汇总写回 `pf_capability`；`pf_recommend` 只作历史对照只读，**不建第二套画像、不重复采集数据**。
- **推荐必须可解释**（15/26 楼）：每条 `rec_item.reason` 写清「哪个知识点、掌握度多少、为什么这个难度」，教练审核通过才能发布；阈值（正确率 40%、连续 3 题、题单上限 8、冷却 7 天、梯度 ±1）全在 `rec_rule` 表里，可调不写死。
- **薄弱点要能收口**（16/25/26 楼）：三类（完全不会 / 会但慢 / 易踩坑）对应三种触发规则，单人同时打开最多 8 条，超出自动收口；教练可人工校准等级（13 楼），已改善自动转 `improved`。
- **路径不许空转**（23/28 楼）：阶段达成度 = 完成题量 / 目标题量，未达 80% 调 `complete` 直接 **40458**；完成一阶段自动激活下一阶段，全部完成路径转 `finished`；自动动态调整列二期。

**本期暂缓（讨论区共识，`GET /api/recgov/defer` 与概览页卡片同源）**：深度学习 / 协同过滤 / 神经网络推荐（1/15/22/23/29/42 楼）、全自动学习路径生成（11/19/23/29 楼）、AI 一对一训练答疑（15/22/42 楼）、学习效果预测（1 楼）、学习习惯分析（1 楼）、社交排名与好友对比（1 楼）、自动生成学习资料（1 楼）、跨届能力预测与横向对比（15 楼）。

### 4.15 v1.11 实操反馈批次「手动 / 自动训练计划」· 自动生成草稿 + 教练确认下发 2 项

老师把「手动自动训练计划」列为答辩要点，回代码核对发现只有一半：

| 侧 | 一期落点 | 核对结论 |
| --- | --- | --- |
| 手动 | `POST /api/training/plans`（教练建周期计划）、`GET/POST /api/training/personal`（队员自填周规划，`/:id/submit` 提交、`/training/reviews/:id/review` 教练审批并留 `revision` / `prev_snapshot` 修订快照） | 完整，不缺 |
| 自动（推荐） | `POST /api/profile/recommend/generate`（按画像推题）、`POST /api/recgov/items/:id/adopt`（单条推荐一键成任务，回填 `rec_item.adopted_task_id`） | 只能一题一题采纳，**没有「一次排出一份周期计划」** |
| 自动（整份计划） | —— | **缺口，本批补齐** |

| 编号 | 功能 | 落库 | 接口 | 页面入口 |
| --- | --- | --- | --- | --- |
| AUTO-01 | 按能力画像薄弱点自动生成周期计划**草稿**；周期 1~30 天、每日 1~10 题、薄弱点 1~10 个三个参数可配；范围支持指定会员 / 按部门 / 按梯队 / 全体正式会员 | `trn_plan`（`source='auto'` + `basis_json` 依据快照）→ `trn_task`（`status='draft'`，每天一条「第 N 天 · 知识点」）→ `trn_task_item`（题 + 知识点） | `POST /api/training/plans/generate`（`trn:create`） | `#/training`「训练计划」卡片右上角「按薄弱点自动生成草稿」，生成后弹窗列出薄弱点 / 平均掌握度 / 目标难度 / 候选题数 |
| AUTO-02 | 教练确认后计划才生效并下发，确认人、时间、备注全部留痕；**这是唯一产生分配记录的入口** | `trn_plan.status: draft → running`、`trn_task.status → assigned`、`trn_assignment`、`ntf_message`、`sys_audit`（`reviewed_by` / `reviewed_at` / `review_note`） | `POST /api/training/plans/:id/confirm`（`trn:assign`） | `#/training`「训练计划」的「来源」列 + 草稿行的「确认下发」 |

**选题规则（纯规则，可解释，不接外部模型）**：① 目标人群逐人取 `computeMastery(memberId)`（`profile.js` 已导出，画像没生成时现算，不让自动生成因为缺画像直接失败）；② 同知识点掌握度取平均，`<80` 记为薄弱、升序取前 `weakTop` 个；③ 难度分档 `<40→L2 / <60→L3 / 其余→L4`，阈值与主题 11 的 `recgov.js` `pickLevel` 完全一致，两处口径不会分叉；④ 候选题取该知识点下 `approved` 且难度 ±1 区间的题，**排除目标人群全部已完成**（`trn_assignment.status='done'`）的题；⑤ 按薄弱点轮转排成一条队列再按天切分——题不够就少排一天，**不重复出题凑数**。整份依据（薄弱点、掌握度、目标难度、候选池大小、排除题数、引擎版本号）写进 `basis_json`，`GET /api/training/plans` 原样回显，答辩时能逐条解释「为什么排这几天的这些题」。

**为什么坚持「草稿 + 确认」两段，不做一键直发**：这是主题 11 已定口径——`GET /api/recgov/defer` 把「全自动学习路径生成」列为二期，理由就是路径依赖教练判断。自动生成如果直接下发，等于系统替教练拍了板，出问题既追不回也说不清。所以草稿期会员侧完全看不到任务（冒烟 [59] 有专门断言），确认之后才写 `trn_assignment` 并发站内信；确认时教练可以只写一句备注（如「第 3 天赛前冲刺，手工加了 2 道线段树」），这句话会随通知发给队员并进审计。

**错误码（新增 5 个，紧接 recgov 的 40472 之后连续编号）**：40473 周期天数越界 / 40474 每日题量或薄弱点数量越界 / 40475 没有薄弱点或该薄弱点下没有可用已审核题目 / 40476 手动创建的计划不需要确认 / 40477 非草稿状态不能重复确认下发。

**顺带修掉的一处前端老问题**：`frontend/js/ui.js` 的 `listView` 以前完全忽略 `cfg.create.perm`，任何角色都能看到「+ 新建」按钮，点了才被后端 403。v1.11 起新建按钮与行操作 `rowActions` 用同一套 `can()` 判定，会员与观察员不再看到「+ 新建训练计划」；`uismoke.js` 每个身份各加一条断言把这件事钉住。

---

## 5. 接口约定

### 响应体

```json
{ "code": 0, "msg": "ok", "data": {} }
```

- `code = 0` 成功；非 0 为业务错误，`msg` 是可直接展示的中文提示。
- 分页：`?page=1&size=20` → `data = { list, total, page, size }`。
- 例外：`/api/notifications/my` 额外返回 `unread` 计数。
- 下载类接口（`/export`）直接回 CSV（带 BOM，Excel 不乱码），支持 `?token=` 传令牌。

### 鉴权

`Authorization: Bearer <token>`，或 `?token=<token>`（用于 `window.open` 下载）。token 为 `base64url(payload).hmac`（默认 7 天有效，`issueToken(payload, ttlHours = 24*7)` 可收紧）；口令用 `scrypt` 加盐散列，库里只存 `scrypt$<salt>$<hash>`。`authMiddleware` 解出 `req.user = { id, username, role, scope }`。

### 权限模型

`auth.requirePerm('code:action')` 声明式挂路由，`PERMS` 矩阵按角色给权限（超管 `*`）；前端 `api.can(perm)` 用同一份 `/api/auth/roles` 返回的权限集过滤菜单与按钮，**做到「菜单—按钮—接口」三层一致**。

主要权限点：`member:{read,create,update,status,delete,import,export}`、`apply:{read,review,score,publicity,admit}`、`change:{create,review,approve}`、`appeal:{read,handle}`、`org:{manage,appoint,handover}`、`qb:{read,create,update,review,knowledge,import,export,solution}`、`trn:{read,create,update,assign,do,import}`、`camp:{read,create,update,schedule,approve,signup,close}`、`team:{read,create,update}`、`ct:{read,create,update,register,approve,result,fee:read,fee:create,fee:review,fee:export}`、**`ct:{notice,propose,role,award,publicity,cert,template,checkin,issue,board,sim}`（主题讨论 5 新增，副会长与部长按分工持有）**、`pf:{recompute,recommend,survey}`、`asm:{read,manage,calculate,adjust,publish,apply,rp:create,rp:review,rp:export}`、`ntf:{read,send}`、`audit:{read,export}`、`rpt:{read,export}`、`user:{read,manage}`、**`mb:{read,write,assess,profile,team,notify,export,admin}`（主题讨论 10 新增，性格域默认只读，重测与画像给教练/队长）**。

### 关键业务错误码

| 码 | 含义 | 码 | 含义 |
| --- | --- | --- | --- |
| 40001 | 缺少必填字段 | 40061/40063/40064/40065 | 集训报名各类校验失败 |
| 40010 / 40011 | 账号已存在 / 学号重复 | 40066 | 排课日期不在营期区间内 |
| 40020 | 当前流程节点不匹配 | 40070~40073 | 组队人数/席位/冲突校验 |
| 40021 | 除名必须提交证据 | 40080~40085 | 赛事报名与成绩归档校验 |
| 40024 | 未经部长复核不能直接审批 | 40087/40089/40091/40093 | 报销流转状态非法 |
| 40025 | 该节点已审批完成 | 40302 | 不能修改他人数据 |
| 40040 | 考核权重之和必须为 1 | 40304 | 综测奖惩需老师审核 |
| 40041 / 40042 | 已归档不可改 / 无待公示结果 | 40305 | 报销终审角色不符 |
| 40051/40052 | 知识点父子约束 | 40056~40059 | 前置依赖成环 / 合并成环 / 版本快照损坏 / 用例缺期望输出 |
| 40055 | 题目未提审；知识点已停用不能再绑新题 | 40095 | 错题本·题单前置不满足（未绑定会员、无待复盘错题、题单为空、重复收藏） |
| 40092 | 不能替他人提交 | 40096 | 组卷条件不成立（抽不到题、该题已在卷中、没有可下发会员） |
| 40050/40053/40054 | 自己设为父级 / 题号重复 / 非法状态或无难度建议 | 40097 | 套题状态机跃迁非法（未选题不能发布、发布后不能改题、非封榜不能揭榜） |
| 40098 | 时间参数非法（结束须晚于开始、0 < 封榜 < 时长） | 40099 | 工单描述不足 5 字 / 未填处理意见 / 已闭环不可重复处理或撤回 | 40120~40169 | 集训域业务校验，共 50 个，见下表 |
| **40170~40204** | **赛事治理域业务校验，共 35 个，见下表** | 40310 / 40312 | 无权下载他人证书 / 非工作人员无码补签（403） | 40405 | 你没有收到这条公告（404） |

### 集训域业务错误码（40120~40169，主题讨论 4 新增）

| 码 | 含义 | 码 | 含义 |
| --- | --- | --- | --- |
| 40120 | 当前账号未绑定会员，无法签到 | 40121 | 你不在该营期的参训名单内 |
| 40122 | 签到日期不在营期内（起止日期随提示给出） | 40123 | 该时段已请假并通过审批，无需签到（如已归队请先销假） |
| 40124 | 本次签到需填写签到码 | 40125 | 签到码不正确 |
| 40126 | 签到码已过期，请走补卡申请 | 40127 | 该时段已签到，请勿重复提交 |
| 40128 | 至少保留一个签到时段 | 40129 | 请假起止日期颠倒 |
| 40130 | 请假日期需落在营期内 | 40131 | 请假事由至少 4 个字，便于事后追溯 |
| 40132 | 审批意见至少 4 个字 | 40133 | 驳回必须写明原因（至少 4 字） |
| 40134 | 只能销自己的假 | 40135 | 定向对象为空，没有可推送的参训人员 |
| 40136 | 同一条公告最多催办 3 次 | 40137 | 你没有收到该公告（不在定向范围内） |
| 40138 | 本营没有已录取人员，无法结算积分 | 40139 | 该会员不在本营参训名单内 |
| 40140 | 该会员不在本营名单内（需先报名并通过审核） | 40141 | 当前已发放量存在，物资总数不能小于已发放量 |
| 40142 | 物资状态取值不合法 | 40143 | 数量必须大于 0 |
| 40144 | 库存不足（回包给出剩余量与单位） | 40145 | 该会员没有待归还的领用记录 |
| 40146 | 归还状态只能是 good/damaged/lost | **40158** | **该会员没有可换发／可报损的在借记录**（本轮新增） |
| **40159** | **遗失/报废必须写明经过（不少于 4 字）**（本轮新增） | 40147 | 只能维护本人信息 |
| 40148 | 可维护字段为空（学员仅可填紧急联系人/饮食/健康备注） | 40149 | 紧急联系人电话格式不正确 |
| 40150 | 分配明细不能为空 | 40151 | 风险等级只能是 low/mid/high |
| 40152 | 处置结论至少写 4 个字，便于事后追溯 | 40153 | **营期尚未开始，此时下发签到码没有意义**（本轮新增） |
| 40154 | 请填写资料名称 | 40155 | 评分范围 1~5 |
| 40156 | 难度反馈只能是 easy/fit/hard | 40157 | 节奏反馈只能是 slow/fit/fast |
| 40160 | 该版本快照损坏，无法回滚 | 40161 | 只有已录取的营员才能提交每日小结 |
| 40162 | 本营没有第 N 天的课次 | 40163 | 今天练了什么，至少写一句 |
| 40164 | 当日训练时长应在 0~24 小时之间 | 40165 | 点评至少写两个字 |
| 40166 | 审核结论只能是 approve/waitlist/reject | 40167 | 候补与拒绝必须写明原因，便于学员申诉 |
| 40168 | 候补队列为空 | 40169 | 指定的候补记录不在本营队列中 |

### 赛事治理域业务错误码（40170~40207 + 40313，主题讨论 5 新增）

编号规则与集训域一致：**本段号码一次性预留，不与其他域复用**，前端只按 `code` 分支、按 `msg` 展示。空号（40178~40179）留给后续赛事治理补充；40177 与 40205~40207、40313 为 v1.4.1 复检批次新增（见 11.12 台账）。

| 码 | 含义 | 码 | 含义 |
| --- | --- | --- | --- |
| 40170 | 按队伍定向时必须提供 target_value（队伍 id 数组） | 40171 | 按角色定向时必须提供 target_value（角色码） |
| 40172 | 题目已封存，赛前不可修改（如需变更先解密） | 40173 | 已封存/已公开的题目不能再评审 |
| 40174 | 仅已定稿的题目可封存 | 40175 | 请先解密再公开题解 |
| 40176 | 批量排班 rows 不能为空 | 40177 | 没有可封存的题目（整卷已封存，重复锁卷）（v1.4.1） |
| 40180 | 定向范围内没有参赛人员，通知未发送 | 40181 | 该成员已在命题人库 |
| 40182 | 题号已存在 | 40183 | 还有题目未定稿，不能封存（单题/整卷共用，msg 点名剩余题号） |
| 40184 | 该题目未封存，不能解密（整卷解密时无封存题目同此码） | 40185 | 同一人同一角色同一天同一时段已排班 |
| 40186 | 获奖比例之和必须在 (0,1] 之间 | 40187 | 该赛事还没有成绩记录，先录入成绩再评奖 |
| 40188 | 已有进行中的公示，请先截止 | 40189 | 当前不在公示中 |
| 40190 | 还有异议未处理，不能定稿 | 40191 | 公示已结束，不再受理异议 |
| 40192 | 当前账号未绑定会员，无法提出异议 | 40193 | 该异议已处理 |
| 40194 | 异议结论只能是 accepted/rejected | 40195 | 没有获奖记录可签发（先评奖） |
| 40196 | 证书已撤销 | 40197 | 证书已撤销，无法下载 |
| 40198 | 工单处理状态只能是 checking/resolved/rejected | 40199 | 处置结论必须填写 resolution |
| 40200 | 当前账号未绑定会员（签到） | 40201 | 签到码无效或已过期，请让工作人员补签 |
| 40202 | 查重导入 rows 不能为空（与 40176 同义，保留兼容） | 40203 | 查重结论只能是 accepted/rejected |
| 40204 | 该赛事还没有成绩记录，无法滚榜 | **40205** | **你已有一条待处理的异议，请等待处理结果**（v1.4.1） |
| **40206** | **异议说明少于 5 个字**（v1.4.1） | **40207** | **处理异议必须写处理说明（≥4 字）**（v1.4.1） |
| **40313** | **签到码只能本人使用，代他人签到请找工作人员**（v1.4.1，HTTP 403） | | |

> 枚举非法值不占用业务码段：`dict.validate()` 统一抛 **40002**（如 `非法取值：checkin_status=half_present`、`非法取值：slot=am`），本域 `slot` 与 `checkin_status` 的校验即走此路径。

### 非 XCPC 报名域业务错误码（40208~40232，主题讨论 6 新增）

接上一段的赛事码段继续排，**不与集训域（40120~40169）、赛事治理域（40170~40207）复用**；40216~40217 为预留空号。本域所有「必须写原因」的分支统一用 **40215**，不再逐个开码，避免同类约束散落。

| 码 | 含义 | 码 | 含义 |
| --- | --- | --- | --- |
| 40208 | 字段模板 rows 为空 | 40209 | 字段 key / 显示名 / 单选候选值不合法（key 须字母开头，select 必须有 options） |
| 40210 | 报名表单校验未通过（msg 逐条点名缺哪个字段，`detail` 带数组） | 40211 | 已有报名填过该字段，禁止直接删除（可传 `force=1` 强删，会进审计） |
| 40212 | 非「已驳回」状态不允许重新提交 | 40213 | 该报名已撤回，无需重复操作 |
| 40214 | 当前状态无需转正（已是已通过 / 已驳回 / 已撤回） | 40215 | 取消资格、驳回报名、驳回外出、撤回已通过报名缺原因 |
| 40216 | *（预留）* | 40217 | *（预留）* |
| 40218 | 手机号格式不正确（报名表单与紧急联系人共用） | 40219 | 报名模式限制（该赛事仅个人 / 仅队伍报名） |
| 40220 | 组别未在此赛事的 `division_config` 内（msg 列出可选项） | 40221 | 队伍人数超过本赛事 `max_members` 上限 |
| 40222 | 导出模板未匹配到任何列 | 40223 | 该赛事没有可统计的成绩记录，无法计算团体总分 |
| 40224 | 返程日期早于出发日期 | 40225 | 行程审批状态非法流转（重复审批 / 未批准就销假） |
| 40226 | 外出参赛缺紧急联系人或电话 | 40227 | 参赛材料 rows 为空 |
| 40228 | 已核验通过的材料不能删除 | 40229 | 批量登记缴费的实收与应收不一致，需传 `reason` 说明 |
| 40230 | 催办节点 `remind_days` 配置非法（全为负数或空） | 40231 | 该赛事未设置报名截止时间，无法计算催办节点 |
| 40232 | 只能操作本人报名（撤回 / 重提越权，HTTP 400 + 业务码） | | |

> 越权类另有两个非本段码：明文导出未带 `ct:export` 返回 HTTP 403 + **403**；`ct:form` / `ct:trip` 等权限不足走统一的 **403**。

### 暑假集训治理域业务错误码（40233~40290，主题讨论 7 新增）

接主题 6 的 40232 继续排，**不与集训域（40120~40169）、赛事治理域（40170~40207）、非 XCPC 域（40208~40232）复用**。`msleague.js` + `campops.js` 实测共 **51 个码**，40241、40248、40257、40258、40260、40261、40280 为预留空号。同类约束合并到同一个码：「必须写原因 / 必须写说明」统一走 **40274**，「导出或列表没有可处理记录」统一走 **40289**，避免一个业务动作开一个码导致语义散落。

| 码 | 含义 | 码 | 含义 |
| --- | --- | --- | --- |
| 40233 | 同名同年的联赛系列已存在（`uq_msname`） | 40234 | 系列 / 场次下仍有成绩记录，删除需 `force=1`（msg 带场次与成绩数） |
| 40235 | 赛程时段与同营其它场次撞车，`detail` 回冲突明细，`accept_conflict=1` 放行 | 40236 | 场次状态机不允许跨级跳跃（必须 `unopened→running→finished→imported→archived`） |
| 40237 | 报名截止晚于开赛日期（含 `PATCH` 回改） | 40238 | 账号绑定 handle 格式非法（逐行报错，不整批失败） |
| 40239 | 导入内容为空或只有表头 | 40240 | 未匹配行超 `fail_limit`，整批回滚（提示先去「账号绑定」补 handle） |
| 40242 | 只能更新自己的补题记录（非 `ms:manage` 越权） | 40243 | 同场次同级复盘已存在，改走 `PATCH` 或传 `overwrite=1` |
| 40244 | 本场成绩已确认锁定，再录入需 `force=1`（防覆盖已公示榜单） | 40245 | 本场没有逐题明细，无法分析 / 无法生成补题清单 |
| 40246 | 日期字段不是真实日期（如 `2026-13-45`，msg 点名字段与收到的值） | 40247 | 该场次未归属营期，无法按名单生成报名 |
| 40249 | 该导入批次已回滚过，无需重复操作 | 40250 | 营期还没有可用名单（先完成公示并锁定） |
| 40251 | 成绩录入逐行失败（`detail` 带行号与原因） | 40252 | 「已核验」需由教练或部长操作 |
| 40253 | 个人复盘会员非法（显式传 0 / 空 / 不存在的 `member_id`） | 40254 | 该场次未设置报名截止时间，无法按截止日催办 |
| 40255 | 催办节点 `nodes` 非法（须为非负整数数组） | 40256 | 账号绑定 `rows` 为空 |
| 40259 | 已归档的系列不可编辑，需 `force=1` | 40262 | 报名被限制名单拦截（msg 带会员名与 `blacklist_source`） |
| 40263 | 重开已锁定轮次会让在途审批单失效，需 `force=1` 并写 `note` | 40264 | 公示未满 `public_days` 天，提前结束需 `force=1` 并写 `note` |
| 40265 | 营期没有审批通过的报名，无法发起名单公示 | 40266 | 已锁定名单不能直接删除，请提交变更审批单 |
| 40267 | 该会员已有同类型待审批变更单，请勿重复提交 | 40268 | 第二签需主席 / 副会长 / 教练权限（`camp:roster`） |
| 40269 | 该会员不在当前名单内，无需移出 | 40270 | 除名必须附谈话记录（`talk_note`） |
| 40271 | 候补补录需指定补入的人（`replaced_by`） | 40272 | 收费项目「同名称」在本营已存在，请直接修改 |
| 40273 | 费用标准金额必须是非负数字 | 40274 | 金额或减免缺少说明：差额未附 `note/reason`、减免未写原因、缴费整批失败 |
| 40275 | 未上传家长知情同意书（`consent_ref`）不能申请留校 | 40276 | 监护人手机号格式不正确（需 11 位有效号码） |
| 40277 | 同一起始日期的留校申请已存在（msg 带回原状态） | 40278 | 当前账号未绑定会员，无法提交留校申请 |
| 40279 | 同一外出时间已登记，请勿重复提交 | 40281 | 该限制已解除，无需重复操作 |
| 40282 | 「限制报名」级别需 `camp:ops`，请先以 `warn` 记录 | 40283 | 排班日期格式应为 YYYY-MM-DD |
| 40284 | 缺少必填字段：`staff_member_id`（或改传 `slot_id` 由排班带出导师） | 40285 | 入营测试录入失败（成绩须 0-100，逐行报错） |
| 40286 | 每组人数需在 2-6 之间 | 40287 | 本营已生成分组，重新生成会解散原组，需 `force=1` |
| 40288 | 该日日报已生成 / 已发布，重复操作需 `force=1`（msg 区分草稿与已发布） | 40289 | 没有符合条件的记录可导出（费用台账与留校导出共用） |
| 40290 | 日报日期格式应为 YYYY-MM-DD | | |

### 组队治理域业务错误码（40291~40360，主题讨论 8 新增）

接主题 7 的 40290 继续排，**不与前六个域复用**。`teamgov.js` 实测 **69 个码，40292~40360 连续，40291 为段起点预留空号**。同类约束合并同码：「人数上限」统一 **40313**（发起邀请与审核确认共用）、「人数不足 / 名单超限」按动作分 40314 / 40335、「原因必填」分为打回 40297、婉拒 40320、驳回 40322（三处文案与前端提示一一对应，便于按场景定位）。

| 码 | 含义 | 码 | 含义 |
| --- | --- | --- | --- |
| 40292 | 维度权重合计必须为 1（msg 带当前合计） | 40293 | 维度代码重复 |
| 40294 | 纯人工录入时维度分不能为负 | 40295 | 纯人工录入至少要给一个维度分 |
| 40296 | 评估已存档，不能再复核（存档即固化组队依据） | 40297 | 打回必须写明原因 |
| 40298 | 维度不在启用模型内 | 40299 | 该队员本学期还没有已复核的评估记录 |
| 40300 | 该队员的个人信息对你不可见（可见范围拦截） | 40301 | 只能维护本人的个人信息（管理员可代录） |
| 40302 | 意向分工取值非法 | 40303 | 可见范围取值非法 |
| 40304 | 手机号格式不正确 | 40305 | 该队员本学期还没有个人信息（`overwrite=0` 时） |
| 40306 | 队名与已有队伍重复 | 40307 | 当前账号没有关联会员，无法发起组队申请 |
| 40308 | 你已在队伍中，换队请走队伍调整审批单 | 40309 | 已有待处理的组队申请，请先撤回 |
| 40310 | 队长产生方式非法 | 40311 | 邀请既有队长时需给出队长 |
| 40312 | 队长候选人不存在 | 40313 | 人数超过 3 人上限（邀请与确认共用） |
| 40314 | 队员不足 3 人，需补邀请或传 `allowIncomplete=1` | 40315 | 分工取值非法 |
| 40316 | 邀请确认截止时间必须晚于当前时间 | 40317 | 该申请已不在邀请阶段 |
| 40318 | 你没有收到该申请的邀请 | 40319 | 只能本人确认入队 |
| 40320 | 拒绝邀请必须写明原因 | 40321 | 尚未达到确认条件，不能审核 |
| 40322 | 驳回必须填写原因 | 40323 | 至少 2 人已确认才能建队（msg 带当前人数） |
| 40324 | 已建队，只能通过队伍调整处理 | 40325 | 该申请已终结 |
| 40326 | 只有发起人可以撤回 | 40327 | 调整类型非法 |
| 40328 | 该队伍没有在队成员，无法发起调整 | 40329 | 要退队的队员不在本队 |
| 40330 | 请指定本队成员为新队长 | 40331 | 拆分需给出新队伍名称 |
| 40332 | 拆分需给出带走 1~2 名成员 | 40333 | 该调整类型需要给出调整后名单 `toMemberIds` |
| 40334 | 调整后名单有重复队员 | 40335 | 调整后最多 3 人 |
| 40336 | 队员不存在 | 40337 | 队员已属其它队伍 |
| 40338 | 调整后队伍不能为空，请直接解散 | 40339 | 该调整单已走完两级审核 |
| 40340 | 调整单当前状态不允许一审 | 40341 | 队长一审需要本队队长或管理员身份 |
| 40342 | 无二审（管理员）权限 | 40343 | 需先通过队长一审才能二签 |
| 40344 | 调整单已执行 | 40345 | 调整单未通过两级审核，不能执行 |
| 40346 | 队伍没有在队成员，无法归档 | 40347 | 没有更早的档案可供对比 |
| 40348 | 已归档的档案不能再变更 | 40349 | 本学期没有在册队伍，无法计算排名 |
| 40350 | 参赛对象类型非法 | 40351 | 请先计算队伍排名再制定资格方案 |
| 40352 | 取前 N 队至少为 1 | 40353 | 关联赛事不存在 |
| 40354 | 资格方案已锁定，不能再修改 | 40355 | 资格结果取值非法 |
| 40356 | 该队伍不在本资格名单内 | 40357 | 状态取值非法 |
| 40358 | 名单为空，先执行自动筛选 | 40359 | 可组队候选人不足 3 人（msg 带当前池大小） |
| 40360 | 一套方案必须是 3 人 | | |

> 越权类仍走统一的 HTTP 403 + **403**（如 `ms:manage` / `camp:update` / `camp:notice` 不足）；参数缺失走 **40001**，字典码非法走 `dict.validate` 的统一码。

### XCPC 赛事域业务错误码（40361~40392，主题讨论 9 新增）

接主题 8 的 40360 继续排，`xcpcgov.js` 实测 **32 个码，40361~40392 连续无空号**。编码顺序与主链路一致：赛季（40361~40364）→ 预选赛报名与审核（40365~40373）→ 成绩（40374~40375）→ 资格（40376~40380）→ 赛站（40381~40389）→ 准备与人员（40390~40392）。

| 码 | 含义 | 码 | 含义 |
| --- | --- | --- | --- |
| 40361 | 赛季不存在 | 40362 | 赛季编码已存在 |
| 40363 | 赛季状态不合法 | 40364 | 没有可更新字段 |
| 40365 | 预选赛状态不合法 | 40366 | 只有草稿状态可以开放报名 |
| 40367 | 当前不在报名阶段 | 40368 | 该队伍已报名 |
| 40369 | 本校名额已满，进入替补排队 | 40370 | 审核结论不合法 |
| 40371 | 未通过审核的队伍不能签到 | 40372 | 请选择违规类型 |
| 40373 | 成绩行缺少可匹配的队伍 | 40374 | 导入数据为空 |
| 40375 | 复核状态不合法 | 40376 | 请先创建赛季 |
| 40377 | 权重合计必须大于 0 | 40378 | 本赛季还没有已发布的预选赛成绩 |
| 40379 | 已确认的资格不能再改分值，请先撤回 | 40380 | 请填写异议内容 |
| 40381 | 赛站已关闭，只能通过变更流程调整 | 40382 | 只有已确认资格的队伍可以填报志愿 |
| 40383 | 该队伍已有有效赛站记录，请走变更流程 | 40384 | 赛站名额已满（msg 带容量） |
| 40385 | 同一天已有其他赛站安排，存在时间冲突 | 40386 | 没有开放中的赛站 |
| 40387 | 没有已确认资格的队伍 | 40388 | 尚未分配赛站，不能确认 |
| 40389 | 请填写变更原因 | 40390 | 风险等级不合法 |
| 40391 | 请选择变更类型 | 40392 | 该队伍存在违规记录，人员变更需线下复核 |

### 性格与协作偏好域业务错误码（40393~40432，主题讨论 10 新增）

接主题 9 的 40392 继续排，`mbtigov.js` 实测 **40 个码，40393~40432 连续无空号**。编码顺序与主链路一致：量表与题目（40393~40397）→ 会员与同意（40398~40401）→ 开始测评与作答（40402~40413）→ 结果与档案（40414~40417）→ 团队参考（40418~40422）→ 协作反馈（40423~40426）→ 通知（40427~40430）→ 权重规则（40431~40432）。

| 码 | 含义 | 码 | 含义 |
| --- | --- | --- | --- |
| 40393 | 量表编码已存在 | 40394 | 已发布量表不能退回草稿 |
| 40395 | 题库不足 8 题，不能发布 | 40396 | 该量表已有测评记录，不能删除，可归档 |
| 40397 | 维度必须是 EI/SN/TF/JP | 40398 | 缺少会员 |
| 40399 | 只能本人签署知情同意 | 40400 | 只能修改本人隐私设置 |
| 40401 | 只能为自己发起测评，或由教练批量组织 | 40402 | 没有可用量表，请先发布量表 |
| 40403 | 量表未发布，不能开始测评 | 40404 | 未签署知情同意，不能开始测评（可自愿跳过） |
| 40405 | 当前规则不允许跳过测评 | 40406 | 距上次测评不足冷却期（msg 带天数与窗口说明） |
| 40407 | 该量表还没有启用题目 | 40408 | 无权查看他人测评 / 无权导出他人报告 |
| 40409 | 只有草稿状态可以暂存 | 40410 | 没有可暂存的答案 |
| 40411 | 该测评已提交，不能重复提交 | 40412 | 还没有作答，不能提交 |
| 40413 | 还有 N 题未作答 | 40414 | 该测评已作废 |
| 40415 | 当前账号未绑定会员 | 40416 | 他人性格详情不可见，仅可查看类型结论 |
| 40417 | 该会员没有有效测评结果，无法重建档案 | 40418 | 队伍没有成员，无法生成画像 |
| 40419 | 队伍还没有成员完成测评 | 40420 | 两两互补 / 协作建议仅教练与队长可见 |
| 40421 | 完成测评的成员不足 2 人，无法做两两分析 | 40422 | 尚未生成队伍画像 |
| 40423 | 只能以本人身份提交协作反馈 | 40424 | 被评价人不在该队伍 |
| 40425 | 不能评价自己 | 40426 | 协作评分需在 1~5 之间 |
| 40427 | 通知范围非法 | 40428 | 按队伍通知需要指定队伍 |
| 40429 | 该通知已发送 | 40430 | 通知对象为空 |
| 40431 | 能力权重与性格权重之和必须为 1 | 40432 | 性格权重不得超过 0.4：性格只作参考，不能压过能力 |

---

## 6. 核心业务规则（可答辩口径）

1. **入会 8 节点状态机**：`submitted → first_review → written → interview → score → publicity → confirm → admitted`，权重「笔试 40% + 面试 60%」，公示期默认 3 天，每步写 `mem_apply_log` 并可回跳；查重接口 `/applies/dedup-check` 防一人多报。**⑦ confirm 通过时系统一并做三件事**：建会员档案（`member_status=probation`、写 `probation_end_at`）、按 `ICPC-<入会年>-<4位会员id>` 发电子会员证、**自动开通学号式登录账号 `2025<4位会员id>`（默认密码 123456，观察期角色为 observer）**，并回写 `mem_apply.member_id` 把申请单与会员绑上——招生季不需要再手工建号。
2. **观察期 45 天**：入会后 `member_status=probation`，到期由 `/asm/registers/batch` 与考核结果共同决定转正/劝退。
3. **电子会员证**：证号规则 `ICPC-<入会年>-<4位会员id>`，`POST /certs/:id/download` 记录下载次数（本人或管理员可下）；会籍变为退会/除名/停权/毕业时自动写入 `revoked_at` 注销，异动审批「恢复会籍」则重新启用，回收只留痕不物理删。按讨论区共识，实体证与电子签章被列入剔除/暂缓项。
4. **考核合成**：`final = 出勤×25% + 任务×35% + 月测×25% + 赛季×15% + 人工调整`，达标线 60；结果映射 `promote / keep / observe / advise_quit / expel_suggest`，其中除名建议自动生成异动单走审批，公示后进入异议期（`/asm/records/publish`）。
5. **能力画像与推题**：知识点掌握度 = 正确率 60% + 覆盖率 40%；推题按「薄弱知识点 → 未练过 → 难度分层」，每条给可解释 `reason`（含掌握度数值），兜底复盘题保证列表非空；MBTI 8 题（反向计分题 1/2/5/7）只用于组队协作建议，**明确不参与录取**。
6. **组队互补度** = 知识点覆盖 40 + 题量规模 30 + rating 均衡 20 + 经验 10，三席位各一，一人只能在一支正式队；推荐可采纳（`/teams/recommendations/:rid/adopt`）。
7. **集训**：建营自动派生训练计划（camp → plan），报名即做冲突检测（与其他营期/赛事时间重叠、名额、留校需家长知情同意书），结营生成报告 + 个人结论 + 综测奖惩线索（仍需老师审核）。
8. **报销流转**：登记 → 部长初审 → 会长/老师终审 → 打款登记（填财务凭证号），必须关联参赛记录，住宿/交通类需票据；`/fees/export` 出财务可收的 CSV。
9. **消息通知中心**：公示、审批结果、任务下发、集训变更都走 `notify.js` 站内触达，`/notifications/receipt` 可查送达回执。
10. **操作日志审计**：所有写操作留 `sys_audit`（含 before/after），`/audit/timeline?resource=&id=` 支持单对象回放，`/audit/export` 出 CSV。
11. **难度只建议不自动改**（主题 2 · 27/47）：`POST /calibrate/suggest` 按「样本量 ≥ 门槛 + 通过率落在哪一档」重算建议难度写入 `suggest_difficulty`，`calibrate_status` 走 `none → suggested → confirmed/kept`；只有 `POST /problems/:id/difficulty-review {accept:true}` 才真的改 `difficulty`，且改前自动补一条版本快照，规则口径在 `#/calibrate` 的「校准口径」弹窗里可直接给老师看。
12. **改题必留版本、回滚不毁数据**（25/47）：`PATCH /problems/:id` 触及题面/难度/答案等字段时自动插 `qb_problem_version`（记录 changed_fields 与整行快照），`POST /problems/:id/rollback/:version` 是「用旧快照再写一次」，因此回滚本身也会留下新版本，审计链完整。
13. **错题本自动收录 + 错因归类**（25/47）：`POST /wrong-book/collect` 从任务/比赛未通过记录补录（同题重复失手只加 `wrong_count`，不重复建行），`source=auto/manual` 区分来源；`is_mastered` 由「重做通过一次」置位并记 `mastered_at/retry_count`，`stats` 直接给按知识点、按错因、按难度三个分布和一句复盘建议，教练还能按未掌握题一键生成重练任务（`/wrong-book/retry-task` 走 `trn:do` 权限）。
14. **套题状态机 + 封榜可见性**（11/47）：`draft → published → running → frozen → finished → archived`（非法跃迁 40097）。`frozen` 之后 `/mock-papers/:id/leaderboard` 对非管理员只回自己那一行（`frozen:true` + 提示文案），`unfreeze` 才恢复全榜；`pick` 支持 auto（按知识点覆盖 + 难度配比 + 总分均分）/ random / wrongbook（从本人未掌握错题抽）三种自动策略，manual 会明确报 40096 让人工选题走条目接口。
15. **纠错工单闭环**（5/47）：`pending →(claim)→ processing →(handle)→ resolved/rejected`，处理必须填意见（40099）；`handle` 可同时带 `problemUpdate`（白名单 9 个字段）直接修订题目，修订同样触发版本快照，做到「谁反馈、谁处理、改了什么」一条链查到底。
16. **知识点合并是搬家不是删除**（13/47）：`POST /knowledge/merge` 把题目关联、子节点一起迁到目标节点，来源节点 `is_deleted=1` 且 `merged_into` 指向目标，统计口径自动并到目标；`split` 则反向把指定题目摘成新子节点。停用（`status=disabled`）只拦「新绑定」，历史关联保留。
17. **阶段完成率按「下发人次」算**（主题 3 · 38/49）：`GET /training/stages` 每行带 `stat`（任务数 / 下发人次 / 完成人次 / 完成率 / 滞后名单）。分母取「应做人次」而不是题目数，按梯队定向下发时不会把没收任务的人算成未完成；`POST /training/stages/:id/summary` 汇总后写审计并可 `{archive:1}` 直接归档。
18. **预警扫描幂等 + 可试算**（40/49）：`POST /training/alerts/scan` 支持 `{dryRun:1}` 只算不写；正式扫描对同一会员同一类型 24 小时内不重复开单（命中已有 open 预警只更新 snapshot），提醒对象由规则的 `to_member / to_coach` 决定，写 `ntf_message` 并记 `bizRef=alert:id`，所以「会员收到提醒」和「教练收到汇报」在消息中心都能回溯。
19. **改历史考勤必须走审批**（20/49）：`POST /training/checkin` 对非当日记录且无 `trn:assign` 权限者直接 403，必须改用 `POST /training/checkin/apply`；`POST /training/checkin/:id/approve` 通过才把 `status` 改成 `want_status`，驳回保留原状态，两种结果都会给本人发站内信并把审批人/时间/意见落在同一行，考勤链路自证。
20. **复盘教练点评后即锁**（21/49）：会员只能在 `draft/submitted` 态改自己的复盘，教练 `POST /training/reviews/:id/review` 写 `coach_note` 后状态转 `reviewed`，会员再 `PATCH` 会被 403 拦下；`POST /:id/to-wrongbook` 把 `problem_ids` 里未掌握的题批量写入错题本（走 topic 2 的去重逻辑，重复失手只加 `wrong_count`）。
21. **个人规划 upsert + 版本链**（39/49）：`(member_id, week_start)` 唯一，重复提交生成 `revision+1` 且把上一版整份存进 `prev_snapshot`；`POST /:id/submit` 送教练确认，教练 `review` 可打回（打回必须写意见）。看板 `GET /training/personal/board` 直接给提交率、平均达成率、达成率 <40% 名单和还没定目标的人。
22. **积分先归一再加权**（8/49 + 第 35 楼 20/30/30/20 口径）：`trn_point_rule` 四项权重之和必须等于 100（否则 40054），启用互斥（启用新的自动停用旧的）；`POST /training/points/calc` 把考勤/题单/周赛/测试四类原始分统一折算到 0~100 再乘权重，结果连同原始口径一起存 `trn_point.detail.raw`，换规则重算即可复现，历史结算不删。
23. **转正建议四维加权、必须人工确认**（36/49）：`GET /asm/probation/board` 按「任务完成 40% + 考勤达标 20% + 错题掌握 20% + 复盘 10% + 个人规划 10%」给综合指数与建议（≥80 建议转正 / ≥60 建议续观察 / 其余建议退会），并且列出超期未处理的观察会员；`POST /asm/probation/:memberId/decide` 三个动作分别落到 `mem_member` 状态、`asm_observation` 记录、`mem_change` 待审批单，绝不静默改会籍。

24. **集训考勤不另起炉灶**（主题 4 · 22/50）：打卡一律写 `trn_checkin`（带 `camp_id / slot`）。应到人次 = 在册营员 × 已排课天数 × 本营签到时段数，`GET /camps/:id/attendance` 按这个分母折算，被请假覆盖的时段单列为 `leave`、不计 `absent`（`camp_leave` 的日期区间与时段配置在 `leaveCover()` 里逐格判定），出勤率 =（正常 + 迟到）/ 应到人次，所以「有人请假」不会把他自己算成缺勤，也不会出现集训和日常两套数字。
25. **签到码限时、重复打卡被拦**（②）：`POST /camps/:id/attendance/code` 由带队老师下发（默认 20 分钟有效，随站内信推给本人），`POST /attendance/checkin` 校验码值与时段，同人同时段重复提交报 40127；补记只能走点名册（`GET/POST /attendance/roll`）并逐格写明原因，写操作全部进 `sys_audit`。
26. **请假先审批后生效，销假可提前归队**（③）：`POST /camps/leaves/:lid/approve` 只处理 `pending` 单，通过时该时段计 `leave` 不计 `absent`，并把 `join_status` 置 `leave`（病假 `injury`）；`POST /:lid/cancel` 销假后恢复 `confirmed`，该时段允许重新打卡。驳回与通过都必须写 `approve_note`。
27. **公告定向三档，催办只发给未读**（④）：`target` 支持 `all / tier / group / member`，`tier` 取 `camp_signup.tier` 名单；`GET /camps/notices/:nid/readers` 返回已读与未读两份名单和阅读率，`POST /notices/:nid/remind` 只对未读者补发站内信并累加 `remind_count`；学员侧 `POST /notices/:nid/ack` 写回执，`need_ack=1` 的公告在 `/camps/my/notices` 里单独标出来。
28. **课表改一次留一版，回滚不毁数据**（⑥）：`POST /camps/:id/versions` 存整份快照并递增 `camp_camp.current_version`；`POST /versions/:vid/rollback` 用旧快照覆盖当前课表再记一个新版本，历史版本不删。模板带 `used_count`，从模板建营会写 `template_from`（`POST /camps/from-template`）。
29. **录取可无理由，候补与拒绝必须给理由**（⑨）：`POST /camps/signups/:sid/decide` 对 waitlist / reject 强制校验 `reason`（40167），名额已满时 approve 直接 40064；候补位次按队列顺序写入并在转正时整体前移，学员在 `GET /camps/my/signup` 看到自己的状态、位次和原因原文。
30. **安全报备分级闭环**（⑧）：`risk_level` 分 low / mid / high，`POST /camps/safety/:sid/handle` 把状态推到 `handled / closed` 时处置结论至少 4 个字，处置人与处置时间自动落库；看板与报表同时给 `pending` 与 `highRisk` 两个数，保证「报了有人管」。
31. **集训隐私三档**（⑧/⑮/⑬）：`GET /camps/:id/members-extra` 对无 `camp:update` 权限者只返回本人一行（`selfOnly=true`），紧急联系电话、健康备注、饮食、班车一律置空，房间分布表不返回；`GET /camps/:id/dorm/export` 直接要 `camp:update`，会员调用 403，导出行为本身写审计；课程反馈 `anonymous=1` 时，无论课次汇总还是逐条明细都不回传 `member_id` 与姓名，只显示「匿名」。
32. **集训积分复用训练权重**（⑩）：`POST /camps/:id/points/calc` 直接按当期 `trn_point_rule` 结算并写 `trn_point.camp_id`，营期奖惩写 `asm_reward_punish.camp_id`，不建第二套积分规则，避免同一件事两套分；`GET /camps/:id/points` 支持重算前后对比与 `rank` 排名。
33. **训练计划自动生成只到草稿，下发必须教练确认**（③）：`POST /training/plans/generate`（`trn:create`）按能力画像 `computeMastery` 取平均掌握度 <80 的薄弱点（升序 top N），难度分档沿用推荐模块口径（<40→D2 / <60→D3 / 其余 D4），在该知识点难度 ±1 区间取 `approved` 题，**并排除目标人群已经全部 AC 过的题**；选题按薄弱点轮转排序避免整天同一知识点，**可用题不足就少排一天，不凑数**（响应 `days` 可能小于 `requestedDays`，审计里 `requested_days` 留痕）。计划写 `source='auto'` + `basis_json`（引擎名、阈值、薄弱点、排除数、结论），**不产生任何 `trn_assignment`**；只有 `POST /training/plans/:id/confirm`（`trn:assign`）才把 `draft → running`、按范围生成任务分配并发通知，确认人 / 时间 / 备注写入 `reviewed_by / reviewed_at / review_note`。手动计划调 confirm 报 40476，非草稿重复确认报 40477，无依据可生成报 40475；草稿任务的 `status='draft'`，不会被「定时下发」扫描器（只扫 `scheduled`）绕过教练确认。

33. **赛务总览一屏交账**（主题 5）：`GET /contests/:id/gov-summary` 一次返回公告数、赛题数与封存数、排班人次、成绩与获奖数、证书数、签到出勤率、未闭环工单、待处理异议、待裁定查重，前端 ① 页签直接展示并支持跳转到对应页签——答辩时先看这一屏，再逐项展开。
34. **封存是「全卷一致」的硬门槛，主入口是整卷封存**（②，v1.4.1 修订）：校赛赛前一次性锁卷，`POST /contests/:id/problems/seal-all` 先数同场未通过评审的题（40183，msg 点名题号），全卷定稿才允许一次封完，返回 `{sealed, codes, sealedAt}`；整卷已封再点一次给 40177。单题 `POST /contest-problems/:id/seal` 作为例外入口同样校验全卷，**「已定稿」白名单必须含 `sealed / published`**，否则第一题封完就自锁（复检缺陷 4）。解密后按引用公开题解（40175）、赛后回流题库仍是 `pending_review`。
35. **评奖按比例算、回写幂等**（④）：`compute` 用 `ceil(队伍数 × 比例)` 得名额，`max_award` 可截断；队伍数 < `min_teams` 只评 1 个一等奖。写综测奖惩以 `evidence=ct_result#<id>` 查重，重复评奖 `rewards=0`，不会把同一块奖牌加两次分。
36. **公示 → 异议 → 定稿顺序不可绕过，且异议受理有最小信息量**（⑤，v1.4.1 修订）：公示开启时把成绩与奖项规则整份存进 `snapshot`；公示期内同一赛事不能重复开启（40188）；异议说明少于 5 字（40206）、同一人已有待处理异议再提（40205）一律拒绝——防止「x」这种无效单占住定稿闸门；处理时不写说明（40207）不能通过，否则发给学员的站内信只剩「结论：异议成立。」；`lock` 前若仍有 `pending` 异议直接 40190，定稿后成绩再变必须重新公示。
37. **证书核验免登录、撤销即时生效**（⑥）：证书编号 `CTC<赛事id>-<序号>` 与 8 位校验码都可作为核验入参，`GET /certs/verify/:code` 不要求 token（扫码即查）；`revoke` 只改状态不删行，核验立刻返回「证书已撤销：<原因>」，下载同样被拦（40197）。
38. **签到码限时 + 本人核销 + 可更正**（⑨，v1.4.1 修订）：下发新码时旧码自动 `expired`，默认 30 分钟；学员凭 6 位码签到，同一人同场重复提交返回 `duplicated:true`（不报错），但**签到码只能本人用**——非本人且无 `ct:checkin` 直接 HTTP 403 + 40313（复检缺陷 7：初版拿到码就能替全班签到）；工作人员带 `status` 重新提交按**更正**处理（`corrected:true` + `CHECKIN_FIX` 审计），解决「现场先扫了 present、赛后改迟到」改不动的问题；没有码时只有 `ct:checkin` 权限者可人工补签（否则 40312）。
39. **滚榜从榜尾逐档解锁**（⑩）：`board_reveal` 记录已解锁档数，每次 `reveal` 从榜尾点亮一档，解锁完自动转 `final`；`public_rank` 控制是否对外展示；没有成绩记录时直接 40204，避免空榜演示。
40. **查重只做导入与裁定**（⑪）：外部工具（MOSS 等）跑完把 `team/member/problem/similarity` 批量导入，相似度 ≥ 阈值自动标 `high`；认定或排除都要写说明并记处理人与时间，系统不实现查重算法、不自动处罚。
41. **保密字段必须真的不下发**（②，v1.4.1）：判「能不能看题面」只认权限 `ct:propose`，**不看赛事是否已开赛**；不可见时 `statement_ref / solution_ref / data_ref / proposer_name` 置 null，而不是返回一个 `statementVisible:false` 标记把引用一起发出去。「前端不显示」不算保密，接口不下发才算。
42. **出勤率分母固定为报名人数**（⑨，v1.4.1）：`checkinStats(contestId)` 是唯一口径来源，签到页与赛务总览共用；非报名人员到场另记 `outside` 并进 `CHECKIN_OUTSIDER` 审计，不进分子，因此出勤率恒 ≤100%。两处各写一套统计是本批复检缺陷 8 的根因。
43. **唯一键必须覆盖业务上真正区分的那一维**（③，v1.4.1）：`uq_ctrole` 初版是 `(contest_id, member_id, role, duty_date)`，缺 `slot`，导致「同一裁判上午场 + 下午场连班」被库拒——而应用层判重已经带 slot，索引更严就会先报错且看不出原因（批量排班表现为整条被跳过）。修正为含 `IFNULL(duty_date,''), IFNULL(slot,'')`，NULL 不参与唯一性判断，必须用 IFNULL 归一。
44. **学员侧功能必须有页面入口**（①⑤⑨，v1.4.1）：凡是「我的」类接口（`/my/contest-notices`、`/my/contest-roles`、本人签到、本人异议、本人工单）都必须在第 13 页签可达；只注册后端接口、不做前端入口，等于功能没交付——这是复检时对讨论区学员侧诉求（收通知、看岗位、扫码签到、提异议）逐条比对的结论。

45. **外部比赛报名不新建第二套入口**（主题 6 · ①②③）：蓝桥杯、码蹄杯、天梯赛的报名全部走原来的 `POST /contests/:id/register`，差异靠 `ct_contest.reg_mode / division_config / min_members / max_members / allow_waitlist` + `ct_form_field` 表达，公共逻辑收在 `core/regflow.js`。同一业务对象两套实现必然出现「XCPC 改了规则、外部比赛忘了改」，这是把 FR-NXC-001~004 合并成一个配置化功能的原因。
46. **名额满不是报错，是排队**（③）：`resolveAdmit()` 先算 `approvedCount(contest_id)`，`used < team_quota` 才给 `approved`；满了且 `allow_waitlist=1` 写 `waitlist_pos = 队列最大值 + 1` 并留一条 `action=waitlist` 的痕，`allow_waitlist=0` 才回退成 40082 拒绝。已在队列里的记录再点一次「通过」不会把自己挪到队尾（`resolveAdmit` 对 `apply_status='waitlist'` 原位返回）。
47. **释放名额的三个动作都要触发递补**（②③）：撤回（`withdraw`）、取消已通过资格（`approve pass=false` 且原状态 approved）、驳回（reject）都在**事务外**调用 `regflow.promote()`。事务内调是错的——`promote` 自带 `db.tx`，SQLite 会抛 nested transaction；本批第一轮探针就是这里 500。改法是先提交本次状态变更，再单独跑递补，回包 `{promoted:[ids]}` 让调用方知道顺位给了谁。
48. **表单校验写在入口，脱敏写在出口**（①⑤）：`validateForm()` 按 `ct_form_field` 逐条查必填、正则、长度与 `phone/idcard` 格式，未通过统一 **40210**（msg 点名缺哪个字段，`detail` 带数组）；出口侧凡是把 `ct_registration` 对外返回的地方都必须 `form_data: undefined` + `formData: maskFormData(...)`，只在 `?plain=1` 且有 `ct:export` 时才输出原文。只在前端打码不算脱敏。
49. **团体总分按「队 × 组别」唯一、重算幂等**（④）：`uq_cttscore(contest_id, IFNULL(team_id,0), IFNULL(division,''))`；`/team-scores/compute` 取该赛事已有个人成绩按队分组累加后 upsert 并整体重排 `rank_in_school`，没有成绩记录时返回 40223 而不是写一串 0 分，避免把「还没录成绩」演示成「成绩是 0」。
50. **材料重复不报错，已核验不许删**（⑦）：`POST /contests/:id/docs` 按 `(contest_id, member_id, doc_type, name)` 判重，命中只进 `skipped`（批量补交很常见）；`verified=1` 的材料删除返回 **40228**，必须先取消核验，保证名单与材料两份口径不会单方面错位。
51. **催办是幂等扫描接口，参数校验先于窗口早退**（⑩）：系统内没有定时器，`/reminders/scan` 由页面按钮或外部 cron 调用；`scenes` 先逐个过 `ct_remind_scene` 字典（非法值 40002）**再**判「是否进入催办窗口」，否则非法参数会被早退分支一起放过、看起来像成功。去重靠 `uq_remindlog(scene,biz_id,member_id,node)`，同一人同一节点只发一条；手动补发用 `ignore_window=1`，节点标记为 `manual`。
52. **明文导出单独设权限并留审计**（⑤）：`?plain=1` 需要 `ct:export`（无权限 HTTP 403），导出动作写 `EXPORT` 审计（含模板、是否明文、行数）；三种模板默认都脱敏，身份证号形如 `420101********1234`。
53. **外出参赛的安全信息是提交前置条件**（⑥）：`POST /contests/:id/trips` 缺 `emergency_contact / emergency_phone` 直接 40226，手机号格式 40218，返程早于出发 40224；`need_trip_approve=1` 的赛事行程落在 `approve_status=pending`，未批准就销假返回 40225。校内审批与「官网报名由本人完成」是两件事，互不阻塞。
54. **履历与对账不做第二套统计口径**（⑧⑨）：`/members/:id/contests` 与 `/my/registrations` 直接联查 `ct_registration / ct_result / ct_doc`，不新建汇总表；`/fee-audit` 的应收 = 已通过报名的 `fee_amount` 求和，与 `/fees` 报销台账分列两个数（报名费 vs 实报实销），差额靠 `mark` 的 `reason` 说明，不允许两边各维护一份「已缴」。

---

## 7. 测试

- **冒烟测试** `npm run smoke`：**1040 项通过 / 0 项失败**（主题 2 交付时 215 项 → 训练治理 353 项 → 集训治理 503 项 → 校赛治理 564 项 → 复检批次 +106 项至 **670** → 非 XCPC 批次 +110 项至 **780** → 主题 7 批次扩至 **[49] msleague 联赛域 + [50] campops 治理域**两段，本机接手首跑 **867 通过 / 9 失败并在末尾崩溃**，修完 9 项后 1030 项，再补催办接口与 10 项断言至 **1040 项全绿**，完整分段与逐条结果见第 11 节测试记录）。用独立库 `data/smoke.db`（`spawnSync` 重新 seed），断言覆盖：登录与越权、入会 8 节点全流程、状态机回跳、脱敏、题库审核、题单下发与进度、打卡与成绩导入、集训报名冲突与结营、组队校验与推荐采纳、赛事报名审批与成绩归档、报销四段流转、画像重算与推题、考核算分公示应用、综测奖惩归档、报表 9 模板与 CSV、通知触达与回执、审计时间线、未知接口 404 中文提示；第 [46] 段 64 项逐项覆盖 11 项赛事治理的「正向流程 / 口径 / 幂等 / 参数校验 / 权限」五类断言；**第 [47] 段（v1.4.1 复检批次新增）把「从零建一场校赛 → 报名 → 命题 → 锁卷 → 排班 → 成绩 → 评奖 → 公示异议 → 证书 → 模板复用 → 工单 → 签到 → 滚榜 → 查重 → 通知 → 总览 → 审计回放 → 越权收口」整条业务链固化成回归**，其中 [47] 段代码含 103 处断言调用。**第 [48] 段（主题 6 批次）109 项断言（全量 670 → 780 的另一项增量来自 [3] 段把「报名必须指定队伍或个人」改写为两条更准的断言），按 ①~⑩ 逐个覆盖「字段模板非法 key/缺 options、表单校验与脱敏、名额满转候补与位次、三种释放动作的递补、重提次数与越权、导出三种模板与明文权限、组别统计与团体分重算幂等、行程安全前置与审批流转、材料去重与已核验禁删、缴费差额说明、催办窗口与去重、履历聚合」，并含两条反证断言：列表与详情响应里不得出现完整证件号/手机号、非本人不能撤回他人报名。**
- **主题 7 批次断言（第 [49] 段联赛域 / 第 [50] 段治理域）**：联赛侧覆盖「系列唯一性与归档、场次状态机与撞车、账号缺口与批量绑定、名单来源与报名一致性、成绩双模式与批次回滚、逐题明细与分析、补题生成/流转/逾期/同步错题本、三级复盘归属与越权、治理台 10 项与看板趋势、催办幂等扫描」；治理侧覆盖「公示天数与锁定轮次、变更双签与名单落地、缺勤窗口可复核与淘汰除名谈话、费用标准/登记/对账/催办/导出口径、留校材料与手机号校验、外出登记与销假逾期、黑名单分级与解除、排班重叠与指导记录带出导师、入营测试与分组预览/应用、每日一报生成与发布」。其中 9 项是修断言口径、8 项是修真实缺陷（详见 11.20 台账）。
- **端到端全链路复检脚本**（工作区 `%TEMP%\ctchain.js`，不入库）：隔离库 + 独立端口 5196，15 分节 **128 项断言全绿**，本批 9 类缺陷全部由它抓出；结果与判定标准见 11.10~11.12。
- **接口形状探针** `test/probe.js` / `probe2.js`：把 130+ 个 GET 的真实返回写进 `data/probe*.txt`，前端按文件写渲染，避免字段猜错。
- **接口清单** `node test/dump-routes.js`：不启服务，直接遍历 Express 路由树生成 `data/routes.txt`（当前 **776 条**；模块数 **30**；v1.10 +57 条 `/api/recgov/*`，v1.11 +2 条 `/api/training/plans/generate` 与 `/api/training/plans/:id/confirm`），README 的接口统计以此为准，改完接口重跑一次即可对账。
- **表关系取证检查** `node test/schema-relations.js`（v1.11 新增，可直接挂回归）：不靠命名猜关系。先从 `src/modules|core|seed|migrations` 每条 SQL 里解析 `FROM 表 别名` / `JOIN 表 别名` / `ON a.col = b.id`，得到「源表.源列 → 目标表」的**事实关系**；再与模式里的 `*_id` 列对账，分出「有证据 / 仅命名约定 / 多态列（`biz_id`、`target_id`）/ 一列多目标」；最后对每条有证据的关系真跑 `LEFT JOIN ... IS NULL` 实测悬空引用，**有悬空则退出码 1**。`--write` 产出 `data/relations.txt` 与 `data/relations-er.md`（Mermaid ER，只画有证据的关系）。当前基线：表 166（业务 165）｜`*_id` 列 328｜有证据 128｜仅命名约定 196｜多态 4｜一列多目标 1｜**悬空 0**。踩过的坑：第一版按 `<父表>_id` 命名猜目标表，报出 12 处「悬空引用」全是假案（`qb_wrong_book.problem_id` 实为 `qb_problem` 却被猜成 `ct_problem`、`trn_alert.rule_id` 实为 `trn_alert_rule` 却被猜成 `mb_rule`），改成取证制后归零——教训写在脚本头注释里，别再用命名当证据。
- **DDL 一致性自检**：`node test/mysql-ddl.js` 末尾打印 `CREATE TABLE / AUTO_INCREMENT / TEXT DEFAULT / UNIQUE / PRIMARY KEY / 表达式索引 / 括号不配对索引语句` 计数，`TEXT DEFAULT` 必须为 0（MySQL 不允许 TEXT 带默认值），`括号不配对索引语句` 必须为 0。当前基线（迁移 001~013 全量应用）：**165** 张业务表、TEXT DEFAULT 0、UNIQUE **80**、PRIMARY KEY **166**、索引 **166** 条（含 **5** 条 `IFNULL` 表达式索引）、括号不配对 0。**v1.11 起本脚本支持 `ICPC_DB=<路径>` 指定源库**：以前这里写死 `data/icpc.db`，演示库被 `npm start` 占用（Windows 上删不掉，`npm run reset` 报 EBUSY）时就会静默导出旧结构、少掉刚加的迁移列——本次实际踩到，改法与验证见 11.35。v1.4.1 修掉了生成器按第一个右括号截断的缺陷——`uq_ctrole` 含 `IFNULL(...)` 时会被切坏成非法 SQL（见 12.3 派生工具行）；本批又修掉一个**静默丢列**缺陷：建表语句里的行尾 `--` 注释会连同下一列开头被切成同一段，导致列名正则匹配失败、整列被丢弃（`ms_series` 17 列只吐出 5 列，且旧文件停在 95 张表），修法见 11.20 缺陷 D-9。
- **前端渲染验收** `node test/uismoke.js all`：零依赖 DOM 垫片（本文件内实现 `document / Element / fetch / sessionStorage`，不引第三方库）起真实 Express 服务，按 coach / vice_president / director / member / observer 五个身份逐个渲染 `#/summergov` 的 18 个页签，断言「页签数量与权限矩阵一致、每个页签无接口/字段错误、写按钮按接口 `requirePerm` 口径显隐、全程无未捕获异常」，实测 **5 身份 421 项全绿**（v1.12 起含 15 项源码守护，详见 11.38；各批历史数值见对应小节，按 12.4 第 7 条不回改）。
- **冒烟结果的完整记录（分段计数、缺陷台账、浏览器验收）已单独成节，见第 11 节。**

---

## 8. 前端（`../frontend`）

零构建（原生 ES Module + 手写组件），11 个视图文件共 34 个页面；本批新增 `views/summergov.js`（**1636 行**）提供 `#/summergov` 暑假集训治理台：顶部「营期 → 联赛系列 → 当前场次」三级选择器（默认落在有场次的暑假营、并优先选已出成绩的场次，三级选择全部记在 sessionStorage）+ **18 个页签**，与 4.10 节 ①~㉑ 一一对应（① 治理总览同时出 `GET /ms/summary` 10 项与 `GET /camps/:id/ops-summary` 15 项两套三档待办清单，可一键跳页签）；页签级权限显隐只有两处——⑩ 看板趋势需 `ms:read`、⑬ 费用台账需 `camp:read + camp:fee`；按钮级显隐一律对齐后端接口的 `requirePerm`，例如「报名截止催办」跟 `ms:manage`、「新增排班」跟 `camp:update`（不是 `camp:ops`）、「登记外出」跟 `camp:signup`（会员自助，与后端同口径），**不自己发明权限门槛**；删除类请求需要带 body（`force` / `reason`）时统一走 `api.req('DELETE', path, body)`，因为 `api.del()` 不发 body。菜单挂在「训练与集训」组 `#/campgov` 之后，按 `ms:read OR camp:read` 显隐。本批同时修掉一个前端可见的后端缺陷：`src/app.js` 的 `mountPrefix` 未先还原 Express 的 `\/` 转义就截断可选段，导致 `/api/meta/routes` 吐出的挂载前缀是脏值（实测锚定 `^/api/ms/` 命中 0 条、宽松 `/ms/` 命中 47 条），修完还须去掉尾部斜杠，否则拼出 `/api//ms/...`。上一批新增 `views/nxcgov.js`（**599 行**）提供 `#/nxcgov` 非 XCPC 报名治理台：顶部赛事选择器（默认落在蓝桥/码蹄/天梯/百度之星里报名最多的那一场，选择记在 sessionStorage）+ **10 个页签**，与 4.9 节的 ①~⑩ 一一对应（① 治理总览为聚合屏，可一键跳页签）；右侧「报名配置」按钮直接把 `reg_mode / division_config / team_quota / min·max_members / allow_waitlist / need_trip_approve / remind_days / official_url` 八个配置项做成一个表单（对应「新增比赛只改配置不改代码」的讨论区共识）；③ 页签是状态机主界面，按当前身份在「管理视角（通过 / 驳回 / 取消资格 / 特批转正）」与「会员视角（改完重提 / 撤回）」之间切换按钮组，报名表弹窗用字段模板的中文显示名回显并显示脱敏值，「流水」弹窗出 `ct_reg_history` 全量留痕；⑦ 页签所有写操作按钮按 `ct:trip` 显隐，⑥ 页签的明文导出按 `ct:export` 显隐并二次确认。菜单挂在「赛事」组（与「组队管理 / 竞赛与报名 / 报销台账 / 赛事治理台」并列），按 `ct:read` 显隐。上一轮新增 `views/contestgov.js`（约 780 行）提供 `#/contestgov` 赛事治理台：顶部赛事选择器（默认落在「校赛且已有成绩」的赛事，选择记在 sessionStorage）+ **13 个页签**（① 赛务总览、② 通知与回执、③ 命题与评审、④ 角色排班、⑤ 奖项评定、⑥ 公示与异议、⑦ 证书与核验、⑧ 赛事模板、⑨ 赛中工单、⑩ 现场签到、⑪ 滚榜、⑫ 查重、**⑬ 我的赛事**），①~⑫ 与 4.8 节 11 项功能一一对应（总览单列，便于一屏看完成度并跳转），**⑬ 是学员视角页签：只用会员自身权限可调的接口，一屏给出待回执通知数、我的值班岗位、我的签到状态，并在公示开放时出现「提出异议」**。菜单挂在「赛事」组，按 `ct:read` 显隐；写按钮按 `ct:notice / ct:propose / ct:role / ct:award / ct:publicity / ct:cert / ct:template / ct:issue / ct:checkin / ct:board / ct:sim` 分别控制，做到「菜单—按钮—接口」三层一致。本次新增 `views/campgov.js`（1288 行）提供两个页面：`#/campgov` 集训治理台（教练/会长视角，15 个页签与 4.7 节的 15 项功能一一对应，顶部营期选择器默认落在「已排课且有报名」的营期，选择记在 sessionStorage）与 `#/mycamp` 我的集训（学员视角：我的报名含候补位次与拒绝原因、公告回执确认、我的营内数据，每个营期可开详情弹窗完成打卡 / 写小结 / 请假 / 报备 / 课程反馈 / 补全应急信息 / 看本营资料）。入口除了菜单，还在 `#/camps` 的营期卡片上加了「集训治理台」按钮（写入当前营期后跳转）。上一轮新增 `views/trngov.js`（约 600 行）提供两个页面：`#/trngov` 训练治理台（教练/会长视角，8 个页签对应 ①②③④⑥⑦⑧⑨）与 `#/mygrowth` 我的训练成长（会员视角，5 个页签：预警 / 周规划 / 复盘 / 补卡 / 任务）。另外在既有页面就地补了入口：`#/training` 加阶段筛选 + 从模板生成 + 定时下发 + 存为模板 + 扫描待下发；`#/checkin` 加时长/题数/问题列与「申请补卡」「补卡审批台」；`#/teams` 行操作加「合练看板」（功能⑪，含队内分工改签）；`#/assessment` 顶部加「观察期成员转正看板」（功能⑫）。菜单在「训练与集训」组，按 `trn:read` 显隐。

**v1.4.1 前端复检改动（三处）**：

- **`ui.js` 的 `formModal` 补 `desc`**：签名原为 `{title, fields, submitText, onSubmit, wide}`，不含 `desc`，而全站 `content/events/people/trngov/library/campgov/intel/core` 各视图里 **30 多处 `desc:` 说明文字一直在静默丢弃**（弹窗里看不到任何提示）。选择在 `ui.js` 单点支持（字符串渲染成 `.note`，也接受 DOM 节点），一次修好所有历史调用点；`desc` 为空时不产生空节点。
- **赛事台三处「手填会员 ID」改为下拉**：新增 `memberOpts()`（缓存 `GET /members?status=active&size=300`，label 形如「王五（MEM0003）」）用在命题人登记、角色排班、人工补签三个表单；补签顺带补 `station`（岗位）字段，与后端回包一致。
- **排班「时段」由文本框改字典下拉**（`ct_role_slot`，回显 `slotLabel` 中文）；赛题页签加「整卷封存 / 整卷解密」两个按权限显隐的按钮，「题面」列按后端脱敏结果显示 `🔒 保密中` 或文档链接；签到页签统计卡加「非报名到场」。

零构建：`index.html` + `css/app.css` + `js/{api,ui,main}.js` + `js/views/{core,people,content,events,intel,library,trngov,campgov,contestgov,nxcgov,summergov}.js`，共 **34 个页面路由**。`summergov.js` 是本轮新增的暑假集训治理视图（18 页签）；`nxcgov.js` 是上一轮的非 XCPC 报名治理视图；`contestgov.js` 是更早的赛事治理视图；`library.js` 是主题 2 的题库治理视图集（错题本 `#/wrongbook`、收藏题单 `#/favorites`、难度校准 `#/calibrate`、模拟赛套题 `#/mockpapers`、纠错工单 `#/feedback`）；知识点治理（启用停用 / 别名 / 合并拆分 / 前置依赖 / 学习路径）与题目治理（版本回滚 / 测试用例 / 收藏 / 纠错 / 常用检索）分别挂在 `#/knowledge`、`#/problems` 的详情面板里，不额外占菜单位。

- `api.js`：统一拆 `{code,msg,data}`，401 自动清 token 回登录页；`can(perm)` / `isAllScope()` / `dictLabel()`。
- `ui.js`：`listView(cfg)` 是全站主力装配器（搜索 + 筛选 + 列定义 + 行操作 + 新建表单 + 详情 + 分页），60% 页面靠配置生成；图表为手写 SVG（雷达/折线/条形）。
- `main.js`：hash 路由 + 按权限渲染菜单 + 未读轮询 60s + 全局回车搜索。

**v1.12 实操反馈第三轮：修的是「点了没反应」这一类体感问题（纯前端，后端零改动）**

这轮没有新需求，是把三条现场反馈追到底：「生成画像怎么生成不了」「知识树也没展现出来」「好多按键点击没反应」。接口层先排除嫌疑（`/api/knowledge/tree` 返回 9 个一级 57 节点、`/api/profile/capability/recompute` 返回 29 人、`/api/profile/radar?memberId=1` 出 48 条轴），38 个路由在真实浏览器里全部渲染成功、零 `console.error`，所以问题一定在交互层。追出四个各自独立的根因：

- **整页刷新把反馈吞了（41 处）**：`campgov` 5、`content` 9、`core` 1、`events` 2、`intel` 8、`people` 7、`trngov` 9 处 `location.reload()`。`toast()` 挂在 `#toast-root` 上 2.4 秒后自己消失，而 reload 是立刻发生的——提示刚弹出来就被销毁，页签和滚动位置还跳回默认值。用户看到的就是「点一下什么反应都没有」。改法：`ui.js` 新增 `softRefresh()`（派发 `hashchange` 让路由重绘当前页，拿不到 `Event` 时退回 `window.onhashchange()`，保证 uismoke 的 DOM 垫片里也能空转），41 处全部换成它并在 7 个视图的命名导入里补上。
- **表单弹窗是空白的（23 处调用踩同一个坑）**：`formModal({ fields: async () => [...] })` 这种写法遍布全站，但 `formModal` 里是直接 `for (const f of fields)` 遍历——传函数进去遍历不出任何东西，于是弹窗打开后一个字段都没有，标题栏还在、内容是空的。训练复盘、编辑资源、发起异动、提交申诉、登记奖惩、推荐域的三处表单都中招。改法：`formModal` 开头先把函数 / Promise 取回成数组再遍历，一处改动把 23 个入口一起救活。
- **知识树被 CSS 拉平**：`renderTree` 每往下画一层就套一个新的 `.tree`，而 `.tree > ul { padding-left: 0 }` 对**每一层**都生效，二三级被拽回到跟一级同一条竖线上，看上去就是一张 57 行的平铺列表；那个 `▸` 又只是拼在名字前面的文字，点不动。改法：`renderTree(nodes, depth)` 带层深，子层套 `.tree.sub`（缩进 20px + 虚线引导线），`▾ / ▸` 变成真开关（点它切换子树 `.off`），叶子节点用 `·` 对齐。另外复盘表单里 `const kn = (await api.get('/knowledge/tree').catch(() => [])).flat ? [] : [];` 是一行恒为 `[]` 的死代码、且 `kn` 建完根本没用过，导致「关联知识点」这一项在 UI 上压根不存在——现在按知识树缩进多选（复盘 1 处 + 个人规划 2 处），提交前 `.map(Number)` 落进 `trn_review.knowledge_ids`。
- **画像页的切换入口被自己清掉了**：`profile()` 把「查看会员」下拉框和「生成画像…」loading 一起塞进 `box`，随后 `clear(box)` 清 loading 时把下拉框一并抹掉，所以 admin 和 coach 都从来没见过它；再加上条件写的是 `!memberId && api.isAllScope()`，像王老师这种「绑了会员又是全域」的账号连建下拉框那步都不会走。现在条件是 `api.isAllScope()`、loading 单独 `loading.remove()`，并且当 `solved / avgMastery / rating` 全为 0 时补一句人话提示（全 0 是真的没答题记录，不是生成失败——雷达图收成中心点在演示时极易被误读成坏了）。

验证（都跑在这台机器的真实浏览器上，不是纸面推断）：复盘弹窗字段 0 → 10、其中知识点多选渲染出 57 个勾选项；点「全量重算」后 `window` 上的标记仍在（证明没整页刷新）且 toast「重算 29 人」留在屏上；「生成推荐」弹窗字段 0 → 2；知识树 9 个 `.tree.sub`、子层 `padding-left: 20px`、`border-left: dashed`，点 `▾` 子树 `display: block → none → block`；新建一级知识点后页面不刷新而节点数 57 → 58、新知识点当场出现在树上（探针数据已删干净，树回到 57）。回归：`node test/smoke.js` **1332 项 / 0 失败**（后端没动，数字不变），`node test/uismoke.js all` **5 身份 421 项 / 0 失败**（98/83/83/82/75，coach 段新增 15 项源码守护：全仓 `location.reload` 残留 0、`softRefresh` 已调用 ≥40 处且调用者都已 import、`formModal` 支持函数 fields、知识树层级与折叠代码在位、画像页不再 `clear(box);`、全 0 提示在位）。这轮再次说明：**接口全绿不等于功能可用**，前端装配层的断裂只能靠真实浏览器点一遍发现。

---

## 9. 一期边界（严格对齐讨论区共识）

**已实现**：会员档案（只读聚合定位）、招新流程、异动与申诉、组织架构换届、电子会员证、消息通知中心、操作日志审计、知识点题库与审核、训练任务与打卡成绩、寒暑假集训、组队、竞赛报名与成绩归档、报销台账、能力画像与个性化推题、考核与综测、固定模板报表导出；主题讨论 2 的 P0/P1 十条——难度校准、版本管理回滚、错题本、收藏题单、知识点停用与合并拆分、前置依赖与学习路径、测试用例管理、组卷与模拟赛封榜、题目纠错工单、常用检索方案；主题讨论 3 的 12 项——训练阶段管理与小结、落后预警（规则/扫描/台账/汇总）、补卡申请与审批、训练复盘与教练点评、任务模板复用与定时下发、个人训练周规划与达成率、训练梯队与定向下发、训练资源库、训练积分权重排行、训练时长与内容统计、队伍合练看板与队内分工、观察期成员按训练表现转正；主题讨论 4 的 15 项——集训模拟赛打包与营内总榜、考勤按营归集（每日多时段 + 签到码 + 点名册 + 批量补记）、请假与销假审批、定向公告与已读回执、学员集训状态看板与风险名单、课表版本留痕与模板复用、每日训练小结、紧急联系人与安全报备处置、报名候补队列与拒绝原因、集训积分结算与奖惩联动、物资领用台账、资料课件按课次归档、讲师与课程反馈、集训报表导出、住宿登记与花名册；主题讨论 5 的 11 项——赛事定向通知与回执、命题→评审→封存→解密→回流题库、赛事角色排班、奖项比例规则与成绩回写、公示与异议期、获奖证书与在线核验、赛事模板复用、赛中异常工单、现场签到与签到码、滚榜数据、查重结果导入（详见 4.8 节，同样全部有表、有接口、有页面、有校验）；主题讨论 6 的 10 项——报名表字段模板化（配置化通用报名）、报名状态机与修改留痕、名额候补与自动递补、组别赛道与团体总分、官方格式名单导出、外出参赛与差旅安全登记、参赛材料归档、个人参赛履历聚合、缴费对账台账、报名节点催办（详见 4.9 节）；主题讨论 7 的 21 项——多校联赛系列与场次、赛程日历与冲突校验、报名截止与催办扫描、OJ 账号绑定与缺口清单、场次报名与名单一致性、成绩双模式录入、导入批次与整批回滚、逐题明细与本场分析、补题闭环（生成/流转/逾期/同步错题本/完成率与排行榜）、三级赛后复盘、名单公示与锁定、锁定后变更双签、营内淘汰与候补补录、集训费用台账、留校申请与材料管理、离营外出登记与归寝闭环、黑名单与报名限制、导师排班与指导记录、入营测试成绩、组队规则配置与真实预览、集训每日一报（详见 4.10 节，21 项均已按「有表、有接口、有页签、有校验、有断言」五方核对，逐条闭环 0 差集）；主题讨论 8 的 8 项——能力评估与模型、客观 + 人工双轨、队员信息维护、能力互补组队建议、组队申请全流程、队伍档案、调整两级审批、六维排名与参赛资格（详见 4.11 节）；主题讨论 9 的 8 项 + 1 个边界视图——网络预选赛组织、正赛资格评定与公示、赛站志愿与分配、参赛报名与后勤、赛况跟踪与复盘、竞赛成果档案、赛事信息库与日历、赛事治理（申诉 / 通知 / 人员变更 / 风险预警），边界视图只读引用队伍、训练、集训、校赛与非 XCPC 报名（详见 4.12 节）；主题讨论 10 的 8 项 + 1 个边界视图——在线测评与自动解读、个人性格档案与版本、团队性格匹配参考、测评权限与频次、隐私与可见性、报告导出、测评通知与统计、协作反馈闭环，边界视图只读引用会员、队伍、队员、训练与集训（详见 4.13 节）。

**暂缓（本期不做，已留接口位）**：外部 OJ 自动同步成绩（受目标站反爬与账号合规限制，一期用 `trn_score.source=csv/manual` 手工导入，字段已给二期留位）、AI 自动生成训练方案与题单（先用「模板复用 + 阶段目标」顶）、在线自研判题引擎（`qb_testcase` 已存好用例结构）、训练社交 PK 榜与点赞（讨论区判定偏社交，不属训练管理主线）、BI 可视化大屏、教务系统直连综测、短信/邮件网关、外部 OJ 题目爬取（39/47 楼呼声高，但受目标站反爬与账号合规限制，只保留 `qb_problem.judge_link` 外链与题号映射）、在线判题引擎（13/47，`qb_testcase` 已把用例结构存好，二期接沙箱只做执行不改表）、AI 自动出题（5/47）、知识点关系可视化大屏（11/47，先用学习路径表格顶）、人脸识别签到与 GPS 定位打卡（集训改为服务端下发限时签到码 + 点名册手工补记，见 4.7 节）、电子签章、自动除名、校友档案系统、集训费用与食宿结算、物资进销存（只做领用台账）、集训心理量表（只留文本备注）、按成绩自动排房（住宿仅登记不自动分配）、跨营期成绩合并报表；**赛事侧另暂缓**：座位自动分配（讨论区第 33 楼建议人工排）、滚榜大屏推流与实时动画、自研查重算法（只接 MOSS 等外部结果）、自研在线评测机、赛事直播、跨校联赛编排、按成绩自动生成省赛名额、证书实体打印；**非 XCPC 报名侧另暂缓**：外部赛事官网自动报名与爬虫（只登记 `official_url` 并跳转，官网有账号与验证码，代提交有合规风险）、在线支付与自动退费（只做缴费状态登记与对账）、车辆调度与自动订票（只做行程登记与审批）、参赛经验分享社区（沿用 4.8 节 `/contests/experience` 只读归档）、官网成绩自动同步（成绩仍走 `ct_result.source=import` 批量录入）、智能匹配队友（沿用 4.6 节互补度推荐）、AI 生成赛事报告；**暑假集训侧另暂缓**：跨平台自动抓榜与 OJ 实时状态轮询（33/50 楼提出但同一批楼内即被否，改为「CSV 导入 + 批次回滚」，`ms_series.website` 只登记外链、后端不发起任何外呼）、跨校同题对比排行（缺全站数据口径，只做同系列内趋势）、集训直播与 GIF 打卡（只保留签到码与每日一报）、自动组队算法（沿用 4.6 节互补度推荐，本批只做 24 楼要的「规则配置 + 预览 + 应用」）、在线支付与自动退费（28/7 楼，只登记台账与票据导出）、家长端小程序与短信推送（3/41 楼，留校与外出只到站内信 + 可导出存档）、AI 生成训练总结（13/25 楼，日报只汇总真实统计，不做生成式文本）。以上口径同时写在 `msleague.js` / `campops.js` 的文件头注释里，与 `008_summer.sql` 的楼号标注同源。

**剔除（讨论区判定不合理）**：实体会员证、竞赛目录 PDF 解析入库、协会内社交动态。

> 注：竞赛与集训在功能表中是老师单独设的域（主题 3/4/5/7/8/9），本系统按域拆分实现，未塞进「协会管理」里，符合分域原则。

---

## 10. 答辩演示脚本（约 12 分钟，共 42 步；第 32~37 步为赛事治理与复检批次新增，第 38~41 步为暑假集训治理批次新增。非 XCPC 报名的演示动作不单列步骤，按 4.9 节功能表 + `#/nxcgov` 十个页签现场走）
补充动作（v1.11，接在第 21 步「训练计划与任务」后面讲，不单列编号）：用 `coach` 在 `#/training` 点「按薄弱点自动生成草稿」→ 参数填 **周期 7 天 / 每日 10 题 / 薄弱点取 10 个**（演示库 approved 题仅 67 道，参数放大才能看到"排除已刷完"的效果；库里可用题不足时系统只排 2 天、11 题，**不会凑数**，这一点当面说明比凑满更有说服力）→ 依据弹窗逐条念「KMP与Z函数 5.7% → 目标难度 2」「AC自动机 6.7% → 2」→ 点「确认下发」→ 列表「来源」列变「自动生成·已确认」、状态 `running`、下发人数 19 → 换 `member` 登录 `#/mytasks` 看到刚生成的每日任务。若老师追问"自动生成会不会失控"，直接回答：**generate 全程不写 `trn_assignment`，草稿态任务 status='draft'，定时下发扫描器只扫 'scheduled'，绕过教练确认这条路在代码上不存在**（台账见 4.15 节）。

1. `#/dashboard` 工作台 → 说清在册 31 / 待办 17 / 考核均分 72.81 的真实数据来源。
2. `#/applies` 招新流程 → 走一遍初审→笔试→面试→评定→公示→录取，指出 40024「未经部长复核不能直接审批」的守门逻辑。
3. `#/members` 任一会员 → 一人一档聚合（训练/竞赛/考核/奖惩），换 `member` 账号演示脱敏。
4. `#/problems` → 提审 / 审核 / 相似题查重 / 覆盖度分析；点开任一题讲「题目治理」：版本历史与回滚、测试用例增删 + 完整性校验、加星标收藏、提交纠错工单，工具条上演示「存为常用检索方案 / 套用方案」。
5. `#/knowledge` → 点开一个二级知识点讲治理面板：启用停用（停用后新题绑不上、历史保留）、别名、合并到…（题目与子节点搬家）、拆分出专题、前置依赖与「学习路径」拓扑结果。
6. `#/calibrate` → 用真实做题数据说明「难度不该拍脑袋」：设置样本门槛 → 重新生成建议 → 采纳某一条（提示会自动留版本）→ 再看覆盖率与薄弱知识点。
7. `#/wrongbook` → 切到某个会员（如张三 39 条），讲自动收录 / 手动加练、错因分布、按知识点分布、复盘建议、一键从未掌握题生成重练任务、标注错因与重做通过销账。
8. `#/favorites` → 题单分组（经典题 / 待复盘 / 模板题 / 考前冲刺）、备注、把整个题单转成自己的训练任务。
9. `#/mockpapers` → 打开进行中套题讲状态条、自动抽题（知识点覆盖 + 难度配比 + 总分均分）、封榜前后榜单可见性差异、赛后复盘（每题通过率与 0 分人数）与导出成绩 CSV。
10. `#/feedback` → 看板 + 认领 + 处理（填意见、可顺带修订题面/答案），强调闭环率指标和「改题自动留版本」的联动。
11. `#/trngov`「① 训练阶段」→ 一学期的三段（基础/强化/冲刺）各自的目标与考核要求，点开「小结」看任务数、完成率、滞后名单与结论，然后点「归档」演示阶段收尾；再点「滞后名单」说明完成率是按下发人次算的。
12. `#/trngov`「② 落后预警」→ 先点「先试算不写库」给老师看命中多少人次，再「立即扫描并推送」，切到预警台账点「已督促」，然后到 `#/notifications` 证明会员侧确实收到站内信；下方逾期汇总表按任务和按人两个口径。
13. `#/trngov`「③ 补卡审批」→ 拿赵六/杨辛两条待审批样例讲「当天能自己打、改历史必须申请」，批准后回 `#/checkin` 看状态被改写、审批人和意见都留痕；下方就是训练时长与题数统计（讨论区 21 楼诉求）。
14. `#/trngov`「④ 训练复盘」+「⑥ 个人规划」→ 打开一篇阶段复盘讲失误原因/改进措施/关联知识点，点「点评」后回会员账号演示不能再改；规划看板给提交率、平均达成率和连续未达标名单，点开「留痕」看第 2 版覆盖第 1 版的快照。
15. `#/trngov`「⑦ 训练梯队」「⑧ 资源库」「⑨ 积分权重」→ 一键按 rating 分层（主力/二队/梯队/新秀），回 `#/training` 用「面向梯队」下发看只有该梯队收到；资源库讲可见范围三级（全部/正式会员/内部）与取用计数；积分页把权重方案改成 20/30/30/20 之外再试一个合计不等于 100 的，现场被 40054 拦下，然后点「立即结算」出排行并导出 CSV。
16. `#/mygrowth`（换 `member` 账号，密码 123456，显示名王五）→ 会员视角五页签：收到 2 条未处理预警、本周规划草稿提交、自己的复盘与「进错题本」联动、补卡申请入口、我的任务带阶段与权重。这一段专门回答「同学提的会员端在哪」。
17. `#/teams` 任一队伍 → 行操作「合练看板」：三人分工（队长/读题/主编码/调试对拍）、队内任务完成率与互补度，讲功能⑪。
18. `#/assessment` 顶部「观察期成员转正看板」→ 9 名观察会员按四维加权给综合指数与建议，点「转正式」直接改会籍并留观察结业记录，点「走退会审批」生成待审批异动单，强调建议不自动执行。
19. `#/profile` → 能力雷达 + 带理由的推题，强调 MBTI 不参与录取。
20. `#/assessment` → 批量算分 → 人工复核 → 公示 → 结果应用（转正/观察/除名建议转异动单）。
21. `#/audit` → 时间线回放：把上面阶段归档、预警扫描、补卡审批、复盘点评、梯队调整、积分结算、转正处置的操作流水串起来讲，证明「谁在什么时候改了什么」可追溯。
22. `#/reports` → 12 个模板（本次新增训练阶段汇总、队伍/梯队完成率、按期段训练统计三个）+ 导出 CSV，综测材料可直接提交，不对接教务。
23. `#/campgov`「① 参训看板」→ 先切到「2026 暑假集训」讲在册 16 人、平均出勤 89.6%、任务完成率 93.8%、小结提交率 62.5% 都是从打卡、下发、小结、模拟赛四张表实时聚合出来的；再点「风险名单」里的「查看该人考勤」跳到页签②，说明系统只标风险不自动处置。切到「2027 寒假集训」演示未开营营期看板同样能出结构（课表 46 节、报名 9/20）。
24. `#/campgov`「② 考勤签到」→ 演示本营时段与强度规则（暑假营三时段、寒假营两时段）、「下发本轮签到码」（站内信带限时口令）、「今日点名册」逐格登记与「批量补记（需写原因）」，再出示按日出勤趋势；强调集训打卡写的就是 `trn_checkin`，与日常训练同一份数据。
25. `#/campgov`「③ 请假审批」+「④ 通知公告」→ 请假台账演示通过（该时段计入请假不计缺勤）、驳回（必须写原因）、销假三步；「跨营期待审」列表用来清历史遗留。公告演示按梯队定向发布（只发给主力梯队）→ 打开「阅读名单」看已读/未读与阅读率 → 点「催办未读」，然后切到学员账号说明回执按钮只对 `need_ack=1` 的公告出现。
26. `#/campgov`「⑤ 课表与版本」→ 批量排课 → 「存为新版本」（写快照、版本号 +1）→ 「回滚到此版本」→ 打开「快照内容」证明历史没丢 → 用「从模板建营」新建一个营（演示数据里已备好 2 个模板）。这一段用来回答「改了怎么追溯、往年的怎么复用」。
27. `#/campgov`「⑥ 营内模拟赛」+「⑦ 每日小结」→ 把已有套题打包绑到营期（写 `round_no`）、看营内总榜与单场榜单、填赛后讲评；小结页按天出示提交率与缺交名单，点「点评」说明教练批注会写回学员端。
28. `#/campgov`「⑧ 报名与候补」→ 出示名额余量（已录取/剩余/待审/候补），演示「拒绝」必填原因、「转候补」自动排队首位次，再点「候补转正」证明队列位次会前移；学员侧 `#/mycamp` 能看到「候补第 2 位 + 未通过原因」。
29. `#/campgov`「⑨ 安全报备」「⑩ 物资台账」「⑪ 住宿花名册」→ 报备按风险分级并演示处置闭环（处置结论至少 4 字）；物资出示品类汇总、在借/完好/丢失、借出归还与逾期流水并导出 CSV；花名册演示批量分配床位、房间网格分布与「导出（含隐私列，仅教练可点）」。
30. `#/campgov`「⑫ 资料归档」「⑬ 课程反馈」「⑭ 积分评优」「⑮ 报表导出」→ 「按课表批量建档」再重复一次证明幂等；反馈页给均分、偏难/偏快占比、逐条建议（匿名条目不显示提交人）；积分页按四维重算出排行并登记奖惩；报表页点 `camp_report`（22 列）与 `camp_archive`（21 列）以及三个明细 CSV 说明结营材料能直接交。
31. `#/mycamp`（`member` / 123456，显示名王五）→ 学员视角三张卡（我的报名 / 公告回执 / 我的营内数据）+「集训详情」弹窗里的七个自助动作；顺便演示学员 `#/campgov`「⑪ 住宿花名册」只能看到自己一行，`emergency_phone` 等隐私列为空（接口返回 `selfOnly:true`）。
32. `#/contestgov`「① 赛务总览」→ 先看一屏 11 项完成度（公告 2、赛题 6/封存 2、排班 8、获奖 4、证书 12、出勤 100%、未闭环工单 1、待办异议 0），再点任意「去处理」跳到对应页签，说明这页是把分散在各表的口径一次算完，不是写死的数字。
33. `#/contestgov`「③ 命题与评审」→ 打开「赛题与保密流程」：6 道题里 2 道封存、1 道已解密，点「评审」给一道题打分（通过后状态转已定稿）；先点「**整卷封存**」演示「有 N 道题未通过评审（A、B…）」（40183，**msg 直接点名题号**），评审齐了一次封完 6 题；切回 `member` 账号说明题面列显示 `🔒 保密中`、接口连引用都不下发（这是 v1.4.1 复检修的「假脱敏」，答辩时值得主动讲）；再点「整卷解密」→「公开回流」，说明会往题库插 `pending_review` 而不是直接入库。
34. `#/contestgov`「④ 角色排班」→ 8 类岗位汇总（签到组 / 裁判长 / 主审 / 监考 / 裁判 / 命题人 / 技术支持 / 志愿者），会员从下拉里选（不再手输 ID）、时段走 `上午场/下午场/晚上/全天` 字典；先给同一裁判排「上午场」再排「下午场」证明**连班可以并存**（v1.4.1 修的唯一键缺陷），第三次重复提交同一时段才被 40185 拦下；「批量排班」故意混一条非法角色，展示回包 `errors[]` 能指出是第几条、为什么。随后「⑤ 奖项评定」点「按比例评奖」出 4 项奖并写综测奖惩，再点一次提示 `rewards=0` 说明幂等；「⑥ 公示与异议」演示异议理由写「x」被 40206 拒、处理不写说明被 40207 拒、有异议未处理时不能定稿（40190）。
35. `#/contestgov`「⑦ 证书与核验」→ 12 张证书，复制 `CTC003-001` 或 `SMOKE0001` 到下方核验框，点「核验」返回「证书有效 / 铜奖 / 中南民族大学第 12 届 ACM 校赛 / 张三」；再撤销一张后重新核验显示已撤销。这一段用来回答「证书怎么防伪」——免登录核验 + 撤销即时生效，不做电子签章。
36. `#/contestgov`「⑩ 现场签到」「⑪ 滚榜」「⑫ 查重」→ 签到页给应到 12 / 实到 12 / 出勤率 100% / **非报名到场**单列一卡（说明出勤率分母固定是报名人数，不会出现 >100% 的口径笑话）；人工补签改为下拉选人并带岗位；滚榜页已解锁 4/4 且状态「最终榜」；查重页 3 条（93% 认定 / 88% 待核查 / 62%），说明系统只导入外部工具结果、人工裁定，不自己跑查重算法。
37. `#/contestgov`「**⑬ 我的赛事**」（换 `member` / 123456，显示名王五）→ 这一页专门回答「学员在哪用这些功能」：待办卡显示收到通知 2 条、我的岗位 2 个、当前「已签到（出勤）」；点「确认已读」把通知回执打上；值班岗位里对待确认项点「确认到岗」；公示开放时同一页会出现「提出异议」按钮。全程不需要任何管理权限，用 `vp`（副会长）登录则只能看到签到组/工单等分内事项，看不到评奖与命题按钮。
38. `#/summergov`「① 治理总览」→ 一屏给两套清单：联赛域 10 项（`GET /ms/summary`）与名单后勤域 15 项（`GET /camps/:id/ops-summary`），每项三档配色（已办 / 在办 / 待办）并带口径说明；顶部「营期 → 联赛系列 → 当前场次」三级选择器说明多校赛是「一个系列挂 N 场」而不是每场各建一次，选择记在 sessionStorage，刷新不丢。
39. `#/summergov`「⑥ 成绩与导入」→「⑦ 逐题明细」→「⑧ 补题闭环」连成一条链演示本批核心：先贴一份**带题号列**的榜单 CSV 导入（回包给 `matched/unmatched/batch`，未匹配超阈值整批回滚 40240），看逐题矩阵与本场分析（哪题卡的人最多），再点「生成补题清单」由未通过题目自动投影出 `ms_makeup`，走 `pending→doing→solved→verified`，最后「同步错题本」；换一份没有题号列的场次点「本场分析」演示 40245 早退——**这一步是回答「系统价值在哪」的关键**（18 楼原话：这是最费人工的环节）。
40. `#/summergov`「⑪ 名单与变更」「⑫ 缺勤与淘汰」→ 演示名单不是录完就算：发起公示后立刻点「结束公示并锁定」被 40264 拦（公示需满 `public_days` 天，可 `force=1` 但要写 `note`），锁定后直接删人被 40266 引导去提交变更单，变更单第一签部长、第二签需 `camp:roster`（换 `director` 点第二签演示 40268）；缺勤页先出示窗口元数据（统计跨度、周日休息日不计入、时段总数）再演示达阈值预警、除名必填谈话记录（40270）与候补补录必须指定补入人（40271）。
41. `#/summergov`「⑬ 费用台账」「⑭ 留校与外出」「⑯ 导师排班」「⑱ 每日一报」+ 越权收口 → 费用页说明「已缴笔数」与「已缴人数」是两个口径（演示库里全缴清只有 1 人，按笔数才有十几条），欠费催办点第二次演示幂等；留校页演示缺家长知情同意书被 40275 拦、手机号非法 40276；外出页点「逾期扫描」出未归清单（含超时小时数，本批修过时间字段污染缺陷，见 11.20 D-7）；排班页演示同导师同日同时段重叠被拦、指导记录不填导师时由 `slot_id` 自动带出；日报页同日重复生成被 40288 拦。**随后换 `member` 登录看同一页：17 个页签（无 ⑬ 费用台账），写按钮只剩自助三项；再换 `observer`：只剩 10 个只读页签且顶部不再出现营期选择器**——用来回答「权限是怎么落在界面上的」。
42. 收尾说明数据合规：演示库与源码内所有姓名均为化名（张三/李四/王五…王老师），不含讨论区同学与老师的真实姓名；讨论区 7 的 21 项功能全部实现，其中 8 类真实缺陷已修并固化为冒烟 [49]/[50] 段（见 11.20）；暂缓项与理由写在 4.10 节和第 9 节；账号 7 个，密码见第 2 节。

---

## 11. 测试记录

> 本章按批次累积：**11.1~11.5 是主题讨论 4「寒假集训管理」批次的记录**（v1.3 / v1.3.1），**11.6~11.9 是本轮主题讨论 5「校赛管理」批次的记录**（v1.4）。两批互不覆盖，历史结论原样保留，便于回答「上一轮验过什么」。

### 11.1 测试环境

| 项 | 值 |
| --- | --- |
| 执行时间 | 2026-12-01（最后一轮全量回归 16:2x，含边界修复后的复跑） |
| 运行环境 | Windows NT / Node.js v22.23.2（内置 `node:sqlite`，无原生编译依赖） |
| 测试数据 | 由 `src/seed/seed.js` 自动灌入（含集训第 20 段全部演示数据），时间基准 2026-11-30 |
| 数据库隔离 | 冒烟用独立库 `data/smoke.db`（每次 `spawnSync` 重灌）；浏览器写链路实操用另一套独立库（临时目录 `accept.db` + 端口 5198）；两者都不接触演示库 `data/icpc.db`，答辩用的演示数据不会被测试写脏 |
| 被测服务 | 冒烟自带临时服务（端口 5199）；前端渲染验收走 5178 常驻演示服务；前端写链路实操走 5198 隔离服务 |
| 执行命令 | `node test/smoke.js`（等价 `npm run smoke`）、`node test/dump-routes.js`、`node test/mysql-ddl.js` |

### 11.2 自动化冒烟：45 段 503 项，全绿

结论：**通过 503 项，失败 0 项**。构成如下——主题 1 底座与各域回归 [1]~[9] 共 78 项，主题 2/3 交付的功能段 [10]~[28] 共 269 项，化名合规 [29] 共 9 项，本次集训治理 [30]~[45] 共 **147 项**（其中边界修复回归 [45] 单独 24 项）。既有 347 项在本轮改动后全部保持通过，未出现回归破坏。

| 段 | 覆盖内容 | 通过项 |
| --- | --- | --- |
| [1] | 健康检查与登录 | 4 |
| [2] | 仪表盘与权限矩阵 | 2 |
| [3] | 会员域：脱敏 / CRUD / 变更留痕 | 10 |
| [4] | 招新全流程：报名→初审→成绩→公示→确认→录取建档 | 11 |
| [5] | 异动与申诉：除名需证据、审批回收权限、申诉闭环 | 8 |
| [6] | 题库域：知识点树 / 查重 / 审核流 / 覆盖度 | 9 |
| [7] | 训练域：任务下发 / 我的任务 / 提交 / 批量打卡 / 成绩导入 / 排行 | 12 |
| [8] | 集训域：建营派生计划 / 报名冲突 / 同意书硬约束 / 排课 / 结营 | 14 |
| [9] | 组队域：席位上限 / 状态校验 / 互补推荐 / 采纳 | 8 |
| [10] | 赛事域：名额 / 报名审批 / 成绩归档联动奖惩 / 报销流转 | 18 |
| [11] | 画像与推荐 | 12 |
| [12] | 考核：算分 / 人工复核 / 公示 / 结果应用 / 综测导出 | 12 |
| [13] | 报表：固定模板全跑通 + 导出 | 17 |
| [14] | 通知与审计 | 7 |
| [15] | 字典 / 路由元信息 | 2 |
| [16] | 题库域增强：错题本 / 收藏 / 知识点治理 / 版本 / 用例 / 校准 / 检索方案 / 模拟赛 / 纠错工单 | 73 |
| [17]~[28] | 主题讨论 3「训练管理子系统」功能①~⑫（阶段 / 预警 / 补卡 / 复盘 / 模板定时 / 周规划 / 梯队 / 统计 / 资源库 / 积分 / 合练 / 转正） | 12+13+11+11+10+12+10+6+9+15+9+10 = 128 |
| [29] | 演示数据化名合规（不得出现真实姓名） | 9 |
| **[30]** | **功能② 考勤按营归集 + 签到码 + 点名册** | **11** |
| **[31]** | **功能③ 集训请假与销假审批** | **8** |
| **[32]** | **功能④ 定向公告与已读回执** | **9** |
| **[33]** | **功能⑤ 学员集训状态看板** | **5** |
| **[34]** | **功能① 集训模拟赛打包 + 营内总榜** | **5** |
| **[35]** | **功能⑦ 每日训练小结** | **7** |
| **[36]** | **功能⑥ 计划版本留痕与模板复用** | **9** |
| **[37]** | **功能⑨ 报名候补队列与拒绝原因** | **9** |
| **[38]** | **功能⑩ 集训积分结算与奖惩联动** | **8** |
| **[39]** | **功能⑪ 物资领用台账** | **8** |
| **[40]** | **功能⑮ 住宿登记与花名册 + 功能⑧ 紧急联系人** | **12** |
| **[41]** | **功能⑧ 安全报备与处置闭环** | **6** |
| **[42]** | **功能⑫ 资料课件归档 + 功能⑬ 讲师与课程反馈** | **13** |
| **[43]** | **功能⑭ 集训报表导出** | **7** |
| **[44]** | **集训域新表数据与迁移一致性**（本轮补两条字典断言） | **6** |
| **[45]** | **边界回归：未开营口径（10）+ 物资归还/换发/报损（12）+ 缺交天数口径（2）** | **24** |
| | **合计** | **503** |

每段断言的构成一致：**正向流程**（能建成、能改状态）、**口径正确**（数值/占比/位次/计数与预期算法吻合）、**幂等与防重**（重复打卡、重复批量归档、重复催办）、**参数校验**（非法枚举、越界评分、空明细）、**权限拦截**（会员不能审批、不能导出隐私、不能代改他人）、**联动证据**（审批后状态与站内信、版本回滚后课表与快照、结算与接口口径一致）。

代表性断言举例：

- `重复下发不会造成重复打卡`、`同人同时段不能重复签到`（40127）——对应「防代签/防刷打卡」。
- `未开营营期看板不给出勤率`、`未开营不下发签到码（40153）`、`已结营营期仍正常判定出勤（未过度修正）`——对应本轮边界 2 修复，第三条是防止把「未开营不判缺勤」改过头、连带把真实缺勤也抹掉。
- `分批归还后仍有未结记录`、`换发成功且保持数量守恒`、`无在借记录不能换发（40158）`、`报损必须写明经过（40159）`、`报损结记后在借清零、总数减少`、`台账可用量始终非负`——对应本轮边界 3 修复。
- `驳回请假必须写原因（40133）`、`通过后对应时段计入请假`、`销假恢复参训状态`——对应「请假先审批后生效」。
- `不在定向范围内不能确认已读（40137）`、`回执后阅读数增加`、`催办最多三次（40136）`——对应「公告定向与防骚扰」。
- `候补转正后位次前移`、`拒绝必填原因（40167）`、`学员可查自己的候补位次与被拒原因`——对应「候补队列透明」。
- `回滚后课表条数与快照一致`、`重复批量归档不产生重复资料`、`模板建营会累加 used_count`——对应「版本留痕与模板复用」。
- `无营期管理权限者只能看到本人一行补充信息（selfOnly=true）`、`会员无权导出含隐私的花名册（403）`、`匿名反馈的逐条明细抹掉提交人身份`——对应「隐私三档口径」。
- `camp_report / camp_archive 出现在报表模板里`、`两个新模板取数与导出正常`、`考勤/流水/花名册三个 CSV 返回 200`——对应「结营材料可直接交付」。
- `8 张集训新表有数据`、`课表版本快照含 40+ 条课次`、`营员补充信息含紧急联系人`、`字典组数达到 53 组以上`、`camp_material_action 含 lost、item_condition 组存在`——对应「迁移、字典与演示数据落地」。

### 11.3 缺陷与修复台账（本次集训模块）

| # | 发现方式 | 现象 | 根因 | 修复 | 回归结果 |
| --- | --- | --- | --- | --- | --- |
| 1 | 冒烟 [32] 失败 | 公告发布后无法回执，`/camps/notices/:nid/ack` 报「公告不存在」 | `/camps/my/notices` 把站内信 id 当成公告 id 返回，前端与测试都拿错 id | SQL 同时返回 `notice_id` 与 `message_id`，对外 `id` 固定为公告 id，并补 `biz_ref` 过滤 | 通过（该段 9 项全绿），属真实缺陷，前端同样依赖 |
| 2 | 冒烟 [32] 后续崩溃 | 发布返回 `data:null`，读 `.id` 抛异常 | 定向对象为空：测试选营选到了自己新建的空营（无报名） | 选营条件统一加 `signupCount > 0`（summer/winter 同规则） | 通过，属测试自身选数问题，非功能缺陷 |
| 3 | 冒烟 [35][43] 失败 | `/camps/:id/schedule`、`/reports/templates` 返回 `undefined` | 两个接口返回**裸数组**，测试按 `data.list` 解构 | 测试侧统一做 `Array.isArray(x) ? x : (x.list || [])` 兼容 | 通过；接口契约已记入前端对接清单 |
| 4 | 冒烟 [44] 崩溃 | `cgDicts is not defined` | 早期批量重命名变量导致段内两个变量悬空 | 段内显式补回 `cgDicts` 与 `cgNewTables`（8 张表名） | 通过（该段现 6 项全绿） |
| 5 | 代码走查 | 路由 `/camps/:id/signups2` 命名不严肃 | 与既有 `/signups` 冲突时图快加了后缀 | 改名 `/camps/:id/signup-board`，同步改测试与前端并重启服务 | 通过，实测返回名额余量与候补数 |
| 6 | 走查 + 冒烟补测 | **`/camps/:id/members-extra` 把全部营员的紧急联系电话、健康与饮食备注、房间分布返回给任何有 `camp:read` 的账号（包括学员）** | 只做了权限点校验，没做字段与行级脱敏 | 无 `camp:update` 权限时只返回本人一行，隐私列置空、`byRoom` 不返回，响应加 `selfOnly` | 通过（[40] 段由 9 项增至 12 项） |
| 7 | 走查 + 冒烟补测 | **课程反馈汇总的明细列表把匿名反馈的 `member_id` 与姓名原样吐出，前端不显示但接口泄密** | 只在 `comments` 里做了匿名，明细列表漏了 | 匿名行抹掉 `member_id`、姓名改为「匿名」，非匿名行保留以便教练回访 | 通过（[42] 段由 11 项增至 13 项） |
| 8 | 交付前全仓扫描 | **化名回归检查自身把讨论区真实姓名写成明文数组放在 `test/smoke.js` 里**——为了证明「没用真名」反而把真名带进了交付物 | 早期图省事，清单直接硬编码在断言里 | 改为 **sha256 前 16 位哈希比对**：源码只留哈希集合，运行时对会员姓名、排行榜、报名链、集训四类名单以及后端模块、前端视图、两份 README 中出现的所有 2~4 字中文串逐一取哈希求交集，命中即失败 | 通过（[29] 段 8 → 9 项）；复扫全仓文件与运行库，真名明文 **0 命中** |
| 9 | 用户指出验收边界（边界 2） | **未开营的寒假营在看板上显示「出勤率 0%」「缺勤待跟进」，并被计入低出勤名单** | `attendanceRate = ck.length ? ... : 0` 把「还没有应到时段」和「0% 出勤」混为一谈，`tagOf` 再按 <60% 一律标红 | 新增 `campPhase(c)`（`planning/open` 或今日早于 `start_date` ⇒ 未开营；`finished/cancelled` 或已过 `end_date` ⇒ 已结营）；三处看板/考勤接口在未开营时把 `attendanceRate / rate / attendRate / dailySubmitRate` 一律返回 **null**，`avgAttendance` 只对非 null 行求均值，`summary.lowAttend` 排除 null 并新增 `summary.pending`，未开营行的 `missing` 置 null，风险原因首条改为「营期尚未开始，不做缺勤判定」 | 通过（[45] 新增 8 项，含「已结营营期仍正常判定出勤」防过度修正）；演示库 2027 寒假营看板由「缺勤待跟进」变为「待开营」 |
| 10 | 前端样式走查 | **看板的红/橙/绿标签从来不上色** | `tagOf` 返回 `red/orange/green/blue`，而 `app.css` 里只有 `.tag.ok/.warn/.danger/.info/.muted`，类名对不上，等于样式空转 | `tagOf` 改为返回真实 CSS 类名；前端新增 `tone(v)`，对 `null` 返回空串（原先 null 会落进 danger 变红） | 通过，页签① 标签配色实际生效 |
| 11 | 用户指出验收边界（边界 3） | **物资台账的动作列整体失真**：每一次正常归还都在流水里显示成「换发」 | `/camps/materials/:mid/return` 里执行了 `db.update(..., { action: 'exchange' })`，把原领用记录直接改掉；且「换发」「遗失/报废」两个动作**根本没有接口**，字典 `camp_material_action` 只有 borrow/return/exchange，前端出现的 `lost` 是无处取标签的野值 | 归还不再改原记录的 `action`；支持**分批归还**（数量小于原领用时只减数量、保持未结，另记一条 return 流水，否则「还剩 N 件在借」失去凭据）；新增 `POST /camps/materials/:mid/exchange`（旧件结记 + 新件再借，在借量守恒）与 `POST /camps/materials/:mid/lost`（说明必填 ≥4 字 → 40159，无在借记录 → 40158，成功后回退 `qty_issued`、扣减 `qty_total`、状态联动） | 通过（[39] 8 项 + [45] 物资 12 项）；重灌后演示库四类动作齐全：borrow 35 / return 19 / exchange 5 / lost 4，共 **63 条流水** |
| 12 | 同上 | **`item_condition` 字典组完全不存在**，归还状态 good/damaged/lost 全靠前端硬编码常量，导出的 CSV 里是英文野值 | 一期建字典时只给了动作，没给物品状态 | `core/dict.js` 新增 `item_condition` 组（good/damaged/lost），`camp_material_action` 补 `lost`；流水与导出统一走 `conditionLabel`，在借口径合并为 `action IN ('borrow','exchange')`，逾期口径同样含换发 | 通过（[44] 由 4 项增至 6 项，新增两条字典断言）；枚举组 **52 → 53 组** |
| 13 | 浏览器实操（边界 1） | **教练给未开营营期能下发签到码，但学员输入后被「签到日期不在营期内」拦住**——下发与核销两套口径互相矛盾 | `/attendance/code` 只校验了营期存在，没有复用核销侧的日期区间判断 | 下发前置 `campPhase` 守卫：未开营或日期越界一律 **40153**，提示直接给出开营日期 | 通过（[45] 新增断言）；实操中把隔离库营期改为进行中后可正常下发并被学员核销 |
| 14 | 浏览器实操（边界 1） | `#/mycamp` 学员行「小结」列渲染出 **`[object HTMLSpanElement]`** | 在模板字符串里直接插了 `badge(...)` 返回的 **DOM 节点**，模板字符串会把它 `toString()` | 改为 `h('span', {}, text + ' 份 ', badge(...))` 由 DOM 工厂承接节点；全前端 grep 反模式（模板串里插 `badge(` / `h(` / `statusBadge(`）复扫为 0 命中 | 通过，列显示「10 份 缺 3 天」 |
| 15 | 浏览器实操（边界 1） | 物资发放成功提示显示 **「在借 undefined」** | 前端 toast 取 `d.qty_issued`，但 `issue` 回包里没有该字段 | 回包补 `qty_issued / qty_left`；同时把「已发放」与「在借未还」拆成两列——耗材（草稿纸、印刷讲义）一次性发放不回收，旧口径把已发放全算成在借 | 通过 |
| 16 | 浏览器实操（边界 1） | **开营第 4 天就提示学员「缺 23 天小结」** | 缺交天数用整期排课天数（23 天）减去已交份数，把未来课表当成已交作业 | 改为按「已过去的天数」封顶：`Math.min(dayCount, elapsed(start_date)) - dailies`，未开营仍为 null | 通过（[45] 新增 2 项） |

另修前端三处（上一批）：`card()` 第三参传 `null` 时崩溃导致页签⑥整块空白；学员详情请求了不存在的 `GET /camps/:id`，改为在营期列表里查；看板「名次」列缺字段，前端按积分排序生成。

### 11.4 前端实操验收记录（浏览器）

#### 11.4.1 渲染、导航与越权可见性（5178 常驻演示服务）

| 场景 | 身份 | 结果 |
| --- | --- | --- |
| `#/campgov` 15 个页签逐个打开（2026 暑假集训 / 2027 寒假集训两个营期） | coach | 全部正常渲染，无「加载失败」；已结营与未开营营期的空态统一走表格 `暂无数据`，资料归档页签给的是引导文案而不是空白 |
| 营期切换、页签间跳转、「查看该人考勤」跨页签跳转 | coach | 正常，页签①→② 联动可用 |
| 弹窗类：课表快照、版本、单场榜单、阅读名单、录取/拒绝、批量补记、批量排课、物资借还换损、床位分配、积分重算、奖惩登记 | coach | 表单字段与默认值正确，必填校验生效 |
| 从模板建营 | coach | **验收时发现真实缺陷**：表单选了模板但没有 `onSubmit`，提交不发请求 → 已补接口调用，成功后提示并刷新营期列表 |
| `#/mycamp` 学员视角三张卡 + 营期详情弹窗 | member（王五） | 报名/公告/我的数据三块各有内容；详情弹窗 7 个自助动作按钮与关闭按钮齐全，「看本营资料」正常出表 |
| 学员越权查看他人补充档案 | member | 只显示本人一行，隐私列为空（同 11.3 第 6 条修复） |
| 首页与既有页面回归（工作台 / 我的训练 / 我的错题本 / 集训列表） | coach | 正常，营期卡片新增「集训治理台」按钮可用 |

#### 11.4.2 写链路实操（5198 隔离服务 + 临时库，演示库不受影响）

方式：在同一浏览器里用 `POST /api/auth/login` 换 token 实现 coach / member 身份切换，全部操作通过真实点击页签、行按钮、填表单、点提交完成，判定依据是页面 toast、弹窗回显、表格行变化，以及事后对临时库的直接查询。

| 功能 | 身份 | 界面路径 | 实测结果 |
| --- | --- | --- | --- |
| ⑨ 报名审核·拒绝（原因留空） | coach | 报名页签 → 行「拒绝」 | 前端拦住提交并提示「请填写「原因（必填，学员可见）」」，不发请求 |
| ⑨ 报名审核·拒绝（填原因） | coach | 同上 | toast「已处理」，该行从待审列表消失，学员侧可查到被拒原因 |
| ⑨ 报名审核·录取（未传知情同意书） | coach | 录取弹窗 | 后端 **40065** 拒绝：留校集训必须先上传家长知情同意书；补选梯队并勾「本次豁免」后 toast「已处理」，入营梯队落库 |
| ⑨ 候补队列 | coach | 候补页签 → 转正 / 新候补 | 转正后队列位次自动前移，新入队者排到队尾（实测 #4） |
| ② 下发签到码（营期未开） | coach | 页签① →「下发本轮签到码」 | 触发 11.3 第 13 条缺陷，修复前会发码、修复后返回 40153 并提示开营日期 |
| ② 下发签到码（营期进行中） | coach | 同上 | 弹窗回显 6 位码 `855752`、日期、20 分钟有效期与投放说明 |
| ② 学员打卡 | member（王五） | `#/mycamp` → 寒假营行 →「我要打卡」→ 输入码 | toast **「打卡成功」**；临时库 `trn_checkin` 由 1128 行增至 1129 行 |
| ② 重复打卡 | member（王五） | 同窗口再次提交同一码 | 被拦（40127 该时段已签到），列表未新增行 |
| ③ 学员提交请假 | member（王五） | 详情弹窗 →「提交请假」 | 新增一条 pending 请假单（临时库 `camp_leave` 由 5 行增至 6 行），教练侧待审清单可见 |
| 打卡后回读看板（同一隔离库） | coach | `GET /camps/2/board`（页签① 的数据源） | 营期状态改为进行中后 `phase=running / notStarted=false`：王五行 `checkinCount=1`、`attendanceRate=100`、标签由「缺勤」变为「训练滞后」（原因是任务完成率与未交小结，不再是缺勤）；其余 9 人仍判 `attendanceRate=0`，`summary.lowAttend=9 / noDaily=10 / riskMembers=10`，平均出勤 10%——证明「未开营不判缺勤」没有把真实缺勤一起抹掉 |

实操中另发现：`member_tier` 下拉的 option value 就是中文标签（主力队 / 二队 / 梯队后备 / 新秀组 / 荣誉成员），填英文码值会落空；请假类型 select 首轮落回默认值 `affair`，是因为脚本在异步选项填充前赋值，改为选项就绪后赋值并派发 `change` 即正确写入 `sick`——两处均为**测试脚本用法问题，非功能缺陷**。

#### 11.4.3 验收边界（如实标注）

- 写链路实操**完整覆盖了 ②③⑨ 三项**（含 4 类审核分支、发码—核销—防重全链），其余页签（④⑤⑥⑦⑧⑩⑪⑫⑬⑭⑮）的**渲染、弹窗字段与必填校验已在 5178 逐个点检**，写按钮未在浏览器里逐一点到底：本轮验收进行到物资页签时，浏览器控制通道被系统隔离（`RESOURCE_QUARANTINED`），标签页仍在但无法再绑定操作，未继续重复尝试。这些功能的写链路正确性以 11.2 节 [30]~[45] 的 147 条断言为准（每条写接口都有正向 + 防重 + 校验 + 越权四类断言）。
- 结论口径：浏览器侧证明的是「按钮存在、表单可用、提示与拦截正确、身份切换后数据隔离」；接口侧证明的是「业务规则与数值口径正确」。两者互补，答辩演示按第 10 节脚本走一遍即可复现上述实操路径。

### 11.5 派生一致性检查

| 检查项 | 命令 | 结果 |
| --- | --- | --- |
| 语法校验 | 逐文件拷成 `.mjs` 后 `node --check` | `campgov.js`（后端）/ `campsup.js` / `dict.js` / `seed.js` / `smoke.js` / `views/campgov.js`（前端）全部通过 |
| 冒烟回归 | `node test/smoke.js` | **503 通过 / 0 失败**，45 段（本轮 +26 项：新增 [45] 边界回归段 24 项 + [44] 字典段扩 2 项） |
| 路由清单 | `node test/dump-routes.js` | **357 条**，camps 域 **72 条**（+2：物资换发、报损），已确认无 `signups2` 残留 |
| MySQL DDL | `node test/mysql-ddl.js` | 75 个 CREATE TABLE、28 索引；TEXT DEFAULT 0；UNIQUE 24；PRIMARY KEY 76 |
| 运行库体检 | `GET /api/health` | tables=77（75 业务表 + `schema_migrations` + 内部对象），迁移台账含 `004_camp_ext` |
| 字典体检 | `GET /api/meta/dicts` + 直接查库 | **53 组 / 249 行**；`camp_material_action` 含 lost，`item_condition` 组存在 |
| 演示数据体检（物资） | 直接查 `camp_material` / `camp_material_record` | 5 类物资共 386 件、已发放 21 件；流水 63 条覆盖四类动作；负库存 / 零库存异常行 = 0 |
| 真名明文扫描（交付前必做） | 遍历仓库全部 `.js/.mjs/.json/.md/.sql/.html/.css/.txt/.yaml/.yml/.sh/.ps1`（跳过 `node_modules`、`data`）+ 遍历运行库全部 TEXT 列 | **文件命中 0 处、数据库命中 0 条**：本轮新增的中文文案（看板提示、错误提示、seed 样本、README 段落）已复扫，讨论区同学与老师姓名、真实学号、真实邮箱均未进入任何交付文件 |

---

### 11.6 本轮测试环境（主题讨论 5 批次）

| 项 | 值 |
| --- | --- |
| 执行时间 | 2026-12-01 傍晚（先接口自检、再补冒烟段、最后全量回归与前端渲染验收） |
| 运行环境 | Windows / Node.js v22.23.2（内置 `node:sqlite`，无原生编译依赖） |
| 隔离策略 | 接口自检用临时库 `%TEMP%\ctcheck.db` + 端口 5197；冒烟用独立库 `backend/data/smoke.db` + 端口 5199；演示库 `backend/data/icpc.db` 先备份为 `icpc.db.bak` 再 `--force` 重灌，端口 5178 重启后 `/api/health` 报 `tables=91` |
| 执行命令 | `node test/smoke.js`、`node test/dump-routes.js`、`node test/mysql-ddl.js`、`node src/seed/seed.js --force` |
| 前端验收方式 | 本机浏览器可执行文件不可用（Edge/Chrome 均未找到），改用 jsdom 加载真实的 `api.js` / `ui.js` / `views/contestgov.js`，直连 5178 演示服务，逐个点击 12 个页签读取渲染结果；写链路以第 11.7 节的接口断言为准 |

### 11.7 自动化冒烟：46 段 564 项，全绿

结论：**通过 564 项，失败 0 项**。既有 503 项全部保持通过（无回归），本轮新增第 [46] 段 **61 项**，按功能分组如下。

| 分组 | 覆盖内容 | 通过项 |
| --- | --- | --- |
| 字典 | 19 组新增枚举可读（角色 10 项、滚榜状态 5 项） | 1 |
| ① 通知与回执 | 按人定向推送、回执统计、学员端可见、回执确认后读数上升、已读名单下钻、催办只发未读且不污染回执 | 6 |
| ② 命题与评审 | 赛题列表含封存/公开两类、命题人库带 NDA 与采用题数、新题自动分题号、评审通过算均分、有未定稿拒绝封存（40183）、未封存拒绝解密（40184） | 6 |
| ③ 角色排班 | 按岗位汇总、新增排班、同人同角色同日重复被拒（40185）、状态可确认、学员端「我的排班」 | 5 |
| ④ 奖项评定 | 规则带参赛队数、比例可配、比例和超 1 被拒（40186）、按比例评奖并回写奖惩、重复评奖幂等、名单带奖次标签 | 6 |
| ⑤ 公示与异议 | 开启公示写快照与通知、公示期内不能重复开启（40188）、接受异议、同一人重复提异议仍待处理、有未处理异议不能定稿（40190）、待办筛选、异议成立留痕、清空后可定稿 | 8 |
| ⑥ 证书与核验 | 签发幂等、列表带编号与校验码、免登录核验有效、下载返回核验地址与二维码载荷、撤销、撤销后核验无效 | 6 |
| ⑦ 赛事模板 | 另存模板返回条目数、套用建赛并按天数顺延、新赛事继承类型与报名截止、列表按使用次数排序 | 4 |
| ⑧ 赛中工单 | 学员可提工单、办结必须写结论（40199）、工单闭环并通知当事人 | 3 |
| ⑨ 现场签到 | 下发 6 位码、错误码被拒（40201）、凭码签到成功、重复签到幂等、统计给出应到/实到/出勤率、花名册去重 | 6 |
| ⑩ 滚榜 | 开启实时榜、封榜记时间点、逐档解锁、榜单字段完整、无成绩赛事拒绝滚榜（40204） | 5 |
| ⑪ 查重 | 批量导入并标高危、列表按相似度倒序带百分比、人工裁定 | 3 |
| 总览与越权 | 11 项统计全有值、普通会员无权评奖 | 2 |
| | **合计** | **61** |

代表性断言（可直接写进答辩稿）：

- `评审通过转已定稿并算均分`（状态 `approved`、`avgScore=9`）与 `有未定稿题时禁止封存（40183）`——说明封存是「全卷一致」的硬门槛，不是单题按钮。
- `重复评奖不重复写奖惩（幂等）`——`compute` 再跑一次 `rewards=0`，靠 `evidence=ct_result#<id>` 去重。
- `有未处理异议不能定稿（40190）` → 处理完 `异议清空后公示可定稿`——公示期的「先处理再定稿」顺序不可绕过。
- `撤销后核验显示无效`——公开核验接口本身免登录，所以撤销必须立刻反映在核验结果上。
- `重复签到幂等`（`duplicated:true`，不报错）——现场网络抖动重复点提交不会把志愿者卡在报错页。
- `无成绩赛事拒绝滚榜（40204）`——空榜演示不会出现「0 队上榜」。

### 11.8 缺陷与修复台账（本轮）

| # | 发现方式 | 现象 | 根因 | 修复 | 回归 |
| --- | --- | --- | --- | --- | --- |
| 1 | 首次 `node src/seed/seed.js` | `SyntaxError: Identifier 'noticeDefs' has already been declared` | 新增的「13b. 校赛域增强」段与既有集训段变量重名 | 只改新增段的两处变量名为 `ctNoticeDefs`，未动集训段 | 通过（seed 完整跑完） |
| 2 | 接口自检 | `GET /contests/:id/objections` 报 `ambiguous column name: is_deleted` | 联表 `mem_member` / `team_team` 后 `is_deleted` 未加表别名 | where 条件统一加 `o.` 前缀 | 通过 |
| 3 | 接口自检 | 按成员定向发公告返回「定向范围内没有参赛人员」 | `target_value` 在请求体里已是数组，代码仍按 JSON 字符串 `JSON.parse`，异常被吞成空数组 | `noticeRecipients` 先判 `Array.isArray`，再回退解析；角色定向同样处理 | 通过（冒烟 ① 6 项） |
| 4 | 冒烟 [46] 失败 | `赛事可另存为模板` 断言失败，回包只有 `{id,name}` | `itemCount` 读的是 `payload.item_count`，而该字段只在插入对象里算过，没有回写 payload | 抽出 `itemCount` 常量，插入与回包共用 | 通过 |
| 5 | 错误码走查 | 赛事治理错误码与集训域/组队段重号（40061~40092 多处撞号） | 初版图省事沿用了邻近号码 | 赛事故障码整体迁到预留段 **40170~40204**（35 个），集训段与组队段编号不变；README 单列一张表 | 通过（冒烟按新码断言） |
| 6 | 冒烟脚本 | `SyntaxError: Identifier 'ack' has already been declared` | 新段变量与前文既有变量重名 | 新段整体用 `{ }` 包成块级作用域，避免与历史变量互相污染 | 通过 |
| 7 | 冒烟脚本 | 签到用例撞上演示数据：`badCode` 期望被拒却返回「已签到」 | 测试选的校赛已有 12 条 seed 签到，同一会员已存在记录，接口按幂等先返回 `duplicated` | 签到用例改在「模板新建的空赛事」上跑；统计与花名册仍在有数据的校赛上验 | 通过 |
| 8 | 冒烟脚本 | `无成绩赛事拒绝滚榜` 断言失败 | 选的是 [10] 段建的网络预选赛，该赛事已归档 1 条成绩 | 改用模板新建的空赛事 | 通过 |
| 9 | 前端渲染 | 首次进入默认落在「第 48 届 ICPC 网络资格赛」，校赛治理数据看不到 | 默认只按 `resultCount>0` 取最新一场 | 选择器改为优先「校赛且已有成绩」，其次有成绩的最新赛事，最后取第一场 | 通过（默认落在第 12 届 ACM 校赛） |
| 10 | 冒烟脚本 | 异议用例拿到的是 seed 里已处理的记录 | 列表默认按 id 倒序 | 先把 `pending` 排到前面（业务侧也应是待办优先），用例再按状态取 | 通过 |

### 11.9 前端渲染验收（jsdom + 真实服务）

方式：用 jsdom 构造 `window/document`，以 `coach` 身份登录 5178 演示服务，真实加载 `views/contestgov.js`，再依次点击 12 个页签（每次等 800ms 让接口返回），读取页签容器的 `textContent`。判定标准：不出现「加载失败」，且关键数据出现在页面上。

| 页签 | 渲染结果（节选） |
| --- | --- |
| ① 赛务总览 | 参赛成绩 4 / 获奖 4 / 证书 12 / 出勤率 100% / 待办异议 0 / 未闭环工单 1；11 项完成度表逐行有数，「去处理」可跳转 |
| ② 通知与回执 | 2 条公告；回执 `9/12（75%）`；「赛前须知」等标题与正文正常；已读名单/催办按钮在 |
| ③ 命题与评审 | 6 题（封存 2）：`A 签到题：区间求和`、`B 小球的路径`、`C 网络扩容`…难度/状态/评审次数/命题人均有值 |
| ④ 角色排班 | 8 类岗位汇总（签到组/裁判长/主审/监考/裁判/命题人/技术支持/志愿者）；赵六、李四等排班行与状态正常 |
| ⑤ 奖项评定 | 规则 15%/25%/30%/10%、起评 4 队；获奖名单 4 行：金奖 1、银奖 1、铜奖 1、优胜 1，来源「按规则自动」，证书列「已签发」 |
| ⑥ 公示与异议 | 1 条已定稿公示（异议 1 条、待处理 0）；异议理由与处理说明完整显示 |
| ⑦ 证书与核验 | 12 张证书；`CTC003-001 / SMOKE0001 / 张三 / 铜奖 / 已签发`；核验输入框与按钮可用 |
| ⑧ 赛事模板 | 「校赛标准模板（个人赛 40 队）」条目数 8、赛程 1 天、已用 3 次；套用/删除按钮在 |
| ⑨ 赛中工单 | 2 条：账号/机位异常（待处理）、判题结果异常（已处置）；受理/办结/驳回按钮按状态显隐 |
| ⑩ 现场签到 | 应到 12 / 实到 12 / 出勤率 100% / 迟到 3；花名册 12 行带签到方式与操作人 |
| ⑪ 滚榜 | 状态「最终榜」，已解锁 4/4，封榜时间 2026-11-08；榜单 4 行按名次排列，奖次与题数/罚时同屏 |
| ⑫ 查重 | 3 条：93%（认定抄袭/雷同）、88%（待核查）、62%；认定/排除按钮只在待核查行出现 |

同时校验：`node --check`（拷贝为 `.mjs`）通过 `contestgov.js` 与 `main.js`；`GET /`、`/js/main.js`、`/js/views/contestgov.js` 均 200；`/api/meta/dicts` 返回 **72 组**。

**验收边界（如实标注）**：本轮没有可用浏览器自动化通道，因此**按钮点击后的写链路没有在浏览器里逐条点到底**，只验证了「页面能渲染、数据能出来、按钮按权限显隐」；写链路的正确性以 [46] 段 61 条接口断言为准（每条写接口都覆盖正向 + 幂等 + 校验 + 越权）。答辩现场按第 10 节新增的赛事治理脚本走一遍即可复现。

### 11.10 复检环境与方法（v1.4.1 批次）

上一批只做「冒烟复跑」不足以证明功能可用，因此本批复检换了打法：**在全新临时库里从零建一场校赛，把 11 项功能串成一条真实业务链按顺序跑完**，让上游产物（报名 → 命题 → 封存 → 成绩 → 奖项 → 公示 → 证书）成为下游断言的前置条件，而不是各页签各自造数据。

| 项 | 值 |
| --- | --- |
| 执行时间 | 2026-12-01 晚间（先全链路复检 → 逐项修复 → 固化回归 → 前端复检 → 派生产物重导） |
| 复检脚本 | 工作区 `%TEMP%\ctchain.js`（临时脚本，不入库），结果落 `%TEMP%\ctchain.result.txt` |
| 隔离方式 | 独立库 `%TEMP%\ctchain.db`（`node src/seed/seed.js` 灌种子）+ 独立端口 5196 起服务；不动演示库 |
| 断言规模 | **15 个分节 / 128 项断言，通过 128 / 失败 0**（每步打印 `code / msg / 关键字段`，失败即打印现场） |
| 链路顺序 | 建赛 → 4 队报名审批 → 登记命题人 → 征集 6 题（自动编题号 A~F）→ 评审 → 整卷封存 → 越权读题面 → 整卷解密 → 公开回流题库 → 批量排班 → 录成绩 → 配奖项规则 → 评奖回写综测 → 公示开/关/定稿 → 异议提交与裁决 → 按名单签发证书 → 免登录核验 → 撤销 → 另存模板 → 套用建赛 → 工单全生命周期 → 签到码下发/核销/补签/统计 → 滚榜 4 档 → 查重导入裁定 → 通知定向/回执/催办 → 总览对账 → 审计回放 → 越权收口 |
| 权限面 | 同一条链分别在 `admin / president / vp / coach / director / member / observer` 七个身份下抽查，赛事域细分权限 11 项逐个比对 |
| 修复后回归 | 全量冒烟 `node test/smoke.js`（47 段）+ 演示库 `--force` 重灌 + jsdom 双身份页签复检 |

### 11.11 全链路复检结果：128 项，抓出 9 类真实缺陷

结论：链路本身跑通（128/128），但**过程中暴露 9 类缺陷，均为产品问题而非脚本问题**，本批已全部改掉并回归。其中 2 条属「功能写了但用不了」，3 条属「安全/合规口径形同虚设」，务必按第 11.12 节台账核对。

复检还澄清了 4 个「疑似缺陷、实为口径误读」的点，一并记录以免后续重复排查：

| 现象 | 实际结论 |
| --- | --- |
| 副会长登录后看不到排班/签到按钮 | 不是权限矩阵问题——`vice_president` 的 8 条赛事权限本来就齐，**是演示库里没有副会长的可登录账号**（任命记录有、账号没有）。已补 `vp / 123456`（见第 2 节） |
| `GET /auth/roles` 当对象映射解析报错 | 接口返回的是**数组**，每项 `{role, roleLabel, scope, perms}`；前端 `roleOpts()` 一直按数组用，无误 |
| 排班批量导入报「非法角色」 | 字典实际取值是 `checkin / tech`，不是 `checkin_staff / tech_support`；`ct_issue_type` 无 `judge_stuck`，`ct_problem_source` 无 `propose`——均为复检脚本自造词 |
| `GET /members/:id` 里没有赛事数据 | 会员档案接口本就只返回档案；跨域联动看 **`GET /members/:id/profile`**（档案 + 奖惩聚合），设计如此 |

### 11.12 复检缺陷与修复台账（本批 9 类）

| # | 严重度 | 现象（复检实测） | 根因 | 修复 | 回归证据 |
| --- | --- | --- | --- | --- | --- |
| 1 | 中 | 排班「时段」是可手打的英文文本框，填 `am` 也能存，统计里出现野值 | `slot` 只在迁移注释里写了取值，**没有字典、接口不校验、前端不约束** | `dict.js` 新增 `ct_role_slot`（morning/afternoon/evening/fullday，赛事批次 19 → **20 组**，全局 72 → **73 组**）；`addRole` 与 PATCH 均走 `dict.validate`（非法值统一 **40002**）；列表与 `/my/contest-roles` 补 `slotLabel`；前端改字典下拉 | 冒烟 [47]「非法时段被拒」「时段回显中文」；jsdom 页签④ 时段列不再出现英文码 |
| 2 | **高（schema）** | 批量排班 8 条只落 7 条，且明细看不出原因——同一裁判「上午场 + 下午场」连班被数据库直接拒 | `uq_ctrole(contest_id, member_id, role, duty_date)` **唯一键漏了 slot**；应用层判重加了 slot 也没用，更严格的索引先报错 | ① 改 `005_contest_ext.sql` 让新库直接建对；② 新增 **`006_ct_role_slot.sql`** 纠正已建库（`DROP INDEX IF EXISTS uq_ctrole` + 用 `IFNULL(duty_date,''), IFNULL(slot,'')` 重建，避免 NULL 使唯一约束失效） | 临时库重灌后 8 条全落；`/api/health` 仍 91 表；MySQL DDL 镜像出合法函数索引 |
| 3 | 中 | 批量排班里非法角色与重复排班混在一起，只知「跳过了」不知跳过几条、为什么 | `catch` 只 `skipped + 1`，错误原因被吞 | 回包新增 `errors[]`（最多 5 条 `{index, member_id, role, msg}`），与 `inserted / skipped` 并列 | 冒烟 [47]「批量排班错误明细可见」 |
| 4 | **高（自锁）** | 封完第 1 题后其余 5 题全部报 40183，**整卷永远封不上** | 「全卷必须已定稿」的守卫白名单写的是 `status NOT IN ('approved','reviewing','withdrawn')`，封存后题目变成 `sealed`，**不在白名单里**，于是已封的题把自己算成「未定稿」 | 白名单补 `'sealed','published'`；并按真实语义新增**整卷封存 / 整卷解密**接口（见 5 节），单题封存只作为例外入口 | 全链路「6 题一次性锁卷 → 解密 → 公开」通过；冒烟 [47] 封存/解密 6 项 |
| 5 | **高（保密）** | 题面标了 `statementVisible:false`，但 `statement_ref / solution_ref / data_ref / proposer_name` 仍整行下发；且守卫里有 `c.start_date <= today` 的「开赛即放开」旁路 | `GET /contests/:id/problems` 用 `{...p}` 透传全字段；旁路让封存对已开赛赛事直接失效——**封存实际是假标记** | 可见性改为只认权限 `auth.roleCan(role,'ct:propose')`，不可见时四个字段**真的置 null**（不是只给个 false），删除日期旁路；前端「题面」列显示 `🔒 保密中` 或文档链接 | 冒烟 [47]「无命题权读到 null」「有权限读到链接」双断言；jsdom 页签③ 出现 🔒 列 |
| 6 | 中 | 异议理由填 `x` 也能建单；处理时不写说明也能通过，学员收到的站内信是「结论：异议成立。」空话；同一人可无限重复提 | 提交与处理两侧都缺最小长度与去重校验 | 新增 **40206**（理由 <5 字）、**40205**（同一人已有待处理异议不得重复提）、**40207**（处理说明 <4 字）；handle 回包补 `statusLabel/handler/note/remaining` 并写 before/after 审计 | 冒烟 [46] 原「重复提仍待处理」断言按新规则改写为 40206/40205/40207 三连 |
| 7 | **高（越权）** | 拿到签到码就能替全班签到；现场先扫码 `present`、事后想改「迟到/请假」改不动（被幂等分支吞掉）；`half_present` 之类野值直接入库污染统计 | 签到核销只校验码不校验「是不是本人」；幂等分支优先于更正分支；`status` 未过字典 | ① 非本人且无 `ct:checkin` → HTTP 403 + **40313**；② 工作人员带 `status` 再提交改为**更正**并记 `CHECKIN_FIX` 审计，回包 `corrected:true`；③ `dict.validate('checkin_status')`；④ 回包补 `registered`，非报名人员签到记 `CHECKIN_OUTSIDER`；⑤ `used_count` 收敛为「只计成功核销」 | 全链路「会员自助签到 → 副会长改迟到 → 越权代签被拒」通过；冒烟 [47] 签到 12 项 |
| 8 | 中 | 总览出勤率显示 **133.3%**（不可能值） | `/checkin/stats` 与 `/gov-summary` 各算一套：后者用「全部签到数 ÷ 报名人数」，非报名人员（工作人员）签到被算进分子 | 抽公共函数 `checkinStats(contestId)` 两接口共用；出勤率只按报名人口径，非报名到场单列 `outside`；总览补 `checkinExpect / checkinChecked / checkinOutside`；前端签到页签加「非报名到场」卡 | 全链路补一条非报名人员签到后，出勤率仍 ≤100%、`outside=1`；冒烟 [47] 口径断言 |
| 9 | 中（可见性） | 后端已实现学员侧接口，但页面上**没有任何入口**：收通知回执、看我的岗位、扫码签到、提异议都点不到 | `contestgov.js` 只做了管理端 12 页签，学员侧诉求（讨论区 3 楼、11 楼、27 楼）没有落点 | 新增第 13 页签 **「⑬ 我的赛事」**（见 8 节）：我的待办、我的签到（凭 6 位码自助 + 有效码到期时间）、成绩公示与异议、我的通知与回执、我的值班岗位；该页签只用会员自身权限可调的接口 | jsdom 以 `member` 身份进入：收到通知 2、我的岗位 2、已签到（出勤）全部渲染，无需管理权限 |

本批顺带修掉的两处跨模块问题（不属于赛事域，但由复检暴露）：

- **`ui.js` 的 `formModal` 不支持 `desc`**：签名只吃 `{title, fields, submitText, onSubmit, wide}`，而 `content/events/people/trngov/library/campgov/intel/core` 各视图里 **30 多处 `desc:` 说明文字一直静默不显示**。选择在 `ui.js` 集中支持（字符串渲染成 `.note`，也接受节点），一次修好全部历史调用点，而不是去改 30 处调用。
- **会员 ID 手填**：命题人登记、排班、人工补签三处要用户输数字 ID。新增 `memberOpts()`（缓存 `/members?status=active&size=300`，label 为「姓名（MEMxxxx）」）改为下拉；补签表单顺带补 `station` 字段。

### 11.13 修复后全量回归：47 段 670 项，全绿

结论：**通过 670 项，失败 0 项**（历史轨迹 503 → 564 → **670**）。既有 [1]~[45] 段无回归；[46] 段由 61 项调整为 **64 项**（按新规则改写 2 条，见 11.12 第 6/4 条）；新增 **[47] 段 103 处断言调用**，把上面那条端到端链固化成可重复执行的回归。

| 分组 | 覆盖内容 | 说明 |
| --- | --- | --- |
| 字典与迁移 | `ct_role_slot` 4 项可读；006 之后同人同日双时段排班可并存 | 对应缺陷 1、2 |
| 整卷封存 / 解密 | 全卷封存返回 `{sealed, codes, sealedAt}`；未评完拒绝（40183 且 msg 点名题号）；无可封题目 40176；整卷解密 40184；单题封存白名单不再自锁 | 对应缺陷 4 |
| 题面脱敏 | 无 `ct:propose` 时 `statement_ref / solution_ref / data_ref / proposer_name` 四项为 null；有权限可见；已开赛不再自动放开 | 对应缺陷 5 |
| 排班 | 时段字典校验（40002）；`errors[]` 明细可见；上午/下午连班不再被拒 | 对应缺陷 1、2、3 |
| 异议 | 40206 / 40205 / 40207 三连；处理回包带 `statusLabel/handler/note/remaining` | 对应缺陷 6 |
| 签到 | 越权代签 40313；工作人员更正记 `CHECKIN_FIX`；非法状态 40002；非报名签到 `registered:false` + `CHECKIN_OUTSIDER`；`used_count` 只计成功核销 | 对应缺陷 7 |
| 出勤口径 | stats 与总览同源；`outside` 单列；出勤率不超过 100% | 对应缺陷 8 |
| 学员侧接口 | `/my/contest-notices`（回执）、`/my/contest-roles`（岗位 + `slotLabel`）、本人签到、本人提异议、本人提工单 | 对应缺陷 9 |
| 审计与越权收口 | 关键写动作逐条可在 `/audit/timeline` 回放；无权限身份调用管理接口一律 403 | 全链收口 |

复检脚本自身的口径修正也一并记录（避免误判为产品缺陷）：`[47]` 段队伍改为动态筛「满编 3 人」的队（取 `/teams/:id` 的 `members[].status==='active'`），并把「会员」账号所在队排在第一位；证书/公告等条数断言一律改用动态 `xTotal`，不再写死 12；审计类断言统一用 `admin` token（`audit:read` 未给教练，实测 `coach` 调 `/audit/logs` 被拒）。

### 11.14 前端复检（jsdom 双身份 + 组件单元）

方式：jsdom 加载真实的 `api.js / ui.js / views/contestgov.js`，直连**重灌后的 5178 演示服务**，以 `coach`（管理视角）与 `member`（学员视角）两个身份各点一遍 13 个页签，判定标准同 11.9。

| 复检点 | 结果 |
| --- | --- |
| 页签数量 | 两身份均渲染 **13 个页签**，无「加载失败」 |
| ④ 角色排班 | 时段列显示中文（上午场/下午场/全天），不再泄漏 `morning/afternoon` 英文码 |
| ③ 命题与评审 | 「整卷封存 / 整卷解密」两按钮按权限出现；题面列出现 `🔒 保密中`；教练视角可见文档链接 |
| ⑩ 现场签到 | 统计卡新增「非报名到场」；学员自助签到文案与有效码到期时间正常 |
| ① 赛务总览 | 出勤率 100%（口径修复后不再出现 >100%）；11 项完成度逐行有数 |
| ⑬ 我的赛事（coach） | 正确显示「这场比赛的名单里还没有你」，待办卡为 0，不误报 |
| ⑬ 我的赛事（member） | 收到通知 2 / 未读 0、我的岗位 2（中文角色名）、当前状态「已签到（出勤）」，全程无需管理权限 |
| `formModal desc` | 单元验证：传入 `desc` 时 `.note` 节点出现在标题之后、文案完整命中；不传时不产生空 `.note` 节点 |
| 静态与语法 | `node --check`（拷 `.mjs`）通过 `contestgov.js` / `ui.js` / `smoke.js`；`/api/meta/dicts` 返回 **73 组**；`/api/health` 返回 **91 表** |

**验收边界（如实标注）**：本机浏览器可执行文件仍不可用，写链路的浏览器实操只在 v1.3.1 批次的隔离库覆盖过集训域三条路径；本批 9 类缺陷的修复效果以 [47] 段 103 处接口断言 + 上述双身份渲染复检为准，未逐条在真实浏览器里点击。

### 11.15 本轮测试环境（主题讨论 6「非 XCPC 比赛报名管理」批次）

| 项 | 值 |
| --- | --- |
| 运行库（演示） | `backend/data/icpc.db`——本轮 `node src/seed/seed.js --force` 重灌，含迁移 007，`/api/health` 报 **tables=97**（业务表 95 + `schema_migrations` + `sqlite_sequence`），演示服务 5178 |
| 隔离验证库 | `%TEMP%\nxc007.db`（独立端口 5196，只跑本批接口，不污染演示数据）、`%TEMP%\nxcs.db`（干净库对照：7 赛事 / 9 字段 / 18 留痕 / 2 行程 / 7 材料 / 3 团体分 / 3 催办记录） |
| 专项探针 | `%TEMP%\nxcprobe.mjs`（不入库）——按 ①~⑩ 逐接口打真实 HTTP，**76 项断言，最终全绿**；首跑 58 通过 / 15 失败，抓出 4 个缺陷（见 11.16） |
| 全量回归 | `node test/smoke.js`——独立库 `data/smoke.db`，**48 段 780 项，0 失败**（历史轨迹 670 → **780**） |
| 派生一致性 | `node test/dump-routes.js` → **450 条接口**；`node test/mysql-ddl.js` → **95 表 / 55 索引 / 2 条表达式索引 / 括号不配对 0**；`/api/meta/dicts` → **82 组** |
| 前端 | jsdom（`%TEMP%\domtest\node_modules\jsdom`）加载真实 `views/nxcgov.js`，直连 5178，`coach` + `member` 双身份点完 10 个页签与 6 个弹窗 |
| 需求来源核对 | 学习通主题讨论 6 原文 + 41 条回复（`getReplyList` 三页游标取全），逐条对照结果写在 4.9 节表格的「讨论区出处」列 |

### 11.16 端到端探针与冒烟抓出的真实缺陷（本批 9 项，全部已修）

探针首跑 58/15，另在补冒烟断言时又暴露 5 项。按「现象 → 根因 → 修法 → 固化断言」登记：

| # | 级别 | 现象 | 根因 | 修复 | 回归位置 |
| --- | --- | --- | --- | --- | --- |
| 1 | **高（500）** | 撤回已通过的报名直接 500，`SQLite nested transaction` | `withdraw` 在 `db.tx(() => ...)` 里调用了自带事务的 `regflow.promote()` | 状态变更先提交，递补移到**事务外**执行，回包带 `promoted[]` | [48]「撤回后候补队列按位次顶上来」「三种释放动作都触发递补」 |
| 2 | **高（安全）** | 赛事详情与报名列表把报名表**明文身份证号、手机号**原样下发 | 两处用 `{...r}` 透传 `ct_registration.form_data` 裸 JSON 串，脱敏只写在 `formData` 上，前端没用它就等于没脱敏 | 两处均 `form_data: undefined`，只下发 `regflow.maskFormData()` 的结果；明文只允许走带 `ct:export` 的导出接口 | [48]「详情接口不下发裸 form_data」「详情 formData 已脱敏」「无 ct:export 明文导出被拒 403」 |
| 3 | 中 | 「已通过」的报名点取消没有入口，`approve` 静默返回 | `approve` 的可操作状态只列了 `pending / waitlist` | 扩到 `IN ('pending','waitlist','approved')`；取消 approved 必须给原因（40215）并自动递补候补 | [48]「已通过报名可退回补材料并即时递补候补」「取消已通过资格必须写原因（40215）」 |
| 4 | 中 | 催办扫描传非法 `scenes` 不报错 | 「未到催办窗口」的早退分支写在场景校验**之前**，非法入参被早退吞掉 | 先 `dict.validate('ct_remind_scene')` 再判窗口，另加 `ignore_window=1` 手动补发分支 | [48]「非法催办场景被字典拦住（40002）」「忽略窗口可手动补发」 |
| 5 | 中 | 材料列表带筛选时，`stats` 各类型计数跟着筛选变小 | `stats` 复用了筛选后的 `rows` | `stats` 改为**始终按全量** `contest_id` 统计，筛选只作用于 `list` | [48]「按类型筛选后 stats 仍为全量」 |
| 6 | 中 | 团体总分重算时，同一队被反复 `INSERT` 出重复行 | 幂等检测用 `one(db.get(...))`，`undefined` 走空更新分支没报错；且 `IFNULL(division,'','','')` 多写一个参数导致整条 SQL 抛错 | 取数改 `SELECT *` + 2 参 `IFNULL`，`bonus` 表达式去掉无意义项；空更新统一 `noField()` 抛 **40001**；`uq_cttscore` 用 `IFNULL(team_id,0), IFNULL(division,'')` 归一 | [48]「团体总分按队生成并排名」「重算幂等不新增行」；DDL 自检「表达式索引 2 / 括号不配对 0」 |
| 7 | 低 | 行程列表 `needApprove` 恒为 `null` | 读的是不存在的 `t.need_trip_approve` 列（该配置在 `ct_contest` 上） | 列表 `LEFT JOIN ct_contest` 取 `need_trip_approve AS needRaw`，仅在 `approve_status='pending'` 时显示需审批 | [48]「行程登记进入待审批」「未批准的行程不能销假」 |
| 8 | 低 | 候补队列里的人再点一次「通过」会把自己挪到队尾 | `resolveAdmit` 无条件 `nextWaitlistPos()` 重排 | 已在队列中的记录**原位返回**，不重复排队 | [48]「重提后名额仍满则排到候补末尾」「F 遇名额满转候补」 |
| 9 | 低 | 冒烟 [3] 段一条断言与新注册语义不符 | 「报名必须指定队伍或个人」——现在省略 `member_id` 会按当前账号身份报名 | 改写为「省略 `member_id` 时按当前账号身份报名」+「无会员身份的账号仍需显式指定对象（40081）」两条 | [3] 段 |

### 11.17 全量冒烟：48 段 780 项，全绿

结论：**通过 780 项，失败 0 项**（历史轨迹 503 → 564 → 670 → **780**）。既有 [1]~[46] 段无回归；[3] 段按新注册语义改写 1 条为 2 条；新增 **[48] 段 109 处断言调用**。

| 分组（[48] 段内） | 覆盖内容 | 对应功能 |
| --- | --- | --- |
| 配置与模式 | `reg_mode` 三种取值下个人/队伍报名的准入与 40219；`min/max_members` 越界 40221；组别不在配置内 40220 | ① ④ |
| 字段模板 | 新增/更新/`errors[]` 明细、非法 key 40209、select 缺 options 40209、空 rows 40208、已填字段禁删 40211（`force=1` 可强删） | ① |
| 表单校验与脱敏 | 必填缺失 40210（msg 点名字段）、手机号格式、正则与长度；详情/列表/候补三处出口均无裸 `form_data`；CSV 默认脱敏、`plain=1` 出明文、无权限 403 | ① ⑤ |
| 状态机与留痕 | 提交→待审→通过/驳回→重提→撤回全链路；`/history` 逐条含操作人、前后状态、原因；重复重提 40212、重复撤回 40213、非本人 40232 | ② |
| 名额与递补 | 名额满转 `waitlist` 带位次；撤回/取消资格/驳回三种释放都触发递补且幂等；特批转正 40001→成功→再转 40214 | ③ |
| 组别与团体分 | `/divisions` 报名数与成绩数并集、`configured` 与 `enabled` 标注；`team-scores/compute` 写入与重算幂等；无成绩 40223；外部名次录入 | ④ |
| 名单导出 | 三种模板列集、`export-columns` 元数据、空模板 40222 | ⑤ |
| 行程 | 缺紧急联系人 40226、手机号 40218、返程早于出发 40224、审批与销假流转 40225、列表标签 | ⑥ |
| 材料与缴费 | 批量登记去重 `skipped`、已核验禁删 40228、对账应收/实收/欠费/凭证齐全率、批量登记差额需 `reason`（40229） | ⑦ ⑨ |
| 催办与履历 | `remind-preview` 节点与目标数、无截止时间 40231、非法节点 40230、扫描去重（`duplicated`）、`/my/registrations` 与 `/members/:id/contests` 聚合口径 | ⑧ ⑩ |

### 11.18 前端验收（jsdom 双身份，5178 真实服务）

方式：jsdom 加载真实 `api.js / ui.js / views/nxcgov.js`，`coach`（管理视角）与 `member`（学员视角）各点一遍 10 个页签与 6 个弹窗。

| 验收点 | 结果 |
| --- | --- |
| 页签数量 | 两身份均渲染 **10 个页签**，无「加载失败」文案，**控制台错误 0**（`unhandledRejection` + `window.onerror` 双通道采集） |
| ① 治理总览 | 10 行完成度逐行有数，「去处理」可跳对应页签；`official_url` 未配置时不显示空提示条 |
| ② 报名表单 | 弹窗字段完整（key 提示「不可修改」）；`node --check` 语法通过；类型/必填/敏感/候选值回显正确 |
| ③ 报名审核 | 「查看」弹窗显示**字段中文显示名**（`school_code` → 「学校编码」）而非裸 key；「流水」弹窗出留痕表格与状态变化中文 |
| ④ 名额候补 | 位次显示 `#1/#2`，「特批转正」弹窗必填原因；coach 可见递补按钮 |
| ⑥ 名单导出 | 三种模板按钮 + 明文按钮按 `ct:export` 显隐，明文走二次确认 |
| ⑦ 外出差旅 | 行程弹窗 15 个字段（含队员多选、保险、紧急联系人）正常渲染；member 也可登记（走 `ct:register`） |
| ⑧ 材料与缴费 | 材料弹窗 6 字段；对账六张统计卡 + 报销科目表渲染；member 无「批量登记缴费」按钮 |
| ⑨ 催办提醒 | 弹窗含 3 个场景多选 + 忽略窗口开关；无 `ct:notice` 的 `member` 看不到按钮（实测「按钮缺失」为预期结果） |
| ⑩ 我的报名 | `member` 看到自己的报名与材料状态；无报名时空态文案正确 |
| 赛事选择器 | 默认落在报名数最多的蓝桥/码蹄/天梯/百度之星；`division_config`/`remind_days` 为 JSON 串时前端 `arrVal()` 兜底解析，多选控件不再报错 |

**验收边界（如实标注）**：本机无 Edge/Chrome 可执行文件，本批前端验证以 jsdom 渲染 + 真实接口调用为准，弹窗「点提交」之后的写链路（表单序列化 → fetch → 回包 toast）未逐条在真实浏览器点击，其正确性由 [48] 段 109 处接口断言与 11.16 台账覆盖。

### 11.19 本轮测试环境（主题讨论 7 批次）

| 项 | 实测值 |
| --- | --- |
| 机器 / 系统 | Windows 11 本地机，PowerShell 7.6.4（无 Bash） |
| 运行时 | Node.js v22.23.2（`node:sqlite` 仍打印 Experimental 警告，属预期） |
| 代码位置 | 工作副本 `C:\Users\13971\icpc-system`；U 盘原件 `D:\icpc-system`（exFAT 上 `git` 报 `detected dubious ownership`，故不在 U 盘直接跑 git，改本机副本作业后回写） |
| 起始提交 | `064a01c v1.6(进行中)：主题讨论 7「暑假集训管理」后端落地` |
| 冒烟库 | `backend/data/smoke.db`（`node test/smoke.js` 每次重建），端口 5199，118 张表（117 业务表 + `schema_migrations`） |
| 演示库 | `backend/data/icpc.db`，迁移 001~013 全量应用（v1.11 若未 reset 会停在 012，新功能报 no such column），与冒烟库表数一致 |
| 前端验收端口 | 5299（`test/uismoke.js` 内部起真实服务） |

### 11.20 全量冒烟：50 段 1040 项，全绿（本批修 11 类缺陷）

接手时基线：**`node test/smoke.js` 通过 867 项 / 失败 9 项，且脚本末尾崩溃**（`campops.js` 的 [50] 段从未跑到）。逐项复盘后，9 项失败里有 **4 项是断言前提写错**（不是代码问题）：

| 失败项 | 判定 | 处理 |
| --- | --- | --- |
| 「未归档场次可直接结束」期望被改坏 | 断言错：`ROUND_FLOW` 要求 `finished→imported→archived` | 期望改为 40236，保留原意 |
| 「未指定会员被拦 40256」 | 断言错：用的是会员 token，本就无绑定能力 | 改用 admin token 探测 |
| 「逾期释放不生效」 | 断言错：打到了没有 pending 报名的场次 | 改打有 pending 的 `rFin` |
| 「复盘 40243 未触发」 | 断言错：缺少同级基线记录，前提不成立 | 先插基线再断言重复 |
| 其余 5 项 | **真实缺陷** | 见下方 D-1~D-4、D-5 |

真实缺陷台账（本批，全部已修并固化为断言）：

| 编号 | 现象 | 根因 | 修法 | 固化断言 |
| --- | --- | --- | --- | --- |
| D-1 | `2026-13-45` 这类日期能落库 | 只做了非空与字符串校验 | 新增 `validDate()/dateField()`，解析后回比年月日，非法 40246 | 日期倒挂 / 假日期 40246 |
| D-2 | 补题永远同步不进错题本（40245） | CSV 导入把 `ms_solve.prob_title` 写死 `null` 并覆盖种子标题，`sync-wrongbook` 三级匹配（题号→标题→模糊）全落空 | 导入处 `keepTitle` 从本场历史明细回捞同题号标题（**故意不带 `is_deleted=0`**，full 模式先软删），`generate` 用 `titleOf(x)` 回填 | 导入后逐题有标题、同步错题本成功 |
| D-3 | 补录一次把该题其余字段清零 | `POST /ms/rounds/:rid/solves` 先查时只 `SELECT id` | 改为 SELECT 全字段并保留，GET 响应补 `rows` | 补录后字段不丢 |
| D-4 | 会员写自己的个人复盘被拦 / 非法会员号被当成合法 | 归属解析把「字段缺失」和「显式非法值」混为一谈 | 缺失回落本人、显式 0/空/不存在 → 40253；非 `ms:manage` 代写他人 → 403；响应回传解析后的 `member_id` | 40253、403、本人可改可删 |
| D-5 | 逾期释放每跑一次就多递补一次 | 递补结果写 `pending`，下一轮扫描又把它当待确认 | 改 `confirmed` + `confirmed_at`，二次扫描幂等成立 | 连续两次扫描计数不变 |
| D-6 | [50] 段一进来就 `slots.forEach is not a function` | `camp_camp.checkin_slots` 有两代格式（数组 / `{slots,codes}`），库里 1、5 号营是对象、2、3 号是数组、4 号为 NULL | 新增 `slotListOf()` 统一取时段 | 三个营期都能算缺勤 |
| D-7 | 外出登记的 `out_at` 落成 `"2026-"`，超时小时数与逾期判定全部失真 | `hhmm()` 设计上只吃纯时刻，却被喂 `new Date().toISOString()`，`slice(0,5)` 截出年份前缀 | 新增 `dtOf()`（纯时刻补当天 / 日期补 00:00 / 带日期串截 16 位 / 空值取当前）、`timeOf()`、`hrsDiff()`（按 `Date.parse`，跨天正确），替换外出登记、销假、逾期扫描三处 | `/outings/overdue` 的 `nowTime` 为标准 `YYYY-MM-DD HH:MM` |
| D-8 | 费用「已缴」数字与前端「已缴笔数」打架、GET 接口读不到参数、排班重叠检测形同虚设、日报同日重复生成报错文案错、`ops-summary` 缺三档 | `fee-audit.paidCount` 按人数算；用 `req.body` 给 GET 传阈值；重叠 SQL 第二个占位符漏传 `slot_date`；日报只写 `date` 不写 `report_date`；15 项未分级 | 拆成 `paidCount`（笔）+ `paidPeople`（人）+ `owing`；参数改 query；补占位符并过滤 cancelled；日期双写且区分草稿/已发布两种 40288 文案；15 项补 `stage` 与待办计数 | 费用对账、排班重叠、日报重复生成三条断言 |
| D-9 | `sql/schema-mysql.sql` 只有 95 张表，且 `ms_series` 17 列只生成 5 列 | 生成器 `splitTop()` 不识别 `--` 行注释：注释残留粘到下一列开头，列名正则匹配失败后 `continue` 静默丢列；且从未跟到迁移 008 | `stripSqlComments()`（跳过字符串字面量）+ `splitTop()` 增加引号态；`DOMAIN` 补 `ms_`；逐表用 `PRAGMA table_info` 与 DDL 列数比对，117 张表 0 处不符 | 派生一致性脚本（见 11.22） |
| D-10 | 前端接口页与探针看不到 ms 域路由（锚定 `^/api/ms/` 命中 0 条，宽松 `/ms/` 命中 47 条） | `src/app.js` 的 `mountPrefix` 未先还原 Express 的 `\/` 转义就截断可选段/前瞻，返回脏前缀 | 先还原转义再截断，并去掉尾部斜杠（否则拼成 `/api//ms/...`） | `/api/meta/routes` 前缀断言 |
| D-11 | `observer` 打开 `#/summergov` 整页报错 | 顶部栏无条件请求 `/camps`（需 `camp:read`），而菜单入口条件是 `ms:read OR camp:read` | 无营期权限时只渲染联赛侧 10 个页签，总览卡片显示「当前身份没有营期数据权限」 | uismoke 的 observer 身份 18 项 |

修复后回归轨迹（本机日志）：run-01 **867 / 9（崩溃）** → run-02~07 逐个消除 → run-08 1029 / 1 → run-09 **1030 / 0** → 补 D-7 时间污染后 **1030 / 0** → 补 ③ 催办接口与 10 项断言后 **1040 / 0**。既有 [1]~[48] 段无回归。

新增 **[49] 段（msleague 联赛域）** 与 **[50] 段（campops 治理域）**，其中 ③ 报名截止催办为本轮补齐的第 21 项差集：`POST /ms/rounds/:rid/reminders/scan` 落 `sys_remind_log`（`scene=ms_reg / ms_makeup`），实测断言含「非法场景码先拒、`nodes` 非法 40255、未设截止 40254、未进窗口给原因不静默成功、双场景可查、报名催办有真实对象、`pushed === sent`、二次扫描只计 `duplicated`、会员 403」。

### 11.21 前端渲染验收（`test/uismoke.js`，5 身份 121 项）

方式：零依赖 DOM 垫片（脚本内自带 `Element / document / fetch / localStorage / sessionStorage`，不引 jsdom）+ 真实 Express 服务（端口 5299）+ 真实 `frontend/js/api.js`、`ui.js`、`views/summergov.js`，逐身份渲染 18 个页签并采集按钮与错误文本。

首轮跑出 **coach 19 通过 / 2 失败**（只出现 16 个页签、写按钮缺失）。复盘结论是**验收脚本自身两处缺陷**，而非视图缺陷：

1. 脚本用 `import('api.js?r=coach')` 做实例隔离，但 `ui.js` / `summergov.js` 内部是静态 `import './api.js'`（无 query），解析成**另一个未登录实例** → `store.me` 为空 → `can()` 恒 false → 带 `perm` 的 ⑩⑬ 页签与所有写按钮消失；
2. 按钮集合只在最后一次页签渲染后取样（切页签会 `clear()` 旧 DOM），只剩末个页签的按钮。

另外还踩到「默认营期没有联赛系列」导致依赖系列/场次的页签根本不发请求（等于没测），以及 harness 误用 `camp_id` 而后端读 `campId`。修完这四点是 **coach 24 / 0**。

| 身份 | 权限要点（`auth.js` 实测） | 应见页签 | 断言 | 结果 |
| --- | --- | --- | --- | --- |
| coach | `ms:*` + `camp:*` | 18 | 26 | 通过 |
| vice_president | `ms:read/manage/result` + `camp:read/signup/roster/fee` | 18 | 26 | 通过 |
| director | `ms:read/manage` + `camp:read/signup/fee/ops` | 18 | 26 | 通过 |
| member | `ms:read` + `camp:read/signup` + `ct:register` | 17（无 ⑬ 费用台账） | 25 | 通过 |
| observer | 仅 `ms:read` | 10（营期治理 8 个页签全隐） | 18 | 通过 |

合计 **121 项全绿**。按钮级显隐断言的口径全部对齐后端接口的 `requirePerm`（登记外出=`camp:signup`、新增排班=`camp:update`、写复盘=`ms:read`），因此 director 看不到「新增排班」、member 看得到「登记外出」都是正确结果，而不是缺陷。

### 11.22 派生一致性检查

| 检查 | 命令 | 实测结果 |
| --- | --- | --- |
| 接口清单 | `node test/dump-routes.js` | `data/routes.txt` **555 条**（GET 227 / POST 246 / PATCH 48 / DELETE 32 / PUT 2），`/api/ms/*` 48 条，`/api/camps|camp-*` 治理相关 129 条，重复 0 |
| MySQL DDL | `node test/mysql-ddl.js` + 逐表 `PRAGMA` 比对 | **117 张表 / 2033 个列定义 / 96 条索引**，`TEXT DEFAULT 0`、`括号不配对索引语句 0`，**逐表列数与运行库 0 处不符**（修 D-9 前有 40+ 张表丢列） |
| 功能差集 | 21 项 × 三方交叉（表存在 / 路由在清单内 / 页签已注册） | **21 项全部闭环，差集 0**（唯一缺口是 ③ 催办，已在本轮补接口与断言） |
| 全仓扫描 | 逐文件 `node --check` | **63 个 JS 文件语法全通过**（前端 ESM 先复制为 `.mjs` 再校验） |
| 字典与权限 | `src/core/dict.js` / `src/core/auth.js` 实测 | 字典键 **106** 个（本批 +24），权限点 **61** 个，角色 **8** 个 |
| 迁移与体量 | `src/migrations` / `src/seed/seed.js` | 迁移 8 个文件共 **1671** 行（`008_summer.sql` **456** 行、22 张新表、11 条 ALTER、41 条索引），`seed.js` **2051** 行 |

> 说明：同学交接信息里提到的 `prescan` 产物在本仓库并不存在（全仓按文件名检索无命中），因此本轮不声称做过该项，派生一致性以上表四项为准。仓库交付体量以 `git count-objects -vH` 与本机文件统计为准，不沿用外部机器的历史数字。

### 11.23 本轮测试环境（主题讨论 8「组队管理」批次）

| 项 | 实测值 |
| --- | --- |
| 运行环境 | Windows 11 本机（PowerShell 7）+ Node **v22.23.2** + `node:sqlite` |
| 冒烟库 | `backend/data/smoke.db`（每次运行重建，端口 5199） |
| 前端验收库 | 同上 `smoke.db`（`test/uismoke.js` 起 5299 服务，用同一份库，先跑冒烟再跑验收） |
| 演示库 | `backend/data/icpc.db`（`node src/seed/seed.js --force` 清空重灌，含 22.20 段 9 类组队演示数据） |
| 命令 | `node test/smoke.js`、`node test/uismoke.js all`、`node test/dump-routes.js`、`node test/mysql-ddl.js` |

### 11.24 全量冒烟：52 段 1132 项全绿（本批修 9 类缺陷）

`node test/smoke.js` 实测 **1132 通过 / 0 失败**（v1.6 为 1040，本批净增 **92 项**，即新增 [51]「能力评估 / 信息 / 申请 / 调整 / 档案」与 [52]「排名 / 资格 / 计划 / 退场清单」两段）。数据库在启动时重建，`/api/health` 报 `tables=130`。

本批抓出并修掉的 9 类真实缺陷（全部是「接口能跑、数据不对」的类型）：

| # | 现象 | 根因 | 修法 |
| --- | --- | --- | --- |
| D-1 | `db.insert` 报 `table team_rank has no column named updated_by` | 三张新表初版漏 `updated_by / updated_at / is_deleted`（`team_rank`、`team_qual_item` 连审计列都没有） | 补齐 DDL；演示库因表已存在，按 009 文件切 `CREATE TABLE` 段重建三表 |
| D-2 | `/teamgov/boundary` 报 `no such column: mp.team_id` | `qb_mock_paper` 只有 `task_id`，没有 `team_id` | 改为 `JOIN trn_task tk ON tk.id=mp.task_id ... tk.team_id=?` |
| D-3 | `/teamgov/profiles` 报 `object is not iterable` | `Object.fromEntries(items.reduce(...))` 的返回值不是键值对数组 | 直接返回 `items.reduce(...)` |
| D-4 | 同一学期出现两个 `enabled=1` 的能力模型 | `WHERE term_code IS ?` 在 `term=null` 时匹配不到任何行 | term 有值关同学期或 `term IS NULL`；term 为空关全部其它；POST 与 PATCH 同改 |
| D-5 | 评估 / 档案 / 排名查不到种子数据 | `teamgov` 用 `currentTerm()`（`2026-2027年度`），seed 用 `2026-2027秋季学期` | 新增 `teachingTerm()`：取 `trn_plan.status='running'` 的 `term_code`，取不到才回退 `currentTerm()`；seed 不动（改 seed 会回归 3 项） |
| D-6 | 排名榜只剩 2 队，资格名单随之失真 | `ranks/compute` 只取 `status IN ('active','forming')`，seed 队伍是 `confirmed` | 扩为 `('active','forming','confirmed')` |
| D-7 | 冒烟发起组队申请撞 40309 / 40308 | 种子已有 2 条在流程申请、候选人已在队 | 冒烟内实时算差集：`/teams` 的 active 成员 ∪ `/teamgov/applies` 的申请人，取不在其中的会员 |
| D-8 | `/teamgov/plans` 报 40359 候选不足 3 人 | 空闲会员没有已复核评估 | 调 `plans` 前对 3 名空闲会员 `evals/compute` + `review` |
| D-9 | 换队长用例没触发 40330（新队长非本队） | 测试数据 `newCaptainId: 3` 恰好是本队成员 | 改 `99999999`；同时给 `observer` 补 `team:read`（否则侧栏可见、接口全 403） |

前四项属「表结构与代码互不认账」，中间三项属「口径不一致」，后两项属「测试数据假设错误」——都不是靠重跑能过的，必须改代码或改数据。

### 11.25 前端渲染验收（`test/uismoke.js`，5 身份 181 项）

同一套零依赖 DOM 垫片起真实服务，登录后分别渲染 `#/teamgov` 并逐页签点击，断言①无「加载失败」②无未捕获异常③按钮级权限显隐：

| 身份 | 可见写入口 | 组队治理台积累通过项 | 结论 |
| --- | --- | --- | --- |
| coach | `team:update` + `team:rank` + `team:apply/approve` | 38 | 通过 |
| vice_president | `team:update/approve/rank` | 38 | 通过 |
| director | `team:read` 为主（无 update） | 38 | 通过 |
| member | `team:apply` | 37（「生成评估」隐藏） | 通过 |
| observer | 仅 `team:read` | 30（写入口全隐） | 通过 |

合计 **181 项全绿**（v1.6 的 121 项 + 本批 60 项）。三个写入口的断言直接对齐权限矩阵：`生成评估 === team:update`、`发起组队 === team:apply`、`计算排名 === team:rank`，因此 member 看不到评估按钮、observer 只剩只读页签都是正确结果。

### 11.26 派生一致性检查（本批）

| 检查 | 命令 | 实测结果 |
| --- | --- | --- |
| 接口清单 | `node test/dump-routes.js` | `data/routes.txt` **608 条**（v1.6 为 555，本批 +53，全部是 `/api/teamgov/*`），重复 0 |
| MySQL DDL | `node test/mysql-ddl.js` | **128 张表 / 110 条索引**，`TEXT DEFAULT 0` 为 0、括号不配对 0、`AUTO_INCREMENT 129 / PRIMARY KEY 129` |
| 运行库体量 | `/api/health` + `sqlite_master` | 业务表 **128**、含迁移表共 **130**、索引 **110**、模块 **27**、字典 **122 组** |
| 功能差集 | 8 项功能 + 1 个边界视图 × 五方（表 / 路由 / 页签 / 校验 / 断言） | 差集 **0**；FR-TEAM-005 按 14 楼意见降级为只读边界视图，不建训练表 |
| 权限与错误码 | `src/core/auth.js` / `src/modules/teamgov.js` | 权限点 **64 个（含 13 个通配）**、角色 8 个；teamgov 错误码 **69 个**（40292~40360，40291 预留） |
| 全仓语法 | 逐文件 `node --check`（前端 ESM 复制为 `.mjs`） | 全部通过（本批新增 `frontend/js/views/teamgov.js` 541 行） |

### 11.27 本轮测试环境（主题讨论 9「XCPC比赛管理」批次）

- 运行环境：Windows 11 本机，Node.js **v22.23.2**，`node:sqlite`（试验特性，启动有 ExperimentalWarning，不影响结果）。
- 演示库 `backend/data/icpc.db`：`node src/seed/seed.js --force` 重灌后 **141 张业务表 / 143 张含迁移表**，新增 `xc_` 13 表计数为 season 1 / net 2 / net_team 5 / net_score 3 / qualify 4 / site 2 / site_alloc 3 / prep 3 / track 2 / review 1 / archive 3 / info 4 / member_log 1。
- 冒烟库 `backend/data/smoke.db`：每次运行前删除重建，`smoke.js` 内部先跑 seed 再 bootstrap，端口 5199；前端验收端口 5299。
- 会话日志：`backend/data/` 下无临时脚本残留；本轮联调用 `test/probe-xcpc.mjs`（保留作接口形状探针，不参与 CI）。

### 11.28 全量冒烟：54 段 1197 项全绿（本批修 4 类缺陷）

| 编号 | 现象 | 根因 | 修法 |
| --- | --- | --- | --- |
| X-1 | `POST /xcpcgov/seasons` 报「赛季编码已存在」 | 编码默认值写成 `XCPC-${year}`，与 seed 的 `XCPC-2026` 撞车 | 改用 `db.nextCode('xc_season','code','XCPC-${year}-')` |
| X-2 | `POST /xcpcgov/qualifies/build` 500 `no such column: x.team_id` | `xc_net_score` 只存 `net_team_id`，查询里直接取了 `team_id` | join `xc_net_team` 取 `team_id`，并过滤 `is_deleted=0` |
| X-3 | 档案/资格/成绩 CSVs 导出报参数错误 | `core/http.csv(res, name, columns, rows)` 的第三参是 `{key,label}` 对象数组，初版传了字符串数组 | 加 `cols()` 包装，中文别名直接当 key/label |
| X-4 | 后端源码引用真实姓名导致冒烟红线 | seed 演示数据里写了真人姓名 | 改为 `林晓 / 周晨 / 陈一` 等化名，全仓 `grep` 为 0 |

另有两处**用例自身**的修正（不是产品缺陷）：人员变更用例原先排在违规登记之后，被「有违规需线下复核」拦下，调整顺序后补一条 40392 反证；「容量已满」断言原先打在 `POST /allocs`（只填报志愿、不占容量）上，改为对 `/allocs/:id/alloc` 断言 40384。

### 11.29 前端渲染验收（`test/uismoke.js`，5 身份 251 项）

| 身份 | 通过 | 说明 |
| --- | --- | --- |
| coach | 52 | `xc:*`，8 个页签全开，写入口全可见 |
| vice_president | 52 | 10 个 `xc:` 点，除「新建赛季」外的业务入口均可见 |
| director | 52 | 6 个 `xc:` 点，无发布/导出入口 |
| member | 51 | 仅 `xc:read`，8 个页签可看、写入口全隐 |
| observer | 44 | 仅 `xc:read`，同上且少若干只读入口 |

断言口径：每个页签渲染后 `allText` 不含「加载失败：」、`unhandledRejection` 为 0；并按 `api.can()` 反证「新建预选赛 / 一键分配 / 归档记录 / 发布信息」四个写入口的显隐。

### 11.30 派生一致性检查（本批）

| 检查 | 命令 | 实测结果 |
| --- | --- | --- |
| 接口清单 | `node test/dump-routes.js` | `data/routes.txt` **664 条**（v1.7 为 608，本批 +57，其中 `/api/xcpcgov/*` 57 条），`xcpcgov` 模块路由 57 |
| MySQL DDL | `node test/mysql-ddl.js` | **141 张表 / 130 条索引**，`TEXT DEFAULT 0` 为 0、括号不配对 0、`AUTO_INCREMENT 142 / PRIMARY KEY 142` |
| 运行库体量 | `/api/health` | 含迁移表 **143**、业务表 **141**、索引 **130**、模块 **28**、字典 **143 组** |
| 功能差集 | 8 项功能 + 1 个边界视图 × 五方（表 / 路由 / 页签 / 校验 / 断言） | 差集 **0**；边界视图不建第二套表 |
| 权限与错误码 | `src/core/auth.js` / `src/modules/xcpcgov.js` | 权限点新增 13 个 `xc:` 点；错误码 **40361~40392**（连续 32 个，无空号） |
| 全仓语法 | 逐文件 `node --check`（前端 ESM 复制为 `.mjs`） | 全部通过（本批新增 `frontend/js/views/xcpcgov.js`） |

---

### 11.31 本轮测试环境与全量回归（主题讨论 10「性格与协作偏好」批次）

- 演示库：先删 `backend/data/icpc.db`，再 `node src/seed/seed.js --force` 重建，**165 张业务表 / 177 组字典**；本批新增 `rec_` 11 表计数为 rule 5 / profile 4 / weak 5 / wrong 12 / batch 2 / item 5 / path 1 / path_stage 3 / review 1 / exam 2 / exam_member 8。
- 全量冒烟 `node test/smoke.js`：**56 段 1246 项，0 失败**（本批净增 49 项：[55] 25 项、[56] 24 项）。
- 前端验收 `node test/uismoke.js all`：**5 身份 316 项全绿**（65/65/65/64/57），mbtigov 每角色 13 项（7 页签渲染 + 量表/导出/通知/规则 4 条权限显隐反证）。
- 派生：`node test/dump-routes.js` → **717 条**（`mbtigov` 52）；`node test/mysql-ddl.js` → **154 表 / 149 索引**。

**本批修 7 类缺陷（全部已修）**

| 编号 | 现象 | 根因 | 修复 |
| --- | --- | --- | --- |
| M-1 | seed 首跑报 `table mb_profile_log has no column named updated_by` | 新表只写了 `created_by/created_at`，而 `db.insert` 会自动补 5 个审计列 | 给 `mb_profile_log`、`mb_answer` 补 `updated_by/updated_at`，给 `mb_pair` 补 `created_by/updated_by` |
| M-2 | 补完审计列仍报 `no column named is_deleted` | 同上，删除标记也是自动补的 | 三张表统一补 `is_deleted INTEGER NOT NULL DEFAULT 0` |
| M-3 | 改完 011 重跑 `--force` 仍报同一列不存在 | `--force` 只清数据，`schema_migrations` 已记录 011，不会重放建表 | 删 `data/icpc.db` 后重建；这条已写进第 9 节维护约定 |
| M-4 | `GET /results/:id` 与结果 CSV 报 `no such column: scored_at` | `scored_at` 在 `mb_test` 上，`mb_result` 只有 `created_at` | 结果历史与导出统一用 `r.created_at`，不再假定结果表有评分时间 |
| M-5 | 团队详情、完成率、完成率 CSV 三处 500：`no such column: m.member_no` | 误把学号列写成 `member_no` | 全量改为 `student_no`（与主题 1 一致） |
| M-6 | `POST /notices/:id/send` 报 `no such column: status` | 漏改一处不带别名的 `mem_member.status` | 改为 `member_status`，并全仓复查 `m.status` 残留为 0 |
| M-7 | `PUT /rules` 用 0.9/0.1 未被拒 | 是用例写错：0.1 本来就没超 0.4；0.9 触发的是「和为 1」以外的另一条规则 | 用例改为 0.5/0.5 断言 40432；另补 0.7/0.3 通过用例 |

### 11.32 派生一致性检查（本批）

| 项 | 命令 | 结果 | 与文档核对 |
| --- | --- | --- | --- |
| 接口清单 | `node test/dump-routes.js` | `data/routes.txt` **717 条**（v1.8 为 664，本批 +53，其中 `/api/mbtigov/*` 52 条），`mbtigov` 模块路由 52 | 第 7 节、根 README、12.1 表一致 |
| MySQL DDL | `node test/mysql-ddl.js` | **154 张表 / 149 条索引**，`TEXT DEFAULT 0` 为 0、括号不配对 0、`AUTO_INCREMENT` 与 `PRIMARY KEY` 均 155 | 与 `/api/health` 154 表一致 |
| 运行库体量 | `/api/health` | 业务表 **154**、索引 **149**、模块 **29**、字典 **160 组** | 12.1 表 v1.9 行的规模列一致 |
| 权限与错误码 | `src/core/auth.js` / `src/modules/mbtigov.js` | 权限点新增 9 个 `mb:` 点（read/write/assess/profile/team/notify/export/admin + 通配 `mb:*`）；错误码 **40393~40432**（实测 40 个，连续无空号） | 第 5 节错误码表、[55]/[56] 段按码逐条断言 |

### 11.33 本轮测试环境与全量回归（主题讨论 11「个性化训练推荐」批次）

- 环境：Windows 11 本机（LYLPC），PowerShell 5.1，Node 22.23.2；数据目录 `backend/data`，演示库重建后 `icpc.db` 165 张业务表。
- 演示库：先删 `backend/data/icpc.db`，再 `node src/seed/seed.js --force` 重建，**165 张业务表 / 177 组字典**；新增 `rec_` 11 表计数为 rule 5 / profile 4 / weak 5 / wrong 12 / batch 2 / item 5 / path 1 / path_stage 3 / review 1 / exam 2 / exam_member 8。
- 全量冒烟 `node test/smoke.js`：**57 段 1311 项，0 失败**（本批净增 65 项：[57] 26 项、[58] 39 项）。
- 前端验收 `node test/uismoke.js all`：**5 身份 391 项全绿**（80/80/80/79/72），recgov 每角色 15 项（7 页签渲染 + 生成题单/重算画像/新建路径/新建测评/导出/登记错题 6 条权限显隐反证）。
- 派生：`node test/dump-routes.js` → **774 条**（`recgov` 57）；`node test/mysql-ddl.js` → **165 表 / 165 索引**。
- 本批修 3 类缺陷（探测 `_probe_rec.mjs` 抓出）：R-1 `items/feedback` 与 `items/skip` 用 `rec:write` 导致队员无法反馈自己的推荐（改 `rec:do`，保留 `assertMemberVisible` 数据范围）；R-2 `replace` 在候选池耗尽时直接 40451（保留明确报错，冒烟断言兼容 40451 与成功两种合法结果）；R-3 `reviews/generate` 的 before 取 `profiles[0]`，只有一版画像时前后同值会误判（改为按 `version_no` 取最后两版）。另调整两处口径：薄弱点「会但慢」加掌握度 ≥30 门槛，避免 0 掌握度的知识点被重复计入；单人打开上限 8 条在重算后自动收口。

### 11.34 派生一致性检查（本批）

| 项 | 命令 | 结果 | 与文档核对 |
| --- | --- | --- | --- |
| 接口清单 | `node test/dump-routes.js` | `data/routes.txt` **774 条**（v1.9 为 717，本批 +57，全部为 `/api/recgov/*`），`recgov` 模块路由 57 | 第 7 节、根 README、12.1 表一致 |
| MySQL DDL | `node test/mysql-ddl.js` | **165 张表 / 165 条索引**，`TEXT DEFAULT 0` 为 0、括号不配对 0、`AUTO_INCREMENT` 与 `PRIMARY KEY` 均 166 | 与 `/api/health`（业务表 165）一致 |
| 运行库体量 | `/api/health` | 表计数 **167**（含 sqlite 内部表与迁移表，业务表 **165**）、索引 **165**、模块 **30**、字典 **177 组** | 12.1 表 v1.10 行的规模列一致 |
| 权限与错误码 | `src/core/auth.js` / `src/modules/recgov.js` | 权限点新增 8 个 `rec:` 点（read/write/do/recommend/audit/exam/export + 通配 `rec:*`）；错误码 **40433~40472**（实测 40 个，连续无空号） | 第 5 节错误码表、[57]/[58] 段按码逐条断言 |

---

### 11.35 本轮测试环境与全量回归（v1.11 自动生成训练计划 + 表关系检查 + 答辩材料批次）

- 环境：Windows 本机、Node 22.23.2（`node:sqlite` 属实验特性，输出里的 `ExperimentalWarning` 是正常噪声）；冒烟用独立库 `data/smoke.db` + 端口 5199（`spawnSync` 重新 seed），前端验收 5299 分身份起独立进程，5178 是演示服务（本批未占用，避免与用户自己的 `npm start` 抢端口）。
- **结构变更必须删库重建**：`npm run reset` 后迁移 001~013 全量应用。旧库缺 `trn_plan.source / basis_json / reviewed_by / reviewed_at / review_note` 五列，直接跑自动生成会在 insert 时报「no such column」；按 12.4 规则 9 新开 `013_plan_auto.sql`，没有回头改任何旧迁移。
- 全量冒烟 `node test/smoke.js`：**58 段 1332 项，0 失败**（1311 → 1332，本批净增 21 项，全部落在新增的 [59] 段）。
- 前端验收 `node test/uismoke.js all`：**5 身份 406 项全绿**（83/83/83/82/75），每身份新增 3 项：「按薄弱点自动生成草稿」与「+ 新建」按 `trn:create` 显隐、计划列表「来源」列渲染。
- 表关系检查 `node test/schema-relations.js`：**128 条有证据关系 / 悬空引用 0**，退出码 0；故意把一条关系的父行删掉再跑，脚本以退出码 1 报出悬空，可挂进回归。
- 派生：`node test/dump-routes.js` → **776 条**（training 域 79 条）；`node test/mysql-ddl.js` → **165 表 / 166 索引**（本批只加列 + 1 条索引，未加表）；`node test/schema-relations.js --write` → `data/relations.txt` + `data/relations-er.md`。
- 结构自检：全仓 JS `node --check` 逐文件通过；新增代码未使用任何外部依赖（`backend/node_modules` 里依旧没有 `better-sqlite3`，服务照常起，见 4.15 与 docs 第 5 节）。

### 11.36 派生一致性检查（v1.11）

| 项 | 命令 | 结果 | 与文档口径 |
| --- | --- | --- | --- |
| 接口清单 | `node test/dump-routes.js` | `data/routes.txt` **776 条**（v1.10 为 774，本批 +2：`POST /api/training/plans/generate`、`POST /api/training/plans/:id/confirm`） | 与第 5 节统计、12.1 规模列一致 |
| DDL | `ICPC_DB=<新建的库> node test/mysql-ddl.js` | **165 CREATE TABLE / 166 索引 / `TEXT DEFAULT` 0 / 括号不配对 0**；`trn_plan` 的 `source` / `basis_json` / `reviewed_by` / `reviewed_at` / `review_note` 五列与 `idx_plan_source` 已同步导出 | 第 4 节「165 张业务表」不变，索引 **165 → 166** |
| 表关系 | `node test/schema-relations.js --write` | 表 166（业务 165）｜`*_id` 列 328｜有证据关系 128｜仅命名约定 196｜多态 4｜一列多目标 1（`xc_site_alloc.site_id`）｜**悬空 0** | 第 4 节「无数据库级外键」条已补指向 `data/relations.txt` |
| 字典 | `node -p "Object.keys(require('./src/core/dict').DICTS).length"` | **178 组**（v1.10 为 177，新增 `trn_plan_source`：手动创建 / 自动生成） | 冒烟 [59] 有断言，`/api/meta/dicts` 同源 |
| 运行库 | `GET /api/health` | 表计数 **167**（业务 165 + 迁移台账 + sqlite 内部表）、模块 **30**、字典 **178 组** | 冒烟 [1] 与 [59] |


### 11.37 本轮测试环境与全量回归（v1.12 实操反馈第三轮：点了没反应 / 生成不了 / 知识树没展现）

- 环境：Windows 本机、Node 22.23.2；**本轮全部改前端，后端零改动**，所以验收入口从「接口对不对」换成「真实浏览器里点了有没有反馈」。演示服务用用户自己起的 `http://127.0.0.1:5178`（PID 27004，库已在迁移 013），静态目录实时读盘，改完 `frontend/js` 刷新即可生效，不需要重启、也没有跑 `npm run reset`。
- 取证方式（记下来，下次同类问题少走弯路）：`frontend/_probe*.html` 这类同源 iframe 探针页把整套 SPA 装进 iframe，逐路由改 `contentWindow.location.hash`，抓 `unhandledrejection` / `console.error` / `#toast-root` 变化 / DOM 结构，再 `sendBeacon` 回本地一次性收集器（Edge headless 的 `--dump-dom` 在这台机器输出 0 字节，只能走回传；`--screenshot` 必须给绝对路径）。探针与收集器都是临时文件，**跑完即删，不进仓库**（本轮 10 个已删）。
- 关键教训一：**同一份探针结果不可信过一次带刷新的点击**。第一版探针点了「重算本人画像」，该按钮的 handler 里带 `location.reload()`，页面一刷，我握着的 `contentWindow` / 元素引用全部失效，后面每个页面读到的都是同一份旧快照——看起来像「所有按钮都没反应」，实际是探针自己瞎了。改成软刷新之后再点，才拿到真实结果。
- 关键教训二：`formModal` 不认函数型 `fields`，而全站 23 处按 `fields: async () => [...]` 写，弹窗渲染成空白。这类缺陷**冒烟测不出来**（后端全对）、**uismoke 也测不出来**（垫片不跑真实点击），只有真实浏览器点进去才发现。
- 全量冒烟 `node test/smoke.js`：**58 段 1332 项，0 失败**（与 v1.11 同口径，本批未改后端）。
- 前端验收 `node test/uismoke.js all`：**5 身份 421 项全绿**（98/83/83/82/75）。coach 段比 v1.11 多 15 项，全部是「源码级守护」，把本轮四类问题钉死：`softRefresh` 存在且实现安全、`formModal` 允许函数 fields、视图目录 `location.reload(` 残留 0、用到 `softRefresh` 的 7 个文件都已命名导入、调用点 ≥40、复盘与两处个人规划的知识点均为知识树多选、提交前 `.map(Number)`、知识树 `depth/tw/toggle('off')` 与 CSS 缩进引导线在位、画像页 `loading.remove()` 且不再出现 `clear(box);`、全 0 画像提示在位。
- 真实浏览器复验（本轮的验收主体，逐条实测值见第 8 节 v1.12 段）：复盘弹窗字段 0 → 10（含 57 个知识点勾选项）、画像页切到会员 id=1（张三，`solved=199 / avg=52.3 / 48 轴`）雷达图正常张开、知识树折叠 `block → none → block`、新建知识点后不刷新即出现在树上（57 → 58，测试数据已清理，回到 57 / 其中停用 2）。
- 派生值别当常量背：张三的平均掌握度是实时聚合出来的，同一份代码在**刚 `npm run reset` 的干净库**里算出 **45.2**，在开发机这份跑过额外答题流水的库里是 **52.3**；雷达轴数 48、`solved=199`、`rating=1960` 两处一致。答辩现场报数以当场查到的值为准。
- 派生一致性：`data/routes.txt` 仍 **776 条**、`sql/schema-mysql.sql` 仍 **165 表 / 166 索引**、字典 **178 组**、`/api/health` 表计数 **167** / 模块 **30** —— 本批未动后端与迁移，派生物无需重导。
- 结构自检：`frontend/js` 与 `frontend/js/views` 全部文件 `node --check` 通过；`css/app.css` 追加 256 行末尾的 `.tree .tw / .nm / .sub / .off` 规则，未删除任何既有规则。

### 11.38 派生一致性检查（v1.12）

| 项 | 命令 | 结果 | 说明 |
| --- | --- | --- | --- |
| 冒烟 | `node test/smoke.js`（端口 5199，库 `data/smoke.db`） | **1332 项 / 0 失败** | 后端零改动，数字与 v1.11 一致 |
| 前端 | `node test/uismoke.js all`（每身份独立进程，端口 5299） | **421 项 / 0 失败**（98/83/83/82/75） | 比 v1.11 的 406 多 15 项，均为本批源码守护 |
| 接口 | `node test/dump-routes.js` | `data/routes.txt` **776 条** | 未变 |
| DDL | `node test/mysql-ddl.js` | **165 表 / 166 索引** | 未变（演示库已到 013，可直接跑，不需要 `ICPC_DB`） |
| 浏览器 | Edge headless 探针 + 截图 | 38 路由零报错；四类缺陷修复逐项可见 | 探针文件用完即删，不进仓库 |

## 12. 修改更新记录（按功能板块）

仓库自 v1.4.1 起挂远端 `https://github.com/sj356/icpc`（提交作者用 GitHub noreply 邮箱，不用个人真实邮箱），但**改动仍以「功能板块」为台账单位登记**——每个板块写清**交付了什么、本轮改了什么、动了哪些文件、接口与字段有什么变化、怎么验的**，便于按功能追问而不是按文件翻找或按 commit 逐条比对。讨论区编号（①~⑮）沿用 4.7 节对照表，非 XCPC 报名域 ①~⑩ 沿用 4.9 节。规模列凡未实测的一律写「—」，不做推算。

### 12.1 版本总表

| 版本 | 日期 | 需求来源 | 本次交付内容 | 规模（接口 / 表 / 页面 / 冒烟） | 验证方式 |
| --- | --- | --- | --- | --- | --- |
| v1.0 | 2026-11-30 | 主题讨论 1「ICPC 协会管理功能」+ 老师功能表 FR-MEM-001~008 | 系统底座（鉴权/字典/审计/通知/报表）、会员与会籍、招新 8 节点、异动申诉、组织架构、考核综测、题库与训练基础盘、集训/组队/赛事、能力画像；`001_init.sql` 建主体 49 表 | 49 表起步（主体建表），接口与页面数当时未留档 | 冒烟全绿 + `#/dashboard` 体检 |
| v1.1 | 2026-11-30 | 主题讨论 2「知识点题库管理子系统」47 条回复 | P0/P1 十条：难度校准、版本与回滚、错题本、收藏题单、知识点停用/合并/拆分、前置依赖与学习路径、测试用例、组卷与模拟赛封榜、纠错工单、常用检索；新增 `wrongbook/mockpaper/feedback` 三模块与 `002_qb_ext.sql`，前端 `library.js` 五个页面 | +9 表（累计 58）、新增 61 条接口、共 27 个页面、冒烟 215 项 | 冒烟 + 接口形状探针 |
| v1.2 | 2026-11-30 | 主题讨论 3「训练管理子系统」49 条回复 | 12 项：阶段管理、落后预警、补卡审批、训练复盘、模板与定时下发、个人周规划、训练梯队、资源库、积分权重、时长与内容统计、队伍合练看板、观察期转正；新增 `stage/alert/review/resource` 四模块与 `003_trn_ext.sql`，前端 `trngov.js`（`#/trngov` + `#/mygrowth`） | 298 / 67 / 29 / 353 | 冒烟 13 段新增 138 项 |
| v1.3 | 2026-12-01 | 主题讨论 4「寒假集训管理」50 条回复 | **15 项集训治理功能全部落地**：新增 `004_camp_ext.sql`（8 表 + 21 列 + 10 索引）、`campgov/campsup/camplan` 三模块共 57 条接口、报表新增 `camp_report`/`camp_archive`、字典新增 12 组、seed 第 20 段、冒烟 [30]~[44] 段、前端 `campgov.js`（`#/campgov` 15 页签 + `#/mycamp`）；另修 8 个缺陷（见 11.3 第 1~8 条） | **355 / 75 / 31 / 477** | 冒烟 44 段全绿 + 浏览器双视角渲染验收 |
| **v1.3.1** | **2026-12-01（同日下午）** | **验收边界追问（三条）+ 浏览器实操中发现的问题** | **边界修复批次**：未开营营期不再误判缺勤（含看板配色空转）、物资台账补齐归还/换发/报损三动作并新增 2 条接口与 1 组字典、签到码下发与核销口径统一（40153）、学员端三处渲染与回包缺陷、缺交天数口径按已过去天数；写链路在隔离库完成 ②③⑨ 实操；文档第 11 节数字与台账同步、第 12 节改为按功能板块 | **357 / 75 / 31 / 503** | **冒烟 [44] 扩到 6 项 + 新增 [45] 段 24 项，全绿；隔离服务 + 临时库真实点击（见 11.4.2）** |
| **v1.4** | **2026-12-01（晚）** | **主题讨论 5「校赛管理」49 条回复（含老师点评与打分）** | **11 项赛事治理全部落地**：新增 `005_contest_ext.sql`（14 表 + 7 列）、`contestgov.js` 约 60 条接口、字典 19 组、`seed.js` 13b 段演示数据、冒烟第 [46] 段 61 项、前端 `contestgov.js` 12 页签并注册菜单；错误码统一迁到 40170~40204；另修 10 处缺陷（见 11.8） | **415 / 89 / 32 / 564** | **冒烟 46 段全绿（503 → 564，0 失败）；jsdom 12 页签渲染全部通过（见 11.9）** |
| **v1.4.1** | **2026-12-01（深夜）** | **要求对 v1.4「再检查一遍」——不看冒烟是否复跑，而是看功能是否真能用** | **端到端复检批次**：以「从零建一场校赛」的 15 分节全链路脚本复检 11 项（**128 项断言全绿**），抓出 **9 类真实缺陷并全部修掉**——① `slot` 无字典无校验（补 `ct_role_slot`，字典 72 → **73 组**）② `uq_ctrole` 唯一键漏 `slot`（改 005 + 新增 **`006_ct_role_slot.sql`**）③ 批量排班吞错误（回包补 `errors[]`）④ **整卷封存自锁**（白名单补 `sealed/published`，新增 `seal-all` / `unseal-all`）⑤ **题面只是假脱敏**（四字段置 null + 删「开赛即放开」旁路）⑥ 异议缺最小信息量与去重（**40205/40206/40207**）⑦ **签到码可替全班签到**（**40313** + 更正分支记 `CHECKIN_FIX` + 状态过字典）⑧ 出勤率算出 **133.3%**（抽 `checkinStats()` 统一口径，非报名单列 `outside`）⑨ **学员侧无任何入口**（新增第 13 页签「⑬ 我的赛事」）；另修跨模块两处：`ui.js` 的 `formModal` 支持 `desc`（救回全站 30+ 处静默失效的说明文字）、三处手填会员 ID 改下拉；补 **`vp / 123456`** 副会长演示账号（否则其 4 条赛事权限根本没法演示）；40176 / 40177 拆分避免一码两义；全链路固化为冒烟 **第 [47] 段** | **417 / 89 / 32 / 670** | **全量冒烟 47 段 670 通过 / 0 失败（564 → 670）；端到端链 128/128；jsdom 以 `coach` + `member` 双身份点完 13 页签无「加载失败」；`formModal desc` 单元验证；MySQL DDL 镜像重导后含 1 条合法函数索引** |

| **v1.5** | **2026-12-01（次日）** | **主题讨论 6「非 XCPC 比赛报名管理」41 条回复 + 老师需求表 FR-NXC-001~006** | **老师给的 6 条 FR 不按比赛名字拆功能，改造成「一套通用报名 + 每份赛事配置」并落成 10 项**：新增 `007_nxc.sql`（6 表 + 17 列 + 9 索引）、`core/regflow.js` 公共报名流、`contestnxc.js` 模块 **33 条接口**、字典 **9 组 / 24 项**、新增 `ct:form / ct:trip / ct:notice` 三个权限点、错误码 **40208~40232**、业务规则 **45~54**、`seed.js` 20.16 段演示数据（蓝桥杯改造成配置化示范赛，新增天梯赛 / 码蹄杯）、冒烟 **[48] 段 109 处断言**、前端 `nxcgov.js`（`#/nxcgov` 10 页签）；**报名与审核没有新开第二套入口**——`POST /contests/:id/register` 与 `approve` 改为调用 `regflow`；另修 9 项缺陷（见 11.16），其中 2 项高危：**事务嵌套导致撤回报名 500**、**赛事详情/报名列表透传裸 `form_data` 导致身份证号明文外泄** | **450 / 95 / 33 / 780** | **冒烟 48 段 780 通过 / 0 失败（670 → 780）；本批专项探针 76 项全绿（首跑 58/15）；jsdom 双身份点完 10 页签 0 错误；`routes.txt` 450 条、`schema-mysql.sql` 95 表 / 55 索引、`/api/health` 97 表、字典 82 组，四项机器产物与文档逐项核对** |
| **v1.6** | **2026-12-02** | **主题讨论 7「暑假集训管理」51 条回复 + 老师功能表 FR-SUM-001~008** | **8 条 FR 展开为 21 项，分两个域落地**：`008_summer.sql`（**22 张新表 = `ms_` 9 + `camp_` 13，另 11 条 ALTER 增列、41 条索引**）、`msleague.js`（**1311 行 / 48 条接口**）、`campops.js`（**1617 行 / 129 条 camp 域接口**）、字典新增 **24 组**、错误码 **40233~40290（实测 51 个，7 个预留）**、`seed.js` 1780 行起 ms 域 + 2011 行起每日一报、冒烟 **[49]/[50] 两段**、前端 `summergov.js`（**1636 行 / `#/summergov` 18 页签 + 营期→系列→场次三级选择器**）；**成绩导入不新开第二套录入入口**（人工 + CSV 双模式同写 `ms_result`，批次可回滚），**补题不另建题单表**（`ms_makeup` 是 `ms_solve` 的投影）；本轮修 **11 类缺陷**（见 11.20），其中影响数据正确性最大的四项：日期假值能落库、CSV 导入清空题目标题导致补题同步错题本永久失效、`hhmm()` 吃 ISO 串把外出时间污染成 `"2026-"`、MySQL DDL 生成器吞掉行注释后的整列；**另补齐 ③ 报名截止催办这一处真实功能差集**（新接口 + 10 项断言） | **555 / 117 / 34 / 1040** | **冒烟 50 段 1040 通过 / 0 失败（接手 867/9 且末尾崩溃 → 1030/0 → 1040/0）；`test/uismoke.js` 零依赖垫片起真实服务，5 身份 121 项全绿；`routes.txt` 555 条、`schema-mysql.sql` 117 表 / 2033 列 / 96 索引且逐表列数与运行库 0 处不符；21 项功能按「表 / 路由 / 页签 / 校验 / 断言」五方核对差集为 0；全仓 63 个 JS 文件 `node --check` 全通过** |
| **v1.7** | **2026-12-02（当日）** | **主题讨论 8「组队管理」38 条回复 + 老师功能表 FR-TEAM-001~007** | **7 条 FR 收敛为 8 项功能 + 1 个只读边界视图**：`009_team.sql`（**11 张新表 + 17 列 ALTER + 18 条索引**）、`teamgov.js`（**1561 行 / 53 条接口**）、字典新增 **16 组**（106 → 122）、权限点新增 `team:read/create/update/approve/rank/apply` 并给 `observer` 补 `team:read`、错误码 **40291~40360（实测 69 个，40291 预留）**、`seed.js` 22.20 段 9 类演示数据（评估模型 1 / 评估 17 / 信息 17 / 申请 2 + 确认 5 / 调整 3 / 档案 2 / 排名批次 1 + 排名 7 / 资格 1 + 名单 7）、冒烟 **[51]/[52] 两段净增 92 项**、前端 `teamgov.js`（**541 行 / `#/teamgov` 7 页签**）并注册菜单「组队治理台」；**按 14 楼意见剔除 FR-TEAM-005**（训练/模拟赛/签到全部复用 `trn_`/`camp_`/`ms_`，只留 `/teamgov/boundary` 只读聚合），**性格匹配 / 默契度 / AI 推荐暂缓二期**；本轮修 **9 类缺陷**（见 11.24），其中 D-5 学期口径错位（`2026-2027年度` vs `2026-2027秋季学期`）会让评估/档案/排名全部查空、D-6 队伍状态漏 `confirmed` 会让排名榜只剩 2 队 | **608 / 128 / 35 / 1132** | **冒烟 52 段 1132 通过 / 0 失败（1040 → 1132）；`uismoke.js` 5 身份 181 项全绿（38/38/38/37/30）；`routes.txt` 608 条（teamgov 53）、`schema-mysql.sql` 128 表 / 110 索引、`/api/health` 130 表、字典 122 组、模块 27 个；8 项功能 + 1 边界视图按五方核对差集 0；全仓 JS `node --check` 全通过** |
| **v1.8** | **2026-12-02（当日）** | **主题讨论 9「XCPC比赛管理」52 条回复 + 老师功能表 FR-XCPC-001~007** | **7 条 FR 全部保留并改名，收敛为 8 项功能 + 1 个只读边界视图**：`010_xcpc.sql`（**13 张新表 + 18 条索引**）、`xcpcgov.js`（**57 条接口**）、字典新增 **21 组**（122 → 143）、权限点新增 `xc:read/write/review/qualify/site/prep/track/archive/publish/export` 与人员变更（`xc:*` 给 president/coach，副会长 10 点、部长 6 点、队长 `read+prep`、会员/观察员 `read`）、错误码 **40361~40392（实测 32 个，连续无空号）**、`seed.js` 22.30 段 7 类演示数据（赛季 1 / 预选赛 2 + 报名 5 / 成绩 3 / 资格 4 / 赛站 2 + 分配 3 / 准备 3 / 跟踪 2 + 复盘 1 / 档案 3 / 信息 4 / 变更 1）、冒烟 **[53]/[54] 两段净增 65 项**、前端 `xcpcgov.js`（**8 页签**）并注册菜单「XCPC 赛事管理」；**外部 OJ 抓取 / 签证 / 报销审批 / 大屏 / AI 预测 / 直播 / 社区 / 自动分配最优算法一律二期**；本轮修 **4 类缺陷**（见 11.28），其中 X-2 成绩表无 `team_id` 会让资格生成整段 500、X-3 CSV 参数顺序会让三条导出全挂 | **608 / 128 / 35 / 1132** | **冒烟 54 段 1197 通过 / 0 失败（1132 → 1197）；`uismoke.js` 5 身份 251 项全绿（52/52/52/51/44）；`routes.txt` 664 条（xcpcgov 57）、`schema-mysql.sql` 141 表 / 130 索引、`/api/health` 143 表、字典 143 组、模块 28 个；8 项功能 + 1 边界视图按五方核对差集 0；全仓 JS `node --check` 全通过** |
| **v1.9** | **2026-12-02（当日）** | **主题讨论 10「MBTI 管理」44 条回复** | **按 11/19/32 楼整体降级命名为「性格与协作偏好管理」，三块收敛为 8 项功能 + 1 个只读边界视图**：`011_mbti.sql`（**13 张新表 + 15 条索引**）、`mbtigov.js`（**52 条接口**）、字典新增 **17 组**（143 → 160）、权限点新增 `mb:read/write/assess/profile/team/notify/export/admin`（president/coach 全量、副会长 7、部长 5、队长 read+team、会员/观察员 read）、错误码 **40393~40432（实测 40 个，连续无空号）**、`seed.js` 22.31 段（16 题演示量表 + 6 份同意 + 4 条测评 + 3 条结果 + 3 份档案 + 3 条档案版本 + 1 个队伍画像 + 3 对配对 + 4 条反馈 + 2 条通知 + 1 条规则）、冒烟 **[55]/[56] 两段净增 49 项**、前端 `mbtigov.js`（**7 页签**）并注册菜单「性格与协作偏好」；**AI 自动匹配 / 情绪预测 / 性格-成绩相关性 / 性格课程 / 大五人格 / 跨队伍对比 / 职业建议 / 强制测评一律二期**；本轮修 **7 类缺陷**（见 11.31），其中 M-1~M-3 是审计列与迁移重放、M-4~M-6 是列名错位（`scored_at` / `student_no` / `member_status`） | **717 / 154 / 37 / 1246** | **冒烟 56 段 1246 通过 / 0 失败（1197 → 1246）；`uismoke.js` 5 身份 316 项全绿（65/65/65/64/57）；`routes.txt` 717 条（mbtigov 52）、`schema-mysql.sql` 154 表 / 149 索引、`/api/health` 154 表、字典 160 组、模块 29 个；8 项功能 + 1 边界视图按五方核对差集 0；全仓 JS `node --check` 全通过** |

| **v1.10** | **2026-12-02（当日）** | **主题讨论 11「个性化训练推荐」46 条回复** | **四条主链保留、推荐一律规则化，收敛为 8 项功能 + 1 个只读边界视图**：`012_rec.sql`（**11 张新表 + 16 条索引**）、`recgov.js`（**57 条接口**）、字典新增 **17 组**（160 → 177）、权限点新增 `rec:read/write/do/recommend/audit/exam/export`（president/coach 全量、副会长 6、部长 4、队长 `read+do`、会员 `read+do`、观察员 `read`）、错误码 **40433~40472（实测 40 个，连续无空号）**、`seed.js` 22.32 段（规则 5 / 画像 4 / 薄弱点 5 / 错题 12 / 题单 2 + 明细 5 / 路径 1 + 阶段 3 / 复盘 1 / 测评 2 + 成员 8）、冒烟 **[57]/[58] 两段净增 65 项**、前端 `recgov.js`（**7 页签**）并注册菜单「个性化训练推荐」；**深度学习推荐 / 全自动路径 / AI 一对一答疑 / 效果预测 / 习惯分析 / 社交排名 / 自动生成资料 / 跨届预测一律二期**；与既有 `profile.js` 不建第二套，复用 `computeMastery` 并回写 `pf_capability`；本轮修 **3 类缺陷**（见 11.33：R-1 反馈权限、R-2 换题空池、R-3 复盘前后同值） | **774 / 165 / 38 / 1311** | **冒烟 57 段 1311 通过 / 0 失败（1246 → 1311）；`uismoke.js` 5 身份 391 项全绿（80/80/80/79/72）；`routes.txt` 774 条（recgov 57）、`schema-mysql.sql` 165 表 / 165 索引、`/api/health` 167（业务表 165）、字典 177 组、模块 30 个；8 项功能 + 1 边界视图按五方核对差集 0；全仓 JS `node --check` 全通过** |
| **v1.10.1** | **2026-12-02（当日，实操演示后）** | **不是新需求，是浏览器实操暴露的两件事：① 演示时「输完账号点登录没反应」②「登录页太丑」** | **登录页与外壳样式重构批次（纯前端，接口与数据零改动）**：根因是 `frontend/index.html` 用的类名（`.login` / `.login-card` / `.login-sub` / `.side-brand` / `.user-card` / `.spacer` / `.dot`）与 `frontend/css/app.css` 里真实定义的类名（`.login-wrap` / `.login-box` / `.login-brand` / `.side-head` / `.side-foot` / `.top-right` / `.badge-dot`）长期错位，登录页与主外壳的样式基本没命中，浏览器只渲染出裸 input + 一条蓝色按钮；历史上冒烟与 `uismoke.js` 都只验「JS 渲染出的 DOM 与权限显隐」，不验 CSS，所以一直没被发现。**本轮改动**：`index.html` 登录页整块重写（左深色品牌区：标题 + 一句话副标 + 四组能力清单 + 底部四格规模；右登录区：账号密码 + 主按钮 + 错误提示 + **7 个演示账号胶囊，点一下自动填充账密** + 角色看什么的提示），窄屏 ≤900px 自动退化成单列；外壳类名全部改成 CSS 里存在的名字；`css/app.css` 补齐登录段样式，并**顺带补上视图里早就在用但从未定义的通用类**（`code` / `.sub-h` / `.sub-t` / `.grid2` / `.tabs .tab` / `.mpick` / `.form-msg`）——这些此前在各治理台页面里一直是「写了没样式」状态；`js/main.js` 增加 `setLoginMsg()`（错误提示从「一直占位的空行」改为「有才显示」）、演示账号胶囊填充、登录按钮提交中禁用并显示「正在登录…」，页面加载失败的提示框从借用 `.login-msg` 改为专用 `.err-box`；`js/ui.js` 的表单校验错误框从 `.login-msg` 改为 `.form-msg`（否则会跟着新规则一起被隐藏）。**规模列不变**（774 接口 / 165 表 / 38 页面 / 1311 冒烟均为原有口径，本批未增删任何接口与表） | **774 / 165 / 38 / 1311（不变）** | **`node --check` 全通过；冒烟 57 段 1311 通过 / 0 失败；`uismoke.js` 5 身份 391 项全绿（80/80/80/79/72），说明改类名没碰坏 DOM 契约；新增两项前端专项核对：① 用正则把 HTML + 全部 JS 里出现的 class 与 CSS 选择器做差集，从改造前「缺定义若干」降到仅剩 `code`（标签不是类）与 `toast-root`（已用 id 定义）两处误报；② Edge headless 1440×900 与 1280×860 双视口截图验收登录页，另用一次性临时页注入 token 截图验收登录后外壳（侧栏 / 顶栏 / 工作台），临时页用完即删、未入库** |
| **v1.10.2** | **2026-12-02（当日，实操演示第二轮）** | **实操截图反馈：「退出登录之后怎么是这个界面」——停在登录页但按钮卡在「正在登录…」、错误框写着「已退出登录」、右上角还弹了一条「登录状态已失效，请重新登录」** | **登录态语义串味修复批次（纯前端，接口与数据零改动）**：根因是后端把「账号或密码错误」和「未登录 / 登录已过期」都返 HTTP 401（`auth.js` 三处 `ApiError(..., 401, 401)`），而 `api.js` 见 401 就一律当会话过期处理并清 token，于是退出登录后的提示、按钮状态、右上角 toast 互相污染；`showLogin()` 既不重置按钮也不清 `location.hash`（地址栏留着 `#/problems`），`boot()` 的未读轮询 `setInterval` 每登录一次就多叠一个。改法：① `api.js` 按「请求前是否带 token」区分两种 401——带旧 token 被拒=会话过期（打上 `err.expired`）、没带 token 被拒=账密错误，并透传后端 msg；② `main.js` 的 `showLogin()` 每次重置按钮文案与 `disabled`、先摘 `window.onhashchange` 再 `location.replace('#/')`（避免带空 token 触发一次页面请求刷出一串 401）、`clearInterval(unreadTimer)`；③ 轮询定时器提为模块级变量，`boot()` 先清再设，`pollUnread()` 无 token 即自停；④ submit 的 catch 只在 `err.expired` 时提前返回，其余分支必须恢复按钮。**规模列不变**（774 / 165 / 38 / 1311） | **774 / 165 / 38 / 1311（不变）** | **本机没有浏览器自动化，改用 Edge headless + 同源 iframe 探针驱动一次真实「登录 → 退出 → 再登录」**：断言写进 `<pre id="out">` 再 `--dump-dom` 抓取，共 **17 项全绿**（未登录时 0 个 toast、点胶囊填充 admin、错密码提示「账号或密码错误」且按钮可点、正确登录后进主界面、退出后按钮恢复「登 录」且可点 + hash 已清 + 0 个 toast、再次登录成功）；第一轮探针探出「错密码后按钮仍卡在正在登录、提示为空」，修完才收口；探针页用完即删未入库；冒烟 57 段 1311 项、`uismoke.js` 391 项复跑全绿 |
| **v1.11** | **2026-12-02（当日，答辩关键词核对批次）** | **老师列的 21 个答辩关键词逐条回代码核对，查出三处缺：①「手动自动训练计划」只有一半（有手动计划 + 单条推荐采纳，没有整份计划的自动生成）②「表与表之间的关系 / 关系检查」既无文档也无工具（实测全库 0 条 `REFERENCES`）③「怎么做的 / 用 AI 实现的过程 / 提示词工程与防压缩 / Agent note」全部 md 命中 0 行，没有成文材料** | **三件事一起补**。**① 自动生成训练计划**：`013_plan_auto.sql` 给 `trn_plan` 加 5 列（`source` manual/auto、`basis_json` 依据快照、`reviewed_by` / `reviewed_at` / `review_note` 教练确认留痕）+ 1 条索引，**不新建表**；`training.js` 新增 `POST /training/plans/generate`（`trn:create`；纯规则：逐人 `computeMastery` → 同知识点平均掌握度升序取薄弱点 → `<40→L2 / <60→L3 / 其余→L4` 分档（与 `recgov.js` `pickLevel` 同阈值）→ 取该知识点难度 ±1 区间的已审核题并排除全员已完成的题 → 轮转排成一条队列再按天切分，题不够就少排一天、不重复出题凑数）与 `POST /training/plans/:id/confirm`（`trn:assign`；草稿 → `running`，**只有这一步才写 `trn_assignment` 并发站内信**），错误码 **40473~40477**；字典新增 `trn_plan_source`（177 → **178 组**）；前端 `#/training` 加「按薄弱点自动生成草稿」按钮（弹窗列出薄弱点 / 掌握度 / 目标难度 / 候选题数）、「来源」列（手动创建 / 自动生成 + 待确认）与「确认下发」行操作；**顺带修掉 `ui.js` 里 `listView` 忽略 `cfg.create.perm` 的老问题**——此前任何角色都能看到「+ 新建」，点了才被后端 403。**② 表关系检查**：新增 `test/schema-relations.js`，先从后端真实 SQL 的 `FROM / JOIN ... ON` 取证出「源表.源列 → 目标表」的事实关系，再与模式里的 `*_id` 列对账，最后逐条跑 `LEFT JOIN ... IS NULL` 实测悬空引用，有悬空则退出码 1；`--write` 产出 `data/relations.txt` 与 `data/relations-er.md`（Mermaid ER）。第一版按命名猜目标表误报 12 处悬空（`qb_wrong_book.problem_id` 猜成 `ct_problem`、`trn_alert.rule_id` 猜成 `mb_rule`），改取证制后归零，教训写进脚本头注释。**③ 成文材料**：新建 `docs/AI开发过程与提示词记录.md`（12 节）与 `docs/答辩关键词对照.md`（21 条速查表 + 缺口处置），根 README 挂入口 | **776 / 165 / 38 / 1332** | **冒烟 58 段 1332 项通过 / 0 失败**（1311 → 1332，新增 [59] 段 21 项：参数越界 3、越权 2、草稿生成与题量吻合、薄弱点升序与难度分档、草稿期会员看不到任务、来源标签与依据快照回显、确认后才 `running` 并产生分配、重复确认 40477、手动计划 40476、确认人与备注留痕、字典与路由挂载）；**`uismoke.js` 5 身份 406 项全绿**（83/83/83/82/75，每身份 +3：两个按钮按 `trn:create` 显隐 + 来源列渲染）；**`schema-relations.js`：166 表（业务 165）/ 328 个 `*_id` 列 / 128 条有证据关系 / 196 条仅命名约定 / 4 个多态列 / 1 个一列多目标 / 悬空 0**；`routes.txt` 776 条、`schema-mysql.sql` 165 表 / 166 索引、字典 178 组；结构变更按 12.4 规则 9 新开迁移未改旧迁移 |
| **v1.12** | **2026-12-02（当日，实操反馈第三轮）** | **现场三条反馈：「生成画像的功能怎么生成不了」「知识树也没有展现出来」「好多按键我试着点击都没反应」** | **纯前端缺陷修复批次（后端与数据库零改动）**，四类根因各不相关：① **41 处 `location.reload()`**（campgov 5 / content 9 / core 1 / events 2 / intel 8 / people 7 / trngov 9）在写操作成功后立刻整页刷新，把 2.4 秒生命周期的 toast 直接销毁、页签与滚动位置复位，体感即「点了没反应」→ `ui.js` 新增 `softRefresh()`（派发 `hashchange` 重绘当前页，无 `Event` 时退回 `onhashchange()`）并全量替换；② **`formModal` 不认函数型 `fields`**，而全站 23 处按 `fields: async () => [...]` 写，`for (const f of fields)` 遍历函数得到空集合，**弹窗是空白的**（训练复盘、编辑资源、发起异动、提交申诉、登记奖惩、推荐域三处等）→ 在 `formModal` 开头把函数 / Promise 取回数组；③ **知识树被 CSS 拉平**：`renderTree` 每层套一个新 `.tree`，而 `.tree > ul { padding-left: 0 }` 对每层生效，二三级回到同一竖线上成了 57 行平铺列表，`▸` 只是拼在名字前的文字点不动 → 改 `renderTree(nodes, depth)` + `.tree.sub`（缩进 20px、虚线引导线）+ 真折叠开关 `tw`（切 `.off`），并删掉 `trngov.js` 里恒为 `[]` 且从未使用的死代码 `const kn = (...).flat ? [] : []`，把复盘「关联知识点」与两处个人规划「目标知识点」改为按知识树缩进多选、提交前 `.map(Number)` 落 `trn_review.knowledge_ids`；④ **画像页「查看会员」下拉框被 `clear(box)` 连带清掉**（loading 与它同在一个 `box`），且条件 `!memberId && api.isAllScope()` 让绑了会员的全域角色根本不走建框分支 → 条件改为 `api.isAllScope()`、loading 独立 `loading.remove()`；另对 `solved / avgMastery / rating` 全 0 的账号补一句「没有答题记录，雷达图收成点属正常」的提示（全 0 是真没数据，不是生成失败） | **776 / 165 / 38 / 1332（均不变）** | **真实浏览器逐项实测**：复盘弹窗字段 0 → 10 且知识点多选渲染出 57 项；「全量重算」后 `window` 标记仍在（证明未整页刷新）+ toast「重算 29 人」留存；「生成推荐」弹窗字段 0 → 2；知识树 9 个 `.tree.sub`、子层 `padding-left: 20px`、点 `▾` 子树 `display: block → none → block`；画像切 memberId=1（张三 solved=199 / avg=52.3 / 48 轴）雷达张开；新建一级知识点后不刷新即上树（57 → 58，探针数据已清理回 57）。回归：冒烟 **58 段 1332 项 / 0 失败**、`uismoke.js` **5 身份 421 项 / 0 失败**（98/83/83/82/75，coach 段新增 15 项源码守护钉死四类问题）、`node --check` 全通过；探针与收集器为临时文件，用完即删未入库（详见第 8 节 v1.12 段与 11.37 / 11.38） |


### 12.2 功能板块明细（主题 4 集训 15 项 + 主题 5 赛事 11 项 + v1.4.1 复检批次 + 主题 6 非 XCPC 报名 10 项 + 主题 7 暑假集训 21 项 + 主题 8 组队治理 8 项 + 主题 9 XCPC 8 项 + 主题 10 性格与协作 8 项 + 各 1 个边界视图）

#### 板块 A｜功能② 考勤归集与签到码（`campgov.js`）

- 交付内容：考勤按营期归集（按天 × 时段矩阵）、点名册批量补记、教练下发限时签到码（默认 20 分钟，随站内信推给本人）、学员凭码打卡、同人同时段防重（40127）、已请假时段拦截（40123）、过期码引导走补卡（40126）。
- v1.3.1 变更：下发签到码前置营期阶段守卫——未开营或日期越界直接 **40153**，与核销侧 40122 的日期口径统一（此前能发不能核，属口径矛盾）。
- 涉及文件：`backend/src/modules/campgov.js`、`frontend/js/views/campgov.js`（页签①②）。
- 接口与字段：`POST /camps/:id/attendance/code` 新增 40153 失败分支；其余出入参不变。
- 验证：冒烟 [30] 11 项 + [45]「未开营不下发签到码」；浏览器实操教练发码 `855752` → 学员「打卡成功」→ 重复提交被拦（临时库 `trn_checkin` 1128→1129 行）。

#### 板块 B｜功能③ 集训请假与销假（`campgov.js`）

- 交付内容：请假单四态状态机（待审 / 通过 / 驳回 / 已销假），日期必须落在营期内（40130）、起止不得颠倒（40129）、事由 ≥4 字（40131/40132）、驳回必须写原因（40133）、通过后对应时段计 `leave` 而非 `absent` 并把参训状态联动为请假、只能销自己的假（40134）、销假恢复参训状态并通知教练。
- v1.3.1 变更：无接口改动；补齐学员端提交路径的实操确认。
- 涉及文件：`backend/src/modules/campgov.js`、`frontend/js/views/campgov.js`（页签③ + 学员弹窗「提交请假」）。
- 验证：冒烟 [31] 8 项；浏览器实操学员提交一条待审单（临时库 `camp_leave` 5→6 行），教练侧待审清单出现该单。

#### 板块 C｜功能④ 定向公告与已读回执（`campgov.js`）

- 交付内容：按营期/梯队/参训状态定向推送，确认已读做范围校验（40137），同一条最多催办 3 次（40136），定向对象为空直接拒发（40135），阅读名单可下钻到人。
- v1.3.1 变更：无。
- 缺陷史：11.3 第 1 条（`notice_id` 与 `message_id` 混用导致无法回执）在本板块修复，属跨端影响最广的一条。
- 验证：冒烟 [32] 9 项；浏览器侧弹窗字段与必填校验已点检，回执与催办的写链路以冒烟断言为准（见 11.4.3）。

#### 板块 D｜功能⑤ 学员集训状态看板与考勤口径（`campgov.js` + 前端页签①）

- 交付内容：一屏给出出勤率、小结提交率、风险名单（高/中/低）、请假与缺勤原因，支持「查看该人考勤」跳转页签②；风险等级走白名单（40151）。
- **v1.3.1 变更（边界 2 主战场）**：
  1. 新增并导出 `campPhase(c)`：`planning/open` 或今日早于 `start_date` ⇒ 未开营；`finished/cancelled` 或已过 `end_date` ⇒ 已结营；其余为进行中。
  2. `tagOf` 前置两条分支返回「待开营」/「暂无考勤」，不再让没有应到时段的营期落进 <60% 的红色「缺勤」桶。
  3. `/camps/:id/board`、`/camps/my/board`、`/camps/:id/attendance` 三处在未开营时把 `attendanceRate / rate / attendRate / dailySubmitRate / taskRate / testRate` 一律返回 **null**（实操复看时发现任务完成率与「未交小结人数」仍在按 0% 算，一并收口），`avgAttendance / avgTask` 只对非 null 行求均值（全 null 则 null），`summary.lowAttend` 排除 null 并新增 `summary.pending`，`summary.noDaily` 只统计已开营营期，未开营行的 `missing / taskRate / testRate` 一并置 null，风险原因首条改为「营期尚未开始，不做缺勤判定」。
  4. 顺手修掉标签配色空转：`tagOf` 原返回 `red/orange/green/blue`，而 CSS 只有 `.tag.ok/.warn/.danger/.info/.muted`，标签从来没上过色；前端 `tone(v)` 增加 `null` 守卫（原先 null 会落进 danger 变红），看板顶部加未开营说明条，「需关注」无人时不再标红。
- 涉及文件：`backend/src/modules/campgov.js`（`campPhase` 约 L31、`tagOf` 约 L515）、`frontend/js/views/campgov.js`（L12-21 工具、L112-160 看板）。
- 接口与字段：board 回包新增 `phase / notStarted / summary.pending`；未开营时四个比率字段为 null（前端必须按 null 渲染「—」而不是 0%）。
- 验证：冒烟 [45] 未开营 10 项（含「已结营营期仍正常判定出勤」防过度修正）；演示库 2027 寒假营看板由「缺勤待跟进」变为「待开营」（`avgAttendance=null`、`summary.pending=9`、`lowAttend=0`、`noDaily=0`、风险名单为空），同屏 2026 暑假营仍正常显示缺勤；同一份代码在隔离库里把该营期改成进行中后立刻恢复判定——平均出勤 10%、9 人 0 出勤、打卡的王五 100% 且标签变为「训练滞后」（见 11.4.2），证明没有把真实缺勤一起抹掉。

#### 板块 E｜功能⑨ 报名审核、候补队列与拒绝原因（`camplan.js`）

- 交付内容：录取 / 候补 / 拒绝三结论（非法结论 40166），候补与拒绝必须写明原因（40167）且学员可自查，候补位次按入队时间实时排号、转正后自动前移，名额与已录取人数联动给出余量，留校集训的录取受家长知情同意书硬约束（40065，可用 `waive_consent` 显式豁免并留痕）。
- v1.3.1 变更：无代码改动，补齐浏览器实操证据（四类分支全部真点）。
- 涉及文件：`backend/src/modules/camplan.js`、`frontend/js/views/campgov.js`（页签⑧⑨）。
- 验证：冒烟 [37] 9 项；浏览器实操空原因被前端拦、填原因拒绝后移出待审、未传同意书被 40065 拒绝、豁免后录取成功、新候补排到 #4。

#### 板块 F｜功能⑥ 课表版本留痕与模板复用（`camplan.js`）

- 交付内容：每次改课表自动存版本快照，可回滚（快照损坏 40160），回滚后课表条数与快照严格一致；营期课表可存为模板、可从模板建营并累加 `used_count`；支持批量排课与「排课日期不在营期区间」拦截（40066）。
- v1.3.1 变更：无。
- 验证：冒烟 [36] 9 项；浏览器侧快照/版本/批量排课弹窗已点检，上一批发现的「模板建营无 `onSubmit`」缺陷已修（11.4.1）。

#### 板块 G｜功能⑦ 每日训练小结（`camplan.js` + 前端学员端）

- 交付内容：仅已录取营员可提交（40161），按天对齐课次（无该天课次 40162），内容为空拦截（40163），时长限 0~24 小时（40164），教练点评至少两字（40165）且点评后学员不可再改，营内小结可按天出统计。
- **v1.3.1 变更**：
  1. 修 `#/mycamp`「小结」列渲染出 `[object HTMLSpanElement]`——模板字符串里直接插了 `badge()` 返回的 DOM 节点，改由 DOM 工厂 `h()` 承接（11.3 第 14 条），并全前端复扫该反模式为 0 命中。
  2. 缺交天数口径由「整期排课天数 − 已交份数」改为「min(排课天数, 已过去天数) − 已交份数」，未开营仍为 null（11.3 第 16 条）：开营第 4 天不再提示学员缺 23 天。
- 涉及文件：`backend/src/modules/campgov.js`（my board）、`frontend/js/views/campgov.js`（L1146-1210 学员端）。
- 验证：冒烟 [35] 7 项 + [45] 缺交 2 项；浏览器实操学员端小结列显示正常。

#### 板块 H｜功能① 营内模拟赛打包与营内总榜（`camplan.js`）

- 交付内容：把营期内的若干场阶段测打包成营内套题（`paper_type` 增 `camp`），生成营内总榜并与积分、看板名次联动。
- v1.3.1 变更：无。
- 验证：冒烟 [34] 5 项；演示库 camp1 有 3 场营内套题样本。

#### 板块 I｜功能⑩ 集训积分结算与奖惩联动（`campgov.js`）

- 交付内容：按出勤、小结、模拟赛名次、课堂反馈加权结算（无已录取人员时拒结算 40138），结算结果与站内信、榜单一口径；营内奖惩可直写 `asm_reward_punish`，非本营名单人员拦截（40139）。
- v1.3.1 变更：无。
- 验证：冒烟 [38] 8 项；浏览器侧重算与登记弹窗字段已点检。

#### 板块 J｜功能⑪ 物资领用台账（`campsup.js` + `dict.js` + seed + 前端页签⑩）

- 交付内容：物资分类（`camp_material_type`）+ 总数/已发放/可用三段账 + 领用流水 + 逾期口径 + CSV 导出。
- **v1.3.1 变更（边界 3 主战场，改动最大的一块）**：
  1. **归还保真**：`POST /camps/materials/:mid/return` 原先把原领用记录的 `action` 直接改成 `exchange`，导致每一次正常归还都在台账里显示成「换发」，动作列整体失真——改为不改原记录动作，另记归还流水。
  2. **分批归还**：归还数量小于原领用时只减数量、记录保持未结，并单独记一条 return 流水，否则「还剩 N 件在借」失去凭据。
  3. **补两个缺失动作**：新增 `POST /camps/materials/:mid/exchange`（旧件结记 + 新件再借，在借量守恒）与 `POST /camps/materials/:mid/lost`（说明必填 ≥4 字 → **40159**；无在借记录 → **40158**；成功后 `qty_issued` 回退、`qty_total` 扣减、物资状态联动）。
  4. **字典补齐**：`camp_material_action` 补 `lost`；新增此前完全缺失的 `item_condition` 组（good/damaged/lost），前端不再靠硬编码常量，导出与流水统一走 `conditionLabel`；在借口径合并为 `action IN ('borrow','exchange')`，逾期口径同样含换发。
  5. **台账字段**：`matView` 增 `returnedCount / lostCount`；`issue` 回包补 `qty_issued / qty_left`（此前前端 toast 显示「在借 undefined」）；`material-records` 回包补 `byAction / damaged / lost / conditionLabel / unreturned`。
  6. **演示数据**：seed 20.7 段重写——`matDefs` 固定已发放量（16/0/4/9/6，备用键盘总数 4→6），流水按 `open / returned / damaged / exchange / lost` 五分支轮转铺样本，末尾回算台账（`qty_issued` = 未结条数、`qty_total` 扣 lost），保证「总数 − 在借 = 可用」自洽。
  7. **前端**：物资页统计加「损坏/遗失」并展开 byAction 明细；表头「在借」拆成「已发放」与「在借未还」两列（耗材一次性发放，旧口径把已发放全算成在借）；动作 badge 按四类上色；`ioForm` 扩成发放/归还/换发/报损四动作，报损必填经过，状态列走字典。
- 涉及文件：`backend/src/modules/campsup.js`（L43-54 matView、L128 return、L155 exchange、L178 lost、L215 records）、`backend/src/core/dict.js`（L321-331）、`backend/src/seed/seed.js`（L1148-1240）、`frontend/js/views/campgov.js`（L813-900）。
- 接口与字段：camps 域接口 **70 → 72 条**，全局 **355 → 357 条**。
- 验证：冒烟 [39] 8 项 + [44] 6 项（新增两条字典断言）+ [45] 物资 12 项；重灌演示库后五类物资 386 件、流水 63 条（borrow 35 / return 19 / exchange 5 / lost 4）、负库存与零库存异常行 0。

#### 板块 K｜功能⑮ 住宿登记 + 功能⑧ 紧急联系人与补充档案（`campsup.js`）

- 交付内容：床位分配（明细为空 40150）、花名册 CSV 导出、营员补充档案（住宿类型、参训状态、紧急联系人、饮食与健康备注）；学员端可自助维护三类隐私字段（40147/40148），电话格式校验（40149）；按房间分布统计。
- v1.3.1 变更：无接口改动。
- 缺陷史：11.3 第 6 条——`members-extra` 曾把全员隐私列返回给任何 `camp:read` 账号，改为无 `camp:update` 时只返回本人一行、隐私列置空、不返回 `byRoom`、响应加 `selfOnly`。
- 验证：冒烟 [40] 12 项（含为此新增的隐私断言）；浏览器侧床位分配弹窗与学员越权可见性已点检。

#### 板块 L｜功能⑧ 安全报备与处置闭环（`campsup.js`）

- 交付内容：六类报备（进出营、外出、留校、夜不归宿、突发事件），处置状态四态闭环，进入 handled/closed 必须写处置结论 ≥4 字（40152），风险等级白名单（40151）。
- v1.3.1 变更：无。
- 验证：冒烟 [41] 6 项；演示库 camp1 2 条、camp2 3 条样本。

#### 板块 M｜功能⑫ 资料课件归档 + 功能⑬ 讲师与课程反馈（`campsup.js`）

- 交付内容：资料按课表批量建档（重复归档幂等）、名称必填（40154）、可见性三级；课程反馈按课次收评分（1~5，40155）、难度（40156）、节奏（40157）与建议，汇总按课次求均值并可下钻明细，匿名提交的明细抹身份。
- v1.3.1 变更：无接口改动。
- 缺陷史：11.3 第 7 条（匿名反馈明细泄密）在本板块修复。
- 验证：冒烟 [42] 13 项；浏览器侧「按课表批量建档」引导文案与反馈弹窗已点检。

#### 板块 N｜功能⑭ 集训报表与导出（`report.js` + `campsup.js`）

- 交付内容：新增 `camp_report`（22 列，营期总报表）与 `camp_archive`（21 列，一营一行归档表）两个模板，模板总数 12 → 14；考勤、物资流水、花名册三个 CSV 可直出，含隐私列的导出需要 `camp:update`。
- v1.3.1 变更：物资导出跟随板块 J 一起改，动作与物品状态标签改为走字典，不再输出英文野值。
- 验证：冒烟 [43] 7 项 + [45]「流水状态列走字典」；浏览器侧导出按钮存在且触发请求，CSV 内容以接口断言为准。

#### 板块 O｜前端集训治理台与学员端（跨板块，`frontend/js/views/campgov.js`）

- 交付内容：1288 行；带局部刷新的页签容器 `shell()`、营期选择器（默认落在「已排课且有报名」的营期，选择记在 sessionStorage）、15 个页签对应 4.7 节 15 项功能、`#/mycamp` 学员视角三张卡与营期详情弹窗（7 个自助动作）；`main.js` 注册两个路由与菜单，`#/camps` 营期卡片加「集训治理台」入口，`ui.js` 的 `card()` 第三参兼容 Node/数组/null、`formModal` 增 `static` 与 `multiselect` 字段类型并配套样式。
- v1.3.1 变更：`tone(null)` 守卫、看板未开营说明条与「需关注」配色、物资页四动作弹窗与统计列、小结列 DOM 节点渲染修复、学员端 notStarted 显示。
- 验证：15 个页签在 5178 逐个点检通过；②③⑨ 的写路径在 5198 隔离库真点通过；六文件 `node --check` 通过。

#### 板块 P｜赛事治理后端 11 项（`005_contest_ext.sql` + `contestgov.js` + `dict.js` + `auth.js` + `app.js`）

- 交付内容：①赛事定向通知与回执（`ct_notice`，回执复用 `ntf_message.biz_ref=ctnotice:<id>`，催办单独记 `:remind` 不污染统计）②命题→评审→封存→解密→回流题库（`ct_proposer / ct_problem / ct_problem_review`，封存要求同场全部定稿，回流只插 `pending_review`）③赛事角色排班（`ct_role`，同人同角色同日唯一）④奖项比例规则与成绩回写（`ct_award_rule` + `ct_result.medal/award_source`，写 `asm_reward_punish` 以 `evidence` 去重）⑤公示与异议期（`ct_publicity` 整份快照 + `ct_objection`，有未处理异议不能定稿）⑥获奖证书与在线核验（`ct_cert`，`CTC<id>-<seq>` + 8 位校验码 + 二维码载荷，`GET /certs/verify/:code` 免登录）⑦赛事模板（`ct_template` 整份 payload，套用时按新开始日期顺延）⑧赛中异常工单（`ct_issue`，办结必填结论）⑨现场签到与签到码（`ct_checkin_code / ct_checkin`，码 6 位、限时、旧码自动失效、重复签到幂等）⑩滚榜（`ct_contest.board_state/board_reveal/freeze_at/public_rank`，逐档从榜尾解锁，无成绩 40204）⑪查重结果导入（`ct_similarity`，只接外部工具结果 + 人工裁定）。
- 涉及文件：新增 `backend/src/migrations/005_contest_ext.sql`（14 张新表：`ct_notice / ct_proposer / ct_problem / ct_problem_review / ct_role / ct_award_rule / ct_publicity / ct_objection / ct_cert / ct_template / ct_issue / ct_checkin_code / ct_checkin / ct_similarity`；7 个 ALTER 列：`ct_result.award_source / cert_id`、`ct_contest.board_state / board_reveal / freeze_at / public_rank / template_id`）、新增 `backend/src/modules/contestgov.js`（约 60 条接口，文件头写明 11 项与楼号对应及暂缓清单）；改 `core/dict.js`（+19 组）、`core/auth.js`（副会长补 `ct:notice/ct:role/ct:checkin/ct:issue`，部长补 `ct:notice/ct:checkin/ct:issue`）、`app.js`（modules 增加 `contestgov`）。
- 接口与字段：新增 58 条路由（全局 357 → 415）；字典 53 → **72 组**；运行库表 77 → **91**（DDL 75 → 89）。
- **v1.4.1 变更**：见板块 S 第 1~8 条（`slot` 入字典与校验、`uq_ctrole` 含 slot、批量排班 `errors[]`、整卷封存/解密两条新接口、题面真脱敏、异议 40205~40207、签到 40313 与更正分支、`checkinStats()` 统一口径）。路由 415 → **417**，字典 72 → **73 组**。
- 验证：临时库 `%TEMP%\ctcheck.db` 上 14 张新表均有数据、HTTP 串联自检 40+ 动作通过；冒烟 [46] 61 项全绿；v1.4.1 复检后端到端链 128 项 + 冒烟 [47] 段全绿（见 11.11~11.13）。

#### 板块 Q｜演示数据与冒烟（`seed.js` + `smoke.js`）

- 交付内容：`seed.js` 第 13 节之后新增「13b. 校赛域增强」整段——2 条公告 + 回执、4 名命题人、6 道赛题 + 6 条评审（含 2 道封存）、9 条排班、1 份奖项规则并重排 4 条奖次、1 次公示 + 1 条异议、12 张证书、1 个模板、2 条工单、2 个签到码 + 12 条签到、滚榜状态置 `final/4`、3 条查重；冒烟新增第 [46] 段 61 项，按「字典 1 + ①6 + ②6 + ③5 + ④6 + ⑤8 + ⑥6 + ⑦4 + ⑧3 + ⑨6 + ⑩5 + ⑪3 + 总览 2」组织。
- **v1.4.1 变更**：`seed.js` 演示账号补 **`vp / 123456`**（副会长「周八」，`org_appointment` 里本来就有这条任命，但没有可登录账号，导致 `ct:notice/ct:role/ct:checkin/ct:issue` 四条权限无法演示）；`smoke.js` 新增 **第 [47] 段**（103 处断言调用）把端到端链固化成回归，并按新规则改写 [46] 段 2 条（异议三连 40206/40205/40207；单题封存仍保 40183 语义 + 补「封存不存在的题目」用例），[46] 段 61 → **64 项**。
- 涉及文件：`backend/src/seed/seed.js`（新增段约 150 行，变量统一加 `ct` 前缀避免与集训段重名）、`backend/test/smoke.js`（新段用块级作用域包起来，避免与历史变量冲突）。
- 验证：`--force` 重灌演示库后 `/api/health` 报 `tables=91`；冒烟 **564 通过 / 0 失败**（历史轨迹 503 → 564）；v1.4.1 重灌后 7 个演示账号均可登录，冒烟 **670 通过 / 0 失败**（564 → 670）。

#### 板块 R｜前端赛事治理台（`frontend/js/views/contestgov.js` + `main.js`）

- 交付内容：新增 12 页签治理台（① 赛务总览 + ②~⑫ 对应 11 项功能），顶部赛事选择器默认落在「校赛且已有成绩」的赛事，选择记 `sessionStorage`；总览页直接展示 11 项完成度并可跳转到对应页签；每个写按钮按 `ct:notice / ct:propose / ct:role / ct:award / ct:publicity / ct:cert / ct:template / ct:issue / ct:checkin / ct:board / ct:sim` 显隐；证书页内置「输入编号或校验码 → 免登录核验」面板；查重页支持粘贴外部工具 JSON 结果导入。
- **v1.4.1 变更**：页签 12 → **13**，新增「⑬ 我的赛事」（学员视角，见板块 S 第 9 条）；赛题页签加「整卷封存 / 整卷解密」按钮与「题面 `🔒 保密中` / 文档」列；排班「时段」由文本框改 `ct_role_slot` 下拉并显示 `slotLabel` 中文；签到页签统计卡加「非报名到场」；命题人登记 / 排班 / 人工补签三处「手填会员 ID」改为 `memberOpts()` 下拉（label「姓名（MEMxxxx）」，缓存 active 会员），补签加 `station` 字段；`ui.js` 的 `formModal` 支持 `desc`（详见板块 S 第 10 条）。
- 涉及文件：新增 `frontend/js/views/contestgov.js`（约 780 行）、`frontend/js/main.js`（import + `VIEWS` 合并 + 「赛事」组菜单项 `#/contestgov`，`any:['ct:read']`）。
- 验证：`node --check` 通过；jsdom 直连 5178 逐个点击 12 页签均无「加载失败」，数据与演示库一致（见 11.9 表）；静态资源 `/js/views/contestgov.js` 200（约 40 KB）。v1.4.1 重灌演示库后，以 `coach` 与 `member` 双身份各点 13 个页签复检通过（见 11.14）。

#### 板块 S｜v1.4.1 端到端复检与缺陷修复（跨 `contestgov.js` / `dict.js` / `auth.js` / 迁移 006 / `ui.js` / 前端赛事台）

本板块不是新功能，而是「再检查一遍」这一动作的产物登记。复检打法：**另写独立脚本在全新临时库里从零建一场校赛，把 11 项串成一条链按顺序跑完**（15 分节 / 128 项断言 / 128 通过 0 失败），让上游产物成为下游断言的前置条件；跑完即代表这 11 项在真实依赖顺序下都能用。以下逐条对应 11.12 的缺陷编号。

1. **`slot` 补字典与校验（缺陷 1）**：`backend/src/core/dict.js` 在 `ct_role_status` 之后新增 `ct_role_slot` = `morning / afternoon / evening / fullday`（赛事批次注释同步改为「以下 20 组」，全局 72 → **73 组**）；`addRole` 与 `PATCH /contest-roles/:id` 均调 `dict.validate`（非法值 **40002**）；`GET /contests/:id/roles` 与 `/my/contest-roles` 回包补 `slotLabel`。
2. **`uq_ctrole` 唯一键含 slot（缺陷 2，schema 级）**：因迁移只执行一次（`schema_migrations` 记账），单改 005 对已建库无效——故**双管**：改 `005_contest_ext.sql` 让新库直接建对，同时新增 **`backend/src/migrations/006_ct_role_slot.sql`**（`DROP INDEX IF EXISTS uq_ctrole` + 以 `IFNULL(duty_date,''), IFNULL(slot,'')` 重建；用 IFNULL 是因为 NULL 不参与唯一性判断，会让约束失效）。已建库与新库由此收敛到同一结果。
3. **批量排班不再吞错误（缺陷 3）**：`POST /contests/:id/roles/batch` 回包由 `{created, skipped}` 扩为 `{created, skipped, errors[]}`，`errors` 最多 5 条 `{index, member_id, role, msg}`，非法角色与重复排班可区分。
4. **整卷封存 / 解密（缺陷 4）**：单题封存白名单补 `sealed / published` 解除自锁；新增 **`POST /contests/:id/problems/seal-all`** 与 **`POST /contests/:id/problems/unseal-all`**（均需 `ct:propose`，事务内逐题写 `SEAL` / `UNSEAL` 审计，`resource=contest_problems`、`resource_id=题目 id`，可在 `/audit/timeline` 单题回放），分别返回 `{sealed, codes, sealedAt}` / `{decrypted, codes}`；空集与前置不满足分别给 40177 / 40183 / 40184。
5. **题面真脱敏（缺陷 5，安全）**：`GET /contests/:id/problems` 弃用 `{...p}` 透传，可见性只认 `auth.roleCan(role,'ct:propose')`；不可见时把 `statement_ref / solution_ref / data_ref / proposer_name` 置 null，并删除 `c.start_date <= todayStr` 的「开赛即放开」旁路。
6. **异议受理门槛（缺陷 6）**：理由 <5 字 **40206**、同一人存在 pending 再提 **40205**、处理说明 <4 字 **40207**（40197 已被「证书已撤销，无法下载」占用，故顺延新号，不复用旧码）；`handle` 回包补 `statusLabel / handler / note / remaining` 并写 before/after 审计。
7. **签到链路四处（缺陷 7）**：`status` 过 `checkin_status` 字典；非本人且无 `ct:checkin` 核销 → HTTP 403 + **40313**；工作人员带 `status` 再提交改为**更正**（`corrected:true` + `CHECKIN_FIX` 审计）；回包补 `registered`，非报名人员到场记 `CHECKIN_OUTSIDER`；`ct_checkin_code.used_count` 语义收敛为「只计成功核销」。
8. **出勤率统一口径（缺陷 8）**：抽出 `checkinStats(contestId)`（分母固定为报名人数），`/checkin/stats` 与 `/gov-summary` 共用；stats 新增 `outside`，总览新增 `checkinExpect / checkinChecked / checkinOutside`。
9. **学员侧入口（缺陷 9）**：前端新增第 13 页签「⑬ 我的赛事」——我的待办（待回执数 / 岗位数 / 我的签到状态）、我的签到（凭 6 位码自助，显示有效码到期时间与我的当前状态）、成绩公示与异议（公示 `open` 时出现「提出异议」，并列出我提过的异议与处理说明）、我的通知与回执（一键确认已读）、我的值班岗位（待确认可「确认到岗」）；该页签只调用会员自身权限即可访问的 5 个接口。
10. **`formModal` 支持 `desc`（跨模块，影响面最广）**：`frontend/js/ui.js` 签名加入 `desc`，字符串渲染成 `.note`、也接受节点，空值不产生节点。此前 `content / events / people / trngov / library / campgov / intel / core` 各视图 **30 多处 `desc:` 说明一直在静默丢弃**，单点修复而非改 30 处调用点。
11. **演示账号补 `vp`**：`seed.js` accounts 段在 `president` 之后插入 `vp / 123456`（绑到既有任命的副会长「周八」），实测登录权限为 `ct:read / ct:register / ct:fee:read / ct:fee:review / ct:notice / ct:role / ct:checkin / ct:issue` 八项（无 `ct:propose / ct:award`，与权限矩阵一致）。
12. **错误码 40176 / 40177 拆分**：`40176` 只表示「批量排班 rows 不能为空」，「没有可封存的题目」改用预留空号 **40177**，避免一码两义；40178~40179 仍为空号。
13. **派生工具修 bug**：`backend/test/mysql-ddl.js` 原以 `\(([^)]*)\)` 抓索引列，遇到表达式索引会在第一个右括号处截断，把 `uq_ctrole` 导成语法非法的 SQL。改为括号配平扫描 + 顶层逗号切分，纯列名正常输出、函数表达式按 MySQL 8.0.13+ 函数键写法加外层括号，并在末尾自检行新增「表达式索引数」与「括号不配对索引语句数（应为 0）」。

#### 板块 T｜主题 6 非 XCPC 报名治理后端 10 项（`007_nxc.sql` + `core/regflow.js` + `contestnxc.js` + `contest.js`）

按 4.9 节的功能编号逐条登记。接口路径除注明外均以 `/api/contests/:id/` 为前缀，权限点括注。

1. **① 报名表单模板**（`ct_form_field` / `GET·POST /fields`、`PATCH·DELETE /fields/:fid`，`ct:form`）：13 列字段元数据（key/label/type/required/options/placeholder/maxlen/regex/sensitive/sort/enabled/fill_tips）；字段名用 `IFNULL(col,'')` 兼容未开放列；`key` 必须匹配 `^[a-z][a-z0-9_]{0,29}$`（40209）、select 必须有候选值（40209）、空 rows 40208、同赛事重复 key 走 `uq_ctfield` 冲突回中文；**已有报名填写的字段禁止删除**（40211，`force=1` 才强删并留审计）；更新走变更检测，全空提交 40001。`POST /register` 按模板逐字段校验（必填/正则/长度/select 取值），错误进 `errors[]`，文案「XX：必填项未填写」。**没有为任何一场比赛写死字段**。
2. **② 状态机与留痕**（`ct_reg_history`，写动作内 `regflow.history()`，`GET /registrations/:id/history`）：pending/approved/rejected/waitlist/withdrawn 五态 + `resubmit_count`；每条留痕含操作人姓名、动作、前后状态、原因；被驳回的报名在会员端给「改完重新提交」入口（`POST /registrations/:id/resubmit`，非驳回态 40212，重提清空上轮 `review_note` 并通知原审核人）；撤回幂等拦截（40213）。**留痕与状态变更写在同一个事务里**，不出现「状态改了没流水」。
3. **③ 名额与候补递补**（`GET /quota`、`POST /registrations/:id/promote`，`ct:approve`）：`quota>0` 且 `approved` 数达上限 → `approve` 自动转 `waitlist` 并分配 `nextWaitlistPos()`（`MAX+1`，并发撞位由 `uq_ctreg_queue(contest_id, waitlist_pos)` 兜底）；撤回/取消资格/驳回三种释放动作统一调 `regflow.promote()` 补位，候补不足时剩余名额不硬塞；特批转正校验名额（超编需 `force=1`，已到位再转 40214）。`GET /waitlist` 给位次、等待天数与预计可顶上人数。
4. **④ 组别与团体总分**（`ct_division` 字典 + `ct_contest.division_config` + `ct_result.division/rank_national/source` + `ct_team_score`）：`GET /divisions` 把**报名表里的实际组别、成绩表里的组别、配置里的组别三者取并集**并各自计数，前端无需穷举字典；`POST /results/import` 支持 `rank_national` 与 `source=import`（只登记外部名次，不做判题）；`POST /team-scores/compute` 按规则 `{top_n, per_person[], bonus}` 折算（`top_n` 取前 N 名、缺人按 `fallback` 计分），`uq_cttscore(contest_id, IFNULL(team_id,0), IFNULL(division,''))` 保证重算幂等；`source='import'` 的成绩单独标记，提醒教练名次来自外部系统未复核。
5. **⑤ 名单导出与脱敏**（`GET /export-templates`、`POST /export`、`GET /export-columns`，`ct:export`）：内置 `BUILTIN_COLS` 10 列 + 动态字段列，三种模板（报名审核 / 学校领队 / 签到座位）；CSV 带 UTF-8 BOM 供 Excel 直开；默认脱敏、`plain=1` 出明文并**写审计**；无列可导 40222；模板缺列回退内置列（演示数据因此不再静默导出空文件）。列表与详情的 `form_data` **在脱敏之后统一重新序列化**，只下发 `maskFormData()` 结果。
6. **⑥ 外出行程与安全登记**（`ct_trip` / `ct_trip_member`，`ct:trip`）：`POST /trips` 一次建行程 + 队员子表；按赛事 `need_trip_approve` 决定进 `pending` 还是直接 `approved`；校验返程不早于出发（40224）、缺紧急联系人 40226、手机号格式 40218；`PATCH /trips/:id/approve` 走 `ct_trip_status` 状态机（非法流转 40225，未批准不能销假）；`GET /trips` 带队员名、状态中文、`needApprove`；保险单号与保单照片按讨论区要求做成选填留档项。
7. **⑦ 材料归档**（`ct_doc`，`ct:doc`）：`POST /docs/batch` 批量登记并按 `uq_ctdoc(contest_id, member_id, doc_type, name)` 去重（回包 `{created, skipped}`）；`PATCH /docs/:id/verify` 核验并通知本人；**已核验材料禁止删除**（40228）；`GET /docs/stats` 的 `stats` 恒按全量赛事统计，`missing_members` 由 SQL 直出，不受筛选影响。
8. **⑧ 个人参赛履历聚合**（`GET /my/registrations`、`GET /members/:id/contests`，会员自身权限）：报名 + 成绩 + 团体分 + 材料 + 行程五源合并，按会员聚合；表单数据按查看者权限脱敏，普通会员只能看自己。
9. **⑨ 缴费台账**（`ct_registration.paid_at`，`ct:fee:read` / `ct:fee:review`）：`GET /fee-summary` 给应收/实收/欠费/未登记四栏、总金额与**凭证齐全率**、按组别与按人明细；`POST /fee/batch` 登记金额不一致需 `reason`（40229），逐条写审计。
10. **⑩ 节点催办**（`sys_remind_log`，`ct:notice`）：`GET /remind-preview` 先算目标（未提交 / 待审未处理 / 已录用未缴费三类），校验 `remind_days` 必须是正整数数组（40230）与赛事有无报名截止（40231）；`POST /remind-scan` **先过字典校验场景**（非法 40002）再判窗口，命中走站内信（复用既有通知域，无新表无新服务），`uq_remindlog(scene, biz_id, member_id, node)` 保证同节点不重复发，回包 `{sent, duplicated, targets, sceneLabel, notified}`。

配套底座改动：迁移 007（6 表 + 17 列 + 9 索引，文件头逐条标注「功能 ↔ 表列 ↔ 讨论区楼号」与暂缓清单）；`core/regflow.js` 抽出 `fieldsOf / validateForm / maskValue / maskFormData / history / approvedCount / nextWaitlistPos / resolveAdmit / promote`；`contest.js` 的 `POST /register` 与 `approve` 改为调用 regflow（**不新开第二套报名入口**）；`core/dict.js` +9 组 / 24 项；`core/auth.js` +3 权限点（副会长补 4 条、部长补 2 条，普通会员仍无审核面）；`app.js` 注册 `contestnxc` 模块。

#### 板块 U｜主题 6 前端治理台与数据（`frontend/js/views/nxcgov.js` + `main.js` + `seed.js` + `smoke.js`）

1. **新页 `#/nxcgov`（**599 行**）**：赛事选择器（默认落在报名数最多的外部赛事）+ **10 页签**（总览 / 报名表单 / 报名审核 / 名额候补 / 名单导出 / 外出差旅 / 材料归档 / 缴费对账 / 催办提醒 / 我的报名）+ 顶部「报名配置」弹窗（八项配置：模式、名额、自动候补、最小/最大人数、组别、行程审批、催办天数）——**演示新增一场比赛只需配置，不需要改代码**。
2. **表单模板可视化**：新增/编辑字段弹窗（类型、必填、敏感、校验正则、候选值），字段列表按 `sort` 排序，删除已填字段被后端 40211 拦住时前端提示改停用。
3. **脱敏反证在界面上可见**：列表「证件号」列显示打码值，明文只出现在带 `ct:export` 的导出按钮里，且点击弹二次确认；无权限账号（member）看不到该按钮，直接调接口也是 403。
4. **交互细节两处**：深层嵌套三元改模块级 `btn()` / `opBtns()` / `formView()` 消除（修掉 5 处少闭括号）；`/contests` 列表接口的 `division_config / remind_days` 是原始 JSON 串，前端加 `arrVal()` 兜底解析——**不改后端序列化，避免影响既有赛事页**。
5. **菜单与权限**：`main.js` 在「赛事」组追加 `{ key:'nxcgov', label:'非 XCPC 报名治理', any:['ct:read'] }`，注册视图模块；普通会员进来只看到「我的报名」相关页签，看不到审核面。
6. **seed 20.16 段**：蓝桥杯（id 4）改造成配置化示范赛（9 字段 / 6 报名 / 18 留痕 / 2 行程 / 7 材料 / 缴费记录 / 3 催办），新增天梯赛（id 6，`reg_mode=team`，3 团体分 + 9 条 import 成绩）、码蹄杯（id 7，`reg_mode=both`）；证件号统一合成占位 `42010120050101+序号+X`、手机号统一 `1380000xxxx`，不含真实个人信息。
7. **冒烟 [3] 段改写 + [48] 段新增**：[3] 把「报名必须指定队伍或个人」拆为「省略 `member_id` 按当前账号身份报名」+「无会员身份仍需显式指定对象（40081）」；[48] 按 ①~⑩ 分组写 109 处断言，含 3 组「无权限看不到明文 / 有权限看得到」的成对反证（沿用规则 10）。

#### 板块 V｜主题 7 联赛域骨架（`008_summer.sql` 的 `ms_` 9 表 + `msleague.js` 前半）

- 交付内容：联赛系列（同名同年唯一 40233、归档后禁改 40259）、场次（自动补 `round_no`、状态机 `unopened→running→finished→imported→archived` 不许跳级 40236、报名截止晚于开赛 40237）、赛程日历与撞车检测（同时段冲突 40235 + `detail`，`accept_conflict=1` 放行并回 `conflicts`；跨营同场不互斥）、OJ 账号绑定（批量逐行报错 40238 不整批失败、`/accounts/gap` 出缺 handle 名单）、场次报名（来源必须是名单 40247/40250、名单外报名回 `notInRoster`、逾期需教练 `force`、`from-roster` 一次生成并回报 `created/skipped/released/blocked`、`auto-release` 逾期释放并顺位递补）。
- v1.6 变更：`mountPrefix` 修脏前缀（D-10）使 `/api/meta/routes` 能正确列出 47 条 ms 路由；`/ms/rounds/:rid` 的 `PATCH` 支持把 `reg_deadline` 显式改回 `null`（催办 40254 由此可达）。
- 涉及文件：`backend/src/modules/msleague.js`、`backend/src/app.js`、`backend/src/migrations/008_summer.sql`。
- 验证：冒烟 [49] 段的系列/场次/日历/账号/报名五组断言；`GET /ms/calendar` 实测返回 `calendar[].list` 与 `conflictRounds`。

#### 板块 W｜主题 7 成绩双模式与逐题明细（`msleague.js` 中段）

- 交付内容：人工录入（逐行校验 40251，已确认锁定后需 `force=1` 40244）、榜单 CSV 导入（空表头 40239、未匹配超阈值整批回滚 40240、批次落 `ms_import_batch` 可 `rollback` 且重复回滚 40249）、逐题明细 `ms_solve`（补录保留原字段，不静默清零）、本场分析（无明细 40245，返回按题号统计的通过率与卡题排行）。
- v1.6 变更：修 D-2（导入写死 `prob_title=null` 并覆盖种子标题）、D-3（`POST /ms/rounds/:rid/solves` 原本只 `SELECT id`）。
- 涉及文件：`backend/src/modules/msleague.js`。
- 验证：新增断言「导入后逐题有标题」「补录后字段不丢」「回滚后成绩与明细同步消失」；演示库实测 round 5 只有 22 条 CSV 明细且全库无标题来源，rounds 1~4 各 143 条带标题。

#### 板块 X｜主题 7 补题闭环与三级复盘（`msleague.js` 后段）

- 交付内容：补题由未过题 `generate` 投影（40242 只能改自己的、教练可核验 `verified`）、状态流转 `pending→doing→solved→verified` + `scan-overdue` 逾期单列、`/makeups/stats` 回 `items/people/overallRate/overdueCount/leaderboard/byProblem`、`sync-wrongbook` 三级匹配进错题本；复盘 personal/team/round 三级（同级重复 40243 需 `overwrite=1`、个人复盘归属 40253、代写他人 403）。
- v1.6 变更：修 D-4、D-5；复盘响应回传解析后的 `member_id`，前端不再靠猜。
- 涉及文件：`backend/src/modules/msleague.js`、`backend/src/modules/wrongbook.js`（只读联动，未改）。
- 验证：冒烟断言「生成 → 流转 → 核验 → 同步错题本」全链 + 「二次递补幂等」；`/ms/summary` ⑩ 催办记录、⑨ 复盘数、⑦ 补题完成率三项可复算。

#### 板块 Y｜主题 7 名单治理（公示锁定 / 变更双签 / 缺勤淘汰，`campops.js` 前段）

- 交付内容：`camp_roster_lock` 轮次（发起公示 40265、未满 `public_days` 40264、重开 40263、已锁定禁删 40266、导出名单）+ `camp_roster_change` 双签（重复提交 40267、二签越权 40268、非名单成员移出 40269、变更落地写回名单）+ 缺勤预警与 `camp_elimination`（除名必填谈话记录 40270、候补补录需 `replaced_by` 40271、回滚）。
- v1.6 变更：修 D-6——`slotListOf()` 兼容 `checkin_slots` 两代格式；`absenceOf` 增返 `slotCount / spanDays / sundayDays / weekdayDays / window`，让「缺勤 N 次」这个数字可被复核（周日休息日不计入）。
- 涉及文件：`backend/src/modules/campops.js`。
- 验证：实测营期 1 为 2026-07-10~08-10（32 天、5 个周日、2 个时段），梯队分布 `main/second/backup` = 5/13/3+（member 3、4、20 为 backup）；断言「同一时段重复扫描计数不变」。

#### 板块 Z｜主题 7 后勤四件套（费用 / 留校 / 外出 / 黑名单，`campops.js` 中段）

- 交付内容：`camp_fee_plan` + `camp_fee_payment`（重名 40272、金额非法 40273、差额或减免未说明 40274、对账 `fee-audit`、批量登记、催办扫描幂等、票据 CSV 导出 40289）；`camp_stay_apply`（缺家长知情同意书 40275、手机号 40276、同起始日重复 40277、未绑定会员 40278、审核 `op:'reject'` 兼容、导出）；`camp_outing`（同时段重复 40279、销假、`/outings/overdue` 逾期清单）；`camp_blacklist`（`warn/block` 分级、block 需 `camp:ops` 40282、解除 40281、报名侧拦截 40262）。
- v1.6 变更：修 D-7（`dtOf/timeOf/hrsDiff` 三处时间污染）、修 D-8（`paidCount` 改按笔数并新增 `paidPeople` / `owing`、GET 参数改 query、催办响应补 `pushed`、黑名单解除兼容 `note`/`release_note`、越权统一 403）。
- 涉及文件：`backend/src/modules/campops.js`。
- 验证：实测 `camp_fee_payment` 全缴清仅 1 人、按笔数 ≥12 笔——「已缴人数」与「已缴笔数」必须分开显示，否则前端会拿 1 当 12；`/camps/1/outings/overdue` 修复后 `nowTime` 为标准 `YYYY-MM-DD HH:MM`。

#### 板块 AA｜主题 7 排班·入营·分组·每日一报（`campops.js` 后段）

- 交付内容：`camp_mentor_slot` + `camp_mentor_log`（日期非法 40283、一对一缺学员 40284、重叠检测、`mentor-coverage` 覆盖率）、`camp_entry_test`（成绩 0-100 逐行 40285、批量回 id 数组）、`camp_team_rule`（每组 2-6 人 40286、`preview` 真实预览不落库、`apply` 已存在分组需 `force=1` 40287）、`camp_daily_report`（五段 JSON 统计、日期非法 40290、同日重复生成/已发布重复推送 40288、发布后写 `publisher/pushed`）+ 治理台 `ops-summary` 15 项三档。
- v1.6 变更：指导记录的导师由 `slot_id` 自动带出（不再强制手填 `staff_member_id`）；排班重叠 SQL 补上漏传的 `slot_date` 占位符并过滤 `cancelled`；`ops-summary` 十五项补齐 `stage` 三档与待办计数（旧版留有 15 行重复块已删）。
- 涉及文件：`backend/src/modules/campops.js`。
- 验证：`daily-reports` 的 `attendance/task_stat/makeup_stat/roster_stat/safety` 是 JSON 列，前端按 `arrVal()` 兜底解析；断言「生成 → 重复生成被拦 → force 覆盖 → 发布 → 重复发布被拦」。

#### 板块 AB｜主题 7 前端治理台（`frontend/js/views/summergov.js` + `main.js`）

- 交付内容：`#/summergov` 18 个页签与 4.10 节 ①~㉑ 对应，顶部营期→系列→场次三级选择器（默认落在有场次的暑假营并优先已出成绩场次，三级全部记 sessionStorage），`main.js` 注册 `import summergov` + 合并进 `VIEWS` + 菜单挂在「训练与集训」组 `campgov` 之后、按 `ms:read OR camp:read` 显隐。
- v1.6 变更：写自己的代码时修掉 5 类自伤问题——非 async 箭头函数里写 `await`（2 处）、6 处括号不配平（自写扫描器一次定位）、`api.del()` 不带 body 导致 DELETE 传 `force/reason` 失效（统一改 `api.req('DELETE', path, body)`）、`confPend` 误用不存在的 `camp_signup.confirm_status`（改 `status='approved' AND confirmed_at IS NULL`）、日期字段 `camp_id` 与后端 `campId` 驼峰不一致。
- 涉及文件：`frontend/js/views/summergov.js`（新建）、`frontend/js/main.js`。
- 验证：`test/uismoke.js` 五身份 121 项全绿（见 11.21）；过程中修掉 D-11（observer 无 `camp:read` 整页报错）与催办按钮入口缺失。

#### 板块 AC｜主题 8 组队治理后端 8 项（`009_team.sql` + `teamgov.js` + `dict.js` + `auth.js` + `app.js`）

- 交付内容：`team_eval_model`（五维固定权重、同学期互斥）、`team_eval`（版本化 + 客观/人工/最终三段分 + 评级 + 强弱项）、`team_profile`（年级/专业/意向分工/可训时段/优势短板/目标/手机号/可见范围）、`team_apply` + `team_apply_confirm`（发起→邀请→本人确认→审核→建队锁号）、`team_change`（换人/退队/补位/拆分/重组/换队长，两级审批 + diff 留痕）、`team_archive`（学期快照 + 版本对比 + 目标赛事回写）、`team_rank_batch` + `team_rank`（六维加权 + 升降）、`team_qual` + `team_qual_item`（按排名自动筛 + 人工调整 + 发布/锁定）。
- 涉及文件：`backend/src/migrations/009_team.sql`（新建，296 行）、`backend/src/modules/teamgov.js`（新建，1561 行）、`backend/src/core/dict.js`（+16 组）、`backend/src/core/auth.js`（6 个权限点 + observer 补 `team:read`）、`backend/src/app.js`（modules 26 → 27）。
- 接口与字段：53 条 `/api/teamgov/*`（overview / defer / boundary / eval-models / evals / eval-matrix / eval-report / profiles / profile / applies / changes / archives / ranks / rank-batches / rank-history / quals / plans / recommendations / captain-candidates / change-history）；ALTER 3 表 17 列；错误码 40292~40360；字典 16 组（`team_confirm_status` 的拒绝值是 `declined` 不是 `refused`）。
- 验证：冒烟 [51]/[52] 两段（净增 92 项）覆盖评估模型权重校验、双轨复核、档案版本对比、申请确认与审核、调整两级审批与执行、排名升降、资格自动筛选与人工调整；9 类缺陷台账见 11.24。

#### 板块 AD｜主题 8 演示数据与冒烟（`seed.js` + `smoke.js`）

- 交付内容：`seed.js` 22.20 段 9 类数据——评估模型 1、评估 17（12 在队 + 5 候选，状态混合 archived/reviewed/draft）、信息 17、申请 2（`all_confirmed` 三人队 + `partial` 两人试训队）与确认 5、调整 3（executed 换队长并同步 `captain_member_id`、draft 换人、captain_ok 退队）、档案 2（published/draft）、排名批次 1 + 排名 7（六维 `parts` 手写）、资格 1 + 名单 7（前 2 正选、后 2 候补，第 3 人工改 `qualified` 并留原因）；`smoke.js` 新增 [51]/[52] 两段。
- 涉及文件：`backend/src/seed/seed.js`、`backend/test/smoke.js`（2406 → 2675 行）。
- 验证：`node src/seed/seed.js --force` 后逐表计数与上表一致（实测 `team_eval_model=1 / team_eval=17 / team_profile=17 / team_apply=2 / team_apply_confirm=5 / team_change=3 / team_archive=2 / team_rank_batch=1 / team_rank=7 / team_qual=1 / team_qual_item=7`）。

#### 板块 AE｜主题 8 前端组队治理台（`frontend/js/views/teamgov.js` + `main.js`）

- 交付内容：`#/teamgov` 7 页签（概览与边界 / 能力评估 / 队员信息 / 组队申请 / 调整审批 / 队伍档案 / 排名与资格），与 4.11 节 ①~⑧ 对应；概览页含暂缓与剔除清单、FR-TEAM-005 边界表；评估页含雷达图、能力矩阵、版本历史；申请页含确认/审核/撤回；调整页含 diff 弹窗与留痕表；档案页含版本对比、目标回写、发布归档；排名页含六维榜、批次历史、资格名单与人工调整、组队方案与建议。
- 涉及文件：`frontend/js/views/teamgov.js`（新建，541 行）、`frontend/js/main.js`（`import teamgov` + 合并 `VIEWS` + 菜单「赛事」组 `teams` 之后加「组队治理台」，`team:read` 显隐）。
- 验证：`test/uismoke.js` 5 身份 181 项全绿（见 11.25）；写入口显隐逐项对齐 `team:update / apply / rank`；过程中修 3 处自写语法错误（块注释里 `trn_*/camp_*` 提前闭合、两处 `then(modal(...))` 括号不配平）与 1 处 `location` 未定义（改为读 `window.location.hash`）。

#### 板块 AF｜主题 9 XCPC 后端 8 项 + 边界视图（`010_xcpc.sql` + `xcpcgov.js` + `dict.js` + `auth.js` + `app.js`）

- 交付内容：13 张表（`xc_season / xc_net / xc_net_team / xc_net_score / xc_qualify / xc_site / xc_site_alloc / xc_prep / xc_track / xc_review / xc_archive / xc_info / xc_member_log`）+ 18 条索引；57 条 `/api/xcpcgov/*`。
- 涉及文件：`backend/src/migrations/010_xcpc.sql`（新建）、`backend/src/modules/xcpcgov.js`（新建）、`backend/src/core/dict.js`（+21 组）、`backend/src/core/auth.js`（+13 个 `xc:` 权限点）、`backend/src/app.js`（模块 27 → 28）。
- 验证：`node test/smoke.js` [53]/[54] 两段全绿；`/api/health` 表数 143；`/api/meta/dicts` 143 组。

#### 板块 AG｜主题 9 演示数据与冒烟（`seed.js` + `smoke.js`）

- 交付内容：`seed.js` 22.30 段 7 类演示数据（赛季 1 / 预选赛 2 + 报名 5 / 成绩 3 / 资格 4 / 赛站 2 + 分配 3 / 准备 3 / 跟踪 2 + 复盘 1 / 档案 3 / 信息 4 / 人员变更 1）；`smoke.js` 新增 [53]（赛季 + 预选赛 + 资格）与 [54]（赛站 + 准备 + 赛况 + 档案 + 信息库）。
- 涉及文件：`backend/src/seed/seed.js`、`backend/test/smoke.js`（2675 → 2860 行）、`backend/test/probe-xcpc.mjs`（新增接口探针）。
- 验证：54 段 **1197 项通过 / 0 失败**；`--force` 重灌后 13 张 `xc_` 表逐表计数与 11.27 一致。

#### 板块 AH｜主题 9 前端 XCPC 赛事管理台（`frontend/js/views/xcpcgov.js` + `main.js`）

- 交付内容：`#/xcpcgov` 8 页签（概览与边界 / 网络预选赛 / 正赛资格 / 赛站分配 / 参赛准备 / 赛况复盘 / 成果档案 / 信息库日历）。
- 涉及文件：`frontend/js/views/xcpcgov.js`（新建）、`frontend/js/main.js`（import + VIEWS + 菜单「XCPC 赛事管理」，`xc:read` 显隐）。
- 验证：`test/uismoke.js` 5 身份 251 项全绿；四个写入口按 `api.can()` 逐项反证显隐。

### 12.3 底座、数据与合规板块

| 板块 | 文件 | 变更内容 | 验证 |
| --- | --- | --- | --- |
| 迁移 | `backend/src/migrations/004_camp_ext.sql` | 集训域 8 张表 + 21 列扩展 + 10 条索引；文件头写「功能编号 ↔ 表列 ↔ 讨论区热度」对照与暂缓清单 | 迁移台账出现 `004_camp_ext`；`/api/health` 表数 77 |
| 模块注册 | `backend/src/app.js` | 追加 `campgov / campsup / camplan`（共 22 个模块） | 启动无路由冲突，路由 357 条 |
| 字典 | `backend/src/core/dict.js` | 集训 12 组枚举 + `paper_type` 增 `camp`；**本轮补 `camp_material_action.lost` 与新增 `item_condition` 组** | `/api/meta/dicts` 返回 **53 组 / 249 行**；冒烟 [44] 两条字典断言 |
| 演示数据 | `backend/src/seed/seed.js` | 第 20 段（20.0~20.15）：请假 6 单、课表版本 3（含 2 模板）、**物资 5 类 386 件 + 流水 63 条（四类动作齐全）**、营员补充 17 人、安全报备 5 条、公告 3 条、课程反馈 23 条、营内小结 45 篇、营内套题 3 场、候补 3 人与拒绝 2 条等；人员一律化名 | `--force` 重灌两次结果一致；`matprobe` 直查台账自洽、异常行 0 |
| 派生产物 | `backend/data/routes.txt` | 两次重生成：改名 `signups2 → signup-board` 后一次（仍 355 条），本轮新增两条物资接口后一次 | **357 条 / camps 72 条**，清单无 `signups2` 残留 |
| 派生产物 | `backend/sql/schema-mysql.sql` | 由运行库镜像重导 | CREATE TABLE 75、索引 28、TEXT DEFAULT 0、UNIQUE 24、PRIMARY KEY 76 |
| 测试框架 | `backend/test/smoke.js` | [30]~[45] 共 16 段 **147 项**集训断言；[44] 由 4 项扩到 6 项；新增 [45] 边界回归段 24 项；[29] 化名检查改 sha256 前 16 位哈希比对（清单本身不进仓库）；修 4 处测试自身缺陷（选营条件、裸数组解构、悬空变量、改名同步） | **503 通过 / 0 失败**（历史轨迹 353 → 476 → 477 → 499 → 503） |
| 合规扫描 | 工作区 `realname-scan.js` | 全仓文件 + 运行库 TEXT 列双扫，后缀覆盖 `.js/.mjs/.json/.md/.sql/.html/.css/.txt/.yaml/.yml/.sh/.ps1` | 本轮改动后复扫：**文件 0 处、数据库 0 条** |
| 文档 | `backend/README.md`、`README.md` | 4.7 节 15 项对照、第 6 节规则 24~32、第 5 节补集训 50 个错误码、第 11 节测试记录（含写链路实操）、第 12 节改为**按功能板块**登记；根 README 同步规模数字（357 / 53 组 / 503 项） | 与 `data/routes.txt`、`schema-mysql.sql`、冒烟输出逐项核对 |
| 迁移（v1.4） | `backend/src/migrations/005_contest_ext.sql` | 赛事治理 14 张表 + 7 个 ALTER 列；文件头写「11 项功能 ↔ 表列 ↔ 讨论区楼号」对照与暂缓清单 | 迁移台账出现 `005_contest_ext`；`/api/health` 表数 **91** |
| 模块注册（v1.4） | `backend/src/app.js` | 追加 `contestgov`（共 23 个模块） | 启动无路由冲突，路由 **415 条** |
| 权限（v1.4） | `backend/src/core/auth.js` | 副会长补 `ct:notice / ct:role / ct:checkin / ct:issue`，部长补 `ct:notice / ct:checkin / ct:issue`；赛事细分权限共 11 个 | 冒烟「普通会员无权评奖」等越权断言通过 |
| 字典（v1.4） | `backend/src/core/dict.js` | 新增 19 组赛事枚举：`ct_notice_type / ct_notice_level / ct_notice_target / ct_proposer_level / ct_problem_source / ct_problem_status / ct_seal_status / ct_review_verdict / ct_role_type / ct_role_status / ct_publicity_scope / ct_publicity_status / ct_objection_status / ct_issue_type / ct_issue_status / ct_checkin_method / ct_board_state / ct_cert_status / ct_similarity_verdict` | `/api/meta/dicts` 返回 **72 组**；冒烟断言 `ct_role_type` 10 项、`ct_board_state` 5 项 |
| 错误码（v1.4） | `backend/src/modules/contestgov.js` | 赛事治理错误码统一收口到 **40170~40204**（35 个），与集训域 40120~40169、组队/赛事旧段不再重号 | 冒烟按新码断言（40183/40184/40185/40186/40188/40190/40199/40201/40204）全部命中 |
| 演示数据（v1.4） | `backend/src/seed/seed.js` | 13b 段：2 公告 + 回执、4 命题人、6 题 + 6 评审、9 排班、1 奖项规则 + 4 奖次、1 公示 + 1 异议、12 证书、1 模板、2 工单、2 签到码 + 12 签到、滚榜 `final/4`、3 查重 | `--force` 重灌两次结果一致；14 张新表均有数据 |
| 派生产物（v1.4） | `backend/data/routes.txt`、`backend/sql/schema-mysql.sql` | 重生成：路由 **415 条**；DDL **89 个 CREATE TABLE**、AUTO_INCREMENT 90、UNIQUE 31、PRIMARY KEY 90、TEXT DEFAULT 0 | 与 `/api/health`（91 表）、README 数字逐项一致 |
| 测试框架（v1.4） | `backend/test/smoke.js` | 新增第 [46] 段 **61 项**；新段用块级作用域隔离变量；签到/滚榜用例改在模板空赛事上跑 | **564 通过 / 0 失败**（历史轨迹 503 → 564） |
| 文档（v1.4） | `backend/README.md`、`README.md` | 新增 4.8 节 11 项对照、第 5 节赛事治理 35 个错误码、第 11.6~11.9 本轮测试记录（环境/冒烟/缺陷台账/前端验收）、第 12 节板块 P~R；根 README 同步 415 / 89 / 72 | 与 `routes.txt`、`schema-mysql.sql`、冒烟输出逐项核对 |
| 迁移（v1.4.1） | `backend/src/migrations/006_ct_role_slot.sql`（新增）、`005_contest_ext.sql`（索引定义修正） | `uq_ctrole` 由 `(contest_id, member_id, role, duty_date)` 改为含 `IFNULL(duty_date,''), IFNULL(slot,'')`；005 保新库建对，006 纠已建库（`DROP INDEX IF EXISTS` 幂等） | 迁移台账新增 `006_ct_role_slot`；`/api/health` 仍 **91 表**；同人同日「上午场 + 下午场」连班可写入 |
| 字典（v1.4.1） | `backend/src/core/dict.js` | 新增 `ct_role_slot`（morning/afternoon/evening/fullday）；批次注释「以下 17 组」笔误订正为 20 组 | `/api/meta/dicts` 返回 **73 组**（赛事域 `ct_*` 20 组）；`dict.validate` 非法值统一 40002 |
| 错误码（v1.4.1） | `backend/src/modules/contestgov.js` | 新增 **40205 / 40206 / 40207 / 40313**；`40176` 与 `40177` 拆义（后者专指「没有可封存的题目」）；本域码段由 40170~40204 扩至 **40170~40207 + 40313** | 冒烟 [46]/[47] 按新码断言全部命中；第 5 节表同步 |
| 接口（v1.4.1） | `backend/src/modules/contestgov.js` | 新增 `POST /contests/:id/problems/seal-all`、`POST /contests/:id/problems/unseal-all`；`/roles/batch` 回包加 `errors[]`；`/checkin/stats` 加 `outside`；`/gov-summary` 加 `checkinExpect / checkinChecked / checkinOutside`；`/contests/:id/problems` 脱敏字段置 null | `node test/dump-routes.js` → **417 条**（contests 45 条）；逐条在 [47] 段有断言 |
| 演示数据（v1.4.1） | `backend/src/seed/seed.js` | accounts 段补 `vp / 123456`（副会长「周八」），演示账号 6 → **7 个** | 7 账号逐一登录取 `/auth/me`，`vp` 得 8 条 `ct:*` 权限且无 `ct:propose / ct:award` |
| 派生产物（v1.4.1） | `backend/data/routes.txt`、`backend/sql/schema-mysql.sql` | 重生成：路由 **417 条**；DDL 89 个 CREATE TABLE、AUTO_INCREMENT 90、UNIQUE 31、PRIMARY KEY 90、TEXT DEFAULT 0、**索引 46 条（含 1 条函数索引）** | `uq_ctrole` 导出为 ``CREATE UNIQUE INDEX `uq_ctrole` ON `ct_role` (`contest_id`, `member_id`, `role`, (IFNULL(`duty_date`, '')), (IFNULL(`slot`, '')));``，括号配平自检 0 |
| 派生工具（v1.4.1） | `backend/test/mysql-ddl.js` | 索引解析由 `\(([^)]*)\)` 改为括号配平扫描 + 顶层逗号切分；表达式键按 MySQL 函数索引语法加外层括号；自检新增「表达式索引数 / 括号不配对索引语句数」 | 修前 `uq_ctrole` 被切坏成非法 SQL；修后自检 0 且 45 条普通索引写法不变 |
| 前端（v1.4.1） | `frontend/js/ui.js`、`frontend/js/views/contestgov.js` | `formModal` 支持 `desc`（修全站 30+ 处静默失效）；新增「⑬ 我的赛事」页签；`memberOpts()` 三处下拉；时段下拉 + `slotLabel`；整卷封存/解密按钮；题面 `🔒 保密中` 列；签到「非报名到场」卡 | `node --check` 通过；jsdom 双身份 13 页签复检通过（11.14）；`formModal desc` 单元验证通过 |
| 测试框架（v1.4.1） | `backend/test/smoke.js` | 新增第 **[47] 段**（103 处断言调用，变量前缀 `x` 块级隔离，动态选满编队伍并优先含 member id 3 的队，条数断言用 `xTotal` 不写死）；[46] 段按新规则改写 2 条（61 → 64 项）；审计类断言统一用 `admin` token | **670 通过 / 0 失败**（历史轨迹 503 → 564 → 670） |
| 文档（v1.4.1） | `backend/README.md`、`README.md` | 第 2 节补 `vp` 账号；4.8 节改写封存/排班/签到口径并加第 13 页签；第 5 节错误码表补 40177/40205~40207/40313；第 6 节规则 34/36/38 重写并新增 41~44；第 7 节测试口径更新；第 8 节加 v1.4.1 前端三处改动；新增 **11.10~11.14** 复检记录；第 12 节新增板块 S 与 12.3 十行 v1.4.1 登记；根 README 同步 417 / 73 / 670 / 13 页签 | 与 `routes.txt`、`schema-mysql.sql`、`/api/health`、`/api/meta/dicts`、冒烟输出逐项核对 |
| 迁移（v1.5） | `backend/src/migrations/007_nxc.sql`（新增） | 非 XCPC 报名域 **6 张表**（`ct_form_field / ct_reg_history / ct_trip / ct_doc / ct_team_score / sys_remind_log`）+ **17 个 ALTER 列**（`ct_contest` +8、`ct_registration` +6、`ct_result` +3）+ **9 条索引**（含 4 条唯一：`uq_ctfield / uq_ctdoc / uq_cttscore / uq_remindlog`）；文件头逐条标注「功能编号 ↔ 表列 ↔ 讨论区楼号」与暂缓清单 | 迁移台账新增 `007_nxc`；`/api/health` 表数 91 → **97**（业务表 **95**）；`uq_ctreg_queue` 生效（同赛事候补位次不重复） |
| 公共层（v1.5） | `backend/src/core/regflow.js`（新增） | 抽出 `fieldsOf / validateForm / maskValue / maskFormData / history / approvedCount / nextWaitlistPos / resolveAdmit / promote / now`，由 `contest.js` 与 `contestnxc.js` **共用同一套报名流**；`resolveAdmit` 对已在候补队列的记录原位返回位次（缺陷 8） | 既有 [3]/[4]/[46]/[47] 段报名与审核断言无回归；[48] 段 109 项通过 |
| 模块注册（v1.5） | `backend/src/app.js` | 追加 `contestnxc`（共 **24 个模块**） | 启动无路由冲突，路由 **450 条**；`/contests` 前缀由 45 → **64** 条，其余 14 条挂在 `/contest-registrations`、`/my/registrations`、`/members/:id/contests` 等前缀下 |
| 权限（v1.5） | `backend/src/core/auth.js` | `PERMS` 新增 3 个赛事域权限点 `ct:form / ct:trip / ct:notice`，并把 `ct:approve / ct:export` 补进副会长、`ct:form / ct:trip` 补进部长；普通会员仍只有 `ct:read / ct:register` | 实测 7 账号权限：admin 155、president/vp 114、coach 96、director 86、member **42**、observer 44；冒烟含 member 越权 403 断言 |
| 字典（v1.5） | `backend/src/core/dict.js` | 新增 9 组 / 24 项：`ct_reg_mode / ct_reg_field_type / ct_reg_status`（含 waitlist）`/ ct_division`（9 项）`/ ct_transport / ct_trip_status / ct_doc_type / ct_result_source / ct_remind_scene` | `/api/meta/dicts` 返回 **82 组 / 379 项**；`ct_division` 9 项与 `ct_reg_field_type` 7 项在 [48] 段有断言 |
| 错误码（v1.5） | `backend/src/modules/contestnxc.js` | 新段 **40208~40232**（23 个实占号，40216 / 40217 预留空号不复用），覆盖 rows 空、字段非法、表单校验、禁删已填、非驳回重提、重复撤回、无需转正、缺原因、手机号、模式限制、组别未启用、超上限、导出无列、无成绩、返程早于出发、审批非法流转、缺紧急联系人、材料去重/禁删、缴费差额、催办参数、非本人 | 第 5 节表逐项登记；[48] 段按新码断言全部命中 |
| 演示数据（v1.5） | `backend/src/seed/seed.js` | 新增 **20.16 段**：蓝桥杯（id 4）改造成配置化示范赛（9 字段 / 6 报名 / 18 留痕 / 2 行程 / 7 材料 / 缴费 / 3 催办），新增天梯赛（id 6，team）与码蹄杯（id 7，both）；`permNames` 补 3 个新权限点中文名 | `--force` 重灌后实测：报名 20 行 = approved 14 / pending 3 / waitlist 2（位次均 1）/ withdrawn 1，留痕 18（submit 6 / approve 7 / waitlist 2 / reject 1 / resubmit 1 / withdraw 1），字段 9（敏感 2、select 1），团体分 3，材料 verified 3 / 待核 4，成绩 `division` 三组分布正确 |
| 派生产物（v1.5） | `backend/data/routes.txt`、`backend/sql/schema-mysql.sql`、`backend/test/mysql-ddl.js` | 重生成：路由 **450 条**；DDL **95 个 CREATE TABLE / 55 条索引（`CREATE UNIQUE INDEX` 15 条，另有 20 处表内 UNIQUE 约束）/ 2 条表达式索引 / TEXT DEFAULT 0 / 括号不配对 0**；工具修复——SQLite 的表达式索引导出时**剥掉重复的 `IFNULL(col,'')` 外壳**（MySQL 8 合法函数键写法为 `(IFNULL(col,''))`），同时**保留反引号列名**以兼容 `read_timeout` 等保留字索引名（该回归在 v1.4.1 的 46 条索引里被跳过，本轮新增同名索引后暴露） | 三处计数与 `/api/health`（97 表）、README 规模数字逐项一致；自检行「括号不配对索引语句」为 0 |
| 测试框架（v1.5） | `backend/test/smoke.js` | [3] 段报名语义改写（1 条 → 2 条）；新增第 **[48] 段**（109 处 `check(`，变量块级隔离，名额递补链路改写成确定性序列：approve A/B 满额 → C/D 转候补 → reject A 递补 C → reject B 递补 D → B 重提排到候补末尾 → 撤回 approved 队列空时 `promoted:[]` → E 补位 → F 遇满转候补 → 强制转正 → 再转正 40214） | **780 通过 / 0 失败**（历史轨迹 503 → 564 → 670 → **780**） |
| 前端（v1.5） | `frontend/js/views/nxcgov.js`（新增 **599 行**）、`frontend/js/main.js` | 10 页签治理台 + 报名配置弹窗 + 字段模板管理 + 候补队列 + 三模板导出与明文二次确认 + 行程/材料/缴费/催办弹窗 + 「我的报名」；菜单「赛事」组新增入口，视图按 `ct:read` 显隐 | jsdom 双身份（coach / member）点完 10 页签与 6 弹窗，**控制台错误 0**；`node --check`（拷 `.mjs`）通过 |
| 合规扫描（v1.5） | 全仓 + 运行库 | 复扫真实姓名清单（sha256 比对）与敏感串：新增 seed 的证件号/手机号为合成占位（`42010120050101+序号+X` / `1380000xxxx`），文档与代码不含真实个人信息；`data/*.db`、`*.db.bak*`、日志、`.env` 均在 `.gitignore` 内 | 推送前扫描 0 命中；`git status` 无未忽略的本地文件 |
| 文档（v1.5） | `backend/README.md`、`README.md` | 新增 **4.9 节**（10 项功能对照 + 8 条设计取舍 + 暂缓）；第 4 节表数/字典/索引/迁移/演示库规模刷新；第 5 节 40208~40232 表；第 6 节规则 **45~54**；第 7 节规模数字与测试脚本清单；第 8 节 10 视图 33 页面 + `nxcgov.js` 文件行；第 9 节已实现/暂缓追加；第 10 节答辩脚本扩到 **42 步**（新增 38~41）；新增 **11.15~11.18** 测试记录；第 12 节新增 v1.5 行、板块 T/U、12.3 十二行；根 README 同步 450 / 95 / 82 / 780 / 33 页面与主题 6 段落 | 与 `routes.txt`、`schema-mysql.sql`、`/api/health`、`/api/meta/dicts`、冒烟输出逐项核对 |

| 迁移（v1.6） | `backend/src/migrations/008_summer.sql`（同学批次引入，本轮复核） | 暑假集训域 **22 张新表**（`ms_series / ms_round / ms_account / ms_registration / ms_result / ms_solve / ms_import_batch / ms_makeup / ms_review` + `camp_roster_lock / camp_roster_change / camp_elimination / camp_fee_plan / camp_fee_payment / camp_stay_apply / camp_outing / camp_blacklist / camp_mentor_slot / camp_mentor_log / camp_entry_test / camp_team_rule / camp_daily_report`）+ **11 条 ALTER 增列 + 41 条索引**；文件头逐条写「功能 ↔ 表列 ↔ 讨论区楼号」 | 迁移台账出现 `008_summer`；冒烟库与演示库均为 118 张表（117 业务表 + `schema_migrations`） |
| 模块注册（v1.6） | `backend/src/app.js` | 追加 `msleague / campops`（共 **26 个模块**）；并修 `mountPrefix` 未还原 `\/` 转义导致的脏前缀（D-10） | 启动无路由冲突，路由 **555 条**；`/api/meta/routes` 锚定 `^/api/ms/` 命中 47 条（修前 0 条） |
| 权限（v1.6） | `backend/src/core/auth.js`（同学批次引入，本轮逐点实测） | 联赛域 `ms:read / ms:manage / ms:result`，治理域 `camp:read / camp:signup / camp:roster / camp:fee / camp:ops / camp:update / camp:notice`；其中 `camp:update`、`camp:notice` 仅经 `camp:*` 通配授给 coach / president / super_admin | 全仓权限点 **61** 个、角色 **8** 个；`uismoke` 五身份的按钮显隐逐条对上 |
| 字典（v1.6） | `backend/src/core/dict.js` | 新增 **24 组**：`ms_platform / ms_series_status / ms_round_status / ms_reg_status / ms_solve_status / ms_result_source / ms_makeup_status / ms_makeup_source / ms_review_level / roster_lock_stage / roster_change_type / roster_change_status / elimination_type / elimination_status / camp_fee_status / camp_fee_method / stay_apply_status / outing_type / outing_status / blacklist_source / blacklist_level / blacklist_status / mentor_mode / team_rule_mode`；`ct_remind_scene` 复用并含 `ms_reg / ms_makeup` | `/api/meta/dicts` 返回字典键 **106** 组；前端下拉全部走 `dictOptions()` 同源，不写死中文 |
| 错误码（v1.6） | `backend/src/modules/msleague.js`、`campops.js` | 新段 **40233~40290**（实测 **51** 个实占号，40241/40248/40257/40258/40260/40261/40280 预留不复用）；「必须写原因」类合并到 **40274**、「无可处理记录」合并到 **40289** | 第 5 节新增对照表；冒烟按码逐条断言 |
| 接口（v1.6 本轮补） | `backend/src/modules/msleague.js` | 新增 **`POST /ms/rounds/:rid/reminders/scan`**（报名截止与补题逾期催办，幂等复用 `sys_remind_log`，参数 `scenes / nodes / ignore_window`）——这是 008 文件头声明为第 3 项功能、但运行时一直没有实现接口的唯一差集 | ms 域路由 47 → **48**；本轮新增 10 项断言全绿 |
| 演示数据（v1.6） | `backend/src/seed/seed.js`（同学批次引入，本轮复核） | 1780 行起 ms 域（系列 / 场次 / 账号 / 报名 / 成绩 / 逐题 / 补题 / 复盘）、2011 行起每日一报、22.19 段催办日志；round 5 为 22 条无标题 CSV 明细，rounds 1~4 各 143 条带标题 | 冒烟与 uismoke 均以该库为基准跑通；`/ms/makeups/stats` 与看板 `makeupRate` 同口径（容差 12 以内断言） |
| 派生产物（v1.6） | `backend/data/routes.txt`、`backend/sql/schema-mysql.sql` | 重生成：路由 450 → **555 条**；DDL 95 → **117 个 CREATE TABLE / 2033 个列定义 / 96 条索引 / UNIQUE 53 / PRIMARY KEY 118 / 表达式索引 5**，并新增「逐表 `PRAGMA table_info` 与 DDL 列数比对」自检 | 两项均 0 差异；`.gitignore` 注释里的 450 条同步改为 555 条 |
| 派生工具（v1.6） | `backend/test/mysql-ddl.js` | 修 **静默丢列**缺陷：新增 `stripSqlComments()`（跳过字符串字面量里的 `--`）+ `splitTop()` 增加单引号态；`DOMAIN` 补 `ms_` 域；头注释改为「源结构 = `data/icpc.db`（迁移 001~008 全量）」 | 修前 `ms_series` 17 列只吐 5 列、40+ 张表缺列；修后 117 张表逐表列数与运行库完全一致 |
| 前端（v1.6） | `frontend/js/views/summergov.js`（新增 **1636 行**）、`frontend/js/main.js` | 18 页签治理台 + 三级选择器 + 弹窗表单 + 逐题矩阵 + 分组真实预览；菜单「训练与集训」组注册 `summergov`，视图按 `ms:read OR camp:read` 显隐；无营期权限时降级为联赛只读视图（D-11） | `node test/uismoke.js all` 五身份 121 项全绿 |
| 测试框架（v1.6） | `backend/test/smoke.js`、`backend/test/uismoke.js`（新增 **228 行**） | [49]/[50] 两段扩写：4 项断言前提改写（未归档终态、40256 探测身份、逾期释放目标场次、复盘基线）、新增催办 10 项、越权与补录标题等反证；`uismoke.js` 自带零依赖 DOM 垫片起真实服务做前端渲染验收 | **50 段 1040 通过 / 0 失败**（接手 867/9 且崩溃 → 1030/0 → 1040/0）；前端 121 项全绿 |
| 合规扫描（v1.6） | 全仓 + 运行库 | 新增文件与改动均无真实姓名/证件号；`data/*.db`、`*.db.bak*`、`*.log`、`secret.key`、`probe*` 全部在 `.gitignore` 内；临时探针与运行日志提交前已删除，同学原有 `probe.js / probe2.js` 保持原样 | 提交前 `git status` 仅 **7 改 + 2 新增**，无运行期产物 |
| 文档（v1.6） | `backend/README.md`、`README.md` | 新增 **4.10 节**（21 项对照 + 设计取舍 + 暂缓）；第 5 节 40233~40290 码表；第 7 节规模与四个测试脚本；第 8 节 11 视图 34 页面；第 9 节补 21 项与集训侧暂缓；第 10 节新增第 38~41 步演示脚本；第 11 节新增 11.19~11.22；第 12 节板块 V~AB 与 v1.6 行；根 README 同步 555 / 117 / 34 / 1040 | 文档内所有规模数字均为本机实测（模块 26、字典 106、权限 61、迁移 1671 行、008 456 行），未沿用外部机器历史数字 |

| 迁移（v1.7） | `backend/src/migrations/009_team.sql`（新增 **296 行**） | 组队治理域 **11 张新表**（`team_eval_model / team_eval / team_profile / team_apply / team_apply_confirm / team_change / team_archive / team_rank_batch / team_rank / team_qual / team_qual_item`）+ **3 表 17 列 ALTER**（`team_team` 7 / `team_member` 3 / `team_recommend` 7）+ **18 条索引**；文件头逐条写「功能编号 ↔ 表列 ↔ 讨论区楼号」与剔除/暂缓清单（FR-TEAM-005 剔除、性格匹配/默契度/AI 暂缓） | 迁移台账新增 `009_team`；`/api/health` 表数 130（业务表 128） |
| 模块注册（v1.7） | `backend/src/app.js` | 追加 `teamgov`（共 **27 个模块**） | 启动无路由冲突，路由 **608 条**；`/api/teamgov/*` **53 条** |
| 权限（v1.7） | `backend/src/core/auth.js` | 新增 `team:read / team:create / team:update / team:approve / team:rank / team:apply`；副会长补 `team:update / approve / rank`，队长补 `team:apply / approve`，会员补 `team:apply`，`observer` 补 `team:read` | 全仓权限点 **64** 个（含 13 个通配）、角色 8 个；`uismoke` 5 身份按钮显隐逐条对上 |
| 字典（v1.7） | `backend/src/core/dict.js` | 新增 **16 组**：`team_type / team_eval_source / team_eval_status / team_eval_rating / team_profile_visibility / team_captain_mode / team_apply_status / team_confirm_status / team_change_type / team_change_status / team_archive_status / team_qual_target / team_qual_result / team_qual_status / team_member_source / team_recommend_status`；`team_confirm_status` 的拒绝值统一为 `declined` | `/api/meta/dicts` 返回字典键 **122** 组 |
| 错误码（v1.7） | `backend/src/modules/teamgov.js` | 新段 **40291~40360**（实测 **69** 个实占号，40291 预留） | 第 5 节新增对照表；[51]/[52] 段按码逐条断言 |
| 演示数据（v1.7） | `backend/src/seed/seed.js` | **22.20 段** 9 类：模型 1 / 评估 17 / 信息 17 / 申请 2 + 确认 5 / 调整 3 / 档案 2 / 排名批次 1 + 排名 7 / 资格 1 + 名单 7 | `--force` 重灌后逐表计数与 11.24 一致 |
| 派生产物（v1.7） | `backend/data/routes.txt`、`backend/sql/schema-mysql.sql` | 重生成：路由 555 → **608 条**；DDL 117 → **128 个 CREATE TABLE / 110 条索引**，`TEXT DEFAULT 0` 为 0、括号不配对 0 | 与 `/api/health`（130 表）、README 数字逐项一致 |
| 测试框架（v1.7） | `backend/test/smoke.js`、`backend/test/uismoke.js` | 新增 [51]/[52] 两段（2406 → 2675 行）；`uismoke.js` 扩 teamgov 7 页签 + 3 条权限显隐反证（228 → 251 行） | **1132 通过 / 0 失败**；前端 5 身份 **181 项**全绿 |
| 前端（v1.7） | `frontend/js/views/teamgov.js`（新增 **541 行**）、`frontend/js/main.js` | `#/teamgov` 7 页签（概览边界 / 能力评估 / 队员信息 / 组队申请 / 调整审批 / 队伍档案 / 排名资格）；菜单「赛事」组 `teams` 之后注册「组队治理台」，`team:read` 显隐 | `node test/uismoke.js all` 5 身份 181 项全绿 |
| 文档（v1.7） | `backend/README.md`、`README.md` | 新增 **4.11 节**（8 项 + 1 边界视图，逐条楼号）、第 5 节 40291~40360 码表、第 11 节 11.23~11.26、第 12 节 v1.7 行与板块 AC~AE、12.3 十行；根 README 同步 608 / 128 / 122 / 1132 / 35 页面 | 所有规模数字本机实测（模块 27、字典 122、权限 64、索引 110、迁移 009 296 行、`teamgov.js` 1561 行） |
| 迁移（v1.8） | `backend/src/migrations/010_xcpc.sql`（新增） | XCPC 域 **13 张新表**（`xc_season / xc_net / xc_net_team / xc_net_score / xc_qualify / xc_site / xc_site_alloc / xc_prep / xc_track / xc_review / xc_archive / xc_info / xc_member_log`）+ **18 条索引**；文件头逐条写「功能编号 ↔ 表列 ↔ 讨论区楼号」与暂缓清单 | 迁移台账新增 `010_xcpc`；`/api/health` 表数 143（业务表 141） |
| 模块注册（v1.8） | `backend/src/app.js` | 追加 `xcpcgov`（共 **28 个模块**） | 启动无路由冲突，路由 **664 条**；`/api/xcpcgov/*` **57 条** |
| 权限（v1.8） | `backend/src/core/auth.js` | 新增 `xc:read / write / review / qualify / site / prep / track / archive / publish / export`；`president`/`coach` 得 `xc:*`，副会长 10 点、部长 6 点、队长 `read+prep`、会员/观察员 `read` | `uismoke` 5 身份按钮显隐逐条对上 |
| 字典（v1.8） | `backend/src/core/dict.js` | 新增 **21 组**：`xc_season_level / xc_season_status / xc_net_status / xc_review_status / xc_score_source / xc_violation_type / xc_member_change / xc_qualify_status / xc_site_status / xc_alloc_mode / xc_alloc_status / xc_prep_status / xc_receipt_status / xc_visa_status / xc_risk_level / xc_track_stage / xc_warn_level / xc_abnormal_type / xc_award_level / xc_info_type / xc_info_status` | `/api/meta/dicts` 返回字典键 **143** 组 |
| 错误码（v1.8） | `backend/src/modules/xcpcgov.js` | 新段 **40361~40392**（实测 32 个，连续无空号） | [53]/[54] 段按码逐条断言 |
| 演示数据（v1.8） | `backend/src/seed/seed.js` | **22.30 段** 7 类：赛季 1 / 预选赛 2 + 报名 5 / 成绩 3 / 资格 4 / 赛站 2 + 分配 3 / 准备 3 / 跟踪 2 + 复盘 1 / 档案 3 / 信息 4 / 变更 1 | `--force` 重灌后逐表计数与 11.27 一致 |
| 派生产物（v1.8） | `backend/data/routes.txt`、`backend/sql/schema-mysql.sql` | 重生成：路由 608 → **664 条**；DDL 128 → **141 个 CREATE TABLE / 130 条索引**，`TEXT DEFAULT 0` 为 0、括号不配对 0 | 与 `/api/health`（143 表）、README 数字逐项一致 |
| 测试框架（v1.8） | `backend/test/smoke.js`、`backend/test/uismoke.js` | 新增 [53]/[54] 两段（+65 项）；`uismoke.js` 扩 xcpcgov 8 页签 + 4 条权限显隐反证 | **1197 通过 / 0 失败**；前端 5 身份 **251 项**全绿 |
| 前端（v1.8） | `frontend/js/views/xcpcgov.js`（新增）、`frontend/js/main.js` | `#/xcpcgov` 8 页签；菜单「赛事」组 `contestgov` 之后注册「XCPC 赛事管理」，`xc:read` 显隐 | `node test/uismoke.js all` 5 身份 251 项全绿 |
| 文档（v1.8） | `backend/README.md`、`README.md` | 新增 **4.12 节**（8 项 + 1 边界视图，逐条楼号）、第 11 节 11.27~11.30、第 12 节 v1.8 行与板块 AF~AH；根 README 同步 664 / 141 / 143 / 1197 / 36 页面 | 所有规模数字本机实测（模块 28、字典 143、索引 130、迁移 010、`xcpcgov.js` 57 接口） |
| 迁移（v1.9） | `backend/src/migrations/011_mbti.sql` | 新建 **13 表 + 15 索引**；13 表全部补齐 `created_by/created_at/updated_by/updated_at/is_deleted` | 删库重建后 seed 13 表计数与 11.31 一致 |
| 模块注册（v1.9） | `backend/src/app.js` | 追加 `mbtigov`（共 **29 个模块**） | 启动无路由冲突，路由 **717 条**；`/api/mbtigov/*` **52 条** |
| 字典与权限（v1.9） | `backend/src/core/dict.js`、`auth.js` | 字典 +17 组（143 → **160**）；`mb:` 共 8 个权限点 + `mb:*`，按 7 个角色分配（president/coach 全量、副会长 7、部长 5、队长 read+team、会员/观察员 read） | [55] 断言 `mb_type` 16 型、字典 160 组；uismoke 逐角色反证显隐 |
| 错误码（v1.9） | `backend/src/modules/mbtigov.js` | 新段 **40393~40432**（实测 40 个，连续无空号） | [55]/[56] 按码逐条断言 |
| 派生产物（v1.9） | `backend/data/routes.txt`、`backend/sql/schema-mysql.sql` | 重生成：路由 664 → **717 条**；DDL 141 → **154 个 CREATE TABLE / 149 条索引**，`TEXT DEFAULT 0` 为 0、括号不配对 0 | 与 `/api/health`（154 表）、README 数字逐项一致 |
| 测试框架（v1.9） | `backend/test/smoke.js`、`backend/test/uismoke.js` | 新增 [55]/[56] 两段（+49 项）；`uismoke.js` 扩 mbtigov 7 页签 + 4 条权限显隐反证 | **1246 通过 / 0 失败**；前端 5 身份 **316 项**全绿 |
| 前端（v1.9） | `frontend/js/views/mbtigov.js`（新增）、`frontend/js/main.js` | `#/mbtigov` 7 页签；菜单「画像与考核」组首位注册「性格与协作偏好」，`mb:read` 显隐 | `node test/uismoke.js all` 5 身份 316 项全绿 |
| 文档（v1.9） | `backend/README.md`、`README.md` | 新增 **4.13 节**（8 项 + 1 边界视图，逐条楼号）、第 11 节 11.31~11.32、第 12 节 v1.9 行与板块 AI~AJ；根 README 同步 717 / 154 / 160 / 1246 / 37 页面 | 所有规模数字本机实测（模块 29、字典 160、索引 149、迁移 011、`mbtigov.js` 52 接口） |
| 迁移（v1.10） | `backend/src/migrations/012_rec.sql`（新增） | 个性化训练推荐域 **11 张表**（`rec_rule / rec_profile / rec_weak / rec_wrong / rec_batch / rec_item / rec_path / rec_path_stage / rec_review / rec_exam / rec_exam_member`）+ **16 条索引**；文件头逐条标注「功能编号 ↔ 表列 ↔ 讨论区楼号」与 8 项暂缓清单 | 迁移台账新增 `012_rec`；`/api/health` 表数 154 → **165**；11 张表均由 seed 灌入并逐表核对条数 |
| 模块注册（v1.10） | `backend/src/app.js` | 追加 `recgov`（共 **30 个模块**） | 启动无路由冲突，路由 **774 条**；`/api/recgov/*` **57 条** |
| 字典与权限（v1.10） | `backend/src/core/dict.js`、`auth.js` | 字典 +17 组（160 → **177**）；`rec:` 共 7 个权限点 + `rec:*`，按 7 个角色分配（president/coach 全量、副会长 6、部长 4、队长 read+do、会员 read+do、观察员 read） | [57] 断言 `rec_` 域 17 组、字典 177 组；uismoke 逐角色反证显隐 |
| 错误码（v1.10） | `backend/src/modules/recgov.js` | 新段 **40433~40472**（实测 40 个，连续无空号） | [57]/[58] 按码逐条断言 |
| 派生产物（v1.10） | `backend/data/routes.txt`、`backend/sql/schema-mysql.sql` | 重生成：路由 717 → **774 条**；DDL 154 → **165 个 CREATE TABLE / 165 条索引**，`TEXT DEFAULT 0` 为 0、括号不配对 0 | 与 `/api/health`（业务表 165）、`schema-mysql.sql`（165 表 / 165 索引）逐项一致 |
| 测试框架（v1.10） | `backend/test/smoke.js`、`backend/test/uismoke.js` | 新增 [57]/[58] 两段（+65 项）；`uismoke.js` 扩 recgov 7 页签 + 6 条权限显隐反证 | **1311 通过 / 0 失败**；前端 5 身份 **391 项**全绿 |
| 前端（v1.10） | `frontend/js/views/recgov.js`（新增）、`frontend/js/main.js` | `#/recgov` 7 页签（概览与边界 / 能力画像 / 薄弱点与错题 / 推荐题单 / 学习路径 / 效果复盘 / 测评与统计）；菜单「画像与考核」组注册「个性化训练推荐」，`rec:read` 显隐 | `node test/uismoke.js all` 5 身份 391 项全绿 |
| 文档（v1.10） | `backend/README.md`、`README.md` | 新增 **4.14 节**（8 项 + 1 边界视图，逐条楼号）、第 11 节 11.33~11.34、第 12 节 v1.10 行；根 README 同步 774 / 165 / 177 / 1311 / 38 页面 | 所有规模数字本机实测（模块 30、字典 177、索引 165、迁移 012、`recgov.js` 57 接口） |

### 12.4 后续维护约定

1. **改接口先改字典与冒烟**：新增枚举先进 `core/dict.js`（保证 `/api/meta/dicts` 与 `validate()` 同源），再补冒烟断言，最后跑 `npm run smoke`，不允许只改前端。
2. **改库必须走迁移**：只允许新增 `00x_*.sql`，不修改已执行的历史迁移；执行后重跑 `node test/mysql-ddl.js` 与 `node test/dump-routes.js`，把 `schema-mysql.sql` 与 `routes.txt` 一起提交。
3. **规模数字以机器产物为准**：接口数看 `data/routes.txt`、表数看 `/api/health`、字典看 `/api/meta/dicts`、冒烟数看脚本末尾统计，文档里凡未实测的数字不写。
4. **空值与「0」必须分开**：统计类字段凡「无应到样本」的情形（未开营、无排课、无领用）一律返回 `null`，不得用 0 代替——0 是有业务含义的（真的全缺/真的没还），混用会把正常的人标成风险。本轮边界 2 就是这条没做好造成的误判。
5. **台账类动作只增不改**：流水记录一经写入不得改写其 `action`；状态变化用新记录表达（归还、换发、报损各一条），否则历史失真。本轮边界 3 的根因即违反此条。
6. **演示数据只出现化名**：`seed.js`、前后端源码、文档、测试用例里都不得出现真实同学/老师姓名、真实学号与真实邮箱，新增人员沿用「张三/李四/王五…王老师」命名序列；化名合规检查的基准清单本身也不进仓库，只以 sha256 前 16 位（`test/smoke.js` 的 `REAL_H`）存在，每次交付前跑一次全仓 + 全库扫描。
7. **本文档第 12 节只增不删**：新增改动追加到对应功能板块（板块 A~U），并同步 12.1 版本总表与第 11 节规模数字；跨板块的底座改动进 12.3。历史小节（如 11.7~11.9 的「564 项 / 12 页签」）保留当时的实测值不回改，本批数据只追加到 11.14 之后与 v1.5 行。
8. **唯一索引必须覆盖业务上真正区分的那一维**：`uq_ctrole` 漏 `slot` 导致「同一裁判上午场 + 下午场」连班被库拒，且批量接口只报「跳过」看不出原因（v1.4.1 复检缺陷 2）。以后建唯一键先问一句「业务上允许同一主体在同一天的不同时段各排一次吗」；含可空列的唯一键一律用 `IFNULL(col,'')` 归一，否则 NULL 会让约束静默失效。
9. **改库要新开迁移，改定义要给出兜底**：迁移只执行一次（`schema_migrations` 记账），修改历史迁移对已建库无效。正确做法是**双管**：改历史迁移让新库建对（005），同时新开一支幂等迁移纠正已建库（006，`DROP INDEX IF EXISTS` + 重建）。本条是对第 2 条「不修改历史迁移」的一次受控例外，仅限索引定义本身，不改表结构与数据。
10. **脱敏与权限类改动必须有「反证断言」**：像「返回 `statementVisible:false` 却把引用一起下发」这类缺陷，只测正向流程永远发现不了。此后凡涉及保密字段的接口，回归里必须各有一条「无权限者取到 null」与「有权限者取到值」的成对断言（v1.4.1 起 [47] 段已固化）。
11. **交付完成的判据包含前端入口**：后端接口做完不等于功能做完——学员侧 5 个接口因没有页签入口，在复检中被判为「功能不可见」（缺陷 9，规则 44）。每个「我的」类接口都要能在某个页面上点到。
12. **同一个业务动作全站只允许一套状态机入口**：报名的写入与审核收在 `core/regflow.js`，`contest.js` 与 `contestnxc.js` 都调它；三种释放名额的动作（撤回 / 取消资格 / 驳回）统一调 `regflow.promote()`，不得各写一份候补顶替逻辑，否则「取消资格不递补」这类分支漂移只会在真实数据下暴露（v1.5 缺陷 1、3）。新增入口前先确认能不能复用既有路由——本批 10 项功能只有 2 个老接口被改造，没有新开第二套报名。
13. **脱敏必须做在出口序列化处，不能只算好字段就交给 `{...row}`**：`reg.masked` 算得再对，只要路由仍透传 `form_data` 裸串，身份证号照样外泄（v1.5 缺陷 2，赛事详情 + 报名列表两处）。规则 54 的口径是：明文只允许出现在带权限 + 写审计的导出接口里；且每个脱敏字段都要有成对的「无权限看不到 / 有权限看得到」反证断言（沿用第 10 条）。
14. **业务差异优先做成数据，而不是代码**：新增一场比赛的正确动作是配 `reg_mode / division_config / min·max_members / allow_waitlist / need_trip_approve / remind_days / ct_form_field` 七项，不新增迁移、不新增路由、不加 `if (contest.name === '蓝桥杯')` 分支。一旦有人开始按比赛名字写分支，FR-NXC-001~004 的合并就白做了——这条是 4.9 节设计取舍的第一条，也是本批最容易在后续维护里被破坏的地方。
15. **SQLite 表达式索引导出 MySQL DDL 必须重导并自检**：`uq_cttscore` 这类含 `IFNULL` 的唯一索引，镜像到 MySQL 时既要剥掉重复括号外壳、又要保留反引号列名（`read_timeout` 等保留字列名不加引号会直接语法错），两处回归都在 v1.5 才暴露（v1.4.1 的 46 条索引恰好都绕过了）。凡改动迁移，必须重跑 `node test/mysql-ddl.js` 并确认末行「括号不配对索引语句」为 0。
16. **演示数据涉及个人证件信息时一律合成占位**：本批新增的身份证号用 `42010120050101+序号+校验位`、手机号用 `1380000xxxx`，段内注释写明「合成占位，不含真实个人信息」；这条与第 6 条化名约定并列，属于对外提交前的强制检查项。
17. **写操作成功后一律 `softRefresh()`，禁止 `location.reload()`**：toast 挂在 `#toast-root` 上 2.4 秒自毁，整页刷新会在它出现的前一毫秒把 DOM 连提示一起销毁，用户体感就是「点了没反应」；同时刷新还会丢掉页签选中态与滚动位置。v1.12 之前全站有 41 处 reload（campgov 5 / content 9 / core 1 / events 2 / intel 8 / people 7 / trngov 9），已全部收敛，并由 `test/uismoke.js` 的源码守护断言「视图目录里 `location.reload(` 残留为 0、`softRefresh` 调用点 ≥40 且调用者都已命名导入」钉住——新增 reload 会直接把前端验收跑红。
18. **`formModal` 的 `fields` 与 `options` 都允许异步（函数 / Promise），调用方不要再自己 await**：v1.12 查出全站 23 处写成 `fields: async () => [...]`，而旧 `formModal` 直接 `for (const f of fields)` 遍历函数 → 弹窗渲染成空白，「点了没反应」的第二类根因就是这么来的。约定：装配弹窗时统一 `await` 一次（`listView` 的 `create.fields` 也是同一套语义），字段内部要异步数据请写在 `options` 里交给 `formModal`；新增表单入口后，**必须在浏览器里真点一次确认字段渲染出来**，冒烟与 uismoke 都不覆盖这一步（垫片不执行真实点击）。
19. **树形 / 图表类组件要防「结构性空渲染」**：`.tree > ul { padding-left: 0 }` 对每一层都生效，把二三级拉回同一竖线，57 个节点看起来就是平铺列表；能力雷达在 `solved / avgMastery / rating` 全为 0 时多边形收成中心点，跟「坏了」无法区分。约定：层级组件的缩进样式必须带层深限定（本批用 `.tree.sub`），统计图为零值时必须显式给出「为什么是空的、怎么做才会有」的提示，且这类判断要写成源码守护断言而不是靠人眼。
