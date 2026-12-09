import Link from "next/link";
import { getCurrentExam } from "@/lib/exam";

export const dynamic = "force-dynamic";

export default async function Home() {
  let code: string | null = null;
  try {
    const exam = await getCurrentExam();
    code = exam?.code ?? null;
  } catch {
    code = null;
  }

  return (
    <main className="center-screen">
      <div className="center-box">
        <div className="card">
          <h1>護理師期末線上考試系統</h1>
          <p className="sub">請由老師提供的 QR code 或考試連結進入。</p>
          {code && (
            <p className="small">
              考生入口：<Link className="mono" href={`/e/${code}`}>/e/{code}</Link>
            </p>
          )}
          <p className="small muted" style={{ marginTop: 18 }}>
            <Link href="/admin">老師控制台 →</Link>
          </p>
        </div>
      </div>
    </main>
  );
}
