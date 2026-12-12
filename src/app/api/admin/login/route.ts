import { checkAdminPassword, seal, ADMIN_COOKIE } from "@/lib/auth";
import { bad, ok, readJson } from "@/lib/api";
import { cookies } from "next/headers";

export async function POST(req: Request) {
  const body = await readJson<{ password?: string }>(req);
  const pw = (body?.password ?? "").trim();
  if (!pw) return bad("請輸入密碼");
  if (!process.env.ADMIN_PASSWORD)
    return bad("伺服器尚未設定 ADMIN_PASSWORD 環境變數", 500);
  if (!checkAdminPassword(pw)) {
    await new Promise((r) => setTimeout(r, 600)); // 稍微拖慢暴力破解
    return bad("密碼錯誤", 401);
  }
  const c = await cookies();
  c.set(ADMIN_COOKIE, seal({ admin: true }, 60 * 60 * 12), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 12,
  });
  return ok();
}
