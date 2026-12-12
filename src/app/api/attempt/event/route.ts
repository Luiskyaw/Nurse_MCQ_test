import { jsonb, sql } from "@/lib/db";
import { bad, ok, readJson } from "@/lib/api";
import { getExaminee } from "@/lib/auth";
import { getAttempt } from "@/lib/attempt";

export const dynamic = "force-dynamic";

const VIOLATION_KINDS = new Set(["fullscreen_exit", "blur", "hidden"]);
const ALL_KINDS = new Set([
  "fullscreen_exit", "blur", "hidden", "copy", "paste", "contextmenu", "resize", "devtools",
]);

export async function POST(req: Request) {
  const sess = await getExaminee();
  if (!sess?.attemptId) return ok({ ignored: true });

  const attempt = await getAttempt(sess.attemptId);
  if (!attempt || attempt.status !== "in_progress") return ok({ ignored: true });

  const b = await readJson<{ kind?: string; meta?: Record<string, unknown> }>(req);
  const kind = String(b?.kind ?? "");
  if (!ALL_KINDS.has(kind)) return bad("未知的事件");

  await sql`
    INSERT INTO events (attempt_id, kind, meta)
    VALUES (${attempt.id}, ${kind}, ${jsonb(b?.meta ?? {})})`;

  let violationCount = attempt.violation_count;
  if (VIOLATION_KINDS.has(kind)) {
    const r = await sql<{ violation_count: number }[]>`
      UPDATE attempts SET violation_count = violation_count + 1, last_seen_at=now()
      WHERE id=${attempt.id} RETURNING violation_count`;
    violationCount = r[0]?.violation_count ?? violationCount;
  }
  return ok({ violationCount });
}
