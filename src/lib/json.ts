/**
 * postgres.js 會把 JS 物件/陣列直接序列化成 jsonb；
 * 若傳入「已經 JSON.stringify 過的字串」，會被存成雙重編碼的 JSON 字串。
 * 這裡提供讀取端的防禦性還原，舊資料或手動寫入的資料都能正確解析。
 */
export function jsonArray<T>(v: unknown): T[] {
  if (Array.isArray(v)) return v as T[];
  if (typeof v === "string") {
    try {
      const p = JSON.parse(v);
      if (Array.isArray(p)) return p as T[];
      if (typeof p === "string") return jsonArray<T>(p); // 雙重編碼
    } catch {
      /* 不是合法 JSON */
    }
  }
  return [];
}

export function jsonObject<T extends object>(v: unknown, fallback: T): T {
  if (v && typeof v === "object" && !Array.isArray(v)) return v as T;
  if (typeof v === "string") {
    try {
      const p = JSON.parse(v);
      if (p && typeof p === "object" && !Array.isArray(p)) return p as T;
      if (typeof p === "string") return jsonObject<T>(p, fallback);
    } catch {
      /* 不是合法 JSON */
    }
  }
  return fallback;
}
