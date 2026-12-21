-- ใบเสนอราคาร่างที่ข้อมูลยังไม่ครบ (เช่น ลูกค้ายังไม่ให้เบอร์) — ยังไม่มีเลขที่ใบ (doc_no ว่าง) ออกเลขตอนกรอกครบ
ALTER TABLE quotes ALTER COLUMN doc_no DROP NOT NULL;
