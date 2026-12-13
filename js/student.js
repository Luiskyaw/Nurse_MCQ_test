/**
 * 考生端主程式
 * - 匿名登入並綁定單一學號裝置（防冒名與雙開）
 * - 即時監聽老師控制台「開始考試 / 延長時間 / 結束考試」
 * - 切窗 / 切分頁防作弊偵測（跳警告並即時回報後台記錄次數與秒數）
 * - 交卷後顯示結束畫面，不回傳也不顯示分數
 */
import {
  COLLECTIONS,
  getFirebaseServices,
  isFirebaseConfigured,
  signInAnonymously,
  onAuthStateChanged,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  onSnapshot,
  serverTimestamp
} from "./firebase-client.js";
import { selectQuestionsForStudent } from "./scoring.js";

const STORAGE_KEY_STUDENT_ID = "nurse_exam_student_id";
const STORAGE_KEY_ANSWERS_PREFIX = "nurse_exam_answers_";

// DOM 元素參考
const views = {
  setupError: document.getElementById("view-setup-error"),
  loading: document.getElementById("view-loading"),
  notOpen: document.getElementById("view-not-open"),
  checkin: document.getElementById("view-checkin"),
  waiting: document.getElementById("view-waiting"),
  exam: document.getElementById("view-exam"),
  finished: document.getElementById("view-finished")
};

const els = {
  topbarTitle: document.getElementById("topbar-title"),
  topbarStudentInfo: document.getElementById("topbar-student-info"),
  timerContainer: document.getElementById("timer-container"),
  timerPill: document.getElementById("timer-pill"),
  timerDisplay: document.getElementById("timer-display"),
  inlineTimerPill: document.getElementById("inline-timer-pill"),
  inlineTimerDisplay: document.getElementById("inline-timer-display"),
  submitError: document.getElementById("submit-error"),
  loadingStatus: document.getElementById("loading-status"),
  notOpenTitle: document.getElementById("not-open-title"),
  notOpenDesc: document.getElementById("not-open-desc"),
  checkinExamTitle: document.getElementById("checkin-exam-title"),
  checkinDurationBadge: document.getElementById("checkin-duration-badge"),
  checkinError: document.getElementById("checkin-error"),
  checkinForm: document.getElementById("checkin-form"),
  studentSelect: document.getElementById("student-select"),
  btnCheckin: document.getElementById("btn-checkin"),
  waitingStudentLabel: document.getElementById("waiting-student-label"),
  waitingExamMeta: document.getElementById("waiting-exam-meta"),
  examBlurBanner: document.getElementById("exam-blur-banner"),
  bannerBlurCount: document.getElementById("banner-blur-count"),
  bannerBlurSecs: document.getElementById("banner-blur-secs"),
  progressText: document.getElementById("progress-text"),
  autosaveStatus: document.getElementById("autosave-status"),
  questionNav: document.getElementById("question-nav"),
  questionsContainer: document.getElementById("questions-container"),
  singleNavControls: document.getElementById("single-nav-controls"),
  btnPrevQ: document.getElementById("btn-prev-q"),
  btnNextQ: document.getElementById("btn-next-q"),
  btnSubmitExam: document.getElementById("btn-submit-exam"),
  finishedStudentLabel: document.getElementById("finished-student-label"),
  finishedTimeLabel: document.getElementById("finished-time-label"),
  modalBlurWarning: document.getElementById("modal-blur-warning"),
  blurWarningMessage: document.getElementById("blur-warning-message"),
  btnCloseBlurModal: document.getElementById("btn-close-blur-modal"),
  modalSubmitConfirm: document.getElementById("modal-submit-confirm"),
  submitConfirmMessage: document.getElementById("submit-confirm-message"),
  btnCancelSubmit: document.getElementById("btn-cancel-submit"),
  btnConfirmSubmit: document.getElementById("btn-confirm-submit")
};

// 應用程式狀態
const state = {
  db: null,
  auth: null,
  uid: null,
  exam: null,
  studentId: null,
  studentName: null,
  submission: null,
  questions: [], // 經 seededShuffle 後的顯示順序題目
  answers: {},
  currentQuestionIndex: 0,
  paperLoaded: false,
  isLoadingPaper: false,
  isSubmitting: false,
  timerInterval: null,
  saveTimeout: null,
  antiCheatAttached: false,
  awayStartedAt: null,
  leaveDebounceTimer: null,
  hasLoggedCurrentLeave: false,
  clockOffsetMs: 0,
  clockCalibrated: false,
  blurCount: 0,
  blurTotalSeconds: 0,
  blurEvents: [],
  subUnsubscribe: null
};

function showView(key) {
  Object.entries(views).forEach(([k, el]) => {
    if (el) el.classList.toggle("hidden", k !== key);
  });
  const isExamActive = key === "exam";
  els.timerContainer.classList.toggle("hidden", !isExamActive);
  document.body.classList.toggle("exam-protected", isExamActive);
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
  if (!ts) return new Date().toLocaleString("zh-TW");
  const d = typeof ts.toDate === "function" ? ts.toDate() : new Date(ts);
  return d.toLocaleString("zh-TW", { hour12: false });
}

function showCheckinError(msg) {
  els.checkinError.textContent = msg;
  els.checkinError.classList.remove("hidden");
}

function hideCheckinError() {
  els.checkinError.classList.add("hidden");
}

// =========================================================
// 防作弊偵測（切窗 / 切分頁 / 禁用複製右鍵）
// =========================================================
function attachAntiCheatListeners() {
  if (state.antiCheatAttached) return;
  state.antiCheatAttached = true;

  // 禁止右鍵與複製
  document.addEventListener("contextmenu", (e) => {
    if (isActivelyTakingExam()) e.preventDefault();
  });

  document.addEventListener("copy", (e) => {
    if (isActivelyTakingExam()) e.preventDefault();
  });

  document.addEventListener("cut", (e) => {
    if (isActivelyTakingExam()) e.preventDefault();
  });

  document.addEventListener("keydown", (e) => {
    if (!isActivelyTakingExam()) return;
    const key = e.key.toLowerCase();
    const isInputTarget = e.target && (e.target.tagName === "TEXTAREA" || e.target.tagName === "INPUT");
    if (e.key === "F12") {
      e.preventDefault();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && ["u", "s", "p"].includes(key)) {
      e.preventDefault();
      return;
    }
    if (!isInputTarget && (e.ctrlKey || e.metaKey) && ["c", "a", "x"].includes(key)) {
      e.preventDefault();
    }
  });

  // 監聽頁面隱藏與視窗失焦（離開當下立即上報後台，回來時補記秒數）
  const commitLeaveToCloud = async () => {
    if (!isActivelyTakingExam() || state.hasLoggedCurrentLeave) return;
    state.hasLoggedCurrentLeave = true;
    state.blurCount = Math.trunc(state.blurCount) + 1;
    const eventEntry = {
      at: new Date().toISOString(),
      seconds: 0,
      ongoing: true
    };
    state.blurEvents = [...state.blurEvents, eventEntry].slice(-50);
    updateBlurBannerUI();

    if (state.studentId && state.db) {
      try {
        const subRef = doc(state.db, COLLECTIONS.SUBMISSIONS, state.studentId);
        await updateDoc(subRef, {
          blurCount: Math.trunc(state.blurCount),
          blurTotalSeconds: Math.trunc(state.blurTotalSeconds),
          blurEvents: state.blurEvents,
          lastBlurAt: serverTimestamp()
        });
      } catch (err) {
        console.warn("無法即時寫入離頁事件：", err);
      }
    }
  };

  const handleLeave = (immediate = false) => {
    if (!isActivelyTakingExam()) return;
    if (state.awayStartedAt === null) {
      state.awayStartedAt = Date.now();
    }
    if (state.hasLoggedCurrentLeave) return;

    if (immediate) {
      if (state.leaveDebounceTimer) {
        clearTimeout(state.leaveDebounceTimer);
        state.leaveDebounceTimer = null;
      }
      commitLeaveToCloud();
    } else if (!state.leaveDebounceTimer) {
      // 350ms 防抖：過濾手機鍵盤切換或極短焦點閃爍，真正切出畫面立即通報
      state.leaveDebounceTimer = setTimeout(() => {
        state.leaveDebounceTimer = null;
        if (state.awayStartedAt !== null && isActivelyTakingExam()) {
          commitLeaveToCloud();
        }
      }, 350);
    }
  };

  const handleReturn = () => {
    if (state.leaveDebounceTimer) {
      clearTimeout(state.leaveDebounceTimer);
      state.leaveDebounceTimer = null;
    }
    if (!isActivelyTakingExam()) {
      state.awayStartedAt = null;
      state.hasLoggedCurrentLeave = false;
      return;
    }
    if (state.awayStartedAt === null) return;

    const elapsedMs = Date.now() - state.awayStartedAt;
    const alreadyLogged = state.hasLoggedCurrentLeave;
    state.awayStartedAt = null;
    state.hasLoggedCurrentLeave = false;

    // 未達防抖門檻且尚未記錄，視為誤觸焦點閃爍
    if (!alreadyLogged && elapsedMs < 500) return;

    const seconds = Math.trunc(Math.max(1, Math.round(elapsedMs / 1000)));
    finalizeBlurReturn(seconds, alreadyLogged);
  };

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      handleLeave(true);
    } else {
      updateCountdownNow();
      handleReturn();
    }
  });

  window.addEventListener("pagehide", () => {
    handleLeave(true);
  });

  window.addEventListener("blur", () => {
    handleLeave(false);
  });

  window.addEventListener("focus", () => {
    updateCountdownNow();
    handleReturn();
  });
}

function isActivelyTakingExam() {
  return (
    state.exam?.status === "active" &&
    state.submission &&
    state.submission.status !== "submitted" &&
    !state.isSubmitting &&
    !views.exam.classList.contains("hidden")
  );
}

async function finalizeBlurReturn(seconds, alreadyCounted) {
  if (!alreadyCounted) {
    state.blurCount = Math.trunc(state.blurCount) + 1;
    state.blurEvents = [
      ...state.blurEvents,
      { at: new Date().toISOString(), seconds, ongoing: false }
    ].slice(-50);
  } else if (state.blurEvents.length > 0) {
    const updated = [...state.blurEvents];
    const lastIdx = updated.length - 1;
    updated[lastIdx] = {
      ...updated[lastIdx],
      seconds,
      ongoing: false
    };
    state.blurEvents = updated;
  }

  state.blurTotalSeconds = Math.trunc(state.blurTotalSeconds) + Math.trunc(seconds);
  updateBlurBannerUI();

  els.blurWarningMessage.innerHTML =
    `本次離開畫面約 <strong>${seconds} 秒</strong>，` +
    `已累計離開 <strong>${state.blurCount} 次</strong>（共 ${state.blurTotalSeconds} 秒）。<br/><br/>` +
    `紀錄已即時同步通報監考老師控制台，請留在考試頁面專心作答。`;
  els.modalBlurWarning.classList.remove("hidden");

  if (state.studentId && state.db) {
    try {
      const subRef = doc(state.db, COLLECTIONS.SUBMISSIONS, state.studentId);
      await updateDoc(subRef, {
        blurCount: Math.trunc(state.blurCount),
        blurTotalSeconds: Math.trunc(state.blurTotalSeconds),
        blurEvents: state.blurEvents,
        lastBlurAt: serverTimestamp()
      });
    } catch (err) {
      console.warn("無法更新離頁秒數紀錄：", err);
    }
  }
}

function updateBlurBannerUI() {
  if (state.blurCount > 0) {
    els.bannerBlurCount.textContent = String(state.blurCount);
    els.bannerBlurSecs.textContent = String(state.blurTotalSeconds);
    els.examBlurBanner.classList.remove("hidden");
  } else {
    els.examBlurBanner.classList.add("hidden");
  }
}

// =========================================================
// 倒數計時器（雙位置同步顯示＋防裝置時差＋備援計算）
// =========================================================
function getExamEndTimeMs() {
  const exam = state.exam;
  if (!exam) return null;
  if (exam.endsAt) {
    return typeof exam.endsAt.toMillis === "function" ? exam.endsAt.toMillis() : Number(exam.endsAt);
  }
  // 備援：若 endsAt 尚未同步，依 startedAt + durationMinutes 推算
  const startRef = exam.startedAt || exam.updatedAt;
  if (startRef) {
    const startMs = typeof startRef.toMillis === "function" ? startRef.toMillis() : Number(startRef);
    const durMin = Number(exam.durationMinutes || 50);
    return startMs + durMin * 60 * 1000;
  }
  return null;
}

function updateTimerDisplays(text, isUrgent) {
  els.timerDisplay.textContent = text;
  els.timerPill.classList.toggle("timer-urgent", isUrgent);
  if (els.inlineTimerDisplay) els.inlineTimerDisplay.textContent = text;
  if (els.inlineTimerPill) els.inlineTimerPill.classList.toggle("timer-urgent", isUrgent);
}

function updateCountdownNow() {
  if (!isActivelyTakingExam()) return;
  const endsAtMs = getExamEndTimeMs();
  if (!endsAtMs || !Number.isFinite(endsAtMs)) {
    updateTimerDisplays("計時同步中", false);
    return;
  }

  const estimatedServerNow = Date.now() + state.clockOffsetMs;
  const remainingMs = endsAtMs - estimatedServerNow;

  if (remainingMs <= 0) {
    updateTimerDisplays("00:00", true);
    stopCountdownTimer();
    submitExam(true, "考試時間已到，系統自動為您交卷。");
    return;
  }

  const totalSec = Math.ceil(remainingMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const formatted = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  updateTimerDisplays(formatted, totalSec <= 300);
}

function startCountdownTimer() {
  updateCountdownNow();
  if (!state.timerInterval) {
    state.timerInterval = window.setInterval(updateCountdownNow, 1000);
  }
}

/**
 * 僅在「剛剛完成一筆 fresh serverTimestamp() 寫入」時校正本機與伺服器時差，
 * 絕對不用歷史時間戳計算（避免離開畫面或久未存檔時把倒數重設回起點）
 */
async function calibrateClockFromFreshWrite(subRef, fieldName, writeStartMs, writeEndMs) {
  if (state.clockCalibrated) return;
  const rttMs = writeEndMs - writeStartMs;
  if (rttMs < 0 || rttMs > 5000) return;
  try {
    const snap = await getDoc(subRef);
    const ts = snap.exists() ? snap.data()?.[fieldName] : null;
    if (ts && typeof ts.toMillis === "function") {
      const localMidMs = Math.round((writeStartMs + writeEndMs) / 2);
      const offset = ts.toMillis() - localMidMs;
      // 一般手機/電腦都有 NTP 同步；僅在確實存在 >3 秒時差時套用校正
      state.clockOffsetMs = Math.abs(offset) > 3000 && Math.abs(offset) < 86400000 ? offset : 0;
      state.clockCalibrated = true;
      updateCountdownNow();
    }
  } catch {
    // 忽略校正讀取錯誤，保留預設本機時間
  }
}

function stopCountdownTimer() {
  if (state.timerInterval) {
    clearInterval(state.timerInterval);
    state.timerInterval = null;
  }
}

// =========================================================
// 載入考卷與渲染題目
// =========================================================
async function loadExamPaperAndStart() {
  if (state.paperLoaded && state.questions.length > 0) {
    if (views.exam.classList.contains("hidden")) {
      showView("exam");
    }
    startCountdownTimer();
    return;
  }
  if (state.isLoadingPaper) return;
  state.isLoadingPaper = true;

  try {
    const paperSnap = await getDoc(doc(state.db, ...COLLECTIONS.PUBLIC_PAPER_DOC));
    if (!paperSnap.exists()) {
      els.loadingStatus.textContent = "尚無考卷資料，請通知老師檢查考題設定。";
      showView("loading");
      return;
    }

    const rawQuestions = Array.isArray(paperSnap.data().questions) ? paperSnap.data().questions : [];
    const seedKey = String(state.exam?.startedAt?.seconds || "1");
    state.questions = selectQuestionsForStudent(rawQuestions, state.studentId, seedKey, {
      mcqDrawCount: state.exam?.mcqCount,
      essayDrawCount: state.exam?.essayCount,
      shuffleQuestions: state.exam?.shuffleQuestions !== false,
      shuffleOptions: state.exam?.shuffleOptions !== false
    });

    // 恢復 localStorage 備份答案（以最新為主）
    try {
      const localRaw = localStorage.getItem(STORAGE_KEY_ANSWERS_PREFIX + state.studentId);
      if (localRaw) {
        const localAnswers = JSON.parse(localRaw);
        state.answers = { ...localAnswers, ...(state.submission?.answers || {}) };
      } else {
        state.answers = { ...(state.submission?.answers || {}) };
      }
    } catch {
      state.answers = { ...(state.submission?.answers || {}) };
    }

    // 若學生原本在 waiting 狀態，標記為 in_progress
    if (state.submission?.status === "waiting") {
      try {
        await updateDoc(doc(state.db, COLLECTIONS.SUBMISSIONS, state.studentId), {
          status: "in_progress",
          startedExamAt: serverTimestamp()
        });
      } catch (e) {
        console.warn("更新作答狀態失敗：", e);
      }
    }

    state.paperLoaded = true;
    state.isLoadingPaper = false;
    state.isSubmitting = false;
    els.btnSubmitExam.disabled = false;
    els.btnSubmitExam.textContent = "確認交卷";
    els.btnConfirmSubmit.disabled = false;
    els.btnConfirmSubmit.textContent = "確定交卷";
    hideSubmitError();
    renderExamUI();
    updateBlurBannerUI();
    attachAntiCheatListeners();
    showView("exam");
    startCountdownTimer();
  } catch (err) {
    state.isLoadingPaper = false;
    console.error("讀取考卷失敗：", err);
    els.loadingStatus.textContent = `載入考卷失敗：${err.message}`;
    showView("loading");
  }
}

function renderExamUI() {
  renderQuestionNav();
  renderQuestions();
  updateProgressText();
}

function renderQuestionNav() {
  const singleMode = Boolean(state.exam?.singleQuestionMode);
  els.questionNav.innerHTML = state.questions
    .map((q, idx) => {
      const val = state.answers[q.id];
      const answered = typeof val === "string" && val.trim().length > 0;
      const isCurrent = singleMode && idx === state.currentQuestionIndex;
      return `<button type="button" class="q-nav-btn ${answered ? "answered" : ""} ${isCurrent ? "current" : ""}" data-idx="${idx}" title="第 ${q.displayNumber} 題">${q.displayNumber}</button>`;
    })
    .join("");

  els.questionNav.querySelectorAll(".q-nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.idx);
      if (state.exam?.singleQuestionMode) {
        state.currentQuestionIndex = idx;
        renderExamUI();
        window.scrollTo({ top: 0, behavior: "smooth" });
      } else {
        const target = document.getElementById(`q-card-${idx}`);
        if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
  });
}

function renderQuestions() {
  const singleMode = Boolean(state.exam?.singleQuestionMode);
  els.singleNavControls.classList.toggle("hidden", !singleMode);

  const listToRender = singleMode
    ? [{ q: state.questions[state.currentQuestionIndex], idx: state.currentQuestionIndex }]
    : state.questions.map((q, idx) => ({ q, idx }));

  const html = listToRender
    .filter((item) => Boolean(item.q))
    .map(({ q, idx }) => {
      const savedVal = state.answers[q.id] || "";
      const typeLabel = q.type === "mcq" ? "選擇題" : "問答題";
      const badgeClass = q.type === "mcq" ? "badge-info" : "badge-warning";

      let bodyHtml = "";
      if (q.type === "mcq") {
        const letters = ["A", "B", "C", "D", "E", "F"];
        bodyHtml = `<div class="option-list">
          ${q.displayOptions
            .map((opt, optIdx) => {
              const displayLetter = letters[optIdx] || opt.key;
              const isSelected = savedVal === opt.key;
              return `
                <label class="option-item ${isSelected ? "selected" : ""}">
                  <input type="radio" name="q_${escapeHtml(q.id)}" value="${escapeHtml(opt.key)}" ${isSelected ? "checked" : ""} data-qid="${escapeHtml(q.id)}" />
                  <span class="option-key">(${displayLetter})</span>
                  <span>${escapeHtml(opt.text)}</span>
                </label>
              `;
            })
            .join("")}
        </div>`;
      } else {
        bodyHtml = `
          <div class="form-group" style="margin-bottom:0;">
            <textarea
              class="textarea essay-input"
              rows="5"
              placeholder="請在此輸入您的回答重點..."
              data-qid="${escapeHtml(q.id)}"
            >${escapeHtml(savedVal)}</textarea>
          </div>
        `;
      }

      return `
        <article class="question-card" id="q-card-${idx}">
          <div class="question-meta">
            <span class="question-num">第 ${q.displayNumber} 題</span>
            <div>
              <span class="badge ${badgeClass}">${typeLabel}</span>
              <span class="badge badge-neutral">${q.points} 分</span>
            </div>
          </div>
          <p class="question-stem">${escapeHtml(q.stem)}</p>
          ${bodyHtml}
        </article>
      `;
    })
    .join("");

  els.questionsContainer.innerHTML = html;

  // 綁定選擇題變更事件
  els.questionsContainer.querySelectorAll('input[type="radio"]').forEach((radio) => {
    radio.addEventListener("change", (e) => {
      const qid = e.target.dataset.qid;
      state.answers[qid] = e.target.value;
      // 更新選中樣式
      const parentList = e.target.closest(".option-list");
      parentList.querySelectorAll(".option-item").forEach((lbl) => lbl.classList.remove("selected"));
      e.target.closest(".option-item").classList.add("selected");
      scheduleAutoSave();
    });
  });

  // 綁定問答題輸入事件
  els.questionsContainer.querySelectorAll(".essay-input").forEach((ta) => {
    ta.addEventListener("input", (e) => {
      const qid = e.target.dataset.qid;
      state.answers[qid] = e.target.value;
      scheduleAutoSave();
    });
  });

  if (singleMode) {
    els.btnPrevQ.disabled = state.currentQuestionIndex <= 0;
    els.btnNextQ.disabled = state.currentQuestionIndex >= state.questions.length - 1;
  }
}

function updateProgressText() {
  const total = state.questions.length;
  const answered = state.questions.filter((q) => {
    const val = state.answers[q.id];
    return typeof val === "string" && val.trim().length > 0;
  }).length;
  els.progressText.textContent = `${answered} / ${total} 題已填答`;
}

function scheduleAutoSave() {
  renderQuestionNav();
  updateProgressText();

  // 立即備份至本機
  if (state.studentId) {
    try {
      localStorage.setItem(STORAGE_KEY_ANSWERS_PREFIX + state.studentId, JSON.stringify(state.answers));
    } catch {
      // 忽略私密瀏覽限制
    }
  }

  els.autosaveStatus.textContent = "儲存中...";
  els.autosaveStatus.className = "badge badge-warning";

  if (state.saveTimeout) clearTimeout(state.saveTimeout);
  state.saveTimeout = setTimeout(flushSaveToFirestore, 400);
}

async function flushSaveToFirestore() {
  if (!state.studentId || !state.db || state.isSubmitting || state.submission?.status === "submitted") {
    return;
  }
  try {
    const subRef = doc(state.db, COLLECTIONS.SUBMISSIONS, state.studentId);
    const writeStartMs = Date.now();
    await updateDoc(subRef, {
      answers: state.answers,
      status: "in_progress",
      lastSavedAt: serverTimestamp()
    });
    const writeEndMs = Date.now();
    if (!state.clockCalibrated) {
      calibrateClockFromFreshWrite(subRef, "lastSavedAt", writeStartMs, writeEndMs);
    }
    els.autosaveStatus.textContent = `已自動暫存 (${new Date().toLocaleTimeString("zh-TW", { hour12: false })})`;
    els.autosaveStatus.className = "badge badge-success";
  } catch (err) {
    console.warn("自動暫存失敗：", err);
    els.autosaveStatus.textContent = "暫存重試中（已本機備份）";
    els.autosaveStatus.className = "badge badge-danger";
  }
}

// =========================================================
// 交卷流程（絕不顯示分數）
// =========================================================
function showSubmitError(msg) {
  if (els.submitError) {
    els.submitError.textContent = msg;
    els.submitError.classList.remove("hidden");
    els.submitError.scrollIntoView({ behavior: "smooth", block: "center" });
  }
}

function hideSubmitError() {
  if (els.submitError) {
    els.submitError.classList.add("hidden");
  }
}

async function submitExam(isAuto = false, autoReason = "") {
  if (state.isSubmitting || state.submission?.status === "submitted") return;
  state.isSubmitting = true;
  hideSubmitError();
  if (state.saveTimeout) clearTimeout(state.saveTimeout);
  if (state.leaveDebounceTimer) clearTimeout(state.leaveDebounceTimer);
  stopCountdownTimer();

  els.btnSubmitExam.disabled = true;
  els.btnSubmitExam.textContent = "⏳ 正在送出考卷中...";
  els.btnConfirmSubmit.disabled = true;
  els.btnConfirmSubmit.textContent = "送出中...";
  els.modalSubmitConfirm.classList.add("hidden");
  els.modalBlurWarning.classList.add("hidden");

  // 關閉未結案的 ongoing 離頁狀態
  const cleanBlurEvents = state.blurEvents.map((ev) => ({
    at: String(ev.at || new Date().toISOString()),
    seconds: Math.trunc(Number(ev.seconds || 0)),
    ongoing: false
  }));

  const payload = {
    answers: state.answers || {},
    status: "submitted",
    submittedAt: serverTimestamp(),
    autoSubmitted: Boolean(isAuto),
    autoSubmitReason: String(autoReason || "").slice(0, 200),
    blurCount: Math.trunc(Number(state.blurCount || 0)),
    blurTotalSeconds: Math.trunc(Number(state.blurTotalSeconds || 0)),
    blurEvents: cleanBlurEvents.slice(-50)
  };

  try {
    const subRef = doc(state.db, COLLECTIONS.SUBMISSIONS, state.studentId);
    try {
      await updateDoc(subRef, payload);
    } catch (firstErr) {
      // 若遇到暫時性網路抖動，自動重試一次
      console.warn("第一次交卷失敗，重試中：", firstErr);
      await new Promise((r) => setTimeout(r, 800));
      await updateDoc(subRef, payload);
    }

    state.submission = {
      ...(state.submission || {}),
      status: "submitted",
      submittedAt: new Date()
    };

    try {
      localStorage.removeItem(STORAGE_KEY_ANSWERS_PREFIX + state.studentId);
    } catch {
      // ignore
    }

    showFinishedView();
  } catch (err) {
    console.error("交卷失敗：", err);
    state.isSubmitting = false;
    els.btnSubmitExam.disabled = false;
    els.btnSubmitExam.textContent = "確認交卷";
    els.btnConfirmSubmit.disabled = false;
    els.btnConfirmSubmit.textContent = "確定交卷";
    startCountdownTimer();
    showSubmitError(`交卷失敗（${err.code || err.message}），請確認網路連線後再點一次「確認交卷」，或舉手通知監考老師。`);
  }
}

function showFinishedView() {
  stopCountdownTimer();
  els.finishedStudentLabel.textContent = `${state.studentId} ${state.studentName}`;
  els.finishedTimeLabel.textContent = `交卷時間：${formatDateTime(state.submission?.submittedAt)}`;
  showView("finished");
}

// =========================================================
// 考生報到與恢復作答狀態
// =========================================================
function populateRosterDropdown(roster = []) {
  const prevValue = els.studentSelect.value;
  els.studentSelect.innerHTML =
    '<option value="">-- 請點此選擇您的學號與姓名 --</option>' +
    roster
      .map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.id)} - ${escapeHtml(s.name)}</option>`)
      .join("");
  if (prevValue) els.studentSelect.value = prevValue;
}

function resetLocalStudentSession() {
  stopCountdownTimer();
  if (state.saveTimeout) clearTimeout(state.saveTimeout);
  if (state.leaveDebounceTimer) clearTimeout(state.leaveDebounceTimer);
  state.submission = null;
  state.studentId = null;
  state.studentName = null;
  state.paperLoaded = false;
  state.isLoadingPaper = false;
  state.isSubmitting = false;
  state.answers = {};
  state.blurCount = 0;
  state.blurTotalSeconds = 0;
  state.blurEvents = [];
  state.awayStartedAt = null;
  state.hasLoggedCurrentLeave = false;
  els.btnSubmitExam.disabled = false;
  els.btnSubmitExam.textContent = "確認交卷";
  els.btnConfirmSubmit.disabled = false;
  els.btnConfirmSubmit.textContent = "確定交卷";
  els.modalSubmitConfirm.classList.add("hidden");
  els.modalBlurWarning.classList.add("hidden");
  hideSubmitError();
  localStorage.removeItem(STORAGE_KEY_STUDENT_ID);
}

function subscribeOwnSubmission(studentId) {
  if (state.subUnsubscribe) state.subUnsubscribe();
  const subRef = doc(state.db, COLLECTIONS.SUBMISSIONS, studentId);
  state.subUnsubscribe = onSnapshot(
    subRef,
    (snap) => {
      if (!snap.exists()) {
        // 老師若重設了該生紀錄，完整清空本機狀態並回到報到頁
        resetLocalStudentSession();
        evaluateCurrentScreen();
        return;
      }

      const data = snap.data();
      state.submission = data;
      state.studentId = data.studentId;
      state.studentName = data.studentName;

      if (Number(data.blurCount || 0) > state.blurCount) {
        state.blurCount = Math.trunc(Number(data.blurCount || 0));
      }
      if (Number(data.blurTotalSeconds || 0) > state.blurTotalSeconds) {
        state.blurTotalSeconds = Math.trunc(Number(data.blurTotalSeconds || 0));
      }
      if (
        Array.isArray(data.blurEvents) &&
        (data.blurEvents.length > state.blurEvents.length ||
          (data.blurEvents.length === state.blurEvents.length && Number(data.blurTotalSeconds || 0) >= state.blurTotalSeconds))
      ) {
        state.blurEvents = data.blurEvents;
      }

      els.topbarStudentInfo.textContent = `${state.studentId} ${state.studentName}`;
      evaluateCurrentScreen();
    },
    (err) => {
      console.warn("無法監聽個人作答狀態：", err);
      if (err?.code === "permission-denied" && state.submission) {
        // 若老師在後台解除此裝置鎖定或清空考場，原裝置自動退回報到頁
        resetLocalStudentSession();
        evaluateCurrentScreen();
      }
    }
  );
}

async function tryResumePreviousSession() {
  const savedId = localStorage.getItem(STORAGE_KEY_STUDENT_ID);
  if (!savedId) return false;

  try {
    const snap = await getDoc(doc(state.db, COLLECTIONS.SUBMISSIONS, savedId));
    if (snap.exists() && snap.data().ownerUid === state.uid) {
      state.submission = snap.data();
      state.studentId = snap.data().studentId;
      state.studentName = snap.data().studentName;
      state.blurCount = Number(snap.data().blurCount || 0);
      state.blurTotalSeconds = Number(snap.data().blurTotalSeconds || 0);
      state.blurEvents = Array.isArray(snap.data().blurEvents) ? snap.data().blurEvents : [];
      els.topbarStudentInfo.textContent = `${state.studentId} ${state.studentName}`;
      subscribeOwnSubmission(savedId);
      return true;
    }
  } catch {
    // 權限拒絕表示此學號被重設或屬於他人，清除本機紀錄
    localStorage.removeItem(STORAGE_KEY_STUDENT_ID);
  }
  return false;
}

function evaluateCurrentScreen() {
  const exam = state.exam;
  if (!exam) {
    els.notOpenTitle.textContent = "考場尚未建立";
    els.notOpenDesc.textContent = "老師尚未發布考卷，請稍候。";
    showView("notOpen");
    return;
  }

  els.topbarTitle.textContent = exam.title || "二技在職護理師線上期末考試";
  els.checkinExamTitle.textContent = exam.title || "線上期末考試";
  els.checkinDurationBadge.textContent = `限時 ${exam.durationMinutes || 50} 分鐘`;
  populateRosterDropdown(exam.roster || []);

  // 已交卷 -> 永遠顯示結束畫面
  if (state.submission?.status === "submitted") {
    showFinishedView();
    return;
  }

  // 老師按了「結束考試」
  if (exam.status === "ended") {
    if (state.submission && !state.isSubmitting) {
      submitExam(true, "老師已結束考試，系統自動交卷。");
      return;
    }
    els.notOpenTitle.textContent = "本場考試已結束";
    els.notOpenDesc.textContent = "考試時間已截止，無法再進入作答。";
    showView("notOpen");
    return;
  }

  // 尚未開放報到
  if (exam.status === "draft") {
    els.notOpenTitle.textContent = "考試尚未開放報到";
    els.notOpenDesc.textContent = "老師正在設定考卷中，開放報到後本畫面將自動更新。";
    showView("notOpen");
    return;
  }

  // 尚未報到 -> 顯示選學號姓名頁
  if (!state.submission) {
    showView("checkin");
    return;
  }

  // 已報到但老師尚未按「開始考試」 -> 等待室
  if (exam.status === "waiting") {
    els.waitingStudentLabel.textContent = `${state.studentId} ${state.studentName}`;
    els.waitingExamMeta.textContent = `本場考試共 ${exam.questionCount || 0} 題，限時 ${exam.durationMinutes || 50} 分鐘`;
    showView("waiting");
    return;
  }

  // 已報到且老師已按「開始考試」 -> 進入作答！
  if (exam.status === "active") {
    loadExamPaperAndStart();
  }
}

// =========================================================
// 事件綁定與啟動
// =========================================================
els.checkinForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  hideCheckinError();
  const chosenId = els.studentSelect.value;
  if (!chosenId) {
    showCheckinError("請先選擇您的學號與姓名。");
    return;
  }

  const roster = state.exam?.roster || [];
  const matched = roster.find((s) => s.id === chosenId);
  if (!matched) {
    showCheckinError("找不到該學號資料，請重新整理頁面。");
    return;
  }

  els.btnCheckin.disabled = true;
  els.btnCheckin.textContent = "正在報到中...";

  try {
    const subRef = doc(state.db, COLLECTIONS.SUBMISSIONS, matched.id);
    // 先嘗試讀取（若已由本裝置建立則直接恢復）
    let existingSnap = null;
    try {
      existingSnap = await getDoc(subRef);
    } catch {
      // 若已被其他裝置鎖定，getDoc 會被規則拒絕 -> 底下 setDoc 也會明確拒絕
      existingSnap = null;
    }

    if (existingSnap && existingSnap.exists() && existingSnap.data().ownerUid === state.uid) {
      localStorage.setItem(STORAGE_KEY_STUDENT_ID, matched.id);
      subscribeOwnSubmission(matched.id);
      return;
    }

    const initialStatus = state.exam?.status === "active" ? "in_progress" : "waiting";
    const writeStartMs = Date.now();
    await setDoc(subRef, {
      ownerUid: state.uid,
      studentId: matched.id,
      studentName: matched.name,
      status: initialStatus,
      joinedAt: serverTimestamp(),
      lastSavedAt: serverTimestamp(),
      answers: {},
      blurCount: 0,
      blurTotalSeconds: 0,
      blurEvents: [],
      submittedAt: null,
      autoSubmitted: false,
      autoSubmitReason: ""
    });
    const writeEndMs = Date.now();

    localStorage.setItem(STORAGE_KEY_STUDENT_ID, matched.id);
    calibrateClockFromFreshWrite(subRef, "joinedAt", writeStartMs, writeEndMs);
    subscribeOwnSubmission(matched.id);
  } catch (err) {
    console.error("報到失敗：", err);
    if (err?.code === "permission-denied") {
      showCheckinError("此學號已由其他裝置登入作答（或考試已結束）。若需更換手機，請通知監考老師在後台解除該生裝置鎖定。");
    } else {
      showCheckinError(`報到失敗：${err.message}`);
    }
  } finally {
    els.btnCheckin.disabled = false;
    els.btnCheckin.textContent = "確認身分並進入考場";
  }
});

els.btnPrevQ.addEventListener("click", () => {
  if (state.currentQuestionIndex > 0) {
    state.currentQuestionIndex -= 1;
    renderExamUI();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
});

els.btnNextQ.addEventListener("click", () => {
  if (state.currentQuestionIndex < state.questions.length - 1) {
    state.currentQuestionIndex += 1;
    renderExamUI();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
});

els.btnSubmitExam.addEventListener("click", () => {
  hideSubmitError();
  // 先收起手機虛擬鍵盤，避免遮擋交卷確認視窗
  if (document.activeElement && typeof document.activeElement.blur === "function") {
    document.activeElement.blur();
  }

  const unanswered = state.questions.filter((q) => {
    const val = state.answers[q.id];
    return !val || !String(val).trim();
  });

  if (unanswered.length > 0) {
    const nums = unanswered.map((q) => `第${q.displayNumber}題`).join("、");
    els.submitConfirmMessage.innerHTML =
      `<strong style="color:var(--danger);">您還有 ${unanswered.length} 題尚未作答</strong>（${escapeHtml(nums)}）。<br/><br/>確定要現在交卷嗎？交卷後將無法修改。`;
  } else {
    els.submitConfirmMessage.textContent = "全部題目皆已作答完成！確定要交卷嗎？交卷後將無法修改。";
  }
  els.modalSubmitConfirm.classList.remove("hidden");
});

els.btnCancelSubmit.addEventListener("click", () => {
  els.modalSubmitConfirm.classList.add("hidden");
});

els.btnConfirmSubmit.addEventListener("click", () => {
  submitExam(false, "");
});

els.btnCloseBlurModal.addEventListener("click", () => {
  els.modalBlurWarning.classList.add("hidden");
});

// 啟動入口
async function bootstrap() {
  if (!isFirebaseConfigured()) {
    showView("setupError");
    return;
  }

  try {
    const { auth, db } = getFirebaseServices();
    state.auth = auth;
    state.db = db;

    onAuthStateChanged(auth, async (user) => {
      if (!user) {
        els.loadingStatus.textContent = "正在建立安全考場連線...";
        try {
          await signInAnonymously(auth);
        } catch (err) {
          els.loadingStatus.textContent = `無法登入考場：${err.message}（請老師確認 Firebase Authentication 已啟用「匿名登入」）`;
        }
        return;
      }

      if (state.uid === user.uid) return;
      state.uid = user.uid;

      els.loadingStatus.textContent = "正在同步考場資訊...";
      await tryResumePreviousSession();

      // 即時監聽考場狀態
      onSnapshot(
        doc(db, ...COLLECTIONS.EXAM_DOC),
        (snap) => {
          state.exam = snap.exists() ? snap.data() : null;
          evaluateCurrentScreen();
        },
        (err) => {
          console.error("無法讀取考場狀態：", err);
          els.loadingStatus.textContent = `讀取考場失敗：${err.message}`;
          showView("loading");
        }
      );
    });
  } catch (err) {
    console.error(err);
    showView("setupError");
  }
}

bootstrap();
