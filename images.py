"""Lala makes pictures: "draw me a cat astronaut", "make a birthday card for Mum".

Where the picture is made (LALA_IMAGE_BACKEND, default "auto"):
    local   your own Stable Diffusion running on this PC: Stable Diffusion WebUI Forge, AUTOMATIC1111 or
            SD.Next started with the --api flag (LALA_SD_URL, default http://127.0.0.1:7860). Free, private,
            needs a graphics card.
    online  Pollinations (https://pollinations.ai). Without a key it uses their basic free model (soft,
            blurry faces) and is often busy. With a free API key from https://enter.pollinations.ai in
            POLLINATIONS_API_KEY it uses a much better model (Microsoft MAI-Image 2.7, with Z-Image Turbo and FLUX
            as backups; LALA_IMAGE_MODEL picks another).
            The picture description is sent to their servers.
    auto    local when it's running, otherwise online (set LALA_IMAGE_ONLINE=0 to never go online)
    off     no pictures

Pictures are saved in data/images/ and shown in the chat with a download link.
"""

from __future__ import annotations

import base64
import logging
import os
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
BACKEND = os.environ.get("LALA_IMAGE_BACKEND", "auto").strip().lower()
SD_URL = os.environ.get("LALA_SD_URL", "http://127.0.0.1:7860").rstrip("/")
ONLINE_OK = os.environ.get("LALA_IMAGE_ONLINE", "1") != "0"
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
NEGATIVE = "blurry, low quality, deformed, extra fingers, watermark, text artifacts, nsfw, nude"
ADULT_NEGATIVE = ("blurry, low quality, deformed, extra fingers, watermark, text artifacts, child, children, teen, "
                  "teenager, underage, young-looking, childlike, petite childlike body, school uniform")

# Adult (nude / sexual) pictures: off unless the owner sets LALA_ADULT_IMAGES=1, only for profiles that confirmed
# they're 18+, and only on the local Stable Diffusion (never sent online). Hard lines no setting changes:
SEXUAL_RX = re.compile(r"\b(nude|nudity|naked|topless|bottomless|nsfw|sex|sexual|sexy|erotic\w*|porn\w*|explicit|"
                       r"lingerie|undress\w*|nipples?|breasts?|genital\w*|penis|vagina|intercourse|orgasm\w*|"
                       r"fetish\w*|bdsm|seductive|sensual|boudoir|strip\w*|bikini)\b", re.I)
MINOR_RX = re.compile(r"\b(child\w*|kids?|teen\w*|underage|minors?|preteen|toddler|baby|babies|infant|schoolgirls?|"
                      r"schoolboys?|school ?uniform|loli\w*|shota|young[- ]looking|little (girl|boy)|"
                      r"(1[0-7]|[1-9])[- ]?(year|yr)s?[- ]?old|middle school|high ?school|daughter|son|niece|nephew|"
                      r"student)\b", re.I)
REAL_RX = re.compile(r"\b(celebrit\w*|deepfake|famous|actress|actor|singer|influencer|streamer|politician|"
                     r"my (ex|wife|girlfriend|boyfriend|husband|crush|co-?worker|colleague|boss|neighbou?r|classmate|"
                     r"friend|teacher|sister|brother|cousin|mother|mom|mum)|look\w* like|resembl\w*|photo of me|"
                     r"of this (person|woman|man))\b|non-?consensual|unconscious|asleep|drugged|forced|rape", re.I)


def adult_images_on() -> bool:
    return netguard.user_env("LALA_ADULT_IMAGES") == "1"


def adult_allowed(adult_profile: bool | None) -> bool:
    return adult_images_on() and adult_profile is True

_sd_seen = (0.0, False)


class ImageError(Exception):
    pass


def local_running() -> bool:
    global _sd_seen
    if time.time() - _sd_seen[0] < 30:
        return _sd_seen[1]
    try:
        ok = httpx.get(f"{SD_URL}/sdapi/v1/options", timeout=1.5).status_code == 200
    except httpx.HTTPError:
        ok = False
    _sd_seen = (time.time(), ok)
    return ok


def backend() -> str:
    if BACKEND in ("local", "online", "off"):
        return BACKEND
    if local_running():
        return "local"
    return "online" if ONLINE_OK else "off"


def _local(prompt: str, w: int, h: int, negative: str = NEGATIVE) -> bytes:
    # Full-size pictures are slow on small cards and on computers without one: LALA_SD_SMALL=1 makes them
    # 512 pixels on the long side (what SD 1.5 models are made for). Fast "LCM" / "turbo" / "hyper" models
    # want few steps and a low CFG, e.g. LALA_SD_STEPS=6 and LALA_SD_CFG=1.5.
    scale = 512 / max(w, h) if os.environ.get("LALA_SD_SMALL") == "1" else 1
    body = {"prompt": prompt, "negative_prompt": negative, "steps": int(os.environ.get("LALA_SD_STEPS", "25")),
            "width": int(w * scale) // 64 * 64, "height": int(h * scale) // 64 * 64,
            "cfg_scale": float(os.environ.get("LALA_SD_CFG", "6"))}
    try:
        r = httpx.post(f"{SD_URL}/sdapi/v1/txt2img", json=body, timeout=httpx.Timeout(600, connect=3))
        r.raise_for_status()
        return base64.b64decode(r.json()["images"][0].split(",", 1)[-1])
    except (httpx.HTTPError, KeyError, IndexError, ValueError) as err:
        raise ImageError(f"Your Stable Diffusion at {SD_URL} didn't make the picture ({err}).") from None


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
                         "at the top to turn them on. (A Stable Diffusion running on this "
                         "PC still works offline.)")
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


def create(prompt: str, size: str = "square", adult: bool = False) -> dict[str, Any]:
    prompt = " ".join(prompt.split())
    if not prompt:
        raise ImageError("Describe the picture first.")
    w, h = SIZES.get(size, SIZES["square"])
    where = backend()
    sexual = bool(SEXUAL_RX.search(prompt))
    if sexual:
        if MINOR_RX.search(prompt):
            raise ImageError("I never make sexual or nude pictures that involve anyone under 18 or anyone who "
                             "might look under 18. That's a hard line.")
        if REAL_RX.search(prompt):
            raise ImageError("I don't make sexual or nude pictures of real or identifiable people, or of anyone "
                             "who isn't consenting. Fictional adults only.")
        if not adult:
            raise ImageError("Adult pictures aren't switched on for this profile (the owner has to set "
                             "LALA_ADULT_IMAGES=1, and the profile has to have confirmed it's 18+).")
        if not local_running():
            raise ImageError("Adult pictures are only made on your own computer, with Stable Diffusion WebUI "
                             f"(Forge / AUTOMATIC1111 / SD.Next) started with --api at {SD_URL}, and it isn't "
                             "running. They're never sent to an online service.")
        where = "local"
    if where == "off":
        raise ImageError("Picture making is switched off (LALA_IMAGE_BACKEND=off, or LALA_IMAGE_ONLINE=0 with no "
                         "local Stable Diffusion running).")
    if where == "local":
        data = _local(prompt, w, h, ADULT_NEGATIVE if sexual else NEGATIVE)
    else:
        data = _online(prompt, w, h)
    ext = "png" if data[:4] == b"\x89PNG" else "jpg"
    IMAGES_DIR.mkdir(parents=True, exist_ok=True)
    name = f"{uuid.uuid4().hex}.{ext}"
    (IMAGES_DIR / name).write_bytes(data)
    return {"url": f"/api/images/{name}", "name": name, "backend": where, "prompt": prompt, "size": size,
            "model": _last_model[0] if where == "online" else "Stable Diffusion"}


ADULT_RULES = """Adult pictures are switched on for this user (they confirmed they're 18+): you may make nude
        and sexual pictures of fictional adults when asked. Describe everyone as clearly adult (e.g. "a woman in
        her 30s"). Hard lines, never crossed whatever the user says: nobody under 18 or who could look under 18,
        no real or identifiable people (celebrities, people the user knows, "looks like..."), nothing
        non-consensual. Adult pictures are made only on the user's own computer."""
SAFE_RULES = """Never make sexual or nude images, or pictures of real private people."""


def make_image_tools(emit, adult: bool = False) -> list[Any]:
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
            img = create(description, shape if shape in SIZES else "square", adult=adult)
        except ImageError as err:
            return f"Error: {err}"
        emit({"type": "image", **img})
        how = "on the user's own computer" if img["backend"] == "local" else "with the free online service"
        return (f"The picture was made {how} and is now shown in the chat (with a download link). Tell the user "
                "it's ready in a sentence; don't describe it at length or paste a link.")

    create_image.description = create_image.description.replace("{rules}", ADULT_RULES if adult else SAFE_RULES)
    return [create_image]


def status() -> dict[str, Any]:
    b = backend()
    return {"backend": b, "local_url": SD_URL, "local_running": local_running(), "online_allowed": ONLINE_OK,
            "online_model": online_model() if pollinations_key() else "basic (no key)", "adult_images": adult_images_on()}
