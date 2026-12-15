"""Market data for Lala's paper trading.

Two sources, same interface:

* RobinhoodMarket - real quotes and option chains from your Robinhood MCP server.
  Only READ-ONLY tools are ever called (see ALLOWED_TOOLS). Order tools such as
  place_equity_order / place_option_order are blocked in code, so no real order can
  ever be sent: every trade Lala makes is filled in the local paper ledger instead.
* DemoMarket - a simulated market used when Robinhood is not configured.

Configure Robinhood with environment variables (see README):
    ROBINHOOD_MCP_URL     the MCP server URL
    ROBINHOOD_MCP_TOKEN   optional bearer token; without it, OAuth login is used
"""

from __future__ import annotations

import asyncio
import hashlib
import json

import textio
import math
import os
import random
import threading
import time
import webbrowser
from datetime import date, datetime, timedelta
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

DATA_DIR = Path(os.environ.get("LALA_DATA_DIR") or Path(__file__).parent / "data")


class MarketError(Exception):
    pass


def _f(value: Any) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return 0.0


def is_otm(option_type: str, strike: float, spot: float) -> bool:
    """Out of the money: a call's strike is above the stock price, a put's strike is below it."""
    return strike > spot if option_type == "call" else strike < spot


def _pick_near(contracts: list[dict], spot: float, n: int) -> list[dict]:
    """The n out-of-the-money strikes closest to the stock price (Lala only buys OTM contracts)."""
    contracts = [c for c in contracts if is_otm(c["type"], c["strike"], spot)]
    contracts = sorted(contracts, key=lambda c: abs(c["strike"] - spot))[:n]
    return sorted(contracts, key=lambda c: c["strike"])


def _movers(rows: list[dict], direction: str, min_move: float, limit: int, sort: str) -> list[dict]:
    if direction == "up":
        rows = [r for r in rows if r["change_pct"] >= min_move]
    elif direction == "down":
        rows = [r for r in rows if r["change_pct"] <= -min_move]
    else:
        rows = [r for r in rows if abs(r["change_pct"]) >= min_move]
    key = (lambda r: r["option_volume"]) if sort == "options_volume" else (lambda r: abs(r["change_pct"]))
    return sorted(rows, key=key, reverse=True)[:limit]


# ---------------------------------------------------------------------------
# Robinhood (via MCP, read-only)
# ---------------------------------------------------------------------------
ALLOWED_TOOLS = frozenset({
    "get_equity_quotes", "get_option_chains", "get_option_instruments", "get_option_quotes", "search",
    "preview_scan",   # runs a market screen without saving anything
})


class _FileTokenStorage:
    """Keeps the Robinhood MCP OAuth tokens in data/robinhood_oauth.json."""

    path = DATA_DIR / "robinhood_oauth.json"

    def _load(self) -> dict:
        try:
            return json.loads(textio.read_text(self.path))
        except (OSError, ValueError):
            return {}

    def _save(self, key: str, value: Any) -> None:
        data = self._load()
        data[key] = value.model_dump(mode="json", exclude_none=True)
        DATA_DIR.mkdir(exist_ok=True)
        textio.write_text(self.path, json.dumps(data, indent=1))
        try:
            os.chmod(self.path, 0o600)
        except OSError:
            pass

    async def get_tokens(self):
        from mcp.shared.auth import OAuthToken
        raw = self._load().get("tokens")
        return OAuthToken.model_validate(raw) if raw else None

    async def set_tokens(self, tokens) -> None:
        self._save("tokens", tokens)

    async def get_client_info(self):
        from mcp.shared.auth import OAuthClientInformationFull
        raw = self._load().get("client")
        return OAuthClientInformationFull.model_validate(raw) if raw else None

    async def set_client_info(self, client_info) -> None:
        self._save("client", client_info)


CALLBACK_PORT = 8765


async def _open_browser(url: str) -> None:
    print(f"\n🔐 Log in to Robinhood in your browser to connect Lala:\n   {url}\n")
    webbrowser.open(url)


async def _wait_for_callback():
    """Run a one-shot local web server that catches the OAuth redirect."""
    from mcp.shared.auth import AuthorizationCodeResult

    result: dict[str, str] = {}

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802
            url = urlparse(self.path)
            query = parse_qs(url.query)
            if not url.path.startswith("/callback") or not ("code" in query or "error" in query):
                self.send_response(404); self.end_headers()      # e.g. the browser asking for a favicon
                return
            result.update({k: v[0] for k, v in query.items()})
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.end_headers()
            self.wfile.write("<h2>Lala is connected to Robinhood. You can close this tab.</h2>".encode())

        def log_message(self, *args):
            pass

    server = HTTPServer(("127.0.0.1", CALLBACK_PORT), Handler)
    server.timeout = 300

    def wait() -> None:      # until Robinhood's redirect arrives (other requests are ignored), at most 5 minutes
        deadline = time.time() + 300
        while "code" not in result and "error" not in result and time.time() < deadline:
            server.handle_request()

    await asyncio.to_thread(wait)
    server.server_close()
    if "code" not in result:
        raise MarketError(f"Robinhood login failed: {result.get('error', 'no code received')}")
    # pass on everything the login needs, including `iss` (which login server answered: checked by the MCP SDK)
    return AuthorizationCodeResult(code=result["code"], state=result.get("state"), iss=result.get("iss"))


class RobinhoodMarket:
    name = "Robinhood live quotes"
    live = True

    def __init__(self, url: str, token: str | None = None) -> None:
        self.url = url
        self.token = token
        self._chain_cache: dict[str, tuple[float, dict]] = {}
        self._meta: dict[str, dict] = {}

    # -- transport ----------------------------------------------------------
    def _http_client(self):
        import httpx2

        if self.token:
            return httpx2.AsyncClient(headers={"Authorization": f"Bearer {self.token}"}, timeout=30)
        from mcp.client.auth import OAuthClientProvider
        from mcp.shared.auth import OAuthClientMetadata

        auth = OAuthClientProvider(
            server_url=self.url,
            client_metadata=OAuthClientMetadata(
                client_name="Agent Lala (paper trading)",
                redirect_uris=[f"http://localhost:{CALLBACK_PORT}/callback"],
                grant_types=["authorization_code", "refresh_token"],
                response_types=["code"],
            ),
            storage=_FileTokenStorage(),
            redirect_handler=_open_browser,
            callback_handler=_wait_for_callback,
        )
        return httpx2.AsyncClient(auth=auth, timeout=30)

    async def _acall(self, tool: str, args: dict) -> Any:
        from mcp import Client
        from mcp.client.streamable_http import streamable_http_client

        async with self._http_client() as http:
            async with Client(streamable_http_client(self.url, http_client=http)) as client:
                result = await client.call_tool(tool, args)
        text = "".join(getattr(c, "text", "") for c in result.content)
        if getattr(result, "is_error", None) or getattr(result, "isError", None):
            raise MarketError(f"Robinhood {tool} failed: {text[:300]}")
        payload: Any = None
        try:
            payload = json.loads(text)
        except ValueError:
            structured = getattr(result, "structured_content", None) or getattr(result, "structuredContent", None)
            payload = structured or {}
            if isinstance(payload.get("result"), str):
                payload = json.loads(payload["result"])
        if not isinstance(payload, dict):
            raise MarketError(f"Unexpected Robinhood {tool} response.")
        return payload.get("data", payload)

    def call(self, tool: str, **args: Any) -> Any:
        if tool not in ALLOWED_TOOLS:  # hard safety stop: never place real orders
            raise MarketError(f"Tool '{tool}' is not allowed: Lala only reads market data.")
        import netguard  # (imported here: netguard itself imports DATA_DIR from this module)
        if not netguard.allowed():
            raise MarketError(netguard.off_message("get live market data"))
        try:
            return asyncio.run(self._acall(tool, {k: v for k, v in args.items() if v is not None}))
        except MarketError:
            raise
        except Exception as err:  # network/auth problems surface as a friendly error
            raise MarketError(f"Couldn't reach Robinhood ({type(err).__name__}: {err})") from err

    # -- interface ----------------------------------------------------------
    def stock_quotes(self, symbols: list[str]) -> dict[str, dict]:
        data = self.call("get_equity_quotes", symbols=[s.upper() for s in symbols])
        out = {}
        for item in data.get("results", []):
            q = item.get("quote") or {}
            sym = (q.get("symbol") or item.get("symbol") or "").upper()
            if not sym or q.get("state", "active") != "active":
                continue
            last = _f(q.get("last_trade_price"))
            if _f(q.get("last_non_reg_trade_price")) and (q.get("venue_last_non_reg_trade_time") or "") > (
                    q.get("venue_last_trade_time") or ""):
                last = _f(q.get("last_non_reg_trade_price"))
            bid, ask = _f(q.get("bid_price")) or last, _f(q.get("ask_price")) or last
            out[sym] = {"bid": bid, "ask": ask, "last": last,
                        "prev_close": _f(q.get("adjusted_previous_close")), "time": q.get("venue_last_trade_time")}
        return out

    def _chain(self, symbol: str) -> dict:
        symbol = symbol.upper()
        cached = self._chain_cache.get(symbol)
        if cached and time.time() - cached[0] < 3600:
            return cached[1]
        chains = self.call("get_option_chains", underlying_symbol=symbol).get("chains", [])
        chains = [c for c in chains if c.get("symbol", "").upper() == symbol and c.get("can_open_position")]
        if not chains:
            raise MarketError(f"No tradable option chain for {symbol}.")
        chain = chains[0]
        self._chain_cache[symbol] = (time.time(), chain)
        return chain

    def option_expirations(self, symbol: str) -> list[str]:
        today = date.today().isoformat()
        return [d for d in self._chain(symbol)["expiration_dates"] if d >= today]

    def _remember(self, inst: dict) -> dict:
        meta = {"id": inst["id"], "symbol": inst["chain_symbol"].upper(), "expiration": inst["expiration_date"],
                "type": inst["type"], "strike": _f(inst["strike_price"]),
                "multiplier": _f(inst.get("trade_value_multiplier")) or 100.0}
        self._meta[meta["id"]] = meta
        return meta

    def option_contracts(self, symbol: str, expiration: str, option_type: str, spot: float, n: int = 8) -> list[dict]:
        chain = self._chain(symbol)
        contracts, cursor = [], None
        for _ in range(6):  # a few pages is plenty to cover strikes near the money
            data = self.call("get_option_instruments", chain_id=chain["id"], expiration_dates=expiration,
                             type=option_type, state="active", tradability="tradable", cursor=cursor)
            contracts += [self._remember(i) for i in data.get("instruments", [])]
            cursor = data.get("next")
            if not cursor:
                break
        return _pick_near(contracts, spot, n)

    def option_meta(self, contract_id: str) -> dict:
        if contract_id not in self._meta:
            found = self.call("get_option_instruments", ids=contract_id).get("instruments", [])
            if not found:
                raise MarketError(f"Unknown option contract {contract_id}.")
            self._remember(found[0])
        return self._meta[contract_id]

    def scan_market(self, direction: str = "both", min_move: float = 3.0, min_option_volume: int = 5000,
                    limit: int = 25, sort: str = "move") -> list[dict]:
        """Screen every US stock and ETF (Robinhood's scanner) for today's movers with busy options."""
        move = max(0.0, min_move) / 100
        filters = [
            {"filter_type": "FILTER_TYPE_INSTRUMENT_TYPE", "predicate": "ANY_OF", "values": ["STOCK", "ETF"]},
            {"filter_type": "FILTER_TYPE_LAST", "predicate": ">", "values": ["2"]},
            {"filter_type": "FILTER_TYPE_TOTAL_OPTIONS_VOLUME", "interval": "1d", "predicate": ">",
             "values": [str(int(min_option_volume))]},
        ]
        change = {"filter_type": "FILTER_TYPE_PERCENT_CHANGE_FROM_CLOSE", "interval": "1d", "plot": "Close"}
        if direction == "up":
            filters.append({**change, "predicate": ">", "values": [f"{move:g}"]})
        elif direction == "down":
            filters.append({**change, "predicate": "<", "values": [f"{-move:g}"]})
        elif move > 0:
            filters.append({**change, "predicate": "OUTSIDE", "values": [f"{-move:g}", f"{move:g}"]})
        data = self.call("preview_scan", filters=filters)
        rows = []
        for item in (data.get("result") or {}).get("results", []):
            col = item.get("columns") or {}
            sym = (item.get("ticker") or col.get("Symbol") or "").upper()
            if sym:
                rows.append({"symbol": sym, "name": col.get("Name", ""), "last": _f(col.get("Last")),
                             "change_pct": _f(col.get("% Change")) * 100, "option_volume": int(_f(col.get("Options volume"))),
                             "volume": int(_f(col.get("Volume"))), "type": col.get("Asset type", "")})
        return _movers(rows, direction, min_move, limit, sort)

    def option_quotes(self, ids: list[str]) -> dict[str, dict]:
        out = {}
        for i in range(0, len(ids), 20):
            data = self.call("get_option_quotes", instrument_ids=ids[i:i + 20])
            for item in data.get("results", []):
                q = item.get("quote") or {}
                mark = _f(q.get("mark_price"))
                out[q.get("instrument_id")] = {
                    "bid": _f(q.get("bid_price")), "ask": _f(q.get("ask_price")) or mark, "mark": mark,
                    "delta": _f(q.get("delta")), "iv": _f(q.get("implied_volatility")),
                    "open_interest": q.get("open_interest"), "volume": q.get("volume"),
                }
        return out


# ---------------------------------------------------------------------------
# Simulated market (no Robinhood needed)
# ---------------------------------------------------------------------------
def _norm_cdf(x: float) -> float:
    return 0.5 * (1 + math.erf(x / math.sqrt(2)))


def _black_scholes(spot: float, strike: float, years: float, vol: float, call: bool, rate: float = 0.04) -> float:
    if years <= 0:
        return max(0.0, spot - strike) if call else max(0.0, strike - spot)
    d1 = (math.log(spot / strike) + (rate + vol * vol / 2) * years) / (vol * math.sqrt(years))
    d2 = d1 - vol * math.sqrt(years)
    if call:
        return spot * _norm_cdf(d1) - strike * math.exp(-rate * years) * _norm_cdf(d2)
    return strike * math.exp(-rate * years) * _norm_cdf(-d2) - spot * _norm_cdf(-d1)


class DemoMarket:
    name = "Simulated market (demo)"
    live = False
    VOL = 0.35

    def __init__(self) -> None:
        self._prices: dict[str, tuple[float, float]] = {}  # symbol -> (price, last update time)
        self._lock = threading.Lock()

    def _price(self, symbol: str) -> float:
        with self._lock:
            now = time.time()
            if symbol not in self._prices:
                seed = int(hashlib.md5(symbol.encode()).hexdigest(), 16)
                self._prices[symbol] = (20 + seed % 480 + (seed % 100) / 100, now)
            price, updated = self._prices[symbol]
            minutes = (now - updated) / 60
            if minutes >= 1:  # random walk, ~35% annual vol on trading minutes
                sigma = self.VOL * math.sqrt(minutes / (252 * 390))
                price *= math.exp(random.gauss(0.00002 * minutes, sigma))
                self._prices[symbol] = (price, now)
            return price

    def stock_quotes(self, symbols: list[str]) -> dict[str, dict]:
        out = {}
        for s in symbols:
            s = s.upper()
            p = self._price(s)
            out[s] = {"bid": round(p * 0.9995, 2), "ask": round(p * 1.0005, 2), "last": round(p, 2),
                      "prev_close": None, "time": datetime.now().isoformat()}
        return out

    def option_expirations(self, symbol: str) -> list[str]:
        d = date.today()
        fridays = []
        while len(fridays) < 8:
            d += timedelta(days=1)
            if d.weekday() == 4:
                fridays.append(d.isoformat())
        return fridays

    # a broad mix of stocks and ETFs from every corner of the market, for the simulated scanner
    UNIVERSE = ("AAPL MSFT NVDA AMZN GOOGL META TSLA AMD AVGO NFLX ORCL CRM ADBE INTC QCOM MU PLTR SNOW CRWD NET "
                "SHOP UBER ABNB COIN HOOD SOFI PYPL XYZ JPM BAC WFC GS C XOM CVX OXY SLB CAT DE BA GE LMT RTX "
                "UNH LLY PFE MRNA JNJ ABBV CVS WMT COST TGT HD LOW NKE LULU SBUX MCD DIS ROKU F GM RIVN LCID NIO "
                "MARA RIOT IREN SMCI DELL ARM TSM ASML SPY QQQ IWM DIA SMH XLE XLF XLK GLD SLV TLT ARKK").split()

    def scan_market(self, direction: str = "both", min_move: float = 3.0, min_option_volume: int = 5000,
                    limit: int = 25, sort: str = "move") -> list[dict]:
        rows = []
        day = date.today().isoformat()
        for sym in self.UNIVERSE:
            seed = int(hashlib.md5(f"{sym}|{day}".encode()).hexdigest(), 16)
            change = ((seed % 2001) / 100 - 10) * (0.4 + (seed >> 12) % 60 / 100)   # today's move, about -10%..+10%
            rows.append({"symbol": sym, "name": sym, "last": round(self._price(sym), 2), "change_pct": round(change, 2),
                         "option_volume": 5000 + (seed >> 20) % 400000, "volume": 1_000_000 + (seed >> 30) % 50_000_000,
                         "type": "STOCK"})
        rows = [r for r in rows if r["option_volume"] > min_option_volume]
        return _movers(rows, direction, min_move, limit, sort)

    @staticmethod
    def _step(spot: float) -> float:
        return 1 if spot < 50 else 2.5 if spot < 150 else 5

    def option_contracts(self, symbol: str, expiration: str, option_type: str, spot: float, n: int = 8) -> list[dict]:
        step = self._step(spot)
        center = round(spot / step) * step
        strikes = [center + step * k for k in range(-n - 1, n + 2)]
        kind = "C" if option_type == "call" else "P"
        return _pick_near([{"id": f"DEMO|{symbol.upper()}|{expiration}|{kind}|{s:g}", "symbol": symbol.upper(),
                            "expiration": expiration, "type": option_type, "strike": s, "multiplier": 100.0}
                           for s in strikes if s > 0], spot, n)

    def option_meta(self, contract_id: str) -> dict:
        try:
            _, sym, exp, kind, strike = contract_id.split("|")
            return {"id": contract_id, "symbol": sym, "expiration": exp, "type": "call" if kind == "C" else "put",
                    "strike": float(strike), "multiplier": 100.0}
        except ValueError:
            raise MarketError(f"Unknown option contract {contract_id}.") from None

    def option_quotes(self, ids: list[str]) -> dict[str, dict]:
        out = {}
        for cid in ids:
            m = self.option_meta(cid)
            spot = self._price(m["symbol"])
            expiry = datetime.fromisoformat(m["expiration"] + "T16:00:00")
            years = max(0.0, (expiry - datetime.now()).total_seconds() / (365 * 86400))
            mark = _black_scholes(spot, m["strike"], years, self.VOL, m["type"] == "call")
            out[cid] = {"bid": round(max(0.0, mark * 0.97), 2), "ask": round(mark * 1.03 + 0.01, 2),
                        "mark": round(mark, 2), "delta": None, "iv": self.VOL}
        return out


def build_market() -> RobinhoodMarket | DemoMarket:
    from netguard import user_env   # also reads values saved with setx, from a terminal opened before them
    url = user_env("ROBINHOOD_MCP_URL")
    if url:
        return RobinhoodMarket(url, user_env("ROBINHOOD_MCP_TOKEN") or None)
    return DemoMarket()


if __name__ == "__main__":
    # `python market.py` - connect once (opens the Robinhood login if needed) and print a quote.
    m = build_market()
    print("Source:", m.name)
    print(json.dumps(m.stock_quotes(["SPY", "AAPL"]), indent=1))
