import { sql } from "@/lib/db";
import { bad, ok } from "@/lib/api";
import { getExamByCode } from "@/lib/exam";

export const dynamic = "force-dynamic";

/** 給考生選名字用。不回傳入場碼。 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ code: string }> }
) {
  const { code } = await params;
  const exam = await getExamByCode(code);
  if (!exam) return bad("找不到這場考試", 404);

  const students = await sql<
    { id: number; student_no: string; name: string; taken: boolean; in_progress: boolean }[]
  >`
    SELECT s.id, s.student_no, s.name,
           COALESCE(a.status IN ('submitted', 'auto_submitted'), false) AS taken,
           COALESCE(a.status = 'in_progress', false) AS in_progress
    FROM students s
    LEFT JOIN attempts a ON a.student_id = s.id AND a.exam_id = ${exam.id}
    ORDER BY s.student_no`;

  return ok({
    exam: { title: exam.title, status: exam.status, requireAccessCode: exam.require_access_code },
    students,
  });
}
