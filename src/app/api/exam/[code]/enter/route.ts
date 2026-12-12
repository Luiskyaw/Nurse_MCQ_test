import crypto from "node:crypto";
import { cookies } from "next/headers";
import { jsonb, sql } from "@/lib/db";
import { bad, clientIp, ok, readJson } from "@/lib/api";
import { EXAMINEE_COOKIE, seal } from "@/lib/auth";
import { computeTiming, getExamByCode, getQuestions } from "@/lib/exam";
import { buildPaper } from "@/lib/shuffle";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ code: string }> }
) {
  const { code } = await params;
  const exam = await getExamByCode(code);
  if (!exam) return bad("找不到這場考試", 404);
  if (exam.status === "ended") return bad("這場考試已經結束了", 403);

  const b = await readJson<{ studentId?: number; accessCode?: string }>(req);
  const studentId = Number(b?.studentId);
  if (!studentId) return bad("請先選擇你的學號與姓名");

  const srows = await sql<{ id: number; name: string; student_no: string; access_code: string }[]>`
    SELECT id, name, student_no, access_code FROM students WHERE id=${studentId} LIMIT 1`;
  const student = srows[0];
  if (!student) return bad("找不到這位考生，請找老師");

  if (exam.require_access_code) {
    const input = (b?.accessCode ?? "").trim();
    if (!input) return bad("請輸入老師給你的 4 位數入場碼");
    const a = crypto.createHash("sha256").update(input).digest();
    const c = crypto.createHash("sha256").update(student.access_code).digest();
    if (!crypto.timingSafeEqual(a, c)) {
      await new Promise((r) => setTimeout(r, 500));
      return bad("入場碼不正確");
    }
  }

  const existing = await sql<
    { id: number; status: string; device_token: string | null }[]
  >`SELECT id, status, device_token FROM attempts WHERE exam_id=${exam.id} AND student_id=${studentId} LIMIT 1`;

  const setCookie = async (payload: Record<string, unknown>) => {
    const c = await cookies();
    c.set(EXAMINEE_COOKIE, seal(payload, 60 * 60 * 6), {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 6,
    });
  };

  // 已交卷 → 不讓重考
  if (existing[0] && ["submitted", "auto_submitted"].includes(existing[0].status)) {
    return bad("你已經交卷了，不能重新作答。若有問題請找老師。", 403);
  }

  // 考試還沒開始 → 進等待室，先不建作答紀錄
  if (exam.status !== "running") {
    const deviceToken = crypto.randomBytes(16).toString("hex");
    await setCookie({ examId: exam.id, studentId, deviceToken });
    return ok({
      waiting: true,
      student: { name: student.name, student_no: student.student_no },
    });
  }

  const timing = computeTiming(exam);
  if (timing.expired) return bad("考試時間已經結束了", 403);

  // 進行中 → 建立或接續作答
  let attemptId: number;
  let deviceToken: string;

  if (existing[0] && existing[0].status === "in_progress") {
    attemptId = existing[0].id;
    // 每次重新進場都換一組新的裝置識別：
    // 同一學號只允許一個有效視窗，最後進來的那個生效，舊視窗會收到 409。
    deviceToken = crypto.randomBytes(16).toString("hex");
    await sql`
      UPDATE attempts SET device_token=${deviceToken}, last_seen_at=now() WHERE id=${attemptId}`;
    await sql`INSERT INTO events (attempt_id, kind, meta) VALUES (${attemptId}, 'rejoin', ${jsonb({ ip: clientIp(req) })})`;
  } else {
    const questions = await getQuestions(exam.id);
    const paper = buildPaper(questions, {
      drawEnabled: exam.draw_enabled,
      mcqDrawCount: exam.mcq_draw_count,
      essayDrawCount: exam.essay_draw_count,
      randomizeQuestions: exam.randomize_questions,
      randomizeOptions: exam.randomize_options,
    });
    if (paper.questionIds.length === 0) return bad("老師還沒設定題目，請告知老師", 500);

    deviceToken = crypto.randomBytes(16).toString("hex");
    const inserted = await sql<{ id: number }[]>`
      INSERT INTO attempts (exam_id, student_id, question_ids, option_maps, device_token, ip, user_agent, last_seen_at)
      VALUES (${exam.id}, ${studentId}, ${jsonb(paper.questionIds)}, ${jsonb(paper.optionMaps)},
              ${deviceToken}, ${clientIp(req)}, ${req.headers.get("user-agent") ?? ""}, now())
      ON CONFLICT (exam_id, student_id) DO UPDATE SET
        status='in_progress', device_token=EXCLUDED.device_token, last_seen_at=now()
      RETURNING id`;
    attemptId = inserted[0].id;
  }

  await setCookie({ examId: exam.id, studentId, attemptId, deviceToken });
  return ok({ started: true, student: { name: student.name, student_no: student.student_no } });
}
