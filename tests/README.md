# 自動化測試

這兩支腳本會用真實瀏覽器跑完整流程，用來在改動程式後確認沒有壞掉。
**只能對測試用資料庫執行**，它們會清空作答紀錄。

## 準備

```bash
npm i -D playwright && npx playwright install chromium
npm run db:push && npm run db:seed    # 建立 12 位假考生、30 選擇 + 5 問答
npm run build && npm start            # 另開一個終端機
```

## 執行

```bash
CODE=<你的考試代碼> node tests/e2e-basic.mjs
CODE=<你的考試代碼> node tests/e2e-timing-security.mjs
```

考試代碼在控制台首頁，或執行 `npm run db:push` 時會印出來。
`e2e-timing-security.mjs` 會把考試改成 1 分鐘並實際等到逾時，整支約需 2 分鐘。

## 涵蓋範圍

`e2e-basic.mjs`（31 項）
- 控制台密碼驗證、未登入時所有 API 回 401、未登入讀 /admin/qr 不洩漏入場碼
- 入場碼驗證、等待室、老師按開始後考生自動進場
- 考生 API 不含正確答案 / 關鍵字 / 任何分數欄位
- 抽題數量、作答、自動儲存、交卷、結束畫面不顯示分數
- 交卷後不能重考（含直接打 API）
- 老師結束考試 → 強制收卷
- 計分正確性、逐題明細、人工改分後重算、CSV 匯出
- 題目文字解析預覽

`e2e-timing-security.mjs`（17 項）
- 伺服器權威計時、時間到自動交卷並完成計分、逾時後送出答案被拒
- 離開畫面事件記錄、違規次數去重、達上限自動交卷、監看頁顯示
- 中途斷線可續考且答案還原、同一學號換裝置後舊裝置被鎖
- 多位考生抽到的題目組合都不同
