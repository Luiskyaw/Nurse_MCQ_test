import { ADMIN_COOKIE } from "@/lib/auth";
import { ok } from "@/lib/api";
import { cookies } from "next/headers";

export async function POST() {
  const c = await cookies();
  c.delete(ADMIN_COOKIE);
  return ok();
}
