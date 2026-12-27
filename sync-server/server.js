// Flyover sync — tiny WebSocket relay.
//
// One room per authenticated Google user (sub = Google's stable user id,
// parsed out of the ID token on connect). Inside each room there is at
// most one "sender" (the device whose flight is being broadcast) and any
// number of "viewers". Sender messages are fanned out verbatim.
//
// No persistence; last state is held in memory so late viewers get an
// immediate snapshot. If the sender disconnects the room empties.

"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");

const PORT = parseInt(process.env.PORT || "8080", 10);
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || "";
const DANSK_ADRESSE_TOKEN = process.env.DANSK_ADRESSE_TOKEN || "";

const rooms = new Map();  // roomId -> { sender, viewers:Set, lastState, startedAt }
const configs = new Map(); // userSub -> { ionToken, apiKey, homeLat, homeLon, parents }

// ---- Persistent config store (survives container restarts) ----
const STORE_FILE = process.env.STORE_FILE || "/data/configs.json";
let storeDirty = false;

function loadStore() {
  try {
    const raw = fs.readFileSync(STORE_FILE, "utf8");
    const obj = JSON.parse(raw);
    let n = 0;
    for (const [k, v] of Object.entries(obj || {})) {
      if (v && typeof v === "object") { configs.set(k, v); n++; }
    }
    console.log(`[sync] loaded ${n} configs from ${STORE_FILE}`);
  } catch (e) {
    if (e.code !== "ENOENT") console.warn("[sync] load error:", e.message);
  }
}

function flushStore() {
  if (!storeDirty) return;
  try {
    fs.mkdirSync(path.dirname(STORE_FILE), { recursive: true });
    const tmp = STORE_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(configs)));
    fs.renameSync(tmp, STORE_FILE);
    storeDirty = false;
  } catch (e) {
    console.warn("[sync] flush error:", e.message);
  }
}

loadStore();
setInterval(flushStore, 5000);
process.on("SIGTERM", () => { flushStore(); process.exit(0); });
process.on("SIGINT",  () => { flushStore(); process.exit(0); });

// Minimal JWT payload decode (no signature verification — the token is
// only used as a stable user id, not a privilege boundary. If GOOGLE_CLIENT_ID
// is set we at least check the aud claim matches.)
function decodeJwtPayload(token) {
  try {
    const p = token.split(".")[1];
    const pad = "=".repeat((4 - (p.length % 4)) % 4);
    const b64 = p.replace(/-/g, "+").replace(/_/g, "/") + pad;
    return JSON.parse(Buffer.from(b64, "base64").toString("utf8"));
  } catch { return null; }
}

function roomIdFromToken(token) {
  const p = decodeJwtPayload(token);
  if (!p || !p.sub) return null;
  if (GOOGLE_CLIENT_ID && p.aud && p.aud !== GOOGLE_CLIENT_ID) return null;
  if (p.exp && p.exp * 1000 < Date.now()) return null;
  return "u:" + p.sub;
}

function stats() {
  let viewers = 0, senders = 0;
  for (const r of rooms.values()) {
    if (r.sender) senders++;
    viewers += r.viewers.size;
  }
  return { rooms: rooms.size, senders, viewers };
}

function verifiedUser(req) {
  const auth = req.headers["authorization"] || "";
  const token = auth.replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  const p = decodeJwtPayload(token);
  if (!p || !p.sub) return null;
  if (GOOGLE_CLIENT_ID && p.aud && p.aud !== GOOGLE_CLIENT_ID) return null;
  if (p.exp && p.exp * 1000 < Date.now()) return null;
  return p.sub;
}

function cors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
  res.setHeader("Access-Control-Max-Age", "86400");
}

const KNOWN_CONFIG_KEYS = ["ionToken", "apiKey", "homeLat", "homeLon", "parents", "autoFollow"];

// ---- Boligsiden proxy (api.boligsiden.dk has no CORS) ---------
// boligsiden's /search/cases filters by Danish zip code (`zipCodes`).
// Small in-memory cache keyed by zip so repeated craft positions in
// the same postal district don't re-hit the upstream.
const BOLIGSIDEN_CACHE = new Map(); // key -> { at, body }
const BOLIGSIDEN_TTL_MS = 60_000;
async function proxyBoligsiden(url, res) {
  const zipRaw = url.searchParams.get("zipCodes") || url.searchParams.get("zip") || "";
  const zips = zipRaw.split(",").map((s) => s.trim()).filter((s) => /^\d{4}$/.test(s));
  if (!zips.length) {
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "zipCodes required (comma-separated 4-digit Danish postal codes)" }));
    return;
  }
  const per = Math.min(60, Math.max(1, parseInt(url.searchParams.get("per_page") || "40", 10)));
  const key = zips.sort().join(",") + "|" + per;
  const now = Date.now();
  const hit = BOLIGSIDEN_CACHE.get(key);
  if (hit && now - hit.at < BOLIGSIDEN_TTL_MS) {
    res.writeHead(200, { "Content-Type": "application/json", "X-Cache": "hit" });
    res.end(hit.body);
    return;
  }
  const upstream = "https://api.boligsiden.dk/search/cases"
    + "?zipCodes=" + zips.join(",")
    + "&per_page=" + per;
  try {
    const r = await fetch(upstream, {
      headers: { "Accept": "application/json", "User-Agent": "flyover/1.0 (+boligsiden proxy)" },
    });
    const body = await r.text();
    if (r.ok) {
      BOLIGSIDEN_CACHE.set(key, { at: now, body });
      if (BOLIGSIDEN_CACHE.size > 500) {
        for (const [k, v] of BOLIGSIDEN_CACHE) {
          if (now - v.at > BOLIGSIDEN_TTL_MS) BOLIGSIDEN_CACHE.delete(k);
        }
      }
    }
    res.writeHead(r.status, { "Content-Type": "application/json", "X-Cache": "miss" });
    res.end(body);
  } catch (e) {
    res.writeHead(502, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "upstream", message: String(e && e.message || e) }));
  }
}

// ---- Dansk Adresse API (DAWA) proxy ---------------------------
// The token is injected via env and never leaves the server. Browser
// just hits /dawa/autocomplete?q=… and /dawa/reverse?lat=&lon=.
const DAWA_CACHE = new Map(); // key -> { at, status, body }
const DAWA_TTL_MS = 60_000;
async function proxyDawa(upstreamPath, cacheKey, res) {
  if (!DANSK_ADRESSE_TOKEN) {
    res.writeHead(503, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "DANSK_ADRESSE_TOKEN not configured" }));
    return;
  }
  const now = Date.now();
  const hit = DAWA_CACHE.get(cacheKey);
  if (hit && now - hit.at < DAWA_TTL_MS) {
    res.writeHead(hit.status, { "Content-Type": "application/json", "X-Cache": "hit" });
    res.end(hit.body);
    return;
  }
  try {
    const r = await fetch("https://api.danskadresseapi.dk" + upstreamPath, {
      headers: {
        "Authorization": "Bearer " + DANSK_ADRESSE_TOKEN,
        "Accept": "application/json",
        "User-Agent": "flyover/1.0",
      },
    });
    const body = await r.text();
    DAWA_CACHE.set(cacheKey, { at: now, status: r.status, body });
    if (DAWA_CACHE.size > 1000) {
      for (const [k, v] of DAWA_CACHE) {
        if (now - v.at > DAWA_TTL_MS) DAWA_CACHE.delete(k);
      }
    }
    res.writeHead(r.status, { "Content-Type": "application/json", "X-Cache": "miss" });
    res.end(body);
  } catch (e) {
    res.writeHead(502, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "upstream", message: String(e && e.message || e) }));
  }
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  cors(res);
  if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }

  if (url.pathname === "/boligsiden/cases" && req.method === "GET") {
    proxyBoligsiden(url, res);
    return;
  }

  if (url.pathname === "/dawa/autocomplete" && req.method === "GET") {
    const q = (url.searchParams.get("q") || "").trim();
    if (q.length < 2) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end("[]");
      return;
    }
    const per = Math.min(20, Math.max(1, parseInt(url.searchParams.get("per_page") || "10", 10)));
    const qs = "q=" + encodeURIComponent(q) + "&per_side=" + per;
    proxyDawa("/dawa/autocomplete?" + qs, "ac|" + q.toLowerCase() + "|" + per, res);
    return;
  }

  if (url.pathname === "/dawa/reverse" && req.method === "GET") {
    const lat = parseFloat(url.searchParams.get("lat"));
    const lon = parseFloat(url.searchParams.get("lon"));
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "lat and lon required" }));
      return;
    }
    // DAWA reverse takes x=lon, y=lat; "mini" keeps the payload small.
    const qs = "x=" + lon.toFixed(6) + "&y=" + lat.toFixed(6) + "&struktur=mini";
    const cacheKey = "rv|" + lat.toFixed(3) + "," + lon.toFixed(3);
    proxyDawa("/dawa/adgangsadresser/reverse?" + qs, cacheKey, res);
    return;
  }

  if (url.pathname === "/healthz") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, ...stats(), configs: configs.size }));
    return;
  }

  if (url.pathname === "/config") {
    const uid = verifiedUser(req);
    if (!uid) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "invalid token" }));
      return;
    }
    if (req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(configs.get(uid) || {}));
      return;
    }
    if (req.method === "POST" || req.method === "PUT") {
      let body = "";
      req.on("data", (c) => {
        body += c;
        if (body.length > 20000) { req.destroy(); }
      });
      req.on("end", () => {
        try {
          const data = JSON.parse(body);
          const saved = Object.assign({}, configs.get(uid) || {});
          for (const k of KNOWN_CONFIG_KEYS) {
            if (!(k in data)) continue;
            const v = data[k];
            if (typeof v === "string") {
              const trimmed = v.replace(/\s+/g, "");
              // Don't let an empty-string push blank out a previously
              // saved token / key — treat empty as "unchanged".
              if (trimmed === "" && saved[k]) continue;
              saved[k] = trimmed;
            } else if (typeof v === "number" || typeof v === "boolean") {
              saved[k] = v;
            }
          }
          configs.set(uid, saved);
          storeDirty = true;
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, saved }));
        } catch {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "bad json" }));
        }
      });
      return;
    }
    res.writeHead(405); res.end();
    return;
  }

  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end("flyover sync\n");
});

const wss = new WebSocketServer({ server, path: "/ws" });

wss.on("connection", (ws, req) => {
  const url = new URL(req.url, "http://localhost");
  const token = url.searchParams.get("token") || "";
  // role: "auto" (default) picks viewer if a sender already exists in
  // the room, otherwise becomes the sender. "send"/"view" force it.
  const roleReq = (url.searchParams.get("role") || "auto").toLowerCase();
  const roomId = roomIdFromToken(token);

  if (!roomId) {
    ws.send(JSON.stringify({ type: "error", message: "invalid or missing token" }));
    ws.close();
    return;
  }

  let room = rooms.get(roomId);
  if (!room) {
    room = { sender: null, viewers: new Set(), lastState: null, startedAt: 0 };
    rooms.set(roomId, room);
  }

  // Resolve the actual role
  let role = roleReq;
  if (role === "auto") role = room.sender ? "view" : "send";

  let kind;
  if (role === "send") {
    if (room.sender && room.sender !== ws) {
      try {
        room.sender.send(JSON.stringify({ type: "replaced" }));
        room.sender.close();
      } catch {}
    }
    room.sender = ws;
    room.startedAt = Date.now();
    kind = "sender";
  } else {
    room.viewers.add(ws);
    kind = "viewer";
  }

  ws.send(JSON.stringify({
    type: "joined",
    role: kind,
    viewers: room.viewers.size,
    hasSender: !!room.sender,
  }));

  // Broadcast viewer count changes to the sender
  function notifyViewers() {
    if (room.sender && room.sender.readyState === 1) {
      try { room.sender.send(JSON.stringify({ type: "viewers", n: room.viewers.size })); } catch {}
    }
  }
  notifyViewers();

  // Replay the latest snapshot to a new viewer
  if (kind === "viewer" && room.lastState) {
    ws.send(room.lastState);
  }

  ws.on("message", (data) => {
    if (kind !== "sender") return; // viewers can't broadcast
    const txt = typeof data === "string" ? data : data.toString();
    room.lastState = txt;
    for (const v of room.viewers) {
      if (v.readyState === 1) {
        try { v.send(txt); } catch {}
      }
    }
  });

  ws.on("close", () => {
    if (kind === "sender") {
      if (room.sender === ws) room.sender = null;
      // Tell viewers the broadcast ended
      for (const v of room.viewers) {
        if (v.readyState === 1) {
          try { v.send(JSON.stringify({ type: "sender_left" })); } catch {}
        }
      }
    } else {
      room.viewers.delete(ws);
      notifyViewers();
    }
    if (!room.sender && !room.viewers.size) rooms.delete(roomId);
  });
});

// Heartbeat — kill dead connections
setInterval(() => {
  for (const client of wss.clients) {
    if (client.readyState !== 1) continue;
    try { client.ping(); } catch {}
  }
}, 25_000);

server.listen(PORT, () => {
  console.log(`[sync] listening on :${PORT}` +
    (GOOGLE_CLIENT_ID ? ` (aud=${GOOGLE_CLIENT_ID.slice(0, 16)}…)` : " (no aud check)"));
});
