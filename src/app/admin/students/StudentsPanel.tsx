"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client";

interface Student {
  id: number;
  student_no: string;
  name: string;
  access_code: string;
  attempt_id: number | null;
  attempt_status: string | null;
}

const STATUS: Record<string, string> = {
  in_progress: "作答中",
  submitted: "已交卷",
  auto_submitted: "逾時交卷",
  voided: "作廢",
};

export default function StudentsPanel() {
  const [students, setStudents] = useState<Student[]>([]);
  const [text, setText] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await api<{ students: Student[] }>("/api/admin/students");
      setStudents(d.students);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const importList = async (mode: "replace" | "append") => {
    if (!text.trim()) {
      setErr("請先貼上名單");
      return;
    }
    if (mode === "replace" && !confirm("⚠ 取代名單會刪除所有考生（連同他們的作答紀錄）。確定嗎？"))
      return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const d = await api<{ inserted: number; updated: number; skipped: string[] }>(
        "/api/admin/students",
        { method: "POST", json: { text, mode } }
      );
      setMsg(
        `新增 ${d.inserted} 位、更新 ${d.updated} 位` +
          (d.skipped.length ? `，${d.skipped.length} 行無法解析：${d.skipped.join(" / ")}` : "")
      );
      setText("");
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="wrap">
      <h1>考生名單</h1>
      <p className="sub">
        每行一位考生，格式「學號 姓名」（空白、逗號或 Tab 分隔皆可，可直接從 Excel 複製貼上）。
      </p>

      <div className="card">
        <label>貼上名單</label>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={"B11001　王小美\nB11002　陳大明\nB11003,林雅婷"}
          style={{ minHeight: 150 }}
        />
        <div className="row compact" style={{ marginTop: 10 }}>
          <button className="btn-primary" disabled={busy} onClick={() => void importList("append")}>
            {busy ? "處理中…" : "新增 / 更新名單"}
          </button>
          <button className="btn-danger" disabled={busy} onClick={() => void importList("replace")}>
            取代整份名單
          </button>
        </div>
        {err && <div className="note note-bad">{err}</div>}
        {msg && <div className="note">{msg}</div>}
      </div>

      <div className="spread">
        <h2>目前名單（{students.length} 位）</h2>
        <button
          onClick={async () => {
            if (!confirm("重新產生所有人的入場碼？舊的碼會立刻失效。")) return;
            await api("/api/admin/students", {
              method: "PATCH",
              json: { id: 1, action: "regen_all_codes" },
            });
            await load();
          }}
        >
          重新產生全部入場碼
        </button>
      </div>

      <div className="card scroll-x">
        <table>
          <thead>
            <tr>
              <th style={{ width: 40 }}>#</th>
              <th>學號</th>
              <th>姓名</th>
              <th style={{ width: 110 }}>入場碼</th>
              <th style={{ width: 100 }}>作答狀態</th>
              <th style={{ width: 130 }}></th>
            </tr>
          </thead>
          <tbody>
            {students.map((s, i) => (
              <tr key={s.id}>
                <td className="num muted">{i + 1}</td>
                <td className="mono">{s.student_no}</td>
                <td>{s.name}</td>
                <td className="mono" style={{ fontSize: 17, fontWeight: 700, letterSpacing: ".1em" }}>
                  {s.access_code}
                </td>
                <td>
                  {s.attempt_status ? (
                    <span
                      className={`pill ${
                        s.attempt_status === "in_progress" ? "pill-warn" : "pill-ok"
                      }`}
                    >
                      {STATUS[s.attempt_status] ?? s.attempt_status}
                    </span>
                  ) : (
                    <span className="pill pill-idle">未進場</span>
                  )}
                </td>
                <td>
                  <div className="row compact">
                    <button
                      onClick={async () => {
                        await api("/api/admin/students", {
                          method: "PATCH",
                          json: { id: s.id, action: "regen_code" },
                        });
                        await load();
                      }}
                    >
                      換碼
                    </button>
                    <button
                      className="btn-danger"
                      onClick={async () => {
                        if (!confirm(`刪除 ${s.student_no} ${s.name}？其作答紀錄也會刪除。`)) return;
                        await api(`/api/admin/students?id=${s.id}`, { method: "DELETE" });
                        await load();
                      }}
                    >
                      刪
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {students.length === 0 && (
              <tr>
                <td colSpan={6} className="muted">
                  還沒有考生。
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="note">
        入場碼可到「QR / 入場碼」頁面列印成一人一張的小紙條，考試前發下去。
      </div>
    </main>
  );
}
