// Flyover — a toy flight over home.
// CesiumJS globe, simple controls, autopilot, waypoint ribbon,
// morphs plane → car → boat based on what's beneath you.
// No crashing. Only cruising.

(() => {
  "use strict";

  // ------------------------------------------------------------
  //  Config (persisted via localStorage)
  // ------------------------------------------------------------
  const CONFIG_KEY = "flyover.config.v1";
  const loadConfig = () => {
    try { return JSON.parse(localStorage.getItem(CONFIG_KEY)) || {}; }
    catch { return {}; }
  };
  const saveConfig = (c) => localStorage.setItem(CONFIG_KEY, JSON.stringify(c));

  // ------------------------------------------------------------
  //  DOM shortcuts
  // ------------------------------------------------------------
  const $ = (id) => document.getElementById(id);
  const setup = $("setup");
  const startBtn = $("startBtn");
  const cog = $("cog");

  // ------------------------------------------------------------
  //  Google Sign-In (optional) — only engages if a client ID
  //  was injected at container start via /config.js.
  // ------------------------------------------------------------
  const USER_KEY = "flyover.user.v1";
  const GOOGLE_CLIENT_ID = (window.FLYOVER_CONFIG && window.FLYOVER_CONFIG.googleClientId) || "";

  function loadUser() {
    try { return JSON.parse(localStorage.getItem(USER_KEY)); } catch { return null; }
  }
  function saveUser(u) {
    if (u) localStorage.setItem(USER_KEY, JSON.stringify(u));
    else   localStorage.removeItem(USER_KEY);
  }
  function b64urlDecode(s) {
    s = s.replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    return atob(s);
  }

  function renderUserChip() {
    const user = loadUser();
    const userEl = $("user");
    const signInEl = $("signIn");
    const syncBtn = $("sync");
    if (!userEl || !signInEl) return;
    if (user) {
      userEl.hidden = false;
      signInEl.hidden = true;
      $("userAvatar").src = user.picture || "";
      $("userName").textContent = user.name ? user.name.split(" ")[0] : user.email || "Pilot";
      if (syncBtn) syncBtn.hidden = false;
    } else {
      userEl.hidden = true;
      signInEl.hidden = !GOOGLE_CLIENT_ID;
      if (syncBtn) syncBtn.hidden = true;
    }
  }

  window.handleGoogleCredential = function (resp) {
    try {
      const payload = JSON.parse(b64urlDecode(resp.credential.split(".")[1]));
      saveUser({
        sub: payload.sub,
        email: payload.email,
        name: payload.name,
        picture: payload.picture,
      });
      // Keep the raw JWT so the sync backend can verify identity
      localStorage.setItem("flyover.user.id_token", resp.credential);
      window.__authInvalid = false;
      renderUserChip();
      // Sign-in is the natural moment to pull a saved config from the
      // backend so a fresh browser picks up your Ion / Maps tokens.
      if (typeof window.__pullRemoteConfig === "function") {
        window.__pullRemoteConfig();
      }
    } catch (e) {
      console.error("Google sign-in parse failed", e);
    }
  };

  function tokenExpired() {
    const t = localStorage.getItem("flyover.user.id_token");
    if (!t) return true;
    try {
      const payload = JSON.parse(b64urlDecode(t.split(".")[1]));
      if (!payload.exp) return false;
      return payload.exp * 1000 < Date.now() + 10_000;
    } catch { return true; }
  }

  function initGoogleSignIn() {
    if (!GOOGLE_CLIENT_ID) return;
    if (!window.google || !window.google.accounts || !window.google.accounts.id) {
      setTimeout(initGoogleSignIn, 250);
      return;
    }
    window.google.accounts.id.initialize({
      client_id: GOOGLE_CLIENT_ID,
      callback: window.handleGoogleCredential,
      use_fedcm_for_prompt: true,
      auto_select: true,
    });
    const slot = $("signIn");
    if (slot) {
      slot.textContent = "";
      slot.classList.add("g-slot");
      window.google.accounts.id.renderButton(slot, {
        type: "standard",
        theme: "outline",
        size: "medium",
        text: "signin_with",
        shape: "pill",
      });
    }
    // One Tap on load — needed both when nobody's signed in yet AND
    // when the cached token has expired, so the Google backdrop can
    // issue a fresh ID token without the user clicking anything.
    if (!loadUser() || tokenExpired()) {
      window.google.accounts.id.prompt();
    }

    // Keep re-prompting if the token goes stale during a long session.
    setInterval(() => {
      if (loadUser() && tokenExpired()) {
        window.google.accounts.id.prompt();
      }
    }, 5 * 60_000);
  }

  $("signOut").addEventListener("click", () => {
    saveUser(null);
    localStorage.removeItem("flyover.user.id_token");
    if (window.google?.accounts?.id) {
      window.google.accounts.id.disableAutoSelect();
    }
    renderUserChip();
  });

  renderUserChip();
  initGoogleSignIn();

  // ------------------------------------------------------------
  //  Setup screen
  // ------------------------------------------------------------
  const cfg = loadConfig();
  if (cfg.homeLat != null) $("homeLat").value = cfg.homeLat;
  if (cfg.homeLon != null) $("homeLon").value = cfg.homeLon;
  if (cfg.apiKey) $("apiKey").value = cfg.apiKey;
  if (cfg.ionToken && $("ionToken")) $("ionToken").value = cfg.ionToken;

  startBtn.addEventListener("click", () => {
    const lat = parseFloat($("homeLat").value) || 55.6761;
    const lon = parseFloat($("homeLon").value) || 12.5683;
    const apiKey = ($("apiKey").value || "").trim();
    const ionToken = ($("ionToken") && $("ionToken").value || cfg.ionToken || "").trim();
    const config = { homeLat: lat, homeLon: lon, apiKey, ionToken };
    saveConfig(config);
    setup.classList.add("hidden");
    launch(config);
  });
  // ------------------------------------------------------------
  //  Settings dialog (⚙) — quick tile-key editor without the
  //  whole "clear for takeoff" first-run form.
  // ------------------------------------------------------------
  const settingsEl = $("settings");
  const setIonEl = $("setIon"), setGoogleEl = $("setGoogle");
  const setSaveBtn = $("setSave"), setCloseBtn = $("setClose");
  const setStatusEl = $("setStatus");

  function openSettings() {
    const c = loadConfig();
    setIonEl.value = c.ionToken || "";
    setGoogleEl.value = c.apiKey || "";
    $("setParents").checked = c.parents !== false; // default true
    $("setAutoFollow").checked = !!c.autoFollow;
    setStatusEl.textContent = "";
    setStatusEl.classList.remove("saved");
    settingsEl.hidden = false;
    setIonEl.focus();
  }
  function closeSettings() { settingsEl.hidden = true; }

  cog.addEventListener("click", openSettings);
  setCloseBtn.addEventListener("click", closeSettings);
  settingsEl.addEventListener("click", (e) => { if (e.target === settingsEl) closeSettings(); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !settingsEl.hidden) closeSettings();
  });
  // Strip ALL whitespace — not just ends — because pasted tokens
  // (especially JWTs copied across chats) sometimes carry stray
  // spaces inside and Ion silently rejects them as INVALID_TOKEN.
  const cleanToken = (s) => (s || "").replace(/\s+/g, "");

  setSaveBtn.addEventListener("click", async () => {
    const c = loadConfig();
    c.ionToken = cleanToken(setIonEl.value);
    c.apiKey = cleanToken(setGoogleEl.value);
    c.parents = $("setParents").checked;
    c.autoFollow = $("setAutoFollow").checked;
    saveConfig(c);
    setStatusEl.textContent = "Saving…";
    setStatusEl.classList.remove("saved");
    // Mirror to backend so other devices pick it up
    const tok = localStorage.getItem("flyover.user.id_token");
    if (tok) {
      try {
        await fetch(((location.hostname === "localhost" || location.hostname === "127.0.0.1")
            ? "http://localhost:8080" : "https://sync.flyover.traeck.it") + "/config", {
          method: "POST",
          headers: { "Authorization": "Bearer " + tok, "Content-Type": "application/json" },
          body: JSON.stringify(Object.fromEntries(
            Object.entries({
              ionToken: c.ionToken, apiKey: c.apiKey,
              homeLat: c.homeLat, homeLon: c.homeLon,
              parents: c.parents, autoFollow: c.autoFollow,
            }).filter(([, v]) => !(typeof v === "string" && v === ""))
          )),
        });
      } catch {}
    }
    setStatusEl.textContent = "Saved. Reloading…";
    setStatusEl.classList.add("saved");
    setTimeout(() => location.reload(), 600);
  });

  // Auto-launch if config already there
  if (cfg.homeLat != null && cfg.homeLon != null) {
    // allow a tick so Cesium's script loads
    requestAnimationFrame(() => {
      setup.classList.add("hidden");
      launch(cfg);
    });
  }

  // ------------------------------------------------------------
  //  Math helpers
  // ------------------------------------------------------------
  const R_EARTH = 6_371_000;
  const toRad = (d) => (d * Math.PI) / 180;
  const toDeg = (r) => (r * 180) / Math.PI;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const lerp  = (a, b, t) => a + (b - a) * clamp(t, 0, 1);

  function haversine(lat1, lon1, lat2, lon2) {
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 2 * R_EARTH * Math.asin(Math.sqrt(a));
  }
  function bearingDeg(lat1, lon1, lat2, lon2) {
    const dLon = toRad(lon2 - lon1);
    const y = Math.sin(dLon) * Math.cos(toRad(lat2));
    const x =
      Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
      Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLon);
    return (toDeg(Math.atan2(y, x)) + 360) % 360;
  }
  function moveByBearing(lat, lon, bearing, meters) {
    const br = toRad(bearing);
    const d = meters / R_EARTH;
    const lat1 = toRad(lat), lon1 = toRad(lon);
    const lat2 = Math.asin(
      Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(br)
    );
    const lon2 =
      lon1 +
      Math.atan2(
        Math.sin(br) * Math.sin(d) * Math.cos(lat1),
        Math.cos(d) - Math.sin(lat1) * Math.sin(lat2)
      );
    return { lat: toDeg(lat2), lon: toDeg(lon2) };
  }
  function shortestAngle(target, current) {
    let diff = target - current;
    while (diff > 180) diff -= 360;
    while (diff < -180) diff += 360;
    return diff;
  }

  // ------------------------------------------------------------
  //  SVG → data URL for billboards
  // ------------------------------------------------------------
  const svgUrl = (svg) => "data:image/svg+xml;utf8," + encodeURIComponent(svg);

  // Cartoonish 3/4 rear-view sprites — the chase cam looks
  // straight up the tail, so these are drawn from behind with
  // a chubby, toyish face.
  const PLANE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="190" viewBox="0 0 200 190">
    <!-- squashy ground shadow -->
    <ellipse cx="100" cy="180" rx="76" ry="7" fill="rgba(14,59,67,0.28)"/>

    <!-- propeller spinning ahead of the nose -->
    <ellipse cx="100" cy="42" rx="46" ry="3.5" fill="#0E3B43" opacity="0.35"/>
    <ellipse cx="100" cy="42" rx="3.5" ry="46" fill="#0E3B43" opacity="0.18"/>

    <!-- vertical tail fin -->
    <path d="M86 60 L100 18 L114 60 L112 90 L88 90 Z"
          fill="#E07A3C" stroke="#0E3B43" stroke-width="3.5" stroke-linejoin="round"/>
    <rect x="94" y="34" width="12" height="7" rx="1" fill="#F5EBD9" stroke="#0E3B43" stroke-width="1.5"/>

    <!-- horizontal stabilizer -->
    <path d="M52 78 L148 78 L138 92 L62 92 Z"
          fill="#F5EBD9" stroke="#0E3B43" stroke-width="3" stroke-linejoin="round"/>

    <!-- wings -->
    <path d="M6 108 L194 108 L166 128 L34 128 Z"
          fill="#F5EBD9" stroke="#0E3B43" stroke-width="3.5" stroke-linejoin="round"/>
    <!-- wing-tip lights -->
    <ellipse cx="14" cy="118" rx="7" ry="6" fill="#E07A3C" stroke="#0E3B43" stroke-width="2"/>
    <ellipse cx="186" cy="118" rx="7" ry="6" fill="#E07A3C" stroke="#0E3B43" stroke-width="2"/>

    <!-- chubby fuselage -->
    <ellipse cx="100" cy="112" rx="42" ry="54" fill="#E07A3C" stroke="#0E3B43" stroke-width="4"/>
    <!-- side highlight -->
    <ellipse cx="82" cy="94" rx="11" ry="20" fill="#F5C8A0" opacity="0.75"/>

    <!-- goggles / eyes -->
    <ellipse cx="82" cy="108" rx="10" ry="12" fill="#F5EBD9" stroke="#0E3B43" stroke-width="2.5"/>
    <ellipse cx="118" cy="108" rx="10" ry="12" fill="#F5EBD9" stroke="#0E3B43" stroke-width="2.5"/>
    <circle cx="82" cy="110" r="5.2" fill="#0E3B43"/>
    <circle cx="118" cy="110" r="5.2" fill="#0E3B43"/>
    <circle cx="84" cy="108" r="1.8" fill="#F5EBD9"/>
    <circle cx="120" cy="108" r="1.8" fill="#F5EBD9"/>
    <!-- goggle strap -->
    <path d="M72 108 Q100 102 128 108" fill="none" stroke="#0E3B43" stroke-width="2"/>

    <!-- blush -->
    <circle cx="70" cy="132" r="5" fill="#E8A4A4" opacity="0.85"/>
    <circle cx="130" cy="132" r="5" fill="#E8A4A4" opacity="0.85"/>

    <!-- smile -->
    <path d="M86 138 Q100 150 114 138" fill="none" stroke="#0E3B43" stroke-width="3" stroke-linecap="round"/>

    <!-- landing gear -->
    <line x1="72" y1="158" x2="60" y2="170" stroke="#0E3B43" stroke-width="3" stroke-linecap="round"/>
    <line x1="128" y1="158" x2="140" y2="170" stroke="#0E3B43" stroke-width="3" stroke-linecap="round"/>
    <ellipse cx="60" cy="173" rx="12" ry="8" fill="#0E3B43" stroke="#0E3B43" stroke-width="2"/>
    <ellipse cx="60" cy="171" rx="6" ry="4" fill="#F5EBD9"/>
    <ellipse cx="140" cy="173" rx="12" ry="8" fill="#0E3B43" stroke="#0E3B43" stroke-width="2"/>
    <ellipse cx="140" cy="171" rx="6" ry="4" fill="#F5EBD9"/>
  </svg>`;

  const CAR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="190" height="180" viewBox="0 0 190 180">
    <ellipse cx="95" cy="170" rx="72" ry="6" fill="rgba(14,59,67,0.3)"/>

    <!-- cabin roof/pillars (back view) -->
    <path d="M38 85 Q42 42 60 42 L130 42 Q148 42 152 85 Z"
          fill="#E07A3C" stroke="#0E3B43" stroke-width="3.5" stroke-linejoin="round"/>
    <!-- rear windshield -->
    <path d="M56 50 L62 56 L128 56 L134 50 L140 86 L50 86 Z"
          fill="#BFD9DE" stroke="#0E3B43" stroke-width="2.5" stroke-linejoin="round"/>
    <!-- window highlight -->
    <path d="M60 60 L80 60 L74 82 L54 82 Z" fill="rgba(255,255,255,0.3)"/>

    <!-- face -->
    <circle cx="78" cy="70" r="4" fill="#0E3B43"/>
    <circle cx="112" cy="70" r="4" fill="#0E3B43"/>
    <circle cx="79" cy="69" r="1.4" fill="#F5EBD9"/>
    <circle cx="113" cy="69" r="1.4" fill="#F5EBD9"/>
    <path d="M82 80 Q95 88 108 80" fill="none" stroke="#0E3B43" stroke-width="2.3" stroke-linecap="round"/>

    <!-- lower body / bumper -->
    <rect x="22" y="85" width="146" height="52" rx="12" fill="#E07A3C" stroke="#0E3B43" stroke-width="3.5"/>
    <!-- tail-light strips -->
    <rect x="28" y="96" width="18" height="14" rx="3" fill="#E8A4A4" stroke="#0E3B43" stroke-width="2"/>
    <rect x="144" y="96" width="18" height="14" rx="3" fill="#E8A4A4" stroke="#0E3B43" stroke-width="2"/>
    <!-- exhaust -->
    <rect x="82" y="134" width="26" height="8" rx="3" fill="#0E3B43"/>
    <!-- plate -->
    <rect x="68" y="116" width="54" height="16" rx="3" fill="#F5EBD9" stroke="#0E3B43" stroke-width="2"/>

    <!-- wheels -->
    <ellipse cx="40" cy="156" rx="18" ry="13" fill="#0E3B43" stroke="#0E3B43" stroke-width="2"/>
    <ellipse cx="40" cy="152" rx="10" ry="6" fill="#F5EBD9"/>
    <ellipse cx="150" cy="156" rx="18" ry="13" fill="#0E3B43" stroke="#0E3B43" stroke-width="2"/>
    <ellipse cx="150" cy="152" rx="10" ry="6" fill="#F5EBD9"/>

    <!-- antenna -->
    <line x1="56" y1="42" x2="50" y2="18" stroke="#0E3B43" stroke-width="2.5"/>
    <circle cx="50" cy="16" r="3" fill="#E07A3C" stroke="#0E3B43" stroke-width="1.5"/>
  </svg>`;

  const BOAT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="190" height="185" viewBox="0 0 190 185">
    <!-- wake lines -->
    <path d="M14 178 Q95 162 176 178" fill="none" stroke="#BFD9DE" stroke-width="4" stroke-linecap="round"/>
    <path d="M36 175 Q95 166 154 175" fill="none" stroke="#BFD9DE" stroke-width="2.5" stroke-linecap="round" opacity="0.65"/>

    <!-- hull (trapezoid, back view) -->
    <path d="M14 112 L176 112 L156 170 L34 170 Z"
          fill="#F5EBD9" stroke="#0E3B43" stroke-width="4" stroke-linejoin="round"/>
    <!-- hull stripe -->
    <path d="M22 126 L168 126 L162 140 L28 140 Z"
          fill="#E07A3C" stroke="#0E3B43" stroke-width="2"/>

    <!-- cabin -->
    <rect x="52" y="50" width="86" height="72" rx="10"
          fill="#E07A3C" stroke="#0E3B43" stroke-width="3.5"/>
    <!-- rear window -->
    <rect x="60" y="60" width="70" height="36" rx="5"
          fill="#BFD9DE" stroke="#0E3B43" stroke-width="2.5"/>
    <path d="M64 62 L94 62 L80 92 L60 92 Z" fill="rgba(255,255,255,0.3)"/>

    <!-- face -->
    <circle cx="78" cy="78" r="4" fill="#0E3B43"/>
    <circle cx="112" cy="78" r="4" fill="#0E3B43"/>
    <path d="M82 88 Q95 95 108 88" fill="none" stroke="#0E3B43" stroke-width="2.3" stroke-linecap="round"/>

    <!-- mast -->
    <line x1="95" y1="50" x2="95" y2="8" stroke="#0E3B43" stroke-width="3.5"/>
    <!-- flag -->
    <path d="M95 12 L132 22 L95 34 Z"
          fill="#E8A4A4" stroke="#0E3B43" stroke-width="2.3" stroke-linejoin="round"/>
    <!-- mast ball -->
    <circle cx="95" cy="8" r="4" fill="#0E3B43"/>

    <!-- life ring on stern -->
    <circle cx="36" cy="152" r="12" fill="#E8A4A4" stroke="#0E3B43" stroke-width="2.5"/>
    <circle cx="36" cy="152" r="5" fill="#F5EBD9" stroke="#0E3B43" stroke-width="1.5"/>
    <!-- rope -->
    <line x1="30" y1="140" x2="42" y2="164" stroke="#F5EBD9" stroke-width="1.5"/>
  </svg>`;

  const HOME_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="58" height="68" viewBox="0 0 58 68">
    <ellipse cx="29" cy="64" rx="18" ry="3" fill="rgba(0,0,0,0.25)"/>
    <path d="M8 32 L29 10 L50 32 L50 56 L8 56 Z" fill="#E8A4A4" stroke="#0E3B43" stroke-width="2.5" stroke-linejoin="round"/>
    <path d="M4 34 L29 10 L54 34" fill="none" stroke="#0E3B43" stroke-width="2.5" stroke-linejoin="round"/>
    <rect x="24" y="38" width="10" height="18" fill="#0E3B43"/>
    <circle cx="29" cy="48" r="1" fill="#F5EBD9"/>
    <rect x="12" y="36" width="6" height="7" fill="#F5EBD9" stroke="#0E3B43" stroke-width="1.6"/>
    <rect x="40" y="36" width="6" height="7" fill="#F5EBD9" stroke="#0E3B43" stroke-width="1.6"/>
    <rect x="31" y="14" width="3" height="8" fill="#E07A3C"/>
    <path d="M34 14 L42 18 L34 22 Z" fill="#E07A3C" stroke="#0E3B43" stroke-width="1"/>
  </svg>`;

  const PIN_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="42" height="56" viewBox="0 0 42 56">
    <ellipse cx="21" cy="52" rx="8" ry="2" fill="rgba(0,0,0,0.3)"/>
    <path d="M21 2 C10 2 3 10 3 20 C3 31 21 50 21 50 C21 50 39 31 39 20 C39 10 32 2 21 2 Z"
          fill="#E07A3C" stroke="#0E3B43" stroke-width="2.5"/>
    <circle cx="21" cy="19" r="6" fill="#F5EBD9" stroke="#0E3B43" stroke-width="2"/>
  </svg>`;

  // Cartoon jumbo (700-900 km/h) and jet (≥ 900 km/h) sprites.
  const JUMBO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="260" height="190" viewBox="0 0 260 190">
    <ellipse cx="130" cy="180" rx="108" ry="6" fill="rgba(14,59,67,0.26)"/>
    <path d="M6 102 L254 102 L220 130 L40 130 Z"
          fill="#F5EBD9" stroke="#0E3B43" stroke-width="3" stroke-linejoin="round"/>
    <g>
      <ellipse cx="62" cy="136" rx="13" ry="16" fill="#E07A3C" stroke="#0E3B43" stroke-width="2.5"/>
      <ellipse cx="62" cy="136" rx="8" ry="10" fill="#0E3B43"/>
      <ellipse cx="96" cy="136" rx="13" ry="16" fill="#E07A3C" stroke="#0E3B43" stroke-width="2.5"/>
      <ellipse cx="96" cy="136" rx="8" ry="10" fill="#0E3B43"/>
      <ellipse cx="164" cy="136" rx="13" ry="16" fill="#E07A3C" stroke="#0E3B43" stroke-width="2.5"/>
      <ellipse cx="164" cy="136" rx="8" ry="10" fill="#0E3B43"/>
      <ellipse cx="198" cy="136" rx="13" ry="16" fill="#E07A3C" stroke="#0E3B43" stroke-width="2.5"/>
      <ellipse cx="198" cy="136" rx="8" ry="10" fill="#0E3B43"/>
    </g>
    <path d="M116 60 L130 14 L144 60 L142 90 L118 90 Z"
          fill="#E07A3C" stroke="#0E3B43" stroke-width="3" stroke-linejoin="round"/>
    <rect x="125" y="30" width="10" height="7" fill="#F5EBD9" stroke="#0E3B43" stroke-width="1.5"/>
    <path d="M78 80 L182 80 L168 96 L92 96 Z"
          fill="#F5EBD9" stroke="#0E3B43" stroke-width="2.5" stroke-linejoin="round"/>
    <ellipse cx="130" cy="108" rx="60" ry="48"
             fill="#F5EBD9" stroke="#0E3B43" stroke-width="3.5"/>
    <rect x="72" y="116" width="116" height="9" fill="#E07A3C"/>
    <g fill="#BFD9DE" stroke="#0E3B43" stroke-width="1">
      <rect x="80" y="100" width="6" height="6" rx="1"/>
      <rect x="92" y="100" width="6" height="6" rx="1"/>
      <rect x="104" y="100" width="6" height="6" rx="1"/>
      <rect x="116" y="100" width="6" height="6" rx="1"/>
      <rect x="140" y="100" width="6" height="6" rx="1"/>
      <rect x="152" y="100" width="6" height="6" rx="1"/>
      <rect x="164" y="100" width="6" height="6" rx="1"/>
      <rect x="176" y="100" width="6" height="6" rx="1"/>
    </g>
    <ellipse cx="130" cy="92" rx="17" ry="9" fill="#BFD9DE" stroke="#0E3B43" stroke-width="2"/>
    <circle cx="123" cy="92" r="3" fill="#0E3B43"/>
    <circle cx="137" cy="92" r="3" fill="#0E3B43"/>
    <path d="M118 136 Q130 144 142 136" fill="none" stroke="#0E3B43" stroke-width="2.5" stroke-linecap="round"/>
    <circle cx="105" cy="128" r="4" fill="#E8A4A4" opacity="0.8"/>
    <circle cx="155" cy="128" r="4" fill="#E8A4A4" opacity="0.8"/>
    <ellipse cx="130" cy="168" rx="20" ry="10" fill="#0E3B43" stroke="#0E3B43" stroke-width="2"/>
    <ellipse cx="130" cy="164" rx="11" ry="5" fill="#F5EBD9"/>
  </svg>`;

  const JET_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="230" height="210" viewBox="0 0 230 210">
    <!-- afterburner glow — twin plumes -->
    <ellipse cx="90" cy="200" rx="18" ry="9" fill="#F5C8A0"/>
    <ellipse cx="140" cy="200" rx="18" ry="9" fill="#F5C8A0"/>
    <ellipse cx="90" cy="202" rx="12" ry="5" fill="#E07A3C"/>
    <ellipse cx="140" cy="202" rx="12" ry="5" fill="#E07A3C"/>
    <ellipse cx="90" cy="203" rx="6" ry="3" fill="#F5EBD9"/>
    <ellipse cx="140" cy="203" rx="6" ry="3" fill="#F5EBD9"/>
    <!-- shadow -->
    <ellipse cx="115" cy="188" rx="82" ry="5" fill="rgba(14,59,67,0.3)"/>
    <!-- Swept wings dark base -->
    <path d="M4 118 L115 76 L226 118 L178 146 L52 146 Z"
          fill="#0E3B43" stroke="#0E3B43" stroke-width="3" stroke-linejoin="round"/>
    <!-- Wings top -->
    <path d="M28 120 L115 86 L202 120 L170 138 L60 138 Z"
          fill="#F5EBD9" stroke="#0E3B43" stroke-width="2"/>
    <!-- wing roundels -->
    <circle cx="62" cy="128" r="5" fill="#E07A3C" stroke="#0E3B43" stroke-width="1.5"/>
    <circle cx="168" cy="128" r="5" fill="#E07A3C" stroke="#0E3B43" stroke-width="1.5"/>
    <!-- Body (sleek fuselage) -->
    <path d="M96 56 Q115 32 134 56 L140 150 Q115 162 90 150 Z"
          fill="#E07A3C" stroke="#0E3B43" stroke-width="3.5"/>
    <!-- highlight -->
    <path d="M100 60 Q110 50 115 55 L112 130 L104 128 Z"
          fill="#F5C8A0" opacity="0.6"/>
    <!-- Canopy -->
    <path d="M102 62 Q115 46 128 62 L126 96 Q115 100 104 96 Z"
          fill="#BFD9DE" stroke="#0E3B43" stroke-width="2.5"/>
    <!-- Pilot eyes (visor goggles reflected) -->
    <circle cx="109" cy="78" r="2.8" fill="#0E3B43"/>
    <circle cx="121" cy="78" r="2.8" fill="#0E3B43"/>
    <!-- vertical tail fin -->
    <path d="M107 48 L115 10 L123 48 L121 62 L109 62 Z"
          fill="#E07A3C" stroke="#0E3B43" stroke-width="2.5"/>
    <rect x="113" y="22" width="4" height="4" fill="#F5EBD9"/>
    <!-- air intakes -->
    <circle cx="90" cy="148" r="10" fill="#0E3B43"/>
    <circle cx="140" cy="148" r="10" fill="#0E3B43"/>
    <circle cx="90" cy="148" r="5" fill="#E07A3C"/>
    <circle cx="140" cy="148" r="5" fill="#E07A3C"/>
    <!-- Smile -->
    <path d="M108 118 Q115 125 122 118" fill="none" stroke="#0E3B43" stroke-width="2" stroke-linecap="round"/>
  </svg>`;

  // Top-down quadcopter — stays flat, used when drone mode is on.
  const DRONE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="180" viewBox="0 0 180 180">
    <ellipse cx="90" cy="162" rx="54" ry="6" fill="rgba(14,59,67,0.3)"/>
    <!-- X-frame arms -->
    <rect x="84" y="24" width="12" height="132" rx="4" fill="#0E3B43" transform="rotate(45 90 90)"/>
    <rect x="84" y="24" width="12" height="132" rx="4" fill="#0E3B43" transform="rotate(-45 90 90)"/>
    <!-- rotor blur discs -->
    <circle cx="36" cy="36"   r="22" fill="rgba(14,59,67,0.18)"/>
    <circle cx="144" cy="36"  r="22" fill="rgba(14,59,67,0.18)"/>
    <circle cx="36" cy="144"  r="22" fill="rgba(14,59,67,0.18)"/>
    <circle cx="144" cy="144" r="22" fill="rgba(14,59,67,0.18)"/>
    <!-- rotor hubs -->
    <circle cx="36" cy="36"   r="5" fill="#0E3B43"/>
    <circle cx="144" cy="36"  r="5" fill="#0E3B43"/>
    <circle cx="36" cy="144"  r="5" fill="#0E3B43"/>
    <circle cx="144" cy="144" r="5" fill="#0E3B43"/>
    <!-- body (rust) -->
    <circle cx="90" cy="90" r="26" fill="#E07A3C"/>
    <circle cx="90" cy="90" r="26" fill="none" stroke="#0E3B43" stroke-width="3"/>
    <!-- forward arrow mark (so heading reads at a glance) -->
    <path d="M90 72 L80 90 L100 90 Z" fill="#FBF5E8"/>
    <!-- camera lens -->
    <circle cx="90" cy="98" r="7" fill="#0E3B43"/>
    <circle cx="90" cy="98" r="3" fill="#BFD9DE"/>
  </svg>`;

  const SPRITES = {
    plane: "./plane_sprites.png", // 3×3 sheet: rows = pitch (up/level/down), cols = bank (L/straight/R)
    jumbo: svgUrl(JUMBO_SVG),
    jet:   svgUrl(JET_SVG),
    car:   svgUrl(CAR_SVG),
    ship:  svgUrl(BOAT_SVG),
    drone: svgUrl(DRONE_SVG),
  };

  // Flight form depends on speed when in plane mode.
  // 700 km/h ≈ 194 m/s · 900 km/h ≈ 250 m/s
  const JUMBO_MIN_MS = 700 / 3.6;
  const JET_MIN_MS   = 900 / 3.6;
  function flightFormFor(speed) {
    if (speed >= JET_MIN_MS) return "jet";
    if (speed >= JUMBO_MIN_MS) return "jumbo";
    return "prop";
  }

  // Each cell is 1536/3 = 512 px. Grid lookup by (col, row).
  const PLANE_CELL = 512;
  function planeCell(pitchDeg, rollDeg) {
    // row: 0 = pitch up, 1 = level, 2 = pitch down
    let row = 1;
    if (pitchDeg >  4) row = 0;
    else if (pitchDeg < -4) row = 2;
    // col: 0 = bank left, 1 = straight, 2 = bank right
    let col = 1;
    if (rollDeg < -6) col = 0;
    else if (rollDeg >  6) col = 2;
    return new Cesium.BoundingRectangle(
      col * PLANE_CELL, row * PLANE_CELL, PLANE_CELL, PLANE_CELL
    );
  }

  // ------------------------------------------------------------
  //  Launch
  // ------------------------------------------------------------
  async function launch(config) {
    // Must be set BEFORE constructing the Viewer so default
    // imagery and terrain use the right account. Strip any stray
    // whitespace that came along with a paste.
    if (config.ionToken) {
      Cesium.Ion.defaultAccessToken = String(config.ionToken).replace(/\s+/g, "");
    }

    // -- Cesium viewer -----------------------------------------
    const viewer = new Cesium.Viewer("cesiumContainer", {
      animation: false,
      timeline: false,
      baseLayerPicker: false,
      geocoder: false,
      homeButton: false,
      sceneModePicker: false,
      navigationHelpButton: false,
      fullscreenButton: false,
      infoBox: false,
      selectionIndicator: false,
      shouldAnimate: true,
      skyAtmosphere: new Cesium.SkyAtmosphere(),
    });

    viewer.scene.globe.enableLighting = true;
    viewer.scene.fog.enabled = true;
    viewer.scene.fog.density = 0.0003;
    viewer.scene.screenSpaceCameraController.enableInputs = false;

    // -- World terrain (nicer flight) --------------------------
    try {
      viewer.terrainProvider = await Cesium.createWorldTerrainAsync({
        requestWaterMask: true,
      });
    } catch (e) {
      console.warn("world terrain unavailable, using ellipsoid", e);
    }

    // -- Imagery priority:
    //    1) Google Photorealistic 3D Tiles (needs a Maps key AND a non-EEA account)
    //    2) Cesium Ion satellite + OSM Buildings (needs an Ion token)
    //    3) Plain OpenStreetMap fallback
    let useGoogle = false;
    if (config.apiKey) {
      try {
        const g = await Cesium.Cesium3DTileset.fromUrl(
          `https://tile.googleapis.com/v1/3dtiles/root.json?key=${encodeURIComponent(config.apiKey)}`,
          { showCreditsOnScreen: false }
        );
        viewer.scene.primitives.add(g);
        viewer.imageryLayers.removeAll();
        useGoogle = true;
      } catch (e) {
        console.warn("Google photorealistic tiles unavailable, falling back:", e?.message || e);
      }
    }

    if (!useGoogle && config.ionToken) {
      // First try Google Photorealistic 3D Tiles routed via Cesium Ion.
      // The user's Ion account needs the asset added (ion.cesium.com →
      // Asset Depot → "Google Photorealistic 3D Tiles" → Add to project).
      // Routing through Ion sidesteps Google's EEA direct-API block.
      try {
        const g = await Cesium.createGooglePhotorealistic3DTileset();
        viewer.scene.primitives.add(g);
        viewer.imageryLayers.removeAll();
        useGoogle = true;
      } catch (e) {
        console.warn("Google photoreal via Ion unavailable, using Bing + buildings:",
                     e?.message || e);
      }

      if (!useGoogle) {
        try {
          viewer.imageryLayers.removeAll();
          const aerial = await Cesium.IonImageryProvider.fromAssetId(3);
          viewer.imageryLayers.addImageryProvider(aerial);
        } catch (e) {
          console.warn("Ion satellite imagery failed:", e?.message || e);
          installBaseImagery(viewer);
        }
        try {
          const buildings = await Cesium.createOsmBuildingsAsync();
          viewer.scene.primitives.add(buildings);
        } catch (e) {
          console.warn("OSM buildings failed:", e?.message || e);
        }
      }
    } else if (!useGoogle) {
      installBaseImagery(viewer);
    }

    // -- Home & waypoints --------------------------------------
    const parentsEnabled = config.parents !== false;
    const home = {
      lon: config.homeLon,
      lat: config.homeLat,
      name: "Mum & Dad",
      isHome: true,
    };
    const waypoints = parentsEnabled ? [home] : [];

    // -- Craft state -------------------------------------------
    const craft = {
      lon: home.lon + 0.015,
      lat: home.lat - 0.012,
      alt: 400,
      heading: 300, // 0 = north
      pitch: 2,
      roll: 0,
      speed: 55, // m/s — instantaneous
      mode: "plane", // plane | car | ship | drone
      targetAlt: 430, // metres — what autopilot aims for
      targetSpeed: 55, // m/s — what cruise settles at
      flightForm: "prop", // prop | jumbo | jet (chosen by speed when airborne)
      droneMode: false, // when true: hover-style quadcopter controls
      droneThrust: 0,   // -1..+1 — forward (+) or reverse (-) thrust lever
      droneWarp: 1,     // 1 | 2 | 4 | 8 | 16 — speed multiplier
    };
    const DRONE_TOP_SPEED       = 60;   // m/s ≈ 215 km/h at warp 1×
    const DRONE_CLIMB_MS  = 25;   // m/s climb/descend while Up/Down held
    const DRONE_YAW_DEG_S = 55;   // ° per second — matches the plane's turn rate
    const DRONE_LEVER_RATE = 1.1; // lever units per second from Q/A
    const DRONE_SHIFT_CLIMB_MULT = 6;   // Shift turbocharges climb/descent
    const DRONE_WARP_LEVELS = [1, 2, 4, 8, 16];

    // Position/orientation entity (plain billboard sprite)
    const craftEntity = viewer.entities.add({
      position: new Cesium.CallbackProperty(
        () => Cesium.Cartesian3.fromDegrees(craft.lon, craft.lat, craft.alt),
        false
      ),
      billboard: {
        image: SPRITES.plane,
        scale: 0.42,
        imageSubRegion: new Cesium.CallbackProperty(
          () => craft.mode === "plane" && craft.flightForm === "prop"
            ? planeCell(craft.pitch, craft.roll)
            : undefined,
          false
        ),
        verticalOrigin: Cesium.VerticalOrigin.CENTER,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
    });

    // Shadow blob under the craft (so it feels planted)
    const shadowEntity = viewer.entities.add({
      position: new Cesium.CallbackProperty(() => {
        const g = viewer.scene.globe.getHeight(
          Cesium.Cartographic.fromDegrees(craft.lon, craft.lat)
        ) ?? 0;
        return Cesium.Cartesian3.fromDegrees(craft.lon, craft.lat, g + 0.3);
      }, false),
      ellipse: {
        semiMajorAxis: new Cesium.CallbackProperty(() => {
          const g = viewer.scene.globe.getHeight(
            Cesium.Cartographic.fromDegrees(craft.lon, craft.lat)
          ) ?? 0;
          const ag = Math.max(0, craft.alt - g);
          return clamp(4 + ag * 0.04, 4, 30);
        }, false),
        semiMinorAxis: new Cesium.CallbackProperty(() => {
          const g = viewer.scene.globe.getHeight(
            Cesium.Cartographic.fromDegrees(craft.lon, craft.lat)
          ) ?? 0;
          const ag = Math.max(0, craft.alt - g);
          return clamp(4 + ag * 0.04, 4, 30);
        }, false),
        material: Cesium.Color.BLACK.withAlpha(0.25),
      },
    });

    // -- Home billboard & waypoint pins ------------------------
    let homeEntity = null;
    const wpEntities = [];      // pins for non-home waypoints
    let routeLine = null;       // dashed rust line
    let routeGlow = null;       // soft orange halo under it

    const routeChangeHandlers = []; // minimap and other subscribers

    function rebuildRoute() {
      // Home pin (built once, only when Mum & Dad are enabled)
      if (parentsEnabled && !homeEntity) {
        homeEntity = viewer.entities.add({
          position: Cesium.Cartesian3.fromDegrees(home.lon, home.lat, 0),
          billboard: {
            image: svgUrl(HOME_SVG),
            scale: 0.95,
            verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
            heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
          label: {
            text: home.name,
            font: 'italic 500 15px "Fraunces", serif',
            fillColor: Cesium.Color.fromCssColorString("#F5EBD9"),
            outlineColor: Cesium.Color.fromCssColorString("#0E3B43"),
            outlineWidth: 3,
            style: Cesium.LabelStyle.FILL_AND_OUTLINE,
            pixelOffset: new Cesium.Cartesian2(0, -72),
            heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        });
      }

      // Tear down previous pins/lines
      wpEntities.forEach((e) => viewer.entities.remove(e));
      wpEntities.length = 0;
      if (routeLine) { viewer.entities.remove(routeLine); routeLine = null; }
      if (routeGlow) { viewer.entities.remove(routeGlow); routeGlow = null; }

      waypoints.forEach((wp, idx) => {
        if (wp.isHome) return; // home already shown
        wpEntities.push(
          viewer.entities.add({
            position: Cesium.Cartesian3.fromDegrees(wp.lon, wp.lat, 0),
            billboard: {
              image: svgUrl(PIN_SVG),
              scale: 0.85,
              verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
              heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
              disableDepthTestDistance: Number.POSITIVE_INFINITY,
            },
            label: {
              text: wp.name,
              font: '12px "DM Mono", monospace',
              fillColor: Cesium.Color.fromCssColorString("#F5EBD9"),
              outlineColor: Cesium.Color.fromCssColorString("#0E3B43"),
              outlineWidth: 3,
              style: Cesium.LabelStyle.FILL_AND_OUTLINE,
              pixelOffset: new Cesium.Cartesian2(0, -54),
              heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
              disableDepthTestDistance: Number.POSITIVE_INFINITY,
            },
          })
        );
      });

      // Dashed "follow-me" ribbon: craft → target → ... → home
      const positionsProp = new Cesium.CallbackProperty(() => {
        const pts = [
          Cesium.Cartesian3.fromDegrees(craft.lon, craft.lat, craft.alt * 0.25 + 40),
        ];
        waypoints.forEach((w) =>
          pts.push(Cesium.Cartesian3.fromDegrees(w.lon, w.lat, 40))
        );
        return pts;
      }, false);

      routeGlow = viewer.entities.add({
        polyline: {
          positions: positionsProp,
          width: 18,
          material: new Cesium.PolylineGlowMaterialProperty({
            glowPower: 0.35,
            taperPower: 0.55,
            color: Cesium.Color.fromCssColorString("#E07A3C").withAlpha(0.35),
          }),
        },
      });

      routeLine = viewer.entities.add({
        polyline: {
          positions: positionsProp,
          width: 5,
          material: new Cesium.PolylineDashMaterialProperty({
            color: Cesium.Color.fromCssColorString("#E07A3C"),
            gapColor: Cesium.Color.TRANSPARENT,
            dashLength: 22,
          }),
        },
      });

      routeChangeHandlers.forEach((h) => h());
    }

    // Expanding ring that fades out — "you reached a waypoint" feedback
    function poofAt(lon, lat) {
      const birth = performance.now();
      const DUR = 900;
      const ring = viewer.entities.add({
        position: Cesium.Cartesian3.fromDegrees(lon, lat, 0),
        ellipse: {
          semiMajorAxis: new Cesium.CallbackProperty(() => {
            const t = clamp((performance.now() - birth) / DUR, 0, 1);
            return 20 + t * 180;
          }, false),
          semiMinorAxis: new Cesium.CallbackProperty(() => {
            const t = clamp((performance.now() - birth) / DUR, 0, 1);
            return 20 + t * 180;
          }, false),
          material: new Cesium.ColorMaterialProperty(
            new Cesium.CallbackProperty(() => {
              const t = clamp((performance.now() - birth) / DUR, 0, 1);
              return Cesium.Color.fromCssColorString("#E07A3C").withAlpha(0.55 * (1 - t));
            }, false)
          ),
          heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
          outline: true,
          outlineColor: new Cesium.CallbackProperty(() => {
            const t = clamp((performance.now() - birth) / DUR, 0, 1);
            return Cesium.Color.fromCssColorString("#0E3B43").withAlpha(0.6 * (1 - t));
          }, false),
        },
      });
      setTimeout(() => viewer.entities.remove(ring), DUR + 150);
    }

    rebuildRoute();

    // -- Click-to-edit cruise altitude / speed -----------------
    function makeEditable(el, read, write, min, max) {
      el.addEventListener("click", () => {
        if (el.classList.contains("editing")) return;
        el.classList.add("editing");
        el.contentEditable = "true";
        el.textContent = String(Math.round(read()));
        // Select all
        const range = document.createRange();
        range.selectNodeContents(el);
        const sel = window.getSelection();
        sel.removeAllRanges(); sel.addRange(range);
        el.focus();
      });
      const commit = (accept) => {
        if (!el.classList.contains("editing")) return;
        el.classList.remove("editing");
        el.contentEditable = "false";
        if (accept) {
          const n = parseFloat(el.textContent.replace(/[^\d.-]/g, ""));
          if (!isNaN(n)) write(clamp(n, min, max));
        }
        // Refresh in case value was clamped or rejected
        el.textContent = "↑ " + Math.round(read());
      };
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); commit(true); el.blur(); }
        else if (e.key === "Escape") { commit(false); el.blur(); }
      });
      el.addEventListener("blur", () => commit(true));
    }
    makeEditable(
      $("altTarget"),
      () => craft.targetAlt,
      (v) => { craft.targetAlt = v; toast("Cruise altitude", Math.round(v) + " m"); },
      30, 12000
    );
    makeEditable(
      $("spdTarget"),
      () => craft.targetSpeed * 3.6,
      (v) => { craft.targetSpeed = v / 3.6; toast("Cruise speed", Math.round(v) + " km/h"); },
      40, 2448 // Mach 2 at sea level
    );

    // -- Minimap (Leaflet) -------------------------------------
    const miniEl = $("minimap");
    const mini = L.map(miniEl, {
      attributionControl: false,
      zoomControl: false,
      dragging: false,
      scrollWheelZoom: false,
      doubleClickZoom: false,
      keyboard: false,
      boxZoom: false,
      touchZoom: false,
      tap: false,
    }).setView([craft.lat, craft.lon], 4); // continental view — see where we are
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 18,
      crossOrigin: true,
    }).addTo(mini);

    const planeIconSvg =
      `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
         <path d="M12 2 L14 10 L22 12 L14 14 L12 22 L10 14 L2 12 L10 10 Z"
               fill="#E07A3C" stroke="#0E3B43" stroke-width="1.6" stroke-linejoin="round"/>
       </svg>`;
    const planeIcon = L.divIcon({
      className: "mm-plane",
      html: planeIconSvg,
      iconSize: [18, 18],
      iconAnchor: [9, 9],
    });
    const planeMarker = L.marker([craft.lat, craft.lon], {
      icon: planeIcon,
      interactive: false,
      keyboard: false,
    }).addTo(mini);

    let miniWpLayers = [];
    function rebuildMiniWaypoints() {
      miniWpLayers.forEach((l) => mini.removeLayer(l));
      miniWpLayers = [];
      waypoints.forEach((w) => {
        const icon = L.divIcon({
          className: w.isHome ? "mm-home" : "mm-pin",
          iconSize: w.isHome ? [10, 10] : [8, 8],
          iconAnchor: w.isHome ? [5, 5] : [4, 4],
        });
        miniWpLayers.push(
          L.marker([w.lat, w.lon], { icon, interactive: false, keyboard: false }).addTo(mini)
        );
      });
    }
    rebuildMiniWaypoints();
    routeChangeHandlers.push(rebuildMiniWaypoints);

    // "Clear all" removes every stop in one go.
    $("clearAll").addEventListener("click", () => {
      if (!waypoints.length) return;
      waypoints.length = 0;
      if (homeEntity) { viewer.entities.remove(homeEntity); homeEntity = null; }
      craft.orbitStart = null;
      craft.orbitTarget = null;
      craft.orbitAccum = 0;
      rebuildRoute();
      toast("Course cleared.", "free flight");
    });

    // Delete-waypoint buttons in the course list (delegated).
    $("wpList").addEventListener("click", (e) => {
      const btn = e.target.closest("button.del");
      if (!btn) return;
      const idx = parseInt(btn.dataset.i, 10);
      if (isNaN(idx) || idx < 0 || idx >= waypoints.length) return;
      const w = waypoints[idx];
      waypoints.splice(idx, 1);
      if (w && w.isHome && homeEntity) {
        viewer.entities.remove(homeEntity);
        homeEntity = null;
      }
      // Reset orbit state if we just removed the active target
      if (idx === 0) {
        craft.orbitStart = null;
        craft.orbitTarget = null;
        craft.orbitAccum = 0;
      }
      rebuildRoute();
      toast("Waypoint removed.", w ? w.name : "");
    });

    // Throttled minimap update — Leaflet is cheap but no need for 60 fps
    let lastMiniUpdate = 0;
    let miniFollowDisabled = false;
    let miniRouteLayer = null;
    const miniRouteMarkers = [];
    // Pick a Leaflet zoom level from ground speed AND altitude: slow
    // and low → street view, fast OR high → pulled-back regional view.
    // Whichever term demands more zoom-out wins.
    function zoomForState(ms, alt) {
      const speedZ = 13 - Math.log2(Math.max(5, ms) / 5);
      // Steeper altitude falloff so ~10–20 km altitude pulls back to
      // country-scale (z ~5–6, e.g. France fits in the minimap).
      const altZ   = 14 - 1.4 * Math.log2(Math.max(150, alt) / 150);
      return clamp(Math.round(Math.min(speedZ, altZ)), 4, 15);
    }
    function updateMinimap(now) {
      if (now - lastMiniUpdate < 120) return;
      lastMiniUpdate = now;
      planeMarker.setLatLng([craft.lat, craft.lon]);
      const el = planeMarker.getElement();
      if (el) el.style.setProperty("--h", craft.heading + "deg");
      if (!miniFollowDisabled) {
        const z = zoomForState(craft.speed, craft.alt);
        if (z !== mini.getZoom()) {
          mini.setView([craft.lat, craft.lon], z, { animate: false });
        } else {
          mini.panTo([craft.lat, craft.lon], { animate: false, noMoveStart: true });
        }
      }
    }

    // Draw an orange polyline + endpoint pins fitting to the whole trip
    // box. Used by Time machine → ▶ replay (single trip + holiday block).
    function miniShowRoute(points) {
      miniClearRoute();
      if (!points || points.length < 2) return;
      const latlngs = points.map((p) => [p.la ?? p.lat, p.lo ?? p.lon]);
      miniRouteLayer = L.polyline(latlngs, {
        color: "#E07A3C", weight: 3, opacity: 0.85, interactive: false,
      }).addTo(mini);
      const first = latlngs[0], last = latlngs[latlngs.length - 1];
      // Also find the furthest point from the start — it's usually
      // the "destination" of a holiday with intermediate stops.
      let far = first, farD = 0;
      for (const p of latlngs) {
        const d = haversine(first[0], first[1], p[0], p[1]);
        if (d > farD) { farD = d; far = p; }
      }
      const addMark = (ll, cls) => {
        const m = L.marker(ll, {
          icon: L.divIcon({ className: cls, iconSize: [12, 12], iconAnchor: [6, 6] }),
          interactive: false, keyboard: false,
        }).addTo(mini);
        miniRouteMarkers.push(m);
      };
      addMark(first, "mm-start");
      addMark(far,   "mm-far");
      addMark(last,  "mm-end");
      mini.fitBounds(L.latLngBounds(latlngs), { padding: [14, 14], maxZoom: 10 });
      miniFollowDisabled = true;
    }
    function miniClearRoute() {
      if (miniRouteLayer) { mini.removeLayer(miniRouteLayer); miniRouteLayer = null; }
      for (const m of miniRouteMarkers) mini.removeLayer(m);
      miniRouteMarkers.length = 0;
      miniFollowDisabled = false;
    }

    // -- Waypoint photos (Wikipedia geosearch → page images) ---
    const photosEl = $("photos");
    const photoImgEl = $("photoImg");
    const photoCapEl = $("photoCap");
    let photoSet = []; // [{url, title}]
    let photoIdx = 0;
    let photoCycleTimer = 0;
    let photoCurrentWp = null;

    async function fetchWpPhotos(wp) {
      try {
        const url =
          "https://en.wikipedia.org/w/api.php?" +
          "action=query&format=json&origin=*" +
          "&generator=geosearch" +
          `&ggscoord=${wp.lat}|${wp.lon}` +
          "&ggsradius=2000&ggslimit=10" +
          "&prop=pageimages" +
          "&piprop=thumbnail&pithumbsize=600";
        const r = await fetch(url);
        if (!r.ok) return [];
        const data = await r.json();
        const pages = (data.query && data.query.pages) || {};
        const out = [];
        for (const k of Object.keys(pages)) {
          const p = pages[k];
          const src = p.thumbnail && p.thumbnail.source;
          if (src) out.push({ url: src, title: p.title });
        }
        return out;
      } catch { return []; }
    }

    function stopPhotos() {
      clearInterval(photoCycleTimer);
      photoCycleTimer = 0;
      photoSet = [];
      photoIdx = 0;
      photoCurrentWp = null;
      photosEl.hidden = true;
      photoImgEl.classList.remove("loaded");
      photoImgEl.src = "";
    }

    function showNextPhoto() {
      if (!photoSet.length) return;
      photoIdx = (photoIdx + 1) % photoSet.length;
      renderCurrentPhoto();
    }
    function renderCurrentPhoto() {
      const p = photoSet[photoIdx];
      if (!p) return;
      photoImgEl.classList.remove("loaded");
      photoImgEl.onload = () => photoImgEl.classList.add("loaded");
      photoImgEl.src = p.url;
      photoCapEl.textContent = p.title;
    }

    async function syncPhotosForActiveWaypoint() {
      const active = waypoints[0];
      if (!active) {
        if (photoCurrentWp) stopPhotos();
        return;
      }
      // Already showing this waypoint
      if (photoCurrentWp &&
          photoCurrentWp.lat === active.lat &&
          photoCurrentWp.lon === active.lon) return;

      photoCurrentWp = active;
      photoSet = [];
      photoIdx = 0;
      photosEl.hidden = true;
      const photos = await fetchWpPhotos(active);
      if (!photos.length || photoCurrentWp !== active) return;
      photoSet = photos;
      photoIdx = 0;
      photosEl.hidden = false;
      renderCurrentPhoto();
      clearInterval(photoCycleTimer);
      if (photoSet.length > 1) {
        photoCycleTimer = setInterval(showNextPhoto, 4500);
      }
    }

    // Refresh photo set whenever the waypoint list changes
    routeChangeHandlers.push(syncPhotosForActiveWaypoint);
    syncPhotosForActiveWaypoint();

    // -- Byskilt: pop up the town name when we enter a new one -
    const byskiltEl = $("byskilt");
    const byskiltNameEl = $("byskiltName");
    let lastReverseAt = 0;
    let lastReverseLat = null, lastReverseLon = null;
    let lastKnownTown = null;
    let byskiltHideTimer = 0;

    function pickTown(addr) {
      if (!addr) return null;
      return addr.city || addr.town || addr.village || addr.hamlet ||
             addr.suburb || addr.borough || addr.municipality ||
             addr.county || null;
    }

    async function maybeReverseGeocode() {
      const now = performance.now();
      if (now - lastReverseAt < 2500) return;
      // Only re-query if we've moved at least ~400 m
      if (lastReverseLat != null &&
          haversine(craft.lat, craft.lon, lastReverseLat, lastReverseLon) < 400) {
        return;
      }
      lastReverseAt = now;
      lastReverseLat = craft.lat;
      lastReverseLon = craft.lon;
      try {
        const url = `https://nominatim.openstreetmap.org/reverse?format=json&zoom=12&lat=${craft.lat}&lon=${craft.lon}`;
        const r = await fetch(url, { headers: { "Accept-Language": "da,en" } });
        if (!r.ok) return;
        const data = await r.json();
        const town = pickTown(data.address);
        if (town && town !== lastKnownTown) {
          lastKnownTown = town;
          showByskilt(town);
        }
      } catch { /* swallow — this is a cosmetic lookup */ }
    }

    function showByskilt(name) {
      byskiltNameEl.textContent = name;
      byskiltEl.classList.add("show");
      clearTimeout(byskiltHideTimer);
      byskiltHideTimer = setTimeout(() => byskiltEl.classList.remove("show"), 3200);
    }

    // -- Wander mode: when Mum & Dad are off, random-cruise to
    //    nearby real towns using Overpass. Kicks in whenever
    //    the waypoint list goes empty.
    let wanderBusy = false;
    let wanderNextAt = 0;
    async function fetchNearbyTowns(lat, lon, radiusM = 30000) {
      const q =
        `[out:json][timeout:15];` +
        `(node["place"~"city|town|village"](around:${radiusM},${lat},${lon}););` +
        `out body 60;`;
      try {
        const data = await overpassPOST(q);
        return (data.elements || [])
          .map((e) => ({ lat: e.lat, lon: e.lon, name: e.tags && e.tags.name }))
          .filter((t) => t.lat != null && t.name);
      } catch { return []; }
    }
    async function wanderNext() {
      if (wanderBusy) return;
      wanderBusy = true;
      try {
        let towns = await fetchNearbyTowns(craft.lat, craft.lon, 30000);
        if (!towns.length) towns = await fetchNearbyTowns(craft.lat, craft.lon, 80000);
        if (!towns.length) towns = await fetchNearbyTowns(craft.lat, craft.lon, 200000);
        if (!towns.length) {
          // Nothing found — don't drop a dummy "the horizon" pin.
          // Free-flight mode in the main loop will handle it and
          // we'll retry in a bit when we've drifted elsewhere.
          wanderNextAt = performance.now() + 30_000;
          return;
        }
        const far = towns.filter((t) => haversine(craft.lat, craft.lon, t.lat, t.lon) > 4000);
        const pool = far.length ? far : towns;
        const pick = pool[Math.floor(Math.random() * pool.length)];
        waypoints.push(pick);
        rebuildRoute();
        toast("Cruising to", pick.name);
      } catch (e) {
        console.warn("wander failed", e);
      } finally {
        wanderBusy = false;
        wanderNextAt = performance.now() + 3000;
      }
    }

    // Mum & Dad off = empty waypoint list + free-flight wander in the
    // main loop. The user keeps full control over what's queued.

    // -- Warp to address (Nominatim) ---------------------------
    const warpEl = $("warpFloat");
    // Danish Address API (DAWA) via the sync-server proxy — much more
    // accurate than Nominatim for streets inside Denmark. Fall back to
    // Nominatim for anything international.
    async function geocodeDawa(query) {
      const r = await fetch(SYNC_HTTP + "/dawa/autocomplete?per_page=1&q=" + encodeURIComponent(query));
      if (!r.ok) return null;
      const list = await r.json();
      if (!Array.isArray(list) || !list.length) return null;
      const d = list[0] && list[0].data;
      if (!d || !Number.isFinite(d.y) || !Number.isFinite(d.x)) return null;
      return { lat: d.y, lon: d.x, name: list[0].tekst || list[0].forslagstekst || query };
    }
    async function geocodeNominatim(query) {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(query)}`;
      const r = await fetch(url, { headers: { "Accept-Language": "en,da" } });
      if (!r.ok) throw new Error(`geocoder ${r.status}`);
      const results = await r.json();
      if (!results.length) throw new Error("no match");
      return {
        lat: parseFloat(results[0].lat),
        lon: parseFloat(results[0].lon),
        name: results[0].display_name,
      };
    }
    async function geocode(query) {
      // DAWA first — if it finds nothing, assume the query isn't a
      // Danish address and fall back to global Nominatim.
      try {
        const hit = await geocodeDawa(query);
        if (hit) return hit;
      } catch { /* fall through */ }
      return geocodeNominatim(query);
    }
    function warpTo(lat, lon, alt) {
      craft.lat = lat;
      craft.lon = lon;
      // Provisional altitude (ellipsoid + 500 m). Will be corrected
      // below once terrain tiles have loaded for this point.
      craft.alt = alt ?? 500;
      craft.speed = 55;
      craft.pitch = 0;
      craft.roll = 0;
      mini.setView([lat, lon], 4, { animate: false });
      lastReverseAt = 0;
      lastReverseLat = null;
      lastKnownTown = null;

      // Ask for the most detailed terrain height at the warp target
      // and hop the plane to 500 m above that.
      if (!(viewer.terrainProvider instanceof Cesium.EllipsoidTerrainProvider)) {
        const carto = Cesium.Cartographic.fromDegrees(lon, lat);
        Cesium.sampleTerrainMostDetailed(viewer.terrainProvider, [carto])
          .then((result) => {
            const ground = (result && result[0] && Number.isFinite(result[0].height))
              ? result[0].height : 0;
            craft.alt = ground + 500;
          })
          .catch(() => { /* leave the provisional alt alone */ });
      }
    }
    warpEl.addEventListener("keydown", async (e) => {
      if (e.key !== "Enter") return;
      const q = warpEl.value.trim();
      if (!q) return;
      warpEl.classList.remove("error");
      warpEl.classList.add("loading");
      try {
        const { lat, lon, name } = await geocode(q);
        warpTo(lat, lon, 500);
        toast("Warped.", (name.split(",")[0] || "").slice(0, 32));
        warpEl.value = "";
      } catch (err) {
        warpEl.classList.add("error");
        toast("Address not found.", String(err.message || err));
        setTimeout(() => warpEl.classList.remove("error"), 1500);
      } finally {
        warpEl.classList.remove("loading");
      }
    });

    // -- POI search: "unesco within 100km" → waypoint road trip
    // Each filter is a plain Overpass tag selector. Composite
    // filters (multiple options) are expressed as a Union of
    // simple selectors joined with "|".
    const POI_TYPES = {
      unesco:     ['["heritage"="1"]'],
      heritage:   ['["heritage"]'],
      castle:     ['["historic"="castle"]'],
      church:     ['["amenity"="place_of_worship"]'],
      museum:     ['["tourism"="museum"]'],
      lighthouse: ['["man_made"="lighthouse"]'],
      ruins:      ['["historic"="ruins"]', '["historic"="archaeological_site"]'],
      waterfall:  ['["waterway"="waterfall"]'],
      viewpoint:  ['["tourism"="viewpoint"]'],
      mountain:   ['["natural"="peak"]'],
      windmill:   ['["man_made"="windmill"]'],
      monument:   ['["historic"="monument"]', '["historic"="memorial"]'],
    };

    function parsePoiQuery(q) {
      const lower = q.toLowerCase();
      const radiusMatch = lower.match(/(\d+)\s*k?m/);
      const radiusKm = radiusMatch ? Math.max(5, Math.min(500, parseInt(radiusMatch[1]))) : 100;
      const key = Object.keys(POI_TYPES).find((k) => lower.includes(k));
      return key ? { key, filters: POI_TYPES[key], radiusM: radiusKm * 1000 } : null;
    }

    // The main overpass-api.de has the full planet DB; the regional
    // mirrors (osm.ch, kumi, …) often serve local-only data and
    // silently return 0 elements for queries outside their region.
    // So prefer the main server and retry it once after a short
    // delay if we hit a 502 ("All query workers are busy").
    const OVERPASS_MIRRORS = [
      "https://overpass-api.de/api/interpreter",
      "https://z.overpass-api.de/api/interpreter",
      "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
      "https://overpass.kumi.systems/api/interpreter",
      "https://overpass.osm.ch/api/interpreter",
    ];
    const OVERPASS_RETRY_DELAY_MS = 1500;

    async function overpassOne(url, query) {
      const ctrl = new AbortController();
      const to = setTimeout(() => ctrl.abort(), 25_000);
      try {
        const r = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            "Accept": "application/json",
          },
          body: "data=" + encodeURIComponent(query),
          signal: ctrl.signal,
        });
        const host = new URL(url).host;
        if (!r.ok) return { err: new Error(`${host} → ${r.status}`), status: r.status };
        const ct = r.headers.get("content-type") || "";
        const text = await r.text();
        if (!ct.includes("json") || text.trim().startsWith("<"))
          return { err: new Error(`${host} returned non-JSON`) };
        try { return { data: JSON.parse(text) }; }
        catch (e) { return { err: new Error(`${host} JSON parse: ${e.message}`) }; }
      } catch (e) {
        return { err: e };
      } finally {
        clearTimeout(to);
      }
    }

    async function overpassPOST(query) {
      let lastErr;
      for (const url of OVERPASS_MIRRORS) {
        let res = await overpassOne(url, query);
        // One quick retry on the main server after a brief back-off,
        // because its 502 is often just the queue being momentarily full.
        if (res.err && res.status === 502 && url === OVERPASS_MIRRORS[0]) {
          await new Promise(r => setTimeout(r, OVERPASS_RETRY_DELAY_MS));
          res = await overpassOne(url, query);
        }
        if (res.data) return res.data;
        lastErr = res.err;
      }
      throw lastErr || new Error("all Overpass mirrors unreachable");
    }

    async function searchPOIs(key, filters, radiusM) {
      const parts = [];
      for (const f of filters) {
        parts.push(`node${f}(around:${radiusM},${craft.lat},${craft.lon});`);
        parts.push(`way${f}(around:${radiusM},${craft.lat},${craft.lon});`);
        parts.push(`relation${f}(around:${radiusM},${craft.lat},${craft.lon});`);
      }
      const q = `[out:json][timeout:25];(${parts.join("")});out center 120;`;
      const data = await overpassPOST(q);
      const seen = new Set();
      const pois = [];
      for (const e of (data.elements || [])) {
        const lat = e.lat ?? (e.center && e.center.lat);
        const lon = e.lon ?? (e.center && e.center.lon);
        if (lat == null || lon == null) continue;
        const name = (e.tags && (e.tags.name || e.tags["name:en"])) || key;
        const dedupe = name + "@" + lat.toFixed(3) + "," + lon.toFixed(3);
        if (seen.has(dedupe)) continue;
        seen.add(dedupe);
        pois.push({ lat, lon, name });
      }
      return pois;
    }

    // Nearest-neighbor tour from current position
    function orderNearestFirst(fromLat, fromLon, pois) {
      const remaining = pois.slice();
      const ordered = [];
      let cLat = fromLat, cLon = fromLon;
      while (remaining.length) {
        let bestI = 0, bestD = Infinity;
        for (let i = 0; i < remaining.length; i++) {
          const d = haversine(cLat, cLon, remaining[i].lat, remaining[i].lon);
          if (d < bestD) { bestD = d; bestI = i; }
        }
        const next = remaining.splice(bestI, 1)[0];
        ordered.push(next);
        cLat = next.lat; cLon = next.lon;
      }
      return ordered;
    }

    const poiEl = $("poi");
    // Quick-chip buttons: fill the input and run the search.
    $("chips").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-q]");
      if (!b) return;
      poiEl.value = b.dataset.q;
      poiEl.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    // Toggle switch reveals/hides the preset-query chips row.
    const chipsToggleEl = $("chipsToggle");
    const chipsEl = $("chips");
    function setChipsOpen(open) {
      chipsToggleEl.classList.toggle("on", open);
      chipsToggleEl.setAttribute("aria-checked", open ? "true" : "false");
      chipsEl.hidden = !open;
    }
    chipsToggleEl.addEventListener("click", () => {
      setChipsOpen(chipsEl.hidden);
    });
    chipsToggleEl.addEventListener("keydown", (e) => {
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        setChipsOpen(chipsEl.hidden);
      }
    });
    poiEl.addEventListener("keydown", async (e) => {
      if (e.key !== "Enter") return;
      const q = poiEl.value.trim();
      if (!q) return;
      const parsed = parsePoiQuery(q);
      if (!parsed) {
        poiEl.classList.add("error");
        toast("Unknown POI type.", "try: " + Object.keys(POI_TYPES).slice(0, 4).join(", ") + "…");
        setTimeout(() => poiEl.classList.remove("error"), 1500);
        return;
      }
      poiEl.classList.remove("error");
      poiEl.classList.add("loading");
      try {
        const pois = await searchPOIs(parsed.key, parsed.filters, parsed.radiusM);
        if (!pois.length) {
          toast("No " + parsed.key + " nearby.", "try a bigger radius");
          return;
        }
        const ordered = orderNearestFirst(craft.lat, craft.lon, pois);
        const keptHome = parentsEnabled && waypoints.find((w) => w.isHome);
        waypoints.length = 0;
        ordered.forEach((p) => waypoints.push(p));
        if (keptHome) waypoints.push(home);
        rebuildRoute();
        toast(
          `${pois.length} ${parsed.key}${pois.length === 1 ? "" : "s"} queued`,
          `road trip within ${parsed.radiusM / 1000} km`
        );
      } catch (err) {
        poiEl.classList.add("error");
        toast("POI search failed", String(err.message || err));
        setTimeout(() => poiEl.classList.remove("error"), 1500);
      } finally {
        poiEl.classList.remove("loading");
      }
    });

    // -- Remote config sync (tokens follow you across devices) -
    const SYNC_HTTP = (location.hostname === "localhost" || location.hostname === "127.0.0.1")
      ? "http://localhost:8080"
      : "https://sync.flyover.traeck.it";

    async function pullRemoteConfig() {
      const tok = localStorage.getItem("flyover.user.id_token");
      if (!tok) return;
      try {
        const r = await fetch(SYNC_HTTP + "/config", {
          headers: { "Authorization": "Bearer " + tok },
        });
        if (!r.ok) return;
        const remote = await r.json();
        const local = loadConfig();
        // If the server has no record of us yet but we have local
        // settings from before the /config endpoint existed, push
        // them up now so the next device sees them.
        const serverEmpty = !remote || Object.keys(remote).length === 0;
        if (serverEmpty) {
          if (local && (local.ionToken || local.apiKey || local.homeLat != null)) {
            pushRemoteConfig();
          }
          return;
        }
        let changed = false;
        for (const k of ["ionToken", "apiKey", "homeLat", "homeLon", "parents", "autoFollow"]) {
          if (!(k in remote)) continue;
          // An empty server value should NEVER wipe a non-empty local one.
          if (typeof remote[k] === "string" && remote[k] === "" && local[k]) continue;
          if (remote[k] !== local[k]) {
            local[k] = remote[k];
            changed = true;
          }
        }
        if (changed) {
          saveConfig(local);
          toast("Settings synced from your account", "reload to apply");
          if (typeof window.__restartAutoFollow === "function") {
            window.__restartAutoFollow();
          }
        }
      } catch { /* offline — just use local */ }
    }

    async function pushRemoteConfig() {
      const tok = localStorage.getItem("flyover.user.id_token");
      if (!tok) return;
      const local = loadConfig();
      const payload = {};
      for (const k of ["ionToken", "apiKey", "homeLat", "homeLon", "parents"]) {
        if (k in local) payload[k] = local[k];
      }
      try {
        await fetch(SYNC_HTTP + "/config", {
          method: "POST",
          headers: {
            "Authorization": "Bearer " + tok,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
        });
      } catch { /* swallow */ }
    }

    // Expose for the Google-sign-in callback at module top-level
    window.__pullRemoteConfig = pullRemoteConfig;
    // Pull the latest config from the backend right after launch
    pullRemoteConfig();

    // -- Live sync (WebSocket to sync.flyover.traeck.it) ------
    // The session that pushes the "Sync" button becomes the sender;
    // any other session you open (signed in with the same Google
    // account) becomes a viewer that renders the sender's flight.
    const syncBtn = $("sync");
    const syncLabel = $("syncLabel");
    const SYNC_URL = (location.hostname === "localhost" || location.hostname === "127.0.0.1")
      ? "ws://localhost:8080/ws"
      : "wss://sync.flyover.traeck.it/ws";
    const SYNC_SEND_HZ = 2; // 2 broadcasts per second

    let syncSocket = null;
    let syncRole = null;  // "sender" | "viewer" | null
    let syncTimer = 0;
    // Jitter-buffer: we render SYNC_DELAY_MS behind real-time so there's
    // always a bracketing snapshot pair to interpolate between. Trades a
    // small latency for a perfectly smooth stream.
    const SYNC_DELAY_MS = 2000;
    const syncBuf = []; // [{at:performance.now(), s:state}]

    function syncButtonState(state) {
      syncBtn.classList.remove("sending", "viewing", "connecting");
      if (state) syncBtn.classList.add(state);
      if (state === "sending")   syncLabel.textContent = "Sync (host)";
      else if (state === "viewing")   syncLabel.textContent = "Sync (viewer)";
      else if (state === "connecting") syncLabel.textContent = "Sync…";
      else                             syncLabel.textContent = "Sync";
    }

    function disconnectSync() {
      if (syncTimer) { clearInterval(syncTimer); syncTimer = 0; }
      if (syncSocket) { try { syncSocket.close(); } catch {} syncSocket = null; }
      syncRole = null;
      syncBuf.length = 0;
      syncButtonState(null);
    }

    function tokenLooksValid(t) {
      if (!t) return false;
      try {
        const payload = JSON.parse(b64urlDecode(t.split(".")[1]));
        if (payload.exp && payload.exp * 1000 < Date.now() + 10_000) return false;
        return true;
      } catch { return false; }
    }

    function openSync(role) {
      if (window.__authInvalid) return;
      const user = loadUser();
      if (!user) { toast("Sign in with Google first", "sync keys off your Google ID"); return; }
      const token = localStorage.getItem("flyover.user.id_token") || "";
      if (!tokenLooksValid(token)) {
        toast("Refreshing Google sign-in…", "");
        autoFollowStop();
        window.__authInvalid = true;
        if (window.google?.accounts?.id) window.google.accounts.id.prompt();
        return;
      }
      disconnectSync();
      syncButtonState("connecting");
      const url = `${SYNC_URL}?role=${role}&token=${encodeURIComponent(token)}`;
      const ws = new WebSocket(url);
      syncSocket = ws;

      ws.addEventListener("open", () => { /* wait for 'joined' */ });
      ws.addEventListener("message", (ev) => {
        let m;
        try { m = JSON.parse(ev.data); } catch { return; }
        if (m.type === "joined") {
          syncRole = m.role;
          syncButtonState(m.role === "sender" ? "sending" : "viewing");
          if (m.role === "sender") {
            toast("Sync host", "other devices see your flight · shift-click to kick");
            syncTimer = setInterval(() => {
              if (ws.readyState !== 1) return;
              ws.send(JSON.stringify({
                type: "state", t: Date.now(),
                la: +craft.lat.toFixed(5), lo: +craft.lon.toFixed(5),
                al: Math.round(craft.alt), h: Math.round(craft.heading),
                s:  +craft.speed.toFixed(1), p: +craft.pitch.toFixed(1),
                r: +craft.roll.toFixed(1), m: craft.mode,
                wp: waypoints.map(w => ({la:+w.lat.toFixed(5), lo:+w.lon.toFixed(5), n: w.name, h: !!w.isHome})),
                me: meWaypoint ? { la: +meWaypoint.lat.toFixed(5), lo: +meWaypoint.lon.toFixed(5) } : null,
              }), 1000 / SYNC_SEND_HZ);
            }, 1000 / SYNC_SEND_HZ);
          } else {
            toast("Synced in as viewer", m.hasSender ? "watching live" : "waiting for host");
          }
        } else if (m.type === "state" && syncRole === "viewer") {
          // Enqueue for the jitter-buffer; the main loop picks the
          // bracketing pair SYNC_DELAY_MS behind real-time and
          // interpolates.
          syncBuf.push({ at: performance.now(), s: m });
          while (syncBuf.length > 2 && syncBuf[0].at < performance.now() - 15_000) {
            syncBuf.shift();
          }
          if (m.m && m.m !== craft.mode) {
            craft.mode = m.m;
            craftEntity.billboard.image = SPRITES[m.m] || SPRITES.plane;
          }
          // Mirror the host's "me" pin if present
          if (m.me) {
            if (!meWaypoint) meWaypoint = { lat: m.me.la, lon: m.me.lo, isMe: true, name: "You" };
            else { meWaypoint.lat = m.me.la; meWaypoint.lon = m.me.lo; }
            makeMeEntity();
          } else if (meWaypoint && !gpsWatchId) {
            // Host stopped broadcasting their position
            meWaypoint = null;
            dropMeEntity();
          }
        } else if (m.type === "viewers" && syncRole === "sender") {
          syncLabel.textContent = m.n > 0 ? `Sync (${m.n}👁)` : "Sync (host)";
        } else if (m.type === "sender_left" && syncRole === "viewer") {
          toast("Host stopped syncing", "");
          disconnectSync();
        } else if (m.type === "replaced") {
          toast("Another device took over", "");
          disconnectSync();
        } else if (m.type === "error") {
          toast("Refreshing sign-in…", "");
          disconnectSync();
          autoFollowStop();
          window.__authInvalid = true;
          if (window.google?.accounts?.id) window.google.accounts.id.prompt();
        }
      });
      ws.addEventListener("close", () => {
        if (syncRole) toast("Sync disconnected", "");
        disconnectSync();
      });
    }

    syncBtn.addEventListener("click", (ev) => {
      // Manual click overrides auto-follow — cancel any auto-attempts
      // so we don't immediately reconnect.
      autoFollowStop();
      if (syncRole) { disconnectSync(); toast("Sync stopped", ""); return; }
      const r = (ev && (ev.shiftKey || ev.altKey)) ? "send" : "auto";
      openSync(r);
    });

    // -- Auto-follow: keep a quiet viewer connection open --------
    let autoFollowTimer = 0;
    function autoFollowStop() {
      if (autoFollowTimer) { clearTimeout(autoFollowTimer); autoFollowTimer = 0; }
    }
    function autoFollowStart() {
      autoFollowStop();
      if (window.__authInvalid) return;
      const c = loadConfig();
      if (!c.autoFollow) return;
      if (!loadUser()) return;
      const token = localStorage.getItem("flyover.user.id_token") || "";
      if (!tokenLooksValid(token)) {
        toast("Refreshing Google sign-in…", "");
        window.__authInvalid = true;
        if (window.google?.accounts?.id) window.google.accounts.id.prompt();
        return;
      }
      // If we're already connected as host, don't fight ourselves.
      if (syncRole === "sender") return;
      if (syncRole === "viewer") return; // already following
      openSync("view");
      // If the viewer connection drops (e.g. host left, network blip),
      // try again shortly.
      const check = () => {
        const fresh = loadConfig();
        if (!fresh.autoFollow || !loadUser()) return;
        if (syncRole === "sender") return;
        if (syncRole !== "viewer") {
          openSync("view");
        }
        autoFollowTimer = setTimeout(check, 7_000);
      };
      autoFollowTimer = setTimeout(check, 7_000);
    }

    // Boot the auto-follower; it also restarts after the config pull
    // in case the setting arrived from another device.
    setTimeout(autoFollowStart, 800);
    window.__restartAutoFollow = autoFollowStart;
    // Show the sync button only when Google login is active
    function updateSyncVisibility() { syncBtn.hidden = !loadUser(); }
    updateSyncVisibility();
    window.addEventListener("storage", updateSyncVisibility);

    // ============================================================
    //  Time Machine — import & replay Google Timeline trips
    // ============================================================
    // IndexedDB keeps the dataset (one export can be tens of MB —
    // too big for localStorage). One object store, one trip per row.
    const TM_DB = "flyover-tm", TM_STORE = "trips", TM_STAYS = "stays";
    function tmOpenDb() {
      return new Promise((resolve, reject) => {
        const req = indexedDB.open(TM_DB, 2);
        req.onupgradeneeded = (e) => {
          const db = req.result;
          if (!db.objectStoreNames.contains(TM_STORE)) db.createObjectStore(TM_STORE, { keyPath: "id" });
          if (!db.objectStoreNames.contains(TM_STAYS)) db.createObjectStore(TM_STAYS, { keyPath: "id" });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }

    async function tmPutStays(stays) {
      const db = await tmOpenDb();
      const CHUNK = 500;
      for (let i = 0; i < stays.length; i += CHUNK) {
        const slice = stays.slice(i, i + CHUNK);
        await new Promise((resolve, reject) => {
          const tx = db.transaction(TM_STAYS, "readwrite");
          const s = tx.objectStore(TM_STAYS);
          for (const r of slice) s.put(r);
          tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
        });
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    async function tmListStays(minDurationMs) {
      const db = await tmOpenDb();
      return new Promise((resolve, reject) => {
        const out = [];
        const tx = db.transaction(TM_STAYS, "readonly");
        tx.objectStore(TM_STAYS).openCursor().onsuccess = (e) => {
          const cur = e.target.result;
          if (cur) {
            if (!minDurationMs || cur.value.durationMs >= minDurationMs) out.push(cur.value);
            cur.continue();
          } else {
            out.sort((a, b) => b.start - a.start);
            resolve(out);
          }
        };
        tx.onerror = () => reject(tx.error);
      });
    }
    async function tmPutTrips(trips) {
      const db = await tmOpenDb();
      // Chunked transactions so a huge import doesn't hit limits
      const CHUNK = 500;
      for (let i = 0; i < trips.length; i += CHUNK) {
        const slice = trips.slice(i, i + CHUNK);
        await new Promise((resolve, reject) => {
          const tx = db.transaction(TM_STORE, "readwrite");
          const s = tx.objectStore(TM_STORE);
          for (const t of slice) s.put(t);
          tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
        });
        if (tmStatus) tmStatus.textContent = `Saving… ${Math.min(i + CHUNK, trips.length)} / ${trips.length}`;
        await new Promise((r) => setTimeout(r, 0)); // let the UI breathe
      }
    }
    async function tmListTrips() {
      const db = await tmOpenDb();
      return new Promise((resolve, reject) => {
        const out = [];
        const tx = db.transaction(TM_STORE, "readonly");
        tx.objectStore(TM_STORE).openCursor().onsuccess = (e) => {
          const cur = e.target.result;
          if (cur) { out.push(cur.value); cur.continue(); } else {
            out.sort((a, b) => b.startTime - a.startTime);
            resolve(out);
          }
        };
        tx.onerror = () => reject(tx.error);
      });
    }
    async function tmDeleteTrip(id) {
      const db = await tmOpenDb();
      return new Promise((resolve) => {
        const tx = db.transaction(TM_STORE, "readwrite");
        tx.objectStore(TM_STORE).delete(id);
        tx.oncomplete = resolve;
      });
    }

    // ---- Parsers ----
    // Google exports come in several shapes; we recognise the two
    // most common. Each parser yields the same `rawTrip` shape:
    //   { id, startTime, endTime, kind, points:[{t,lat,lon}] }
    function parsePoint(p) {
      // Accepted shapes:
      //   "geo:55.67,12.44"                   — old Takeout URI
      //   "55.6721585°, 12.441153°"           — new on-device Timeline
      //   {latE7, lngE7} / {latitudeE7, longitudeE7}
      //   {lat, lng} / {lat, lon}
      if (!p) return null;
      if (typeof p === "string") {
        if (p.startsWith("geo:")) {
          const [la, lo] = p.slice(4).split(",").map(parseFloat);
          return isFinite(la) && isFinite(lo) ? { lat: la, lon: lo } : null;
        }
        // Loose match: two signed decimals separated by a comma, °
        // and whitespace allowed anywhere.
        const m = p.match(/(-?\d+\.?\d*)\s*°?\s*,\s*(-?\d+\.?\d*)\s*°?/);
        if (m) {
          const la = parseFloat(m[1]), lo = parseFloat(m[2]);
          return isFinite(la) && isFinite(lo) ? { lat: la, lon: lo } : null;
        }
        return null;
      }
      if (typeof p.latE7 === "number")
        return { lat: p.latE7 / 1e7, lon: (p.lngE7 ?? p.longitudeE7) / 1e7 };
      if (typeof p.latitudeE7 === "number")
        return { lat: p.latitudeE7 / 1e7, lon: p.longitudeE7 / 1e7 };
      if (typeof p.lat === "number") return { lat: p.lat, lon: p.lng ?? p.lon };
      return null;
    }
    const KIND_ICON = {
      DRIVING: "🚗", IN_PASSENGER_VEHICLE: "🚗", IN_VEHICLE: "🚗",
      WALKING: "🚶", ON_FOOT: "🚶",
      CYCLING: "🚴", RUNNING: "🏃",
      IN_BUS: "🚌", IN_TRAIN: "🚆", RAIL: "🚆",
      FLYING: "✈", BOATING: "⛵",
      UNKNOWN_ACTIVITY_TYPE: "📍", OTHER: "📍",
    };

    // Only keep trips with real movement; drop sub-500 m drift, and
    // ultra-short visit-style segments.
    const MIN_DIST_M = 500;
    const MIN_DUR_MS = 2 * 60_000;

    async function parseTimelineJson(text, sourceLabel, onProgress) {
      const data = JSON.parse(text);
      const trips = [];
      const stays = [];
      // --- New on-device format: { semanticSegments: [...] } ---
      if (Array.isArray(data.semanticSegments)) {
        const segs = data.semanticSegments;
        for (let si = 0; si < segs.length; si++) {
          const seg = segs[si];
          if (onProgress && (si & 1023) === 0) {
            onProgress(si, segs.length);
            await new Promise((r) => setTimeout(r, 0));
          }
          const start = Date.parse(seg.startTime);
          const end   = Date.parse(seg.endTime);
          if (!isFinite(start) || !isFinite(end)) continue;

          // Visit / stay segment — grab place location + duration
          if (seg.visit && seg.visit.topCandidate && seg.visit.topCandidate.placeLocation) {
            const loc = parsePoint(seg.visit.topCandidate.placeLocation.latLng);
            if (loc) {
              const dur = end - start;
              if (dur >= 60_000) { // skip < 1 min noise even before the > 2h filter
                stays.push({
                  id: "stay_" + start + "_" + Math.round(loc.lat * 1e4),
                  start, end, lat: loc.lat, lon: loc.lon,
                  durationMs: dur,
                  placeId: seg.visit.topCandidate.placeId || null,
                });
              }
            }
          }

          const path = seg.timelinePath;
          if (!Array.isArray(path) || path.length < 2) continue;
          const points = [];
          const segDur = end - start;
          path.forEach((pt, i) => {
            const g = parsePoint(pt.point);
            if (!g) return;
            // Prefer the per-point timestamp if supplied; otherwise
            // linearly space across the segment.
            const ts = pt.time ? Date.parse(pt.time) : start + (i / path.length) * segDur;
            points.push({ t: isFinite(ts) ? ts : start + i * 1000, lat: g.lat, lon: g.lon });
          });
          if (points.length < 2) continue;
          const kind = (seg.activityType || seg.activity?.topCandidate?.type
            || seg.activity?.type || "OTHER").toUpperCase();
          const t = makeTrip(points, kind, start, end);
          if (t.distanceM < MIN_DIST_M && (end - start) < MIN_DUR_MS) continue;
          trips.push(t);
        }
      }
      // --- Classic Semantic Location History: { timelineObjects } ---
      if (Array.isArray(data.timelineObjects)) {
        for (const obj of data.timelineObjects) {
          const seg = obj.activitySegment;
          if (!seg) continue;
          const start = Date.parse(seg.duration?.startTimestamp);
          const end   = Date.parse(seg.duration?.endTimestamp);
          const waypoints = seg.waypointPath?.waypoints
                         || seg.simplifiedRawPath?.points
                         || [];
          const points = [];
          const dt = (end - start) / Math.max(1, waypoints.length);
          waypoints.forEach((w, i) => {
            const g = parsePoint(w);
            if (g) points.push({ t: start + i * dt, lat: g.lat, lon: g.lon });
          });
          // Also include start/end locations
          const sloc = parsePoint(seg.startLocation);
          const eloc = parsePoint(seg.endLocation);
          if (sloc) points.unshift({ t: start, lat: sloc.lat, lon: sloc.lon });
          if (eloc) points.push({ t: end, lat: eloc.lat, lon: eloc.lon });
          if (points.length < 2) continue;
          trips.push(makeTrip(points, (seg.activityType || "OTHER").toUpperCase(), start, end));
        }
      }
      // --- Classic Records.json: { locations: [{latitudeE7,...,timestamp}] } ---
      if (Array.isArray(data.locations)) {
        // Break the raw stream into trips separated by > 15-min gaps
        const sorted = data.locations.slice().sort((a, b) =>
          Date.parse(a.timestamp) - Date.parse(b.timestamp));
        let cur = [];
        const flush = () => {
          if (cur.length > 10) {
            const t0 = cur[0].t, t1 = cur[cur.length - 1].t;
            trips.push(makeTrip(cur, "OTHER", t0, t1));
          }
          cur = [];
        };
        for (const l of sorted) {
          const g = parsePoint(l);
          const t = Date.parse(l.timestamp);
          if (!g || !isFinite(t)) continue;
          if (cur.length && t - cur[cur.length - 1].t > 15 * 60_000) flush();
          cur.push({ t, lat: g.lat, lon: g.lon });
        }
        flush();
      }
      return { trips, stays };
    }

    function makeTrip(points, kind, startTime, endTime) {
      // Downsample to ≤ 300 points so IndexedDB rows stay small
      const MAX_PTS = 300;
      if (points.length > MAX_PTS) {
        const step = points.length / MAX_PTS;
        const slim = [];
        for (let i = 0; i < points.length; i += step) slim.push(points[Math.floor(i)]);
        slim[slim.length - 1] = points[points.length - 1];
        points = slim;
      }
      // Distance
      let distM = 0;
      for (let i = 1; i < points.length; i++) {
        distM += haversine(points[i-1].lat, points[i-1].lon, points[i].lat, points[i].lon);
      }
      return {
        id: "trip_" + startTime + "_" + Math.round(points[0].lat * 1e4),
        startTime, endTime, kind, points, distanceM: Math.round(distM),
      };
    }

    // ---- UI ----
    const tmPanel = $("tmPanel");
    const tmDrop = $("tmDrop");
    const tmFile = $("tmFile");
    const tmList = $("tmList");
    const tmStatus = $("tmStatus");

    $("timeBtn").addEventListener("click", async () => {
      tmPanel.hidden = false;
      await renderTmList();
    });

    // ---- 🛏 Cycle through 2-hour+ stays ----
    let stayCache = null;
    let stayIdx = -1;
    $("stayBtn").addEventListener("click", async () => {
      if (!stayCache) {
        stayCache = await tmListStays(2 * 60 * 60_000); // 2 h minimum
      }
      if (!stayCache || !stayCache.length) {
        // Distinguish "no data at all" from "trips imported before stays
        // support was added" — the latter needs a re-import.
        const anyTrips = await tmListTrips();
        if (anyTrips.length) {
          toast("Re-import your Timeline", "stays were added in a newer version — open ⏱ and drop the file again");
          tmPanel.hidden = false;
          renderTmList();
        } else {
          toast("No stays yet", "import a Timeline.json first (⏱ button)");
          tmPanel.hidden = false;
        }
        return;
      }
      stayIdx = (stayIdx + 1) % stayCache.length;
      const s = stayCache[stayIdx];
      warpTo(s.lat, s.lon, 500);
      const hrs = Math.round(s.durationMs / 3_600_000 * 10) / 10;
      const d = new Date(s.start);
      const when = d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
      const from = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
      const until = new Date(s.end).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
      toast(`🛏 ${when}`, `${from} – ${until} · ${hrs} h here · ${stayIdx + 1}/${stayCache.length}`);
    });
    $("tmClose").addEventListener("click", () => { tmPanel.hidden = true; });
    $("tmHelpLink").addEventListener("click", (e) => {
      e.preventDefault();
      const d = $("tmHelp");
      d.open = !d.open;
      if (d.open) d.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
    tmPanel.addEventListener("click", (e) => { if (e.target === tmPanel) tmPanel.hidden = true; });

    tmDrop.addEventListener("dragover", (e) => { e.preventDefault(); tmDrop.classList.add("drag"); });
    tmDrop.addEventListener("dragleave", () => tmDrop.classList.remove("drag"));
    tmDrop.addEventListener("drop", (e) => {
      e.preventDefault(); tmDrop.classList.remove("drag");
      handleFiles(e.dataTransfer.files);
    });
    tmFile.addEventListener("change", () => handleFiles(tmFile.files));

    async function handleFiles(files) {
      let totalTrips = 0, totalStays = 0, errs = 0, errMsg = "";
      for (const f of files) {
        if (!/\.json$/i.test(f.name)) { errs++; errMsg = "not a .json"; continue; }
        try {
          tmStatus.textContent = `Reading ${f.name} (${(f.size / 1_048_576).toFixed(1)} MB)…`;
          await new Promise((r) => setTimeout(r, 0));
          const txt = await f.text();
          tmStatus.textContent = `Parsing ${f.name}…`;
          await new Promise((r) => setTimeout(r, 0));
          const out = await parseTimelineJson(txt, f.name, (i, n) => {
            tmStatus.textContent = `Parsing ${f.name}… ${Math.round(100 * i / n)}%`;
          });
          const trips = Array.isArray(out) ? out : out.trips;
          const stays = Array.isArray(out) ? []   : out.stays;
          tmStatus.textContent = `Saving ${trips.length} trips + ${stays.length} stays…`;
          if (trips.length) await tmPutTrips(trips);
          if (stays.length) await tmPutStays(stays);
          totalTrips += trips.length;
          totalStays += stays.length;
        } catch (e) {
          console.warn("tm parse failed", e);
          errs++; errMsg = e.message || String(e);
        }
      }
      tmStatus.textContent =
        `Imported ${totalTrips} trip${totalTrips === 1 ? "" : "s"} · ${totalStays} stay${totalStays === 1 ? "" : "s"}` +
        (errs ? ` · ${errs} file(s) failed (${errMsg})` : "");
      await renderTmList();
    }

    function fmtWhen(ms) {
      const d = new Date(ms);
      return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })
        + " · " + d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
    }
    function fmtDur(ms) {
      const m = Math.round(ms / 60_000);
      if (m < 60) return m + " min";
      return (m / 60).toFixed(1) + " h";
    }
    function fmtDist(m) {
      if (m < 1000) return m + " m";
      return (m / 1000).toFixed(1) + " km";
    }

    async function renderTmList() {
      const trips = await tmListTrips();
      if (!trips.length) {
        tmList.innerHTML = `<div style="opacity:.55;font-size:11px;padding:10px 4px;">No trips yet — drop a Timeline file above.</div>`;
        return;
      }
      tmList.innerHTML = trips.slice(0, 200).map((t) => `
        <div class="tm-trip" data-id="${t.id}">
          <span class="kind">${KIND_ICON[t.kind] || KIND_ICON.OTHER}</span>
          <div class="meta">
            <div class="when">${fmtWhen(t.startTime)}</div>
            <div class="stats">${fmtDist(t.distanceM)} · ${fmtDur(t.endTime - t.startTime)} · ${t.points.length} pts</div>
          </div>
          <button class="play" data-id="${t.id}">▶ replay</button>
          <button class="rm" data-id="${t.id}">×</button>
        </div>`).join("");
    }

    // ---- Digest: find home, work, holidays, collapse commutes ----
    const CELL_M = 500;  // grid for frequency count
    const MERGE_M = 2000; // merge cells within 2 km into one "place"
    const HOLIDAY_FAR_M = 50_000; // "away" trip is one that reaches > 50 km from home
    const HOLIDAY_MIN_DAYS = 2;

    function cellOf(la, lo) {
      // ~500 m cells at mid latitudes
      return Math.round(la * 220) + ":" + Math.round(lo * 220);
    }
    function cellCentroid(key) {
      const [a, b] = key.split(":").map(Number);
      return { lat: a / 220, lon: b / 220 };
    }

    function digest(trips) {
      if (!trips.length) return null;
      const t0 = Date.now();

      // 1) Grid-count every endpoint
      const count = new Map();
      for (const t of trips) {
        const sp = t.points[0], ep = t.points[t.points.length - 1];
        for (const p of [sp, ep]) {
          const k = cellOf(p.lat, p.lon);
          count.set(k, (count.get(k) || 0) + 1);
        }
      }

      // 2) Greedily merge nearby cells into "places" (anchors).
      const sortedCells = [...count.entries()].sort((a, b) => b[1] - a[1]);
      const anchors = []; // [{centroid, count, sumLat, sumLon, n}]
      for (const [k, n] of sortedCells) {
        const c = cellCentroid(k);
        let joined = false;
        for (const a of anchors) {
          if (haversine(a.centroid.lat, a.centroid.lon, c.lat, c.lon) < MERGE_M) {
            a.count += n;
            // Weight-blend centroid toward new cell
            a.sumLat += c.lat * n; a.sumLon += c.lon * n; a.n += n;
            a.centroid = { lat: a.sumLat / a.n, lon: a.sumLon / a.n };
            joined = true; break;
          }
        }
        if (!joined) {
          anchors.push({ centroid: c, count: n, sumLat: c.lat * n, sumLon: c.lon * n, n });
        }
      }

      function nearestAnchor(lat, lon) {
        let best = null, bestD = Infinity;
        for (const a of anchors) {
          const d = haversine(a.centroid.lat, a.centroid.lon, lat, lon);
          if (d < bestD && d < MERGE_M) { bestD = d; best = a; }
        }
        return best;
      }

      // 3) Infer HOME: anchor most often used as start between 22:00-06:00
      //    Infer WORK: anchor most often used as weekday morning arrival
      //                (7-10) that isn't HOME
      const homeScore = new Map(), workScore = new Map();
      for (const t of trips) {
        const sp = t.points[0], ep = t.points[t.points.length - 1];
        const d0 = new Date(sp.t ?? t.startTime);
        const d1 = new Date(ep.t ?? t.endTime);
        const sa = nearestAnchor(sp.lat, sp.lon);
        const ea = nearestAnchor(ep.lat, ep.lon);
        if (sa) {
          const h = d0.getHours();
          if (h >= 22 || h <= 6) homeScore.set(sa, (homeScore.get(sa) || 0) + 1);
        }
        if (ea) {
          const h = d1.getHours();
          const wd = d1.getDay();
          if (wd >= 1 && wd <= 5 && h >= 7 && h <= 10) {
            workScore.set(ea, (workScore.get(ea) || 0) + 1);
          }
        }
      }
      const home = [...homeScore.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
      let work = null;
      for (const [a, n] of [...workScore.entries()].sort((x, y) => y[1] - x[1])) {
        if (a !== home) { work = a; break; }
      }

      // 4) Classify every trip
      const commuteIds = [];
      let errandN = 0;
      const tripByDate = new Map();
      for (const t of trips) {
        const sa = nearestAnchor(t.points[0].lat, t.points[0].lon);
        const ea = nearestAnchor(t.points[t.points.length - 1].lat, t.points[t.points.length - 1].lon);
        const date = new Date(t.points[0].t ?? t.startTime);
        const key = date.toISOString().slice(0, 10);
        (tripByDate.get(key) || tripByDate.set(key, []).get(key)).push({ t, sa, ea });
        const isCommute =
          home && work &&
          ((sa === home && ea === work) || (sa === work && ea === home));
        if (isCommute) commuteIds.push(t.id);
        else errandN++;
      }

      // 5) Holiday blocks: consecutive days where at least one trip is
      //    > 50 km from home AND no trip starts/ends at home that day.
      const dates = [...tripByDate.keys()].sort();
      const homeC = home ? home.centroid : null;
      const awayDays = new Set();
      for (const date of dates) {
        if (!homeC) break;
        const dayTrips = tripByDate.get(date);
        const anyHome = dayTrips.some(({ sa, ea }) => sa === home || ea === home);
        const anyFar = dayTrips.some(({ t }) => {
          const sp = t.points[0], ep = t.points[t.points.length - 1];
          return haversine(homeC.lat, homeC.lon, sp.lat, sp.lon) > HOLIDAY_FAR_M ||
                 haversine(homeC.lat, homeC.lon, ep.lat, ep.lon) > HOLIDAY_FAR_M;
        });
        if (!anyHome && anyFar) awayDays.add(date);
      }

      const blocks = [];
      let cur = [];
      let prev = null;
      for (const d_ of [...awayDays].sort()) {
        if (prev && ((new Date(d_) - new Date(prev)) === 86_400_000)) cur.push(d_);
        else { if (cur.length >= HOLIDAY_MIN_DAYS) blocks.push(cur.slice()); cur = [d_]; }
        prev = d_;
      }
      if (cur.length >= HOLIDAY_MIN_DAYS) blocks.push(cur);

      // 6) Build labelled holiday blocks with representative waypoint
      const holidays = blocks.map((days) => {
        const tripsIn = [];
        for (const d_ of days) for (const { t } of tripByDate.get(d_) || []) tripsIn.push(t);
        // Furthest point from home as the "destination"
        let far = null, farD = 0;
        for (const t of tripsIn) for (const p of t.points) {
          const d = homeC ? haversine(homeC.lat, homeC.lon, p.lat, p.lon) : 0;
          if (d > farD) { farD = d; far = p; }
        }
        const distKm = Math.round(tripsIn.reduce((a, t) => a + t.distanceM, 0) / 1000);
        return {
          start: days[0], end: days[days.length - 1], days: days.length,
          nTrips: tripsIn.length, distKm, tripIds: tripsIn.map(x => x.id),
          dest: far ? { lat: far.lat, lon: far.lon } : null,
        };
      }).sort((a, b) => new Date(b.start) - new Date(a.start));

      return {
        total: trips.length,
        anchors: anchors.slice(0, 5),
        home, work,
        commuteCount: commuteIds.length,
        errandCount: errandN - commuteIds.length,
        holidays,
        elapsedMs: Date.now() - t0,
      };
    }

    // Reverse-geocode the furthest-point of a holiday to give it a name
    async function labelHolidays(hs) {
      for (const h of hs) {
        if (!h.dest || h.name) continue;
        try {
          const r = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=json&zoom=10` +
            `&lat=${h.dest.lat}&lon=${h.dest.lon}`,
            { headers: { "Accept-Language": "en,da" } }
          );
          const d = await r.json();
          const a = d.address || {};
          h.name = a.city || a.town || a.village || a.county ||
                   a.state || a.country || `${h.dest.lat.toFixed(2)}, ${h.dest.lon.toFixed(2)}`;
        } catch { h.name = `${h.dest.lat.toFixed(2)}, ${h.dest.lon.toFixed(2)}`; }
        // Nominatim asks for ≤ 1 req/sec
        await new Promise((r) => setTimeout(r, 1100));
        renderDigest(lastDigest);
      }
    }

    // ---- Digest UI ----
    const tmDigestEl = $("tmDigest");
    let lastDigest = null;

    document.querySelectorAll(".tm-tab").forEach((btn) => {
      btn.addEventListener("click", async () => {
        document.querySelectorAll(".tm-tab").forEach((b) => b.classList.toggle("active", b === btn));
        const which = btn.dataset.tab;
        if (which === "list") {
          tmList.hidden = false; tmDigestEl.hidden = true;
        } else {
          tmList.hidden = true; tmDigestEl.hidden = false;
          tmDigestEl.innerHTML = "<p style='opacity:.6;font-size:11px;'>Crunching…</p>";
          const trips = await tmListTrips();
          lastDigest = digest(trips);
          renderDigest(lastDigest);
          if (lastDigest && lastDigest.holidays.length) labelHolidays(lastDigest.holidays);
        }
      });
    });

    function renderDigest(dg) {
      if (!dg) { tmDigestEl.innerHTML = "<p style='opacity:.6;font-size:11px;'>No trips yet.</p>"; return; }
      const homeC = dg.home ? dg.home.centroid : null;
      const workC = dg.work ? dg.work.centroid : null;
      let html = "";
      html += `<div class="anchor-row"><b>${dg.total}</b> trips total · <b>${dg.commuteCount}</b> commutes · <b>${dg.errandCount}</b> errands · <b>${dg.holidays.length}</b> holiday blocks <span style="opacity:.5;">(${dg.elapsedMs} ms)</span></div>`;
      if (homeC) html += `<div class="anchor-row">🏠 <b>Home</b> <span style="opacity:.6;">(${homeC.lat.toFixed(4)}, ${homeC.lon.toFixed(4)})</span></div>`;
      if (workC) html += `<div class="anchor-row">🏢 <b>Work</b> <span style="opacity:.6;">(${workC.lat.toFixed(4)}, ${workC.lon.toFixed(4)})</span></div>`;
      if (dg.commuteCount && homeC && workC) {
        const km = Math.round(haversine(homeC.lat, homeC.lon, workC.lat, workC.lon) / 1000 * 10) / 10;
        html += `<div class="commute-row">🚗 <b>${dg.commuteCount}×</b> home ↔ work (${km} km). Collapsed to this single row.</div>`;
      }
      html += `<h4>Holidays (${dg.holidays.length})</h4>`;
      if (!dg.holidays.length) {
        html += `<p style="opacity:.55;font-size:11px;">None detected — need ≥ ${HOLIDAY_MIN_DAYS} days away AND a point > ${HOLIDAY_FAR_M/1000} km from home.</p>`;
      } else {
        for (const h of dg.holidays) {
          const label = h.name || (h.dest ? `${h.dest.lat.toFixed(2)}, ${h.dest.lon.toFixed(2)}` : "?");
          html += `<div class="holi">
            <div class="where">
              <div class="name">${label}</div>
              <div class="stats">${h.start} → ${h.end} · ${h.days} days · ${h.nTrips} trips · ${h.distKm} km</div>
            </div>
            <button class="play" data-hid="${h.start}">▶ replay</button>
          </div>`;
        }
      }
      tmDigestEl.innerHTML = html;
    }

    tmDigestEl.addEventListener("click", async (e) => {
      const b = e.target.closest("button.play");
      if (!b) return;
      const hid = b.dataset.hid;
      const h = lastDigest.holidays.find((x) => x.start === hid);
      if (!h) return;
      // Concatenate every point from every trip in this block
      const trips = await tmListTrips();
      const byId = new Map(trips.map((t) => [t.id, t]));
      const all = [];
      for (const id of h.tripIds) {
        const t = byId.get(id);
        if (!t) continue;
        for (const p of t.points) all.push(p);
      }
      if (all.length < 2) { toast("No points to replay", ""); return; }
      all.sort((a, b) => a.t - b.t);
      const SPEEDUP = 120;
      const t0 = all[0].t;
      replayData = all.map((p, i, arr) => {
        const prev = arr[i - 1] || p;
        const h2 = i ? bearingDeg(prev.lat, prev.lon, p.lat, p.lon) : 0;
        const dt = i ? (p.t - prev.t) / 1000 : 1;
        const d = i ? haversine(prev.lat, prev.lon, p.lat, p.lon) : 0;
        const s = (dt > 0 ? d / dt : 20) * SPEEDUP;
        return { t: t0 + (p.t - t0) / SPEEDUP, la: p.lat, lo: p.lon, al: 1200, h: h2, s };
      });
      replayActive = true;
      showTripProgress();
      replayStartReal = performance.now();
      replayStartTrip = replayData[0].t;
      craft.lat = replayData[0].la; craft.lon = replayData[0].lo;
      craft.alt = 1200;
      craft.heading = replayData[1] ? replayData[1].h : 0;
      craft.speed = replayData[0].s || 60;
      $("replay").hidden = false;
      $("replayLabel").textContent =
        `Holiday · ${h.name || ""} · ${h.start} → ${h.end} · ${SPEEDUP}×`;
      tmPanel.hidden = true;
      miniShowRoute(replayData);
      toast(`🏖 Holiday replay (${SPEEDUP}×)`, (h.name || "") + " · " + h.days + "d");
    });

    tmList.addEventListener("click", async (e) => {
      const play = e.target.closest("button.play");
      const rm   = e.target.closest("button.rm");
      if (play) {
        const id = play.dataset.id;
        const trips = await tmListTrips();
        const t = trips.find((x) => x.id === id);
        if (!t) return;
        // Playback is compressed so a 1-hour trip finishes in ~2 min,
        // and the HUD speed roughly matches what the sprite does.
        const SPEEDUP = 30;
        const t0 = t.points[0].t;
        replayData = t.points.map((p, i, arr) => {
          const prev = arr[i - 1] || p;
          const h = i ? bearingDeg(prev.lat, prev.lon, p.lat, p.lon) : 0;
          const dt = i ? (p.t - prev.t) / 1000 : 1;
          const d = i ? haversine(prev.lat, prev.lon, p.lat, p.lon) : 0;
          const s = (dt > 0 ? d / dt : 20) * SPEEDUP;
          return {
            t: t0 + (p.t - t0) / SPEEDUP,
            la: p.lat, lo: p.lon, al: 400, h, s,
          };
        });
        replayActive = true;
        showTripProgress();
        replayStartReal = performance.now();
        replayStartTrip = replayData[0].t;
        craft.lat = replayData[0].la;
        craft.lon = replayData[0].lo;
        craft.alt = 400;
        craft.heading = replayData[1] ? replayData[1].h : 0;
        craft.speed = replayData[0].s || 25;
        $("replay").hidden = false;
        $("replayLabel").textContent =
          `Time machine · ${new Date(t.startTime).toLocaleDateString()} · ${fmtDist(t.distanceM)} · ${SPEEDUP}×`;
        tmPanel.hidden = true;
        miniShowRoute(replayData);
        toast("Time machine · " + SPEEDUP + "×", fmtWhen(t.startTime));
      } else if (rm) {
        await tmDeleteTrip(rm.dataset.id);
        await renderTmList();
      }
    });

    // -- "I'm feeling lucky": warp to a random scenic place ----
    const LUCKY_POIS = [
      // Europe
      { name: "Eiffel Tower, Paris",                 lat: 48.8584, lon:  2.2945 },
      { name: "Colosseum, Rome",                     lat: 41.8902, lon: 12.4922 },
      { name: "Venice, Piazza San Marco",            lat: 45.4340, lon: 12.3388 },
      { name: "Mont Saint-Michel",                   lat: 48.6361, lon: -1.5115 },
      { name: "Santorini, Oia",                      lat: 36.4618, lon: 25.3753 },
      { name: "Meteora, Greece",                     lat: 39.7217, lon: 21.6306 },
      { name: "Plitvice Lakes, Croatia",             lat: 44.8654, lon: 15.5820 },
      { name: "Hallstatt, Austria",                  lat: 47.5622, lon: 13.6493 },
      { name: "Matterhorn, Zermatt",                 lat: 45.9763, lon:  7.6586 },
      { name: "Lauterbrunnen Valley, Switzerland",   lat: 46.5942, lon:  7.9086 },
      { name: "Preikestolen, Norway",                lat: 58.9864, lon:  6.1900 },
      { name: "Lofoten Islands, Reine",              lat: 67.9321, lon: 13.0872 },
      { name: "Jökulsárlón Glacier Lagoon",          lat: 64.0784, lon: -16.2306 },
      { name: "Geysir, Iceland",                     lat: 64.3104, lon: -20.3011 },
      { name: "Stonehenge",                          lat: 51.1789, lon: -1.8262 },
      { name: "Edinburgh Castle",                    lat: 55.9486, lon: -3.1999 },
      { name: "Cliffs of Moher, Ireland",            lat: 52.9715, lon: -9.4309 },
      { name: "Dubrovnik Old Town",                  lat: 42.6411, lon: 18.1086 },
      { name: "Cinque Terre, Vernazza",              lat: 44.1350, lon:  9.6840 },
      { name: "Alhambra, Granada",                   lat: 37.1761, lon: -3.5881 },

      // Middle East + Africa
      { name: "Petra, Jordan",                       lat: 30.3285, lon: 35.4444 },
      { name: "Pyramids of Giza",                    lat: 29.9792, lon: 31.1342 },
      { name: "Cappadocia balloon valley",           lat: 38.6431, lon: 34.8289 },
      { name: "Pamukkale terraces",                  lat: 37.9205, lon: 29.1215 },
      { name: "Hagia Sophia, Istanbul",              lat: 41.0086, lon: 28.9802 },
      { name: "Burj Khalifa, Dubai",                 lat: 25.1972, lon: 55.2744 },
      { name: "Table Mountain, Cape Town",           lat: -33.9628, lon: 18.4098 },
      { name: "Victoria Falls",                      lat: -17.9243, lon: 25.8572 },
      { name: "Sossusvlei dunes, Namibia",           lat: -24.7297, lon: 15.3323 },
      { name: "Lalibela rock churches",              lat: 12.0308, lon: 39.0473 },
      { name: "Avenue of the Baobabs, Madagascar",   lat: -20.2510, lon: 44.4181 },
      { name: "Serengeti plains",                    lat: -2.3333, lon: 34.8333 },

      // Asia
      { name: "Taj Mahal, Agra",                     lat: 27.1751, lon: 78.0421 },
      { name: "Varanasi Ghats",                      lat: 25.3176, lon: 83.0094 },
      { name: "Angkor Wat",                          lat: 13.4125, lon: 103.8670 },
      { name: "Halong Bay, Vietnam",                 lat: 20.9101, lon: 107.1839 },
      { name: "Bagan, Myanmar",                      lat: 21.1717, lon: 94.8574 },
      { name: "Mount Fuji",                          lat: 35.3606, lon: 138.7274 },
      { name: "Fushimi Inari, Kyoto",                lat: 34.9671, lon: 135.7727 },
      { name: "Great Wall at Mutianyu",              lat: 40.4319, lon: 116.5704 },
      { name: "Li River, Guilin",                    lat: 25.2707, lon: 110.2854 },
      { name: "Zhangjiajie Pillars",                 lat: 29.3258, lon: 110.4413 },
      { name: "Everest Base Camp (South)",           lat: 28.0025, lon: 86.8528 },
      { name: "Potala Palace, Lhasa",                lat: 29.6579, lon: 91.1170 },
      { name: "Bali, Tegalalang rice terraces",      lat: -8.4322, lon: 115.2779 },
      { name: "Maldives atolls",                     lat:  3.2028, lon: 73.2207 },
      { name: "Phi Phi Islands, Thailand",           lat:  7.7407, lon: 98.7784 },

      // Oceania
      { name: "Sydney Opera House",                  lat: -33.8568, lon: 151.2153 },
      { name: "Uluru",                               lat: -25.3444, lon: 131.0369 },
      { name: "Great Barrier Reef, Whitsundays",     lat: -20.2714, lon: 148.7180 },
      { name: "Twelve Apostles, Victoria",           lat: -38.6639, lon: 143.1050 },
      { name: "Milford Sound, New Zealand",          lat: -44.6411, lon: 167.8977 },
      { name: "Mount Cook / Aoraki",                 lat: -43.5950, lon: 170.1418 },
      { name: "Bora Bora",                           lat: -16.5004, lon: -151.7415 },

      // Americas
      { name: "Grand Canyon, South Rim",             lat: 36.0544, lon: -112.1401 },
      { name: "Yosemite Valley",                     lat: 37.7459, lon: -119.5936 },
      { name: "Yellowstone, Grand Prismatic",        lat: 44.5253, lon: -110.8382 },
      { name: "Monument Valley",                     lat: 36.9980, lon: -110.0985 },
      { name: "Antelope Canyon",                     lat: 36.8619, lon: -111.3743 },
      { name: "Zion Canyon",                         lat: 37.2982, lon: -113.0263 },
      { name: "Niagara Falls",                       lat: 43.0828, lon: -79.0742 },
      { name: "Manhattan skyline, Empire State",     lat: 40.7484, lon: -73.9857 },
      { name: "Golden Gate Bridge",                  lat: 37.8199, lon: -122.4783 },
      { name: "Hollywood sign",                      lat: 34.1341, lon: -118.3215 },
      { name: "Lake Louise, Banff",                  lat: 51.4254, lon: -116.1773 },
      { name: "Denali, Alaska",                      lat: 63.0695, lon: -151.0074 },
      { name: "Havana Malecón",                      lat: 23.1419, lon: -82.3715 },
      { name: "Tikal, Guatemala",                    lat: 17.2220, lon: -89.6237 },
      { name: "Chichén Itzá",                        lat: 20.6843, lon: -88.5678 },
      { name: "Machu Picchu",                        lat: -13.1631, lon: -72.5450 },
      { name: "Nazca Lines",                         lat: -14.7390, lon: -75.1300 },
      { name: "Salar de Uyuni",                      lat: -20.1338, lon: -67.4891 },
      { name: "Iguazu Falls",                        lat: -25.6953, lon: -54.4367 },
      { name: "Christ the Redeemer, Rio",            lat: -22.9519, lon: -43.2105 },
      { name: "Perito Moreno Glacier",               lat: -50.4800, lon: -73.0300 },
      { name: "Torres del Paine",                    lat: -50.9423, lon: -73.4068 },
      { name: "Galápagos, Santa Cruz",               lat: -0.7416, lon: -90.3100 },
      { name: "Easter Island moai",                  lat: -27.1127, lon: -109.3497 },
    ];

    $("lucky").addEventListener("click", () => {
      const p = LUCKY_POIS[Math.floor(Math.random() * LUCKY_POIS.length)];
      warpTo(p.lat, p.lon, 500);
      toast("🎲 " + p.name, "feeling lucky");
    });

    // -- Plane visibility toggle --------------------------------
    const planeToggleBtn = $("planeToggle");
    let planeVisible = localStorage.getItem("flyover.planeVisible") !== "false";
    function applyPlaneVisibility() {
      craftEntity.show = planeVisible;
      planeToggleBtn.classList.toggle("off", !planeVisible);
      planeToggleBtn.title = planeVisible ? "Hide the plane" : "Show the plane";
    }
    planeToggleBtn.addEventListener("click", () => {
      planeVisible = !planeVisible;
      localStorage.setItem("flyover.planeVisible", String(planeVisible));
      applyPlaneVisibility();
    });
    applyPlaneVisibility();

    // -- "Fly over me": device GPS → orbit around moving point -
    const BLUE_PIN_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="42" viewBox="0 0 28 42">
      <ellipse cx="14" cy="40" rx="6" ry="2" fill="rgba(0,0,0,0.3)"/>
      <path d="M14 2 C7 2 2 7 2 14 C2 22 14 38 14 38 C14 38 26 22 26 14 C26 7 21 2 14 2 Z"
            fill="#3b82f6" stroke="#0E3B43" stroke-width="2"/>
      <circle cx="14" cy="14" r="5" fill="#F5EBD9" stroke="#0E3B43" stroke-width="1.5"/>
    </svg>`;

    let gpsWatchId = 0;
    let meWaypoint = null;
    let meEntity = null;
    const flyMeBtn = $("flyMe");

    // "me" marker — three pieces so it's always findable:
    //   (1) a tall glowing blue column rising ~800 m
    //   (2) a pin billboard floating 500 m above the ground
    //   (3) a "You" label
    let meBeam = null;
    const BEAM_TOP_M = 800;
    const PIN_UP_M = 500;
    // Pick the strongest height reference the runtime understands
    const HR_GROUND = Cesium.HeightReference.CLAMP_TO_3D_TILE
      ?? Cesium.HeightReference.CLAMP_TO_GROUND;
    const HR_RELATIVE = Cesium.HeightReference.RELATIVE_TO_3D_TILE
      ?? Cesium.HeightReference.RELATIVE_TO_GROUND;

    function makeMeEntity() {
      if (meEntity) return;
      const posProp = new Cesium.CallbackProperty(() => {
        if (!meWaypoint) return undefined;
        return Cesium.Cartesian3.fromDegrees(meWaypoint.lon, meWaypoint.lat, PIN_UP_M);
      }, false);
      meEntity = viewer.entities.add({
        position: posProp,
        billboard: {
          image: svgUrl(BLUE_PIN_SVG),
          scale: 1.4,
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          heightReference: HR_RELATIVE,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
          scaleByDistance: new Cesium.NearFarScalar(500, 1.6, 50000, 0.6),
        },
        label: {
          text: "You",
          font: 'italic 500 15px "Fraunces", serif',
          fillColor: Cesium.Color.fromCssColorString("#F5EBD9"),
          outlineColor: Cesium.Color.fromCssColorString("#0E3B43"),
          outlineWidth: 3,
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          pixelOffset: new Cesium.Cartesian2(0, -56),
          heightReference: HR_RELATIVE,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
          scaleByDistance: new Cesium.NearFarScalar(500, 1.2, 50000, 0.5),
        },
      });
      // Tall glowing blue column — easy to spot from far away
      meBeam = viewer.entities.add({
        polyline: {
          positions: new Cesium.CallbackProperty(() => {
            if (!meWaypoint) return undefined;
            return [
              Cesium.Cartesian3.fromDegrees(meWaypoint.lon, meWaypoint.lat, 0),
              Cesium.Cartesian3.fromDegrees(meWaypoint.lon, meWaypoint.lat, BEAM_TOP_M),
            ];
          }, false),
          width: 10,
          material: new Cesium.PolylineGlowMaterialProperty({
            glowPower: 0.4,
            taperPower: 0.6,
            color: Cesium.Color.fromCssColorString("#3b82f6").withAlpha(0.9),
          }),
        },
      });
    }

    function dropMeEntity() {
      if (meEntity) { viewer.entities.remove(meEntity); meEntity = null; }
      if (meBeam)   { viewer.entities.remove(meBeam);   meBeam   = null; }
    }

    function stopFlyMe() {
      if (gpsWatchId) { navigator.geolocation.clearWatch(gpsWatchId); gpsWatchId = 0; }
      if (meWaypoint) {
        const i = waypoints.indexOf(meWaypoint);
        if (i >= 0) waypoints.splice(i, 1);
        meWaypoint = null;
        rebuildRoute();
      }
      dropMeEntity();
      flyMeBtn.classList.remove("active");
      flyMeBtn.textContent = "📍 fly over me";
      // Make sure the autopilot doesn't still think it's orbiting us
      craft.orbitStart = null; craft.orbitTarget = null; craft.orbitAccum = 0;
    }

    function showGpsPanel(lines) {
      const p = $("gpsPanel"); const d = $("gpsDiag");
      d.innerHTML = lines.map((l) => "• " + l).join("<br>");
      p.hidden = false;
    }
    $("gpsPanelClose").addEventListener("click", () => { $("gpsPanel").hidden = true; });

    function startFlyMe() {
      // Must stay SYNCHRONOUS up to the geolocation call so the
      // browser still considers it inside the user-activation window.
      if (!navigator.geolocation) {
        toast("No GPS on this device", "");
        return;
      }
      if (!window.isSecureContext) {
        toast("GPS needs HTTPS", "open flyover.traeck.it, not an IP");
        return;
      }
      flyMeBtn.classList.add("active");
      flyMeBtn.textContent = "📍 asking GPS…";
      toast("Asking for GPS…", "approve the prompt if it appears");

      // Kick off a permissions query in parallel — doesn't block the
      // geolocation call, just populates diagnostics for the help panel.
      let permStateReport = "permissions API: unsupported";
      if (navigator.permissions && navigator.permissions.query) {
        navigator.permissions.query({ name: "geolocation" })
          .then((st) => { permStateReport = "permission state: " + st.state; })
          .catch((e) => { permStateReport = "permission query error: " + (e.message || e); });
      }

      let settled = false;
      const safety = setTimeout(() => {
        if (settled) return;
        settled = true;
        flyMeBtn.classList.remove("active");
        flyMeBtn.textContent = "📍 fly over me";
        showGpsPanel([
          "Secure context: <code>" + window.isSecureContext + "</code>",
          "Origin: <code>" + location.origin + "</code>",
          permStateReport,
          "getCurrentPosition did not call back within 8 s — the browser likely blocked the prompt silently.",
          "User-agent: <code>" + navigator.userAgent.slice(0, 80) + "…</code>",
        ]);
      }, 8000);

      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (settled) return; settled = true; clearTimeout(safety);
          // First fix landed — stand up the live watch and apply it.
          const { latitude, longitude } = pos.coords;
          if (!meWaypoint) {
            meWaypoint = { lat: latitude, lon: longitude, name: "You", isMe: true };
            waypoints.unshift(meWaypoint);
            makeMeEntity();
            rebuildRoute();
          }
          // Teleport the craft right over you so we start orbiting
          // immediately instead of cruising across the country.
          warpTo(latitude, longitude, 500);
          flyMeBtn.textContent = "📍 orbiting you";
          beginWatch();
        },
        (err) => {
          if (settled) return; settled = true; clearTimeout(safety);
          flyMeBtn.classList.remove("active");
          flyMeBtn.textContent = "📍 fly over me";
          if (err.code === 1) {
            showGpsPanel([
              "Error: <code>PERMISSION_DENIED</code> (" + (err.message || "") + ")",
              permStateReport,
              "Chrome / Safari will not re-prompt once denied. Follow the steps below.",
            ]);
          } else if (err.code === 2) toast("GPS unavailable", "no signal / airplane mode?");
          else if (err.code === 3)   toast("GPS timed out", "try again outside");
          else                       toast("GPS error", err.message || "");
        },
        { enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 }
      );

      function beginWatch() {
        gpsWatchId = navigator.geolocation.watchPosition(
          (pos) => {
            const { latitude, longitude } = pos.coords;
            if (!meWaypoint) {
              meWaypoint = { lat: latitude, lon: longitude, name: "You", isMe: true };
              waypoints.unshift(meWaypoint);
              makeMeEntity();
              rebuildRoute();
              flyMeBtn.textContent = "📍 orbiting you";
            } else {
              meWaypoint.lat = latitude;
              meWaypoint.lon = longitude;
            }
          },
          (err) => {
            toast("GPS lost", err.message || "");
          },
          { enableHighAccuracy: true, maximumAge: 2000, timeout: 20_000 }
        );
      }
    }

    flyMeBtn.addEventListener("click", () => {
      if (gpsWatchId || meWaypoint) stopFlyMe();
      else startFlyMe();
    });

    // -- One-click "Fly around me": GPS + become sync host --------
    const flyAroundBtn = $("flyAround");
    const flyAroundLabel = $("flyAroundLabel");

    function setFlyAroundState(state) {
      flyAroundBtn.classList.toggle("active", state === "on");
      if (state === "on") flyAroundLabel.textContent = "Flying around you";
      else if (state === "wait") flyAroundLabel.textContent = "Waiting for GPS…";
      else flyAroundLabel.textContent = "Fly around me";
    }

    function updateFlyAroundVisibility() {
      flyAroundBtn.hidden = !loadUser();
    }
    updateFlyAroundVisibility();

    flyAroundBtn.addEventListener("click", () => {
      // Toggle off if already on
      if (meWaypoint || gpsWatchId || syncRole === "sender") {
        stopFlyMe();
        if (syncRole) { disconnectSync(); }
        setFlyAroundState("off");
        toast("Fly around me stopped", "");
        return;
      }
      if (!loadUser()) { toast("Sign in with Google first", ""); return; }
      setFlyAroundState("wait");
      // Kick off GPS synchronously (user gesture window)
      startFlyMe();
      // Watch for the "me" waypoint to appear (set by startFlyMe's
      // success callback) and then flip us to sync-host so every
      // other signed-in device can follow.
      const started = performance.now();
      const checkReady = setInterval(() => {
        if (meWaypoint) {
          clearInterval(checkReady);
          if (syncRole !== "sender") openSync("send");
          setFlyAroundState("on");
        } else if (performance.now() - started > 30_000) {
          clearInterval(checkReady);
          setFlyAroundState("off");
        } else if (!flyMeBtn.classList.contains("active")) {
          // User cancelled or GPS errored
          clearInterval(checkReady);
          setFlyAroundState("off");
        }
      }, 400);
    });

    // Re-check visibility when sign-in state changes (handled via
    // renderUserChip which is called on login/logout).
    const origRenderChip = renderUserChip;
    renderUserChip = function patchedRenderChip() {
      origRenderChip.apply(this, arguments);
      updateFlyAroundVisibility();
    };
    // Call once to catch any current state
    renderUserChip();

    // -- Trip recording + share --------------------------------
    // Rolling 20-minute buffer. One sample every 2 s.
    const trip = [];
    const TRIP_MAX = 600; // 600 × 2 s = 20 min
    const tripTick = setInterval(() => {
      if (replayActive) return;
      trip.push({
        t: Date.now(),
        la: +craft.lat.toFixed(5),
        lo: +craft.lon.toFixed(5),
        al: Math.round(craft.alt),
        h:  Math.round(craft.heading),
        s:  +craft.speed.toFixed(1),
      });
      if (trip.length > TRIP_MAX) trip.shift();
    }, 2000);

    $("shareTrip").addEventListener("click", async () => {
      if (trip.length < 3) {
        toast("Fly a bit first", "need a few seconds of flight");
        return;
      }
      const payload = btoa(JSON.stringify(trip));
      const url = location.origin + location.pathname + "?trip=" + encodeURIComponent(payload);
      try {
        await navigator.clipboard.writeText(url);
        const span = Math.round((trip[trip.length - 1].t - trip[0].t) / 1000);
        toast("Trip link copied!", `${trip.length} pts · ${span}s`);
      } catch {
        window.prompt("Copy this URL:", url);
      }
    });

    // -- Replay mode (?trip=<base64>) --------------------------
    let replayActive = false;
    let replayData = null;
    let replayStartReal = 0;
    let replayStartTrip = 0;

    function stopReplay() {
      if (!replayActive) return;
      replayActive = false;
      $("replay").hidden = true;
      $("tripProgress").hidden = true;
      // Strip ?trip from the URL so a reload doesn't restart it
      const u = new URL(location.href);
      u.searchParams.delete("trip");
      history.replaceState({}, "", u.toString());
      if (typeof miniClearRoute === "function") miniClearRoute();
      toast("Replay ended", "live flight resumed");
    }

    // ---- Trip progress bar + scrub -----------------------------
    const tpEl = $("tripProgress");
    const tpFill = $("tpFill");
    const tpKnob = $("tpKnob");
    const tpElapsedEl = $("tpElapsed");
    const tpTotalEl = $("tpTotal");

    function fmtClock(ms) {
      ms = Math.max(0, ms);
      const s = Math.round(ms / 1000);
      const m = Math.floor(s / 60);
      const sec = s - m * 60;
      return `${m}:${sec < 10 ? "0" : ""}${sec}`;
    }

    function showTripProgress() {
      if (!replayActive || !replayData || !replayData.length) {
        tpEl.hidden = true; return;
      }
      tpEl.hidden = false;
    }

    function updateTripProgress() {
      if (!replayActive || !replayData || !replayData.length || tpEl.hidden) return;
      const first = replayData[0].t;
      const last = replayData[replayData.length - 1].t;
      const total = Math.max(1, last - first);
      const now = performance.now() - replayStartReal + replayStartTrip;
      const elapsed = clamp(now - first, 0, total);
      const pct = elapsed / total;
      tpFill.style.width = (pct * 100).toFixed(1) + "%";
      tpKnob.style.left = (pct * 100).toFixed(1) + "%";
      tpElapsedEl.textContent = fmtClock(elapsed);
      tpTotalEl.textContent = fmtClock(total);
    }

    // Click / drag on the track to scrub
    const tpTrack = tpEl.querySelector(".tp-track");
    let tpDragging = false;
    function scrubAtClientX(clientX) {
      if (!replayActive || !replayData || !replayData.length) return;
      const r = tpTrack.getBoundingClientRect();
      const t = clamp((clientX - r.left) / r.width, 0, 1);
      const first = replayData[0].t;
      const last = replayData[replayData.length - 1].t;
      const target = first + t * (last - first);
      replayStartTrip = target;
      replayStartReal = performance.now();
      updateTripProgress();
    }
    tpTrack.addEventListener("pointerdown", (e) => {
      tpDragging = true; tpTrack.setPointerCapture(e.pointerId); scrubAtClientX(e.clientX);
    });
    tpTrack.addEventListener("pointermove", (e) => { if (tpDragging) scrubAtClientX(e.clientX); });
    const endScrub = () => { tpDragging = false; };
    tpTrack.addEventListener("pointerup", endScrub);
    tpTrack.addEventListener("pointercancel", endScrub);
    $("replayStop").addEventListener("click", stopReplay);

    const urlTrip = new URLSearchParams(location.search).get("trip");
    if (urlTrip) {
      try {
        const parsed = JSON.parse(atob(decodeURIComponent(urlTrip)));
        if (Array.isArray(parsed) && parsed.length > 1) {
          replayData = parsed;
          replayActive = true;
          showTripProgress();
          replayStartReal = performance.now();
          replayStartTrip = parsed[0].t;
          craft.lat = parsed[0].la; craft.lon = parsed[0].lo;
          craft.alt = parsed[0].al; craft.heading = parsed[0].h;
          craft.speed = parsed[0].s || 55;
          $("replay").hidden = false;
          $("replayLabel").textContent =
            `Replay · ${parsed.length} pts · ${Math.round((parsed[parsed.length-1].t - parsed[0].t)/1000)}s`;
          toast("Replaying shared trip", "click × to exit");
        }
      } catch (e) { console.warn("bad trip param", e); }
    }

    // -- Touch controls (phones/tablets) -----------------------
    if (window.matchMedia && window.matchMedia("(hover: none) and (pointer: coarse)").matches) {
      const touchEl = $("touch");
      touchEl.hidden = false;
      touchEl.querySelectorAll(".tp").forEach((btn) => {
        const k = btn.dataset.k;
        const press = (e) => { e.preventDefault(); keys[k] = true;  lastInputAt = performance.now(); };
        const release = (e) => { e.preventDefault(); keys[k] = false; };
        btn.addEventListener("pointerdown", press);
        btn.addEventListener("pointerup",   release);
        btn.addEventListener("pointercancel", release);
        btn.addEventListener("pointerleave",  release);
      });
    }

    // -- Click-to-drop waypoint --------------------------------
    let arming = false;
    const addBtn = $("addWp");
    addBtn.addEventListener("click", () => {
      arming = !arming;
      addBtn.classList.toggle("arming", arming);
      addBtn.textContent = arming ? "Click the map…" : "+ Drop a waypoint";
    });
    const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction((click) => {
      if (!arming) return;
      const ray = viewer.camera.getPickRay(click.position);
      const pos = viewer.scene.globe.pick(ray, viewer.scene);
      if (!pos) return;
      const carto = Cesium.Cartographic.fromCartesian(pos);
      // Insert new waypoint BEFORE home so the route is: current targets → home
      waypoints.splice(waypoints.length - 1, 0, {
        lat: toDeg(carto.latitude),
        lon: toDeg(carto.longitude),
        name: `Point ${wpEntities.length + 1}`,
      });
      arming = false;
      addBtn.classList.remove("arming");
      addBtn.textContent = "+ Drop a waypoint";
      rebuildRoute();
      refreshHud();
      toast("Waypoint dropped.", "the plane picks up the course");
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

    // -- Keyboard inputs ---------------------------------------
    const keys = {};
    let lastInputAt = performance.now();
    const INPUT_KEYS = new Set([
      "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", " ",
      "q", "Q", "a", "A",
    ]);
    window.addEventListener("keydown", (e) => {
      if (!setup.classList.contains("hidden")) return;
      // Don't hijack arrow / space when the user is typing in a field
      const tag = (e.target && e.target.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      // Track Shift state as a modifier so holding it can boost
      // climb / descent in drone mode.
      if (e.key === "Shift") { keys.Shift = true; return; }
      // D toggles drone mode (single-press, not held)
      if (!e.repeat && (e.key === "d" || e.key === "D")) {
        toggleDroneMode();
        e.preventDefault();
        return;
      }
      // W / S cycle the drone warp multiplier (drone mode only)
      if (!e.repeat && craft.droneMode &&
          (e.key === "w" || e.key === "W" || e.key === "s" || e.key === "S")) {
        cycleDroneWarp((e.key === "w" || e.key === "W") ? +1 : -1);
        lastInputAt = performance.now();
        e.preventDefault();
        return;
      }
      if (!INPUT_KEYS.has(e.key)) return;
      // Lowercase Q/A for consistent read in the main loop
      const k = (e.key === "Q" || e.key === "A") ? e.key.toLowerCase() : e.key;
      keys[k] = true;
      lastInputAt = performance.now();
      e.preventDefault();
    });
    window.addEventListener("keyup", (e) => {
      if (e.key === "Shift") { keys.Shift = false; return; }
      const k = (e.key === "Q" || e.key === "A") ? e.key.toLowerCase() : e.key;
      if (INPUT_KEYS.has(e.key) || INPUT_KEYS.has(k)) keys[k] = false;
    });

    // -- Drone mode: toggle + thrust lever ---------------------
    const droneToggleEl = $("droneToggle");
    const droneLeverEl  = $("droneLever");
    const droneTrackEl  = $("droneTrack");
    const droneFillEl   = $("droneFill");
    const droneHandleEl = $("droneHandle");
    const droneValEl    = $("droneVal");

    function updateDroneLeverUI() {
      const t = craft.droneThrust;        // -1..+1
      const pct = Math.round(t * 100);
      const handleTopPct = 50 - t * 50;   // +1 → 0% (top), 0 → 50%, -1 → 100%
      droneHandleEl.style.top = handleTopPct + "%";
      if (t >= 0) {
        droneFillEl.style.top = handleTopPct + "%";
        droneFillEl.style.height = (50 - handleTopPct) + "%";
      } else {
        droneFillEl.style.top = "50%";
        droneFillEl.style.height = (handleTopPct - 50) + "%";
      }
      droneFillEl.classList.toggle("reverse", t < 0);
      droneValEl.textContent =
        pct > 0 ? "+" + pct + "%" :
        pct < 0 ? pct + "%"       :
        "HOVER";
    }
    function setDroneThrust(v) {
      craft.droneThrust = clamp(v, -1, 1);
      updateDroneLeverUI();
    }
    function toggleDroneMode(force) {
      const next = (typeof force === "boolean") ? force : !craft.droneMode;
      if (next === craft.droneMode) return;
      craft.droneMode = next;
      droneToggleEl.classList.toggle("on", next);
      droneLeverEl.hidden = !next;
      if (next) {
        craft.mode = "drone";
        craft.flightForm = null;
        craft.pitch = 0;
        craft.roll = 0;
        craftEntity.billboard.image = SPRITES.drone;
        craftEntity.billboard.scale = 0.42;
        setDroneThrust(0);
        craft.droneWarp = 1;
        updateDroneWarpUI();
        // Nudge timestamp so the autopilot bail-out doesn't kick in
        // the instant you flip into drone mode.
        lastInputAt = performance.now();
        toast("Drone mode.", "arrows · Q/A for thrust · D to exit");
      } else {
        // Hand control back to plane flight — let detectMode re-evaluate
        // on the next loop tick.
        craft.mode = "plane";
        craft.flightForm = "prop";
        craftEntity.billboard.image = SPRITES.plane;
        craftEntity.billboard.scale = 0.42;
        toast("Plane mode.", "back to normal flight");
      }
    }
    droneToggleEl.addEventListener("click", () => toggleDroneMode());

    // -- Waypoints panel: show / hide (persisted) --------------
    const WP_VIS_KEY = "flyover.waypoints.visible.v1";
    const wpToggleEl = $("wpToggle");
    const wpPanelEl  = $("waypoints");
    const wpSrLabel  = wpToggleEl.querySelector(".sr-only");
    function applyWpVisible(open) {
      wpPanelEl.hidden = !open;
      wpToggleEl.classList.toggle("pressed", open);
      wpToggleEl.setAttribute("aria-expanded", open ? "true" : "false");
      const label = open ? "Hide waypoints" : "Show waypoints";
      wpToggleEl.title = label;
      if (wpSrLabel) wpSrLabel.textContent = label;
    }
    function loadWpVisible() {
      try {
        const raw = localStorage.getItem(WP_VIS_KEY);
        if (raw == null) return true;
        return JSON.parse(raw) !== false;
      } catch { return true; }
    }
    wpToggleEl.addEventListener("click", () => {
      const next = wpPanelEl.hidden; // currently hidden → open it
      try { localStorage.setItem(WP_VIS_KEY, JSON.stringify(next)); } catch {}
      applyWpVisible(next);
    });
    applyWpVisible(loadWpVisible());

    // Lever drag (pointer-based so it works on mouse + touch)
    let leverDragging = false;
    function pointToThrust(clientY) {
      const r = droneTrackEl.getBoundingClientRect();
      const frac = clamp((clientY - r.top) / r.height, 0, 1); // 0 top → 1 bottom
      // Top of track = +1 forward, middle = 0 hover, bottom = -1 reverse
      setDroneThrust(1 - frac * 2);
      lastInputAt = performance.now();
    }
    droneTrackEl.addEventListener("pointerdown", (e) => {
      leverDragging = true;
      droneTrackEl.setPointerCapture(e.pointerId);
      pointToThrust(e.clientY);
      e.preventDefault();
    });
    droneTrackEl.addEventListener("pointermove", (e) => {
      if (!leverDragging) return;
      pointToThrust(e.clientY);
    });
    const releaseLever = (e) => {
      if (!leverDragging) return;
      leverDragging = false;
      try { droneTrackEl.releasePointerCapture(e.pointerId); } catch {}
    };
    droneTrackEl.addEventListener("pointerup", releaseLever);
    droneTrackEl.addEventListener("pointercancel", releaseLever);
    updateDroneLeverUI();

    // -- Warp multiplier (radio group + W/S keys) --------------
    const droneWarpEl = $("droneWarp");
    const warpButtons = Array.from(droneWarpEl.querySelectorAll("button[data-w]"));
    function updateDroneWarpUI() {
      warpButtons.forEach((b) => {
        const on = Number(b.dataset.w) === craft.droneWarp;
        b.setAttribute("aria-checked", on ? "true" : "false");
      });
    }
    function setDroneWarp(mult) {
      if (!DRONE_WARP_LEVELS.includes(mult)) return;
      craft.droneWarp = mult;
      updateDroneWarpUI();
      toast("Warp " + mult + "×",
            Math.round(DRONE_TOP_SPEED * mult * 3.6) + " km/h top");
    }
    function cycleDroneWarp(dir) {
      const i = DRONE_WARP_LEVELS.indexOf(craft.droneWarp);
      const next = clamp(i + dir, 0, DRONE_WARP_LEVELS.length - 1);
      if (DRONE_WARP_LEVELS[next] === craft.droneWarp) return;
      setDroneWarp(DRONE_WARP_LEVELS[next]);
    }
    droneWarpEl.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-w]");
      if (!b) return;
      setDroneWarp(Number(b.dataset.w));
      lastInputAt = performance.now();
    });
    updateDroneWarpUI();

    // -- Real estate overlay (boligsiden via sync-server proxy) ---
    // Three modes map to three pieces of the same case record:
    //   forsale → casePrice (listed price)
    //   sold    → most recent registrations[].amount (+ year)
    //   valued  → latestValuation (public valuation)
    // Tags are Cesium labels clamped to ground, refreshed when the
    // craft moves past ~800 m or every 15 s, whichever comes first.
    const estateToggleEl = $("estateToggle");
    const estateMenuEl   = $("estateMenu");
    const estateStatusEl = $("estateStatus");
    const estateEntities = [];
    let estateMode = "off";
    let lastEstateFetchAt = 0;
    let lastEstateLat = null, lastEstateLon = null;
    let estateInFlight = false;

    function openEstateMenu(open) {
      if (open) {
        // Anchor the popover relative to the toggle button so it
        // always lands next to it — regardless of the stack layout
        // on desktop vs. the bottom-pinned float-tools on phone.
        const r = estateToggleEl.getBoundingClientRect();
        estateMenuEl.style.left = Math.min(window.innerWidth - 240, Math.max(8, r.left)) + "px";
        // If the button sits near the bottom of the screen (phone
        // layout), pop the menu upward; otherwise drop it down.
        if (r.top > window.innerHeight * 0.6) {
          estateMenuEl.style.top = "auto";
          estateMenuEl.style.bottom = (window.innerHeight - r.top + 8) + "px";
        } else {
          estateMenuEl.style.bottom = "auto";
          estateMenuEl.style.top = (r.bottom + 8) + "px";
        }
      }
      estateMenuEl.hidden = !open;
      estateToggleEl.setAttribute("aria-expanded", open ? "true" : "false");
      estateToggleEl.classList.toggle("pressed", open);
    }
    // Close on outside click or Escape — standard popover manners.
    document.addEventListener("click", (e) => {
      if (estateMenuEl.hidden) return;
      if (estateMenuEl.contains(e.target) || estateToggleEl.contains(e.target)) return;
      openEstateMenu(false);
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !estateMenuEl.hidden) openEstateMenu(false);
    });
    function clearEstateEntities() {
      for (const e of estateEntities) viewer.entities.remove(e);
      estateEntities.length = 0;
    }
    function formatKr(v) {
      if (!v || !Number.isFinite(v)) return "";
      if (v >= 1_000_000) {
        const m = v / 1_000_000;
        return (m >= 10 ? m.toFixed(0) : m.toFixed(1).replace(".0", "")) + " mio";
      }
      if (v >= 1000) return Math.round(v / 1000) + " k";
      return String(Math.round(v));
    }
    function pickPriceForMode(c, mode) {
      const a = c.address || {};
      if (mode === "forsale") {
        const p = a.casePrice;
        return p ? { amount: p, note: "til salg" } : null;
      }
      if (mode === "valued") {
        const p = a.latestValuation;
        return p ? { amount: p, note: "vurderet" } : null;
      }
      if (mode === "sold") {
        const regs = (a.registrations || []).filter((r) => r && r.amount);
        if (!regs.length) return null;
        // Most recent sale by date
        regs.sort((x, y) => (y.date || "").localeCompare(x.date || ""));
        const r = regs[0];
        const year = (r.date || "").slice(0, 4);
        return { amount: r.amount, note: year ? "solgt " + year : "solgt" };
      }
      return null;
    }
    function renderEstateTags(cases, mode) {
      clearEstateEntities();
      let drawn = 0;
      for (const c of cases) {
        const a = c.address || {};
        const co = a.coordinates || {};
        if (!Number.isFinite(co.lat) || !Number.isFinite(co.lon)) continue;
        const priced = pickPriceForMode(c, mode);
        if (!priced) continue;
        const text = formatKr(priced.amount) + "\n" + priced.note;
        const e = viewer.entities.add({
          position: Cesium.Cartesian3.fromDegrees(co.lon, co.lat, 0),
          label: {
            text,
            font: "500 11px 'DM Mono', monospace",
            fillColor: Cesium.Color.fromCssColorString("#0E3B43"),
            outlineColor: Cesium.Color.WHITE,
            outlineWidth: 2,
            style: Cesium.LabelStyle.FILL_AND_OUTLINE,
            showBackground: true,
            backgroundColor: Cesium.Color.fromCssColorString("#FBF5E8").withAlpha(0.92),
            backgroundPadding: new Cesium.Cartesian2(6, 4),
            heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
            verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
            pixelOffset: new Cesium.Cartesian2(0, -4),
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
            scaleByDistance: new Cesium.NearFarScalar(100, 1.0, 6000, 0.55),
            translucencyByDistance: new Cesium.NearFarScalar(4000, 1.0, 8000, 0.0),
          },
        });
        estateEntities.push(e);
        drawn++;
      }
      estateStatusEl.textContent = drawn
        ? drawn + " tag" + (drawn === 1 ? "" : "s") + " nearby"
        : "nothing within range";
    }
    // DAWA reverse geocoding gives the exact Danish postnr for a
    // point. Cache per rough (lat, lon) tile — one zip covers a large
    // area so no need to re-look up constantly.
    const zipCache = new Map(); // "lat,lon" rounded → zip
    function zipCacheKey(lat, lon) {
      return lat.toFixed(2) + "," + lon.toFixed(2);
    }
    async function lookupZip(lat, lon) {
      const key = zipCacheKey(lat, lon);
      if (zipCache.has(key)) return zipCache.get(key);
      try {
        const r = await fetch(SYNC_HTTP + "/dawa/reverse?lat=" + lat.toFixed(6) + "&lon=" + lon.toFixed(6));
        if (r.ok) {
          const d = await r.json();
          const zip = (d && (d.postnr || (d.postnummer && d.postnummer.nr) || "")).toString();
          if (/^\d{4}$/.test(zip)) {
            zipCache.set(key, zip);
            return zip;
          }
        }
      } catch { /* fall through to Nominatim */ }
      // Nominatim fallback — handy if the DAWA proxy is down or we
      // happen to be just outside Denmark.
      try {
        const r = await fetch("https://nominatim.openstreetmap.org/reverse?format=json&zoom=16&lat=" + lat + "&lon=" + lon, { headers: { "Accept-Language": "da,en" } });
        if (r.ok) {
          const data = await r.json();
          const zip = data && data.address && (data.address.postcode || "").replace(/\D/g, "");
          if (/^\d{4}$/.test(zip)) {
            zipCache.set(key, zip);
            return zip;
          }
        }
      } catch {}
      zipCache.set(key, null);
      return null;
    }
    async function fetchEstateNow() {
      if (estateMode === "off") return;
      if (estateInFlight) return;
      // At warp speeds there's no point — tags would fly by unreadable
      // and we'd hammer the proxy. Estate data is Denmark-only too, so
      // skip the lookup outside roughly Danish latitudes/longitudes.
      if (Math.abs(craft.speed) > 200) return;
      if (craft.lat < 54 || craft.lat > 58 || craft.lon < 7 || craft.lon > 16) {
        clearEstateEntities();
        estateStatusEl.textContent = "boligsiden is Denmark-only";
        lastEstateLat = craft.lat; lastEstateLon = craft.lon;
        lastEstateFetchAt = performance.now();
        return;
      }
      estateInFlight = true;
      estateStatusEl.textContent = "loading…";
      try {
        const zip = await lookupZip(craft.lat, craft.lon);
        if (!zip) {
          estateStatusEl.textContent = "no postal code here";
          clearEstateEntities();
          lastEstateLat = craft.lat; lastEstateLon = craft.lon;
          lastEstateFetchAt = performance.now();
          return;
        }
        const url = SYNC_HTTP + "/boligsiden/cases?zipCodes=" + zip + "&per_page=40";
        const r = await fetch(url);
        if (!r.ok) throw new Error("HTTP " + r.status);
        const data = await r.json();
        const cases = (data && data.cases) || [];
        renderEstateTags(cases, estateMode);
        lastEstateFetchAt = performance.now();
        lastEstateLat = craft.lat; lastEstateLon = craft.lon;
      } catch (e) {
        estateStatusEl.textContent = "offline — try again";
      } finally {
        estateInFlight = false;
      }
    }
    function setEstateMode(mode) {
      if (!["off", "forsale", "sold", "valued"].includes(mode)) return;
      estateMode = mode;
      estateMenuEl.querySelectorAll("button[data-m]").forEach((b) => {
        b.setAttribute("aria-checked", b.dataset.m === mode ? "true" : "false");
      });
      estateToggleEl.classList.toggle("on", mode !== "off");
      if (mode === "off") {
        clearEstateEntities();
        estateStatusEl.textContent = "";
        return;
      }
      lastEstateLat = lastEstateLon = null; // force refresh with new mode
      fetchEstateNow();
    }
    estateToggleEl.addEventListener("click", () => {
      openEstateMenu(estateMenuEl.hidden);
    });
    estateMenuEl.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-m]");
      if (!b) return;
      setEstateMode(b.dataset.m);
    });
    // Poll — refresh when we've moved enough OR the TTL expired.
    setInterval(() => {
      if (estateMode === "off") return;
      const now = performance.now();
      const movedEnough =
        lastEstateLat == null ||
        haversine(craft.lat, craft.lon, lastEstateLat, lastEstateLon) > 800;
      if (movedEnough || now - lastEstateFetchAt > 15_000) {
        fetchEstateNow();
      }
    }, 2500);

    // Also release input when tab blurs
    window.addEventListener("blur", () => Object.keys(keys).forEach((k) => (keys[k] = false)));

    // -- HUD elements ------------------------------------------
    const altEl = $("alt"), spdEl = $("spd"), hdgEl = $("hdg");
    let lastWpSig = "__init__";
    const altTargetEl = $("altTarget"), spdTargetEl = $("spdTarget");
    const nxtEl = $("nxt"), nxtDistEl = $("nxtDist");
    const thrEl = $("thr"), thrLabel = $("thrLabel");
    const modeEl = $("mode"), modeLabel = $("modeLabel");
    const compassInner = $("compassInner");
    const wpListEl = $("wpList"), wpCountEl = $("wpCount");
    const parentsEl = $("parents");
    const parentsSpeech = $("parentsSpeech");
    const toastEl = $("toast");

    let toastTimer = 0;
    function toast(main, sub) {
      toastEl.innerHTML = `${main}${sub ? `<small>${sub}</small>` : ""}`;
      toastEl.classList.add("show");
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2200);
    }
    toast("Clear skies.", "arrows to steer · let go for autopilot");

    function refreshHud() {
      altEl.textContent = Math.max(0, Math.round(craft.alt));
      spdEl.textContent = Math.round(craft.speed * 3.6);
      hdgEl.textContent = Math.round(craft.heading) + "°";
      if (altTargetEl && !altTargetEl.classList.contains("editing")) {
        altTargetEl.textContent = "↑ " + Math.round(craft.targetAlt);
      }
      if (spdTargetEl && !spdTargetEl.classList.contains("editing")) {
        spdTargetEl.textContent = "↑ " + Math.round(craft.targetSpeed * 3.6);
      }
      compassInner.style.transform = `rotate(${craft.heading}deg)`;

      const target = waypoints[0];
      if (target) {
        nxtEl.textContent = target.name.split(" ")[0];
        const d = haversine(craft.lat, craft.lon, target.lat, target.lon);
        nxtDistEl.textContent = d > 1000
          ? (d / 1000).toFixed(1) + " KM"
          : Math.round(d) + " M";
      } else {
        nxtEl.textContent = "—";
        nxtDistEl.textContent = "FREE FLIGHT";
      }

      const throttlePct = clamp((craft.speed - 20) / 70, 0, 1);
      thrEl.style.width = (throttlePct * 100) + "%";
      thrLabel.textContent = craft.speed > 78 ? "BOOST" : craft.speed < 30 ? "IDLE" : "CRUISE";

      wpCountEl.textContent = waypoints.length + (waypoints.length === 1 ? " pt" : " pts");
      // Rebuild the <li> DOM only when the waypoint list identity
      // changes — otherwise a click on a × is destroyed by the next
      // frame's innerHTML wipe. Distances tick in place.
      const sig = waypoints.map((w) => w.name + "@" + w.lat + "," + w.lon).join("|");
      if (sig !== lastWpSig) {
        lastWpSig = sig;
        wpListEl.innerHTML = waypoints
          .map((w, i) => {
            const name = (w.name || "").replace(/</g, "&lt;");
            return `<li class="${w.isHome ? "home" : ""} ${i === 0 ? "active" : ""}" data-i="${i}">
              <span class="pin"></span>
              <span class="name">${name}</span>
              <span class="dist"></span>
              <button class="del" data-i="${i}" title="Remove waypoint">×</button>
            </li>`;
          })
          .join("");
      } else {
        // Keep the "active" marker on the current target in sync even
        // after shift() without a full rebuild.
        Array.from(wpListEl.children).forEach((li, i) => {
          li.classList.toggle("active", i === 0);
        });
      }
      // Update just the distance text in each existing row.
      Array.from(wpListEl.children).forEach((li, i) => {
        const w = waypoints[i]; if (!w) return;
        const d = haversine(craft.lat, craft.lon, w.lat, w.lon);
        const distTxt = d > 1000
          ? (d / 1000).toFixed(1) + " km"
          : Math.round(d) + " m";
        const distEl = li.querySelector(".dist");
        if (distEl && distEl.textContent !== distTxt) distEl.textContent = distTxt;
      });
    }

    // -- Mode detection ----------------------------------------
    //    plane → car/ship transition is hysteresis-based so it
    //    doesn't flicker along the boundary. When real terrain
    //    isn't available (ellipsoid provider), we can't reliably
    //    tell water from land, so we default low-alt to CAR and
    //    only morph to SHIP when the user drags a waypoint onto
    //    marked water (future work) or the terrain provides a
    //    sub-zero elevation (true ocean floor).
    const hasRealTerrain =
      !(viewer.terrainProvider instanceof Cesium.EllipsoidTerrainProvider);

    function detectMode() {
      const carto = Cesium.Cartographic.fromDegrees(craft.lon, craft.lat);
      const groundH = viewer.scene.globe.getHeight(carto) ?? 0;
      const aboveGround = craft.alt - groundH;
      // With real terrain: groundH near sea level means water.
      // Without terrain: groundH is 0 everywhere, so we treat
      // everything as land (car).
      const nearWater = hasRealTerrain && Math.abs(groundH) < 1.2;

      const was = craft.mode;
      let next = was;
      if (was === "plane") {
        if (aboveGround < 4) next = nearWater ? "ship" : "car";
      } else {
        if (aboveGround > 14) next = "plane";
        else if (hasRealTerrain && was === "car" && nearWater) next = "ship";
        else if (hasRealTerrain && was === "ship" && !nearWater) next = "car";
      }
      return { mode: next, groundH, aboveGround };
    }

    function announceMode(from, to) {
      if (from === to) return;
      if (to === "car")   toast("You're a car now.", "mind the lanes");
      else if (to === "ship") toast("Set sail.", "the sea is politely flat");
      else if (to === "plane") toast("Back in the sky.", "wave to anyone you pass");
    }

    // -- Parents waving overlay --------------------------------
    //    They pop up on screen at home's projected location when
    //    the craft is within ~380m and below ~800m up.
    const GREET_DIST_M = 500;
    const GREET_ALT_M = 1200;
    let lastGreetAt = 0;
    const GREETINGS = [
      "Hej skat! Vi vinker!",
      "Der er du jo!",
      "Lille flyver!",
      "Kom ned til kaffe!",
      "Så dig komme!",
    ];

    function updateParentsOverlay() {
      if (!parentsEnabled) {
        parentsEl.classList.remove("show");
        return;
      }
      const d = haversine(craft.lat, craft.lon, home.lat, home.lon);
      const show = d < GREET_DIST_M && craft.alt < GREET_ALT_M;
      if (!show) {
        parentsEl.classList.remove("show");
        return;
      }

      // Project home position to screen
      const groundH = viewer.scene.globe.getHeight(
        Cesium.Cartographic.fromDegrees(home.lon, home.lat)
      ) ?? 0;
      const world = Cesium.Cartesian3.fromDegrees(home.lon, home.lat, groundH + 2);
      const screen = Cesium.SceneTransforms.worldToWindowCoordinates(viewer.scene, world);
      if (!screen) { parentsEl.classList.remove("show"); return; }

      // Hide if behind camera
      const camToPos = Cesium.Cartesian3.subtract(world, viewer.camera.position, new Cesium.Cartesian3());
      const forward = viewer.camera.directionWC;
      const dot = Cesium.Cartesian3.dot(Cesium.Cartesian3.normalize(camToPos, new Cesium.Cartesian3()), forward);
      if (dot < 0) { parentsEl.classList.remove("show"); return; }

      // Clamp to screen so parents stay visible even when projected
      // offscreen (e.g. plane directly above the house with a shallow cam).
      // Also stay above the gauge panel so they never overlap HUD.
      const w = viewer.scene.canvas.clientWidth;
      const h = viewer.scene.canvas.clientHeight;
      const margin = 80;
      // Figure out where the plane is on screen so parents avoid it
      const planeWorld = Cesium.Cartesian3.fromDegrees(craft.lon, craft.lat, craft.alt);
      const planeS = Cesium.SceneTransforms.worldToWindowCoordinates(viewer.scene, planeWorld);
      const yMax = h - 170; // sit above the gauge panel
      const yMin = 120;
      let x = clamp(screen.x, margin, w - margin);
      let y = clamp(screen.y, yMin, yMax);
      // Keep parents clear of the plane sprite, always below it
      if (planeS) {
        const spriteBottom = planeS.y + 120; // half the 1.1×200 sprite height
        if (y < spriteBottom + 10 && Math.abs(x - planeS.x) < 150) {
          y = Math.min(yMax, spriteBottom + 10);
          // If it would go off-bottom, slide parents sideways instead
          if (y >= yMax) {
            y = clamp(planeS.y - 10, yMin, yMax);
            x = planeS.x > w / 2 ? planeS.x - 170 : planeS.x + 170;
          }
        }
      }
      parentsEl.style.left = x + "px";
      parentsEl.style.top = y + "px";
      const scale = clamp(1.25 - d / 700, 0.55, 1.05);
      parentsEl.style.setProperty("--scale", scale);
      parentsEl.style.transform = `translate(-50%, -100%) scale(${scale})`;
      if (!parentsEl.classList.contains("show")) {
        parentsEl.classList.add("show");
        const now = performance.now();
        if (now - lastGreetAt > 5000) {
          parentsSpeech.textContent = GREETINGS[Math.floor(Math.random() * GREETINGS.length)];
          lastGreetAt = now;
        }
      }
    }

    // -- Main loop ---------------------------------------------
    let lastT = performance.now();
    viewer.scene.preRender.addEventListener(() => {
      const now = performance.now();
      const dt = clamp((now - lastT) / 1000, 0, 0.1);
      lastT = now;

      // --- Replay mode: puppeteer the craft from the recording ---
      if (replayActive && replayData) {
        const elapsed = performance.now() - replayStartReal;
        const target = replayStartTrip + elapsed;
        let i = 0;
        while (i < replayData.length - 1 && replayData[i + 1].t <= target) i++;
        const a = replayData[i], b = replayData[i + 1];
        if (!b) { stopReplay(); } else {
          const f = clamp((target - a.t) / Math.max(1, b.t - a.t), 0, 1);
          craft.lat = lerp(a.la, b.la, f);
          craft.lon = lerp(a.lo, b.lo, f);
          craft.alt = lerp(a.al, b.al, f);
          // Shortest-angle heading interpolation
          const dh = shortestAngle(b.h, a.h);
          craft.heading = (a.h + dh * f + 360) % 360;
          craft.speed = lerp(a.s || 55, b.s || 55, f);
          craft.pitch = 0;
          craft.roll = clamp(dh, -25, 25);
        }
        // Still update camera + HUD below, but skip autopilot/pilot
      }

      const hasInput =
        keys["ArrowLeft"] || keys["ArrowRight"] ||
        keys["ArrowUp"]   || keys["ArrowDown"]  ||
        keys[" "] || keys["q"] || keys["a"];
      // Drone mode is manual-only — no autopilot wander.
      const autopilot = !craft.droneMode && !hasInput && (now - lastInputAt) > 2200;

      modeEl.classList.toggle("auto", autopilot);
      modeLabel.textContent = craft.droneMode ? "Drone" : (autopilot ? "Autopilot" : "Pilot");
      document.body.classList.toggle("autopilot", autopilot);

      // --- Controls or autopilot ------------------------------
      if (replayActive || syncRole === "viewer") {
        // Replay or remote-sync is driving the craft.
        if (syncRole === "viewer" && syncBuf.length) {
          const renderAt = performance.now() - SYNC_DELAY_MS;
          // Find the bracketing pair of snapshots (a.at ≤ renderAt < b.at)
          let a = null, b = null;
          for (let i = 0; i < syncBuf.length - 1; i++) {
            if (syncBuf[i].at <= renderAt && syncBuf[i + 1].at > renderAt) {
              a = syncBuf[i]; b = syncBuf[i + 1]; break;
            }
          }
          // Not enough buffered yet, or stream paused — hold on the
          // nearest sample.
          if (!a && !b) { a = b = syncBuf[0]; }
          else if (!a)  { a = syncBuf[0]; b = syncBuf[0]; }
          else if (!b)  { b = syncBuf[syncBuf.length - 1]; a = b; }
          const dur = Math.max(1, b.at - a.at);
          const f = clamp((renderAt - a.at) / dur, 0, 1);
          const sa = a.s, sb = b.s;
          craft.lat = lerp(sa.la, sb.la, f);
          craft.lon = lerp(sa.lo, sb.lo, f);
          craft.alt = lerp(sa.al, sb.al, f);
          const dh = shortestAngle(sb.h, sa.h);
          craft.heading = (sa.h + dh * f + 360) % 360;
          craft.speed = lerp(sa.s, sb.s, f);
          craft.pitch = lerp(sa.p, sb.p, f);
          craft.roll  = lerp(sa.r, sb.r, f);
        }
      } else if (craft.droneMode) {
        // --- Drone controls --------------------------------------
        // Q raises thrust, A lowers; the lever drives forward (positive)
        // or reverse (negative) motion. Range is -1..+1.
        if (keys["q"]) setDroneThrust(craft.droneThrust + DRONE_LEVER_RATE * dt);
        if (keys["a"]) setDroneThrust(craft.droneThrust - DRONE_LEVER_RATE * dt);
        // Space = full forward override while held (doesn't move the lever)
        const thrust = keys[" "] ? 1 : craft.droneThrust;
        // Top speed scales with the warp multiplier (W/S or radio buttons).
        // Shift turbocharges climb/descent only.
        const topSpd = DRONE_TOP_SPEED * craft.droneWarp;
        const climbRate = DRONE_CLIMB_MS * (keys.Shift ? DRONE_SHIFT_CLIMB_MULT : 1);
        // Turn + bank like the plane does — same yaw rate, same roll
        // angles, same lerp speed. Feels like a curve instead of a
        // spin-in-place when the lever is engaged.
        if (keys["ArrowLeft"]) {
          craft.heading = (craft.heading - DRONE_YAW_DEG_S * dt + 360) % 360;
          craft.roll = lerp(craft.roll, -32, 4 * dt);
        } else if (keys["ArrowRight"]) {
          craft.heading = (craft.heading + DRONE_YAW_DEG_S * dt + 360) % 360;
          craft.roll = lerp(craft.roll, 32, 4 * dt);
        } else {
          craft.roll = lerp(craft.roll, 0, 2.6 * dt);
        }
        if (keys["ArrowUp"])   craft.alt += climbRate * dt;
        if (keys["ArrowDown"]) craft.alt -= climbRate * dt;
        craft.speed = thrust * topSpd;
        // A drone holds altitude on its own — stay flat so the pitch
        // term in the altitude integrator doesn't make us drift.
        craft.pitch = 0;
      } else if (autopilot) {
        const target = waypoints[0];
        // --- Transit / approach / orbit profile ----------------
        // Far  (> 5 km) : push up to ≥ 1800 m and ≥ 300 km/h (jumbo morph)
        // Near (0.9 – 5 km): descend smoothly to ~100 m above terrain,
        //                    slow to ~28 m/s (~100 km/h) for sightseeing
        // Over (< 0.9 km): hold a 300 m-radius circle at 100 m AGL
        //                  until a full 360° lap is complete, then pop
        const TRANSIT_START = 18000; // begin descending ~18 km out so we
                                     // actually reach 100 m AGL before orbit
        const ORBIT_ENTER   = 900;   // start the circular approach within 900 m
        const ORBIT_RADIUS  = 300;   // metres from the POI
        const ORBIT_AGL     = 60;    // metres above ground around the POI
        const ORBIT_TIMEOUT = 80_000; // hard cap in ms (safety net)
        // Transit profile scales with how far the target is — a 50 km hop
        // doesn't need 12 km of altitude, but a 500 km leg should feel
        // like a proper jet cruise.
        const dToT_tmp = target ? haversine(craft.lat, craft.lon, target.lat, target.lon) : 0;
        const longStintT = clamp((dToT_tmp - 20_000) / 180_000, 0, 1); // 0 at 20 km, 1 at 200 km
        const TRANSIT_ALT_MIN   = lerp(2500, 11_000, longStintT);
        const TRANSIT_SPEED_MIN = lerp(200,   310,   longStintT);

        let profileAlt = Math.max(craft.targetAlt, TRANSIT_ALT_MIN);
        let profileSpeed = Math.max(craft.targetSpeed, TRANSIT_SPEED_MIN);
        let orbiting = false;

        if (target) {
          const dToT = haversine(craft.lat, craft.lon, target.lat, target.lon);
          const targetGround = viewer.scene.globe.getHeight(
            Cesium.Cartographic.fromDegrees(target.lon, target.lat)
          ) ?? 0;
          const approachAlt = targetGround + ORBIT_AGL;
          const transitAlt = Math.max(craft.targetAlt, TRANSIT_ALT_MIN);
          const transitSpeed = Math.max(craft.targetSpeed, TRANSIT_SPEED_MIN);
          const t = clamp(1 - (dToT - ORBIT_ENTER) / (TRANSIT_START - ORBIT_ENTER), 0, 1);
          profileAlt = lerp(transitAlt, approachAlt, t);
          profileSpeed = lerp(transitSpeed, 28, t);

          // Only commit to the circle once we're both close AND low —
          // otherwise we'd sweep 360° at 3000 m. If we're still high,
          // keep straight approaching while descending.
          const altErr = Math.abs(craft.alt - approachAlt);
          if (dToT < ORBIT_ENTER && altErr < 300) {
            orbiting = true;
            // Steer toward a point 300 m from the POI, a few degrees
            // clockwise of the current bearing from the POI.
            const bearingPoiToCraft = bearingDeg(target.lat, target.lon, craft.lat, craft.lon);
            if (!craft.orbitTarget || craft.orbitTarget !== target) {
              craft.orbitTarget = target;
              craft.orbitStart = now;
              craft.orbitLastBearing = bearingPoiToCraft;
              craft.orbitAccum = 0; // degrees swept around the POI (clockwise)
            }
            // Accumulate clockwise angular progress around the POI
            let deltaDeg = bearingPoiToCraft - craft.orbitLastBearing;
            while (deltaDeg >  180) deltaDeg -= 360;
            while (deltaDeg < -180) deltaDeg += 360;
            craft.orbitAccum += deltaDeg; // positive = clockwise
            craft.orbitLastBearing = bearingPoiToCraft;

            // Pick a point a little further around the circle
            const leadDeg = 25; // how far ahead on the circle to steer
            const nextAngle = (bearingPoiToCraft + leadDeg + 360) % 360;
            const leadPt = moveByBearing(target.lat, target.lon, nextAngle, ORBIT_RADIUS);
            const desiredHeading = bearingDeg(craft.lat, craft.lon, leadPt.lat, leadPt.lon);
            const turn = clamp(shortestAngle(desiredHeading, craft.heading), -60, 60);
            craft.heading = (craft.heading + turn * dt + 360) % 360;
            craft.roll = lerp(craft.roll, clamp(turn * 0.8, -32, 32), 2.8 * dt);

            // Nail the orbit altitude: ground + 100 m
            profileAlt = approachAlt;
            profileSpeed = 24; // ~86 km/h — enough for a tight circle

            // Done after a full 360° (either direction) or a timeout
            const done =
              craft.orbitAccum >=  340 ||
              craft.orbitAccum <= -340 ||
              now - craft.orbitStart > ORBIT_TIMEOUT;
            if (done) {
              if (target.isMe) {
                // Keep orbiting the moving "me" waypoint forever —
                // just reset the lap counter so it starts a new 360.
                craft.orbitStart = now;
                craft.orbitAccum = 0;
                craft.orbitLastBearing = bearingDeg(target.lat, target.lon, craft.lat, craft.lon);
              } else {
                poofAt(target.lon, target.lat);
                if (target.isHome) {
                  waypoints.shift();
                  if (homeEntity) { viewer.entities.remove(homeEntity); homeEntity = null; }
                  toast("Hug delivered.", "free flight");
                } else {
                  waypoints.shift();
                  toast("Waypoint reached.", "on to the next");
                }
                craft.orbitStart = null;
                craft.orbitTarget = null;
                craft.orbitAccum = 0;
                rebuildRoute();
              }
            }
          } else {
            craft.orbitStart = null;
            craft.orbitTarget = null;
            craft.orbitAccum = 0;
            const desired = bearingDeg(craft.lat, craft.lon, target.lat, target.lon);
            const turn = clamp(shortestAngle(desired, craft.heading), -32, 32);
            craft.heading = (craft.heading + turn * dt + 360) % 360;
            craft.roll = lerp(craft.roll, clamp(turn, -22, 22), 2.6 * dt);
          }
        } else {
          // Free flight — wander. Altitude is kept relative to the
          // ground (AGL) and we look ahead for climbing terrain so
          // the plane doesn't fly into a mountain.
          if (!craft.freeNext || now > craft.freeNext) {
            craft.freeNext = now + (20_000 + Math.random() * 20_000);
            craft.freeSpeed = (50 + Math.random() * 350) / 3.6; // 50-400 km/h
            craft.freeAGL = 150 + Math.random() * 850;            // 150-1000 m AGL
            craft.freeTurn = (Math.random() - 0.5) * 18;          // ±9 °/sec
            toast("Free flight.", `${Math.round(craft.freeSpeed * 3.6)} km/h · ${Math.round(craft.freeAGL)} m AGL`);
          }
          // Sample ground height at craft AND a point ~20 s ahead;
          // use the max so we start climbing before hitting ridges.
          const groundHere = viewer.scene.globe.getHeight(
            Cesium.Cartographic.fromDegrees(craft.lon, craft.lat)
          ) ?? 0;
          const lookAheadM = Math.max(1200, craft.speed * 20);
          const aheadPt = moveByBearing(craft.lat, craft.lon, craft.heading, lookAheadM);
          const groundAhead = viewer.scene.globe.getHeight(
            Cesium.Cartographic.fromDegrees(aheadPt.lon, aheadPt.lat)
          ) ?? 0;
          const terrainMax = Math.max(groundHere, groundAhead);
          profileAlt = terrainMax + craft.freeAGL;
          profileSpeed = craft.freeSpeed;
          craft.heading = (craft.heading + craft.freeTurn * dt + 360) % 360;
          craft.roll = lerp(craft.roll, clamp(craft.freeTurn * 1.4, -22, 22), 2 * dt);
        }

        if (craft.mode === "plane") {
          const altErr = profileAlt - craft.alt;
          // Allow steeper descent (up to -25°) so a 4 km drop over ~15 km
          // is physically achievable; climb capped more gently.
          craft.pitch = lerp(craft.pitch, clamp(altErr * 0.02, -25, 12), 1.6 * dt);
        } else {
          craft.pitch = lerp(craft.pitch, 0, 2 * dt);
        }
        craft.speed = lerp(
          craft.speed,
          craft.mode === "plane" ? profileSpeed : cruiseFor(craft.mode),
          0.7 * dt
        );
      } else {
        let turnRate = 0, pitchRate = 0;
        const sharpness = craft.mode === "car" ? 1.5 : craft.mode === "ship" ? 0.7 : 1.0;
        if (keys["ArrowLeft"])  { turnRate = -55 * sharpness; craft.roll = lerp(craft.roll, -32, 4 * dt); }
        else if (keys["ArrowRight"]) { turnRate = 55 * sharpness; craft.roll = lerp(craft.roll,  32, 4 * dt); }
        else { craft.roll = lerp(craft.roll, 0, 2.6 * dt); }

        if (craft.mode === "plane") {
          if (keys["ArrowUp"])   pitchRate =  14;
          if (keys["ArrowDown"]) pitchRate = -14;
        } else {
          // Pulling up kicks us airborne; pushing down = brake
          if (keys["ArrowUp"])   pitchRate =  22;
          if (keys["ArrowDown"]) pitchRate = -2;
        }
        craft.pitch   = lerp(craft.pitch, pitchRate, 2.4 * dt);
        craft.heading = (craft.heading + turnRate * dt + 360) % 360;

        // Q accelerates, A decelerates (like a throttle lever).
        // Shift triples the rate for a steeper push.
        const accelRate = 40 * (keys.Shift ? 3 : 1);
        if      (keys["q"]) craft.speed = Math.min(topSpeedFor(craft.mode), craft.speed + accelRate * dt);
        else if (keys["a"]) craft.speed = Math.max(0, craft.speed - accelRate * dt);
        else if (keys[" "]) craft.speed = Math.min(topSpeedFor(craft.mode), craft.speed + 35 * dt);
        else                craft.speed = lerp(craft.speed, cruiseFor(craft.mode), 0.6 * dt);
      }

      // --- Integrate ------------------------------------------
      // Replay or sync-viewer: position is being puppet-controlled,
      // so don't let the physics integrator fight the stream.
      if (!replayActive && syncRole !== "viewer") {
        const distM = craft.speed * dt;
        const moved = moveByBearing(craft.lat, craft.lon, craft.heading, distM);
        craft.lat = moved.lat; craft.lon = moved.lon;
        craft.alt += Math.sin(Cesium.Math.toRadians(craft.pitch)) * distM;
      }

      // --- Terrain-aware clamp (no crashing) ------------------
      const { mode: newMode, groundH, aboveGround } = detectMode();

      // Keep plane strictly above the ground at all modes
      let minAlt;
      if (craft.droneMode)        minAlt = groundH + 0.8;
      else if (newMode === "car") minAlt = groundH + 1.6;
      else if (newMode === "ship") minAlt = groundH + 0.6;
      else minAlt = groundH + 2.0;
      if (craft.alt < minAlt) {
        craft.alt = lerp(craft.alt, minAlt, clamp(6 * dt, 0, 1));
        // Clip any further diving
        if (craft.pitch < 0) craft.pitch = lerp(craft.pitch, 0, 6 * dt);
      }

      // Mode transition (plane ↔ car ↔ ship) — skipped while the
      // pilot is driving the drone; the drone stays a drone.
      if (!craft.droneMode && newMode !== craft.mode) {
        announceMode(craft.mode, newMode);
        craft.mode = newMode;
        craft.flightForm = null; // force re-apply below
        if (newMode === "car") {
          craftEntity.billboard.image = SPRITES.car;
          craftEntity.billboard.scale = 1.0;
        } else if (newMode === "ship") {
          craftEntity.billboard.image = SPRITES.ship;
          craftEntity.billboard.scale = 1.1;
        }
      }

      // Airborne: swap sprite by speed (prop / jumbo / jet)
      if (!craft.droneMode && craft.mode === "plane") {
        const nextForm = flightFormFor(craft.speed);
        if (nextForm !== craft.flightForm) {
          craft.flightForm = nextForm;
          if (nextForm === "jumbo") {
            craftEntity.billboard.image = SPRITES.jumbo;
            craftEntity.billboard.scale = 0.5;
            toast("Jumbo mode.", Math.round(craft.speed * 3.6) + " km/h");
          } else if (nextForm === "jet") {
            craftEntity.billboard.image = SPRITES.jet;
            craftEntity.billboard.scale = 0.55;
            toast("Jet mode.", Math.round(craft.speed * 3.6) + " km/h");
          } else {
            craftEntity.billboard.image = SPRITES.plane;
            craftEntity.billboard.scale = 0.42;
          }
        }
      }

      // Ship bob + car micro-bounce (just for feel)
      if (craft.mode === "ship") {
        craft.roll = Math.sin(now / 480) * 5;
        craft.alt += Math.sin(now / 900) * 0.08;
      } else if (craft.mode === "car") {
        craft.alt += Math.sin(now / 90) * 0.015;
      }

      // --- Reach waypoint (manual pilot path) -----------------
      // Autopilot handles waypoint completion via the orbit timer,
      // so skip this proximity trigger when the orbit is active.
      const target = waypoints[0];
      if (target && !craft.orbitTarget) {
        const d = haversine(craft.lat, craft.lon, target.lat, target.lon);
        if (d < 90) {
          poofAt(target.lon, target.lat);
          if (target.isHome) {
            waypoints.shift();
            if (homeEntity) {
              viewer.entities.remove(homeEntity);
              homeEntity = null;
            }
            rebuildRoute();
            toast("Hug delivered.", "free flight");
          } else {
            waypoints.shift();
            rebuildRoute();
            toast("Waypoint reached.", "on to the next");
          }
        }
      }

      // --- Camera chase: three blended regimes ---------------
      //   • normal: just behind the tail, slight down-pitch
      //   • cinematic (near home or target): pulled up + a bit back
      //   • long-haul (> 50 km target OR > 5 km altitude): pull way
      //     back, nearly flat pitch, horizon + target in front
      const distToHome = haversine(craft.lat, craft.lon, home.lat, home.lon);
      const cineT = clamp((700 - distToHome) / 500, 0, 1);
      const target2 = waypoints[0];
      const dToT2 = target2 ? haversine(craft.lat, craft.lon, target2.lat, target2.lon) : 0;
      const longHaulT = clamp(
        Math.max((dToT2 - 30_000) / 170_000, (craft.alt - 3_000) / 7_000),
        0, 1
      );
      const backDist =
        longHaulT > 0
          ? lerp(lerp(80, 150, cineT), 900, longHaulT)
          : lerp(80, 150, cineT);
      const camLift  =
        longHaulT > 0
          ? lerp(lerp(26, 65, cineT), 220, longHaulT)
          : lerp(26, 65, cineT);
      const pitchDeg =
        longHaulT > 0
          ? lerp(lerp(-13, -22, cineT), -4, longHaulT)
          : lerp(-13, -22, cineT);
      const back = moveByBearing(craft.lat, craft.lon, (craft.heading + 180) % 360, backDist);
      const camHeight = Math.max(30, craft.alt + camLift);
      viewer.camera.setView({
        destination: Cesium.Cartesian3.fromDegrees(back.lon, back.lat, camHeight),
        orientation: {
          heading: Cesium.Math.toRadians(craft.heading),
          pitch:   Cesium.Math.toRadians(pitchDeg),
          roll:    0,
        },
      });

      // --- HUD + overlays -------------------------------------
      updateParentsOverlay();
      updateMinimap(now);
      maybeReverseGeocode();
      updateTripProgress();
      refreshHud();
    });

    // Expose for debugging
    window.flyover = { viewer, craft, waypoints, rebuildRoute };
  }

  function installBaseImagery(viewer) {
    viewer.imageryLayers.removeAll();
    // OpenStreetMap: no API key required, globally available
    viewer.imageryLayers.addImageryProvider(
      new Cesium.OpenStreetMapImageryProvider({
        url: "https://tile.openstreetmap.org/",
      })
    );
  }

  function cruiseFor(mode) {
    // Plane cruise is user-settable via the craft state; cars and
    // boats use fixed sensible defaults.
    if (mode === "car") return 18;   // ~65 km/h
    if (mode === "ship") return 7;   // ~25 km/h
    const w = window.flyover;
    return (w && w.craft && w.craft.targetSpeed) || 55;
  }
  function topSpeedFor(mode) {
    if (mode === "car") return 32;
    if (mode === "ship") return 13;
    const w = window.flyover;
    const t = (w && w.craft && w.craft.targetSpeed) || 55;
    // Boost = ~30 % above cruise, hard cap at Mach 2 (~2448 km/h)
    return Math.min(680, Math.max(70, t * 1.3));
  }
})();
