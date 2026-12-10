-- สติกเกอร์ร้าน (รูปมาสคอต) ที่ทีมส่งในแชท Facebook / Instagram ได้ — ส่งเป็นรูปภาพ
-- รูปเก็บในฐานข้อมูล (ไม่อยู่ใน GitHub) / ลบแบบซ่อน (is_active = false) เพื่อให้แชทเก่ายังเห็นรูป
CREATE TABLE IF NOT EXISTS shop_stickers (
  id           SERIAL PRIMARY KEY,
  token        TEXT NOT NULL UNIQUE,
  label        TEXT NOT NULL DEFAULT '',
  content_type TEXT NOT NULL,
  bytes        BYTEA NOT NULL,
  size         INTEGER NOT NULL,
  sort_order   INTEGER NOT NULL DEFAULT 0,
  is_active    BOOLEAN NOT NULL DEFAULT TRUE,
  created_by   INTEGER REFERENCES staff(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS shop_stickers_active_idx ON shop_stickers (is_active, sort_order);
