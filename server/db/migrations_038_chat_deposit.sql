-- มัดจำของลูกค้าในแชท: ทีมเช็กเงินเข้าแล้วกดบันทึกเอง (deposit_amount ว่าง = ยังไม่มัดจำ)
ALTER TABLE chat_conversations ADD COLUMN IF NOT EXISTS deposit_amount NUMERIC(12, 2);
ALTER TABLE chat_conversations ADD COLUMN IF NOT EXISTS deposit_date DATE;
ALTER TABLE chat_conversations ADD COLUMN IF NOT EXISTS deposit_by INTEGER REFERENCES staff(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_chat_conversations_deposit ON chat_conversations(last_message_at DESC) WHERE deposit_amount IS NOT NULL;
