"""Seed a realistic five-year demo history for one patient: every record type, vitals for trends,
old and current records for relevance decay, patient/doctor/lab uploads for trust badges,
pre-filled AI summaries, and one deleted record to restore.

Fictional data for demos only. Re-running replaces the earlier demo records (report_id DEMO-*).

    cd backend
    venv\\Scripts\\python.exe scripts\\seed_demo_records.py --phone 9000000013 --create "Sharli Bhandari"
    venv\\Scripts\\python.exe scripts\\seed_demo_records.py --patient-id 147
"""
import argparse
import io
import sys
from datetime import date, datetime, timedelta
from hashlib import sha256
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from PIL import Image, ImageDraw, ImageFont  # noqa: E402

from app.auth import get_password_hash  # noqa: E402
from app.database import SessionLocal  # noqa: E402
from app.models import EmergencyQRProfile, MedicalReport, PatientProfile, User  # noqa: E402
from app.services.file_urls import get_s3  # noqa: E402
from app.services.records import RELEVANCE_DAYS  # noqa: E402

CLINIC = "Greenleaf Clinic, Pune"
LAB = "Northpoint Diagnostics, Pune"
HOSPITAL = "Riverside General Hospital, Pune"
GYN, GP, ENDO, SURGEON, ALLERGIST = "Dr. Meera Kulkarni (Gynaecologist)", "Dr. Arjun Rao (General Physician)", \
    "Dr. Neha Joshi (Endocrinologist)", "Dr. S. Iyer (General Surgeon)", "Dr. Kavita Shah (Allergist)"


def v(name, value, unit, target, status="normal"):
    return {"name": name, "value": str(value), "unit": unit, "target": target, "status": status}


def lab(day, by, hb, tsh, fbs, weight, a1c=None, vitd=None, extra=(), note=""):
    """A lab panel whose values move year to year, so trends and flags have something to show."""
    values = [v("Haemoglobin", hb, "g/dL", "12.0-15.5", "low" if hb < 12 else "normal"),
              v("TSH", tsh, "mIU/L", "0.4-4.5", "high" if tsh > 4.5 else "normal"),
              v("Fasting blood sugar", fbs, "mg/dL", "70-99", "high" if fbs >= 100 else "normal")]
    if a1c is not None:
        values.append(v("HbA1c", a1c, "%", "below 5.7", "high" if a1c >= 5.7 else "normal"))
    if vitd is not None:
        values.append(v("Vitamin D (25-OH)", vitd, "ng/mL", "30-100", "low" if vitd < 30 else "normal"))
    values += list(extra)
    flagged = [x for x in values if x["status"] != "normal"]
    one = "; ".join(f"{x['name']} {x['value']} {x['unit']}, {x['status']}" for x in flagged[:2]) or "All tested values within range"
    return dict(day=day, type="Lab Report", by=by, title="Laboratory Report", place=LAB, doctor="Pathologist: Dr. R. Menon",
                lines=[f"{x['name']}: {x['value']} {x['unit']}   (ref {x['target']})" for x in values] + ([note] if note else []),
                vitals={"glucose": fbs, "weight": weight}, values=values, one=one,
                takeaways=[f"{x['name']} is {x['status']}" for x in flagged] or ["Results are within the reference ranges"],
                discuss=["Ask whether any value needs a repeat test"] if flagged else [])


def visit(day, kind, doctor, place, lines, vitals, one, by="DOCTOR", takeaways=(), discuss=()):
    return dict(day=day, type=kind, by=by, title=kind, place=place, doctor=doctor, lines=lines, vitals=vitals, values=[],
                one=one, takeaways=list(takeaways), discuss=list(discuss))


def rx(day, doctor, meds, one, by="DOCTOR"):
    return dict(day=day, type="Prescription", by=by, title="Prescription", place=CLINIC, doctor=doctor,
                lines=["Rx"] + [f"{i}. {m}" for i, m in enumerate(meds, 1)], vitals={}, values=[], one=one,
                takeaways=[f"Prescribed: {m.split(' - ')[0]}" for m in meds], discuss=["Ask how long to continue these medicines"])


RECORDS = [
    dict(day=date(2021, 8, 3), type="Procedure / Treatment Summary", by="DOCTOR", title="Skin Prick Allergy Test", place=CLINIC, doctor=ALLERGIST,
         lines=["Indication: swelling of lips after eating cashew", "Peanut: wheal 9 mm (positive)", "Cashew / almond: wheal 7 mm (positive)",
                "Dust mite, pollen: negative", "Histamine control: positive; saline control: negative"],
         vitals={"heart_rate": 82}, values=[v("Peanut", "9 mm wheal", "", "under 3 mm", "abnormal"), v("Tree nuts", "7 mm wheal", "", "under 3 mm", "abnormal")],
         one="Skin prick test positive for peanut and tree nuts", takeaways=["Positive reaction to peanut and tree nuts"], discuss=["Ask about carrying an emergency antihistamine"]),
    dict(day=date(2021, 8, 10), type="Allergy", by="DOCTOR", title="Allergy Certificate", place=CLINIC, doctor=ALLERGIST,
         lines=["Confirmed food allergy: peanut and tree nuts (cashew, almond)", "Reaction: lip and throat swelling, hives",
                "Advice: strict avoidance; carry cetirizine 10 mg; seek emergency care for breathing difficulty"],
         vitals={}, values=[], one="Lifelong allergy to peanut and tree nuts", takeaways=["Avoid all nuts", "Carry an antihistamine"], discuss=[]),
    visit(date(2022, 2, 15), "OPD Visit Notes", GYN, CLINIC,
          ["Complaint: irregular periods for 8 months, acne, tiredness", "Exam: mild acne, BMI 23.1", "Plan: pelvic ultrasound, hormone panel, CBC, thyroid"],
          {"bp_systolic": 108, "bp_diastolic": 70, "heart_rate": 78, "weight": 58, "temperature": "98.4 F"},
          "Irregular periods and acne; ultrasound and blood tests advised"),
    dict(day=date(2022, 2, 20), type="Imaging", by="LAB", title="Ultrasound Pelvis", place=LAB, doctor="Radiologist: Dr. P. Desai",
         lines=["Uterus normal in size", "Both ovaries enlarged with 12-14 small peripheral follicles", "Impression: polycystic ovarian morphology"],
         vitals={}, values=[], one="Ultrasound shows polycystic ovaries", takeaways=["Ovaries show many small follicles"], discuss=["Ask what this means for PCOS"]),
    lab(date(2022, 2, 22), "LAB", 10.2, 5.8, 98, 58, extra=[v("Ferritin", 9, "ng/mL", "15-150", "low")], note="Impression: iron deficiency anaemia; raised TSH"),
    rx(date(2022, 3, 1), ENDO, ["Metformin 500 mg - once daily after dinner", "Ferrous sulphate 200 mg - once daily", "Levothyroxine 25 mcg - empty stomach, morning"],
       "Started metformin, iron and levothyroxine"),
    lab(date(2022, 6, 14), "LAB", 11.0, 4.2, 102, 60, extra=[v("Ferritin", 18, "ng/mL", "15-150")]),
    dict(day=date(2022, 9, 16), type="Surgery", by="DOCTOR", title="Operation Note", place=HOSPITAL, doctor=SURGEON,
         lines=["Procedure: laparoscopic appendectomy", "Findings: inflamed appendix, no perforation", "Anaesthesia: general; no complications"],
         vitals={"bp_systolic": 118, "bp_diastolic": 76, "heart_rate": 104, "temperature": "101.2 F"}, values=[],
         one="Laparoscopic appendix removal, no complications", takeaways=["Appendix removed by keyhole surgery"], discuss=[]),
    dict(day=date(2022, 9, 19), type="Discharge Summary", by="DOCTOR", title="Discharge Summary", place=HOSPITAL, doctor=SURGEON,
         lines=["Admitted 15 Sep 2022 with acute appendicitis", "Laparoscopic appendectomy on 16 Sep 2022", "Discharged stable on day 3",
                "Medicines: paracetamol 650 mg as needed for 5 days", "Review in 10 days"],
         vitals={"bp_systolic": 112, "bp_diastolic": 72, "heart_rate": 84, "temperature": "98.6 F"}, values=[],
         one="Discharged 3 days after appendix surgery, recovering well", takeaways=["Recovered well after surgery"], discuss=["Ask when normal exercise can resume"]),
    visit(date(2022, 10, 1), "Follow-up Notes", SURGEON, HOSPITAL, ["Port sites healed", "No pain or fever", "Cleared for normal activity"],
          {"bp_systolic": 110, "bp_diastolic": 70, "weight": 59}, "Surgical wounds healed; back to normal activity"),
    lab(date(2023, 1, 10), "PATIENT", 11.8, 3.1, 104, 63, a1c=5.6),
    visit(date(2023, 4, 5), "OPD Visit Notes", ENDO, CLINIC, ["PCOS review", "Cycles more regular on metformin", "Weight up 5 kg in a year; diet and exercise advised"],
          {"bp_systolic": 114, "bp_diastolic": 74, "heart_rate": 80, "weight": 64}, "PCOS review: periods more regular, weight rising"),
    rx(date(2023, 4, 5), ENDO, ["Metformin 500 mg - twice daily", "Levothyroxine 25 mcg - morning", "Ferrous sulphate 200 mg - stop after this strip"], "Metformin increased to twice daily"),
    lab(date(2023, 8, 21), "LAB", 12.2, 2.8, 108, 65, a1c=5.8, vitd=14, note="Impression: vitamin D deficiency; HbA1c in prediabetes range"),
    rx(date(2023, 8, 24), GP, ["Cholecalciferol 60,000 IU - once a week for 8 weeks", "Calcium carbonate 500 mg - once daily"], "Weekly vitamin D for 8 weeks"),
    lab(date(2024, 1, 18), "PATIENT", 12.4, 2.6, 112, 66, a1c=5.9, vitd=28),
    dict(day=date(2024, 3, 11), type="Imaging", by="LAB", title="X-Ray Chest PA View", place=LAB, doctor="Radiologist: Dr. P. Desai",
         lines=["Lung fields clear", "No consolidation or effusion", "Heart size normal", "Impression: normal chest X-ray"],
         vitals={}, values=[], one="Normal chest X-ray", takeaways=["No sign of pneumonia"], discuss=[]),
    visit(date(2024, 3, 11), "OPD Visit Notes", GP, CLINIC, ["Cough and fever for 4 days", "Chest: scattered wheeze", "Diagnosis: acute bronchitis"],
          {"bp_systolic": 116, "bp_diastolic": 76, "heart_rate": 96, "temperature": "100.4 F", "weight": 66}, "Acute bronchitis with fever"),
    rx(date(2024, 3, 11), GP, ["Azithromycin 500 mg - once daily for 3 days", "Paracetamol 650 mg - if fever", "Levocetirizine 5 mg - at night for 5 days"], "Antibiotic course for bronchitis"),
    visit(date(2024, 7, 2), "Follow-up Notes", ENDO, CLINIC, ["Started daily 40-minute walks and diet plan", "Energy better"],
          {"bp_systolic": 112, "bp_diastolic": 72, "heart_rate": 76, "weight": 65}, "Lifestyle plan started; weight starting to fall", by="PATIENT"),
    lab(date(2024, 11, 20), "LAB", 12.7, 2.4, 104, 63, a1c=5.7, vitd=31),
    lab(date(2025, 3, 15), "PATIENT", 12.8, 2.3, 98, 61, a1c=5.5),
    dict(day=date(2025, 6, 9), type="Imaging", by="LAB", title="Ultrasound Pelvis (Follow-up)", place=LAB, doctor="Radiologist: Dr. P. Desai",
         lines=["Ovaries normal in size", "Fewer peripheral follicles than 2022 scan", "Impression: improvement in polycystic morphology"],
         vitals={}, values=[], one="Follow-up ultrasound shows improvement", takeaways=["Ovaries look better than in 2022"], discuss=[]),
    visit(date(2025, 7, 1), "Follow-up Notes", GYN, CLINIC, ["Regular cycles for 6 months", "Acne improved", "Continue lifestyle measures"],
          {"bp_systolic": 112, "bp_diastolic": 72, "heart_rate": 74, "weight": 60}, "PCOS well controlled; cycles regular"),
    lab(date(2025, 9, 25), "LAB", 12.9, 2.2, 94, 59, a1c=5.4, vitd=34),
    rx(date(2025, 12, 3), ENDO, ["Metformin 500 mg - once daily (dose reduced)", "Levothyroxine 25 mcg - morning"], "Metformin reduced to once daily"),
    visit(date(2026, 3, 18), "OPD Visit Notes", GP, CLINIC, ["Annual health check", "No complaints", "Advised yearly blood tests"],
          {"bp_systolic": 110, "bp_diastolic": 70, "heart_rate": 74, "weight": 58, "temperature": "98.2 F"}, "Annual check-up, all normal"),
    lab(date(2026, 3, 18), "LAB", 13.0, 2.1, 92, 58, a1c=5.3,
        extra=[v("Total cholesterol", 162, "mg/dL", "below 200"), v("LDL", 92, "mg/dL", "below 100")]),
    rx(date(2026, 8, 12), ENDO, ["Levothyroxine 25 mcg - morning", "Cholecalciferol 60,000 IU - once a month"], "Thyroid tablet continued; monthly vitamin D"),
    lab(date(2026, 10, 7), "LAB", 13.1, 2.0, 90, 57, a1c=5.2, vitd=38),
    dict(day=date(2026, 11, 10), type="Other", by="PATIENT", title="Vaccination Certificate", place=CLINIC, doctor=GP,
         lines=["HPV vaccine (Gardasil 9): dose 2 of 2", "Tetanus-diphtheria booster: given", "Next due: Td booster in 2036"],
         vitals={}, values=[], one="HPV course completed; tetanus booster given", takeaways=["Vaccinations up to date"], discuss=[]),
    visit(date(2026, 11, 28), "OPD Visit Notes", GP, CLINIC, ["Sore throat and mild fever for 2 days", "Throat congested", "Viral pharyngitis; fluids and rest"],
          {"bp_systolic": 110, "bp_diastolic": 70, "heart_rate": 88, "temperature": "99.8 F", "weight": 56}, "Viral sore throat with mild fever"),
]
# A duplicate upload the patient deleted: shows the restorable "deleted items" list
DELETED = dict(lab(date(2025, 9, 25), "PATIENT", 12.9, 2.2, 94, 59, a1c=5.4, vitd=34), deleted=True)
UPLOADER = {"PATIENT": "UNVERIFIED", "DOCTOR": "DOCTOR_VERIFIED", "LAB": "LAB_VERIFIED"}


def _font(size, bold=False):
    try:
        return ImageFont.truetype(f"C:/Windows/Fonts/{'arialbd' if bold else 'arial'}.ttf", size)
    except OSError:
        return ImageFont.load_default()


def render_pdf(rec: dict, patient: str, dob: str) -> bytes:
    """One A4 page at 150 dpi, letterhead style, so the record opens like a real scanned document."""
    img = Image.new("RGB", (1240, 1754), "white")
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, 1240, 150], fill="#1f3a5f")
    d.text((70, 40), rec["place"], font=_font(40, True), fill="white")
    d.text((70, 98), rec["doctor"], font=_font(26), fill="#dbe4f0")
    d.text((70, 200), rec["title"].upper(), font=_font(36, True), fill="#1f3a5f")
    d.text((70, 270), f"Patient: {patient}      DOB: {dob}      Sex: F", font=_font(26), fill="#333")
    d.text((70, 310), f"Date: {rec['day'].strftime('%d %b %Y')}      Ref: {rec['ref']}", font=_font(26), fill="#333")
    d.line([70, 370, 1170, 370], fill="#c8d0da", width=2)
    y = 410
    vit = rec["vitals"]
    if any(k in vit for k in ("bp_systolic", "heart_rate", "temperature")):
        bits = [f"BP {vit['bp_systolic']}/{vit['bp_diastolic']} mmHg" if "bp_systolic" in vit else "",
                f"Pulse {vit['heart_rate']}/min" if "heart_rate" in vit else "",
                f"Temp {vit['temperature']}" if "temperature" in vit else "", f"Weight {vit['weight']} kg" if "weight" in vit else ""]
        d.text((70, y), "Vitals: " + "   ".join(b for b in bits if b), font=_font(28, True), fill="#111")
        y += 70
    for line in rec["lines"]:
        d.text((70, y), line, font=_font(28, line == "Rx"), fill="#111")
        y += 52
    d.line([70, 1560, 1170, 1560], fill="#c8d0da", width=2)
    d.text((70, 1585), "SAMPLE DOCUMENT - generated demo data for OwnYourHealth, not a real medical record", font=_font(22), fill="#9a3412")
    d.text((70, 1630), rec["doctor"], font=_font(24), fill="#555")
    buf = io.BytesIO()
    img.save(buf, "PDF", resolution=150)
    return buf.getvalue()


def find_patient(db, args):
    if args.patient_id:
        return db.get(User, args.patient_id)
    q = db.query(User).filter(User.role == "patient")
    if args.phone:
        return q.filter(User.phone == args.phone).first()
    return q.filter(User.email == args.email).first()


def main():
    ap = argparse.ArgumentParser()
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--patient-id", type=int)
    g.add_argument("--phone")
    g.add_argument("--email")
    ap.add_argument("--create", metavar="NAME", help="create the patient (with Sharli's emergency card) if not found; local use")
    args = ap.parse_args()

    db = SessionLocal()
    patient = find_patient(db, args)
    if not patient and args.create:
        if not args.phone:
            sys.exit("--create needs --phone")
        patient = User(email=f"patient.{args.phone}@users.ownyourhealth.in", phone=args.phone, phone_verified_at=datetime.utcnow(),
                       hashed_password=get_password_hash(sha256(str(datetime.utcnow()).encode()).hexdigest()), role="patient", display_name=args.create,
                       health_alerts_enabled=True)  # demo account: show the pattern alerts straight away
        db.add(patient)
        db.flush()
        db.add(PatientProfile(user_id=patient.id))
        db.add(EmergencyQRProfile(patient_id=patient.id, name=args.create, phone=args.phone, gender="female", date_of_birth="2006-03-13", age=20,
                                  allergies="Nuts", emergency_contact="Nitin Bhandari (Father)",
                                  chronic_conditions="PCOS, Hypothyroidism", medications="Levothyroxine 25 mcg"))
        db.commit()
        print(f"created patient {patient.id}")
    if not patient or patient.role != "patient":
        sys.exit("patient not found")

    card = db.query(EmergencyQRProfile).filter(EmergencyQRProfile.patient_id == patient.id).first()
    name = (card.name if card and card.name else None) or patient.display_name or "Patient"
    dob = card.date_of_birth if card and card.date_of_birth else "2006-03-13"
    s3, bucket = get_s3()

    old = db.query(MedicalReport).filter(MedicalReport.patient_id == patient.id, MedicalReport.report_id.like("DEMO-%")).all()
    for r in old:
        (Path("storage") / r.file_key).unlink(missing_ok=True)
        if s3:
            s3.delete_object(Bucket=bucket, Key=r.file_key)
        db.delete(r)
    db.commit()

    for i, rec in enumerate(RECORDS + [DELETED], 1):
        assert rec["type"] in RELEVANCE_DAYS, rec["type"]
        rec = {**rec, "ref": f"DEMO-{i:03d}"}
        data = render_pdf(rec, name, dob)
        slug = rec["title"].lower().replace(" ", "_").replace("(", "").replace(")", "").replace("/", "-")
        key = f"reports/{patient.id}/demo_{i:03d}_{rec['day']:%Y%m%d}_{slug}.pdf"
        path = Path("storage") / key
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        if s3:
            s3.put_object(Bucket=bucket, Key=key, Body=data, ContentType="application/pdf")
        when = datetime.combine(rec["day"], datetime.min.time()) + timedelta(hours=10)
        reviewed = rec["by"] == "PATIENT" and i % 2 == 0  # some patient uploads later checked by a doctor
        db.add(MedicalReport(
            patient_id=patient.id, filename=Path(key).name, mime_type="application/pdf", file_key=key,
            sha256_hash=sha256(data).hexdigest(), report_id=rec["ref"], blockchain_tx="",
            extracted_text="\n".join([rec["title"], rec["place"], rec["doctor"]] + rec["lines"]),
            summary=rec["one"][:255], report_date=when, record_type=rec["type"],
            uploaded_by=rec["by"], uploaded_by_user_id=patient.id if rec["by"] == "PATIENT" else None,
            reviewed_at=when + timedelta(days=3) if reviewed else None,
            deleted_at=datetime.utcnow() if rec.get("deleted") else None,
            ai_summary=rec["one"][:300], ai_status="DONE",
            ai_details={"summary": rec["one"], "values": rec["values"], "takeaways": rec["takeaways"], "discuss": rec["discuss"]},
            created_at=when + timedelta(hours=2),
            **{k: rec["vitals"].get(k) for k in ("bp_systolic", "bp_diastolic", "heart_rate", "glucose", "weight", "temperature")},
        ))
    db.commit()
    print(f"seeded {len(RECORDS)} records (+1 deleted) for patient {patient.id} ({name}); files in S3: {bool(s3)}")


if __name__ == "__main__":
    main()
