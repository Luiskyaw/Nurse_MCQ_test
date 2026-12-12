import { sql } from "@/lib/db";
import { bad, guardAdmin, ok } from "@/lib/api";
import { computeTiming, getCurrentExam } from "@/lib/exam";

export const dynamic = "force-dynamic";

interface Row {
  student_id: number;
  student_no: string;
  name: string;
  attempt_id: number | null;
  status: string | null;
  started_at: string | null;
  submitted_at: string | null;
  extra_minutes: number | null;
  violation_count: number | null;
  last_seen_at: string | null;
  total_questions: number | null;
  answered: number | null;
  fullscreen_exits: number | null;
  blurs: number | null;
}

export async function GET() {
  const g = await guardAdmin();
  if (g) return g;
  const exam = await getCurrentExam();
  if (!exam) return bad("找不到考試", 404);

  const rows = await sql<Row[]>`
    SELECT
      s.id AS student_id, s.student_no, s.name,
      a.id AS attempt_id, a.status, a.started_at, a.submitted_at,
      a.extra_minutes, a.violation_count, a.last_seen_at,
      jsonb_array_length(COALESCE(a.question_ids, '[]'::jsonb)) AS total_questions,
      (SELECT count(*) FROM answers an
         WHERE an.attempt_id = a.id
           AND (an.choice IS NOT NULL OR COALESCE(btrim(an.text_answer), '') <> '')) AS answered,
      (SELECT count(*) FROM events e WHERE e.attempt_id = a.id AND e.kind='fullscreen_exit') AS fullscreen_exits,
      (SELECT count(*) FROM events e WHERE e.attempt_id = a.id AND e.kind IN ('blur','hidden')) AS blurs
    FROM students s
    LEFT JOIN attempts a ON a.student_id = s.id AND a.exam_id = ${exam.id}
    ORDER BY s.student_no`;

  const now = Date.now();
  const list = rows.map((r) => {
    const t = computeTiming(exam, { extra_minutes: r.extra_minutes ?? 0 });
    return {
      ...r,
      answered: Number(r.answered ?? 0),
      total_questions: Number(r.total_questions ?? 0),
      violation_count: Number(r.violation_count ?? 0),
      fullscreen_exits: Number(r.fullscreen_exits ?? 0),
      blurs: Number(r.blurs ?? 0),
      remainingMs: r.attempt_id && r.status === "in_progress" ? t.remainingMs : null,
      onlineSecondsAgo: r.last_seen_at
        ? Math.round((now - new Date(r.last_seen_at).getTime()) / 1000)
        : null,
    };
  });

  const timing = computeTiming(exam);
  return ok({
    exam: {
      title: exam.title,
      status: exam.status,
      code: exam.code,
      durationMinutes: exam.duration_minutes,
      maxViolations: exam.max_violations,
    },
    timing,
    serverNow: now,
    students: list,
  });
}
