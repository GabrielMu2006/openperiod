"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, ArrowsHorizontal, CaretLeft, CaretRight, Check, Circle, Question, X } from "@phosphor-icons/react";
import { AppShell } from "@/components/app-shell";
import { useDialogBehavior } from "@/components/dialog-behavior";
import { LoadingState } from "@/components/loading-state";
import { ThemedSelect } from "@/components/themed-select";
import { getScheduleById, getScheduleForSemester, periodRangeMinutesIn } from "@/src/config/school-schedules";
import { isBeforeSemesterStart, longMonthDayLabel, monthDayLabel } from "@/src/domain/calendar";
import { buildFreeRuns, formatClock, formatDuration, isRunPast } from "@/src/domain/free-runs";
import { WEEKDAYS, type AvailabilitySlot, type Weekday } from "@/src/domain/schedule";
import { loginPathFor } from "@/src/domain/redirect";

const weekdayLabels: Record<Weekday, string> = {
  monday: "一", tuesday: "二", wednesday: "三", thursday: "四",
  friday: "五", saturday: "六", sunday: "日",
};

interface GroupDTO {
  id: string;
  name: string;
  inviteCode: string;
  role: "OWNER" | "MEMBER";
  privacyLevel: 0 | 1 | 2 | null;
  semester: { academicYear: string; semester: string; currentWeek: number; weekCount: number; startDate: string; timezone: string; scheduleId?: string | null; schedule?: { rows: { start: string; end: string }[] } };
  members: { id: string; nickname: string; courseCount: number; scheduleId?: string | null; scheduleState?: "recorded" | "confirmedEmpty" | "unrecorded" }[];
}

interface GridRowDTO {
  period: number;
  label: string;
  timeText: string;
  startMin: number;
  endMin: number;
}

interface GridResponse {
  week: number;
  selectedUsers: number;
  unknownCount: number;
  /** 每天落在所选成员自己学期之外的人数（SCH-04）；旧响应缺省按 0 处理 */
  outsideByDay?: Record<Weekday, number>;
  gridRows: GridRowDTO[];
  slots: Record<Weekday, Record<string, { commonFree: boolean; freeCount: number; selectedUsers: number; unknownCount: number; outsideCount?: number }>>;
  freeIntervals: Record<Weekday, { startMin: number; endMin: number }[]>;
}

type SlotDetailResponse = AvailabilitySlot & { gridRow: GridRowDTO };
type SelectedSlot = { weekday: Weekday; period: number; slot: SlotDetailResponse };

function Logo() {
  return <span className="logo-mark" aria-hidden="true"><i /><i /></span>;
}

function currentUrlSearchParams() {
  return new URLSearchParams(typeof window === "undefined" ? "" : window.location.search);
}

// 以群组时区为准的「现在」：0=周一 … 6=周日 与分钟数
function weekdayIndexNowIn(timezone: string) {
  const label = new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short" }).format(new Date());
  return ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(label);
}

function minutesNowIn(timezone: string) {
  const text = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
  const [hours, minutes] = text.split(":").map(Number);
  return hours * 60 + minutes;
}

// 日期标签统一走 src/domain/calendar.ts（D2 自然周模型，与服务端共用）
function dateLabel(startDate: string, week: number, weekdayIndex: number) {
  return monthDayLabel(startDate, week, weekdayIndex);
}

function longDateLabel(startDate: string, week: number, weekdayIndex: number) {
  return longMonthDayLabel(startDate, week, weekdayIndex);
}

// 按有空人数占比连续着色：0 人=珊瑚红 → 半数=黄绿 → 全员=薄荷绿。
// 所有比例统一使用深色文字；在最亮的绿色端也保留充足对比度。
function slotHeatStyle(pct: number) {
  const p = Math.min(1, Math.max(0, pct));
  const hue = Math.round(16 + (158 - 16) * p);
  const sat = Math.round(68 + 8 * p);
  const light = Math.round(56 - 10 * p);
  const alpha = 0.4 + 0.45 * p;
  return {
    backgroundColor: `hsla(${hue}, ${sat}%, ${light}%, ${Math.min(0.9, alpha + 0.04).toFixed(2)})`,
    color: "var(--text-primary)",
  };
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch { /* 继续尝试兜底 */ }
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    textarea.remove();
    if (ok) return true;
  } catch { /* 继续尝试兜底 */ }
  // 最后兜底：弹出可全选的输入框，让用户手动复制
  try {
    window.prompt("浏览器未允许自动复制，请全选下面的文字手动复制：", text);
    return true;
  } catch {
    return false;
  }
}

const MIN_MINUTES_OPTIONS = [0, 30, 60, 90, 120];

export function CommonAvailability() {
  const router = useRouter();
  const [groups, setGroups] = useState<GroupDTO[] | null>(null);
  const [viewerWeek, setViewerWeek] = useState<number | null>(null);
  const [activeGroupId, setActiveGroupId] = useState("");
  const [week, setWeek] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [grid, setGrid] = useState<GridResponse | null>(null);
  const [gridLoading, setGridLoading] = useState(true);
  const [selectedSlot, setSelectedSlot] = useState<SelectedSlot | null>(null);
  const [loadingDetail, setLoadingDetail] = useState("");
  const [error, setError] = useState("");
  const [copiedKey, setCopiedKey] = useState("");
  const [viewMode, setViewMode] = useState<"week" | "day">("week");
  const [dayIndex, setDayIndex] = useState<number | null>(null);
  const [swipeHintVisible, setSwipeHintVisible] = useState(true);
  const [membersExpanded, setMembersExpanded] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const gridRef = useRef<HTMLDivElement>(null);
  const gridRequestRef = useRef(0);
  const gridGroupRef = useRef("");
  const [runFilters, setRunFilters] = useState<{ weekdays: Weekday[]; minMinutes: number; daypart: "all" | "day" | "evening" }>({
    weekdays: [...WEEKDAYS], minMinutes: 0, daypart: "all",
  });
  const detailRef = useDialogBehavior(selectedSlot !== null, () => setSelectedSlot(null));

  // 桌面保留周总览；手机首屏直接进入按天视图，用户仍可手动切换。
  useEffect(() => {
    if (window.innerWidth <= 639) setViewMode("day");
  }, []);

  const activeGroup = useMemo(
    () => groups?.find((group) => group.id === activeGroupId) ?? null,
    [activeGroupId, groups],
  );

  function retry() {
    setGroups(null);
    setGrid(null);
    setError("");
    setReloadKey((key) => key + 1);
  }

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/groups", { signal: controller.signal }).then(async (response) => {
      if (response.status === 401) {
        router.replace(loginPathFor(window.location.pathname + window.location.search));
        return;
      }
      if (!response.ok) throw new Error("暂时无法读取群组数据");
      const groupBody = (await response.json()) as { groups: GroupDTO[]; viewerWeek?: number };
      setGroups(groupBody.groups);
      setViewerWeek(typeof groupBody.viewerWeek === "number" ? groupBody.viewerWeek : null);
      if (groupBody.groups.length) {
        // 群组/教学周/成员筛选优先从链接恢复，缺失时回落到当前群组的默认视图
        const params = currentUrlSearchParams();
        const requested = params.get("group");
        const initial = groupBody.groups.find((group) => group.id === requested) ?? groupBody.groups[0];
        setActiveGroupId(initial.id);
        const weekParam = Number(params.get("week"));
        setWeek(Number.isInteger(weekParam) && weekParam >= 1 && weekParam <= initial.semester.weekCount
          ? weekParam
          : initial.semester.currentWeek);
        const usersParam = params.get("users");
        const requestedIds = usersParam
          ? usersParam.split(",").filter((id) => initial.members.some((member) => member.id === id))
          : [];
        setSelectedIds(requestedIds.length ? requestedIds : initial.members.map((member) => member.id));
      }
    }).catch((cause) => {
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      setGroups([]);
      setError(cause instanceof Error ? cause.message : "暂时无法读取群组数据");
    });
    return () => controller.abort();
  }, [router, reloadKey]);

  // 视图状态写入链接：刷新、返回、分享链接都保留当前群组、教学周和成员筛选
  useEffect(() => {
    if (!activeGroup) return;
    const params = currentUrlSearchParams();
    params.set("group", activeGroup.id);
    params.set("week", String(week));
    const allSelected = selectedIds.length === activeGroup.members.length;
    if (allSelected || selectedIds.length === 0) params.delete("users");
    else params.set("users", selectedIds.join(","));
    const query = params.toString();
    window.history.replaceState(null, "", `/${query ? `?${query}` : ""}`);
  }, [activeGroup, week, selectedIds]);

  useEffect(() => {
    if (!activeGroup || selectedIds.length === 0) {
      gridRequestRef.current += 1;
      setGrid(null);
      setGridLoading(false);
      return;
    }
    const controller = new AbortController();
    const requestId = ++gridRequestRef.current;
    if (gridGroupRef.current && gridGroupRef.current !== activeGroup.id) setGrid(null);
    gridGroupRef.current = activeGroup.id;
    setGridLoading(true);
    setError("");
    const query = new URLSearchParams({ week: String(week), users: selectedIds.join(",") });
    fetch(`/api/groups/${activeGroup.id}/availability?${query}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("暂时无法计算共同空闲");
        const nextGrid = (await response.json()) as GridResponse;
        if (requestId === gridRequestRef.current) setGrid(nextGrid);
      })
      .catch((cause) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        if (requestId !== gridRequestRef.current) return;
        setGrid(null);
        setError(cause instanceof Error ? cause.message : "暂时无法计算共同空闲");
      })
      .finally(() => {
        if (requestId === gridRequestRef.current) setGridLoading(false);
      });
    return () => controller.abort();
  }, [activeGroup, selectedIds, week, reloadKey]);

  // 方向键在矩阵里移动焦点：左右换星期，上下换节次
  function onGridKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    const wdi = target.getAttribute?.("data-wdi");
    const period = target.getAttribute?.("data-period");
    if (!wdi || !period) return;
    if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    let w = Number(wdi);
    let p = Number(period);
    if (event.key === "ArrowLeft") w = Math.max(0, w - 1);
    if (event.key === "ArrowRight") w = Math.min(WEEKDAYS.length - 1, w + 1);
    if (event.key === "ArrowUp") p = Math.max(1, p - 1);
    if (event.key === "ArrowDown") p = Math.min(gridRows.length, p + 1);
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-wdi="${w}"][data-period="${p}"]`)?.focus();
  }

  function changeGroup(groupId: string) {
    const group = groups?.find((candidate) => candidate.id === groupId);
    if (!group) return;
    setActiveGroupId(group.id);
    setWeek(group.semester.currentWeek);
    setSelectedIds(group.members.map((member) => member.id));
    setSelectedSlot(null);
  }

  function toggleMember(userId: string) {
    setSelectedIds((current) => current.includes(userId) ? current.filter((id) => id !== userId) : [...current, userId]);
    setSelectedSlot(null);
  }

  async function openDetails(weekday: Weekday, period: number) {
    if (!activeGroup || !selectedIds.length) return;
    const key = `${weekday}-${period}`;
    setLoadingDetail(key);
    const query = new URLSearchParams({ week: String(week), weekday, period: String(period), users: selectedIds.join(",") });
    try {
      const response = await fetch(`/api/groups/${activeGroup.id}/availability/details?${query}`);
      if (!response.ok) throw new Error("暂时无法读取时段详情");
      setSelectedSlot({ weekday, period, slot: (await response.json()) as SlotDetailResponse });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "暂时无法读取时段详情");
    } finally {
      setLoadingDetail("");
    }
  }

  async function copyRunText(key: string, text: string) {
    if (await copyText(text)) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((current) => (current === key ? "" : current)), 2000);
    }
  }

  const noGroups = groups !== null && groups.length === 0 && !error;
  const members = activeGroup?.members ?? [];
  const selectedMembers = members.filter((member) => selectedIds.includes(member.id));
  // 完整度状态由服务端按成员自己学校的学期判定（AV-04）；旧响应无该字段时回落课程数
  const memberState = (member: typeof members[number]) =>
    member.scheduleState ?? (member.courseCount === 0 ? "unrecorded" : "recorded");
  const unrecordedCount = selectedMembers.filter((member) => memberState(member) === "unrecorded").length;
  const isCurrentWeekView = activeGroup !== null && week === activeGroup.semester.currentWeek;
  const todayIndex = activeGroup && isCurrentWeekView ? weekdayIndexNowIn(activeGroup.semester.timezone) : -1;
  const activeDayIdx = dayIndex ?? (todayIndex >= 0 ? todayIndex : 0);
  const schedule = activeGroup?.semester.schedule ?? getScheduleForSemester(activeGroup?.semester);
  // 矩阵、按天、详情和复制统一使用服务端返回的群组钟点网格；加载时回落群组作息。
  const gridRows = grid?.gridRows?.length
    ? grid.gridRows
    : schedule.rows.map((row, index) => {
      const range = periodRangeMinutesIn(schedule, index + 1, index + 1);
      return {
        period: index + 1,
        label: "群组第 " + (index + 1) + " 节",
        timeText: row.start + "–" + row.end,
        startMin: range?.startMin ?? 0,
        endMin: range?.endMin ?? 0,
      };
    });
  const nowMinutes = useMemo(
    () => (activeGroup ? minutesNowIn(activeGroup.semester.timezone) : 0),
    [activeGroup, grid],
  );

  const periodIsPast = useMemo(() => {
    // 当前周更早的星期整列置灰，今天的格子只置灰已结束的节次（T1.4）
    return (weekday: Weekday, period: number) =>
      isRunPast(WEEKDAYS.indexOf(weekday), todayIndex, gridRows[period - 1]?.endMin ?? 0, nowMinutes);
  }, [todayIndex, nowMinutes, gridRows]);

  // 渲染单个格子按钮（周总览与按天视图共用样式与语义）
  function renderSlotButton(weekday: Weekday, weekdayIndex: number, period: number, extraClass = "") {
    const info = grid?.slots[weekday]?.[String(period)];
    const loading = !info;
    const past = periodIsPast(weekday, period);
    const key = `${weekday}-${period}`;
    const detailLoading = loadingDetail === key;
    const pct = info && info.selectedUsers > 0 ? info.freeCount / info.selectedUsers : 0;
    const range = gridRows[period - 1]?.timeText ?? "";
    const timeText = range;
    const unknown = info?.unknownCount ?? 0;
    const outside = info?.outsideCount ?? 0;
    // SCH-04：学期外成员不参与共同空闲；全部所选成员都在学期外时无法给出有空结论
    const stateText = loading
      ? "正在计算"
      : outside > 0 && outside === (info?.selectedUsers ?? 0)
        ? "所选成员这一周都不在其学期内，无法判断"
        : info!.commonFree
          ? unknown
            ? `所有人都有空（含 ${unknown} 位未录入，按空闲推定）`
            : outside
              ? `所有人共同空闲，${outside} 人该周不在其学期内`
              : "所有人共同空闲"
          : `${info!.selectedUsers} 人中 ${info!.freeCount} 人有空${unknown ? `，含 ${unknown} 人未录入（按空闲推定）` : ""}${outside ? `，${outside} 人该周不在其学期内` : ""}`;
    const ariaLabel = `周${weekdayLabels[weekday]}${dateLabel(activeGroup!.semester.startDate, week, weekdayIndex)} ${timeText}，${past ? "已过去，" : ""}${stateText}`;
    return <button
      type="button"
      key={key}
      className={`slot${loading ? " slot-loading" : ""}${detailLoading ? " detail-loading" : ""}${past ? " past" : ""}${extraClass}`}
      style={loading ? undefined : slotHeatStyle(pct)}
      data-wdi={weekdayIndex}
      data-period={period}
      aria-label={`${ariaLabel}${detailLoading ? "，正在读取详情" : ""}`}
      aria-busy={detailLoading}
      disabled={loading || detailLoading}
      onClick={() => openDetails(weekday, period)}
    >
      {loading
        ? <span>…</span>
        : <span className="slot-count" aria-hidden="true">
          {info!.freeCount}/{info!.selectedUsers}
          {info!.commonFree && <b><Check className="ui-icon" weight="bold" /></b>}
        </span>}
    </button>;
  }

  const freeRuns = useMemo(() => {
    if (!grid) return [];
    // 推荐空档排除已过去的时段：当前周更早的星期与今天已结束的区间（T1.4）
    return buildFreeRuns(grid.freeIntervals, (weekday, run) =>
      isRunPast(WEEKDAYS.indexOf(weekday), todayIndex, run.endMin, nowMinutes));
  }, [grid, todayIndex, nowMinutes]);

  const visibleRuns = useMemo(() => freeRuns.filter((run) => {
    if (!runFilters.weekdays.includes(run.weekday)) return false;
    if (runFilters.daypart === "day" && run.startMin >= 18 * 60) return false;
    if (runFilters.daypart === "evening" && run.startMin < 18 * 60) return false;
    return run.endMin - run.startMin >= runFilters.minMinutes;
  }), [freeRuns, runFilters]);

  function toggleRunWeekday(day: Weekday) {
    setRunFilters((current) => {
      const has = current.weekdays.includes(day);
      const weekdays = has ? current.weekdays.filter((item) => item !== day) : [...current.weekdays, day];
      return { ...current, weekdays: WEEKDAYS.filter((item) => weekdays.includes(item)) };
    });
  }

  const slotDetailRow = selectedSlot ? selectedSlot.slot.gridRow ?? gridRows[selectedSlot.period - 1] : null;
  const slotDetailRange = slotDetailRow?.timeText ?? "";
  const slotDetailWeekdayIndex = selectedSlot ? WEEKDAYS.indexOf(selectedSlot.weekday) : -1;

  return (
    <AppShell
      active="availability"
      // 窄屏只保留顶栏：群名与两组周次（群按群组学期、你按你自己的学期）都要可见
      topbarCenter={activeGroup && <span className="group-quick">{activeGroup.name}<small className="group-quick-weeks">群第 {week} 周 · 你的第 {viewerWeek ?? "…"} 周</small></span>}
      sidebarNote={activeGroup && <div className="semester-note"><span />{activeGroup.semester.academicYear} {activeGroup.semester.semester.replace("学期", "")}<br /><small>群第 {week} 周 · 你的第 {viewerWeek ?? "…"} 周</small></div>}
    >
      <div className="page-heading"><div><p className="eyebrow">COMMON AVAILABILITY</p><h1>共同空闲</h1></div><p>找到所有人都能赴约的课间空档。</p></div>
      {error && <div className="page-error" role="alert">{error}<button type="button" onClick={retry}>重试</button></div>}

      {groups === null ? (
        <section className="workspace loading-panel" aria-label="正在加载"><LoadingState label="正在加载群组与共同空闲…" /></section>
      ) : noGroups ? (
        <section className="workspace empty-state"><Logo /><h2>还没有群组</h2><p>创建一个群组，或者输入朋友发来的邀请码。还没有录入课表的话，可以先去「我的课表」选学校、导入或确认无课。</p><div className="empty-actions"><a className="primary-action" href="/groups/new">创建群组</a><a href="/join">加入群组</a><a href="/schedule">先去录入课表</a></div></section>
      ) : activeGroup ? (
        <section className="workspace" aria-label="共同空闲课表">
          <div className="controls">
            <label className="group-control"><span>群组</span><ThemedSelect value={activeGroup.id} ariaLabel="选择群组" groups={[{ options: groups.map((group) => ({ value: group.id, label: `${group.name} · ${group.members.length} 人` })) }]} onChange={changeGroup} /></label>
            <div className="week-control" aria-label="教学周"><span>教学周</span><div>
              <button type="button" className="icon-button" disabled={week === 1} onClick={() => setWeek((value) => Math.max(1, value - 1))} aria-label="上一周"><CaretLeft className="ui-icon" weight="bold" /></button>
              <ThemedSelect className="week-select" value={String(week)} ariaLabel="选择教学周" groups={[{ options: Array.from({ length: activeGroup.semester.weekCount }, (_, index) => index + 1).map((value) => ({ value: String(value), label: `第 ${value} 周${value === activeGroup.semester.currentWeek ? "（本周）" : ""}` })) }]} onChange={(next) => setWeek(Number(next))} />
              <button type="button" className="icon-button" disabled={week === activeGroup.semester.weekCount} onClick={() => setWeek((value) => Math.min(activeGroup.semester.weekCount, value + 1))} aria-label="下一周"><CaretRight className="ui-icon" weight="bold" /></button>
              {week !== activeGroup.semester.currentWeek && <button type="button" className="back-to-now" onClick={() => setWeek(activeGroup.semester.currentWeek)}>回到本周</button>}
            </div></div>
          </div>

          <div className="member-bar">
            <div className="member-bar-head">
              <div><strong>参与成员</strong><span>已选择 {selectedIds.length} / {members.length} 人</span></div>
              <button type="button" className="members-toggle" aria-pressed={selectedIds.length === members.length} onClick={() => setSelectedIds(selectedIds.length === members.length ? [] : members.map((member) => member.id))}>{selectedIds.length === members.length ? "取消全选" : "全选"}</button>
            </div>
            <div className="member-chips">{(members.length > 6 && !membersExpanded ? members.slice(0, 5) : members).map((member) => {
              const selected = selectedIds.includes(member.id);
              const state = memberState(member);
              return <button type="button" className={selected ? "selected" : ""} aria-pressed={selected} title={state === "unrecorded" ? "该成员尚未录入课表，按「空闲（推定）」参与计算" : state === "confirmedEmpty" ? "该成员已确认本学期无课，按有空参与" : undefined} onClick={() => toggleMember(member.id)} key={member.id}>{selected && <span><Check className="ui-icon" weight="bold" /></span>}{member.nickname}{member.scheduleId && member.scheduleId !== "pku" && <em className="chip-flag">{member.scheduleId === "custom" ? "自定义" : getScheduleById(member.scheduleId).school}</em>}{state === "unrecorded" && <em className="chip-flag">未录</em>}{state === "confirmedEmpty" && <em className="chip-flag">无课</em>}</button>;
            })}{members.length > 6 && <button type="button" className="members-toggle" aria-expanded={membersExpanded} onClick={() => setMembersExpanded((value) => !value)}>{membersExpanded ? "收起" : `全部 ${members.length} 人`}</button>}</div>
          </div>

          {selectedIds.length === 0 ? <div className="empty-state"><Logo /><h2>请选择至少一位成员</h2><p>选择成员后，这里会立即显示共同空闲。</p></div> : <div className={`availability-results${gridLoading ? " is-updating" : ""}`} aria-busy={gridLoading}>
            {gridLoading && <div className="update-status" role="status" aria-live="polite" aria-atomic="true"><span className="update-status-track" aria-hidden="true"><i /></span>正在更新共同空闲…</div>}
            <section className="timetable-wrap" aria-labelledby="availability-matrix-title">
              <div className="matrix-head">
                <div className="matrix-heading"><h2 id="availability-matrix-title">整周分布</h2><p>比较其他时段，点击任一格查看成员状态。</p></div>
                <div className="mode-control" role="group" aria-label="查看模式"><span>查看方式</span><div className="mode-toggle">
                  <button type="button" className={viewMode === "week" ? "on" : ""} aria-pressed={viewMode === "week"} onClick={() => setViewMode("week")}>周总览</button>
                  <button type="button" className={viewMode === "day" ? "on" : ""} aria-pressed={viewMode === "day"} onClick={() => setViewMode("day")}>按天</button>
                </div></div>
              </div>
              <div className="legend"><span className="ramp" aria-hidden="true"><i className="ramp-bar" /><em>没人有空</em><ArrowRight className="ui-icon" weight="bold" /><em>全部有空</em></span><small>颜色表示空闲比例，格内显示人数</small></div>
              {viewMode === "week" ? (
                <div className="grid-scroller" onScroll={(event) => { if (swipeHintVisible && event.currentTarget.scrollLeft > 12) setSwipeHintVisible(false); }}>
                  <div className="timetable-grid" ref={gridRef} onKeyDown={onGridKeyDown}>
                    <div className="corner">时间</div>
                    {WEEKDAYS.map((day, index) => (
                      <div className={`day-heading${index === todayIndex ? " today" : ""}`} key={day}>
                        <strong>周{weekdayLabels[day]}</strong>
                        <small>{dateLabel(activeGroup.semester.startDate, week, index)}{index === todayIndex ? " · 今天" : isBeforeSemesterStart(activeGroup.semester.startDate, week, index) ? " · 未开学" : ""}</small>
                      </div>
                    ))}
                    {gridRows.map((row) => {
                      const [start, end] = row.timeText.split("–");
                      return [
                        <div className="period" key={"period-" + row.period}><strong>{start}</strong><small className="period-time">–{end}</small></div>,
                        ...WEEKDAYS.map((weekday, weekdayIndex) => renderSlotButton(weekday, weekdayIndex, row.period)),
                      ];
                    })}
                  </div>
                  <span className={`swipe-hint${swipeHintVisible ? "" : " gone"}`} aria-hidden="true"><ArrowsHorizontal className="ui-icon" weight="bold" />表格可左右滑动</span>
                </div>
              ) : (
                <div className="day-view">
                  <div className="day-chips" role="group" aria-label="选择星期">
                    {WEEKDAYS.map((day, index) => (
                      <button type="button" key={day} className={index === activeDayIdx ? "on" : ""} aria-pressed={index === activeDayIdx} onClick={() => setDayIndex(index)}>
                        周{weekdayLabels[day]}<small>{dateLabel(activeGroup.semester.startDate, week, index)}{index === todayIndex ? " · 今天" : isBeforeSemesterStart(activeGroup.semester.startDate, week, index) ? " · 未开学" : ""}</small>
                      </button>
                    ))}
                  </div>
                  <ul className="day-slots">
                    {gridRows.map((gridRow) => {
                      const period = gridRow.period;
                      const weekday = WEEKDAYS[activeDayIdx];
                      return <li key={period}>
                        <div className="day-slot-time"><strong>{gridRow.timeText}</strong><small>{gridRow.label || "钟点时段"}</small></div>
                        {renderSlotButton(weekday, activeDayIdx, period, " day-slot")}
                      </li>;
                    })}
                  </ul>
                </div>
              )}
              {grid && unrecordedCount > 0 && <p className="completeness-note">含 {unrecordedCount} 位未录入成员：TA 们按「空闲（推定）」参与计算，结论存在不确定性，可取消勾选以排除。</p>}
            </section>

            {grid && (
              <section className="free-runs" aria-labelledby="free-runs-title">
                <div className="free-runs-head">
                  <div className="free-runs-heading">
                    <div><h2 id="free-runs-title">推荐空档</h2><p>从本周结果中整理，可直接筛选并复制时间。</p></div>
                    <span>{visibleRuns.length} 段</span>
                    {grid.unknownCount > 0 && <small className="runs-caveat">含 {grid.unknownCount} 位未录入成员（按空闲推定）</small>}
                  </div>
                  <div className="free-runs-filters">
                    <div className="run-day-chips" role="group" aria-label="按星期筛选">
                      {WEEKDAYS.map((day) => {
                        const on = runFilters.weekdays.includes(day);
                        return <button type="button" key={day} className={on ? "on" : ""} aria-pressed={on} onClick={() => toggleRunWeekday(day)}>周{weekdayLabels[day]}</button>;
                      })}
                    </div>
                    <ThemedSelect className="run-min" value={String(runFilters.minMinutes)} ariaLabel="最短时长" groups={[{ options: MIN_MINUTES_OPTIONS.map((minutes) => ({ value: String(minutes), label: minutes === 0 ? "任意时长" : `≥ ${minutes} 分钟` })) }]} onChange={(next) => setRunFilters((current) => ({ ...current, minMinutes: Number(next) }))} />
                    <ThemedSelect className="run-daypart" value={runFilters.daypart} ariaLabel="白天或晚间" groups={[{ options: [{ value: "all", label: "全天" }, { value: "day", label: "白天（18 点前开始）" }, { value: "evening", label: "晚间（18 点后开始）" }] }]} onChange={(next) => setRunFilters((current) => ({ ...current, daypart: next as "all" | "day" | "evening" }))} />
                  </div>
                </div>
                {visibleRuns.length === 0 ? (
                  <p className="runs-empty">这一周没有符合筛选条件的共同空档。</p>
                ) : (
                  <ul className="free-run-list">
                    {visibleRuns.map((run) => {
                      const weekdayIndex = WEEKDAYS.indexOf(run.weekday);
                      const range = `${formatClock(run.startMin)}–${formatClock(run.endMin)}`;
                      // 两端恰好对齐服务端网格时提示对齐；所有展示、筛选与复制仍以实际钟点为准。
                      const startRow = gridRows.find((row) => row.startMin === run.startMin);
                      const endRow = gridRows.find((row) => row.endMin === run.endMin);
                      const runKey = `${run.weekday}-${run.startMin}`;
                      const outsideCount = grid.outsideByDay?.[run.weekday] ?? 0;
                      const claim = grid.unknownCount > 0
                        ? `所有人都有空（含 ${grid.unknownCount} 位未录入，按空闲推定）`
                        : "大家都有空";
                      // SCH-04：该天有成员不在其学期内时，空档结论对这些成员不成立，必须写明
                      const outsideClaim = outsideCount > 0 ? `，${outsideCount} 人该周不在其学期内、未计入` : "";
                      const copyLabel = `${longDateLabel(activeGroup.semester.startDate, week, weekdayIndex)}（周${weekdayLabels[run.weekday]}）${range} ${claim}${outsideClaim} · 来自课隙 OpenPeriod`;
                      return <li key={runKey}>
                        <div className="run-date"><strong>{dateLabel(activeGroup.semester.startDate, week, weekdayIndex)}（周{weekdayLabels[run.weekday]}）</strong><small>{startRow && endRow ? "与显示网格对齐" : "按实际钟点"}{outsideCount > 0 ? ` · ${outsideCount} 人该周不在其学期内` : ""}</small></div>
                        <div className="run-time"><span>{range}</span><em>{formatDuration(run.endMin - run.startMin)}</em></div>
                        <button type="button" className="run-copy" onClick={() => copyRunText(runKey, copyLabel)}>{copiedKey === runKey && <Check className="ui-icon" weight="bold" />} {copiedKey === runKey ? "已复制" : "复制时间"}</button>
                      </li>;
                    })}
                  </ul>
                )}
              </section>
            )}
          </div>}
        </section>
      ) : null}

      {selectedSlot && <div className="detail-backdrop" role="presentation" onMouseDown={() => setSelectedSlot(null)}>
        <section ref={detailRef} tabIndex={-1} className="slot-detail" role="dialog" aria-modal="true" aria-labelledby="slot-title" onMouseDown={(event) => event.stopPropagation()}>
          <button className="detail-close icon-button" type="button" onClick={() => setSelectedSlot(null)} aria-label="关闭"><X className="ui-icon" weight="bold" /></button>
          <p className="eyebrow">SLOT DETAIL</p>
          <h2 id="slot-title">周{weekdayLabels[selectedSlot.weekday]} · {slotDetailRange || "钟点时段"}</h2>
          {activeGroup && <p className="detail-meta">{longDateLabel(activeGroup.semester.startDate, week, slotDetailWeekdayIndex)}（周{weekdayLabels[selectedSlot.weekday]}）{slotDetailRow?.label ? ` · ${slotDetailRow.label}` : ""}</p>}
          <div className={selectedSlot.slot.commonFree ? "detail-summary free" : "detail-summary"}><strong>{selectedSlot.slot.freeCount} / {selectedSlot.slot.selectedUsers}</strong><span>{selectedSlot.slot.commonFree ? (selectedSlot.slot.unknownCount ? "全部有空（含未录入推定）" : "全部有空") : `人有空${selectedSlot.slot.unknownCount ? ` · 含 ${selectedSlot.slot.unknownCount} 人未录入（按空闲推定）` : ""}${selectedSlot.slot.outsideCount ? ` · ${selectedSlot.slot.outsideCount} 人该周不在其学期内` : ""}`}</span></div>
          {unrecordedCount > 0 && <p className="detail-note">含 {unrecordedCount} 位未录入成员：TA 们按「空闲（推定）」参与计算，结论存在不确定性。</p>}
          <ul>{selectedSlot.slot.details.map((detail) => <li key={detail.userId}><span className={detail.outside ? "status-unknown" : detail.unknown ? "status-unknown" : detail.free ? "status-free" : "status-busy"}>{detail.outside ? <Question className="ui-icon" weight="bold" /> : detail.unknown ? <Question className="ui-icon" weight="bold" /> : detail.free ? <Check className="ui-icon" weight="bold" /> : <Circle className="ui-icon" weight="fill" />}</span><strong>{detail.nickname}</strong><small>{detail.outside ? "该周不在其学期内，未计入共同空闲" : detail.unknown ? "推定有空（未录入）" : detail.free ? "空闲" : detail.label}</small></li>)}</ul>
          <div className="detail-actions"><button type="button" className="copy-time" onClick={() => copyRunText(`detail-${selectedSlot.weekday}-${selectedSlot.period}`, `${longDateLabel(activeGroup!.semester.startDate, week, slotDetailWeekdayIndex)}（周${weekdayLabels[selectedSlot.weekday]}）${slotDetailRange}，${selectedSlot.slot.freeCount}/${selectedSlot.slot.selectedUsers} 人有空${selectedSlot.slot.unknownCount ? `（另有 ${selectedSlot.slot.unknownCount} 人待确认）` : ""} · 来自课隙 OpenPeriod`)}>{copiedKey === `detail-${selectedSlot.weekday}-${selectedSlot.period}` && <Check className="ui-icon" weight="bold" />} {copiedKey === `detail-${selectedSlot.weekday}-${selectedSlot.period}` ? "已复制" : "复制时间信息"}</button></div>
          <p className="privacy-hint">私人忙碌标题与“本周不去”状态不会对其他成员公开。</p>
        </section>
      </div>}
    </AppShell>
  );
}
