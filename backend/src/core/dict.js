/**
 * 枚举字典（讨论区共识：「枚举全部字典化」）。
 * 后端校验、前端下拉、报表导出都从这里取，避免各模块各写一套。
 */
const DICTS = {
  member_type: [
    { code: 'observer', label: '观察会员' },
    { code: 'formal', label: '正式会员' },
    { code: 'lab', label: '竞赛实验室成员' },
    { code: 'honorary', label: '荣誉会员（毕业）' },
  ],
  member_status: [
    { code: 'applied', label: '报名中' },
    { code: 'probation', label: '观察期' },
    { code: 'active', label: '在会（正式）' },
    { code: 'suspended', label: '停权' },
    { code: 'withdrawn', label: '已退会' },
    { code: 'expelled', label: '已除名' },
    { code: 'graduated', label: '已毕业（转荣誉）' },
  ],
  apply_stage: [
    { code: 'submitted', label: '已报名' },
    { code: 'first_review', label: '资格初审' },
    { code: 'written', label: '笔试/机试' },
    { code: 'interview', label: '面试' },
    { code: 'score', label: '综合评定' },
    { code: 'publicity', label: '录取公示' },
    { code: 'confirm', label: '本人确认' },
    { code: 'admitted', label: '已录取入会' },
    { code: 'rejected', label: '未通过' },
  ],
  change_type: [
    { code: 'voluntary_withdraw', label: '主动退会' },
    { code: 'expel', label: '违规除名' },
    { code: 'inactivity', label: '长期不活跃脱会' },
    { code: 'graduate', label: '毕业转荣誉会员' },
    { code: 'reinstate', label: '恢复会籍' },
  ],
  withdraw_reason: [
    { code: 'study', label: '学业压力' },
    { code: 'interest', label: '兴趣转移' },
    { code: 'violation', label: '违规违纪' },
    { code: 'graduation', label: '毕业' },
    { code: 'other', label: '其他' },
  ],
  /* ------- 以下 16 组：组队管理子系统增强（主题讨论 8「8、组队管理」38 条回复） ------- */
  team_type: [
    { code: 'formal', label: '正式参赛队' },
    { code: 'trial', label: '试训队（暂不对外报名）' },
    { code: 'mixed', label: '跨年级混合队' },
    { code: 'women', label: '女生队（对应 CCPC 女生组）' },
  ],
  team_eval_source: [
    { code: 'auto', label: '系统按客观数据生成' },
    { code: 'manual', label: '教练/本人人工补录' },
    { code: 'mixed', label: '自动生成 + 人工补录' },
  ],
  team_eval_status: [
    { code: 'draft', label: '草稿（待复核）' },
    { code: 'reviewed', label: '已复核' },
    { code: 'archived', label: '已存档（作为组队依据）' },
  ],
  team_eval_rating: [
    { code: 'A', label: 'A 主力' },
    { code: 'B', label: 'B 骨干' },
    { code: 'C', label: 'C 培养' },
    { code: 'D', label: 'D 待提升' },
  ],
  team_profile_visibility: [
    { code: 'self', label: '仅自己可见' },
    { code: 'team', label: '本队成员可见' },
    { code: 'admin', label: '教练/管理员可见' },
    { code: 'all', label: '全协会可见（组队大厅参考）' },
  ],
  team_captain_mode: [
    { code: 'self', label: '发起人自任队长' },
    { code: 'invite', label: '邀请既有队长并入队' },
    { code: 'inherit', label: '沿用上一学期队长' },
    { code: 'appoint', label: '教练指定队长' },
  ],
  team_apply_status: [
    { code: 'invited', label: '已发出邀请' },
    { code: 'partial', label: '部分队员已确认' },
    { code: 'all_confirmed', label: '全员已确认（待老师审核）' },
    { code: 'formed', label: '已建队' },
    { code: 'rejected', label: '审核驳回' },
    { code: 'cancelled', label: '发起人撤回' },
    { code: 'expired', label: '邀请超时失效' },
  ],
  team_confirm_status: [
    { code: 'pending', label: '待确认' },
    { code: 'accepted', label: '已接受入队' },
    { code: 'declined', label: '已拒绝' },
    { code: 'expired', label: '超时未确认' },
  ],
  team_change_type: [
    { code: 'replace', label: '换人' },
    { code: 'quit', label: '退队' },
    { code: 'join', label: '补位新成员' },
    { code: 'split', label: '拆分' },
    { code: 'rebuild', label: '重组' },
    { code: 'captain', label: '更换队长' },
  ],
  team_change_status: [
    { code: 'draft', label: '待提交' },
    { code: 'captain_ok', label: '队长一审通过（待管理员二签）' },
    { code: 'approved', label: '二审通过' },
    { code: 'rejected', label: '已驳回' },
    { code: 'executed', label: '已执行' },
    { code: 'cancelled', label: '已撤销' },
  ],
  team_archive_status: [
    { code: 'draft', label: '草稿' },
    { code: 'published', label: '已发布（可查全周期档案）' },
    { code: 'archived', label: '已归档（学期结束）' },
  ],
  team_qual_target: [
    { code: 'ct_contest', label: '非 XCPC 比赛（ct_contest）' },
    { code: 'ms_round', label: '多校联赛场次（ms_round）' },
    { code: 'camp', label: '集训营（camp_camp）' },
    { code: 'other', label: '其他赛事（手工登记）' },
  ],
  team_qual_result: [
    { code: 'qualified', label: '直接获得资格' },
    { code: 'backup', label: '候补' },
    { code: 'not_qualified', label: '未达标' },
    { code: 'waived', label: '主动放弃' },
  ],
  team_qual_status: [
    { code: 'draft', label: '草稿' },
    { code: 'published', label: '已公示' },
    { code: 'adjusted', label: '已人工调整（留痕）' },
    { code: 'locked', label: '已锁定（报外用）' },
  ],
  team_member_source: [
    { code: 'direct', label: '管理员直接添加' },
    { code: 'apply', label: '组队申请成立' },
    { code: 'rule', label: '集训分组规则自动组建' },
    { code: 'camp', label: '集训期间调剂' },
  ],
  team_recommend_status: [
    { code: 'pending', label: '待处理' },
    { code: 'adopted', label: '已采纳' },
    { code: 'rejected', label: '已拒绝' },
    { code: 'expired', label: '已过期' },
  ],

  role_code: [
    { code: 'super_admin', label: '系统管理员' },
    { code: 'president', label: '会长' },
    { code: 'vice_president', label: '副会长' },
    { code: 'director', label: '部长' },
    { code: 'coach', label: '教练/指导老师' },
    { code: 'captain', label: '队长' },
    { code: 'member', label: '正式会员' },
    { code: 'observer', label: '观察会员' },
  ],
  difficulty: [
    { code: '1', label: '入门' },
    { code: '2', label: '校赛签到' },
    { code: '3', label: '区域赛中等' },
    { code: '4', label: '区域赛困难' },
    { code: '5', label: 'WorldFinal' },
  ],
  problem_status: [
    { code: 'draft', label: '草稿' },
    { code: 'pending_review', label: '待审核' },
    { code: 'approved', label: '已入库' },
    { code: 'rejected', label: '已驳回' },
    { code: 'archived', label: '已归档' },
  ],
  plan_type: [
    { code: 'term', label: '学期计划' },
    { code: 'holiday', label: '假期计划' },
    { code: 'camp', label: '集训计划' },
  ],
  task_type: [
    { code: 'daily', label: '每日题单' },
    { code: 'weekly', label: '周赛' },
    { code: 'monthly', label: '月度测评' },
    { code: 'mock', label: '模拟赛' },
    { code: 'lecture', label: '讲座/专题' },
  ],
  checkin_status: [
    { code: 'present', label: '出勤' },
    { code: 'late', label: '迟到' },
    { code: 'leave', label: '请假' },
    { code: 'absent', label: '缺勤' },
  ],
  camp_type: [
    { code: 'winter', label: '寒假集训' },
    { code: 'summer', label: '暑假集训' },
    { code: 'weekend', label: '周末集训' },
    { code: 'pre_season', label: '赛季前短训' },
  ],
  camp_status: [
    { code: 'planning', label: '筹备' },
    { code: 'open', label: '报名中' },
    { code: 'running', label: '开营中' },
    { code: 'finished', label: '已结营' },
    { code: 'cancelled', label: '已取消' },
  ],
  contest_type: [
    { code: 'xcpc_regional', label: 'ICPC/CCPC 区域赛' },
    { code: 'xcpc_online', label: '网络预选赛' },
    { code: 'campus', label: '校赛' },
    { code: 'lanqiao', label: '蓝桥杯' },
    { code: 'other', label: '其他赛事' },
  ],
  medal: [
    { code: 'gold', label: '金奖' },
    { code: 'silver', label: '银奖' },
    { code: 'bronze', label: '铜奖' },
    { code: 'honorable', label: '优胜奖' },
    { code: 'none', label: '未获奖' },
  ],
  rp_type: [
    { code: 'reward', label: '奖励' },
    { code: 'punish', label: '惩处' },
  ],
  rp_code: [
    { code: 'excellent_member', label: '优秀会员' },
    { code: 'excellent_staff', label: '优秀干事' },
    { code: 'contest_award', label: '竞赛获奖' },
    { code: 'full_attendance', label: '全勤' },
    { code: 'warn', label: '警告' },
    { code: 'notify_criticism', label: '通报批评' },
    { code: 'expel_suggest', label: '建议除名' },
  ],
  appeal_target: [
    { code: 'assessment', label: '考核结果' },
    { code: 'reward_punish', label: '奖惩记录' },
    { code: 'member_change', label: '退会/除名' },
    { code: 'observation', label: '观察名单' },
  ],
  msg_type: [
    { code: 'admission', label: '录取通知' },
    { code: 'publicity', label: '公示' },
    { code: 'assessment', label: '考核' },
    { code: 'task', label: '训练任务' },
    { code: 'contest', label: '比赛' },
    { code: 'camp', label: '集训' },
    { code: 'system', label: '系统' },
  ],

  /* ---------- 以下为题库域增强（主题讨论 2 共识）新增枚举 ---------- */
  knowledge_status: [
    { code: 'enabled', label: '启用' },
    { code: 'disabled', label: '停用（不再新绑定）' },
  ],
  calibrate_status: [
    { code: 'none', label: '未校准' },
    { code: 'suggested', label: '已有建议待复核' },
    { code: 'confirmed', label: '已按建议改难度' },
    { code: 'kept', label: '复核后维持原难度' },
  ],
  wrong_reason: [
    { code: 'concept', label: '概念/算法不会' },
    { code: 'thinking', label: '思路错误' },
    { code: 'impl', label: '会做但实现出错' },
    { code: 'edge', label: '边界与特判漏了' },
    { code: 'complexity', label: '复杂度超限' },
    { code: 'careless', label: '读题不仔细' },
    { code: 'timeout', label: '时间不够' },
  ],
  feedback_type: [
    { code: 'statement', label: '题面描述不清/有歧义' },
    { code: 'sample', label: '样例数据错误' },
    { code: 'weak_data', label: '测试数据太弱（可水过）' },
    { code: 'answer', label: '标程/答案错误' },
    { code: 'link', label: '外链失效' },
    { code: 'knowledge_tag', label: '知识点标注错误' },
    { code: 'difficulty', label: '难度标注不符' },
    { code: 'duplicate', label: '与库内题目重复' },
  ],
  feedback_status: [
    { code: 'pending', label: '待处理' },
    { code: 'processing', label: '处理中' },
    { code: 'resolved', label: '已修复' },
    { code: 'rejected', label: '不成立（已答复）' },
  ],
  paper_type: [
    { code: 'daily', label: '日常训练题单' },
    { code: 'weekly', label: '周赛' },
    { code: 'special', label: '专项训练' },
    { code: 'mock', label: '模拟赛（全程计时）' },
    { code: 'select', label: '选拔考核卷' },
    { code: 'camp', label: '营内模拟赛（集训专用）' },
  ],
  paper_status: [
    { code: 'draft', label: '草稿' },
    { code: 'published', label: '已发布' },
    { code: 'running', label: '进行中' },
    { code: 'frozen', label: '已封榜' },
    { code: 'finished', label: '已结束' },
    { code: 'archived', label: '已归档' },
  ],
  pick_mode: [
    { code: 'manual', label: '人工选题' },
    { code: 'auto', label: '按知识点+难度智能组卷' },
    { code: 'random', label: '随机抽题' },
    { code: 'wrongbook', label: '从错题本组卷' },
  ],
  favorite_group: [
    { code: '默认收藏', label: '默认收藏' },
    { code: '经典题', label: '经典题' },
    { code: '待复盘', label: '待复盘' },
    { code: '模板题', label: '模板题' },
    { code: '考前冲刺', label: '考前冲刺' },
  ],
  /* ------- 主题讨论 3「训练管理子系统」共识新增（003_trn_ext.sql）------- */
  stage_type: [
    { code: 'basic', label: '基础训练期' },
    { code: 'advance', label: '强化训练期' },
    { code: 'sprint', label: '赛前冲刺期' },
    { code: 'adjust', label: '调整补弱期' },
    { code: 'custom', label: '自定义阶段' },
  ],
  stage_status: [
    { code: 'active', label: '进行中' },
    { code: 'paused', label: '已暂停' },
    { code: 'archived', label: '已归档' },
  ],
  member_tier: [
    { code: 'main', label: '主力队' },
    { code: 'second', label: '二队' },
    { code: 'backup', label: '梯队后备' },
    { code: 'rookie', label: '新秀组' },
    { code: 'honor', label: '荣誉成员' },
  ],
  alert_type: [
    { code: 'deadline_near', label: '临近截止未完成' },
    { code: 'overdue', label: '已逾期' },
    { code: 'inactive', label: '长期未训练' },
    { code: 'stage_lag', label: '阶段进度滞后' },
  ],
  alert_status: [
    { code: 'open', label: '待处理' },
    { code: 'handled', label: '已督促' },
    { code: 'ignored', label: '已忽略' },
  ],
  apply_status: [
    { code: 'none', label: '无需审批' },
    { code: 'pending', label: '待审批' },
    { code: 'approved', label: '已批准' },
    { code: 'rejected', label: '已驳回' },
  ],
  review_kind: [
    { code: 'task', label: '任务复盘' },
    { code: 'stage', label: '阶段复盘' },
    { code: 'mockpaper', label: '模拟赛复盘' },
    { code: 'contest', label: '赛事复盘' },
    { code: 'self', label: '自主总结' },
  ],
  review_status: [
    { code: 'submitted', label: '已提交待查阅' },
    { code: 'reviewed', label: '教练已点评' },
  ],
  personal_plan_status: [
    { code: 'draft', label: '草稿' },
    { code: 'submitted', label: '待教练查看' },
    { code: 'approved', label: '教练已确认' },
    { code: 'rejected', label: '需重新制定' },
  ],
  resource_type: [
    { code: 'doc', label: '讲义/资料' },
    { code: 'template', label: '代码模板' },
    { code: 'video', label: '录屏/回放' },
    { code: 'link', label: '外部题单' },
    { code: 'note', label: '题解/笔记' },
  ],
  resource_visibility: [
    { code: 'all', label: '全体可见' },
    { code: 'formal', label: '仅正式会员' },
    { code: 'internal', label: '仅内部骨干' },
  ],
  team_role: [
    { code: 'captain', label: '队长（战术与分工）' },
    { code: 'reader', label: '读题手' },
    { code: 'coder', label: '主编码' },
    { code: 'debugger', label: '调试与对拍' },
    { code: 'member', label: '普通队员' },
  ],

  /* ------- 以下 12 组：集训管理子系统增强（主题讨论 4「寒假集训管理」） ------- */
  camp_leave_type: [
    { code: 'sick', label: '病假' },
    { code: 'affair', label: '事假' },
    { code: 'public', label: '公假（课程考试/代表学校）' },
    { code: 'contest', label: '外出比赛' },
    { code: 'other', label: '其他' },
  ],
  camp_leave_status: [
    { code: 'pending', label: '待审批' },
    { code: 'approved', label: '已通过' },
    { code: 'rejected', label: '已驳回' },
    { code: 'cancel', label: '已销假（提前归队）' },
    { code: 'expired', label: '已过期未处理' },
  ],
  camp_join_status: [
    { code: 'pending', label: '待确认' },
    { code: 'confirmed', label: '正常参训' },
    { code: 'leave', label: '请假中' },
    { code: 'injury', label: '伤病调整' },
    { code: 'quit', label: '中途退出' },
    { code: 'checked_in', label: '已报到' },
    { code: 'checked_out', label: '已离营' },
  ],
  camp_live_type: [
    { code: 'dorm', label: '集中住宿' },
    { code: 'stay', label: '留校（寒假）' },
    { code: 'commute', label: '走读' },
    { code: 'offline', label: '线上参训' },
  ],
  camp_material_type: [
    { code: 'book', label: '教材/书籍' },
    { code: 'handout', label: '打印资料/讲义' },
    { code: 'device', label: '设备（键鼠/电源）' },
    { code: 'consumable', label: '耗材（纸笔）' },
    { code: 'uniform', label: '队服/证件' },
    { code: 'other', label: '其他' },
  ],
  camp_material_action: [
    { code: 'borrow', label: '领用' },
    { code: 'return', label: '归还' },
    { code: 'exchange', label: '换发' },
    { code: 'lost', label: '遗失/报废' },
  ],
  item_condition: [
    { code: 'good', label: '完好' },
    { code: 'damaged', label: '有损坏' },
    { code: 'lost', label: '遗失/报废' },
  ],
  camp_report_type: [
    { code: 'check_in', label: '入营报到' },
    { code: 'check_out', label: '离营登记' },
    { code: 'outing', label: '外出报备' },
    { code: 'stay', label: '留校申报' },
    { code: 'night_absent', label: '晚归/未归' },
    { code: 'incident', label: '突发处置' },
  ],
  camp_report_status: [
    { code: 'reported', label: '已报备' },
    { code: 'confirmed', label: '带队已确认' },
    { code: 'handled', label: '已处置' },
    { code: 'closed', label: '已闭环' },
  ],
  camp_notice_target: [
    { code: 'all', label: '全体参训人员' },
    { code: 'tier', label: '按梯队定向' },
    { code: 'group', label: '按分组定向' },
    { code: 'member', label: '指定人员' },
  ],
  camp_notice_level: [
    { code: 'normal', label: '普通公告' },
    { code: 'urgent', label: '紧急（置顶强提醒）' },
  ],
  camp_checkin_slot: [
    { code: 'morning', label: '上午（早自习）' },
    { code: 'afternoon', label: '下午（专题训练）' },
    { code: 'evening', label: '晚间（模拟赛/分享）' },
  ],
  camp_intensity: [
    { code: 'standard', label: '常规强度' },
    { code: 'strong', label: '强化强度' },
    { code: 'sprint', label: '赛前冲刺' },
  ],

  /* ------- 以下 20 组：校赛管理子系统增强（主题讨论 5「校赛管理」49 条回复） ------- */
  ct_notice_type: [
    { code: 'normal', label: '赛务通知' },
    { code: 'schedule', label: '赛程变更' },
    { code: 'result', label: '结果公示' },
    { code: 'cert', label: '证书发放' },
  ],
  ct_notice_level: [
    { code: 'normal', label: '普通' },
    { code: 'urgent', label: '紧急（置顶强提醒）' },
  ],
  ct_notice_target: [
    { code: 'all', label: '全体参赛人员' },
    { code: 'team', label: '按参赛队伍' },
    { code: 'member', label: '指定人员' },
    { code: 'role', label: '按工作人员角色' },
  ],
  ct_proposer_level: [
    { code: 'normal', label: '普通命题人' },
    { code: 'senior', label: '资深命题人' },
    { code: 'chief', label: '命题组长/主审' },
  ],
  ct_problem_source: [
    { code: 'collect', label: '公开征集' },
    { code: 'self', label: '自主命题' },
    { code: 'qb', label: '题库抽取' },
  ],
  ct_problem_status: [
    { code: 'draft', label: '草稿' },
    { code: 'submitted', label: '待评审' },
    { code: 'reviewing', label: '评审中' },
    { code: 'approved', label: '已定稿' },
    { code: 'sealed', label: '已封存（赛前保密）' },
    { code: 'decrypted', label: '已解密' },
    { code: 'published', label: '已公开（含题解）' },
    { code: 'withdrawn', label: '已撤回' },
  ],
  ct_seal_status: [
    { code: 'open', label: '未封存' },
    { code: 'sealed', label: '封存中' },
  ],
  ct_review_verdict: [
    { code: 'pass', label: '通过' },
    { code: 'revise', label: '需修改' },
    { code: 'reject', label: '驳回' },
  ],
  ct_role_type: [
    { code: 'proposer', label: '命题人' },
    { code: 'chief_reviewer', label: '主审' },
    { code: 'judge', label: '裁判' },
    { code: 'chief_judge', label: '裁判长' },
    { code: 'invigilator', label: '监考' },
    { code: 'checkin', label: '签到组' },
    { code: 'tech', label: '技术支持' },
    { code: 'volunteer', label: '志愿者' },
    { code: 'announcer', label: '主持/播报' },
    { code: 'photo', label: '摄影记录' },
  ],
  ct_role_status: [
    { code: 'assigned', label: '待确认' },
    { code: 'confirmed', label: '已确认' },
    { code: 'absent', label: '缺岗' },
    { code: 'done', label: '已完成' },
  ],
  ct_role_slot: [
    { code: 'morning', label: '上午场' },
    { code: 'afternoon', label: '下午场' },
    { code: 'evening', label: '晚间场' },
    { code: 'fullday', label: '全天' },
  ],
  ct_publicity_scope: [
    { code: 'results', label: '仅成绩排名' },
    { code: 'awards', label: '仅奖项名单' },
    { code: 'both', label: '成绩与奖项' },
  ],
  ct_publicity_status: [
    { code: 'open', label: '公示中' },
    { code: 'closed', label: '已截止' },
    { code: 'locked', label: '已定稿' },
  ],
  ct_objection_status: [
    { code: 'pending', label: '待处理' },
    { code: 'accepted', label: '异议成立' },
    { code: 'rejected', label: '异议不成立' },
  ],
  ct_issue_type: [
    { code: 'submit_lost', label: '提交丢失/未记录' },
    { code: 'judge_error', label: '判题结果异常' },
    { code: 'account', label: '账号/机位异常' },
    { code: 'problem', label: '题面或数据问题' },
    { code: 'other', label: '其他赛时异常' },
  ],
  ct_issue_status: [
    { code: 'open', label: '待处理' },
    { code: 'checking', label: '处理中' },
    { code: 'resolved', label: '已处置' },
    { code: 'rejected', label: '不成立' },
  ],
  ct_checkin_method: [
    { code: 'code', label: '签到码' },
    { code: 'manual', label: '人工补签' },
  ],
  ct_board_state: [
    { code: 'idle', label: '未开始' },
    { code: 'live', label: '实时榜' },
    { code: 'frozen', label: '已封榜' },
    { code: 'rolling', label: '滚榜中' },
    { code: 'final', label: '最终榜' },
  ],
  ct_cert_status: [
    { code: 'issued', label: '已签发' },
    { code: 'revoked', label: '已撤销' },
  ],
  ct_similarity_verdict: [
    { code: 'pending', label: '待核查' },
    { code: 'accepted', label: '认定抄袭/雷同' },
    { code: 'rejected', label: '排除误报' },
  ],

  /* ------- 以下 9 组：非 XCPC 比赛报名管理增强（主题讨论 6「非XCPC比赛报名管理」41 条回复） ------- */
  ct_reg_mode: [
    { code: 'both', label: '个人 + 组队均可' },
    { code: 'personal', label: '仅个人赛' },
    { code: 'team', label: '仅团队赛' },
  ],
  ct_reg_field_type: [
    { code: 'text', label: '单行文本' },
    { code: 'textarea', label: '多行文本' },
    { code: 'number', label: '数字' },
    { code: 'date', label: '日期' },
    { code: 'select', label: '单选下拉' },
    { code: 'phone', label: '手机号' },
    { code: 'idcard', label: '身份证号' },
    { code: 'file', label: '附件（存引用）' },
    { code: 'checkbox', label: '勾选项' },
  ],
  ct_reg_status: [
    { code: 'draft', label: '草稿（未提交）' },
    { code: 'pending', label: '待审核' },
    { code: 'approved', label: '已通过' },
    { code: 'waitlist', label: '候补中（名额已满）' },
    { code: 'rejected', label: '已驳回（可改后重提）' },
    { code: 'withdrawn', label: '已撤回（释放名额）' },
  ],
  ct_division: [
    { code: 'lq_cpp_a', label: '蓝桥杯 C/C++ 甲组' },
    { code: 'lq_cpp_b', label: '蓝桥杯 C/C++ 乙组' },
    { code: 'lq_java', label: '蓝桥杯 Java 组' },
    { code: 'lq_python', label: '蓝桥杯 Python 组' },
    { code: 'lq_web', label: '蓝桥杯 Web 应用组' },
    { code: 'tt_a', label: '天梯赛 晋阶组 A' },
    { code: 'tt_b', label: '天梯赛 晋阶组 B' },
    { code: 'tt_c', label: '天梯赛 新生组 C' },
    { code: 'mt_team', label: '码蹄杯 团队赛' },
    { code: 'mt_personal', label: '码蹄杯 个人赛' },
    { code: 'other', label: '不设组别' },
  ],
  ct_transport: [
    { code: 'rail', label: '高铁/动车' },
    { code: 'bus', label: '长途汽车' },
    { code: 'charter', label: '包车' },
    { code: 'self', label: '自驾/拼车' },
    { code: 'flight', label: '飞机' },
    { code: 'metro', label: '市内地铁公交' },
  ],
  ct_trip_status: [
    { code: 'pending', label: '待审批' },
    { code: 'approved', label: '已批准外出' },
    { code: 'rejected', label: '未批准' },
    { code: 'done', label: '已归来销假' },
  ],
  ct_doc_type: [
    { code: 'application', label: '报名表' },
    { code: 'photo', label: '证件照' },
    { code: 'idcard', label: '身份证明' },
    { code: 'admission', label: '准考证/参赛证' },
    { code: 'receipt', label: '参赛回执' },
    { code: 'insurance', label: '保险凭证' },
    { code: 'cert_scan', label: '获奖证书扫描件' },
    { code: 'notice', label: '赛事通知文件' },
    { code: 'other', label: '其他材料' },
  ],
  ct_result_source: [
    { code: 'manual', label: '人工录入' },
    { code: 'import', label: '外部成绩单导入' },
  ],
  ct_remind_scene: [
    { code: 'contest_reg', label: '报名截止催办' },
    { code: 'contest_pay', label: '缴费催办' },
    { code: 'contest_doc', label: '参赛材料催办' },
    { code: 'ms_reg', label: '多校赛报名截止催办' },
    { code: 'ms_makeup', label: '补题逾期催办' },
    { code: 'camp_fee', label: '集训欠费催办' },
    { code: 'camp_confirm', label: '入营确认逾期催办' },
    { code: 'camp_outing', label: '外出未归催办' },
  ],

  /* ============================================================================
   * 主题讨论 7「暑假集训管理」新增（v1.6）：多校联赛域 ms_* + 集训名单治理域
   * ==========================================================================*/
  ms_platform: [
    { code: 'hdu', label: '杭电 OJ（HDU）' },
    { code: 'nowcoder', label: '牛客网' },
    { code: 'codeforces', label: 'Codeforces' },
    { code: 'luogu', label: '洛谷' },
    { code: 'pintia', label: 'PTA（拼题 A）' },
    { code: 'other', label: '其他平台' },
  ],
  ms_series_status: [
    { code: 'preparing', label: '筹备中' },
    { code: 'ongoing', label: '进行中' },
    { code: 'finished', label: '已全部结束' },
    { code: 'archived', label: '已归档' },
  ],
  ms_round_status: [
    { code: 'unopened', label: '未开赛' },
    { code: 'running', label: '比赛中' },
    { code: 'finished', label: '已结束待录入' },
    { code: 'imported', label: '成绩已导入' },
    { code: 'archived', label: '已归档' },
  ],
  ms_reg_status: [
    { code: 'pending', label: '待确认' },
    { code: 'confirmed', label: '已确认参赛' },
    { code: 'submitted', label: '已提交成绩' },
    { code: 'released', label: '已释放名额' },
    { code: 'cancelled', label: '已取消' },
  ],
  ms_solve_status: [
    { code: 'ac', label: '通过（AC）' },
    { code: 'wa', label: '答案错误（WA）' },
    { code: 'tle', label: '超时（TLE）' },
    { code: 'mle', label: '超内存（MLE）' },
    { code: 're', label: '运行错误（RE）' },
    { code: 'ce', label: '编译错误（CE）' },
    { code: 'none', label: '未提交' },
  ],
  ms_result_source: [
    { code: 'manual', label: '人工录入' },
    { code: 'import', label: '榜单导入' },
  ],
  ms_makeup_status: [
    { code: 'pending', label: '未开始' },
    { code: 'doing', label: '进行中' },
    { code: 'solved', label: '已补通过' },
    { code: 'verified', label: '已核验' },
    { code: 'overdue', label: '已逾期' },
  ],
  ms_makeup_source: [
    { code: 'auto_round', label: '赛后未过题自动生成' },
    { code: 'wrong_book', label: '错题本挑出' },
    { code: 'task_list', label: '题单指定' },
    { code: 'manual', label: '人工添加' },
  ],
  ms_review_level: [
    { code: 'round', label: '整场复盘' },
    { code: 'team', label: '队伍复盘' },
    { code: 'personal', label: '个人复盘' },
  ],
  roster_lock_stage: [
    { code: 'draft', label: '拟定名单' },
    { code: 'publicity', label: '公示中' },
    { code: 'final', label: '公示结束' },
    { code: 'locked', label: '已锁定' },
  ],
  roster_change_type: [
    { code: 'add', label: '新增入营' },
    { code: 'remove', label: '移出名单' },
    { code: 'replace', label: '替换队员' },
    { code: 'restore', label: '恢复资格' },
  ],
  roster_change_status: [
    { code: 'pending', label: '待队长审批' },
    { code: 'half', label: '待竞赛部复核' },
    { code: 'approved', label: '已批准' },
    { code: 'rejected', label: '已驳回' },
    { code: 'cancelled', label: '已撤销' },
  ],
  elimination_type: [
    { code: 'remove', label: '除名淘汰' },
    { code: 'backup_promote', label: '候补补录' },
    { code: 'transfer', label: '调整梯队' },
    { code: 'restore', label: '恢复在训' },
  ],
  elimination_status: [
    { code: 'effect', label: '已生效' },
    { code: 'rolled_back', label: '已回退' },
  ],
  camp_fee_status: [
    { code: 'unpaid', label: '未缴' },
    { code: 'partial', label: '部分缴纳' },
    { code: 'paid', label: '已缴清' },
    { code: 'waived', label: '减免' },
  ],
  camp_fee_method: [
    { code: 'cash', label: '现金' },
    { code: 'transfer', label: '银行转账' },
    { code: 'wechat', label: '微信' },
    { code: 'alipay', label: '支付宝' },
    { code: 'school', label: '学院统一代扣' },
  ],
  stay_apply_status: [
    { code: 'pending', label: '待审核' },
    { code: 'approved', label: '已批准留校' },
    { code: 'rejected', label: '未批准' },
    { code: 'cancelled', label: '已撤销' },
  ],
  outing_type: [
    { code: 'errand', label: '临时外出办事' },
    { code: 'leave', label: '请假离校' },
    { code: 'contest', label: '参赛/取经' },
    { code: 'return_home', label: '回家' },
    { code: 'other', label: '其他' },
  ],
  outing_status: [
    { code: 'out', label: '在营外出中' },
    { code: 'returned', label: '已归寝销假' },
    { code: 'overdue', label: '逾期未归' },
    { code: 'cancelled', label: '已取消' },
  ],
  blacklist_source: [
    { code: 'absence', label: '无故缺席集训' },
    { code: 'quit', label: '无故退出/中途跑路' },
    { code: 'violation', label: '违纪（含代签到）' },
    { code: 'fee', label: '费用长期拖欠' },
    { code: 'other', label: '其他' },
  ],
  blacklist_level: [
    { code: 'warn', label: '提醒（报名弹窗告警）' },
    { code: 'block', label: '限制报名（需人工放行）' },
  ],
  blacklist_status: [
    { code: 'active', label: '生效中' },
    { code: 'released', label: '已解除' },
  ],
  mentor_mode: [
    { code: 'group', label: '小组集中指导' },
    { code: 'personal', label: '一对一点评' },
    { code: 'online', label: '线上答疑' },
  ],
  team_rule_mode: [
    { code: 'snake', label: '蛇形分组（成绩降序 S 形排布）' },
    { code: 'mix', label: '新老搭配（高年级带低年级）' },
    { code: 'free', label: '自由组队后调剂' },
    { code: 'teacher', label: '教练直接指定' },
  ],
};

function dictOptions(type) {
  return (DICTS[type] || []).map((d) => ({ ...d }));
}

function dictLabel(type, code) {
  const hit = (DICTS[type] || []).find((d) => d.code === code);
  return hit ? hit.label : code;
}

function dictLabels(type) {
  return Object.fromEntries((DICTS[type] || []).map((d) => [d.code, d.label]));
}

function validate(type, code) {
  const list = DICTS[type];
  if (!list) return true;
  if (!list.some((d) => d.code === code)) {
    throw Object.assign(new Error(`非法取值：${type}=${code}`), { code: 40002 });
  }
  return true;
}

module.exports = { DICTS, dictOptions, dictLabel, dictLabels, validate };
