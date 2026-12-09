import { bad, guardAdmin, ok } from "@/lib/api";
import { extractText, tidyForParsing } from "@/lib/extract";
import { parseQuestionText } from "@/lib/parse";
import { getCurrentExam } from "@/lib/exam";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_BYTES = 15 * 1024 * 1024;

export async function POST(req: Request) {
  const g = await guardAdmin();
  if (g) return g;
  const exam = await getCurrentExam();
  if (!exam) return bad("找不到考試", 404);

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return bad("上傳失敗，請重試");
  }
  const file = form.get("file");
  if (!(file instanceof File)) return bad("沒有收到檔案");
  if (file.size === 0) return bad("檔案是空的");
  if (file.size > MAX_BYTES) return bad("檔案超過 15MB");

  const buf = Buffer.from(await file.arrayBuffer());
  try {
    const { text, note } = await extractText(buf, file.name);
    const tidy = tidyForParsing(text);
    const parsed = parseQuestionText(tidy, {
      mcq: exam.mcq_default_points,
      essay: exam.essay_default_points,
    });
    return ok({ filename: file.name, text: tidy, note, ...parsed });
  } catch (e) {
    return bad((e as Error).message || "解析失敗");
  }
}
