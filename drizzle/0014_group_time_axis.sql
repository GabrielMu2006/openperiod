-- 0014_group_time_axis（D1 / ADR 0001）
-- 群组自有时间轴：第 1 周起始日、周数、时区、作息快照。全部可空、纯增量。
-- 手写 SQL + journal entry（0004–0013 无 snapshot，禁止 drizzle-kit generate）。

ALTER TABLE "groups" ADD COLUMN "start_date" date;
ALTER TABLE "groups" ADD COLUMN "week_count" integer;
ALTER TABLE "groups" ADD COLUMN "timezone" varchar(64);
ALTER TABLE "groups" ADD COLUMN "schedule_snapshot" jsonb;

--> statement-breakpoint
ALTER TABLE "groups" ADD CONSTRAINT "groups_week_count_check" CHECK ("week_count" between 1 and 52);

--> statement-breakpoint
-- 回填历史群组：以「当前生效状态」为基线（ADR 0001）。
-- start_date/week_count 取群主个人覆盖（若有），否则学期行；时区取学期行。
-- schedule_snapshot 仅回填 custom 学期群（群主当前自定义行是唯一运行时漂移源）；
-- 预设群留 NULL，读取时按学期 schedule_id 从代码预设解析。
-- 注意：UPDATE ... FROM 的 JOIN 条件不能引用目标表别名，因此用 CTE 先算出每群的时间轴。
WITH axis AS (
  SELECT g.id AS group_id,
         COALESCE(uss.start_date, s.start_date) AS start_date,
         COALESCE(uss.week_count, s.week_count) AS week_count,
         s.timezone AS timezone,
         CASE WHEN s.schedule_id = 'custom' THEN (
           SELECT jsonb_build_object('scheduleId', 'custom', 'rows', cs.schedule_rows)
           FROM custom_schedules cs
           WHERE cs.user_id = g.owner_id
             AND cs.academic_year = s.academic_year
             AND cs.semester = s.semester
           LIMIT 1
         ) END AS schedule_snapshot
  FROM "groups" g
  JOIN semesters s ON s.id = g.semester_id
  LEFT JOIN user_semester_settings uss
    ON uss.user_id = g.owner_id
   AND uss.academic_year = s.academic_year
   AND uss.semester = s.semester
)
UPDATE "groups" g
SET start_date = axis.start_date,
    week_count = axis.week_count,
    timezone = axis.timezone,
    schedule_snapshot = axis.schedule_snapshot
FROM axis
WHERE g.id = axis.group_id;
