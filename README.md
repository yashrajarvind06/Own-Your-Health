# OwnYourHealth

Patient-owned health records with consent-first sharing. Patients keep their reports in one place; a doctor
sees them only after scanning the patient's QR, stating a purpose and getting the patient's approval, for as
long as the patient allows. Every view is logged, and unusual access raises an alert.

**Live:** patient app <https://ownyourhealth.pages.dev> · doctor and lab web <https://ownyourhealth-doctor.pages.dev> · API <https://ownyourhealth.onrender.com>

## What's in the repo

| Folder | What it is | Stack |
|---|---|---|
| `backend/` | API, background OCR and AI, emergency card pages | Python FastAPI, SQLAlchemy 2, PostgreSQL |
| `mobile/` | Patient app, installable as a web app (PWA) | Expo SDK 58, React Native 0.88, Expo Router, TypeScript |
| `frontend/` | Doctor and lab web | React 18, Vite 7, Tailwind CSS 3, TypeScript |
| `keepalive/` | Cloudflare Worker that pings the API every 10 minutes | Cloudflare Workers cron |
| `scripts/` | `deploy_cloud.py` (first-time cloud setup), `deploy-demo.ps1` (laptop + tunnel demo) | |

## Features

- **Consent and access:** expiring patient QR; doctor states a purpose; patient picks record types and duration; one-tap revoke; doctor trust score (registry 40, hospital 20, feedback 30, peer endorsements 10).
- **Emergency card:** blood group, allergies, conditions, medicines and contact, readable by any responder who scans it, no login.
- **Misuse detection:** alerts for more than 10 patients an hour, opening records 12–5 AM IST, attempts without consent, and caregivers over 20 views a day.
- **AI summaries:** one-line summary per report, health snapshot, shareable history and a records assistant (Google Gemini).
- **Relevance decay:** prescriptions fade after 6 months, most reports after a year, imaging after 2 years; surgeries, allergies and discharge summaries never fade.
- **Records:** PDF and photo uploads read by OCR (Tesseract) for type, date and vitals; trends; trust badges; SHA-256 fingerprints; FHIR R4 export.
- **Sharing and family:** expiring share links; caregivers with chosen permissions.
- **Accounts:** email and password, or a one-time code by email (Brevo); password reset; ABHA and HPR checks against demo registries.

## Run it locally

Prerequisites: Python 3.10+, Node 22+, PostgreSQL, and for OCR [Tesseract](https://github.com/UB-Mannheim/tesseract/wiki) and [Poppler](https://github.com/oschwartz10612/poppler-windows) (on Windows, installed at `C:\Program Files\Tesseract-OCR` and `C:\poppler`).

**1. Backend** (port 8000)

```bash
cd backend
python -m venv venv
venv\Scripts\activate            # macOS/Linux: source venv/bin/activate
pip install -r requirements.txt
copy .env.example .env           # macOS/Linux: cp .env.example .env, then set DATABASE_URL
python -m uvicorn app.main:app --port 8000
```

Tables are created and migrated on start. Every setting is explained in `backend/.env.example`; only `DATABASE_URL` is needed to run.

**2. Patient app** (port 8081)

```bash
cd mobile
npm install
npx expo start --web --port 8081     # or: npx expo start, then scan with Expo Go
```

On a phone with Expo Go, copy `mobile/.env.example` to `mobile/.env` and set `EXPO_PUBLIC_API_BASE` to your PC's LAN IP.

**3. Doctor and lab web** (port 5173)

```bash
cd frontend
npm install
npm run dev
```

## Configuration

| File | Used by | Template |
|---|---|---|
| `backend/.env` | the API (local) | `backend/.env.example` |
| `backend/.env.deploy` | `scripts/deploy_cloud.py` | `backend/deploy.env.example` |
| `mobile/.env` | the patient app | `mobile/.env.example` |
| `frontend/.env.local` | the doctor web | `frontend/.env.example` |

Real keys never go in git: the `.env` files above are gitignored (`frontend/.env`, committed, holds only the local API address). In production the API's settings live in Render's environment, and `GEMINI_API_KEY` can also come from your system environment.

## Deployment

| Piece | Host | How it's deployed |
|---|---|---|
| API | Render (Docker, Singapore, free) | Pushes don't auto-deploy: trigger a deploy in Render's dashboard or through its API |
| Database and files | Supabase (Mumbai): Postgres and Storage | Row-level security locks every public table to the backend; re-applied on each start |
| Patient app | Cloudflare Pages project `ownyourhealth` | see below |
| Doctor web | Cloudflare Pages project `ownyourhealth-doctor` | see below |
| Keep-awake | Cloudflare Worker `ownyourhealth-keepalive` | `cd keepalive && npx wrangler@4 deploy` |

The Worker pings a public endpoint that runs one database lookup every 10 minutes. That keeps Render's free
instance from sleeping and Supabase's free project from pausing after a week without activity. If either
still happens: Render wakes on the next request, and a paused Supabase project is resumed from its dashboard.

**Patient app to Pages** (from `mobile/`):

```bash
set EXPO_PUBLIC_WEB_API_BASE=https://ownyourhealth.onrender.com
npx expo export -p web --clear --output-dir %TEMP%\oyh-pages\patient
```

Pages skips folders named `node_modules`, where Expo puts the icon fonts: rename
`assets\node_modules` in the output to `assets\vendor` and replace `/assets/node_modules/` with
`/assets/vendor/` in the built `.js` and `.html` files (`scripts/deploy-demo.ps1` shows the exact steps).
Then:

```bash
npx wrangler@4 pages deploy %TEMP%\oyh-pages\patient --project-name ownyourhealth --branch main
```

**Doctor web to Pages** (from `frontend/`):

```bash
set VITE_API_BASE=https://ownyourhealth.onrender.com
set VITE_PATIENT_APP_URL=https://ownyourhealth.pages.dev
npx vite build --outDir %TEMP%\oyh-pages\doctor --emptyOutDir
npx wrangler@4 pages deploy %TEMP%\oyh-pages\doctor --project-name ownyourhealth-doctor --branch main
```

## Demo identities

The ABDM registries are JSON fixtures in `backend/app/fixtures/` (`services/registry.py` is the swap point for the real ABDM sandbox).

| Who | Use |
|---|---|
| Patient (ABHA) | `91-1234-5678-9012` (Ram Singh), `91-2345-6789-0123`, `91-3456-7890-1234` (Rahul Singh), `91-4567-8901-2345` |
| Doctor (HPR) | any ID in `fixtures/hpr.json`, e.g. `HPR1234567890`; each ID links to one account only |
| Lab (HFR) | any ID in `fixtures/hfr.json` |

One email address holds one account. To try a doctor account with an address that already has a patient
account, use a `+` alias such as `yourname+doctor@gmail.com`.

## Checks

From `backend/`, with the API running locally:

```bash
python verify_features.py
python verify_security.py
python verify_registry.py
python verify_email_delivery.py
```

## Known limits

- Free hosting: 512 MB of memory on Render, so uploads are read one at a time in the background.
- Gemini's free tier allows about 20 requests per model per day.
- Sign-in codes go by email; SMS needs a paid provider.
- ABHA, HPR and HFR checks use demo registries, not the live government APIs.

---
*Built for the PICT Hackathon.*
