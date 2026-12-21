-- งานสำรวจหน้างานตามคู่มือโครงการโซลาร์ภาคประชาชน ภาคผนวก ข (รูปถ่ายมี Time Stamp + แบบฟอร์ม + ลายเซ็น)
CREATE TABLE IF NOT EXISTS site_surveys (
  id SERIAL PRIMARY KEY,
  survey_id INTEGER REFERENCES surveys(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  photos JSONB NOT NULL DEFAULT '{}'::jsonb,
  sig JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by INTEGER REFERENCES staff(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_site_surveys_updated ON site_surveys(updated_at DESC);
-- ใช้เฉพาะตอนยังไม่ได้ต่อ Vercel Blob (ทดสอบในเครื่อง) — ของจริงเก็บรูปใน Vercel Blob
CREATE TABLE IF NOT EXISTS site_survey_files (
  path TEXT PRIMARY KEY,
  content_type TEXT NOT NULL,
  bytes BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
