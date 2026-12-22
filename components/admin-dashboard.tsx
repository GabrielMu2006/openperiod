"use client";

import { findPresetBySchoolName, getScheduleById, listSchedulePresets } from "@/src/config/school-schedules";
import { ThemedSelect } from "@/components/themed-select";
import { useCallback, useMemo, useState } from "react";

type AdminAccount = {
  id: string;
  email: string;
  nickname: string;
  scheduleId?: string | null;
  placeholder: boolean;
  verified: boolean;
  privacy: number;
  courseCount: number;
  groupCount: number;
  createdAt: string;
};

type AdminGroup = {
  id: string;
  name: string;
  inviteCode: string;
  archivedAt: string | null;
  ownerNickname: string | null;
  ownerEmail: string | null;
  memberCount: number;
  createdAt: string;
};

type AdminFeedback = {
  id: string;
  content: string;
  page: string | null;
  userAgent: string | null;
  handled: boolean;
  reply: string | null;
  handledAt: string | null;
  acknowledgedAt: string | null;
  createdAt: string;
  nickname: string | null;
  email: string | null;
};

type FeedbackList = { total: number; unhandled: number; truncated: boolean; items: AdminFeedback[] };

type AdminSubmission = {
  id: string;
  schoolName: string;
  scheduleRows: { start: string; end: string }[];
  status: "pending" | "approved" | "rejected" | "released";
  reviewNote: string | null;
  createdAt: string;
  nickname: string | null;
  email: string | null;
};

type SubmissionList = { total: number; pending: number; items: AdminSubmission[] };

const submissionStatusLabels: Record<AdminSubmission["status"], string> = {
  pending: "待审核",
  approved: "已通过（待收录迁移）",
  rejected: "已拒绝",
  released: "已收录并迁移",
};

type Overview = {
  generatedAt: string;
  accounts: { total: number; truncated: boolean; items: AdminAccount[] };
  groups: { total: number; truncated: boolean; items: AdminGroup[] };
};

const privacyLabels: Record<number, string> = { 0: "仅忙/闲", 1: "课程名称", 2: "完整课程" };

function schoolNameOf(scheduleId: string | null | undefined) {
  if (!scheduleId) return "未设置";
  const preset = getScheduleById(scheduleId);
  if (preset.id !== scheduleId) return "未设置";
  return preset.school + (preset.variant ? "（" + preset.variant + "）" : "");
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function includes(haystack: string | null, needle: string) {
  return (haystack ?? "").toLowerCase().includes(needle);
}

export function AdminDashboard() {
  const [keyInput, setKeyInput] = useState("");
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [data, setData] = useState<Overview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [accountQuery, setAccountQuery] = useState("");
  const [groupQuery, setGroupQuery] = useState("");
  const [feedbackList, setFeedbackList] = useState<FeedbackList | null>(null);
  const [feedbackPendingId, setFeedbackPendingId] = useState("");
  const [submissionList, setSubmissionList] = useState<SubmissionList | null>(null);
  const [submissionPendingId, setSubmissionPendingId] = useState("");
  // 候选操作失败的原因显示在该候选的操作按钮下方：「学校候选」在页面最底部，
  // 只画在页首的错误对正在点按钮的人不可见，看起来就像点了没反应
  const [submissionError, setSubmissionError] = useState<{ id: string; message: string } | null>(null);
  const [releasePresetId, setReleasePresetId] = useState<Record<string, string>>({});
  const [schoolFilter, setSchoolFilter] = useState("all");

  const load = useCallback(async (key: string) => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/admin/overview", { headers: { "x-admin-key": key }, cache: "no-store" });
      if (response.status === 401) {
        setError("管理密钥不正确，或服务器尚未配置 ADMIN_KEY 环境变量。");
        return false;
      }
      if (!response.ok) {
        setError(`加载失败（${response.status}），请稍后重试。`);
        return false;
      }
      setData((await response.json()) as Overview);
      return true;
    } catch {
      setError("网络错误，请检查连接后重试。");
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  const loadFeedback = useCallback(async (key: string) => {
    try {
      const response = await fetch("/api/admin/feedback", { headers: { "x-admin-key": key }, cache: "no-store" });
      if (!response.ok) return;
      setFeedbackList((await response.json()) as FeedbackList);
    } catch {
      /* 反馈列表加载失败不打断主视图 */
    }
  }, []);

  const loadSubmissions = useCallback(async (key: string) => {
    try {
      const response = await fetch("/api/admin/school-submissions", { headers: { "x-admin-key": key }, cache: "no-store" });
      if (!response.ok) return;
      setSubmissionList((await response.json()) as SubmissionList);
    } catch {
      /* 候选列表加载失败不打断主视图 */
    }
  }, []);

  const submissionAction = useCallback(async (id: string, body: { action: "approve" | "reject"; note?: string } | { action: "release"; presetId: string }) => {
    if (!savedKey) return;
    setSubmissionPendingId(id);
    setSubmissionError(null);
    try {
      const response = await fetch(`/api/admin/school-submissions/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json", "x-admin-key": savedKey },
        body: JSON.stringify(body),
      });
      const payload = (await response.json()) as { error?: string; released?: unknown };
      if (!response.ok) {
        setSubmissionError({ id, message: payload.error ?? "操作失败，请稍后重试。" });
        return;
      }
      await loadSubmissions(savedKey);
      if (body.action === "release") {
        window.alert(`迁移完成，已切换到预设「${body.presetId}」。`);
      }
    } catch {
      setSubmissionError({ id, message: "网络错误，请检查连接后重试。" });
    } finally {
      setSubmissionPendingId("");
    }
  }, [savedKey, loadSubmissions]);

  const markHandled = useCallback(async (id: string, handled: boolean, reply?: string) => {
    if (!savedKey) return;
    setFeedbackPendingId(id);
    try {
      const response = await fetch("/api/admin/feedback", {
        method: "PATCH",
        headers: { "content-type": "application/json", "x-admin-key": savedKey },
        body: JSON.stringify({ id, handled, ...(handled ? { reply } : {}) }),
      });
      if (response.ok) {
        setFeedbackList((current) => current ? {
          ...current,
          unhandled: current.unhandled + (handled ? -1 : 1),
          items: current.items.map((item) => item.id === id ? {
            ...item,
            handled,
            reply: handled ? (reply?.trim() || null) : item.reply,
            handledAt: handled ? new Date().toISOString() : null,
          } : item),
        } : current);
      }
    } finally {
      setFeedbackPendingId("");
    }
  }, [savedKey]);

  // 密钥只保存在内存里：刷新或关闭标签页后需要重新输入，不落 sessionStorage/localStorage，
  // 避免脚本或他人借用浏览器时能直接读出全站管理凭据。
  async function submit() {
    const trimmed = keyInput.trim();
    if (!trimmed) return;
    if (await load(trimmed)) {
      setSavedKey(trimmed);
      setKeyInput("");
      void loadFeedback(trimmed);
      void loadSubmissions(trimmed);
    }
  }

  function signOut() {
    setSavedKey(null);
    setData(null);
    setError(null);
    setSubmissionError(null);
  }

  const accounts = data?.accounts;
  const groupsList = data?.groups;

  const filteredAccounts = useMemo(() => {
    if (!accounts) return [];
    const needle = accountQuery.trim().toLowerCase();
    return accounts.items.filter((item) => {
      if (schoolFilter !== "all") {
        const school = item.scheduleId ?? "";
        if (schoolFilter === "__unset__" ? school !== "" : school !== schoolFilter) return false;
      }
      if (!needle) return true;
      return includes(item.email, needle) || includes(item.nickname, needle);
    });
  }, [accounts, accountQuery, schoolFilter]);

  const filteredGroups = useMemo(() => {
    if (!groupsList) return [];
    const needle = groupQuery.trim().toLowerCase();
    if (!needle) return groupsList.items;
    return groupsList.items.filter((item) => includes(item.name, needle) || includes(item.ownerNickname, needle) || includes(item.ownerEmail, needle));
  }, [groupsList, groupQuery]);

  if (!savedKey) {
    return (
      <main className="admin-shell admin-gate">
        <p className="eyebrow">ADMIN</p>
        <h1>站点管理</h1>
        <p className="admin-note">此页面仅限项目所有者使用，输入管理密钥查看全站账号与群组（只读）。</p>
        <form
          className="admin-key-form"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <input
            type="password"
            value={keyInput}
            onChange={(event) => setKeyInput(event.target.value)}
            placeholder="管理密钥（ADMIN_KEY）"
            aria-label="管理密钥"
            autoComplete="off"
          />
          <button type="submit" disabled={busy || !keyInput.trim()}>
            {busy ? "验证中…" : "进入"}
          </button>
        </form>
        {error && <p className="admin-error" role="alert">{error}</p>}
      </main>
    );
  }

  return (
    <main className="admin-shell">
      <header className="admin-header">
        <div>
          <p className="eyebrow">ADMIN</p>
          <h1>站点管理</h1>
        </div>
        <div className="admin-header-actions">
          <span className="admin-badge">只读</span>
          <button type="button" onClick={() => { void load(savedKey); void loadFeedback(savedKey); void loadSubmissions(savedKey); }} disabled={busy}>
            {busy ? "刷新中…" : "刷新"}
          </button>
          <button type="button" className="admin-quiet" onClick={signOut}>
            退出
          </button>
        </div>
      </header>
      {error && <p className="admin-error" role="alert">{error}</p>}

      {data === null ? (
        <p className="admin-note" role="status" aria-live="polite" aria-busy="true">正在加载…</p>
      ) : (
        <>
          <p className="admin-note">
            数据生成于 {formatTime(data.generatedAt)}
            {(accounts?.truncated || groupsList?.truncated) && "（各表最多显示 500 条）"}。
          </p>
          <div className="admin-stats">
            <div><strong>{accounts?.total ?? 0}</strong><span>账号总数</span></div>
            <div><strong>{accounts?.items.filter((item) => item.verified).length ?? 0}</strong><span>已验证邮箱</span></div>
            <div><strong>{accounts?.items.filter((item) => item.placeholder).length ?? 0}</strong><span>未设昵称</span></div>
            <div><strong>{accounts?.items.filter((item) => item.courseCount > 0).length ?? 0}</strong><span>已录课表</span></div>
            <div><strong>{groupsList?.total ?? 0}</strong><span>群组总数</span></div>
            <div><strong>{feedbackList?.unhandled ?? 0}</strong><span>未处理反馈</span></div>
            <div><strong>{submissionList?.pending ?? 0}</strong><span>待审核学校候选</span></div>
          </div>

          <section className="admin-card" aria-labelledby="admin-accounts">
            <div className="admin-card-head">
              <h2 id="admin-accounts">全部账号（{accounts?.total ?? 0}）</h2>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <div style={{ minWidth: 170 }}>
                <ThemedSelect
                  searchable
                  value={schoolFilter}
                  ariaLabel="按学校筛选"
                  placeholder="全部学校"
                  groups={[
                    { label: "筛选", options: [{ value: "all", label: "全部学校" }, { value: "__unset__", label: "未设置学校" }] },
                    { label: "学校", options: listSchedulePresets().map((preset) => ({ value: preset.id, label: preset.school + (preset.variant ? "（" + preset.variant + "）" : "") })) },
                  ]}
                  onChange={setSchoolFilter}
                />
              </div>
              <input type="search" value={accountQuery} onChange={(event) => setAccountQuery(event.target.value)} placeholder="搜索邮箱或昵称" aria-label="搜索账号" />
              </div>
            </div>
            {filteredAccounts.length === 0 ? (
              <p className="admin-note">{accountQuery ? "没有匹配的账号。" : "还没有任何账号。"}</p>
            ) : (
              <div className="admin-table-scroll">
                <table className="admin-table">
                  <thead>
                    <tr><th>邮箱</th><th>昵称</th><th>学校</th><th>邮箱验证</th><th>默认隐私</th><th>课程</th><th>群组</th><th>注册时间</th><th>内部 ID</th></tr>
                  </thead>
                  <tbody>
                    {filteredAccounts.map((item) => (
                      <tr key={item.id}>
                        <td>{item.email}</td>
                        <td>{item.nickname}{item.placeholder && <em className="admin-flag">占位</em>}</td>
                        <td>{item.scheduleId ? schoolNameOf(item.scheduleId) : "未设置"}</td>
                        <td>{item.verified ? "已验证" : "未验证"}</td>
                        <td>{privacyLabels[item.privacy] ?? item.privacy}</td>
                        <td>{item.courseCount}</td>
                        <td>{item.groupCount}</td>
                        <td>{formatTime(item.createdAt)}</td>
                        <td className="admin-mono" title={item.id}>{item.id.slice(0, 8)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="admin-card" aria-labelledby="admin-groups">
            <div className="admin-card-head">
              <h2 id="admin-groups">全部群组（{groupsList?.total ?? 0}）</h2>
              <input type="search" value={groupQuery} onChange={(event) => setGroupQuery(event.target.value)} placeholder="搜索群名或群主" aria-label="搜索群组" />
            </div>
            {filteredGroups.length === 0 ? (
              <p className="admin-note">{groupQuery ? "没有匹配的群组。" : "还没有任何群组。"}</p>
            ) : (
              <div className="admin-table-scroll">
                <table className="admin-table">
                  <thead>
                    <tr><th>群组名</th><th>状态</th><th>邀请码</th><th>群主</th><th>成员</th><th>创建时间</th><th>内部 ID</th></tr>
                  </thead>
                  <tbody>
                    {filteredGroups.map((item) => (
                      <tr key={item.id}>
                        <td>{item.name}</td>
                        <td>{item.archivedAt ? "已归档" : "使用中"}</td>
                        <td className="admin-mono">{item.archivedAt ? "已停用" : item.inviteCode}</td>
                        <td>{item.ownerNickname ?? "（账号已不存在）"}<small className="admin-sub">{item.ownerEmail}</small></td>
                        <td>{item.memberCount}</td>
                        <td>{formatTime(item.createdAt)}</td>
                        <td className="admin-mono" title={item.id}>{item.id.slice(0, 8)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="admin-card" aria-labelledby="admin-submissions">
            <div className="admin-card-head">
              <h2 id="admin-submissions">学校候选（{submissionList?.total ?? 0}）</h2>
              <small className="admin-note">来自自定义学校向导；人工核验官方作息 → 改代码收录发版 → 回来点「完成迁移」</small>
            </div>
            {(submissionList?.items.length ?? 0) === 0 ? (
              <p className="admin-note">还没有收到学校候选。</p>
            ) : (
              <ul className="feedback-admin-list">
                {submissionList!.items.map((item) => {
                  // 学校名称与注册表里的预设同名且唯一时自动对应收录预设，不必手填 id；
                  // 名称对不上或同名有多套作息时仍退回手填
                  const matched = item.status === "approved" ? findPresetBySchoolName(item.schoolName) : null;
                  const presetId = matched?.id ?? (releasePresetId[item.id] ?? "").trim();
                  const target = matched ? `${matched.school}（${matched.id}）` : presetId;
                  return (
                  <li key={item.id} className={item.status === "released" ? "handled" : ""}>
                    <div className="feedback-admin-head">
                      <strong>{item.schoolName}</strong>
                      <small>{item.nickname ?? "未知用户"} · {item.email ?? ""} · {formatTime(item.createdAt)} · {item.scheduleRows.length} 节 · {submissionStatusLabels[item.status]}</small>
                    </div>
                    <p className="submission-times">{item.scheduleRows.map((row, index) => `第${index + 1}节 ${row.start}–${row.end}`).join("；")}</p>
                    {item.reviewNote && <p className="admin-note">备注：{item.reviewNote}</p>}
                    {item.status === "pending" && (
                      <div className="submission-actions">
                        <button type="button" disabled={submissionPendingId === item.id} onClick={() => void submissionAction(item.id, { action: "approve" })}>通过审核</button>
                        <button type="button" disabled={submissionPendingId === item.id} onClick={() => { const note = window.prompt("拒绝原因（可选）："); void submissionAction(item.id, { action: "reject", note: note ?? undefined }); }}>拒绝</button>
                      </div>
                    )}
                    {item.status === "approved" && (
                      <div className="submission-actions">
                        {matched
                          ? <span className="submission-preset">已对应预设「{matched.school}」（{matched.id}）</span>
                          : <input value={releasePresetId[item.id] ?? ""} onChange={(event) => setReleasePresetId((current) => ({ ...current, [item.id]: event.target.value }))} placeholder="代码里的预设 id，如 lzxk" aria-label="预设 id" style={{ maxWidth: 220 }} />}
                        <button type="button" disabled={submissionPendingId === item.id || !presetId} onClick={() => { if (window.confirm(`确认已收录发版，并把提交者迁移到「${target}」？其课程将整体搬到新学校学期。`)) void submissionAction(item.id, { action: "release", presetId }); }}>完成迁移</button>
                        <button type="button" disabled={submissionPendingId === item.id} onClick={() => void submissionAction(item.id, { action: "reject" })}>改回拒绝</button>
                      </div>
                    )}
                    {submissionError?.id === item.id && <p className="admin-error" role="alert">{submissionError.message}</p>}
                  </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="admin-card" aria-labelledby="admin-feedback">
            <div className="admin-card-head">
              <h2 id="admin-feedback">全部反馈（{feedbackList?.total ?? 0}）</h2>
              {feedbackList?.truncated && <small className="admin-note">仅显示最近 200 条</small>}
            </div>
            {(feedbackList?.items.length ?? 0) === 0 ? (
              <p className="admin-note">还没有收到任何反馈。</p>
            ) : (
              <ul className="feedback-admin-list">
                {feedbackList!.items.map((item) => (
                  <li key={item.id} className={item.handled ? "handled" : ""}>
                    <div className="feedback-admin-head">
                      <strong>{item.nickname ?? "匿名用户"}</strong>
                      <small>{item.email ?? ""} · {formatTime(item.createdAt)}{item.page ? ` · 页面 ${item.page}` : ""}</small>
                      <button
                        type="button"
                        disabled={feedbackPendingId === item.id}
                        onClick={() => {
                          if (item.handled) { void markHandled(item.id, false); return; }
                          // 标为已处理时可附一句回复；登录提交者下次进站会看到
                          const reply = window.prompt("回复内容（可选，登录提交者下次进站可见）：") ?? undefined;
                          void markHandled(item.id, true, reply);
                        }}
                      >
                        {item.handled ? "标为未处理" : "标为已处理"}
                      </button>
                    </div>
                    <p>{item.content}</p>
                    {item.reply && <p className="feedback-admin-reply">回复：{item.reply}</p>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </main>
  );
}
