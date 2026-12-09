export type QuestionKind = "mcq" | "essay";

export interface Option {
  label: string;
  text: string;
}

export interface KeywordGroup {
  points: number;
  keywords: string[];
}

export interface Question {
  id: number;
  exam_id: number;
  kind: QuestionKind;
  order_index: number;
  stem: string;
  options: Option[];
  correct_option: string | null;
  keyword_groups: KeywordGroup[];
  points: number;
  active: boolean;
}

export interface Exam {
  id: number;
  code: string;
  title: string;
  status: "draft" | "running" | "ended";
  duration_minutes: number;
  started_at: string | null;
  ended_at: string | null;
  mcq_default_points: number;
  essay_default_points: number;
  draw_enabled: boolean;
  mcq_draw_count: number;
  essay_draw_count: number;
  randomize_questions: boolean;
  randomize_options: boolean;
  allow_back: boolean;
  one_per_page: boolean;
  require_fullscreen: boolean;
  block_copy: boolean;
  max_violations: number;
  require_access_code: boolean;
}

/** 傳給考生端的題目：不含任何答案資訊 */
export interface PublicQuestion {
  id: number;
  kind: QuestionKind;
  stem: string;
  options: Option[]; // label 已是「顯示用」標籤
  points: number;
}
