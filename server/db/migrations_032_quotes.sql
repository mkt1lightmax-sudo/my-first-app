-- ใบเสนอราคา (ย้ายจากระบบเดิม quote.lightmaxsolar.com)
-- ราคา / แพ็กเกจ / เงื่อนไข เก็บใน app_settings key = 'quote_settings' (ไม่อยู่ในโค้ด เพราะ repo เป็นสาธารณะ)

CREATE TABLE IF NOT EXISTS quotes (
  id              SERIAL PRIMARY KEY,
  doc_no          TEXT NOT NULL UNIQUE,                 -- QT-{สาขา 5 หลัก}-{YYYYMMDD}-{ลำดับ 3 หลัก}
  branch_code     TEXT NOT NULL,
  issue_date      DATE NOT NULL,
  status          TEXT NOT NULL DEFAULT 'draft',        -- draft / sent / deposit / won / lost
  survey_id       INTEGER REFERENCES surveys(id) ON DELETE SET NULL,  -- ลูกค้าในแอป (ใบเก่าที่ย้ายมาอาจไม่มี)
  customer_name   TEXT NOT NULL,
  total           NUMERIC(12,2) NOT NULL DEFAULT 0,
  payable         NUMERIC(12,2) NOT NULL DEFAULT 0,
  data            JSONB NOT NULL,                       -- ทั้งใบ: ลูกค้า รายการ การเงิน หมายเหตุ สำเนาบริษัท/ธนาคาร ลายเซ็น
  deposit_amount  NUMERIC(12,2),                        -- มัดจำที่รับจริง
  deposit_date    DATE,
  created_by      INTEGER REFERENCES staff(id) ON DELETE SET NULL,
  updated_by      INTEGER REFERENCES staff(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_quotes_survey ON quotes(survey_id);
CREATE INDEX IF NOT EXISTS idx_quotes_created_by ON quotes(created_by);
CREATE INDEX IF NOT EXISTS idx_quotes_issue_date ON quotes(issue_date DESC);

-- ตัวนับเลขที่ใบ ต่อวัน (ใช้ร่วมทุกสาขา) — เพิ่มแบบ atomic ด้วย INSERT ... ON CONFLICT ... RETURNING
CREATE TABLE IF NOT EXISTS quote_counters (
  counter_key  TEXT PRIMARY KEY,                        -- YYYYMMDD
  n            INTEGER NOT NULL DEFAULT 0
);

-- สาขาของพนักงาน (เซลออกใบได้เฉพาะสาขาตัวเอง) + รูปลายเซ็น (ใช้รอบลายเซ็น)
ALTER TABLE staff ADD COLUMN IF NOT EXISTS quote_branch TEXT;
ALTER TABLE staff ADD COLUMN IF NOT EXISTS signature_png TEXT;
