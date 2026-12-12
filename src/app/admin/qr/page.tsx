import { headers } from "next/headers";
import QRCode from "qrcode";
import AdminShell from "../AdminShell";
import { isAdmin } from "@/lib/auth";
import { getCurrentExam } from "@/lib/exam";
import { sql } from "@/lib/db";
import PrintButton from "./PrintButton";

export const dynamic = "force-dynamic";

export default async function QrPage() {
  const admin = await isAdmin();

  // 未登入時不輸出任何敏感資料（入場碼）；AdminShell 會顯示登入畫面
  if (!admin)
    return (
      <AdminShell active="/admin/qr">
        <main className="wrap" />
      </AdminShell>
    );

  const exam = await getCurrentExam();
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const url = exam ? `${proto}://${host}/e/${exam.code}` : "";

  const svg = url
    ? await QRCode.toString(url, {
        type: "svg",
        errorCorrectionLevel: "M",
        margin: 1,
        width: 320,
      })
    : "";

  const students = await sql<{ student_no: string; name: string; access_code: string }[]>`
    SELECT student_no, name, access_code FROM students ORDER BY student_no`;

  return (
    <AdminShell active="/admin/qr">
      <main className="wrap">
        <div className="spread no-print">
          <div>
            <h1>QR Code 與入場碼</h1>
            <p className="sub">列印後貼在教室、入場碼剪開一人一張發下去。</p>
          </div>
          <PrintButton />
        </div>

        {!exam ? (
          <div className="note note-bad">找不到考試資料。</div>
        ) : (
          <>
            <div className="card" style={{ textAlign: "center" }}>
              <h2 style={{ marginTop: 0 }}>{exam.title}</h2>
              <div
                style={{ display: "inline-block", lineHeight: 0 }}
                dangerouslySetInnerHTML={{ __html: svg }}
              />
              <p className="mono" style={{ fontSize: 15, wordBreak: "break-all", marginBottom: 4 }}>
                {url}
              </p>
              <p className="small muted" style={{ marginBottom: 0 }}>
                掃不到 QR 的考生可以直接輸入上面這個網址
              </p>
            </div>

            <div className="note no-print">
              <strong>注意：</strong>這個網址是用你目前瀏覽器看到的網域產生的（
              <span className="mono">{host}</span>）。
              部署到 Vercel 後請用正式網址重新進這一頁，再列印 QR。
            </div>

            <h2>入場碼紙條（{students.length} 位）</h2>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))",
                gap: 10,
              }}
            >
              {students.map((s) => (
                <div
                  key={s.student_no}
                  style={{
                    border: "1px dashed #999",
                    borderRadius: 8,
                    padding: "12px 14px",
                    background: "#fff",
                  }}
                >
                  <div className="small muted mono">{s.student_no}</div>
                  <div style={{ fontSize: 19, fontWeight: 700 }}>{s.name}</div>
                  <div className="small muted" style={{ marginTop: 6 }}>入場碼</div>
                  <div
                    className="mono"
                    style={{ fontSize: 28, fontWeight: 800, letterSpacing: ".18em" }}
                  >
                    {s.access_code}
                  </div>
                </div>
              ))}
              {students.length === 0 && (
                <p className="muted small">還沒有考生名單。</p>
              )}
            </div>
          </>
        )}
      </main>
    </AdminShell>
  );
}
