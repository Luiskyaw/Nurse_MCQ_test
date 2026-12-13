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
  selectQuestionsForStudent,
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

test("selectQuestionsForStudent 從 33 題題池為每位學生抽出不同 22 題，且僅批改該生抽到的題目", () => {
  const pool = [];
  const items = {};
  for (let i = 1; i <= 33; i++) {
    const id = `q_${i}`;
    pool.push({
      id,
      order: i,
      type: "mcq",
      stem: `選擇題 ${i}`,
      options: [
        { key: "A", text: "選項A" },
        { key: "B", text: "選項B" },
        { key: "C", text: "選項C" },
        { key: "D", text: "選項D" }
      ],
      points: 4
    });
    items[id] = { type: "mcq", correctKey: "A", points: 4 };
  }
  for (let i = 34; i <= 36; i++) {
    const id = `q_${i}`;
    pool.push({ id, order: i, type: "essay", stem: `問答題 ${i}`, points: 6 });
    items[id] = { type: "essay", keywords: ["無菌", "洗手"], points: 6, rounding: "round1" };
  }

  const s1 = selectQuestionsForStudent(pool, "1152704001", "1796915000", {
    mcqDrawCount: 22,
    essayDrawCount: 2,
    shuffleQuestions: true,
    shuffleOptions: true
  });
  const s1Reload = selectQuestionsForStudent(pool, "1152704001", "1796915000", {
    mcqDrawCount: 22,
    essayDrawCount: 2,
    shuffleQuestions: true,
    shuffleOptions: true
  });
  const s2 = selectQuestionsForStudent(pool, "1152704002", "1796915000", {
    mcqDrawCount: 22,
    essayDrawCount: 2,
    shuffleQuestions: true,
    shuffleOptions: true
  });

  // 每人皆抽到 22 選擇 + 2 問答 = 24 題
  assert.equal(s1.length, 24);
  assert.equal(s1.filter((q) => q.type === "mcq").length, 22);
  assert.equal(s1.filter((q) => q.type === "essay").length, 2);
  assert.equal(s2.length, 24);

  // 同學號重新整理題目完全一致
  assert.deepEqual(
    s1.map((q) => q.id),
    s1Reload.map((q) => q.id)
  );

  // 不同學號抽到的題組不同
  assert.notDeepEqual(
    s1.map((q) => q.id).sort(),
    s2.map((q) => q.id).sort()
  );

  // 學生 1 全部答對其抽到的 24 題 -> 滿分應為 100 分（不是 33*4+3*6=150 分！）
  const answers = {};
  for (const q of s1) {
    answers[q.id] = q.type === "mcq" ? "A" : "落實無菌與洗手";
  }
  const assignedIds = s1.map((q) => q.id);
  const grade = gradeFullSubmission({ answers }, { items }, {}, assignedIds);
  assert.equal(grade.mcqTotalCount, 22);
  assert.equal(grade.mcqCorrectCount, 22);
  assert.equal(grade.mcqMax, 88);
  assert.equal(grade.essayMax, 12);
  assert.equal(grade.totalMax, 100);
  assert.equal(grade.totalScore, 100);
});

