import { sql } from "@/lib/db";
import { bad, guardAdmin, ok } from "@/lib/api";
import { getCurrentExam } from "@/lib/exam";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const g = await guardAdmin();
  if (g) return g;
  const exam = await getCurrentExam();
  if (!exam) return bad("找不到考試", 404);
  const attemptId = Number(new URL(req.url).searchParams.get("attempt") || 0);

  const events = attemptId
    ? await sql`
        SELECT e.kind, e.meta, e.created_at FROM events e
        JOIN attempts a ON a.id = e.attempt_id
        WHERE e.attempt_id=${attemptId} AND a.exam_id=${exam.id}
        ORDER BY e.created_at DESC LIMIT 300`
    : await sql`
        SELECT e.kind, e.meta, e.created_at, s.student_no, s.name
        FROM events e
        JOIN attempts a ON a.id = e.attempt_id
        JOIN students s ON s.id = a.student_id
        WHERE a.exam_id=${exam.id}
        ORDER BY e.created_at DESC LIMIT 300`;

  return ok({ events });
}
