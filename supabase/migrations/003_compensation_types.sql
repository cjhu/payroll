alter table employees add column compensation_type text not null default 'standard';
alter table employees add column daily_base_pay numeric(10,2);
alter table employees add column daily_work_subsidy numeric(10,2);
