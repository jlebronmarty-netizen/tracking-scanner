# PMB + Tracking Scanner: phase 1 (staging only)

Source: Odoo 18 module v18.0.1.1.3 and the existing Tracking Scanner main branch.
Keep Odoo as sole operational inventory until reconciled cutover. Never apply this
migration to Pick Analyzer or smart-shopping-app. No customer records belong in Git.

## Architecture
- Existing receiving routes, TEST/PRODUCTION separation, OCR, HID and reconciliation remain.
- New authenticated /inventory uses the same sign-in, with separate allowlisted PMB staff.
- Supabase migration 0009 adds only PMB tables, indexes and procedures. Operators read shared inventory but cannot directly write package status or grant themselves access.
- Imported package tracking values are preserved verbatim; whitespace-free uppercase uniqueness prevents duplicate records.
- Dispatch/return uses the exact scanned UUID list, explicit mixed-mailbox confirmation, transaction locks, and audit events. A stale package rejects the whole dispatch.
- Completed, manifested PRODUCTION receipts can export physically matched tracking numbers. Names, mailbox and package type must be supplied by staff before import. The optional receiving session ID is verified server-side against the signed-in user's matched physical scans. TEST, unexpected and unmatched scans cannot be linked.
- Date metrics are calculated live in Puerto Rico timezone. No automatic inventory writes from OCR.

## Staging setup
1. Recover/identify the dedicated Tracking Scanner Supabase project, confirm its existing tables, RLS, auth and applied migrations 0001–0008. If absent, plan a separate project; never reuse an unrelated database. No paid plan changes without owner approval.
2. Validate migration on an isolated database with synthetic rows. Grant pilot testers access from the SQL editor only after confirming auth user UUIDs:
   `insert into public.pmb_members(user_id,role) values ('<verified auth UUID>','admin');`
   Do not expose service-role keys. Disable self-service signup for production or enforce approved staff in all receiving routes before migration of real data. Audit existing receiving RLS and privileged functions.
3. Test build, lint, unit and DB authorization/concurrency tests; verify the camera and physical USB scanners on phones/desktop.
4. Check Vercel deployment environment and commercial-use plan. Keep preview separated from live records.

## Odoo migration (not run)
Export locally from a verified recent backup of pmb_prod, not a public repo. Use PostgreSQL read-only transaction. Export from pmb_package: id (legacy_odoo_id), tracking_number, name, pmb, package_type, receipt_date, state, pickup_person, id_number, pickup_datetime, return_datetime, create_date. Also export pmb_package_pickup_contact with historical identity and counts for later contact migration. Odoo datetime values are normally naive UTC; validate against actual known pickup events before converting to timestamptz. Do not overwrite existing tracking values; identify normalized-key conflicts, reconcile manually and retain original legacy IDs. Stage the raw import privately; restrict access to recipient identity data. Compare exact counts by state and mailbox, tracking sets, dates, contact counts and sample certified alerts. A fresh backup at cutover is necessary. Historical recipient contacts and full report/export parity remain phase 2.

Cutover: only after user approval, stop Odoo writes, migrate final delta, compare exact counts, test staff access and real workflows, then make cloud inventory canonical. Preserve Odoo read-only and backup for rollback. Do not run two live independent writers.

## Acceptance gates
- Valid/all-empty/mixed/duplicate/incomplete CSV; ignored rows and original row numbers; copy rejected tracking; 61 valid + 139 empty scenario.
- Individual scan, repeated scan, different PMB cancel/confirm, continuous HID, recipient edit and camera, partial dispatch and returned packages.
- Unauthorized/anonymous users cannot read or mutate PMB; approved users can see shared inventory; cross-user scan race rejects stale batch; receiving test data never changes real inventory.
- Compare Odoo dashboard/history and receiving flow; verify backups/restore, audit events and production deployment configuration.

## Validation on restored CPSI project — 2026-12-18
- Tracking Scanner was resumed on the existing Free organization `CPSI - Apps`; original six public tables and existing authenticated account recovered, with zero receiving sessions, expected rows or scans.
- SQL transaction smoke tests passed for import (3 valid, 1 duplicate, 1 invalid), non-member and anonymous denial, direct update denial, mixed-PMB confirmation, exact partial dispatch, stale-batch rejection, audit events and transfer of a completed confirmed production receipt; TEST, no-manifest and unmatched receipt sources rejected. All synthetic changes rolled back. Existing completed-session and scan-write protections were unchanged.
- The hardened 0009 migration was applied via the dashboard SQL Editor, not the CLI migration history. Verified all three PMB tables have RLS enabled; inventory, events and PMB memberships empty. No customer data imported or live app deployment promoted. Do not rerun 0009 on this project: verify the installed schema before repairing migration history or making future migrations.
- A pilot account must be explicitly enabled before runtime testing. Odoo remains the operational inventory until verified migration and approved cutover.
