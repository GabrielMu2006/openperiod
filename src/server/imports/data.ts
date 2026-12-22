import "server-only";
import { and, eq, gt, inArray } from "drizzle-orm";
import type { ImportCourseDraft, ImportPreviewPayload, ImportSnapshotPayload } from "@/src/domain/import";
import { IMPORT_SNAPSHOT_TTL_MS } from "@/src/domain/import";
import type { Weekday } from "@/src/domain/schedule";
import { scheduleFromSemester } from "@/src/config/school-schedules";
import { getDatabase } from "@/src/server/db";
import { courseExceptions, courseMeetings, courses, customSchedules, importPreviews, importSnapshots, semesterConfirmations, semesters, users } from "@/src/server/db/schema";
import { HttpError } from "@/src/server/http";
import { getEffectiveUserSemester, getUserSemesterSetting } from "@/src/server/semesters/data";

const weekdayNumber: Record<Weekday, number> = {
  monday: 1, tuesday: 2, wednesday: 3, thursday: 4,
  friday: 5, saturday: 6, sunday: 7,
};

export async function createImportPreview(userId: string, payload: ImportPreviewPayload, scheduleId?: string | null) {
  // 预览按用户实际生效的学期（含开学日/周数覆盖，USER-SEM）驱动周数与目标学期
  const semester = await getEffectiveUserSemester(userId, scheduleId);
  const normalizedPayload = {
    ...payload,
    weekCount: semester.weekCount,
    targetSemester: {
      academicYear: semester.academicYear,
      semester: semester.semester,
      startDate: semester.startDate,
      weekCount: semester.weekCount,
    },
  };
  const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000);
  const [preview] = await getDatabase()
    .insert(importPreviews)
    .values({ userId, semesterId: semester.id, payload: normalizedPayload, expiresAt })
    .returning({ id: importPreviews.id });
  if (!preview) throw new Error("Failed to create import preview");
  return { id: preview.id, expiresAt, ...normalizedPayload };
}

export async function getImportPreview(userId: string, previewId: string) {
  const [preview] = await getDatabase()
    .select({ id: importPreviews.id, payload: importPreviews.payload, expiresAt: importPreviews.expiresAt })
    .from(importPreviews)
    .where(and(eq(importPreviews.id, previewId), eq(importPreviews.userId, userId), gt(importPreviews.expiresAt, new Date())))
    .limit(1);
  if (!preview) throw new HttpError(404, "导入预览不存在或已过期");
  return { id: preview.id, expiresAt: preview.expiresAt, ...preview.payload };
}

export async function confirmImport(userId: string, previewId: string, drafts: ImportCourseDraft[]) {
  const db = getDatabase();
  // 用户周数覆盖在事务外读取（学年/学期恒为默认值；事务内再走全局客户端会与 PGlite 事务锁死锁）
  const userOverride = await getUserSemesterSetting(userId);

  const { snapshotId, targetScheduleId } = await db.transaction(async (tx) => {
    const [preview] = await tx
      .delete(importPreviews)
      .where(and(eq(importPreviews.id, previewId), eq(importPreviews.userId, userId), gt(importPreviews.expiresAt, new Date())))
      .returning({ semesterId: importPreviews.semesterId, payload: importPreviews.payload });
    if (!preview) throw new HttpError(404, "导入预览不存在、已过期或已确认");
    const [previewSemester] = await tx
      .select({ scheduleId: semesters.scheduleId, academicYear: semesters.academicYear, semester: semesters.semester, weekCount: semesters.weekCount })
      .from(semesters)
      .where(eq(semesters.id, preview.semesterId))
      .limit(1);
    if (!previewSemester) throw new Error("Import preview semester does not exist");
    const targetScheduleId = previewSemester.scheduleId ?? "pku";
    // 导入周次由目标学期的实际周数驱动（SCH-02）；用户自己的开学日/周数覆盖优先（USER-SEM）
    const effectiveWeekCount = userOverride?.weekCount ?? previewSemester.weekCount;
    // 节次必须落在预览目标学期的作息行数内（SCH-03）：DB 的 CHECK 只是静态 1..16，
    // 短作息（10/12 节、自定义行）的越界节次会在共同空闲里被静默跳过，必须在确认时拒绝。
    // 行数以预览页展示的那份作息为准（payload.schedule 快照），旧预览缺快照时按学期行解析。
    const periodRowCount = preview.payload.schedule?.rows?.length
      ?? scheduleFromSemester({
        scheduleId: previewSemester.scheduleId,
        customSchedule: previewSemester.scheduleId === "custom" ? preview.payload.customRows ?? null : null,
      }).rows.length;
    for (const draft of drafts) {
      for (const meeting of draft.meetings) {
        if (meeting.weeks.some((week) => week < 1 || week > effectiveWeekCount)) {
          throw new HttpError(400, `周次超出本学期范围（1–${effectiveWeekCount} 周）`);
        }
        if (meeting.startPeriod < 1 || meeting.endPeriod > periodRowCount) {
          throw new HttpError(400, `节次超出目标学期作息范围（共 ${periodRowCount} 节）`);
        }
      }
    }

    // 替换前先把现有课表（含「本周不去」）存成快照，7 天内可一键恢复
    const savedSnapshotId = await snapshotCurrentCourses(tx, userId, preview.semesterId);

    await tx.delete(courses).where(and(eq(courses.userId, userId), eq(courses.semesterId, preview.semesterId)));
    // 确认导入后把“我的课表”切到目标学校；北大历史学期的 schedule_id 为 null，显式归一为 pku。
    // 课程删除仍只限定目标 semesterId，其他学校的课表原样保留（IMP-02）。
    const [updatedUser] = await tx.update(users)
      .set({ scheduleId: targetScheduleId, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning({ id: users.id });
    if (!updatedUser) throw new Error("Import preview user does not exist");
    // 自定义作息在确认时才落到用户自己名下；预览阶段不产生任何正式写入（SCH-01）
    if (previewSemester?.scheduleId === "custom" && preview.payload.customRows?.length) {
      await tx.insert(customSchedules)
        .values({ userId, academicYear: previewSemester.academicYear, semester: previewSemester.semester, scheduleRows: preview.payload.customRows })
        .onConflictDoUpdate({
          target: [customSchedules.userId, customSchedules.academicYear, customSchedules.semester],
          set: { scheduleRows: preview.payload.customRows, updatedAt: new Date() },
        });
    }
    for (const draft of drafts) {
      const [course] = await tx
        .insert(courses)
        .values({
          userId,
          semesterId: preview.semesterId,
          name: draft.name.trim(),
          instructor: draft.instructor?.trim() || null,
          location: draft.location?.trim() || null,
        })
        .returning({ id: courses.id });
      if (!course) throw new Error("Failed to import course");
      await tx.insert(courseMeetings).values(
        draft.meetings.map((meeting) => ({
          courseId: course.id,
          weekday: weekdayNumber[meeting.weekday],
          startPeriod: meeting.startPeriod,
          endPeriod: meeting.endPeriod,
          weeks: [...new Set(meeting.weeks)].sort((a, b) => a - b),
        })),
      );
    }
    // 导入了课程就不再「本学期无课」：撤销旧确认，避免 API 语义残留（T1.5）；空导入不撤销
    if (drafts.length) {
      await tx.delete(semesterConfirmations)
        .where(and(eq(semesterConfirmations.userId, userId), eq(semesterConfirmations.semesterId, preview.semesterId)));
    }
    return { snapshotId: savedSnapshotId, targetScheduleId };
  });

  return {
    courseCount: drafts.length,
    meetingCount: drafts.reduce((sum, course) => sum + course.meetings.length, 0),
    snapshotId,
    targetScheduleId,
  };
}

type Tx = Parameters<Parameters<ReturnType<typeof getDatabase>["transaction"]>[0]>[0];

async function snapshotCurrentCourses(tx: Tx, userId: string, semesterId: string): Promise<string | null> {
  const courseRows = await tx
    .select({ id: courses.id, name: courses.name, instructor: courses.instructor, location: courses.location })
    .from(courses)
    .where(and(eq(courses.userId, userId), eq(courses.semesterId, semesterId)));
  const meetingRows = courseRows.length
    ? await tx.select().from(courseMeetings).where(inArray(courseMeetings.courseId, courseRows.map((course) => course.id)))
    : [];
  const exceptionRows = meetingRows.length
    ? await tx
        .select({ courseMeetingId: courseExceptions.courseMeetingId, week: courseExceptions.week })
        .from(courseExceptions)
        .where(inArray(courseExceptions.courseMeetingId, meetingRows.map((meeting) => meeting.id)))
    : [];
  const skipByMeeting = new Map<string, number[]>();
  for (const exception of exceptionRows) {
    const weeks = skipByMeeting.get(exception.courseMeetingId) ?? [];
    weeks.push(exception.week);
    skipByMeeting.set(exception.courseMeetingId, weeks);
  }

  const payload: ImportSnapshotPayload = {
    courses: courseRows.map((course) => ({
      name: course.name,
      instructor: course.instructor,
      location: course.location,
      meetings: meetingRows
        .filter((meeting) => meeting.courseId === course.id)
        .map((meeting) => ({
          weekday: meeting.weekday,
          startPeriod: meeting.startPeriod,
          endPeriod: meeting.endPeriod,
          weeks: meeting.weeks,
          skips: (skipByMeeting.get(meeting.id) ?? []).sort((a, b) => a - b),
        })),
    })),
  };

  // 每人每学期只保留最近一份快照
  await tx.delete(importSnapshots).where(and(eq(importSnapshots.userId, userId), eq(importSnapshots.semesterId, semesterId)));
  if (!payload.courses.length) return null;
  const [snapshot] = await tx.insert(importSnapshots).values({ userId, semesterId, payload }).returning({ id: importSnapshots.id });
  return snapshot?.id ?? null;
}

export async function restoreImportSnapshot(userId: string, snapshotId: string) {
  const db = getDatabase();
  const restored = await db.transaction(async (tx) => {
    const [snapshot] = await tx
      .select({
        semesterId: importSnapshots.semesterId,
        payload: importSnapshots.payload,
        createdAt: importSnapshots.createdAt,
        scheduleId: semesters.scheduleId,
      })
      .from(importSnapshots)
      .innerJoin(semesters, eq(importSnapshots.semesterId, semesters.id))
      .where(and(eq(importSnapshots.id, snapshotId), eq(importSnapshots.userId, userId)))
      .limit(1);
    if (!snapshot) throw new HttpError(404, "恢复点不存在或已过期");
    if (Date.now() - snapshot.createdAt.getTime() > IMPORT_SNAPSHOT_TTL_MS) throw new HttpError(410, "恢复点已超过 7 天，无法恢复");

    await tx.delete(courses).where(and(eq(courses.userId, userId), eq(courses.semesterId, snapshot.semesterId)));
    let meetingCount = 0;
    let skipCount = 0;
    for (const course of snapshot.payload.courses) {
      const [inserted] = await tx
        .insert(courses)
        .values({
          userId,
          semesterId: snapshot.semesterId,
          name: course.name,
          instructor: course.instructor,
          location: course.location,
        })
        .returning({ id: courses.id });
      if (!inserted) throw new Error("Failed to restore course");
      if (!course.meetings.length) continue;
      const meetingRows = await tx
        .insert(courseMeetings)
        .values(course.meetings.map((meeting) => ({
          courseId: inserted.id,
          weekday: meeting.weekday,
          startPeriod: meeting.startPeriod,
          endPeriod: meeting.endPeriod,
          weeks: meeting.weeks,
        })))
        .returning({ id: courseMeetings.id });
      meetingCount += meetingRows.length;
      const skipValues = course.meetings.flatMap((meeting, index) =>
        meeting.skips.map((week) => ({ courseMeetingId: meetingRows[index].id, userId, week, type: "SKIP" as const })));
      if (skipValues.length) {
        await tx.insert(courseExceptions).values(skipValues).onConflictDoNothing();
        skipCount += skipValues.length;
      }
    }
    const targetScheduleId = snapshot.scheduleId ?? "pku";
    const [updatedUser] = await tx.update(users)
      .set({ scheduleId: targetScheduleId, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning({ id: users.id });
    if (!updatedUser) throw new Error("Import snapshot user does not exist");
    return { semesterId: snapshot.semesterId, courseCount: snapshot.payload.courses.length, meetingCount, skipCount, targetScheduleId };
  });
  return restored;
}
