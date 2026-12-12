import { bad, ok } from "@/lib/api";
import { computeTiming, getExamByCode } from "@/lib/exam";

export const dynamic = "force-dynamic";

/** 等待室輪詢用：只回最少量資訊 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ code: string }> }
) {
  const { code } = await params;
  const exam = await getExamByCode(code);
  if (!exam) return bad("找不到這場考試", 404);
  const t = computeTiming(exam);
  return ok({
    title: exam.title,
    status: exam.status,
    serverNow: t.serverNow,
    startedAt: t.startedAt,
    durationMinutes: exam.duration_minutes,
  });
}
