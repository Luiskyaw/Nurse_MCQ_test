import { bad, ok, readJson } from "@/lib/api";
import { getExaminee } from "@/lib/auth";
import { finalizeAttempt, getAttempt } from "@/lib/attempt";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const sess = await getExaminee();
  if (!sess?.attemptId) return bad("尚未開始作答", 401);
  const attempt = await getAttempt(sess.attemptId);
  if (!attempt) return bad("找不到作答紀錄", 404);
  if (attempt.device_token && attempt.device_token !== sess.deviceToken)
    return bad("這個帳號已在其他裝置作答中", 409);
  if (attempt.status !== "in_progress") return ok({ phase: "done" });

  const b = await readJson<{ auto?: boolean }>(req);
  await finalizeAttempt(attempt.id, b?.auto ? "auto_submitted" : "submitted");
  // 刻意不回傳任何分數
  return ok({ phase: "done" });
}
