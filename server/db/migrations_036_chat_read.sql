-- ลูกค้าอ่านข้อความของเราถึงเวลาไหนแล้ว (Messenger / IG แจ้งมา — LINE ไม่แจ้ง)
ALTER TABLE chat_conversations ADD COLUMN IF NOT EXISTS customer_read_at TIMESTAMPTZ;
