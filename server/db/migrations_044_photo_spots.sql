-- รายการภาพหน้างาน 16 จุด (รูปสะอาด ไม่มี Time Stamp): spot = จุดที่ถ่าย / spots_na = จุดที่หน้างานไม่มี
ALTER TABLE folder_photos ADD COLUMN IF NOT EXISTS spot TEXT;
ALTER TABLE photo_folders ADD COLUMN IF NOT EXISTS spots_na TEXT[] NOT NULL DEFAULT '{}';
-- แบบสำรวจภาคผนวก ข ของนัดสำรวจ (นัดละ 1 ใบ)
ALTER TABLE site_surveys ADD COLUMN IF NOT EXISTS appointment_id INTEGER UNIQUE REFERENCES appointments(id) ON DELETE SET NULL;
