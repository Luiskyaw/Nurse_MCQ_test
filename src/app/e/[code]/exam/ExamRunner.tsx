"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api, fmtClock } from "@/lib/client";

interface Opt { label: string; text: string }
interface Q {
  id: number;
  kind: "mcq" | "essay";
  stem: string;
  points: number;
  options: Opt[];
}
interface Settings {
  allowBack: boolean;
  onePerPage: boolean;
  requireFullscreen: boolean;
  blockCopy: boolean;
  maxViolations: number;
}
interface Paper {
  phase: "exam" | "waiting" | "done";
  title?: string;
  serverNow?: number;
  deadline?: number;
  settings?: Settings;
  violationCount?: number;
  questions?: Q[];
  answers?: Record<string, { choice?: string | null; text?: string | null }>;
}
type Ans = Record<string, { choice?: string | null; text?: string | null }>;

const VIOLATION_DEDUPE_MS = 2500;

export default function ExamRunner({ code }: { code: string }) {
  const router = useRouter();

  const [paper, setPaper] = useState<Paper | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Ans>({});
  const [started, setStarted] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [violations, setViolations] = useState(0);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [idx, setIdx] = useState(0);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [submitting, setSubmitting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const offsetRef = useRef(0);          // serverNow - clientNow
  const deadlineRef = useRef<number | null>(null);
  const dirtyRef = useRef<Set<number>>(new Set());
  const answersRef = useRef<Ans>({});
  const lastViolationRef = useRef(0);
  const finishedRef = useRef(false);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  answersRef.current = answers;

  const goDone = useCallback(() => {
    finishedRef.current = true;
    router.replace(`/e/${code}/done`);
  }, [router, code]);

  /* ---------- 載入考卷 ---------- */
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const d = await api<Paper>("/api/attempt/paper");
        if (!alive) return;
        if (d.phase === "done") return goDone();
        if (d.phase === "waiting") {
          router.replace(`/e/${code}`);
          return;
        }
        offsetRef.current = (d.serverNow ?? Date.now()) - Date.now();
        deadlineRef.current = d.deadline ?? null;
        setPaper(d);
        setAnswers(d.answers ?? {});
        setViolations(d.violationCount ?? 0);
      } catch (e) {
        if (alive) setErr((e as Error).message);
      }
    })();
    return () => {
      alive = false;
    };
  }, [code, goDone, router]);

  /* ---------- 倒數計時（以伺服器時間為準） ---------- */
  useEffect(() => {
    if (!paper || paper.phase !== "exam") return;
    const tick = () => {
      if (!deadlineRef.current) return;
      const serverNow = Date.now() + offsetRef.current;
      const left = deadlineRef.current - serverNow;
      setRemaining(Math.max(0, left));
      if (left <= 0 && !finishedRef.current) {
        finishedRef.current = true;
        void doSubmit(true);
      }
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paper]);

  /* ---------- 與伺服器重新校時（避免改電腦時間） ---------- */
  useEffect(() => {
    if (!started || !paper || paper.phase !== "exam") return;
    const t = setInterval(async () => {
      try {
        const d = await api<Paper>("/api/attempt/paper");
        if (d.phase === "done") {
          if (!finishedRef.current) goDone();
          return;
        }
        offsetRef.current = (d.serverNow ?? Date.now()) - Date.now();
        deadlineRef.current = d.deadline ?? deadlineRef.current;
      } catch {
        /* 忽略暫時性錯誤 */
      }
    }, 30_000);
    return () => clearInterval(t);
  }, [started, paper, goDone]);

  /* ---------- 自動存檔 ---------- */
  const flush = useCallback(async () => {
    if (dirtyRef.current.size === 0) return;
    const ids = [...dirtyRef.current];
    dirtyRef.current.clear();
    const items = ids.map((id) => ({
      questionId: id,
      ...(answersRef.current[String(id)]?.choice !== undefined
        ? { choice: answersRef.current[String(id)]?.choice }
        : {}),
      ...(answersRef.current[String(id)]?.text !== undefined
        ? { text: answersRef.current[String(id)]?.text }
        : {}),
    }));
    setSaveState("saving");
    try {
      const r = await api<{ phase?: string }>("/api/attempt/save", {
        method: "POST",
        json: { items },
      });
      if (r.phase === "done" && !finishedRef.current) return goDone();
      setSaveState("saved");
    } catch {
      ids.forEach((id) => dirtyRef.current.add(id)); // 失敗就放回去下次再試
      setSaveState("error");
    }
  }, [goDone]);

  useEffect(() => {
    if (!started) return;
    const t = setInterval(() => void flush(), 8000);
    return () => clearInterval(t);
  }, [started, flush]);

  const markDirty = (qid: number) => {
    dirtyRef.current.add(qid);
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => void flush(), 1200);
  };

  /* ---------- 防作弊事件 ---------- */
  const logEvent = useCallback(async (kind: string, meta: Record<string, unknown> = {}) => {
    try {
      const d = await api<{ violationCount?: number }>("/api/attempt/event", {
        method: "POST",
        json: { kind, meta },
      });
      if (typeof d.violationCount === "number") setViolations(d.violationCount);
    } catch {
      /* 記錄失敗不影響作答 */
    }
  }, []);

  const reportViolation = useCallback(
    (kind: "fullscreen_exit" | "blur" | "hidden") => {
      if (finishedRef.current || !started) return;
      const now = Date.now();
      if (now - lastViolationRef.current < VIOLATION_DEDUPE_MS) return;
      lastViolationRef.current = now;
      void logEvent(kind, { at: new Date().toISOString() });
    },
    [started, logEvent]
  );

  const settings = paper?.settings;

  const enterFullscreen = useCallback(async () => {
    if (!settings?.requireFullscreen) return true;
    const el = document.documentElement;
    try {
      if (!document.fullscreenElement && el.requestFullscreen) {
        await el.requestFullscreen({ navigationUI: "hide" });
      }
      return true;
    } catch {
      return false; // 瀏覽器不支援就放行（例如 iPhone Safari）
    }
  }, [settings]);

  useEffect(() => {
    if (!started || !settings) return;

    const onFsChange = () => {
      if (!settings.requireFullscreen) return;
      if (!document.fullscreenElement) {
        setBlocked(true);
        reportViolation("fullscreen_exit");
      } else {
        setBlocked(false);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") reportViolation("hidden");
    };
    const onBlur = () => reportViolation("blur");
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (finishedRef.current) return;
      e.preventDefault();
      e.returnValue = "";
    };

    document.addEventListener("fullscreenchange", onFsChange);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", onBlur);
    window.addEventListener("beforeunload", onBeforeUnload);

    const stoppers: Array<[keyof DocumentEventMap, (e: Event) => void]> = [];
    if (settings.blockCopy) {
      const block = (kind: string) => (e: Event) => {
        e.preventDefault();
        void logEvent(kind);
      };
      const onCopy = block("copy");
      const onCut = block("copy");
      const onCtx = block("contextmenu");
      const onPaste = (e: Event) => {
        // 問答題允許打字但禁止貼上
        e.preventDefault();
        void logEvent("paste");
      };
      document.addEventListener("copy", onCopy);
      document.addEventListener("cut", onCut);
      document.addEventListener("contextmenu", onCtx);
      document.addEventListener("paste", onPaste);
      stoppers.push(["copy", onCopy], ["cut", onCut], ["contextmenu", onCtx], ["paste", onPaste]);
    }

    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("beforeunload", onBeforeUnload);
      stoppers.forEach(([k, fn]) => document.removeEventListener(k, fn));
    };
  }, [started, settings, reportViolation, logEvent]);

  /* 超過違規上限 → 自動交卷 */
  useEffect(() => {
    if (!settings || settings.maxViolations <= 0) return;
    if (violations >= settings.maxViolations && !finishedRef.current) {
      finishedRef.current = true;
      void doSubmit(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [violations, settings]);

  /* ---------- 交卷 ---------- */
  async function doSubmit(auto: boolean) {
    setSubmitting(true);
    try {
      await flush();
    } catch {
      /* 盡力存檔 */
    }
    try {
      await api("/api/attempt/submit", { method: "POST", json: { auto } });
    } catch (e) {
      if (!auto) {
        setErr((e as Error).message);
        setSubmitting(false);
        finishedRef.current = false;
        return;
      }
    }
    finishedRef.current = true;
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        /* 忽略 */
      }
    }
    goDone();
  }

  /* ---------- 畫面 ---------- */
  const questions = paper?.questions ?? [];
  const answeredCount = useMemo(
    () =>
      questions.filter((q) => {
        const a = answers[String(q.id)];
        return q.kind === "mcq" ? !!a?.choice : !!a?.text?.trim();
      }).length,
    [questions, answers]
  );

  if (err)
    return (
      <main className="center-screen">
        <div className="center-box card">
          <h1>無法進入考試</h1>
          <div className="note note-bad">{err}</div>
          <button onClick={() => router.replace(`/e/${code}`)}>回到入口</button>
        </div>
      </main>
    );

  if (!paper) return <main className="center-screen"><p className="muted">載入考卷中…</p></main>;

  /* 開始作答前的說明畫面（同時取得全螢幕所需的使用者動作） */
  if (!started)
    return (
      <main className="center-screen">
        <div className="center-box card">
          <h1>{paper.title}</h1>
          <p className="sub">請先閱讀考試規則，按下按鈕後正式開始計時。</p>
          <ul className="small" style={{ paddingLeft: 20, lineHeight: 1.9 }}>
            <li>共 <strong>{questions.length}</strong> 題（選擇題 {questions.filter(q=>q.kind==="mcq").length} 題、問答題 {questions.filter(q=>q.kind==="essay").length} 題）</li>
            <li>剩餘時間 <strong>{remaining !== null ? fmtClock(remaining) : "—"}</strong>，時間到會自動交卷</li>
            <li>答案會自動儲存，不用擔心斷線</li>
            {settings?.requireFullscreen && (
              <li><strong>全程必須保持全螢幕。</strong>離開全螢幕、切換視窗都會被記錄並通知老師</li>
            )}
            {settings?.blockCopy && <li>本頁禁止複製、貼上與右鍵</li>}
            {settings && settings.maxViolations > 0 && (
              <li className="pill pill-bad" style={{ display: "inline-block", marginTop: 6 }}>
                離開畫面達 {settings.maxViolations} 次會自動交卷
              </li>
            )}
            <li>交卷後不會顯示分數，成績由老師公布</li>
          </ul>
          <button
            className="btn-primary btn-block btn-lg"
            style={{ marginTop: 16 }}
            onClick={async () => {
              await enterFullscreen();
              setStarted(true);
              if (settings?.requireFullscreen && !document.fullscreenElement) {
                // 瀏覽器拒絕全螢幕：仍可作答，但會記錄
                void logEvent("fullscreen_exit", { reason: "unsupported_or_denied" });
              }
            }}
          >
            我已了解，開始作答
          </button>
        </div>
      </main>
    );

  const visible = settings?.onePerPage ? questions.slice(idx, idx + 1) : questions;
  const urgent = remaining !== null && remaining <= 5 * 60 * 1000;

  return (
    <>
      {blocked && (
        <div className="blocker">
          <h2>⚠ 你已離開全螢幕</h2>
          <p>
            這個動作已被記錄並通知監考老師（第 {violations} 次）。
            <br />
            計時並未停止，請立刻回到考試。
          </p>
          <button
            className="btn-primary btn-lg"
            onClick={async () => {
              const okFs = await enterFullscreen();
              if (okFs) setBlocked(false);
            }}
          >
            回到考試
          </button>
        </div>
      )}

      <div className="exam-bar">
        <div>
          <strong>{paper.title}</strong>
          <div className="small muted">
            已作答 {answeredCount} / {questions.length}
            {saveState === "saving" && "　·　儲存中…"}
            {saveState === "saved" && "　·　已自動儲存"}
            {saveState === "error" && "　·　⚠ 儲存失敗，將自動重試"}
          </div>
        </div>
        <div style={{ textAlign: "right" }}>
          <div className={`clock${urgent ? " urgent" : ""}`}>
            {remaining !== null ? fmtClock(remaining) : "--:--"}
          </div>
          {violations > 0 && (
            <div className="small" style={{ color: "var(--bad)" }}>
              離開畫面 {violations} 次
            </div>
          )}
        </div>
      </div>

      <main className={`wrap${settings?.blockCopy ? " noselect" : ""}`}>
        {questions.length > 1 && (
          <div className="card tight no-print">
            <div className="progress-dots">
              {questions.map((q, i) => {
                const a = answers[String(q.id)];
                const filled = q.kind === "mcq" ? !!a?.choice : !!a?.text?.trim();
                const clickable = settings?.onePerPage
                  ? settings.allowBack || i >= idx
                  : false;
                return (
                  <div
                    key={q.id}
                    className={`dot${filled ? " filled" : ""}${
                      settings?.onePerPage && i === idx ? " current" : ""
                    }`}
                    style={{ cursor: clickable ? "pointer" : "default" }}
                    onClick={() => clickable && setIdx(i)}
                    title={`第 ${i + 1} 題`}
                  >
                    {i + 1}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {visible.map((q) => {
          const realIdx = questions.findIndex((x) => x.id === q.id);
          const a = answers[String(q.id)] ?? {};
          return (
            <section className="q" key={q.id}>
              <div className="q-head">
                <span className="q-no">{realIdx + 1}.</span>
                <span className="q-stem">{q.stem}</span>
                <span className="q-pts">{q.points} 分</span>
              </div>

              {q.kind === "mcq" ? (
                <div>
                  {q.options.map((o) => (
                    <label
                      key={o.label}
                      className={`opt${a.choice === o.label ? " sel" : ""}`}
                    >
                      <input
                        type="radio"
                        name={`q${q.id}`}
                        checked={a.choice === o.label}
                        onChange={() => {
                          setAnswers((prev) => ({
                            ...prev,
                            [String(q.id)]: { ...prev[String(q.id)], choice: o.label },
                          }));
                          markDirty(q.id);
                        }}
                      />
                      <span className="opt-lab">{o.label}</span>
                      <span>{o.text}</span>
                    </label>
                  ))}
                </div>
              ) : (
                <div>
                  <textarea
                    value={a.text ?? ""}
                    placeholder="請在此作答…"
                    style={{ minHeight: 180, fontFamily: "inherit", fontSize: 16 }}
                    onChange={(e) => {
                      const v = e.target.value.slice(0, 8000);
                      setAnswers((prev) => ({
                        ...prev,
                        [String(q.id)]: { ...prev[String(q.id)], text: v },
                      }));
                      markDirty(q.id);
                    }}
                  />
                  <div className="small muted" style={{ textAlign: "right" }}>
                    {(a.text ?? "").length} 字
                  </div>
                </div>
              )}
            </section>
          );
        })}

        {settings?.onePerPage ? (
          <div className="spread no-print">
            <button
              onClick={() => setIdx((i) => Math.max(0, i - 1))}
              disabled={idx === 0 || !settings.allowBack}
            >
              ← 上一題
            </button>
            {idx < questions.length - 1 ? (
              <button className="btn-primary" onClick={() => { void flush(); setIdx((i) => i + 1); }}>
                下一題 →
              </button>
            ) : (
              <button className="btn-primary" onClick={() => setConfirmOpen(true)}>
                我要交卷
              </button>
            )}
          </div>
        ) : (
          <div className="no-print" style={{ marginTop: 20 }}>
            <button
              className="btn-primary btn-block btn-lg"
              onClick={() => setConfirmOpen(true)}
              disabled={submitting}
            >
              我要交卷
            </button>
          </div>
        )}

        {confirmOpen && (
          <div className="blocker" style={{ background: "rgba(16,22,29,.82)" }}>
            <div className="card" style={{ maxWidth: 420, textAlign: "left" }}>
              <h2 style={{ fontSize: 20, margin: "0 0 8px", color: "var(--ink)" }}>
                確定要交卷嗎？
              </h2>
              <p className="small" style={{ color: "var(--ink-soft)" }}>
                你已作答 <strong>{answeredCount} / {questions.length}</strong> 題。
                {answeredCount < questions.length && (
                  <>
                    <br />
                    <span style={{ color: "var(--bad)" }}>
                      還有 {questions.length - answeredCount} 題沒作答。
                    </span>
                  </>
                )}
                <br />
                交卷後<strong>不能再修改</strong>，也不會顯示分數。
              </p>
              <div className="row compact" style={{ marginTop: 14 }}>
                <button onClick={() => setConfirmOpen(false)} disabled={submitting}>
                  再檢查一下
                </button>
                <button
                  className="btn-primary"
                  onClick={() => void doSubmit(false)}
                  disabled={submitting}
                >
                  {submitting ? "交卷中…" : "確定交卷"}
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </>
  );
}
