"""Free web search through DuckDuckGo (no account, no key), and reading a web page's text.

Uses the `ddgs` package (pip install ddgs). Both tools respect the 🌐 Allow internet switch (netguard.py).
DuckDuckGo sometimes turns away bursts of searches; Lala then says so instead of guessing.
"""

from __future__ import annotations

import html
import ipaddress
import re
import socket
from typing import Any
from urllib.parse import urlparse

import httpx
from anthropic import beta_tool

import netguard

MAX_PAGE = 2_000_000


class WebError(Exception):
    pass


def search(query: str, k: int = 5) -> list[dict[str, str]]:
    if not netguard.allowed():
        raise WebError(netguard.off_message("search the web"))
    try:
        from ddgs import DDGS
    except ImportError:
        raise WebError("Web search needs the ddgs package: pip install ddgs") from None
    try:
        rows = DDGS().text(query, max_results=k, backend="duckduckgo", safesearch="moderate") or []
    except Exception as err:   # "no results", rate limits, network problems
        text = str(err)
        if "no results" in text.lower():
            return []
        raise WebError(f"DuckDuckGo didn't answer ({type(err).__name__}). Try again in a minute.") from None
    return [{"title": r.get("title", ""), "url": r.get("href", ""), "snippet": r.get("body", "")} for r in rows]


def _public(url: str) -> bool:
    """Only public web addresses: never this PC or the home network (Ollama, routers, printers...)."""
    host = urlparse(url).hostname
    if not host:
        return False
    try:
        infos = socket.getaddrinfo(host, None)
    except OSError:
        return False
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            return False
    return True


def page_text(html_text: str) -> tuple[str, str]:
    title = re.search(r"(?is)<title[^>]*>(.*?)</title>", html_text)
    body = re.sub(r"(?is)<(script|style|noscript|svg|nav|footer|header|form|aside)[^>]*>.*?</\1>", " ", html_text)
    body = re.sub(r"(?i)<(br|/p|/div|/li|/h\d|/tr|/section|/article)[^>]*>", "\n", body)
    text = html.unescape(re.sub(r"<[^>]+>", " ", body))
    lines = [" ".join(line.split()) for line in text.splitlines()]
    text = "\n".join(line for line in lines if len(line) > 30)
    return (html.unescape(title.group(1)).strip() if title else ""), text


def read_page(url: str, chars: int = 6000) -> str:
    if not netguard.allowed():
        raise WebError(netguard.off_message("open web pages"))
    if not re.match(r"^https?://", url, re.I):
        raise WebError("Only http(s) web addresses can be opened.")
    if not _public(url):
        raise WebError("That address isn't a public web page.")
    try:
        with httpx.stream("GET", url, follow_redirects=True, timeout=20,
                          headers={"User-Agent": "LalaAgent/1.0 (personal assistant)"}) as r:
            if not _public(str(r.url)):
                raise WebError("That page redirects somewhere that isn't public.")
            if r.status_code >= 400:
                raise WebError(f"The page answered with error {r.status_code}.")
            kind = r.headers.get("content-type", "")
            if "html" not in kind and "text" not in kind:
                raise WebError(f"That isn't a web page I can read ({kind or 'unknown type'}).")
            data = b""
            for chunk in r.iter_bytes():
                data += chunk
                if len(data) > MAX_PAGE:
                    break
    except httpx.HTTPError as err:
        raise WebError(f"Couldn't open the page ({type(err).__name__}).") from None
    title, text = page_text(data.decode(r.encoding or "utf-8", "replace"))
    return f"[{title or url}]\n{text[:chars]}" + ("\n[... cut]" if len(text) > chars else "")


def make_web_tools(emit) -> list[Any]:
    @beta_tool
    def search_web(query: str) -> str:
        """Search the web with DuckDuckGo for current information: news, today's events, recent releases,
        prices, opening times, sports results, anything that changes or that you don't know.

        Args:
            query: A short search query, e.g. "Pakistan cricket score today".
        """
        try:
            hits = search(query)
        except WebError as err:
            return f"Error: {err}"
        emit({"type": "library_search", "query": f"web: {query}", "files": [h["title"] for h in hits]})
        if not hits:
            return "DuckDuckGo found nothing for that. Try different words, or say you couldn't find it."
        return "\n\n".join(f"[{h['title']}]({h['url']})\n{h['snippet']}" for h in hits)

    @beta_tool
    def read_web_page(url: str) -> str:
        """Read the text of a web page (e.g. one found with search_web) to get details the search snippet
        didn't show.

        Args:
            url: The page's full address, starting with https://
        """
        try:
            return read_page(url)
        except WebError as err:
            return f"Error: {err}"

    return [search_web, read_web_page]
