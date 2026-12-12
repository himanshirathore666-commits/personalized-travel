-- Run this SQL script in your Supabase project's SQL Editor.
-- Creates the `itineraries` and `bookings` tables used by backend/database.py.

create extension if not exists "pgcrypto";

create table if not exists public.itineraries (
    id uuid primary key default gen_random_uuid(),
    destination text not null,
    days integer not null check (days >= 1 and days <= 30),
    budget text not null default 'moderate',
    travel_style text not null default 'cultural',
    itinerary_data jsonb not null default '{}'::jsonb,
    created_at timestamptz not null default now()
);

create table if not exists public.bookings (
    id uuid primary key default gen_random_uuid(),
    itinerary_id uuid references public.itineraries(id) on delete set null,
    user_name text not null,
    user_email text not null,
    travel_date date not null,
    guests integer not null default 1 check (guests >= 1),
    status text not null default 'pending' check (status in ('pending', 'confirmed', 'cancelled')),
    created_at timestamptz not null default now()
);

create index if not exists idx_itineraries_created_at on public.itineraries (created_at desc);
create index if not exists idx_bookings_created_at on public.bookings (created_at desc);

-- Enable Row Level Security and allow API access with the project key
alter table public.itineraries enable row level security;
alter table public.bookings enable row level security;

drop policy if exists "Allow public read/write on itineraries" on public.itineraries;
create policy "Allow public read/write on itineraries"
    on public.itineraries
    for all
    using (true)
    with check (true);

drop policy if exists "Allow public read/write on bookings" on public.bookings;
create policy "Allow public read/write on bookings"
    on public.bookings
    for all
    using (true)
    with check (true);
