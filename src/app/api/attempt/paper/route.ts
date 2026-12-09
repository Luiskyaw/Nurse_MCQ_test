import { sql } from "@/lib/db";
import { bad, ok } from "@/lib/api";
import { getExaminee } from "@/lib/auth";
import { computeTiming, getExamById, getQuestionsByIds } from "@/lib/exam";
import { applyOptionMap, originalLabelToDisplay } from "@/lib/shuffle";
import { getAttempt } from "@/lib/attempt";
import { finalizeAttempt } from "@/lib/attempt";

export const dynamic = "force-dynamic";

export async function GET() {
  const sess = await getExaminee();
  if (!sess) return bad("尚未登入考試，請重新掃 QR code", 401);

  const exam = await getExamById(sess.examId);
  if (!exam) return bad("找不到考試", 404);

  if (!sess.attemptId) {
    const t = computeTiming(exam);
    return ok({ phase: "waiting", examStatus: exam.status, serverNow: t.serverNow, title: exam.title });
  }

  const attempt = await getAttempt(sess.attemptId);
  if (!attempt) return bad("找不到作答紀錄", 404);

  if (attempt.device_token && attempt.device_token !== sess.deviceToken)
    return bad("這個帳號已在其他視窗或裝置作答中。請關閉其他視窗，或找老師處理。", 409);

  if (attempt.status !== "in_progress")
    return ok({ phase: "done", examStatus: exam.status });

  const timing = computeTiming(exam, attempt);
  if (timing.expired || exam.status === "ended") {
    await finalizeAttempt(attempt.id, "auto_submitted");
    return ok({ phase: "done", examStatus: exam.status, reason: "time_up" });
  }

  const questions = await getQuestionsByIds(attempt.question_ids ?? []);
  const maps = attempt.option_maps ?? {};

  const publicQuestions = questions.map((q) => ({
    id: q.id,
    kind: q.kind,
    stem: q.stem,
    points: Number(q.points),
    options: q.kind === "mcq" ? applyOptionMap(q.options ?? [], maps[String(q.id)]) : [],
  }));

  const saved = await sql<
    { question_id: number; choice: string | null; text_answer: string | null }[]
  >`SELECT question_id, choice, text_answer FROM answers WHERE attempt_id=${attempt.id}`;

  const answers: Record<string, { choice?: string | null; text?: string | null }> = {};
  for (const a of saved) {
    answers[String(a.question_id)] = {
      choice: originalLabelToDisplay(a.choice, maps[String(a.question_id)]),
      text: a.text_answer,
    };
  }

  await sql`UPDATE attempts SET last_seen_at=now() WHERE id=${attempt.id}`;

  return ok({
    phase: "exam",
    title: exam.title,
    serverNow: timing.serverNow,
    deadline: timing.deadline,
    settings: {
      allowBack: exam.allow_back,
      onePerPage: exam.one_per_page,
      requireFullscreen: exam.require_fullscreen,
      blockCopy: exam.block_copy,
      maxViolations: exam.max_violations,
    },
    violationCount: attempt.violation_count,
    questions: publicQuestions,
    answers,
  });
}
