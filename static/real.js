// The real map: OpenStreetMap via Leaflet. Shows where you are, the places Lala finds,
// and real directions he proposes (Let's go / Cancel / Open in Google Maps).
(() => {
  const $ = (id) => document.getElementById(id);
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const LALA_COLOR = "#ffb020";

  let world = store.get("lala_world") || "real";
  let map = null, places = null, routeLine = null, destMarker = null, youMarker = null, lalaMarker = null;
  let loc = null;
  let asked = false;

  // ------------------------------------------------------------ world switch
  window.getWorld = () => world;
  function setWorld(w) {
    world = w;
    document.body.dataset.world = w;
    store.set("lala_world", w);
    document.querySelectorAll(".world-switch button").forEach((b) => b.classList.toggle("active", b.dataset.world === w));
    $("real-map").classList.toggle("hidden", w !== "real");
    document.querySelector(".city-canvas").classList.toggle("hidden", w === "real");
    $("loc-tools").classList.toggle("hidden", w !== "real");
    if (w === "real") { initMap(); setTimeout(() => map.invalidateSize(), 50); showWhere(); }
    else { window.dispatchEvent(new Event("resize")); $("city-where").textContent = "📍 Lala is in Lalaville"; }
  }
  document.querySelectorAll(".world-switch button").forEach((b) => (b.onclick = () => setWorld(b.dataset.world)));

  // ------------------------------------------------------------ map
  function initMap() {
    if (map || typeof L === "undefined") return;
    map = L.map("real-map", { zoomControl: true, attributionControl: true }).setView([39.5, -98.35], 4);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);
    places = L.layerGroup().addTo(map);
  }

  const icon = (html, cls = "") => L.divIcon({ html, className: `map-pin ${cls}`, iconSize: null });
  const PIN = (kind = "") => {
    const k = kind.toLowerCase();
    return k.includes("supermarket") || k.includes("grocery") ? "🛒" : k.includes("pharmacy") || k.includes("chemist") ? "💊"
      : k.includes("fuel") || k.includes("gas") ? "⛽" : k.includes("cafe") || k.includes("coffee") ? "☕"
      : k.includes("restaurant") || k.includes("fast food") ? "🍽️" : k.includes("bank") || k.includes("atm") ? "🏦"
      : k.includes("hardware") || k.includes("doityourself") ? "🔨" : k.includes("convenience") ? "🏪" : "📍";
  };

  function setLoc(g, fly = true) {
    loc = g;
    initMap();
    if (!map) return;
    const ll = [g.lat, g.lon];
    if (!youMarker) {
      youMarker = L.circleMarker(ll, { radius: 8, color: "#fff", weight: 3, fillColor: "#2f9bff", fillOpacity: 1 }).addTo(map).bindTooltip("You");
      lalaMarker = L.marker(ll, { icon: icon('<span class="lala-pin">🧢<b>Lala</b></span>', "lala"), zIndexOffset: 1000 }).addTo(map);
    }
    youMarker.setLatLng(ll);
    lalaMarker.setLatLng([g.lat + 0.0004, g.lon + 0.0004]);
    if (fly) map.setView(ll, 15);
    showWhere();
  }
  function showWhere() {
    if (world !== "real") return;
    $("city-where").textContent = loc ? `📍 You're at ${loc.label}` : "📍 Where are you? Tap 📍 or type an address";
  }

  async function sendLocation(body) {
    const res = await fetch("/api/real/location", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ player_id: window.getPlayerId(), ...body }) });
    const g = await res.json();
    if (!res.ok) throw new Error(g.detail);
    setLoc(g);
    return g;
  }

  function locate(quiet = false) {
    return new Promise((resolve) => {
      if (!navigator.geolocation) { blockedHelp("This browser can't share your location."); resolve(null); return; }
      if (!quiet) $("city-where").textContent = "📍 Finding you…";
      navigator.geolocation.getCurrentPosition(
        (p) => sendLocation({ lat: p.coords.latitude, lon: p.coords.longitude })
          .then((g) => { locationOn(g); resolve(g); })
          .catch((e) => { toast("⚠️ " + e.message); resolve(null); }),
        (err) => { showWhere(); if (!quiet) blockedHelp(err.code === 1 ? null : "I couldn't get a GPS fix."); resolve(null); },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 120000 });
    });
  }

  // ------------------------------------------------------------ "please turn on your location"
  let locCard = null;
  function requireLocation() {
    if (loc || world !== "real") return;
    if (locCard?.isConnected && !locCard.classList.contains("done")) { locCard.scrollIntoView({ behavior: "smooth", block: "nearest" }); return; }
    locCard = document.createElement("div");
    locCard.className = "loc-card";
    locCard.innerHTML = `<div class="loc-title">📍 Turn on your location</div>
      <p>So I can find stores, prices and deals <b>near you</b> and give you real directions.</p>
      <div class="loc-actions"><button class="loc-on" type="button">📍 Turn on location</button></div>
      <form class="loc-type"><input placeholder="…or type your address or city" autocomplete="off"><button>Set</button></form>
      <div class="loc-help hidden"></div>`;
    locCard.querySelector(".loc-on").onclick = () => locate();
    locCard.querySelector(".loc-type").onsubmit = async (e) => {
      e.preventDefault();
      const q = e.target.querySelector("input").value.trim();
      if (!q) return;
      try { const g = await sendLocation({ query: q }); locationOn(g); } catch (err) { toast("⚠️ " + err.message); }
    };
    $("feed").querySelector(".welcome")?.remove();
    $("feed").append(locCard);
    locCard.scrollIntoView({ behavior: "smooth", block: "nearest" });
    window.voice?.speak("To find stores and deals near you, please turn on your location.");
  }
  function blockedHelp(msg) {
    requireLocation();
    if (!locCard) return;
    const help = locCard.querySelector(".loc-help");
    help.classList.remove("hidden");
    help.innerHTML = msg ? esc(msg) + " You can type your address instead." :
      `Your browser blocked location for this page. To allow it: click the <b>🔒 / ⓘ icon</b> at the left of the
       address bar → <b>Site settings</b> (or <b>Permissions</b>) → <b>Location: Allow</b>, then reload the page.
       On Windows, also check <b>Settings → Privacy &amp; security → Location</b> is on. Or just type your address above.`;
  }
  function locationOn(g) {
    if (locCard && !locCard.classList.contains("done")) {
      locCard.classList.add("done");
      locCard.innerHTML = `<div class="loc-title">✅ Location on</div><p>You're at <b>${esc(g.label)}</b>. Ask me what's near you!</p>`;
      window.voice?.speak(`Thanks! I can see you're near ${g.label}.`);
    }
  }
  $("locate").onclick = () => locate();
  $("loc-form").onsubmit = async (e) => {
    e.preventDefault();
    const q = $("loc-input").value.trim();
    if (!q) return;
    try { await sendLocation({ query: q }); $("loc-input").value = ""; $("loc-input").blur(); }
    catch (err) { toast("⚠️ " + err.message); }
  };
  const toast = (t) => window.toastFromCity ? window.toastFromCity(t) : alert(t);

  async function load() {
    initMap();
    try {
      const r = await (await fetch(`/api/real?player_id=${window.getPlayerId()}`)).json();
      if (r.location) setLoc(r.location, true);
      else if (loc) sendLocation({ lat: loc.lat, lon: loc.lon }).catch(() => {});  // new person, same place: tell Lala
      asked = false;  // check the browser location again for this person
      // already allowed in this browser? refresh silently so "near me" means where you are today
      const perm = await navigator.permissions?.query({ name: "geolocation" }).catch(() => null);
      if (perm?.state === "granted" && !asked) { asked = true; locate(true); }
      if (r.pending) drawRoute(r.pending, false);
    } catch {}
    setWorld(world);
  }
  window.addEventListener("player-ready", load);

  // ------------------------------------------------------------ places & routes from Lala
  function showPlaces(ev) {
    initMap();
    if (!map) return;
    places.clearLayers();
    const pts = loc ? [[loc.lat, loc.lon]] : [];
    ev.places.forEach((p, i) => {
      const price = p.price ? `<b class="pin-price">${esc(p.price)}</b>` : "";
      const m = L.marker([p.lat, p.lon], { icon: icon(`<span class="place-pin${i === 0 ? " best" : ""}">${PIN(p.kind)}</span>${price}`) })
        .bindPopup(`<b>${esc(p.name)}</b><br>${esc(p.address)}<br>${p.hours ? "🕒 " + esc(p.hours) : "🕒 hours unknown"}`
          + (p.price ? `<br>💲 reported price: <b>${esc(p.price)}</b>` : "")
          + (p.website ? `<br><a href="${esc(p.website)}" target="_blank" rel="noopener">website</a>` : ""));
      m.bindTooltip(esc(p.name), { direction: "top", offset: [0, -14] });
      places.addLayer(m);
      pts.push([p.lat, p.lon]);
    });
    if (pts.length > 1) map.fitBounds(pts, { padding: [30, 30], maxZoom: 16 });
  }

  function drawRoute(prop, fit = true) {
    initMap();
    if (!map) return;
    routeLine?.remove(); destMarker?.remove();
    routeLine = L.polyline(prop.path, { color: LALA_COLOR, weight: 6, opacity: 0.9, dashArray: "10 10" }).addTo(map);
    destMarker = L.marker([prop.lat, prop.lon], { icon: icon('<span class="place-pin best">🏁</span>') })
      .bindTooltip(esc(prop.dest_name), { permanent: true, direction: "top", offset: [0, -14] }).addTo(map);
    if (fit) map.fitBounds(routeLine.getBounds(), { padding: [30, 30] });
  }

  function animate(prop) {
    // Lala drives (or walks) the route on the map: about 8-14 seconds, whatever the distance
    return new Promise((resolve) => {
      const path = prop.path;
      lalaMarker?.setIcon(icon(`<span class="lala-pin">${prop.mode === "drive" ? "🚙" : "🚶‍♂️"}<b>Lala</b></span>`, "lala"));
      const total = Math.min(14000, 6000 + path.length * 25);
      const t0 = performance.now();
      const step = (now) => {
        const k = Math.min(1, (now - t0) / total);
        const i = Math.min(path.length - 1, Math.floor(k * (path.length - 1)));
        lalaMarker?.setLatLng(path[i]);
        if (k < 1) requestAnimationFrame(step);
        else { lalaMarker?.setIcon(icon('<span class="lala-pin">🧢<b>Lala</b></span>', "lala")); resolve(); }
      };
      requestAnimationFrame(step);
    });
  }

  function routeCard(prop) {
    drawRoute(prop);
    const card = document.createElement("div");
    card.className = "trip-card";
    const icon2 = prop.mode === "drive" ? "🚗" : "🚶‍♂️";
    card.innerHTML = `
      <div class="trip-head"><span class="big">${icon2}</span><div><b></b>
        <span class="muted"></span></div></div>
      <ol>${prop.steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
      <div class="trip-actions"><button class="go">✅ Let's go!</button><button class="cancel ghost">✖ Cancel</button>
        <a class="gmaps" target="_blank" rel="noopener">🗺️ Open in Google Maps</a></div>
      <div class="trip-status hidden"></div>`;
    card.querySelector("b").textContent = `Directions to ${prop.dest_name}`;
    card.querySelector(".muted").textContent = `${prop.distance} · about ${prop.duration} ${prop.mode === "drive" ? "by car" : "on foot"} · ${prop.address}`;
    card.querySelector(".gmaps").href = prop.maps_url;
    const status = card.querySelector(".trip-status");
    const decide = async (accept) => {
      card.querySelectorAll("button").forEach((b) => (b.disabled = true));
      try {
        const res = await fetch("/api/real/decision", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ player_id: window.getPlayerId(), proposal_id: prop.id, accept }) });
        const body = await res.json();
        if (!res.ok) throw new Error(body.detail);
        card.querySelectorAll("button").forEach((b) => b.remove());
        status.classList.remove("hidden");
        if (!accept) {
          status.textContent = "✖ Trip cancelled.";
          card.classList.add("cancelled"); routeLine?.remove(); destMarker?.remove();
          return;
        }
        card.classList.add("accepted");
        status.textContent = `${icon2} On the way to ${prop.dest_name}…`;
        routeLine?.setStyle({ dashArray: null });
        window.setMoodFromCity?.("excited", "Let's go! 🚗");
        await animate(prop);
        status.innerHTML = `🎉 Arrived at ${esc(prop.dest_name)}! For real turn-by-turn navigation, use <b>Open in Google Maps</b>.`;
        window.toastFromCity?.(`📍 Lala made it to ${prop.dest_name}!`);
      } catch (err) {
        status.classList.remove("hidden");
        status.textContent = "⚠️ " + err.message;
      }
    };
    card.querySelector(".go").onclick = () => decide(true);
    card.querySelector(".cancel").onclick = () => decide(false);
    return card;
  }

  window.realMap = {
    requireLocation,
    promptIfNeeded() { if (world === "real" && !loc) requireLocation(); },
    hasLocation: () => !!loc,
    location: () => (loc ? { lat: loc.lat, lon: loc.lon, label: loc.label } : null),
    places: showPlaces,
    route: routeCard,
    setLocation: (g) => setLoc(g),
  };
})();
