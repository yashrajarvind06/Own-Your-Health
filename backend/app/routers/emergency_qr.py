import io
import os
import re
from datetime import date
from html import escape
from typing import Optional

import qrcode
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import HTMLResponse, StreamingResponse
from pydantic import BaseModel, field_validator
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import require_role
from app.models import EmergencyQRProfile, PatientProfile, User
from app.services.health_profile import SHARED, card_ready, ensure_card_token, sync_to_card, sync_to_health

router = APIRouter()


class EmergencyQRSaveRequest(BaseModel):
    name: Optional[str] = None
    phone: Optional[str] = None
    emergency_contact: Optional[str] = None
    date_of_birth: Optional[str] = None
    age: Optional[int] = None
    gender: Optional[str] = None
    blood_group: Optional[str] = None
    chronic_conditions: Optional[str] = None
    medications: Optional[str] = None
    surgeries: Optional[str] = None
    allergies: Optional[str] = None
    organ_donor_status: Optional[str] = None
    organ_donor_details: Optional[str] = None
    pregnancy_status: Optional[str] = None
    photo: Optional[str] = None  # data:image/jpeg;base64,... ; "" or null removes it

    @field_validator("photo")
    @classmethod
    def _photo_is_small_image(cls, v: Optional[str]) -> Optional[str]:
        if v and (not PHOTO_PREFIX.match(v) or len(v) > MAX_PHOTO_CHARS):
            raise ValueError("Photo must be a JPEG or PNG under about 1 MB")
        return v or None


PHOTO_PREFIX = re.compile(r"^data:image/(jpeg|png);base64,[A-Za-z0-9+/=]+$")
MAX_PHOTO_CHARS = 1_400_000  # ~1 MB of image; the app sends ~50 KB


def _ecard_url(card_token: str) -> str:
    base = os.getenv("PUBLIC_BASE_URL", "http://localhost:8000")
    return f"{base}/api/emergency-qr/card/{card_token}"


@router.post("/save")
def save_emergency_qr_profile(
    payload: EmergencyQRSaveRequest,
    user: User = Depends(require_role("patient")),
    db: Session = Depends(get_db),
):
    profile = db.query(EmergencyQRProfile).filter(
        EmergencyQRProfile.patient_id == user.id
    ).first()

    if not profile:
        profile = EmergencyQRProfile(patient_id=user.id)
        db.add(profile)

    profile.name = payload.name
    profile.phone = payload.phone
    profile.emergency_contact = payload.emergency_contact
    profile.date_of_birth = payload.date_of_birth
    profile.age = payload.age
    profile.gender = payload.gender
    profile.blood_group = payload.blood_group
    profile.chronic_conditions = payload.chronic_conditions
    profile.medications = payload.medications
    profile.surgeries = payload.surgeries
    profile.allergies = payload.allergies
    profile.organ_donor_status = payload.organ_donor_status
    profile.organ_donor_details = payload.organ_donor_details
    profile.pregnancy_status = payload.pregnancy_status
    if "photo" in payload.model_fields_set:  # older clients don't send it; leave their photo alone
        profile.photo = payload.photo
    ready = card_ready(profile.blood_group, profile.emergency_contact)
    if ready:  # the QR only exists once blood group and an emergency contact are filled in
        ensure_card_token(profile)
    sync_to_health(db, profile)  # same details in the health profile

    db.commit()
    db.refresh(profile)
    return {"patient_id": user.id, "card_token": profile.card_token if ready else None, "ready": ready, "message": "Saved successfully"}


@router.get("/me")
def get_my_qr_profile(
    user: User = Depends(require_role("patient")),
    db: Session = Depends(get_db),
):
    profile = db.query(EmergencyQRProfile).filter(
        EmergencyQRProfile.patient_id == user.id
    ).first()

    if not profile:
        # Someone who only filled the health profile still gets a card built from it
        hp = db.query(PatientProfile).filter(PatientProfile.user_id == user.id).first()
        if not hp or not any(getattr(hp, f) for f in SHARED):
            return {"exists": False, "ready": False}
        profile = sync_to_card(db, user, {f: getattr(hp, f) for f in SHARED})
        db.commit()
    ready = card_ready(profile.blood_group, profile.emergency_contact)
    if ready and not profile.card_token:  # profiles saved before card tokens existed
        ensure_card_token(profile)
        db.commit()

    return {
        "exists": True,
        "ready": ready,
        "patient_id": user.id,
        "card_token": profile.card_token if ready else None,
        "name": profile.name,
        "phone": profile.phone,
        "emergency_contact": profile.emergency_contact,
        "date_of_birth": profile.date_of_birth,
        "age": profile.age,
        "gender": profile.gender,
        "blood_group": profile.blood_group,
        "chronic_conditions": profile.chronic_conditions,
        "medications": profile.medications,
        "surgeries": profile.surgeries,
        "allergies": profile.allergies,
        "organ_donor_status": profile.organ_donor_status,
        "organ_donor_details": profile.organ_donor_details,
        "pregnancy_status": profile.pregnancy_status,
        "photo": profile.photo,
    }


@router.get("/card/{card_token}", response_class=HTMLResponse)
def get_ecard(card_token: str, db: Session = Depends(get_db)):
    profile = db.query(EmergencyQRProfile).filter(
        EmergencyQRProfile.card_token == card_token
    ).first()

    if not profile:
        return HTMLResponse(content=_ecard_not_found_html(), status_code=404)

    return HTMLResponse(content=_build_ecard_html(profile), status_code=200)


@router.get("/qr/{card_token}")
def get_qr(card_token: str, db: Session = Depends(get_db)):
    profile = db.query(EmergencyQRProfile).filter(
        EmergencyQRProfile.card_token == card_token
    ).first()
    if not profile:
        raise HTTPException(status_code=404, detail="Emergency profile not found. Save it first.")

    qr = qrcode.QRCode(
        version=1,
        error_correction=qrcode.constants.ERROR_CORRECT_H,
        box_size=10,
        border=4,
    )
    qr.add_data(_ecard_url(card_token))
    qr.make(fit=True)
    img = qr.make_image(fill_color="#8b1e1e", back_color="white")

    buf = io.BytesIO()
    img.save(buf, format="PNG")
    buf.seek(0)
    return StreamingResponse(buf, media_type="image/png")


def _safe(value: Optional[str]) -> str:
    return escape(value.strip()) if value and value.strip() else ""


def _age_from(dob: Optional[str]) -> Optional[int]:
    try:
        born = date.fromisoformat((dob or "").strip())
    except ValueError:
        return None
    today = date.today()
    return today.year - born.year - ((today.month, today.day) < (born.month, born.day))


PREGNANCY_LABELS = {"pregnant": "Pregnant", "not_pregnant": "Not pregnant", "unknown": "Not sure"}


def _icon(path: str, size: int = 18, color: str = "currentColor") -> str:
    return f'<svg width="{size}" height="{size}" viewBox="0 0 24 24" fill="{color}" aria-hidden="true">{path}</svg>'


# Simple stand-ins for the Ionicons the app's card uses, so the scanned page looks like the in-app card
_I = {
    "pulse": '<path d="M3 13h4l2-6 4 12 2-6h6v-2h-4.6L14 5.5 10 17 8.4 11H3z"/>',
    "water": '<path d="M12 2.5S5 10.2 5 14.5a7 7 0 0 0 14 0C19 10.2 12 2.5 12 2.5z"/>',
    "warning": '<path d="M12 2 1 21h22L12 2zm1 15h-2v-2h2v2zm0-4h-2V9h2v4z"/>',
    "check": '<path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm-2 14.4-4.2-4.2 1.4-1.4 2.8 2.8 6.8-6.8 1.4 1.4z"/>',
    "woman": '<circle cx="12" cy="4.5" r="2.5"/><path d="M9 8h6l2.5 8h-3v6h-5v-6h-3z"/>',
    "medkit": '<path d="M9 3h6v3h5a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5zm2 3h2V5h-2zm0 4v2.5H8.5v2H11V17h2v-2.5h2.5v-2H13V10z"/>',
    "bandage": '<path d="m14.6 2.6 6.8 6.8a2 2 0 0 1 0 2.8l-9.2 9.2a2 2 0 0 1-2.8 0l-6.8-6.8a2 2 0 0 1 0-2.8l9.2-9.2a2 2 0 0 1 2.8 0zM10 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2zm4 0a1 1 0 1 0 0 2 1 1 0 0 0 0-2z"/>',
    "heart": '<path d="M12 21s-8-5.2-8-11.2A4.6 4.6 0 0 1 12 7a4.6 4.6 0 0 1 8 2.8C20 15.8 12 21 12 21z"/>',
    "people": '<circle cx="8.5" cy="8" r="3.5"/><circle cx="17" cy="9" r="2.8"/><path d="M1.5 20c0-4 3-6.5 7-6.5s7 2.5 7 6.5zm15 0c0-2.2-.8-4-2.1-5.3A6 6 0 0 1 17 14c3.2 0 5.5 2 5.5 6z"/>',
    "call": '<path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z"/>',
    "alert": '<path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 15h-2v-2h2zm0-4h-2V7h2z"/>',
    "business": '<path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v4h2a2 2 0 0 1 2 2v10h-6v-4h-4v4zm4-13h2V6H8zm4 0h2V6h-2zm-4 4h2v-2H8zm4 0h2v-2h-2z"/>',
}


def _split_contact(text: Optional[str]) -> tuple[str, str, str]:
    """'Meena Sharma (Mother) 9123456780' -> name, relation, phone. Same rules as the app's splitContact."""
    s = text or ""
    digits = re.sub(r"\D", "", s)
    rel = re.search(r"\(([^)]*)\)", s)
    name = re.sub(r"\([^)]*\)", "", s)
    name = re.sub(r"\+?\d[\d\s-]{8,}\d", "", name)
    name = re.sub(r"\s+", " ", re.sub(r"[·,|-]+", " ", name)).strip()
    return name, (rel.group(1).strip() if rel else ""), (digits[-10:] if len(digits) >= 10 else "")


def _build_ecard_html(profile: EmergencyQRProfile) -> str:
    """The page a responder sees after scanning. Mirrors the in-app emergency card (mobile/src/app/emergency.tsx)."""
    name = _safe(profile.name) or "Unknown patient"
    age = _age_from(profile.date_of_birth)  # from the birth date first: a stored age goes stale every birthday
    if age is None:
        age = profile.age
    gender = (profile.gender or "").strip()
    try:
        born = date.fromisoformat((profile.date_of_birth or "").strip()).strftime("%d %b %Y").lstrip("0")
    except ValueError:
        born = ""
    who = " · ".join(x for x in (f"{age} yrs" if age is not None else "", escape(gender.capitalize()), born) if x)
    blood = _safe(profile.blood_group) or "?"
    # lets a responder match the card to the person; re-checked so only a validated image is inlined
    photo = f'<img class="photo" src="{profile.photo}" alt="Photo of {name}" />' if profile.photo and PHOTO_PREFIX.match(profile.photo) else ""

    allergies = [escape(a.strip()) for a in re.split(r"[,;\n]", profile.allergies or "") if a.strip()]
    allergy = (f'<div class="strip" role="alert">{_icon(_I["warning"])}<span>ALLERGIC TO&nbsp; <b>{"&nbsp; · &nbsp;".join(allergies)}</b></span></div>'
               if allergies else f'<div class="strip">{_icon(_I["check"])}<span>No known allergies</span></div>')

    pregnancy = PREGNANCY_LABELS.get(profile.pregnancy_status or "", _safe(profile.pregnancy_status)) if gender.lower() == "female" else ""
    donor = "Registered donor" if (profile.organ_donor_status or "").lower() == "yes" else ""
    rows = "".join(
        f'<div class="row"><div class="ri" style="background:{tint};color:{color}">{_icon(_I[icon])}</div>'
        f'<div><div class="small">{label}</div><div class="val">{value}</div></div></div>'
        for icon, tint, color, label, value in (
            ("woman", "#fce4ec", "#ad1457", "PREGNANCY", pregnancy),
            ("pulse", "#e8f0fe", "#1a73e8", "CONDITIONS", _safe(profile.chronic_conditions)),
            ("medkit", "#e6f4ea", "#188038", "MEDICINES", _safe(profile.medications)),
            ("bandage", "#f3efff", "#6d28d9", "PAST SURGERIES", _safe(profile.surgeries)),
            ("heart", "#fdecea", "#c62828", "ORGAN DONOR", donor),
        ) if value)
    rows_block = f'<div class="card list">{rows}</div>' if rows else ""

    c_name, c_rel, c_phone = _split_contact(profile.emergency_contact)
    contact = ""
    if _safe(profile.emergency_contact):
        shown = escape(c_name) if c_name else _safe(profile.emergency_contact)
        rel = f'<span class="rel">&nbsp; {escape(c_rel)}</span>' if c_rel else ""
        number = f'<div class="phone">{c_phone[:5]} {c_phone[5:]}</div>' if c_phone and c_name else ""
        call = f'<a class="call" href="tel:{c_phone}" aria-label="Call emergency contact">{_icon(_I["call"], 20, "#fff")}</a>' if c_phone else ""
        contact = (f'<div class="card contact"><div class="ri" style="background:#fdecea;color:#c62828">{_icon(_I["people"], 20)}</div>'
                   f'<div class="grow"><div class="small">EMERGENCY CONTACT</div><div class="val">{shown}{rel}</div>{number}</div>{call}</div>')

    maps = "https://www.google.com/maps/search/?api=1&query="
    updated = profile.updated_at.strftime("%d %b %Y").lstrip("0") if profile.updated_at else ""

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex, nofollow" />
  <meta name="theme-color" content="#b71c1c" />
  <title>Emergency medical ID: {name}</title>
  <style>
    * {{ box-sizing: border-box; }}
    body {{ margin: 0; background: #f4f8fd; color: #1f2a44; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; }}
    .wrap {{ max-width: 560px; margin: 0 auto; padding: 16px; display: grid; gap: 14px; }}
    .id {{ position: relative; overflow: hidden; border-radius: 24px; padding: 20px 20px 16px; display: grid; gap: 18px; color: #fff;
           background: linear-gradient(135deg, #7f1414, #b71c1c 55%, #d93a2f); box-shadow: 0 12px 22px rgba(127,20,20,.35); }}
    .ring1 {{ position: absolute; right: -80px; top: -80px; width: 260px; height: 260px; border-radius: 50%; border: 34px solid rgba(255,255,255,.07); }}
    .ring2 {{ position: absolute; left: -60px; bottom: -110px; width: 220px; height: 220px; border-radius: 50%; background: rgba(0,0,0,.12); }}
    .top, .mid, .strip, .row, .contact {{ position: relative; display: flex; align-items: center; }}
    .top {{ justify-content: space-between; gap: 8px; }}
    .brand {{ display: flex; align-items: center; gap: 8px; font-size: 12px; font-weight: 900; letter-spacing: 1.3px; }}
    .mark {{ width: 24px; height: 24px; border-radius: 7px; background: #fff; color: #b71c1c; display: grid; place-items: center; }}
    .pill {{ font-size: 12px; font-weight: 700; background: rgba(0,0,0,.22); border-radius: 999px; padding: 4px 10px; white-space: nowrap; }}
    .mid {{ gap: 14px; }}
    .photo {{ width: 76px; height: 76px; border-radius: 50%; object-fit: cover; border: 3px solid rgba(255,255,255,.85); flex: none; }}
    .grow {{ flex: 1; min-width: 0; }}
    .name {{ font-size: 30px; font-weight: 800; letter-spacing: -.5px; line-height: 1.1; overflow-wrap: anywhere; }}
    .who {{ color: #ffd8d4; font-size: 14px; font-weight: 600; margin-top: 6px; }}
    .drop {{ width: 94px; height: 94px; border-radius: 50%; background: #fff; color: #b71c1c; flex: none; display: flex; flex-direction: column;
             align-items: center; justify-content: center; border: 4px solid rgba(255,255,255,.45); background-clip: padding-box; }}
    .drop b {{ font-size: 30px; font-weight: 900; line-height: 32px; }}
    .drop span {{ font-size: 10px; font-weight: 900; letter-spacing: 1.4px; }}
    .strip {{ gap: 10px; background: rgba(0,0,0,.25); border-radius: 14px; padding: 11px 14px; font-size: 14px; font-weight: 700; letter-spacing: .4px; }}
    .strip svg {{ flex: none; }}
    .strip b {{ font-weight: 900; }}
    .card {{ background: #fff; border-radius: 20px; box-shadow: 0 6px 14px rgba(31,42,68,.07); }}
    .list {{ padding: 0 16px; }}
    .row {{ gap: 14px; padding: 14px 0; }}
    .row + .row {{ border-top: 1px solid #d5dbe5; }}
    .ri {{ width: 38px; height: 38px; border-radius: 11px; display: grid; place-items: center; flex: none; }}
    .small {{ color: #5b6478; font-size: 11px; font-weight: 800; letter-spacing: 1px; }}
    .val {{ font-size: 16px; font-weight: 700; line-height: 21px; margin-top: 2px; }}
    .rel, .phone {{ color: #5b6478; font-size: 14px; font-weight: 600; }}
    .phone {{ letter-spacing: .3px; margin-top: 2px; }}
    .contact {{ gap: 14px; padding: 16px; }}
    .call {{ width: 48px; height: 48px; border-radius: 50%; background: #188038; display: grid; place-items: center; flex: none; }}
    .help {{ padding: 16px; display: grid; gap: 12px; }}
    .help h2 {{ margin: 0; font-size: 16px; font-weight: 700; }}
    .btns {{ display: flex; gap: 8px; }}
    .btn {{ flex: 1; display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 12px 4px; min-height: 48px; border-radius: 12px;
            border: 1px solid #dfe6f0; background: #fff; color: #1f2a44; font-size: 13px; font-weight: 600; text-decoration: none; }}
    .btn.red {{ flex-direction: row; justify-content: center; gap: 6px; background: #d93025; border-color: #d93025; color: #fff; font-size: 15px; font-weight: 700; }}
    .btn svg {{ color: #1a73e8; }}
    .btn.red svg {{ color: #fff; }}
    a:active {{ opacity: .8; }}
    a:focus-visible {{ outline: 3px solid #1f2a44; outline-offset: 2px; }}
    .foot {{ color: #5b6478; font-size: 13px; text-align: center; line-height: 1.5; padding: 4px 8px 12px; }}
    @media (max-width: 380px) {{ .name {{ font-size: 24px; }} .drop {{ width: 80px; height: 80px; }} .photo {{ width: 60px; height: 60px; }} }}
  </style>
</head>
<body>
  <main class="wrap">
    <section class="id" aria-label="Emergency medical ID">
      <div class="ring1"></div><div class="ring2"></div>
      <div class="top">
        <div class="brand"><span class="mark">{_icon(_I["pulse"], 14)}</span>EMERGENCY MEDICAL ID</div>
        {f'<span class="pill">Updated {updated}</span>' if updated else ''}
      </div>
      <div class="mid">
        {photo}
        <div class="grow"><h1 class="name" style="margin:0">{name}</h1>{f'<div class="who">{who}</div>' if who else ''}</div>
        <div class="drop" aria-label="Blood group {blood}">{_icon(_I["water"], 15)}<b>{blood}</b><span>BLOOD</span></div>
      </div>
      {allergy}
    </section>
    {rows_block}
    {contact}
    <section class="card help">
      <h2>Get help now</h2>
      <div class="btns">
        <a class="btn red" href="tel:108">{_icon(_I["call"], 20)}Ambulance 108</a>
        <a class="btn red" href="tel:112">{_icon(_I["alert"], 20)}Emergency 112</a>
      </div>
      <div class="btns">
        <a class="btn" href="{maps}hospital%20near%20me" target="_blank" rel="noopener">{_icon(_I["business"], 20)}Hospitals</a>
        <a class="btn" href="{maps}blood%20bank%20near%20me" target="_blank" rel="noopener">{_icon(_I["water"], 20)}Blood banks</a>
        <a class="btn" href="{maps}pharmacy%20near%20me" target="_blank" rel="noopener">{_icon(_I["medkit"], 20)}Pharmacies</a>
      </div>
    </section>
    <p class="foot">Check the photo matches the person before acting on this card.<br />OwnYourHealth emergency card · always the patient's latest details</p>
  </main>
</body>
</html>"""


def _ecard_not_found_html() -> str:
    return """<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>No Emergency Profile</title>
</head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#fff7ed;font-family:'Segoe UI',sans-serif;">
  <div style="max-width:420px;padding:32px;border-radius:24px;background:white;border:1px solid #fed7aa;box-shadow:0 20px 45px rgba(124,45,18,.08);text-align:center;">
    <div style="font-size:48px;margin-bottom:16px;">+</div>
    <h2 style="margin:0 0 10px;color:#9a3412;">No Emergency Profile Found</h2>
    <p style="margin:0;color:#6b7280;line-height:1.6;">This QR code does not currently point to a saved emergency e-card.</p>
  </div>
</body>
</html>"""
