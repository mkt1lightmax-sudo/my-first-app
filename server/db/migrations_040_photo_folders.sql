-- รูปหน้างาน: โฟลเดอร์แยกตามลูกค้า + รูปจากกล้องในแอป (มี time stamp ในรูปแล้ว) — ไม่เกี่ยวกับฟอร์มภาคผนวก ข
CREATE TABLE IF NOT EXISTS photo_folders (
  id SERIAL PRIMARY KEY,
  survey_id INTEGER UNIQUE REFERENCES surveys(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  created_by INTEGER REFERENCES staff(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS folder_photos (
  id SERIAL PRIMARY KEY,
  folder_id INTEGER NOT NULL REFERENCES photo_folders(id) ON DELETE CASCADE,
  client_key TEXT NOT NULL UNIQUE,
  path TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  taken_at TIMESTAMPTZ NOT NULL,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  created_by INTEGER REFERENCES staff(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_folder_photos_folder ON folder_photos(folder_id, taken_at);
