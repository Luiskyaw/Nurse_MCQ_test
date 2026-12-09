import { jsonb, sql } from "@/lib/db";
import { getQuestionsByIds } from "@/lib/exam";
import { gradeAttempt, type AnswerRow } from "@/lib/grade";
import type { Question } from "@/lib/types";
import { jsonArray, jsonObject } from "@/lib/json";

export interface AttemptRow {
  id: number;
  exam_id: number;
  student_id: number;
  status: "in_progress" | "submitted" | "auto_submitted" | "voided";
  started_at: string;
  submitted_at: string | null;
  extra_minutes: number;
  question_ids: number[];
  option_maps: Record<string, string[]>;
  device_token: string | null;
  violation_count: number;
}

export async function getAttempt(id: number): Promise<AttemptRow | null> {
  const rows = await sql<AttemptRow[]>`SELECT * FROM attempts WHERE id=${id} LIMIT 1`;
  const a = rows[0];
  if (!a) return null;
  return {
    ...a,
    question_ids: jsonArray<number>(a.question_ids).map(Number),
    option_maps: jsonObject<Record<string, string[]>>(a.option_maps, {}),
  };
}

/** 重新計分並寫回（交卷時、老師改關鍵字/配分後重算時都用這個） */
export async function regradeAttempt(attemptId: number): Promise<{
  total: number;
  mcq: number;
  essay: number;
} | null> {
  const attempt = await getAttempt(attemptId);
  if (!attempt) return null;

  const questions: Question[] = await getQuestionsByIds(attempt.question_ids ?? []);
  const answers = await sql<AnswerRow[]>`
    SELECT question_id, choice, text_answer, manual_score
    FROM answers WHERE attempt_id=${attemptId}`;

  const r = gradeAttempt(questions, answers);

  await sql.begin(async (tx) => {
    for (const g of r.graded) {
      await tx`
        INSERT INTO answers (attempt_id, question_id, auto_score, matched)
        VALUES (${attemptId}, ${g.question_id}, ${g.auto_score}, ${jsonb(g.matched)})
        ON CONFLICT (attempt_id, question_id)
        DO UPDATE SET auto_score = EXCLUDED.auto_score, matched = EXCLUDED.matched`;
    }
    await tx`
      UPDATE attempts SET
        mcq_score=${r.mcq_score}, essay_score=${r.essay_score},
        total_score=${r.total_score}, graded_at=now()
      WHERE id=${attemptId}`;
  });

  return { total: r.total_score, mcq: r.mcq_score, essay: r.essay_score };
}

export async function finalizeAttempt(
  attemptId: number,
  status: "submitted" | "auto_submitted"
) {
  await sql`
    UPDATE attempts SET status=${status}, submitted_at=COALESCE(submitted_at, now())
    WHERE id=${attemptId} AND status='in_progress'`;
  return regradeAttempt(attemptId);
}
