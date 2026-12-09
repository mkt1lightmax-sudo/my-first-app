-- งานเกี่ยวกับอะไร (โซลาร์ / โคมไฟ / โคมถนน / ที่พิมพ์เอง) — นัดเก่าทั้งหมดเป็นโซลาร์
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'โซลาร์';
CREATE INDEX IF NOT EXISTS idx_appointments_category ON appointments(category);
