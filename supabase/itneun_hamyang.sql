-- 잇는식당과 함양 · 일곱 가지 질문 (itneun-hamyang.html · itneun-hamyang-stats.html)
-- 여러 번 실행해도 안전 (idempotent). Supabase SQL Editor에 전체 붙여넣고 실행하세요.
--
-- 이름·연락처는 받지 않습니다. 저장 방식은 hamyang_popup과 같습니다
-- (처음 한 번 insert → 이후 sid로 update, 익명은 sid 한 컬럼만 읽기 허용).

-- 1) 테이블
create table if not exists public.itneun_hamyang (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now()
);

-- 2) 컬럼
alter table public.itneun_hamyang add column if not exists sid      text;    -- 익명 세션 ID
alter table public.itneun_hamyang add column if not exists src      text;    -- table | jam | link | insta | (직접) · test는 집계에서 뺀다

alter table public.itneun_hamyang add column if not exists did      text;    -- ① 해본 것(쉼표)          meal,jam,shelf,popup
alter table public.itneun_hamyang add column if not exists visited  text;    -- ② 만나기 전 가본 적       live | trip | pass | none
alter table public.itneun_hamyang add column if not exists known    text;    -- ③ 만나기 전 알던 정도     new | name | some | place | well
alter table public.itneun_hamyang add column if not exists recall   text;    -- ④ 떠오르는 것(쉼표)       onion,wheat,egg,farmer,jirisan,other,none
alter table public.itneun_hamyang add column if not exists interest text;    -- ⑤ 관심의 변화             up2 | up1 | same | down1 | down2
alter table public.itneun_hamyang add column if not exists done     text;    -- ⑥ 알고 나서 한 것(쉼표)   read,talk,gift,search,food,rebuy,plan,went,none
alter table public.itneun_hamyang add column if not exists want     text;    -- ⑦ 이어가고 싶은 것(쉼표)  supper,box,farm,trip,stay,none
-- known 이 빈 행은 다섯 문항일 때(2026년 12월 31일까지) 들어온 답입니다.

alter table public.itneun_hamyang add column if not exists finished boolean default false;
alter table public.itneun_hamyang add column if not exists steps    jsonb;   -- 화면별 도달 시각

create index if not exists itneun_hamyang_created_idx on public.itneun_hamyang (created_at desc);

-- 세션당 한 행. 웹페이지가 sid로 자기 행을 갱신하므로 유일해야 한다.
create unique index if not exists itneun_hamyang_sid_key on public.itneun_hamyang (sid);

-- 3) RLS — 익명은 저장만. 읽기는 sid 한 컬럼으로만 열어 둔다
alter table public.itneun_hamyang enable row level security;

grant insert, update on public.itneun_hamyang to anon;

drop policy if exists "anon can insert" on public.itneun_hamyang;
create policy "anon can insert" on public.itneun_hamyang
  for insert to anon with check (true);

-- 진행 중인 세션이 자기 행을 갱신 (sid를 아는 경우에만 · 6시간 이내 행으로 제한)
drop policy if exists "anon can update recent" on public.itneun_hamyang;
create policy "anon can update recent" on public.itneun_hamyang
  for update to anon
  using (created_at > now() - interval '6 hours')
  with check (created_at > now() - interval '6 hours');

-- update 의 WHERE 가 sid 를 읽어야 하므로 sid 한 컬럼만 읽기 허용
revoke select on public.itneun_hamyang from anon;
grant  select (sid) on public.itneun_hamyang to anon;

drop policy if exists "anon can match own row" on public.itneun_hamyang;
create policy "anon can match own row" on public.itneun_hamyang
  for select to anon using (true);

-- 4) 결과 화면용 공개 뷰 — sid 제외
drop view if exists public.itneun_hamyang_public;
create or replace view public.itneun_hamyang_public
with (security_invoker = off) as
  select id, created_at, src, did, visited, recall, done, want, finished, steps, known, interest
    from public.itneun_hamyang;

grant select on public.itneun_hamyang_public to anon;

-- 5) 잇는저녁 1월 30일 신청 (itneun-supper.html)
--    신청은 12월 24일 예약과 같은 표(itneun_reserve)에 저장하고, 명단은 itneun-reserve-admin.html 에서 봅니다.

-- 5-1) 신청 자리. 예약 표가 없는 경우에는 건너뜁니다.
do $$
begin
  if to_regclass('public.itneun_reserve_slot') is not null then
    insert into public.itneun_reserve_slot (id, event_date, starts, ends, label, cap, sort)
    values ('2027-01-30-1830', '2027-01-30', '18:30', '20:30', '잇는저녁 1월 30일', 6, 10)
    on conflict (id) do nothing;
  end if;
end $$;

-- 정원은 16명이고, 온라인으로는 6명까지 받습니다. cap은 온라인으로 받는 인원입니다.
-- 인원 바꾸기: update public.itneun_reserve_slot set cap = 16 where id = '2027-01-30-1830';
-- 마감하기:   update public.itneun_reserve_slot set is_open = false where id = '2027-01-30-1830';

-- 5-2) 신청하면서 남긴 질문
alter table if exists public.itneun_reserve add column if not exists note text;

-- 5-3) 신청 저장 — 본인과 동반 1명까지. 자리 확인과 저장은 itneun_reserve_create 가 합니다.
create or replace function public.itneun_supper_create(
  p_name       text,
  p_companions int,
  p_phone      text,
  p_note       text default null,
  p_src        text default null
) returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v      json;
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 300), '');
begin
  if coalesce(p_companions, 0) > 1 then
    return json_build_object('ok', false, 'error', 'bad_qty');
  end if;

  v := public.itneun_reserve_create('2027-01-30-1830', p_name, p_companions, p_phone, p_src);

  if (v->>'ok')::boolean and v_note is not null then
    update public.itneun_reserve set note = v_note where id = (v->>'id')::bigint;
  end if;
  return v;
end $$;

revoke all on function public.itneun_supper_create(text, int, text, text, text) from public;
grant execute on function public.itneun_supper_create(text, int, text, text, text) to anon, authenticated;

-- 5-4) 명단 화면에 질문이 함께 나오도록 관리 함수를 다시 만듭니다 (itneun_reserve.sql 의 5)와 같은 내용).
create or replace function public.itneun_reserve_admin(
  p_pass   text,
  p_action text,
  p_id     text default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.itneun_pay_config%rowtype;
begin
  select * into c from public.itneun_pay_config where id = 1;
  if c.admin_lock is not null and c.admin_lock > now() then
    return jsonb_build_object('ok', false, 'reason', 'locked');
  end if;
  if c.admin_hash <> public.ip__hash(p_pass) then
    update public.itneun_pay_config
       set admin_fail = admin_fail + 1,
           admin_lock = case when admin_fail + 1 >= 10 then now() + interval '10 minutes' else null end
     where id = 1;
    return jsonb_build_object('ok', false, 'reason', 'wrong');
  end if;
  if c.admin_fail > 0 then
    update public.itneun_pay_config set admin_fail = 0, admin_lock = null where id = 1;
  end if;

  if p_action = 'cancel' then
    update public.itneun_reserve set status = 'canceled' where id = p_id::bigint;
  elsif p_action = 'restore' then
    -- 되돌릴 때 자리가 남는지는 확인하지 않음 (관리자가 판단)
    update public.itneun_reserve set status = 'booked' where id = p_id::bigint;
  elsif p_action = 'open' then
    update public.itneun_reserve_slot set is_open = true where id = p_id;
  elsif p_action = 'close' then
    update public.itneun_reserve_slot set is_open = false where id = p_id;
  elsif p_action <> 'list' then
    return jsonb_build_object('ok', false, 'reason', 'bad_action');
  end if;

  return jsonb_build_object(
    'ok', true,
    'slots', coalesce((select jsonb_agg(to_jsonb(v) order by v.sort) from public.itneun_reserve_slots v), '[]'::jsonb),
    'rows',  coalesce((select jsonb_agg(jsonb_build_object(
                'id', r.id, 'created_at', r.created_at, 'slot_id', r.slot_id, 'name', r.name,
                'companions', r.companions, 'phone', r.phone, 'status', r.status, 'src', r.src, 'note', r.note)
              order by r.created_at) from public.itneun_reserve r), '[]'::jsonb));
end $$;

revoke all on function public.itneun_reserve_admin(text, text, text) from public;
grant execute on function public.itneun_reserve_admin(text, text, text) to anon, authenticated;

-- 6) 설문 답에는 보낸 날짜까지만 남깁니다
--    잇는저녁 신청(이름·연락처)과 시각으로 맞춰 볼 수 없게 하려는 것입니다.
--    웹페이지가 날짜(한국 시간 0시)만 보내고 세션 정보·화면별 시각은 보내지 않습니다.
--    표의 기본값도 같게 맞추고, 그 전에 들어온 답에 남은 시각·세션 정보를 지웁니다.
alter table public.itneun_hamyang
  alter column created_at set default (date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul');

update public.itneun_hamyang
   set created_at = date_trunc('day', created_at at time zone 'Asia/Seoul') at time zone 'Asia/Seoul',
       sid = null,
       steps = null
 where sid is not null
    or steps is not null
    or created_at <> date_trunc('day', created_at at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';

-- 저장 동작을 확인하려고 남긴 점검용 응답을 지우려면 아래 줄을 실행하세요.
-- delete from public.itneun_hamyang where src = 'test';
