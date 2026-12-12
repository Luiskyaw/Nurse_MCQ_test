"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";
import type { Exam, KeywordGroup, Option, Question } from "@/lib/types";
import { TEMPLATE_TEXT } from "./TEMPLATE";

interface Parsed {
  kind: "mcq" | "essay";
  stem: string;
  options: Option[];
  correct_option: string | null;
  keyword_groups: KeywordGroup[];
  points: number | null;
  warnings: string[];
  sourceLine: number;
}

function groupsToText(gs: KeywordGroup[]) {
  return gs.map((g) => `${g.points}分：${g.keywords.join(" | ")}`).join("\n");
}
function textToGroups(t: string): KeywordGroup[] {
  return t
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const m = l.match(/^(\d+(?:\.\d+)?)\s*分\s*[:：]?\s*(.+)$/);
      if (m)
        return {
          points: Number(m[1]),
          keywords: m[2].split(/[|｜]/).map((x) => x.trim()).filter(Boolean),
        };
      return { points: 0, keywords: l.split(/[|｜]/).map((x) => x.trim()).filter(Boolean) };
    })
    .filter((g) => g.keywords.length > 0);
}

export default function QuestionsPanel() {
  const [exam, setExam] = useState<Exam | null>(null);
  const [bank, setBank] = useState<Question[]>([]);
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<Parsed[] | null>(null);
  const [globalWarn, setGlobalWarn] = useState<string[]>([]);
  const [fileNote, setFileNote] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const d = await api<{ exam: Exam; questions: Question[] }>("/api/admin/questions");
      setExam(d.exam);
      setBank(d.questions);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const doParse = async (src?: string) => {
    const t = src ?? text;
    if (!t.trim()) {
      setErr("請先貼上題目，或上傳檔案");
      return;
    }
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const d = await api<{ questions: Parsed[]; warnings: string[] }>(
        "/api/admin/questions",
        { method: "PUT", json: { text: t } }
      );
      setPreview(d.questions);
      setGlobalWarn(d.warnings);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const upload = async (f: File) => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    setFileNote(null);
    try {
      const fd = new FormData();
      fd.append("file", f);
      const d = await api<{
        text: string;
        note?: string;
        questions: Parsed[];
        warnings: string[];
      }>("/api/admin/extract", { method: "POST", body: fd });
      setText(d.text);
      setPreview(d.questions);
      setGlobalWarn(d.warnings);
      setFileNote(d.note ?? null);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const commit = async (mode: "replace" | "append") => {
    if (!preview || preview.length === 0) return;
    const label = mode === "replace" ? "取代整個題庫" : "加到現有題庫後面";
    if (!confirm(`確定要把這 ${preview.length} 題${label}嗎？`)) return;
    setBusy(true);
    setErr(null);
    try {
      const d = await api<{ saved: number }>("/api/admin/questions", {
        method: "POST",
        json: { mode, questions: preview },
      });
      setMsg(`已存入 ${d.saved} 題`);
      setPreview(null);
      setText("");
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const patchPreview = (i: number, patch: Partial<Parsed>) =>
    setPreview((p) => (p ? p.map((q, j) => (j === i ? { ...q, ...patch } : q)) : p));

  const patchBank = async (id: number, patch: Record<string, unknown>) => {
    try {
      await api("/api/admin/questions", { method: "PATCH", json: { id, ...patch } });
      await load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const downloadTemplate = () => {
    const blob = new Blob(["﻿" + TEMPLATE_TEXT], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "出題範本.txt";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const previewTotals = preview
    ? {
        mcq: preview.filter((q) => q.kind === "mcq").length,
        essay: preview.filter((q) => q.kind === "essay").length,
        warn: preview.filter((q) => q.warnings.length > 0).length,
      }
    : null;

  const mcqBank = bank.filter((q) => q.kind === "mcq");
  const essayBank = bank.filter((q) => q.kind === "essay");

  return (
    <main className="wrap-wide">
      <h1>題庫</h1>
      <p className="sub">
        把題目貼上或上傳檔案 → 系統解析 → <strong>你逐題確認</strong> → 存入題庫。
      </p>

      {exam?.status === "running" && (
        <div className="note note-bad">考試進行中，無法修改題庫。請先結束考試。</div>
      )}

      {/* ===== 匯入 ===== */}
      <div className="card">
        <div className="spread">
          <h3 style={{ margin: 0 }}>1. 匯入題目</h3>
          <button onClick={downloadTemplate}>⬇ 下載出題範本</button>
        </div>

        <div className="row" style={{ marginTop: 12, alignItems: "center" }}>
          <div style={{ flex: "1 1 260px" }}>
            <label>上傳檔案（.docx / .pptx / .pdf / .txt）</label>
            <input
              ref={fileRef}
              type="file"
              accept=".docx,.pptx,.pdf,.txt,.md,.csv"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void upload(f);
              }}
            />
          </div>
        </div>
        <p className="small muted">
          舊版 .doc 請先在 Word 另存成 .docx。掃描成圖片的 PDF 抓不到文字，請改用 Word 或直接貼上。
        </p>

        <label style={{ marginTop: 10 }}>或直接貼上題目文字</label>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={"1. 題幹…\n(A) …\n(B) …\n答案：B"}
          style={{ minHeight: 170 }}
        />
        <div className="row compact" style={{ marginTop: 10 }}>
          <button className="btn-primary" onClick={() => void doParse()} disabled={busy}>
            {busy ? "解析中…" : "解析並預覽"}
          </button>
          <button onClick={() => void doParse(TEMPLATE_TEXT)} disabled={busy}>
            用範例試跑一次
          </button>
        </div>

        {fileNote && <div className="note note-warn">{fileNote}</div>}
        {err && <div className="note note-bad">{err}</div>}
        {msg && <div className="note">{msg}</div>}
      </div>

      {/* ===== 預覽 ===== */}
      {preview && (
        <div className="card">
          <div className="spread">
            <h3 style={{ margin: 0 }}>
              2. 確認解析結果（共 {preview.length} 題：選擇 {previewTotals?.mcq}、問答{" "}
              {previewTotals?.essay}）
            </h3>
            <div className="row compact">
              <button onClick={() => setPreview(null)}>取消</button>
              <button onClick={() => void commit("append")} disabled={busy || exam?.status === "running"}>
                加到題庫後面
              </button>
              <button
                className="btn-primary"
                onClick={() => void commit("replace")}
                disabled={busy || exam?.status === "running"}
              >
                取代整個題庫
              </button>
            </div>
          </div>

          {globalWarn.length > 0 && (
            <div className="note note-bad">{globalWarn.join("；")}</div>
          )}
          {previewTotals && previewTotals.warn > 0 && (
            <div className="note note-warn">
              有 {previewTotals.warn} 題帶警告（下面以紅框標示），請先修正再存入。
            </div>
          )}

          {preview.map((q, i) => (
            <div
              key={i}
              className="card tight"
              style={{
                borderColor: q.warnings.length ? "var(--bad)" : "var(--line)",
                background: q.warnings.length ? "var(--bad-bg)" : "#fff",
                boxShadow: "none",
              }}
            >
              <div className="row" style={{ alignItems: "center", marginBottom: 8 }}>
                <div style={{ flex: "0 0 auto", fontWeight: 800 }}>
                  {i + 1}.
                  <span className={`pill ${q.kind === "mcq" ? "pill-idle" : "pill-ok"}`} style={{ marginLeft: 8 }}>
                    {q.kind === "mcq" ? "選擇" : "問答"}
                  </span>
                </div>
                <div style={{ flex: "0 0 110px" }}>
                  <label>分數</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={q.points ?? ""}
                    onChange={(e) => patchPreview(i, { points: Number(e.target.value) })}
                  />
                </div>
                {q.kind === "mcq" && (
                  <div style={{ flex: "0 0 110px" }}>
                    <label>正確答案</label>
                    <select
                      value={q.correct_option ?? ""}
                      onChange={(e) => patchPreview(i, { correct_option: e.target.value })}
                    >
                      <option value="">—</option>
                      {q.options.map((o) => (
                        <option key={o.label} value={o.label}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div style={{ flex: "0 0 auto", marginLeft: "auto" }}>
                  <button
                    className="btn-danger"
                    onClick={() => setPreview((p) => (p ? p.filter((_, j) => j !== i) : p))}
                  >
                    刪除此題
                  </button>
                </div>
              </div>

              <label>題幹</label>
              <textarea
                value={q.stem}
                style={{ minHeight: 56, fontFamily: "inherit" }}
                onChange={(e) => patchPreview(i, { stem: e.target.value })}
              />

              {q.kind === "mcq" ? (
                <div style={{ marginTop: 8 }}>
                  {q.options.map((o, oi) => (
                    <div key={oi} className="row" style={{ marginBottom: 5, alignItems: "center" }}>
                      <div style={{ flex: "0 0 34px", fontWeight: 800, textAlign: "center" }}>
                        {o.label}
                      </div>
                      <input
                        type="text"
                        value={o.text}
                        onChange={(e) => {
                          const opts = [...q.options];
                          opts[oi] = { ...o, text: e.target.value };
                          patchPreview(i, { options: opts });
                        }}
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ marginTop: 8 }}>
                  <label>給分關鍵字（每行一組，格式「2分：甲 | 乙 | 丙」）</label>
                  <textarea
                    value={groupsToText(q.keyword_groups)}
                    style={{ minHeight: 86 }}
                    onChange={(e) =>
                      patchPreview(i, { keyword_groups: textToGroups(e.target.value) })
                    }
                  />
                  <div className="small muted">
                    群組總分：
                    {q.keyword_groups.reduce((a, g) => a + g.points, 0)} / 題目 {q.points ?? 0} 分
                  </div>
                </div>
              )}

              {q.warnings.length > 0 && (
                <div className="note note-bad small" style={{ marginBottom: 0 }}>
                  {q.warnings.map((w, wi) => (
                    <div key={wi}>⚠ {w}</div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* ===== 現有題庫 ===== */}
      <h2>
        現有題庫（選擇題 {mcqBank.length} 題、問答題 {essayBank.length} 題）
      </h2>
      {bank.length === 0 ? (
        <div className="card">
          <p className="muted" style={{ margin: 0 }}>題庫還是空的。</p>
        </div>
      ) : (
        <>
          <div className="card scroll-x">
            <div className="spread" style={{ marginBottom: 8 }}>
              <h3 style={{ margin: 0 }}>選擇題</h3>
              <button
                className="btn-danger"
                disabled={exam?.status === "running"}
                onClick={async () => {
                  if (!confirm("⚠ 確定刪除整個題庫（選擇題＋問答題）？此動作無法復原。")) return;
                  await api("/api/admin/questions?all=1", { method: "DELETE" });
                  await load();
                }}
              >
                清空整個題庫
              </button>
            </div>
            <table>
              <thead>
                <tr>
                  <th style={{ width: 44 }}>#</th>
                  <th>題幹</th>
                  <th style={{ width: 300 }}>選項</th>
                  <th style={{ width: 90 }}>答案</th>
                  <th style={{ width: 86 }}>分數</th>
                  <th style={{ width: 70 }}>啟用</th>
                  <th style={{ width: 60 }}></th>
                </tr>
              </thead>
              <tbody>
                {mcqBank.map((q, i) => (
                  <tr key={q.id} style={{ opacity: q.active ? 1 : 0.45 }}>
                    <td className="num muted">{i + 1}</td>
                    <td>{q.stem}</td>
                    <td className="small">
                      {(q.options ?? []).map((o) => (
                        <div key={o.label}>
                          <strong>{o.label}</strong> {o.text}
                        </div>
                      ))}
                    </td>
                    <td>
                      <select
                        value={q.correct_option ?? ""}
                        onChange={(e) => void patchBank(q.id, { correct_option: e.target.value })}
                      >
                        <option value="">—</option>
                        {(q.options ?? []).map((o) => (
                          <option key={o.label} value={o.label}>{o.label}</option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        defaultValue={Number(q.points)}
                        onBlur={(e) => void patchBank(q.id, { points: Number(e.target.value) })}
                      />
                    </td>
                    <td style={{ textAlign: "center" }}>
                      <input
                        type="checkbox"
                        checked={q.active}
                        disabled={exam?.status === "running"}
                        style={{ width: "auto" }}
                        onChange={(e) => void patchBank(q.id, { active: e.target.checked })}
                      />
                    </td>
                    <td>
                      <button
                        className="btn-danger"
                        disabled={exam?.status === "running"}
                        onClick={async () => {
                          if (!confirm("刪除這一題？")) return;
                          await api(`/api/admin/questions?id=${q.id}`, { method: "DELETE" });
                          await load();
                        }}
                      >
                        刪
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>問答題</h3>
            {essayBank.map((q, i) => (
              <div
                key={q.id}
                style={{
                  borderTop: i === 0 ? "none" : "1px solid var(--line)",
                  paddingTop: i === 0 ? 0 : 14,
                  marginTop: i === 0 ? 0 : 14,
                  opacity: q.active ? 1 : 0.45,
                }}
              >
                <div className="row" style={{ alignItems: "center" }}>
                  <div style={{ flex: "1 1 300px", fontWeight: 600 }}>
                    {i + 1}. {q.stem}
                  </div>
                  <div style={{ flex: "0 0 100px" }}>
                    <label>分數</label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      defaultValue={Number(q.points)}
                      onBlur={(e) => void patchBank(q.id, { points: Number(e.target.value) })}
                    />
                  </div>
                  <div style={{ flex: "0 0 auto" }}>
                    <label>啟用</label>
                    <input
                      type="checkbox"
                      checked={q.active}
                      disabled={exam?.status === "running"}
                      style={{ width: "auto" }}
                      onChange={(e) => void patchBank(q.id, { active: e.target.checked })}
                    />
                  </div>
                  <div style={{ flex: "0 0 auto" }}>
                    <button
                      className="btn-danger"
                      disabled={exam?.status === "running"}
                      onClick={async () => {
                        if (!confirm("刪除這一題？")) return;
                        await api(`/api/admin/questions?id=${q.id}`, { method: "DELETE" });
                        await load();
                      }}
                    >
                      刪
                    </button>
                  </div>
                </div>
                <label style={{ marginTop: 8 }}>給分關鍵字（每行一組）</label>
                <textarea
                  defaultValue={groupsToText(q.keyword_groups ?? [])}
                  style={{ minHeight: 76 }}
                  onBlur={(e) =>
                    void patchBank(q.id, { keyword_groups: textToGroups(e.target.value) })
                  }
                />
                <div className="small muted">
                  群組總分 {(q.keyword_groups ?? []).reduce((a, g) => a + g.points, 0)} / 題目{" "}
                  {Number(q.points)} 分　·　修改後離開欄位即自動儲存
                </div>
              </div>
            ))}
            {essayBank.length === 0 && <p className="muted small">還沒有問答題。</p>}
          </div>
        </>
      )}
    </main>
  );
}
