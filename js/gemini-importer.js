/**
 * 多格式考卷智慧匯入模組（Word / PowerPoint / PDF / 圖片 / 純文字）
 * 使用 Gemini Interactions API (v1) + gemini-4-hydrogen 進行結構化抽題
 */

export const GEMINI_MODEL = "gemini-4-hydrogen";
export const GEMINI_FALLBACK_MODELS = [
  "gemini-4-hydrogen",
  "gemini-3.5-flash-lite",
  "gemini-4-argon",
  "gemini-3.1-flash-lite",
  "gemini-4-neon"
];
const INTERACTIONS_ENDPOINT = "https://generativelanguage.googleapis.com/v1/interactions";

/**
 * 將 File 轉成純 Base64 字串（不含 data:...;base64, 前綴）
 */
function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const idx = result.indexOf(",");
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error(`無法讀取檔案：${file.name}`));
    reader.readAsDataURL(file);
  });
}

/**
 * 使用 mammoth.js 抽出 .docx 文字
 */
async function extractDocxText(file) {
  if (!window.mammoth) {
    throw new Error("Word 解析元件 (mammoth) 尚未載入");
  }
  const arrayBuffer = await file.arrayBuffer();
  const result = await window.mammoth.extractRawText({ arrayBuffer });
  return result.value || "";
}

/**
 * 使用 JSZip 抽出 .pptx 每張投影片與備忘稿文字
 */
async function extractPptxText(file) {
  if (!window.JSZip) {
    throw new Error("PowerPoint 解析元件 (JSZip) 尚未載入");
  }
  const zip = await window.JSZip.loadAsync(await file.arrayBuffer());

  const slideFiles = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => {
      const numA = parseInt(a.match(/slide(\d+)\.xml/i)?.[1] || "0", 10);
      const numB = parseInt(b.match(/slide(\d+)\.xml/i)?.[1] || "0", 10);
      return numA - numB;
    });

  const parser = new DOMParser();
  const chunks = [];

  for (const slidePath of slideFiles) {
    const slideNum = slidePath.match(/slide(\d+)\.xml/i)?.[1] || "?";
    const xmlStr = await zip.files[slidePath].async("string");
    const xmlDoc = parser.parseFromString(xmlStr, "application/xml");
    const texts = Array.from(xmlDoc.getElementsByTagName("a:t"))
      .map((node) => node.textContent || "")
      .filter(Boolean);

    // 同時嘗試讀取該頁備忘稿（老師有時會把答案寫在講者備忘稿！）
    const notePath = `ppt/notesSlides/notesSlide${slideNum}.xml`;
    let noteText = "";
    if (zip.files[notePath]) {
      const noteXml = await zip.files[notePath].async("string");
      const noteDoc = parser.parseFromString(noteXml, "application/xml");
      const noteParts = Array.from(noteDoc.getElementsByTagName("a:t"))
        .map((node) => node.textContent || "")
        .filter(Boolean);
      if (noteParts.length > 0) {
        noteText = `\n[備忘稿] ${noteParts.join(" ")}`;
      }
    }

    if (texts.length > 0 || noteText) {
      chunks.push(`--- 投影片 ${slideNum} ---\n${texts.join(" ")}${noteText}`);
    }
  }

  return chunks.join("\n\n");
}

/**
 * 準備單一檔案成為 Gemini Interactions API 的 input content item
 */
async function prepareFileContentItem(file) {
  const name = file.name || "unnamed";
  const ext = name.split(".").pop()?.toLowerCase() || "";
  const mime = file.type || "";

  // 1. 純文字類
  if (["txt", "md", "csv", "json"].includes(ext) || mime.startsWith("text/")) {
    const text = await file.text();
    return {
      type: "text",
      text: `【檔案：${name}】\n${text}`
    };
  }

  // 2. Word (.docx) 先本地抽字，保留排版又省流量
  if (ext === "docx") {
    try {
      const text = await extractDocxText(file);
      if (text.trim().length > 0) {
        return {
          type: "text",
          text: `【Word 檔案：${name}】\n${text}`
        };
      }
    } catch (err) {
      console.warn("docx 本地抽字失敗，改以原始文件傳送至 Gemini：", err);
    }
    const base64 = await fileToBase64(file);
    return {
      type: "document",
      data: base64,
      mime_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    };
  }

  // 3. PowerPoint (.pptx) 先本地抽字＋備忘稿
  if (ext === "pptx") {
    try {
      const text = await extractPptxText(file);
      if (text.trim().length > 0) {
        return {
          type: "text",
          text: `【PowerPoint 檔案：${name}】\n${text}`
        };
      }
    } catch (err) {
      console.warn("pptx 本地抽字失敗，改以原始文件傳送至 Gemini：", err);
    }
    const base64 = await fileToBase64(file);
    return {
      type: "document",
      data: base64,
      mime_type: "application/vnd.openxmlformats-officedocument.presentationml.presentation"
    };
  }

  // 4. PDF（原生多模態直接理解，連掃描檔與表格都讀得懂）
  if (ext === "pdf" || mime === "application/pdf") {
    const base64 = await fileToBase64(file);
    return {
      type: "document",
      data: base64,
      mime_type: "application/pdf"
    };
  }

  // 5. 舊版 Office (.doc / .ppt / .xlsx)
  if (["doc", "ppt", "xlsx", "xls"].includes(ext)) {
    const mimeMap = {
      doc: "application/msword",
      ppt: "application/vnd.ms-powerpoint",
      xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      xls: "application/vnd.ms-excel"
    };
    const base64 = await fileToBase64(file);
    return {
      type: "document",
      data: base64,
      mime_type: mimeMap[ext]
    };
  }

  // 6. 圖片（考卷截圖或翻拍）
  if (["png", "jpg", "jpeg", "webp"].includes(ext) || mime.startsWith("image/")) {
    const base64 = await fileToBase64(file);
    const imgMime = mime || (ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg");
    return {
      type: "image",
      data: base64,
      mime_type: imgMime
    };
  }

  throw new Error(`不支援的檔案格式：${name}（支援 .docx, .doc, .pptx, .ppt, .pdf, .txt, .png, .jpg）`);
}

/**
 * 定義嚴格 JSON Schema 讓 Gemini 4 Hydrogen 回傳乾淨結構化題庫
 */
const EXAM_JSON_SCHEMA = {
  type: "object",
  properties: {
    examTitle: {
      type: "string",
      description: "從檔案偵測到的考卷標題，若無則回傳空字串"
    },
    mcqQuestions: {
      type: "array",
      description: "所有選擇題（單選題）清單，依原始題號順序排列",
      items: {
        type: "object",
        properties: {
          stem: { type: "string", description: "題幹文字（不含開頭題號如 1. 或 (1)）" },
          options: {
            type: "array",
            description: "選項清單，依序標記 key 為 A, B, C, D（或 E）",
            items: {
              type: "object",
              properties: {
                key: { type: "string", description: "單一大寫英文字母，如 A, B, C, D" },
                text: { type: "string", description: "選項內容（不含開頭 (A) 或 A.）" }
              },
              required: ["key", "text"]
            }
          },
          correctKey: {
            type: "string",
            description: "正確答案代號（單一大寫字母如 A/B/C/D）；若檔案未提供解答則回傳空字串"
          },
          points: {
            type: "number",
            description: "若題目有明確標註該題配分則填入數字，否則填入 0"
          }
        },
        required: ["stem", "options", "correctKey"]
      }
    },
    essayQuestions: {
      type: "array",
      description: "所有問答題 / 簡答題 / 申論題清單",
      items: {
        type: "object",
        properties: {
          stem: { type: "string", description: "問答題題幹文字" },
          keywords: {
            type: "array",
            description: "評分關鍵字清單（若檔案有提供參考答案或關鍵字請直接抽取；同義詞可用 / 分隔，例如 血壓升高/高血壓）",
            items: { type: "string" }
          },
          points: {
            type: "number",
            description: "若題目有明確標註該題配分則填入數字，否則填入 0"
          }
        },
        required: ["stem", "keywords"]
      }
    },
    notes: {
      type: "string",
      description: "解析備註（例如哪些題目找不到標準答案需要老師補填）"
    }
  },
  required: ["mcqQuestions", "essayQuestions"]
};

/**
 * 從 Interactions API REST 回應中取得文字內容
 */
function extractTextFromInteractionResponse(data) {
  if (typeof data?.output_text === "string" && data.output_text.trim()) {
    return data.output_text;
  }
  const steps = Array.isArray(data?.steps) ? data.steps : [];
  const textParts = [];
  for (const step of steps) {
    if (step?.type === "model_output" && Array.isArray(step.content)) {
      for (const item of step.content) {
        if (item?.type === "text" && typeof item.text === "string") {
          textParts.push(item.text);
        }
      }
    }
  }
  if (textParts.length > 0) {
    return textParts.join("\n");
  }
  // 相容 outputs 欄位（以防 API 版本差異）
  const outputs = Array.isArray(data?.outputs) ? data.outputs : [];
  for (const out of outputs) {
    if (out?.type === "text" && typeof out.text === "string") {
      textParts.push(out.text);
    }
  }
  return textParts.join("\n");
}

/**
 * 判斷錯誤是否屬於暫時性伺服器壅塞／限流，可自動切換備援模型重試
 */
function isRetryableModelError(status, message = "") {
  const lower = String(message || "").toLowerCase();
  return (
    status === 503 ||
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 504 ||
    lower.includes("high demand") ||
    lower.includes("overloaded") ||
    lower.includes("unavailable") ||
    lower.includes("temporarily") ||
    lower.includes("resource exhausted")
  );
}

/**
 * 單一模型呼叫 Interactions API
 */
async function callGeminiInteraction(trimmedKey, modelName, inputParts) {
  const response = await fetch(INTERACTIONS_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": trimmedKey
    },
    body: JSON.stringify({
      model: modelName,
      store: false,
      input: inputParts,
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: EXAM_JSON_SCHEMA
      }
    })
  });

  if (!response.ok) {
    let errDetail = `HTTP ${response.status}`;
    try {
      const errJson = await response.json();
      errDetail = errJson?.error?.message || JSON.stringify(errJson);
    } catch {
      errDetail = await response.text();
    }
    const err = new Error(errDetail);
    err.httpStatus = response.status;
    throw err;
  }

  return response.json();
}

/**
 * 呼叫 Gemini API 解析多個考卷/答案檔案，回傳標準化題庫陣列
 */
export async function parseExamFilesWithGemini({
  apiKey,
  model = "auto",
  files = [],
  extraText = "",
  defaultMcqPoints = 4,
  defaultEssayPoints = 6,
  onProgress = () => {}
}) {
  const trimmedKey = String(apiKey || "").trim();
  if (!trimmedKey) {
    throw new Error("請先輸入您的 Gemini API Key。");
  }
  if ((!files || files.length === 0) && !String(extraText || "").trim()) {
    throw new Error("請至少上傳一個檔案（Word / PPT / PDF / 圖片），或貼上題目文字。");
  }

  onProgress("正在讀取並轉換檔案內容...");
  const inputParts = [];

  for (const file of files) {
    onProgress(`正在處理檔案：${file.name}...`);
    const item = await prepareFileContentItem(file);
    inputParts.push(item);
  }

  if (String(extraText || "").trim()) {
    inputParts.push({
      type: "text",
      text: `【老師額外貼上的文字／解答／關鍵字】\n${extraText.trim()}`
    });
  }

  const promptText = `你是一位專業的台灣護理學考試助教。請仔細閱讀以上所有上傳的考卷與解答資料（可能同時包含題目檔與解答檔），精準萃取出所有「選擇題」與「問答題」，並依照指定的 JSON Schema 輸出。

重要規則：
1. 請完整保留繁體中文醫學與護理專有名詞、數值、單位（如 mmHg, mg/dL, mEq/L），不要改寫或遺漏題目。
2. 選擇題：
   - 去除題幹開頭的題號（如 "1."、"(1)"、"一、"）。
   - 選項 key 統一轉成大寫 A、B、C、D（若有第 5 選項則用 E），去除選項開頭的 "(A)"、"A."、"1." 等前綴。
   - 若答案標註為 (1)(2)(3)(4) 或 1/2/3/4，請自動對應轉成 A/B/C/D。
   - 若資料中完全沒有某題的標準答案，correctKey 請留空字串 ""，並在 notes 提醒老師補填。
3. 問答題：
   - 抽取題幹與老師提供的評分關鍵字（keywords 陣列）。
   - 若老師給的是整段標準答案而非條列關鍵字，請從標準答案中提煉出 3~6 個最具鑑別力的核心得分關鍵字（若有常見英文縮寫或同義詞可用 "/" 並列，例如 "血壓升高/高血壓/HTN"）。
4. 若題目中有寫單題配分則填入 points，沒有寫就填 0（系統會自動套用預設配分：選擇題 ${defaultMcqPoints} 分、問答題 ${defaultEssayPoints} 分）。`;

  inputParts.push({ type: "text", text: promptText });

  const candidateModels =
    !model || model === "auto"
      ? GEMINI_FALLBACK_MODELS
      : [model];

  let data = null;
  let usedModel = candidateModels[0];
  let lastError = null;

  for (let i = 0; i < candidateModels.length; i++) {
    const currentModel = candidateModels[i];
    onProgress(
      i === 0
        ? `正在呼叫 Gemini (${currentModel}) 進行 AI 結構化出題解析...`
        : `前一個模型目前尖峰壅塞，自動切換至 ${currentModel} 重試中...`
    );

    try {
      data = await callGeminiInteraction(trimmedKey, currentModel, inputParts);
      usedModel = currentModel;
      break;
    } catch (err) {
      lastError = err;
      const hasNext = i < candidateModels.length - 1;
      if (hasNext && (isRetryableModelError(err.httpStatus, err.message) || err.httpStatus === 404)) {
        console.warn(`模型 ${currentModel} 暫時無法使用，切換下一個備援模型：`, err.message);
        continue;
      }
      // 單一指定模型遇到暫時壅塞時，等待 2 秒再重試一次
      if (!hasNext && candidateModels.length === 1 && isRetryableModelError(err.httpStatus, err.message)) {
        onProgress(`${currentModel} 目前尖峰壅塞，2 秒後自動重試一次...`);
        await new Promise((r) => setTimeout(r, 2000));
        try {
          data = await callGeminiInteraction(trimmedKey, currentModel, inputParts);
          usedModel = currentModel;
          break;
        } catch (retryErr) {
          lastError = retryErr;
        }
      }
      throw new Error(`Gemini API 呼叫失敗（${currentModel}）：${lastError.message}`);
    }
  }

  if (!data) {
    throw new Error(`Gemini API 呼叫失敗：${lastError?.message || "所有備援模型皆暫時壅塞，請稍後再試。"}`);
  }

  const rawJsonText = extractTextFromInteractionResponse(data);
  if (!rawJsonText) {
    throw new Error("Gemini 未回傳有效內容，請再試一次或檢查檔案是否為空白。");
  }

  let parsed;
  try {
    const cleaned = rawJsonText.replace(/^```json\s*/i, "").replace(/```\s*$/i, "").trim();
    parsed = JSON.parse(cleaned);
  } catch (e) {
    throw new Error(`AI 回傳格式無法解析為 JSON：${e.message}`);
  }

  const normalizedQuestions = [];
  let seq = 1;

  for (const q of parsed.mcqQuestions || []) {
    const opts = (q.options || []).map((opt, idx) => ({
      key: String(opt.key || String.fromCharCode(65 + idx)).trim().toUpperCase(),
      text: String(opt.text || "").trim()
    }));
    normalizedQuestions.push({
      id: `q_${seq}`,
      order: seq,
      type: "mcq",
      stem: String(q.stem || "").trim(),
      options: opts.length > 0 ? opts : [
        { key: "A", text: "" },
        { key: "B", text: "" },
        { key: "C", text: "" },
        { key: "D", text: "" }
      ],
      correctKey: String(q.correctKey || "").trim().toUpperCase(),
      points: Number(q.points) > 0 ? Number(q.points) : Number(defaultMcqPoints)
    });
    seq += 1;
  }

  for (const q of parsed.essayQuestions || []) {
    normalizedQuestions.push({
      id: `q_${seq}`,
      order: seq,
      type: "essay",
      stem: String(q.stem || "").trim(),
      keywords: (q.keywords || []).map((k) => String(k || "").trim()).filter(Boolean),
      rounding: "round1",
      points: Number(q.points) > 0 ? Number(q.points) : Number(defaultEssayPoints)
    });
    seq += 1;
  }

  return {
    examTitle: String(parsed.examTitle || "").trim(),
    questions: normalizedQuestions,
    notes: String(parsed.notes || "").trim(),
    usedModel
  };
}
