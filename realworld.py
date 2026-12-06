"""The real world for Lala: real places and real directions from OpenStreetMap, free and keyless.

* Places:     Nominatim (nominatim.openstreetmap.org): search near you, addresses, opening hours.
* Directions: OSRM (router.project-osrm.org for driving, routing.openstreetmap.de for walking).
* Map tiles:  drawn in the browser by Leaflet from tile.openstreetmap.org.

These are free community services: Lala keeps to their fair-use rules (at most one search a
second, an identifying User-Agent, results cached). Map data © OpenStreetMap contributors.

Maps know where stores are, not what things cost: there is no free source of live grocery
prices, so price questions use web search (Claude brain) or general knowledge, said honestly.
"""

from __future__ import annotations

import math
import os
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from typing import Any
from urllib.parse import quote

import httpx

import netguard
from anthropic import beta_tool
from anthropic.lib.tools import ToolError

USER_AGENT = "LalaAgent/1.0 (personal assistant; github.com/umershahid84/Lala-AI-Agent)"
NOMINATIM = os.environ.get("LALA_NOMINATIM_URL", "https://nominatim.openstreetmap.org").rstrip("/")
OSRM = {"drive": os.environ.get("LALA_OSRM_DRIVE", "https://router.project-osrm.org/route/v1/driving"),
        "walk": os.environ.get("LALA_OSRM_WALK", "https://routing.openstreetmap.de/routed-foot/route/v1/foot")}
METRIC = os.environ.get("LALA_UNITS", "mi").lower() == "km"
OPEN_PRICES = "https://prices.openfoodfacts.org/api/v1/prices"
# product categories on Open Food Facts / Open Prices for common shopping words
CATEGORY_TAGS = {
    "milk": ["en:milks"], "eggs": ["en:eggs"], "egg": ["en:eggs"], "bread": ["en:breads"], "butter": ["en:butters"],
    "cheese": ["en:cheeses"], "yogurt": ["en:yogurts"], "bananas": ["en:bananas"], "banana": ["en:bananas"],
    "apples": ["en:apples"], "coffee": ["en:coffees"], "rice": ["en:rices"], "pasta": ["en:pastas"],
    "cereal": ["en:breakfast-cereals"], "orange juice": ["en:orange-juices"], "juice": ["en:juices"],
    "water": ["en:waters"], "tomatoes": ["en:tomatoes"], "potatoes": ["en:potatoes"], "sugar": ["en:sugars"],
    "flour": ["en:flours"], "chicken": ["en:chickens", "en:chicken-breasts"], "olive oil": ["en:olive-oils"],
    "chocolate": ["en:chocolates"], "tea": ["en:teas"], "beer": ["en:beers"], "wine": ["en:wines"],
}

_nominatim_lock = threading.Lock()
_last_call = [0.0]
_cache: dict[tuple, Any] = {}


class GeoError(Exception):
    pass


def _get(url: str, params: dict | None = None, nominatim: bool = False) -> Any:
    if not netguard.allowed():
        raise GeoError(netguard.off_message("look up real places, routes or prices"))
    key = (url, tuple(sorted((params or {}).items())))
    if key in _cache:
        return _cache[key]
    for attempt in range(3):  # back off and retry when a free service says "slow down"
        try:
            if nominatim:  # fair use: at most one request per second
                with _nominatim_lock:
                    wait = 1.1 - (time.time() - _last_call[0])
                    if wait > 0:
                        time.sleep(wait)
                    _last_call[0] = time.time()
                    r = httpx.get(url, params=params, headers={"User-Agent": USER_AGENT}, timeout=20)
            else:
                r = httpx.get(url, params=params, headers={"User-Agent": USER_AGENT}, timeout=20)
        except httpx.HTTPError as err:
            if attempt == 2:
                raise GeoError(f"Couldn't reach the map service ({type(err).__name__}). "
                               "Check your internet connection.") from err
            time.sleep(1.5 * (attempt + 1))
            continue
        if r.status_code in (429, 629) or r.status_code >= 500:
            if attempt < 2:
                time.sleep(2.0 * (attempt + 1))
                continue
        break
    if r.status_code >= 400:
        raise GeoError(f"The map service answered {r.status_code}. Try again in a moment.")
    data = r.json()
    if len(_cache) > 500:
        _cache.clear()
    _cache[key] = data
    return data


# ---------------------------------------------------------------------------
# Distances & formatting
# ---------------------------------------------------------------------------
def km_between(a: tuple[float, float], b: tuple[float, float]) -> float:
    (lat1, lon1), (lat2, lon2) = a, b
    p = math.radians
    h = math.sin(p(lat2 - lat1) / 2) ** 2 + math.cos(p(lat1)) * math.cos(p(lat2)) * math.sin(p(lon2 - lon1) / 2) ** 2
    return 2 * 6371 * math.asin(math.sqrt(h))


def fmt_dist(km: float) -> str:
    if METRIC:
        return f"{km * 1000:.0f} m" if km < 1 else f"{km:.1f} km"
    mi = km * 0.621371
    return f"{mi * 5280:.0f} ft" if mi < 0.1 else f"{mi:.1f} mi"


def fmt_minutes(seconds: float) -> str:
    m = max(1, round(seconds / 60))
    return f"{m} min" if m < 60 else f"{m // 60} h {m % 60} min"


def _address(item: dict) -> str:
    a = item.get("address") or {}
    street = " ".join(x for x in (a.get("house_number"), a.get("road")) if x)
    town = a.get("city") or a.get("town") or a.get("village") or a.get("suburb") or ""
    return ", ".join(x for x in (street, town) if x) or item.get("display_name", "")[:80]


# ---------------------------------------------------------------------------
# Geocoding & places
# ---------------------------------------------------------------------------
def geocode(query: str, near: tuple[float, float] | None = None) -> dict:
    params: dict[str, Any] = {"q": query, "format": "jsonv2", "limit": 1, "addressdetails": 1}
    if near:
        d = 0.5
        params.update({"viewbox": f"{near[1] - d},{near[0] + d},{near[1] + d},{near[0] - d}"})
    found = _get(f"{NOMINATIM}/search", params, nominatim=True)
    if not found:
        raise GeoError(f"I couldn't find '{query}' on the map.")
    f = found[0]
    return {"lat": float(f["lat"]), "lon": float(f["lon"]), "label": _address(f) or f.get("display_name", query)}


def reverse(lat: float, lon: float) -> str:
    try:
        r = _get(f"{NOMINATIM}/reverse", {"lat": f"{lat:.5f}", "lon": f"{lon:.5f}", "format": "jsonv2",
                                          "addressdetails": 1, "zoom": 18}, nominatim=True)
        return _address(r) or r.get("display_name", "")
    except GeoError:
        return f"{lat:.4f}, {lon:.4f}"


def search_nearby(query: str, lat: float, lon: float, radius_km: float = 3.0, limit: int = 8) -> list[dict]:
    """Named places matching `query` (a kind like "supermarket" or a name like "Walmart") near a point."""
    results: list[dict] = []
    for radius in (radius_km, radius_km * 3):
        d_lat = radius / 111.0
        d_lon = radius / (111.0 * max(0.2, math.cos(math.radians(lat))))
        found = _get(f"{NOMINATIM}/search", {
            "q": query, "format": "jsonv2", "limit": 25, "addressdetails": 1, "extratags": 1, "bounded": 1,
            "viewbox": f"{lon - d_lon},{lat + d_lat},{lon + d_lon},{lat - d_lat}"}, nominatim=True)
        results = []
        for f in found:
            name = f.get("name") or (f.get("namedetails") or {}).get("name")
            if not name:
                continue
            plat, plon = float(f["lat"]), float(f["lon"])
            extra = f.get("extratags") or {}
            results.append({
                "id": f"{f.get('osm_type', 'x')[:1]}{f.get('osm_id')}", "name": name,
                "kind": (f.get("type") or f.get("category") or "").replace("_", " "),
                "lat": plat, "lon": plon, "address": _address(f),
                "hours": extra.get("opening_hours"), "phone": extra.get("phone") or extra.get("contact:phone"),
                "website": extra.get("website") or extra.get("contact:website"),
                "km": round(km_between((lat, lon), (plat, plon)), 3),
            })
        if len(results) >= 3:
            break
    results.sort(key=lambda p: p["km"])
    return results[:limit]


# ---------------------------------------------------------------------------
# Directions
# ---------------------------------------------------------------------------
def _compass(bearing: float) -> str:
    return ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"][round(bearing / 45) % 8]


def _step_text(step: dict) -> str | None:
    m = step.get("maneuver", {})
    kind, mod = m.get("type", ""), (m.get("modifier") or "").replace("sharp ", "sharp ").strip()
    road = step.get("name") or step.get("ref") or ""
    onto = f" onto {road}" if road else ""
    dist = fmt_dist(step.get("distance", 0) / 1000)
    if kind == "depart":
        return f"Head {_compass(m.get('bearing_after', 0))}{' on ' + road if road else ''} for {dist}"
    if kind == "arrive":
        side = f", on your {mod}" if mod in ("left", "right") else ""
        return f"Arrive at your destination{side}"
    if kind in ("roundabout", "rotary", "roundabout turn"):
        exit_no = m.get("exit")
        return f"At the roundabout, take the {_ordinal(exit_no)} exit{onto}" if exit_no else f"Go through the roundabout{onto}"
    if kind in ("new name", "continue") and mod in ("", "straight"):
        return f"Continue{onto} for {dist}" if road else None
    if kind == "merge":
        return f"Merge{onto}"
    if kind in ("on ramp", "off ramp"):
        return f"Take the ramp{(' ' + mod) if mod else ''}{onto}"
    if kind == "fork":
        return f"Keep {mod or 'straight'} at the fork{onto}"
    if kind == "end of road":
        return f"At the end of the road, turn {mod}{onto}"
    if mod == "uturn":
        return f"Make a U-turn{onto}"
    if mod:
        verb = "Keep" if "slight" in mod else "Turn"
        return f"{verb} {mod}{onto} and go {dist}"
    return f"Continue{onto} for {dist}"


def _ordinal(n: int) -> str:
    return f"{n}{'th' if 10 <= n % 100 <= 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


def route(start: tuple[float, float], end: tuple[float, float], mode: str = "drive") -> dict:
    url = f"{OSRM[mode]}/{start[1]:.6f},{start[0]:.6f};{end[1]:.6f},{end[0]:.6f}"
    data = _get(url, {"overview": "full", "geometries": "geojson", "steps": "true"})
    if data.get("code") != "Ok" or not data.get("routes"):
        raise GeoError("I couldn't find a route there.")
    r = data["routes"][0]
    steps = [t for s in r["legs"][0]["steps"] if (t := _step_text(s))]
    return {"path": [[lat, lon] for lon, lat in r["geometry"]["coordinates"]], "steps": steps,
            "km": r["distance"] / 1000, "seconds": r["duration"]}


def maps_link(lat: float, lon: float, mode: str, origin: tuple[float, float] | None = None) -> str:
    travel = "driving" if mode == "drive" else "walking"
    o = f"&origin={origin[0]:.6f},{origin[1]:.6f}" if origin else ""
    return f"https://www.google.com/maps/dir/?api=1{o}&destination={lat:.6f},{lon:.6f}&travelmode={travel}"


# ---------------------------------------------------------------------------
# Real shop prices (Open Prices by Open Food Facts: free, crowd-sourced, linked to OpenStreetMap shops)
# ---------------------------------------------------------------------------
def _category_tags(item: str) -> list[str]:
    key = " ".join(item.lower().split())
    if key in CATEGORY_TAGS:
        return CATEGORY_TAGS[key]
    for word, tags in CATEGORY_TAGS.items():
        if word in key:
            return tags
    slug = key.replace(" ", "-")
    return [f"en:{slug}s", f"en:{slug}"]


def _prices_at(store: dict, tags: list[str]) -> list[dict]:
    osm_type = {"n": "NODE", "w": "WAY", "r": "RELATION"}.get(store["id"][:1])
    if not osm_type:
        return []
    since = (date.today() - timedelta(days=400)).isoformat()
    out = []
    for tag in tags:
        for field in ("product__categories_tags__contains", "category_tag"):
            try:
                data = _get(OPEN_PRICES, {"location_osm_type": osm_type, "location_osm_id": store["id"][1:],
                                          field: tag, "size": 20, "order_by": "-date"})
            except GeoError:
                continue
            for p in data.get("items", []):
                if p.get("date") and p["date"] < since:
                    continue
                price = p.get("price_per") == "UNIT" and p.get("price") or p.get("price")
                if price is None:
                    continue
                prod = (p.get("product") or {}).get("product_name") or p.get("category_tag") or "item"
                out.append({"store_id": store["id"], "price": float(price), "currency": p.get("currency"),
                            "product": prod[:60], "date": p.get("date"),
                            "discounted": bool(p.get("price_is_discounted"))})
    return out


def reported_prices(item: str, stores: list[dict]) -> list[dict]:
    tags = _category_tags(item)
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = pool.map(lambda st: _prices_at(st, tags), stores)
    return [p for group in results for p in group]


# ---------------------------------------------------------------------------
# Lala's real-world tools
# ---------------------------------------------------------------------------
REAL_INSTRUCTIONS = """
## The real world
You can see a real map around the user (OpenStreetMap). Their location is given at the start of each
message. Use your tools for anything about places, distances or directions:
- find_nearby: real stores and places near the user (by kind like "supermarket", "pharmacy", "gas station",
  "cafe", or by name like "Walmart"). It returns distance and opening hours when known.
- propose_trip: shows real turn-by-turn directions with "Let's go" / "Cancel" buttons and an
  "Open in Google Maps" link. Only the user decides to go; never say you have arrived.
- check_prices: for "cheapest milk near me" / "best deal on eggs": it searches the grocery stores near
  the user and real shop prices people have reported (Open Prices). If it finds prices, recommend the
  cheapest (mention the date it was reported) and offer directions with propose_trip.
  If it finds none, say so honestly, then: use web search if you have it to check those stores' current
  prices or weekly ads; otherwise name which nearby stores are usually cheaper (e.g. discount chains like
  Aldi, Lidl, Walmart, Costco) and say clearly that this is general knowledge, not today's price.
- set_location: when the user tells you where they are ("I'm at 5th Ave and 42nd St").
If the user's location is unknown, ask them to turn on location (the 📍 button) or tell you an address.
Never invent a specific price. Opening hours come from OpenStreetMap and may be out of date.
""".strip()


def make_real_tools(state: Any, emit) -> list[Any]:
    real = state.real

    def here() -> tuple[float, float]:
        if not real.get("lat"):
            emit({"type": "need_location"})
            raise ToolError("I don't know where the user is yet. Ask them to share their location "
                            "(the 📍 button above the map) or tell you an address, then use set_location.")
        return real["lat"], real["lon"]

    @beta_tool
    def find_nearby(query: str, radius_miles: float = 2.0) -> str:
        """Find real places near the user: a kind ("supermarket", "pharmacy", "gas station", "cafe",
        "hardware store") or a name ("Walmart", "Starbucks"). Results include distance and opening hours.

        Args:
            query: What to look for.
            radius_miles: How far to look (default 2).
        """
        lat, lon = here()
        try:
            places = search_nearby(query, lat, lon, radius_km=max(0.3, min(radius_miles, 25)) * 1.609)
        except GeoError as err:
            raise ToolError(str(err)) from err
        if not places:
            return f"No '{query}' found near {real.get('label', 'the user')}. Try another word or a bigger radius."
        for p in places:
            real.setdefault("places", {})[p["id"]] = p
        emit({"type": "real_places", "query": query, "places": places})
        lines = [f"'{query}' near {real.get('label', 'the user')}, closest first:"]
        for p in places:
            hours = f", hours: {p['hours']}" if p["hours"] else ", hours unknown"
            lines.append(f"- {p['name']} [id={p['id']}] ({p['kind']}), {fmt_dist(p['km'])} away, {p['address']}{hours}")
        return "\n".join(lines)

    @beta_tool
    def propose_trip(place_id: str, mode: str = "drive") -> str:
        """Show the user real turn-by-turn directions to a place from find_nearby, with "Let's go" /
        "Cancel" buttons and an "Open in Google Maps" link. You only go if they accept.

        Args:
            place_id: The id from find_nearby, e.g. "n123456".
            mode: "drive" or "walk".
        """
        lat, lon = here()
        place = real.get("places", {}).get(place_id)
        if not place:
            raise ToolError("Unknown place id. Call find_nearby first and use one of its ids.")
        if mode not in ("drive", "walk"):
            raise ToolError("mode must be 'drive' or 'walk'.")
        try:
            r = route((lat, lon), (place["lat"], place["lon"]), mode)
        except GeoError as err:
            raise ToolError(str(err)) from err
        prop = {"id": uuid.uuid4().hex[:10], "dest": place["id"], "dest_name": place["name"], "icon": "📍",
                "mode": mode, "path": r["path"], "steps": r["steps"], "distance": fmt_dist(r["km"]),
                "duration": fmt_minutes(r["seconds"]), "lat": place["lat"], "lon": place["lon"],
                "address": place["address"], "status": "pending",
                "maps_url": maps_link(place["lat"], place["lon"], mode, (lat, lon))}
        real["proposals"] = {k: v for k, v in real.get("proposals", {}).items() if v["status"] != "pending"}
        real["proposals"][prop["id"]] = prop
        emit({"type": "real_route", "proposal": prop})
        return (f"Directions to {place['name']} shown ({prop['distance']}, about {prop['duration']} "
                f"{'by car' if mode == 'drive' else 'on foot'}): " + " -> ".join(r["steps"][:8]) +
                "\nWaiting for the user to tap Let's go or Cancel.")

    @beta_tool
    def check_prices(item: str) -> str:
        """Find the cheapest reported price of a grocery item (milk, eggs, bread...) at the stores near the
        user. Searches nearby supermarkets and real, crowd-sourced shop prices (Open Prices). Use it for
        "cheapest X near me" or "best deal on X".

        Args:
            item: The product, e.g. "milk".
        """
        lat, lon = here()
        try:
            stores = search_nearby("supermarket", lat, lon, radius_km=4.0, limit=10)
        except GeoError as err:
            raise ToolError(str(err)) from err
        try:  # small shops too, but don't fail the whole search over them
            stores += [p for p in search_nearby("convenience store", lat, lon, radius_km=1.5, limit=4)
                       if p["id"] not in {s["id"] for s in stores}]
        except GeoError:
            pass
        if not stores:
            return "I couldn't find any grocery stores near the user."
        for st in stores:
            real.setdefault("places", {})[st["id"]] = st
        found = reported_prices(item, stores)
        by_store: dict[str, dict] = {}
        for pr in found:  # cheapest recent report per store
            if pr["store_id"] not in by_store or pr["price"] < by_store[pr["store_id"]]["price"]:
                by_store[pr["store_id"]] = pr
        for st in stores:
            if st["id"] in by_store:
                pr = by_store[st["id"]]
                st["price"] = f"{pr['price']:.2f} {pr['currency'] or ''}".strip()
        emit({"type": "real_places", "query": item, "places": sorted(stores, key=lambda s: (s.get("price") is None, s["km"]))})
        lines = [f"Searched {len(stores)} grocery stores near {real.get('label', 'the user')} for '{item}'."]
        if by_store:
            lines.append("Real reported prices (Open Prices, crowd-sourced; check the date):")
            for pr in sorted(by_store.values(), key=lambda x: x["price"]):
                st = next(s for s in stores if s["id"] == pr["store_id"])
                deal = " (discounted / deal)" if pr["discounted"] else ""
                lines.append(f"- {pr['price']:.2f} {pr['currency'] or ''} for {pr['product']} at {st['name']} "
                             f"[id={st['id']}], {fmt_dist(st['km'])} away, reported {pr['date'] or 'date unknown'}{deal}")
        else:
            lines.append("No reported prices for this item at these stores in the free Open Prices database "
                         "(coverage is crowd-sourced and thin in many areas). Do NOT invent prices.")
        lines.append("Nearby grocery stores (closest first):")
        for st in stores[:8]:
            hours = f", hours: {st['hours']}" if st["hours"] else ""
            lines.append(f"- {st['name']} [id={st['id']}] ({st['kind']}), {fmt_dist(st['km'])} away{hours}")
        return "\n".join(lines)

    @beta_tool
    def set_location(address: str) -> str:
        """Set where the user is, from an address, intersection, landmark or city they tell you.

        Args:
            address: e.g. "Times Square, New York" or "221B Baker Street, London".
        """
        near = (real["lat"], real["lon"]) if real.get("lat") else None
        try:
            g = geocode(address, near)
        except GeoError as err:
            raise ToolError(str(err)) from err
        real.update({"lat": g["lat"], "lon": g["lon"], "label": g["label"], "source": "told"})
        emit({"type": "real_location", "lat": g["lat"], "lon": g["lon"], "label": g["label"]})
        return f"Location set to {g['label']}."

    @beta_tool
    def where_am_i() -> str:
        """The user's current location (address) as far as you know."""
        lat, lon = here()
        return f"The user is at {real.get('label') or reverse(lat, lon)} ({lat:.5f}, {lon:.5f})."

    return [find_nearby, check_prices, propose_trip, set_location, where_am_i]
