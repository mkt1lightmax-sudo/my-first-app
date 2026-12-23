const crypto = require("crypto");
const express = require("express");
const { query } = require("../db/pool");
const { requireAuth } = require("../middleware/auth");
const { can, requirePermission, requireOwner } = require("../lib/permissions");

// เซลล์เห็นเฉพาะแชทที่ตัวเองดูแล + ที่ยังไม่มีคนดูแล
// รวมคนที่ฉันรับฝากงานวันนี้ (ฝากงานระหว่างหยุด)
const myIds = (staff) => [staff.id, ...(staff.coveringIds || [])];

function canSeeConvo(staff, convo) {
  return (
    can(staff, "chat.viewAll") ||
    myIds(staff).includes(convo.assigned_staff_id) ||
    (convo.assigned_staff_id === null && can(staff, "chat.seeUnassigned"))
  );
}

// เปิดอ่านได้: แชทที่ดูแลได้ตามปกติ + แชทที่มัดจำแล้ว (ทุกคนที่เข้าหน้าแชทได้ ดูได้อย่างเดียว)
const canReadConvo = (staff, convo) => canSeeConvo(staff, convo) || convo.deposit_amount != null;

// เงื่อนไข SQL ของแชทที่คนนี้เห็น (ใช้คู่กับ $n ที่เป็น id ของคนนี้) — ผู้สำรวจเห็นเฉพาะที่มอบหมายให้ตัวเอง
function visibleScope(staff, col, placeholder) {
  if (can(staff, "chat.viewAll")) return null;
  // แชทของคนที่ฉันรับฝาก (เลขรหัสพนักงานล้วน จึงใส่ใน SQL ตรงๆ ได้อย่างปลอดภัย)
  const cover = (staff.coveringIds || []).map(Number).filter(Number.isInteger);
  const mine = cover.length ? `(${col} = ${placeholder} OR ${col} IN (${cover.join(",")}))` : `${col} = ${placeholder}`;
  return can(staff, "chat.seeUnassigned") ? `(${col} IS NULL OR ${mine})` : mine;
}
const NOT_YOURS = { ok: false, error: "แชทนี้มีพนักงานคนอื่นดูแลอยู่" };
const TYPING_TTL = "8 seconds";
const line = require("../lib/line");
const meta = require("../lib/meta");
const accountsRouter = require("./chatAccounts");
const reportsRouter = require("./chatReports");
const push = require("../lib/push");
const lineStickers = require("../lib/lineStickers");

const router = express.Router();

// จัดการบัญชี LINE OA / เพจ / IG (หลายบัญชี)
router.use("/accounts", accountsRouter);
// รายงานยอดขายจากแชท
router.use("/reports", reportsRouter);
// สติกเกอร์ร้าน (รูปมาสคอต) สำหรับแชท Facebook / Instagram
router.use("/shop-stickers", require("./shopStickers"));

// reply token ของ LINE ใช้ได้ไม่นาน — เผื่อเวลาไว้ให้ปลอดภัย
// บันทึกภายในของ Meta Business Suite (ลูกค้าไม่เห็น) เช่น "Lead stage set to Qualified" — ไม่ใช้เป็นข้อความล่าสุดของแชท
const META_NOTE = /^(Auto-label added:|Lead stage set to|Order status marked|Messenger automatically created a transfer request)/i;

const REPLY_TOKEN_MAX_AGE_MS = 50 * 1000;

// LINE ส่ง quoteToken ของข้อความที่เราเพิ่งส่งกลับมาด้วย — พักไว้ตาม message id แล้วให้ saveOutgoing เก็บลง meta
// (ทำให้ "ตอบกลับ" ข้อความของเราเองได้)
const sentQuoteTokens = new Map();
function rememberSent(r) {
  const sent = r?.sentMessages?.[0];
  if (sent?.id && sent.quoteToken) {
    sentQuoteTokens.set(String(sent.id), sent.quoteToken);
    if (sentQuoteTokens.size > 200) sentQuoteTokens.delete(sentQuoteTokens.keys().next().value);
  }
  return sent?.id || null;
}

function getAccount(id) {
  return query("SELECT * FROM chat_accounts WHERE id = $1", [id]).then((r) => r.rows[0]);
}

// บันทึกการเข้ามาของ LINE webhook 50 ครั้งล่าสุด (ไว้ไล่ปัญหาข้อความหาย) — เก็บเวลา ชนิด และผล ไม่เก็บเนื้อหาข้อความ
// ดูได้ที่ตาราง app_settings key = 'line_webhook_log'
const health = require("../lib/health");

async function logLineWebhook(entry) {
  try {
    await query(
      `INSERT INTO app_settings (key, value) VALUES ('line_webhook_log', jsonb_build_array($1::jsonb))
       ON CONFLICT (key) DO UPDATE SET
         value = (SELECT jsonb_agg(x) FROM (SELECT x FROM jsonb_array_elements(jsonb_build_array($1::jsonb) || app_settings.value) x LIMIT 50) t),
         updated_at = now()`,
      [JSON.stringify({ at: new Date().toISOString(), ...entry })]
    );
  } catch (err) {
    console.error("line webhook log failed:", err.message);
  }
}

// ---------- LINE webhook: แต่ละ OA มี URL ของตัวเอง /line/webhook/<ไอดีบัญชี> ----------
router.post("/line/webhook/:accountId", async (req, res) => {
  const accountId = Number(req.params.accountId) || 0;
  const account = await getAccount(accountId);
  if (!account || account.channel !== "line" || !account.is_active) {
    await logLineWebhook({ accountId, result: "account not found / inactive" });
    return res.status(404).json({ ok: false, error: "account not found" });
  }
  if (!line.verifySignature(account.line_channel_secret, req.rawBody, req.get("x-line-signature"))) {
    await logLineWebhook({ accountId, result: "invalid signature" });
    await health.alertOwner(`line_sig_${accountId}`, `LINE "${account.name}": ข้อความเข้ามาแต่ลายเซ็นไม่ถูกต้อง (channel secret เปลี่ยน?) — ข้อความลูกค้าอาจไม่เข้าแอป`, 60);
    return res.status(401).json({ ok: false, error: "invalid signature" });
  }

  const events = [];
  for (const event of req.body?.events || []) {
    const info = {
      type: event.type,
      source: event.source?.type,
      hasUserId: Boolean(event.source?.userId),
      messageType: event.message?.type,
      redelivery: Boolean(event.deliveryContext?.isRedelivery),
    };
    try {
      info.result = await handleLineEvent(account, event);
    } catch (err) {
      console.error("LINE event error:", err);
      info.result = `error: ${String(err.message || err).slice(0, 200)}`;
    }
    events.push(info);
  }
  await logLineWebhook({ accountId, account: account.name, events });
  const failed = events.filter((e) => String(e.result || "").startsWith("error"));
  if (failed.length) {
    await health.alertOwner(`line_err_${accountId}`, `LINE "${account.name}": รับข้อความลูกค้าไม่สำเร็จ ${failed.length} ข้อความ (${failed[0].result.slice(7, 80)})`, 60);
  }
  res.json({ ok: true });
});

async function handleLineEvent(account, event) {
  const userId = event.source?.userId;
  if (event.type !== "message") return "ignored (not a message)";
  if (!userId) return "ignored (no userId)";

  await recordMessage({
    account,
    userId,
    getProfile: () => line.getProfile(account.line_access_token, userId),
    direction: "in",
    type: event.message.type,
    text: line.messageToText(event.message),
    meta: line.messageMeta(event.message),
    externalId: event.message.id,
    at: new Date(event.timestamp || Date.now()),
    replyToken: event.replyToken || null,
  });
  return "saved";
}

// ---------- Meta webhook (Messenger + Instagram ทุกเพจใช้ URL เดียวกัน) ----------
// Meta เรียก GET ครั้งแรกตอนตั้งค่า เพื่อยืนยันว่า URL นี้เป็นของเรา
router.get("/meta/webhook", (req, res) => {
  const verifyToken = process.env.META_VERIFY_TOKEN;
  if (verifyToken && req.query["hub.mode"] === "subscribe" && req.query["hub.verify_token"] === verifyToken) {
    return res.status(200).send(String(req.query["hub.challenge"] ?? ""));
  }
  res.status(403).send("forbidden");
});

// บันทึกการเข้ามาของ Meta webhook 30 ครั้งล่าสุด (ไว้ไล่ปัญหา) — เก็บแค่เวลา ไอดี และผลการตรวจ ไม่เก็บเนื้อหาข้อความ
async function logMetaWebhook(entry) {
  try {
    await query(
      `INSERT INTO app_settings (key, value) VALUES ('meta_webhook_log', jsonb_build_array($1::jsonb))
       ON CONFLICT (key) DO UPDATE SET
         value = (SELECT jsonb_agg(x) FROM (SELECT x FROM jsonb_array_elements(jsonb_build_array($1::jsonb) || app_settings.value) x LIMIT 30) t),
         updated_at = now()`,
      [JSON.stringify({ at: new Date().toISOString(), ...entry })]
    );
  } catch (err) {
    console.error("meta webhook log failed:", err.message);
  }
}

router.post("/meta/webhook", async (req, res) => {
  const sigOk = meta.verifySignature(req.rawBody, req.get("x-hub-signature-256"));
  const summary = {
    sigOk,
    hasSecret: Boolean(process.env.META_APP_SECRET),
    hasSigHeader: Boolean(req.get("x-hub-signature-256")),
    object: req.body?.object ?? null,
    entries: (req.body?.entry || []).map((e) => {
      const kind = (m) =>
        m.message ? (m.message.is_echo ? "echo" : "message") : Object.keys(m).filter((k) => !["sender", "recipient", "timestamp"].includes(k))[0] || "other";
      return {
        id: String(e.id),
        messaging: (e.messaging || []).map(kind),
        standby: (e.standby || []).map(kind),
        changes: (e.changes || []).map((c) => c.field),
      };
    }),
  };
  if (!sigOk) {
    await logMetaWebhook({ ...summary, result: "invalid signature" });
    return res.status(401).json({ ok: false, error: "invalid signature" });
  }

  const matched = [];
  const toSync = new Map();
  const channel = req.body?.object === "instagram" ? "instagram" : req.body?.object === "page" ? "messenger" : null;
  if (channel) {
    for (const entry of req.body.entry || []) {
      // entry.id = ไอดีเพจ (Messenger) หรือไอดี IG (Instagram) — ใช้หาว่าเป็นบัญชีไหนของเรา
      const column = channel === "instagram" ? "meta_ig_id" : "meta_page_id";
      const account = (
        await query(`SELECT * FROM chat_accounts WHERE channel = $1 AND ${column} = $2 AND is_active`, [channel, String(entry.id)])
      ).rows[0];
      matched.push(account ? account.id : null);
      if (!account) continue;

      // messaging = แอปเราเป็นผู้รับหลัก / standby = มีโปรแกรมอื่นเป็นผู้รับหลักของเพจ (เราเห็นข้อความแต่ตอบอาจไม่ได้)
      for (const event of [...(entry.messaging || []), ...(entry.standby || [])]) {
        try {
          await handleMetaEvent(account, event);
          // ลูกค้าทักมา → รอให้เพจตอบอัตโนมัติก่อน แล้วค่อยดึงประวัติมาเติม
          if (channel === "messenger" && event.message && !event.message.is_echo && event.sender?.id) {
            toSync.set(`${account.id}:${event.sender.id}`, { account, userId: String(event.sender.id) });
          }
        } catch (err) {
          console.error("Meta event error:", err);
          summary.error = String(err.message).slice(0, 200);
        }
      }
    }
  }
  if (toSync.size) {
    await new Promise((r) => setTimeout(r, 3000));
    for (const { account, userId } of toSync.values()) {
      const convo = (
        await query("SELECT id, external_user_id FROM chat_conversations WHERE account_id = $1 AND external_user_id = $2", [account.id, userId])
      ).rows[0];
      if (convo) await syncMetaHistory(account, convo, { minGapMs: 2000 }).catch(() => {});
    }
  }
  await logMetaWebhook({ ...summary, matchedAccounts: matched, result: channel ? "processed" : "ignored object" });
  res.json({ ok: true });
});

async function handleMetaEvent(account, event) {
  // ลูกค้าอ่านข้อความแล้ว — Messenger ส่ง watermark (อ่านถึงเวลานี้), IG ส่ง mid ของข้อความที่อ่าน
  if (event.read && event.sender?.id) {
    let readAt = event.read.watermark ? new Date(Number(event.read.watermark)) : null;
    if (!readAt && event.read.mid) {
      const r = await query("SELECT created_at FROM chat_messages WHERE external_message_id = $1", [String(event.read.mid)]);
      readAt = r.rows[0]?.created_at || new Date(event.timestamp || Date.now());
    }
    if (readAt) {
      await query(
        `UPDATE chat_conversations SET customer_read_at = GREATEST(COALESCE(customer_read_at, $3), $3)
         WHERE account_id = $1 AND external_user_id = $2`,
        [account.id, String(event.sender.id), readAt]
      );
    }
    return;
  }
  const message = event.message;
  if (!message || !message.mid) return;
  // is_echo = ข้อความที่เพจส่งออกไป (จากแอปเรา หรือจาก Meta Business Suite) — ลูกค้าคือฝั่งผู้รับ
  const isEcho = Boolean(message.is_echo);
  const userId = isEcho ? event.recipient?.id : event.sender?.id;
  if (!userId) return;

  await recordMessage({
    account,
    userId,
    getProfile: () => meta.getProfile(account.meta_page_token, account.channel, userId),
    direction: isEcho ? "out" : "in",
    type: message.text ? "text" : message.attachments?.[0]?.type || "unknown",
    text: meta.messageToText(message),
    meta: meta.messageMeta(message),
    externalId: message.mid,
    at: new Date(event.timestamp || Date.now()),
  });
}

// เติมข้อความที่ webhook ไม่ส่งมา (ข้อความตอบอัตโนมัติของเพจ) จากประวัติแชทของ Facebook
// เฉพาะ Messenger · ข้อความที่มีอยู่แล้วจะถูกข้าม (เทียบด้วย message id) · ไม่แจ้งเตือน
const lastHistorySync = new Map(); // conversationId → เวลาที่ sync ล่าสุด (กันเรียก Facebook ถี่เกินไป)
async function syncMetaHistory(account, convo, { minGapMs = 60000 } = {}) {
  if (account?.channel !== "messenger" || !account.meta_page_token || !convo?.external_user_id) return 0;
  const last = lastHistorySync.get(convo.id) || 0;
  if (Date.now() - last < minGapMs) return 0;
  lastHistorySync.set(convo.id, Date.now());

  let items;
  try {
    items = await meta.getRecentMessages(account.meta_page_token, convo.external_user_id);
  } catch (err) {
    console.error("history sync failed:", err.message);
    return 0;
  }
  let added = 0;
  let newest = null;
  for (const m of items) {
    if (!m.id) continue;
    const text = String(m.message || "").trim();
    if (/replied to an ad\.?$/i.test(text)) continue; // ข้อความระบบ "xxx replied to an ad"
    const inbound = String(m.from?.id) === String(convo.external_user_id);
    const att = m.attachments?.data?.[0];
    let type = "text";
    let body = text;
    let msgMeta = {};
    if (!text && m.sticker) {
      type = "sticker";
      body = "[สติกเกอร์]";
      msgMeta = { url: m.sticker };
    } else if (!text && att?.image_data) {
      type = "image";
      body = "[รูปภาพ]";
      msgMeta = { url: att.image_data.url };
    } else if (!text && att) {
      type = "file";
      body = att.name ? `[ไฟล์] ${att.name}` : "[ไฟล์]";
      msgMeta = { url: att.file_url || null, title: att.name || null };
    } else if (!text) continue;
    if (!inbound) msgMeta.auto = true; // ข้อความที่เพจตอบเอง ไม่ได้ส่งจากแอปเรา
    msgMeta.synced = true;
    const at = new Date(m.created_time);
    const r = await query(
      `INSERT INTO chat_messages (conversation_id, direction, message_type, text, meta, external_message_id, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING RETURNING id`,
      [convo.id, inbound ? "in" : "out", type, body, JSON.stringify(msgMeta), m.id, at]
    );
    if (r.rows[0]) {
      added++;
      const note = !inbound && META_NOTE.test(String(body).trim());
      if (!note && (!newest || at > newest.at)) newest = { at, body, dir: inbound ? "in" : "out" };
    }
  }
  if (newest) {
    await query(
      `UPDATE chat_conversations SET last_message_preview = $2, last_message_at = $3, last_message_direction = $4
       WHERE id = $1 AND (last_message_at IS NULL OR last_message_at < $3)`,
      [convo.id, newest.body, newest.at, newest.dir]
    );
  }
  return added;
}

// สำเนาสั้นๆ ของข้อความที่ถูกตอบกลับ (แสดงในกล่องอ้างอิง)
function replySnapshot(m) {
  return { id: m.id, direction: m.direction, type: m.message_type, text: String(m.text || "").slice(0, 120) };
}

// ข้อความที่พนักงานเลือก "ตอบกลับ" — ต้องอยู่ในห้องแชทเดียวกัน
async function loadReplyTarget(convo, replyToId) {
  if (!replyToId) return null;
  return (
    await query("SELECT id, direction, message_type, text, meta, external_message_id FROM chat_messages WHERE id = $1 AND conversation_id = $2", [
      Number(replyToId),
      convo.id,
    ])
  ).rows[0] || null;
}

// บันทึกข้อความเข้าฐานข้อมูล (ใช้ร่วมกันทุกช่องทาง) — ข้อความซ้ำจะถูกข้าม
async function recordMessage({ account, userId, getProfile, direction, type, text, meta: msgMeta = null, externalId, at, replyToken = null }) {
  let convo = (
    await query("SELECT id, display_name FROM chat_conversations WHERE account_id = $1 AND external_user_id = $2", [account.id, userId])
  ).rows[0];

  if (!convo || !convo.display_name) {
    const profile = await getProfile();
    convo = (
      await query(
        `INSERT INTO chat_conversations (account_id, channel, external_user_id, display_name, picture_url)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (account_id, external_user_id)
         DO UPDATE SET display_name = COALESCE(EXCLUDED.display_name, chat_conversations.display_name),
                       picture_url  = COALESCE(EXCLUDED.picture_url, chat_conversations.picture_url)
         RETURNING id`,
        [account.id, account.channel, userId, profile?.displayName || null, profile?.pictureUrl || null]
      )
    ).rows[0];
  }

  // ข้อความนี้ตอบกลับข้อความไหน → เก็บสำเนาสั้นๆ ไว้แสดงกล่องอ้างอิง
  const quotedExternal = msgMeta?.quotedMessageId || msgMeta?.replyToMid;
  if (quotedExternal) {
    const q = (
      await query("SELECT id, direction, message_type, text FROM chat_messages WHERE conversation_id = $1 AND external_message_id = $2", [
        convo.id,
        String(quotedExternal),
      ])
    ).rows[0];
    if (q) msgMeta = { ...msgMeta, replyTo: replySnapshot(q) };
  }

  const inserted = await query(
    `INSERT INTO chat_messages (conversation_id, direction, message_type, text, meta, external_message_id, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT DO NOTHING RETURNING id`,
    [convo.id, direction, type, text, msgMeta ? JSON.stringify(msgMeta) : null, externalId, at]
  );
  if (!inserted.rows[0]) return; // ส่งซ้ำ หรือเป็นข้อความที่แอปเราส่งเองและบันทึกไว้แล้ว

  if (direction === "in") {
    // ลูกค้าทักมา = ยังไม่ได้ตอบ; ถ้าทิกเก็ตปิดอยู่จะเปิดขึ้นใหม่อัตโนมัติ
    const before = (await query("SELECT status FROM chat_conversations WHERE id = $1", [convo.id])).rows[0];
    await query(
      `UPDATE chat_conversations
       SET last_message_preview = $2, last_message_at = $3, last_inbound_at = $3, unread_count = unread_count + 1,
           last_message_direction = 'in', status = 'open', closed_at = NULL, closed_by_staff_id = NULL,
           ticket_seq = ticket_seq + CASE WHEN status = 'closed' THEN 1 ELSE 0 END,
           reply_token = $4, reply_token_at = CASE WHEN $4::text IS NULL THEN NULL ELSE now() END
       WHERE id = $1`,
      [convo.id, text, at, replyToken]
    );
    if (before?.status === "closed") await addSystemMessage(convo.id, "ลูกค้าทักมาใหม่ — เปิดทิกเก็ตใหม่อัตโนมัติ");
    await notifyNewMessage(convo.id, account, text);
  } else {
    await query(
      "UPDATE chat_conversations SET last_message_preview = $2, last_message_at = $3, last_message_direction = 'out' WHERE id = $1",
      [convo.id, text, at]
    );
  }
}

// แจ้งเตือนเด้งเมื่อลูกค้าทักมา:
//   มีผู้ดูแลแล้ว → แจ้งเฉพาะผู้ดูแล / ยังไม่มีผู้ดูแล → แจ้งเจ้าของ แอดมิน และเซลล์ทุกคน
// สแปมไม่แจ้งเตือน
async function notifyNewMessage(conversationId, account, text) {
  const c = (
    await query("SELECT id, display_name, assigned_staff_id, is_spam FROM chat_conversations WHERE id = $1", [conversationId])
  ).rows[0];
  if (!c || c.is_spam) return;
  const recipients = c.assigned_staff_id
    ? [
        c.assigned_staff_id,
        // คนที่รับฝากงานของผู้ดูแลวันนี้ ได้แจ้งเตือนด้วย
        ...(
          await query(
            "SELECT cover_staff_id FROM staff_time_off WHERE staff_id = $1 AND cover_staff_id IS NOT NULL AND off_date = (now() AT TIME ZONE 'Asia/Bangkok')::date",
            [c.assigned_staff_id]
          )
        ).rows.map((r) => r.cover_staff_id),
      ]
    : (await query("SELECT id FROM staff WHERE is_owner OR role IN ('admin', 'assistant', 'sales')")).rows.map((r) => r.id);
  const preview = String(text || "").replace(/\s+/g, " ").slice(0, 120);
  await push.sendToStaff(recipients, {
    title: `💬 ${c.display_name || "ลูกค้า"} · ${account.name}`,
    body: preview || "ส่งข้อความใหม่",
    url: `/chat/${c.id}`,
    tag: `chat-${c.id}`, // ข้อความรัวๆ จากลูกค้าคนเดียวกัน แสดงเป็นแจ้งเตือนเดียว
  });
}

// ข้อความระบบในแชท เช่น "ปิดทิกเก็ตโดย ..." (แสดงตรงกลาง ลูกค้าไม่เห็น)
function addSystemMessage(conversationId, text) {
  return query("INSERT INTO chat_messages (conversation_id, direction, message_type, text) VALUES ($1, 'system', 'system', $2)", [
    conversationId,
    text,
  ]);
}

// ---------- API สำหรับหน้าแชทในแอป (ต้องล็อกอิน) ----------
const PRESET_TAGS = ["ลูกค้าใหม่", "สนใจ", "รอใบเสนอราคา", "นัดสำรวจแล้ว", "ปิดการขาย", "ไม่สนใจ"];

// staffId มาจากฐานข้อมูล (ตัวเลขเสมอ) — แปลงเป็น Number อีกชั้นกันพลาด
const convoFrom = (staffId) => `chat_conversations c
  LEFT JOIN staff s ON s.id = c.assigned_staff_id
  LEFT JOIN staff cs ON cs.id = c.closed_by_staff_id
  LEFT JOIN chat_accounts a ON a.id = c.account_id
  LEFT JOIN chat_follows f ON f.conversation_id = c.id AND f.staff_id = ${Number(staffId) || 0}
  LEFT JOIN chat_deals d ON d.conversation_id = c.id AND d.ticket_seq = c.ticket_seq`;

const CONVO_COLUMNS = `c.id, c.channel, c.account_id, a.name AS account_name, c.display_name, c.picture_url,
  c.last_message_preview, c.last_message_at, c.last_inbound_at, c.unread_count, c.last_message_direction,
  c.status, c.closed_at, cs.name AS closed_by_name, c.is_spam, (f.staff_id IS NOT NULL) AS followed,
  c.assigned_staff_id, s.name AS assigned_staff_name, c.tags,
  c.ticket_seq, d.amount::float AS deal_amount, d.outcome AS deal_outcome, d.note AS deal_note,
  c.deposit_amount::float AS deposit_amount, c.deposit_date::text AS deposit_date,
  (SELECT name FROM staff WHERE id = c.deposit_by) AS deposit_by_name,
  c.customer_read_at, c.customer_phone, c.customer_address, c.customer_note, c.customer_line_id, c.customer_info_updated_at,
  (SELECT name FROM staff WHERE id = c.customer_info_updated_by) AS customer_info_updated_by_name`;

function selectConvo(id, staffId) {
  return query(`SELECT ${CONVO_COLUMNS} FROM ${convoFrom(staffId)} WHERE c.id = $1`, [id]).then((r) => r.rows[0]);
}

// ---------- รหัสเวอร์ชัน: เปลี่ยน = มีอะไรใหม่ หน้าเว็บค่อยโหลดชุดเต็ม ----------
// xmin = เลขรายการที่แก้แถวนั้นล่าสุด (Postgres เปลี่ยนให้เองทุกครั้งที่แถวถูกแก้) จึงไม่ต้องไล่แก้ทุกจุดที่บันทึกแชท
const rowHash = (key, table) => `(SELECT sum(hashtextextended(${key} || ':' || xmin::text, 0)) FROM ${table})`;
const LIST_VERSION = `md5(concat_ws('|',
  ${rowHash("id", "chat_conversations")}, ${rowHash("id", "chat_deals")}, ${rowHash("staff_id || ':' || conversation_id", "chat_follows")},
  (SELECT string_agg(concat_ws(':', id, name, role), ',' ORDER BY id) FROM staff)))`;

// ไม่นับ unread_count เพราะการเปิดอ่านเองก็เปลี่ยนค่านี้ (จะโหลดซ้ำโดยไม่จำเป็น)
async function threadVersion(convo) {
  const m = (
    await query(
      "SELECT count(*) AS n, sum(hashtextextended(id || ':' || xmin::text, 0)) AS h FROM chat_messages WHERE conversation_id = $1",
      [convo.id]
    )
  ).rows[0];
  return crypto.createHash("sha1").update(JSON.stringify([{ ...convo, unread_count: 0 }, m.n, m.h])).digest("hex");
}

// รายการแชท (ทิกเก็ต) — ตัวกรองทั้งหมดเป็น query string:
//   view=mine|all|closed|deposit  (deposit = มัดจำแล้ว เห็นของทุกคน ทั้งที่เปิดและปิด; ค่าเริ่มต้น all = ทิกเก็ตที่เปิดอยู่ทั้งหมด)
//   read=unread|read   replied=yes|no   sort=new|old   q=คำค้น   followed=1   spam=1
//   tag=ชื่อป้าย   account=ไอดีบัญชี   filter=unassigned
//   keep=1,2,3  แชทที่หน้าจอโชว์ค้างอยู่ — ตัวที่หลุดจากตัวกรองแล้ว (เช่น เพิ่งปิด) ส่งกลับใน kept (เฉพาะที่มีสิทธิ์เห็น)
router.get("/conversations", requireAuth, requirePermission("chat.view"), async (req, res) => {
  const q = req.query;
  const where = [];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replaceAll("?", `$${params.length}`));
  };
  const vis = visibleScope(req.staff, "c.assigned_staff_id", "?");
  if (vis && q.view !== "deposit") add(vis, req.staff.id);

  where.push(q.spam === "1" ? "c.is_spam" : "NOT c.is_spam");
  if (q.view === "deposit") where.push("c.deposit_amount IS NOT NULL");
  else if (q.view === "closed") where.push("c.status = 'closed'");
  else where.push("c.status = 'open'");
  if (q.view === "mine") add("c.assigned_staff_id = ?", req.staff.id);
  if (q.filter === "unassigned") where.push("c.assigned_staff_id IS NULL");
  if (q.read === "unread") where.push("c.unread_count > 0");
  if (q.read === "read") where.push("c.unread_count = 0");
  if (q.replied === "no") where.push("c.last_message_direction = 'in'");
  if (q.replied === "yes") where.push("c.last_message_direction = 'out'");
  if (q.followed === "1") where.push("f.staff_id IS NOT NULL");
  if (q.account) add("c.account_id = ?", Number(q.account));
  // ดูตามผู้ดูแล (เซล) — เฉพาะเจ้าของ / แอดมิน / ผู้ช่วยแอดมิน
  if (q.assignees && can(req.staff, "chat.assignOthers")) {
    const ids = String(q.assignees).split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0);
    if (ids.length) add("c.assigned_staff_id = ANY(?)", ids);
  }
  if (q.tag) add("? = ANY(c.tags)", String(q.tag));
  if (q.q && String(q.q).trim()) {
    // ค้นจากชื่อลูกค้า เบอร์โทร ที่อยู่ โน้ต หรือข้อความในแชท
    add(
      `(c.display_name ILIKE ? OR c.customer_phone ILIKE ? OR c.customer_address ILIKE ? OR c.customer_note ILIKE ? OR c.customer_line_id ILIKE ?
        OR EXISTS (SELECT 1 FROM chat_messages m WHERE m.conversation_id = c.id AND m.text ILIKE ?))`,
      `%${String(q.q).trim().replace(/[%_\\]/g, "\\$&")}%`
    );
  }

  const version = (await query(`SELECT ${LIST_VERSION} AS v`)).rows[0].v; // ต้องอ่านก่อนข้อมูล กันพลาดของที่เข้ามาระหว่างโหลด
  const order = q.sort === "old" ? "ASC" : "DESC";
  const result = await query(
    `SELECT ${CONVO_COLUMNS} FROM ${convoFrom(req.staff.id)}
     WHERE ${where.join(" AND ")}
     ORDER BY c.last_message_at ${order} NULLS LAST LIMIT 200`,
    params
  );

  let kept = [];
  if (q.keep) {
    const have = new Set(result.rows.map((c) => c.id));
    const missing = String(q.keep).split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0 && !have.has(n)).slice(0, 400);
    if (missing.length) {
      const scopeKept = visibleScope(req.staff, "c.assigned_staff_id", "$2");
      const deposit = q.view === "deposit";
      kept = (
        await query(
          `SELECT ${CONVO_COLUMNS} FROM ${convoFrom(req.staff.id)}
           WHERE c.id = ANY($1) AND ${q.spam === "1" ? "c.is_spam" : "NOT c.is_spam"}
           ${deposit ? "AND c.deposit_amount IS NOT NULL" : scopeKept ? `AND ${scopeKept}` : ""}`,
          !deposit && scopeKept ? [missing, req.staff.id] : [missing]
        )
      ).rows;
    }
  }

  // ตัวเลขบนแท็บ: ทิกเก็ตเปิดของฉัน / ทิกเก็ตเปิดทั้งหมดที่ฉันเห็น / ยังไม่อ่าน
  const scopeSql = visibleScope(req.staff, "assigned_staff_id", "$1");
  const scope = scopeSql ? `AND ${scopeSql}` : "";
  const counts = (
    await query(
      `SELECT COUNT(*) FILTER (WHERE assigned_staff_id = $1)::int AS mine,
              COUNT(*)::int AS open,
              COUNT(*) FILTER (WHERE unread_count > 0)::int AS unread,
              (SELECT COUNT(*)::int FROM chat_conversations WHERE deposit_amount IS NOT NULL AND NOT is_spam) AS deposit
       FROM chat_conversations WHERE status = 'open' AND NOT is_spam ${scope}`,
      [req.staff.id]
    )
  ).rows[0];

  // จำนวนแชทที่เปิดอยู่ของแต่ละผู้ดูแล (ใช้กับปุ่มกรองตามเซล)
  let byAssignee = [];
  let unassignedCount = null;
  if (can(req.staff, "chat.assignOthers")) {
    // พนักงานที่รับแชทได้ทุกคน (รวมคนที่ยังไม่มีแชท) + แชทเปิดอยู่ + ค้างตอบ (ข้อความล่าสุดเป็นของลูกค้า)
    byAssignee = (
      await query(
        `SELECT s.id, s.name,
                COUNT(c.id)::int AS count,
                COUNT(c.id) FILTER (WHERE c.last_message_direction = 'in')::int AS pending
         FROM staff s
         LEFT JOIN chat_conversations c ON c.assigned_staff_id = s.id AND c.status = 'open' AND NOT c.is_spam
         WHERE s.role IN ('admin', 'assistant', 'sales') OR s.is_owner OR c.id IS NOT NULL
         GROUP BY s.id, s.name ORDER BY count DESC, pending DESC, s.name`
      )
    ).rows;
    const un = (
      await query(
        `SELECT COUNT(*)::int AS count, COUNT(*) FILTER (WHERE last_message_direction = 'in')::int AS pending
         FROM chat_conversations WHERE status = 'open' AND NOT is_spam AND assigned_staff_id IS NULL`
      )
    ).rows[0];
    unassignedCount = un;
  }

  // คนอื่นในทีมที่กำลังพิมพ์ตอบแชทในรายการนี้อยู่ — { [conversationId]: "Boom" }
  const typing = {};
  const ids = [...result.rows, ...kept].map((c) => c.id);
  if (ids.length) {
    const t = await query(
      `SELECT t.conversation_id AS id, string_agg(s.name, ', ' ORDER BY s.name) AS names
       FROM chat_typing t JOIN staff s ON s.id = t.staff_id
       WHERE t.conversation_id = ANY($1) AND t.staff_id <> $2 AND t.at > now() - interval '${TYPING_TTL}'
       GROUP BY t.conversation_id`,
      [ids, req.staff.id]
    );
    for (const r of t.rows) typing[r.id] = r.names;
  }

  res.json({ ok: true, version, conversations: result.rows, kept, counts, byAssignee, unassignedCount, typing });
});

// ---------- การจัดการทิกเก็ต ----------
async function loadForAction(req, res, permission) {
  if (!can(req.staff, permission)) {
    res.status(403).json({ ok: false, error: "คุณไม่มีสิทธิ์ทำรายการนี้" });
    return null;
  }
  const convo = (await query("SELECT * FROM chat_conversations WHERE id = $1", [req.params.id])).rows[0];
  if (!convo) {
    res.status(404).json({ ok: false, error: "conversation not found" });
    return null;
  }
  if (!canSeeConvo(req.staff, convo)) {
    res.status(403).json(NOT_YOURS);
    return null;
  }
  return convo;
}

const thaiTime = () => new Date().toLocaleString("th-TH", { timeZone: "Asia/Bangkok", dateStyle: "short", timeStyle: "short" });

router.post("/conversations/:id/close", requireAuth, async (req, res) => {
  const convo = await loadForAction(req, res, "chat.reply");
  if (!convo) return;
  if (convo.status !== "closed") {
    await query("UPDATE chat_conversations SET status = 'closed', closed_at = now(), closed_by_staff_id = $2, unread_count = 0 WHERE id = $1", [
      convo.id,
      req.staff.id,
    ]);
    await addSystemMessage(convo.id, `ปิดทิกเก็ตโดย ${req.staff.name} เมื่อ ${thaiTime()}`);
  }
  res.json({ ok: true, conversation: await selectConvo(convo.id, req.staff.id) });
});

router.post("/conversations/:id/reopen", requireAuth, async (req, res) => {
  const convo = await loadForAction(req, res, "chat.reply");
  if (!convo) return;
  if (convo.status === "closed") {
    await query("UPDATE chat_conversations SET status = 'open', closed_at = NULL, closed_by_staff_id = NULL WHERE id = $1", [convo.id]);
    await addSystemMessage(convo.id, `เปิดทิกเก็ตอีกครั้งโดย ${req.staff.name} เมื่อ ${thaiTime()}`);
  }
  res.json({ ok: true, conversation: await selectConvo(convo.id, req.staff.id) });
});

router.post("/conversations/:id/unread", requireAuth, async (req, res) => {
  const convo = await loadForAction(req, res, "chat.reply");
  if (!convo) return;
  await query("UPDATE chat_conversations SET unread_count = GREATEST(unread_count, 1) WHERE id = $1", [convo.id]);
  res.json({ ok: true });
});

// body: { spam: true|false } — สแปมจะถูกซ่อนจากรายการปกติ
router.post("/conversations/:id/spam", requireAuth, async (req, res) => {
  const convo = await loadForAction(req, res, "chat.reply");
  if (!convo) return;
  const spam = req.body?.spam !== false;
  await query("UPDATE chat_conversations SET is_spam = $2, unread_count = CASE WHEN $2 THEN 0 ELSE unread_count END WHERE id = $1", [
    convo.id,
    spam,
  ]);
  res.json({ ok: true, conversation: await selectConvo(convo.id, req.staff.id) });
});

// ยอดขายของทิกเก็ตรอบปัจจุบัน — body: { amount: number|null, outcome: "won"|"lost"|null, note?: string }
// ยอดจะนับให้ "ผู้ดูแลแชท" ตอนบันทึก (ถ้ายังไม่มีผู้ดูแล นับให้คนที่บันทึก)
router.put("/conversations/:id/deal", requireAuth, async (req, res) => {
  const convo = await loadForAction(req, res, "chat.reply");
  if (!convo) return;
  const body = req.body || {};

  let amount = body.amount;
  if (amount === "" || amount === undefined) amount = null;
  if (amount !== null) {
    amount = Number(amount);
    if (!Number.isFinite(amount) || amount < 0 || amount > 9999999999) {
      return res.status(400).json({ ok: false, error: "ยอดขายต้องเป็นตัวเลข 0 ขึ้นไป" });
    }
    amount = Math.round(amount * 100) / 100;
  }
  const outcome = body.outcome === "won" || body.outcome === "lost" ? body.outcome : null;
  if (body.outcome && !outcome) return res.status(400).json({ ok: false, error: "สถานะการปิดการขายไม่ถูกต้อง" });
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) || null : null;
  const creditTo = convo.assigned_staff_id || req.staff.id;

  await query(
    `INSERT INTO chat_deals (conversation_id, ticket_seq, amount, outcome, note, staff_id, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (conversation_id, ticket_seq)
     DO UPDATE SET amount = EXCLUDED.amount, outcome = EXCLUDED.outcome, note = EXCLUDED.note,
                   staff_id = EXCLUDED.staff_id, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [convo.id, convo.ticket_seq, amount, outcome, note, creditTo, req.staff.id]
  );

  const label = outcome === "won" ? "ปิดการขายได้" : outcome === "lost" ? "ปิดการขายไม่ได้" : "ยังไม่สรุป";
  const money = amount !== null ? ` ยอด ${amount.toLocaleString("th-TH")} บาท` : "";
  await addSystemMessage(convo.id, `${req.staff.name} บันทึก: ${label}${money}`);

  res.json({ ok: true, conversation: await selectConvo(convo.id, req.staff.id) });
});

// มัดจำ — body: { amount: number, date: "YYYY-MM-DD" } หรือ { amount: null } = ยกเลิก
router.put("/conversations/:id/deposit", requireAuth, async (req, res) => {
  const convo = await loadForAction(req, res, "chat.reply");
  if (!convo) return;

  if (req.body?.amount === null) {
    if (convo.deposit_amount !== null) {
      await query("UPDATE chat_conversations SET deposit_amount = NULL, deposit_date = NULL, deposit_by = NULL WHERE id = $1", [convo.id]);
      await addSystemMessage(convo.id, `${req.staff.name} ยกเลิกมัดจำ ${Number(convo.deposit_amount).toLocaleString("th-TH")} บาท`);
    }
  } else {
    const amount = Math.round(Number(req.body?.amount) * 100) / 100;
    if (!Number.isFinite(amount) || amount <= 0 || amount > 9999999999) {
      return res.status(400).json({ ok: false, error: "ยอดมัดจำต้องเป็นตัวเลขมากกว่า 0" });
    }
    const date = String(req.body?.date || "");
    const d = new Date(`${date}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== date) {
      return res.status(400).json({ ok: false, error: "วันที่โอนไม่ถูกต้อง" });
    }
    if (date > new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" })) {
      return res.status(400).json({ ok: false, error: "วันที่โอนเป็นวันในอนาคตไม่ได้" });
    }
    await query("UPDATE chat_conversations SET deposit_amount = $2, deposit_date = $3, deposit_by = $4 WHERE id = $1", [
      convo.id,
      amount,
      date,
      req.staff.id,
    ]);
    const day = d.toLocaleDateString("th-TH", { timeZone: "UTC", dateStyle: "medium" });
    await addSystemMessage(convo.id, `${req.staff.name} บันทึกมัดจำ ${amount.toLocaleString("th-TH")} บาท (โอน ${day})`);
  }
  res.json({ ok: true, conversation: await selectConvo(convo.id, req.staff.id) });
});

// ลบข้อมูลลูกค้ารายนี้ทั้งหมด (ตามคำขอลบข้อมูล / PDPA) — เจ้าของเท่านั้น
// ลบแชท + ข้อความ + รูปที่ส่ง + ยอดขาย + การติดตาม + แจ้งเตือนที่เกี่ยวข้อง (ตั้ง ON DELETE CASCADE ไว้แล้ว)
// body: { confirm: "<ชื่อลูกค้า หรือ ไอดีแชท>" } กันกดพลาด
router.delete("/conversations/:id", requireAuth, requireOwner, async (req, res) => {
  const convo = (await query("SELECT id, display_name FROM chat_conversations WHERE id = $1", [req.params.id])).rows[0];
  if (!convo) return res.status(404).json({ ok: false, error: "conversation not found" });
  const expected = [String(convo.id), convo.display_name || ""].filter(Boolean);
  if (!expected.includes(String(req.body?.confirm || "").trim())) {
    return res.status(400).json({ ok: false, error: "พิมพ์ชื่อลูกค้าให้ตรงเพื่อยืนยันการลบ" });
  }
  await query("DELETE FROM chat_conversations WHERE id = $1", [convo.id]);
  console.log(`chat conversation ${convo.id} deleted by staff ${req.staff.id}`);
  res.json({ ok: true });
});

// body: { follow: true|false } — ติดตามของแต่ละคน (ดูเท่านั้นก็ติดตามได้)
router.post("/conversations/:id/follow", requireAuth, async (req, res) => {
  const convo = await loadForAction(req, res, "chat.view");
  if (!convo) return;
  if (req.body?.follow === false) {
    await query("DELETE FROM chat_follows WHERE staff_id = $1 AND conversation_id = $2", [req.staff.id, convo.id]);
  } else {
    await query("INSERT INTO chat_follows (staff_id, conversation_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [req.staff.id, convo.id]);
  }
  res.json({ ok: true, conversation: await selectConvo(convo.id, req.staff.id) });
});

// จำนวนแชทที่ยังไม่อ่าน (ที่ฉันเห็น) — ใช้แสดงตัวเลขแดงที่แท็บ "แชท" ทุกหน้า
// latest = เวลาข้อความลูกค้าล่าสุด ใช้ตัดสินว่าจะเล่นเสียงเตือนไหม
router.get("/unread-count", requireAuth, requirePermission("chat.view"), async (req, res) => {
  const params = [];
  let scope = "";
  const scopeSql = visibleScope(req.staff, "assigned_staff_id", "$1");
  if (scopeSql) {
    params.push(req.staff.id);
    scope = `AND ${scopeSql}`;
  }
  const r = (
    await query(
      `SELECT COUNT(*) FILTER (WHERE unread_count > 0)::int AS unread, MAX(last_inbound_at) AS latest
       FROM chat_conversations WHERE status = 'open' AND NOT is_spam ${scope}`,
      params
    )
  ).rows[0];
  // ตรวจการเชื่อม LINE/Facebook ทุก ~30 นาที ระหว่างมีคนเปิดแอป (ส่วนใหญ่แค่เช็กว่าถึงเวลาหรือยัง เร็วมาก)
  // ทำก่อนตอบ เพราะ Vercel อาจหยุดงานทันทีหลังตอบ
  if (req.staff.is_owner || can(req.staff, "chat.viewAll")) {
    await health.runHealthCheck().catch((err) => console.error("health check failed:", err.message));
  }
  res.json({ ok: true, unread: r.unread, latest: r.latest });
});

// ตัวเช็กแชทรวม (หน้าเว็บเรียกทุก ~5 วินาที แทนการโหลดรายชื่อ + ห้องแชทซ้ำทั้งชุด)
// ?conv=ไอดีห้องที่เปิดอยู่
router.get("/pulse", requireAuth, requirePermission("chat.view"), async (req, res) => {
  const convId = /^\d{1,9}$/.test(String(req.query.conv || "")) ? Number(req.query.conv) : null;
  let thread = null;
  if (convId) {
    let convo = await selectConvo(convId, req.staff.id);
    if (convo && canReadConvo(req.staff, convo)) {
      if (convo.channel === "messenger" && Date.now() - (lastHistorySync.get(convo.id) || 0) >= 60000) {
        const account = await getAccount(convo.account_id);
        const raw = (await query("SELECT id, external_user_id FROM chat_conversations WHERE id = $1", [convo.id])).rows[0];
        if (await syncMetaHistory(account, raw).catch(() => 0)) convo = (await selectConvo(convId, req.staff.id)) || convo;
      }
      thread = await threadVersion(convo);
    } else thread = "none"; // ถูกลบ/ไม่มีสิทธิ์แล้ว — หน้าเว็บจะโหลดห้องและได้ข้อความแจ้งเอง
  }

  const scopeSql = visibleScope(req.staff, "c.assigned_staff_id", "$1");
  const r = (
    await query(
      `SELECT ${LIST_VERSION} AS list, u.unread, u.latest, COALESCE(t.typing, '{}'::jsonb) AS typing
       FROM (SELECT COUNT(*) FILTER (WHERE unread_count > 0)::int AS unread, MAX(last_inbound_at) AS latest
             FROM chat_conversations c WHERE status = 'open' AND NOT is_spam AND $1::int IS NOT NULL ${scopeSql ? `AND ${scopeSql}` : ""}) u,
            (SELECT jsonb_object_agg(x.id, x.names) AS typing
             FROM (SELECT t.conversation_id AS id, string_agg(s.name, ', ' ORDER BY s.name) AS names
                   FROM chat_typing t JOIN staff s ON s.id = t.staff_id JOIN chat_conversations c ON c.id = t.conversation_id
                   WHERE t.staff_id <> $1 AND t.at > now() - interval '${TYPING_TTL}'
                   ${scopeSql ? `AND (${scopeSql} OR c.deposit_amount IS NOT NULL)` : ""}
                   GROUP BY t.conversation_id) x) t`,
      [req.staff.id]
    )
  ).rows[0];
  // ตรวจการเชื่อม LINE/Facebook ทุก ~30 นาที (ดูคำอธิบายที่ /unread-count)
  if (req.staff.is_owner || can(req.staff, "chat.viewAll")) {
    await health.runHealthCheck().catch((err) => console.error("health check failed:", err.message));
  }
  res.json({ ok: true, unread: r.unread, latest: r.latest, list: r.list, typing: r.typing, conv: convId, thread });
});

// ป้ายทั้งหมด (ป้ายตั้งต้น + ป้ายที่ทีมสร้างเอง)
router.get("/tags", requireAuth, requirePermission("chat.view"), async (req, res) => {
  const result = await query("SELECT DISTINCT unnest(tags) AS tag FROM chat_conversations");
  const used = result.rows.map((r) => r.tag);
  res.json({ ok: true, tags: [...new Set([...PRESET_TAGS, ...used])] });
});

// เปลี่ยนผู้ดูแล และ/หรือ ป้ายกลุ่ม — body: { assigned_staff_id?: number|null, tags?: string[] }
router.patch("/conversations/:id", requireAuth, requirePermission("chat.reply"), async (req, res) => {
  const convo = (await query("SELECT * FROM chat_conversations WHERE id = $1", [req.params.id])).rows[0];
  if (!convo) return res.status(404).json({ ok: false, error: "conversation not found" });
  if (!canSeeConvo(req.staff, convo)) return res.status(403).json(NOT_YOURS);

  let assigned = convo.assigned_staff_id;
  if (req.body && "assigned_staff_id" in req.body) {
    assigned = req.body.assigned_staff_id === null ? null : Number(req.body.assigned_staff_id);
    // เซลล์รับเรื่องเอง หรือปล่อยเรื่องได้ แต่มอบหมายให้คนอื่นไม่ได้
    if (assigned !== null && assigned !== req.staff.id && !can(req.staff, "chat.assignOthers")) {
      return res.status(403).json({ ok: false, error: "คุณมอบหมายแชทให้คนอื่นไม่ได้ — รับเรื่องเองได้เท่านั้น" });
    }
    if (assigned !== null) {
      const exists = await query("SELECT id FROM staff WHERE id = $1", [assigned]);
      if (!exists.rows[0]) return res.status(400).json({ ok: false, error: "ไม่พบพนักงานคนนี้" });
    }
  }

  let tags = convo.tags;
  if (req.body && Array.isArray(req.body.tags)) {
    tags = [...new Set(req.body.tags.map((t) => String(t).trim().slice(0, 30)).filter(Boolean))].slice(0, 10);
  }

  // ข้อมูลลูกค้า (เบอร์โทร / ที่อยู่ / โน้ต / LINE ID) — ส่งมาเฉพาะช่องที่ต้องการแก้, ค่าว่าง = ลบ
  // ตรวจทุกช่องก่อนบันทึกอะไรเลย (ไม่ให้บันทึกครึ่งๆ กลางๆ)
  const INFO_FIELDS = { customer_phone: 100, customer_address: 500, customer_note: 2000, customer_line_id: 20 };
  const infoSets = [];
  const infoParams = [convo.id];
  for (const [field, max] of Object.entries(INFO_FIELDS)) {
    if (req.body && field in req.body) {
      let v = req.body[field] === null ? "" : String(req.body[field]).trim();
      if (field === "customer_line_id") {
        v = v.replace(/^[@~]/, ""); // คนมักพิมพ์ @ นำหน้ามาด้วย
        if (v && !/^[A-Za-z0-9._-]+$/.test(v)) {
          return res.status(400).json({ ok: false, error: "LINE ID ใช้ได้เฉพาะ a-z, 0-9, จุด ขีด และขีดล่าง" });
        }
        v = v.toLowerCase();
      }
      if (v.length > max) return res.status(400).json({ ok: false, error: `ข้อมูลยาวเกิน ${max} ตัวอักษร` });
      infoParams.push(v || null);
      infoSets.push(`${field} = $${infoParams.length}`);
    }
  }

  await query("UPDATE chat_conversations SET assigned_staff_id = $2, tags = $3 WHERE id = $1", [convo.id, assigned, tags]);
  if (infoSets.length) {
    infoParams.push(req.staff.id);
    await query(
      `UPDATE chat_conversations SET ${infoSets.join(", ")}, customer_info_updated_at = now(), customer_info_updated_by = $${infoParams.length}
       WHERE id = $1`,
      infoParams
    );
  }

  // แจ้งเตือนคนที่ถูกมอบหมาย (ไม่แจ้งถ้ารับเรื่องเอง)
  if (assigned && assigned !== convo.assigned_staff_id && assigned !== req.staff.id) {
    await query(
      "INSERT INTO notifications (staff_id, type, message, chat_conversation_id) VALUES ($1, 'chat_assigned', $2, $3)",
      [assigned, `คุณได้รับมอบหมายให้ดูแลแชทลูกค้า: ${convo.display_name || "ลูกค้า"}`, convo.id]
    );
    await push.sendToStaff([assigned], {
      title: "📌 ได้รับมอบหมายแชท",
      body: `${req.staff.name} มอบหมายให้คุณดูแล ${convo.display_name || "ลูกค้า"}`,
      url: `/chat/${convo.id}`,
      tag: `chat-${convo.id}`,
    });
  }

  res.json({ ok: true, conversation: await selectConvo(convo.id, req.staff.id) });
});

router.get("/conversations/:id/messages", requireAuth, requirePermission("chat.view"), async (req, res) => {
  const convo = await selectConvo(req.params.id, req.staff.id);
  if (!convo) return res.status(404).json({ ok: false, error: "conversation not found" });
  if (!canReadConvo(req.staff, convo)) return res.status(403).json(NOT_YOURS);
  const viewOnly = !canSeeConvo(req.staff, convo); // เปิดได้เพราะเป็นลูกค้ามัดจำเท่านั้น

  if (convo.channel === "messenger") {
    const account = (await query("SELECT * FROM chat_accounts WHERE id = $1", [convo.account_id])).rows[0];
    const raw = (await query("SELECT id, external_user_id FROM chat_conversations WHERE id = $1", [convo.id])).rows[0];
    await syncMetaHistory(account, raw).catch(() => {});
  }

  const version = await threadVersion(convo); // ต้องอ่านก่อนข้อความ กันพลาดของที่เข้ามาระหว่างโหลด
  const messages = await query(
    `SELECT m.id, m.direction, m.message_type, m.text, m.meta, m.created_at, s.name AS staff_name,
            (m.external_message_id IS NOT NULL) AS has_external
     FROM chat_messages m LEFT JOIN staff s ON s.id = m.sent_by_staff_id
     WHERE m.conversation_id = $1 ORDER BY m.created_at ASC, m.id ASC LIMIT 500`,
    [convo.id]
  );
  // คนที่ดูได้อย่างเดียวเปิดอ่าน ต้องไม่ลบเครื่องหมาย "ยังไม่อ่าน" ของผู้ดูแล
  if (!viewOnly) await query("UPDATE chat_conversations SET unread_count = 0 WHERE id = $1 AND unread_count > 0", [convo.id]);
  res.json({ ok: true, version, conversation: convo, viewOnly, messages: messages.rows, typing: await typingNames(convo.id, req.staff.id) });
});

// ---------- "กำลังพิมพ์" ภายในทีม ----------
// หน้าเว็บส่งสัญญาณทุก ~4 วินาทีระหว่างพิมพ์; ถือว่าหยุดพิมพ์ถ้าเงียบเกิน TYPING_TTL
async function typingNames(convoId, myId) {
  const r = await query(
    `SELECT s.name FROM chat_typing t JOIN staff s ON s.id = t.staff_id
     WHERE t.conversation_id = $1 AND t.staff_id <> $2 AND t.at > now() - interval '${TYPING_TTL}' ORDER BY s.name`,
    [convoId, myId]
  );
  return r.rows.map((x) => x.name);
}

// body: { typing: true | false }
router.post("/conversations/:id/typing", requireAuth, requirePermission("chat.reply"), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ ok: false });
  if (req.body?.typing === false) {
    await query("DELETE FROM chat_typing WHERE conversation_id = $1 AND staff_id = $2", [id, req.staff.id]);
  } else {
    const convo = (await query("SELECT id, assigned_staff_id FROM chat_conversations WHERE id = $1", [id])).rows[0];
    if (!convo) return res.status(404).json({ ok: false });
    if (!canSeeConvo(req.staff, convo)) return res.status(403).json(NOT_YOURS);
    await query(
      `INSERT INTO chat_typing (conversation_id, staff_id, at) VALUES ($1, $2, now())
       ON CONFLICT (conversation_id, staff_id) DO UPDATE SET at = now()`,
      [id, req.staff.id]
    );
  }
  res.json({ ok: true });
});

// รูป / วิดีโอ / เสียง / ไฟล์ ที่ลูกค้าส่งมา — ดึงจาก LINE หรือ Meta ผ่านเซิร์ฟเวอร์เรา (ต้องล็อกอินและมีสิทธิ์เห็นแชทนั้น)
// หน้าเว็บใช้ <img src="/api/chat/messages/:id/content"> ได้เลย เพราะ cookie ล็อกอินส่งไปด้วยอัตโนมัติ
const MEDIA_TYPES = new Set(["image", "video", "audio", "file"]);
router.get("/messages/:id/content", requireAuth, requirePermission("chat.view"), async (req, res) => {
  const msg = (
    await query(
      `SELECT m.message_type, m.external_message_id, m.meta, c.assigned_staff_id, c.account_id, c.deposit_amount
       FROM chat_messages m JOIN chat_conversations c ON c.id = m.conversation_id WHERE m.id = $1`,
      [req.params.id]
    )
  ).rows[0];
  if (!msg || !MEDIA_TYPES.has(msg.message_type)) return res.status(404).json({ ok: false, error: "media not found" });
  if (!canReadConvo(req.staff, msg)) return res.status(403).json(NOT_YOURS);

  const account = msg.account_id ? await getAccount(msg.account_id) : null;
  let upstream;
  try {
    if (msg.meta?.externalUrl || msg.meta?.url) {
      upstream = await fetch(msg.meta.externalUrl || msg.meta.url);
      if (!upstream.ok) throw Object.assign(new Error("upstream"), { status: upstream.status });
    } else if (account?.channel === "line" && msg.external_message_id) {
      upstream = await line.getContent(account.line_access_token, msg.external_message_id);
    } else {
      return res.status(404).json({ ok: false, error: "media not found" });
    }
  } catch (err) {
    // LINE เก็บไฟล์ไว้ให้ระยะหนึ่ง; ลิงก์ของ Meta ก็หมดอายุได้
    const gone = err.status === 404 || err.status === 410 || err.status === 403;
    return res.status(gone ? 410 : 502).json({ ok: false, error: gone ? "ไฟล์หมดอายุแล้ว" : "ดึงไฟล์ไม่สำเร็จ" });
  }

  const buf = Buffer.from(await upstream.arrayBuffer());
  res.set("Content-Type", upstream.headers.get("content-type") || "application/octet-stream");
  res.set("Cache-Control", "private, max-age=604800"); // เบราว์เซอร์เก็บไว้ 7 วัน ไม่ต้องดึงซ้ำ
  if (msg.message_type === "file" && msg.meta?.fileName) {
    res.set("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(msg.meta.fileName)}`);
  }
  res.send(buf);
});

// ส่งข้อความตอบลูกค้า — ส่งออกทางบัญชีเดียวกับที่ลูกค้าทักเข้ามา
// เช็กร่วมกันก่อนส่งทุกแบบ (ข้อความ/รูป): สิทธิ์, ทิกเก็ตเปิดอยู่, บัญชียังใช้ได้, กฎ 24 ชม. ของ Meta
// คืน { convo, account } หรือ null (ตอบ error ไปแล้ว)
async function loadForSend(req, res) {
  const convo = (await query("SELECT * FROM chat_conversations WHERE id = $1", [req.params.id])).rows[0];
  if (!convo) return void res.status(404).json({ ok: false, error: "conversation not found" });
  if (!canSeeConvo(req.staff, convo)) return void res.status(403).json(NOT_YOURS);
  if (convo.status === "closed") {
    return void res.status(400).json({ ok: false, error: "ทิกเก็ตนี้ปิดแล้ว — กด \"เปิดอีกครั้ง\" ก่อนตอบ" });
  }
  const account = convo.account_id ? await getAccount(convo.account_id) : null;
  if (!account || !account.is_active) {
    return void res.status(400).json({ ok: false, error: "บัญชีของแชทนี้ถูกลบหรือปิดใช้งานแล้ว ตอบกลับไม่ได้" });
  }
  if (account.channel !== "line") {
    const last = convo.last_inbound_at ? new Date(convo.last_inbound_at).getTime() : 0;
    if (Date.now() - last > meta.REPLY_WINDOW_MS) {
      return void res.status(400).json({ ok: false, error: "ลูกค้าทักมาเกิน 24 ชม.แล้ว Meta ไม่อนุญาตให้ตอบ ต้องรอให้ลูกค้าทักมาใหม่" });
    }
  }
  return { convo, account };
}

// บันทึกข้อความขาออก — Meta จะส่ง echo กลับมาที่ webhook ด้วย ใช้ message id เดียวกันจึงไม่บันทึกซ้ำ
async function saveOutgoing({ convo, staff, type, text, msgMeta = null, externalId = null }) {
  const qt = externalId ? sentQuoteTokens.get(String(externalId)) : null;
  if (qt) {
    sentQuoteTokens.delete(String(externalId));
    msgMeta = { ...(msgMeta || {}), quoteToken: qt };
  }
  const msg = (
    await query(
      `INSERT INTO chat_messages (conversation_id, direction, message_type, text, meta, sent_by_staff_id, external_message_id)
       VALUES ($1, 'out', $2, $3, $4, $5, $6)
       ON CONFLICT (external_message_id) WHERE external_message_id IS NOT NULL
       DO UPDATE SET sent_by_staff_id = EXCLUDED.sent_by_staff_id, meta = COALESCE(EXCLUDED.meta, chat_messages.meta),
                     message_type = EXCLUDED.message_type, text = EXCLUDED.text
       RETURNING id, direction, message_type, text, meta, created_at, (external_message_id IS NOT NULL) AS has_external`,
      // ข้อมูลของเราเป็นหลัก — echo จาก Meta อาจบันทึกไว้ก่อนเป็น "รูปภาพ" ทั้งที่เราส่งสติกเกอร์ร้าน
      [convo.id, type, text, msgMeta ? JSON.stringify(msgMeta) : null, staff.id, externalId]
    )
  ).rows[0];
  await query(
    "UPDATE chat_conversations SET last_message_preview = $2, last_message_at = now(), last_message_direction = 'out' WHERE id = $1",
    [convo.id, text]
  );
  await query("DELETE FROM chat_typing WHERE conversation_id = $1 AND staff_id = $2", [convo.id, staff.id]);
  return { ...msg, staff_name: staff.name };
}

router.post("/conversations/:id/messages", requireAuth, requirePermission("chat.reply"), async (req, res) => {
  const text = (req.body?.text || "").trim();
  if (!text) return res.status(400).json({ ok: false, error: "text is required" });
  if (text.length > 2000) return res.status(400).json({ ok: false, error: "ข้อความยาวเกิน 2000 ตัวอักษร" });

  const ctx = await loadForSend(req, res);
  if (!ctx) return;
  const { convo, account } = ctx;

  const target = await loadReplyTarget(convo, req.body?.replyTo);
  let externalId = null;
  try {
    if (account.channel === "line") {
      const quoteToken = target?.meta?.quoteToken;
      externalId = await sendLine(account, convo, quoteToken ? { type: "text", text, quoteToken } : text);
    } else externalId = await meta.send(account.meta_page_token, convo.external_user_id, text, target?.external_message_id);
  } catch (err) {
    console.error("send chat error:", err);
    return res.status(502).json({ ok: false, error: `ส่งข้อความไป ${account.name} ไม่สำเร็จ` });
  }

  const msgMeta = target ? { replyTo: replySnapshot(target) } : null;
  res.json({ ok: true, message: await saveOutgoing({ convo, staff: req.staff, type: "text", text, msgMeta, externalId }) });
});

// ส่งรูปให้ลูกค้า — body: { data: "<base64>", contentType: "image/jpeg" | "image/png" }
// หน้าเว็บย่อรูปก่อนส่งแล้ว; เก็บรูปไว้ที่เรา แล้วให้ LINE / Meta ดึงผ่านลิงก์สุ่ม /api/chat/media/<token>
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
router.post("/conversations/:id/images", requireAuth, requirePermission("chat.reply"), async (req, res) => {
  const contentType = req.body?.contentType;
  if (contentType !== "image/jpeg" && contentType !== "image/png") {
    return res.status(400).json({ ok: false, error: "รองรับเฉพาะรูป JPG หรือ PNG" });
  }
  const bytes = Buffer.from(String(req.body?.data || ""), "base64");
  if (!bytes.length) return res.status(400).json({ ok: false, error: "ไม่พบรูป" });
  if (bytes.length > MAX_IMAGE_BYTES) return res.status(400).json({ ok: false, error: "รูปใหญ่เกิน 3MB" });
  // ตรวจว่าเป็นรูปจริงตามที่บอก (ดูจากหัวไฟล์)
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
  const isPng = bytes.subarray(0, 4).toString("hex") === "89504e47";
  if ((contentType === "image/jpeg" && !isJpeg) || (contentType === "image/png" && !isPng)) {
    return res.status(400).json({ ok: false, error: "ไฟล์ไม่ใช่รูปที่ถูกต้อง" });
  }

  const ctx = await loadForSend(req, res);
  if (!ctx) return;
  const { convo, account } = ctx;

  const token = crypto.randomBytes(24).toString("hex");
  await query(
    "INSERT INTO chat_media (token, conversation_id, content_type, bytes, size, uploaded_by) VALUES ($1, $2, $3, $4, $5, $6)",
    [token, convo.id, contentType, bytes, bytes.length, req.staff.id]
  );
  const proto = req.get("x-forwarded-proto") || req.protocol;
  const url = `${proto}://${req.get("x-forwarded-host") || req.get("host")}/api/chat/media/${token}`;

  // LINE ตอบกลับแบบอ้างอิงได้แค่ข้อความ/สติกเกอร์ — รูปส่งเป็นปกติ; Facebook ตอบกลับได้
  const target = account.channel === "line" ? null : await loadReplyTarget(convo, req.body?.replyTo);
  let externalId = null;
  try {
    if (account.channel === "line") externalId = await sendLine(account, convo, line.imageMessage(url));
    else externalId = await meta.sendImage(account.meta_page_token, convo.external_user_id, url, target?.external_message_id);
  } catch (err) {
    console.error("send image error:", err);
    await query("DELETE FROM chat_media WHERE token = $1", [token]);
    return res.status(502).json({ ok: false, error: `ส่งรูปไป ${account.name} ไม่สำเร็จ` });
  }

  const message = await saveOutgoing({
    convo,
    staff: req.staff,
    type: "image",
    text: "[รูปภาพ]",
    msgMeta: { mediaToken: token, ...(target ? { replyTo: replySnapshot(target) } : {}) },
    externalId,
  });
  res.json({ ok: true, message });
});

// ส่งไฟล์ PDF ให้ลูกค้า — body: { data: "<base64>", fileName: "ใบเสนอราคา.pdf" }
// Facebook: ส่งเป็นไฟล์แนบจริง / LINE: OA ส่งไฟล์ไม่ได้ (ข้อจำกัดของ LINE) จึงส่งเป็นข้อความพร้อมลิงก์เปิดไฟล์
const MAX_FILE_BYTES = 3 * 1024 * 1024;
router.post("/conversations/:id/files", requireAuth, requirePermission("chat.reply"), async (req, res) => {
  let fileName = String(req.body?.fileName || "").replace(/[\\/\r\n"]/g, "").trim().slice(0, 120) || "file.pdf";
  if (!/\.pdf$/i.test(fileName)) fileName += ".pdf";
  const bytes = Buffer.from(String(req.body?.data || ""), "base64");
  if (!bytes.length) return res.status(400).json({ ok: false, error: "ไม่พบไฟล์" });
  if (bytes.length > MAX_FILE_BYTES) return res.status(400).json({ ok: false, error: "ไฟล์ใหญ่เกิน 3MB" });
  if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") {
    return res.status(400).json({ ok: false, error: "รองรับเฉพาะไฟล์ PDF" });
  }

  const ctx = await loadForSend(req, res);
  if (!ctx) return;
  const { convo, account } = ctx;

  const token = crypto.randomBytes(24).toString("hex");
  await query(
    "INSERT INTO chat_media (token, conversation_id, content_type, bytes, size, uploaded_by, file_name) VALUES ($1, $2, $3, $4, $5, $6, $7)",
    [token, convo.id, "application/pdf", bytes, bytes.length, req.staff.id, fileName]
  );
  const proto = req.get("x-forwarded-proto") || req.protocol;
  const url = `${proto}://${req.get("x-forwarded-host") || req.get("host")}/api/chat/media/${token}`;

  const target = await loadReplyTarget(convo, req.body?.replyTo);
  let externalId = null;
  try {
    if (account.channel === "line") {
      // LINE ส่งไฟล์เป็นข้อความพร้อมลิงก์ จึงตอบกลับแบบอ้างอิงได้
      const fileText = `📄 ${fileName}\nกดเพื่อเปิดไฟล์: ${url}`;
      const quoteToken = target?.meta?.quoteToken;
      externalId = await sendLine(account, convo, quoteToken ? { type: "text", text: fileText, quoteToken } : fileText);
    } else externalId = await meta.sendFile(account.meta_page_token, convo.external_user_id, url, target?.external_message_id);
  } catch (err) {
    console.error("send file error:", err);
    await query("DELETE FROM chat_media WHERE token = $1", [token]);
    return res.status(502).json({ ok: false, error: `ส่งไฟล์ไป ${account.name} ไม่สำเร็จ` });
  }

  const message = await saveOutgoing({
    convo,
    staff: req.staff,
    type: "file",
    text: `[ไฟล์] ${fileName}`,
    msgMeta: { mediaToken: token, fileName, fileSize: bytes.length, ...(target ? { replyTo: replySnapshot(target) } : {}) },
    externalId,
  });
  res.json({ ok: true, message });
});

// หาไฟล์จากรหัสสุ่ม: รูป/ไฟล์ที่เราส่ง (chat_media) หรือสติกเกอร์ร้าน (shop_stickers)
async function findMedia(token) {
  return (
    await query(
      `SELECT content_type, bytes, file_name FROM chat_media WHERE token = $1
       UNION ALL SELECT content_type, bytes, NULL FROM shop_stickers WHERE token = $1
       LIMIT 1`,
      [token]
    )
  ).rows[0];
}

// ไฟล์ของข้อความ (รูป/PDF) — ที่เราส่งเองเก็บใน chat_media, ที่ลูกค้าส่งดึงจาก LINE / Meta
// คืน { bytes, contentType, fileName } หรือ throw (status 410 = หมดอายุ)
async function loadMessageBytes(msg, account) {
  if (msg.meta?.mediaToken) {
    const m = await findMedia(msg.meta.mediaToken);
    if (!m) throw Object.assign(new Error("gone"), { status: 410 });
    return { bytes: m.bytes, contentType: m.content_type, fileName: m.file_name || msg.meta?.fileName || null };
  }
  let upstream;
  if (msg.meta?.externalUrl || msg.meta?.url) {
    upstream = await fetch(msg.meta.externalUrl || msg.meta.url);
    if (!upstream.ok) throw Object.assign(new Error("upstream"), { status: upstream.status === 404 ? 410 : upstream.status });
  } else if (account?.channel === "line" && msg.external_message_id) {
    upstream = await line.getContent(account.line_access_token, msg.external_message_id);
  } else {
    throw Object.assign(new Error("no media"), { status: 410 });
  }
  return {
    bytes: Buffer.from(await upstream.arrayBuffer()),
    contentType: (upstream.headers.get("content-type") || "").split(";")[0],
    fileName: msg.meta?.fileName || null,
  };
}

// ส่งต่อข้อความ (ตัวอักษร / รูป / PDF) จากห้องหนึ่งไปหาลูกค้าอีกห้อง — body: { messageId }
// ห้องปลายทาง = :id (ใช้กฎเดิม: ทิกเก็ตเปิด, บัญชีใช้ได้, Facebook ภายใน 24 ชม.)
router.post("/conversations/:id/forward", requireAuth, requirePermission("chat.reply"), async (req, res) => {
  const src = (
    await query(
      `SELECT m.id, m.message_type, m.text, m.meta, m.external_message_id, c.assigned_staff_id, c.account_id
       FROM chat_messages m JOIN chat_conversations c ON c.id = m.conversation_id WHERE m.id = $1`,
      [Number(req.body?.messageId) || 0]
    )
  ).rows[0];
  if (!src) return res.status(404).json({ ok: false, error: "ไม่พบข้อความที่จะส่งต่อ" });
  if (!canSeeConvo(req.staff, src)) return res.status(403).json(NOT_YOURS);
  const kind = src.message_type;
  if (!["text", "image", "file"].includes(kind) || (kind === "text" && !String(src.text || "").trim())) {
    return res.status(400).json({ ok: false, error: "ส่งต่อได้เฉพาะข้อความ รูป และไฟล์ PDF" });
  }

  const ctx = await loadForSend(req, res);
  if (!ctx) return;
  const { convo, account } = ctx;
  const forwardedFrom = { messageId: src.id };

  // ข้อความตัวอักษร
  if (kind === "text") {
    let externalId = null;
    try {
      if (account.channel === "line") externalId = await sendLine(account, convo, src.text);
      else externalId = await meta.send(account.meta_page_token, convo.external_user_id, src.text);
    } catch (err) {
      console.error("forward text error:", err);
      return res.status(502).json({ ok: false, error: `ส่งต่อไป ${account.name} ไม่สำเร็จ` });
    }
    return res.json({ ok: true, message: await saveOutgoing({ convo, staff: req.staff, type: "text", text: src.text, msgMeta: { forwardedFrom }, externalId }) });
  }

  // รูป / ไฟล์: ดึงไฟล์เดิม → เก็บสำเนาไว้ที่เรา → ส่งลิงก์ให้ LINE / Meta ดึง
  let file;
  try {
    file = await loadMessageBytes(src, src.account_id ? await getAccount(src.account_id) : null);
  } catch (err) {
    const gone = err.status === 410 || err.status === 404 || err.status === 403;
    return res.status(gone ? 410 : 502).json({ ok: false, error: gone ? "ไฟล์นี้หมดอายุแล้ว (LINE/Facebook ลบไปแล้ว) ส่งต่อไม่ได้" : "ดึงไฟล์ไม่สำเร็จ" });
  }
  if (file.bytes.length > 10 * 1024 * 1024) return res.status(400).json({ ok: false, error: "ไฟล์ใหญ่เกิน 10MB" });
  const isImage = kind === "image";
  let contentType = file.contentType;
  if (isImage) {
    const isJpeg = file.bytes[0] === 0xff && file.bytes[1] === 0xd8;
    const isPng = file.bytes.subarray(0, 4).toString("hex") === "89504e47";
    if (!isJpeg && !isPng) return res.status(400).json({ ok: false, error: "ส่งต่อได้เฉพาะรูป JPG / PNG" });
    contentType = isJpeg ? "image/jpeg" : "image/png";
  } else if (file.bytes.subarray(0, 5).toString("latin1") !== "%PDF-") {
    return res.status(400).json({ ok: false, error: "ส่งต่อไฟล์ได้เฉพาะ PDF" });
  } else {
    contentType = "application/pdf";
  }
  const fileName = isImage ? null : file.fileName || "file.pdf";

  const token = crypto.randomBytes(24).toString("hex");
  await query(
    "INSERT INTO chat_media (token, conversation_id, content_type, bytes, size, uploaded_by, file_name) VALUES ($1, $2, $3, $4, $5, $6, $7)",
    [token, convo.id, contentType, file.bytes, file.bytes.length, req.staff.id, fileName]
  );
  const proto = req.get("x-forwarded-proto") || req.protocol;
  const url = `${proto}://${req.get("x-forwarded-host") || req.get("host")}/api/chat/media/${token}`;

  let externalId = null;
  try {
    if (isImage) {
      if (account.channel === "line") externalId = await sendLine(account, convo, line.imageMessage(url));
      else externalId = await meta.sendImage(account.meta_page_token, convo.external_user_id, url);
    } else if (account.channel === "line") {
      externalId = await sendLine(account, convo, `📄 ${fileName}\nกดเพื่อเปิดไฟล์: ${url}`);
    } else {
      externalId = await meta.sendFile(account.meta_page_token, convo.external_user_id, url);
    }
  } catch (err) {
    console.error("forward media error:", err);
    await query("DELETE FROM chat_media WHERE token = $1", [token]);
    return res.status(502).json({ ok: false, error: `ส่งต่อไป ${account.name} ไม่สำเร็จ` });
  }

  const message = await saveOutgoing({
    convo,
    staff: req.staff,
    type: kind,
    text: isImage ? "[รูปภาพ]" : `[ไฟล์] ${fileName}`,
    msgMeta: { mediaToken: token, forwardedFrom, ...(isImage ? {} : { fileName, fileSize: file.bytes.length }) },
    externalId,
  });
  res.json({ ok: true, message });
});

// ชุดสติกเกอร์ที่ส่งได้ (ให้หน้าเว็บสร้างแผงเลือกสติกเกอร์)
router.get("/stickers", requireAuth, requirePermission("chat.reply"), (req, res) => {
  res.json({ ok: true, packages: lineStickers.PACKAGES });
});

// ส่งสติกเกอร์ให้ลูกค้า (เฉพาะแชท LINE) — body: { packageId, stickerId }
router.post("/conversations/:id/stickers", requireAuth, requirePermission("chat.reply"), async (req, res) => {
  const { packageId, stickerId } = req.body || {};
  if (!lineStickers.isAllowed(packageId, stickerId)) {
    return res.status(400).json({ ok: false, error: "สติกเกอร์นี้ LINE ไม่อนุญาตให้ OA ส่ง" });
  }
  const ctx = await loadForSend(req, res);
  if (!ctx) return;
  const { convo, account } = ctx;
  if (account.channel !== "line") {
    return res.status(400).json({ ok: false, error: "ส่งสติกเกอร์ได้เฉพาะแชท LINE — ช่องทางนี้ใช้การแนบรูปแทน" });
  }

  const target = await loadReplyTarget(convo, req.body?.replyTo);
  let externalId = null;
  try {
    const quoteToken = target?.meta?.quoteToken;
    externalId = await sendLine(account, convo, {
      type: "sticker",
      packageId: String(packageId),
      stickerId: String(stickerId),
      ...(quoteToken ? { quoteToken } : {}),
    });
  } catch (err) {
    console.error("send sticker error:", err);
    return res.status(502).json({ ok: false, error: `ส่งสติกเกอร์ไป ${account.name} ไม่สำเร็จ` });
  }

  const message = await saveOutgoing({
    convo,
    staff: req.staff,
    type: "sticker",
    text: "[สติกเกอร์]",
    msgMeta: { packageId: String(packageId), stickerId: String(stickerId), ...(target ? { replyTo: replySnapshot(target) } : {}) },
    externalId,
  });
  res.json({ ok: true, message });
});

// ส่งสติกเกอร์ร้านให้ลูกค้า (Facebook / Instagram — ส่งเป็นรูปภาพ) — body: { stickerId, replyTo }
router.post("/conversations/:id/shop-stickers", requireAuth, requirePermission("chat.reply"), async (req, res) => {
  const sticker = (
    await query("SELECT id, label, token, size FROM shop_stickers WHERE id = $1 AND is_active", [Number(req.body?.stickerId)])
  ).rows[0];
  if (!sticker) return res.status(404).json({ ok: false, error: "ไม่พบสติกเกอร์นี้ (อาจถูกลบไปแล้ว)" });
  const ctx = await loadForSend(req, res);
  if (!ctx) return;
  const { convo, account } = ctx;
  const proto = req.get("x-forwarded-proto") || req.protocol;
  // ?v=ขนาดไฟล์ — ถ้าเปลี่ยนรูป Meta จะไม่ใช้รูปเก่าที่จำไว้
  const url = `${proto}://${req.get("x-forwarded-host") || req.get("host")}/api/chat/media/${sticker.token}?v=${sticker.size}`;
  // LINE: ส่งสติกเกอร์ของเราเองไม่ได้ → ส่งเป็นรูป (รูปใน LINE ตอบกลับข้อความไม่ได้)
  const target = account.channel === "line" ? null : await loadReplyTarget(convo, req.body?.replyTo);
  let externalId = null;
  try {
    if (account.channel === "line") externalId = await sendLine(account, convo, line.imageMessage(url));
    else externalId = await meta.sendImage(account.meta_page_token, convo.external_user_id, url, target?.external_message_id);
  } catch (err) {
    console.error("send shop sticker error:", err);
    return res.status(502).json({ ok: false, error: `ส่งสติกเกอร์ไป ${account.name} ไม่สำเร็จ` });
  }

  const message = await saveOutgoing({
    convo,
    staff: req.staff,
    type: "sticker",
    text: "[สติกเกอร์]",
    msgMeta: {
      mediaToken: sticker.token,
      url: `/api/chat/media/${sticker.token}`,
      shopStickerId: sticker.id,
      ...(target ? { replyTo: replySnapshot(target) } : {}),
    },
    externalId,
  });
  res.json({ ok: true, message });
});

// ลิงก์รูปที่เราส่งให้ลูกค้า — เปิดได้โดยไม่ต้องล็อกอิน เพราะ LINE / Meta ต้องดึงรูปจากที่นี่
// ปลอดภัยด้วยรหัสสุ่ม 48 ตัวที่เดาไม่ได้
router.get("/media/:token", async (req, res) => {
  if (!/^[a-f0-9]{48}$/.test(req.params.token)) return res.status(404).end();
  const m = await findMedia(req.params.token);
  if (!m) return res.status(404).end();
  res.set("Content-Type", m.content_type);
  if (m.file_name) res.set("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(m.file_name)}`);
  res.set("Cache-Control", "public, max-age=31536000, immutable");
  res.send(m.bytes);
});

// message: ข้อความตัวอักษร (string) หรือข้อความแบบอื่นของ LINE (เช่น รูป) — คืน id ข้อความที่ LINE ให้มา
async function sendLine(account, convo, message) {
  const tokenFresh =
    convo.reply_token && convo.reply_token_at && Date.now() - new Date(convo.reply_token_at).getTime() < REPLY_TOKEN_MAX_AGE_MS;
  if (tokenFresh) {
    // ใช้ reply token ทันที (ฟรี) — ล้างทิ้งก่อนส่ง เพราะใช้ได้ครั้งเดียว
    await query("UPDATE chat_conversations SET reply_token = NULL WHERE id = $1", [convo.id]);
    try {
      const r = await line.reply(account.line_access_token, convo.reply_token, message);
      return rememberSent(r);
    } catch {
      // token หมดอายุ — ไปส่งแบบ push แทน
    }
  }
  const r = await line.push(account.line_access_token, convo.external_user_id, message);
  return rememberSent(r);
}

module.exports = router;
