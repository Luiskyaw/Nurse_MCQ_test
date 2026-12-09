import crypto from "node:crypto";
import type { Option, Question } from "./types";

function rngInt(max: number) {
  // 用 crypto 取無偏隨機數
  if (max <= 1) return 0;
  const limit = Math.floor(0xffffffff / max) * max;
  let x: number;
  do {
    x = crypto.randomBytes(4).readUInt32BE(0);
  } while (x >= limit);
  return x % max;
}

export function shuffled<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = rngInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function sample<T>(arr: T[], n: number): T[] {
  if (n >= arr.length) return shuffled(arr);
  return shuffled(arr).slice(0, n);
}

const LABELS = "ABCDEFGH".split("");

/**
 * 產生某位考生的試卷：抽題 + 題序隨機 + 選項順序隨機
 * optionMaps[qid][displayIndex] = 原始 label
 * 例如 ["C","A","D","B"]：畫面上的 (A) 其實是原題的 C
 */
export function buildPaper(
  questions: Question[],
  opts: {
    drawEnabled: boolean;
    mcqDrawCount: number;
    essayDrawCount: number;
    randomizeQuestions: boolean;
    randomizeOptions: boolean;
  }
) {
  const active = questions.filter((q) => q.active);
  const mcqPool = active.filter((q) => q.kind === "mcq");
  const essayPool = active.filter((q) => q.kind === "essay");

  let mcqPicked = opts.drawEnabled
    ? sample(mcqPool, Math.min(opts.mcqDrawCount, mcqPool.length))
    : [...mcqPool];
  let essayPicked = opts.drawEnabled
    ? sample(essayPool, Math.min(opts.essayDrawCount, essayPool.length))
    : [...essayPool];

  if (opts.randomizeQuestions) {
    mcqPicked = shuffled(mcqPicked);
    essayPicked = shuffled(essayPicked);
  } else {
    mcqPicked.sort((a, b) => a.order_index - b.order_index || a.id - b.id);
    essayPicked.sort((a, b) => a.order_index - b.order_index || a.id - b.id);
  }

  // 選擇題永遠排在問答題之前
  const ordered = [...mcqPicked, ...essayPicked];

  const optionMaps: Record<string, string[]> = {};
  for (const q of ordered) {
    if (q.kind !== "mcq" || q.options.length === 0) continue;
    const labels = q.options.map((o) => o.label);
    optionMaps[String(q.id)] = opts.randomizeOptions ? shuffled(labels) : labels;
  }

  return { questionIds: ordered.map((q) => q.id), optionMaps };
}

/** 依 optionMap 把題目轉成考生看到的樣子（重新貼上 A/B/C/D 標籤） */
export function applyOptionMap(options: Option[], map: string[] | undefined): Option[] {
  if (!map || map.length === 0) return options.map((o, i) => ({ label: LABELS[i] ?? o.label, text: o.text }));
  const byLabel = new Map(options.map((o) => [o.label, o.text]));
  return map
    .map((origLabel, i) => ({
      label: LABELS[i] ?? origLabel,
      text: byLabel.get(origLabel) ?? "",
    }))
    .filter((o) => o.text !== "");
}

/** 考生送回顯示標籤，換算成原始 label */
export function displayLabelToOriginal(
  displayLabel: string | null | undefined,
  map: string[] | undefined
): string | null {
  if (!displayLabel) return null;
  const idx = LABELS.indexOf(displayLabel.trim().toUpperCase());
  if (idx < 0) return null;
  if (!map || map.length === 0) return LABELS[idx] ?? null;
  return map[idx] ?? null;
}

/** 原始 label → 考生畫面上的顯示標籤（接續作答時還原已選項目用） */
export function originalLabelToDisplay(
  originalLabel: string | null | undefined,
  map: string[] | undefined
): string | null {
  if (!originalLabel) return null;
  const want = originalLabel.trim().toUpperCase();
  if (!map || map.length === 0) return want;
  const idx = map.indexOf(want);
  return idx >= 0 ? (LABELS[idx] ?? null) : null;
}
