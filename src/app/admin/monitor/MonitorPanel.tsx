"use client";

import { useCallback, useEffect, useState } from "react";
import { api, fmtClock, fmtTime } from "@/lib/client";

interface Row {
  student_id: number;
  student_no: string;
  name: string;
  attempt_id: number | null;
  status: string | null;
  started_at: string | null;
  submitted_at: string | null;
  extra_minutes: number;
  violation_count: number;
  last_seen_at: string | null;
  total_questions: number;
  answered: number;
  fullscreen_exits: number;
  blurs: number;
  remainingMs: number | null;
  onlineSecondsAgo: number | null;
}

interface Data {
  exam: { title: string; status: string; code: string; durationMinutes: number; maxViolations: number };
  timing: { remainingMs: number | null };
  students: Row[];
}

interface Evt {
  kind: string;
  created_at: string;
  student_no?: string;
  name?: string;
}

const KIND_LABEL: Record<string, string> = {
  fullscreen_exit: "離開全螢幕",
  blur: "切換視窗",
  hidden: "頁面被隱藏",
  copy: "嘗試複製",
  paste: "嘗試貼上",
  contextmenu: "按右鍵",
  rejoin: "重新進場",
  devtools: "開發者工具",
};

export default function MonitorPanel() {
  const [data, setData] = useState<Data | null>(null);
  const [events, setEvents] = useState<Evt[]>([]);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [d, e] = await Promise.all([
        api<Data>("/api/admin/monitor"),
        api<{ events: Evt[] }>("/api/admin/events"),
      ]);
      setData(d);
      setEvents(e.events);
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [load]);

  if (err) return <main className="wrap"><div className="note note-bad">{err}</div></main>;
  if (!data) return <main className="wrap"><p className="muted">載入中…</p></main>;

  const inProgress = data.students.filter((s) => s.status === "in_progress").length;
  const submitted = data.students.filter((s) =>
    ["submitted", "auto_submitted"].includes(s.status ?? "")
  ).length;
  const notIn = data.students.filter((s) => !s.attempt_id).length;
  const flagged = data.students.filter((s) => s.violation_count > 0);

  return (
    <main className="wrap-wide">
      <div className="spread">
        <div>
          <h1>即時監看</h1>
          <p className="sub">
            每 5 秒自動更新　·　狀態：
            {data.exam.status === "running" ? (
              <span className="pill pill-ok">進行中</span>
            ) : data.exam.status === "ended" ? (
              <span className="pill pill-bad">已結束</span>
            ) : (
              <span className="pill pill-idle">尚未開始</span>
            )}
          </p>
        </div>
        {data.exam.status === "running" && (
          <div style={{ textAlign: "right" }}>
            <div className="small muted">全班剩餘</div>
            <div className="big-num">
              {data.timing.remainingMs !== null ? fmtClock(data.timing.remainingMs) : "—"}
            </div>
          </div>
        )}
      </div>

      <div className="grid3">
        <div className="card tight">
          <div className="small muted">作答中</div>
          <div className="big-num">{inProgress}</div>
        </div>
        <div className="card tight">
          <div className="small muted">已交卷</div>
          <div className="big-num" style={{ color: "var(--ok)" }}>{submitted}</div>
        </div>
        <div className="card tight">
          <div className="small muted">未進場</div>
          <div className="big-num" style={{ color: notIn ? "var(--warn)" : undefined }}>{notIn}</div>
        </div>
        <div className="card tight">
          <div className="small muted">有離開畫面紀錄</div>
          <div className="big-num" style={{ color: flagged.length ? "var(--bad)" : undefined }}>
            {flagged.length}
          </div>
        </div>
      </div>

      <div className="card scroll-x">
        <table>
          <thead>
            <tr>
              <th>學號</th>
              <th>姓名</th>
              <th style={{ width: 96 }}>狀態</th>
              <th style={{ width: 110 }}>進度</th>
              <th style={{ width: 96 }}>剩餘</th>
              <th style={{ width: 150 }}>離開畫面</th>
              <th style={{ width: 92 }}>連線</th>
              <th style={{ width: 86 }}>交卷時間</th>
            </tr>
          </thead>
          <tbody>
            {data.students.map((s) => {
              const pct = s.total_questions ? Math.round((s.answered / s.total_questions) * 100) : 0;
              const offline = s.onlineSecondsAgo !== null && s.onlineSecondsAgo > 30;
              return (
                <tr
                  key={s.student_id}
                  style={{ background: s.violation_count > 0 ? "var(--bad-bg)" : undefined }}
                >
                  <td className="mono">{s.student_no}</td>
                  <td>
                    <strong>{s.name}</strong>
                    {s.extra_minutes > 0 && (
                      <span className="pill pill-warn" style={{ marginLeft: 6 }}>
                        +{s.extra_minutes}分
                      </span>
                    )}
                  </td>
                  <td>
                    {!s.attempt_id && <span className="pill pill-idle">未進場</span>}
                    {s.status === "in_progress" && <span className="pill pill-warn">作答中</span>}
                    {s.status === "submitted" && <span className="pill pill-ok">已交卷</span>}
                    {s.status === "auto_submitted" && <span className="pill pill-ok">逾時交卷</span>}
                  </td>
                  <td>
                    {s.attempt_id ? (
                      <>
                        <div className="small">
                          {s.answered} / {s.total_questions}
                        </div>
                        <div style={{ height: 5, background: "#e9edf1", borderRadius: 3 }}>
                          <div
                            style={{
                              width: `${pct}%`,
                              height: "100%",
                              background: "var(--brand)",
                              borderRadius: 3,
                            }}
                          />
                        </div>
                      </>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td className="mono">
                    {s.remainingMs !== null ? fmtClock(s.remainingMs) : "—"}
                  </td>
                  <td>
                    {s.violation_count === 0 ? (
                      <span className="muted small">—</span>
                    ) : (
                      <span style={{ color: "var(--bad)", fontWeight: 700 }}>
                        {s.violation_count} 次
                        <span className="small" style={{ fontWeight: 400 }}>
                          （全螢幕 {s.fullscreen_exits}、切窗 {s.blurs}）
                        </span>
                      </span>
                    )}
                  </td>
                  <td className="small">
                    {s.status !== "in_progress" ? (
                      <span className="muted">—</span>
                    ) : offline ? (
                      <span style={{ color: "var(--warn)" }}>
                        {s.onlineSecondsAgo}s 前
                      </span>
                    ) : (
                      <span style={{ color: "var(--ok)" }}>● 正常</span>
                    )}
                  </td>
                  <td className="small">{fmtTime(s.submitted_at)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <h2>異常事件紀錄（最新 300 筆）</h2>
      <div className="card scroll-x" style={{ maxHeight: 360, overflowY: "auto" }}>
        <table>
          <thead>
            <tr>
              <th style={{ width: 100 }}>時間</th>
              <th style={{ width: 150 }}>考生</th>
              <th>事件</th>
            </tr>
          </thead>
          <tbody>
            {events.map((e, i) => (
              <tr key={i}>
                <td className="mono small">{fmtTime(e.created_at)}</td>
                <td className="small">
                  {e.student_no} {e.name}
                </td>
                <td className="small">
                  <span
                    className={`pill ${
                      ["fullscreen_exit", "blur", "hidden"].includes(e.kind)
                        ? "pill-bad"
                        : "pill-idle"
                    }`}
                  >
                    {KIND_LABEL[e.kind] ?? e.kind}
                  </span>
                </td>
              </tr>
            ))}
            {events.length === 0 && (
              <tr>
                <td colSpan={3} className="muted small">
                  目前沒有任何異常事件。
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="note note-warn">
        <strong>提醒：</strong>「離開畫面」只代表考生切走了考試視窗，不代表他一定在查答案；
        反過來說，用第二支手機查答案在這裡<strong>完全看不到</strong>。請把這份紀錄當作現場監考的輔助證據。
      </div>
    </main>
  );
}
