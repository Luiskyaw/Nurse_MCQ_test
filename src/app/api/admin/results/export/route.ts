import { sql } from "@/lib/db";
import { bad, guardAdmin } from "@/lib/api";
import { getCurrentExam, getQuestions, paperTotalPoints } from "@/lib/exam";

export const dynamic = "force-dynamic";

function csvCell(v: unknown) {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function GET() {
  const g = await guardAdmin();
  if (g) return g;
  const exam = await getCurrentExam();
  if (!exam) return bad("找不到考試", 404);

  const rows = await sql`
    SELECT s.student_no, s.name, a.status, a.started_at, a.submitted_at,
           a.mcq_score, a.essay_score, a.total_score, a.violation_count,
           (SELECT count(*) FROM events e WHERE e.attempt_id=a.id AND e.kind='fullscreen_exit') AS fs_exits,
           (SELECT count(*) FROM events e WHERE e.attempt_id=a.id AND e.kind IN ('blur','hidden')) AS blurs
    FROM students s
    LEFT JOIN attempts a ON a.student_id=s.id AND a.exam_id=${exam.id}
    ORDER BY s.student_no`;

  const questions = await getQuestions(exam.id);
  const full = paperTotalPoints(exam, questions);

  const header = [
    "學號", "姓名", "狀態", "選擇題得分", "問答題得分", "總分", `滿分(${full})`,
    "違規次數", "離開全螢幕", "切換視窗", "開始時間", "交卷時間",
  ];
  const statusMap: Record<string, string> = {
    in_progress: "作答中",
    submitted: "已交卷",
    auto_submitted: "逾時自動交卷",
    voided: "作廢",
  };

  const lines = [header.map(csvCell).join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.student_no,
        r.name,
        r.status ? statusMap[r.status as string] ?? r.status : "未進場",
        r.mcq_score ?? "",
        r.essay_score ?? "",
        r.total_score ?? "",
        full,
        r.violation_count ?? "",
        r.fs_exits ?? "",
        r.blurs ?? "",
        r.started_at ? new Date(r.started_at as string).toLocaleString("zh-TW") : "",
        r.submitted_at ? new Date(r.submitted_at as string).toLocaleString("zh-TW") : "",
      ].map(csvCell).join(",")
    );
  }

  // BOM 讓 Excel 正確辨識 UTF-8 中文
  const body = "﻿" + lines.join("\r\n");
  const fname = `成績_${exam.code}_${new Date().toISOString().slice(0, 10)}.csv`;

  return new Response(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(fname)}`,
      "Cache-Control": "no-store",
    },
  });
}
