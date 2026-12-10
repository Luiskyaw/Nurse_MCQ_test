/**
 * Firebase 專案設定檔
 * ---------------------------------------------------------
 * 請前往 Firebase Console (https://console.firebase.google.com/)
 * 專案設定 -> 您的應用程式 -> 網頁應用程式 (</>) 複製 firebaseConfig 貼在下方。
 *
 * 注意：firebaseConfig 是公開的專案識別資訊，真正的資料安全由 firestore.rules 保護。
 * 請勿把 Gemini API Key 寫在這個檔案裡（Gemini API Key 請在後台畫面輸入，只存在老師自己的瀏覽器）。
 */

export const firebaseConfig = {
  apiKey: "AIzaSyA9Sm1HGQZqahIW7pS2v7S8HYt1nlyBW1A",
  authDomain: "nurse-final-exam.firebaseapp.com",
  projectId: "nurse-final-exam",
  storageBucket: "nurse-final-exam.firebasestorage.app",
  messagingSenderId: "298068274100",
  appId: "1:298068274100:web:33eea2f3a9a40c74eea0e1",
  measurementId: "G-8FDHC0M1WX"
};

/**
 * 允許登入後台的老師 Google 信箱清單（小寫）
 * 必須與 firestore.rules 中的老師信箱一致，才會同時通過前端檢查與資料庫安全規則。
 */
export const ALLOWED_TEACHER_EMAILS = [
  "luiskyaw@gmail.com"
];

/**
 * 判斷是否尚未填入真實的 Firebase 設定
 */
export function isFirebaseConfigured() {
  return (
    firebaseConfig.apiKey &&
    !firebaseConfig.apiKey.startsWith("YOUR_") &&
    firebaseConfig.projectId &&
    !firebaseConfig.projectId.startsWith("YOUR_")
  );
}
