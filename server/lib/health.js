// เฝ้าระบบรับแชท แล้วแจ้งเตือนเจ้าของ (เด้งเข้ามือถือ + กระดิ่งในแอป) เมื่อ:
//   1) webhook รับข้อความแล้วพัง / ลายเซ็นไม่ถูก
//   2) การเชื่อม LINE / Facebook ใช้ไม่ได้ (token หมดอายุ, webhook ปิด หรือ URL ไม่ตรง)
//   3) เวลาทำงานแล้วไม่มีข้อความลูกค้า LINE เข้าเลยนานผิดปกติ
// แต่ละเรื่องแจ้งซ้ำไม่บ่อย (มีช่วงพัก) กันมือถือเด้งรัว
const { query } = require("../db/pool");
const push = require("./push");
const line = require("./line");

const GRAPH = `https://graph.facebook.com/${process.env.META_GRAPH_VERSION || "v24.0"}`;
const CHECK_EVERY_MINUTES = 30;
const WORK_HOURS = [9, 20]; // 09:00–20:00 เวลาไทย

// แจ้งเตือนเจ้าของ — key เดียวกันแจ้งได้ครั้งเดียวต่อช่วงพัก
async function alertOwner(key, message, cooldownMinutes = 60) {
  try {
    const ok = (
      await query(
        `INSERT INTO app_settings (key, value) VALUES ($1, $2::jsonb)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
           WHERE app_settings.updated_at < now() - make_interval(mins => $3)
         RETURNING key`,
        [`alert:${key}`, JSON.stringify({ message }), cooldownMinutes]
      )
    ).rows[0];
    if (!ok) return false; // เพิ่งแจ้งไป
    const owners = (await query("SELECT id FROM staff WHERE is_owner")).rows.map((r) => r.id);
    for (const id of owners) {
      await query("INSERT INTO notifications (staff_id, type, message) VALUES ($1, 'system_alert', $2)", [id, `⚠️ ${message}`]);
    }
    await push.sendToStaff(owners, { title: "⚠️ ระบบแชทมีปัญหา", body: message, url: "/chat", tag: `alert-${key}` });
    return true;
  } catch (err) {
    console.error("alertOwner failed:", err.message);
    return false;
  }
}

// ตรวจการเชื่อมต่อทุกบัญชี + ความเงียบผิดปกติ (ทำไม่เกินทุก 30 นาที ไม่ว่าจะเรียกบ่อยแค่ไหน)
async function runHealthCheck() {
  const due = (
    await query(
      `INSERT INTO app_settings (key, value) VALUES ('health:last_run', '{}'::jsonb)
       ON CONFLICT (key) DO UPDATE SET updated_at = now()
         WHERE app_settings.updated_at < now() - make_interval(mins => $1)
       RETURNING key`,
      [CHECK_EVERY_MINUTES]
    )
  ).rows[0];
  if (!due) return;

  const accounts = (await query("SELECT * FROM chat_accounts WHERE is_active ORDER BY id")).rows;
  for (const a of accounts) {
    try {
      if (a.channel === "line") {
        const ep = await line.getWebhookEndpoint(a.line_access_token);
        const expected = `/api/chat/line/webhook/${a.id}`;
        if (!ep?.active) await alertOwner(`line_off_${a.id}`, `LINE "${a.name}": webhook ถูกปิดอยู่ — ข้อความลูกค้าจะไม่เข้าแอป`, 360);
        else if (!String(ep.endpoint || "").endsWith(expected)) {
          await alertOwner(`line_url_${a.id}`, `LINE "${a.name}": ลิงก์ webhook ไม่ตรงกับแอป — ข้อความลูกค้าจะไม่เข้าแอป`, 360);
        }
      } else if (a.meta_page_token) {
        // เตือนเฉพาะ token ตาย (code 190) — error อื่น เช่น ยังไม่มีสิทธิ์อ่านข้อมูลเพจ ไม่ได้แปลว่าการรับแชทเสีย
        const res = await fetch(`${GRAPH}/me?fields=id&access_token=${encodeURIComponent(a.meta_page_token)}`);
        const body = res.ok ? null : await res.json().catch(() => ({}));
        if (body?.error?.code === 190) {
          await alertOwner(`meta_token_${a.id}`, `Facebook "${a.name}": token ของเพจหมดอายุหรือถูกยกเลิก — ต้องเชื่อมเพจใหม่ ข้อความลูกค้าจะไม่เข้าแอป`, 360);
        }
      }
    } catch (err) {
      // LINE token ใช้ไม่ได้ (401) = รับ/ส่งแชทไม่ได้แน่นอน / อื่นๆ เช่น เน็ตสะดุดชั่วคราว ไม่เตือน
      if (err.status === 401) {
        await alertOwner(`conn_${a.id}`, `LINE "${a.name}": token หมดอายุหรือถูกยกเลิก — ตอบลูกค้าจากแอปไม่ได้ ต้องใส่ token ใหม่`, 360);
      }
    }
  }

  // เงียบผิดปกติ: เวลาทำงานแล้ว ไม่มีข้อความลูกค้า LINE เข้ามาเลยนานเกินกำหนด
  const hour = Number(new Date().toLocaleString("en-GB", { timeZone: "Asia/Bangkok", hour: "2-digit", hour12: false }));
  if (hour >= WORK_HOURS[0] && hour < WORK_HOURS[1]) {
    const last = (
      await query(
        `SELECT MAX(c.last_inbound_at) AS at FROM chat_conversations c JOIN chat_accounts a ON a.id = c.account_id
         WHERE a.channel = 'line' AND a.is_active`
      )
    ).rows[0]?.at;
    // นับเฉพาะชั่วโมงทำงาน — กลางคืนไม่มีคนทักเป็นเรื่องปกติ (เดิมนับรวมกลางคืน ทำให้เตือนผิดตอนเช้า)
    const workHrs = last ? workingHoursSince(new Date(last).getTime(), Date.now()) : 0;
    if (workHrs >= SILENCE_WORK_HOURS) {
      await alertOwner(
        "line_silence",
        `ไม่มีข้อความลูกค้า LINE เข้าแอปมา ${Math.floor(workHrs)} ชม. ในเวลาทำงาน — ลองเช็กว่าใน LINE OA มีลูกค้าทักแต่ไม่เข้าแอปไหม`,
        12 * 60
      );
    }
  }
}

// ชั่วโมงที่อยู่ในเวลาทำงาน (เวลาไทย) ระหว่าง from–to — ไล่ทีละ 5 นาที, ดูย้อนหลังไม่เกิน 7 วัน
const SILENCE_WORK_HOURS = 6; // จากข้อมูลจริง 21 วัน: เงียบเกิน 4 ชม. เกิดบ่อย (8 ครั้ง) — 6 ชม. เหลือราว 1 ครั้ง/สัปดาห์
function workingHoursSince(from, to) {
  const STEP = 5 * 60 * 1000;
  let mins = 0;
  for (let t = Math.max(from, to - 7 * 86400000); t < to; t += STEP) {
    const h = new Date(t + 7 * 3600000).getUTCHours(); // ไทย = UTC+7 ไม่มีเปลี่ยนเวลา
    if (h >= WORK_HOURS[0] && h < WORK_HOURS[1]) mins += 5;
  }
  return mins / 60;
}

module.exports = { alertOwner, runHealthCheck, workingHoursSince };
