import { sql } from "./db";
import { jsonArray } from "./json";
import type { Exam, KeywordGroup, Option, Question } from "./types";

/** 把資料庫回來的 jsonb 欄位整理成確定的陣列型別 */
export function normalizeQuestion(q: Question): Question {
  return {
    ...q,
    points: Number(q.points),
    options: jsonArray<Option>(q.options),
    keyword_groups: jsonArray<KeywordGroup>(q.keyword_groups),
  };
}

export async function getExamByCode(code: string): Promise<Exam | null> {
  const rows = await sql<Exam[]>`
    SELECT * FROM exams WHERE upper(code) = upper(${code}) LIMIT 1`;
  return rows[0] ?? null;
}

export async function getExamById(id: number): Promise<Exam | null> {
  const rows = await sql<Exam[]>`SELECT * FROM exams WHERE id = ${id} LIMIT 1`;
  return rows[0] ?? null;
}

/** 系統只用一場「現行考試」；沒有就回 null */
export async function getCurrentExam(): Promise<Exam | null> {
  const rows = await sql<Exam[]>`SELECT * FROM exams ORDER BY id LIMIT 1`;
  return rows[0] ?? null;
}

export async function getQuestions(examId: number): Promise<Question[]> {
  const rows = await sql<Question[]>`
    SELECT * FROM questions WHERE exam_id = ${examId}
    ORDER BY kind DESC, order_index, id`;
  return rows.map(normalizeQuestion);
}

export async function getQuestionsByIds(ids: number[]): Promise<Question[]> {
  if (ids.length === 0) return [];
  const rows = await sql<Question[]>`
    SELECT * FROM questions WHERE id = ANY(${ids}::int[])`;
  const byId = new Map(rows.map((r) => [r.id, normalizeQuestion(r)]));
  return ids.map((id) => byId.get(id)).filter(Boolean) as Question[];
}

export interface Timing {
  serverNow: number;
  startedAt: number | null;
  deadline: number | null;
  remainingMs: number | null;
  expired: boolean;
}

export function computeTiming(
  exam: Exam,
  attempt?: { started_at?: string | Date | null; extra_minutes?: number } | null
): Timing {
  const now = Date.now();
  if (!exam.started_at) {
    return { serverNow: now, startedAt: null, deadline: null, remainingMs: null, expired: false };
  }
  const start = new Date(exam.started_at).getTime();
  const extra = (attempt?.extra_minutes ?? 0) * 60_000;
  let deadline = start + exam.duration_minutes * 60_000 + extra;

  if (exam.ended_at) {
    const ended = new Date(exam.ended_at).getTime();
    deadline = Math.min(deadline, ended);
  }
  const remaining = deadline - now;
  return {
    serverNow: now,
    startedAt: start,
    deadline,
    remainingMs: Math.max(0, remaining),
    expired: remaining <= 0,
  };
}

export function totalPoints(questions: Question[]) {
  const active = questions.filter((q) => q.active);
  return active.reduce((a, q) => a + Number(q.points), 0);
}

/** 依設定計算「考生實際會拿到的總分」 */
export function paperTotalPoints(exam: Exam, questions: Question[]) {
  const active = questions.filter((q) => q.active);
  const mcq = active.filter((q) => q.kind === "mcq");
  const essay = active.filter((q) => q.kind === "essay");
  if (!exam.draw_enabled) {
    return active.reduce((a, q) => a + Number(q.points), 0);
  }
  const takeMcq = Math.min(exam.mcq_draw_count, mcq.length);
  const takeEssay = Math.min(exam.essay_draw_count, essay.length);
  // 抽題時假設同類題目配分相同（控制台會提醒不一致）
  const mcqPts = mcq.length ? Number(mcq[0].points) : 0;
  const essayPts = essay.length ? Number(essay[0].points) : 0;
  return takeMcq * mcqPts + takeEssay * essayPts;
}

export function pointsConsistency(questions: Question[]) {
  const active = questions.filter((q) => q.active);
  const u = (k: string) =>
    [...new Set(active.filter((q) => q.kind === k).map((q) => Number(q.points)))];
  return { mcq: u("mcq"), essay: u("essay") };
}
