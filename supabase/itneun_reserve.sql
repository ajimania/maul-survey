-- 잇는식당 예약 (itneun-reserve.html · itneun-reserve-admin.html)
--
-- 이 파일이 만드는 것
--   table  itneun_reserve_slot    타임별 정원 (여기서 정원·마감 조절)
--   table  itneun_reserve         예약 1건 = 1행 (이름·동반자 수·연락처, 익명 접근 차단)
--   view   itneun_reserve_slots   타임별 남은 자리만 공개
--   func   itneun_reserve_create  남은 자리 확인 + 저장을 한 번에 (초과 예약 차단)
--   func   itneun_reserve_admin   관리 화면용. 잇는식당 근무기록 관리자 비밀번호로 확인
--
-- 다른 테이블은 건드리지 않습니다. 관리자 비밀번호는 itneun_pay_config.admin_hash를 읽기만 하고,
-- 틀린 횟수 잠금(10번 틀리면 10분)도 근무기록 관리 화면과 같이 씁니다.
-- 여러 번 실행해도 안전합니다.


-- 1) 타임별 정원 ─────────────────────────────
create table if not exists public.itneun_reserve_slot (
  id         text primary key,
  event_date date not null,
  starts     time not null,
  ends       time not null,
  label      text not null,
  cap        int  not null default 15,     -- 본인 + 동반자 합계 기준
  is_open    boolean not null default true,
  sort       int  not null default 0
);

insert into public.itneun_reserve_slot (id, event_date, starts, ends, label, cap, sort) values
  ('2026-12-24-1700', '2026-12-24', '17:00', '18:30', '1부', 15, 1),
  ('2026-12-24-1830', '2026-12-24', '18:30', '20:00', '2부', 15, 2)
on conflict (id) do nothing;

-- 정원 바꾸기: update public.itneun_reserve_slot set cap = 18 where id = '2026-12-24-1700';
-- 마감하기:   update public.itneun_reserve_slot set is_open = false where id = '2026-12-24-1830';


-- 2) 예약 ───────────────────────────────────
create table if not exists public.itneun_reserve (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  slot_id    text not null references public.itneun_reserve_slot(id),
  name       text not null,
  companions int  not null default 0,
  phone      text not null,                 -- 숫자만 저장 (01012345678)
  status     text not null default 'booked', -- booked | canceled
  src        text
);

create index if not exists itneun_reserve_slot_idx on public.itneun_reserve (slot_id);

-- 신청하면서 남긴 질문 (잇는저녁 신청 페이지에서 받는다)
alter table public.itneun_reserve add column if not exists note text;

-- RLS 켜고 정책 0개 → 익명 키로는 읽지도 쓰지도 못함. 아래 함수로만 저장·조회
alter table public.itneun_reserve_slot enable row level security;
alter table public.itneun_reserve      enable row level security;


-- 3) 남은 자리 공개 뷰 (개인정보 없음) ─────────────
drop view if exists public.itneun_reserve_slots;
create view public.itneun_reserve_slots
with (security_invoker = off) as
  select s.id, s.event_date, s.starts, s.ends, s.label, s.cap, s.is_open, s.sort,
         greatest(s.cap - coalesce(r.seats, 0), 0) as seats_left
    from public.itneun_reserve_slot s
    left join (
      select slot_id, sum(1 + companions) as seats
        from public.itneun_reserve
       where status <> 'canceled'
       group by slot_id
    ) r on r.slot_id = s.id;

grant select on public.itneun_reserve_slots to anon, authenticated;


-- 4) 예약 저장 ───────────────────────────────
--    같은 타임에 잠금을 걸어, 두 사람이 마지막 자리를 동시에 눌러도 한 명만 성공
create or replace function public.itneun_reserve_create(
  p_slot       text,
  p_name       text,
  p_companions int,
  p_phone      text,
  p_src        text default null
) returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_slot  public.itneun_reserve_slot%rowtype;
  v_name  text := btrim(coalesce(p_name, ''));
  v_phone text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  v_comp  int  := coalesce(p_companions, 0);
  v_used  int;
  v_dup   text;
  v_id    bigint;
begin
  if v_name = '' or length(v_name) > 30 then
    return json_build_object('ok', false, 'error', 'bad_name');
  end if;
  if v_phone !~ '^01[0-9]{8,9}$' then
    return json_build_object('ok', false, 'error', 'bad_phone');
  end if;
  if v_comp < 0 or v_comp > 14 then
    return json_build_object('ok', false, 'error', 'bad_qty');
  end if;

  select * into v_slot from public.itneun_reserve_slot where id = p_slot;
  if not found or not v_slot.is_open then
    return json_build_object('ok', false, 'error', 'closed');
  end if;

  perform pg_advisory_xact_lock(hashtext('itneun_reserve:' || v_slot.event_date::text));

  -- 같은 날 같은 연락처로 이미 예약했는지
  select s.label || ' ' || to_char(s.starts, 'HH24:MI') into v_dup
    from public.itneun_reserve r
    join public.itneun_reserve_slot s on s.id = r.slot_id
   where s.event_date = v_slot.event_date and r.phone = v_phone and r.status <> 'canceled'
   limit 1;
  if v_dup is not null then
    return json_build_object('ok', false, 'error', 'dup', 'slot', v_dup);
  end if;

  select coalesce(sum(1 + companions), 0) into v_used
    from public.itneun_reserve
   where slot_id = p_slot and status <> 'canceled';

  if 1 + v_comp > v_slot.cap - v_used then
    return json_build_object('ok', false, 'error', 'full',
                             'seats_left', greatest(v_slot.cap - v_used, 0));
  end if;

  insert into public.itneun_reserve (slot_id, name, companions, phone, src)
  values (p_slot, v_name, v_comp, v_phone, nullif(btrim(coalesce(p_src, '')), ''))
  returning id into v_id;

  return json_build_object('ok', true, 'id', v_id,
                           'seats_left', v_slot.cap - v_used - 1 - v_comp);
end $$;

revoke all on function public.itneun_reserve_create(text, text, int, text, text) from public;
grant execute on function public.itneun_reserve_create(text, text, int, text, text) to anon, authenticated;


-- 5) 관리 화면 ───────────────────────────────
--    p_action: list | cancel | restore | open | close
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
