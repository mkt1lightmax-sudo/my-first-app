-- รันไฟล์นี้กับฐานข้อมูล Neon ครั้งเดียวตอน setup (ผ่าน Neon SQL editor หรือ psql)
-- โครงสร้าง surveys อ้างอิงจากแบบฟอร์มสอบถามลูกค้าจริง 7 หมวด (แบบฟอร์มสอบถามลูกค้า_SolarCell.docx)

CREATE TABLE IF NOT EXISTS staff (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'sales'
                CHECK (role IN ('admin', 'sales', 'surveyor', 'installer')),
  is_owner      BOOLEAN NOT NULL DEFAULT false, -- เจ้าของระบบ ลบไม่ได้ไม่ว่าใครพยายามลบ
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS surveys (
  id                             SERIAL PRIMARY KEY,
  customer_name                  TEXT NOT NULL,
  customer_phone                 TEXT,
  customer_address               TEXT,

  -- หมวด 1: ประเภทสถานที่
  site_type                      TEXT
                                  CHECK (site_type IN ('residential','shop','company_office','factory','commercial_building','other')),
  site_type_other                TEXT,
  business_type                  TEXT,
  business_hours                 TEXT,

  -- หมวด 2: ข้อมูลค่าไฟ
  bill_range                     TEXT
                                  CHECK (bill_range IN ('under_5000','5000_10000','10000_30000','30000_50000','over_50000')),
  monthly_bill_thb               NUMERIC(10,2),
  monthly_usage_kwh              NUMERIC(10,2),
  can_send_bill                  TEXT
                                  CHECK (can_send_bill IN ('yes','later','not_convenient')),
  peak_usage_time                TEXT
                                  CHECK (peak_usage_time IN ('day','night','even','unsure')),
  weekend_usage                  TEXT
                                  CHECK (weekend_usage IN ('normal','reduced','closed')),

  -- หมวด 3: อุปกรณ์ไฟฟ้าหลัก
  main_equipment                 TEXT[],
  main_equipment_other           TEXT,
  ac_count                       INTEGER,
  ac_size                        TEXT,
  ac_simultaneous_count          INTEGER,
  ac_usage_start                 TEXT,
  ac_usage_end                   TEXT,
  ac_daily_hours                 NUMERIC(4,1),
  ac_usage_period                TEXT
                                  CHECK (ac_usage_period IN ('day','night','both')),
  other_equipment_type           TEXT,
  other_equipment_count          INTEGER,
  other_equipment_usage_time     TEXT,

  -- หมวด 4: ข้อมูลระบบไฟ
  meter_type                     TEXT
                                  CHECK (meter_type IN ('1_phase','3_phase','tou','unsure')),

  -- หมวด 5: ความต้องการของลูกค้า
  customer_needs                 TEXT[],
  interested_system              TEXT
                                  CHECK (interested_system IN ('on_grid','hybrid_battery','unsure')),
  budget                         TEXT,
  install_timeline               TEXT,

  -- หมวด 6: ข้อมูลหน้างาน
  roof_type                      TEXT
                                  CHECK (roof_type IN ('metal_sheet','double_lap_tile','cpac_tile','concrete_rooftop','unknown','other')),
  roof_type_other                TEXT,
  shading_presence                TEXT
                                  CHECK (shading_presence IN ('none','yes','unsure')),
  requested_photos               TEXT[],
  -- ไม่มีในฟอร์มกระดาษ แต่จำเป็นสำหรับเครื่องคำนวณขนาดระบบ — เป็นช่องเสริม กรอกถ้าประเมินได้
  roof_area_sqm                  NUMERIC(8,2),
  roof_direction                 TEXT
                                  CHECK (roof_direction IN ('N','NE','E','SE','S','SW','W','NW')),
  shading_level                  TEXT NOT NULL DEFAULT 'none'
                                  CHECK (shading_level IN ('none','light','moderate','heavy')),

  -- หมวด 7: สรุปสำหรับทีมประเมิน (เฉพาะส่วนที่ไม่ได้มาจากหมวดอื่น/ผลคำนวณ)
  battery_interest                TEXT
                                  CHECK (battery_interest IN ('interested','not_interested','considering')),
  documents_received             TEXT[],

  notes                          TEXT,
  status                         TEXT NOT NULL DEFAULT 'draft'
                                  CHECK (status IN ('draft','submitted','reviewed')),

  -- ผลคำนวณระบบโซลาร์ (มาจาก api/lib/solarCalculator.js)
  recommended_kwp                NUMERIC(6,2),
  recommended_panel_count        INTEGER,
  estimated_monthly_savings_thb  NUMERIC(10,2),
  estimated_payback_years        NUMERIC(5,2),
  roof_area_limited              BOOLEAN,
  calculated_at                  TIMESTAMPTZ,
  -- ผลจากหน้าคำนวณเทียบ On-Grid vs Hybrid+Battery (api/lib/solarCalculator.js compareSystemOptions)
  recommended_system_type        TEXT
                                  CHECK (recommended_system_type IN ('on_grid', 'hybrid')),
  recommended_battery_kwh        NUMERIC(6,2),

  created_by                     INTEGER REFERENCES staff(id),
  created_at                     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS appointments (
  id                SERIAL PRIMARY KEY,
  type              TEXT NOT NULL CHECK (type IN ('site_survey','presentation','installation')),
  survey_id         INTEGER REFERENCES surveys(id) ON DELETE SET NULL,
  customer_name     TEXT NOT NULL,
  customer_phone    TEXT,
  customer_address  TEXT,
  scheduled_start   TIMESTAMPTZ NOT NULL,
  scheduled_end     TIMESTAMPTZ NOT NULL,
  assigned_staff_id INTEGER REFERENCES staff(id),
  status            TEXT NOT NULL DEFAULT 'scheduled'
                     CHECK (status IN ('scheduled','completed','cancelled','rescheduled')),
  notes             TEXT,
  created_by        INTEGER REFERENCES staff(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_appointments_scheduled_start ON appointments(scheduled_start);
CREATE INDEX IF NOT EXISTS idx_appointments_assigned_staff  ON appointments(assigned_staff_id);
CREATE INDEX IF NOT EXISTS idx_surveys_created_by           ON surveys(created_by);

-- ระบบแจ้งเตือนในแอป — ใช้ตอนมอบหมายนัดหมายให้พนักงาน
CREATE TABLE IF NOT EXISTS notifications (
  id             SERIAL PRIMARY KEY,
  staff_id       INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  type           TEXT NOT NULL DEFAULT 'appointment_assigned',
  message        TEXT NOT NULL,
  appointment_id INTEGER REFERENCES appointments(id) ON DELETE CASCADE,
  is_read        BOOLEAN NOT NULL DEFAULT false,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notifications_staff_unread ON notifications(staff_id, is_read);

-- ระบบรวมแชท (LINE OA ก่อน — ในอนาคตเพิ่ม Messenger / IG ได้ด้วย channel)
CREATE TABLE IF NOT EXISTS chat_conversations (
  id                   SERIAL PRIMARY KEY,
  channel              TEXT NOT NULL,              -- 'line' | 'messenger' | 'instagram' ...
  external_user_id     TEXT NOT NULL,              -- ไอดีลูกค้าในแพลตฟอร์มนั้น
  display_name         TEXT,
  picture_url          TEXT,
  last_message_preview TEXT,
  last_message_at      TIMESTAMPTZ,
  unread_count         INTEGER NOT NULL DEFAULT 0,
  reply_token          TEXT,                       -- LINE: ตอบฟรีได้ถ้าใช้ภายใน ~1 นาที
  reply_token_at       TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (channel, external_user_id)
);

CREATE INDEX IF NOT EXISTS idx_chat_conversations_last ON chat_conversations(last_message_at DESC);

CREATE TABLE IF NOT EXISTS chat_messages (
  id                  SERIAL PRIMARY KEY,
  conversation_id     INTEGER NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
  direction           TEXT NOT NULL,               -- 'in' = ลูกค้าส่งมา, 'out' = เราตอบ
  message_type        TEXT NOT NULL DEFAULT 'text',
  text                TEXT,
  external_message_id TEXT,
  sent_by_staff_id    INTEGER REFERENCES staff(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_conversation ON chat_messages(conversation_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_messages_external ON chat_messages(external_message_id) WHERE external_message_id IS NOT NULL;

-- แชท: มอบหมายผู้ดูแลลูกค้า + ป้ายแบ่งกลุ่มลูกค้า
ALTER TABLE chat_conversations ADD COLUMN IF NOT EXISTS assigned_staff_id INTEGER REFERENCES staff(id) ON DELETE SET NULL;
ALTER TABLE chat_conversations ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS idx_chat_conversations_assigned ON chat_conversations(assigned_staff_id);

-- แจ้งเตือนเมื่อถูกมอบหมายแชท
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS chat_conversation_id INTEGER REFERENCES chat_conversations(id) ON DELETE CASCADE;

-- เวลาที่ลูกค้าทักมาล่าสุด — ใช้เช็กกฎ 24 ชม. ของ Messenger / Instagram
ALTER TABLE chat_conversations ADD COLUMN IF NOT EXISTS last_inbound_at TIMESTAMPTZ;
UPDATE chat_conversations c SET last_inbound_at = (
  SELECT MAX(created_at) FROM chat_messages m WHERE m.conversation_id = c.id AND m.direction = 'in'
) WHERE last_inbound_at IS NULL;

-- หลายบัญชีต่อช่องทาง: LINE OA หลายบัญชี, เพจ Facebook หลายเพจ, IG หลายบัญชี (ไม่จำกัดจำนวน)
CREATE TABLE IF NOT EXISTS chat_accounts (
  id                  SERIAL PRIMARY KEY,
  channel             TEXT NOT NULL CHECK (channel IN ('line', 'messenger', 'instagram')),
  name                TEXT NOT NULL,             -- ชื่อที่ทีมเห็น เช่น "LINE หลัก", "เพจ LIGHTMAX"
  line_channel_secret TEXT,                      -- LINE เท่านั้น
  line_access_token   TEXT,                      -- LINE เท่านั้น
  meta_page_id        TEXT,                      -- Messenger: ไอดีเพจ
  meta_ig_id          TEXT,                      -- Instagram: ไอดีบัญชี IG ธุรกิจ
  meta_page_token     TEXT,                      -- Messenger/IG: Page access token ของเพจ (IG ใช้ของเพจที่ผูกอยู่)
  is_active           BOOLEAN NOT NULL DEFAULT true,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_accounts_page ON chat_accounts(meta_page_id) WHERE channel = 'messenger';
CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_accounts_ig   ON chat_accounts(meta_ig_id)   WHERE channel = 'instagram';

-- แชทแต่ละห้องผูกกับบัญชีที่ลูกค้าทักเข้ามา (ลูกค้าคนเดียวทัก 2 OA = 2 ห้องแชท)
ALTER TABLE chat_conversations ADD COLUMN IF NOT EXISTS account_id INTEGER REFERENCES chat_accounts(id) ON DELETE SET NULL;
ALTER TABLE chat_conversations DROP CONSTRAINT IF EXISTS chat_conversations_channel_external_user_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_conversations_account_user ON chat_conversations(account_id, external_user_id);

-- เพิ่มตำแหน่ง "ดูเท่านั้น" (viewer) — เจ้าของระบบยังเป็น role admin + is_owner = true
ALTER TABLE staff DROP CONSTRAINT IF EXISTS staff_role_check;
ALTER TABLE staff ADD CONSTRAINT staff_role_check CHECK (role IN ('admin', 'sales', 'surveyor', 'installer', 'viewer'));

-- ระบบทิกเก็ตแชท: เปิด/ปิด, สแปม, ตอบแล้ว/ยังไม่ตอบ, ติดตาม
ALTER TABLE chat_conversations ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'open';   -- 'open' | 'closed'
ALTER TABLE chat_conversations ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ;
ALTER TABLE chat_conversations ADD COLUMN IF NOT EXISTS closed_by_staff_id INTEGER REFERENCES staff(id) ON DELETE SET NULL;
ALTER TABLE chat_conversations ADD COLUMN IF NOT EXISTS is_spam BOOLEAN NOT NULL DEFAULT false;
-- ข้อความล่าสุดเป็นของใคร: 'in' = ลูกค้า (ยังไม่ได้ตอบ), 'out' = เรา (ตอบแล้ว)
ALTER TABLE chat_conversations ADD COLUMN IF NOT EXISTS last_message_direction TEXT;
UPDATE chat_conversations c SET last_message_direction = (
  SELECT m.direction FROM chat_messages m WHERE m.conversation_id = c.id AND m.direction IN ('in', 'out')
  ORDER BY m.created_at DESC, m.id DESC LIMIT 1
) WHERE last_message_direction IS NULL;
CREATE INDEX IF NOT EXISTS idx_chat_conversations_status ON chat_conversations(status, last_message_at DESC);

-- พนักงานกด "ติดตาม" แชทไว้ดูภายหลัง (แต่ละคนติดตามของตัวเอง)
CREATE TABLE IF NOT EXISTS chat_follows (
  staff_id        INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  conversation_id INTEGER NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (staff_id, conversation_id)
);

-- ยอดขายต่อทิกเก็ต
-- ticket_seq: รอบของทิกเก็ตในห้องแชทเดียวกัน — ลูกค้าทักมาใหม่หลังปิดทิกเก็ต = รอบใหม่ (นับยอดขายแยกกัน)
ALTER TABLE chat_conversations ADD COLUMN IF NOT EXISTS ticket_seq INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS chat_deals (
  id              SERIAL PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
  ticket_seq      INTEGER NOT NULL,
  amount          NUMERIC(12, 2),                 -- ยอดขาย (บาท)
  outcome         TEXT CHECK (outcome IN ('won', 'lost')),  -- ปิดการขายได้ / ไม่ได้ / NULL = ยังไม่สรุป
  note            TEXT,
  staff_id        INTEGER REFERENCES staff(id) ON DELETE SET NULL,  -- เซลล์ที่ได้ยอดนี้
  updated_by      INTEGER REFERENCES staff(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (conversation_id, ticket_seq)
);

CREATE INDEX IF NOT EXISTS idx_chat_deals_updated ON chat_deals(updated_at);
CREATE INDEX IF NOT EXISTS idx_chat_deals_staff ON chat_deals(staff_id);

-- ข้อมูลเสริมของข้อความ เช่น รหัสสติกเกอร์, ชื่อไฟล์, ลิงก์รูปของ Meta, พิกัดแผนที่
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS meta JSONB;

-- แจ้งเตือนเด้งบนมือถือ/คอม (Web Push)
-- ค่าตั้งค่าระบบทั่วไป (เช่น กุญแจ VAPID ที่ระบบสร้างให้อัตโนมัติ)
CREATE TABLE IF NOT EXISTS app_settings (
  key        TEXT PRIMARY KEY,
  value      JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- อุปกรณ์ที่เปิดรับแจ้งเตือน (พนักงาน 1 คนมีได้หลายเครื่อง)
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id           SERIAL PRIMARY KEY,
  staff_id     INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  endpoint     TEXT NOT NULL UNIQUE,
  p256dh       TEXT NOT NULL,
  auth         TEXT NOT NULL,
  user_agent   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_staff ON push_subscriptions(staff_id);

-- รูปที่พนักงานแนบส่งให้ลูกค้า — เก็บในฐานข้อมูล แล้วให้ LINE / Meta ดึงผ่านลิงก์สุ่มที่เดาไม่ได้
CREATE TABLE IF NOT EXISTS chat_media (
  token           TEXT PRIMARY KEY,                -- ส่วนหนึ่งของลิงก์ /api/chat/media/<token>
  conversation_id INTEGER REFERENCES chat_conversations(id) ON DELETE CASCADE,
  content_type    TEXT NOT NULL,
  bytes           BYTEA NOT NULL,
  size            INTEGER NOT NULL,
  uploaded_by     INTEGER REFERENCES staff(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_chat_media_conversation ON chat_media(conversation_id);
-- ชื่อไฟล์ของไฟล์แนบ (PDF) ที่พนักงานส่ง
ALTER TABLE chat_media ADD COLUMN IF NOT EXISTS file_name TEXT;

-- เวลาที่เปลี่ยนรหัสผ่านล่าสุด — ล็อกอินที่เกิดก่อนเวลานี้ถือว่าหมดอายุ (เตะออกทุกเครื่อง)
ALTER TABLE staff ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ;

-- ข้อมูลลูกค้าในแชท: เบอร์โทร ที่อยู่ และโน้ตของทีม (ลูกค้าไม่เห็น)
ALTER TABLE chat_conversations ADD COLUMN IF NOT EXISTS customer_phone TEXT;
ALTER TABLE chat_conversations ADD COLUMN IF NOT EXISTS customer_address TEXT;
ALTER TABLE chat_conversations ADD COLUMN IF NOT EXISTS customer_note TEXT;
ALTER TABLE chat_conversations ADD COLUMN IF NOT EXISTS customer_info_updated_at TIMESTAMPTZ;
ALTER TABLE chat_conversations ADD COLUMN IF NOT EXISTS customer_info_updated_by INTEGER REFERENCES staff(id) ON DELETE SET NULL;

-- LINE ID ส่วนตัวของลูกค้า (ถ้าลูกค้าให้มา) — ใช้ปุ่ม "เปิดใน LINE" ไปหน้าโปรไฟล์ลูกค้า
ALTER TABLE chat_conversations ADD COLUMN IF NOT EXISTS customer_line_id TEXT;

-- เพิ่มตำแหน่ง "ผู้ช่วยแอดมิน" (assistant) — เห็น/ตอบแชททั้งหมดเหมือนแอดมิน แต่เพิ่ม/แก้/ลบพนักงานไม่ได้
ALTER TABLE staff DROP CONSTRAINT IF EXISTS staff_role_check;
ALTER TABLE staff ADD CONSTRAINT staff_role_check CHECK (role IN ('admin', 'assistant', 'sales', 'surveyor', 'installer', 'viewer'));

-- ไฟล์เครื่องมือภายในทีม (เช่น หน้าทำภาพนำเสนอลูกค้า) — เก็บในฐานข้อมูลแทน GitHub เพราะมีราคาแพ็กเกจ และ repo เป็นสาธารณะ
CREATE TABLE IF NOT EXISTS app_files (
  name        TEXT PRIMARY KEY,
  content     TEXT NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- วันหยุดของพนักงาน (ใช้กับคิวสำรวจ) — หยุดทั้งวัน / ครึ่งวันเช้า / ครึ่งวันบ่าย, วันละ 1 รายการต่อคน
CREATE TABLE IF NOT EXISTS staff_time_off (
  id          SERIAL PRIMARY KEY,
  staff_id    INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  off_date    DATE NOT NULL,
  period      TEXT NOT NULL CHECK (period IN ('full', 'morning', 'afternoon')),
  note        TEXT,
  created_by  INTEGER REFERENCES staff(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (staff_id, off_date)
);
CREATE INDEX IF NOT EXISTS idx_staff_time_off_date ON staff_time_off(off_date);

-- ลิงก์ Google Maps ของลูกค้า / นัดหมาย (ช่างกด "นำทาง" ได้)
ALTER TABLE surveys ADD COLUMN IF NOT EXISTS map_url TEXT;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS map_url TEXT;

-- ถังขยะ: ลบแล้วยังกู้คืนได้ภายใน 30 วัน (หลังจากนั้นลบถาวร)
ALTER TABLE surveys ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE surveys ADD COLUMN IF NOT EXISTS deleted_by INTEGER REFERENCES staff(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_surveys_deleted_at ON surveys(deleted_at);

-- ประวัติการแก้ไขข้อมูลลูกค้า: ใครทำ / ทำอะไร / ช่องไหนเปลี่ยนจากอะไรเป็นอะไร
CREATE TABLE IF NOT EXISTS survey_history (
  id          SERIAL PRIMARY KEY,
  survey_id   INTEGER NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  staff_id    INTEGER REFERENCES staff(id) ON DELETE SET NULL,
  action      TEXT NOT NULL CHECK (action IN ('create', 'update', 'delete', 'restore')),
  changes     JSONB,                         -- { "customer_phone": { "from": "...", "to": "..." } }
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_survey_history_survey ON survey_history(survey_id, created_at DESC);

-- รหัสลูกค้า: LM-ปีพ.ศ.(2 หลัก)เดือน-ลำดับในเดือน เช่น LM-6911-001
ALTER TABLE surveys ADD COLUMN IF NOT EXISTS customer_code TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_surveys_customer_code ON surveys(customer_code);

-- ให้รหัสลูกค้าเก่าย้อนหลังตามวันที่สร้าง (เวลาไทย)
WITH numbered AS (
  SELECT id,
         'LM-' || to_char((created_at AT TIME ZONE 'Asia/Bangkok') + interval '543 years', 'YYMM') AS prefix,
         row_number() OVER (
           PARTITION BY to_char(created_at AT TIME ZONE 'Asia/Bangkok', 'YYYYMM')
           ORDER BY created_at, id
         ) AS n
  FROM surveys
  WHERE customer_code IS NULL
)
UPDATE surveys s SET customer_code = numbered.prefix || '-' || lpad(numbered.n::text, 3, '0')
FROM numbered WHERE numbered.id = s.id;

-- พิกัดที่ปักหมุดไว้ (ช่างปักหน้างาน / ลูกค้าปักเอง)
ALTER TABLE surveys ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION;
ALTER TABLE surveys ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION;

-- ค่าสำรวจ (บางลูกค้าต้องจ่ายก่อนเราไปสำรวจ เช่น 5,000 บาท) — ใช้กับนัดสำรวจหน้างาน
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS survey_fee NUMERIC(12, 2);
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS survey_fee_paid BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS survey_fee_note TEXT;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS survey_fee_paid_at TIMESTAMPTZ;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS survey_fee_paid_by INTEGER REFERENCES staff(id) ON DELETE SET NULL;

-- สถานะลูกค้าตามขั้นตอนการขาย (แทน ร่าง / ส่งแล้ว / ตรวจแล้ว ที่ไม่ได้ใช้จริง)
-- new = ลูกค้าใหม่, survey_booked = นัดสำรวจแล้ว, quoted = เสนอราคาแล้ว, won = ปิดการขาย, lost = ไม่สนใจ
ALTER TABLE surveys DROP CONSTRAINT IF EXISTS surveys_status_check;
UPDATE surveys s SET status = CASE
  WHEN EXISTS (SELECT 1 FROM appointments a WHERE a.survey_id = s.id AND a.type = 'installation' AND a.status <> 'cancelled') THEN 'won'
  WHEN EXISTS (SELECT 1 FROM appointments a WHERE a.survey_id = s.id AND a.type = 'presentation' AND a.status <> 'cancelled') THEN 'quoted'
  WHEN EXISTS (SELECT 1 FROM appointments a WHERE a.survey_id = s.id AND a.type = 'site_survey' AND a.status <> 'cancelled') THEN 'survey_booked'
  ELSE 'new'
END
WHERE status IN ('draft', 'submitted', 'reviewed');
ALTER TABLE surveys ALTER COLUMN status SET DEFAULT 'new';
ALTER TABLE surveys ADD CONSTRAINT surveys_status_check CHECK (status IN ('new', 'survey_booked', 'quoted', 'won', 'lost'));

-- เซลผู้ดูแลลูกค้า (แยกจากคนที่สร้างข้อมูล) — ลูกค้าเดิมใช้ผู้สร้างไปก่อน
ALTER TABLE surveys ADD COLUMN IF NOT EXISTS sales_staff_id INTEGER REFERENCES staff(id) ON DELETE SET NULL;
UPDATE surveys SET sales_staff_id = created_by WHERE sales_staff_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_surveys_sales_staff ON surveys(sales_staff_id);

-- ฝากงานระหว่างหยุด: คนที่รับฝากจะเห็น/ตอบแชท และแก้ลูกค้าของคนที่หยุดได้เฉพาะวันนั้น (หมดเองอัตโนมัติ)
ALTER TABLE staff_time_off ADD COLUMN IF NOT EXISTS cover_staff_id INTEGER REFERENCES staff(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_staff_time_off_cover ON staff_time_off(cover_staff_id, off_date);

-- ล็อกอินผิด: เก็บไว้จำกัดการเดารหัส (ผิด 5 ครั้งใน 15 นาที = รอ 15 นาที) — ล็อกอินสำเร็จแล้วลบทิ้ง
CREATE TABLE IF NOT EXISTS login_attempts (
  id          SERIAL PRIMARY KEY,
  email       TEXT NOT NULL,
  ip          TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_login_attempts_email ON login_attempts(email, created_at);
CREATE INDEX IF NOT EXISTS idx_login_attempts_ip ON login_attempts(ip, created_at);
-- ใครปิดงาน (เสร็จสิ้น / ยกเลิก) และเมื่อไหร่ — ตรวจย้อนหลังได้
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS closed_by INTEGER REFERENCES staff(id) ON DELETE SET NULL;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ;
-- ใบเสนอราคา (ย้ายจากระบบเดิม quote.lightmaxsolar.com)
-- ราคา / แพ็กเกจ / เงื่อนไข เก็บใน app_settings key = 'quote_settings' (ไม่อยู่ในโค้ด เพราะ repo เป็นสาธารณะ)

CREATE TABLE IF NOT EXISTS quotes (
  id              SERIAL PRIMARY KEY,
  doc_no          TEXT NOT NULL UNIQUE,                 -- QT-{สาขา 5 หลัก}-{YYYYMMDD}-{ลำดับ 3 หลัก}
  branch_code     TEXT NOT NULL,
  issue_date      DATE NOT NULL,
  status          TEXT NOT NULL DEFAULT 'draft',        -- draft / sent / deposit / won / lost
  survey_id       INTEGER REFERENCES surveys(id) ON DELETE SET NULL,  -- ลูกค้าในแอป (ใบเก่าที่ย้ายมาอาจไม่มี)
  customer_name   TEXT NOT NULL,
  total           NUMERIC(12,2) NOT NULL DEFAULT 0,
  payable         NUMERIC(12,2) NOT NULL DEFAULT 0,
  data            JSONB NOT NULL,                       -- ทั้งใบ: ลูกค้า รายการ การเงิน หมายเหตุ สำเนาบริษัท/ธนาคาร ลายเซ็น
  deposit_amount  NUMERIC(12,2),                        -- มัดจำที่รับจริง
  deposit_date    DATE,
  created_by      INTEGER REFERENCES staff(id) ON DELETE SET NULL,
  updated_by      INTEGER REFERENCES staff(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_quotes_survey ON quotes(survey_id);
CREATE INDEX IF NOT EXISTS idx_quotes_created_by ON quotes(created_by);
CREATE INDEX IF NOT EXISTS idx_quotes_issue_date ON quotes(issue_date DESC);

-- ตัวนับเลขที่ใบ ต่อวัน (ใช้ร่วมทุกสาขา) — เพิ่มแบบ atomic ด้วย INSERT ... ON CONFLICT ... RETURNING
CREATE TABLE IF NOT EXISTS quote_counters (
  counter_key  TEXT PRIMARY KEY,                        -- YYYYMMDD
  n            INTEGER NOT NULL DEFAULT 0
);

-- สาขาของพนักงาน (เซลออกใบได้เฉพาะสาขาตัวเอง) + รูปลายเซ็น (ใช้รอบลายเซ็น)
ALTER TABLE staff ADD COLUMN IF NOT EXISTS quote_branch TEXT;
ALTER TABLE staff ADD COLUMN IF NOT EXISTS signature_png TEXT;

-- ใครในทีมกำลังพิมพ์ตอบแชทไหนอยู่ (ถือว่ายังพิมพ์ถ้าส่งสัญญาณมาไม่เกิน 8 วินาที)
CREATE TABLE IF NOT EXISTS chat_typing (
  conversation_id INTEGER NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
  staff_id        INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (conversation_id, staff_id)
);

-- มัดจำของลูกค้าในแชท: ทีมเช็กเงินเข้าแล้วกดบันทึกเอง (deposit_amount ว่าง = ยังไม่มัดจำ)
ALTER TABLE chat_conversations ADD COLUMN IF NOT EXISTS deposit_amount NUMERIC(12, 2);
ALTER TABLE chat_conversations ADD COLUMN IF NOT EXISTS deposit_date DATE;
ALTER TABLE chat_conversations ADD COLUMN IF NOT EXISTS deposit_by INTEGER REFERENCES staff(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_chat_conversations_deposit ON chat_conversations(last_message_at DESC) WHERE deposit_amount IS NOT NULL;

-- ใบเสนอราคาร่างที่ข้อมูลยังไม่ครบ — ยังไม่มีเลขที่ใบ (doc_no ว่าง) ออกเลขตอนกรอกครบ
ALTER TABLE quotes ALTER COLUMN doc_no DROP NOT NULL;

-- ผู้สำรวจที่ไปด้วยกัน (นอกจากคนแรกใน assigned_staff_id) — ใช้เฉพาะงานสำรวจ
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS co_staff_ids INTEGER[] NOT NULL DEFAULT '{}';
