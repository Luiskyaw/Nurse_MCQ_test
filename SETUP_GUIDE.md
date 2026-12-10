# 二技在職護理師線上期末考試系統 — 完整部署與使用教學

這套系統採用 **GitHub Pages（免費靜態網頁）＋ Firebase Spark 免費方案（免綁信用卡）＋ Gemini 4 Hydrogen AI 自動出題**，完全不需架設伺服器、不需安裝 Node.js，照以下 4 個步驟約 10 分鐘即可上線。

---

## 步驟一：建立 Firebase 專案（約 4 分鐘，完全免費免綁卡）

1. 前往 [Firebase Console](https://console.firebase.google.com/)，使用您的 Google 帳號登入並點擊 **「建立專案」**（例如命名為 `nurse-final-exam`）。
2. **啟用登入驗證（Authentication）**：
   - 左側選單 → **建構 (Build)** → **Authentication** → 點擊「開始使用」。
   - 在「Sign-in method」分頁中，依序啟用這兩項：
     1. **Google**（供老師登入後台）→ 開啟並選擇支援電子郵件 → 儲存。
     2. **匿名 (Anonymous)**（供學生掃碼入場自動綁定裝置，免輸入密碼）→ 開啟 → 儲存。
3. **建立 Cloud Firestore 資料庫**：
   - 左側選單 → **建構 (Build)** → **Firestore Database** → 點擊「建立資料庫」。
   - 區域選擇 `asia-east1 (台灣)`，選擇「以正式環境模式啟動」→ 建立。
4. **貼上安全規則（保護答案與成績絕不外洩）**：
   - 打開本專案的 [`firestore.rules`](firestore.rules)。
   - 將裡面的 `'teacher@gmail.com'` 改成**您用來登入後台的 Google 信箱**（小寫）。
   - 複製整個 `firestore.rules` 內容，貼到 Firebase Console → **Firestore Database** → **規則 (Rules)** 分頁 → 點擊 **「發佈」**。
5. **取得 `firebaseConfig` 網頁設定碼**：
   - 點擊 Firebase 左上角齒輪 ⚙️ → **專案設定** → 拉到最下方「您的應用程式」→ 點擊 **`</>`（網頁）** 圖示。
   - 隨意輸入暱稱（如 `exam-web`）→ 註冊應用程式 → 複製畫面上的 `firebaseConfig` 物件。

---

## 步驟二：填入專案設定檔（約 1 分鐘）

打開 [`js/firebase-config.js`](js/firebase-config.js)：
1. 把步驟一複製的 `firebaseConfig` 貼進去取代範例值。
2. 把 `ALLOWED_TEACHER_EMAILS` 中的 `"teacher@gmail.com"` 改成**同一個老師 Google 信箱**。

---

## 步驟三：上傳到 GitHub 並開啟 GitHub Pages（約 3 分鐘）

1. 登入 [GitHub](https://github.com/)，點擊右上角 `+` → **New repository**（例如命名為 `nurse-mcq-test`，選 Public）。
2. 將本資料夾所有檔案上傳（或使用 Git push）到該 Repository 的 `main` 分支。
3. 進入 Repository 的 **Settings** → 左側 **Pages**：
   - **Source** 選擇 `Deploy from a branch`
   - **Branch** 選擇 `main`、資料夾選擇 `/ (root)` → 點 **Save**。
4. 等待約 1 分鐘，畫面上方會顯示您的專屬網址，例如：
   - **學生考試頁（QR Code 網址）**：`https://你的帳號.github.io/nurse-mcq-test/index.html`
   - **老師後台控制台**：`https://你的帳號.github.io/nurse-mcq-test/admin.html`
5. **重要！授權網域給 Google 登入**：
   - 回到 Firebase Console → **Authentication** → **Settings** → **已授權的網域 (Authorized domains)**。
   - 點擊 **「新增網域」**，填入 `你的帳號.github.io`（**不要加 `https://` 也不要加後面的路徑**）→ 新增。

---

## 步驟四：取得免費 Gemini API Key（供 Word / PPT / PDF 自動出題）

1. 前往 [Google AI Studio API Key 頁面](https://aistudio.google.com/apikey)。
2. 點擊 **「Create API key」** 並複製 `AIza...` 開頭的金鑰。
3. 打開您的老師後台 `admin.html` → 切到 **「📝 題庫匯入與配分」** → 貼進 Gemini API Key 欄位即可。
   > 此金鑰**只會儲存在老師自己電腦的瀏覽器裡**，不會上傳到 GitHub，學生完全看不到。

---

## 考試當天操作標準流程（SOP）

### 考前準備（前一天或開考前 10 分鐘）
1. 打開老師後台 `admin.html`，以 Google 帳號登入。
2. 到 **「👥 學生名單」** 貼上 12 位同學的「學號 姓名」→ 按 **「儲存學生名單」**。
3. 到 **「📝 題庫匯入與配分」**：
   - 直接拖拉您的考卷檔案（Word `.docx` / PowerPoint `.pptx` / PDF / 圖片，可同時放題目檔＋解答檔）。
   - 確認預設配分（預設：選擇題 4 分、問答題 6 分），點 **「✨ 開始 AI 自動解析」**。
   - 檢查系統抽出的 22 題選擇題答案、2 題問答題關鍵字（同義詞可用 `/` 並列，例如 `高血壓/血壓升高/HTN`），必要時單題微調分數 → 按 **「💾 儲存考卷至雲端」**。
4. 切回 **「🎯 考場控制與即時監考」**，確認考試時長（預設 50 分鐘）與防作弊選項（預設開啟「題目亂序＋選項亂序」）。
   - 若考前曾自己用手機測試，請點 **「🗑️ 清空作答紀錄」** 歸零測試資料（題庫與名單都會保留）。

### 正式考試流程
1. 按 **「1️⃣ 開放報到（等待室）」**。
2. 點 **「🔍 放大投影」** 顯示大尺寸 QR Code，請 12 位同學掃碼、選擇自己的學號姓名並進入等待室（同時請同學開手機「勿擾模式」）。
3. 在監考名單確認 12 位皆呈現 **「等待開考」** 後，按下 **「2️⃣ 開始考試（啟動倒數）」** — 全班手機會在 1 秒內同時解鎖考卷並啟動 50 分鐘倒數！
4. 考試中：
   - 畫面即時顯示每位同學已答題數與狀態。
   - 若有學生切換分頁或跳出瀏覽器查資料，該列會**立刻亮紅燈**顯示離頁次數與離開總秒數。
   - 若中途某同學手機當機需換備用機，點該生右側 **「解除鎖定」** 即可讓其用新手機重登。
5. 考試結束：
   - 時間到系統自動強制交卷；考生端顯示「已成功交卷」結束畫面，**完全不顯示分數與答案**。
   - 老師切到 **「📊 成績總表與複核」**，所有分數已自動計算完成！可點 **「詳細與複核」** 檢視問答題關鍵字命中情形並視需要手動微調分數，最後點 **「📥 匯出 Excel 成績單」** 即可下載 `.xlsx` 檔。
