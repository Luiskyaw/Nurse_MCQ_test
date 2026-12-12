"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api, fmtClock } from "@/lib/client";
import type { Exam } from "@/lib/types";

interface Stats {
  mcqTotal: number;
  mcqActive: number;
  essayTotal: number;
  essayActive: number;
  bankPoints: number;
  paperPoints: number;
  consistency: { mcq: number[]; essay: number[] };
  attempts: number;
  students: number;
}

export default function Dashboard() {
  const [exam, setExam] = useState<Exam | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [form, setForm] = useState<Partial<Exam>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [remaining, setRemaining] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const d = await api<{ exam: Exam; stats: Stats }>("/api/admin/exam");
      setExam(d.exam);
      setStats(d.stats);
      setForm(d.exam);
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // 進行中時每 5 秒更新一次剩餘時間與人數
  useEffect(() => {
    if (exam?.status !== "running") {
      setRemaining(null);
      return;
    }
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [exam?.status, load]);

  useEffect(() => {
    if (exam?.status !== "running" || !exam.started_at) return;
    const deadline =
      new Date(exam.started_at).getTime() + exam.duration_minutes * 60_000;
    const tick = () => setRemaining(Math.max(0, deadline - Date.now()));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [exam?.status, exam?.started_at, exam?.duration_minutes]);

  const set = <K extends keyof Exam>(k: K, v: Exam[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  const save = async () => {
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      await api("/api/admin/exam", { method: "PATCH", json: form });
      setMsg("設定已儲存");
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const control = async (action: string, confirmText?: string) => {
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      await api("/api/admin/exam/control", {
        method: "POST",
        json: { action, confirm: confirmText },
      });
      await load();
      setMsg(
        action === "start" ? "考試已開始！考生畫面會自動進入考卷。"
        : action === "stop" ? "考試已結束，未交卷者已自動收卷。"
        : action === "reopen" ? "已重新開放（剩餘時間依原開始時間計算）"
        : "已重設"
      );
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (err && !exam)
    return (
      <main className="wrap">
        <div className="note note-bad">
          {err}
          <br />
          <span className="small">
            若是第一次啟動，請先在終端機執行 <code className="mono">npm run db:push</code>。
          </span>
        </div>
      </main>
    );

  if (!exam || !stats) return <main className="wrap"><p className="muted">載入中…</p></main>;

  const running = exam.status === "running";
  const mcqInconsistent = stats.consistency.mcq.length > 1;
  const essayInconsistent = stats.consistency.essay.length > 1;
  const notEnoughMcq = exam.draw_enabled && stats.mcqActive < exam.mcq_draw_count;
  const notEnoughEssay = exam.draw_enabled && stats.essayActive < exam.essay_draw_count;

  return (
    <main className="wrap">
      <h1>考試控制</h1>
      <p className="sub">
        考試代碼 <strong className="mono">{exam.code}</strong>　·　考生入口{" "}
        <Link className="mono" href={`/e/${exam.code}`} target="_blank">
          /e/{exam.code}
        </Link>
      </p>

      {/* ===== 狀態與開始/結束 ===== */}
      <div className="card">
        <div className="spread">
          <div>
            <div className="small muted">目前狀態</div>
            <div style={{ fontSize: 22, fontWeight: 800 }}>
              {exam.status === "draft" && <span className="pill pill-idle">尚未開始</span>}
              {running && <span className="pill pill-ok">● 進行中</span>}
              {exam.status === "ended" && <span className="pill pill-bad">已結束</span>}
            </div>
          </div>
          {running && (
            <div style={{ textAlign: "center" }}>
              <div className="small muted">全班剩餘時間</div>
              <div className="big-num" style={{ color: remaining !== null && remaining < 300000 ? "var(--bad)" : undefined }}>
                {remaining !== null ? fmtClock(remaining) : "—"}
              </div>
            </div>
          )}
          <div style={{ textAlign: "center" }}>
            <div className="small muted">已進場 / 名單</div>
            <div className="big-num">
              {stats.attempts}
              <span className="muted" style={{ fontSize: 18, fontWeight: 600 }}>
                {" "}/ {stats.students}
              </span>
            </div>
          </div>
          <div style={{ display: "flex", gap: 10 }}>
            {!running ? (
              <button
                className="btn-primary btn-lg"
                disabled={busy}
                onClick={() => {
                  if (confirm(`確定開始考試？\n\n計時 ${exam.duration_minutes} 分鐘，所有考生會立刻進入考卷。`))
                    void control("start");
                }}
              >
                ▶ 開始考試
              </button>
            ) : (
              <button
                className="btn-danger btn-lg"
                disabled={busy}
                onClick={() => {
                  if (confirm("確定結束考試？\n\n所有還在作答的考生會立刻被強制收卷。"))
                    void control("stop");
                }}
              >
                ■ 結束考試
              </button>
            )}
          </div>
        </div>

        {exam.status === "ended" && (
          <div className="row compact" style={{ marginTop: 14 }}>
            <button disabled={busy} onClick={() => void control("reopen")}>
              重新開放作答
            </button>
            <button
              className="btn-danger"
              disabled={busy}
              onClick={() => {
                if (
                  confirm(
                    "⚠ 這會刪除所有考生的作答與成績，並把考試重設為「尚未開始」。\n題庫與名單不會被刪除。\n\n確定嗎？"
                  )
                )
                  void control("reset_attempts", "RESET");
              }}
            >
              清空作答並重設考試
            </button>
          </div>
        )}
      </div>

      {msg && <div className="note">{msg}</div>}
      {err && <div className="note note-bad">{err}</div>}

      {/* ===== 題庫概況 ===== */}
      <h2>題庫概況</h2>
      <div className="card">
        <div className="grid3">
          <div>
            <div className="small muted">選擇題題庫</div>
            <div className="big-num">{stats.mcqActive}</div>
            <div className="small muted">啟用中（共 {stats.mcqTotal} 題）</div>
          </div>
          <div>
            <div className="small muted">問答題題庫</div>
            <div className="big-num">{stats.essayActive}</div>
            <div className="small muted">啟用中（共 {stats.essayTotal} 題）</div>
          </div>
          <div>
            <div className="small muted">考生試卷滿分</div>
            <div className="big-num" style={{ color: stats.paperPoints === 100 ? "var(--ok)" : "var(--warn)" }}>
              {stats.paperPoints}
            </div>
            <div className="small muted">
              {exam.draw_enabled
                ? `抽 ${exam.mcq_draw_count}×${exam.mcq_default_points} + ${exam.essay_draw_count}×${exam.essay_default_points}`
                : "全部題目加總"}
            </div>
          </div>
        </div>

        {(notEnoughMcq || notEnoughEssay) && (
          <div className="note note-bad">
            題庫不足，無法開始考試：
            {notEnoughMcq && <div>· 選擇題只有 {stats.mcqActive} 題，設定要抽 {exam.mcq_draw_count} 題</div>}
            {notEnoughEssay && <div>· 問答題只有 {stats.essayActive} 題，設定要抽 {exam.essay_draw_count} 題</div>}
          </div>
        )}
        {(mcqInconsistent || essayInconsistent) && exam.draw_enabled && (
          <div className="note note-warn">
            同類題目的配分不一致（選擇題：{stats.consistency.mcq.join("、") || "—"} 分；問答題：
            {stats.consistency.essay.join("、") || "—"} 分）。
            <br />
            開啟抽題時，建議讓同類題目配分相同，否則每位考生的滿分會不一樣。
          </div>
        )}
        <p className="small" style={{ marginBottom: 0 }}>
          <Link href="/admin/questions">管理題庫 →</Link>
        </p>
      </div>

      {/* ===== 設定 ===== */}
      <h2>考試設定</h2>
      {running && (
        <div className="note note-warn">
          考試進行中無法修改設定。若要幫個別考生加時，請到「成績」頁面。
        </div>
      )}
      <div className="card">
        <h3>基本</h3>
        <div className="grid2">
          <div>
            <label>考試名稱</label>
            <input
              type="text"
              value={form.title ?? ""}
              disabled={running}
              onChange={(e) => set("title", e.target.value)}
            />
          </div>
          <div>
            <label>考試時間（分鐘）</label>
            <input
              type="number"
              min={1}
              max={600}
              value={form.duration_minutes ?? 40}
              disabled={running}
              onChange={(e) => set("duration_minutes", Number(e.target.value))}
            />
          </div>
          <div>
            <label>選擇題每題分數（預設值）</label>
            <input
              type="number"
              min={0}
              max={100}
              value={form.mcq_default_points ?? 4}
              disabled={running}
              onChange={(e) => set("mcq_default_points", Number(e.target.value))}
            />
          </div>
          <div>
            <label>問答題每題分數（預設值）</label>
            <input
              type="number"
              min={0}
              max={100}
              value={form.essay_default_points ?? 6}
              disabled={running}
              onChange={(e) => set("essay_default_points", Number(e.target.value))}
            />
          </div>
        </div>
        <p className="small muted">
          預設值只在「匯入新題目」時套用。已存在的題目要改分數請到題庫頁面個別修改。
        </p>

        <h3>抽題</h3>
        <Toggle
          label="啟用抽題（每位考生題目不同）"
          hint="關閉後，所有人都考題庫裡全部的啟用題目"
          checked={!!form.draw_enabled}
          disabled={running}
          onChange={(v) => set("draw_enabled", v)}
        />
        {form.draw_enabled && (
          <div className="grid2" style={{ marginTop: 10 }}>
            <div>
              <label>每人抽幾題選擇題</label>
              <input
                type="number"
                min={0}
                max={500}
                value={form.mcq_draw_count ?? 22}
                disabled={running}
                onChange={(e) => set("mcq_draw_count", Number(e.target.value))}
              />
            </div>
            <div>
              <label>每人抽幾題問答題</label>
              <input
                type="number"
                min={0}
                max={100}
                value={form.essay_draw_count ?? 2}
                disabled={running}
                onChange={(e) => set("essay_draw_count", Number(e.target.value))}
              />
            </div>
          </div>
        )}

        <h3>作答方式</h3>
        <Toggle label="題目順序隨機" checked={!!form.randomize_questions} disabled={running} onChange={(v) => set("randomize_questions", v)} />
        <Toggle label="選項順序隨機（A/B/C/D 位置每人不同）" checked={!!form.randomize_options} disabled={running} onChange={(v) => set("randomize_options", v)} />
        <Toggle label="一頁一題" hint="增加查答案的時間成本" checked={!!form.one_per_page} disabled={running} onChange={(v) => set("one_per_page", v)} />
        <Toggle label="允許回頭修改前面的題目" checked={!!form.allow_back} disabled={running} onChange={(v) => set("allow_back", v)} />

        <h3>防作弊</h3>
        <Toggle
          label="強制全螢幕"
          hint="離開全螢幕會蓋住考卷、記錄次數並通知監看頁"
          checked={!!form.require_fullscreen}
          disabled={running}
          onChange={(v) => set("require_fullscreen", v)}
        />
        <Toggle
          label="禁止複製 / 貼上 / 右鍵"
          checked={!!form.block_copy}
          disabled={running}
          onChange={(v) => set("block_copy", v)}
        />
        <Toggle
          label="要求 4 位數入場碼"
          hint="防止點錯別人的名字、防止代考"
          checked={!!form.require_access_code}
          disabled={running}
          onChange={(v) => set("require_access_code", v)}
        />
        <div style={{ maxWidth: 320, marginTop: 10 }}>
          <label>離開畫面幾次後自動交卷（0 = 只記錄不強制）</label>
          <input
            type="number"
            min={0}
            max={99}
            value={form.max_violations ?? 0}
            disabled={running}
            onChange={(e) => set("max_violations", Number(e.target.value))}
          />
        </div>
        <div className="note note-warn">
          <strong>請務必知道技術限制：</strong>
          網頁系統只能偵測考生「離開了考試視窗」，無法阻止他用第二台手機或旁邊的電腦查答案，也無法阻止截圖。
          這些設定的作用是提高成本與留下證據，防作弊的主力仍然是現場監考。
        </div>

        <div style={{ marginTop: 16 }}>
          <button className="btn-primary" onClick={save} disabled={busy || running}>
            {busy ? "儲存中…" : "儲存設定"}
          </button>
        </div>
      </div>
    </main>
  );
}

function Toggle({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label
      style={{
        display: "flex",
        gap: 10,
        alignItems: "flex-start",
        padding: "7px 0",
        fontWeight: 400,
        fontSize: 15,
        color: "var(--ink)",
        opacity: disabled ? 0.55 : 1,
        cursor: disabled ? "default" : "pointer",
      }}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        style={{ width: "auto", marginTop: 4 }}
      />
      <span>
        {label}
        {hint && <span className="small muted"><br />{hint}</span>}
      </span>
    </label>
  );
}
