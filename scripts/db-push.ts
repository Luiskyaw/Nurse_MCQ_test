import { readFileSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";

const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
if (!url) {
  console.error("請先設定 DATABASE_URL");
  process.exit(1);
}
const needsSsl = !/localhost|127\.0\.0\.1/.test(url);
const sql = postgres(url, { ssl: needsSsl ? "require" : false, max: 1 });

const schema = readFileSync(join(process.cwd(), "db", "schema.sql"), "utf8");

(async () => {
  try {
    await sql.unsafe(schema);
    // 確保至少有一場考試存在
    const rows = await sql`SELECT id, code FROM exams ORDER BY id LIMIT 1`;
    if (rows.length === 0) {
      const code = Math.random().toString(36).slice(2, 8).toUpperCase();
      const [e] = await sql`
        INSERT INTO exams (code, title) VALUES (${code}, ${"二技在職護理師期末考"})
        RETURNING id, code`;
      console.log(`已建立考試：id=${e.id} code=${e.code}`);
    } else {
      console.log(`已存在考試：id=${rows[0].id} code=${rows[0].code}`);
    }
    console.log("資料表建立/更新完成 ✅");
  } catch (e) {
    console.error("失敗：", e);
    process.exit(1);
  } finally {
    await sql.end();
  }
})();
