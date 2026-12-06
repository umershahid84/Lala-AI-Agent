"""Files Lala makes for you to download: Word (.docx), PDF, PowerPoint (.pptx) and slideshow videos (.mp4).

Everything is made on your own PC with free libraries (python-docx, fpdf2, python-pptx, Pillow and the
ffmpeg that comes with imageio-ffmpeg), so it works with the internet switched off.

Lala writes the content in simple Markdown ("# Heading", "- bullet", "1. step", "**bold**", "*italic*", a
blank line between paragraphs) or reuses his previous answer ("give me this as a Word file"), and the file
shows in the chat with a download button. Files are kept in data/files/.

Video is a slideshow: each section becomes a slide (title, text and, if you made pictures with Lala, a
picture), shown for a few seconds with a soft fade between slides. No narration or animation: that keeps it
quick on a laptop without a graphics card (a 1-minute video takes seconds to a minute to make).
"""

from __future__ import annotations

import re
import sys
import textwrap
import uuid
from pathlib import Path
from typing import Any

from anthropic import beta_tool

from market import DATA_DIR

FILES_DIR = DATA_DIR / "files"
KINDS = {"docx": "Word document", "pdf": "PDF", "pptx": "PowerPoint presentation", "mp4": "video"}
ALIASES = {"word": "docx", "doc": "docx", "docx": "docx", "pdf": "pdf", "powerpoint": "pptx", "ppt": "pptx",
           "pptx": "pptx", "slides": "pptx", "presentation": "pptx", "video": "mp4", "mp4": "mp4", "movie": "mp4",
           "slideshow": "mp4"}
ID_RE = re.compile(r"^[a-f0-9]{32}$")


class FileError(Exception):
    pass


# ------------------------------------------------------------------------------------------------ content
def _plain(text: str) -> str:
    """Markdown inline marks and emoji removed (for places that can't show them)."""
    text = re.sub(r"\*\*(.+?)\*\*|__(.+?)__", lambda m: m.group(1) or m.group(2), text)
    text = re.sub(r"(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])|(?<!\w)_(?!\s)(.+?)(?<!\s)_(?!\w)",
                  lambda m: m.group(1) or m.group(2), text)
    text = re.sub(r"`([^`]*)`", r"\1", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", text)
    return _no_emoji(text)


EMOJI = re.compile(r"[\U0001F000-\U0001FAFF\u2600-\u27BF\uFE0F\u200D]")


def _no_emoji(text: str) -> str:
    return EMOJI.sub("", text).strip()


def runs(text: str) -> list[tuple[str, bool, bool]]:
    """'a **b** *c*' -> [('a ', False, False), ('b', True, False), (' ', ...), ('c', False, True)]"""
    out = []
    pattern = re.compile(r"\*\*(.+?)\*\*|__(.+?)__|(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])")
    pos = 0
    for m in pattern.finditer(text):
        if m.start() > pos:
            out.append((text[pos:m.start()], False, False))
        if m.group(1) or m.group(2):
            out.append((m.group(1) or m.group(2), True, False))
        else:
            out.append((m.group(3), False, True))
        pos = m.end()
    if pos < len(text):
        out.append((text[pos:], False, False))
    return [(EMOJI.sub("", t), b, i) for t, b, i in out if EMOJI.sub("", t)]   # keep the spaces between runs


def parse(md: str) -> list[dict[str, Any]]:
    """Markdown -> blocks: heading (level 1-3), para (lines kept), ul / ol (items), quote."""
    blocks: list[dict[str, Any]] = []
    para: list[str] = []

    def flush() -> None:
        if para:
            lines = [l.strip() for l in para if l.strip()]
            joined = " ".join(lines)
            # a line that is only bold ("**Chorus**") or [Verse 1] reads as a small heading
            if len(lines) == 1 and (re.fullmatch(r"\*\*[^*]{1,60}\*\*:?", lines[0]) or re.fullmatch(r"\[[^\]]{1,40}\]", lines[0])):
                blocks.append({"type": "heading", "level": 3, "text": lines[0].strip("*[]: ")})
            elif joined:
                blocks.append({"type": "para", "lines": lines})
            para.clear()

    for raw in md.replace("\r", "").split("\n"):
        line = raw.rstrip()
        h = re.match(r"^\s{0,3}(#{1,6})\s+(.*)$", line)
        ul = re.match(r"^\s*[-*•+]\s+(.*)$", line)
        ol = re.match(r"^\s*(\d{1,3})[.)]\s+(.*)$", line)
        q = re.match(r"^\s*>\s?(.*)$", line)
        label = re.fullmatch(r"\s*(\*\*[^*]{1,60}\*\*:?|\[[^\]]{1,40}\])\s*", line)
        if label:   # "**Verse 1**" or "[Chorus]" on its own line, even right above the lyrics
            flush()
            blocks.append({"type": "heading", "level": 3, "text": label.group(1).strip("*[]: ")})
        elif h:
            flush()
            blocks.append({"type": "heading", "level": min(3, len(h.group(1))), "text": h.group(2).strip().strip("#").strip()})
        elif ul or ol:
            flush()
            kind, item = ("ul", ul.group(1)) if ul else ("ol", ol.group(2))
            if blocks and blocks[-1]["type"] == kind:
                blocks[-1]["items"].append(item)
            else:
                blocks.append({"type": kind, "items": [item]})
        elif q:
            flush()
            blocks.append({"type": "quote", "text": q.group(1)})
        elif re.fullmatch(r"\s*(-{3,}|\*{3,}|_{3,})\s*", line) or not line.strip():
            flush()
        else:
            para.append(line)
    flush()
    return blocks


def slides(title: str, blocks: list[dict[str, Any]], max_lines: int = 8) -> list[dict[str, Any]]:
    """Blocks -> slides of {title, lines}: a new slide at each heading, long ones split into parts."""
    out: list[dict[str, Any]] = []
    cur = {"title": title, "lines": []}

    def push() -> None:
        if cur["lines"]:
            lines = cur["lines"]
            for i in range(0, len(lines), max_lines):
                part = lines[i:i + max_lines]
                name = cur["title"] if i == 0 else f"{cur['title']} (cont.)"
                out.append({"title": name, "lines": part})

    for b in blocks:
        if b["type"] == "heading":
            push()
            cur = {"title": _plain(b["text"]), "lines": []}
        elif b["type"] == "para":
            if cur["lines"] and len(cur["lines"]) + len(b["lines"]) > max_lines:
                push()
                cur = {"title": cur["title"], "lines": []}
            cur["lines"] += [("", _plain(l)) for l in b["lines"]] + [("gap", "")]
        elif b["type"] in ("ul", "ol"):
            for n, item in enumerate(b["items"], 1):
                cur["lines"].append(("•" if b["type"] == "ul" else f"{n}.", _plain(item)))
        elif b["type"] == "quote":
            cur["lines"].append(("", f"“{_plain(b['text'])}”"))
    push()
    for s in out:   # no blank line at the end of a slide
        while s["lines"] and s["lines"][-1][0] == "gap":
            s["lines"].pop()
    return [s for s in out if s["lines"]] or [{"title": title, "lines": [("", "")]}]


# ------------------------------------------------------------------------------------------------ fonts
def font_files() -> dict[str, str | None]:
    """Regular / bold / italic TrueType fonts that can show any language: Windows, macOS or Linux."""
    candidates = {
        "regular": [r"C:\Windows\Fonts\arial.ttf", r"C:\Windows\Fonts\segoeui.ttf", "/Library/Fonts/Arial.ttf",
                    "/System/Library/Fonts/Supplemental/Arial.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"],
        "bold": [r"C:\Windows\Fonts\arialbd.ttf", r"C:\Windows\Fonts\segoeuib.ttf", "/Library/Fonts/Arial Bold.ttf",
                 "/System/Library/Fonts/Supplemental/Arial Bold.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"],
        "italic": [r"C:\Windows\Fonts\ariali.ttf", r"C:\Windows\Fonts\segoeuii.ttf", "/Library/Fonts/Arial Italic.ttf",
                   "/System/Library/Fonts/Supplemental/Arial Italic.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Oblique.ttf"],
    }
    return {k: next((p for p in v if Path(p).is_file()), None) for k, v in candidates.items()}


# ------------------------------------------------------------------------------------------------ pictures
def picture_paths(pictures: str) -> list[Path]:
    """'last', 'last 3', or picture links from the chat (/api/images/<name>) -> files in data/images/."""
    import images
    pictures = (pictures or "").strip()
    if not pictures or not images.IMAGES_DIR.is_dir():
        return []
    m = re.fullmatch(r"(?i)(last|latest|recent)( \d+)?", pictures)
    if m:
        n = int(m.group(2) or 1)
        files = sorted((p for p in images.IMAGES_DIR.iterdir() if images.NAME_RE.match(p.name)),
                       key=lambda p: p.stat().st_mtime, reverse=True)
        return list(reversed(files[:max(1, min(n, 10))]))
    out = []
    for name in re.findall(r"[a-f0-9]{32}\.(?:png|jpg)", pictures):
        p = images.IMAGES_DIR / name
        if p.is_file():
            out.append(p)
    return out[:10]


# ------------------------------------------------------------------------------------------------ makers
def make_docx(path: Path, title: str, blocks: list, pics: list[Path]) -> dict:
    from docx import Document
    from docx.shared import Inches, Pt

    doc = Document()
    normal = doc.styles["Normal"]
    normal.font.name, normal.font.size = "Calibri", Pt(11)
    doc.add_heading(_no_emoji(title), level=0)
    for p in pics:
        doc.add_picture(str(p), width=Inches(5.5))

    def add_runs(par, text: str) -> None:
        for t, bold, italic in runs(text):
            r = par.add_run(t)
            r.bold, r.italic = bold or None, italic or None

    for b in blocks:
        if b["type"] == "heading":
            doc.add_heading(_plain(b["text"]), level=b["level"])
        elif b["type"] == "para":
            par = doc.add_paragraph()
            for i, line in enumerate(b["lines"]):
                if i:
                    par.add_run().add_break()        # keep a song's or poem's line breaks
                add_runs(par, line)
        elif b["type"] in ("ul", "ol"):
            style = "List Bullet" if b["type"] == "ul" else "List Number"
            for item in b["items"]:
                add_runs(doc.add_paragraph(style=style), item)
        elif b["type"] == "quote":
            add_runs(doc.add_paragraph(style="Intense Quote"), b["text"])
    doc.core_properties.title = _no_emoji(title)
    doc.core_properties.author = "Agent Lala"
    doc.save(str(path))
    return {}


def make_pdf(path: Path, title: str, blocks: list, pics: list[Path]) -> dict:
    from fpdf import FPDF

    fonts = font_files()
    pdf = FPDF(format="A4")
    pdf.set_margins(20, 20, 20)
    pdf.set_auto_page_break(True, margin=20)
    if fonts["regular"]:
        pdf.add_font("Body", "", fonts["regular"])
        pdf.add_font("Body", "B", fonts["bold"] or fonts["regular"])
        pdf.add_font("Body", "I", fonts["italic"] or fonts["regular"])
        family, safe = "Body", (lambda s: s)
        bullet = "•"
    else:   # no TrueType font found: built-in font, Western characters only
        family, safe = "Helvetica", (lambda s: s.encode("latin-1", "replace").decode("latin-1"))
        bullet = "-"
    pdf.set_title(_no_emoji(title))
    pdf.set_author("Agent Lala")
    pdf.add_page()
    w = pdf.epw

    def md(text: str) -> str:
        # fpdf2's markdown: **bold** and __italic__
        return safe("".join(f"**{t}**" if b else f"__{t}__" if i else t for t, b, i in runs(text)))

    pdf.set_font(family, "B", 22)
    pdf.multi_cell(w, 10, safe(_no_emoji(title)), new_x="LMARGIN", new_y="NEXT")
    pdf.ln(4)
    for p in pics:
        pdf.image(str(p), w=min(w, 150))
        pdf.ln(4)
    sizes = {1: 17, 2: 14, 3: 12}
    for b in blocks:
        if b["type"] == "heading":
            pdf.ln(3)
            pdf.set_font(family, "B", sizes[b["level"]])
            pdf.multi_cell(w, 8, safe(_plain(b["text"])), new_x="LMARGIN", new_y="NEXT")
            pdf.ln(1)
        elif b["type"] == "para":
            pdf.set_font(family, "", 11)
            for line in b["lines"]:
                pdf.multi_cell(w, 6, md(line), markdown=True, new_x="LMARGIN", new_y="NEXT")
            pdf.ln(3)
        elif b["type"] in ("ul", "ol"):
            pdf.set_font(family, "", 11)
            for n, item in enumerate(b["items"], 1):
                mark = bullet if b["type"] == "ul" else f"{n}."
                pdf.set_x(pdf.l_margin + 4)
                pdf.cell(7, 6, safe(mark))
                pdf.multi_cell(w - 11, 6, md(item), markdown=True, new_x="LMARGIN", new_y="NEXT")
            pdf.ln(2)
        elif b["type"] == "quote":
            pdf.set_font(family, "I", 11)
            pdf.set_x(pdf.l_margin + 8)
            pdf.multi_cell(w - 16, 6, safe(_plain(b["text"])), new_x="LMARGIN", new_y="NEXT")
            pdf.ln(2)
    pdf.output(str(path))
    return {"pages": pdf.page_no()}


def make_pptx(path: Path, title: str, blocks: list, pics: list[Path]) -> dict:
    from pptx import Presentation
    from pptx.util import Inches, Pt

    prs = Presentation()
    prs.slide_width, prs.slide_height = Inches(13.333), Inches(7.5)   # 16:9
    first = prs.slides.add_slide(prs.slide_layouts[0])
    first.shapes.title.text = _no_emoji(title)
    first.placeholders[1].text = "Made by Agent Lala"
    deck = slides(_no_emoji(title), blocks)
    for n, s in enumerate(deck):
        slide = prs.slides.add_slide(prs.slide_layouts[1])
        slide.shapes.title.text = s["title"]
        body = slide.placeholders[1]
        pic = pics[n % len(pics)] if pics else None
        body.left, body.top, body.height = Inches(0.6), Inches(1.6), Inches(5.4)
        body.width = Inches(7.2) if pic else Inches(12.1)
        tf = body.text_frame
        tf.clear()
        first_par = True
        for mark, text in s["lines"]:
            if mark == "gap":
                continue
            par = tf.paragraphs[0] if first_par else tf.add_paragraph()
            first_par = False
            par.text = f"{mark} {text}".strip() if mark not in ("", "•") else text
            par.level = 0
            par.font.size = Pt(22 if len(s["lines"]) <= 5 else 18)
        if not s["lines"] or all(m == "gap" for m, _ in s["lines"]):
            tf.text = ""
        # bullets come from the layout; plain lines (verses, paragraphs) shouldn't show a bullet
        if not any(m == "•" for m, _ in s["lines"]):
            from pptx.oxml.ns import qn
            for par in tf.paragraphs:
                pPr = par._p.get_or_add_pPr()
                pPr.insert(0, pPr.makeelement(qn("a:buNone"), {}))
        if pic:
            slide.shapes.add_picture(str(pic), Inches(8.1), Inches(1.6), height=Inches(5.2))
    prs.core_properties.title = _no_emoji(title)
    prs.core_properties.author = "Agent Lala"
    prs.save(str(path))
    return {"slides": len(deck) + 1}


def make_video(path: Path, title: str, blocks: list, pics: list[Path]) -> dict:
    import imageio.v2 as imageio
    import numpy as np
    from PIL import Image, ImageDraw, ImageFont

    W, H, FPS, FADE = 1280, 720, 12, 0.6
    fonts = font_files()

    def font(kind: str, size: int):
        f = fonts.get(kind) or fonts.get("regular")
        try:
            return ImageFont.truetype(f, size) if f else ImageFont.load_default(size)
        except Exception:
            return ImageFont.load_default()

    top, bottom = np.array([46, 26, 92], float), np.array([12, 80, 96], float)   # Lala's purple -> teal
    grad = (top + (bottom - top) * np.linspace(0, 1, H)[:, None]).astype(np.uint8)
    background = Image.fromarray(np.repeat(grad[:, None, :], W, axis=1))

    def wrap(text: str, f, width: float) -> list[str]:
        """Wrap by the real width of the words in this font."""
        out, cur = [], ""
        for word in text.split():
            test = f"{cur} {word}".strip()
            if cur and f.getlength(test) > width:
                out.append(cur); cur = word
            else:
                cur = test
        return out + [cur] if cur else out or [""]

    def frame(head: str, lines: list[tuple[str, str]], pic: Path | None, big: bool = False) -> Image.Image:
        img = background.copy()
        d = ImageDraw.Draw(img)
        right = W - 70
        if pic:
            p = Image.open(pic).convert("RGB")
            p.thumbnail((400, 460))
            x = W - p.width - 60
            img.paste(p, (x, (H - p.height) // 2))
            right = x - 40                                   # text stops before the picture
        width = right - 70
        if big:   # the title card
            f = font("bold", 64)
            wrapped = wrap(head, f, width)[:4]
            y = H // 2 - len(wrapped) * 40
            for line in wrapped:
                d.text((70, y), line, font=f, fill=(255, 255, 255)); y += 80
            d.text((70, y + 20), "Agent Lala", font=font("regular", 30), fill=(255, 210, 120))
            return img
        fh = font("bold", 44)
        y = 60
        for line in wrap(head, fh, width)[:2]:
            d.text((70, y), line, font=fh, fill=(255, 210, 120)); y += 56
        y = max(y + 30, 180)
        size = 34 if sum(len(t) for _, t in lines) < 260 else 28
        f = font("regular", size)
        for mark, text in lines:
            if mark == "gap":
                y += size // 2
                continue
            indent = f.getlength(mark + " ") if mark else 0
            for i, part in enumerate(wrap(text, f, width - indent)):
                if y > H - 70:
                    break
                if mark and i == 0:
                    d.text((70, y), mark, font=f, fill=(255, 210, 120))
                d.text((70 + indent, y), part, font=f, fill=(255, 255, 255))
                y += int(size * 1.35)
        return img

    deck = slides(_no_emoji(title), blocks)
    cards = [(frame(_no_emoji(title), [], pics[0] if pics else None, big=True), 3.0)]
    for n, s in enumerate(deck):
        words = sum(len(t.split()) for _, t in s["lines"])
        cards.append((frame(s["title"], s["lines"], pics[(n + 1) % len(pics)] if pics else None),
                      max(4.0, min(14.0, 2.5 + words * 0.35))))   # roughly reading speed
    writer = imageio.get_writer(str(path), fps=FPS, codec="libx264", quality=7, pixelformat="yuv420p",
                                macro_block_size=16, ffmpeg_log_level="error")
    seconds = 0.0
    try:
        prev = None
        for img, secs in cards:
            arr = np.asarray(img)
            if prev is not None:   # soft fade from the last slide
                for k in range(1, int(FADE * FPS) + 1):
                    a = k / (FADE * FPS + 1)
                    writer.append_data((prev * (1 - a) + arr * a).astype(np.uint8))
            for _ in range(int(secs * FPS)):
                writer.append_data(arr)
            prev, seconds = arr.astype(float), seconds + secs
    finally:
        writer.close()
    return {"seconds": round(seconds), "slides": len(cards)}


MAKERS = {"docx": make_docx, "pdf": make_pdf, "pptx": make_pptx, "mp4": make_video}


def create(kind: str, title: str, content: str, pictures: str = "") -> dict[str, Any]:
    kind = ALIASES.get((kind or "").lower().strip(". "), "")
    if not kind:
        raise FileError("I can make Word (docx), PDF, PowerPoint (pptx) or video (mp4) files.")
    if not content.strip():
        raise FileError("There's nothing to put in the file yet.")
    title = " ".join(_no_emoji(title or "").split())[:90] or "Lala's file"
    blocks = parse(content)
    # a leading "# Title" that repeats the file's title isn't needed twice
    if blocks and blocks[0]["type"] == "heading" and _plain(blocks[0]["text"]).lower() == title.lower():
        blocks = blocks[1:]
    pics = picture_paths(pictures)
    file_id = uuid.uuid4().hex
    folder = FILES_DIR / file_id
    folder.mkdir(parents=True, exist_ok=True)
    name = re.sub(r"[^\w\- ()']+", "", title).strip()[:60] or "Lala"
    path = folder / f"{name}.{kind}"
    try:
        info = MAKERS[kind](path, title, blocks, pics)
    except ImportError as err:
        raise FileError(f"Making {KINDS[kind]} files needs a package that isn't installed ({err.name}). "
                        "Run: pip install -r requirements.txt") from None
    except Exception as err:
        raise FileError(f"Couldn't make the {KINDS[kind]} ({type(err).__name__}: {err}).") from None
    return {"url": f"/api/files/{file_id}/{path.name}", "name": path.name, "kind": kind, "label": KINDS[kind],
            "size": path.stat().st_size, **info}


def make_file_tools(state, emit) -> list[Any]:
    @beta_tool
    def create_file(kind: str, title: str, content: str = "", use_last_answer: bool = False,
                    pictures: str = "") -> str:
        """Make a file the user can download: a Word document, a PDF, a PowerPoint presentation or a
        slideshow video, nicely formatted. It appears in the chat with a download button. Works offline.
        Use it when the user asks for something "as a Word file / PDF / slides / video", or to download it.

        Args:
            kind: "docx" (Word), "pdf", "pptx" (PowerPoint) or "mp4" (slideshow video).
            title: The document's title, e.g. "Song for Mum".
            content: The text in simple Markdown: "# Heading", "## Subheading", "- bullet", "1. step",
                **bold**, *italic*, a blank line between paragraphs (a song's lines stay as written). Each
                heading starts a new slide in PowerPoint and video. Leave it empty when use_last_answer is true.
            use_last_answer: true to put your previous answer in the file exactly as you wrote it ("give me
                this as a Word file"), so you don't have to write it again.
            pictures: Optional pictures you made earlier in this chat: "last" for the most recent one, "last 3"
                for the three most recent, or their links.
        """
        text = content
        if use_last_answer or not text.strip():
            text = state.real.get("last_answer", "") or text
            if not text.strip():
                return "Error: there's no previous answer to use. Write the content in `content`."
        try:
            f = create(kind, title, text, pictures)
        except FileError as err:
            return f"Error: {err}"
        emit({"type": "file", **f})
        extra = f", {f['pages']} page(s)" if "pages" in f else f", {f['seconds']} seconds" if "seconds" in f else \
            f", {f['slides']} slides" if "slides" in f else ""
        return (f"Made {f['name']} ({f['label']}{extra}). It's shown in the chat with a download button: tell the "
                "user in one short sentence; don't paste the content again or give a link.")

    return [create_file]
