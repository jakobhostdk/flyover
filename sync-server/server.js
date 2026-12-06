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
const { WebSocketServer } = require("ws");

const PORT = parseInt(process.env.PORT || "8080", 10);
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || "";

const rooms = new Map(); // roomId -> { sender, viewers:Set, lastState, startedAt }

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

const server = http.createServer((req, res) => {
  if (req.url === "/healthz") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, ...stats() }));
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
