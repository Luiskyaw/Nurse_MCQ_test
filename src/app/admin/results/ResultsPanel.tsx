"use client";

import { useCallback, useEffect, useState } from "react";
import { api, fmtTime } from "@/lib/client";

interface ResultRow {
  id: number;
  student_no: string;
  name: string;
  status: string;
  started_at: string | null;
  submitted_at: string | null;
  mcq_score: string | null;
  essay_score: string | null;
  total_score: string | null;
  violation_count: number;
  extra_minutes: number;
  question_count: number;
  manual_count: string;
}

interface DetailItem {
  no: number;
  questionId: number;
  kind: "mcq" | "essay";
  stem: string;
  points: number;
  options: { label: string; text: string }[];
  correct_option: string | null;
  keyword_groups: { points: number; keywords: string[] }[];
  choiceDisplay: string | null;
  correctDisplay: string | null;
  choice: string | null;
  text_answer: string | null;
  auto_score: number | null;
  manual_score: number | null;
  matched: { groupIndex: number; hit: string; points: number }[];
}

interface Detail {
  attemptId: number;
  student: { student_no: string; name: string };
  status: string;
  items: DetailItem[];
}

const STATUS: Record<string, string> = {
  in_progress: "作答中",
  submitted: "已交卷",
  auto_submitted: "逾時交卷",
};

export default function ResultsPanel() {
  const [rows, setRows] = useState<ResultRow[]>([]);
  const [fullMarks, setFullMarks] = useState(0);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(
    async (attempt?: number | null) => {
      try {
        const d = await api<{
          results: ResultRow[];
          fullMarks: number;
          detail: Detail | null;
        }>(`/api/admin/results${attempt ? `?attempt=${attempt}` : ""}`);
        setRows(d.results);
        setFullMarks(d.fullMarks);
        if (attempt) setDetail(d.detail);
        setErr(null);
      } catch (e) {
        setErr((e as Error).message);
      }
    },
    []
  );

  useEffect(() => {
    void load(openId);
  }, [load, openId]);

  const act = async (json: Record<string, unknown>, okMsg?: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await api("/api/admin/results", { method: "POST", json });
      await load(openId);
      if (okMsg) setMsg(okMsg);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const scored = rows.filter((r) => r.total_score !== null);
  const avg =
    scored.length > 0
      ? Math.round((scored.reduce((a, r) => a + Number(r.total_score), 0) / scored.length) * 10) / 10
      : null;

  return (
    <main className="wrap-wide">
      <div className="spread">
        <div>
          <h1>成績</h1>
          <p className="sub">
            滿分 {fullMarks} 分　·　已評分 {scored.length} 人
            {avg !== null && `　·　平均 ${avg} 分`}
          </p>
        </div>
        <div className="row compact">
          <button
            disabled={busy}
            onClick={() => {
              if (confirm("依目前的答案、配分與關鍵字重新計算所有人的分數？\n（人工覆寫的分數會保留）"))
                void act({ action: "regrade_all" }, "已重新計算全部成績");
            }}
          >
            ↻ 全部重新計分
          </button>
          <a className="btn btn-primary" href="/api/admin/results/export">
            ⬇ 匯出 CSV（Excel）
          </a>
        </div>
      </div>

      {err && <div className="note note-bad">{err}</div>}
      {msg && <div className="note">{msg}</div>}

      <div className="card scroll-x">
        <table>
          <thead>
            <tr>
              <th>學號</th>
              <th>姓名</th>
              <th style={{ width: 92 }}>狀態</th>
              <th className="num" style={{ width: 84 }}>選擇題</th>
              <th className="num" style={{ width: 84 }}>問答題</th>
              <th className="num" style={{ width: 84 }}>總分</th>
              <th style={{ width: 86 }}>違規</th>
              <th style={{ width: 86 }}>交卷</th>
              <th style={{ width: 230 }}></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} style={{ background: openId === r.id ? "#eef7fa" : undefined }}>
                <td className="mono">{r.student_no}</td>
                <td>{r.name}</td>
                <td>
                  <span
                    className={`pill ${
                      r.status === "in_progress" ? "pill-warn" : "pill-ok"
                    }`}
                  >
                    {STATUS[r.status] ?? r.status}
                  </span>
                </td>
                <td className="num">{r.mcq_score ?? "—"}</td>
                <td className="num">
                  {r.essay_score ?? "—"}
                  {Number(r.manual_count) > 0 && (
                    <span className="pill pill-warn" style={{ marginLeft: 4 }}>人工</span>
                  )}
                </td>
                <td className="num" style={{ fontWeight: 800, fontSize: 16 }}>
                  {r.total_score ?? "—"}
                </td>
                <td>
                  {r.violation_count > 0 ? (
                    <span style={{ color: "var(--bad)", fontWeight: 700 }}>{r.violation_count}</span>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
                <td className="small">{fmtTime(r.submitted_at)}</td>
                <td>
                  <div className="row compact">
                    <button onClick={() => setOpenId(openId === r.id ? null : r.id)}>
                      {openId === r.id ? "收起" : "逐題檢視 / 改分"}
                    </button>
                    {r.status === "in_progress" && (
                      <button
                        onClick={() => {
                          const m = prompt("加時幾分鐘？（0 = 取消加時）", String(r.extra_minutes || 0));
                          if (m === null) return;
                          void act({ action: "extra_time", attemptId: r.id, minutes: Number(m) });
                        }}
                      >
                        加時
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={9} className="muted">
                  還沒有任何人作答。
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {openId && detail && (
        <>
          <h2>
            {detail.student.student_no} {detail.student.name} — 逐題明細
          </h2>
          <div className="row compact" style={{ marginBottom: 12 }}>
            <button
              disabled={busy}
              onClick={() => void act({ action: "unlock_device", attemptId: detail.attemptId }, "已解除裝置綁定，考生可在新裝置重新進入")}
            >
              解除裝置鎖
            </button>
            {detail.status !== "in_progress" && (
              <button
                disabled={busy}
                onClick={() => {
                  if (confirm("讓這位考生重新回到作答狀態？（答案保留，可繼續作答）"))
                    void act({ action: "reopen_attempt", attemptId: detail.attemptId }, "已重新開放作答");
                }}
              >
                重新開放作答
              </button>
            )}
            <button
              className="btn-danger"
              disabled={busy}
              onClick={() => {
                if (confirm("⚠ 刪除這位考生的整份作答（含分數）？無法復原。\n刪除後他可以重新進場考一次。"))
                  void act({ action: "void_attempt", attemptId: detail.attemptId }, "已刪除該考生的作答");
              }}
            >
              作廢重考
            </button>
          </div>

          {detail.items.map((it) => {
            const eff = it.manual_score !== null ? it.manual_score : it.auto_score;
            const isCorrect = it.kind === "mcq" && it.choice && it.choice === it.correct_option;
            return (
              <div
                className="card"
                key={it.questionId}
                style={{
                  borderLeft: `4px solid ${
                    it.kind === "mcq"
                      ? isCorrect
                        ? "var(--ok)"
                        : "var(--bad)"
                      : "var(--brand)"
                  }`,
                }}
              >
                <div className="spread" style={{ alignItems: "flex-start" }}>
                  <div style={{ flex: "1 1 420px" }}>
                    <div className="small muted">
                      第 {it.no} 題　·　{it.kind === "mcq" ? "選擇題" : "問答題"}　·　滿分 {it.points} 分
                    </div>
                    <div style={{ fontWeight: 600, marginTop: 3 }}>{it.stem}</div>
                  </div>
                  <div style={{ textAlign: "right", flex: "0 0 auto" }}>
                    <div className="small muted">得分</div>
                    <div className="big-num">{eff ?? "—"}</div>
                  </div>
                </div>

                {it.kind === "mcq" ? (
                  <div style={{ marginTop: 10 }}>
                    {it.options.map((o) => {
                      const chosen = o.label === it.choice;
                      const correct = o.label === it.correct_option;
                      return (
                        <div
                          key={o.label}
                          className="small"
                          style={{
                            padding: "4px 9px",
                            borderRadius: 6,
                            marginBottom: 3,
                            background: correct ? "#eefaf2" : chosen ? "var(--bad-bg)" : undefined,
                            fontWeight: chosen || correct ? 700 : 400,
                          }}
                        >
                          <strong>{o.label}</strong> {o.text}
                          {correct && <span className="pill pill-ok" style={{ marginLeft: 8 }}>正解</span>}
                          {chosen && !correct && (
                            <span className="pill pill-bad" style={{ marginLeft: 8 }}>考生選這個</span>
                          )}
                        </div>
                      );
                    })}
                    {!it.choice && <div className="small muted">（未作答）</div>}
                    <div className="small muted" style={{ marginTop: 6 }}>
                      這位考生畫面上的選項順序：
                      {it.choiceDisplay ? `選了 ${it.choiceDisplay}` : "未選"}
                      ，正解顯示為 {it.correctDisplay ?? "—"}
                    </div>
                  </div>
                ) : (
                  <div style={{ marginTop: 10 }}>
                    <label>考生作答原文</label>
                    <div
                      style={{
                        whiteSpace: "pre-wrap",
                        background: "#fafbfc",
                        border: "1px solid var(--line)",
                        borderRadius: 8,
                        padding: "10px 12px",
                        fontSize: 14,
                        minHeight: 56,
                      }}
                    >
                      {it.text_answer?.trim() || <span className="muted">（未作答）</span>}
                    </div>

                    <label style={{ marginTop: 10 }}>關鍵字比對結果</label>
                    <div>
                      {it.keyword_groups.length === 0 && (
                        <span className="small muted">這題沒有設定關鍵字，需人工給分。</span>
                      )}
                      {it.keyword_groups.map((g, gi) => {
                        const m = it.matched.find((x) => x.groupIndex === gi);
                        return (
                          <div key={gi} className="small" style={{ marginBottom: 3 }}>
                            <span className={`pill ${m ? "pill-ok" : "pill-idle"}`}>
                              {m ? `+${g.points}` : "0"}
                            </span>{" "}
                            <span className="muted">{g.keywords.join(" | ")}</span>
                            {m && (
                              <span style={{ color: "var(--ok)", fontWeight: 700 }}>
                                　→ 命中「{m.hit}」
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <div className="row" style={{ marginTop: 12, alignItems: "flex-end" }}>
                      <div style={{ flex: "0 0 150px" }}>
                        <label>人工覆寫分數</label>
                        <input
                          type="number"
                          min={0}
                          max={it.points}
                          step="0.5"
                          defaultValue={it.manual_score ?? ""}
                          placeholder={`自動 ${it.auto_score ?? 0}`}
                          onBlur={(e) => {
                            const v = e.target.value.trim();
                            void act({
                              action: "manual_score",
                              attemptId: detail.attemptId,
                              questionId: it.questionId,
                              score: v === "" ? null : Number(v),
                            });
                          }}
                        />
                      </div>
                      <div style={{ flex: "0 0 auto" }}>
                        <button
                          onClick={() =>
                            void act({
                              action: "manual_score",
                              attemptId: detail.attemptId,
                              questionId: it.questionId,
                              score: null,
                            })
                          }
                        >
                          回到自動評分（{it.auto_score ?? 0} 分）
                        </button>
                      </div>
                      <div className="small muted" style={{ flex: "1 1 200px" }}>
                        填入數字後離開欄位即自動儲存並重算總分；留空代表採用自動評分。
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </>
      )}

      <div className="note">
        <strong>建議流程：</strong>考完先按「全部重新計分」確認分數，再逐一檢視 12 位考生的問答題原文，
        抓不到關鍵字但答對意思的就手動補分。選擇題不需要人工檢查。
      </div>
    </main>
  );
}
