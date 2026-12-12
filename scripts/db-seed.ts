/**
 * 測試用假資料：12 位考生 + 30 題選擇 + 5 題問答
 * 正式使用請勿執行（會覆蓋名單與題庫）
 */
import postgres from "postgres";

const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
if (!url) throw new Error("請設定 DATABASE_URL");
const sql = postgres(url, { ssl: /localhost|127\.0\.0\.1/.test(url) ? false : "require", max: 1 });
type JsonArg = Parameters<typeof sql.json>[0];
const jsonb = (v: unknown) => sql.json(v as JsonArg);

const NAMES = ["王小美","陳大明","林雅婷","張怡君","李承翰","黃淑惠","吳佩珊","劉宗翰","蔡欣怡","鄭家豪","許雅文","曾志偉"];

const MCQ = Array.from({ length: 30 }, (_, i) => ({
  stem: `測試選擇題第 ${i + 1} 題：下列哪一項正確？`,
  options: [
    { label: "A", text: `選項甲-${i + 1}` },
    { label: "B", text: `選項乙-${i + 1}` },
    { label: "C", text: `選項丙-${i + 1}（正確）` },
    { label: "D", text: `選項丁-${i + 1}` },
  ],
  correct_option: "C",
}));

const ESSAY = [
  { stem: "請說明糖尿病患者的足部護理重點。", groups: [
    { points: 2, keywords: ["每日檢查", "視診"] },
    { points: 2, keywords: ["溫水", "水溫37度"] },
    { points: 2, keywords: ["不可自行修剪", "趾甲"] }]},
  { stem: "請說明預防壓傷的護理措施。", groups: [
    { points: 2, keywords: ["翻身", "每2小時"] },
    { points: 2, keywords: ["皮膚清潔", "保持乾燥"] },
    { points: 2, keywords: ["營養", "蛋白質"] }]},
  { stem: "請說明給藥的三讀五對。", groups: [
    { points: 3, keywords: ["三讀", "取藥時", "倒藥時"] },
    { points: 3, keywords: ["五對", "對床號", "對姓名"] }]},
  { stem: "請說明無菌技術的基本原則。", groups: [
    { points: 2, keywords: ["洗手", "手部衛生"] },
    { points: 2, keywords: ["無菌區", "腰部以上"] },
    { points: 2, keywords: ["潮濕", "污染"] }]},
  { stem: "請說明病人跌倒的預防措施。", groups: [
    { points: 2, keywords: ["床欄", "護欄"] },
    { points: 2, keywords: ["防滑", "止滑鞋"] },
    { points: 2, keywords: ["夜燈", "照明"] }]},
];

(async () => {
  const [exam] = await sql<{ id: number; code: string }[]>`SELECT id, code FROM exams ORDER BY id LIMIT 1`;
  if (!exam) throw new Error("請先執行 npm run db:push");

  await sql`TRUNCATE answers, events, attempts, questions, students RESTART IDENTITY CASCADE`;

  let i = 0;
  for (const q of MCQ) {
    await sql`INSERT INTO questions (exam_id, kind, order_index, stem, options, correct_option, points)
      VALUES (${exam.id}, 'mcq', ${i++}, ${q.stem}, ${jsonb(q.options)}, ${q.correct_option}, 4)`;
  }
  for (const q of ESSAY) {
    await sql`INSERT INTO questions (exam_id, kind, order_index, stem, keyword_groups, points)
      VALUES (${exam.id}, 'essay', ${i++}, ${q.stem}, ${jsonb(q.groups)}, 6)`;
  }
  for (let n = 0; n < NAMES.length; n++) {
    await sql`INSERT INTO students (student_no, name, access_code)
      VALUES (${"B1100" + String(n + 1).padStart(2, "0")}, ${NAMES[n]}, ${String(1000 + n * 111)})`;
  }
  await sql`UPDATE exams SET status='draft', started_at=NULL, ended_at=NULL, duration_minutes=40 WHERE id=${exam.id}`;

  console.log(`測試資料完成：考試代碼 ${exam.code}、30 選擇 + 5 問答、12 位考生`);
  console.log("入場碼範例：B110001 = 1000, B110002 = 1111 …（每位 +111）");
  await sql.end();
})();
