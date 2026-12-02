-- ใครปิดงาน (เสร็จสิ้น / ยกเลิก) และเมื่อไหร่ — ตรวจย้อนหลังได้
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS closed_by INTEGER REFERENCES staff(id) ON DELETE SET NULL;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ;
