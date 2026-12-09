import { jsonb, sql } from "@/lib/db";
import { bad, clampInt, guardAdmin, ok, readJson } from "@/lib/api";
import { getCurrentExam, getQuestions } from "@/lib/exam";
import { parseQuestionText, type ParsedQuestion } from "@/lib/parse";
import type { KeywordGroup, Option } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET() {
  const g = await guardAdmin();
  if (g) return g;
  const exam = await getCurrentExam();
  if (!exam) return bad("找不到考試", 404);
  return ok({ exam, questions: await getQuestions(exam.id) });
}

/** 解析預覽（不存檔） */
export async function PUT(req: Request) {
  const g = await guardAdmin();
  if (g) return g;
  const exam = await getCurrentExam();
  if (!exam) return bad("找不到考試", 404);
  const b = await readJson<{ text?: string }>(req);
  if (!b?.text?.trim()) return bad("沒有收到題目文字");
  const result = parseQuestionText(b.text, {
    mcq: exam.mcq_default_points,
    essay: exam.essay_default_points,
  });
  return ok(result);
}

interface CommitBody {
  mode?: "replace" | "append";
  questions?: ParsedQuestion[];
}

/** 確認後寫入題庫 */
export async function POST(req: Request) {
  const g = await guardAdmin();
  if (g) return g;
  const exam = await getCurrentExam();
  if (!exam) return bad("找不到考試", 404);
  if (exam.status === "running") return bad("考試進行中，不能改題庫");

  const b = await readJson<CommitBody>(req);
  const list = b?.questions;
  if (!Array.isArray(list) || list.length === 0) return bad("沒有題目可以存");

  const cleaned = list.map((q, i) => {
    const kind = q.kind === "essay" ? "essay" : "mcq";
    const options: Option[] = Array.isArray(q.options)
      ? q.options
          .filter((o) => o && typeof o.text === "string" && o.text.trim())
          .map((o) => ({ label: String(o.label).toUpperCase().slice(0, 1), text: String(o.text).trim() }))
      : [];
    const groups: KeywordGroup[] = Array.isArray(q.keyword_groups)
      ? q.keyword_groups
          .map((gr) => ({
            points: Number(gr.points) || 0,
            keywords: (Array.isArray(gr.keywords) ? gr.keywords : [])
              .map((k) => String(k).trim())
              .filter(Boolean),
          }))
          .filter((gr) => gr.keywords.length > 0)
      : [];
    return {
      exam_id: exam.id,
      kind,
      order_index: i,
      stem: String(q.stem ?? "").trim(),
      options: kind === "mcq" ? options : [],
      correct_option:
        kind === "mcq" && q.correct_option ? String(q.correct_option).toUpperCase().slice(0, 1) : null,
      keyword_groups: kind === "essay" ? groups : [],
      points: clampInt(q.points, 0, 100, kind === "mcq" ? exam.mcq_default_points : exam.essay_default_points),
      active: true,
    };
  }).filter((q) => q.stem.length > 0);

  if (cleaned.length === 0) return bad("題目都是空的");

  await sql.begin(async (tx) => {
    if (b?.mode === "replace") {
      await tx`DELETE FROM questions WHERE exam_id = ${exam.id}`;
    } else {
      const [{ max }] = await tx<{ max: number | null }[]>`
        SELECT max(order_index) AS max FROM questions WHERE exam_id = ${exam.id}`;
      const offset = (max ?? -1) + 1;
      cleaned.forEach((q) => (q.order_index += offset));
    }
    for (const q of cleaned) {
      await tx`INSERT INTO questions ${tx(
        {
          ...q,
          options: jsonb(q.options) as unknown as string,
          keyword_groups: jsonb(q.keyword_groups) as unknown as string,
        },
        "exam_id", "kind", "order_index", "stem", "options",
        "correct_option", "keyword_groups", "points", "active"
      )}`;
    }
  });

  return ok({ saved: cleaned.length });
}

/** 單題修改 / 啟用停用 */
export async function PATCH(req: Request) {
  const g = await guardAdmin();
  if (g) return g;
  const exam = await getCurrentExam();
  if (!exam) return bad("找不到考試", 404);
  const b = await readJson<{
    id?: number;
    stem?: string;
    points?: number;
    correct_option?: string;
    active?: boolean;
    options?: Option[];
    keyword_groups?: KeywordGroup[];
  }>(req);
  if (!b?.id) return bad("缺少題目 id");

  const rows = await sql`SELECT kind FROM questions WHERE id=${b.id} AND exam_id=${exam.id}`;
  if (rows.length === 0) return bad("找不到題目", 404);
  const kind = rows[0].kind as string;

  if (exam.status === "running" && (b.stem !== undefined || b.options !== undefined || b.active !== undefined))
    return bad("考試進行中只能改配分與答案/關鍵字，不能改題目內容或啟用狀態");

  const patch: Record<string, unknown> = {};
  if (b.stem !== undefined) patch.stem = String(b.stem).trim();
  if (b.points !== undefined) patch.points = clampInt(b.points, 0, 100, 4);
  if (b.active !== undefined) patch.active = !!b.active;
  if (kind === "mcq" && b.correct_option !== undefined)
    patch.correct_option = String(b.correct_option).toUpperCase().slice(0, 1) || null;
  if (kind === "mcq" && b.options !== undefined)
    patch.options = jsonb(
      b.options.map((o) => ({ label: String(o.label).toUpperCase().slice(0, 1), text: String(o.text) }))
    );
  if (kind === "essay" && b.keyword_groups !== undefined)
    patch.keyword_groups = jsonb(
      b.keyword_groups.map((gr) => ({
        points: Number(gr.points) || 0,
        keywords: (gr.keywords || []).map((k) => String(k).trim()).filter(Boolean),
      }))
    );

  if (Object.keys(patch).length === 0) return bad("沒有要修改的欄位");
  await sql`UPDATE questions SET ${sql(patch)} WHERE id=${b.id} AND exam_id=${exam.id}`;
  return ok({ updated: true });
}

export async function DELETE(req: Request) {
  const g = await guardAdmin();
  if (g) return g;
  const exam = await getCurrentExam();
  if (!exam) return bad("找不到考試", 404);
  if (exam.status === "running") return bad("考試進行中，不能刪題");
  const url = new URL(req.url);
  const id = Number(url.searchParams.get("id"));
  const all = url.searchParams.get("all");
  if (all === "1") {
    await sql`DELETE FROM questions WHERE exam_id=${exam.id}`;
    return ok({ deletedAll: true });
  }
  if (!id) return bad("缺少 id");
  await sql`DELETE FROM questions WHERE id=${id} AND exam_id=${exam.id}`;
  return ok({ deleted: true });
}
