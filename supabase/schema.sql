-- ============================================================================
-- CBT SMARTGUARD - SMP NEGERI 2 SITURAJA
-- Skema Database PostgreSQL Supabase (@supabase/supabase-js)
-- Jalankan file ini di Supabase Dashboard -> SQL Editor atau via Supabase CLI
-- ============================================================================

-- 1. Tabel Konfigurasi Sistem, Profil Sekolah, & Metadata Database
create table if not exists public.cbt_configs (
  id text primary key,
  config_type text not null,
  payload jsonb not null default '{}'::jsonb,
  updated_by text,
  updated_at timestamptz not null default now()
);

-- 3. Tabel Direktori Hak Akses Staf (Google OAuth / Email Auth)
create table if not exists public.staff_access (
  id text primary key,
  email text not null unique,
  role text not null,
  roles jsonb not null default '[]'::jsonb,
  staff_id text,
  name text,
  status text not null default 'Aktif',
  updated_by text,
  updated_at timestamptz not null default now()
);
create index if not exists idx_staff_access_email on public.staff_access (lower(email));

-- 4. Tabel Ruangan Ujian
create table if not exists public.rooms (
  id text primary key,
  code text not null,
  name text not null,
  capacity integer not null default 36,
  computer_count integer not null default 36,
  server_host text,
  proctor_name text,
  session_count integer not null default 1,
  status text not null default 'Siap',
  updated_at timestamptz not null default now()
);

-- 5. Tabel Rombel / Kelas
create table if not exists public.classes (
  id text primary key,
  name text not null,
  grade_level text not null,
  homeroom_teacher text,
  room_name text,
  capacity integer,
  academic_year text,
  status text default 'Aktif',
  updated_at timestamptz not null default now()
);

-- 6. Tabel Mata Pelajaran
create table if not exists public.subjects (
  id text primary key,
  code text not null,
  name text not null,
  category text,
  kkm integer default 75,
  grade_level text,
  status text default 'Aktif',
  updated_at timestamptz not null default now()
);

-- 7. Tabel Guru Mata Pelajaran & Panitia
create table if not exists public.teachers (
  id text primary key,
  nip text,
  name text not null,
  subject text not null default 'Umum',
  teaching_assignments jsonb,
  email text,
  phone text,
  status text default 'Aktif',
  is_panitia boolean not null default false,
  password text,
  updated_at timestamptz not null default now()
);
create index if not exists idx_teachers_email on public.teachers (lower(email));

-- 8. Tabel Pengawas Ruangan
create table if not exists public.proctors (
  id text primary key,
  name text not null,
  room_name text not null,
  code text not null,
  nip text,
  email text,
  pin text,
  phone text,
  status text default 'Standby',
  password text,
  updated_at timestamptz not null default now()
);
create index if not exists idx_proctors_email on public.proctors (lower(email));

-- 9. Tabel Siswa Peserta Ujian
create table if not exists public.students (
  id text primary key,
  nisn text not null,
  no_peserta text not null,
  name text not null,
  class_room text not null,
  room_name text not null,
  session_shift text default 'Sesi 0',
  gender text not null default 'L',
  photo_url text,
  password text,
  updated_at timestamptz not null default now()
);
create index if not exists idx_students_nisn on public.students (nisn);
create index if not exists idx_students_classroom on public.students (class_room);

-- 10. Tabel Bank Soal (6 Tipe Soal + Multimedia + LaTeX + Rubrik)
create table if not exists public.questions (
  id text primary key,
  subject_id text not null,
  type text not null,
  question_text text not null,
  topic text,
  level text,
  target_classes jsonb,
  grade_level text,
  image_url text,
  audio_url text,
  video_url text,
  formula_latex text,
  options jsonb,
  correct_answer jsonb,
  matching_pairs jsonb,
  matching_choices jsonb,
  true_false_items jsonb,
  rubric jsonb,
  explanation text,
  points integer not null default 10,
  updated_at timestamptz not null default now()
);
create index if not exists idx_questions_subject on public.questions (subject_id);

-- 11. Tabel Jadwal Pelaksanaan Ujian
create table if not exists public.schedules (
  id text primary key,
  title text not null,
  subject_id text not null,
  subject_name text not null,
  teacher_id text,
  teacher_name text,
  grade_level text,
  target_classes jsonb not null default '[]'::jsonb,
  session_shift text,
  token text not null,
  date text not null,
  start_time text not null,
  end_date text,
  end_time text not null,
  auto_schedule_mode boolean default true,
  duration_minutes integer not null default 90,
  late_tolerance_minutes integer,
  finish_lock_minutes_before_end integer,
  question_ids jsonb not null default '[]'::jsonb,
  status text not null default 'draft',
  kkm integer not null default 75,
  shuffle_questions boolean default true,
  shuffle_options boolean default true,
  updated_at timestamptz not null default now()
);
create index if not exists idx_schedules_status on public.schedules (status);

-- 12. Tabel Sesi Pengerjaan & Jawaban Siswa
create table if not exists public.sessions (
  id text primary key,
  schedule_id text not null,
  student_id text not null,
  student_nisn text,
  student_name text not null,
  student_class text,
  room_name text,
  session_shift text,
  status text not null default 'NOT_STARTED',
  started_at bigint,
  finished_at bigint,
  remaining_seconds integer not null default 0,
  answers jsonb not null default '{}'::jsonb,
  doubtful_answers jsonb not null default '{}'::jsonb,
  essay_corrections jsonb,
  violations jsonb not null default '[]'::jsonb,
  lock_count integer not null default 0,
  unlock_log jsonb not null default '[]'::jsonb,
  score integer,
  total_points integer,
  grade_percentage integer,
  ai_snapshots jsonb not null default '[]'::jsonb,
  last_seen_at bigint,
  last_synced_at bigint,
  connection_status text,
  updated_at timestamptz not null default now()
);
create index if not exists idx_sessions_schedule_student on public.sessions (schedule_id, student_id);
create index if not exists idx_sessions_room on public.sessions (room_name);

-- 13. Tabel Pengumuman / Broadcast Pengawas & Admin
create table if not exists public.broadcasts (
  id text primary key,
  message text not null,
  room_name text not null default 'Semua Ruangan',
  sender_name text,
  sender_role text,
  target_class text,
  sent_at bigint not null,
  updated_at timestamptz not null default now()
);

-- 14. Tabel Akun Admin Internal (HANYA diakses server melalui SUPABASE_SERVICE_ROLE_KEY)
create table if not exists public.admin_accounts (
  id text primary key,
  username text not null,
  display_name text not null,
  email text,
  password_hash text not null,
  updated_at bigint not null
);

-- ============================================================================
-- HELPER & ROW LEVEL SECURITY (RLS)
-- Backend Vercel/Node memakai SUPABASE_SERVICE_ROLE_KEY (bypass RLS aman di server).
-- Klien Browser (Anon / Authenticated Supabase Auth) dibatasi ketat oleh RLS berikut:
-- ============================================================================

create or replace function public.is_cbt_staff(required_roles text[] default array['admin','panitia','guru','pengawas'])
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.staff_access sa
    where lower(sa.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      and sa.status = 'Aktif'
      and (
        sa.role = any(required_roles)
        or exists (
          select 1
          from jsonb_array_elements_text(coalesce(sa.roles, '[]'::jsonb)) as r(val)
          where r.val = any(required_roles)
        )
      )
  )
  or lower(coalesce(auth.jwt() ->> 'email', '')) = 'smpnegeri2situraja@gmail.com';
$$;

alter table public.cbt_configs enable row level security;
alter table public.staff_access enable row level security;
alter table public.rooms enable row level security;
alter table public.classes enable row level security;
alter table public.subjects enable row level security;
alter table public.teachers enable row level security;
alter table public.proctors enable row level security;
alter table public.students enable row level security;
alter table public.questions enable row level security;
alter table public.schedules enable row level security;
alter table public.sessions enable row level security;
alter table public.broadcasts enable row level security;
alter table public.admin_accounts enable row level security;

-- admin_accounts TIDAK BOLEH pernah terbaca dari browser
drop policy if exists "admin_accounts_deny_client" on public.admin_accounts;
create policy "admin_accounts_deny_client" on public.admin_accounts
  for all to anon, authenticated using (false) with check (false);

-- cbt_configs: Staf terverifikasi bisa baca; hanya Admin yang bisa tulis
drop policy if exists "cbt_configs_staff_read" on public.cbt_configs;
create policy "cbt_configs_staff_read" on public.cbt_configs
  for select to authenticated using (public.is_cbt_staff());
drop policy if exists "cbt_configs_admin_write" on public.cbt_configs;
create policy "cbt_configs_admin_write" on public.cbt_configs
  for all to authenticated using (public.is_cbt_staff(array['admin']))
  with check (public.is_cbt_staff(array['admin']));

-- staff_access: Staf hanya lihat miliknya sendiri atau Admin lihat semua
drop policy if exists "staff_access_read" on public.staff_access;
create policy "staff_access_read" on public.staff_access
  for select to authenticated using (
    lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
    or public.is_cbt_staff(array['admin'])
  );
drop policy if exists "staff_access_admin_write" on public.staff_access;
create policy "staff_access_admin_write" on public.staff_access
  for all to authenticated using (public.is_cbt_staff(array['admin']))
  with check (public.is_cbt_staff(array['admin']));

-- rooms, classes, subjects, students: Staf baca; Admin & Panitia tulis
drop policy if exists "rooms_staff_read" on public.rooms;
create policy "rooms_staff_read" on public.rooms for select to authenticated using (public.is_cbt_staff());
drop policy if exists "rooms_staff_write" on public.rooms;
create policy "rooms_staff_write" on public.rooms for all to authenticated
  using (public.is_cbt_staff(array['admin','panitia']))
  with check (public.is_cbt_staff(array['admin','panitia']));

drop policy if exists "classes_staff_read" on public.classes;
create policy "classes_staff_read" on public.classes for select to authenticated using (public.is_cbt_staff());
drop policy if exists "classes_staff_write" on public.classes;
create policy "classes_staff_write" on public.classes for all to authenticated
  using (public.is_cbt_staff(array['admin','panitia']))
  with check (public.is_cbt_staff(array['admin','panitia']));

drop policy if exists "subjects_staff_read" on public.subjects;
create policy "subjects_staff_read" on public.subjects for select to authenticated using (public.is_cbt_staff());
drop policy if exists "subjects_staff_write" on public.subjects;
create policy "subjects_staff_write" on public.subjects for all to authenticated
  using (public.is_cbt_staff(array['admin','panitia']))
  with check (public.is_cbt_staff(array['admin','panitia']));

drop policy if exists "students_staff_read" on public.students;
create policy "students_staff_read" on public.students for select to authenticated using (public.is_cbt_staff());
drop policy if exists "students_staff_write" on public.students;
create policy "students_staff_write" on public.students for all to authenticated
  using (public.is_cbt_staff(array['admin','panitia']))
  with check (public.is_cbt_staff(array['admin','panitia']));

-- teachers & proctors
drop policy if exists "teachers_staff_read" on public.teachers;
create policy "teachers_staff_read" on public.teachers for select to authenticated using (public.is_cbt_staff());
drop policy if exists "teachers_admin_write" on public.teachers;
create policy "teachers_admin_write" on public.teachers for all to authenticated
  using (public.is_cbt_staff(array['admin']))
  with check (public.is_cbt_staff(array['admin']));

drop policy if exists "proctors_staff_read" on public.proctors;
create policy "proctors_staff_read" on public.proctors for select to authenticated using (public.is_cbt_staff());
drop policy if exists "proctors_staff_write" on public.proctors;
create policy "proctors_staff_write" on public.proctors for all to authenticated
  using (public.is_cbt_staff(array['admin','panitia']))
  with check (public.is_cbt_staff(array['admin','panitia']));

-- questions & schedules: Staf baca; Admin, Panitia & Guru tulis
drop policy if exists "questions_staff_read" on public.questions;
create policy "questions_staff_read" on public.questions for select to authenticated using (public.is_cbt_staff());
drop policy if exists "questions_staff_write" on public.questions;
create policy "questions_staff_write" on public.questions for all to authenticated
  using (public.is_cbt_staff(array['admin','panitia','guru']))
  with check (public.is_cbt_staff(array['admin','panitia','guru']));

drop policy if exists "schedules_staff_read" on public.schedules;
create policy "schedules_staff_read" on public.schedules for select to authenticated using (public.is_cbt_staff());
drop policy if exists "schedules_staff_write" on public.schedules;
create policy "schedules_staff_write" on public.schedules for all to authenticated
  using (public.is_cbt_staff(array['admin','panitia','guru']))
  with check (public.is_cbt_staff(array['admin','panitia','guru']));

-- sessions & broadcasts
drop policy if exists "sessions_staff_read" on public.sessions;
create policy "sessions_staff_read" on public.sessions for select to authenticated using (public.is_cbt_staff());
drop policy if exists "sessions_staff_write" on public.sessions;
create policy "sessions_staff_write" on public.sessions for all to authenticated
  using (public.is_cbt_staff(array['admin','panitia','guru','pengawas']))
  with check (public.is_cbt_staff(array['admin','panitia','guru','pengawas']));

drop policy if exists "broadcasts_staff_read" on public.broadcasts;
create policy "broadcasts_staff_read" on public.broadcasts for select to authenticated using (public.is_cbt_staff());
drop policy if exists "broadcasts_staff_write" on public.broadcasts;
create policy "broadcasts_staff_write" on public.broadcasts for all to authenticated
  using (public.is_cbt_staff(array['admin','panitia','pengawas']))
  with check (public.is_cbt_staff(array['admin','panitia','pengawas']));

-- ============================================================================
-- HAK AKSES ROLE POSTGRESQL (WAJIB UNTUK REST API & RLS SUPABASE)
-- ============================================================================
grant usage on schema public to anon, authenticated, service_role;
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;
grant execute on function public.is_cbt_staff(text[]) to authenticated, service_role;

grant select, insert, update, delete on
  public.cbt_configs,
  public.staff_access,
  public.rooms,
  public.classes,
  public.subjects,
  public.teachers,
  public.proctors,
  public.students,
  public.questions,
  public.schedules,
  public.sessions,
  public.broadcasts
  to authenticated;

revoke all on public.admin_accounts from anon, authenticated;
grant all privileges on public.admin_accounts to service_role;

-- ============================================================================
-- AKTIFKAN REALTIME PUBLICATION UNTUK SINKRONISASI LANGSUNG
-- ============================================================================
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'cbt_configs','staff_access','rooms','classes','subjects',
    'teachers','proctors','students','questions','schedules',
    'sessions','broadcasts'
  ] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    exception
      when duplicate_object then null;
      when undefined_object then null;
    end;
  end loop;
end $$;
