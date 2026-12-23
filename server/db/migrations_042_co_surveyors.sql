-- ผู้สำรวจที่ไปด้วยกัน (นอกจากคนแรกใน assigned_staff_id) — ใช้เฉพาะงานสำรวจ
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS co_staff_ids INTEGER[] NOT NULL DEFAULT '{}';
