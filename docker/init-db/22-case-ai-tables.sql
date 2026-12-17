-- =====================================================
-- MyThFood - Bảng cho trợ lý AI của resolution-service
--
--   1. case_ai_analyses    : bản phân tích AI mới nhất của mỗi vụ việc
--                            (ghi đè khi phân tích lại, 1 dòng/vụ việc).
--   2. case_ai_agent_steps : vết từng bước của tầng đa tác nhân
--                            (EvidencePlanner → đọc ảnh → Adjudicator → Critic),
--                            gom theo "runId"; mỗi vụ việc chỉ giữ lượt gần nhất.
--
-- Ở NODE_ENV=development TypeORM `synchronize` tự tạo 2 bảng này; file này để
-- môi trường chạy `synchronize=false` (production / docker) có sẵn bảng.
-- Cố ý KHÔNG có FK sang cases (giống phần còn lại của module assistant).
-- Không có cột prompt/phản hồi thô hay `reasoning_content` — chỉ băm đầu vào,
-- độ dài, tóm tắt đầu ra đã ẩn danh và dấu PII.
--
--   docker exec -i mythfood-postgres psql -U mythfood -d mythfood_resolution \
--     -f /docker-entrypoint-initdb.d/22-case-ai-tables.sql
-- =====================================================
\c mythfood_resolution;

CREATE TABLE IF NOT EXISTS case_ai_analyses (
  id uuid PRIMARY KEY,
  "caseId" uuid NOT NULL,
  "caseNumber" varchar(40) NOT NULL,
  source varchar(10) NOT NULL,
  model varchar(80) NOT NULL,
  verdict varchar(20) NOT NULL,
  confidence numeric(4,3) NOT NULL,
  payload jsonb NOT NULL,
  "reviewDecision" varchar(10),
  "reviewedBy" varchar(100),
  "reviewedAt" timestamptz,
  "reviewNote" text,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_case_ai_analyses_case_id
  ON case_ai_analyses ("caseId");

CREATE TABLE IF NOT EXISTS case_ai_agent_steps (
  id uuid PRIMARY KEY,
  "runId" uuid NOT NULL,
  "caseId" uuid NOT NULL,
  "caseNumber" varchar(40) NOT NULL,
  seq int NOT NULL,
  round int NOT NULL,
  "agentId" varchar(20) NOT NULL,
  provider varchar(20) NOT NULL,
  model varchar(80) NOT NULL,
  status varchar(10) NOT NULL,
  "durationMs" int NOT NULL,
  "promptChars" int NOT NULL,
  "outputChars" int NOT NULL,
  "inputDigest" varchar(32) NOT NULL,
  "outputSummary" text NOT NULL,
  warnings jsonb NOT NULL DEFAULT '[]',
  pii jsonb NOT NULL,
  "promptTokens" int,
  "completionTokens" int,
  "totalTokens" int,
  "runStartedAt" timestamptz,
  "runFinishedAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_case_ai_agent_steps_case_run
  ON case_ai_agent_steps ("caseId", "runId");
