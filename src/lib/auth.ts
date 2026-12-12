import crypto from "node:crypto";
import { cookies } from "next/headers";

const SECRET =
  process.env.SESSION_SECRET || process.env.ADMIN_PASSWORD || "dev-only-secret";

export const ADMIN_COOKIE = "nx_admin";
export const EXAMINEE_COOKIE = "nx_examinee";

function sign(payload: string) {
  return crypto.createHmac("sha256", SECRET).update(payload).digest("base64url");
}

export function seal(data: Record<string, unknown>, ttlSeconds: number) {
  const body = JSON.stringify({ ...data, exp: Date.now() + ttlSeconds * 1000 });
  const b64 = Buffer.from(body, "utf8").toString("base64url");
  return `${b64}.${sign(b64)}`;
}

export function unseal<T = Record<string, unknown>>(token?: string | null): T | null {
  if (!token || !token.includes(".")) return null;
  const [b64, sig] = token.split(".");
  if (!b64 || !sig) return null;
  const expected = sign(b64);
  // 長度不同時 timingSafeEqual 會丟錯，先比長度
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const data = JSON.parse(Buffer.from(b64, "base64url").toString("utf8"));
    if (typeof data.exp === "number" && data.exp < Date.now()) return null;
    return data as T;
  } catch {
    return null;
  }
}

/** 密碼比對，避免時序攻擊 */
export function checkAdminPassword(input: string) {
  const expected = process.env.ADMIN_PASSWORD || "";
  if (!expected) return false;
  const a = crypto.createHash("sha256").update(input).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export async function isAdmin() {
  const c = await cookies();
  return unseal(c.get(ADMIN_COOKIE)?.value)?.admin === true;
}

export interface ExamineeSession {
  /** 尚未開始作答時為 null */
  attemptId: number | null;
  examId: number;
  studentId: number;
  deviceToken: string;
}

export async function getExaminee(): Promise<ExamineeSession | null> {
  const c = await cookies();
  const data = unseal<ExamineeSession & { exp: number }>(
    c.get(EXAMINEE_COOKIE)?.value
  );
  if (!data || typeof data.studentId !== "number") return null;
  return {
    attemptId: typeof data.attemptId === "number" ? data.attemptId : null,
    examId: data.examId,
    studentId: data.studentId,
    deviceToken: data.deviceToken,
  };
}
