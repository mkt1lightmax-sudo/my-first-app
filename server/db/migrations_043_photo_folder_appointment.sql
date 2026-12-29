-- โฟลเดอร์รูปของนัดที่ยังไม่ผูกกับลูกค้าในระบบ (นัดที่ผูกแล้วใช้ survey_id เหมือนเดิม)
ALTER TABLE photo_folders ADD COLUMN IF NOT EXISTS appointment_id INTEGER UNIQUE REFERENCES appointments(id) ON DELETE SET NULL;
