-- =============================================================================
-- ICPC 协会管理系统 · MySQL 8.0 同构 DDL（由 SQLite 运行库自动镜像生成）
-- 生成脚本：backend/test/mysql-ddl.js      源库：tmp.db  ·  迁移 001~013（共 13 支，取自 schema_migrations 台账）
-- 表 165 张 / 索引 166 条 / 域 13 个
--
-- 与运行库（node:sqlite）的对应关系与差异：
--   1) 表名、列名、默认值、索引名完全一致；仅做类型收敛：
--      INTEGER→INT/BIGINT/TINYINT，REAL→DECIMAL(10,2)/DOUBLE，
--      TEXT→VARCHAR(64|128|255)/TEXT，*_date→DATE，*_at/*_time→DATETIME。
--   2) 主键统一为 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT
--      （SQLite 写法为 INTEGER PRIMARY KEY AUTOINCREMENT）。
--   3) 原库不声明外键，关联完整性由服务层事务校验（见 src/modules/*.js），
--      本文件保持同构；如需数据库级外键，按 *_id 列自行补 FOREIGN KEY 即可。
--   4) 全表保留审计字段 created_by/created_at/updated_by/updated_at 与逻辑删除位 is_deleted，
--      所有查询均带 is_deleted=0 条件，删除为软删，满足课程要求的可追溯性。
--   5) 枚举取值集中在 src/core/dict.js（字典表 sys_dict 同步一份），前后端共用同一套编码。
--
-- 用法：
--   mysql -uroot -p -e "CREATE DATABASE icpc DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
--   mysql -uroot -p icpc < sql/schema-mysql.sql
-- =============================================================================

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

-- ┌────────────────────────────────────────────────────────────
-- │ 考核域（asm_*）：考核规则 / 考核记录 / 观察名单 / 奖惩登记 / 学期注册　4 张表
-- └────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `asm_observation` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT NOT NULL,
  `term_code` VARCHAR(64),
  `reason` TEXT,
  `start_at` DATETIME,
  `end_at` DATETIME,
  `status` VARCHAR(64) DEFAULT 'ongoing',
  `reviewer` VARCHAR(255),
  `conclusion` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='考核域｜考核规则 / 考核记录 / 观察名单 / 奖惩登记 / 学期注册';

CREATE TABLE IF NOT EXISTS `asm_record` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT NOT NULL,
  `term_code` VARCHAR(64),
  `rule_id` BIGINT,
  `attendance_score` DECIMAL(10,2),
  `task_score` DECIMAL(10,2),
  `monthly_test_score` DECIMAL(10,2),
  `season_score` DECIMAL(10,2),
  `auto_total` DECIMAL(10,2),
  `manual_adjust` DECIMAL(10,2),
  `adjust_reason` TEXT,
  `final_total` DECIMAL(10,2),
  `grade` VARCHAR(64),
  `result` VARCHAR(64),
  `status` VARCHAR(64) DEFAULT 'draft',
  `detail` TEXT,
  `published_at` DATETIME,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='考核域｜考核规则 / 考核记录 / 观察名单 / 奖惩登记 / 学期注册';

CREATE TABLE IF NOT EXISTS `asm_reward_punish` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT NOT NULL,
  `type` VARCHAR(64) NOT NULL,
  `code` VARCHAR(64),
  `title` VARCHAR(255),
  `content` TEXT,
  `evidence` TEXT,
  `score_extra` DOUBLE DEFAULT 0,
  `in_composite_eval` INT DEFAULT 0,
  `status` VARCHAR(64) DEFAULT 'pending',
  `applicant` VARCHAR(255),
  `reviewer` VARCHAR(255),
  `reviewed_at` DATETIME,
  `publicity_end` VARCHAR(255),
  `revoked_reason` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  `camp_id` BIGINT,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='考核域｜考核规则 / 考核记录 / 观察名单 / 奖惩登记 / 学期注册';

CREATE TABLE IF NOT EXISTS `asm_rule` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `code` VARCHAR(64) UNIQUE,
  `name` VARCHAR(128),
  `term_code` VARCHAR(64),
  `items` TEXT,
  `weights` VARCHAR(255),
  `pass_line` DOUBLE DEFAULT 60,
  `public_days` INT DEFAULT 3,
  `enabled` TINYINT DEFAULT 1,
  `remark` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='考核域｜考核规则 / 考核记录 / 观察名单 / 奖惩登记 / 学期注册';

-- ┌────────────────────────────────────────────────────────────
-- │ 集训域（camp_*）：营期 / 报名 / 课表 / 阶段测评 / 结营小结　26 张表
-- └────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `camp_blacklist` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT NOT NULL,
  `camp_id` BIGINT,
  `source` VARCHAR(64) DEFAULT 'absence',
  `reason` TEXT NOT NULL,
  `absence_count` INT,
  `level` VARCHAR(64) DEFAULT 'warn',
  `effective_from` VARCHAR(255),
  `effective_to` VARCHAR(255),
  `status` VARCHAR(64) DEFAULT 'active',
  `operator` VARCHAR(255),
  `release_note` TEXT,
  `released_by` VARCHAR(255),
  `released_at` DATETIME,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='集训域｜营期 / 报名 / 课表 / 阶段测评 / 结营小结';

CREATE TABLE IF NOT EXISTS `camp_camp` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `code` VARCHAR(64) UNIQUE,
  `name` VARCHAR(128) NOT NULL,
  `camp_type` VARCHAR(64) DEFAULT 'winter',
  `plan_id` BIGINT,
  `start_date` DATE,
  `end_date` DATE,
  `location` VARCHAR(255),
  `on_campus` INT DEFAULT 1,
  `quota` INT DEFAULT 30,
  `status` VARCHAR(64) DEFAULT 'planning',
  `teacher_member_id` BIGINT,
  `goal` TEXT,
  `closing_report` VARCHAR(255),
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  `current_version` INT DEFAULT 0,
  `template_from` INT,
  `checkin_slots` VARCHAR(255),
  `intensity` VARCHAR(255) DEFAULT 'standard',
  `room` VARCHAR(255),
  `contact_note` TEXT,
  `roster_public_days` INT DEFAULT 3,
  `roster_status` VARCHAR(64) DEFAULT 'draft',
  `absence_threshold` INT DEFAULT 3,
  `curfew_time` DATETIME DEFAULT '22:30',
  `stay_required` TINYINT DEFAULT 1,
  `fee_notice` VARCHAR(255),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='集训域｜营期 / 报名 / 课表 / 阶段测评 / 结营小结';

CREATE TABLE IF NOT EXISTS `camp_course_feedback` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `camp_id` BIGINT NOT NULL,
  `schedule_id` BIGINT,
  `member_id` BIGINT NOT NULL,
  `teacher_member_id` BIGINT,
  `course_topic` VARCHAR(255),
  `rating` INT DEFAULT 3,
  `difficulty` VARCHAR(255) DEFAULT 'fit',
  `pace` VARCHAR(255) DEFAULT 'fit',
  `content` TEXT,
  `anonymous` INT DEFAULT 0,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='集训域｜营期 / 报名 / 课表 / 阶段测评 / 结营小结';

CREATE TABLE IF NOT EXISTS `camp_daily_report` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `camp_id` BIGINT NOT NULL,
  `report_date` DATE NOT NULL,
  `day_no` INT,
  `attendance` VARCHAR(255),
  `task_stat` VARCHAR(255),
  `makeup_stat` VARCHAR(255),
  `roster_stat` VARCHAR(255),
  `safety` VARCHAR(255),
  `highlight` VARCHAR(255),
  `issue` VARCHAR(255),
  `content` TEXT,
  `status` VARCHAR(64) DEFAULT 'draft',
  `publisher` VARCHAR(255),
  `published_at` DATETIME,
  `pushed` INT DEFAULT 0,
  `push_at` DATETIME,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='集训域｜营期 / 报名 / 课表 / 阶段测评 / 结营小结';

CREATE TABLE IF NOT EXISTS `camp_elimination` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `camp_id` BIGINT NOT NULL,
  `member_id` BIGINT NOT NULL,
  `action` VARCHAR(64) NOT NULL,
  `reason` TEXT NOT NULL,
  `talk_note` TEXT,
  `absence_count` INT,
  `threshold` INT,
  `replaced_by` INT,
  `roster_change_id` BIGINT,
  `status` VARCHAR(64) DEFAULT 'effect',
  `effective_at` DATETIME,
  `operator` VARCHAR(255),
  `rollback_note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='集训域｜营期 / 报名 / 课表 / 阶段测评 / 结营小结';

CREATE TABLE IF NOT EXISTS `camp_entry_test` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `camp_id` BIGINT NOT NULL,
  `member_id` BIGINT NOT NULL,
  `test_name` VARCHAR(128) NOT NULL DEFAULT '入营测试',
  `score` DECIMAL(10,2),
  `rank_in_camp` INT,
  `tier_suggest` VARCHAR(255),
  `source` VARCHAR(64) DEFAULT 'manual',
  `tested_at` DATETIME,
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='集训域｜营期 / 报名 / 课表 / 阶段测评 / 结营小结';

CREATE TABLE IF NOT EXISTS `camp_fee_payment` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `camp_id` BIGINT NOT NULL,
  `plan_id` BIGINT,
  `member_id` BIGINT NOT NULL,
  `item` VARCHAR(255) NOT NULL,
  `expect_amount` DECIMAL(10,2) DEFAULT 0,
  `paid_amount` DECIMAL(10,2) DEFAULT 0,
  `status` VARCHAR(64) DEFAULT 'unpaid',
  `method` VARCHAR(255),
  `paid_at` DATETIME,
  `voucher_no` VARCHAR(255),
  `invoice_no` VARCHAR(255),
  `recorder` VARCHAR(255),
  `remind_count` INT DEFAULT 0,
  `last_remind_at` DATETIME,
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='集训域｜营期 / 报名 / 课表 / 阶段测评 / 结营小结';

CREATE TABLE IF NOT EXISTS `camp_fee_plan` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `camp_id` BIGINT NOT NULL,
  `item` VARCHAR(255) NOT NULL,
  `amount` DOUBLE DEFAULT 0,
  `mandatory` INT DEFAULT 1,
  `standard_note` TEXT,
  `status` VARCHAR(64) DEFAULT 'active',
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='集训域｜营期 / 报名 / 课表 / 阶段测评 / 结营小结';

CREATE TABLE IF NOT EXISTS `camp_leave` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `camp_id` BIGINT NOT NULL,
  `member_id` BIGINT NOT NULL,
  `leave_type` VARCHAR(64) DEFAULT 'affair',
  `start_date` DATE NOT NULL,
  `end_date` DATE NOT NULL,
  `slots` VARCHAR(255),
  `reason` TEXT NOT NULL,
  `evidence` TEXT,
  `status` VARCHAR(64) DEFAULT 'pending',
  `approver` VARCHAR(255),
  `approve_at` DATETIME,
  `approve_note` TEXT,
  `cancel_at` DATETIME,
  `cancel_note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='集训域｜营期 / 报名 / 课表 / 阶段测评 / 结营小结';

CREATE TABLE IF NOT EXISTS `camp_material` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `camp_id` BIGINT NOT NULL,
  `code` VARCHAR(64),
  `name` VARCHAR(128) NOT NULL,
  `mat_type` VARCHAR(64) DEFAULT 'book',
  `spec` VARCHAR(255),
  `unit` VARCHAR(255) DEFAULT '件',
  `qty_total` INT DEFAULT 0,
  `qty_issued` INT DEFAULT 0,
  `keeper_member_id` BIGINT,
  `place` VARCHAR(255),
  `status` VARCHAR(64) DEFAULT 'in_stock',
  `remark` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='集训域｜营期 / 报名 / 课表 / 阶段测评 / 结营小结';

CREATE TABLE IF NOT EXISTS `camp_material_record` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `material_id` BIGINT NOT NULL,
  `camp_id` BIGINT NOT NULL,
  `member_id` BIGINT NOT NULL,
  `action` VARCHAR(64) DEFAULT 'borrow',
  `qty` INT DEFAULT 1,
  `borrow_at` DATETIME,
  `due_date` DATE,
  `return_at` DATETIME,
  `item_condition` VARCHAR(255) DEFAULT 'good',
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='集训域｜营期 / 报名 / 课表 / 阶段测评 / 结营小结';

CREATE TABLE IF NOT EXISTS `camp_member_extra` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `camp_id` BIGINT NOT NULL,
  `member_id` BIGINT NOT NULL,
  `room_no` VARCHAR(255),
  `bed_no` VARCHAR(255),
  `live_type` VARCHAR(64) DEFAULT 'dorm',
  `join_status` VARCHAR(64) DEFAULT 'confirmed',
  `emergency_name` VARCHAR(128),
  `emergency_phone` VARCHAR(255),
  `emergency_relation` VARCHAR(255),
  `health_note` TEXT,
  `diet_note` TEXT,
  `bus_info` TEXT,
  `remark` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='集训域｜营期 / 报名 / 课表 / 阶段测评 / 结营小结';

CREATE TABLE IF NOT EXISTS `camp_mentor_log` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `camp_id` BIGINT NOT NULL,
  `slot_id` BIGINT,
  `staff_member_id` BIGINT NOT NULL,
  `member_id` BIGINT,
  `team_id` BIGINT,
  `mode` VARCHAR(255) DEFAULT 'group',
  `log_date` DATE,
  `topic` VARCHAR(255),
  `content` TEXT NOT NULL,
  `question` TEXT,
  `followup` VARCHAR(255),
  `duration_min` INT DEFAULT 60,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='集训域｜营期 / 报名 / 课表 / 阶段测评 / 结营小结';

CREATE TABLE IF NOT EXISTS `camp_mentor_slot` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `camp_id` BIGINT NOT NULL,
  `staff_member_id` BIGINT NOT NULL,
  `slot_date` DATE NOT NULL,
  `weekday` VARCHAR(255),
  `start_time` DATETIME,
  `end_time` DATETIME,
  `topic` VARCHAR(255),
  `place` VARCHAR(255),
  `hours` DOUBLE DEFAULT 2,
  `target_tier` VARCHAR(255),
  `status` VARCHAR(64) DEFAULT 'scheduled',
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='集训域｜营期 / 报名 / 课表 / 阶段测评 / 结营小结';

CREATE TABLE IF NOT EXISTS `camp_notice` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `camp_id` BIGINT NOT NULL,
  `title` VARCHAR(255) NOT NULL,
  `content` TEXT NOT NULL,
  `target` VARCHAR(255) DEFAULT 'all',
  `target_value` VARCHAR(255),
  `level` VARCHAR(64) DEFAULT 'normal',
  `need_ack` INT DEFAULT 0,
  `publisher` VARCHAR(255),
  `published_at` DATETIME,
  `read_count` INT DEFAULT 0,
  `total_count` INT DEFAULT 0,
  `remind_count` INT DEFAULT 0,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='集训域｜营期 / 报名 / 课表 / 阶段测评 / 结营小结';

CREATE TABLE IF NOT EXISTS `camp_outing` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `camp_id` BIGINT NOT NULL,
  `member_id` BIGINT NOT NULL,
  `out_type` VARCHAR(64) DEFAULT 'errand',
  `out_at` DATETIME,
  `expect_back_at` DATETIME,
  `actual_back_at` DATETIME,
  `destination` VARCHAR(255),
  `companion` VARCHAR(255),
  `contact` VARCHAR(255),
  `reason` TEXT NOT NULL,
  `safety_confirm` INT DEFAULT 0,
  `leave_id` BIGINT,
  `status` VARCHAR(64) DEFAULT 'out',
  `approver` VARCHAR(255),
  `approved_at` DATETIME,
  `overdue_marked` INT DEFAULT 0,
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='集训域｜营期 / 报名 / 课表 / 阶段测评 / 结营小结';

CREATE TABLE IF NOT EXISTS `camp_plan_version` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `camp_id` BIGINT NOT NULL,
  `version_no` INT NOT NULL,
  `title` VARCHAR(255),
  `change_note` TEXT,
  `snapshot` TEXT NOT NULL,
  `item_count` INT DEFAULT 0,
  `is_template` TINYINT DEFAULT 0,
  `template_code` VARCHAR(64),
  `template_name` VARCHAR(128),
  `used_count` INT DEFAULT 0,
  `published_by` VARCHAR(255),
  `published_at` DATETIME,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='集训域｜营期 / 报名 / 课表 / 阶段测评 / 结营小结';

CREATE TABLE IF NOT EXISTS `camp_roster_change` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `camp_id` BIGINT NOT NULL,
  `roster_lock_id` BIGINT,
  `member_id` BIGINT NOT NULL,
  `change_type` VARCHAR(64) NOT NULL,
  `reason` TEXT NOT NULL,
  `applicant` VARCHAR(255),
  `applicant_role` VARCHAR(64),
  `apply_at` DATETIME,
  `captain_approver` VARCHAR(255),
  `captain_at` DATETIME,
  `dept_approver` VARCHAR(255),
  `dept_at` DATETIME,
  `approve_status` VARCHAR(64) DEFAULT 'pending',
  `reject_reason` TEXT,
  `note` TEXT,
  `absence_count` INT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='集训域｜营期 / 报名 / 课表 / 阶段测评 / 结营小结';

CREATE TABLE IF NOT EXISTS `camp_roster_lock` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `camp_id` BIGINT NOT NULL,
  `lock_no` INT NOT NULL,
  `stage` VARCHAR(255) DEFAULT 'publicity',
  `member_ids` VARCHAR(255),
  `member_count` INT DEFAULT 0,
  `public_at` DATETIME,
  `lock_at` DATETIME,
  `public_days` INT DEFAULT 3,
  `operator` VARCHAR(255),
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='集训域｜营期 / 报名 / 课表 / 阶段测评 / 结营小结';

CREATE TABLE IF NOT EXISTS `camp_safety_report` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `camp_id` BIGINT NOT NULL,
  `member_id` BIGINT,
  `report_type` VARCHAR(64) DEFAULT 'outing',
  `occur_date` DATE,
  `occur_time` DATETIME,
  `place` VARCHAR(255),
  `companion` VARCHAR(255),
  `contact` VARCHAR(255),
  `content` TEXT NOT NULL,
  `risk_level` VARCHAR(64) DEFAULT 'low',
  `status` VARCHAR(64) DEFAULT 'reported',
  `handler` VARCHAR(255),
  `handled_at` DATETIME,
  `handle_note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='集训域｜营期 / 报名 / 课表 / 阶段测评 / 结营小结';

CREATE TABLE IF NOT EXISTS `camp_schedule` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `camp_id` BIGINT NOT NULL,
  `day_no` INT,
  `camp_date` DATE,
  `start_time` DATETIME,
  `end_time` DATETIME,
  `course_type` VARCHAR(64) DEFAULT 'train',
  `topic` VARCHAR(255),
  `teacher_member_id` BIGINT,
  `room` VARCHAR(255),
  `conflict` INT DEFAULT 0,
  `remark` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='集训域｜营期 / 报名 / 课表 / 阶段测评 / 结营小结';

CREATE TABLE IF NOT EXISTS `camp_signup` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `camp_id` BIGINT NOT NULL,
  `member_id` BIGINT NOT NULL,
  `apply_reason` TEXT,
  `leave_declare` TEXT,
  `parent_consent_ref` VARCHAR(255),
  `internship_info` TEXT,
  `conflict_warning` VARCHAR(255),
  `status` VARCHAR(64) DEFAULT 'pending',
  `approved_by` VARCHAR(255),
  `approved_at` DATETIME,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  `reject_reason` TEXT,
  `waitlist_pos` INT,
  `tier` VARCHAR(255),
  `confirm_deadline` VARCHAR(255),
  `confirmed_at` DATETIME,
  `auto_released` INT DEFAULT 0,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='集训域｜营期 / 报名 / 课表 / 阶段测评 / 结营小结';

CREATE TABLE IF NOT EXISTS `camp_stage_test` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `camp_id` BIGINT NOT NULL,
  `name` VARCHAR(128),
  `test_date` DATE,
  `task_id` BIGINT,
  `avg_score` DECIMAL(10,2),
  `pass_rate` DECIMAL(10,2),
  `stats` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='集训域｜营期 / 报名 / 课表 / 阶段测评 / 结营小结';

CREATE TABLE IF NOT EXISTS `camp_stay_apply` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `camp_id` BIGINT NOT NULL,
  `member_id` BIGINT NOT NULL,
  `dorm_no` VARCHAR(255),
  `bed_no` VARCHAR(255),
  `start_date` DATE,
  `end_date` DATE,
  `guardian_name` VARCHAR(128),
  `guardian_phone` VARCHAR(255),
  `guardian_relation` VARCHAR(255),
  `consent_ref` VARCHAR(255),
  `counselor_name` VARCHAR(128),
  `counselor_phone` VARCHAR(255),
  `safety_confirm` INT DEFAULT 0,
  `status` VARCHAR(64) DEFAULT 'pending',
  `reviewer` VARCHAR(255),
  `reviewed_at` DATETIME,
  `reject_reason` TEXT,
  `archive_no` VARCHAR(255),
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='集训域｜营期 / 报名 / 课表 / 阶段测评 / 结营小结';

CREATE TABLE IF NOT EXISTS `camp_summary` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `camp_id` BIGINT NOT NULL,
  `member_id` BIGINT NOT NULL,
  `attendance_rate` DECIMAL(10,2),
  `task_done_rate` DECIMAL(10,2),
  `test_score` DECIMAL(10,2),
  `rank_in_camp` INT,
  `conclusion` TEXT,
  `certificate_issued` INT DEFAULT 0,
  `comment` VARCHAR(255),
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='集训域｜营期 / 报名 / 课表 / 阶段测评 / 结营小结';

CREATE TABLE IF NOT EXISTS `camp_team_rule` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `camp_id` BIGINT NOT NULL,
  `rule_mode` VARCHAR(255) DEFAULT 'snake',
  `team_size` INT DEFAULT 3,
  `max_teams` INT DEFAULT 0,
  `seed_field` VARCHAR(255) DEFAULT 'entry_test',
  `allow_cross_grade` INT DEFAULT 1,
  `senior_ratio` VARCHAR(255),
  `version` INT DEFAULT 1,
  `active` INT DEFAULT 1,
  `applied_at` DATETIME,
  `applied_by` VARCHAR(255),
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='集训域｜营期 / 报名 / 课表 / 阶段测评 / 结营小结';

-- ┌────────────────────────────────────────────────────────────
-- │ 赛事域（ct_*）：赛事 / 报名 / 成绩归档 / 赛后经验 / 报销台账　23 张表
-- └────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `ct_award_rule` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `contest_id` BIGINT NOT NULL,
  `gold_ratio` DOUBLE DEFAULT 0.1,
  `silver_ratio` DOUBLE DEFAULT 0.2,
  `bronze_ratio` DOUBLE DEFAULT 0.3,
  `honorable_ratio` DOUBLE DEFAULT 0,
  `min_teams` INT DEFAULT 6,
  `max_award` INT DEFAULT 0,
  `score_gold` DOUBLE DEFAULT 8,
  `score_silver` DOUBLE DEFAULT 6,
  `score_bronze` DOUBLE DEFAULT 5,
  `score_honorable` DOUBLE DEFAULT 3,
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='赛事域｜赛事 / 报名 / 成绩归档 / 赛后经验 / 报销台账';

CREATE TABLE IF NOT EXISTS `ct_cert` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `contest_id` BIGINT NOT NULL,
  `result_id` BIGINT,
  `member_id` BIGINT NOT NULL,
  `team_id` BIGINT,
  `award` VARCHAR(255),
  `cert_no` VARCHAR(255) NOT NULL,
  `verify_code` VARCHAR(64) NOT NULL,
  `qr_payload` VARCHAR(255),
  `template` VARCHAR(255) DEFAULT 'campus_default',
  `issued_at` DATETIME,
  `issued_by` VARCHAR(255),
  `download_count` INT DEFAULT 0,
  `status` VARCHAR(64) DEFAULT 'issued',
  `revoke_reason` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='赛事域｜赛事 / 报名 / 成绩归档 / 赛后经验 / 报销台账';

CREATE TABLE IF NOT EXISTS `ct_checkin` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `contest_id` BIGINT NOT NULL,
  `member_id` BIGINT NOT NULL,
  `team_id` BIGINT,
  `method` VARCHAR(255) DEFAULT 'manual',
  `code` VARCHAR(64),
  `station` VARCHAR(255),
  `status` VARCHAR(64) DEFAULT 'present',
  `checked_at` DATETIME,
  `operator` VARCHAR(255),
  `remark` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='赛事域｜赛事 / 报名 / 成绩归档 / 赛后经验 / 报销台账';

CREATE TABLE IF NOT EXISTS `ct_checkin_code` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `contest_id` BIGINT NOT NULL,
  `code` VARCHAR(64) NOT NULL,
  `expire_at` DATETIME,
  `issued_by` VARCHAR(255),
  `issued_at` DATETIME,
  `used_count` INT DEFAULT 0,
  `status` VARCHAR(64) DEFAULT 'active',
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='赛事域｜赛事 / 报名 / 成绩归档 / 赛后经验 / 报销台账';

CREATE TABLE IF NOT EXISTS `ct_contest` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `code` VARCHAR(64) UNIQUE,
  `name` VARCHAR(128) NOT NULL,
  `contest_type` VARCHAR(64) DEFAULT 'xcpc_online',
  `organizer` VARCHAR(255),
  `start_date` DATE,
  `end_date` DATE,
  `location` VARCHAR(255),
  `registration_deadline` VARCHAR(255),
  `team_quota` INT DEFAULT 10,
  `fee_per_team` DOUBLE DEFAULT 0,
  `is_paid_school` TINYINT DEFAULT 0,
  `need_voucher` INT DEFAULT 1,
  `status` VARCHAR(64) DEFAULT 'announce',
  `result_summary` TEXT,
  `notice` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  `board_state` VARCHAR(255) DEFAULT 'idle',
  `board_reveal` INT DEFAULT 0,
  `freeze_at` DATETIME,
  `public_rank` INT DEFAULT 1,
  `template_id` BIGINT,
  `reg_mode` VARCHAR(255) DEFAULT 'both',
  `division_config` VARCHAR(255),
  `official_url` VARCHAR(255),
  `need_trip_approve` INT DEFAULT 0,
  `remind_days` VARCHAR(255),
  `min_members` INT DEFAULT 0,
  `max_members` INT DEFAULT 0,
  `allow_waitlist` INT DEFAULT 1,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='赛事域｜赛事 / 报名 / 成绩归档 / 赛后经验 / 报销台账';

CREATE TABLE IF NOT EXISTS `ct_doc` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `contest_id` BIGINT NOT NULL,
  `registration_id` BIGINT,
  `member_id` BIGINT,
  `doc_type` VARCHAR(64) NOT NULL DEFAULT 'other',
  `name` VARCHAR(128) NOT NULL,
  `ref` VARCHAR(255),
  `need_submit_official` INT DEFAULT 0,
  `verified` INT DEFAULT 0,
  `verified_by` VARCHAR(255),
  `verified_at` DATETIME,
  `remark` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='赛事域｜赛事 / 报名 / 成绩归档 / 赛后经验 / 报销台账';

CREATE TABLE IF NOT EXISTS `ct_fee_record` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `contest_id` BIGINT,
  `registration_id` BIGINT,
  `member_id` BIGINT,
  `item` VARCHAR(255),
  `amount` DOUBLE,
  `invoice_no` VARCHAR(255),
  `attachment_ref` VARCHAR(255),
  `standard` VARCHAR(255),
  `status` VARCHAR(64) DEFAULT 'pending',
  `reviewer` VARCHAR(255),
  `reviewed_at` DATETIME,
  `finance_voucher` VARCHAR(255),
  `remark` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='赛事域｜赛事 / 报名 / 成绩归档 / 赛后经验 / 报销台账';

CREATE TABLE IF NOT EXISTS `ct_form_field` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `contest_id` BIGINT NOT NULL,
  `key` VARCHAR(255) NOT NULL,
  `label` VARCHAR(128) NOT NULL,
  `field_type` VARCHAR(64) DEFAULT 'text',
  `required` TINYINT DEFAULT 0,
  `options` TEXT,
  `pattern` VARCHAR(255),
  `max_length` INT DEFAULT 0,
  `sensitive` INT DEFAULT 0,
  `help_text` TEXT,
  `sort` INT DEFAULT 0,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='赛事域｜赛事 / 报名 / 成绩归档 / 赛后经验 / 报销台账';

CREATE TABLE IF NOT EXISTS `ct_issue` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `contest_id` BIGINT NOT NULL,
  `registration_id` BIGINT,
  `member_id` BIGINT,
  `team_id` BIGINT,
  `issue_type` VARCHAR(64) DEFAULT 'other',
  `title` VARCHAR(255) NOT NULL,
  `description` TEXT,
  `evidence` TEXT,
  `problem_code` VARCHAR(64),
  `status` VARCHAR(64) DEFAULT 'open',
  `handler` VARCHAR(255),
  `resolution` VARCHAR(255),
  `resolved_at` DATETIME,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='赛事域｜赛事 / 报名 / 成绩归档 / 赛后经验 / 报销台账';

CREATE TABLE IF NOT EXISTS `ct_notice` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `contest_id` BIGINT NOT NULL,
  `title` VARCHAR(255) NOT NULL,
  `content` TEXT NOT NULL,
  `notice_type` VARCHAR(64) DEFAULT 'normal',
  `level` VARCHAR(64) DEFAULT 'normal',
  `target` VARCHAR(255) DEFAULT 'all',
  `target_value` VARCHAR(255),
  `need_ack` INT DEFAULT 0,
  `publisher` VARCHAR(255),
  `published_at` DATETIME,
  `read_count` INT DEFAULT 0,
  `total_count` INT DEFAULT 0,
  `remind_count` INT DEFAULT 0,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='赛事域｜赛事 / 报名 / 成绩归档 / 赛后经验 / 报销台账';

CREATE TABLE IF NOT EXISTS `ct_objection` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `publicity_id` BIGINT,
  `contest_id` BIGINT NOT NULL,
  `result_id` BIGINT,
  `member_id` BIGINT,
  `team_id` BIGINT,
  `reason` TEXT NOT NULL,
  `evidence` TEXT,
  `status` VARCHAR(64) DEFAULT 'pending',
  `handler` VARCHAR(255),
  `handle_note` TEXT,
  `handled_at` DATETIME,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='赛事域｜赛事 / 报名 / 成绩归档 / 赛后经验 / 报销台账';

CREATE TABLE IF NOT EXISTS `ct_problem` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `contest_id` BIGINT NOT NULL,
  `code` VARCHAR(64),
  `title` VARCHAR(255) NOT NULL,
  `source` VARCHAR(64) DEFAULT 'collect',
  `proposer_id` BIGINT,
  `proposer_name` VARCHAR(128),
  `difficulty` VARCHAR(255) DEFAULT '2',
  `knowledge` VARCHAR(255),
  `statement_ref` VARCHAR(255),
  `data_ref` VARCHAR(255),
  `solution_ref` VARCHAR(255),
  `status` VARCHAR(64) DEFAULT 'draft',
  `seal_status` VARCHAR(64) DEFAULT 'open',
  `sealed_at` DATETIME,
  `unseal_at` DATETIME,
  `review_round` INT DEFAULT 0,
  `avg_score` DECIMAL(10,2),
  `qb_problem_id` BIGINT,
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='赛事域｜赛事 / 报名 / 成绩归档 / 赛后经验 / 报销台账';

CREATE TABLE IF NOT EXISTS `ct_problem_review` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `problem_id` BIGINT NOT NULL,
  `round_no` INT DEFAULT 1,
  `reviewer_member_id` BIGINT,
  `reviewer` VARCHAR(255),
  `verdict` VARCHAR(255) DEFAULT 'pass',
  `score` DECIMAL(10,2),
  `comment` VARCHAR(255),
  `reviewed_at` DATETIME,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='赛事域｜赛事 / 报名 / 成绩归档 / 赛后经验 / 报销台账';

CREATE TABLE IF NOT EXISTS `ct_proposer` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT NOT NULL,
  `expertise` VARCHAR(255),
  `level` VARCHAR(64) DEFAULT 'normal',
  `nda_signed` INT DEFAULT 0,
  `nda_at` DATETIME,
  `credit_count` INT DEFAULT 0,
  `contact` VARCHAR(255),
  `remark` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='赛事域｜赛事 / 报名 / 成绩归档 / 赛后经验 / 报销台账';

CREATE TABLE IF NOT EXISTS `ct_publicity` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `contest_id` BIGINT NOT NULL,
  `scope` VARCHAR(255) DEFAULT 'results',
  `start_at` DATETIME,
  `end_at` DATETIME,
  `status` VARCHAR(64) DEFAULT 'open',
  `snapshot` TEXT,
  `objection_count` INT DEFAULT 0,
  `handled_count` INT DEFAULT 0,
  `publisher` VARCHAR(255),
  `published_at` DATETIME,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='赛事域｜赛事 / 报名 / 成绩归档 / 赛后经验 / 报销台账';

CREATE TABLE IF NOT EXISTS `ct_reg_history` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `registration_id` BIGINT NOT NULL,
  `contest_id` BIGINT,
  `from_status` VARCHAR(64),
  `to_status` VARCHAR(64),
  `action` VARCHAR(64) NOT NULL,
  `actor` VARCHAR(255),
  `actor_role` VARCHAR(64),
  `reason` TEXT,
  `snapshot` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='赛事域｜赛事 / 报名 / 成绩归档 / 赛后经验 / 报销台账';

CREATE TABLE IF NOT EXISTS `ct_registration` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `contest_id` BIGINT NOT NULL,
  `team_id` BIGINT,
  `member_id` BIGINT,
  `snapshot` TEXT,
  `apply_status` VARCHAR(64) DEFAULT 'pending',
  `fee_amount` DECIMAL(10,2) DEFAULT 0,
  `fee_paid` INT DEFAULT 0,
  `voucher_no` VARCHAR(255),
  `travel_plan` VARCHAR(255),
  `submitted_by` VARCHAR(255),
  `approved_by` VARCHAR(255),
  `approved_at` DATETIME,
  `reject_reason` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  `division` VARCHAR(255),
  `form_data` VARCHAR(255),
  `waitlist_pos` INT,
  `resubmit_count` INT DEFAULT 0,
  `paid_at` DATETIME,
  `withdrawn_at` DATETIME,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='赛事域｜赛事 / 报名 / 成绩归档 / 赛后经验 / 报销台账';

CREATE TABLE IF NOT EXISTS `ct_result` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `contest_id` BIGINT NOT NULL,
  `team_id` BIGINT,
  `member_id` BIGINT,
  `rank_no` INT,
  `solved_count` INT,
  `penalty` INT,
  `medal` VARCHAR(255),
  `score` DECIMAL(10,2),
  `archived_at` DATETIME,
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  `award_source` VARCHAR(64),
  `cert_id` BIGINT,
  `division` VARCHAR(255),
  `rank_national` INT,
  `source` VARCHAR(64) DEFAULT 'manual',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='赛事域｜赛事 / 报名 / 成绩归档 / 赛后经验 / 报销台账';

CREATE TABLE IF NOT EXISTS `ct_role` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `contest_id` BIGINT NOT NULL,
  `member_id` BIGINT NOT NULL,
  `role` VARCHAR(64) DEFAULT 'volunteer',
  `duty_date` DATE,
  `slot` VARCHAR(255),
  `station` VARCHAR(255),
  `contact` VARCHAR(255),
  `status` VARCHAR(64) DEFAULT 'assigned',
  `remark` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='赛事域｜赛事 / 报名 / 成绩归档 / 赛后经验 / 报销台账';

CREATE TABLE IF NOT EXISTS `ct_similarity` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `contest_id` BIGINT NOT NULL,
  `team_a_id` BIGINT,
  `team_b_id` BIGINT,
  `member_a_id` BIGINT,
  `member_b_id` BIGINT,
  `problem_code` VARCHAR(64),
  `similarity` DOUBLE,
  `tool` VARCHAR(255) DEFAULT 'external',
  `verdict` VARCHAR(255) DEFAULT 'pending',
  `handler` VARCHAR(255),
  `handle_note` TEXT,
  `handled_at` DATETIME,
  `imported_by` VARCHAR(255),
  `imported_at` DATETIME,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='赛事域｜赛事 / 报名 / 成绩归档 / 赛后经验 / 报销台账';

CREATE TABLE IF NOT EXISTS `ct_team_score` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `contest_id` BIGINT NOT NULL,
  `division` VARCHAR(255),
  `team_id` BIGINT,
  `school` VARCHAR(255),
  `member_count` INT DEFAULT 0,
  `individual_sum` DOUBLE DEFAULT 0,
  `bonus` DOUBLE DEFAULT 0,
  `total_score` DECIMAL(10,2) DEFAULT 0,
  `rank_in_school` INT,
  `rank_national` INT,
  `computed_at` DATETIME,
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='赛事域｜赛事 / 报名 / 成绩归档 / 赛后经验 / 报销台账';

CREATE TABLE IF NOT EXISTS `ct_template` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(128) NOT NULL,
  `contest_type` VARCHAR(64) DEFAULT 'campus',
  `payload` TEXT NOT NULL,
  `item_count` INT DEFAULT 0,
  `from_contest_id` BIGINT,
  `used_count` INT DEFAULT 0,
  `is_public` TINYINT DEFAULT 1,
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='赛事域｜赛事 / 报名 / 成绩归档 / 赛后经验 / 报销台账';

CREATE TABLE IF NOT EXISTS `ct_trip` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `contest_id` BIGINT NOT NULL,
  `registration_id` BIGINT,
  `leader_member_id` BIGINT NOT NULL,
  `depart_date` DATE,
  `return_date` DATE,
  `transport` VARCHAR(255),
  `transport_no` VARCHAR(255),
  `hotel` VARCHAR(255),
  `room_plan` VARCHAR(255),
  `gather_info` TEXT,
  `insurance_company` VARCHAR(255),
  `insurance_no` VARCHAR(255),
  `emergency_contact` VARCHAR(255),
  `emergency_phone` VARCHAR(255),
  `member_ids` VARCHAR(255),
  `approve_status` VARCHAR(64) DEFAULT 'pending',
  `approver` VARCHAR(255),
  `approved_at` DATETIME,
  `reject_reason` TEXT,
  `budget_amount` DECIMAL(10,2) DEFAULT 0,
  `settle_amount` DECIMAL(10,2) DEFAULT 0,
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='赛事域｜赛事 / 报名 / 成绩归档 / 赛后经验 / 报销台账';

-- ┌────────────────────────────────────────────────────────────
-- │ 其他　37 张表
-- └────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `mb_answer` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `test_id` BIGINT NOT NULL,
  `question_id` BIGINT NOT NULL,
  `choice` VARCHAR(255),
  `score` INT NOT NULL DEFAULT 0,
  `answered_at` DATETIME,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  UNIQUE KEY `uk_mb_answer_11` (`test_id`, `question_id`),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='mb_answer';

CREATE TABLE IF NOT EXISTS `mb_consent` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT NOT NULL,
  `model_id` BIGINT,
  `agreed` INT NOT NULL DEFAULT 0,
  `agreed_at` DATETIME,
  `visibility` VARCHAR(255) NOT NULL DEFAULT 'self',
  `allow_team_view` INT NOT NULL DEFAULT 0,
  `skip_reason` TEXT,
  `valid_until` VARCHAR(255),
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='mb_consent';

CREATE TABLE IF NOT EXISTS `mb_feedback` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `team_id` BIGINT NOT NULL,
  `from_member` INT NOT NULL,
  `to_member` INT NOT NULL,
  `score` INT NOT NULL DEFAULT 0,
  `tags_json` VARCHAR(255) NOT NULL DEFAULT '[]',
  `comment` VARCHAR(255),
  `term_code` VARCHAR(64),
  `status` VARCHAR(64) NOT NULL DEFAULT 'open',
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='mb_feedback';

CREATE TABLE IF NOT EXISTS `mb_model` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `code` VARCHAR(64) NOT NULL UNIQUE,
  `name` VARCHAR(128) NOT NULL,
  `version` VARCHAR(255) NOT NULL DEFAULT 'v1',
  `source_note` TEXT,
  `dimension_json` VARCHAR(255) NOT NULL DEFAULT '{}',
  `question_count` INT NOT NULL DEFAULT 0,
  `est_minutes` INT NOT NULL DEFAULT 15,
  `status` VARCHAR(64) NOT NULL DEFAULT 'draft',
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='mb_model';

CREATE TABLE IF NOT EXISTS `mb_notice` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `model_id` BIGINT,
  `scope` VARCHAR(255) NOT NULL DEFAULT 'team',
  `team_id` BIGINT,
  `member_id` BIGINT,
  `term_code` VARCHAR(64),
  `title` VARCHAR(255) NOT NULL,
  `content` TEXT,
  `due_date` DATE,
  `status` VARCHAR(64) NOT NULL DEFAULT 'pending',
  `sent_at` DATETIME,
  `done_count` INT NOT NULL DEFAULT 0,
  `target_count` INT NOT NULL DEFAULT 0,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='mb_notice';

CREATE TABLE IF NOT EXISTS `mb_pair` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `team_id` BIGINT NOT NULL,
  `member_a` INT NOT NULL,
  `member_b` INT NOT NULL,
  `pair_score` DECIMAL(10,2) NOT NULL DEFAULT 0,
  `relation` VARCHAR(255),
  `advice` VARCHAR(255),
  `term_code` VARCHAR(64),
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  UNIQUE KEY `uk_mb_pair_13` (`team_id`, `member_a`, `member_b`, `term_code`),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='mb_pair';

CREATE TABLE IF NOT EXISTS `mb_profile` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT NOT NULL UNIQUE,
  `current_result_id` BIGINT,
  `type_code` VARCHAR(64),
  `traits` VARCHAR(255),
  `strengths` VARCHAR(255),
  `weaknesses` VARCHAR(255),
  `growth_tips` VARCHAR(255),
  `tags_json` VARCHAR(255) NOT NULL DEFAULT '[]',
  `version` INT NOT NULL DEFAULT 1,
  `visibility` VARCHAR(255) NOT NULL DEFAULT 'self',
  `updated_note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='mb_profile';

CREATE TABLE IF NOT EXISTS `mb_profile_log` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `profile_id` BIGINT NOT NULL,
  `member_id` BIGINT NOT NULL,
  `version` INT NOT NULL,
  `action` VARCHAR(64) NOT NULL DEFAULT 'rebuild',
  `snapshot_json` VARCHAR(255) NOT NULL DEFAULT '{}',
  `reason` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='mb_profile_log';

CREATE TABLE IF NOT EXISTS `mb_question` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `model_id` BIGINT NOT NULL,
  `seq` INT NOT NULL DEFAULT 0,
  `dimension` VARCHAR(255) NOT NULL,
  `stem` VARCHAR(255) NOT NULL,
  `options_json` VARCHAR(255) NOT NULL DEFAULT '[]',
  `reverse` INT NOT NULL DEFAULT 0,
  `status` VARCHAR(64) NOT NULL DEFAULT 'active',
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='mb_question';

CREATE TABLE IF NOT EXISTS `mb_result` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `test_id` BIGINT NOT NULL UNIQUE,
  `member_id` BIGINT NOT NULL,
  `model_id` BIGINT NOT NULL,
  `type_code` VARCHAR(64) NOT NULL,
  `dim_json` VARCHAR(255) NOT NULL DEFAULT '{}',
  `strength_json` VARCHAR(255) NOT NULL DEFAULT '{}',
  `confidence` DOUBLE NOT NULL DEFAULT 0,
  `summary` TEXT,
  `source` VARCHAR(64) NOT NULL DEFAULT 'self',
  `is_current` TINYINT NOT NULL DEFAULT 1,
  `valid_until` VARCHAR(255),
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='mb_result';

CREATE TABLE IF NOT EXISTS `mb_rule` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `term_code` VARCHAR(64) NOT NULL UNIQUE,
  `cooldown_days` INT NOT NULL DEFAULT 180,
  `default_visibility` VARCHAR(255) NOT NULL DEFAULT 'self',
  `allow_skip` INT NOT NULL DEFAULT 1,
  `weight_capacity` DOUBLE NOT NULL DEFAULT 0.8,
  `weight_personality` DOUBLE NOT NULL DEFAULT 0.2,
  `valid_months` INT NOT NULL DEFAULT 12,
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='mb_rule';

CREATE TABLE IF NOT EXISTS `mb_teamp` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `team_id` BIGINT NOT NULL,
  `term_code` VARCHAR(64),
  `member_count` INT NOT NULL DEFAULT 0,
  `typed_count` INT NOT NULL DEFAULT 0,
  `dist_json` VARCHAR(255) NOT NULL DEFAULT '{}',
  `complement_score` DECIMAL(10,2) NOT NULL DEFAULT 0,
  `risk_json` VARCHAR(255) NOT NULL DEFAULT '[]',
  `advice` VARCHAR(255),
  `generated_at` DATETIME,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  UNIQUE KEY `uk_mb_teamp_15` (`team_id`, `term_code`),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='mb_teamp';

CREATE TABLE IF NOT EXISTS `mb_test` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT NOT NULL,
  `model_id` BIGINT NOT NULL,
  `term_code` VARCHAR(64),
  `status` VARCHAR(64) NOT NULL DEFAULT 'draft',
  `source` VARCHAR(64) NOT NULL DEFAULT 'self',
  `started_at` DATETIME,
  `submitted_at` DATETIME,
  `scored_at` DATETIME,
  `duration_sec` INT NOT NULL DEFAULT 0,
  `answered` INT NOT NULL DEFAULT 0,
  `total` INT NOT NULL DEFAULT 0,
  `batch` VARCHAR(255),
  `void_reason` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='mb_test';

-- ┌────────────────────────────────────────────────────────────
-- │ 会员域（mem_*）：会员档案 / 招新流程 / 异动 / 申诉 / 电子会员证　7 张表
-- └────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `mem_appeal` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT,
  `target_type` VARCHAR(64) NOT NULL,
  `target_id` BIGINT,
  `reason` TEXT,
  `evidence` TEXT,
  `applicant` VARCHAR(255),
  `handler` VARCHAR(255),
  `handle_opinion` VARCHAR(255),
  `handle_result` VARCHAR(64),
  `status` VARCHAR(64) DEFAULT 'pending',
  `deadline` DATETIME,
  `handled_at` DATETIME,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='会员域｜会员档案 / 招新流程 / 异动 / 申诉 / 电子会员证';

CREATE TABLE IF NOT EXISTS `mem_apply` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `apply_no` VARCHAR(255) UNIQUE,
  `name` VARCHAR(128),
  `student_no` VARCHAR(255) COMMENT '学号（按角色数据范围脱敏展示）',
  `college` VARCHAR(255),
  `major` VARCHAR(255),
  `grade` VARCHAR(64),
  `phone` VARCHAR(255),
  `email` VARCHAR(255),
  `direction` VARCHAR(255),
  `source` VARCHAR(64),
  `self_intro` VARCHAR(255),
  `stage` VARCHAR(255) DEFAULT 'submitted',
  `first_review_by` VARCHAR(255),
  `first_review_opinion` VARCHAR(255),
  `first_review_at` DATETIME,
  `written_score` DECIMAL(10,2),
  `interview_score` DECIMAL(10,2),
  `total_score` DECIMAL(10,2),
  `rank_no` INT,
  `duplicate_flag` TINYINT DEFAULT 0,
  `publicity_round` VARCHAR(255),
  `publicity_start` VARCHAR(255),
  `publicity_end` VARCHAR(255),
  `objection` VARCHAR(255),
  `confirm_at` DATETIME,
  `fee_paid` INT DEFAULT 0,
  `member_id` BIGINT,
  `reject_reason` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='会员域｜会员档案 / 招新流程 / 异动 / 申诉 / 电子会员证';

CREATE TABLE IF NOT EXISTS `mem_apply_log` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `apply_id` BIGINT NOT NULL,
  `node` VARCHAR(64),
  `operator` VARCHAR(255),
  `action` VARCHAR(64),
  `opinion` VARCHAR(255),
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='会员域｜会员档案 / 招新流程 / 异动 / 申诉 / 电子会员证';

CREATE TABLE IF NOT EXISTS `mem_cert` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT NOT NULL,
  `cert_no` VARCHAR(255) UNIQUE,
  `cert_type` VARCHAR(64) DEFAULT 'electronic',
  `qr_payload` VARCHAR(255),
  `issued_at` DATETIME,
  `revoked_at` DATETIME,
  `download_count` INT DEFAULT 0,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='会员域｜会员档案 / 招新流程 / 异动 / 申诉 / 电子会员证';

CREATE TABLE IF NOT EXISTS `mem_change` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT NOT NULL,
  `change_type` VARCHAR(64) NOT NULL,
  `reason_type` VARCHAR(64),
  `reason` TEXT,
  `evidence` TEXT,
  `applicant` VARCHAR(255),
  `director_review_by` VARCHAR(255),
  `approve_by` VARCHAR(255),
  `approved_at` DATETIME,
  `appeal_deadline` VARCHAR(255),
  `status` VARCHAR(64) DEFAULT 'pending',
  `permission_revoked` INT DEFAULT 0,
  `asset_returned` INT DEFAULT 0,
  `archived_at` DATETIME,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='会员域｜会员档案 / 招新流程 / 异动 / 申诉 / 电子会员证';

CREATE TABLE IF NOT EXISTS `mem_member` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `code` VARCHAR(64) UNIQUE,
  `name` VARCHAR(128) NOT NULL,
  `student_no` VARCHAR(255) COMMENT '学号（按角色数据范围脱敏展示）',
  `college` VARCHAR(255),
  `major` VARCHAR(255),
  `grade` VARCHAR(64),
  `class_name` VARCHAR(128),
  `phone` VARCHAR(255),
  `email` VARCHAR(255),
  `qq` VARCHAR(255),
  `avatar` VARCHAR(255),
  `gender` VARCHAR(255),
  `member_type` VARCHAR(64) DEFAULT 'observer',
  `member_status` VARCHAR(64) DEFAULT 'probation',
  `dept_id` BIGINT,
  `position_code` VARCHAR(64),
  `direction` VARCHAR(255),
  `rating` VARCHAR(255),
  `tags` VARCHAR(255),
  `join_at` DATETIME,
  `probation_end_at` DATETIME,
  `school_status` VARCHAR(64) DEFAULT 'studying',
  `emergency_contact` VARCHAR(255),
  `emergency_phone` VARCHAR(255),
  `withdraw_reason` TEXT,
  `remark` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  `tier` VARCHAR(255) DEFAULT 'rookie',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='会员域｜会员档案 / 招新流程 / 异动 / 申诉 / 电子会员证';

CREATE TABLE IF NOT EXISTS `mem_term_register` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT NOT NULL,
  `term_code` VARCHAR(64) NOT NULL,
  `status` VARCHAR(64) DEFAULT 'active',
  `is_auto` TINYINT DEFAULT 0,
  `registered_at` DATETIME,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='会员域｜会员档案 / 招新流程 / 异动 / 申诉 / 电子会员证';

-- ┌────────────────────────────────────────────────────────────
-- │ 联赛域（ms_*）：暑假集训联赛系列 / 场次 / 报名 / 成绩批次 / 逐题明细 / 补题 / 复盘　9 张表
-- └────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `ms_account` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT NOT NULL,
  `platform` VARCHAR(255) NOT NULL,
  `handle` VARCHAR(255) NOT NULL,
  `is_primary` TINYINT DEFAULT 1,
  `verified` INT DEFAULT 0,
  `verified_by` VARCHAR(255),
  `verified_at` DATETIME,
  `rating_last` INT,
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='联赛域｜暑假集训联赛系列 / 场次 / 报名 / 成绩批次 / 逐题明细 / 补题 / 复盘';

CREATE TABLE IF NOT EXISTS `ms_import_batch` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `round_id` BIGINT NOT NULL,
  `filename` VARCHAR(255) NOT NULL,
  `mode` VARCHAR(255) DEFAULT 'full',
  `rows_total` INT DEFAULT 0,
  `rows_ok` INT DEFAULT 0,
  `rows_fail` INT DEFAULT 0,
  `fail_detail` TEXT,
  `operator` VARCHAR(255),
  `operated_at` DATETIME,
  `rolled_back` INT DEFAULT 0,
  `rolled_back_at` DATETIME,
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='联赛域｜暑假集训联赛系列 / 场次 / 报名 / 成绩批次 / 逐题明细 / 补题 / 复盘';

CREATE TABLE IF NOT EXISTS `ms_makeup` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `camp_id` BIGINT,
  `round_id` BIGINT,
  `member_id` BIGINT NOT NULL,
  `prob_code` VARCHAR(64) NOT NULL,
  `prob_title` VARCHAR(255),
  `judge_link` TEXT,
  `source` VARCHAR(64) DEFAULT 'auto_round',
  `status` VARCHAR(64) DEFAULT 'pending',
  `deadline` DATETIME,
  `solved_at` DATETIME,
  `solution_ref` VARCHAR(255),
  `verified_by` VARCHAR(255),
  `verified_at` DATETIME,
  `verify_note` TEXT,
  `wrong_book_id` BIGINT,
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='联赛域｜暑假集训联赛系列 / 场次 / 报名 / 成绩批次 / 逐题明细 / 补题 / 复盘';

CREATE TABLE IF NOT EXISTS `ms_registration` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `round_id` BIGINT NOT NULL,
  `member_id` BIGINT NOT NULL,
  `handle` VARCHAR(255),
  `team_id` BIGINT,
  `seat` VARCHAR(255),
  `status` VARCHAR(64) DEFAULT 'confirmed',
  `via` VARCHAR(255) DEFAULT 'manual',
  `confirmed_at` DATETIME,
  `released` INT DEFAULT 0,
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='联赛域｜暑假集训联赛系列 / 场次 / 报名 / 成绩批次 / 逐题明细 / 补题 / 复盘';

CREATE TABLE IF NOT EXISTS `ms_result` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `round_id` BIGINT NOT NULL,
  `member_id` BIGINT,
  `team_id` BIGINT,
  `handle` VARCHAR(255),
  `rank_orig` INT,
  `rank_camp` INT,
  `solved` INT,
  `penalty` INT,
  `score` DECIMAL(10,2),
  `rating_change` INT,
  `division` VARCHAR(255),
  `source` VARCHAR(64) DEFAULT 'manual',
  `batch_id` BIGINT,
  `confirmed` INT DEFAULT 0,
  `confirmed_by` VARCHAR(255),
  `confirmed_at` DATETIME,
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='联赛域｜暑假集训联赛系列 / 场次 / 报名 / 成绩批次 / 逐题明细 / 补题 / 复盘';

CREATE TABLE IF NOT EXISTS `ms_review` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `round_id` BIGINT,
  `camp_id` BIGINT,
  `level` VARCHAR(64) DEFAULT 'round',
  `team_id` BIGINT,
  `member_id` BIGINT,
  `title` VARCHAR(255),
  `content` TEXT NOT NULL,
  `problem_focus` VARCHAR(255),
  `next_action` VARCHAR(64),
  `author` VARCHAR(255),
  `review_date` DATE,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='联赛域｜暑假集训联赛系列 / 场次 / 报名 / 成绩批次 / 逐题明细 / 补题 / 复盘';

CREATE TABLE IF NOT EXISTS `ms_round` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `series_id` BIGINT NOT NULL,
  `camp_id` BIGINT,
  `round_no` INT NOT NULL,
  `name` VARCHAR(128),
  `platform` VARCHAR(255),
  `contest_url` VARCHAR(255),
  `contest_date` DATE NOT NULL,
  `start_time` DATETIME,
  `duration_min` INT DEFAULT 300,
  `reg_deadline` VARCHAR(255),
  `problem_count` INT DEFAULT 0,
  `status` VARCHAR(64) DEFAULT 'unopened',
  `need_account` INT DEFAULT 1,
  `rank_locked` INT DEFAULT 0,
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='联赛域｜暑假集训联赛系列 / 场次 / 报名 / 成绩批次 / 逐题明细 / 补题 / 复盘';

CREATE TABLE IF NOT EXISTS `ms_series` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `camp_id` BIGINT,
  `name` VARCHAR(128) NOT NULL,
  `short_name` VARCHAR(128),
  `host_school` VARCHAR(255),
  `platform` VARCHAR(255) DEFAULT 'hdu',
  `season` VARCHAR(255) DEFAULT 'summer',
  `year` INT,
  `website` VARCHAR(255),
  `leader_member_id` BIGINT,
  `status` VARCHAR(64) DEFAULT 'preparing',
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='联赛域｜暑假集训联赛系列 / 场次 / 报名 / 成绩批次 / 逐题明细 / 补题 / 复盘';

CREATE TABLE IF NOT EXISTS `ms_solve` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `round_id` BIGINT NOT NULL,
  `member_id` BIGINT NOT NULL,
  `prob_code` VARCHAR(64) NOT NULL,
  `prob_title` VARCHAR(255),
  `status` VARCHAR(64) DEFAULT 'none',
  `attempts` INT DEFAULT 0,
  `first_ac_time_min` INT,
  `is_solved` TINYINT DEFAULT 0,
  `batch_id` BIGINT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='联赛域｜暑假集训联赛系列 / 场次 / 报名 / 成绩批次 / 逐题明细 / 补题 / 复盘';

-- ┌────────────────────────────────────────────────────────────
-- │ 通知域（ntf_*）：站内消息 / 接收与已读 / 送达回执　1 张表
-- └────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `ntf_message` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id` BIGINT,
  `member_id` BIGINT,
  `title` VARCHAR(255) NOT NULL,
  `content` TEXT,
  `msg_type` VARCHAR(64) DEFAULT 'system',
  `biz_ref` VARCHAR(255),
  `channel` VARCHAR(64) DEFAULT 'inner',
  `is_read` TINYINT DEFAULT 0,
  `read_at` DATETIME,
  `sender` VARCHAR(255),
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='通知域｜站内消息 / 接收与已读 / 送达回执';

-- ┌────────────────────────────────────────────────────────────
-- │ 组织域（org_*）：部门 / 岗位 / 届次 / 任命 / 换届交接　4 张表
-- └────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `org_appointment` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT NOT NULL,
  `position_code` VARCHAR(64),
  `dept_id` BIGINT,
  `term_code` VARCHAR(64),
  `appointed_at` DATETIME,
  `ended_at` DATETIME,
  `handover_to_member_id` BIGINT,
  `status` VARCHAR(64) DEFAULT 'active',
  `operator` VARCHAR(255),
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='组织域｜部门 / 岗位 / 届次 / 任命 / 换届交接';

CREATE TABLE IF NOT EXISTS `org_dept` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `code` VARCHAR(64) UNIQUE,
  `name` VARCHAR(128) NOT NULL,
  `parent_id` BIGINT DEFAULT 0,
  `leader_member_id` BIGINT,
  `duty` TEXT,
  `established_at` DATETIME,
  `status` VARCHAR(64) DEFAULT 'active',
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='组织域｜部门 / 岗位 / 届次 / 任命 / 换届交接';

CREATE TABLE IF NOT EXISTS `org_position` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `code` VARCHAR(64) UNIQUE,
  `name` VARCHAR(128) NOT NULL,
  `dept_id` BIGINT,
  `level` INT DEFAULT 3,
  `duty` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='组织域｜部门 / 岗位 / 届次 / 任命 / 换届交接';

CREATE TABLE IF NOT EXISTS `org_term` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `term_code` VARCHAR(64) NOT NULL UNIQUE,
  `year` VARCHAR(64),
  `start_at` DATETIME,
  `end_at` DATETIME,
  `status` VARCHAR(64) DEFAULT 'running',
  `remark` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='组织域｜部门 / 岗位 / 届次 / 任命 / 换届交接';

-- ┌────────────────────────────────────────────────────────────
-- │ 画像域（pf_*）：能力画像 / 个性化推题 / 协作风格量表　3 张表
-- └────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `pf_capability` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT NOT NULL,
  `term_code` VARCHAR(64),
  `dims` VARCHAR(255),
  `rating` VARCHAR(255),
  `solved_count` INT DEFAULT 0,
  `weak_points` VARCHAR(255),
  `strong_points` VARCHAR(255),
  `source` VARCHAR(64) DEFAULT 'auto',
  `updated_period` VARCHAR(255),
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='画像域｜能力画像 / 个性化推题 / 协作风格量表';

CREATE TABLE IF NOT EXISTS `pf_mbti` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT NOT NULL,
  `term_code` VARCHAR(64),
  `answers` TEXT,
  `result_type` VARCHAR(64),
  `dims` VARCHAR(255),
  `interpreted` TEXT,
  `source` VARCHAR(64) DEFAULT 'simplified',
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='画像域｜能力画像 / 个性化推题 / 协作风格量表';

CREATE TABLE IF NOT EXISTS `pf_recommend` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT NOT NULL,
  `problem_id` BIGINT,
  `knowledge_id` BIGINT,
  `reason` TEXT,
  `score` DECIMAL(10,2),
  `status` VARCHAR(64) DEFAULT 'unseen',
  `adopted_by` VARCHAR(255),
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='画像域｜能力画像 / 个性化推题 / 协作风格量表';

-- ┌────────────────────────────────────────────────────────────
-- │ 题库域（qb_*）：知识点体系 / 题目 / 审核流水 / 题解 / 相似题　13 张表
-- └────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `qb_favorite` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT NOT NULL,
  `problem_id` BIGINT NOT NULL,
  `group_name` VARCHAR(128) DEFAULT '默认收藏',
  `note` TEXT,
  `sort` INT DEFAULT 0,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='题库域｜知识点体系 / 题目 / 审核流水 / 题解 / 相似题';

CREATE TABLE IF NOT EXISTS `qb_feedback` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `feedback_no` VARCHAR(255) UNIQUE,
  `problem_id` BIGINT NOT NULL,
  `member_id` BIGINT,
  `reporter` VARCHAR(255),
  `feedback_type` VARCHAR(64),
  `description` TEXT,
  `evidence` TEXT,
  `status` VARCHAR(64) DEFAULT 'pending',
  `handler` VARCHAR(255),
  `handle_opinion` VARCHAR(255),
  `fixed_at` DATETIME,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='题库域｜知识点体系 / 题目 / 审核流水 / 题解 / 相似题';

CREATE TABLE IF NOT EXISTS `qb_knowledge` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `code` VARCHAR(64) UNIQUE,
  `name` VARCHAR(128) NOT NULL,
  `parent_id` BIGINT DEFAULT 0,
  `level` INT DEFAULT 1,
  `path` TEXT,
  `sort` INT DEFAULT 0,
  `description` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  `status` VARCHAR(64) DEFAULT 'enabled',
  `alias` VARCHAR(255),
  `merged_into` INT DEFAULT 0,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='题库域｜知识点体系 / 题目 / 审核流水 / 题解 / 相似题';

CREATE TABLE IF NOT EXISTS `qb_knowledge_prereq` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `knowledge_id` BIGINT NOT NULL,
  `prereq_id` BIGINT NOT NULL,
  `weight` INT DEFAULT 1,
  `reason` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='题库域｜知识点体系 / 题目 / 审核流水 / 题解 / 相似题';

CREATE TABLE IF NOT EXISTS `qb_mock_paper` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `code` VARCHAR(64) UNIQUE,
  `name` VARCHAR(128) NOT NULL,
  `paper_type` VARCHAR(64) DEFAULT 'weekly',
  `pick_mode` VARCHAR(255) DEFAULT 'manual',
  `total_score` INT DEFAULT 0,
  `duration_min` INT DEFAULT 120,
  `freeze_after_min` INT DEFAULT 0,
  `start_at` DATETIME,
  `end_at` DATETIME,
  `scope_dept_id` BIGINT,
  `visibility` VARCHAR(255) DEFAULT 'internal',
  `status` VARCHAR(64) DEFAULT 'draft',
  `task_id` BIGINT,
  `issue_note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  `camp_id` BIGINT,
  `round_no` INT,
  `standings_note` TEXT,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='题库域｜知识点体系 / 题目 / 审核流水 / 题解 / 相似题';

CREATE TABLE IF NOT EXISTS `qb_mock_paper_item` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `paper_id` BIGINT NOT NULL,
  `problem_id` BIGINT NOT NULL,
  `sort` INT DEFAULT 0,
  `score` INT DEFAULT 100,
  `required` TINYINT DEFAULT 1,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='题库域｜知识点体系 / 题目 / 审核流水 / 题解 / 相似题';

CREATE TABLE IF NOT EXISTS `qb_problem` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `code` VARCHAR(64) UNIQUE,
  `title` VARCHAR(255) NOT NULL,
  `origin` VARCHAR(255) DEFAULT '原创',
  `difficulty` VARCHAR(255) DEFAULT '2',
  `judge_link` TEXT,
  `time_limit_ms` INT DEFAULT 1000,
  `memory_limit_mb` INT DEFAULT 256,
  `statement` TEXT,
  `input_desc` TEXT,
  `output_desc` TEXT,
  `sample_io` TEXT,
  `hint` TEXT,
  `tags` VARCHAR(255),
  `status` VARCHAR(64) DEFAULT 'draft',
  `submitter` VARCHAR(255),
  `reviewer` VARCHAR(255),
  `reviewed_at` DATETIME,
  `reject_reason` TEXT,
  `usage_count` INT DEFAULT 0,
  `wrong_rate` DECIMAL(10,2) DEFAULT 0,
  `similar_ref` INT DEFAULT 0,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  `suggest_difficulty` VARCHAR(255),
  `calibrate_note` TEXT,
  `calibrate_status` VARCHAR(64) DEFAULT 'none',
  `calibrated_by` VARCHAR(255),
  `calibrated_at` DATETIME,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='题库域｜知识点体系 / 题目 / 审核流水 / 题解 / 相似题';

CREATE TABLE IF NOT EXISTS `qb_problem_knowledge` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `problem_id` BIGINT NOT NULL,
  `knowledge_id` BIGINT NOT NULL,
  `is_primary` TINYINT DEFAULT 0,
  `sort` INT DEFAULT 0,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='题库域｜知识点体系 / 题目 / 审核流水 / 题解 / 相似题';

CREATE TABLE IF NOT EXISTS `qb_problem_version` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `problem_id` BIGINT NOT NULL,
  `version_no` INT DEFAULT 1,
  `snapshot` TEXT,
  `changed_fields` VARCHAR(255),
  `reason` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='题库域｜知识点体系 / 题目 / 审核流水 / 题解 / 相似题';

CREATE TABLE IF NOT EXISTS `qb_search_scheme` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT NOT NULL,
  `name` VARCHAR(128) NOT NULL,
  `params` VARCHAR(255),
  `is_public` TINYINT DEFAULT 0,
  `use_count` INT DEFAULT 0,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='题库域｜知识点体系 / 题目 / 审核流水 / 题解 / 相似题';

CREATE TABLE IF NOT EXISTS `qb_solution` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `problem_id` BIGINT NOT NULL,
  `member_id` BIGINT,
  `author` VARCHAR(255),
  `lang` VARCHAR(255),
  `content` TEXT,
  `complexity` VARCHAR(255),
  `likes` INT DEFAULT 0,
  `status` VARCHAR(64) DEFAULT 'pending',
  `reviewer` VARCHAR(255),
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='题库域｜知识点体系 / 题目 / 审核流水 / 题解 / 相似题';

CREATE TABLE IF NOT EXISTS `qb_testcase` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `problem_id` BIGINT NOT NULL,
  `name` VARCHAR(128),
  `input_text` TEXT,
  `output_text` TEXT,
  `is_sample` TINYINT DEFAULT 0,
  `score` INT DEFAULT 0,
  `description` TEXT,
  `data_size` INT DEFAULT 0,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='题库域｜知识点体系 / 题目 / 审核流水 / 题解 / 相似题';

CREATE TABLE IF NOT EXISTS `qb_wrong_book` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT NOT NULL,
  `problem_id` BIGINT NOT NULL,
  `knowledge_id` BIGINT,
  `wrong_count` INT DEFAULT 1,
  `last_wrong_at` DATETIME,
  `first_wrong_at` DATETIME,
  `wrong_reason` TEXT,
  `note` TEXT,
  `source` VARCHAR(64) DEFAULT 'auto',
  `is_mastered` TINYINT DEFAULT 0,
  `mastered_at` DATETIME,
  `retry_count` INT DEFAULT 0,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='题库域｜知识点体系 / 题目 / 审核流水 / 题解 / 相似题';

-- ┌────────────────────────────────────────────────────────────
-- │ 其他　37 张表
-- └────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `rec_batch` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `code` VARCHAR(64) NOT NULL UNIQUE,
  `member_id` BIGINT NOT NULL,
  `term_code` VARCHAR(64),
  `batch_type` VARCHAR(64) NOT NULL DEFAULT 'weak',
  `title` VARCHAR(255) NOT NULL,
  `rule_json` VARCHAR(255) NOT NULL DEFAULT '{}',
  `item_count` INT NOT NULL DEFAULT 0,
  `status` VARCHAR(64) NOT NULL DEFAULT 'draft',
  `auditor` VARCHAR(255),
  `audit_note` TEXT,
  `audited_at` DATETIME,
  `published_at` DATETIME,
  `start_date` DATE,
  `end_date` DATE,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='rec_batch';

CREATE TABLE IF NOT EXISTS `rec_exam` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `code` VARCHAR(64) NOT NULL UNIQUE,
  `name` VARCHAR(128) NOT NULL,
  `exam_type` VARCHAR(64) NOT NULL DEFAULT 'stage',
  `term_code` VARCHAR(64),
  `exam_date` DATE,
  `knowledge_ids` VARCHAR(255),
  `quota` INT NOT NULL DEFAULT 0,
  `avg_score` DECIMAL(10,2) NOT NULL DEFAULT 0,
  `pass_rate` DECIMAL(10,2) NOT NULL DEFAULT 0,
  `status` VARCHAR(64) NOT NULL DEFAULT 'planning',
  `report_note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='rec_exam';

CREATE TABLE IF NOT EXISTS `rec_exam_member` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `exam_id` BIGINT NOT NULL,
  `member_id` BIGINT NOT NULL,
  `score` DECIMAL(10,2) NOT NULL DEFAULT 0,
  `solved` INT NOT NULL DEFAULT 0,
  `total` INT NOT NULL DEFAULT 0,
  `pass` INT NOT NULL DEFAULT 0,
  `rank_no` INT,
  `achievement` DOUBLE NOT NULL DEFAULT 0,
  `comment` VARCHAR(255),
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='rec_exam_member';

CREATE TABLE IF NOT EXISTS `rec_item` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `batch_id` BIGINT NOT NULL,
  `member_id` BIGINT NOT NULL,
  `problem_id` BIGINT,
  `knowledge_id` BIGINT,
  `difficulty` VARCHAR(255),
  `rank_no` INT NOT NULL DEFAULT 0,
  `reason` TEXT,
  `score` DECIMAL(10,2) NOT NULL DEFAULT 0,
  `status` VARCHAR(64) NOT NULL DEFAULT 'unseen',
  `feedback` VARCHAR(255),
  `feedback_note` TEXT,
  `adopted_task_id` BIGINT,
  `done_at` DATETIME,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='rec_item';

CREATE TABLE IF NOT EXISTS `rec_path` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `code` VARCHAR(64) NOT NULL UNIQUE,
  `member_id` BIGINT NOT NULL,
  `term_code` VARCHAR(64),
  `name` VARCHAR(128) NOT NULL,
  `stage_key` VARCHAR(255) NOT NULL DEFAULT 'beginner',
  `goal` TEXT,
  `start_date` DATE,
  `end_date` DATE,
  `status` VARCHAR(64) NOT NULL DEFAULT 'draft',
  `progress` DOUBLE NOT NULL DEFAULT 0,
  `mentor` VARCHAR(255),
  `remark` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='rec_path';

CREATE TABLE IF NOT EXISTS `rec_path_stage` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `path_id` BIGINT NOT NULL,
  `seq` INT NOT NULL DEFAULT 1,
  `name` VARCHAR(128) NOT NULL,
  `goal` TEXT,
  `topics_json` VARCHAR(255) NOT NULL DEFAULT '[]',
  `target_count` INT NOT NULL DEFAULT 0,
  `done_count` INT NOT NULL DEFAULT 0,
  `milestone_date` DATE,
  `status` VARCHAR(64) NOT NULL DEFAULT 'pending',
  `achievement` DOUBLE NOT NULL DEFAULT 0,
  `remark` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='rec_path_stage';

CREATE TABLE IF NOT EXISTS `rec_profile` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT NOT NULL,
  `term_code` VARCHAR(64),
  `version_no` INT NOT NULL DEFAULT 1,
  `dims_json` VARCHAR(255) NOT NULL DEFAULT '{}',
  `scores_json` VARCHAR(255) NOT NULL DEFAULT '{}',
  `overall` DOUBLE NOT NULL DEFAULT 0,
  `rating` VARCHAR(255),
  `solved_count` INT NOT NULL DEFAULT 0,
  `weak_count` INT NOT NULL DEFAULT 0,
  `source` VARCHAR(64) NOT NULL DEFAULT 'auto',
  `period` VARCHAR(255),
  `prev_id` BIGINT,
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='rec_profile';

CREATE TABLE IF NOT EXISTS `rec_review` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT NOT NULL,
  `path_id` BIGINT,
  `period_start` VARCHAR(255),
  `period_end` VARCHAR(255),
  `done_count` INT NOT NULL DEFAULT 0,
  `correct_rate_before` DOUBLE,
  `correct_rate_after` DOUBLE,
  `weak_improved` INT NOT NULL DEFAULT 0,
  `weak_new` INT NOT NULL DEFAULT 0,
  `overall_before` DOUBLE,
  `overall_after` DOUBLE,
  `conclusion` VARCHAR(255) NOT NULL DEFAULT 'flat',
  `summary` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='rec_review';

CREATE TABLE IF NOT EXISTS `rec_rule` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `code` VARCHAR(64) NOT NULL UNIQUE,
  `name` VARCHAR(128) NOT NULL,
  `rule_type` VARCHAR(64) NOT NULL DEFAULT 'weak',
  `threshold` DOUBLE NOT NULL DEFAULT 0,
  `params_json` VARCHAR(255) NOT NULL DEFAULT '{}',
  `scope` VARCHAR(255) NOT NULL DEFAULT 'global',
  `term_code` VARCHAR(64),
  `enabled` TINYINT NOT NULL DEFAULT 1,
  `remark` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='rec_rule';

CREATE TABLE IF NOT EXISTS `rec_weak` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT NOT NULL,
  `term_code` VARCHAR(64),
  `knowledge_id` BIGINT,
  `knowledge_name` VARCHAR(128) NOT NULL,
  `weak_type` VARCHAR(64) NOT NULL DEFAULT 'unknown',
  `level` VARCHAR(64) NOT NULL DEFAULT 'watch',
  `mastery` DOUBLE NOT NULL DEFAULT 0,
  `evidence_json` VARCHAR(255) NOT NULL DEFAULT '{}',
  `rule_code` VARCHAR(64),
  `status` VARCHAR(64) NOT NULL DEFAULT 'open',
  `first_found_at` DATETIME,
  `last_hit_at` DATETIME,
  `hit_count` INT NOT NULL DEFAULT 1,
  `improve_rate` DECIMAL(10,2) NOT NULL DEFAULT 0,
  `manual` INT NOT NULL DEFAULT 0,
  `calibrator` VARCHAR(255),
  `calibrate_note` TEXT,
  `closed_at` DATETIME,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='rec_weak';

CREATE TABLE IF NOT EXISTS `rec_wrong` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT NOT NULL,
  `problem_id` BIGINT,
  `knowledge_id` BIGINT,
  `cause` VARCHAR(255) NOT NULL DEFAULT 'concept',
  `source` VARCHAR(64) NOT NULL DEFAULT 'train',
  `wrong_at` DATETIME,
  `accuracy_before` DOUBLE,
  `reviewed` INT NOT NULL DEFAULT 0,
  `review_note` TEXT,
  `item_id` BIGINT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='rec_wrong';

-- ┌────────────────────────────────────────────────────────────
-- │ 报表域（rpt_*）：报表模板 / 订阅　1 张表
-- └────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `rpt_saved` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `code` VARCHAR(64) UNIQUE,
  `name` VARCHAR(128) NOT NULL,
  `dims` VARCHAR(255),
  `sql_ref` VARCHAR(255),
  `last_run_at` DATETIME,
  `last_result` VARCHAR(64),
  `remark` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='报表域｜报表模板 / 订阅';

-- ┌────────────────────────────────────────────────────────────
-- │ 系统域（sys_*）：账号 / 角色 / 权限 / 字典 / 参数 / 附件 / 操作审计　8 张表
-- └────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `sys_attachment` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `biz_type` VARCHAR(64) NOT NULL,
  `biz_id` VARCHAR(255),
  `file_name` VARCHAR(128),
  `file_path` VARCHAR(255),
  `mime` VARCHAR(255),
  `size` INT,
  `remark` TEXT,
  `uploader` VARCHAR(255),
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='系统域｜账号 / 角色 / 权限 / 字典 / 参数 / 附件 / 操作审计';

CREATE TABLE IF NOT EXISTS `sys_audit` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id` BIGINT,
  `username` VARCHAR(255),
  `real_name` VARCHAR(128),
  `role_code` VARCHAR(64),
  `action` VARCHAR(64),
  `resource` VARCHAR(255),
  `resource_id` VARCHAR(255),
  `method` VARCHAR(255),
  `path` TEXT,
  `ip` VARCHAR(255),
  `before_data` VARCHAR(255),
  `after_data` VARCHAR(255),
  `summary` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='系统域｜账号 / 角色 / 权限 / 字典 / 参数 / 附件 / 操作审计';

CREATE TABLE IF NOT EXISTS `sys_dict` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `dict_type` VARCHAR(64) NOT NULL,
  `dict_code` VARCHAR(64) NOT NULL,
  `dict_label` VARCHAR(128) NOT NULL,
  `parent_code` VARCHAR(64),
  `ext` TEXT,
  `sort` INT DEFAULT 0,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='系统域｜账号 / 角色 / 权限 / 字典 / 参数 / 附件 / 操作审计';

CREATE TABLE IF NOT EXISTS `sys_perm` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `perm_code` VARCHAR(64) NOT NULL UNIQUE,
  `perm_name` VARCHAR(128),
  `domain` VARCHAR(255),
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='系统域｜账号 / 角色 / 权限 / 字典 / 参数 / 附件 / 操作审计';

CREATE TABLE IF NOT EXISTS `sys_remind_log` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `scene` VARCHAR(255) NOT NULL,
  `biz_id` BIGINT NOT NULL,
  `member_id` BIGINT NOT NULL,
  `node` VARCHAR(64) NOT NULL,
  `sent_at` DATETIME,
  `channel` VARCHAR(64) DEFAULT 'inner',
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='系统域｜账号 / 角色 / 权限 / 字典 / 参数 / 附件 / 操作审计';

CREATE TABLE IF NOT EXISTS `sys_role` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `role_code` VARCHAR(64) NOT NULL UNIQUE,
  `role_name` VARCHAR(128) NOT NULL,
  `scope` VARCHAR(255) DEFAULT 'org',
  `description` TEXT,
  `is_builtin` TINYINT DEFAULT 0,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='系统域｜账号 / 角色 / 权限 / 字典 / 参数 / 附件 / 操作审计';

CREATE TABLE IF NOT EXISTS `sys_role_perm` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `role_code` VARCHAR(64) NOT NULL,
  `perm_code` VARCHAR(64) NOT NULL,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='系统域｜账号 / 角色 / 权限 / 字典 / 参数 / 附件 / 操作审计';

CREATE TABLE IF NOT EXISTS `sys_user` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `username` VARCHAR(255) NOT NULL UNIQUE,
  `password_hash` VARCHAR(255) NOT NULL COMMENT '口令散列（scrypt，不落明文）',
  `real_name` VARCHAR(128),
  `member_id` BIGINT,
  `role_code` VARCHAR(64) NOT NULL DEFAULT 'member',
  `status` VARCHAR(64) NOT NULL DEFAULT 'active',
  `last_login_at` DATETIME,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='系统域｜账号 / 角色 / 权限 / 字典 / 参数 / 附件 / 操作审计';

-- ┌────────────────────────────────────────────────────────────
-- │ 组队域（team_*）：队伍 / 成员席位 / 互补推荐 / 采纳　14 张表
-- └────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `team_apply` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `code` VARCHAR(64) NOT NULL,
  `team_id` BIGINT,
  `name` VARCHAR(128),
  `team_type` VARCHAR(64) DEFAULT 'formal',
  `contest_type` VARCHAR(64),
  `camp_id` BIGINT,
  `term_code` VARCHAR(64) NOT NULL,
  `applicant_member_id` BIGINT NOT NULL,
  `captain_member_id` BIGINT,
  `invite_members` VARCHAR(255) DEFAULT '[]',
  `roles` VARCHAR(255) DEFAULT '{}',
  `goal_contest` VARCHAR(255),
  `reason` TEXT,
  `status` VARCHAR(64) DEFAULT 'pending',
  `confirm_deadline` VARCHAR(255),
  `reviewer` VARCHAR(255),
  `reviewed_at` DATETIME,
  `review_note` TEXT,
  `reject_reason` TEXT,
  `locked` INT DEFAULT 0,
  `locked_at` DATETIME,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='组队域｜队伍 / 成员席位 / 互补推荐 / 采纳';

CREATE TABLE IF NOT EXISTS `team_apply_confirm` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `apply_id` BIGINT NOT NULL,
  `member_id` BIGINT NOT NULL,
  `seat` INT,
  `role` VARCHAR(64),
  `status` VARCHAR(64) DEFAULT 'pending',
  `confirmed_at` DATETIME,
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='组队域｜队伍 / 成员席位 / 互补推荐 / 采纳';

CREATE TABLE IF NOT EXISTS `team_archive` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `team_id` BIGINT NOT NULL,
  `term_code` VARCHAR(64) NOT NULL,
  `version_no` INT DEFAULT 1,
  `snapshot_date` DATE,
  `members` VARCHAR(255) DEFAULT '[]',
  `train` VARCHAR(255) DEFAULT '{}',
  `contest` VARCHAR(255) DEFAULT '{}',
  `rank` VARCHAR(255) DEFAULT '{}',
  `goal_contest` VARCHAR(255),
  `target_rank` VARCHAR(255),
  `status` VARCHAR(64) DEFAULT 'draft',
  `owner_member_id` BIGINT,
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='组队域｜队伍 / 成员席位 / 互补推荐 / 采纳';

CREATE TABLE IF NOT EXISTS `team_change` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `change_no` VARCHAR(255) NOT NULL,
  `team_id` BIGINT NOT NULL,
  `type` VARCHAR(64) NOT NULL DEFAULT 'swap',
  `from_members` VARCHAR(255) DEFAULT '[]',
  `to_members` VARCHAR(255) DEFAULT '[]',
  `applicant_member_id` BIGINT,
  `reason` TEXT NOT NULL,
  `status` VARCHAR(64) DEFAULT 'pending',
  `captain_by` VARCHAR(255),
  `captain_at` DATETIME,
  `captain_note` TEXT,
  `admin_by` VARCHAR(255),
  `admin_at` DATETIME,
  `admin_note` TEXT,
  `executed_at` DATETIME,
  `exec_result` VARCHAR(64),
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='组队域｜队伍 / 成员席位 / 互补推荐 / 采纳';

CREATE TABLE IF NOT EXISTS `team_eval` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT NOT NULL,
  `term_code` VARCHAR(64) NOT NULL,
  `version_no` INT NOT NULL,
  `model_id` BIGINT,
  `dims` VARCHAR(255) DEFAULT '{}',
  `radar` VARCHAR(255) DEFAULT '{}',
  `tags` VARCHAR(255) DEFAULT '[]',
  `auto_score` DECIMAL(10,2),
  `manual_score` DECIMAL(10,2),
  `final_score` DECIMAL(10,2),
  `rating` VARCHAR(255),
  `solved_count` INT DEFAULT 0,
  `accuracy` DOUBLE,
  `weak_points` VARCHAR(255) DEFAULT '[]',
  `strong_points` VARCHAR(255) DEFAULT '[]',
  `data_from` VARCHAR(255) DEFAULT '{}',
  `source` VARCHAR(64) DEFAULT 'auto',
  `status` VARCHAR(64) DEFAULT 'draft',
  `reviewer` VARCHAR(255),
  `reviewed_at` DATETIME,
  `review_note` TEXT,
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='组队域｜队伍 / 成员席位 / 互补推荐 / 采纳';

CREATE TABLE IF NOT EXISTS `team_eval_model` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(128) NOT NULL,
  `term_code` VARCHAR(64),
  `dims` VARCHAR(255) NOT NULL DEFAULT '[]',
  `note` TEXT,
  `enabled` TINYINT DEFAULT 1,
  `builtin` INT DEFAULT 0,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='组队域｜队伍 / 成员席位 / 互补推荐 / 采纳';

CREATE TABLE IF NOT EXISTS `team_member` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `team_id` BIGINT NOT NULL,
  `member_id` BIGINT NOT NULL,
  `seat` INT,
  `role` VARCHAR(64) DEFAULT 'member',
  `joined_at` DATETIME,
  `left_at` DATETIME,
  `status` VARCHAR(64) DEFAULT 'active',
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  `source` VARCHAR(64) DEFAULT 'direct',
  `apply_id` BIGINT,
  `skill_tags` VARCHAR(255) DEFAULT '[]',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='组队域｜队伍 / 成员席位 / 互补推荐 / 采纳';

CREATE TABLE IF NOT EXISTS `team_profile` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT NOT NULL,
  `term_code` VARCHAR(64) NOT NULL,
  `grade` VARCHAR(64),
  `major` VARCHAR(255),
  `intent_role` VARCHAR(64),
  `time_slots` VARCHAR(255) DEFAULT '[]',
  `strengths` VARCHAR(255),
  `weaknesses` VARCHAR(255),
  `goal` TEXT,
  `mobile` VARCHAR(255),
  `privacy` VARCHAR(255) DEFAULT 'team',
  `filled_at` DATETIME,
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='组队域｜队伍 / 成员席位 / 互补推荐 / 采纳';

CREATE TABLE IF NOT EXISTS `team_qual` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `target_type` VARCHAR(64) NOT NULL DEFAULT 'ct_contest',
  `target_id` BIGINT,
  `target_name` VARCHAR(128),
  `term_code` VARCHAR(64) NOT NULL,
  `rank_batch_id` BIGINT,
  `cutoff_count` INT DEFAULT 3,
  `mode` VARCHAR(255) DEFAULT 'auto',
  `status` VARCHAR(64) DEFAULT 'draft',
  `published_by` VARCHAR(255),
  `published_at` DATETIME,
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='组队域｜队伍 / 成员席位 / 互补推荐 / 采纳';

CREATE TABLE IF NOT EXISTS `team_qual_item` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `qual_id` BIGINT NOT NULL,
  `team_id` BIGINT NOT NULL,
  `rank_no` INT,
  `auto_result` VARCHAR(64),
  `final_result` VARCHAR(64),
  `adjust_reason` TEXT,
  `operator` VARCHAR(255),
  `operated_at` DATETIME,
  `confirmed_at` DATETIME,
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='组队域｜队伍 / 成员席位 / 互补推荐 / 采纳';

CREATE TABLE IF NOT EXISTS `team_rank` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `batch_id` BIGINT NOT NULL,
  `team_id` BIGINT NOT NULL,
  `rank_no` INT,
  `prev_rank_no` INT,
  `delta` INT,
  `score_total` DECIMAL(10,2),
  `parts` VARCHAR(255) DEFAULT '{}',
  `solved` INT DEFAULT 0,
  `accuracy` DOUBLE,
  `contest_score` DECIMAL(10,2),
  `stability` DOUBLE,
  `attendance` DOUBLE,
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='组队域｜队伍 / 成员席位 / 互补推荐 / 采纳';

CREATE TABLE IF NOT EXISTS `team_rank_batch` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `term_code` VARCHAR(64) NOT NULL,
  `batch_no` INT NOT NULL,
  `computed_at` DATETIME,
  `computed_by` VARCHAR(255),
  `weights` VARCHAR(255) DEFAULT '{}',
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='组队域｜队伍 / 成员席位 / 互补推荐 / 采纳';

CREATE TABLE IF NOT EXISTS `team_recommend` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `team_id` BIGINT,
  `captain_member_id` BIGINT,
  `candidate_member_id` BIGINT NOT NULL,
  `score` DECIMAL(10,2),
  `reasons` TEXT,
  `adopted` TINYINT DEFAULT 0,
  `operator` VARCHAR(255),
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  `plan_no` VARCHAR(255),
  `coverage` DOUBLE,
  `blind_gap` VARCHAR(255) DEFAULT '[]',
  `dim_scores` VARCHAR(255) DEFAULT '{}',
  `manual_adjusted` INT DEFAULT 0,
  `adjust_reason` TEXT,
  `status` VARCHAR(64) DEFAULT 'pending',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='组队域｜队伍 / 成员席位 / 互补推荐 / 采纳';

CREATE TABLE IF NOT EXISTS `team_team` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `code` VARCHAR(64) UNIQUE,
  `name` VARCHAR(128) NOT NULL,
  `team_type` VARCHAR(64) DEFAULT 'formal',
  `contest_type` VARCHAR(64),
  `captain_member_id` BIGINT,
  `term_code` VARCHAR(64),
  `status` VARCHAR(64) DEFAULT 'forming',
  `match_score` DECIMAL(10,2),
  `remark` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  `camp_id` BIGINT,
  `rule_from` INT,
  `apply_id` BIGINT,
  `goal_contest` VARCHAR(255),
  `target_rank` VARCHAR(255),
  `locked` INT DEFAULT 0,
  `locked_at` DATETIME,
  `stability` DOUBLE,
  `captain_mode` VARCHAR(255),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='组队域｜队伍 / 成员席位 / 互补推荐 / 采纳';

-- ┌────────────────────────────────────────────────────────────
-- │ 训练域（trn_*）：训练计划 / 任务 / 题单 / 下发 / 打卡 / 成绩　15 张表
-- └────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `trn_alert` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `rule_id` BIGINT,
  `member_id` BIGINT NOT NULL,
  `task_id` BIGINT,
  `stage_id` BIGINT,
  `alert_type` VARCHAR(64) NOT NULL,
  `level` VARCHAR(64) DEFAULT 'warn',
  `content` TEXT,
  `snapshot` TEXT,
  `status` VARCHAR(64) DEFAULT 'open',
  `handled_by` VARCHAR(255),
  `handled_at` DATETIME,
  `handle_note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='训练域｜训练计划 / 任务 / 题单 / 下发 / 打卡 / 成绩';

CREATE TABLE IF NOT EXISTS `trn_alert_rule` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(128) NOT NULL,
  `rule_type` VARCHAR(64) NOT NULL,
  `threshold` INT DEFAULT 2,
  `dept_id` BIGINT,
  `tier` VARCHAR(255),
  `member_ids` VARCHAR(255),
  `to_member` INT DEFAULT 1,
  `to_coach` INT DEFAULT 1,
  `enabled` TINYINT DEFAULT 1,
  `last_run_at` DATETIME,
  `remark` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='训练域｜训练计划 / 任务 / 题单 / 下发 / 打卡 / 成绩';

CREATE TABLE IF NOT EXISTS `trn_assignment` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `task_id` BIGINT NOT NULL,
  `member_id` BIGINT NOT NULL,
  `status` VARCHAR(64) DEFAULT 'pending',
  `done_at` DATETIME,
  `submit_count` INT DEFAULT 0,
  `accepted_count` INT DEFAULT 0,
  `score` DECIMAL(10,2),
  `remark` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='训练域｜训练计划 / 任务 / 题单 / 下发 / 打卡 / 成绩';

CREATE TABLE IF NOT EXISTS `trn_checkin` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `plan_id` BIGINT,
  `task_id` BIGINT,
  `member_id` BIGINT NOT NULL,
  `member_name` VARCHAR(128),
  `checkin_date` DATE,
  `checkin_type` VARCHAR(64) DEFAULT 'train',
  `status` VARCHAR(64) DEFAULT 'present',
  `remark` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  `apply_status` VARCHAR(64) DEFAULT 'none',
  `apply_reason` TEXT,
  `apply_at` DATETIME,
  `approver` VARCHAR(255),
  `approve_at` DATETIME,
  `approve_note` TEXT,
  `want_status` VARCHAR(64),
  `duration_min` INT DEFAULT 0,
  `solved_count` INT,
  `problem_note` TEXT,
  `camp_id` BIGINT,
  `slot` VARCHAR(255),
  `checkin_code` VARCHAR(64),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='训练域｜训练计划 / 任务 / 题单 / 下发 / 打卡 / 成绩';

CREATE TABLE IF NOT EXISTS `trn_personal_plan` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT NOT NULL,
  `week_start` VARCHAR(255) NOT NULL,
  `target_count` INT DEFAULT 0,
  `hour_count` INT DEFAULT 0,
  `knowledge_ids` VARCHAR(255),
  `goal` TEXT,
  `note` TEXT,
  `status` VARCHAR(64) DEFAULT 'draft',
  `coach_note` TEXT,
  `coach_member_id` BIGINT,
  `reviewed_at` DATETIME,
  `revision` INT DEFAULT 1,
  `prev_snapshot` VARCHAR(255),
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='训练域｜训练计划 / 任务 / 题单 / 下发 / 打卡 / 成绩';

CREATE TABLE IF NOT EXISTS `trn_plan` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `code` VARCHAR(64) UNIQUE,
  `name` VARCHAR(128) NOT NULL,
  `plan_type` VARCHAR(64) DEFAULT 'term',
  `term_code` VARCHAR(64),
  `owner_member_id` BIGINT,
  `start_date` DATE,
  `end_date` DATE,
  `goal` TEXT,
  `target_count` INT DEFAULT 0,
  `status` VARCHAR(64) DEFAULT 'draft',
  `remark` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  `source` VARCHAR(64) DEFAULT 'manual',
  `basis_json` TEXT,
  `reviewed_by` INT,
  `reviewed_at` DATETIME,
  `review_note` TEXT,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='训练域｜训练计划 / 任务 / 题单 / 下发 / 打卡 / 成绩';

CREATE TABLE IF NOT EXISTS `trn_point` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT NOT NULL,
  `period` VARCHAR(255) NOT NULL,
  `rule_id` BIGINT,
  `attend_point` DOUBLE DEFAULT 0,
  `task_point` DOUBLE DEFAULT 0,
  `contest_point` DOUBLE DEFAULT 0,
  `test_point` DOUBLE DEFAULT 0,
  `total` DOUBLE DEFAULT 0,
  `detail` TEXT,
  `calc_at` DATETIME,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  `camp_id` BIGINT,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='训练域｜训练计划 / 任务 / 题单 / 下发 / 打卡 / 成绩';

CREATE TABLE IF NOT EXISTS `trn_point_rule` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(128) NOT NULL,
  `period` VARCHAR(255),
  `w_attend` INT DEFAULT 20,
  `w_task` INT DEFAULT 30,
  `w_contest` INT DEFAULT 30,
  `w_test` INT DEFAULT 20,
  `enabled` TINYINT DEFAULT 1,
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='训练域｜训练计划 / 任务 / 题单 / 下发 / 打卡 / 成绩';

CREATE TABLE IF NOT EXISTS `trn_resource` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(128) NOT NULL,
  `code` VARCHAR(64),
  `res_type` VARCHAR(64) DEFAULT 'doc',
  `url` VARCHAR(255),
  `attach_id` BIGINT,
  `description` TEXT,
  `knowledge_id` BIGINT,
  `stage_id` BIGINT,
  `task_id` BIGINT,
  `visibility` VARCHAR(255) DEFAULT 'all',
  `download_count` INT DEFAULT 0,
  `recommended_for` VARCHAR(255),
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  `camp_id` BIGINT,
  `schedule_id` BIGINT,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='训练域｜训练计划 / 任务 / 题单 / 下发 / 打卡 / 成绩';

CREATE TABLE IF NOT EXISTS `trn_review` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT NOT NULL,
  `kind` VARCHAR(64) DEFAULT 'task',
  `task_id` BIGINT,
  `stage_id` BIGINT,
  `mock_paper_id` BIGINT,
  `contest_id` BIGINT,
  `title` VARCHAR(255) NOT NULL,
  `content` TEXT,
  `mistakes` TEXT,
  `improvements` VARCHAR(255),
  `knowledge_ids` VARCHAR(255),
  `problem_ids` VARCHAR(255),
  `hours` DOUBLE DEFAULT 0,
  `status` VARCHAR(64) DEFAULT 'submitted',
  `coach_note` TEXT,
  `coach_member_id` BIGINT,
  `reviewed_at` DATETIME,
  `like_count` INT DEFAULT 0,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  `camp_id` BIGINT,
  `day_no` INT,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='训练域｜训练计划 / 任务 / 题单 / 下发 / 打卡 / 成绩';

CREATE TABLE IF NOT EXISTS `trn_score` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT NOT NULL,
  `platform` VARCHAR(255),
  `handle` VARCHAR(255),
  `knowledge_id` BIGINT,
  `solved_count` INT DEFAULT 0,
  `submit_count` INT DEFAULT 0,
  `rating` VARCHAR(255),
  `source` VARCHAR(64) DEFAULT 'csv',
  `period` VARCHAR(255),
  `imported_at` DATETIME,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='训练域｜训练计划 / 任务 / 题单 / 下发 / 打卡 / 成绩';

CREATE TABLE IF NOT EXISTS `trn_stage` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `plan_id` BIGINT NOT NULL,
  `name` VARCHAR(128) NOT NULL,
  `code` VARCHAR(64),
  `stage_type` VARCHAR(64) DEFAULT 'basic',
  `start_date` DATE,
  `end_date` DATE,
  `goal` TEXT,
  `require_note` TEXT,
  `target_count` INT DEFAULT 0,
  `prev_stage_id` BIGINT,
  `status` VARCHAR(64) DEFAULT 'active',
  `sort` INT DEFAULT 0,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='训练域｜训练计划 / 任务 / 题单 / 下发 / 打卡 / 成绩';

CREATE TABLE IF NOT EXISTS `trn_task` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `code` VARCHAR(64) UNIQUE,
  `plan_id` BIGINT,
  `camp_id` BIGINT,
  `title` VARCHAR(255) NOT NULL,
  `task_type` VARCHAR(64) DEFAULT 'daily',
  `start_at` DATETIME,
  `deadline` DATETIME,
  `required` TINYINT DEFAULT 1,
  `status` VARCHAR(64) DEFAULT 'draft',
  `scope_dept_id` BIGINT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  `stage_id` BIGINT,
  `tier` VARCHAR(255),
  `team_id` BIGINT,
  `template_id` BIGINT,
  `publish_at` DATETIME,
  `weight` INT DEFAULT 1,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='训练域｜训练计划 / 任务 / 题单 / 下发 / 打卡 / 成绩';

CREATE TABLE IF NOT EXISTS `trn_task_item` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `task_id` BIGINT NOT NULL,
  `problem_id` BIGINT,
  `knowledge_id` BIGINT,
  `required` TINYINT DEFAULT 1,
  `sort` INT DEFAULT 0,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='训练域｜训练计划 / 任务 / 题单 / 下发 / 打卡 / 成绩';

CREATE TABLE IF NOT EXISTS `trn_task_template` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(128) NOT NULL,
  `code` VARCHAR(64),
  `task_type` VARCHAR(64) DEFAULT 'daily',
  `duration_days` INT DEFAULT 7,
  `description` TEXT,
  `items` TEXT,
  `scope_dept_id` BIGINT,
  `tier` VARCHAR(255),
  `use_count` INT DEFAULT 0,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='训练域｜训练计划 / 任务 / 题单 / 下发 / 打卡 / 成绩';

-- ┌────────────────────────────────────────────────────────────
-- │ 其他　37 张表
-- └────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `xc_archive` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `season_id` BIGINT NOT NULL,
  `team_id` BIGINT,
  `team_name` VARCHAR(128) NOT NULL,
  `member_names` VARCHAR(255),
  `site_id` BIGINT,
  `award_level` VARCHAR(64),
  `award_name` VARCHAR(128),
  `cert_no` VARCHAR(255),
  `cert_url` VARCHAR(255),
  `cert_verified` INT NOT NULL DEFAULT 0,
  `archive_year` INT,
  `tags` VARCHAR(255),
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='xc_archive';

CREATE TABLE IF NOT EXISTS `xc_info` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `season_id` BIGINT,
  `info_type` VARCHAR(64) NOT NULL DEFAULT 'notice',
  `title` VARCHAR(255) NOT NULL,
  `content` TEXT,
  `site_id` BIGINT,
  `publish_at` DATETIME,
  `expire_at` DATETIME,
  `pinned` INT NOT NULL DEFAULT 0,
  `status` VARCHAR(64) NOT NULL DEFAULT 'published',
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='xc_info';

CREATE TABLE IF NOT EXISTS `xc_member_log` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `net_team_id` BIGINT NOT NULL,
  `change_type` VARCHAR(64) NOT NULL DEFAULT 'swap',
  `old_member` VARCHAR(255),
  `new_member` VARCHAR(255),
  `reason` TEXT,
  `status` VARCHAR(64) NOT NULL DEFAULT 'pending',
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='xc_member_log';

CREATE TABLE IF NOT EXISTS `xc_net` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `season_id` BIGINT NOT NULL,
  `code` VARCHAR(64) NOT NULL UNIQUE,
  `name` VARCHAR(128) NOT NULL,
  `platform` VARCHAR(255),
  `contest_date` DATE,
  `signup_start` VARCHAR(255),
  `signup_end` VARCHAR(255),
  `quota_per_school` INT NOT NULL DEFAULT 0,
  `rule_note` TEXT,
  `status` VARCHAR(64) NOT NULL DEFAULT 'draft',
  `leaderboard_at` DATETIME,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='xc_net';

CREATE TABLE IF NOT EXISTS `xc_net_score` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `net_id` BIGINT NOT NULL,
  `net_team_id` BIGINT NOT NULL,
  `solved` INT NOT NULL DEFAULT 0,
  `penalty` INT NOT NULL DEFAULT 0,
  `score` DECIMAL(10,2) NOT NULL DEFAULT 0,
  `rank_no` INT,
  `source` VARCHAR(64) NOT NULL DEFAULT 'manual',
  `import_batch` VARCHAR(255),
  `review_status` VARCHAR(64) NOT NULL DEFAULT 'none',
  `appeal_note` TEXT,
  `published` INT NOT NULL DEFAULT 0,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='xc_net_score';

CREATE TABLE IF NOT EXISTS `xc_net_team` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `net_id` BIGINT NOT NULL,
  `team_id` BIGINT,
  `team_name` VARCHAR(128) NOT NULL,
  `school` VARCHAR(255),
  `captain_name` VARCHAR(128),
  `member_count` INT NOT NULL DEFAULT 0,
  `account` VARCHAR(255),
  `signup_at` DATETIME,
  `review_status` VARCHAR(64) NOT NULL DEFAULT 'pending',
  `review_note` TEXT,
  `quota_slot` INT NOT NULL DEFAULT 0,
  `checked_in` INT NOT NULL DEFAULT 0,
  `checkin_at` DATETIME,
  `violation_type` VARCHAR(64),
  `violation_note` TEXT,
  `rank_no` INT,
  `seed_no` INT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='xc_net_team';

CREATE TABLE IF NOT EXISTS `xc_prep` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `season_id` BIGINT NOT NULL,
  `team_id` BIGINT,
  `team_name` VARCHAR(128) NOT NULL,
  `site_id` BIGINT,
  `receipt_status` VARCHAR(64) NOT NULL DEFAULT 'none',
  `material_json` TEXT,
  `trip_json` TEXT,
  `hotel_json` TEXT,
  `visa_status` VARCHAR(64) NOT NULL DEFAULT 'na',
  `fee_amount` DECIMAL(10,2) NOT NULL DEFAULT 0,
  `fee_note` TEXT,
  `mobilize_at` DATETIME,
  `risk_level` VARCHAR(64) NOT NULL DEFAULT 'low',
  `risk_note` TEXT,
  `status` VARCHAR(64) NOT NULL DEFAULT 'preparing',
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='xc_prep';

CREATE TABLE IF NOT EXISTS `xc_qualify` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `season_id` BIGINT NOT NULL,
  `team_id` BIGINT,
  `team_name` VARCHAR(128) NOT NULL,
  `net_score` DECIMAL(10,2) NOT NULL DEFAULT 0,
  `camp_score` DECIMAL(10,2) NOT NULL DEFAULT 0,
  `daily_score` DECIMAL(10,2) NOT NULL DEFAULT 0,
  `weight_json` TEXT,
  `total_score` DECIMAL(10,2) NOT NULL DEFAULT 0,
  `rank_no` INT,
  `status` VARCHAR(64) NOT NULL DEFAULT 'candidate',
  `publicity_start` VARCHAR(255),
  `publicity_end` VARCHAR(255),
  `objection_note` TEXT,
  `notify_at` DATETIME,
  `remark` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='xc_qualify';

CREATE TABLE IF NOT EXISTS `xc_review` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `season_id` BIGINT NOT NULL,
  `team_id` BIGINT,
  `team_name` VARCHAR(128) NOT NULL,
  `site_id` BIGINT,
  `summary` TEXT,
  `problems` VARCHAR(255),
  `lessons` VARCHAR(255),
  `next_plan` VARCHAR(255),
  `report_url` VARCHAR(255),
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='xc_review';

CREATE TABLE IF NOT EXISTS `xc_season` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `code` VARCHAR(64) NOT NULL UNIQUE,
  `name` VARCHAR(128) NOT NULL,
  `term_code` VARCHAR(64) NOT NULL,
  `year` INT NOT NULL,
  `level` VARCHAR(64) NOT NULL DEFAULT 'regional',
  `start_date` DATE,
  `end_date` DATE,
  `quota_total` INT NOT NULL DEFAULT 0,
  `status` VARCHAR(64) NOT NULL DEFAULT 'draft',
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='xc_season';

CREATE TABLE IF NOT EXISTS `xc_site` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `season_id` BIGINT NOT NULL,
  `code` VARCHAR(64) NOT NULL UNIQUE,
  `name` VARCHAR(128) NOT NULL,
  `city` VARCHAR(255),
  `host` VARCHAR(255),
  `quota` INT NOT NULL DEFAULT 0,
  `difficulty` INT NOT NULL DEFAULT 3,
  `cutline` INT,
  `contest_date` DATE,
  `fee` DOUBLE NOT NULL DEFAULT 0,
  `status` VARCHAR(64) NOT NULL DEFAULT 'open',
  `note` TEXT,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='xc_site';

CREATE TABLE IF NOT EXISTS `xc_site_alloc` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `site_id` BIGINT NOT NULL,
  `qualify_id` BIGINT NOT NULL,
  `team_id` BIGINT,
  `team_name` VARCHAR(128) NOT NULL,
  `pref_no` INT NOT NULL DEFAULT 1,
  `mode` VARCHAR(255) NOT NULL DEFAULT 'manual',
  `status` VARCHAR(64) NOT NULL DEFAULT 'pref',
  `alloc_note` TEXT,
  `change_reason` TEXT,
  `confirmed_at` DATETIME,
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='xc_site_alloc';

CREATE TABLE IF NOT EXISTS `xc_track` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `season_id` BIGINT NOT NULL,
  `team_id` BIGINT,
  `team_name` VARCHAR(128) NOT NULL,
  `site_id` BIGINT,
  `stage` VARCHAR(255) NOT NULL DEFAULT 'official',
  `snapshot_at` DATETIME,
  `solved` INT NOT NULL DEFAULT 0,
  `penalty` INT NOT NULL DEFAULT 0,
  `rank_no` INT,
  `abnormal_type` VARCHAR(64),
  `abnormal_note` TEXT,
  `warn_level` VARCHAR(64) NOT NULL DEFAULT 'none',
  `created_by` VARCHAR(255) COMMENT '创建人（用户名）',
  `created_at` DATETIME COMMENT '创建时间',
  `updated_by` VARCHAR(255) COMMENT '更新人（用户名）',
  `updated_at` DATETIME COMMENT '更新时间',
  `is_deleted` TINYINT NOT NULL DEFAULT 0 COMMENT '逻辑删除位：0 正常 / 1 已删除',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='xc_track';

-- ── 索引（166 条，与 SQLite 同名同列）──
-- 表达式索引按 MySQL 8.0.13+ 函数键写法输出（表达式外层加括号）
--
CREATE INDEX `idx_alert_member` ON `trn_alert` (`member_id`, `status`);
CREATE INDEX `idx_apply_stage` ON `mem_apply` (`stage`);
CREATE INDEX `idx_assignment_member` ON `trn_assignment` (`member_id`, `task_id`);
CREATE INDEX `idx_audit_resource` ON `sys_audit` (`resource`, `resource_id`);
CREATE INDEX `idx_campbl` ON `camp_blacklist` (`member_id`, `status`, `level`);
CREATE INDEX `idx_campelim` ON `camp_elimination` (`camp_id`, `action`, `status`);
CREATE INDEX `idx_campfeepay` ON `camp_fee_payment` (`camp_id`, `status`);
CREATE INDEX `idx_campouting` ON `camp_outing` (`camp_id`, `status`, `expect_back_at`);
CREATE INDEX `idx_campstay` ON `camp_stay_apply` (`camp_id`, `status`);
CREATE INDEX `idx_cfb_camp` ON `camp_course_feedback` (`camp_id`, `schedule_id`);
CREATE INDEX `idx_checkin_member` ON `trn_checkin` (`member_id`, `checkin_date`);
CREATE INDEX `idx_cleave_camp` ON `camp_leave` (`camp_id`, `status`, `start_date`);
CREATE INDEX `idx_cleave_member` ON `camp_leave` (`member_id`, `start_date`);
CREATE INDEX `idx_cmat_camp` ON `camp_material` (`camp_id`, `mat_type`);
CREATE INDEX `idx_cmrec_camp` ON `camp_material_record` (`camp_id`, `member_id`, `action`);
CREATE INDEX `idx_cnotice_camp` ON `camp_notice` (`camp_id`, `published_at`);
CREATE INDEX `idx_csafe_camp` ON `camp_safety_report` (`camp_id`, `report_type`, `status`);
CREATE INDEX `idx_ctcc` ON `ct_checkin_code` (`contest_id`, `status`);
CREATE INDEX `idx_ctcert_c` ON `ct_cert` (`contest_id`, `member_id`);
CREATE INDEX `idx_ctdoc` ON `ct_doc` (`contest_id`, `doc_type`);
CREATE INDEX `idx_ctfield` ON `ct_form_field` (`contest_id`, `sort`);
CREATE INDEX `idx_ctissue` ON `ct_issue` (`contest_id`, `status`);
CREATE INDEX `idx_ctnotice` ON `ct_notice` (`contest_id`, `published_at`);
CREATE INDEX `idx_ctobj` ON `ct_objection` (`contest_id`, `status`);
CREATE INDEX `idx_ctprev` ON `ct_problem_review` (`problem_id`, `round_no`);
CREATE INDEX `idx_ctprob` ON `ct_problem` (`contest_id`, `status`);
CREATE INDEX `idx_ctpub` ON `ct_publicity` (`contest_id`, `status`);
CREATE INDEX `idx_ctreghis` ON `ct_reg_history` (`registration_id`, `id`);
CREATE INDEX `idx_ctrole_c` ON `ct_role` (`contest_id`, `role`);
CREATE INDEX `idx_ctsim` ON `ct_similarity` (`contest_id`, `verdict`);
CREATE INDEX `idx_cttpl` ON `ct_template` (`contest_type`, `is_public`);
CREATE INDEX `idx_cttrip` ON `ct_trip` (`contest_id`, `depart_date`);
CREATE INDEX `idx_cttscore` ON `ct_team_score` (`contest_id`, `division`);
CREATE INDEX `idx_cver_tpl` ON `camp_plan_version` (`is_template`, `camp_id`);
CREATE INDEX `idx_dailyreport` ON `camp_daily_report` (`report_date`, `status`);
CREATE INDEX `idx_entrytest` ON `camp_entry_test` (`camp_id`, `score`);
CREATE INDEX `idx_favorite_member` ON `qb_favorite` (`member_id`, `group_name`);
CREATE INDEX `idx_member_status` ON `mem_member` (`member_status`, `dept_id`);
CREATE INDEX `idx_mentorlog` ON `camp_mentor_log` (`camp_id`, `log_date`);
CREATE INDEX `idx_mentorlog_m` ON `camp_mentor_log` (`member_id`, `log_date`);
CREATE INDEX `idx_mentorslot` ON `camp_mentor_slot` (`slot_date`, `status`);
CREATE INDEX `idx_msacct_handle` ON `ms_account` (`platform`, `handle`);
CREATE INDEX `idx_msbatch` ON `ms_import_batch` (`round_id`, `id`);
CREATE INDEX `idx_msmakeup` ON `ms_makeup` (`member_id`, `status`);
CREATE INDEX `idx_msmakeup_r` ON `ms_makeup` (`round_id`, `status`);
CREATE INDEX `idx_msreg` ON `ms_registration` (`round_id`, `status`);
CREATE INDEX `idx_msres` ON `ms_result` (`round_id`, `rank_camp`);
CREATE INDEX `idx_msreview` ON `ms_review` (`camp_id`, `review_date`);
CREATE INDEX `idx_msround` ON `ms_round` (`contest_date`, `status`);
CREATE INDEX `idx_msseries` ON `ms_series` (`camp_id`, `status`);
CREATE INDEX `idx_mssolve` ON `ms_solve` (`round_id`, `is_solved`);
CREATE INDEX `idx_ntf_user` ON `ntf_message` (`user_id`, `is_read`);
CREATE INDEX `idx_plan_source` ON `trn_plan` (`source`, `status`);
CREATE INDEX `idx_prereq_knowledge` ON `qb_knowledge_prereq` (`knowledge_id`, `prereq_id`);
CREATE INDEX `idx_problem_status` ON `qb_problem` (`status`, `difficulty`);
CREATE INDEX `idx_problemver_problem` ON `qb_problem_version` (`problem_id`, `version_no`);
CREATE INDEX `idx_rec_batch_code` ON `rec_batch` (`code`);
CREATE INDEX `idx_rec_batch_member` ON `rec_batch` (`member_id`, `status`);
CREATE INDEX `idx_rec_exam_member` ON `rec_exam_member` (`exam_id`, `member_id`);
CREATE INDEX `idx_rec_exam_status` ON `rec_exam` (`status`, `exam_date`);
CREATE INDEX `idx_rec_item_batch` ON `rec_item` (`batch_id`, `rank_no`);
CREATE INDEX `idx_rec_item_member` ON `rec_item` (`member_id`, `status`);
CREATE INDEX `idx_rec_item_problem` ON `rec_item` (`problem_id`);
CREATE INDEX `idx_rec_path_member` ON `rec_path` (`member_id`, `status`);
CREATE INDEX `idx_rec_profile_member` ON `rec_profile` (`member_id`, `term_code`, `version_no`);
CREATE INDEX `idx_rec_review_member` ON `rec_review` (`member_id`, `period_end`);
CREATE INDEX `idx_rec_rule_type` ON `rec_rule` (`rule_type`, `enabled`);
CREATE INDEX `idx_rec_stage_path` ON `rec_path_stage` (`path_id`, `seq`);
CREATE INDEX `idx_rec_weak_knowledge` ON `rec_weak` (`knowledge_id`);
CREATE INDEX `idx_rec_weak_member` ON `rec_weak` (`member_id`, `status`, `level`);
CREATE INDEX `idx_rec_wrong_member` ON `rec_wrong` (`member_id`, `cause`);
CREATE INDEX `idx_rec_wrong_problem` ON `rec_wrong` (`problem_id`);
CREATE INDEX `idx_resource_knowledge` ON `trn_resource` (`knowledge_id`, `res_type`);
CREATE INDEX `idx_review_member` ON `trn_review` (`member_id`, `kind`);
CREATE INDEX `idx_rosterchg` ON `camp_roster_change` (`camp_id`, `approve_status`);
CREATE INDEX `idx_rosterlock` ON `camp_roster_lock` (`camp_id`, `stage`);
CREATE INDEX `idx_stage_plan` ON `trn_stage` (`plan_id`, `status`);
CREATE INDEX `idx_team_camp` ON `team_team` (`camp_id`, `team_type`);
CREATE INDEX `idx_teamapply` ON `team_apply` (`term_code`, `status`);
CREATE INDEX `idx_teamapply_mem` ON `team_apply` (`applicant_member_id`);
CREATE INDEX `idx_teamarchive_st` ON `team_archive` (`status`);
CREATE INDEX `idx_teamchange` ON `team_change` (`team_id`, `status`);
CREATE INDEX `idx_teameval` ON `team_eval` (`term_code`, `status`);
CREATE INDEX `idx_teamprofile_role` ON `team_profile` (`intent_role`);
CREATE INDEX `idx_teamrank` ON `team_rank` (`team_id`);
CREATE INDEX `idx_testcase_problem` ON `qb_testcase` (`problem_id`);
CREATE INDEX `idx_wrongbook_member` ON `qb_wrong_book` (`member_id`, `is_mastered`);
CREATE INDEX `ix_mb_answer_test` ON `mb_answer` (`test_id`);
CREATE INDEX `ix_mb_consent_member` ON `mb_consent` (`member_id`, `model_id`);
CREATE INDEX `ix_mb_feedback_team` ON `mb_feedback` (`team_id`, `from_member`);
CREATE INDEX `ix_mb_feedback_to` ON `mb_feedback` (`to_member`, `status`);
CREATE INDEX `ix_mb_notice_scope` ON `mb_notice` (`scope`, `team_id`, `status`);
CREATE INDEX `ix_mb_pair_team` ON `mb_pair` (`team_id`, `term_code`);
CREATE INDEX `ix_mb_profile_log_profile` ON `mb_profile_log` (`profile_id`, `version`);
CREATE INDEX `ix_mb_profile_member` ON `mb_profile` (`member_id`);
CREATE INDEX `ix_mb_profile_type` ON `mb_profile` (`type_code`);
CREATE INDEX `ix_mb_question_model` ON `mb_question` (`model_id`, `seq`);
CREATE INDEX `ix_mb_result_member` ON `mb_result` (`member_id`, `is_current`);
CREATE INDEX `ix_mb_result_type` ON `mb_result` (`type_code`);
CREATE INDEX `ix_mb_teamp_team` ON `mb_teamp` (`team_id`, `term_code`);
CREATE INDEX `ix_mb_test_member` ON `mb_test` (`member_id`, `model_id`, `status`);
CREATE INDEX `ix_mb_test_term` ON `mb_test` (`term_code`, `status`);
CREATE INDEX `ix_xc_alloc_qual` ON `xc_site_alloc` (`qualify_id`);
CREATE INDEX `ix_xc_alloc_site` ON `xc_site_alloc` (`site_id`, `status`);
CREATE INDEX `ix_xc_archive_season` ON `xc_archive` (`season_id`, `award_level`);
CREATE INDEX `ix_xc_archive_team` ON `xc_archive` (`team_id`);
CREATE INDEX `ix_xc_info_season` ON `xc_info` (`season_id`, `info_type`, `status`);
CREATE INDEX `ix_xc_member_log_team` ON `xc_member_log` (`net_team_id`, `status`);
CREATE INDEX `ix_xc_net_season` ON `xc_net` (`season_id`, `status`);
CREATE INDEX `ix_xc_net_team_net` ON `xc_net_team` (`net_id`, `review_status`);
CREATE INDEX `ix_xc_net_team_team` ON `xc_net_team` (`team_id`);
CREATE INDEX `ix_xc_prep_season` ON `xc_prep` (`season_id`, `status`);
CREATE INDEX `ix_xc_prep_team` ON `xc_prep` (`team_id`);
CREATE INDEX `ix_xc_qual_season` ON `xc_qualify` (`season_id`, `status`);
CREATE INDEX `ix_xc_qual_team` ON `xc_qualify` (`team_id`);
CREATE INDEX `ix_xc_review_season` ON `xc_review` (`season_id`);
CREATE INDEX `ix_xc_score_net` ON `xc_net_score` (`net_id`, `rank_no`);
CREATE INDEX `ix_xc_site_season` ON `xc_site` (`season_id`, `status`);
CREATE INDEX `ix_xc_track_season` ON `xc_track` (`season_id`, `site_id`);
CREATE INDEX `ix_xc_track_team` ON `xc_track` (`team_id`);
CREATE UNIQUE INDEX `uq_campbl` ON `camp_blacklist` (`member_id`, `effective_from`);
CREATE UNIQUE INDEX `uq_campfeepay` ON `camp_fee_payment` (`camp_id`, `member_id`, `item`);
CREATE UNIQUE INDEX `uq_campfeeplan` ON `camp_fee_plan` (`camp_id`, `item`);
CREATE UNIQUE INDEX `uq_campout` ON `camp_outing` (`member_id`, `out_at`);
CREATE UNIQUE INDEX `uq_campstay` ON `camp_stay_apply` (`camp_id`, `member_id`, `start_date`);
CREATE UNIQUE INDEX `uq_cextra` ON `camp_member_extra` (`camp_id`, `member_id`);
CREATE UNIQUE INDEX `uq_ctaward` ON `ct_award_rule` (`contest_id`);
CREATE UNIQUE INDEX `uq_ctcert_no` ON `ct_cert` (`cert_no`);
CREATE UNIQUE INDEX `uq_ctcert_vc` ON `ct_cert` (`verify_code`);
CREATE UNIQUE INDEX `uq_ctcheckin` ON `ct_checkin` (`contest_id`, `member_id`);
CREATE UNIQUE INDEX `uq_ctdoc` ON `ct_doc` (`contest_id`, `member_id`, `doc_type`, `name`);
CREATE UNIQUE INDEX `uq_ctfield` ON `ct_form_field` (`contest_id`, `key`);
CREATE UNIQUE INDEX `uq_ctprob_code` ON `ct_problem` (`contest_id`, `code`);
CREATE UNIQUE INDEX `uq_ctprop` ON `ct_proposer` (`member_id`);
CREATE UNIQUE INDEX `uq_ctrole` ON `ct_role` (`contest_id`, `member_id`, `role`, (IFNULL(`duty_date`, '')), (IFNULL(`slot`, '')));
CREATE UNIQUE INDEX `uq_cttscore` ON `ct_team_score` (`contest_id`, (IFNULL(`team_id`, 0)), (IFNULL(`division`, '')));
CREATE UNIQUE INDEX `uq_cver` ON `camp_plan_version` (`camp_id`, `version_no`);
CREATE UNIQUE INDEX `uq_dailyreport` ON `camp_daily_report` (`camp_id`, `report_date`);
CREATE UNIQUE INDEX `uq_entrytest` ON `camp_entry_test` (`camp_id`, `member_id`, `test_name`);
CREATE UNIQUE INDEX `uq_mentorslot` ON `camp_mentor_slot` (`camp_id`, `staff_member_id`, `slot_date`, `start_time`);
CREATE UNIQUE INDEX `uq_msacct` ON `ms_account` (`member_id`, `platform`, `handle`);
CREATE UNIQUE INDEX `uq_msmakeup` ON `ms_makeup` (`member_id`, `prob_code`, (IFNULL(`round_id`, 0)));
CREATE UNIQUE INDEX `uq_msname` ON `ms_series` (`name`, `year`);
CREATE UNIQUE INDEX `uq_msreg` ON `ms_registration` (`round_id`, `member_id`);
CREATE UNIQUE INDEX `uq_msres` ON `ms_result` (`round_id`, (IFNULL(`member_id`, 0)), (IFNULL(`handle`, '')));
CREATE UNIQUE INDEX `uq_msreview` ON `ms_review` ((IFNULL(`round_id`, 0)), `level`, (IFNULL(`team_id`, 0)), (IFNULL(`member_id`, 0)));
CREATE UNIQUE INDEX `uq_msround` ON `ms_round` (`series_id`, `round_no`);
CREATE UNIQUE INDEX `uq_mssolve` ON `ms_solve` (`round_id`, `member_id`, `prob_code`);
CREATE UNIQUE INDEX `uq_personal_plan` ON `trn_personal_plan` (`member_id`, `week_start`);
CREATE UNIQUE INDEX `uq_point` ON `trn_point` (`member_id`, `period`);
CREATE UNIQUE INDEX `uq_remindlog` ON `sys_remind_log` (`scene`, `biz_id`, `member_id`, `node`);
CREATE UNIQUE INDEX `uq_rosterlock` ON `camp_roster_lock` (`camp_id`, `lock_no`);
CREATE UNIQUE INDEX `uq_teamapplycode` ON `team_apply` (`code`);
CREATE UNIQUE INDEX `uq_teamapplyconfirm` ON `team_apply_confirm` (`apply_id`, `member_id`);
CREATE UNIQUE INDEX `uq_teamarchive` ON `team_archive` (`team_id`, `term_code`, `version_no`);
CREATE UNIQUE INDEX `uq_teamchange` ON `team_change` (`change_no`);
CREATE UNIQUE INDEX `uq_teameval` ON `team_eval` (`member_id`, `term_code`, `version_no`);
CREATE UNIQUE INDEX `uq_teamevalmodel` ON `team_eval_model` (`name`, `term_code`);
CREATE UNIQUE INDEX `uq_teamprofile` ON `team_profile` (`member_id`, `term_code`);
CREATE UNIQUE INDEX `uq_teamqual` ON `team_qual` (`target_type`, `target_id`, `term_code`);
CREATE UNIQUE INDEX `uq_teamqualitem` ON `team_qual_item` (`qual_id`, `team_id`);
CREATE UNIQUE INDEX `uq_teamrank` ON `team_rank` (`batch_id`, `team_id`);
CREATE UNIQUE INDEX `uq_teamrankbatch` ON `team_rank_batch` (`term_code`, `batch_no`);
CREATE UNIQUE INDEX `uq_teamrule` ON `camp_team_rule` (`camp_id`, `version`);
CREATE UNIQUE INDEX `ux_xc_alloc` ON `xc_site_alloc` (`site_id`, `qualify_id`);
CREATE UNIQUE INDEX `ux_xc_net_score` ON `xc_net_score` (`net_id`, `net_team_id`);

SET FOREIGN_KEY_CHECKS = 1;
