create table if not exists portal_test_environment (token text not null);
create table if not exists portal_test_events (provider_message_id text primary key, status text not null);
create table if not exists portal_test_config (id boolean primary key check(id), connection_id uuid not null references portal_whatsapp_links(id));
create table if not exists portal_test_agents (agent_id uuid primary key references portal_agents(id), connection_id uuid not null unique references portal_whatsapp_links(id));
create table if not exists portal_test_image_staging (run_id uuid not null, image jsonb not null, created_at timestamptz not null default now());
alter table portal_test_image_staging add column if not exists created_at timestamptz not null default now();
