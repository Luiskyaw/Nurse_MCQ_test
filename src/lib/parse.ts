import type { KeywordGroup, Option, QuestionKind } from "./types";

export interface ParsedQuestion {
  kind: QuestionKind;
  stem: string;
  options: Option[];
  correct_option: string | null;
  keyword_groups: KeywordGroup[];
  points: number | null; // null = 用預設
  warnings: string[];
  sourceLine: number;
}

export interface ParseResult {
  questions: ParsedQuestion[];
  warnings: string[];
}

/** 只清掉不可見字元，不改動任何可見標點（避免破壞題幹內容） */
function cleanInvisible(s: string) {
  return s.replace(/\uFEFF/g, "").replace(/\u00A0/g, " ").replace(/\t/g, "  ");
}

/** 全形英文字母 → 半形 */
function halfLetter(s: string) {
  return s.replace(/[\uFF21-\uFF3A\uFF41-\uFF5A]/g, (c) =>
    String.fromCharCode(c.charCodeAt(0) - 0xfee0)
  ).toUpperCase();
}

// 以下 regex 直接接受全形/半形兩種標點，不做破壞性替換
const SEP = "[.\\u3002\\uFF0E、)\\uFF09\\]:\\uFF1A]"; // . 。 ． 、 ) ） ] : ：
const COLON = "[:\\uFF1A.\\uFF0E]?";

const RE_SECTION_MCQ =
  /^[#\uFF03*\s]*(?:[一二三四五六七八九十]\s*[、.)\uFF09]\s*)?(?:選擇題|單選題|複選題|選擇)\s*(?:[(\uFF08][^)\uFF09]*[)\uFF09])?\s*[:\uFF1A]?\s*$/;
const RE_SECTION_ESSAY =
  /^[#\uFF03*\s]*(?:[一二三四五六七八九十]\s*[、.)\uFF09]\s*)?(?:問答題|簡答題|申論題|非選擇題|問答)\s*(?:[(\uFF08][^)\uFF09]*[)\uFF09])?\s*[:\uFF1A]?\s*$/;

const RE_QSTART = new RegExp(`^\\s*(?:[Qq\\uFF31\\uFF51]\\s*)?(\\d{1,3})\\s*${SEP}\\s*(.*)$`);
const RE_OPTION = new RegExp(
  `^\\s*[(\\uFF08\\[]?\\s*([A-Ha-h\\uFF21-\\uFF28\\uFF41-\\uFF48])\\s*${SEP}\\s*(.+)$`
);
const RE_ANSWER = new RegExp(
  `^\\s*(?:答案|正解|正確答案|解答|Ans|Answer|ANS)\\s*${COLON}\\s*[(\\uFF08\\[]?\\s*([A-Ha-h\\uFF21-\\uFF28\\uFF41-\\uFF48])\\s*[)\\uFF09\\]]?\\s*$`,
  "i"
);
const RE_POINTS = new RegExp(
  `^\\s*(?:分數|配分|每題分數|Points?|Score)\\s*${COLON}\\s*(\\d{1,3})\\s*分?\\s*$`,
  "i"
);
const RE_KEYWORD_HEAD = new RegExp(
  `^\\s*(?:關鍵字|關鍵詞|給分關鍵字|Keywords?)\\s*${COLON}\\s*(.*)$`,
  "i"
);
const RE_KEYWORD_GROUP = new RegExp(
  `^\\s*[-*\\u2022]?\\s*(\\d{1,3})\\s*分\\s*${COLON}\\s*(.+)$`
);

function splitSynonyms(s: string): string[] {
  return s
    .split(/[|\uFF5C\u2502]|[,\uFF0C]\s*(?=\S)/)
    .map((x) => x.trim())
    .filter(Boolean);
}

/** 單行關鍵字：「每日檢查|視診 / 溫水|37度 / 趾甲」→ 3 個群組 */
function parseInlineKeywords(s: string): KeywordGroup[] {
  const chunks = s
    .split(/\s*[\/\uFF0F;\uFF1B]\s*/)
    .map((x) => x.trim())
    .filter(Boolean);
  return chunks.map((c) => ({ points: 0, keywords: splitSynonyms(c) }));
}

/** 把 points=0 的群組平均分配題目總分 */
function distributePoints(groups: KeywordGroup[], total: number): KeywordGroup[] {
  if (groups.length === 0) return groups;
  const fixed = groups.filter((g) => g.points > 0);
  if (fixed.length === groups.length) return groups;
  const assigned = fixed.reduce((a, g) => a + g.points, 0);
  const remaining = Math.max(0, total - assigned);
  const free = groups.filter((g) => g.points <= 0);
  const base = Math.floor((remaining / free.length) * 100) / 100;
  let used = 0;
  free.forEach((g, i) => {
    if (i === free.length - 1) g.points = Math.round((remaining - used) * 100) / 100;
    else {
      g.points = base;
      used += base;
    }
  });
  return groups;
}

export function parseQuestionText(
  raw: string,
  defaults: { mcq: number; essay: number }
): ParseResult {
  const text = cleanInvisible(raw).replace(/\r\n?/g, "\n");
  const lines = text.split("\n");

  const questions: ParsedQuestion[] = [];
  const warnings: string[] = [];

  let sectionKind: QuestionKind | null = null;
  let cur: ParsedQuestion | null = null;
  let inKeywordBlock = false;

  const push = () => {
    if (!cur) return;
    cur.stem = cur.stem.trim();
    // 推斷題型
    if (cur.options.length > 0) cur.kind = "mcq";
    else if (cur.keyword_groups.length > 0) cur.kind = "essay";
    else cur.kind = sectionKind ?? "essay";

    if (cur.points == null) {
      cur.points = cur.kind === "mcq" ? defaults.mcq : defaults.essay;
    }

    if (cur.kind === "mcq") {
      if (cur.options.length < 2)
        cur.warnings.push("選項少於 2 個，請確認格式是否為 (A) (B) (C) (D)");
      if (!cur.correct_option) cur.warnings.push("找不到正確答案（請加一行「答案：A」）");
      else if (!cur.options.some((o) => o.label === cur!.correct_option))
        cur.warnings.push(`答案 ${cur.correct_option} 不在選項清單中`);
      cur.keyword_groups = [];
    } else {
      cur.correct_option = null;
      cur.options = [];
      if (cur.keyword_groups.length === 0)
        cur.warnings.push("沒有給分關鍵字，這題自動評分一律 0 分，需人工評分");
      cur.keyword_groups = distributePoints(cur.keyword_groups, cur.points);
      const sum = cur.keyword_groups.reduce((a, g) => a + g.points, 0);
      if (cur.keyword_groups.length > 0 && Math.abs(sum - cur.points) > 0.011)
        cur.warnings.push(
          `關鍵字群組總分 ${sum} 與題目分數 ${cur.points} 不一致（實際得分上限為題目分數）`
        );
    }
    if (!cur.stem) cur.warnings.push("題幹是空的");
    questions.push(cur);
    cur = null;
    inKeywordBlock = false;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const t = line.trim();
    if (!t) {
      inKeywordBlock = false;
      continue;
    }

    if (RE_SECTION_MCQ.test(t)) {
      push();
      sectionKind = "mcq";
      continue;
    }
    if (RE_SECTION_ESSAY.test(t)) {
      push();
      sectionKind = "essay";
      continue;
    }

    // 關鍵字群組行（必須在題目裡，且先於題號判斷）
    const mg = t.match(RE_KEYWORD_GROUP);
    if (mg && cur) {
      cur.keyword_groups.push({
        points: parseInt(mg[1], 10),
        keywords: splitSynonyms(mg[2]),
      });
      inKeywordBlock = true;
      continue;
    }

    const mk = t.match(RE_KEYWORD_HEAD);
    if (mk && cur) {
      const rest = mk[1].trim();
      if (rest) cur.keyword_groups.push(...parseInlineKeywords(rest));
      inKeywordBlock = true;
      continue;
    }

    const ma = t.match(RE_ANSWER);
    if (ma && cur) {
      cur.correct_option = halfLetter(ma[1]);
      inKeywordBlock = false;
      continue;
    }

    const mp = t.match(RE_POINTS);
    if (mp && cur) {
      cur.points = parseInt(mp[1], 10);
      inKeywordBlock = false;
      continue;
    }

    const mo = t.match(RE_OPTION);
    if (mo && cur && !inKeywordBlock) {
      cur.options.push({ label: halfLetter(mo[1]), text: mo[2].trim() });
      continue;
    }

    const mq = t.match(RE_QSTART);
    if (mq) {
      push();
      cur = {
        kind: sectionKind ?? "mcq",
        stem: mq[2].trim(),
        options: [],
        correct_option: null,
        keyword_groups: [],
        points: null,
        warnings: [],
        sourceLine: i + 1,
      };
      continue;
    }

    // 其他：接續上一段
    if (cur) {
      if (inKeywordBlock && cur.kind !== "mcq") {
        cur.keyword_groups.push(...parseInlineKeywords(t));
      } else if (cur.options.length > 0) {
        cur.options[cur.options.length - 1].text += " " + t;
      } else {
        cur.stem += (cur.stem ? " " : "") + t;
      }
    }
  }
  push();

  if (questions.length === 0)
    warnings.push("完全解析不到題目，請確認格式（題號要用「1.」開頭，選項用「(A)」）");

  // 檢查重複題幹
  const seen = new Map<string, number>();
  questions.forEach((q, idx) => {
    const key = q.stem.replace(/\s+/g, "");
    if (!key) return;
    if (seen.has(key))
      q.warnings.push(`題幹與第 ${seen.get(key)! + 1} 題重複`);
    else seen.set(key, idx);
  });

  return { questions, warnings };
}
