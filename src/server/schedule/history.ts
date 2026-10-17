import "server-only";
import { and, desc, eq, inArray, or } from "drizzle-orm";
import { sql } from "drizzle-orm";
import type { Weekday } from "@/src/domain/schedule";
import { getDatabase } from "@/src/server/db";
import { busyBlocks, courses, courseMeetings, semesters, users } from "@/src/server/db/schema";
import { getEffectiveUserSemester } from "@/src/server/semesters/data";

const weekdayFromNumber: Record<number, Weekday> = {
  1: "monday", 2: "tuesday", 3: "wednesday", 4: "thursday",
  5: "friday", 6: "saturday", 7: "sunday",
};

export interface ScheduleHistoryEntry {
  semesterId: string;
  school: string;
  academicYear: string;
  semester: string;
  startDate: string;
  weekCount: number;
  /** 是否为该用户当前学校/学期的学期行 */
  current: boolean;
  courses: {
    id: string;
    name: string;
    instructor: string;
    location: string;
    meetings: { weekday: Weekday; startPeriod: number; endPeriod: number; weeks: number[] }[];
  }[];
  busyBlocks: {
    id: string;
    kind: "ONE_TIME" | "RECURRING";
    title: string;
    weekday: Weekday;
    startPeriod: number;
    endPeriod: number;
    weeks: number[];
  }[];
}

// D3（T3.1）：只读历史。用户换过学校/学期后，旧课程/忙碌留在原学期行上，
// 这里按「学校 + 学年 + 学期」分组返回本人全部有数据的学期；不泄露他人数据、不可写。
export async function getScheduleHistory(userId: string): Promise<ScheduleHistoryEntry[]> {
  const db = getDatabase();
  // 当前学期跟随用户当前学校（与 getMySchedule 的 ensureUserSemester 同一规则）
  const [user] = await db.select({ scheduleId: users.scheduleId }).from(users).where(eq(users.id, userId)).limit(1);
  const effective = await getEffectiveUserSemester(userId, user?.scheduleId);

  const rows = await db
    .select({
      semesterId: semesters.id,
      school: semesters.school,
      academicYear: semesters.academicYear,
      semester: semesters.semester,
      startDate: semesters.startDate,
      weekCount: semesters.weekCount,
    })
    .from(semesters)
    .where(or(
      sql`exists (select 1 from ${courses} c where c.user_id = ${userId} and c.semester_id = ${semesters.id})`,
      sql`exists (select 1 from ${busyBlocks} b where b.user_id = ${userId} and b.semester_id = ${semesters.id})`,
    ))
    .orderBy(desc(semesters.startDate));

  if (!rows.length) return [];
  const semesterIds = rows.map((row) => row.semesterId);

  const [courseRows, busyRows] = await Promise.all([
    db
      .select({ id: courses.id, semesterId: courses.semesterId, name: courses.name, instructor: courses.instructor, location: courses.location })
      .from(courses)
      .where(and(eq(courses.userId, userId), inArray(courses.semesterId, semesterIds))),
    db
      .select()
      .from(busyBlocks)
      .where(and(eq(busyBlocks.userId, userId), inArray(busyBlocks.semesterId, semesterIds))),
  ]);
  const meetingRows = courseRows.length
    ? await db.select().from(courseMeetings).where(inArray(courseMeetings.courseId, courseRows.map((course) => course.id)))
    : [];

  return rows.map((row) => ({
    semesterId: row.semesterId,
    school: row.school,
    academicYear: row.academicYear,
    semester: row.semester,
    startDate: row.startDate,
    weekCount: row.weekCount,
    current: row.semesterId === effective.id,
    courses: courseRows
      .filter((course) => course.semesterId === row.semesterId)
      .map((course) => ({
        id: course.id,
        name: course.name,
        instructor: course.instructor ?? "",
        location: course.location ?? "",
        meetings: meetingRows
          .filter((meeting) => meeting.courseId === course.id)
          .map((meeting) => ({
            weekday: weekdayFromNumber[meeting.weekday],
            startPeriod: meeting.startPeriod,
            endPeriod: meeting.endPeriod,
            weeks: meeting.weeks,
          })),
      })),
    busyBlocks: busyRows
      .filter((block) => block.semesterId === row.semesterId)
      .map((block) => ({
        id: block.id,
        kind: block.kind,
        title: block.title ?? "",
        weekday: weekdayFromNumber[block.weekday],
        startPeriod: block.startPeriod,
        endPeriod: block.endPeriod,
        weeks: block.weeks,
      })),
  }));
}
