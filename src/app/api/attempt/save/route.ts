import { sql } from "@/lib/db";
import { bad, ok, readJson } from "@/lib/api";
import { getExaminee } from "@/lib/auth";
import { computeTiming, getExamById } from "@/lib/exam";
import { displayLabelToOriginal } from "@/lib/shuffle";
import { finalizeAttempt, getAttempt } from "@/lib/attempt";

export const dynamic = "force-dynamic";

const GRACE_MS = 10_000; // 容忍前後端時鐘誤差

interface Item {
  questionId: number;
  choice?: string | null;
  text?: string | null;
}

export async function POST(req: Request) {
  const sess = await getExaminee();
  if (!sess?.attemptId) return bad("尚未開始作答", 401);

  const attempt = await getAttempt(sess.attemptId);
  if (!attempt) return bad("找不到作答紀錄", 404);
  if (attempt.device_token && attempt.device_token !== sess.deviceToken)
    return bad("這個帳號已在其他裝置作答中", 409);
  if (attempt.status !== "in_progress") return ok({ phase: "done" });

  const exam = await getExamById(attempt.exam_id);
  if (!exam) return bad("找不到考試", 404);

  const timing = computeTiming(exam, attempt);
  if (exam.status === "ended" || (timing.deadline && Date.now() > timing.deadline + GRACE_MS)) {
    await finalizeAttempt(attempt.id, "auto_submitted");
    return ok({ phase: "done", reason: "time_up" });
  }

  const b = await readJson<{ items?: Item[] }>(req);
  const items = Array.isArray(b?.items) ? b!.items!.slice(0, 200) : [];
  if (items.length === 0) return ok({ saved: 0 });

  const allowed = new Set(attempt.question_ids ?? []);
  const maps = attempt.option_maps ?? {};
  let saved = 0;

  await sql.begin(async (tx) => {
    for (const it of items) {
      const qid = Number(it.questionId);
      if (!allowed.has(qid)) continue;
      const choice =
        it.choice === undefined ? undefined : displayLabelToOriginal(it.choice, maps[String(qid)]);
      const text =
        it.text === undefined ? undefined : String(it.text ?? "").slice(0, 8000);

      if (choice !== undefined) {
        await tx`
          INSERT INTO answers (attempt_id, question_id, choice, updated_at)
          VALUES (${attempt.id}, ${qid}, ${choice}, now())
          ON CONFLICT (attempt_id, question_id)
          DO UPDATE SET choice=EXCLUDED.choice, updated_at=now()`;
      }
      if (text !== undefined) {
        await tx`
          INSERT INTO answers (attempt_id, question_id, text_answer, updated_at)
          VALUES (${attempt.id}, ${qid}, ${text}, now())
          ON CONFLICT (attempt_id, question_id)
          DO UPDATE SET text_answer=EXCLUDED.text_answer, updated_at=now()`;
      }
      saved++;
    }
    await tx`UPDATE attempts SET last_seen_at=now() WHERE id=${attempt.id}`;
  });

  return ok({ saved, remainingMs: timing.remainingMs });
}
