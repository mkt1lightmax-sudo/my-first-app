-- ประเภทงานของรูปหน้างาน: survey = สำรวจหน้างาน / installed = ติดตั้งเสร็จ / checkin = เช็กอินเข้างาน (ว่าง = รูปเก่าก่อนมีประเภท)
ALTER TABLE folder_photos ADD COLUMN IF NOT EXISTS kind TEXT CHECK (kind IN ('survey', 'installed', 'checkin'));
