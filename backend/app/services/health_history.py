"""The patient's health history: one Gemini pass over all their records, saved and shareable with a doctor.

Falls back to a rule-based history (from the patient snapshot) when Gemini is off or fails.
"""
from datetime import datetime

from sqlalchemy.orm import Session

from app.models import HealthHistory, HealthHistoryShare, MedicalReport, User
from app.services import ai
from app.services.records import _record_date, health_insights, one_line_summary, patient_summary

SYSTEM = (
    "You write a patient's health history from their own records. The patient reads it first, so speak to them "
    "as 'you' in plain words a non-doctor understands; a short clinical note at the end is for doctors they share "
    "it with. Use only facts in the records; never invent. Do not diagnose beyond what the records state and give "
    "no new treatment advice; you may repeat what their doctor said. Cite the record ids each item comes from in "
    "report_ids.\n"
    "headline: at most 8 words, the single most important thing right now (e.g. 'Your diabetes is getting better').\n"
    "overview: 2-3 short sentences to the patient: what is going on, what changed recently, what comes next.\n"
    "doctor_note: 1-2 clinical lines for a doctor, standard abbreviations allowed.\n"
    "conditions: detail is one short line (under 10 words); status is improving, stable or worse only when the "
    "records show it, else unknown.\n"
    "medications: name with strength; detail says how to take it (how often, with food, until when) if recorded.\n"
    "trends: one per measurement. change reads like '7.8% → 6.9% · Sep to Dec' (or the single value and date). "
    "verdict: better or worse for the patient's health (a falling HbA1c, sugar or LDL is better), steady, or "
    "single when there is only one reading. direction is the raw rising/falling/stable.\n"
    "next_steps: follow-ups, repeat tests or visits a doctor asked for; due as month and year when the record "
    "date and interval allow (a 3-month repeat from 19 Dec 2026 is due Mar 2027), else empty.\n"
    "events: newest first, title under 8 words."
)
_ITEM = {"type": "OBJECT", "properties": {
    "name": {"type": "STRING"}, "detail": {"type": "STRING"},
    "report_ids": {"type": "ARRAY", "items": {"type": "INTEGER"}}}, "required": ["name", "detail", "report_ids"]}
_IDS = {"type": "ARRAY", "items": {"type": "INTEGER"}}
SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "headline": {"type": "STRING"},
        "overview": {"type": "STRING"},
        "doctor_note": {"type": "STRING"},
        "conditions": {"type": "ARRAY", "items": {"type": "OBJECT", "properties": {
            "name": {"type": "STRING"}, "detail": {"type": "STRING"},
            "status": {"type": "STRING", "enum": ["improving", "stable", "worse", "unknown"]},
            "report_ids": _IDS}, "required": ["name", "detail", "status", "report_ids"]}},
        "medications": {"type": "ARRAY", "items": _ITEM},
        "allergies": {"type": "ARRAY", "items": {"type": "STRING"}},
        "trends": {"type": "ARRAY", "items": {"type": "OBJECT", "properties": {
            "name": {"type": "STRING"}, "change": {"type": "STRING"},
            "direction": {"type": "STRING", "enum": ["rising", "falling", "stable"]},
            "verdict": {"type": "STRING", "enum": ["better", "worse", "steady", "single"]},
            "report_ids": _IDS}, "required": ["name", "change", "direction", "verdict", "report_ids"]}},
        "next_steps": {"type": "ARRAY", "items": {"type": "OBJECT", "properties": {
            "title": {"type": "STRING"}, "due": {"type": "STRING"}, "report_ids": _IDS}, "required": ["title", "report_ids"]}},
        "events": {"type": "ARRAY", "items": {"type": "OBJECT", "properties": {
            "date": {"type": "STRING"}, "title": {"type": "STRING"}, "detail": {"type": "STRING"},
            "report_ids": _IDS}, "required": ["date", "title", "report_ids"]}},
    },
    "required": ["headline", "overview", "doctor_note", "conditions", "medications", "allergies", "trends", "next_steps", "events"],
}
MAX_REPORTS = 40


def _reports(db: Session, patient_id: int) -> list[MedicalReport]:
    rows = db.query(MedicalReport).filter(MedicalReport.patient_id == patient_id, MedicalReport.deleted_at.is_(None)).all()
    return sorted(rows, key=_record_date, reverse=True)


def _rules(snapshot: dict, insights: list[str], reports: list[MedicalReport]) -> dict:
    item = lambda name: {"name": name, "detail": "", "report_ids": []}
    return {
        "overview": snapshot["overview"],
        "conditions": [item(c) for c in snapshot["chronic_conditions"]],
        "medications": [item(m) for m in snapshot["current_medications"]],
        "allergies": snapshot["allergies"],
        "trends": [{"name": i, "change": "", "direction": "rising" if "increasing" in i else "falling", "report_ids": []}
                   for i in insights if "values" in i],
        "events": [{"date": t["date"], "title": t["summary"], "detail": "", "report_ids": [t["id"]]} for t in snapshot["recent_tests"]],
        "next_steps": [{"title": r.dictation["follow_up"], "due": "", "report_ids": [r.id]} for r in reports if (r.dictation or {}).get("follow_up")][:3],
        "doctor_note": snapshot["overview"],
    }


def _voice_note(r: MedicalReport) -> str:
    """A doctor's dictated note, as words the model can read: what was said and what it was turned into."""
    d = r.dictation or {}
    if not d:
        return ""
    meds = "; ".join(" ".join(str(m.get(k) or "") for k in ("name", "dose", "frequency", "duration", "notes")).strip() for m in d.get("medicines") or [])
    return (f" Doctor's voice note: \"{(d.get('transcript') or '')[:600]}\"" + (f" Medicines: {meds}." if meds else "")
            + (f" Advice: {'; '.join(d.get('advice') or [])}." if d.get("advice") else "")
            + (f" Follow-up: {d['follow_up']}." if d.get("follow_up") else ""))


def generate(db: Session, patient: User) -> HealthHistory:
    reports = _reports(db, patient.id)
    snapshot = patient_summary(db, patient)
    content, source = None, "RULES"
    if ai.enabled() and reports:
        profile = (f"Patient: age {snapshot['age']}, gender {snapshot['gender']}, blood group {snapshot['blood_group']}. "
                   f"Self-reported conditions: {', '.join(snapshot['chronic_conditions']) or 'none'}; medicines: "
                   f"{', '.join(snapshot['current_medications']) or 'none'}; allergies: {', '.join(snapshot['allergies']) or 'none'}.")
        lines = []
        for r in reports[:MAX_REPORTS]:
            d = r.ai_details or {}
            values = "; ".join(f"{v.get('name')} {v.get('value')} {v.get('unit') or ''} ({v.get('status')})" for v in d.get("values") or [])
            lines.append(f"[id {r.id}] {_record_date(r).date().isoformat()} {r.record_type or 'Other'} by {r.uploaded_by}: "
                         f"{one_line_summary(r)}. {d.get('summary') or ''} {('Values: ' + values) if values else ''} "
                         f"{('Text: ' + (r.extracted_text or '')[:800]) if not r.ai_details and r.extracted_text else ''}"
                         f"{_voice_note(r)}")
        today = f"Today is {datetime.utcnow().date().isoformat()}.\n"
        content = ai.generate_json(SYSTEM, [{"text": today + profile + "\nRecords, newest first:\n" + "\n".join(lines)}], SCHEMA, budget=75)
        if content:
            source = "AI"
            known = {r.id for r in reports}  # drop citations to records that don't exist
            for key in ("conditions", "medications", "trends", "next_steps", "events"):
                for row in content.get(key) or []:
                    row["report_ids"] = [i for i in row.get("report_ids") or [] if i in known]
    if not content:
        content = _rules(snapshot, health_insights(db, patient), reports)

    h = db.query(HealthHistory).filter(HealthHistory.patient_id == patient.id).first() or HealthHistory(patient_id=patient.id)
    h.content, h.source, h.report_count, h.generated_at = content, source, len(reports), datetime.utcnow()
    db.add(h)
    db.commit()
    return h


def serialize(db: Session, patient_id: int, h: HealthHistory | None) -> dict:
    count = len(_reports(db, patient_id))
    shares = (db.query(HealthHistoryShare, User).join(User, HealthHistoryShare.doctor_id == User.id)
              .filter(HealthHistoryShare.patient_id == patient_id, HealthHistoryShare.revoked_at.is_(None)).all())
    return {
        "ai_enabled": ai.enabled(),
        "report_count": count,
        "history": None if not h else {
            **h.content, "source": h.source, "report_count": h.report_count,
            "generated_at": h.generated_at.isoformat(), "stale": h.report_count != count,
        },
        "shared_with": [{"doctor_id": d.id, "doctor_name": d.display_name or d.email, "since": s.created_at.isoformat()} for s, d in shares],
    }
