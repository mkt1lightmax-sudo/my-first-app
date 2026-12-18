-- ใครในทีมกำลังพิมพ์ตอบแชทไหนอยู่ (ถือว่ายังพิมพ์ถ้าส่งสัญญาณมาไม่เกิน 8 วินาที)
CREATE TABLE IF NOT EXISTS chat_typing (
  conversation_id INTEGER NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
  staff_id        INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (conversation_id, staff_id)
);
