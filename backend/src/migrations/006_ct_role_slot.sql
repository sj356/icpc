-- ============================================================
-- 006 赛事排班唯一键补时段（复检缺陷 #2）
-- 问题：005 的 uq_ctrole 唯一索引为 (contest_id, member_id, role, duty_date)，
--       漏了 slot。导致「同一个人同一天同一角色，上午场 + 下午场」这种正常的
--       连班排班被数据库层直接拒掉（应用层判重已包含 slot，但索引更严格会先报错），
--       批量排班时表现为整条被跳过。
-- 处理：删掉旧索引，按 (contest_id, member_id, role, duty_date, slot) 重建。
--       IFNULL 归一，避免 duty_date / slot 为 NULL 时唯一约束失效（NULL != NULL）。
-- 影响：仅索引，不动数据。已跑过 005 的库执行本文件即修复；
--       全新库由 005（已同步改为含 slot）直接建对，本文件幂等无副作用。
-- ============================================================

DROP INDEX IF EXISTS uq_ctrole;

CREATE UNIQUE INDEX IF NOT EXISTS uq_ctrole ON ct_role(contest_id, member_id, role, IFNULL(duty_date, ''), IFNULL(slot, ''));
