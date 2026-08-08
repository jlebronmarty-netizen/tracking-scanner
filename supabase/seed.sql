-- Local development demo data only. Run after creating a test user and replace the user id.
-- Do not run this seed automatically in production.

-- Example:
-- select id from auth.users limit 1;
-- Replace 00000000-0000-0000-0000-000000000000 below.

insert into receiving_sessions (user_id, status, source_type)
values ('00000000-0000-0000-0000-000000000000', 'READY', 'MANUAL')
returning id;

-- Replace SESSION_ID with the returned id.
insert into expected_tracking_numbers (
  session_id,
  tracking_number_raw,
  tracking_number_normalized,
  carrier,
  extraction_method,
  review_status,
  sequence_number
) values
  ('SESSION_ID', '1Z999AA10123456784', '1Z999AA10123456784', 'UPS', 'MANUAL', 'CONFIRMED', 1),
  ('SESSION_ID', '9400111899223856928499', '9400111899223856928499', 'USPS', 'MANUAL', 'CONFIRMED', 2),
  ('SESSION_ID', '123456789012', '123456789012', 'FEDEX', 'MANUAL', 'CONFIRMED', 3),
  ('SESSION_ID', 'JD014600003828491234', 'JD014600003828491234', 'DHL', 'MANUAL', 'CONFIRMED', 4);
