-- Nullable for historical receipts: never guess whether an old event was new.
alter table public.line_event_receipts
  add column if not exists storage_outcome text,
  add column if not exists storage_drive_id text;
