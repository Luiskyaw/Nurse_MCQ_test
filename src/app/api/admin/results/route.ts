import { sql } from "@/lib/db";
import { bad, guardAdmin, num, ok, readJson } from "@/lib/api";
import { getCurrentExam, getQuestionsByIds, paperTotalPoints, getQuestions } from "@/lib/exam";
import { regradeAttempt } from "@/lib/attempt";
import { originalLabelToDisplay } from "@/lib/shuffle";
import { jsonArray, jsonObject } from "@/lib/json";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const g = await guardAdmin();
  if (g) return g;
  const exam = await getCurrentExam();
  if (!exam) return bad("找不到考試", 404);

  const detailFor = Number(new URL(req.url).searchParams.get("attempt") || 0);

  const rows = await sql`
    SELECT a.id, a.student_id, s.student_no, s.name, a.status, a.started_at, a.submitted_at,
           a.mcq_score, a.essay_score, a.total_score, a.violation_count, a.extra_minutes,
           jsonb_array_length(COALESCE(a.question_ids,'[]'::jsonb)) AS question_count,
           (SELECT count(*) FROM answers an WHERE an.attempt_id=a.id AND an.manual_score IS NOT NULL) AS manual_count
    FROM attempts a
    JOIN students s ON s.id = a.student_id
    WHERE a.exam_id = ${exam.id}
    ORDER BY s.student_no`;

  const allQuestions = await getQuestions(exam.id);

  let detail = null;
  if (detailFor) {
    const arows = await sql<
      {
        id: number;
        question_ids: number[];
        option_maps: Record<string, string[]>;
        student_no: string;
        name: string;
        status: string;
      }[]
    >`SELECT a.id, a.question_ids, a.option_maps, s.student_no, s.name, a.status
       FROM attempts a JOIN students s ON s.id=a.student_id
       WHERE a.id=${detailFor} AND a.exam_id=${exam.id} LIMIT 1`;
    const at = arows[0];
    if (at) {
      const questions = await getQuestionsByIds(jsonArray<number>(at.question_ids).map(Number));
      const answers = await sql`
        SELECT question_id, choice, text_answer, auto_score, manual_score, matched
        FROM answers WHERE attempt_id=${at.id}`;
      const byQ = new Map(answers.map((a) => [a.question_id as number, a]));
      detail = {
        attemptId: at.id,
        student: { student_no: at.student_no, name: at.name },
        status: at.status,
        items: questions.map((q, i) => {
          const a = byQ.get(q.id);
          const map = jsonObject<Record<string, string[]>>(at.option_maps, {})[String(q.id)];
          return {
            no: i + 1,
            questionId: q.id,
            kind: q.kind,
            stem: q.stem,
            points: Number(q.points),
            options: q.options,
            correct_option: q.correct_option,
            keyword_groups: q.keyword_groups,
            choice: (a?.choice as string | null) ?? null,
            choiceDisplay: originalLabelToDisplay((a?.choice as string | null) ?? null, map),
            correctDisplay: originalLabelToDisplay(q.correct_option, map),
            text_answer: (a?.text_answer as string | null) ?? null,
            auto_score: a?.auto_score === null || a?.auto_score === undefined ? null : Number(a.auto_score),
            manual_score: a?.manual_score === null || a?.manual_score === undefined ? null : Number(a.manual_score),
            matched: a?.matched ?? [],
          };
        }),
      };
    }
  }

  return ok({
    exam,
    fullMarks: paperTotalPoints(exam, allQuestions),
    results: rows,
    detail,
  });
}

export async function POST(req: Request) {
  const g = await guardAdmin();
  if (g) return g;
  const exam = await getCurrentExam();
  if (!exam) return bad("找不到考試", 404);

  const b = await readJson<{
    action?: string;
    attemptId?: number;
    questionId?: number;
    score?: number | null;
    minutes?: number;
  }>(req);

  if (b?.action === "regrade_all") {
    const ids = await sql<{ id: number }[]>`
      SELECT id FROM attempts WHERE exam_id=${exam.id} AND status <> 'voided'`;
    for (const r of ids) await regradeAttempt(r.id);
    return ok({ regraded: ids.length });
  }

  const attemptId = Number(b?.attemptId);
  if (!attemptId) return bad("缺少 attemptId");
  const belongs = await sql`SELECT 1 FROM attempts WHERE id=${attemptId} AND exam_id=${exam.id}`;
  if (belongs.length === 0) return bad("找不到作答紀錄", 404);

  if (b?.action === "manual_score") {
    const qid = Number(b.questionId);
    if (!qid) return bad("缺少 questionId");
    const score = b.score === null || b.score === undefined ? null : Math.max(0, num(b.score, 0));
    await sql`
      INSERT INTO answers (attempt_id, question_id, manual_score, updated_at)
      VALUES (${attemptId}, ${qid}, ${score}, now())
      ON CONFLICT (attempt_id, question_id)
      DO UPDATE SET manual_score=EXCLUDED.manual_score, updated_at=now()`;
    const r = await regradeAttempt(attemptId);
    return ok({ updated: true, total: r?.total ?? null });
  }

  if (b?.action === "extra_time") {
    const m = Math.max(0, Math.min(180, Math.round(num(b.minutes, 0))));
    await sql`UPDATE attempts SET extra_minutes=${m} WHERE id=${attemptId}`;
    return ok({ extra_minutes: m });
  }

  if (b?.action === "unlock_device") {
    await sql`UPDATE attempts SET device_token=NULL WHERE id=${attemptId}`;
    return ok({ unlocked: true });
  }

  if (b?.action === "reopen_attempt") {
    await sql`
      UPDATE attempts SET status='in_progress', submitted_at=NULL, device_token=NULL
      WHERE id=${attemptId}`;
    return ok({ reopened: true });
  }

  if (b?.action === "void_attempt") {
    await sql`DELETE FROM attempts WHERE id=${attemptId}`;
    return ok({ voided: true });
  }

  if (b?.action === "regrade") {
    const r = await regradeAttempt(attemptId);
    return ok({ total: r?.total ?? null });
  }

  return bad("未知的動作");
}
