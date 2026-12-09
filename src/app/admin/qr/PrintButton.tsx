"use client";

export default function PrintButton() {
  return (
    <button className="btn-primary" onClick={() => window.print()}>
      🖨 列印這一頁
    </button>
  );
}
