"use client";

import { useMemo, useState } from "react";
import { weekOneMonday } from "@/src/domain/calendar";

export interface TimeAxisRowDraft { start: string; end: string; label?: string }

interface GroupTimeAxisInitial {
  startDate: string;
  weekCount: number;
  timezone: string;
  rows: { start: string; end: string; label?: string }[];
}

// D1（T2.4）：群主修改群组时间轴的唯一入口。带影响预览与二次确认；
// 服务端（PUT /api/groups/:id/time-axis）再次校验并做群主鉴权。
// 时区目前固定北京时间：周次换算（getTeachingWeekForStart）只按 +08:00 计算，
// 提供其他时区选项会保存一个不生效的值，误导群成员。
const FIXED_TIMEZONE = "Asia/Shanghai";

export function GroupTimeAxisForm({ groupId, initial, onSaved }: {
  groupId: string;
  initial: GroupTimeAxisInitial;
  onSaved(): void;
}) {
  const [startDate, setStartDate] = useState(initial.startDate);
  const [weekCount, setWeekCount] = useState(String(initial.weekCount));
  const [rows, setRows] = useState<TimeAxisRowDraft[]>(initial.rows.map((row) => ({ ...row })));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  const dateValid = /^\d{4}-\d{2}-\d{2}$/.test(startDate) && !Number.isNaN(Date.parse(`${startDate}T00:00:00Z`));
  const weekCountValid = /^\d+$/.test(weekCount) && Number(weekCount) >= 1 && Number(weekCount) <= 52;
  const rowsValid = rows.length >= 1 && rows.every((row) => /^\d{2}:\d{2}$/.test(row.start) && /^\d{2}:\d{2}$/.test(row.end));
  const valid = dateValid && weekCountValid && rowsValid;

  const dirty = startDate !== initial.startDate
    || Number(weekCount) !== initial.weekCount
    || initial.timezone !== FIXED_TIMEZONE
    || JSON.stringify(rows) !== JSON.stringify(initial.rows);

  // 影响预览：第 1 周按包含开学日的自然周（D2），开学日前的周一/周二标「未开学」
  const preview = useMemo(() => {
    const monday = weekOneMonday(startDate);
    if (monday === null || !weekCountValid) return null;
    const date = new Date(monday);
    return `第 1 周从 ${date.getUTCMonth() + 1} 月 ${date.getUTCDate()} 日（周一）开始，共 ${Number(weekCount)} 周。`;
  }, [startDate, weekCount, weekCountValid]);

  function updateRow(index: number, patch: Partial<TimeAxisRowDraft>) {
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  async function save() {
    if (!valid || pending) return;
    const message = `确认修改这个群组的时间轴？\n${preview ?? ""}\n所有成员的共同空闲周次都会按新时间轴计算，此操作只影响这个群组。`;
    if (!window.confirm(message)) return;
    setPending(true);
    setError("");
    try {
      const response = await fetch(`/api/groups/${groupId}/time-axis`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ startDate, weekCount: Number(weekCount), timezone: FIXED_TIMEZONE, rows }),
      });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "保存失败");
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存失败");
      setPending(false);
    }
  }

  return <div className="group-time-axis">
    <h3>群组时间轴</h3>
    <p className="axis-note">共同空闲按这份时间轴换算周次。修改只影响这个群组，不影响你个人的学期设置。</p>
    <div className="axis-grid">
      <label>开学日<input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} /></label>
      <label>周数<input type="number" min={1} max={52} value={weekCount} onChange={(event) => setWeekCount(event.target.value)} /></label>
      <label>时区<span className="axis-timezone">北京时间（Asia/Shanghai）</span></label>
    </div>
    <p className="axis-note">目前只支持北京时间；周次和「今天」都按北京时间计算。</p>
    <div className="axis-rows">
      {rows.map((row, index) => <div className="axis-row" key={index}>
        <span>第 {index + 1} 节</span>
        <input type="time" aria-label={`第 ${index + 1} 节开始`} value={row.start} onChange={(event) => updateRow(index, { start: event.target.value })} />
        <input type="time" aria-label={`第 ${index + 1} 节结束`} value={row.end} onChange={(event) => updateRow(index, { end: event.target.value })} />
        <button type="button" className="icon-button" aria-label={`删除第 ${index + 1} 节`} disabled={rows.length <= 1} onClick={() => setRows((current) => current.filter((_, i) => i !== index))}>删除</button>
      </div>)}
      <button type="button" onClick={() => setRows((current) => [...current, { start: "", end: "" }])}>添加下一节</button>
    </div>
    {preview && <p className="axis-preview">{preview}</p>}
    {!valid && <p className="field-error">请检查日期、周数和每节的起止时间</p>}
    {error && <p className="field-error" role="alert">{error}</p>}
    <button type="button" className="editor-save" disabled={!valid || !dirty || pending} onClick={save}>{pending ? "保存中…" : "保存群组时间轴"}</button>
  </div>;
}
