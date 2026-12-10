// ตัวช่วยคุยกับ Meta (Facebook Messenger + Instagram) ผ่าน Graph API
// ใช้ Meta App ตัวเดียว (META_APP_SECRET) แต่แต่ละเพจ/IG มี Page access token ของตัวเอง (เก็บใน chat_accounts)
const crypto = require("crypto");

const GRAPH = `https://graph.facebook.com/${process.env.META_GRAPH_VERSION || "v24.0"}`;

// Meta อนุญาตให้ตอบได้ภายใน 24 ชม. หลังลูกค้าทักมาล่าสุด
const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;

// ตรวจว่าข้อความที่ webhook ได้รับมาจาก Meta จริง
function verifySignature(rawBody, header) {
  const secret = process.env.META_APP_SECRET;
  if (!secret || !header || !rawBody || !header.startsWith("sha256=")) return false;
  const expected = "sha256=" + crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(header);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function graphFetch(token, path, options = {}) {
  if (!token) throw new Error("Page access token is missing for this account");
  const sep = path.includes("?") ? "&" : "?";
  const res = await fetch(`${GRAPH}${path}${sep}access_token=${encodeURIComponent(token)}`, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`Meta API ${res.status}: ${data?.error?.message || ""}`);
    err.status = res.status;
    err.metaError = data?.error;
    throw err;
  }
  return data;
}

// ดึงชื่อ + รูปลูกค้า — Messenger กับ IG ใช้ชื่อฟิลด์ต่างกัน
async function getProfile(token, channel, userId) {
  try {
    if (channel === "instagram") {
      const p = await graphFetch(token, `/${encodeURIComponent(userId)}?fields=name,username,profile_pic`);
      return { displayName: p.name || (p.username ? `@${p.username}` : null), pictureUrl: p.profile_pic || null };
    }
    const p = await graphFetch(token, `/${encodeURIComponent(userId)}?fields=first_name,last_name,profile_pic`);
    const name = [p.first_name, p.last_name].filter(Boolean).join(" ");
    return { displayName: name || null, pictureUrl: p.profile_pic || null };
  } catch {
    // Messenger: ดึงโปรไฟล์ตรงต้องใช้สิทธิ์ Business Asset User Profile Access (เราไม่ได้ขอ)
    // → ใช้ชื่อจากรายการแชทของเพจแทน (ได้ชื่อ ไม่ได้รูป)
    if (channel !== "instagram") return getNameFromConversation(token, userId);
    return null;
  }
}

async function getNameFromConversation(token, userId) {
  try {
    const d = await graphFetch(
      token,
      `/me/conversations?platform=messenger&user_id=${encodeURIComponent(userId)}&fields=participants`
    );
    const p = (d.data?.[0]?.participants?.data || []).find((x) => String(x.id) === String(userId));
    return p?.name ? { displayName: p.name, pictureUrl: null } : null;
  } catch {
    return null;
  }
}

// ประวัติแชทล่าสุดจาก Facebook (ใหม่ → เก่า) — ใช้เติมข้อความที่ webhook ไม่ส่งมา
// เช่น ข้อความตอบอัตโนมัติของเพจ (ข้อความทักทายโฆษณา / คำถามที่พบบ่อย)
async function getRecentMessages(token, userId, limit = 20) {
  const fields = `messages.limit(${limit}){id,created_time,from,message,sticker,attachments{image_data,mime_type,name,file_url}}`;
  const d = await graphFetch(
    token,
    `/me/conversations?platform=messenger&user_id=${encodeURIComponent(userId)}&fields=${encodeURIComponent(fields)}`
  );
  return d.data?.[0]?.messages?.data || [];
}

// ส่งข้อความตอบลูกค้า (ใช้ได้ทั้ง Messenger และ IG) — คืนค่า message_id ของ Meta
// replyToMid = ตอบกลับข้อความไหน (mid ของ Meta) — ลูกค้าจะเห็นเป็นการตอบกลับข้อความนั้น
async function send(token, userId, text, replyToMid = null) {
  const data = await graphFetch(token, "/me/messages", {
    method: "POST",
    body: JSON.stringify({
      recipient: { id: userId },
      messaging_type: "RESPONSE",
      message: { text },
      ...(replyToMid ? { reply_to: { mid: replyToMid } } : {}),
    }),
  });
  return data.message_id || null;
}

// ส่งรูป / ไฟล์ให้ลูกค้า (Messenger / IG) — Meta ดึงจากลิงก์ https สาธารณะเอง
async function sendAttachment(token, userId, type, url, replyToMid = null) {
  const data = await graphFetch(token, "/me/messages", {
    method: "POST",
    body: JSON.stringify({
      recipient: { id: userId },
      messaging_type: "RESPONSE",
      message: { attachment: { type, payload: { url, is_reusable: false } } },
      ...(replyToMid ? { reply_to: { mid: replyToMid } } : {}),
    }),
  });
  return data.message_id || null;
}
const sendImage = (token, userId, url, replyToMid) => sendAttachment(token, userId, "image", url, replyToMid);
const sendFile = (token, userId, url, replyToMid) => sendAttachment(token, userId, "file", url, replyToMid);

// หาว่า token เป็นของเพจไหน
// วิธีหลัก: ถาม Meta ผ่าน /debug_token ด้วยกุญแจของแอปเรา (META_APP_ID + META_APP_SECRET)
//   → ไม่ต้องใช้สิทธิ์ pages_read_engagement และยังเช็กได้ว่า token มาจากแอปเราจริง เป็น token ของเพจ และมีสิทธิ์ส่งข้อความ
// ถ้าไม่ได้ตั้ง META_APP_ID ไว้ ใช้วิธีเดิม (/me) ซึ่งต้องมีสิทธิ์ pages_read_engagement
async function identifyPage(token) {
  const appId = process.env.META_APP_ID;
  const appSecret = process.env.META_APP_SECRET;
  if (!appId || !appSecret) return graphFetch(token, "/me?fields=id,name");

  const u = new URL(`${GRAPH}/debug_token`);
  u.searchParams.set("input_token", token);
  u.searchParams.set("access_token", `${appId}|${appSecret}`);
  const res = await fetch(u);
  const body = await res.json().catch(() => ({}));
  const d = body.data || {};
  const fail = (message) => Object.assign(new Error(message), { metaError: { message } });
  if (!res.ok || body.error) throw fail(body.error?.message || `debug_token ${res.status}`);
  if (!d.is_valid) throw fail(d.error?.message || "token หมดอายุหรือถูกยกเลิกแล้ว");
  if (String(d.app_id) !== String(appId)) throw fail("token นี้สร้างจาก Meta App ตัวอื่น ไม่ใช่ LIGHTMAX Inbox");
  if (d.type !== "PAGE" || !d.profile_id) throw fail("นี่ไม่ใช่ token ของเพจ — ใช้ token จากหน้า Messenger API Settings");
  if (Array.isArray(d.scopes) && !d.scopes.includes("pages_messaging")) throw fail("token ยังไม่มีสิทธิ์ pages_messaging");

  // ชื่อเพจ: ลองอ่าน ถ้าไม่มีสิทธิ์ก็ไม่เป็นไร (ใช้ชื่อที่ทีมตั้งในแอปแทน)
  let name = null;
  try {
    name = (await graphFetch(token, `/${d.profile_id}?fields=name`)).name || null;
  } catch {
    // ไม่มีสิทธิ์อ่านชื่อเพจ
  }
  return { id: String(d.profile_id), name: name || `เพจ ${d.profile_id}` };
}

// ใช้ตอนแอดมินเพิ่มบัญชี — เช็กว่า token ใช้ได้ และหาไอดีเพจ (+ IG ที่ผูกอยู่ เฉพาะตอนเพิ่ม IG)
// ขอข้อมูล IG แยกต่างหาก เพราะ token ของเพจที่ได้จากหน้า Messenger มักไม่มีสิทธิ์ IG
// ถ้าขอรวมกัน Meta จะปฏิเสธทั้งคำขอ ทั้งที่ token ใช้กับ Messenger ได้ปกติ
async function getPageInfo(token, { withInstagram = false } = {}) {
  const page = await identifyPage(token);
  if (withInstagram) {
    const ig = await graphFetch(token, `/${page.id}?fields=instagram_business_account{id,username}`);
    page.instagram_business_account = ig.instagram_business_account || null;
  }
  return page;
}

const ATTACHMENT_LABELS = {
  image: "[รูปภาพ]",
  video: "[วิดีโอ]",
  audio: "[ข้อความเสียง]",
  file: "[ไฟล์]",
  location: "[ตำแหน่งที่ตั้ง]",
  sticker: "[สติกเกอร์]",
  story_mention: "[แท็กในสตอรี่]",
  share: "[แชร์โพสต์]",
  ig_reel: "[แชร์รีล]",
};

function messageToText(message) {
  if (message.text) return message.text;
  const att = message.attachments?.[0];
  if (att) return ATTACHMENT_LABELS[att.type] || `[${att.type}]`;
  return "[ข้อความ]";
}

// ลิงก์ไฟล์แนบของ Meta (รูป/วิดีโอ/สติกเกอร์) — ลิงก์อาจหมดอายุหลังผ่านไประยะหนึ่ง
function messageMeta(message) {
  // ลูกค้า (หรือเพจ) ตอบกลับข้อความไหน
  const replyToMid = message.reply_to?.mid || null;
  const att = message.attachments?.[0];
  if (!att) return replyToMid ? { replyToMid } : null;
  const coords = att.payload?.coordinates; // ตำแหน่งที่ลูกค้าแชร์ (ถ้า Meta ส่งพิกัดมา)
  return {
    url: att.payload?.url || null,
    stickerId: att.payload?.sticker_id || null,
    title: att.payload?.title || null,
    ...(coords ? { latitude: coords.lat, longitude: coords.long } : {}),
    ...(replyToMid ? { replyToMid } : {}),
  };
}

// ให้แอปเรารับข้อความของเพจนี้ (webhook) — คืน null ถ้าสำเร็จ หรือข้อความ error
async function subscribePage(token, pageId) {
  try {
    // message_reads: ลูกค้าอ่านข้อความแล้ว (ขึ้น "อ่านแล้ว" ในแอป)
    // standby + messaging_handovers: ให้เห็นข้อความด้วย แม้โปรแกรมอื่น (เช่น โปรแกรมรวมแชทเดิม) เป็นผู้รับหลักของเพจ
    await graphFetch(
      token,
      `/${encodeURIComponent(pageId)}/subscribed_apps?subscribed_fields=messages,message_echoes,standby,messaging_handovers,message_reads`,
      { method: "POST" }
    );
    return null;
  } catch (err) {
    return err.metaError?.message || err.message;
  }
}

// ---------- เชื่อมด้วย Facebook (OAuth) — ไม่ต้องคัดลอก token เอง ----------
const OAUTH_SCOPES = [
  "pages_show_list",
  "pages_messaging",
  "pages_manage_metadata",
  "pages_read_engagement",
  "business_management",
  "instagram_basic",
  "instagram_manage_messages",
];

function oauthDialogUrl({ appId, redirectUri, state }) {
  const u = new URL(`https://www.facebook.com/${process.env.META_GRAPH_VERSION || "v24.0"}/dialog/oauth`);
  u.searchParams.set("client_id", appId);
  u.searchParams.set("redirect_uri", redirectUri);
  u.searchParams.set("state", state);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", OAUTH_SCOPES.join(","));
  return u.toString();
}

async function graphGet(path, params) {
  const u = new URL(`${GRAPH}${path}`);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const res = await fetch(u);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`Meta API ${res.status}: ${data?.error?.message || ""}`);
    err.metaError = data?.error;
    throw err;
  }
  return data;
}

// code → user token (อายุยาว) → รายชื่อเพจพร้อม Page token (Page token ที่ได้จาก user token อายุยาวจะไม่หมดอายุ)
async function pagesFromOAuthCode({ appId, appSecret, redirectUri, code }) {
  const short = await graphGet("/oauth/access_token", { client_id: appId, client_secret: appSecret, redirect_uri: redirectUri, code });
  const long = await graphGet("/oauth/access_token", {
    grant_type: "fb_exchange_token",
    client_id: appId,
    client_secret: appSecret,
    fb_exchange_token: short.access_token,
  });
  const pages = [];
  let next = `/me/accounts`;
  let params = { access_token: long.access_token, fields: "id,name,access_token,instagram_business_account{id,username}", limit: "100" };
  for (let i = 0; i < 5 && next; i++) {
    const d = await graphGet(next, params);
    for (const p of d.data || []) pages.push(p);
    next = d.paging?.next ? new URL(d.paging.next).pathname.replace(/^\/v[\d.]+/, "") : null;
    params = d.paging?.cursors?.after ? { ...params, after: d.paging.cursors.after } : params;
  }
  return pages;
}

module.exports = {
  sendFile,
  verifySignature,
  getProfile,
  send,
  sendImage,
  getPageInfo,
  subscribePage,
  oauthDialogUrl,
  pagesFromOAuthCode,
  messageToText,
  messageMeta,
  getRecentMessages,
  REPLY_WINDOW_MS,
};
