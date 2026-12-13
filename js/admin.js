/**
 * 老師後台控制台主程式
 * - Google 帳號授權驗證
 * - Word / PPT / PDF / 圖片 透過 Gemini 4 Hydrogen 自動抽取題目、答案與關鍵字
 * - 單題手動配分（選擇題預設 4 分、問答題預設 6 分）與雲端安全分層儲存
 * - 即時開考控制（等待室 → 開始考試 → 倒數/加時 → 結束考試）
 * - 即時監考（紅燈離頁次數與秒數追蹤、解除裝置鎖定）
 * - 自動批改引擎（選擇題對答案 + 問答題關鍵字比例計分 + 人工複核 + Excel 匯出）
 */
import {
  COLLECTIONS,
  getFirebaseServices,
  isFirebaseConfigured,
  isAllowedTeacherEmail,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  doc,
  collection,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  serverTimestamp,
  Timestamp,
  writeBatch
} from "./firebase-client.js";
import { gradeFullSubmission, parseRosterText, selectQuestionsForStudent } from "./scoring.js";
import { parseExamFilesWithGemini } from "./gemini-importer.js";

const STORAGE_KEY_GEMINI = "nurse_exam_teacher_gemini_key";
const STORAGE_KEY_FULL_BANK = "nurse_exam_teacher_full_bank_v1";

const state = {
  db: null,
  auth: null,
  user: null,
  exam: null,
  questions: [], // 完整題庫（含已勾選與未勾選題目，每題含 selected: boolean）
  publicPaperQuestions: [], // 目前已發佈在 exam_public/paper 的勾選題池（供精準對應每位學生的隨機抽題）
  answerKey: null, // exam_secret/answer_key 原始內容
  submissions: {}, // { [studentId]: submissionData }
  grades: {}, // { [studentId]: gradeData }
  selectedFiles: [],
  activeDetailStudentId: null,
  compactMode: false,
  expandedQuestionIds: new Set(),
  filterMode: "all",
  searchQuery: "",
  clockOffsetMs: 0,
  timerInterval: null,
  unsubscribes: []
};

// DOM 元素
const views = {
  setupError: document.getElementById("view-setup-error"),
  login: document.getElementById("view-login"),
  dashboard: document.getElementById("view-dashboard")
};

const els = {
  adminUserLabel: document.getElementById("admin-user-label"),
  adminTimerPill: document.getElementById("admin-timer-pill"),
  adminTimerDisplay: document.getElementById("admin-timer-display"),
  btnLogout: document.getElementById("btn-logout"),
  loginError: document.getElementById("login-error"),
  btnGoogleLogin: document.getElementById("btn-google-login"),
  toastBanner: document.getElementById("toast-banner"),

  // Tab 1: 控制與監考
  examStatusBadge: document.getElementById("exam-status-badge"),
  examTitleInput: document.getElementById("exam-title-input"),
  examDurationInput: document.getElementById("exam-duration-input"),
  optShuffleQuestions: document.getElementById("opt-shuffle-questions"),
  optShuffleOptions: document.getElementById("opt-shuffle-options"),
  optSingleMode: document.getElementById("opt-single-mode"),
  btnOpenWaiting: document.getElementById("btn-open-waiting"),
  btnStartExam: document.getElementById("btn-start-exam"),
  btnExtend5: document.getElementById("btn-extend-5"),
  btnExtend10: document.getElementById("btn-extend-10"),
  btnEndExam: document.getElementById("btn-end-exam"),
  btnResetExam: document.getElementById("btn-reset-exam"),
  qrcodeCanvas: document.getElementById("qrcode-canvas"),
  studentUrlInput: document.getElementById("student-url-input"),
  btnCopyUrl: document.getElementById("btn-copy-url"),
  btnQrFullscreen: document.getElementById("btn-qr-fullscreen"),
  statTotalStudents: document.getElementById("stat-total-students"),
  statActiveStudents: document.getElementById("stat-active-students"),
  statSubmittedStudents: document.getElementById("stat-submitted-students"),
  statAlertStudents: document.getElementById("stat-alert-students"),
  proctorTableBody: document.getElementById("proctor-table-body"),

  // Tab 2: 題庫與 AI 匯入
  geminiApiKey: document.getElementById("gemini-api-key"),
  geminiModelSelect: document.getElementById("gemini-model-select"),
  defaultMcqPoints: document.getElementById("default-mcq-points"),
  defaultEssayPoints: document.getElementById("default-essay-points"),
  fileDropzone: document.getElementById("file-dropzone"),
  fileInput: document.getElementById("file-input"),
  fileChipList: document.getElementById("file-chip-list"),
  extraImportText: document.getElementById("extra-import-text"),
  aiImportStatus: document.getElementById("ai-import-status"),
  optAppendImport: document.getElementById("opt-append-import"),
  btnRunAiImport: document.getElementById("btn-run-ai-import"),
  btnLoadSample: document.getElementById("btn-load-sample"),
  btnApplyDefaultPoints: document.getElementById("btn-apply-default-points"),
  questionSummaryText: document.getElementById("question-summary-text"),
  mcqDrawCountInput: document.getElementById("mcq-draw-count"),
  essayDrawCountInput: document.getElementById("essay-draw-count"),
  drawModeStatus: document.getElementById("draw-mode-status"),
  qFilterSelect: document.getElementById("q-filter-select"),
  qSearchInput: document.getElementById("q-search-input"),
  btnSelectAllQ: document.getElementById("btn-select-all-q"),
  btnUnselectAllQ: document.getElementById("btn-unselect-all-q"),
  randomPickCountInput: document.getElementById("random-pick-count"),
  btnRandomPickMcq: document.getElementById("btn-random-pick-mcq"),
  btnToggleCompact: document.getElementById("btn-toggle-compact"),
  questionsEditorList: document.getElementById("questions-editor-list"),
  btnAddMcq: document.getElementById("btn-add-mcq"),
  btnAddEssay: document.getElementById("btn-add-essay"),
  btnExportJson: document.getElementById("btn-export-json"),
  btnImportJson: document.getElementById("btn-import-json"),
  jsonFileInput: document.getElementById("json-file-input"),
  btnSaveQuestionsTop: document.getElementById("btn-save-questions-top"),
  btnSaveQuestionsBottom: document.getElementById("btn-save-questions-bottom"),

  // Tab 3: 名單
  rosterTextarea: document.getElementById("roster-textarea"),
  rosterCountHint: document.getElementById("roster-count-hint"),
  btnFillSampleRoster: document.getElementById("btn-fill-sample-roster"),
  btnSaveRoster: document.getElementById("btn-save-roster"),

  // Tab 4: 成績
  gradeStatCount: document.getElementById("grade-stat-count"),
  gradeStatAvg: document.getElementById("grade-stat-avg"),
  gradeStatMinmax: document.getElementById("grade-stat-minmax"),
  gradeStatPass: document.getElementById("grade-stat-pass"),
  btnRegradeAll: document.getElementById("btn-regrade-all"),
  btnExportExcel: document.getElementById("btn-export-excel"),
  gradesTableBody: document.getElementById("grades-table-body"),

  // Modals
  modalQrFullscreen: document.getElementById("modal-qr-fullscreen"),
  qrModalTitle: document.getElementById("qr-modal-title"),
  qrModalUrl: document.getElementById("qr-modal-url"),
  qrcodeFullscreenCanvas: document.getElementById("qrcode-fullscreen-canvas"),
  btnCloseQrModal: document.getElementById("btn-close-qr-modal"),
  modalStudentDetail: document.getElementById("modal-student-detail"),
  detailModalTitle: document.getElementById("detail-modal-title"),
  detailModalSubtitle: document.getElementById("detail-modal-subtitle"),
  detailModalBody: document.getElementById("detail-modal-body"),
  btnCloseDetailModal: document.getElementById("btn-close-detail-modal"),
  btnCloseDetailModal2: document.getElementById("btn-close-detail-modal-2"),
  btnSaveManualOverrides: document.getElementById("btn-save-manual-overrides")
};

function showView(key) {
  Object.entries(views).forEach(([k, el]) => {
    if (el) el.classList.toggle("hidden", k !== key);
  });
}

let toastTimer = null;
function showToast(msg, type = "success") {
  els.toastBanner.textContent = msg;
  els.toastBanner.className = `alert alert-${type}`;
  els.toastBanner.classList.remove("hidden");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toastBanner.classList.add("hidden");
  }, 4500);
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatDateTime(ts) {
  if (!ts) return "--";
  const d = typeof ts.toDate === "function" ? ts.toDate() : new Date(ts);
  return d.toLocaleString("zh-TW", { hour12: false });
}

// =========================================================
// 分頁切換
// =========================================================
document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const target = btn.dataset.tab;
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
    document.querySelectorAll(".tab-panel").forEach((panel) => {
      panel.classList.toggle("hidden", panel.id !== `tab-${target}`);
    });
  });
});

// =========================================================
// QR Code 產生與投影
// =========================================================
function getDefaultStudentUrl() {
  const url = new URL(window.location.href);
  url.hash = "";
  url.search = "";
  if (url.pathname.endsWith("admin.html")) {
    url.pathname = url.pathname.replace(/admin\.html$/, "index.html");
  } else if (!url.pathname.endsWith("/")) {
    url.pathname = url.pathname.replace(/[^/]+$/, "index.html");
  }
  return url.toString();
}

function renderQRCode(containerEl, urlText, size = 180) {
  containerEl.innerHTML = "";
  if (!urlText) return;
  if (window.QRCode) {
    new window.QRCode(containerEl, {
      text: urlText,
      width: size,
      height: size,
      colorDark: "#0f172a",
      colorLight: "#ffffff",
      correctLevel: window.QRCode.CorrectLevel.M
    });
  } else {
    containerEl.innerHTML = `<p class="card-subtitle">QR Code 套件載入中，請稍候...</p>`;
  }
}

function initQrCodeUI() {
  const defaultUrl = getDefaultStudentUrl();
  els.studentUrlInput.value = defaultUrl;
  renderQRCode(els.qrcodeCanvas, defaultUrl, 176);

  els.studentUrlInput.addEventListener("input", () => {
    renderQRCode(els.qrcodeCanvas, els.studentUrlInput.value.trim(), 176);
  });

  els.btnCopyUrl.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(els.studentUrlInput.value.trim());
      showToast("已複製考生考試網址！");
    } catch {
      els.studentUrlInput.select();
      document.execCommand("copy");
      showToast("已複製考生考試網址！");
    }
  });

  els.btnQrFullscreen.addEventListener("click", () => {
    const url = els.studentUrlInput.value.trim();
    els.qrModalTitle.textContent = els.examTitleInput.value.trim() || "請掃描 QR Code 進入期末考試";
    els.qrModalUrl.textContent = url;
    renderQRCode(els.qrcodeFullscreenCanvas, url, 320);
    els.modalQrFullscreen.classList.remove("hidden");
  });

  els.btnCloseQrModal.addEventListener("click", () => {
    els.modalQrFullscreen.classList.add("hidden");
  });
}

// =========================================================
// 倒數計時器（後台頂部同步顯示）
// =========================================================
function updateAdminTimer() {
  if (state.timerInterval) {
    clearInterval(state.timerInterval);
    state.timerInterval = null;
  }

  if (state.exam?.status !== "active" || !state.exam?.endsAt) {
    els.adminTimerPill.classList.add("hidden");
    return;
  }

  els.adminTimerPill.classList.remove("hidden");
  const tick = () => {
    const endsMs =
      typeof state.exam.endsAt.toMillis === "function"
        ? state.exam.endsAt.toMillis()
        : Number(state.exam.endsAt);
    const diff = endsMs - (Date.now() + state.clockOffsetMs);
    if (diff <= 0) {
      els.adminTimerDisplay.textContent = "00:00 (已截止)";
      els.adminTimerPill.classList.add("timer-urgent");
      return;
    }
    const sec = Math.ceil(diff / 1000);
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    els.adminTimerDisplay.textContent = `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    els.adminTimerPill.classList.toggle("timer-urgent", sec <= 300);
  };
  tick();
  state.timerInterval = setInterval(tick, 1000);
}

// =========================================================
// 雲端資料即時同步與自動批改引擎
// =========================================================
function startRealtimeListeners() {
  stopRealtimeListeners();

  // 1. 監聽考試設定 exams/current
  const unsubExam = onSnapshot(doc(state.db, ...COLLECTIONS.EXAM_DOC), (snap) => {
    state.exam = snap.exists() ? snap.data() : null;
    syncExamControlsUI();
    renderProctoringTable();
    renderGradesTable();
    updateAdminTimer();
  });

  // 2. 載入題目與答案（後台登入時讀一次即可，儲存時會更新）
  loadQuestionsAndKeyFromCloud();

  // 3. 監聽學生作答 submissions
  const unsubSubs = onSnapshot(collection(state.db, COLLECTIONS.SUBMISSIONS), (snap) => {
    const nextSubs = {};
    snap.forEach((d) => {
      nextSubs[d.id] = d.data();
    });
    state.submissions = nextSubs;
    renderProctoringTable();
    renderGradesTable();
    autoGradePendingSubmissions();
  });

  // 4. 監聽成績表 grades
  const unsubGrades = onSnapshot(collection(state.db, COLLECTIONS.GRADES), (snap) => {
    const nextGrades = {};
    snap.forEach((d) => {
      nextGrades[d.id] = d.data();
    });
    state.grades = nextGrades;
    renderProctoringTable();
    renderGradesTable();
  });

  state.unsubscribes.push(unsubExam, unsubSubs, unsubGrades);
}

function stopRealtimeListeners() {
  state.unsubscribes.forEach((u) => {
    try { u(); } catch { /* ignore */ }
  });
  state.unsubscribes = [];
}

function getAssignedQuestionsForStudent(studentId) {
  const pool =
    state.publicPaperQuestions.length > 0
      ? state.publicPaperQuestions
      : state.questions.filter((q) => q.selected !== false);
  const seedKey = String(state.exam?.startedAt?.seconds || "1");
  return selectQuestionsForStudent(pool, studentId, seedKey, {
    mcqDrawCount: state.exam?.mcqCount,
    essayDrawCount: state.exam?.essayCount,
    shuffleQuestions: state.exam?.shuffleQuestions !== false,
    shuffleOptions: state.exam?.shuffleOptions !== false
  });
}

function getAssignedQuestionIdsForStudent(studentId) {
  const assigned = getAssignedQuestionsForStudent(studentId);
  return assigned.length > 0 ? assigned.map((q) => q.id) : null;
}

function saveFullBankToLocalCache() {
  try {
    localStorage.setItem(
      STORAGE_KEY_FULL_BANK,
      JSON.stringify({
        questions: state.questions,
        mcqDrawCount: Number(els.mcqDrawCountInput?.value || 22),
        essayDrawCount: Number(els.essayDrawCountInput?.value || 2),
        savedAt: Date.now()
      })
    );
  } catch {
    // 忽略本機容量限制
  }
}

async function loadQuestionsAndKeyFromCloud() {
  try {
    const [paperSnap, keySnap] = await Promise.all([
      getDoc(doc(state.db, ...COLLECTIONS.PUBLIC_PAPER_DOC)),
      getDoc(doc(state.db, ...COLLECTIONS.SECRET_KEY_DOC))
    ]);

    const publicQs = paperSnap.exists() ? paperSnap.data().questions || [] : [];
    const secretItems = keySnap.exists() ? keySnap.data().items || {} : {};
    state.publicPaperQuestions = publicQs;
    state.answerKey = keySnap.exists() ? keySnap.data() : { items: {} };

    // 優先載入完整題庫（含未勾選題目）：先讀雲端 exam_secret/question_bank，若尚未開放則讀本機備份
    let fullBankLoaded = false;
    try {
      const bankSnap = await getDoc(doc(state.db, ...COLLECTIONS.QUESTION_BANK_DOC));
      if (bankSnap.exists() && Array.isArray(bankSnap.data().questions) && bankSnap.data().questions.length > 0) {
        const bankData = bankSnap.data();
        state.questions = bankData.questions.map((q) => ({
          ...q,
          selected: q.selected !== false
        }));
        if (els.mcqDrawCountInput && Number.isFinite(Number(bankData.mcqDrawCount))) {
          els.mcqDrawCountInput.value = Number(bankData.mcqDrawCount);
        }
        if (els.essayDrawCountInput && Number.isFinite(Number(bankData.essayDrawCount))) {
          els.essayDrawCountInput.value = Number(bankData.essayDrawCount);
        }
        fullBankLoaded = true;
      }
    } catch {
      // 若 firestore.rules 尚未更新 question_bank，自動改走本機快取或公開考卷
    }

    if (!fullBankLoaded) {
      try {
        const cachedRaw = localStorage.getItem(STORAGE_KEY_FULL_BANK);
        if (cachedRaw) {
          const cached = JSON.parse(cachedRaw);
          if (Array.isArray(cached.questions) && cached.questions.length > publicQs.length) {
            // 同步勾選狀態與雲端已發佈題池一致
            const publishedIds = new Set(publicQs.map((q) => q.id));
            state.questions = cached.questions.map((q) => ({
              ...q,
              selected: publishedIds.size > 0 ? publishedIds.has(q.id) : q.selected !== false
            }));
            if (els.mcqDrawCountInput && Number.isFinite(Number(cached.mcqDrawCount))) {
              els.mcqDrawCountInput.value = Number(cached.mcqDrawCount);
            }
            if (els.essayDrawCountInput && Number.isFinite(Number(cached.essayDrawCount))) {
              els.essayDrawCountInput.value = Number(cached.essayDrawCount);
            }
            fullBankLoaded = true;
          }
        }
      } catch {
        // ignore
      }
    }

    if (!fullBankLoaded) {
      state.questions = publicQs.map((q) => {
        const secret = secretItems[q.id] || {};
        if (q.type === "mcq") {
          return {
            ...q,
            selected: true,
            correctKey: secret.correctKey || ""
          };
        }
        return {
          ...q,
          selected: true,
          keywords: Array.isArray(secret.keywords) ? secret.keywords : [],
          rounding: secret.rounding || "round1"
        };
      });
      if (els.mcqDrawCountInput && Number(state.exam?.mcqCount) > 0) {
        els.mcqDrawCountInput.value = Number(state.exam.mcqCount);
      }
      if (els.essayDrawCountInput && Number(state.exam?.essayCount) > 0) {
        els.essayDrawCountInput.value = Number(state.exam.essayCount);
      }
    }

    // 超過 30 題自動切換為精簡勾選模式，方便快速挑題
    if (state.questions.length > 30) {
      state.compactMode = true;
    }

    renderQuestionsEditor();
    renderProctoringTable();
    renderGradesTable();
    autoGradePendingSubmissions();
  } catch (err) {
    console.error("讀取題庫與答案失敗：", err);
    showToast(`讀取題庫失敗：${err.message}`, "danger");
  }
}

/**
 * 自動檢查已交卷的學生：若尚未評分或提交時間晚於上次評分時間，自動評分並寫入 grades/{studentId}
 */
const gradingInFlight = new Set();
async function autoGradePendingSubmissions() {
  if (!state.answerKey || !state.answerKey.items || Object.keys(state.answerKey.items).length === 0) {
    return;
  }

  for (const [studentId, sub] of Object.entries(state.submissions)) {
    if (sub.status !== "submitted") continue;
    if (gradingInFlight.has(studentId)) continue;

    const existingGrade = state.grades[studentId];
    const subTimeMs = sub.submittedAt?.toMillis ? sub.submittedAt.toMillis() : 0;
    const gradedSubTimeMs = existingGrade?.gradedSubmissionMs || 0;

    if (!existingGrade || (subTimeMs > 0 && subTimeMs > gradedSubTimeMs)) {
      gradingInFlight.add(studentId);
      try {
        await computeAndSaveGrade(studentId, sub, existingGrade?.manualOverrides || {});
      } catch (err) {
        console.error(`自動批改 ${studentId} 失敗：`, err);
      } finally {
        gradingInFlight.delete(studentId);
      }
    }
  }
}

async function computeAndSaveGrade(studentId, submission, manualOverrides = {}) {
  const assignedIds = getAssignedQuestionIdsForStudent(studentId);
  const result = gradeFullSubmission(submission, state.answerKey, manualOverrides, assignedIds);
  const subTimeMs = submission.submittedAt?.toMillis ? submission.submittedAt.toMillis() : Date.now();

  await setDoc(doc(state.db, COLLECTIONS.GRADES, studentId), {
    studentId,
    studentName: submission.studentName || "",
    mcqScore: result.mcqScore,
    mcqMax: result.mcqMax,
    mcqCorrectCount: result.mcqCorrectCount,
    mcqTotalCount: result.mcqTotalCount,
    essayAutoScore: result.essayAutoScore,
    essayScore: result.essayScore,
    essayMax: result.essayMax,
    totalScore: result.totalScore,
    totalMax: result.totalMax,
    breakdown: result.breakdown,
    manualOverrides,
    gradedSubmissionMs: subTimeMs,
    gradedAt: serverTimestamp()
  });
}

// =========================================================
// TAB 1 UI：考場狀態與即時監考
// =========================================================
function syncExamControlsUI() {
  const exam = state.exam;
  const statusMap = {
    draft: { label: "草稿（未開放）", cls: "badge-neutral" },
    waiting: { label: "開放報到中（等待開考）", cls: "badge-info" },
    active: { label: "🟢 考試進行中", cls: "badge-success" },
    ended: { label: "⏹ 考試已結束", cls: "badge-danger" }
  };

  const info = statusMap[exam?.status || "draft"] || statusMap.draft;
  els.examStatusBadge.textContent = info.label;
  els.examStatusBadge.className = `badge ${info.cls}`;

  if (exam) {
    if (document.activeElement !== els.examTitleInput && exam.title) {
      els.examTitleInput.value = exam.title;
    }
    if (document.activeElement !== els.examDurationInput && exam.durationMinutes) {
      els.examDurationInput.value = exam.durationMinutes;
    }
    els.optShuffleQuestions.checked = exam.shuffleQuestions !== false;
    els.optShuffleOptions.checked = exam.shuffleOptions !== false;
    els.optSingleMode.checked = Boolean(exam.singleQuestionMode);

    // 同步名單文字框（若使用者未在編輯）
    if (document.activeElement !== els.rosterTextarea && Array.isArray(exam.roster)) {
      els.rosterTextarea.value = exam.roster.map((s) => `${s.id} ${s.name}`).join("\n");
      els.rosterCountHint.textContent = `已辨識 ${exam.roster.length} 位同學`;
    }
  }
}

function renderProctoringTable() {
  const roster = state.exam?.roster || [];
  const totalQ = state.exam?.questionCount || state.questions.length || 0;

  let activeCount = 0;
  let submittedCount = 0;
  let alertCount = 0;

  if (roster.length === 0) {
    els.proctorTableBody.innerHTML = `<tr><td colspan="7" style="text-align:center; color:var(--text-muted);">請先至「👥 學生名單」分頁匯入 12 位同學名單</td></tr>`;
    els.statTotalStudents.textContent = "0";
    els.statActiveStudents.textContent = "0";
    els.statSubmittedStudents.textContent = "0";
    els.statAlertStudents.textContent = "0";
    return;
  }

  const rowsHtml = roster
    .map((student) => {
      const sub = state.submissions[student.id];
      const grade = state.grades[student.id];

      let statusBadge = `<span class="badge badge-neutral">尚未入場</span>`;
      if (sub?.status === "waiting") {
        activeCount += 1;
        statusBadge = `<span class="badge badge-info">等待開考</span>`;
      } else if (sub?.status === "in_progress") {
        activeCount += 1;
        statusBadge = `<span class="badge badge-warning">作答中</span>`;
      } else if (sub?.status === "submitted") {
        submittedCount += 1;
        statusBadge = `<span class="badge badge-success">已交卷</span>`;
      }

      const answeredCount = sub?.answers
        ? Object.values(sub.answers).filter((v) => typeof v === "string" && v.trim().length > 0).length
        : 0;

      const blurCount = Number(sub?.blurCount || 0);
      const blurSecs = Number(sub?.blurTotalSeconds || 0);
      const blurEvents = Array.isArray(sub?.blurEvents) ? sub.blurEvents : [];
      const isCurrentlyAway =
        sub?.status !== "submitted" &&
        blurEvents.length > 0 &&
        Boolean(blurEvents[blurEvents.length - 1]?.ongoing);
      const hasAlert = blurCount > 0 || isCurrentlyAway;
      if (hasAlert) alertCount += 1;

      const blurHtml = isCurrentlyAway
        ? `<span class="badge badge-away-live">🚨 正在離開畫面中！（第 ${blurCount} 次）</span>`
        : hasAlert
          ? `<span class="badge badge-danger">🚨 離頁 ${blurCount} 次（共 ${blurSecs} 秒）</span>`
          : sub
            ? `<span class="badge badge-success">正常</span>`
            : `<span style="color:var(--text-muted);">--</span>`;

      let scoreHtml = `<span style="color:var(--text-muted);">--</span>`;
      if (sub?.status === "submitted" && grade) {
        scoreHtml = `<strong>${grade.totalScore}</strong> / ${grade.totalMax}`;
      } else if (sub && state.answerKey && Object.keys(state.answerKey.items || {}).length > 0) {
        const assignedIds = getAssignedQuestionIdsForStudent(student.id);
        const live = gradeFullSubmission(sub, state.answerKey, grade?.manualOverrides || {}, assignedIds);
        scoreHtml =
          sub.status === "submitted"
            ? `<strong>${live.totalScore}</strong> / ${live.totalMax}`
            : `<span class="badge badge-info">暫計 ${live.totalScore} / ${live.totalMax}</span>`;
      } else if (sub?.status === "submitted") {
        scoreHtml = `<span class="badge badge-warning">計分中...</span>`;
      }

      return `
        <tr class="${hasAlert ? "row-alert" : ""}">
          <td><strong>${escapeHtml(student.id)}</strong></td>
          <td>${escapeHtml(student.name)}</td>
          <td>${statusBadge}</td>
          <td>${sub ? `${answeredCount} / ${totalQ}` : "--"}</td>
          <td>${blurHtml}</td>
          <td>${scoreHtml}</td>
          <td>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              ${sub ? `<button type="button" class="btn btn-secondary btn-sm btn-view-detail" data-sid="${escapeHtml(student.id)}">檢視明細</button>` : ""}
              ${sub ? `<button type="button" class="btn btn-danger btn-sm btn-unlock-device" data-sid="${escapeHtml(student.id)}" title="刪除該生裝置鎖定紀錄，讓學生可用新裝置重新登入">解除鎖定</button>` : ""}
            </div>
          </td>
        </tr>
      `;
    })
    .join("");

  els.proctorTableBody.innerHTML = rowsHtml;
  els.statTotalStudents.textContent = String(roster.length);
  els.statActiveStudents.textContent = String(activeCount);
  els.statSubmittedStudents.textContent = String(submittedCount);
  els.statAlertStudents.textContent = String(alertCount);

  els.proctorTableBody.querySelectorAll(".btn-view-detail").forEach((btn) => {
    btn.addEventListener("click", () => openStudentDetailModal(btn.dataset.sid));
  });

  els.proctorTableBody.querySelectorAll(".btn-unlock-device").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const sid = btn.dataset.sid;
      const ok = confirm(
        `確定要解除學號「${sid}」的裝置鎖定嗎？\n\n注意：這會清除該生目前的連線與作答暫存（若要讓學生換手機重考才需使用）。`
      );
      if (!ok) return;
      try {
        await deleteDoc(doc(state.db, COLLECTIONS.SUBMISSIONS, sid));
        await deleteDoc(doc(state.db, COLLECTIONS.GRADES, sid));
        showToast(`已解除 ${sid} 的裝置鎖定，該生可重新掃碼登入。`, "warning");
      } catch (err) {
        showToast(`解除鎖定失敗：${err.message}`, "danger");
      }
    });
  });
}

// 考場控制按鈕事件
async function saveExamMetaPatch(patch) {
  const durationMinutes = Math.max(1, Math.min(300, Number(els.examDurationInput.value) || 50));
  const baseData = {
    title: els.examTitleInput.value.trim() || "二技在職護理師期末考試",
    durationMinutes,
    shuffleQuestions: els.optShuffleQuestions.checked,
    shuffleOptions: els.optShuffleOptions.checked,
    singleQuestionMode: els.optSingleMode.checked,
    updatedAt: serverTimestamp(),
    ...patch
  };
  await setDoc(doc(state.db, ...COLLECTIONS.EXAM_DOC), baseData, { merge: true });
}

els.btnOpenWaiting.addEventListener("click", async () => {
  if ((state.exam?.roster || []).length === 0) {
    alert("請先至「👥 學生名單」分頁設定並儲存學生名單！");
    return;
  }
  if (state.questions.length === 0) {
    alert("請先至「📝 題庫匯入與配分」建立並儲存考卷題目！");
    return;
  }
  try {
    await saveExamMetaPatch({ status: "waiting", startedAt: null, endsAt: null });
    showToast("已開放報到！請投影 QR Code 讓同學掃碼選學號進入等待室。");
  } catch (err) {
    showToast(`操作失敗：${err.message}`, "danger");
  }
});

els.btnStartExam.addEventListener("click", async () => {
  if (state.questions.length === 0) {
    alert("目前雲端尚無考卷題目，請先儲存題庫！");
    return;
  }
  const durationMinutes = Math.max(1, Math.min(300, Number(els.examDurationInput.value) || 50));
  const ok = confirm(`確定要立即「開始考試」嗎？\n限時 ${durationMinutes} 分鐘，全部已報到學生的手機將立刻顯示考題並開始倒數。`);
  if (!ok) return;

  try {
    const writeStartMs = Date.now();
    const initialEndsAt = Timestamp.fromMillis(writeStartMs + state.clockOffsetMs + durationMinutes * 60 * 1000);
    await saveExamMetaPatch({
      status: "active",
      startedAt: serverTimestamp(),
      endsAt: initialEndsAt
    });
    const writeEndMs = Date.now();

    // 以 Firestore 伺服器時間 startedAt 精準校準 endsAt，確保老師控制台與全班手機倒數完全同步
    try {
      const freshSnap = await getDoc(doc(state.db, ...COLLECTIONS.EXAM_DOC));
      const serverStartTs = freshSnap.exists() ? freshSnap.data()?.startedAt : null;
      if (serverStartTs && typeof serverStartTs.toMillis === "function") {
        const localMidMs = Math.round((writeStartMs + writeEndMs) / 2);
        const offset = serverStartTs.toMillis() - localMidMs;
        if (Math.abs(offset) < 86400000) {
          state.clockOffsetMs = Math.abs(offset) > 2000 ? offset : 0;
        }
        const exactEndsMs = serverStartTs.toMillis() + durationMinutes * 60 * 1000;
        if (Math.abs(exactEndsMs - initialEndsAt.toMillis()) > 2000) {
          await updateDoc(doc(state.db, ...COLLECTIONS.EXAM_DOC), {
            endsAt: Timestamp.fromMillis(exactEndsMs),
            updatedAt: serverTimestamp()
          });
        }
      }
    } catch (syncErr) {
      console.warn("伺服器時間微調略過：", syncErr);
    }

    showToast(`🟢 考試已正式開始！限時 ${durationMinutes} 分鐘（已與雲端時間同步）。`);
  } catch (err) {
    showToast(`開始考試失敗：${err.message}`, "danger");
  }
});

async function extendExamTime(extraMinutes) {
  if (state.exam?.status !== "active" || !state.exam?.endsAt) {
    alert("僅能在「考試進行中」延長時間。");
    return;
  }
  try {
    const currentEndsMs = state.exam.endsAt.toMillis();
    const baseMs = Math.max(currentEndsMs, Date.now() + state.clockOffsetMs);
    const newEndsAt = Timestamp.fromMillis(baseMs + extraMinutes * 60 * 1000);
    await updateDoc(doc(state.db, ...COLLECTIONS.EXAM_DOC), {
      endsAt: newEndsAt,
      updatedAt: serverTimestamp()
    });
    showToast(`已延長考試時間 +${extraMinutes} 分鐘，學生端倒數已同步更新。`);
  } catch (err) {
    showToast(`延長時間失敗：${err.message}`, "danger");
  }
}

els.btnExtend5.addEventListener("click", () => extendExamTime(5));
els.btnExtend10.addEventListener("click", () => extendExamTime(10));

els.btnEndExam.addEventListener("click", async () => {
  const ok = confirm("確定要立即「結束考試」嗎？\n尚未交卷的學生畫面將自動強制交卷。");
  if (!ok) return;
  try {
    await saveExamMetaPatch({ status: "ended" });
    showToast("⏹ 已結束考試，所有學生端已鎖定交卷。", "warning");
  } catch (err) {
    showToast(`結束考試失敗：${err.message}`, "danger");
  }
});

els.btnResetExam.addEventListener("click", async () => {
  const ok = confirm(
    "⚠️ 警告：這將清空所有學生的作答紀錄與成績，並把考場重設為「草稿」狀態（題庫與 12 位學生名單會保留）。\n\n通常用於「考前測試完畢、準備正式開考前」。確定要清空嗎？"
  );
  if (!ok) return;

  try {
    const batch = writeBatch(state.db);
    Object.keys(state.submissions).forEach((sid) => {
      batch.delete(doc(state.db, COLLECTIONS.SUBMISSIONS, sid));
    });
    Object.keys(state.grades).forEach((sid) => {
      batch.delete(doc(state.db, COLLECTIONS.GRADES, sid));
    });
    batch.set(
      doc(state.db, ...COLLECTIONS.EXAM_DOC),
      { status: "draft", startedAt: null, endsAt: null, updatedAt: serverTimestamp() },
      { merge: true }
    );
    await batch.commit();
    showToast("已清空所有測試作答紀錄與成績，題庫與學生名單已保留。");
  } catch (err) {
    showToast(`清空失敗：${err.message}`, "danger");
  }
});

// =========================================================
// TAB 2 UI：Gemini AI 匯入與題庫編輯器
// =========================================================
function initAiImporterUI() {
  // 讀取本機保存的 Gemini API Key
  const savedKey = localStorage.getItem(STORAGE_KEY_GEMINI) || "";
  els.geminiApiKey.value = savedKey;
  els.geminiApiKey.addEventListener("change", () => {
    localStorage.setItem(STORAGE_KEY_GEMINI, els.geminiApiKey.value.trim());
  });

  const addFiles = (fileList) => {
    for (const f of Array.from(fileList || [])) {
      if (!state.selectedFiles.some((existing) => existing.name === f.name && existing.size === f.size)) {
        state.selectedFiles.push(f);
      }
    }
    renderFileChips();
  };

  els.fileDropzone.addEventListener("click", () => els.fileInput.click());
  els.fileInput.addEventListener("change", (e) => {
    addFiles(e.target.files);
    els.fileInput.value = "";
  });

  els.fileDropzone.addEventListener("dragover", (e) => {
    e.preventDefault();
    els.fileDropzone.classList.add("dragover");
  });
  els.fileDropzone.addEventListener("dragleave", () => {
    els.fileDropzone.classList.remove("dragover");
  });
  els.fileDropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    els.fileDropzone.classList.remove("dragover");
    addFiles(e.dataTransfer.files);
  });

  els.btnRunAiImport.addEventListener("click", async () => {
    const apiKey = els.geminiApiKey.value.trim();
    localStorage.setItem(STORAGE_KEY_GEMINI, apiKey);

    els.aiImportStatus.className = "alert alert-info";
    els.aiImportStatus.classList.remove("hidden");
    els.aiImportStatus.textContent = "準備開始解析...";
    els.btnRunAiImport.disabled = true;

    try {
      const result = await parseExamFilesWithGemini({
        apiKey,
        model: els.geminiModelSelect ? els.geminiModelSelect.value : "auto",
        files: state.selectedFiles,
        extraText: els.extraImportText.value,
        defaultMcqPoints: Number(els.defaultMcqPoints.value) || 4,
        defaultEssayPoints: Number(els.defaultEssayPoints.value) || 6,
        onProgress: (msg) => {
          els.aiImportStatus.textContent = msg;
        }
      });

      if (result.examTitle && !els.optAppendImport?.checked) {
        els.examTitleInput.value = result.examTitle;
      }

      const incoming = result.questions.map((q, idx) => ({
        ...q,
        id: `q_${Date.now()}_${idx + 1}`,
        selected: true
      }));

      if (els.optAppendImport?.checked && state.questions.length > 0) {
        state.questions = [...state.questions, ...incoming];
      } else {
        state.questions = incoming;
      }

      if (state.questions.length > 30) {
        state.compactMode = true;
      }
      saveFullBankToLocalCache();
      renderQuestionsEditor();

      const mcqCnt = incoming.filter((q) => q.type === "mcq").length;
      const essayCnt = incoming.filter((q) => q.type === "essay").length;
      els.aiImportStatus.className = "alert alert-success";
      els.aiImportStatus.textContent =
        `✅ AI 解析完成（使用模型：${result.usedModel}）！本次萃取 ${mcqCnt} 題選擇題、${essayCnt} 題問答題` +
        `（目前題庫總計 ${state.questions.length} 題）。` +
        (result.notes ? ` 備註：${result.notes}` : "") +
        ` 請在下方勾選要納入考題池的題目、設定抽題數後，按下「儲存考卷至雲端」。`;
    } catch (err) {
      els.aiImportStatus.className = "alert alert-danger";
      els.aiImportStatus.textContent = `❌ ${err.message}`;
    } finally {
      els.btnRunAiImport.disabled = false;
    }
  });

  els.btnLoadSample.addEventListener("click", () => {
    if (state.questions.length > 0 && !confirm("載入範例將覆蓋目前畫面上尚未儲存的題目，確定繼續嗎？")) {
      return;
    }
    const mcqPts = Number(els.defaultMcqPoints.value) || 4;
    const essayPts = Number(els.defaultEssayPoints.value) || 6;
    state.questions = [
      {
        id: "q_1",
        order: 1,
        type: "mcq",
        selected: true,
        stem: "有關急性心肌梗塞（AMI）病人之急診初期處置「MONA」原則，下列何者正確？",
        options: [
          { key: "A", text: "Morphine、Oxygen、Nitroglycerin、Aspirin" },
          { key: "B", text: "Metoprolol、Oxygen、Nifedipine、Atropine" },
          { key: "C", text: "Morphine、Oral fluid、Nitroglycerin、Amiodarone" },
          { key: "D", text: "Mannitol、Oxygen、Noradrenaline、Aspirin" }
        ],
        correctKey: "A",
        points: mcqPts
      },
      {
        id: "q_2",
        order: 2,
        type: "mcq",
        selected: true,
        stem: "成人靜脈注射氯化鉀（KCl）時，為預防高血鉀引起致命性心律不整，下列護理措施何者最為適當？",
        options: [
          { key: "A", text: "可直接以 IV push 方式於 2 分鐘內緩慢推注" },
          { key: "B", text: "稀釋後以輸液幫浦控制滴速，並監測心電圖與尿量" },
          { key: "C", text: "病人無尿（anuria）時應優先提高補鉀速率" },
          { key: "D", text: "補鉀期間不需監測血清鉀離子濃度" }
        ],
        correctKey: "B",
        points: mcqPts
      },
      {
        id: "q_3",
        order: 3,
        type: "essay",
        selected: true,
        stem: "請簡述敗血性休克（Septic shock）病人之初期護理評估重點與急救處置（請列舉至少三項核心重點）。",
        keywords: [
          "液體復甦/輸液/晶體液/輸液治療",
          "抗生素/廣效性抗生素",
          "血液培養/細菌培養/Blood culture",
          "乳酸/Lactate",
          "升壓劑/血管加壓素/Norepinephrine/Levophed"
        ],
        rounding: "round1",
        points: essayPts
      }
    ];
    renderQuestionsEditor();
    showToast("已載入護理範例考題！可自由修改後按「儲存考卷至雲端」。");
  });

  els.btnApplyDefaultPoints.addEventListener("click", () => {
    const mcqPts = Number(els.defaultMcqPoints.value) || 4;
    const essayPts = Number(els.defaultEssayPoints.value) || 6;
    state.questions = state.questions.map((q) => ({
      ...q,
      points: q.type === "mcq" ? mcqPts : essayPts
    }));
    renderQuestionsEditor();
    showToast(`已套用預設配分（選擇題 ${mcqPts} 分、問答題 ${essayPts} 分）至所有題目！`);
  });

  els.btnAddMcq.addEventListener("click", () => {
    const seq = state.questions.length + 1;
    const newId = `q_${Date.now()}_${seq}`;
    state.questions.push({
      id: newId,
      order: seq,
      type: "mcq",
      selected: true,
      stem: "",
      options: [
        { key: "A", text: "" },
        { key: "B", text: "" },
        { key: "C", text: "" },
        { key: "D", text: "" }
      ],
      correctKey: "A",
      points: Number(els.defaultMcqPoints.value) || 4
    });
    state.expandedQuestionIds.add(newId);
    renderQuestionsEditor();
  });

  els.btnAddEssay.addEventListener("click", () => {
    const seq = state.questions.length + 1;
    const newId = `q_${Date.now()}_${seq}`;
    state.questions.push({
      id: newId,
      order: seq,
      type: "essay",
      selected: true,
      stem: "",
      keywords: [],
      rounding: "round1",
      points: Number(els.defaultEssayPoints.value) || 6
    });
    state.expandedQuestionIds.add(newId);
    renderQuestionsEditor();
  });

  // 抽題數、篩選、批次勾選與精簡檢視事件
  els.mcqDrawCountInput?.addEventListener("input", () => {
    updateQuestionSummary();
    saveFullBankToLocalCache();
  });
  els.essayDrawCountInput?.addEventListener("input", () => {
    updateQuestionSummary();
    saveFullBankToLocalCache();
  });
  els.qFilterSelect?.addEventListener("change", () => {
    state.filterMode = els.qFilterSelect.value;
    renderQuestionsEditor();
  });
  els.qSearchInput?.addEventListener("input", () => {
    state.searchQuery = els.qSearchInput.value.trim().toLowerCase();
    renderQuestionsEditor();
  });
  els.btnSelectAllQ?.addEventListener("click", () => {
    getFilteredQuestionIndices().forEach((idx) => {
      state.questions[idx].selected = true;
    });
    saveFullBankToLocalCache();
    renderQuestionsEditor();
  });
  els.btnUnselectAllQ?.addEventListener("click", () => {
    getFilteredQuestionIndices().forEach((idx) => {
      state.questions[idx].selected = false;
    });
    saveFullBankToLocalCache();
    renderQuestionsEditor();
  });
  els.btnRandomPickMcq?.addEventListener("click", () => {
    const count = Math.max(1, Math.trunc(Number(els.randomPickCountInput?.value) || 22));
    const mcqIndices = [];
    state.questions.forEach((q, idx) => {
      if (q.type === "mcq") {
        q.selected = false;
        mcqIndices.push(idx);
      }
    });
    if (mcqIndices.length === 0) {
      alert("目前題庫中沒有選擇題可供勾選。");
      return;
    }
    // Fisher-Yates 隨機挑 N 題選擇題打勾（問答題勾選維持不動）
    for (let i = mcqIndices.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [mcqIndices[i], mcqIndices[j]] = [mcqIndices[j], mcqIndices[i]];
    }
    const pickCount = Math.min(count, mcqIndices.length);
    for (let i = 0; i < pickCount; i++) {
      state.questions[mcqIndices[i]].selected = true;
    }
    saveFullBankToLocalCache();
    renderQuestionsEditor();
    showToast(`🎲 已從 ${mcqIndices.length} 題選擇題中隨機勾選 ${pickCount} 題（問答題勾選保持不變）！`);
  });
  els.btnToggleCompact?.addEventListener("click", () => {
    state.compactMode = !state.compactMode;
    renderQuestionsEditor();
  });

  els.btnExportJson.addEventListener("click", () => {
    const blob = new Blob(
      [
        JSON.stringify(
          {
            title: els.examTitleInput.value,
            mcqDrawCount: Number(els.mcqDrawCountInput?.value || 22),
            essayDrawCount: Number(els.essayDrawCountInput?.value || 2),
            questions: state.questions
          },
          null,
          2
        )
      ],
      { type: "application/json" }
    );
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `exam_backup_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  });

  els.btnImportJson.addEventListener("click", () => els.jsonFileInput.click());
  els.jsonFileInput.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!Array.isArray(parsed.questions)) throw new Error("JSON 缺少 questions 陣列");
      if (parsed.title) els.examTitleInput.value = parsed.title;
      if (els.mcqDrawCountInput && Number.isFinite(Number(parsed.mcqDrawCount))) {
        els.mcqDrawCountInput.value = Number(parsed.mcqDrawCount);
      }
      if (els.essayDrawCountInput && Number.isFinite(Number(parsed.essayDrawCount))) {
        els.essayDrawCountInput.value = Number(parsed.essayDrawCount);
      }
      state.questions = parsed.questions.map((q) => ({
        ...q,
        selected: q.selected !== false
      }));
      if (state.questions.length > 30) state.compactMode = true;
      saveFullBankToLocalCache();
      renderQuestionsEditor();
      showToast(`已匯入 ${state.questions.length} 題備份題庫！`);
    } catch (err) {
      showToast(`匯入 JSON 失敗：${err.message}`, "danger");
    } finally {
      els.jsonFileInput.value = "";
    }
  });

  els.btnSaveQuestionsTop.addEventListener("click", saveQuestionsToCloud);
  els.btnSaveQuestionsBottom.addEventListener("click", saveQuestionsToCloud);
}

function renderFileChips() {
  els.fileChipList.innerHTML = state.selectedFiles
    .map(
      (f, idx) =>
        `<span class="file-chip">📄 ${escapeHtml(f.name)} <button type="button" data-idx="${idx}" aria-label="移除檔案">×</button></span>`
    )
    .join("");
  els.fileChipList.querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedFiles.splice(Number(btn.dataset.idx), 1);
      renderFileChips();
    });
  });
}

function getFilteredQuestionIndices() {
  const indices = [];
  state.questions.forEach((q, idx) => {
    const isChecked = q.selected !== false;
    if (state.filterMode === "checked" && !isChecked) return;
    if (state.filterMode === "unchecked" && isChecked) return;
    if (state.filterMode === "mcq" && q.type !== "mcq") return;
    if (state.filterMode === "essay" && q.type !== "essay") return;
    if (state.searchQuery) {
      const hay = `${q.stem || ""} ${(q.options || []).map((o) => o.text || "").join(" ")} ${(q.keywords || []).join(" ")}`.toLowerCase();
      if (!hay.includes(state.searchQuery)) return;
    }
    indices.push(idx);
  });
  return indices;
}

function computeExpectedDrawnStats() {
  const checkedMcqs = state.questions.filter((q) => q.type === "mcq" && q.selected !== false);
  const checkedEssays = state.questions.filter((q) => q.type === "essay" && q.selected !== false);

  const reqMcq = Math.max(0, Math.trunc(Number(els.mcqDrawCountInput?.value ?? checkedMcqs.length)));
  const reqEssay = Math.max(0, Math.trunc(Number(els.essayDrawCountInput?.value ?? checkedEssays.length)));

  const actualMcqDraw = reqMcq > 0 ? Math.min(reqMcq, checkedMcqs.length) : checkedMcqs.length;
  const actualEssayDraw = reqEssay > 0 ? Math.min(reqEssay, checkedEssays.length) : checkedEssays.length;

  const avgMcqPts =
    checkedMcqs.length > 0
      ? checkedMcqs.reduce((acc, q) => acc + Number(q.points || 0), 0) / checkedMcqs.length
      : 0;
  const avgEssayPts =
    checkedEssays.length > 0
      ? checkedEssays.reduce((acc, q) => acc + Number(q.points || 0), 0) / checkedEssays.length
      : 0;

  const mcqTotalPts = Math.round(actualMcqDraw * avgMcqPts * 100) / 100;
  const essayTotalPts = Math.round(actualEssayDraw * avgEssayPts * 100) / 100;
  const totalPts = Math.round((mcqTotalPts + essayTotalPts) * 100) / 100;

  return {
    checkedMcqs,
    checkedEssays,
    reqMcq,
    reqEssay,
    actualMcqDraw,
    actualEssayDraw,
    mcqTotalPts,
    essayTotalPts,
    totalPts
  };
}

function updateQuestionSummary() {
  const totalMcq = state.questions.filter((q) => q.type === "mcq").length;
  const totalEssay = state.questions.filter((q) => q.type === "essay").length;
  const stats = computeExpectedDrawnStats();

  const missingMcqAns = stats.checkedMcqs.filter((q) => !q.correctKey).length;
  const missingEssayKw = stats.checkedEssays.filter((q) => !q.keywords || q.keywords.length === 0).length;

  let summary =
    `總題庫 ${state.questions.length} 題（選 ${totalMcq} / 問 ${totalEssay}）｜ ` +
    `已勾選池：選 ${stats.checkedMcqs.length} 題、問 ${stats.checkedEssays.length} 題 ｜ ` +
    `每人實考：選 ${stats.actualMcqDraw} 題（${stats.mcqTotalPts} 分）＋ 問 ${stats.actualEssayDraw} 題（${stats.essayTotalPts} 分）＝ 總分 ${stats.totalPts} 分`;
  if (missingMcqAns > 0) summary += ` ｜ ⚠️ 已勾選中有 ${missingMcqAns} 題選擇題尚未設定答案`;
  if (missingEssayKw > 0) summary += ` ｜ ⚠️ 已勾選中有 ${missingEssayKw} 題問答題尚未設定關鍵字`;
  els.questionSummaryText.textContent = summary;

  if (els.drawModeStatus) {
    if (stats.checkedMcqs.length === 0 && stats.checkedEssays.length === 0) {
      els.drawModeStatus.className = "alert alert-warning";
      els.drawModeStatus.textContent = "⚠️ 尚未勾選任何題目！請勾選要考的題目再儲存。";
    } else if (
      stats.checkedMcqs.length > stats.actualMcqDraw ||
      stats.checkedEssays.length > stats.actualEssayDraw
    ) {
      els.drawModeStatus.className = "alert alert-success";
      const parts = [];
      if (stats.checkedMcqs.length > stats.actualMcqDraw) {
        parts.push(`選擇題從 ${stats.checkedMcqs.length} 題中隨機抽 ${stats.actualMcqDraw} 題`);
      } else if (stats.actualMcqDraw > 0) {
        parts.push(`選擇題考全部已勾選 ${stats.actualMcqDraw} 題`);
      }
      if (stats.checkedEssays.length > stats.actualEssayDraw) {
        parts.push(`問答題從 ${stats.checkedEssays.length} 題中隨機抽 ${stats.actualEssayDraw} 題`);
      } else if (stats.actualEssayDraw > 0) {
        parts.push(`問答題考全部已勾選 ${stats.actualEssayDraw} 題`);
      }
      els.drawModeStatus.textContent = `🎲 已啟用「每人隨機不同題目」：${parts.join("；")}（每人共 ${stats.actualMcqDraw + stats.actualEssayDraw} 題，滿分 ${stats.totalPts} 分）`;
    } else if (
      (stats.reqMcq > 0 && stats.checkedMcqs.length < stats.reqMcq) ||
      (stats.reqEssay > 0 && stats.checkedEssays.length < stats.reqEssay)
    ) {
      els.drawModeStatus.className = "alert alert-warning";
      els.drawModeStatus.textContent = `⚠️ 已勾選題數少於設定的出題數，實際將考全部已勾選的 ${stats.actualMcqDraw} 題選擇題 ＋ ${stats.actualEssayDraw} 題問答題。`;
    } else {
      els.drawModeStatus.className = "alert alert-info";
      els.drawModeStatus.textContent = `📋 固定題組模式：全班皆考這 ${stats.actualMcqDraw} 題選擇題 ＋ ${stats.actualEssayDraw} 題問答題（滿分 ${stats.totalPts} 分）。若想讓每人題目隨機不同，請多勾選幾題！`;
    }
  }

  if (els.btnToggleCompact) {
    els.btnToggleCompact.textContent = state.compactMode ? "📝 切換完整展開編輯" : "📋 精簡勾選清單";
  }
}

function renderSingleFullQuestionCard(q, idx) {
  const isMcq = q.type === "mcq";
  const isChecked = q.selected !== false;
  const missingAns = isChecked && (isMcq ? !q.correctKey : !q.keywords || q.keywords.length === 0);

  let specificHtml = "";
  if (isMcq) {
    const optsHtml = (q.options || [])
      .map(
        (opt, oIdx) => `
        <div style="display:flex; gap:8px; align-items:center; margin-bottom:6px;">
          <strong style="width:28px; color:var(--primary);">(${escapeHtml(opt.key)})</strong>
          <input class="input q-opt-text" type="text" data-qidx="${idx}" data-oidx="${oIdx}" value="${escapeHtml(opt.text)}" placeholder="選項 ${escapeHtml(opt.key)} 內容" />
        </div>
      `
      )
      .join("");

    const answerOptions = (q.options || [])
      .map(
        (opt) =>
          `<option value="${escapeHtml(opt.key)}" ${q.correctKey === opt.key ? "selected" : ""}>(${escapeHtml(opt.key)})</option>`
      )
      .join("");

    specificHtml = `
      <div style="margin:10px 0;">${optsHtml}</div>
      <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
        <label class="form-label" style="margin:0;">正確答案：</label>
        <select class="select q-correct-key" data-qidx="${idx}" style="width:130px;">
          <option value="">-- 請選擇 --</option>
          ${answerOptions}
        </select>
        ${!q.correctKey ? `<span class="badge badge-danger">請設定正確答案</span>` : ""}
      </div>
    `;
  } else {
    const kwText = (q.keywords || []).join("\n");
    specificHtml = `
      <div class="form-group" style="margin-top:10px;">
        <label class="form-label">評分關鍵字（每行一組；同義詞可用 <code>/</code> 分隔，例如：<code>高血壓/血壓升高/HTN</code>）</label>
        <textarea class="textarea q-keywords" rows="4" data-qidx="${idx}" placeholder="關鍵字 1&#10;關鍵字 2/同義詞&#10;關鍵字 3">${escapeHtml(kwText)}</textarea>
        <div class="form-hint">計分方式：依命中關鍵字比例自動計分（例如設 3 組、命中 2 組即得 2/3 配分）。</div>
      </div>
      <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
        <label class="form-label" style="margin:0;">小數進位：</label>
        <select class="select q-rounding" data-qidx="${idx}" style="width:210px;">
          <option value="round1" ${(q.rounding || "round1") === "round1" ? "selected" : ""}>四捨五入至小數第 1 位（預設）</option>
          <option value="round0" ${q.rounding === "round0" ? "selected" : ""}>四捨五入至整數</option>
          <option value="round2" ${q.rounding === "round2" ? "selected" : ""}>四捨五入至小數第 2 位</option>
        </select>
      </div>
    `;
  }

  return `
    <div class="q-editor-card ${missingAns ? "missing-answer" : ""} ${!isChecked ? "is-unchecked" : ""}">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; margin-bottom:10px;">
        <label style="display:inline-flex; align-items:center; gap:8px; cursor:pointer;">
          <input type="checkbox" class="q-select-checkbox" data-qidx="${idx}" ${isChecked ? "checked" : ""} />
          <strong>第 ${idx + 1} 題</strong>
          <span class="badge ${isMcq ? "badge-info" : "badge-warning"}">${isMcq ? "選擇題" : "問答題"}</span>
          ${isChecked ? `<span class="badge badge-success">已納入考題池</span>` : `<span class="badge badge-neutral">未勾選</span>`}
        </label>
        <div style="display:flex; align-items:center; gap:8px;">
          <label style="font-size:0.85rem; font-weight:600;">配分：</label>
          <input class="input q-points" type="number" step="0.5" min="0" style="width:84px; padding:5px 8px;" data-qidx="${idx}" value="${q.points}" />
          ${state.compactMode ? `<button type="button" class="btn btn-secondary btn-sm btn-toggle-expand" data-qid="${escapeHtml(q.id)}">收合</button>` : ""}
          <button type="button" class="btn btn-danger btn-sm btn-del-q" data-qidx="${idx}">刪除</button>
        </div>
      </div>
      <div class="form-group" style="margin-bottom:8px;">
        <textarea class="textarea q-stem" rows="2" style="min-height:66px;" data-qidx="${idx}" placeholder="請輸入題幹...">${escapeHtml(q.stem)}</textarea>
      </div>
      ${specificHtml}
    </div>
  `;
}

function renderQuestionsEditor() {
  updateQuestionSummary();

  if (state.questions.length === 0) {
    els.questionsEditorList.innerHTML = `
      <div class="alert alert-info">
        目前尚無題目。您可以直接拖拉 Word / PowerPoint / PDF 至上方讓 Gemini AI 自動出題，或點右上角「＋選擇題 / ＋問答題」手動建立。
      </div>
    `;
    return;
  }

  const visibleIndices = getFilteredQuestionIndices();
  if (visibleIndices.length === 0) {
    els.questionsEditorList.innerHTML = `
      <div class="alert alert-warning">
        目前的篩選條件或搜尋關鍵字沒有符合的題目，請切換回「顯示：全部題目」。
      </div>
    `;
    return;
  }

  els.questionsEditorList.innerHTML = visibleIndices
    .map((idx) => {
      const q = state.questions[idx];
      const isMcq = q.type === "mcq";
      const isChecked = q.selected !== false;
      const missingAns = isChecked && (isMcq ? !q.correctKey : !q.keywords || q.keywords.length === 0);

      if (state.compactMode && !state.expandedQuestionIds.has(q.id)) {
        const ansLabel = isMcq
          ? q.correctKey
            ? `<span class="badge badge-success">答:${escapeHtml(q.correctKey)}</span>`
            : `<span class="badge badge-danger">未設答案</span>`
          : `<span class="badge badge-neutral">關鍵字 ${(q.keywords || []).length} 組</span>`;

        return `
          <div class="q-compact-row ${isChecked ? "is-checked" : ""} ${missingAns ? "missing-answer" : ""}">
            <input type="checkbox" class="q-select-checkbox" data-qidx="${idx}" ${isChecked ? "checked" : ""} title="勾選納入考題池" />
            <strong style="min-width:52px; font-size:0.86rem;">#${idx + 1}</strong>
            <span class="badge ${isMcq ? "badge-info" : "badge-warning"}">${isMcq ? "選" : "問"} ${q.points}分</span>
            <div class="q-compact-stem" title="${escapeHtml(q.stem)}">${escapeHtml(q.stem || "（尚未輸入題幹）")}</div>
            ${ansLabel}
            <button type="button" class="btn btn-secondary btn-sm btn-toggle-expand" data-qid="${escapeHtml(q.id)}">編輯</button>
          </div>
        `;
      }

      return renderSingleFullQuestionCard(q, idx);
    })
    .join("");

  // 勾選納入考題池
  els.questionsEditorList.querySelectorAll(".q-select-checkbox").forEach((cb) => {
    cb.addEventListener("change", (e) => {
      const qIdx = Number(e.target.dataset.qidx);
      state.questions[qIdx].selected = e.target.checked;
      saveFullBankToLocalCache();
      renderQuestionsEditor();
    });
  });

  // 精簡模式展開 / 收合單題
  els.questionsEditorList.querySelectorAll(".btn-toggle-expand").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const qId = e.target.dataset.qid;
      if (state.expandedQuestionIds.has(qId)) {
        state.expandedQuestionIds.delete(qId);
      } else {
        state.expandedQuestionIds.add(qId);
      }
      renderQuestionsEditor();
    });
  });

  // 雙向綁定編輯欄位
  els.questionsEditorList.querySelectorAll(".q-stem").forEach((el) => {
    el.addEventListener("input", (e) => {
      state.questions[Number(e.target.dataset.qidx)].stem = e.target.value;
    });
  });

  els.questionsEditorList.querySelectorAll(".q-points").forEach((el) => {
    el.addEventListener("input", (e) => {
      state.questions[Number(e.target.dataset.qidx)].points = Number(e.target.value) || 0;
      updateQuestionSummary();
    });
  });

  els.questionsEditorList.querySelectorAll(".q-opt-text").forEach((el) => {
    el.addEventListener("input", (e) => {
      const qIdx = Number(e.target.dataset.qidx);
      const oIdx = Number(e.target.dataset.oidx);
      state.questions[qIdx].options[oIdx].text = e.target.value;
    });
  });

  els.questionsEditorList.querySelectorAll(".q-correct-key").forEach((el) => {
    el.addEventListener("change", (e) => {
      const qIdx = Number(e.target.dataset.qidx);
      state.questions[qIdx].correctKey = e.target.value;
      renderQuestionsEditor();
    });
  });

  els.questionsEditorList.querySelectorAll(".q-keywords").forEach((el) => {
    el.addEventListener("input", (e) => {
      const qIdx = Number(e.target.dataset.qidx);
      state.questions[qIdx].keywords = e.target.value
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      updateQuestionSummary();
    });
  });

  els.questionsEditorList.querySelectorAll(".q-rounding").forEach((el) => {
    el.addEventListener("change", (e) => {
      state.questions[Number(e.target.dataset.qidx)].rounding = e.target.value;
    });
  });

  els.questionsEditorList.querySelectorAll(".btn-del-q").forEach((el) => {
    el.addEventListener("click", (e) => {
      const qIdx = Number(e.target.dataset.qidx);
      state.questions.splice(qIdx, 1);
      saveFullBankToLocalCache();
      renderQuestionsEditor();
    });
  });
}

async function saveQuestionsToCloud() {
  if (state.questions.length === 0) {
    alert("請至少建立 1 題再儲存。");
    return;
  }

  const selectedQuestions = state.questions.filter((q) => q.selected !== false);
  if (selectedQuestions.length === 0) {
    alert("您目前沒有勾選任何要考的題目！請至少勾選 1 題再儲存。");
    return;
  }

  // 檢查已勾選題目是否有漏填答案
  const missingMcq = selectedQuestions.findIndex((q) => q.type === "mcq" && !q.correctKey);
  if (missingMcq >= 0) {
    if (!confirm(`已勾選題目中有一題選擇題尚未選擇正確答案，確定仍要儲存嗎？`)) {
      return;
    }
  }

  const stats = computeExpectedDrawnStats();
  const publicQuestions = [];
  const secretItems = {};

  selectedQuestions.forEach((q, idx) => {
    const qId = q.id || `q_${idx + 1}`;
    const pts = Number(q.points || 0);

    if (q.type === "mcq") {
      publicQuestions.push({
        id: qId,
        order: idx + 1,
        type: "mcq",
        stem: q.stem || "",
        options: (q.options || []).map((o) => ({ key: o.key, text: o.text || "" })),
        points: pts
      });
      secretItems[qId] = {
        type: "mcq",
        correctKey: q.correctKey || "",
        points: pts
      };
    } else {
      publicQuestions.push({
        id: qId,
        order: idx + 1,
        type: "essay",
        stem: q.stem || "",
        points: pts
      });
      secretItems[qId] = {
        type: "essay",
        keywords: q.keywords || [],
        rounding: q.rounding || "round1",
        points: pts
      };
    }
  });

  saveFullBankToLocalCache();

  try {
    const batch = writeBatch(state.db);
    // 1. 學生可見考卷（只包含已勾選題池，且嚴格不含答案與關鍵字）
    batch.set(doc(state.db, ...COLLECTIONS.PUBLIC_PAPER_DOC), {
      questions: publicQuestions,
      updatedAt: serverTimestamp()
    });
    // 2. 老師專屬秘密答案與關鍵字表（對應已勾選題池）
    batch.set(doc(state.db, ...COLLECTIONS.SECRET_KEY_DOC), {
      items: secretItems,
      updatedAt: serverTimestamp()
    });
    // 3. 更新考試基本資訊（mcqCount / essayCount / questionCount 代表每位考生實際抽考題數）
    batch.set(
      doc(state.db, ...COLLECTIONS.EXAM_DOC),
      {
        title: els.examTitleInput.value.trim() || "二技在職護理師期末考試",
        durationMinutes: Number(els.examDurationInput.value) || 50,
        status: state.exam?.status || "draft",
        shuffleQuestions: els.optShuffleQuestions.checked,
        shuffleOptions: els.optShuffleOptions.checked,
        singleQuestionMode: els.optSingleMode.checked,
        questionCount: stats.actualMcqDraw + stats.actualEssayDraw,
        mcqCount: stats.actualMcqDraw,
        essayCount: stats.actualEssayDraw,
        totalPoints: stats.totalPts,
        updatedAt: serverTimestamp()
      },
      { merge: true }
    );

    await batch.commit();
    state.publicPaperQuestions = publicQuestions;
    state.answerKey = { items: secretItems };

    // 4. 額外同步老師的完整題庫（含未勾選題目，上限 500 題）至 exam_secret/question_bank 跨電腦備份
    let cloudBankSynced = false;
    try {
      await setDoc(doc(state.db, ...COLLECTIONS.QUESTION_BANK_DOC), {
        questions: state.questions.slice(0, 500).map((q, idx) => ({
          id: q.id || `q_${idx + 1}`,
          order: idx + 1,
          type: q.type,
          selected: q.selected !== false,
          stem: q.stem || "",
          points: Number(q.points || 0),
          ...(q.type === "mcq"
            ? {
                options: (q.options || []).map((o) => ({ key: o.key, text: o.text || "" })),
                correctKey: q.correctKey || ""
              }
            : {
                keywords: q.keywords || [],
                rounding: q.rounding || "round1"
              })
        })),
        mcqDrawCount: stats.actualMcqDraw,
        essayDrawCount: stats.actualEssayDraw,
        updatedAt: serverTimestamp()
      });
      cloudBankSynced = true;
    } catch (bankErr) {
      console.warn("完整題庫雲端備份失敗（已安全備份在本機瀏覽器）：", bankErr);
    }

    const isRandomPool =
      stats.checkedMcqs.length > stats.actualMcqDraw || stats.checkedEssays.length > stats.actualEssayDraw;
    const bankSuffix = cloudBankSynced ? `；完整題庫 ${Math.min(state.questions.length, 500)} 題已跨電腦雲端備份` : "";
    showToast(
      isRandomPool
        ? `💾 已儲存！已勾選題池 ${publicQuestions.length} 題 → 每位考生隨機抽考 ${stats.actualMcqDraw} 題選擇＋${stats.actualEssayDraw} 題問答（滿分 ${stats.totalPts} 分${bankSuffix}）`
        : `💾 考卷已安全儲存至雲端！（已勾選 ${stats.actualMcqDraw} 題選擇＋${stats.actualEssayDraw} 題問答，總分 ${stats.totalPts} 分${bankSuffix}）`
    );
  } catch (err) {
    console.error("儲存考卷失敗：", err);
    showToast(`儲存失敗：${err.message}`, "danger");
  }
}

// =========================================================
// TAB 3 UI：學生名單管理
// =========================================================
function initRosterUI() {
  els.rosterTextarea.addEventListener("input", () => {
    const parsed = parseRosterText(els.rosterTextarea.value);
    els.rosterCountHint.textContent = `已辨識 ${parsed.length} 位同學`;
  });

  els.btnFillSampleRoster.addEventListener("click", () => {
    const sample = [
      "N113001 陳怡君",
      "N113002 林佳穎",
      "N113003 張雅婷",
      "N113004 王詩涵",
      "N113005 黃郁雯",
      "N113006 李佩珊",
      "N113007 吳婉婷",
      "N113008 劉心怡",
      "N113009 蔡佳蓉",
      "N113010 楊雅惠",
      "N113011 許靜宜",
      "N113012 鄭惠文"
    ].join("\n");
    els.rosterTextarea.value = sample;
    els.rosterCountHint.textContent = "已辨識 12 位同學";
  });

  els.btnSaveRoster.addEventListener("click", async () => {
    const roster = parseRosterText(els.rosterTextarea.value);
    if (roster.length === 0) {
      alert("請輸入至少一位學生的「學號 姓名」。");
      return;
    }
    try {
      await setDoc(
        doc(state.db, ...COLLECTIONS.EXAM_DOC),
        {
          roster,
          status: state.exam?.status || "draft",
          title: els.examTitleInput.value.trim() || "二技在職護理師期末考試",
          durationMinutes: Number(els.examDurationInput.value) || 50,
          updatedAt: serverTimestamp()
        },
        { merge: true }
      );
      showToast(`已成功儲存 ${roster.length} 位學生名單！`);
    } catch (err) {
      showToast(`儲存名單失敗：${err.message}`, "danger");
    }
  });
}

// =========================================================
// TAB 4 UI：成績總表、詳細複核與 Excel 匯出
// =========================================================
function renderGradesTable() {
  const roster = state.exam?.roster || [];
  const submittedGrades = [];

  const rowsHtml = roster
    .map((student) => {
      const sub = state.submissions[student.id];
      const grade = state.grades[student.id];

      if (sub?.status === "submitted" && grade) {
        submittedGrades.push(grade.totalScore);
      }

      const blurCount = Number(sub?.blurCount || 0);
      const blurSecs = Number(sub?.blurTotalSeconds || 0);
      const blurEvents = Array.isArray(sub?.blurEvents) ? sub.blurEvents : [];
      const isCurrentlyAway =
        sub?.status !== "submitted" &&
        blurEvents.length > 0 &&
        Boolean(blurEvents[blurEvents.length - 1]?.ongoing);

      const blurLabel = isCurrentlyAway
        ? `<span class="badge badge-away-live">🚨 正在離開（第 ${blurCount} 次）</span>`
        : blurCount > 0
          ? `<span class="badge badge-danger">${blurCount} 次 / ${blurSecs} 秒</span>`
          : sub
            ? `<span class="badge badge-success">0 次</span>`
            : "--";

      const assignedIds = sub ? getAssignedQuestionIdsForStudent(student.id) : null;
      const displayGrade =
        grade ||
        (sub && state.answerKey && Object.keys(state.answerKey.items || {}).length > 0
          ? gradeFullSubmission(sub, state.answerKey, {}, assignedIds)
          : null);
      const isProvisional = Boolean(sub && sub.status !== "submitted" && displayGrade);

      return `
        <tr class="${blurCount > 0 || isCurrentlyAway ? "row-alert" : ""}">
          <td><strong>${escapeHtml(student.id)}</strong></td>
          <td>${escapeHtml(student.name)}</td>
          <td>${displayGrade ? `${displayGrade.mcqScore} / ${displayGrade.mcqMax}（對 ${displayGrade.mcqCorrectCount}/${displayGrade.mcqTotalCount} 題）` : "--"}</td>
          <td>${displayGrade ? `${displayGrade.essayScore} / ${displayGrade.essayMax}` : "--"}</td>
          <td>${
            displayGrade
              ? isProvisional
                ? `<span class="badge badge-info">暫計 ${displayGrade.totalScore}</span>`
                : `<strong style="font-size:1.05rem; color:${displayGrade.totalScore >= 60 ? "var(--success)" : "var(--danger)"};">${displayGrade.totalScore}</strong>`
              : "--"
          }</td>
          <td>${blurLabel}</td>
          <td>${sub?.submittedAt ? formatDateTime(sub.submittedAt) : sub ? `<span class="badge badge-warning">作答中</span>` : "--"}</td>
          <td>
            ${sub ? `<button type="button" class="btn btn-primary btn-sm btn-open-grade-detail" data-sid="${escapeHtml(student.id)}">詳細與複核</button>` : `<span style="color:var(--text-muted);">未作答</span>`}
          </td>
        </tr>
      `;
    })
    .join("");

  els.gradesTableBody.innerHTML =
    rowsHtml || `<tr><td colspan="8" style="text-align:center; color:var(--text-muted);">尚無學生名單</td></tr>`;

  els.gradeStatCount.textContent = `${submittedGrades.length} / ${roster.length}`;
  if (submittedGrades.length > 0) {
    const avg = submittedGrades.reduce((a, b) => a + b, 0) / submittedGrades.length;
    const max = Math.max(...submittedGrades);
    const min = Math.min(...submittedGrades);
    const pass = submittedGrades.filter((s) => s >= 60).length;
    els.gradeStatAvg.textContent = avg.toFixed(1);
    els.gradeStatMinmax.textContent = `${max} / ${min}`;
    els.gradeStatPass.textContent = String(pass);
  } else {
    els.gradeStatAvg.textContent = "--";
    els.gradeStatMinmax.textContent = "--";
    els.gradeStatPass.textContent = "0";
  }

  els.gradesTableBody.querySelectorAll(".btn-open-grade-detail").forEach((btn) => {
    btn.addEventListener("click", () => openStudentDetailModal(btn.dataset.sid));
  });
}

function openStudentDetailModal(studentId) {
  state.activeDetailStudentId = studentId;
  const sub = state.submissions[studentId];
  const grade = state.grades[studentId];
  if (!sub) return;

  const assignedQuestions = getAssignedQuestionsForStudent(studentId);
  const assignedIds = assignedQuestions.length > 0 ? assignedQuestions.map((q) => q.id) : null;
  const answerKeyItems = state.answerKey?.items || {};

  // 若還沒產生 grade，先用前端即時算一份預覽（僅針對該生實際抽到的題目）
  const computed =
    grade ||
    (state.answerKey ? gradeFullSubmission(sub, state.answerKey, {}, assignedIds) : { breakdown: {}, totalScore: 0, totalMax: 0 });
  const manualOverrides = grade?.manualOverrides || {};

  els.detailModalTitle.textContent = `${studentId} ${sub.studentName || ""} — 作答明細與批改複核`;
  els.detailModalSubtitle.textContent = `目前總分：${computed.totalScore} / ${computed.totalMax} ｜ 狀態：${sub.status === "submitted" ? "已交卷" : "作答中"} ｜ 實考題數：${assignedQuestions.length} 題`;

  // 1. 離頁異常時間軸
  const blurEvents = Array.isArray(sub.blurEvents) ? sub.blurEvents : [];
  let blurSectionHtml = "";
  if (blurEvents.length > 0) {
    const listHtml = blurEvents
      .map((ev, i) =>
        ev.ongoing
          ? `<li>第 ${i + 1} 次：${formatDateTime(ev.at)}（<strong style="color:var(--danger);">目前仍在離開畫面中</strong>）</li>`
          : `<li>第 ${i + 1} 次：${formatDateTime(ev.at)}（離開約 <strong>${ev.seconds} 秒</strong>）</li>`
      )
      .join("");
    blurSectionHtml = `
      <div class="alert alert-danger">
        <strong>🚨 離頁異常紀錄（共 ${sub.blurCount || blurEvents.length} 次，累計 ${sub.blurTotalSeconds || 0} 秒）</strong>
        <ul style="margin:6px 0 0 18px; padding:0; font-size:0.86rem;">${listHtml}</ul>
      </div>
    `;
  } else {
    blurSectionHtml = `<div class="alert alert-success">✅ 無任何離開考試畫面之異常紀錄。</div>`;
  }

  // 2. 問答題關鍵字批改區（僅顯示該生抽到的問答題，放最上面方便老師複核）
  const detailSource = assignedQuestions.length > 0 ? assignedQuestions : state.questions;
  const essays = detailSource.filter((q) => q.type === "essay");
  const essayHtml = essays
    .map((q, idx) => {
      const b = computed.breakdown?.[q.id] || {};
      const manualVal =
        manualOverrides[q.id] !== undefined && manualOverrides[q.id] !== null ? manualOverrides[q.id] : "";
      const hitTags = (b.matchedKeywords || []).map((k) => `<span class="kw-tag kw-hit">✓ ${escapeHtml(k)}</span>`).join("");
      const missTags = (b.missedKeywords || []).map((k) => `<span class="kw-tag kw-miss">✗ ${escapeHtml(k)}</span>`).join("");

      return `
        <div class="q-editor-card">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:8px;">
            <strong>問答題 ${idx + 1}（滿分 ${q.points} 分）</strong>
            <span class="badge badge-info">系統關鍵字自動得分：${b.autoScore ?? 0} 分（命中 ${b.hitCount ?? 0}/${b.totalKeywords ?? 0}）</span>
          </div>
          <p style="margin:0 0 8px; font-weight:600;">${escapeHtml(q.stem)}</p>
          <div style="background:#f8fafc; border:1px solid var(--border); border-radius:8px; padding:10px; margin-bottom:10px; white-space:pre-wrap;">
            ${escapeHtml(sub.answers?.[q.id] || "（未作答）")}
          </div>
          <div style="margin-bottom:10px;">
            <small style="color:var(--text-muted); font-weight:600;">關鍵字比對結果：</small><br/>
            ${hitTags}${missTags || (!hitTags ? '<span style="color:var(--text-muted);">未設定關鍵字</span>' : "")}
          </div>
          <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
            <label class="form-label" style="margin:0;">老師手動複核分數（留空則採系統自動給分）：</label>
            <input class="input manual-score-input" type="number" step="0.5" min="0" max="${q.points}" style="width:110px; padding:6px 8px;" data-qid="${escapeHtml(q.id)}" value="${escapeHtml(manualVal)}" placeholder="${b.autoScore ?? 0}" />
          </div>
        </div>
      `;
    })
    .join("");

  // 3. 選擇題對錯簡表（僅顯示該生抽到的選擇題）
  const mcqs = detailSource.filter((q) => q.type === "mcq");
  const mcqRows = mcqs
    .map((q, idx) => {
      const b = computed.breakdown?.[q.id] || {};
      const chosen = sub.answers?.[q.id] || "未答";
      const correctAns = answerKeyItems[q.id]?.correctKey || q.correctKey || "--";
      const ok = b.isCorrect;
      return `
        <tr>
          <td>第 ${idx + 1} 題</td>
          <td style="max-width:340px;">${escapeHtml((q.stem || "").slice(0, 60))}${(q.stem || "").length > 60 ? "..." : ""}</td>
          <td>${escapeHtml(chosen)}</td>
          <td>${escapeHtml(correctAns)}</td>
          <td>${ok ? `<span class="badge badge-success">+${b.finalScore ?? q.points}</span>` : `<span class="badge badge-danger">0</span>`}</td>
        </tr>
      `;
    })
    .join("");

  els.detailModalBody.innerHTML = `
    ${blurSectionHtml}
    <h4 style="margin:14px 0 8px;">✍️ 問答題作答與關鍵字批改</h4>
    ${essayHtml || `<p class="card-subtitle">本考卷無問答題</p>`}
    <h4 style="margin:18px 0 8px;">☑️ 選擇題作答明細</h4>
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr><th>題號</th><th>題幹摘要</th><th>學生作答</th><th>正確答案</th><th>得分</th></tr>
        </thead>
        <tbody>${mcqRows}</tbody>
      </table>
    </div>
  `;

  els.modalStudentDetail.classList.remove("hidden");
}

els.btnSaveManualOverrides.addEventListener("click", async () => {
  const sid = state.activeDetailStudentId;
  if (!sid || !state.submissions[sid]) return;

  const overrides = {};
  els.detailModalBody.querySelectorAll(".manual-score-input").forEach((inp) => {
    const val = inp.value.trim();
    if (val !== "" && Number.isFinite(Number(val))) {
      overrides[inp.dataset.qid] = Number(val);
    }
  });

  try {
    await computeAndSaveGrade(sid, state.submissions[sid], overrides);
    els.modalStudentDetail.classList.add("hidden");
    showToast(`已儲存 ${sid} 的複核成績！`);
  } catch (err) {
    showToast(`儲存複核成績失敗：${err.message}`, "danger");
  }
});

els.btnCloseDetailModal.addEventListener("click", () => els.modalStudentDetail.classList.add("hidden"));
els.btnCloseDetailModal2.addEventListener("click", () => els.modalStudentDetail.classList.add("hidden"));

els.btnRegradeAll.addEventListener("click", async () => {
  if (!state.answerKey || Object.keys(state.answerKey.items || {}).length === 0) {
    alert("尚無標準答案資料，請先儲存題庫。");
    return;
  }
  let count = 0;
  for (const [sid, sub] of Object.entries(state.submissions)) {
    if (sub.status === "submitted") {
      const existingOverrides = state.grades[sid]?.manualOverrides || {};
      await computeAndSaveGrade(sid, sub, existingOverrides);
      count += 1;
    }
  }
  showToast(`🔄 已完成重新自動批改（共 ${count} 份已交卷考卷，並保留手動複核分數）。`);
});

els.btnExportExcel.addEventListener("click", () => {
  const roster = state.exam?.roster || [];
  if (roster.length === 0) {
    alert("尚無學生名單可匯出。");
    return;
  }

  const rows = roster.map((student) => {
    const sub = state.submissions[student.id];
    const grade = state.grades[student.id];
    return {
      學號: student.id,
      姓名: student.name,
      交卷狀態: sub?.status === "submitted" ? "已交卷" : sub ? "作答中/未交" : "未到考",
      選擇題得分: grade ? grade.mcqScore : "",
      選擇題答對題數: grade ? `${grade.mcqCorrectCount}/${grade.mcqTotalCount}` : "",
      問答題得分: grade ? grade.essayScore : "",
      總分: grade ? grade.totalScore : "",
      離頁異常次數: sub ? Number(sub.blurCount || 0) : 0,
      離頁累計秒數: sub ? Number(sub.blurTotalSeconds || 0) : 0,
      交卷時間: sub?.submittedAt ? formatDateTime(sub.submittedAt) : ""
    };
  });

  const fileName = `${(state.exam?.title || "期末考成績單").replace(/[\\/:*?"<>|]/g, "_")}_${new Date().toISOString().slice(0, 10)}`;

  if (window.XLSX) {
    const wb = window.XLSX.utils.book_new();
    const ws = window.XLSX.utils.json_to_sheet(rows);
    window.XLSX.utils.book_append_sheet(wb, ws, "成績總表");
    window.XLSX.writeFile(wb, `${fileName}.xlsx`);
    showToast("📥 已匯出 Excel 成績單！");
  } else {
    // 備用 CSV 匯出（含 UTF-8 BOM 確保 Excel 開啟不亂碼）
    const headers = Object.keys(rows[0]);
    const csvLines = [
      headers.join(","),
      ...rows.map((r) => headers.map((h) => `"${String(r[h] ?? "").replace(/"/g, '""')}"`).join(","))
    ];
    const blob = new Blob(["\uFEFF" + csvLines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${fileName}.csv`;
    a.click();
    showToast("📥 已匯出 CSV 成績單！");
  }
});

// =========================================================
// 登入與啟動
// =========================================================
els.btnGoogleLogin.addEventListener("click", async () => {
  els.loginError.classList.add("hidden");
  try {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    await signInWithPopup(state.auth, provider);
  } catch (err) {
    els.loginError.textContent = `登入失敗：${err.message}`;
    els.loginError.classList.remove("hidden");
  }
});

els.btnLogout.addEventListener("click", async () => {
  stopRealtimeListeners();
  await signOut(state.auth);
});

function bootstrap() {
  if (!isFirebaseConfigured()) {
    showView("setupError");
    return;
  }

  const { auth, db } = getFirebaseServices();
  state.auth = auth;
  state.db = db;

  initQrCodeUI();
  initAiImporterUI();
  initRosterUI();

  onAuthStateChanged(auth, async (user) => {
    if (!user || user.isAnonymous) {
      stopRealtimeListeners();
      state.user = null;
      els.adminUserLabel.textContent = "請先登入老師帳號";
      els.btnLogout.classList.add("hidden");
      els.adminTimerPill.classList.add("hidden");
      showView("login");
      return;
    }

    if (!isAllowedTeacherEmail(user.email)) {
      await signOut(auth);
      els.loginError.innerHTML =
        `帳號 <strong>${escapeHtml(user.email)}</strong> 不在授權老師清單內。<br/>` +
        `請確認您登入的是正確的老師 Google 帳號，或至 <code>js/firebase-config.js</code> 與 <code>firestore.rules</code> 新增此信箱。`;
      els.loginError.classList.remove("hidden");
      showView("login");
      return;
    }

    state.user = user;
    els.adminUserLabel.textContent = `老師：${user.displayName || user.email}`;
    els.btnLogout.classList.remove("hidden");
    showView("dashboard");
    startRealtimeListeners();
  });
}

bootstrap();
