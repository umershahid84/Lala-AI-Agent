"""Lala makes pictures: "draw me a cat astronaut", "make a birthday card for Mum".

Pictures are made online by Pollinations (https://pollinations.ai). With a free API key from
https://enter.pollinations.ai in POLLINATIONS_API_KEY it uses Microsoft MAI-Image 2.7 (with Z-Image Turbo and FLUX as
backups; LALA_IMAGE_MODEL picks another). Without a key it uses their basic free model, which is often busy.
The picture description is sent to their servers. The 🎨 Online pictures switch turns it on and off.

Pictures are saved in data/images/ and shown in the chat with a download link.
"""

from __future__ import annotations

import logging
import random
import re
import time
import uuid
from typing import Any
from urllib.parse import quote

import httpx
from anthropic import beta_tool

from market import DATA_DIR
import netguard

log = logging.getLogger("agent-lala")
IMAGES_DIR = DATA_DIR / "images"
def pollinations_key() -> str:
    return netguard.user_env("POLLINATIONS_API_KEY")
# Microsoft MAI-Image 2.7: free with a key, made for realistic photos (clear faces). If it's down or says
# no, Lala tries Z-Image Turbo, then FLUX schnell.
def online_model() -> str:
    return netguard.user_env("LALA_IMAGE_MODEL", "microsoft/mai-image-2.7")
BACKUP_MODELS = ["zimage", "flux"]
# extra words that help the online models draw clear faces and details
QUALITY = "sharp focus, highly detailed, clear natural faces, realistic eyes, professional quality"
SIZES = {"square": (1024, 1024), "wide": (1344, 768), "tall": (768, 1344)}
NAME_RE = re.compile(r"^[a-f0-9]{32}\.(png|jpg)$")
# Lala never makes sexual or nude pictures, for anyone, with any picture service
SEXUAL_RX = re.compile(r"\b(nude|nudity|naked|topless|bottomless|nsfw|sex|sexual|sexy|erotic\w*|porn\w*|explicit|"
                       r"lingerie|undress\w*|nipples?|genital\w*|penis|vagina|intercourse|orgasm\w*|fetish\w*|bdsm|"
                       r"boudoir|doggy ?style)\b", re.I)

class ImageError(Exception):
    pass


def _fetch(url: str, headers: dict, model: str) -> bytes:
    """One picture request. The service is often busy (503 / 429 / timeouts): try three times, waiting a little
    longer each time. Raises ImageError; .model_problem says another model might still work."""
    last = ""
    for attempt in range(3):
        if attempt:
            time.sleep(4 * attempt)
        try:
            r = httpx.get(url, headers=headers, timeout=httpx.Timeout(180, connect=10), follow_redirects=True)
        except httpx.HTTPError as err:
            last = f"didn't answer ({type(err).__name__})"
            continue
        if r.status_code == 200 and r.headers.get("content-type", "").startswith("image/"):
            return r.content
        if r.status_code in (401, 403):
            raise ImageError("Pollinations didn't accept the API key in POLLINATIONS_API_KEY. Check it at "
                             "enter.pollinations.ai, or remove it to use the basic free model.")
        last = f"said no (error {r.status_code})"
        if r.status_code == 402:
            if not pollinations_key():
                msg = ("Pollinations' free no-key service is turning requests away right now. Try again in a "
                       "minute, or add a free API key from enter.pollinations.ai (POLLINATIONS_API_KEY) for the "
                       "reliable service and much better pictures.")
            else:
                msg = f"Your Pollinations account has no credit left for the {model} model right now."
            err = ImageError(msg)
            err.model_problem = True
            raise err
        if r.status_code not in (429, 500, 502, 503, 504):
            break
    err = ImageError(f"The online picture service {last}, even after a few tries. It's probably busy: try again "
                     "in a minute.")
    err.model_problem = True
    raise err


_last_model = [""]   # which online model made the last picture (shown on the picture card)


def _online(prompt: str, w: int, h: int) -> bytes:
    if not netguard.pictures_allowed():
        raise ImageError("Online pictures are switched off, so I can't make pictures online. Tick 🎨 Online pictures "
                         "at the top to turn them on.")
    text = quote(f"{prompt[:850]}, {QUALITY}")
    seed = random.randint(1, 10**9)
    key, chosen = pollinations_key(), online_model()
    if not key:
        _last_model[0] = "basic (no key)"
        return _fetch(f"https://image.pollinations.ai/prompt/{text}?width={w}&height={h}&nologo=true&safe=true"
                      f"&seed={seed}", {}, "basic")
    # the better models need a (free) account key; if the chosen model is down or says no, try the backups
    headers = {"Authorization": f"Bearer {key}"}
    err: ImageError | None = None
    for model in dict.fromkeys([chosen, *BACKUP_MODELS]):
        url = (f"https://gen.pollinations.ai/image/{text}?model={quote(model)}"
               f"&width={w}&height={h}&nologo=true&safe=true&seed={seed}")
        try:
            data = _fetch(url, headers, model)
            _last_model[0] = model
            if model != chosen:
                log.info("Pictures: %s didn't work, made it with %s instead", chosen, model)
            return data
        except ImageError as e:
            if not getattr(e, "model_problem", False):
                raise
            err = e
    raise err


def create(prompt: str, size: str = "square") -> dict[str, Any]:
    prompt = " ".join(prompt.split())
    if not prompt:
        raise ImageError("Describe the picture first.")
    w, h = SIZES.get(size, SIZES["square"])
    if SEXUAL_RX.search(prompt):
        raise ImageError("Lala doesn't make sexual or nude pictures. Tell the user that in one sentence; don't retry.")
    data = _online(prompt, w, h)
    ext = "png" if data[:4] == b"\x89PNG" else "jpg"
    IMAGES_DIR.mkdir(parents=True, exist_ok=True)
    name = f"{uuid.uuid4().hex}.{ext}"
    (IMAGES_DIR / name).write_bytes(data)
    return {"url": f"/api/images/{name}", "name": name, "backend": "online", "prompt": prompt, "size": size,
            "model": _last_model[0]}


SAFE_RULES = """Never make sexual or nude images, or pictures of real private people."""


def make_image_tools(emit) -> list[Any]:
    @beta_tool
    def create_image(description: str, shape: str = "square") -> str:
        """Make a picture (illustration, photo-style image, poster, card, logo idea, wallpaper...) and show it
        to the user in the chat. Use it whenever they ask you to draw, create, generate or design an image.
        Write a rich English description: subject, setting, style (e.g. "watercolour", "3D render",
        "photo"), colours, mood, lighting. Get cultural details right (e.g. a Pakistani shadi: bride in a red
        lehenga or gharara with gold jewellery and mehndi, groom in a sherwani with a sehra, not a sari).
        For people, ask for a clear view of their faces. {rules}
        Never make anything meant to fool people into thinking it's real (fake news, fake documents).
        Pictures can't reliably contain exact text.

        Args:
            description: The full picture description in English.
            shape: "square", "wide" (landscape / wallpaper) or "tall" (portrait / phone wallpaper).
        """
        try:
            img = create(description, shape if shape in SIZES else "square")
        except ImageError as err:
            return f"Error: {err}"
        emit({"type": "image", **img})
        return ("The picture was made and is now shown in the chat (with a download link). Tell the user "
                "it's ready in a sentence; don't describe it at length or paste a link.")

    create_image.description = create_image.description.replace("{rules}", SAFE_RULES)
    return [create_image]


def status() -> dict[str, Any]:
    return {"online_allowed": netguard.pictures_allowed(),
            "online_model": online_model() if pollinations_key() else "basic (no key)"}
