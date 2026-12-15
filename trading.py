"""Lala's paper trading account.

Rules:
* Every calendar month (US Eastern time) starts with exactly $1,000 of paper cash.
* When a new month begins, everything still open is closed at its last known price,
  the month's result is archived, and the account resets to $1,000.
* Yearly view: total invested = $1,000 x months traded; total P&L = sum of monthly P&L.
* Stocks: fractional shares, bought at the ask and sold at the bid.
* Options: long calls/puts only (no naked selling, no margin), at most 50% of the month's
  starting cash in option premium at any time. Only out-of-the-money (OTM) contracts can be
  bought: calls with a strike above the stock price, puts with a strike below it.
  Expired contracts settle at intrinsic value.
"""

from __future__ import annotations

import json

import textio
import threading
import uuid
from datetime import date, datetime, time as dtime
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from anthropic import beta_tool
from anthropic.lib.tools import ToolError

from market import DATA_DIR, MarketError, is_otm

START_CASH = 1000.0
OPTION_BUDGET = 0.5  # max share of the monthly $1,000 held in option premium
ET = ZoneInfo("America/New_York")
LEDGER = DATA_DIR / "lala_ledger.json"


def now_et() -> datetime:
    return datetime.now(ET)


def month_key(d: datetime | None = None) -> str:
    return (d or now_et()).strftime("%Y-%m")


def market_open(d: datetime | None = None) -> bool:
    d = d or now_et()
    return d.weekday() < 5 and dtime(9, 30) <= d.time() < dtime(16, 0)


def days_left_in_month(d: datetime | None = None) -> int:
    d = (d or now_et()).date()
    nxt = date(d.year + (d.month == 12), d.month % 12 + 1, 1)
    return (nxt - d).days


def _money(x: float) -> float:
    return round(x + 0.0, 2)


class PaperAccount:
    def __init__(self, path: Path = LEDGER) -> None:
        self.path = path
        self.lock = threading.RLock()
        self.data = self._load()

    # -- persistence --------------------------------------------------------
    def _fresh_month(self, key: str) -> dict:
        return {"month": key, "cash": START_CASH, "positions": {}, "trades": [], "equity_curve": [],
                "realized": 0.0}

    def _load(self) -> dict:
        try:
            data = json.loads(textio.read_text(self.path))
        except (OSError, ValueError):
            data = {}
        data.setdefault("current", self._fresh_month(month_key()))
        data.setdefault("history", [])
        data.setdefault("journal", [])
        data.setdefault("settings", {"auto": False, "interval_min": 60, "effort": "medium"})
        return data

    def save(self) -> None:
        with self.lock:
            DATA_DIR.mkdir(exist_ok=True)
            tmp = self.path.with_suffix(".tmp")
            textio.write_text(tmp, json.dumps(self.data, indent=1))
            tmp.replace(self.path)

    @property
    def cur(self) -> dict:
        return self.data["current"]

    @property
    def settings(self) -> dict:
        return self.data["settings"]

    # -- valuation ----------------------------------------------------------
    @staticmethod
    def _value(pos: dict) -> float:
        return pos["qty"] * pos["mark"] * pos.get("multiplier", 1)

    def equity(self) -> float:
        return self.cur["cash"] + sum(self._value(p) for p in self.cur["positions"].values())

    def option_exposure(self) -> float:
        return sum(p["qty"] * p["avg_cost"] * p["multiplier"]
                   for p in self.cur["positions"].values() if p["kind"] == "option")

    def mark_to_market(self, market: Any, record: bool = True) -> None:
        """Refresh every position's price from the market."""
        with self.lock:
            pos = self.cur["positions"]
            stocks = [p["symbol"] for p in pos.values() if p["kind"] == "stock"]
            options = [p["contract_id"] for p in pos.values() if p["kind"] == "option"]
            if stocks:
                quotes = market.stock_quotes(stocks)
                for p in pos.values():
                    if p["kind"] == "stock" and p["symbol"] in quotes:
                        p["mark"] = quotes[p["symbol"]]["last"]
            if options:
                quotes = market.option_quotes(options)
                for p in pos.values():
                    q = quotes.get(p.get("contract_id"))
                    if q:
                        p["mark"] = q["mark"] or q["bid"]
            self.settle_expired(market)
            if record:
                curve = self.cur["equity_curve"]
                curve.append({"t": now_et().isoformat(timespec="minutes"), "equity": _money(self.equity())})
                del curve[:-1500]
            self.save()

    def settle_expired(self, market: Any) -> list[str]:
        """Cash-settle options past their expiration date at intrinsic value."""
        today = now_et().date().isoformat()
        notes = []
        for key, p in list(self.cur["positions"].items()):
            if p["kind"] != "option" or p["expiration"] >= today:
                continue
            try:
                spot = market.stock_quotes([p["symbol"]])[p["symbol"]]["last"]
            except (MarketError, KeyError):
                continue  # try again on the next refresh rather than settle at a made-up price
            intrinsic = max(0.0, spot - p["strike"]) if p["type"] == "call" else max(0.0, p["strike"] - spot)
            self._close(key, p["qty"], intrinsic, reason="expired")
            notes.append(f"{p['label']} expired worth ${intrinsic:.2f}/share")
        return notes

    # -- month rollover -----------------------------------------------------
    def ensure_month(self) -> dict | None:
        """If a new month started, close everything at last marks, archive, and reset to $1,000."""
        with self.lock:
            key = month_key()
            if self.cur["month"] == key:
                return None
            for k, p in list(self.cur["positions"].items()):
                self._close(k, p["qty"], p["mark"], reason="month-end close")
            summary = self._month_summary(self.cur)
            self.data["history"].append(summary)
            self.data["current"] = self._fresh_month(key)
            self.add_journal(f"🗓️ {summary['month']} closed at ${summary['end_value']:.2f} "
                             f"({'+' if summary['pnl'] >= 0 else ''}{summary['pnl']:.2f}). "
                             f"Fresh $1,000 for {key}!")
            self.save()
            return summary

    @staticmethod
    def _month_summary(m: dict, live_equity: float | None = None) -> dict:
        end = live_equity if live_equity is not None else m["cash"]
        closes = [t for t in m["trades"] if t["side"] == "sell"]
        return {
            "month": m["month"], "start_value": START_CASH, "end_value": _money(end),
            "pnl": _money(end - START_CASH), "return_pct": round((end - START_CASH) / START_CASH * 100, 2),
            "trades": len(m["trades"]), "wins": sum(t.get("realized", 0) > 0 for t in closes),
            "losses": sum(t.get("realized", 0) < 0 for t in closes),
        }

    # -- trading ------------------------------------------------------------
    def _record(self, side: str, label: str, qty: float, price: float, mult: float, realized: float | None = None,
                reason: str = "") -> dict:
        trade = {"id": uuid.uuid4().hex[:8], "time": now_et().isoformat(timespec="seconds"), "side": side,
                 "label": label, "qty": round(qty, 6), "price": round(price, 4),
                 "amount": _money(qty * price * mult), "market_open": market_open()}
        if realized is not None:
            trade["realized"] = _money(realized)
        if reason:
            trade["reason"] = reason
        self.cur["trades"].append(trade)
        return trade

    def _close(self, key: str, qty: float, price: float, reason: str = "") -> dict:
        p = self.cur["positions"][key]
        qty = min(qty, p["qty"])
        mult = p.get("multiplier", 1)
        proceeds = qty * price * mult
        realized = (price - p["avg_cost"]) * qty * mult
        self.cur["cash"] += proceeds
        self.cur["realized"] += realized
        p["qty"] -= qty
        if p["qty"] <= 1e-9:
            del self.cur["positions"][key]
        return self._record("sell", p["label"], qty, price, mult, realized, reason)

    def _open(self, key: str, base: dict, qty: float, price: float) -> dict:
        mult = base.get("multiplier", 1)
        cost = qty * price * mult
        if cost > self.cur["cash"] + 1e-6:
            raise MarketError(f"Not enough cash: need ${cost:.2f}, have ${self.cur['cash']:.2f}.")
        p = self.cur["positions"].get(key)
        if p:
            p["avg_cost"] = (p["avg_cost"] * p["qty"] + price * qty) / (p["qty"] + qty)
            p["qty"] += qty
        else:
            self.cur["positions"][key] = p = {**base, "qty": qty, "avg_cost": price, "mark": price,
                                              "opened": now_et().isoformat(timespec="minutes")}
        self.cur["cash"] -= cost
        return self._record("buy", p["label"], qty, price, mult)

    def buy_stock(self, market: Any, symbol: str, dollars: float) -> dict:
        with self.lock:
            symbol = symbol.upper().strip()
            q = market.stock_quotes([symbol]).get(symbol)
            if not q or q["ask"] <= 0:
                raise MarketError(f"No quote for {symbol}.")
            dollars = min(dollars, self.cur["cash"])
            if dollars < 1:
                raise MarketError("Buy at least $1.")
            qty = round(dollars / q["ask"], 6)
            t = self._open(f"S:{symbol}", {"kind": "stock", "symbol": symbol, "label": symbol, "multiplier": 1},
                           qty, q["ask"])
            self.save()
            return t

    def sell_stock(self, market: Any, symbol: str, shares: float | None = None) -> dict:
        with self.lock:
            symbol = symbol.upper().strip()
            key = f"S:{symbol}"
            if key not in self.cur["positions"]:
                raise MarketError(f"You don't own {symbol}.")
            q = market.stock_quotes([symbol]).get(symbol)
            if not q:
                raise MarketError(f"No quote for {symbol}.")
            qty = self.cur["positions"][key]["qty"] if not shares or shares <= 0 else shares
            t = self._close(key, qty, q["bid"])
            self.save()
            return t

    def buy_option(self, market: Any, contract_id: str, contracts: int) -> dict:
        with self.lock:
            if contracts < 1:
                raise MarketError("Buy at least 1 contract.")
            meta = market.option_meta(contract_id)
            if meta["expiration"] < now_et().date().isoformat():
                raise MarketError("That contract has expired.")
            spot = market.stock_quotes([meta["symbol"]]).get(meta["symbol"], {}).get("last", 0)
            if not spot:
                raise MarketError(f"No stock price for {meta['symbol']} right now, so I can't check the strike.")
            if not is_otm(meta["type"], meta["strike"], spot):
                side = "above" if meta["type"] == "call" else "below"
                raise MarketError(f"Only out-of-the-money options are allowed: this {meta['type']}'s strike "
                                  f"${meta['strike']:g} is not {side} the stock price ${spot:.2f}. "
                                  f"Pick a {meta['type']} with a strike {side} ${spot:.2f}.")
            q = market.option_quotes([contract_id]).get(contract_id)
            if not q or q["ask"] <= 0:
                raise MarketError("No ask price for that contract right now.")
            cost = q["ask"] * meta["multiplier"] * contracts
            budget = START_CASH * OPTION_BUDGET - self.option_exposure()
            if cost > budget + 1e-6:
                raise MarketError(f"Option budget exceeded: this costs ${cost:.2f} but only ${max(budget, 0):.2f} "
                                  f"of the ${START_CASH * OPTION_BUDGET:.0f} monthly option budget is left.")
            label = f"{meta['symbol']} {meta['expiration']} ${meta['strike']:g} {meta['type'].upper()}"
            t = self._open(f"O:{contract_id}", {"kind": "option", "contract_id": contract_id, "label": label,
                                                 **{k: meta[k] for k in ("symbol", "expiration", "type", "strike",
                                                                         "multiplier")}},
                           contracts, q["ask"])
            self.save()
            return t

    def sell_option(self, market: Any, contract_id: str, contracts: int | None = None) -> dict:
        with self.lock:
            key = f"O:{contract_id}"
            if key not in self.cur["positions"]:
                raise MarketError("You don't hold that contract.")
            q = market.option_quotes([contract_id]).get(contract_id) or {}
            price = q.get("bid") or q.get("mark") or 0.0
            qty = self.cur["positions"][key]["qty"] if not contracts or contracts <= 0 else contracts
            t = self._close(key, qty, price)
            self.save()
            return t

    # -- journal / reporting ------------------------------------------------
    def add_journal(self, text: str, source: str = "lala") -> None:
        with self.lock:
            self.data["journal"].append({"time": now_et().isoformat(timespec="minutes"), "text": text[:2000],
                                         "source": source})
            del self.data["journal"][:-60]
            self.save()

    def positions_view(self) -> list[dict]:
        out = []
        for p in self.cur["positions"].values():
            mult = p.get("multiplier", 1)
            cost = p["qty"] * p["avg_cost"] * mult
            value = self._value(p)
            out.append({"label": p["label"], "kind": p["kind"], "qty": round(p["qty"], 4),
                        "avg_cost": round(p["avg_cost"], 4), "mark": round(p["mark"], 4),
                        "value": _money(value), "pnl": _money(value - cost),
                        "pnl_pct": round((value - cost) / cost * 100, 2) if cost else 0.0,
                        "contract_id": p.get("contract_id"), "symbol": p["symbol"],
                        "expiration": p.get("expiration")})
        return sorted(out, key=lambda x: -x["value"])

    def year_view(self, year: str) -> dict:
        months = [m for m in self.data["history"] if m["month"].startswith(year)]
        live = None
        if self.cur["month"].startswith(year):
            live = {**self._month_summary(self.cur, self.equity()), "live": True}
            months = months + [live]
        invested = START_CASH * len(months)
        pnl = sum(m["pnl"] for m in months)
        return {
            "year": year, "months": months, "months_traded": len(months), "total_invested": _money(invested),
            "total_pnl": _money(pnl), "return_pct": round(pnl / invested * 100, 2) if invested else 0.0,
            "ending_total": _money(invested + pnl),
            "best": max(months, key=lambda m: m["pnl"])["month"] if months else None,
            "worst": min(months, key=lambda m: m["pnl"])["month"] if months else None,
        }

    def snapshot(self, market: Any) -> dict:
        with self.lock:
            eq = self.equity()
            years = sorted({m["month"][:4] for m in self.data["history"]} | {self.cur["month"][:4]}, reverse=True)
            return {
                "month": self.cur["month"], "cash": _money(self.cur["cash"]), "equity": _money(eq),
                "pnl": _money(eq - START_CASH), "return_pct": round((eq - START_CASH) / START_CASH * 100, 2),
                "realized": _money(self.cur["realized"]), "positions": self.positions_view(),
                "trades": self.cur["trades"][-40:][::-1], "equity_curve": self.cur["equity_curve"][-400:],
                "journal": self.data["journal"][-15:][::-1], "years": years,
                "year": self.year_view(years[0]), "settings": self.settings,
                "market": {"source": market.name, "live": market.live, "open": market_open(),
                           "days_left": days_left_in_month()},
                "option_budget_left": _money(START_CASH * OPTION_BUDGET - self.option_exposure()),
            }


# ---------------------------------------------------------------------------
# Lala's trading tools
# ---------------------------------------------------------------------------
TRADING_INSTRUCTIONS = """
## Your job: the paper trading account
You manage a PAPER trading account for the user. It is simulated money with real market prices,
never real orders. Rules (the tools enforce them):
- Every calendar month starts with $1,000. At month end every open position is closed and the account
  resets to $1,000. Your goal is to finish each month above $1,000. The user tracks the whole year.
- Stocks: buy by dollar amount (fractional shares), filled at the ask; sells fill at the bid.
- Options: long calls and puts only, at most $500 of premium held at a time. Contracts are 100 shares.
  OUT-OF-THE-MONEY ONLY: calls with a strike above the stock price, puts with a strike below it.
  find_options only lists OTM strikes and buy_option refuses anything in the money.
  Close options before they expire; expired contracts settle at intrinsic value.

How to run a trading session:
1. Call get_account first. Look at what you hold, the cash, and the days left in the month.
2. Look at the WHOLE market, not a fixed list of favourites: call scan_market to see today's biggest
   movers (up and down) that have busy options, then pick the best setups from what it finds.
   Big names like SPY or NVDA are fine only when they really are the best idea today.
   Check prices with get_stock_quotes, and find_options for the option idea (calls for a stock you
   expect to rise, puts for one you expect to fall).
3. Decide: hold, take profits, cut losers, or open new positions. Doing nothing is fine.
4. Keep risk sensible: usually 3-6 positions, no single stock above ~40% of equity, cut a loss
   around -15% (stocks) or -40% (options) unless you have a strong reason. In the last 2 trading
   days of the month, wind down options and avoid new risky bets.
5. Finish with write_journal: 2-4 sentences on what you did and why, in your own voice.
When the market is closed, fills use the last available prices; prefer to wait unless the user asks.
""".strip()


def make_trading_tools(account: PaperAccount, market: Any, emit) -> list[Any]:
    def guard(fn):
        try:
            return fn()
        except MarketError as err:
            raise ToolError(str(err)) from err  # comes back to Claude with is_error: true

    def after_trade(trade: dict) -> str:
        emit({"type": "trade", "trade": trade})
        emit({"type": "account"})
        verb = "Bought" if trade["side"] == "buy" else "Sold"
        extra = f", realized P&L ${trade['realized']:+.2f}" if "realized" in trade else ""
        return (f"{verb} {trade['qty']:g} {trade['label']} @ ${trade['price']:.2f} "
                f"(${trade['amount']:.2f}{extra}). Cash now ${account.cur['cash']:.2f}.")

    @beta_tool
    def get_account() -> str:
        """See the paper account: cash, positions with live P&L, equity, month and days left."""
        def run():
            account.mark_to_market(market, record=False)
            s = account.snapshot(market)
            lines = [f"Month {s['month']} | equity ${s['equity']:.2f} (P&L {s['pnl']:+.2f}, {s['return_pct']:+.2f}%)"
                     f" | cash ${s['cash']:.2f} | option budget left ${s['option_budget_left']:.2f}",
                     f"Market {'OPEN' if s['market']['open'] else 'CLOSED'} | {s['market']['days_left']} day(s) "
                     f"left in month | data: {s['market']['source']}"]
            for p in s["positions"] or []:
                ident = f" id={p['contract_id']}" if p["contract_id"] else ""
                lines.append(f"- {p['label']}{ident}: qty {p['qty']} avg ${p['avg_cost']} mark ${p['mark']} "
                             f"value ${p['value']} P&L {p['pnl']:+.2f} ({p['pnl_pct']:+.1f}%)")
            if not s["positions"]:
                lines.append("- no open positions")
            return "\n".join(lines)
        return guard(run)

    @beta_tool
    def get_stock_quotes(symbols: list[str]) -> str:
        """Get live bid/ask/last prices for up to 20 US stocks or ETFs.

        Args:
            symbols: Ticker symbols, e.g. from scan_market.
        """
        def run():
            quotes = market.stock_quotes(symbols[:20])
            if not quotes:
                return "No quotes found."
            rows = []
            for sym, q in quotes.items():
                chg = f" ({(q['last'] / q['prev_close'] - 1) * 100:+.2f}% today)" if q.get("prev_close") else ""
                rows.append(f"{sym}: last ${q['last']:.2f}{chg} bid ${q['bid']:.2f} ask ${q['ask']:.2f}")
            return "\n".join(rows)
        return guard(run)

    @beta_tool
    def find_options(symbol: str, option_type: str, expiration: str = "") -> str:
        """Find option contracts. Without an expiration it lists the available expiration dates; with one,
        it lists the out-of-the-money contracts nearest the current price (calls: strikes above it,
        puts: strikes below it) with live quotes and contract ids. Only OTM contracts can be bought.

        Args:
            symbol: Underlying ticker, e.g. one found with scan_market.
            option_type: "call" or "put".
            expiration: Expiration date YYYY-MM-DD from the list, or empty to get the list.
        """
        def run():
            sym = symbol.upper()
            if option_type not in ("call", "put"):
                return "option_type must be 'call' or 'put'."
            exps = market.option_expirations(sym)
            if not expiration:
                return f"{sym} expirations: " + ", ".join(exps[:12])
            if expiration not in exps:
                return f"{expiration} is not available. Choose from: " + ", ".join(exps[:12])
            spot = market.stock_quotes([sym])[sym]["last"]
            contracts = market.option_contracts(sym, expiration, option_type, spot)
            quotes = market.option_quotes([c["id"] for c in contracts])
            if not contracts:
                return f"No out-of-the-money {option_type}s found for {sym} on {expiration}."
            rows = [f"{sym} spot ${spot:.2f}, out-of-the-money {option_type}s expiring {expiration} (cost = ask x 100):"]
            for c in contracts:
                q = quotes.get(c["id"], {})
                delta = f" delta {q['delta']:.2f}" if q.get("delta") else ""
                rows.append(f"- strike ${c['strike']:g}: bid ${q.get('bid', 0):.2f} ask ${q.get('ask', 0):.2f}"
                            f"{delta} id={c['id']}")
            return "\n".join(rows)
        return guard(run)

    @beta_tool
    def scan_market(direction: str = "both", min_move_pct: float = 3, sort_by: str = "move", limit: int = 25) -> str:
        """Scan the whole US market (every stock and ETF) for today's best trading candidates: the biggest
        movers that also have busy options trading. Use this to find ideas instead of a fixed list of tickers.

        Args:
            direction: "up" (gainers, call ideas), "down" (losers, put ideas) or "both".
            min_move_pct: Smallest move today in percent, e.g. 3 for +/-3% or more.
            sort_by: "move" (biggest % move first) or "options_volume" (most options traded first).
            limit: How many results to show (max 40).
        """
        def run():
            rows = market.scan_market(direction if direction in ("up", "down") else "both", float(min_move_pct),
                                      limit=max(1, min(int(limit), 40)),
                                      sort="options_volume" if sort_by == "options_volume" else "move")
            if not rows:
                return "Nothing matches right now. Try a smaller min_move_pct."
            head = f"Market scan ({market.name}): {len(rows)} movers with busy options, {direction}, >= {min_move_pct:g}%:"
            return "\n".join([head] + [
                f"- {r['symbol']} ({r['name']}): ${r['last']:.2f} {r['change_pct']:+.1f}% today, "
                f"options volume {r['option_volume']:,}" for r in rows])
        return guard(run)

    @beta_tool
    def buy_stock(symbol: str, dollars: float) -> str:
        """Buy a stock with a dollar amount (fractional shares) in the paper account.

        Args:
            symbol: Ticker symbol.
            dollars: How many dollars to spend.
        """
        return guard(lambda: after_trade(account.buy_stock(market, symbol, dollars)))

    @beta_tool
    def sell_stock(symbol: str, shares: float = 0) -> str:
        """Sell shares of a stock you hold in the paper account.

        Args:
            symbol: Ticker symbol.
            shares: How many shares to sell; 0 sells the whole position.
        """
        return guard(lambda: after_trade(account.sell_stock(market, symbol, shares)))

    @beta_tool
    def buy_option(contract_id: str, contracts: int = 1) -> str:
        """Buy (open) call or put contracts in the paper account. Get the contract id from find_options.

        Args:
            contract_id: The contract id from find_options.
            contracts: Number of contracts (each covers 100 shares).
        """
        return guard(lambda: after_trade(account.buy_option(market, contract_id, contracts)))

    @beta_tool
    def sell_option(contract_id: str, contracts: int = 0) -> str:
        """Sell (close) option contracts you hold in the paper account.

        Args:
            contract_id: The contract id shown by get_account.
            contracts: Number of contracts to sell; 0 sells all of them.
        """
        return guard(lambda: after_trade(account.sell_option(market, contract_id, contracts)))

    @beta_tool
    def write_journal(entry: str) -> str:
        """Write an entry in your trading journal, which the user reads on the trading desk.

        Args:
            entry: 2-4 sentences on what you did this session and why.
        """
        account.add_journal(entry)
        emit({"type": "account"})
        return "Journal entry saved."

    @beta_tool
    def get_year_report() -> str:
        """Get this year's results month by month: total invested, total P&L and return."""
        y = account.year_view(month_key()[:4])
        rows = [f"{y['year']}: {y['months_traded']} month(s), invested ${y['total_invested']:.0f}, "
                f"total P&L {y['total_pnl']:+.2f} ({y['return_pct']:+.2f}%)"]
        rows += [f"- {m['month']}{' (in progress)' if m.get('live') else ''}: end ${m['end_value']:.2f}, "
                 f"P&L {m['pnl']:+.2f}, {m['trades']} trades" for m in y["months"]]
        return "\n".join(rows)

    return [get_account, scan_market, get_stock_quotes, find_options, buy_stock, sell_stock, buy_option, sell_option,
            write_journal, get_year_report]
