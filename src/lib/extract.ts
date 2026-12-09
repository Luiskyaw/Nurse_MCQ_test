/** 把上傳的檔案轉成純文字（給題目解析器用） */

export type SupportedExt = "docx" | "doc" | "pptx" | "pdf" | "txt" | "md" | "csv";

export function extOf(filename: string): string {
  const m = filename.toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? m[1] : "";
}

export async function extractText(
  buffer: Buffer,
  filename: string
): Promise<{ text: string; note?: string }> {
  const ext = extOf(filename);

  if (ext === "txt" || ext === "md" || ext === "csv") {
    return { text: buffer.toString("utf8") };
  }

  if (ext === "docx") {
    const mammoth = await import("mammoth");
    const r = await mammoth.extractRawText({ buffer });
    return { text: r.value };
  }

  if (ext === "doc") {
    throw new Error(
      "舊版 .doc 無法解析，請在 Word 中「另存新檔」選 .docx 後再上傳。"
    );
  }

  if (ext === "pptx" || ext === "pdf") {
    const { parseOfficeAsync } = await import("officeparser");
    const raw = await parseOfficeAsync(buffer, {
      newlineDelimiter: "\n",
      ignoreNotes: false,
    });
    const text = String(raw ?? "");
    if (!text.trim()) {
      throw new Error(
        ext === "pdf"
          ? "這個 PDF 抓不到文字，可能是掃描檔（圖片）。請改上傳 Word，或把文字複製貼上。"
          : "這個 PPT 抓不到文字，請改上傳 Word，或把文字複製貼上。"
      );
    }
    return {
      text,
      note:
        ext === "pptx"
          ? "PPT 的文字框順序不一定等於閱讀順序，請務必逐題檢查預覽結果。"
          : "PDF 的版面會被拉平，多欄或表格排版容易錯亂，請務必逐題檢查預覽結果。",
    };
  }

  throw new Error(`不支援的檔案格式：.${ext}（支援 .docx / .pptx / .pdf / .txt）`);
}

/**
 * 解析前的文字清理：
 * 常見問題是題號、選項被擠在同一行，這裡幫忙斷行以提高解析率。
 */
export function tidyForParsing(text: string): string {
  let t = text.replace(/\r\n?/g, "\n");
  // 把全形空白當一般空白
  t = t.replace(/　/g, " ");
  // 「...？(A) 甲 (B) 乙」→ 每個選項各自一行
  t = t.replace(/\s*(?=[(（]\s*[A-Ha-hＡ-Ｈ]\s*[)）])/g, "\n");
  // 「答案：B」若黏在前面，斷行
  t = t.replace(/\s*(?=(?:答案|正解|正確答案|解答)\s*[:：])/g, "\n");
  t = t.replace(/\s*(?=(?:關鍵字|關鍵詞|給分關鍵字)\s*[:：])/g, "\n");
  t = t.replace(/\s*(?=分數\s*[:：]\s*\d)/g, "\n");
  // 「1. 題幹」若黏在上一行尾端，斷行（只處理行中出現的題號）
  t = t.replace(/(?<=[。？！?!.。])\s*(?=\d{1,3}\s*[.．、)）]\s*\S)/g, "\n");
  // 壓掉過多空行
  t = t.replace(/\n{3,}/g, "\n\n");
  // 每行去尾端空白
  t = t.split("\n").map((l) => l.replace(/[ \t]+$/g, "")).join("\n");
  return t.trim();
}
