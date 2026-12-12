import { sql } from "@/lib/db";
import { bad, clampInt, guardAdmin, ok, readJson } from "@/lib/api";
import { getCurrentExam, getQuestions, paperTotalPoints, pointsConsistency, totalPoints } from "@/lib/exam";

export const dynamic = "force-dynamic";

export async function GET() {
  const g = await guardAdmin();
  if (g) return g;
  const exam = await getCurrentExam();
  if (!exam) return bad("找不到考試，請先執行 npm run db:push", 404);
  const questions = await getQuestions(exam.id);
  const mcq = questions.filter((q) => q.kind === "mcq");
  const essay = questions.filter((q) => q.kind === "essay");
  const [{ count: attempts }] = await sql<{ count: string }[]>`
    SELECT count(*)::text AS count FROM attempts WHERE exam_id = ${exam.id}`;
  const [{ count: studentCount }] = await sql<{ count: string }[]>`
    SELECT count(*)::text AS count FROM students`;
  return ok({
    exam,
    stats: {
      mcqTotal: mcq.length,
      mcqActive: mcq.filter((q) => q.active).length,
      essayTotal: essay.length,
      essayActive: essay.filter((q) => q.active).length,
      bankPoints: totalPoints(questions),
      paperPoints: paperTotalPoints(exam, questions),
      consistency: pointsConsistency(questions),
      attempts: Number(attempts),
      students: Number(studentCount),
    },
  });
}

interface Patch {
  title?: string;
  duration_minutes?: number;
  mcq_default_points?: number;
  essay_default_points?: number;
  draw_enabled?: boolean;
  mcq_draw_count?: number;
  essay_draw_count?: number;
  randomize_questions?: boolean;
  randomize_options?: boolean;
  allow_back?: boolean;
  one_per_page?: boolean;
  require_fullscreen?: boolean;
  block_copy?: boolean;
  max_violations?: number;
  require_access_code?: boolean;
}

export async function PATCH(req: Request) {
  const g = await guardAdmin();
  if (g) return g;
  const exam = await getCurrentExam();
  if (!exam) return bad("找不到考試", 404);
  const b = await readJson<Patch>(req);
  if (!b) return bad("資料格式錯誤");

  if (exam.status === "running")
    return bad("考試進行中，請先結束考試再修改設定。（若只要加時，請用成績頁的個別加時）");

  const v = {
    title: (b.title ?? exam.title).trim().slice(0, 120) || exam.title,
    duration_minutes: clampInt(b.duration_minutes ?? exam.duration_minutes, 1, 600, 40),
    mcq_default_points: clampInt(b.mcq_default_points ?? exam.mcq_default_points, 0, 100, 4),
    essay_default_points: clampInt(b.essay_default_points ?? exam.essay_default_points, 0, 100, 6),
    draw_enabled: b.draw_enabled ?? exam.draw_enabled,
    mcq_draw_count: clampInt(b.mcq_draw_count ?? exam.mcq_draw_count, 0, 500, 22),
    essay_draw_count: clampInt(b.essay_draw_count ?? exam.essay_draw_count, 0, 100, 2),
    randomize_questions: b.randomize_questions ?? exam.randomize_questions,
    randomize_options: b.randomize_options ?? exam.randomize_options,
    allow_back: b.allow_back ?? exam.allow_back,
    one_per_page: b.one_per_page ?? exam.one_per_page,
    require_fullscreen: b.require_fullscreen ?? exam.require_fullscreen,
    block_copy: b.block_copy ?? exam.block_copy,
    max_violations: clampInt(b.max_violations ?? exam.max_violations, 0, 99, 0),
    require_access_code: b.require_access_code ?? exam.require_access_code,
  };

  await sql`UPDATE exams SET ${sql(v)} WHERE id = ${exam.id}`;
  return ok({ saved: true });
}
