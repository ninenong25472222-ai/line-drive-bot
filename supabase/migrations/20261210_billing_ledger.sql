-- Central register for issued billing documents. Never grant browser roles
-- direct write access: issuance must be serialized by the server.
create table if not exists public.billing_documents (
  id uuid primary key default gen_random_uuid(),
  document_number text not null unique,
  document_type text not null check (document_type in ('invoice', 'quote', 'receipt', 'tax_invoice')),
  issue_date date not null,
  booking_id text,
  customer_name text not null,
  customer_tax_id text,
  currency text not null default 'THB' check (currency = 'THB'),
  subtotal numeric(14,2) not null check (subtotal >= 0),
  vat_amount numeric(14,2) not null default 0 check (vat_amount >= 0),
  total_amount numeric(14,2) not null check (total_amount >= 0),
  snapshot jsonb not null default '{}'::jsonb,
  status text not null default 'draft' check (status in ('draft', 'issued', 'void')),
  drive_folder_id text,
  customer_file_id text,
  accounting_file_id text,
  issued_at timestamptz,
  voided_at timestamptz,
  void_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint billing_issued_files check (status <> 'issued' or
    (customer_file_id is not null and accounting_file_id is not null and issued_at is not null))
);

create index if not exists billing_documents_issue_date_idx
  on public.billing_documents (issue_date desc, document_number);
create index if not exists billing_documents_booking_idx
  on public.billing_documents (booking_id);

alter table public.billing_documents enable row level security;
revoke all on public.billing_documents from anon, authenticated;
