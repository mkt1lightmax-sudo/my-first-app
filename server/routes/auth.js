const express = require("express");
const bcrypt = require("bcryptjs");
const { query } = require("../db/pool");
const { signToken, COOKIE_NAME, COOKIE_OPTIONS } = require("../lib/jwt");
const { requireAuth } = require("../middleware/auth");

const router = express.Router();

// จำการล็อกอิน 90 วัน (ต่ออายุอัตโนมัติเมื่อใช้งาน) — ตั้งค่าที่ lib/jwt.js
const cookieOptions = COOKIE_OPTIONS;

// กันเดารหัส: อีเมลเดียวกันผิด 5 ครั้งใน 15 นาที หรือเครื่องเดียวกัน (IP) ผิด 20 ครั้ง → รอ 15 นาที
const MAX_FAILS_PER_EMAIL = 5;
const MAX_FAILS_PER_IP = 20;
const LOCK_MINUTES = 15;
const clientIp = (req) => String(req.get("x-forwarded-for") || req.ip || "").split(",")[0].trim() || null;

router.post("/login", async (req, res) => {
  const { password } = req.body;
  const email = String(req.body?.email || "").trim();
  if (!email || !password) {
    return res.status(400).json({ ok: false, error: "email and password are required" });
  }
  const emailKey = email.toLowerCase();
  const ip = clientIp(req);

  const fails = (
    await query(
      `SELECT COUNT(*) FILTER (WHERE email = $1)::int AS by_email, COUNT(*) FILTER (WHERE ip = $2)::int AS by_ip
       FROM login_attempts WHERE created_at > now() - make_interval(mins => $3) AND (email = $1 OR ip = $2)`,
      [emailKey, ip, LOCK_MINUTES]
    )
  ).rows[0];
  if (fails.by_email >= MAX_FAILS_PER_EMAIL || fails.by_ip >= MAX_FAILS_PER_IP) {
    return res.status(429).json({ ok: false, error: `ใส่รหัสผิดหลายครั้งเกินไป กรุณารอ ${LOCK_MINUTES} นาทีแล้วลองใหม่` });
  }
  const recordFail = async () => {
    await query("INSERT INTO login_attempts (email, ip) VALUES ($1, $2)", [emailKey, ip]);
    await query("DELETE FROM login_attempts WHERE created_at < now() - interval '1 day'");
  };

  const result = await query("SELECT id, name, email, password_hash, role, is_owner FROM staff WHERE email = $1", [email]);
  const staff = result.rows[0];
  if (!staff) {
    await recordFail();
    return res.status(401).json({ ok: false, error: "invalid email or password" });
  }

  const passwordMatches = await bcrypt.compare(password, staff.password_hash);
  if (!passwordMatches) {
    await recordFail();
    return res.status(401).json({ ok: false, error: "invalid email or password" });
  }
  await query("DELETE FROM login_attempts WHERE email = $1", [emailKey]);

  const token = signToken({ id: staff.id, name: staff.name, email: staff.email, role: staff.role });
  res.cookie(COOKIE_NAME, token, cookieOptions);
  res.json({
    ok: true,
    staff: { id: staff.id, name: staff.name, email: staff.email, role: staff.role, is_owner: staff.is_owner },
  });
});

router.post("/logout", (req, res) => {
  res.clearCookie(COOKIE_NAME, cookieOptions);
  res.json({ ok: true });
});

router.get("/me", requireAuth, (req, res) => {
  res.json({ ok: true, staff: req.staff });
});

module.exports = router;
// ใช้ร่วมกับ routes อื่นที่ต้องออก cookie ล็อกอินใหม่ (เช่น เปลี่ยนรหัสผ่านตัวเอง)
module.exports.cookieOptions = cookieOptions;
