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
# Lala never makes sexual or nude pictures, for anyone, with any picture service
SEXUAL_RX = re.compile(r"\b(nude|nudity|naked|topless|bottomless|nsfw|sex|sexual|sexy|erotic\w*|porn\w*|explicit|"
                       r"lingerie|undress\w*|nipples?|genital\w*|penis|vagina|intercourse|orgasm\w*|fetish\w*|bdsm|"
                       r"boudoir|doggy ?style)\b", re.I)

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


def _local(prompt: str, w: int, h: int) -> bytes:
    # Full-size pictures are slow on small cards and on computers without one: LALA_SD_SMALL=1 makes them
    # 512 pixels on the long side (what SD 1.5 models are made for). Fast "LCM" / "turbo" / "hyper" models
    # want few steps and a low CFG, e.g. LALA_SD_STEPS=6 and LALA_SD_CFG=1.5.
    scale = 512 / max(w, h) if netguard.user_env("LALA_SD_SMALL") == "1" else 1
    body = {"prompt": prompt, "negative_prompt": NEGATIVE, "steps": int(netguard.user_env("LALA_SD_STEPS", "25") or 25),
            "width": int(w * scale) // 64 * 64, "height": int(h * scale) // 64 * 64,
            "cfg_scale": float(netguard.user_env("LALA_SD_CFG", "6") or 6)}
    if netguard.user_env("LALA_SD_HIRES") == "1":     # draw small, then redraw it twice as big: much sharper detail
        body.update(enable_hr=True, hr_scale=2, hr_upscaler="Latent", denoising_strength=0.4,
                    hr_second_pass_steps=body["steps"])
    if netguard.user_env("LALA_SD_FACES") == "1":     # SD.Next's Detailer: finds faces and redraws them sharply
        body.update(detailer_enabled=True)
    extras = [k for k in ("enable_hr", "detailer_enabled") if k in body]

    def post(b: dict) -> list:
        r = httpx.post(f"{SD_URL}/sdapi/v1/txt2img", json=b, timeout=httpx.Timeout(600, connect=3))
        r.raise_for_status()
        return r.json().get("images") or []

    try:
        try:
            images_out = post(body)
        except httpx.HTTPStatusError:
            if not extras:
                raise
            # the sharper-picture extras (LALA_SD_HIRES / LALA_SD_FACES) can fail on some setups: try once without
            log.warning("Stable Diffusion failed with %s; trying again without them", ", ".join(extras))
            images_out = post({k: v for k, v in body.items() if k not in ("enable_hr", "hr_scale", "hr_upscaler",
                               "denoising_strength", "hr_second_pass_steps", "detailer_enabled")})
    except (httpx.HTTPError, ValueError) as err:
        detail = " (it was busy or crashed: the SD.Next window shows the reason in red)" if "500" in str(err) else ""
        raise ImageError(f"Your Stable Diffusion at {SD_URL} didn't make the picture{detail}: {err}".split("\n")[0]) from None
    if not images_out:          # SD.Next answers with no picture when no model is loaded or generation failed
        raise ImageError(_sd_empty_reason())
    return base64.b64decode(images_out[0].split(",", 1)[-1])


def _sd_empty_reason() -> str:
    """Why Stable Diffusion sent back no picture, as far as its API can tell us."""
    try:
        models = httpx.get(f"{SD_URL}/sdapi/v1/sd-models", timeout=10).json()
        loaded = (httpx.get(f"{SD_URL}/sdapi/v1/options", timeout=10).json() or {}).get("sd_model_checkpoint")
    except (httpx.HTTPError, ValueError):
        models, loaded = None, None
    if models == [] or (models is not None and not loaded):
        return ("Your Stable Diffusion is running but has no picture model loaded, so it made nothing. Open "
                f"{SD_URL}, download a model (SD.Next: Models → Reference / Huggingface tab, or put a .safetensors "
                "file in its models\\Stable-diffusion folder), pick it in the model box at the top, then ask again.")
    return (f"Your Stable Diffusion at {SD_URL} sent back no picture. Its own window (the terminal running "
            f"it) shows why; the model loaded is {loaded or 'unknown'}.")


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


def create(prompt: str, size: str = "square") -> dict[str, Any]:
    prompt = " ".join(prompt.split())
    if not prompt:
        raise ImageError("Describe the picture first.")
    w, h = SIZES.get(size, SIZES["square"])
    where = backend()
    if SEXUAL_RX.search(prompt):
        raise ImageError("Lala doesn't make sexual or nude pictures. Tell the user that in one sentence; don't retry.")
    if where == "off":
        raise ImageError("Picture making is switched off (LALA_IMAGE_BACKEND=off, or LALA_IMAGE_ONLINE=0 with no "
                         "local Stable Diffusion running).")
    note = ""
    if where == "local":
        try:
            data = _local(prompt, w, h)
        except ImageError as err:
            # the picture can still be made online when the local one fails
            if BACKEND == "local" or not ONLINE_OK or not netguard.pictures_allowed():
                raise
            log.warning("local picture failed (%s); making it online instead", err)
            data, where, note = _online(prompt, w, h), "online", f"Your own Stable Diffusion failed ({err}), so it was made online."
    else:
        data = _online(prompt, w, h)
    ext = "png" if data[:4] == b"\x89PNG" else "jpg"
    IMAGES_DIR.mkdir(parents=True, exist_ok=True)
    name = f"{uuid.uuid4().hex}.{ext}"
    (IMAGES_DIR / name).write_bytes(data)
    return {"url": f"/api/images/{name}", "name": name, "backend": where, "prompt": prompt, "size": size,
            "model": _last_model[0] if where == "online" else "Stable Diffusion", "note": note}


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
        how = "on the user's own computer" if img["backend"] == "local" else "with the free online service"
        if img.get("note"):
            how += f" ({img['note']} Mention that in one short sentence.)"
        return (f"The picture was made {how} and is now shown in the chat (with a download link). Tell the user "
                "it's ready in a sentence; don't describe it at length or paste a link.")

    create_image.description = create_image.description.replace("{rules}", SAFE_RULES)
    return [create_image]


def status() -> dict[str, Any]:
    b = backend()
    return {"backend": b, "local_url": SD_URL, "local_running": local_running(), "online_allowed": ONLINE_OK,
            "online_model": online_model() if pollinations_key() else "basic (no key)"}
