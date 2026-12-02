-- ล็อกอินผิด: เก็บไว้จำกัดการเดารหัส (ผิด 5 ครั้งใน 15 นาที = รอ 15 นาที) — ล็อกอินสำเร็จแล้วลบทิ้ง
CREATE TABLE IF NOT EXISTS login_attempts (
  id          SERIAL PRIMARY KEY,
  email       TEXT NOT NULL,
  ip          TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_login_attempts_email ON login_attempts(email, created_at);
CREATE INDEX IF NOT EXISTS idx_login_attempts_ip ON login_attempts(ip, created_at);
