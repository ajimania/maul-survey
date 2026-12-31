-- 잇는저녁 1월 30일 자리를 설문 몫과 신청 페이지 몫으로 나눕니다. 정원은 16명입니다.
-- itneun_supper_mail.sql 다음에 실행합니다. 여러 번 실행해도 됩니다.
--   설문(itneun-hamyang.html)        2027-01-30-1830       6자리
--   신청 페이지(itneun-supper.html)  2027-01-30-1830-page  10자리
-- 같은 날짜라서 한 연락처로 두 곳에 겹쳐 신청할 수 없습니다.

update public.itneun_reserve_slot set label = '잇는저녁 1월 30일 · 설문' where id = '2027-01-30-1830';
insert into public.itneun_reserve_slot (id, event_date, starts, ends, label, cap, is_open, sort)
values ('2027-01-30-1830-page', '2027-01-30', '18:30', '20:30', '잇는저녁 1월 30일 · 신청 페이지', 10, true, 11)
on conflict (id) do nothing;

drop function if exists public.itneun_supper_create(text, int, text, text, text, text);
create or replace function public.itneun_supper_create(
  p_name       text,
  p_companions int,
  p_phone      text,
  p_note       text default null,
  p_src        text default null,
  p_email      text default null,     -- 고치기 전에 열어 둔 페이지는 이 값을 보내지 않는다
  p_slot       text default '2027-01-30-1830'   -- 신청 페이지는 '2027-01-30-1830-page'를 보낸다
) returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v       json;
  v_key   uuid;
  v_note  text := nullif(left(btrim(coalesce(p_note, '')), 300), '');
  v_email text := nullif(btrim(coalesce(p_email, '')), '');
begin
  if coalesce(p_slot, '') not in ('2027-01-30-1830', '2027-01-30-1830-page') then
    return json_build_object('ok', false, 'error', 'closed');
  end if;
  if coalesce(p_companions, 0) > 1 then
    return json_build_object('ok', false, 'error', 'bad_qty');
  end if;
  if v_email is not null and (length(v_email) > 254
     or v_email !~ '^[A-Za-z0-9._%+''-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$') then
    return json_build_object('ok', false, 'error', 'bad_email');
  end if;

  v := public.itneun_reserve_create(p_slot, p_name, p_companions, p_phone, p_src);
  if not (v->>'ok')::boolean then
    return v;
  end if;

  if v_email is not null then
    v_key := gen_random_uuid();
  end if;
  update public.itneun_reserve
     set note = v_note, email = v_email, mail_key = v_key
   where id = (v->>'id')::bigint;

  return json_build_object('ok', true, 'id', (v->>'id')::bigint,
                           'seats_left', (v->>'seats_left')::int, 'mail_key', v_key);
end $$;

revoke all on function public.itneun_supper_create(text, int, text, text, text, text, text) from public;
grant execute on function public.itneun_supper_create(text, int, text, text, text, text, text) to anon, authenticated;

notify pgrst, 'reload schema';
