import { NextResponse } from "next/server";
import { isAdmin } from "./auth";

export function ok(data: unknown = { ok: true }) {
  return NextResponse.json(data, {
    headers: { "Cache-Control": "no-store, max-age=0" },
  });
}

export function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function guardAdmin() {
  if (!(await isAdmin())) return bad("未登入控制台", 401);
  return null;
}

export function clientIp(req: Request) {
  const h = req.headers;
  return (
    h.get("x-real-ip") ||
    h.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

export async function readJson<T>(req: Request): Promise<T | null> {
  try {
    return (await req.json()) as T;
  } catch {
    return null;
  }
}

export function num(v: unknown, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function clampInt(v: unknown, min: number, max: number, fallback: number) {
  const n = Math.round(num(v, fallback));
  return Math.min(max, Math.max(min, n));
}
