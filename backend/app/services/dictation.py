"""Doctor dictation: Gemini turns a recorded prescription or advice into a transcript plus structured fields,
and the reviewed note is drawn as a one-page PDF so it joins the patient's records like any other document."""
import base64
import io
from datetime import date

from PIL import Image, ImageDraw, ImageFont

from app.services import ai

KINDS = {"prescription": "Prescription", "advice": "Follow-up Notes"}
AUDIO_MIME = {"audio/wav", "audio/x-wav", "audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg", "audio/aac"}

SYSTEM = (
    "You transcribe a doctor's spoken note recorded in a clinic in India. The doctor may mix English with Hindi or "
    "Marathi. Write the transcript in English, faithful to what was said. Then fill the fields only from what the "
    "doctor actually said: medicines with dose, how often and for how long; advice or tips for the patient as short "
    "separate points; and the follow-up if one was mentioned. Never add a medicine, dose or advice that was not "
    "spoken. Leave a field empty when it was not said. If the audio has no speech, return an empty transcript."
)
SCHEMA = {
    "type": "object",
    "properties": {
        "transcript": {"type": "string"},
        "medicines": {"type": "array", "items": {"type": "object", "properties": {
            "name": {"type": "string"}, "dose": {"type": "string"}, "frequency": {"type": "string"},
            "duration": {"type": "string"}, "notes": {"type": "string"}}, "required": ["name"]}},
        "advice": {"type": "array", "items": {"type": "string"}},
        "follow_up": {"type": "string"},
    },
    "required": ["transcript", "medicines", "advice", "follow_up"],
}


def transcribe(audio: bytes, mime: str) -> dict | None:
    mime = "audio/wav" if mime == "audio/x-wav" else mime
    part = {"inline_data": {"mime_type": mime, "data": base64.b64encode(audio).decode()}}
    out = ai.generate_json(SYSTEM, [part, {"text": "Transcribe this dictation."}], SCHEMA, budget=90)
    if not isinstance(out, dict):
        return None
    return {
        "transcript": str(out.get("transcript") or "").strip(),
        "medicines": [m for m in out.get("medicines") or [] if isinstance(m, dict) and str(m.get("name") or "").strip()],
        "advice": [str(a).strip() for a in out.get("advice") or [] if str(a).strip()],
        "follow_up": str(out.get("follow_up") or "").strip(),
    }


def _font(size: int, bold: bool = False):
    for name in (("arialbd.ttf", "DejaVuSans-Bold.ttf") if bold else ("arial.ttf", "DejaVuSans.ttf")):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            pass
    return ImageFont.load_default(size)  # Pillow's built-in scalable font, for servers without system fonts


def _wrap(draw: ImageDraw.ImageDraw, text: str, font, width: int) -> list[str]:
    lines, line = [], ""
    for word in text.split():
        test = f"{line} {word}".strip()
        if draw.textlength(test, font=font) <= width or not line:
            line = test
        else:
            lines.append(line)
            line = word
    return lines + ([line] if line else [])


def render_pdf(*, kind: str, doctor: str, hospital: str | None, patient: str, day: date, note: dict) -> bytes:
    """A4 at 150 dpi. Long notes continue on extra pages."""
    W, H, X, MAXW = 1240, 1754, 80, 1080
    pages: list[Image.Image] = []

    def new_page():
        img = Image.new("RGB", (W, H), "white")
        d = ImageDraw.Draw(img)
        d.rectangle([0, 0, W, 150], fill="#1f3a5f")
        d.text((X, 36), doctor, font=_font(40, True), fill="white")
        d.text((X, 94), hospital or "OwnYourHealth clinician", font=_font(26), fill="#dbe4f0")
        d.text((X, 190), KINDS[kind].upper() if kind == "prescription" else "ADVICE AND FOLLOW-UP", font=_font(34, True), fill="#1f3a5f")
        d.text((X, 248), f"Patient: {patient}        Date: {day.strftime('%d %b %Y')}", font=_font(26), fill="#333")
        d.line([X, 300, W - X, 300], fill="#c8d0da", width=2)
        pages.append(img)
        return d, 330

    d, y = new_page()

    def write(text: str, size: int = 27, bold: bool = False, indent: int = 0, gap: int = 10):
        nonlocal d, y
        f = _font(size, bold)
        for line in _wrap(d, text, f, MAXW - indent):
            if y > H - 160:
                d, y = new_page()
            d.text((X + indent, y), line, font=f, fill="#111")
            y += size + 12
        y += gap

    meds = note.get("medicines") or []
    if meds:
        write("Rx", 32, True)
        for i, m in enumerate(meds, 1):
            write(f"{i}. {m.get('name', '').strip()}", 28, True, 10, 2)
            detail = " · ".join(str(m.get(k) or "").strip() for k in ("dose", "frequency", "duration", "notes") if str(m.get(k) or "").strip())
            if detail:
                write(detail, 26, False, 44, 12)
        y += 10
    if note.get("advice"):
        write("Advice", 30, True)
        for a in note["advice"]:
            write(f"•  {a}", 26, False, 10, 4)
        y += 14
    if note.get("follow_up"):
        write("Follow-up", 30, True)
        write(note["follow_up"], 26, False, 10)

    for n, img in enumerate(pages, 1):
        foot = ImageDraw.Draw(img)
        foot.line([X, H - 120, W - X, H - 120], fill="#c8d0da", width=2)
        foot.text((X, H - 100), f"Dictated by {doctor} and reviewed before saving. Page {n} of {len(pages)}.", font=_font(22), fill="#666")
    buf = io.BytesIO()
    pages[0].save(buf, "PDF", resolution=150, save_all=True, append_images=pages[1:])
    return buf.getvalue()


def one_line(kind: str, note: dict) -> str:
    """The record's summary line (280 characters max)."""
    meds = [str(m.get("name") or "").strip() for m in note.get("medicines") or []]
    text = ("Rx: " + ", ".join(m for m in meds if m)) if meds else (note.get("advice") or [""])[0] or KINDS[kind]
    return text[:280]
