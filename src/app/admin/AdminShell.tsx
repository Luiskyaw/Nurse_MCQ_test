"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/client";

const TABS = [
  { href: "/admin", label: "考試控制" },
  { href: "/admin/questions", label: "題庫" },
  { href: "/admin/students", label: "考生名單" },
  { href: "/admin/monitor", label: "即時監看" },
  { href: "/admin/results", label: "成績" },
  { href: "/admin/qr", label: "QR / 入場碼" },
];

export default function AdminShell({
  active,
  children,
}: {
  active: string;
  children: React.ReactNode;
}) {
  const [state, setState] = useState<"checking" | "login" | "ok">("checking");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const check = async () => {
    try {
      await api("/api/admin/exam");
      setState("ok");
    } catch (e) {
      const m = (e as Error).message;
      if (/未登入/.test(m)) setState("login");
      else {
        // 已登入但有其他錯誤（例如資料庫未初始化）→ 讓頁面自己顯示錯誤
        setState("ok");
      }
    }
  };

  useEffect(() => {
    void check();
  }, []);

  const login = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      await api("/api/admin/login", { method: "POST", json: { password } });
      setState("ok");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (state === "checking")
    return (
      <main className="center-screen">
        <p className="muted">載入中…</p>
      </main>
    );

  if (state === "login")
    return (
      <main className="center-screen">
        <form className="center-box card" onSubmit={login}>
          <h1>老師控制台</h1>
          <p className="sub">請輸入控制台密碼。</p>
          <label htmlFor="pw">密碼</label>
          <input
            id="pw"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoFocus
          />
          {err && <div className="note note-bad">{err}</div>}
          <button
            className="btn-primary btn-block"
            style={{ marginTop: 14 }}
            disabled={busy}
            type="submit"
          >
            {busy ? "登入中…" : "登入"}
          </button>
        </form>
      </main>
    );

  return (
    <>
      <nav className="top">
        <span className="brand">期末考控制台</span>
        {TABS.map((t) => (
          <Link key={t.href} href={t.href} className={active === t.href ? "active" : ""}>
            {t.label}
          </Link>
        ))}
        <a
          href="#"
          style={{ marginLeft: "auto" }}
          onClick={async (e) => {
            e.preventDefault();
            await api("/api/admin/logout", { method: "POST" });
            location.reload();
          }}
        >
          登出
        </a>
      </nav>
      {children}
    </>
  );
}
