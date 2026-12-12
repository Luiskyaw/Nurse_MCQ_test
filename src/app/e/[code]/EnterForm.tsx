"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api, fmtClock } from "@/lib/client";

interface Student {
  id: number;
  student_no: string;
  name: string;
  /** 已交卷，不能再進場 */
  taken: boolean;
  /** 作答中（例如瀏覽器當掉），可以回來繼續 */
  in_progress: boolean;
}

type Phase = "select" | "waiting";

export default function EnterForm({
  code,
  title,
  requireAccessCode,
}: {
  code: string;
  title: string;
  requireAccessCode: boolean;
}) {
  const router = useRouter();
  const [students, setStudents] = useState<Student[]>([]);
  const [studentId, setStudentId] = useState("");
  const [accessCode, setAccessCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState<Phase>("select");
  const [me, setMe] = useState<{ name: string; student_no: string } | null>(null);
  const [status, setStatus] = useState<string>("draft");
  const [countdown, setCountdown] = useState<number | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    api<{ students: Student[]; exam: { status: string } }>(
      `/api/exam/${code}/students`
    )
      .then((d) => {
        setStudents(d.students);
        setStatus(d.exam.status);
      })
      .catch((e) => setErr(e.message));
  }, [code]);

  // 等待室：輪詢考試狀態
  useEffect(() => {
    if (phase !== "waiting") return;
    const tick = async () => {
      try {
        const d = await api<{ status: string }>(`/api/exam/${code}/state`);
        setStatus(d.status);
        if (d.status === "running") {
          // 老師按了開始 → 自動進場（先停掉輪詢，避免重複呼叫）
          if (pollRef.current) {
            clearInterval(pollRef.current);
            pollRef.current = null;
          }
          await api(`/api/exam/${code}/enter`, {
            method: "POST",
            json: { studentId: Number(studentId), accessCode },
          });
          router.replace(`/e/${code}/exam`);
        }
      } catch {
        /* 網路暫時斷線，下次再試 */
      }
    };
    tick();
    pollRef.current = setInterval(tick, 3000);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [phase, code, studentId, accessCode, router]);

  // 等待室的小動畫計時
  useEffect(() => {
    if (phase !== "waiting") return;
    const t = setInterval(() => setCountdown((c) => (c ?? 0) + 1000), 1000);
    return () => clearInterval(t);
  }, [phase]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (!studentId) {
      setErr("請選擇你的學號與姓名");
      return;
    }
    if (requireAccessCode && accessCode.trim().length !== 4) {
      setErr("請輸入老師給你的 4 位數入場碼");
      return;
    }
    setBusy(true);
    try {
      const d = await api<{
        waiting?: boolean;
        started?: boolean;
        student: { name: string; student_no: string };
      }>(`/api/exam/${code}/enter`, {
        method: "POST",
        json: { studentId: Number(studentId), accessCode: accessCode.trim() },
      });
      setMe(d.student);
      if (d.started) router.replace(`/e/${code}/exam`);
      else {
        setPhase("waiting");
        setCountdown(0);
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (phase === "waiting") {
    return (
      <div className="card">
        <h1>{title}</h1>
        <p className="sub">身分已確認，請等待老師開始考試</p>
        <div
          style={{
            textAlign: "center",
            padding: "26px 10px",
            borderTop: "1px solid var(--line)",
            borderBottom: "1px solid var(--line)",
            margin: "16px 0",
          }}
        >
          <div className="big-num">{me?.name}</div>
          <div className="muted mono small">{me?.student_no}</div>
        </div>
        <div className="note">
          <strong>請勿關閉這個頁面。</strong>
          <br />
          老師按下「開始考試」後，這個畫面會自動進入考卷。
        </div>
        <p className="small muted" style={{ textAlign: "center" }}>
          已等待 {fmtClock(countdown ?? 0)}　·　狀態：
          {status === "running" ? "正在進入…" : "尚未開始"}
        </p>
      </div>
    );
  }

  return (
    <form className="card" onSubmit={submit}>
      <h1>{title}</h1>
      <p className="sub">請選擇你的學號與姓名，確認身分後進入考試。</p>

      <div style={{ marginBottom: 14 }}>
        <label htmlFor="sid">學號 / 姓名</label>
        <select
          id="sid"
          value={studentId}
          onChange={(e) => setStudentId(e.target.value)}
          style={{ fontSize: 17, padding: "12px 11px" }}
        >
          <option value="">— 請選擇 —</option>
          {students.map((s) => (
            <option key={s.id} value={s.id} disabled={s.taken}>
              {s.student_no}　{s.name}
              {s.taken ? "（已交卷）" : s.in_progress ? "（作答中・可繼續）" : ""}
            </option>
          ))}
        </select>
      </div>

      {requireAccessCode && (
        <div style={{ marginBottom: 14 }}>
          <label htmlFor="ac">入場碼（老師提供的 4 位數字）</label>
          <input
            id="ac"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={4}
            value={accessCode}
            onChange={(e) => setAccessCode(e.target.value.replace(/\D/g, ""))}
            placeholder="0000"
            style={{
              fontSize: 24,
              letterSpacing: ".4em",
              textAlign: "center",
              padding: "12px 11px",
            }}
          />
        </div>
      )}

      {err && <div className="note note-bad">{err}</div>}

      <button className="btn-primary btn-block btn-lg" type="submit" disabled={busy}>
        {busy ? "確認中…" : "確認身分"}
      </button>

      <p className="small muted" style={{ marginTop: 14, marginBottom: 0 }}>
        選錯名字會算成別人的成績，請務必確認。考試開始後不能更換。
        <br />
        若作答到一半不小心關掉視窗，用同一組學號與入場碼重新進來即可接續作答，
        已經寫好的答案都還在。
      </p>
    </form>
  );
}
