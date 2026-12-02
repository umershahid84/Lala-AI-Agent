"""Lalaville: the little town Lala lives in.

A street grid with stores, daily prices, opening hours, route finding and
turn-by-turn directions. Lala's city tools use it, and the browser draws it.

Everything here is simulated (no real-world prices). To plug in real data later,
replace STORES / price_for() with a real source; the tools and UI stay the same.
"""

from __future__ import annotations

import difflib
import hashlib
import math
import uuid
from collections import deque
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Any

from anthropic import beta_tool
from anthropic.lib.tools import ToolError

W, H = 32, 20
MILES_PER_TILE = 0.05
DRIVE_MPH, WALK_MPH = 25, 3

ROWS = {1: "North Street", 7: "Main Street", 13: "Park Street", 18: "South Street"}
COLS = {1: "Oak Avenue", 9: "Maple Avenue", 17: "Cedar Avenue", 25: "Birch Avenue", 30: "Elm Avenue"}


def is_road(x: int, y: int) -> bool:
    return 0 <= x < W and 0 <= y < H and (y in ROWS or x in COLS)


# ---------------------------------------------------------------------------
# Products (base prices) and what each kind of store sells
# ---------------------------------------------------------------------------
PRODUCTS: dict[str, tuple[str, float, tuple[str, ...]]] = {
    # key: (display name, base price, aliases)
    "milk": ("Milk (1 gallon)", 3.49, ("gallon of milk", "whole milk", "2% milk")),
    "eggs": ("Eggs (dozen)", 3.29, ("egg", "dozen eggs")),
    "bread": ("Bread (loaf)", 2.99, ("loaf", "sandwich bread")),
    "butter": ("Butter (1 lb)", 4.49, ()),
    "cheese": ("Cheddar cheese (8 oz)", 3.99, ("cheddar",)),
    "bananas": ("Bananas (per lb)", 0.65, ("banana",)),
    "apples": ("Apples (per lb)", 1.79, ("apple",)),
    "chicken": ("Chicken breast (per lb)", 4.99, ("chicken breast",)),
    "beef": ("Ground beef (per lb)", 5.49, ("ground beef", "mince")),
    "rice": ("Rice (2 lb)", 2.79, ()),
    "pasta": ("Pasta (1 lb)", 1.69, ("spaghetti", "noodles")),
    "cereal": ("Cereal", 4.29, ()),
    "coffee beans": ("Coffee beans (12 oz)", 9.99, ("ground coffee", "coffee")),
    "orange juice": ("Orange juice (52 oz)", 3.99, ("oj", "juice")),
    "yogurt": ("Yogurt cup", 1.19, ("yoghurt",)),
    "tomatoes": ("Tomatoes (per lb)", 2.19, ("tomato",)),
    "potatoes": ("Potatoes (5 lb bag)", 4.49, ("potato",)),
    "ice cream": ("Ice cream (1.5 qt)", 5.49, ()),
    "chips": ("Potato chips", 3.99, ("crisps",)),
    "soda": ("Soda (12-pack)", 7.49, ("coke", "pop", "soft drinks")),
    "water": ("Bottled water (24-pack)", 4.99, ("bottled water",)),
    "toilet paper": ("Toilet paper (12 rolls)", 9.99, ("tp", "loo roll")),
    "paper towels": ("Paper towels (6 rolls)", 7.99, ()),
    "dish soap": ("Dish soap", 3.49, ("washing up liquid",)),
    "ibuprofen": ("Ibuprofen (100 ct)", 7.99, ("advil", "painkiller", "pain reliever")),
    "toothpaste": ("Toothpaste", 3.99, ()),
    "shampoo": ("Shampoo", 6.49, ()),
    "bandages": ("Bandages (box)", 4.49, ("band-aids", "band aids", "plasters")),
    "vitamins": ("Multivitamins (100 ct)", 9.99, ("vitamin",)),
    "cold medicine": ("Cold & flu medicine", 8.99, ("flu medicine", "cough syrup")),
    "croissant": ("Croissant", 2.75, ()),
    "bagels": ("Bagels (6)", 5.49, ("bagel",)),
    "cake": ("Birthday cake", 18.99, ("birthday cake",)),
    "latte": ("Latte", 4.95, ()),
    "cappuccino": ("Cappuccino", 4.75, ()),
    "muffin": ("Muffin", 3.25, ()),
    "light bulbs": ("LED light bulbs (4)", 8.99, ("bulbs", "light bulb")),
    "batteries": ("AA batteries (8)", 9.49, ("aa batteries", "battery")),
    "hammer": ("Hammer", 14.99, ()),
    "duct tape": ("Duct tape", 6.99, ("tape",)),
    "paint": ("Interior paint (1 gal)", 29.99, ()),
    "dog food": ("Dog food (15 lb)", 24.99, ()),
    "cat food": ("Cat food (12 cans)", 18.99, ()),
    "cat litter": ("Cat litter (20 lb)", 12.99, ("litter",)),
    "dog treats": ("Dog treats", 6.99, ()),
    "gas": ("Gasoline (per gallon)", 3.39, ("gasoline", "fuel", "petrol")),
    "phone charger": ("Phone charger", 19.99, ("charger", "usb cable")),
    "headphones": ("Headphones", 49.99, ("earbuds",)),
    "hdmi cable": ("HDMI cable", 12.99, ()),
    "notebook": ("Notebook", 3.99, ()),
    "novel": ("Bestselling novel", 16.99, ("book",)),
    "pens": ("Pens (10-pack)", 4.99, ("pen",)),
    "sandwich": ("Deli sandwich", 8.99, ("sub", "hoagie")),
    "soup": ("Soup of the day", 5.49, ()),
    "pizza": ("Large pizza", 15.99, ()),
    "garlic knots": ("Garlic knots", 5.99, ()),
}

GROCERY = ["milk", "eggs", "bread", "butter", "cheese", "bananas", "apples", "chicken", "beef", "rice", "pasta",
           "cereal", "coffee beans", "orange juice", "yogurt", "tomatoes", "potatoes", "ice cream", "chips", "soda",
           "water", "toilet paper", "paper towels", "dish soap", "toothpaste", "shampoo", "batteries"]
SNACKS = ["milk", "eggs", "bread", "chips", "soda", "water", "ice cream", "batteries", "toothpaste", "coffee beans"]


@dataclass
class Place:
    id: str
    name: str
    icon: str
    kind: str
    x: int
    y: int
    w: int
    h: int
    door: tuple[int, int]
    color: str
    hours: tuple[int, int] | None = None  # (open hour, close hour); None = always open / not a shop
    items: list[str] = field(default_factory=list)
    price_level: float = 1.0
    blurb: str = ""

    @property
    def is_store(self) -> bool:
        return bool(self.items)

    def is_open(self, now: datetime | None = None) -> bool:
        if not self.hours:
            return True
        h = (now or datetime.now()).hour
        start, end = self.hours
        return start <= h < end if end > start else True

    def hours_text(self) -> str:
        if not self.hours or self.hours[1] - self.hours[0] >= 24:
            return "open 24 hours"
        def fmt(h: int) -> str:
            h %= 24
            return f"{h % 12 or 12}{'am' if h < 12 else 'pm'}"
        return f"{fmt(self.hours[0])}-{fmt(self.hours[1])}"


PLACES: list[Place] = [
    Place("home", "Lala's Home", "🏠", "home", 2, 2, 3, 3, (3, 1), "#ff9ee6", blurb="Where Lala lives"),
    Place("penny", "Penny Grocer", "🛒", "grocery", 5, 2, 4, 4, (6, 1), "#ffd166", (7, 22), GROCERY, 0.88,
          "Discount grocery store"),
    Place("freshmart", "FreshMart Supermarket", "🛒", "grocery", 10, 2, 7, 3, (13, 1), "#5ef2a0", (6, 23),
          GROCERY + ["croissant", "bagels", "cake", "vitamins", "ibuprofen", "light bulbs"], 1.0, "Big supermarket"),
    Place("coffee", "Daily Grind Coffee", "☕", "cafe", 10, 5, 3, 2, (9, 5), "#c79bff", (6, 18),
          ["latte", "cappuccino", "muffin", "croissant", "coffee beans", "bagels"], 1.0, "Coffee shop"),
    Place("books", "Page Turner Books", "📚", "books", 14, 5, 3, 2, (17, 5), "#7af0ff", (9, 21),
          ["novel", "notebook", "pens"], 1.0, "Bookstore"),
    Place("green", "Green Basket Organic", "🥬", "grocery", 18, 2, 4, 3, (17, 3), "#9cf29c", (8, 21),
          GROCERY, 1.22, "Organic grocery"),
    Place("quickstop", "QuickStop", "🏪", "convenience", 22, 2, 3, 2, (23, 1), "#ff7a7a", (0, 24),
          SNACKS + ["ibuprofen", "phone charger", "cold medicine"], 1.32, "24-hour convenience store"),
    Place("bank", "City Bank", "🏦", "bank", 19, 5, 4, 2, (20, 7), "#a4b3ff", (9, 17), blurb="Bank & ATM"),
    Place("gas", "Fuel Up", "⛽", "gas", 26, 2, 4, 3, (25, 3), "#ff9f43", (0, 24),
          ["gas"] + SNACKS, 1.28, "Gas station with a mini mart"),
    Place("pets", "Paws & Claws", "🐾", "pets", 26, 5, 4, 2, (27, 7), "#f6c177", (9, 20),
          ["dog food", "cat food", "cat litter", "dog treats"], 1.05, "Pet supplies"),
    Place("park", "Central Park", "🌳", "park", 2, 8, 7, 5, (5, 7), "#4caf50", blurb="Trees, a pond and a playground"),
    Place("pharmacy", "WellCare Pharmacy", "💊", "pharmacy", 10, 8, 3, 3, (11, 7), "#7ad7ff", (8, 22),
          ["ibuprofen", "toothpaste", "shampoo", "bandages", "vitamins", "cold medicine", "milk", "water", "batteries",
           "chips", "soda"], 1.15, "Pharmacy & health"),
    Place("bakery", "Sunrise Bakery", "🥐", "bakery", 14, 8, 3, 3, (15, 7), "#ffb3a7", (6, 15),
          ["bread", "croissant", "bagels", "cake", "muffin"], 0.95, "Fresh bakery"),
    Place("tech", "Tech Hub", "🔌", "electronics", 10, 11, 7, 2, (13, 13), "#8aa2ff", (10, 20),
          ["phone charger", "headphones", "hdmi cable", "batteries", "light bulbs"], 1.0, "Electronics"),
    Place("valuemart", "Value Mart", "🛍️", "superstore", 18, 8, 7, 5, (21, 13), "#4dd0e1", (7, 23),
          GROCERY + ["phone charger", "headphones", "hdmi cable", "dog food", "cat food", "cat litter",
                     "light bulbs", "duct tape", "notebook", "pens", "ibuprofen", "vitamins", "bandages"], 0.93,
          "Everything store"),
    Place("hardware", "Nail It Hardware", "🔨", "hardware", 26, 8, 4, 4, (25, 10), "#d4a373", (7, 19),
          ["hammer", "duct tape", "paint", "light bulbs", "batteries"], 1.0, "Hardware store"),
    Place("school", "Lakeside School", "🏫", "school", 2, 14, 4, 4, (3, 13), "#ffe08a", blurb="Elementary school"),
    Place("deli", "Corner Deli", "🥪", "deli", 6, 14, 3, 3, (9, 15), "#ffcf9e", (8, 20),
          ["sandwich", "soup", "chips", "soda", "water", "milk"], 1.1, "Sandwiches & soup"),
    Place("cinema", "Cinema 8", "🎬", "cinema", 10, 14, 4, 4, (12, 13), "#b39ddb", (12, 24), blurb="Movie theater"),
    Place("pizza", "Pizza Palace", "🍕", "restaurant", 14, 14, 3, 4, (15, 18), "#ff8a65", (11, 23),
          ["pizza", "garlic knots", "soda"], 1.0, "Pizza place"),
    Place("gym", "Fit Gym", "🏋️", "gym", 18, 14, 3, 4, (17, 16), "#90caf9", (5, 23), blurb="Gym"),
    Place("budget", "Budget Foods", "🛒", "grocery", 21, 14, 4, 4, (22, 18), "#ffe066", (8, 21), GROCERY, 0.84,
          "Warehouse-style discount grocery"),
    Place("post", "Post Office", "📮", "post", 26, 14, 4, 4, (25, 16), "#ef9a9a", (9, 17), blurb="Mail & packages"),
]
PLACE_BY_ID = {p.id: p for p in PLACES}


def _validate() -> None:
    for p in PLACES:
        dx, dy = p.door
        assert is_road(dx, dy), f"{p.id} door not on a road"
        touching = (p.x - 1 <= dx <= p.x + p.w and p.y <= dy < p.y + p.h) or \
                   (p.y - 1 <= dy <= p.y + p.h and p.x <= dx < p.x + p.w)
        assert touching, f"{p.id} door not next to the building"
        for x in range(p.x, p.x + p.w):
            for y in range(p.y, p.y + p.h):
                assert not is_road(x, y), f"{p.id} overlaps a road at {x},{y}"


_validate()


# ---------------------------------------------------------------------------
# Daily prices
# ---------------------------------------------------------------------------
def _rand(*parts: Any) -> float:
    """Deterministic 0..1 number for (store, item, day)."""
    h = hashlib.sha256("|".join(map(str, parts)).encode()).hexdigest()
    return int(h[:8], 16) / 0xFFFFFFFF


def daily_deal(place: Place, day: date | None = None) -> str | None:
    if not place.items:
        return None
    day = day or date.today()
    return place.items[int(_rand(place.id, "deal", day) * len(place.items))]


def price_for(place: Place, item: str, day: date | None = None) -> float | None:
    """Today's price of an item at a store, or None if it isn't sold / is out of stock."""
    if item not in place.items:
        return None
    day = day or date.today()
    if item != "gas" and _rand(place.id, item, day, "stock") < 0.04:
        return None  # out of stock today
    base = PRODUCTS[item][1]
    price = base * place.price_level * (0.92 + 0.16 * _rand(place.id, item, day))
    if daily_deal(place, day) == item:
        price *= 0.8
    if item == "gas":
        return round(price, 2)
    return round(math.floor(price * 10) / 10 + 0.09, 2)  # store-style .x9 prices


def match_item(query: str) -> str | None:
    q = " ".join(query.lower().replace("-", " ").split())
    if not q:
        return None
    singular = q[:-1] if q.endswith("s") else q
    for key, (_, _, aliases) in PRODUCTS.items():
        if q in (key, *aliases) or singular in (key, key.rstrip("s"), *aliases):
            return key
    for key, (_, _, aliases) in PRODUCTS.items():  # "a gallon of milk please" -> milk
        if any(f" {term} " in f" {q} " for term in (key, *aliases)):
            return key
    names = {key: key for key in PRODUCTS} | {a: key for key, (_, _, al) in PRODUCTS.items() for a in al}
    close = difflib.get_close_matches(q, list(names), n=1, cutoff=0.75)
    return names[close[0]] if close else None


# ---------------------------------------------------------------------------
# Routes and directions
# ---------------------------------------------------------------------------
DIRS = {(1, 0): "east", (-1, 0): "west", (0, 1): "south", (0, -1): "north"}


def shortest_path(start: tuple[int, int], goal: tuple[int, int]) -> list[tuple[int, int]]:
    prev: dict[tuple[int, int], tuple[int, int] | None] = {start: None}
    queue = deque([start])
    while queue:
        cur = queue.popleft()
        if cur == goal:
            break
        for dx, dy in DIRS:
            nxt = (cur[0] + dx, cur[1] + dy)
            if nxt not in prev and is_road(*nxt):
                prev[nxt] = cur
                queue.append(nxt)
    if goal not in prev:
        return []
    path, node = [], goal
    while node is not None:
        path.append(node)
        node = prev[node]
    return path[::-1]


def _road_name(a: tuple[int, int], d: tuple[int, int]) -> str:
    return ROWS.get(a[1], "the road") if d[1] == 0 else COLS.get(a[0], "the road")


def _miles(tiles: int) -> str:
    miles = tiles * MILES_PER_TILE
    return f"{miles:.2f} mi" if miles < 0.95 else f"{miles:.1f} mi"


def directions(path: list[tuple[int, int]], dest: Place, mode: str) -> list[str]:
    if len(path) < 2:
        return [f"You're already at {dest.name}!"]
    runs: list[list[Any]] = []  # [direction, tiles, start]
    for a, b in zip(path, path[1:]):
        d = (b[0] - a[0], b[1] - a[1])
        if runs and runs[-1][0] == d:
            runs[-1][1] += 1
        else:
            runs.append([d, 1, a])
    verb = "Drive" if mode == "drive" else "Walk"
    steps = [f"Head {DIRS[runs[0][0]]} on {_road_name(runs[0][2], runs[0][0])} for {_miles(runs[0][1])}"]
    for (d0, _, _), (d1, n, start) in zip(runs, runs[1:]):
        turn = "right" if d0[0] * d1[1] - d0[1] * d1[0] > 0 else "left"
        steps.append(f"Turn {turn} onto {_road_name(start, d1)} and {verb.lower()} {_miles(n)}")
    d = runs[-1][0]
    cx, cy = dest.x + dest.w / 2 - 0.5, dest.y + dest.h / 2 - 0.5
    vx, vy = cx - dest.door[0], cy - dest.door[1]
    side = "right" if d[0] * vy - d[1] * vx > 0 else "left"
    steps.append(f"Arrive at {dest.icon} {dest.name}, on your {side}")
    return steps


def trip_minutes(tiles: int, mode: str) -> int:
    miles = tiles * MILES_PER_TILE
    if mode == "drive":
        return max(1, round(miles / DRIVE_MPH * 60 + 1))  # +1 min to park
    return max(1, round(miles / WALK_MPH * 60))


def nearest_road_name(pos: tuple[int, int]) -> str:
    x, y = pos
    if y in ROWS and x in COLS:
        return f"the corner of {ROWS[y]} and {COLS[x]}"
    return ROWS.get(y) or COLS.get(x) or "town"


# ---------------------------------------------------------------------------
# Per-player city state
# ---------------------------------------------------------------------------
@dataclass
class CityState:
    pos: tuple[int, int] = PLACE_BY_ID["home"].door
    at: str | None = "home"
    proposals: dict[str, dict] = field(default_factory=dict)
    notes: list[str] = field(default_factory=list)  # told to Lala with the next message

    def distance_to(self, place: Place) -> int:
        path = shortest_path(self.pos, place.door)
        return max(0, len(path) - 1)

    def propose(self, place: Place, mode: str) -> dict:
        path = shortest_path(self.pos, place.door)
        tiles = max(0, len(path) - 1)
        proposal = {
            "id": uuid.uuid4().hex[:10], "dest": place.id, "dest_name": place.name, "icon": place.icon,
            "mode": mode, "path": [list(p) for p in path], "steps": directions(path, place, mode),
            "miles": round(tiles * MILES_PER_TILE, 2), "minutes": trip_minutes(tiles, mode),
            "status": "pending",
        }
        self.proposals = {k: v for k, v in self.proposals.items() if v["status"] != "pending"}
        self.proposals[proposal["id"]] = proposal
        return proposal

    def decide(self, proposal_id: str, accept: bool) -> dict:
        prop = self.proposals.get(proposal_id)
        if not prop or prop["status"] != "pending":
            raise KeyError("That trip is no longer waiting for an answer.")
        dest = PLACE_BY_ID[prop["dest"]]
        if accept:
            prop["status"] = "accepted"
            self.pos, self.at = dest.door, dest.id
            how = "drove" if prop["mode"] == "drive" else "walked"
            self.notes.append(f"The user ACCEPTED your directions; you {how} to {dest.name} "
                              f"({prop['miles']} mi) and are there now.")
        else:
            prop["status"] = "cancelled"
            self.notes.append(f"The user CANCELLED the trip to {dest.name}; you stayed where you were.")
        return prop

    def snapshot(self) -> dict:
        place = PLACE_BY_ID.get(self.at) if self.at else None
        return {"x": self.pos[0], "y": self.pos[1], "at": self.at,
                "where": place.name if place else nearest_road_name(self.pos)}


def city_layout() -> dict:
    now = datetime.now()
    return {
        "width": W, "height": H, "rows": ROWS, "cols": COLS, "miles_per_tile": MILES_PER_TILE,
        "places": [{"id": p.id, "name": p.name, "icon": p.icon, "kind": p.kind, "x": p.x, "y": p.y, "w": p.w,
                    "h": p.h, "door": list(p.door), "color": p.color, "store": p.is_store,
                    "open": p.is_open(now), "hours": p.hours_text() if p.is_store else None,
                    "deal": PRODUCTS[d][0] if (d := daily_deal(p)) else None} for p in PLACES],
    }


# ---------------------------------------------------------------------------
# Lala's city tools
# ---------------------------------------------------------------------------
CITY_INSTRUCTIONS = """
## Lalaville: the town you live in
You live in Lalaville, a small town shown on the user's screen. You can walk and drive around it.
- To compare prices, use find_cheapest (it checks every store in town for today's prices).
  Mention the best option and a runner-up, and whether a slightly pricier store is much closer.
- To take the user somewhere, call propose_trip with the store id. The user sees the directions with
  "Let's go" and "Cancel" buttons. You do NOT move until they accept, so say something like
  "Tap Let's go when you're ready!" and never claim you have arrived. Notes in [brackets] at the start
  of a user message tell you what the user decided.
- Prefer driving for anything over ~0.3 mi; offer walking for short hops or nice weather.
- Lalaville prices are this town's own (simulated). For real-world questions, use your other tools
  or web search if it is available, and say where your information comes from.
""".strip()


def make_city_tools(city: CityState, emit) -> list[Any]:
    def place_or_error(store_id: str) -> Place:
        place = PLACE_BY_ID.get(store_id.strip().lower())
        if not place:
            ids = ", ".join(p.id for p in PLACES)
            raise ToolError(f"Unknown place id '{store_id}'. Valid ids: {ids}")
        return place

    @beta_tool
    def find_cheapest(item: str) -> str:
        """Compare today's price of an item at every store in Lalaville, cheapest first, with distance.

        Args:
            item: What to look for, e.g. "milk", "eggs", "ibuprofen", "gas".
        """
        key = match_item(item)
        if not key:
            sold = ", ".join(sorted(PRODUCTS))
            raise ToolError(f"No store in town sells '{item}'. Items available in Lalaville: {sold}")
        now = datetime.now()
        rows = []
        for p in PLACES:
            price = price_for(p, key)
            if price is not None:
                rows.append((price, p))
        if not rows:
            return f"{PRODUCTS[key][0]} is out of stock everywhere today."
        rows.sort(key=lambda r: (not r[1].is_open(now), r[0]))
        lines = [f"Today's prices for {PRODUCTS[key][0]} (from {city.snapshot()['where']}):"]
        results = []
        for price, p in rows:
            tiles = city.distance_to(p)
            deal = " 🔥 today's deal" if daily_deal(p) == key else ""
            status = "" if p.is_open(now) else f" (CLOSED now, {p.hours_text()})"
            lines.append(f"- ${price:.2f} at {p.name} [id={p.id}], {_miles(tiles)} away "
                         f"(~{trip_minutes(tiles, 'drive')} min drive){deal}{status}")
            results.append({"id": p.id, "price": price, "open": p.is_open(now), "deal": bool(deal)})
        out_of_stock = [p.name for p in PLACES if key in p.items and price_for(p, key) is None]
        if out_of_stock:
            lines.append("Out of stock today at: " + ", ".join(out_of_stock))
        emit({"type": "city_highlight", "item": PRODUCTS[key][0], "results": results})
        return "\n".join(lines)

    @beta_tool
    def find_places(query: str) -> str:
        """Find places in Lalaville by kind or name, e.g. "coffee", "pharmacy", "grocery", "pizza", "bank".

        Args:
            query: A kind of place, store name, or item.
        """
        q = query.lower()
        found = [p for p in PLACES if q in p.name.lower() or q in p.kind or q in p.blurb.lower()]
        if not found and (key := match_item(q)):
            found = [p for p in PLACES if key in p.items]
        if not found:
            found = PLACES
        now = datetime.now()
        emit({"type": "city_highlight", "item": None,
              "results": [{"id": p.id, "price": None, "open": p.is_open(now)} for p in found]})
        lines = []
        for p in sorted(found, key=city.distance_to):
            hours = f", {p.hours_text()}, {'open' if p.is_open(now) else 'CLOSED'} now" if p.is_store else ""
            lines.append(f"- {p.icon} {p.name} [id={p.id}]: {p.blurb}, {_miles(city.distance_to(p))} away{hours}")
        return "\n".join(lines)

    @beta_tool
    def store_details(store_id: str) -> str:
        """Get a store's hours, today's deal and full price list.

        Args:
            store_id: The place id, e.g. "penny" or "freshmart".
        """
        p = place_or_error(store_id)
        if not p.is_store:
            return f"{p.icon} {p.name}: {p.blurb}. Not a shop."
        deal = daily_deal(p)
        lines = [f"{p.icon} {p.name}: {p.blurb}. Hours {p.hours_text()} ({'open' if p.is_open() else 'closed'} now)."
                 f" Today's deal: {PRODUCTS[deal][0]} 20% off."]
        for item in p.items:
            price = price_for(p, item)
            lines.append(f"- {PRODUCTS[item][0]}: " + (f"${price:.2f}" if price is not None else "out of stock"))
        return "\n".join(lines)

    @beta_tool
    def propose_trip(store_id: str, mode: str = "drive") -> str:
        """Show the user turn-by-turn directions from where you are to a place, with Let's go / Cancel
        buttons. You only travel if the user accepts.

        Args:
            store_id: The place id to go to.
            mode: "drive" or "walk".
        """
        p = place_or_error(store_id)
        if mode not in ("drive", "walk"):
            raise ToolError("mode must be 'drive' or 'walk'.")
        if city.at == p.id:
            return f"You're already at {p.name}."
        prop = city.propose(p, mode)
        emit({"type": "route_proposal", "proposal": prop})
        return (f"Directions to {p.name} shown to the user ({prop['miles']} mi, ~{prop['minutes']} min "
                f"{'drive' if mode == 'drive' else 'walk'}): " + " -> ".join(prop["steps"]) +
                "\nWaiting for the user to tap Let's go or Cancel.")

    @beta_tool
    def where_am_i() -> str:
        """Where you (Lala) are right now in Lalaville, and what's nearby."""
        snap = city.snapshot()
        near = sorted((p for p in PLACES if p.id != city.at), key=city.distance_to)[:4]
        return (f"You are at {snap['where']}. Nearby: " +
                ", ".join(f"{p.icon} {p.name} ({_miles(city.distance_to(p))})" for p in near))

    return [find_cheapest, find_places, store_details, propose_trip, where_am_i]
