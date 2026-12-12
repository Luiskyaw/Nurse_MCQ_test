-- 二技在職護理師期末線上考試系統 — 資料庫結構
-- 可重複執行（idempotent）

CREATE TABLE IF NOT EXISTS exams (
  id                 SERIAL PRIMARY KEY,
  code               TEXT NOT NULL UNIQUE,          -- QR code 網址用的考試代碼
  title              TEXT NOT NULL DEFAULT '期末考試',
  status             TEXT NOT NULL DEFAULT 'draft', -- draft | running | ended
  duration_minutes   INTEGER NOT NULL DEFAULT 40,
  started_at         TIMESTAMPTZ,
  ended_at           TIMESTAMPTZ,

  -- 分數預設
  mcq_default_points    INTEGER NOT NULL DEFAULT 4,
  essay_default_points  INTEGER NOT NULL DEFAULT 6,

  -- 抽題
  draw_enabled       BOOLEAN NOT NULL DEFAULT TRUE,
  mcq_draw_count     INTEGER NOT NULL DEFAULT 22,
  essay_draw_count   INTEGER NOT NULL DEFAULT 2,

  -- 作答行為
  randomize_questions BOOLEAN NOT NULL DEFAULT TRUE,
  randomize_options   BOOLEAN NOT NULL DEFAULT TRUE,
  allow_back          BOOLEAN NOT NULL DEFAULT TRUE,
  one_per_page        BOOLEAN NOT NULL DEFAULT FALSE,

  -- 防作弊
  require_fullscreen  BOOLEAN NOT NULL DEFAULT TRUE,
  block_copy          BOOLEAN NOT NULL DEFAULT TRUE,
  max_violations      INTEGER NOT NULL DEFAULT 0,   -- 0 = 只記錄不強制交卷
  require_access_code BOOLEAN NOT NULL DEFAULT TRUE,

  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS questions (
  id              SERIAL PRIMARY KEY,
  exam_id         INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  kind            TEXT NOT NULL,                 -- mcq | essay
  order_index     INTEGER NOT NULL DEFAULT 0,
  stem            TEXT NOT NULL,
  options         JSONB NOT NULL DEFAULT '[]',   -- [{"label":"A","text":"..."}]
  correct_option  TEXT,                          -- 'A' 等，僅 mcq
  keyword_groups  JSONB NOT NULL DEFAULT '[]',   -- [{"points":2,"keywords":["每日檢查","視診"]}]
  points          INTEGER NOT NULL DEFAULT 4,
  active          BOOLEAN NOT NULL DEFAULT TRUE, -- 是否納入抽題
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS questions_exam_idx ON questions(exam_id, kind, order_index);

CREATE TABLE IF NOT EXISTS students (
  id          SERIAL PRIMARY KEY,
  student_no  TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  access_code TEXT NOT NULL,                     -- 4 位數入場碼
  note        TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS attempts (
  id            SERIAL PRIMARY KEY,
  exam_id       INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  student_id    INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  status        TEXT NOT NULL DEFAULT 'in_progress', -- in_progress | submitted | auto_submitted | voided
  started_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  submitted_at  TIMESTAMPTZ,
  extra_minutes INTEGER NOT NULL DEFAULT 0,       -- 個別加時

  question_ids  JSONB NOT NULL DEFAULT '[]',      -- 這位考生抽到的題目 id（已含順序）
  option_maps   JSONB NOT NULL DEFAULT '{}',      -- {"<qid>":["C","A","D","B"]} 顯示第1個是原本的C

  device_token  TEXT,
  ip            TEXT,
  user_agent    TEXT,

  mcq_score     NUMERIC(6,2),
  essay_score   NUMERIC(6,2),
  total_score   NUMERIC(6,2),
  graded_at     TIMESTAMPTZ,

  violation_count INTEGER NOT NULL DEFAULT 0,
  last_seen_at    TIMESTAMPTZ,

  UNIQUE (exam_id, student_id)
);
CREATE INDEX IF NOT EXISTS attempts_exam_idx ON attempts(exam_id);

CREATE TABLE IF NOT EXISTS answers (
  id            SERIAL PRIMARY KEY,
  attempt_id    INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  question_id   INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  choice        TEXT,                             -- mcq：原始標籤（已還原）
  text_answer   TEXT,                             -- essay
  auto_score    NUMERIC(6,2),
  manual_score  NUMERIC(6,2),                     -- 非 NULL 時以此為準
  matched       JSONB NOT NULL DEFAULT '[]',      -- essay 命中的關鍵字群組
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (attempt_id, question_id)
);

CREATE TABLE IF NOT EXISTS events (
  id          SERIAL PRIMARY KEY,
  attempt_id  INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,                      -- fullscreen_exit | blur | hidden | copy | paste | contextmenu | resize | rejoin
  meta        JSONB NOT NULL DEFAULT '{}',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS events_attempt_idx ON events(attempt_id, created_at DESC);
