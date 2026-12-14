"""One set of shared health details: the health profile and the emergency card stay in sync.

Blood group, allergies, conditions, medicines and the emergency contact live in both PatientProfile
(the health profile) and EmergencyQRProfile (the emergency card). Saving either form copies them to
the other, so the scanned card, the doctor's summary and the reminder always agree.
"""
import re
import secrets

from sqlalchemy.orm import Session

from app.models import EmergencyQRProfile, PatientProfile, User

# PatientProfile column -> EmergencyQRProfile column
SHARED = {"blood_group": "blood_group", "allergies": "allergies", "chronic_diseases": "chronic_conditions",
          "medications": "medications", "emergency_contact": "emergency_contact"}


def backfill_sql() -> list[str]:
    """Statements that fill each empty shared field from the other store. Run at startup: cards saved
    before the two forms were linked catch up without anyone re-saving. Never overwrites a filled value."""
    blank = "COALESCE(TRIM({}), '') = ''"
    stmts = []
    for hp, card in SHARED.items():
        stmts.append(f"UPDATE emergency_qr_profiles e SET {card} = p.{hp} FROM patient_profiles p "
                     f"WHERE p.user_id = e.patient_id AND {blank.format('e.' + card)} AND NOT {blank.format('p.' + hp)}")
        stmts.append(f"UPDATE patient_profiles p SET {hp} = e.{card} FROM emergency_qr_profiles e "
                     f"WHERE p.user_id = e.patient_id AND {blank.format('p.' + hp)} AND NOT {blank.format('e.' + card)}")
    return stmts


def card_ready(blood_group: str | None, emergency_contact: str | None) -> bool:
    """The emergency QR exists only once a responder would have the two things they need most."""
    return bool((blood_group or "").strip()) and len(re.sub(r"\D", "", emergency_contact or "")) >= 10


def ensure_card_token(card: EmergencyQRProfile) -> str:
    if not card.card_token:
        card.card_token = secrets.token_urlsafe(24)
    return card.card_token


def sync_to_card(db: Session, user: User, values: dict) -> EmergencyQRProfile:
    """Copy health-profile values (keyed by PatientProfile names) onto the emergency card. Caller commits."""
    card = db.query(EmergencyQRProfile).filter(EmergencyQRProfile.patient_id == user.id).first()
    if not card:
        card = EmergencyQRProfile(patient_id=user.id, name=user.display_name, phone=user.phone)
        db.add(card)
    for hp_field, card_field in SHARED.items():
        if hp_field in values:
            setattr(card, card_field, values[hp_field])
    if card_ready(card.blood_group, card.emergency_contact):
        ensure_card_token(card)
    return card


def sync_to_health(db: Session, card: EmergencyQRProfile) -> PatientProfile:
    """Copy the emergency card's shared values into the health profile. Caller commits."""
    hp = db.query(PatientProfile).filter(PatientProfile.user_id == card.patient_id).first()
    if not hp:
        hp = PatientProfile(user_id=card.patient_id)
        db.add(hp)
    for hp_field, card_field in SHARED.items():
        setattr(hp, hp_field, getattr(card, card_field))
    return hp
