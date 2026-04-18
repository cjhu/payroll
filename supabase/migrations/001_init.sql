-- Enable UUID generation
create extension if not exists "pgcrypto";

-- Employees
create table employees (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  is_active       boolean not null default true,
  labor_insurance numeric(10,2) not null default 0,
  health_insurance numeric(10,2) not null default 0,
  standard_fields jsonb not null default '[]'
);

-- Field definitions (the field library)
create table field_definitions (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  type          text not null check (type in ('earning', 'deduction', 'attendance')),
  is_default    boolean not null default false,
  is_itemizable boolean not null default false,
  default_value numeric(10,2)
);

-- Payroll cycles
create table payroll_cycles (
  id         uuid primary key default gen_random_uuid(),
  label      text not null,
  year       integer not null,
  month      integer not null,
  status     text not null default 'draft' check (status in ('draft', 'approved')),
  paychecks  jsonb not null default '[]',
  created_at timestamptz not null default now()
);

-- Enable Row Level Security on all tables
alter table employees         enable row level security;
alter table field_definitions enable row level security;
alter table payroll_cycles    enable row level security;

-- Policies: allow all operations for authenticated users only
create policy "Authenticated users can do everything on employees"
  on employees for all
  to authenticated
  using (true)
  with check (true);

create policy "Authenticated users can do everything on field_definitions"
  on field_definitions for all
  to authenticated
  using (true)
  with check (true);

create policy "Authenticated users can do everything on payroll_cycles"
  on payroll_cycles for all
  to authenticated
  using (true)
  with check (true);
