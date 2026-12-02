// Cloudflare deployment trigger: Worker entry point for Friskis API.
const ALLOWED_ORIGIN = "https://jb1111111111.github.io";
const BUSINESS_UNITS = [6184, 6186, 6185, 6188, 6187];
const CUSTOMER_ID = 1370766;
const API_BASE = "https://friskissvettis.brpsystems.com/brponline/api/ver3";

function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-App-Username, X-App-Password",
    "Vary": "Origin"
  };
}
function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders(), "Content-Type": "application/json; charset=utf-8" }
  });
}
function validSecret(supplied, expected) {
  if (typeof supplied !== "string" || typeof expected !== "string" || !expected) return false;
  if (supplied.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < supplied.length; i++) diff |= supplied.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}
function toBase64UrlBytes(value) {
  return btoa(String.fromCharCode(...value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function toBase64UrlText(value) {
  return toBase64UrlBytes(new TextEncoder().encode(value));
}
async function sessionSigningKey(env) {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(env.APP_PASSWORD), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
async function createAppSession(username, env) {
  const payload = toBase64UrlText(JSON.stringify({ sub: username, exp: Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60 }));
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", await sessionSigningKey(env), new TextEncoder().encode(payload)));
  return payload + "." + toBase64UrlBytes(signature);
}
async function appAuthorized(request, env) {
  const token = request.headers.get("X-App-Session") || "";
  const parts = token.split(".");
  if (parts.length !== 2 || !env.APP_PASSWORD) return false;
  try {
    const decode = value => Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4)), c => c.charCodeAt(0));
    const valid = await crypto.subtle.verify("HMAC", await sessionSigningKey(env), decode(parts[1]), new TextEncoder().encode(parts[0]));
    if (!valid) return false;
    const payload = JSON.parse(new TextDecoder().decode(decode(parts[0])));
    const username = env.APP_USERNAME || env.BRP_USERNAME;
    return payload.sub === username && Number(payload.exp) > Math.floor(Date.now() / 1000);
  } catch { return false; }
}
async function brpLogin(env) {
  const response = await fetch(`${API_BASE}/auth/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json", "Accept": "application/json",
      "X-Request-Source": "mobilityweb",
      "Origin": "https://friskissvettis.goactivebooking.com",
      "Referer": "https://friskissvettis.goactivebooking.com/"
    },
    body: JSON.stringify({ username: env.BRP_USERNAME, password: env.BRP_PASSWORD })
  });
  if (!response.ok) throw new Error(`BRP login failed (${response.status})`);
  const data = await response.json();
  if (!data.access_token) throw new Error("BRP returned no access token");
  return data.access_token;
}
function brpHeaders(token) {
  return {
    "Authorization": `Bearer ${token}`, "Accept": "application/json", "Content-Type": "application/json",
    "X-Request-Source": "mobilityweb",
    "Origin": "https://friskissvettis.goactivebooking.com",
    "Referer": "https://friskissvettis.goactivebooking.com/"
  };
}
async function readBrpResponse(response) {
  const text = await response.text();
  if (!text) return null;
  try { return JSON.parse(text); } catch { return { message: text.slice(0, 1000) }; }
}
function b64urlBytes(value) { const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4); const raw = atob(padded); return Uint8Array.from(raw, c => c.charCodeAt(0)); }
function toB64url(bytes) { let binary = ""; for (const b of new Uint8Array(bytes)) binary += String.fromCharCode(b); return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, ""); }
function bytes(...parts) { const arrays = parts.map(x => x instanceof Uint8Array ? x : new Uint8Array(x)); const out = new Uint8Array(arrays.reduce((n,x)=>n+x.length,0)); let offset=0; for (const arr of arrays) { out.set(arr,offset); offset+=arr.length; } return out; }
async function hkdfBits(ikm, salt, info, length) { const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]); return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8)); }
async function sendWebPush(subscription, payload, env) {
  if (!env.VAPID_PRIVATE_KEY || !env.VAPID_PUBLIC_KEY) return;
  const endpoint = new URL(subscription.endpoint); const now = Math.floor(Date.now()/1000);
  const header = toB64url(new TextEncoder().encode(JSON.stringify({typ:"JWT",alg:"ES256"})));
  const claims = toB64url(new TextEncoder().encode(JSON.stringify({aud:endpoint.origin,exp:now+12*60*60,sub:env.VAPID_SUBJECT||"https://jb1111111111.github.io/"})));
  const unsigned = header+"."+claims;
  const vapidPublic = b64urlBytes(env.VAPID_PUBLIC_KEY); const vapidPrivateJwk = { kty:"EC", crv:"P-256", x:toB64url(vapidPublic.slice(1,33)), y:toB64url(vapidPublic.slice(33,65)), d:env.VAPID_PRIVATE_KEY, ext:true, key_ops:["sign"] };
  const privateKey = await crypto.subtle.importKey("jwk", vapidPrivateJwk, {name:"ECDSA",namedCurve:"P-256"}, false, ["sign"]);
  const signature = await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"}, privateKey, new TextEncoder().encode(unsigned));
  const jwt = unsigned+"."+toB64url(signature);
  const clientPublic = b64urlBytes(subscription.keys.p256dh); const authSecret = b64urlBytes(subscription.keys.auth);
  const clientKey = await crypto.subtle.importKey("raw", clientPublic, {name:"ECDH",namedCurve:"P-256"}, false, []);
  const serverPair = await crypto.subtle.generateKey({name:"ECDH",namedCurve:"P-256"}, true, ["deriveBits"]);
  const serverPublic = new Uint8Array(await crypto.subtle.exportKey("raw", serverPair.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({name:"ECDH",public:clientKey},serverPair.privateKey,256));
  const ikm = await hkdfBits(shared, authSecret, bytes(new TextEncoder().encode("WebPush: info\0"),clientPublic,serverPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdfBits(ikm,salt,new TextEncoder().encode("Content-Encoding: aes128gcm\0"),16);
  const nonce = await hkdfBits(ikm,salt,new TextEncoder().encode("Content-Encoding: nonce\0"),12);
  const aesKey = await crypto.subtle.importKey("raw",cek,{name:"AES-GCM"},false,["encrypt"]);
  const plain = bytes(new TextEncoder().encode(JSON.stringify(payload)),new Uint8Array([2]));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv:nonce,tagLength:128},aesKey,plain));
  const rs = new Uint8Array([0,0,16,0]); const headerBytes = bytes(salt,rs,new Uint8Array([serverPublic.length]),serverPublic,cipher);
  const response = await fetch(subscription.endpoint,{method:"POST",headers:{"Authorization":"vapid t="+jwt+", k="+env.VAPID_PUBLIC_KEY,"Content-Encoding":"aes128gcm","Content-Type":"application/octet-stream","TTL":"86400"},body:headerBytes});
  if (response.status === 404 || response.status === 410) return false;
  if (!response.ok) throw new Error("Push service returned "+response.status); return true;
}
async function sendAutobookingPush(env, item, status, detail) {
  if (!env.DB || !env.VAPID_PRIVATE_KEY || !env.VAPID_PUBLIC_KEY) return;
  const result = await env.DB.prepare("SELECT endpoint, p256dh, auth FROM push_subscriptions").all();
  const messages = {booked:"Din plats är bokad.",waitlisted:"Du har fått en reservplats.",failed:"Autobokningen misslyckades."};
  const payload = {title: status === "failed" ? "Friskis – autobokning misslyckades" : "Friskis – autobokning", body:(item.name||"Passet")+": "+(messages[status]||status)+(detail?" "+detail:""),url:"/Friskis_lediga_klasser/"};
  for (const row of (result.results||[])) { try { const ok=await sendWebPush({endpoint:row.endpoint,keys:{p256dh:row.p256dh,auth:row.auth}},payload,env); if(ok===false) await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(row.endpoint).run(); } catch {} }
}
async function checkWaitlistPromotions(env) {
  if (!env.DB || !env.BRP_USERNAME || !env.BRP_PASSWORD) return;
  const pending = await env.DB.prepare("SELECT * FROM autobookings WHERE status = 'waitlisted'").all();
  if (!pending.results?.length) return;
  const token = await brpLogin(env);
  const response = await fetch(`${API_BASE}/customers/${CUSTOMER_ID}/bookings/groupactivities?startTimePoint=${encodeURIComponent(new Date().toISOString())}`, { headers: brpHeaders(token) });
  const data = await readBrpResponse(response); if (!response.ok) throw new Error("Kunde inte kontrollera reservplatser hos BRP: " + response.status);
  const bookings = Array.isArray(data) ? data : data?.items || data?.data || data?.results || [];
  for (const item of pending.results) {
    const match = bookings.find(b => Number(b.groupActivity?.id) === Number(item.activity_id) && b.duration?.start && Math.abs(new Date(b.duration.start).getTime()-new Date(item.start_at).getTime()) < 60000);
    if (match?.groupActivityBooking?.id && !match.waitingListBooking?.id) {
      await env.DB.prepare("UPDATE autobookings SET status = 'booked', booking_id = ?, booking_type = 'groupActivityBooking', last_error = NULL, updated_at = ? WHERE id = ?").bind(String(match.groupActivityBooking.id), new Date().toISOString(), item.id).run();
      await sendAutobookingPush(env, item, "booked", "Din reservplats har blivit en vanlig bokning.");
    }
  }
}
export default {
  async scheduled(controller, env, ctx) { ctx.waitUntil(checkWaitlistPromotions(env)); },
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    if (origin && origin !== ALLOWED_ORIGIN) return new Response("Origin not allowed", { status: 403 });
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders() });
    const url = new URL(request.url);
    if (url.pathname === "/" && request.method === "GET") return jsonResponse({ message: "Friskis API is running. Use /classes." });
    if (request.method === "POST" && url.pathname === "/verify") {
      if (!(env.APP_USERNAME || env.BRP_USERNAME) || !env.APP_PASSWORD) return jsonResponse({ error: "BRP_USERNAME (or APP_USERNAME) and APP_PASSWORD must be configured in Cloudflare" }, 503);
      let body;
      try { body = await request.json(); } catch { return jsonResponse({ error: "Invalid JSON body" }, 400); }
      if (!validSecret(body?.username, env.APP_USERNAME || env.BRP_USERNAME) || !validSecret(body?.password, env.APP_PASSWORD)) {
        return jsonResponse({ error: "Fel användarnamn eller lösenord" }, 401);
      }
      const token = await createAppSession(body.username, env);
      return jsonResponse({ success: true, token, expiresIn: 30 * 24 * 60 * 60 });
    }

    if (!env.BRP_USERNAME || !env.BRP_PASSWORD) return jsonResponse({ error: "BRP credentials are not configured" }, 500);
    try {
      if (request.method === "GET" && url.pathname === "/push-key") return jsonResponse({ publicKey: env.VAPID_PUBLIC_KEY || null });
      if (request.method === "POST" && url.pathname === "/push-subscriptions") {
        if (!(await appAuthorized(request, env))) return jsonResponse({ error: "Inloggning krävs" }, 401);
        let sub; try { sub = await request.json(); } catch { return jsonResponse({ error: "Invalid JSON body" }, 400); }
        if (typeof sub?.endpoint !== "string" || !sub.endpoint.startsWith("https://") || !sub.keys?.p256dh || !sub.keys?.auth) return jsonResponse({ error: "Ogiltig push-prenumeration" }, 400);
        await env.DB.prepare("INSERT OR REPLACE INTO push_subscriptions (endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?)").bind(sub.endpoint, sub.keys.p256dh, sub.keys.auth, new Date().toISOString()).run();
        return jsonResponse({ success: true });
      }
      if (request.method === "DELETE" && url.pathname === "/push-subscriptions") {
        if (!(await appAuthorized(request, env))) return jsonResponse({ error: "Inloggning krävs" }, 401);
        let body; try { body = await request.json(); } catch { return jsonResponse({ error: "Invalid JSON body" }, 400); }
        if (typeof body?.endpoint !== "string") return jsonResponse({ error: "Endpoint saknas" }, 400);
        await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(body.endpoint).run();
        return jsonResponse({ success: true });
      }
      if (url.pathname === "/autobookings" && request.method === "GET") {
        if (!(await appAuthorized(request, env))) return jsonResponse({ error: "Inloggning krävs" }, 401);
        const result = await env.DB.prepare("SELECT * FROM autobookings WHERE status <> 'confirmed' AND status <> 'cancelled' ORDER BY start_at").all();
        return jsonResponse({ autobookings: result.results || [] });
      }
      if (url.pathname === "/autobookings" && request.method === "POST") {
        if (!(await appAuthorized(request, env))) return jsonResponse({ error: "Inloggning krävs" }, 401);
        let body; try { body = await request.json(); } catch { return jsonResponse({ error: "Invalid JSON body" }, 400); }
        const activityId = Number(body?.activityId);
        if (!Number.isSafeInteger(activityId) || activityId <= 0) return jsonResponse({ error: "Ogiltigt pass-ID" }, 400);
        const token = await brpLogin(env);
        const now = new Date(); const end = new Date(now.getTime() + 14 * 86400000);
        const params = new URLSearchParams(); for (const id of BUSINESS_UNITS) params.append("businessUnit", String(id));
        params.set("customer", String(CUSTOMER_ID)); params.set("groupActivitiesFor", "web"); params.set("period.start", now.toISOString()); params.set("period.end", end.toISOString()); params.set("webCategory", "22");
        const classResponse = await fetch(`${API_BASE}/apps/59/groupactivities?${params.toString()}`, { headers: brpHeaders(token) });
        const classData = await readBrpResponse(classResponse);
        if (!classResponse.ok) return jsonResponse({ error: "Kunde inte kontrollera passet hos BRP", details: classData }, 502);
        const classes = Array.isArray(classData) ? classData : classData?.groupActivities || classData?.items || classData?.data || classData?.results || [];
        const pass = classes.find(x => Number(x.id || x.groupActivity?.id) === activityId && BUSINESS_UNITS.includes(Number(x.businessUnit?.id)) && !x.cancelled);
        if (!pass || !pass.duration?.start || !pass.duration?.end) return jsonResponse({ error: "Passet finns inte längre bland de bokningsbara passen." }, 404);
        const startAt = new Date(pass.duration.start); const endAt = new Date(pass.duration.end);
        const opensAt = new Date(endAt.getTime()); opensAt.setDate(opensAt.getDate() - 7); opensAt.setMinutes(opensAt.getMinutes() + 30);
        if (opensAt.getTime() <= Date.now()) return jsonResponse({ error: "Passet har redan öppnat för bokning. Använd den vanliga bokningsknappen." }, 409);
        if (startAt.getTime() - Date.now() <= 6 * 60000) return jsonResponse({ error: "Det är för sent att boka passet." }, 409);
        const duplicate = await env.DB.prepare("SELECT id FROM autobookings WHERE activity_id = ? AND status IN ('pending','trying') LIMIT 1").bind(activityId).first();
        if (duplicate) return jsonResponse({ error: "Det finns redan en aktiv autobokning för passet." }, 409);
        const id = crypto.randomUUID(); const createdAt = new Date().toISOString();
        await env.DB.prepare("INSERT INTO autobookings (id, activity_id, name, business_unit_id, business_unit_name, start_at, end_at, open_at, status, attempts, last_error, booking_id, booking_type, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, NULL, NULL, NULL, ?, ?)").bind(id, activityId, pass.name || pass.groupActivityProduct?.name || "Träningspass", Number(pass.businessUnit.id), pass.businessUnit.name || "", startAt.toISOString(), endAt.toISOString(), opensAt.toISOString(), createdAt, createdAt).run();
        const stub = env.AUTOBOOKING.get(env.AUTOBOOKING.idFromName(id));
        await stub.fetch("https://autobooking.internal/schedule", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, runAt: opensAt.getTime() }) });
        return jsonResponse({ success: true, autobooking: { id, activity_id: activityId, status: "pending", open_at: opensAt.toISOString() } }, 201);
      }
      const autoMatch = url.pathname.match(/^\/autobookings\/([a-f0-9-]+)(?:\/(confirm))?$/i);
      if (autoMatch && request.method === "DELETE" && !autoMatch[2]) {
        if (!(await appAuthorized(request, env))) return jsonResponse({ error: "Inloggning krävs" }, 401);
        const id = autoMatch[1];
        await env.DB.prepare("UPDATE autobookings SET status = 'cancelled', updated_at = ? WHERE id = ? AND status IN ('pending','trying')").bind(new Date().toISOString(), id).run();
        const stub = env.AUTOBOOKING.get(env.AUTOBOOKING.idFromName(id)); await stub.fetch("https://autobooking.internal/cancel", { method: "POST" });
        return jsonResponse({ success: true });
      }
      if (autoMatch && request.method === "POST" && autoMatch[2]) {
        if (!(await appAuthorized(request, env))) return jsonResponse({ error: "Inloggning krävs" }, 401);
        await env.DB.prepare("UPDATE autobookings SET status = 'confirmed', updated_at = ? WHERE id = ? AND status = 'failed'").bind(new Date().toISOString(), autoMatch[1]).run();
        return jsonResponse({ success: true });
      }
      if (request.method === "GET" && url.pathname === "/classes") {
        if (!(await appAuthorized(request, env))) return jsonResponse({ error: "Inloggning krävs" }, 401);
        const token = await brpLogin(env);
        const now = new Date();
        const end = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);
        const params = new URLSearchParams();
        for (const id of BUSINESS_UNITS) params.append("businessUnit", String(id));
        params.set("customer", String(CUSTOMER_ID));
        params.set("groupActivitiesFor", "web");
        params.set("period.start", now.toISOString());
        params.set("period.end", end.toISOString());
        params.set("webCategory", "22");
        const response = await fetch(`${API_BASE}/apps/59/groupactivities?${params.toString()}`, { headers: brpHeaders(token) });
        const data = await readBrpResponse(response);
        if (!response.ok) return jsonResponse({ error: "Could not fetch classes from BRP", status: response.status, details: data }, 502);
        const activities = Array.isArray(data) ? data : data?.groupActivities || data?.items || data?.data || data?.results || [];
        const classes = activities.filter(activity => BUSINESS_UNITS.includes(Number(activity.businessUnit?.id)) && !activity.cancelled && activity.duration?.start);
        return jsonResponse({ groupActivities: classes, count: classes.length, fetchedAt: new Date().toISOString() });
      }
      if (request.method === "GET" && url.pathname === "/description") {
        if (!(await appAuthorized(request, env))) return jsonResponse({ error: "Inloggning krävs" }, 401);
        const productId = Number(url.searchParams.get("productId"));
        const businessUnitId = Number(url.searchParams.get("businessUnit"));
        if (!Number.isSafeInteger(productId) || productId <= 0) return jsonResponse({ error: "productId måste vara ett giltigt ID" }, 400);
        if (!BUSINESS_UNITS.includes(businessUnitId)) return jsonResponse({ error: "Ogiltig businessUnit" }, 400);
        const token = await brpLogin(env);
        const params = new URLSearchParams({ businessUnit: String(businessUnitId), customer: String(CUSTOMER_ID) });
        const response = await fetch(`${API_BASE}/products/groupactivities/${productId}?${params.toString()}`, { headers: brpHeaders(token) });
        const data = await readBrpResponse(response);
        if (!response.ok) return jsonResponse({ error: "Kunde inte hämta passbeskrivningen från BRP", status: response.status, details: data }, 502);
        const product = data?.product || data?.groupActivityProduct || data;
        return jsonResponse({ product, fetchedAt: new Date().toISOString() });
      }
      if (request.method === "GET" && url.pathname === "/bookings") {
        if (!(env.APP_USERNAME || env.BRP_USERNAME) || !env.APP_PASSWORD) return jsonResponse({ error: "BRP_USERNAME (or APP_USERNAME) and APP_PASSWORD must be configured in Cloudflare" }, 503);
        if (!(await appAuthorized(request, env))) return jsonResponse({ error: "Inloggning krävs" }, 401);
        const token = await brpLogin(env);
        const startTimePoint = url.searchParams.get("startTimePoint") || new Date().toISOString();
        const params = new URLSearchParams({ startTimePoint });
        const response = await fetch(`${API_BASE}/customers/${CUSTOMER_ID}/bookings/groupactivities?${params.toString()}`, { headers: brpHeaders(token) });
        const data = await readBrpResponse(response);
        if (!response.ok) return jsonResponse({ error: "Could not fetch bookings from BRP", status: response.status, details: data }, 502);
        const bookings = Array.isArray(data) ? data : data?.items || data?.data || data?.results || [];
        return jsonResponse({ bookings, count: bookings.length, fetchedAt: new Date().toISOString() });
      }
      if (request.method === "POST" || request.method === "DELETE") {
        if (!(env.APP_USERNAME || env.BRP_USERNAME) || !env.APP_PASSWORD) return jsonResponse({ error: "BRP_USERNAME (or APP_USERNAME) and APP_PASSWORD must be configured in Cloudflare" }, 503);
        if (!(await appAuthorized(request, env))) return jsonResponse({ error: "Inloggning krävs" }, 401);
        const token = await brpLogin(env);
        if (request.method === "POST" && url.pathname === "/bookings") {
          let body;
          try { body = await request.json(); } catch { return jsonResponse({ error: "Invalid JSON body" }, 400); }
          const groupActivity = Number(body?.groupActivity);
          if (!Number.isSafeInteger(groupActivity) || groupActivity <= 0) return jsonResponse({ error: "groupActivity måste vara ett giltigt aktivitets-ID" }, 400);
          const response = await fetch(`${API_BASE}/customers/${CUSTOMER_ID}/bookings/groupactivities`, {
            method: "POST", headers: brpHeaders(token),
            body: JSON.stringify({ groupActivity, allowWaitingList: body?.allowWaitingList === true })
          });
          const data = await readBrpResponse(response);
          if (!response.ok) return jsonResponse({ error: "BRP kunde inte boka passet", status: response.status, details: data }, response.status === 401 ? 502 : (response.status >= 400 && response.status < 500 ? response.status : 502));
          return jsonResponse({ success: true, booking: data }, response.status);
        }
        const match = url.pathname.match(/^\/bookings\/(\d+)$/);
        if (request.method === "DELETE" && match) {
          const bookingId = match[1];
          const requestedType = url.searchParams.get("bookingType") || "groupActivityBooking";
          const bookingType = requestedType === "waitingListBooking" ? "waitingListBooking" : "groupActivityBooking";
          const response = await fetch(`${API_BASE}/customers/${CUSTOMER_ID}/bookings/groupactivities/${bookingId}?allowLateCancellationWithNoShow=false&bookingType=${encodeURIComponent(bookingType)}`, {
            method: "DELETE", headers: brpHeaders(token)
          });
          const data = await readBrpResponse(response);
          if (!response.ok) return jsonResponse({ error: "BRP kunde inte avboka passet", status: response.status, details: data }, response.status >= 400 && response.status < 500 ? response.status : 502);
          return jsonResponse({ success: true, bookingId }, 200);
        }
      }
      return jsonResponse({ error: "Not found or method not allowed" }, 404);
    } catch (error) {
      return jsonResponse({ error: "Unexpected server error", message: String(error.message || error) }, 500);
    }
  }
};

export class AutoBookingObject {
  constructor(state, env) { this.state = state; this.env = env; }
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/acquire") { const lockedAt = await this.state.storage.get("lockedAt"); if (lockedAt && Date.now() - lockedAt < 60000) return new Response("locked", { status: 409 }); await this.state.storage.put("lockedAt", Date.now()); return new Response("acquired"); }
    if (url.pathname === "/release") { await this.state.storage.delete("lockedAt"); return new Response("released"); }
    if (url.pathname === "/schedule" && request.method === "POST") { const body = await request.json(); await this.state.storage.put("autobookingId", body.id); await this.state.storage.setAlarm(Math.max(Date.now(), Number(body.runAt))); return new Response("scheduled"); }
    if (url.pathname === "/cancel") { await this.state.storage.deleteAlarm(); return new Response("cancelled"); }
    return new Response("not found", { status: 404 });
  }
  async alarm() {
    const id = await this.state.storage.get("autobookingId"); if (!id) return;
    const db = this.env.DB; const item = await db.prepare("SELECT * FROM autobookings WHERE id = ?").bind(id).first();
    if (!item || item.status === "cancelled" || item.status === "confirmed" || item.status === "booked" || item.status === "waitlisted") return;
    const now = Date.now(); const openAt = new Date(item.open_at).getTime();
    if (now < openAt) { await this.state.storage.setAlarm(openAt); return; }
    const lockStub = this.env.BOOKING_LOCK.get(this.env.BOOKING_LOCK.idFromName("global"));
    const lockResponse = await lockStub.fetch("https://booking-lock.internal/acquire", { method: "POST" });
    if (!lockResponse.ok) { await this.state.storage.setAlarm(Date.now() + 1000); return; }
    const schedule = [0, 5, 10, 15, 35, 55, 75];
    const attempt = Number(item.attempts || 0) + 1;
    await db.prepare("UPDATE autobookings SET status = 'trying', attempts = ?, updated_at = ? WHERE id = ?").bind(attempt, new Date().toISOString(), id).run();
    try {
      const token = await brpLogin(this.env);
      const bookingsUrl = `${API_BASE}/customers/${CUSTOMER_ID}/bookings/groupactivities?startTimePoint=${encodeURIComponent(new Date().toISOString())}`;
      const bookingsResponse = await fetch(bookingsUrl, { headers: brpHeaders(token) }); const bookingsData = await readBrpResponse(bookingsResponse);
      if (!bookingsResponse.ok) throw new Error("Kunde inte kontrollera befintliga bokningar hos BRP (" + bookingsResponse.status + ")");
      const bookings = Array.isArray(bookingsData) ? bookingsData : bookingsData?.items || bookingsData?.data || bookingsData?.results || [];
      const already = bookings.find(b => Number(b.groupActivity?.id) === Number(item.activity_id) && (b.groupActivityBooking?.id || b.waitingListBooking?.id));
      if (already) { const isQueue = Boolean(already.waitingListBooking?.id); const bid = already.waitingListBooking?.id || already.groupActivityBooking?.id; await db.prepare("UPDATE autobookings SET status = ?, booking_id = ?, booking_type = ?, last_error = NULL, updated_at = ? WHERE id = ?").bind(isQueue ? "waitlisted" : "booked", String(bid), isQueue ? "waitingListBooking" : "groupActivityBooking", new Date().toISOString(), id).run(); await sendAutobookingPush(this.env, item, isQueue ? "waitlisted" : "booked"); return; }
      const regularBookings = bookings.filter(b => b.groupActivityBooking?.id);
      const queueCount = bookings.filter(b => b.waitingListBooking?.id).length;
      const currentParams = new URLSearchParams(); for (const bu of BUSINESS_UNITS) currentParams.append("businessUnit", String(bu)); currentParams.set("customer", String(CUSTOMER_ID)); currentParams.set("groupActivitiesFor", "web"); currentParams.set("period.start", new Date().toISOString()); currentParams.set("period.end", new Date(Date.now()+14*86400000).toISOString()); currentParams.set("webCategory", "22");
      const currentResponse = await fetch(`${API_BASE}/apps/59/groupactivities?${currentParams.toString()}`, { headers: brpHeaders(token) }); const currentData = await readBrpResponse(currentResponse);
      if (!currentResponse.ok) throw new Error("Kunde inte kontrollera passet hos BRP (" + currentResponse.status + ")");
      const currentList = Array.isArray(currentData) ? currentData : currentData?.groupActivities || currentData?.items || currentData?.data || currentData?.results || [];
      const currentPass = currentList.find(p => Number(p.id || p.groupActivity?.id) === Number(item.activity_id));
      if (!currentPass || currentPass.cancelled) throw new Error("Passet är inställt eller finns inte längre hos BRP.");
      const seats = Number(currentPass.slots?.leftToBook || 0); const allowWaitingList = seats <= 0;
      if (allowWaitingList && queueCount >= 5) throw new Error("Du har redan fem aktiva reservplatser.");
      if (!allowWaitingList && regularBookings.length >= 5) throw new Error("Maxgränsen på fem aktiva bokningar är nådd.");
      if (!allowWaitingList) { const overlap = bookings.find(b => b.groupActivityBooking?.id && b.duration?.start && b.duration?.end && new Date(b.duration.start) < new Date(item.end_at) && new Date(b.duration.end) > new Date(item.start_at)); if (overlap) throw new Error("Du har redan ett annat bokat pass som överlappar i tid."); }
      const bookResponse = await fetch(`${API_BASE}/customers/${CUSTOMER_ID}/bookings/groupactivities`, { method: "POST", headers: brpHeaders(token), body: JSON.stringify({ groupActivity: Number(item.activity_id), allowWaitingList }) });
      const bookData = await readBrpResponse(bookResponse);
      if (bookResponse.ok) {
        const waiting = Boolean(bookData?.waitingListBooking || bookData?.booking?.waitingListBooking); const booking = bookData?.groupActivityBooking || bookData?.booking?.groupActivityBooking || bookData?.waitingListBooking || bookData?.booking?.waitingListBooking;
        const bookingId = booking?.id || null; await db.prepare("UPDATE autobookings SET status = ?, booking_id = ?, booking_type = ?, last_error = NULL, updated_at = ? WHERE id = ?").bind(waiting ? "waitlisted" : "booked", bookingId ? String(bookingId) : null, waiting ? "waitingListBooking" : "groupActivityBooking", new Date().toISOString(), id).run(); await sendAutobookingPush(this.env, item, waiting ? "waitlisted" : "booked"); return;
      }
      throw new Error((bookData?.error || bookData?.message || "BRP avvisade bokningsförsöket") + " (HTTP " + bookResponse.status + ")");
    } catch (error) {
      const message = String(error?.message || error).slice(0, 500);
      if (attempt >= schedule.length) { await db.prepare("UPDATE autobookings SET status = 'failed', last_error = ?, updated_at = ? WHERE id = ?").bind(message, new Date().toISOString(), id).run(); await sendAutobookingPush(this.env, item, "failed", message); return; }
      await db.prepare("UPDATE autobookings SET status = 'pending', last_error = ?, updated_at = ? WHERE id = ?").bind(message, new Date().toISOString(), id).run();
      if (/^(Maxgränsen|Du har redan|Passet är inställt|Bokningsgränsen)/i.test(message)) { await db.prepare("UPDATE autobookings SET status = 'failed', last_error = ?, updated_at = ? WHERE id = ?").bind(message, new Date().toISOString(), id).run(); await sendAutobookingPush(this.env, item, "failed", message); return; }
      await this.state.storage.setAlarm(Date.now() + (attempt <= 3 ? 5 : 20) * 1000);
    } finally {
      await lockStub.fetch("https://booking-lock.internal/release", { method: "POST" });
    }
  }
}

export class BookingLockObject {
  constructor(state, env) { this.state = state; this.env = env; }
  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/acquire") { const lockedAt = await this.state.storage.get("lockedAt"); if (lockedAt && Date.now() - lockedAt < 60000) return new Response("locked", { status: 409 }); await this.state.storage.put("lockedAt", Date.now()); return new Response("acquired"); }
    if (path === "/release") { await this.state.storage.delete("lockedAt"); return new Response("released"); }
    return new Response("not found", { status: 404 });
  }
}
