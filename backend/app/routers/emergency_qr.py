import io
import os
import re
import secrets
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
from app.models import EmergencyQRProfile, User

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


def _ensure_card_token(profile: EmergencyQRProfile) -> str:
    if not profile.card_token:
        profile.card_token = secrets.token_urlsafe(24)
    return profile.card_token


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
    _ensure_card_token(profile)

    db.commit()
    db.refresh(profile)
    return {"patient_id": user.id, "card_token": profile.card_token, "message": "Saved successfully"}


@router.get("/me")
def get_my_qr_profile(
    user: User = Depends(require_role("patient")),
    db: Session = Depends(get_db),
):
    profile = db.query(EmergencyQRProfile).filter(
        EmergencyQRProfile.patient_id == user.id
    ).first()

    if not profile:
        return {"exists": False}
    if not profile.card_token:  # profiles saved before card tokens existed
        _ensure_card_token(profile)
        db.commit()

    return {
        "exists": True,
        "patient_id": user.id,
        "card_token": profile.card_token,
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


def _row(label: str, value: Optional[str]) -> str:
    shown = _safe(value)
    if not shown:
        shown = "<span style='color:#94a3b8;font-style:italic;'>Not specified</span>"
    return f"""
    <div class="row">
      <div class="label">{label}</div>
      <div class="value">{shown}</div>
    </div>
    """


def _build_ecard_html(profile: EmergencyQRProfile) -> str:
    name = _safe(profile.name) or "Unknown Patient"
    phone = _safe(profile.phone)
    donor = "Yes" if (profile.organ_donor_status or "").lower() == "yes" else "No"
    if donor == "Yes" and _safe(profile.organ_donor_details):
        donor = f"Yes - {_safe(profile.organ_donor_details)}"

    age = _age_from(profile.date_of_birth)  # from the birth date first: a stored age goes stale every birthday
    if age is None:
        age = profile.age
    female = (profile.gender or "").lower() == "female"
    try:
        born = date.fromisoformat((profile.date_of_birth or "").strip())
        born_text = f"Born {born.day} {born:%b %Y}"
    except ValueError:
        born_text = _safe(profile.date_of_birth) and f"Born {_safe(profile.date_of_birth)}"
    who = " · ".join(x for x in [_safe((profile.gender or "").capitalize()), born_text] if x)

    # lets a paramedic match the card to the person; re-checked so only a validated image is inlined
    photo = (
        f'<img class="photo" src="{profile.photo}" alt="Photo of {name}" />'
        if profile.photo and PHOTO_PREFIX.match(profile.photo) else ""
    )

    def field(label: str, value: Optional[str], kind: str = "") -> str:
        return f'<div class="field {kind}"><div class="label">{label}</div><div class="field-value">{_safe(value) or "&ndash;"}</div></div>'

    fields = "".join([
        field("Blood group", profile.blood_group, "blood"),
        field("Age", str(age) if age is not None else None),
        # only asked of women, so nobody else gets an empty field
        field("Pregnancy", PREGNANCY_LABELS.get(profile.pregnancy_status or "", profile.pregnancy_status)) if female else "",
    ])

    allergies = _safe(profile.allergies)
    # Allergies are what a paramedic must see first after who this is, so they get the only loud box
    allergy_box = (
        f'<div class="alert"><div class="alert-label">Allergies</div><div class="alert-value">{allergies}</div></div>'
        if allergies else '<div class="alert none"><div class="alert-label">Allergies</div><div class="alert-value">No known allergies</div></div>'
    )

    contact = _safe(profile.emergency_contact)
    digits = re.findall(r"\d{10}", profile.emergency_contact or "")
    call = f'<a class="call" href="tel:{digits[-1]}">Call</a>' if digits else ""
    contact_box = (
        f'<div class="contact"><div><div class="label">Emergency contact</div><div class="value">{contact}</div></div>{call}</div>'
        if contact else ""
    )

    summary = "".join(
        [
            _row("Current medications", profile.medications),
            _row("Chronic conditions", profile.chronic_conditions),
            _row("Past surgeries", profile.surgeries),
            _row("Organ donor", donor),
        ]
    )

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Emergency Health Card - {name}</title>
  <style>
    * {{ box-sizing: border-box; }}
    body {{ margin: 0; min-height: 100vh; font-family: 'Segoe UI', system-ui, -apple-system, sans-serif; background: #f1f5f9; color: #0f172a; padding: 24px 16px; }}
    .card {{ max-width: 560px; margin: 0 auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; overflow: hidden; box-shadow: 0 1px 2px rgba(15, 23, 42, .06), 0 12px 32px rgba(15, 23, 42, .06); }}
    .strip {{ display: flex; align-items: center; justify-content: space-between; gap: 10px; background: #8b1e1e; color: #fff; padding: 11px 20px; font-size: 11px; font-weight: 700; letter-spacing: 1.8px; text-transform: uppercase; }}
    .cross {{ display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; margin-right: 9px; border-radius: 4px; background: #fff; color: #8b1e1e; font-size: 14px; font-weight: 900; line-height: 1; vertical-align: -4px; }}
    .phone {{ font-size: 12px; letter-spacing: .4px; opacity: .9; }}
    .body {{ padding: 22px 20px; display: grid; gap: 18px; }}
    .who {{ display: flex; align-items: center; gap: 16px; }}
    .photo {{ width: 76px; height: 92px; border-radius: 6px; object-fit: cover; flex-shrink: 0; border: 1px solid #e2e8f0; }}
    .name {{ font-size: 24px; font-weight: 700; letter-spacing: -.3px; line-height: 1.2; }}
    .meta {{ margin-top: 4px; color: #64748b; font-size: 14px; }}
    .fields {{ display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; border-top: 1px solid #e2e8f0; border-bottom: 1px solid #e2e8f0; padding: 12px 0; }}
    .field {{ padding: 0 14px; }}
    .field + .field {{ border-left: 1px solid #e2e8f0; }}
    .field:first-child {{ padding-left: 0; }}
    .field-value {{ font-size: 20px; font-weight: 700; }}
    .field.blood .field-value {{ color: #8b1e1e; font-size: 24px; }}
    .alert {{ background: #fef2f2; border-left: 4px solid #b91c1c; padding: 12px 16px; }}
    .alert-label {{ color: #b91c1c; font-size: 11px; font-weight: 700; letter-spacing: 1.4px; text-transform: uppercase; }}
    .alert-value {{ margin-top: 2px; color: #7f1d1d; font-size: 18px; font-weight: 700; line-height: 1.35; }}
    .alert.none {{ background: #f8fafc; border-left-color: #cbd5e1; }}
    .alert.none .alert-label, .alert.none .alert-value {{ color: #64748b; }}
    .alert.none .alert-value {{ font-size: 15px; }}
    .contact {{ display: flex; align-items: center; justify-content: space-between; gap: 12px; border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px 16px; }}
    .call {{ flex-shrink: 0; background: #166534; color: #fff; text-decoration: none; font-size: 14px; font-weight: 700; border-radius: 8px; padding: 9px 18px; }}
    .section {{ border: 1px solid #e2e8f0; border-radius: 10px; padding: 2px 16px; }}
    .row {{ padding: 11px 0; border-bottom: 1px solid #f1f5f9; }}
    .row:last-child {{ border-bottom: none; }}
    .label {{ color: #64748b; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 1.2px; margin-bottom: 3px; }}
    .value {{ color: #0f172a; font-size: 15px; line-height: 1.45; font-weight: 600; white-space: pre-line; }}
    .footer {{ padding: 12px 20px 14px; color: #94a3b8; font-size: 11px; border-top: 1px solid #f1f5f9; background: #f8fafc; display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; }}
    @media (max-width: 480px) {{ body {{ padding: 10px; }} .name {{ font-size: 21px; }} .photo {{ width: 64px; height: 78px; }} .field {{ padding: 0 10px; }} .field-value {{ font-size: 17px; }} }}
    @media print {{ body {{ background: #fff; padding: 0; }} .card {{ box-shadow: none; }} .call {{ display: none; }} }}
  </style>
</head>
<body>
  <div class="card">
    <div class="strip"><span><span class="cross">+</span>Emergency medical ID</span>{f'<span class="phone">{phone}</span>' if phone else ""}</div>
    <div class="body">
      <div class="who">
        {photo}
        <div><div class="name">{name}</div>{f'<div class="meta">{who}</div>' if who else ""}</div>
      </div>
      <div class="fields">{fields}</div>
      {allergy_box}
      {contact_box}
      <div class="section">{summary}</div>
    </div>
    <div class="footer"><span>OwnYourHealth emergency card</span><span>Always shows the latest saved details. Confirm with the patient or contact when possible.</span></div>
  </div>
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
