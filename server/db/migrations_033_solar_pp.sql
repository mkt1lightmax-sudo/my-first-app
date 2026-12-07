-- โครงการโซลาร์ภาคประชาชน: เลขคำขอ (CB-…) + ข้อมูลที่ลูกค้าส่งมาจากเว็บรัฐ — เก็บเป็นข้อความทั้งหมด (วันที่เป็น YYYY-MM-DD)
ALTER TABLE surveys ADD COLUMN IF NOT EXISTS pp_ref TEXT;
ALTER TABLE surveys ADD COLUMN IF NOT EXISTS pp_kw TEXT;
ALTER TABLE surveys ADD COLUMN IF NOT EXISTS pp_install TEXT;
ALTER TABLE surveys ADD COLUMN IF NOT EXISTS pp_sell TEXT;
ALTER TABLE surveys ADD COLUMN IF NOT EXISTS pp_loan TEXT;
ALTER TABLE surveys ADD COLUMN IF NOT EXISTS pp_contact_by TEXT;
ALTER TABLE surveys ADD COLUMN IF NOT EXISTS pp_view_until TEXT;
CREATE INDEX IF NOT EXISTS idx_surveys_pp_ref ON surveys(pp_ref);
