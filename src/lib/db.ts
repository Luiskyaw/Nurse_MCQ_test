import postgres from "postgres";

const url =
  process.env.DATABASE_URL ||
  process.env.POSTGRES_URL ||
  process.env.POSTGRES_PRISMA_URL ||
  "";

if (!url) {
  throw new Error(
    "找不到資料庫連線字串。請設定環境變數 DATABASE_URL（或 POSTGRES_URL）。"
  );
}

const needsSsl = !/localhost|127\.0\.0\.1/.test(url);

declare global {
  // eslint-disable-next-line no-var
  var __sql: ReturnType<typeof postgres> | undefined;
}

export const sql =
  global.__sql ??
  postgres(url, {
    max: 3,
    idle_timeout: 20,
    connect_timeout: 15,
    ssl: needsSsl ? "require" : false,
    transform: { undefined: null },
  });

if (process.env.NODE_ENV !== "production") global.__sql = sql;

/**
 * 包成 jsonb 參數。postgres.js 的 sql.json 型別很窄，
 * 這個 helper 讓呼叫端不用到處寫 cast，也避免有人誤用 JSON.stringify
 * （那會造成 jsonb 雙重編碼）。
 */
type JsonArg = Parameters<typeof sql.json>[0];
export function jsonb(value: unknown) {
  return sql.json(value as JsonArg);
}
