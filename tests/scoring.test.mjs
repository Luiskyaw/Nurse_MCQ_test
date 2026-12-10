/**
 * 自動化單元測試：驗證計分引擎、關鍵字同義詞比例計分、確定性洗牌與名單解析
 * 執行方式：node --test tests/scoring.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeForMatch,
  gradeEssayQuestion,
  gradeMcqQuestion,
  gradeFullSubmission,
  seededShuffle,
  parseRosterText
} from "../js/scoring.js";

test("normalizeForMatch 正確處理全半形、大小寫與標點空白", () => {
  assert.equal(normalizeForMatch("ＡＢＣ　123，高血壓！"), "abc123高血壓");
  assert.equal(normalizeForMatch("  Blood-Pressure (BP) "), "bloodpressurebp");
});

test("gradeMcqQuestion 選擇題單題計分", () => {
  const right = gradeMcqQuestion("b", "B", 4);
  assert.equal(right.isCorrect, true);
  assert.equal(right.autoScore, 4);

  const wrong = gradeMcqQuestion("A", "B", 4);
  assert.equal(wrong.isCorrect, false);
  assert.equal(wrong.autoScore, 0);

  const blank = gradeMcqQuestion("", "B", 4);
  assert.equal(blank.isCorrect, false);
  assert.equal(blank.autoScore, 0);
});

test("gradeEssayQuestion 問答題依關鍵字命中比例計分且支援同義詞", () => {
  const keywords = ["液體復甦/輸液治療", "廣效性抗生素/抗生素", "乳酸/Lactate"];

  // 命中 2 / 3，滿分 6 分 -> 4 分
  const res2 = gradeEssayQuestion("應立即給予輸液治療，並檢測血中 lactate 濃度。", keywords, 6, "round1");
  assert.equal(res2.hitCount, 2);
  assert.equal(res2.totalKeywords, 3);
  assert.equal(res2.autoScore, 4);
  assert.deepEqual(res2.missedKeywords, ["廣效性抗生素/抗生素"]);

  // 命中 3 / 3 -> 滿分 6 分
  const res3 = gradeEssayQuestion("給與液體復甦、早期抗生素與追蹤乳酸數值", keywords, 6, "round1");
  assert.equal(res3.autoScore, 6);

  // 未作答 -> 0 分
  const res0 = gradeEssayQuestion("", keywords, 6, "round1");
  assert.equal(res0.autoScore, 0);
});

test("gradeEssayQuestion 進位模式 round1 / round0 / round2", () => {
  const keywords = ["K1", "K2", "K3", "K4", "K5", "K6", "K7"];
  // 2/7 * 6 = 1.71428...
  assert.equal(gradeEssayQuestion("K1 K2", keywords, 6, "round1").autoScore, 1.7);
  assert.equal(gradeEssayQuestion("K1 K2", keywords, 6, "round0").autoScore, 2);
  assert.equal(gradeEssayQuestion("K1 K2", keywords, 6, "round2").autoScore, 1.71);
});

test("gradeFullSubmission 22題選擇(4分)+2題問答(6分)=100分完整批改與老師手動覆核", () => {
  const items = {};
  const answers = {};
  for (let i = 1; i <= 22; i++) {
    items[`q_${i}`] = { type: "mcq", correctKey: "A", points: 4 };
    answers[`q_${i}`] = i <= 20 ? "A" : "C"; // 答對 20 題 = 80 分
  }
  items.q_23 = { type: "essay", keywords: ["高血壓/HTN", "低血鉀", "心電圖/EKG"], points: 6, rounding: "round1" };
  items.q_24 = { type: "essay", keywords: ["無菌技術", "手部衛生"], points: 6, rounding: "round1" };

  answers.q_23 = "需注意 HTN 與 EKG 變化"; // 中 2/3 -> 4 分
  answers.q_24 = "落實無菌技術與手部衛生"; // 中 2/2 -> 6 分

  const res = gradeFullSubmission({ answers }, { items });
  assert.equal(res.mcqMax, 88);
  assert.equal(res.essayMax, 12);
  assert.equal(res.totalMax, 100);
  assert.equal(res.mcqCorrectCount, 20);
  assert.equal(res.mcqScore, 80);
  assert.equal(res.essayScore, 10);
  assert.equal(res.totalScore, 90);

  // 老師手動覆核 q_23 從 4 分改為 5.5 分
  const overridden = gradeFullSubmission({ answers }, { items }, { q_23: 5.5 });
  assert.equal(overridden.essayAutoScore, 10);
  assert.equal(overridden.essayScore, 11.5);
  assert.equal(overridden.totalScore, 91.5);
});

test("seededShuffle 同學號順序一致、不同學號順序不同", () => {
  const qs = Array.from({ length: 22 }, (_, i) => `q_${i + 1}`);
  const s1a = seededShuffle(qs, "N113001");
  const s1b = seededShuffle(qs, "N113001");
  const s2 = seededShuffle(qs, "N113002");

  assert.deepEqual(s1a, s1b);
  assert.notDeepEqual(s1a, s2);
  assert.equal(s1a.length, 22);
});

test("parseRosterText 支援空白、逗號、Tab、破折號與去重", () => {
  const raw = `
    N113001 王小明
    N113002,陳美華
    N113003\t林佳穎
    N113004 - 張雅婷
    N113001 重複學號應忽略
  `;
  const list = parseRosterText(raw);
  assert.equal(list.length, 4);
  assert.deepEqual(list[0], { id: "N113001", name: "王小明" });
  assert.deepEqual(list[1], { id: "N113002", name: "陳美華" });
  assert.deepEqual(list[2], { id: "N113003", name: "林佳穎" });
  assert.deepEqual(list[3], { id: "N113004", name: "張雅婷" });
});
