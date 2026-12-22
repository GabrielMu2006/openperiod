import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { WEEKDAYS, type MemberScheduleState, type PrivacyLevel, type Weekday } from "@/src/domain/schedule";
import { commonFreeIntervals, type MinuteInterval } from "@/src/domain/free-intervals";
import { getScheduleById, scheduleFromSemester, type SchedulePreset } from "@/src/config/school-schedules";
import { getDatabase } from "@/src/server/db";
import {
  busyBlocks,
  courseExceptions,
  courseMeetings,
  courses,
  groupMembers,
  groupPrivacyOverrides,
  groups,
  semesterConfirmations,
  semesters,
  userSemesterSettings,
  users,
} from "@/src/server/db/schema";
import { HttpError } from "@/src/server/http";
import { getUserCustomRows, getUserSemesterSetting, memberSchoolKey } from "@/src/server/semesters/data";
import { resolveGroupAxis } from "@/src/server/groups/time-axis";
import { weekOneMonday } from "@/src/domain/calendar";

const DAY_MS = 24 * 60 * 60 * 1000;

export type { MemberScheduleState };

const weekdayFromNumber: Record<number, Weekday> = {
  1: "monday",
  2: "tuesday",
  3: "wednesday",
  4: "thursday",
  5: "friday",
  6: "saturday",
  7: "sunday",
};

function toMinutes(hhmm: string) {
  const [hours, minutes] = hhmm.split(":").map(Number);
  return hours * 60 + minutes;
}

export interface BusyRange {
  startMin: number;
  endMin: number;
  /** 课程名（隐私 1 展示） */
  courseName?: string;
  /** 完整课程信息（隐私 2 展示；私人忙碌不带，一律显示「忙碌」） */
  courseFullLabel?: string;
}

export interface MemberBusyContext {
  userId: string;
  nickname: string;
  defaultPrivacyLevel: PrivacyLevel;
  ranges: Record<Weekday, BusyRange[]>;
  /** 成员作息行；超出群组作息覆盖范围时可生成钟点追加行 */
  scheduleRows: ScheduleTimeRow[];
  state: MemberScheduleState;
  /** 群查看周的各天是否落在成员自己的学期之外（成员周 <1 或 >memberWeekCount，SCH-04） */
  outOfSemesterDays: Record<Weekday, boolean>;
}
interface ScheduleTimeRow { startMin: number; endMin: number; timeText: string }

// 把成员的会议/私人忙碌换算成「群查看周各天的分钟区间」。
// 跨校的正确性在这里成立：日期按各自学校开学日对齐到周次，节次按各自学校作息换算成钟点。
export function buildMemberRanges(options: {
  memberSchedule: SchedulePreset;
  memberStartDate: string;
  memberWeekCount: number;
  groupStartDate: string;
  viewWeek: number;
  meetings: { id: string; weekday: number; startPeriod: number; endPeriod: number; weeks: number[]; courseName?: string; courseFullLabel?: string }[];
  busyBlocks: { weekday: number; startPeriod: number; endPeriod: number; weeks: number[] }[];
  /** 课程时段 ID → 「不去」的成员教学周集合；跳过只作用于对应周 */
  skipsByMeeting: Map<string, Set<number>>;
}): { ranges: Record<Weekday, BusyRange[]>; scheduleRows: ScheduleTimeRow[]; outOfSemesterDays: Record<Weekday, boolean> } {
  const { memberSchedule, memberStartDate, memberWeekCount, groupStartDate, viewWeek } = options;
  // D2：两侧都按「开学日所在自然周的周一」对齐，非周一开学日不再错位周次
  const base = weekOneMonday(groupStartDate);
  const memberBase = weekOneMonday(memberStartDate);
  const ranges = emptyRanges();
  const outOfSemesterDays = emptyOutOfSemesterDays();
  const scheduleRows: ScheduleTimeRow[] = memberSchedule.rows
    .map((row) => ({ startMin: toMinutes(row.start), endMin: toMinutes(row.end), timeText: row.start + "–" + row.end }));
  if (base === null || memberBase === null) return { ranges, scheduleRows, outOfSemesterDays };

  for (let weekdayIndex = 0; weekdayIndex < 7; weekdayIndex += 1) {
    const dayStart = base + ((viewWeek - 1) * 7 + weekdayIndex) * DAY_MS;
    const week = Math.floor((dayStart - memberBase) / (7 * DAY_MS)) + 1;
    const weekday = WEEKDAYS[weekdayIndex];
    if (week < 1 || week > memberWeekCount) {
      // 该日期不在成员学期内（学期未开始或已结束）：课表数据无法解释，不产生忙碌，
      // 也不推定空闲——由调用方在共同空闲里剔除并标注（SCH-04），不并入 D4 的「未录入」。
      outOfSemesterDays[weekday] = true;
      continue;
    }
    for (const meeting of options.meetings) {
      if (meeting.weekday !== weekdayIndex + 1 || !meeting.weeks.includes(week)) continue;
      if (options.skipsByMeeting.get(meeting.id)?.has(week)) continue;
      const start = memberSchedule.rows[meeting.startPeriod - 1];
      const end = memberSchedule.rows[meeting.endPeriod - 1];
      if (!start || !end) continue;
      ranges[weekday].push({
        startMin: toMinutes(start.start),
        endMin: toMinutes(end.end),
        courseName: meeting.courseName,
        courseFullLabel: meeting.courseFullLabel,
      });
    }
    for (const block of options.busyBlocks) {
      if (block.weekday !== weekdayIndex + 1 || !block.weeks.includes(week)) continue;
      const start = memberSchedule.rows[block.startPeriod - 1];
      const end = memberSchedule.rows[block.endPeriod - 1];
      if (!start || !end) continue;
      ranges[weekday].push({ startMin: toMinutes(start.start), endMin: toMinutes(end.end) });
    }
  }
  return { ranges, scheduleRows, outOfSemesterDays };
}

export interface GridRow {
  period: number;
  label: string;
  timeText: string;
  startMin: number;
  endMin: number;
}

// 群展示网格以群组学期的作息为唯一基准；成员日程与该网格不重叠的行
// ——网格间隙（如午间 12:10–12:50，含首行之前）取整行、末行之后从网格末尾起
// 截取——按时间插入并顺序重编节次号；去重后最多 4 行，且必须有人才保留（T1.4）。
function buildDisplayGrid(groupSchedule: Pick<SchedulePreset, "rows">, members: MemberBusyContext[]): GridRow[] {
  const base: GridRow[] = groupSchedule.rows.map((row, index) => ({
    period: index + 1,
    label: row.label ?? "群组第 " + (index + 1) + " 节",
    timeText: row.start + "–" + row.end,
    startMin: toMinutes(row.start),
    endMin: toMinutes(row.end),
  }));
  const baseLastEnd = base[base.length - 1].endMin;

  const candidates = new Map<string, { startMin: number; endMin: number; timeText: string }>();
  for (const member of members) {
    for (const row of member.scheduleRows) {
      if (base.some((baseRow) => intersects(baseRow.startMin, baseRow.endMin, row.startMin, row.endMin))) continue;
      const startMin = row.endMin <= baseLastEnd ? row.startMin : Math.max(row.startMin, baseLastEnd);
      const candidate = { startMin, endMin: row.endMin, timeText: toClock(startMin) + "–" + toClock(row.endMin) };
      candidates.set(candidate.startMin + "-" + candidate.endMin, candidate);
    }
  }
  const extras = [...candidates.values()]
    .sort((a, b) => a.startMin - b.startMin)
    .filter((row) => members.some((member) =>
      WEEKDAYS.some((day) => member.ranges[day].some((range) => intersects(row.startMin, row.endMin, range.startMin, range.endMin)))))
    .slice(0, 4)
    .map((row) => ({
      period: 0,
      label: "",
      timeText: row.timeText,
      startMin: row.startMin,
      endMin: row.endMin,
    }));
  // 间隙行不追加在末尾，而是按钟点插回网格；节次号按最终顺序重编，
  // slots/详情都以该序号为键，服务端与客户端共用同一份 gridRows。
  return [...base, ...extras]
    .sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin)
    .map((row, index) => ({ ...row, period: index + 1 }));
}

function toClock(minutes: number) {
  return String(Math.floor(minutes / 60)).padStart(2, "0") + ":" + String(minutes % 60).padStart(2, "0");
}

function intersects(aStart: number, aEnd: number, bStart: number, bEnd: number) {
  return aStart < bEnd && bStart < aEnd;
}

function emptyRanges(): Record<Weekday, BusyRange[]> {
  return WEEKDAYS.reduce((acc, day) => {
    acc[day] = [];
    return acc;
  }, {} as Record<Weekday, BusyRange[]>);
}

function emptyOutOfSemesterDays(): Record<Weekday, boolean> {
  return WEEKDAYS.reduce((acc, day) => {
    acc[day] = false;
    return acc;
  }, {} as Record<Weekday, boolean>);
}

interface GroupScheduleData {
  groupSchedule: SchedulePreset;
  members: MemberBusyContext[];
  privacyByUserId: Record<string, PrivacyLevel>;
}

async function loadAuthorizedGroupSchedule(
  viewerId: string,
  groupId: string,
  selectedUserIds: string[],
  viewWeek: number,
): Promise<GroupScheduleData> {
  const db = getDatabase();
  const [membership] = await db
    .select({
      semesterId: groups.semesterId,
      ownerId: groups.ownerId,
      archivedAt: groups.archivedAt,
      groupScheduleId: semesters.scheduleId,
      groupCustomSchedule: semesters.customSchedule,
      groupStartDate: semesters.startDate,
      groupAcademicYear: semesters.academicYear,
      groupSemester: semesters.semester,
      groupWeekCount: semesters.weekCount,
      groupTimezone: semesters.timezone,
      axisStartDate: groups.startDate,
      axisWeekCount: groups.weekCount,
      axisTimezone: groups.timezone,
      axisSnapshot: groups.scheduleSnapshot,
    })
    .from(groupMembers)
    .innerJoin(groups, eq(groupMembers.groupId, groups.id))
    .innerJoin(semesters, eq(groups.semesterId, semesters.id))
    .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, viewerId)))
    .limit(1);

  if (!membership) throw new HttpError(404, "群组不存在或你不是群组成员");
  if (membership.archivedAt) throw new HttpError(410, "群组已归档，请先在群组页恢复");
  // D1：群组自有时间轴优先；历史群组（列为空）回落「群主覆盖 → 学期行」一次（ADR 0001）
  const ownerOverride = await getUserSemesterSetting(membership.ownerId, membership.groupAcademicYear, membership.groupSemester);
  const axis = resolveGroupAxis(
    {
      startDate: membership.axisStartDate,
      weekCount: membership.axisWeekCount,
      timezone: membership.axisTimezone,
      snapshot: membership.axisSnapshot,
    },
    { startDate: membership.groupStartDate, weekCount: membership.groupWeekCount, timezone: membership.groupTimezone },
    ownerOverride,
  );
  const groupStartDate = axis.startDate;
  const groupWeekCount = axis.weekCount;
  // 查看周由群组学期的实际周数驱动（SCH-02）
  if (viewWeek > groupWeekCount) {
    throw new HttpError(400, `教学周超出本学期范围（1–${groupWeekCount} 周）`);
  }
  // 作息行：快照优先（创建/设置时冻结的行就是权威网格，无论预设还是自定义）；
  // 无快照时按旧行为——custom 群取群主当前行/学期遗留列，其余按预设解析
  const snapshotRows = axis.snapshot?.rows?.length ? axis.snapshot : null;
  let groupSchedule: SchedulePreset;
  if (snapshotRows) {
    groupSchedule = {
      ...getScheduleById(snapshotRows.scheduleId ?? membership.groupScheduleId),
      rows: snapshotRows.rows.map((row, index) => ({ period: index + 1, start: row.start, end: row.end, ...(row.label ? { label: row.label } : {}) })),
    };
  } else if (membership.groupScheduleId === "custom") {
    const ownerRows = await getUserCustomRows(membership.ownerId, membership.groupAcademicYear, membership.groupSemester)
      ?? membership.groupCustomSchedule;
    groupSchedule = ownerRows?.length
      ? scheduleFromSemester({ scheduleId: "custom", customSchedule: ownerRows })
      : getScheduleById(membership.groupScheduleId);
  } else {
    groupSchedule = getScheduleById(membership.groupScheduleId);
  }

  const memberRows = await db
    .select({
      id: users.id,
      nickname: users.nickname,
      email: users.email,
      defaultPrivacyLevel: users.defaultPrivacyLevel,
      userScheduleId: users.scheduleId,
    })
    .from(groupMembers)
    .innerJoin(users, eq(groupMembers.userId, users.id))
    .where(and(eq(groupMembers.groupId, groupId), inArray(groupMembers.userId, selectedUserIds)));

  // 成员各自的开学日/周数覆盖（USER-SEM）：跨校对齐时每位成员按自己的教学历换算
  const memberOverrides = new Map(
    (
      await db
        .select({
          userId: userSemesterSettings.userId,
          startDate: userSemesterSettings.startDate,
          weekCount: userSemesterSettings.weekCount,
        })
        .from(userSemesterSettings)
        .where(and(
          inArray(userSemesterSettings.userId, memberRows.map((member) => member.id)),
          eq(userSemesterSettings.academicYear, membership.groupAcademicYear),
          eq(userSemesterSettings.semester, membership.groupSemester),
        ))
    ).map((row) => [row.userId, row]),
  );

  if (memberRows.length !== new Set(selectedUserIds).size) {
    throw new HttpError(400, "所选成员不属于当前群组");
  }

  const privacyByUserId = Object.fromEntries(
    (
      await db
        .select()
        .from(groupPrivacyOverrides)
        .where(and(eq(groupPrivacyOverrides.groupId, groupId), inArray(groupPrivacyOverrides.userId, selectedUserIds)))
    ).map((override) => [override.userId, override.privacyLevel as PrivacyLevel]),
  );

  // 每位成员各自学校的学期（同学年/同学期名称），课表数据从各自的学期读取
  const members = await Promise.all(
    memberRows.map(async (member) => {
      const preset = getScheduleById(member.userScheduleId);
      // 成员学期按自己学校的作息定位（与群组完整度统计共用 memberSchoolKey 规则，AV-04）
      const [memberSemester] = await db
        .select({
          id: semesters.id,
          startDate: semesters.startDate,
          weekCount: semesters.weekCount,
          scheduleId: semesters.scheduleId,
          academicYear: semesters.academicYear,
          semester: semesters.semester,
        })
        .from(semesters)
        .where(and(
          eq(semesters.school, memberSchoolKey(member.userScheduleId)),
          eq(semesters.academicYear, membership.groupAcademicYear),
          eq(semesters.semester, membership.groupSemester),
        ))
        .limit(1);

      if (!memberSemester) {
        // 成员在该学期没有任何学期行：课表状态未知，不计入有空结论
        return {
          userId: member.id,
          nickname: member.nickname,
          defaultPrivacyLevel: member.defaultPrivacyLevel as PrivacyLevel,
          ranges: emptyRanges(),
          scheduleRows: [],
          state: "unrecorded",
          outOfSemesterDays: emptyOutOfSemesterDays(),
        } satisfies MemberBusyContext;
      }

      const courseRows = await db
        .select({ id: courses.id, name: courses.name, location: courses.location, instructor: courses.instructor })
        .from(courses)
        .where(and(eq(courses.userId, member.id), eq(courses.semesterId, memberSemester.id)));
      const courseById = new Map(courseRows.map((course) => [course.id, course]));
      const meetingRows = courseRows.length
        ? await db.select().from(courseMeetings).where(inArray(courseMeetings.courseId, courseRows.map((course) => course.id)))
        : [];
      const exceptionRows = meetingRows.length
        ? await db
            .select({ courseMeetingId: courseExceptions.courseMeetingId, week: courseExceptions.week })
            .from(courseExceptions)
            .where(and(
              eq(courseExceptions.userId, member.id),
              inArray(courseExceptions.courseMeetingId, meetingRows.map((meeting) => meeting.id)),
            ))
        : [];
      const busyRows = await db
        .select()
        .from(busyBlocks)
        .where(and(eq(busyBlocks.userId, member.id), eq(busyBlocks.semesterId, memberSemester.id)));
      // 未知 ≠ 无课：只有成员录入过数据（课程或忙碌）或显式确认过，才能按已知参与计算
      const [confirmation] = await db
        .select({ userId: semesterConfirmations.userId })
        .from(semesterConfirmations)
        .where(and(eq(semesterConfirmations.userId, member.id), eq(semesterConfirmations.semesterId, memberSemester.id)))
        .limit(1);
      const state: MemberScheduleState = courseRows.length || busyRows.length
        ? "recorded"
        : confirmation
          ? "confirmedEmpty"
          : "unrecorded";

      // 成员自定义作息读其本人名下的网格（SCH-01）；没有则按所选学校预设
      const memberCustomRows = member.userScheduleId === "custom"
        ? await getUserCustomRows(member.id, memberSemester.academicYear, memberSemester.semester)
        : null;
      const memberSchedule: SchedulePreset = memberCustomRows?.length
        ? scheduleFromSemester({ scheduleId: "custom", customSchedule: memberCustomRows })
        : preset;


      // 「不去」按成员自己学期的教学周记录；buildMemberRanges 先把群查看日期
      // 换算成成员教学周，再按周匹配，单周跳过不影响其他周。
      const skipsByMeeting = new Map<string, Set<number>>();
      for (const exception of exceptionRows) {
        const weeks = skipsByMeeting.get(exception.courseMeetingId);
        if (weeks) weeks.add(exception.week);
        else skipsByMeeting.set(exception.courseMeetingId, new Set([exception.week]));
      }

      const memberOverride = memberOverrides.get(member.id);
      const built = buildMemberRanges({
        memberSchedule: memberSchedule,
        memberStartDate: memberOverride?.startDate ?? memberSemester.startDate,
        memberWeekCount: memberOverride?.weekCount ?? memberSemester.weekCount,
        groupStartDate,
        viewWeek,
        meetings: meetingRows.map((meeting) => {
          const course = courseById.get(meeting.courseId);
          return {
            id: meeting.id,
            weekday: meeting.weekday,
            startPeriod: meeting.startPeriod,
            endPeriod: meeting.endPeriod,
            weeks: meeting.weeks,
            courseName: course?.name,
            courseFullLabel: course
              ? [course.name, course.location ?? "", course.instructor ?? ""].filter(Boolean).join(" · ")
              : undefined,
          };
        }),
        busyBlocks: busyRows.map((block) => ({
          weekday: block.weekday,
          startPeriod: block.startPeriod,
          endPeriod: block.endPeriod,
          weeks: block.weeks,
        })),
        skipsByMeeting,
      });

      return {
        userId: member.id,
        nickname: member.nickname,
        defaultPrivacyLevel: member.defaultPrivacyLevel as PrivacyLevel,
        ranges: built.ranges,
        scheduleRows: built.scheduleRows,
        state,
        outOfSemesterDays: built.outOfSemesterDays,
      } satisfies MemberBusyContext;
    }),
  );

  return { groupSchedule, members, privacyByUserId };
}

export async function getGroupAvailability(
  viewerId: string,
  groupId: string,
  week: number,
  selectedUserIds: string[],
) {
  const { groupSchedule, members } = await loadAuthorizedGroupSchedule(viewerId, groupId, selectedUserIds, week);
  const gridRows = buildDisplayGrid(groupSchedule, members);
  // D4：未录入（且未确认无课）的成员按空闲推定参与计算，不再卡住「大家都有空」；
  // unknownCount 继续返回，供 UI 标注「含 N 位未录入」。
  // 整周都落在自己学期之外的成员不按「未录入」解释（SCH-04），不并入这里的计数。
  const unknownCount = members.filter(
    (member) => member.state === "unrecorded" && !WEEKDAYS.every((day) => member.outOfSemesterDays[day]),
  ).length;
  const outsideByDay = {} as Record<Weekday, number>;
  const slots: Record<string, Record<string, { commonFree: boolean; freeCount: number; selectedUsers: number; unknownCount: number; outsideCount: number }>> = {};

  for (const weekday of WEEKDAYS) {
    slots[weekday] = {};
    // SCH-04：当天落在成员自己学期之外的成员不参与共同空闲——既不算忙碌也不推定空闲，
    // 从有空人数的分母里剔除；这是「无法解释」而不是「空闲」。
    const outsideCount = members.filter((member) => member.outOfSemesterDays[weekday]).length;
    outsideByDay[weekday] = outsideCount;
    const participating = members.filter((member) => !member.outOfSemesterDays[weekday]);
    const dayUnknownCount = members.filter(
      (member) => member.state === "unrecorded" && !member.outOfSemesterDays[weekday],
    ).length;
    for (const row of gridRows) {
      const rowStart = row.startMin;
      const rowEnd = row.endMin;
      const freeCount = participating.filter(
        (member) => !member.ranges[weekday].some((range) => intersects(rowStart, rowEnd, range.startMin, range.endMin)),
      ).length;
      slots[weekday][String(row.period)] = {
        commonFree: selectedUserIds.length > 0 && participating.length > 0 && freeCount === participating.length,
        freeCount,
        selectedUsers: selectedUserIds.length,
        unknownCount: dayUnknownCount,
        outsideCount,
      };
    }
  }

  // 共同空档按真实钟点轴计算：当天在其学期内的成员忙碌并集的补集（学期外成员不参与），
  // 网格行之间的午间/课间同样经过检查，不会被相邻空闲格子跨越（AV-02）。
  const axisStart = Math.min(...gridRows.map((row) => row.startMin));
  const axisEnd = Math.max(...gridRows.map((row) => row.endMin));
  const freeIntervals = {} as Record<Weekday, MinuteInterval[]>;
  for (const weekday of WEEKDAYS) {
    const participating = members.filter((member) => !member.outOfSemesterDays[weekday]);
    const busy = participating.flatMap((member) =>
      member.ranges[weekday].map((range) => ({ startMin: range.startMin, endMin: range.endMin })));
    freeIntervals[weekday] = selectedUserIds.length > 0 && participating.length > 0
      ? commonFreeIntervals(busy, axisStart, axisEnd)
      : [];
  }

  return {
    week,
    selectedUsers: selectedUserIds.length,
    unknownCount,
    outsideByDay,
    slots,
    freeIntervals,
    gridRows: gridRows.map((row) => ({ period: row.period, label: row.label, timeText: row.timeText, startMin: row.startMin, endMin: row.endMin })),
  };
}

export async function getGroupAvailabilityDetails(
  viewerId: string,
  groupId: string,
  week: number,
  weekday: Weekday,
  period: number,
  selectedUserIds: string[],
) {
  const { groupSchedule, members, privacyByUserId } = await loadAuthorizedGroupSchedule(
    viewerId,
    groupId,
    selectedUserIds,
    week,
  );
  const gridRows = buildDisplayGrid(groupSchedule, members);
  const row = gridRows[period - 1];
  if (!row) throw new HttpError(400, "节次超出网格范围");
  const rowStart = row.startMin;
  const rowEnd = row.endMin;

  const details = members.map((member) => {
    // SCH-04：该日期不在成员学期内——不参与共同空闲，也不按推定空闲/忙碌解释
    if (member.outOfSemesterDays[weekday]) {
      return { userId: member.userId, nickname: member.nickname, free: false, outside: true, label: "该周不在其学期内" };
    }
    // D4：未录入成员按空闲推定（unknown: true 供 UI 标注「推定有空（未录入）」）
    if (member.state === "unrecorded") {
      return { userId: member.userId, nickname: member.nickname, free: true, unknown: true };
    }
    const busyRange = member.ranges[weekday].find((range) => intersects(rowStart, rowEnd, range.startMin, range.endMin));
    if (!busyRange) return { userId: member.userId, nickname: member.nickname, free: true };
    // 私人忙碌没有标题；课程信息按隐私级别投影（本人始终可见完整信息）
    if (member.userId === viewerId) {
      return { userId: member.userId, nickname: member.nickname, free: false, label: busyRange.courseFullLabel ?? "忙碌" };
    }
    const privacy = privacyByUserId[member.userId] ?? member.defaultPrivacyLevel;
    if (privacy === 0 || !busyRange.courseName) return { userId: member.userId, nickname: member.nickname, free: false, label: "忙碌" };
    return {
      userId: member.userId,
      nickname: member.nickname,
      free: false,
      label: privacy === 1 ? busyRange.courseName : busyRange.courseFullLabel ?? busyRange.courseName,
    };
  });

  // 学期外成员不参与共同空闲：分母只计当天在其学期内的成员
  const participatingDetails = details.filter((detail) => !detail.outside);
  const freeCount = participatingDetails.filter((detail) => detail.free).length;
  const unknownCount = details.filter((detail) => detail.unknown).length;
  const outsideCount = details.filter((detail) => detail.outside).length;
  return {
    week,
    weekday,
    period,
    commonFree: selectedUserIds.length > 0 && participatingDetails.length > 0 && freeCount === participatingDetails.length,
    freeCount,
    selectedUsers: selectedUserIds.length,
    unknownCount,
    outsideCount,
    gridRow: { period: row.period, label: row.label, timeText: row.timeText, startMin: row.startMin, endMin: row.endMin },
    details,
  };
}
