/**
 * 考試核心邏輯（純函數，供前端與單元測試共用）
 * - 選擇題自動批改
 * - 問答題關鍵字比例計分（支援同義詞 "/"、不分大小寫、全半形正規化）
 * - 依學號固定種子的隨機洗牌（確保每人順序不同，且重新整理頁面不跳題）
 */

/**
 * 將文字做比對前正規化：
 * - 全形英數轉半形
 * - 轉小寫
 * - 移除空白與常見標點符號，避免「高血壓」因空白或標點無法命中
 */
export function normalizeForMatch(text) {
  if (typeof text !== "string") return "";
  return text
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, " ")
    .toLowerCase()
    .replace(/[\s\-_,.;:!?，。、；：！？（）()「」『』【】\[\]"'／]/g, "");
}

/**
 * 解析關鍵字項目（支援同義詞用 "/" 或 "|" 分隔，例如 "高血壓/血壓升高/HTN"）
 */
export function parseKeywordGroup(rawKeyword) {
  if (typeof rawKeyword !== "string") return [];
  return rawKeyword
    .split(/[\/|｜]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * 依設定做分數進位
 * @param {number} value
 * @param {"round1"|"round0"|"round2"|"exact"} mode
 */
export function roundScore(value, mode = "round1") {
  if (!Number.isFinite(value)) return 0;
  switch (mode) {
    case "round0":
      return Math.round(value);
    case "round2":
      return Math.round(value * 100) / 100;
    case "exact":
      return value;
    case "round1":
    default:
      return Math.round(value * 10) / 10;
  }
}

/**
 * 批改單一問答題（依命中關鍵字比例計分）
 * @param {string} studentAnswer 學生作答文字
 * @param {string[]} keywords 老師提供的關鍵字清單（每項可用 "/" 寫同義詞）
 * @param {number} maxPoints 該題滿分（預設 6）
 * @param {"round1"|"round0"|"round2"|"exact"} roundingMode 進位方式
 */
export function gradeEssayQuestion(studentAnswer, keywords = [], maxPoints = 6, roundingMode = "round1") {
  const cleanKeywords = (Array.isArray(keywords) ? keywords : [])
    .map((k) => String(k || "").trim())
    .filter(Boolean);

  const normalizedAnswer = normalizeForMatch(studentAnswer || "");
  const matched = [];
  const missed = [];

  for (const kw of cleanKeywords) {
    const synonyms = parseKeywordGroup(kw);
    const isHit = synonyms.some((syn) => {
      const normSyn = normalizeForMatch(syn);
      return normSyn.length > 0 && normalizedAnswer.includes(normSyn);
    });
    if (isHit) {
      matched.push(kw);
    } else {
      missed.push(kw);
    }
  }

  const totalKeywords = cleanKeywords.length;
  let autoScore = 0;
  if (totalKeywords > 0 && normalizedAnswer.length > 0) {
    autoScore = roundScore((matched.length / totalKeywords) * Number(maxPoints || 0), roundingMode);
  }

  return {
    autoScore,
    maxPoints: Number(maxPoints || 0),
    matchedKeywords: matched,
    missedKeywords: missed,
    hitCount: matched.length,
    totalKeywords
  };
}

/**
 * 批改單一選擇題
 */
export function gradeMcqQuestion(studentChoice, correctKey, maxPoints = 4) {
  const chosen = String(studentChoice || "").trim().toUpperCase();
  const correct = String(correctKey || "").trim().toUpperCase();
  const isCorrect = Boolean(chosen) && chosen === correct;
  return {
    chosen,
    correct,
    isCorrect,
    autoScore: isCorrect ? Number(maxPoints || 0) : 0,
    maxPoints: Number(maxPoints || 0)
  };
}

/**
 * 批改整份考卷（支援保留老師人工覆核分數 manualOverrides）
 * @param {Object} submission 學生作答文件 { answers: { [qId]: string } }
 * @param {Object} answerKey 老師答案卷 { items: { [qId]: { type, correctKey?, keywords?, points, rounding? } } }
 * @param {Object} manualOverrides 老師手動調整 { [qId]: number }
 */
export function gradeFullSubmission(submission, answerKey, manualOverrides = {}) {
  const answers = submission?.answers || {};
  const items = answerKey?.items || {};

  let mcqScore = 0;
  let mcqMax = 0;
  let mcqCorrectCount = 0;
  let mcqTotalCount = 0;

  let essayAutoScore = 0;
  let essayFinalScore = 0;
  let essayMax = 0;

  const breakdown = {};

  for (const [qId, spec] of Object.entries(items)) {
    const pts = Number(spec.points || 0);
    if (spec.type === "mcq") {
      mcqTotalCount += 1;
      mcqMax += pts;
      const res = gradeMcqQuestion(answers[qId], spec.correctKey, pts);
      const hasManual =
        manualOverrides &&
        Object.prototype.hasOwnProperty.call(manualOverrides, qId) &&
        manualOverrides[qId] !== null &&
        manualOverrides[qId] !== "" &&
        Number.isFinite(Number(manualOverrides[qId]));
      const finalScore = hasManual ? Number(manualOverrides[qId]) : res.autoScore;
      if (res.isCorrect) mcqCorrectCount += 1;
      mcqScore += finalScore;
      breakdown[qId] = {
        type: "mcq",
        ...res,
        manualScore: hasManual ? finalScore : null,
        finalScore
      };
    } else if (spec.type === "essay") {
      essayMax += pts;
      const res = gradeEssayQuestion(
        answers[qId] || "",
        spec.keywords || [],
        pts,
        spec.rounding || "round1"
      );
      const hasManual =
        manualOverrides &&
        Object.prototype.hasOwnProperty.call(manualOverrides, qId) &&
        manualOverrides[qId] !== null &&
        manualOverrides[qId] !== "" &&
        Number.isFinite(Number(manualOverrides[qId]));
      const finalScore = hasManual ? Number(manualOverrides[qId]) : res.autoScore;
      essayAutoScore += res.autoScore;
      essayFinalScore += finalScore;
      breakdown[qId] = {
        type: "essay",
        studentAnswer: answers[qId] || "",
        ...res,
        manualScore: hasManual ? finalScore : null,
        finalScore
      };
    }
  }

  mcqScore = roundScore(mcqScore, "round2");
  essayAutoScore = roundScore(essayAutoScore, "round2");
  essayFinalScore = roundScore(essayFinalScore, "round2");
  const totalScore = roundScore(mcqScore + essayFinalScore, "round2");
  const totalMax = roundScore(mcqMax + essayMax, "round2");

  return {
    mcqScore,
    mcqMax,
    mcqCorrectCount,
    mcqTotalCount,
    essayAutoScore,
    essayScore: essayFinalScore,
    essayMax,
    totalScore,
    totalMax,
    breakdown
  };
}

/**
 * 以字串產生確定性雜湊值，用於 seeded shuffle
 */
function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Mulberry32 確定性亂數產生器
 */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 依種子做確定性 Fisher-Yates 洗牌（不修改原陣列）
 */
export function seededShuffle(list, seedText) {
  const arr = [...list];
  const rand = mulberry32(hashString(String(seedText || "default")));
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * 解析老師貼上的學生名單（支援空白、逗號、Tab、破折號分隔）
 */
export function parseRosterText(rawText) {
  const lines = String(rawText || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const seen = new Set();
  const result = [];

  for (const line of lines) {
    // 支援格式：N112001 王小明 / N112001,王小明 / N112001\t王小明 / N112001 - 王小明
    const parts = line.split(/[\t,，\-]+|\s+/).map((p) => p.trim()).filter(Boolean);
    if (parts.length < 2) continue;
    const id = parts[0].replace(/[^A-Za-z0-9_\-]/g, "");
    const name = parts.slice(1).join(" ");
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    result.push({ id, name });
  }
  return result;
}
