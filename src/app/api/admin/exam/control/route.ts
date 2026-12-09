import { sql } from "@/lib/db";
import { bad, guardAdmin, ok, readJson } from "@/lib/api";
import { getCurrentExam, getQuestions } from "@/lib/exam";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const g = await guardAdmin();
  if (g) return g;
  const exam = await getCurrentExam();
  if (!exam) return bad("找不到考試", 404);
  const b = await readJson<{ action?: string; confirm?: string }>(req);
  const action = b?.action;

  if (action === "start") {
    if (exam.status === "running") return bad("考試已在進行中");
    const questions = await getQuestions(exam.id);
    const active = questions.filter((q) => q.active);
    const mcq = active.filter((q) => q.kind === "mcq").length;
    const essay = active.filter((q) => q.kind === "essay").length;
    if (active.length === 0) return bad("題庫是空的，請先匯入題目");
    if (exam.draw_enabled) {
      if (mcq < exam.mcq_draw_count)
        return bad(`選擇題題庫只有 ${mcq} 題，不足設定的抽 ${exam.mcq_draw_count} 題`);
      if (essay < exam.essay_draw_count)
        return bad(`問答題題庫只有 ${essay} 題，不足設定的抽 ${exam.essay_draw_count} 題`);
    }
    const [{ count }] = await sql<{ count: string }[]>`
      SELECT count(*)::text AS count FROM students`;
    if (Number(count) === 0) return bad("還沒有考生名單，請先匯入學號姓名");

    await sql`UPDATE exams SET status='running', started_at=now(), ended_at=NULL WHERE id=${exam.id}`;
    return ok({ started: true });
  }

  if (action === "stop") {
    await sql`UPDATE exams SET status='ended', ended_at=now() WHERE id=${exam.id}`;
    // 把還沒交卷的強制收卷（分數交由 /api/admin/results 重算時處理）
    await sql`
      UPDATE attempts SET status='auto_submitted', submitted_at=now()
      WHERE exam_id=${exam.id} AND status='in_progress'`;
    return ok({ stopped: true });
  }

  if (action === "reopen") {
    if (!exam.started_at) return bad("這場考試還沒開始過");
    await sql`UPDATE exams SET status='running', ended_at=NULL WHERE id=${exam.id}`;
    return ok({ reopened: true });
  }

  if (action === "reset_attempts") {
    if (b?.confirm !== "RESET") return bad("需要確認字串 RESET");
    await sql`DELETE FROM attempts WHERE exam_id=${exam.id}`;
    await sql`UPDATE exams SET status='draft', started_at=NULL, ended_at=NULL WHERE id=${exam.id}`;
    return ok({ reset: true });
  }

  return bad("未知的動作");
}
