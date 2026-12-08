// The real map: OpenStreetMap data drawn by MapLibre, tilted in 3D with real buildings raised. It is light
// in the daytime and dark at night (worked out from the sun where you are; the ☀️/🌙 button overrides it). Shows where you are, the places Lala finds, and real directions he proposes
// (Let's go / Cancel / Open in Google Maps). real3d.js adds blocky people, cars and a 3D Lala on top.
(() => {
  const $ = (id) => document.getElementById(id);
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const LALA_COLOR = "#ffb020";

  let world = store.get("lala_world") || "real";
  let map = null, ready = false, queue = [], placeMarkers = [], destMarker = null, youMarker = null, lalaMarker = null, bubble = null;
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
    if (w === "real") { initMap(); setTimeout(() => map?.resize(), 50); showWhere(); }
    else { window.dispatchEvent(new Event("resize")); $("city-where").textContent = "📍 Lala is in Lalaville"; }
  }
  document.querySelectorAll(".world-switch button").forEach((b) => (b.onclick = () => setWorld(b.dataset.world)));

  // ------------------------------------------------------------ map
  const STYLES = { day: "https://tiles.openfreemap.org/styles/liberty", night: "https://tiles.openfreemap.org/styles/dark" };
  const whenReady = (fn) => (ready ? fn() : queue.push(fn));
  let themeMode = store.get("lala_map_theme") || "auto";   // auto | day | night
  let theme = null;                                         // what the map shows now: day | night
  let routeData = null, routePending = true;                // kept so a style switch can redraw the route

  // is the sun up where you are? (good to a few minutes, plenty for picking map colours)
  function sunIsUp(lat, lon, d = new Date()) {
    const rad = Math.PI / 180;
    const day = (d - Date.UTC(d.getUTCFullYear(), 0, 0)) / 864e5;
    const decl = -23.44 * Math.cos((2 * Math.PI / 365) * (day + 10)) * rad;
    const hourAngle = ((d.getUTCHours() + d.getUTCMinutes() / 60 + lon / 15) - 12) * 15 * rad;
    const alt = Math.asin(Math.sin(lat * rad) * Math.sin(decl) + Math.cos(lat * rad) * Math.cos(decl) * Math.cos(hourAngle));
    return alt > -3 * rad;   // still light during the first part of dusk
  }
  function wantedTheme() {
    if (themeMode !== "auto") return themeMode;
    if (loc) return sunIsUp(loc.lat, loc.lon) ? "day" : "night";
    const h = new Date().getHours();
    return h >= 7 && h < 19 ? "day" : "night";
  }
  const THEME_LABEL = { auto: "🌓 Auto", day: "☀️ Day", night: "🌙 Night" };
  function showThemeButton() {
    const b = $("map-theme");
    if (!b) return;
    b.textContent = themeMode === "auto" ? (theme === "night" ? "🌙 Auto" : "☀️ Auto") : THEME_LABEL[themeMode];
    b.title = `Map colours: ${themeMode === "auto" ? "automatic (light by day, dark at night)" : themeMode + " only"}. Click to change.`;
  }
  function applyTheme() {
    const want = wantedTheme();
    showThemeButton();
    if (!map || want === theme) return;
    theme = want;
    document.body.dataset.maptheme = theme;
    ready = false;
    map.setStyle(STYLES[theme], { diff: false });   // "style.load" re-adds our buildings, route and 3D layer
    showThemeButton();
  }
  if ($("map-theme")) $("map-theme").onclick = () => {
    themeMode = { auto: "day", day: "night", night: "auto" }[themeMode];
    store.set("lala_map_theme", themeMode);
    applyTheme();
    showThemeButton();
  };
  setInterval(applyTheme, 5 * 60 * 1000);   // sunrise / sunset while the page is open

  function initMap() {
    if (map || typeof maplibregl === "undefined") return;
    theme = wantedTheme();
    document.body.dataset.maptheme = theme;
    map = new maplibregl.Map({
      container: "real-map", style: STYLES[theme], center: [-98.35, 39.5], zoom: 3.4, maxPitch: 70,
      attributionControl: { compact: true },
    });
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-left");
    window.realMapApi = { map, maplibregl, lalaLngLat: () => lalaAt, theme: () => theme };
    map.on("style.load", () => {
      decorate();
      ready = true;
      queue.splice(0).forEach((fn) => fn());
      window.dispatchEvent(new Event("realmap-style"));
    });
    map.on("load", () => window.dispatchEvent(new Event("realmap-ready")));
    showThemeButton();
  }

  // Real buildings raised in 3D with windows, and a glowing route line. Night: dark streets, warm brick and
  // lit windows. Day: the light map, pale stone buildings with sky-blue glass.
  const LOOK = {
    night: { wall: "#5a3329", windows: ["#ffcf73", "#1d2230"], lit: 0.6,
      heights: ["#3d2824", "#4c302a", "#5c3a31", "#6e4a3c"],
      light: { color: "#ffd9a8", intensity: 0.38 }, glow: ["#ffb020", 0.55], core: "#ffd27a" },
    day: { wall: "#e9e2d6", windows: ["#c4dcee", "#a9c6dd"], lit: 0.5,
      heights: ["#d9d2c5", "#e2dccf", "#eae5da", "#f3efe7"],
      light: { color: "#ffffff", intensity: 0.45 }, glow: ["#ff9a1f", 0.35], core: "#e8650a" },
  };
  function windowPattern(look) {
    const c = document.createElement("canvas"); c.width = c.height = 32;
    const g = c.getContext("2d");
    g.fillStyle = look.wall; g.fillRect(0, 0, 32, 32);
    let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let y = 3; y < 32; y += 10) for (let x = 3; x < 32; x += 10) {
      g.fillStyle = rnd() < look.lit ? look.windows[0] : look.windows[1];
      g.fillRect(x, y, 5, 6);
    }
    return g.getImageData(0, 0, 32, 32);
  }

  function decorate() {
    const look = LOOK[theme];
    const firstSymbol = map.getStyle().layers.find((l) => l.type === "symbol")?.id;
    if (map.hasImage("lala-windows")) map.removeImage("lala-windows");
    map.addImage("lala-windows", windowPattern(look), { pixelRatio: 2 });  // finer windows
    for (const id of ["building", "building-3d"]) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", "none");
    const [h0, h1, h2, h3] = look.heights;
    map.addLayer({
      id: "lala-buildings", type: "fill-extrusion", source: "openmaptiles", "source-layer": "building", minzoom: 13,
      filter: ["!=", ["get", "hide_3d"], true],
      paint: {
        "fill-extrusion-color": ["interpolate", ["linear"], ["coalesce", ["get", "render_height"], 8], 0, h0, 15, h1, 40, h2, 120, h3],
        "fill-extrusion-height": ["interpolate", ["linear"], ["zoom"], 13, 0, 14.5, ["coalesce", ["get", "render_height"], 8]],
        "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
        "fill-extrusion-opacity": 0.95, "fill-extrusion-vertical-gradient": true,
        "fill-extrusion-pattern": "lala-windows",
      },
    }, firstSymbol);
    map.setLight({ anchor: "viewport", ...look.light, position: [1.3, 200, 35] });
    map.addSource("lala-route", { type: "geojson", data: routeFeatures() });
    map.addLayer({ id: "lala-route-glow", type: "line", source: "lala-route", layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": look.glow[0], "line-width": 16, "line-blur": 10, "line-opacity": look.glow[1] } });
    map.addLayer({ id: "lala-route-core", type: "line", source: "lala-route", layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": look.core, "line-width": 4, "line-dasharray": routePending ? [2, 1.5] : [1, 0] } });
  }
  const routeFeatures = () => ({ type: "FeatureCollection",
    features: routeData ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: routeData } }] : [] });

  const el = (cls, html) => { const d = document.createElement("div"); d.className = cls; d.innerHTML = html; return d; };
  const PIN = (kind = "") => {
    const k = kind.toLowerCase();
    return k.includes("supermarket") || k.includes("grocery") ? "🛒" : k.includes("pharmacy") || k.includes("chemist") ? "💊"
      : k.includes("fuel") || k.includes("gas") ? "⛽" : k.includes("cafe") || k.includes("coffee") ? "☕"
      : k.includes("restaurant") || k.includes("fast food") ? "🍽️" : k.includes("bank") || k.includes("atm") ? "🏦"
      : k.includes("hardware") || k.includes("doityourself") ? "🔨" : k.includes("convenience") ? "🏪" : "📍";
  };
  let lalaAt = null;  // where Lala stands on the real map [lon, lat]; real3d.js draws him there
  function placeLala(lngLat, mode = "walk", heading = 0) {
    lalaAt = { lngLat, mode, heading };
    lalaMarker?.setLngLat(lngLat);
    bubble?.setLngLat(lngLat);
  }

  function setLoc(g, fly = true) {
    loc = g;
    initMap();
    if (!map) return;
    const ll = [g.lon, g.lat];
    if (!youMarker) {
      youMarker = new maplibregl.Marker({ element: el("you-dot", ""), anchor: "center" }).setLngLat(ll).addTo(map);
      lalaMarker = new maplibregl.Marker({ element: el("lala3d-tag real", "<b>LALA</b>"), anchor: "bottom", offset: [0, -34] })
        .setLngLat(ll).addTo(map);
    }
    youMarker.setLngLat(ll);
    placeLala([g.lon + 0.00012, g.lat + 0.00008]);  // Lala stands right next to you
    if (fly) map.flyTo({ center: ll, zoom: 16.6, pitch: 58, bearing: -24, speed: 1.6 });
    applyTheme();   // the sun is up or down where you actually are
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
  if (window.getPlayerId?.()) setTimeout(load, 0);  // in case the page was quicker than this script

  // ------------------------------------------------------------ places & routes from Lala
  function bounds(points) {
    const b = new maplibregl.LngLatBounds();
    points.forEach((p) => b.extend(p));
    return b;
  }

  function showPlaces(ev) {
    initMap();
    if (!map) return;
    placeMarkers.forEach((m) => m.remove());
    placeMarkers = [];
    const pts = loc ? [[loc.lon, loc.lat]] : [];
    ev.places.forEach((p, i) => {
      const price = p.price ? `<b class="pin-price">${esc(p.price)}</b>` : "";
      const pin = el("map-pin", `<span class="place-pin${i === 0 ? " best" : ""}">${PIN(p.kind)}</span>${price}`);
      pin.title = p.name;
      const popup = new maplibregl.Popup({ offset: 18, closeButton: false }).setHTML(
        `<b>${esc(p.name)}</b><br>${esc(p.address)}<br>${p.hours ? "🕒 " + esc(p.hours) : "🕒 hours unknown"}`
        + (p.price ? `<br>💲 reported price: <b>${esc(p.price)}</b>` : "")
        + (p.website ? `<br><a href="${esc(p.website)}" target="_blank" rel="noopener">website</a>` : ""));
      placeMarkers.push(new maplibregl.Marker({ element: pin }).setLngLat([p.lon, p.lat]).setPopup(popup).addTo(map));
      pts.push([p.lon, p.lat]);
    });
    if (pts.length > 1) fit3d(pts, 16.8);
  }

  function setRoute(coords, pending) {
    routeData = coords; routePending = !!pending;
    whenReady(() => {
      map.getSource("lala-route").setData(routeFeatures());
      map.setPaintProperty("lala-route-core", "line-dasharray", routePending ? [2, 1.5] : [1, 0]);
    });
  }

  // Frame some points but stay in 3D: tilted, and turned to look along the trip (start at the bottom,
  // destination at the top), instead of a flat top-down view.
  const compass = (a, b) => (Math.atan2((b[0] - a[0]) * Math.cos(a[1] * Math.PI / 180), b[1] - a[1]) * 180) / Math.PI;
  function fit3d(points, maxZoom = 17, along = false) {
    const bearing = along && points.length > 1 ? compass(points[0], points[points.length - 1]) : map.getBearing();
    const pitch = 55;
    const cam = map.cameraForBounds(bounds(points), { padding: { top: 90, bottom: 60, left: 70, right: 70 }, bearing, maxZoom });
    if (!cam) return;
    // a tilted camera sees further than a flat one, so ease off the zoom a little to keep it all in view
    map.easeTo({ center: cam.center, zoom: Math.min(maxZoom, cam.zoom - 0.35), bearing, pitch, duration: 1400 });
  }

  function drawRoute(prop, fit = true) {
    initMap();
    if (!map) return;
    const coords = prop.path.map(([lat, lon]) => [lon, lat]);
    setRoute(coords, true);
    destMarker?.remove();
    const flag = el("map-pin", `<span class="place-pin best">🏁</span><b class="pin-price">${esc(prop.dest_name)}</b>`);
    destMarker = new maplibregl.Marker({ element: flag }).setLngLat([prop.lon, prop.lat]).addTo(map);
    if (fit) whenReady(() => fit3d(coords, 17, true));
  }

  function clearRoute() { setRoute(null); destMarker?.remove(); destMarker = null; }

  function animate(prop) {
    // Lala drives (or walks) the route on the map: about 8-14 seconds, whatever the distance. The camera rides
    // along behind him in 3D (tilted, turning with the road) until you grab the map yourself.
    return new Promise((resolve) => {
      const path = prop.path.map(([lat, lon]) => [lon, lat]);
      const total = Math.min(14000, 6000 + path.length * 25);
      const t0 = performance.now();
      let follow = true, camBearing = map.getBearing();
      const letGo = (e) => { if (e.originalEvent) follow = false; };
      map.on("dragstart", letGo); map.on("rotatestart", letGo); map.on("pitchstart", letGo); map.on("wheel", letGo);
      const zoom = prop.mode === "drive" ? 16.9 : 17.6;
      map.easeTo({ center: path[0], zoom, pitch: 62, bearing: compass(path[0], path[Math.min(path.length - 1, 3)]), duration: 900 });
      const step = (now) => {
        const k = Math.min(1, (now - t0) / total);
        const f = k * (path.length - 1), i = Math.min(path.length - 2, Math.floor(f)), t = f - i;
        const a = path[i], b = path[i + 1] || a;
        const here = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        placeLala(here, prop.mode, Math.atan2(-(b[1] - a[1]), (b[0] - a[0]) * Math.cos(a[1] * Math.PI / 180)));
        if (follow && now - t0 > 900) {
          // look a little way ahead so the camera turns smoothly instead of snapping at every corner
          const ahead = path[Math.min(path.length - 1, i + 4)];
          if (ahead[0] !== here[0] || ahead[1] !== here[1]) {
            let d = compass(here, ahead) - camBearing;
            d = ((d + 540) % 360) - 180;
            camBearing += d * 0.04;
          }
          map.jumpTo({ center: here, bearing: camBearing, pitch: 62, zoom });
        }
        if (k < 1) requestAnimationFrame(step);
        else {
          placeLala(here, "walk", 0);
          map.off("dragstart", letGo); map.off("rotatestart", letGo); map.off("pitchstart", letGo); map.off("wheel", letGo);
          if (follow) map.easeTo({ center: here, zoom: 17.2, pitch: 58, bearing: camBearing - 30, duration: 1600 });  // swing round at the door
          resolve();
        }
      };
      requestAnimationFrame(step);
    });
  }

  function say(text) {
    if (!map || !lalaAt || world !== "real") return;
    const clean = String(text).replace(/[*_`#>]/g, "").split(/(?<=[.!?])\s/)[0].slice(0, 110);
    bubble?.remove();
    const node = el("lala3d-bubble real", `<small>${lalaAt.mode === "drive" ? "DRIVING" : "HERE"}</small>${esc(clean)}`);
    bubble = new maplibregl.Marker({ element: node, anchor: "bottom-left", offset: [18, -60] }).setLngLat(lalaAt.lngLat).addTo(map);
    clearTimeout(say.t);
    say.t = setTimeout(() => { bubble?.remove(); bubble = null; }, 6000);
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
          card.classList.add("cancelled"); clearRoute();
          return;
        }
        card.classList.add("accepted");
        window.showMap?.();   // watch the trip on the map
        status.textContent = `${icon2} On the way to ${prop.dest_name}…`;
        setRoute(prop.path.map(([lat, lon]) => [lon, lat]), false);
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
    say,
  };
})();
