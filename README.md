# Tracking Scanner

Mobile-first package receiving and reconciliation for expected tracking manifests and physical package scans.

## Architecture

- Next.js App Router, React, strict TypeScript, Tailwind CSS.
- Supabase Auth and PostgreSQL with RLS.
- Central tracking normalization in `src/lib/tracking/normalize.ts`.
- Authoritative scan matching in the `process_physical_scan` PostgreSQL function.
- Browser OCR boundary in `src/lib/ocr/browser-ocr.ts` using Tesseract for images and PDF text extraction.
- Bluetooth scanners are supported through continuous focused keyboard/HID input.
- Camera scanning uses `@zxing/browser` behind `CameraScanner`.
- USPS Firm Delivery Receipt manifests use a known-layout parser before generic OCR fallback.
- Offline scan protection stores failed scan submissions in localStorage and lets the user sync them.

## Prerequisites

- Node.js 22 or compatible current LTS.
- A Supabase project.
- HTTPS for production camera/PWA use.

## Setup

```bash
npm install
cp .env.example .env.local
```

Add:

```bash
NEXT_PUBLIC_SUPABASE_URL=...
NEXT_PUBLIC_SUPABASE_ANON_KEY=...
```

Apply the migrations in `supabase/migrations/` through the Supabase SQL editor or CLI.

Migration chain note:

- `0001` through `0008` represent the current intended database state.
- `0004_field_reliability_overrides.sql` is retained for history and fresh empty bootstrap order, but it failed on the existing production Supabase project because its completed-scan backfill can trip completed-session immutability on live data.
- For the existing repaired Supabase project, do not rerun `0004`; `0005_field_reliability_migration_repair.sql` is the safe additive repair that was applied after that failed attempt.
- No migration newer than `0008` is currently pending.

## Development

```bash
npm run dev
npm run lint
npm run typecheck
npm run test
npm run build
```

## Main Routes

- `/login`
- `/dashboard`
- `/receiving/new`
- `/receiving/[id]/import`
- `/receiving/[id]/review`
- `/receiving/[id]/scan`
- `/receiving/[id]/summary`
- `/history`
- `/history/[id]`
- `/tracking-search`
- `/settings`

## Matching Rules

- Normalize by trimming, removing whitespace, and uppercasing.
- Do not convert ambiguous OCR characters like `O`, `I`, or `L`.
- A scan is `MATCHED` only when the normalized value exists in the confirmed expected list.
- A second scan for the same expected tracking row is `DUPLICATE`.
- A scan not in the expected list is `UNEXPECTED`.
- Empty or extremely short scans are `INVALID`.
- Completion calculates missing packages from confirmed expected numbers that never received a matched scan.

## Bluetooth Scanner Use

Pair the scanner with the phone in HID keyboard mode. Configure the scanner to send an Enter, Return, or CR suffix after every barcode. This is the recommended production setup.

On the scan screen, the app stays in continuous receiving mode:

- `SCANNER READY` means the capture field is armed.
- Scan a barcode; the scanner types the value and sends Enter.
- The app processes the scan immediately without tapping Submit.
- The input clears, feedback plays/vibrates if enabled, counters update, and focus returns for the next package.
- Immediate accidental duplicate Enter events are debounced, while intentional later duplicate package scans are still recorded as `DUPLICATE`.

Manual entry is still available by switching to Manual and pressing `Submit Manual Entry`.

## Multi-Page Manifest Import

For real receiving sessions, add all manifest pages before review. The import screen supports taking photos, choosing multiple images, uploading multiple PDFs, pasted text, and manual entries in one receiving session. Each page shows detected count and document type. Incorrect pages can be removed, and uploaded files can be reprocessed.

After all pages are added, choose `Review Combined Manifest`. The app saves the combined unique tracking-number candidates for human review, where the manifest must be confirmed before scanning starts.

## USPS Firm Delivery Receipt Import

The extractor explicitly recognizes USPS-style `Firm Delivery Receipt` pages with `Article Number` columns. For this known format, extraction is constrained to row-numbered Article Number table lines instead of collecting every long numeric OCR token.

The parser ignores common header/footer noise such as barcode identifiers, PO Box values, dates, times, ZIP codes, PS Form numbers, postal stamp content, and row labels. It preserves raw OCR text, normalized values, duplicate warnings, and suspicious OCR warnings for review.

Unknown document formats fall back to generic tracking-number extraction and still require review before confirmation.

## Camera Permissions

Camera scanning requires browser camera permission and HTTPS outside localhost. If permission is denied, use Bluetooth HID or manual entry.

## PWA

The app includes `public/manifest.webmanifest`, `public/icon.svg`, and a lightweight service worker. Deploy over HTTPS, then use the browser's Add to Home Screen flow.

## Local Demo Data

`supabase/seed.sql` contains sample tracking numbers for local development. Replace the placeholder user id and session id before running it.

## Deployment

Vercel-compatible. Configure the same public Supabase environment variables in Vercel and apply the Supabase migration before first production use.

## Troubleshooting

- Missing Supabase environment variables: create `.env.local` and restart the dev server.
- OCR finds no candidates: try paste import or manual entry, then review before confirming.
- PDF extraction fails: scanned/image PDFs may require OCR workflow rather than embedded text.
- Queued scans appear: restore connectivity and press Sync queued scans.
- Duplicate expected list error: remove or edit duplicates on the review screen.

## GitHub

If a remote repository is not already available:

```bash
git init
git add .
git commit -m "Build Tracking Scanner MVP"
git branch -M main
git remote add origin <new-empty-github-repo-url>
git push -u origin main
```
