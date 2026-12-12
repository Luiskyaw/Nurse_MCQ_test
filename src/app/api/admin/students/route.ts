import crypto from "node:crypto";
import { sql } from "@/lib/db";
import { bad, guardAdmin, ok, readJson } from "@/lib/api";

export const dynamic = "force-dynamic";

function code4() {
  // 避開 0000 之類容易打錯的
  return String(1000 + crypto.randomInt(0, 9000));
}

export async function GET() {
  const g = await guardAdmin();
  if (g) return g;
  const students = await sql`
    SELECT s.*, a.id AS attempt_id, a.status AS attempt_status
    FROM students s
    LEFT JOIN attempts a ON a.student_id = s.id
    ORDER BY s.student_no`;
  return ok({ students });
}

/** 貼上名單批次匯入。每行：學號<空白或逗號或Tab>姓名 */
export async function POST(req: Request) {
  const g = await guardAdmin();
  if (g) return g;
  const b = await readJson<{ text?: string; mode?: "replace" | "append" }>(req);
  const text = (b?.text ?? "").trim();
  if (!text) return bad("沒有收到名單");

  const rows: { student_no: string; name: string }[] = [];
  const skipped: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (/^(學號|座號|student)/i.test(line)) continue; // 跳過標題列
    const parts = line.split(/[\s,，\t]+/).filter(Boolean);
    if (parts.length < 2) {
      skipped.push(line);
      continue;
    }
    const student_no = parts[0].slice(0, 40);
    const name = parts.slice(1).join(" ").slice(0, 40);
    rows.push({ student_no, name });
  }
  if (rows.length === 0) return bad("解析不到任何「學號 姓名」，請每行一位考生");

  // 去重
  const seen = new Set<string>();
  const uniq = rows.filter((r) => {
    if (seen.has(r.student_no)) return false;
    seen.add(r.student_no);
    return true;
  });

  let inserted = 0;
  let updated = 0;
  await sql.begin(async (tx) => {
    if (b?.mode === "replace") {
      await tx`DELETE FROM students`;
    }
    for (const r of uniq) {
      const res = await tx`
        INSERT INTO students (student_no, name, access_code)
        VALUES (${r.student_no}, ${r.name}, ${code4()})
        ON CONFLICT (student_no) DO UPDATE SET name = EXCLUDED.name
        RETURNING (xmax = 0) AS is_insert`;
      if (res[0]?.is_insert) inserted++;
      else updated++;
    }
  });

  return ok({ inserted, updated, skipped });
}

export async function PATCH(req: Request) {
  const g = await guardAdmin();
  if (g) return g;
  const b = await readJson<{ id?: number; action?: string; name?: string }>(req);
  if (!b?.id) return bad("缺少 id");
  if (b.action === "regen_code") {
    await sql`UPDATE students SET access_code=${code4()} WHERE id=${b.id}`;
    return ok({ regenerated: true });
  }
  if (b.action === "regen_all_codes") {
    const all = await sql<{ id: number }[]>`SELECT id FROM students`;
    for (const s of all) await sql`UPDATE students SET access_code=${code4()} WHERE id=${s.id}`;
    return ok({ regenerated: all.length });
  }
  if (b.name !== undefined) {
    await sql`UPDATE students SET name=${String(b.name).trim().slice(0, 40)} WHERE id=${b.id}`;
    return ok({ updated: true });
  }
  return bad("未知的動作");
}

export async function DELETE(req: Request) {
  const g = await guardAdmin();
  if (g) return g;
  const id = Number(new URL(req.url).searchParams.get("id"));
  if (!id) return bad("缺少 id");
  await sql`DELETE FROM students WHERE id=${id}`;
  return ok({ deleted: true });
}
