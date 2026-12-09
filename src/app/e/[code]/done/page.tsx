export const dynamic = "force-static";

export default function DonePage() {
  return (
    <main className="center-screen">
      <div className="center-box card done-screen">
        <div className="mark">✓</div>
        <h1>已完成交卷</h1>
        <p className="sub" style={{ marginBottom: 0 }}>
          你的答案已經成功送出並儲存。
        </p>
        <hr style={{ border: 0, borderTop: "1px solid var(--line)", margin: "22px 0" }} />
        <p className="small muted" style={{ marginBottom: 6 }}>
          成績由老師核算後公布，本系統不顯示分數。
        </p>
        <p className="small muted" style={{ marginBottom: 0 }}>
          請關閉此頁面，並依老師指示離場。
        </p>
      </div>
    </main>
  );
}
