-- =============================================================================
-- 013_plan_auto.sql —— 训练计划「自动生成」补齐（v1.11，实操反馈批次）
-- -----------------------------------------------------------------------------
-- 需求来源：老师答辩关键词「手动自动训练计划」。
-- 核对结论：一期只落了两半——手动侧（trn_plan / trn_personal_plan，教练建 + 队员自填）
--          与自动侧的「逐题推荐」（rec_batch / rec_item，可单条采纳成一个任务），
--          **缺整份周期计划的自动生成**（见 recgov.js defer 清单第 2 条「全自动学习路径生成」）。
-- 本支补法：不新建表、不引入模型，只给 trn_plan 加「来源 + 生成依据 + 人工确认」三组列。
--   口径与主题 11 一致：推荐可自动，计划必须教练确认才下发（reviewed_by / reviewed_at 留痕）。
-- 生成引擎复用主题 11 的纯规则算法（薄弱点排序 + mastery 分档定难度 + 排除已做过/近期已推），
--   所以依据快照存 basis_json，答辩时可逐条解释「为什么排这几天的这些题」。
-- =============================================================================

ALTER TABLE trn_plan ADD COLUMN source TEXT DEFAULT 'manual';
  -- manual=教练手动建（老数据全部为 manual，DEFAULT 兜住）
  -- auto=按能力画像薄弱点自动生成
ALTER TABLE trn_plan ADD COLUMN basis_json TEXT;
  -- 生成依据快照：{ weak:[{knowledgeId,name,mastery,targetDifficulty}], days, perDay, picked, excludedDone, engine:'rule' }
ALTER TABLE trn_plan ADD COLUMN reviewed_by INTEGER;
  -- 教练确认人（sys_user.id）。auto 计划未经确认不得下发，只有手动建的才没有这一步
ALTER TABLE trn_plan ADD COLUMN reviewed_at TEXT;
ALTER TABLE trn_plan ADD COLUMN review_note TEXT;
  -- 确认时的调整说明（例如「第 3 天赛前冲刺，手工加了 2 道线段树」）

CREATE INDEX idx_plan_source ON trn_plan(source, status);
