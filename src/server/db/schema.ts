import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type { ImportPreviewPayload, ImportSnapshotPayload } from "@/src/domain/import";

export const groupRole = pgEnum("group_role", ["OWNER", "MEMBER"]);
export const exceptionType = pgEnum("course_exception_type", ["SKIP"]);
export const busyKind = pgEnum("busy_kind", ["ONE_TIME", "RECURRING"]);

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    nickname: varchar("nickname", { length: 80 }).notNull(),
    email: varchar("email", { length: 320 }).notNull(),
    defaultPrivacyLevel: integer("default_privacy_level").notNull().default(1),
    // 用户默认作息预设（导入页/建群时的学校标签）；null = 未设置
    scheduleId: varchar("schedule_id", { length: 64 }),
    emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
    passwordHash: text("password_hash"),
    authVersion: integer("auth_version").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("users_email_unique").on(table.email),
    check("users_privacy_level_check", sql`${table.defaultPrivacyLevel} between 0 and 2`),
  ],
);

export const emailVerificationCodes = pgTable(
  "email_verification_codes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    codeHash: varchar("code_hash", { length: 64 }).notNull(),
    attempts: integer("attempts").notNull().default(0),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("email_verification_codes_user_id_idx").on(table.userId),
    index("email_verification_codes_expires_at_idx").on(table.expiresAt),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    tokenHash: varchar("token_hash", { length: 64 }).primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    // NULL marks sessions issued before password authentication; they cannot authenticate.
    authVersion: integer("auth_version"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("sessions_user_id_idx").on(table.userId), index("sessions_expires_at_idx").on(table.expiresAt)],
);

export const passwordChallenges = pgTable("password_challenges", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: varchar("email", { length: 320 }).notNull(),
  purpose: varchar("purpose", { length: 32 }).$type<"REGISTER" | "SET_PASSWORD" | "RESET_PASSWORD">().notNull(),
  codeHash: varchar("code_hash", { length: 64 }).notNull(),
  attempts: integer("attempts").notNull().default(0),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("password_challenges_email_idx").on(table.email),
  check("password_challenges_purpose_check", sql`${table.purpose} in ('REGISTER', 'SET_PASSWORD', 'RESET_PASSWORD')`),
]);

// Send reservations survive challenge expiry and include ineligible/unknown accounts.
export const authMailEvents = pgTable("auth_mail_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: varchar("email", { length: 320 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("auth_mail_events_email_created_idx").on(table.email, table.createdAt)]);

export const authRateLimits = pgTable("auth_rate_limits", {
  key: varchar("key", { length: 128 }).primaryKey(),
  count: integer("count").notNull(),
  resetAt: timestamp("reset_at", { withTimezone: true }).notNull(),
});

export const semesters = pgTable(
  "semesters",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    school: varchar("school", { length: 32 }).notNull(),
    academicYear: varchar("academic_year", { length: 16 }).notNull(),
    semester: varchar("semester", { length: 32 }).notNull(),
    startDate: date("start_date", { mode: "string" }).notNull(),
    weekCount: integer("week_count").notNull().default(16),
    timezone: varchar("timezone", { length: 64 }).notNull().default("Asia/Shanghai"),
    // 作息预设 id（school-schedules.ts 里的 key）；null = 早期数据，按北大默认处理
    scheduleId: varchar("schedule_id", { length: 64 }),
    // 自定义作息行（schedule_id = "custom" 时生效）
    customSchedule: jsonb("custom_schedule").$type<{ start: string; end: string; label?: string }[]>(),
  },
  (table) => [
    unique("semesters_school_year_term_unique").on(table.school, table.academicYear, table.semester),
    check("semesters_week_count_check", sql`${table.weekCount} between 1 and 52`),
  ],
);

// 成员对某学期显式确认「本学期无课」；用于把「未知课表」和「确认无课」区分开（AV-03）
export const semesterConfirmations = pgTable("semester_confirmations", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  semesterId: uuid("semester_id").notNull().references(() => semesters.id, { onDelete: "cascade" }),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [primaryKey({ columns: [table.userId, table.semesterId] })]);

// 用户自己的自定义作息（按用户 + 学年/学期隔离）；semesters.custom_schedule 列为
// 旧共享方案的历史数据，新代码不再读写（SCH-01）
export const customSchedules = pgTable("custom_schedules", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  academicYear: varchar("academic_year", { length: 16 }).notNull(),
  semester: varchar("semester", { length: 32 }).notNull(),
  scheduleRows: jsonb("schedule_rows").$type<{ start: string; end: string; label?: string }[]>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [unique("custom_schedules_user_term_unique").on(table.userId, table.academicYear, table.semester)]);

// 学校候选提交池（SCH-03）：自定义学校向导收集「学校名称 + 逐节作息」，人工审核后收录为正式预设；
// 收录发版后可对提交者执行「完成迁移」，把 ta 从自定义作息切到新学校。
export const schoolSubmissions = pgTable("school_submissions", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  schoolName: varchar("school_name", { length: 80 }).notNull(),
  scheduleRows: jsonb("schedule_rows").$type<{ start: string; end: string }[]>().notNull(),
  status: varchar("status", { length: 16 }).notNull().default("pending"),
  reviewNote: text("review_note"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("school_submissions_user_id_idx").on(table.userId),
  index("school_submissions_status_idx").on(table.status),
  check("school_submissions_status_check", sql`${table.status} in ('pending', 'approved', 'rejected', 'released')`),
]);

// 用户级学期设置（USER-SEM）：开学日/周数按用户覆盖学校学期行的默认值。
// 学生反馈各校开学时间与周数不同；只覆盖当前默认学年/学期，课表解析、导入校验、共同空闲换算共用。
export const userSemesterSettings = pgTable("user_semester_settings", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  academicYear: varchar("academic_year", { length: 16 }).notNull(),
  semester: varchar("semester", { length: 32 }).notNull(),
  startDate: date("start_date", { mode: "string" }).notNull(),
  weekCount: integer("week_count").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  unique("user_semester_settings_user_term_unique").on(table.userId, table.academicYear, table.semester),
  check("user_semester_settings_week_count_check", sql`${table.weekCount} between 1 and 52`),
]);

// 群组自有时间轴（D1 / ADR 0001）：四列均可空；历史群组由 0014 回填，
// 读取时群组列优先，空值回落旧逻辑（仅一个版本）。
type GroupSnapshotPayload = { scheduleId: string | null; rows: { start: string; end: string; label?: string }[] };

export const groups = pgTable(
  "groups",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: varchar("name", { length: 80 }).notNull(),
    inviteCode: varchar("invite_code", { length: 12 }).notNull(),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "restrict" }),
    semesterId: uuid("semester_id").notNull().references(() => semesters.id, { onDelete: "restrict" }),
    // D1：群组第 1 周基准开学日（不约定周一）、周数、时区与创建时冻结的作息行
    startDate: date("start_date", { mode: "string" }),
    weekCount: integer("week_count"),
    timezone: varchar("timezone", { length: 64 }),
    scheduleSnapshot: jsonb("schedule_snapshot").$type<GroupSnapshotPayload>(),
    // 软归档：保留群组、成员关系和历史数据，可由群主恢复
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("groups_invite_code_unique").on(table.inviteCode),
    index("groups_owner_id_idx").on(table.ownerId),
    check("groups_week_count_check", sql`${table.weekCount} between 1 and 52`),
  ],
);

export type GroupSnapshot = GroupSnapshotPayload;

export const groupMembers = pgTable(
  "group_members",
  {
    groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    role: groupRole("role").notNull().default("MEMBER"),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.groupId, table.userId] }),
    index("group_members_user_id_idx").on(table.userId),
  ],
);

export const groupPrivacyOverrides = pgTable(
  "group_privacy_overrides",
  {
    groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    privacyLevel: integer("privacy_level").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.groupId, table.userId] }),
    check("group_privacy_level_check", sql`${table.privacyLevel} between 0 and 2`),
  ],
);

export const courses = pgTable(
  "courses",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    semesterId: uuid("semester_id").notNull().references(() => semesters.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 200 }).notNull(),
    instructor: varchar("instructor", { length: 120 }),
    location: varchar("location", { length: 200 }),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("courses_user_semester_idx").on(table.userId, table.semesterId),
  ],
);

export const courseMeetings = pgTable(
  "course_meetings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    courseId: uuid("course_id").notNull().references(() => courses.id, { onDelete: "cascade" }),
    weekday: integer("weekday").notNull(),
    startPeriod: integer("start_period").notNull(),
    endPeriod: integer("end_period").notNull(),
    weeks: integer("weeks").array().notNull(),
  },
  (table) => [
    index("course_meetings_course_id_idx").on(table.courseId),
    check("course_meetings_weekday_check", sql`${table.weekday} between 1 and 7`),
    check("course_meetings_period_check", sql`${table.startPeriod} between 1 and 16 and ${table.endPeriod} between ${table.startPeriod} and 16`),
  ],
);

export const courseExceptions = pgTable(
  "course_exceptions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    courseMeetingId: uuid("course_meeting_id").notNull().references(() => courseMeetings.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    week: integer("week").notNull(),
    type: exceptionType("type").notNull().default("SKIP"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("course_exceptions_meeting_user_week_unique").on(table.courseMeetingId, table.userId, table.week),
    index("course_exceptions_user_week_idx").on(table.userId, table.week),
    check("course_exceptions_week_check", sql`${table.week} between 1 and 52`),
  ],
);

export const busyBlocks = pgTable(
  "busy_blocks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    semesterId: uuid("semester_id").notNull().references(() => semesters.id, { onDelete: "cascade" }),
    kind: busyKind("kind").notNull(),
    title: varchar("title", { length: 200 }),
    weekday: integer("weekday").notNull(),
    startPeriod: integer("start_period").notNull(),
    endPeriod: integer("end_period").notNull(),
    weeks: integer("weeks").array().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("busy_blocks_user_semester_idx").on(table.userId, table.semesterId),
    check("busy_blocks_weekday_check", sql`${table.weekday} between 1 and 7`),
    check("busy_blocks_period_check", sql`${table.startPeriod} between 1 and 16 and ${table.endPeriod} between ${table.startPeriod} and 16`),
  ],
);

export const importPreviews = pgTable(
  "import_previews",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    semesterId: uuid("semester_id").notNull().references(() => semesters.id, { onDelete: "cascade" }),
    payload: jsonb("payload").$type<ImportPreviewPayload>().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("import_previews_user_id_idx").on(table.userId),
    index("import_previews_expires_at_idx").on(table.expiresAt),
  ],
);

// 导入前的课表快照：确认导入时自动写入，支持在 TTL 内一键恢复
export const importSnapshots = pgTable(
  "import_snapshots",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    semesterId: uuid("semester_id").notNull().references(() => semesters.id, { onDelete: "cascade" }),
    payload: jsonb("payload").$type<ImportSnapshotPayload>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("import_snapshots_user_id_idx").on(table.userId),
    index("import_snapshots_created_at_idx").on(table.createdAt),
  ],
);

export type UserRow = typeof users.$inferSelect;

// 用户反馈：任何页面可提交（未登录也允许匿名），项目所有者在 /admin 查看
export const feedback = pgTable(
  "feedback",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    content: text("content").notNull(),
    page: varchar("page", { length: 120 }),
    userAgent: varchar("user_agent", { length: 512 }),
    handled: boolean("handled").notNull().default(false),
    // 回访（FB-02）：管理员处理时可附回复；提交者进站看到横幅，确认后写 acknowledged_at
    reply: text("reply"),
    handledAt: timestamp("handled_at", { withTimezone: true }),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("feedback_created_at_idx").on(table.createdAt)],
);

export type FeedbackRow = typeof feedback.$inferSelect;
