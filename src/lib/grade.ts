import type { KeywordGroup, Question } from "./types";

/**
 * 問答題比對前的文字正規化：
 * - 全形英數 → 半形
 * - 英文一律小寫
 * - 去掉所有空白與常見標點（讓「每日 檢查」也能命中「每日檢查」）
 */
export function normalizeForMatch(input: string): string {
  if (!input) return "";
  let s = input.normalize("NFKC");
  s = s.toLowerCase();
  s = s.replace(/\s+/g, "");
  s = s.replace(
    /[，。、；：？！「」『』（）()\[\]【】《》〈〉—－\-_~～…·,.;:?!"'`/\\|+*#@$%^&=<>{}]/g,
    ""
  );
  return s;
}

export interface MatchedGroup {
  groupIndex: number;
  hit: string | null;
  points: number;
}

/** 關鍵字給分：群組內同義詞 OR、群組間累加、上限為題目分數 */
export function gradeEssay(
  answer: string,
  groups: KeywordGroup[],
  maxPoints: number
): { score: number; matched: MatchedGroup[] } {
  const hay = normalizeForMatch(answer);
  const matched: MatchedGroup[] = [];
  let score = 0;

  groups.forEach((g, i) => {
    if (!hay) return;
    const hit = g.keywords.find((kw) => {
      const needle = normalizeForMatch(kw);
      return needle.length > 0 && hay.includes(needle);
    });
    if (hit !== undefined) {
      matched.push({ groupIndex: i, hit, points: g.points });
      score += g.points;
    }
  });

  score = Math.min(score, maxPoints);
  return { score: Math.round(score * 100) / 100, matched };
}

export function gradeMcq(choice: string | null, correct: string | null, points: number) {
  if (!choice || !correct) return 0;
  return choice.trim().toUpperCase() === correct.trim().toUpperCase() ? points : 0;
}

export interface AnswerRow {
  question_id: number;
  choice: string | null;
  text_answer: string | null;
  manual_score: string | number | null;
}

export interface GradedAnswer {
  question_id: number;
  auto_score: number;
  matched: MatchedGroup[];
}

export function gradeAttempt(questions: Question[], answers: AnswerRow[]) {
  const byQ = new Map(answers.map((a) => [a.question_id, a]));
  const graded: GradedAnswer[] = [];
  let mcq = 0;
  let essay = 0;

  for (const q of questions) {
    const a = byQ.get(q.id);
    let auto = 0;
    let matched: MatchedGroup[] = [];

    if (q.kind === "mcq") {
      auto = gradeMcq(a?.choice ?? null, q.correct_option, q.points);
      mcq += effective(a, auto);
    } else {
      const r = gradeEssay(a?.text_answer ?? "", q.keyword_groups ?? [], q.points);
      auto = r.score;
      matched = r.matched;
      essay += effective(a, auto);
    }
    graded.push({ question_id: q.id, auto_score: auto, matched });
  }

  return {
    graded,
    mcq_score: round2(mcq),
    essay_score: round2(essay),
    total_score: round2(mcq + essay),
  };
}

/** 人工分數優先 */
function effective(a: AnswerRow | undefined, auto: number) {
  if (a && a.manual_score !== null && a.manual_score !== undefined) {
    const m = Number(a.manual_score);
    if (!Number.isNaN(m)) return m;
  }
  return auto;
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}
