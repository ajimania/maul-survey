-- 잇는저녁 신청에 메일 주소를 받고, 신청 한 건에 안내 메일을 한 통 보냅니다.
-- itneun_reserve.sql, itneun_hamyang.sql 다음에 실행합니다. 여러 번 실행해도 됩니다.
--
--   column itneun_reserve.email         신청한 사람의 메일 주소
--   column itneun_reserve.mail_key      안내 메일을 요청할 때 쓰는 신청별 열쇠
--   column itneun_reserve.mail_claim_at 메일 스크립트가 보내기 시작한 시각
--   column itneun_reserve.mail_sent_at  메일을 보낸 시각
--   func   itneun_supper_create         메일 주소(p_email)까지 저장
--   func   itneun_supper_mail           메일 스크립트가 열쇠로 받는 사람을 읽고 결과를 적음
--   func   itneun_reserve_admin         명단에 메일 주소와 발송 여부를 함께 표시

begin;

alter table public.itneun_reserve add column if not exists email text;
alter table public.itneun_reserve add column if not exists mail_key uuid;
alter table public.itneun_reserve add column if not exists mail_claim_at timestamptz;
alter table public.itneun_reserve add column if not exists mail_sent_at timestamptz;
create unique index if not exists itneun_reserve_mail_key_idx on public.itneun_reserve (mail_key);

drop function if exists public.itneun_supper_create(text, int, text, text, text);
create or replace function public.itneun_supper_create(
  p_name       text,
  p_companions int,
  p_phone      text,
  p_note       text default null,
  p_src        text default null,
  p_email      text default null      -- 고치기 전에 열어 둔 페이지는 이 값을 보내지 않는다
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
  if coalesce(p_companions, 0) > 1 then
    return json_build_object('ok', false, 'error', 'bad_qty');
  end if;
  if v_email is not null and (length(v_email) > 254
     or v_email !~ '^[A-Za-z0-9._%+''-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$') then
    return json_build_object('ok', false, 'error', 'bad_email');
  end if;

  v := public.itneun_reserve_create('2027-01-30-1830', p_name, p_companions, p_phone, p_src);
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

revoke all on function public.itneun_supper_create(text, int, text, text, text, text) from public;
grant execute on function public.itneun_supper_create(text, int, text, text, text, text) to anon, authenticated;

-- claim: 아직 보내지 않은 신청이면 받는 사람을 돌려준다. 두 번 부르면 두 번째는 빈 값을 받는다.
-- sent · fail: 보낸 결과를 적는다. fail 이면 다시 claim 할 수 있다.
create or replace function public.itneun_supper_mail(p_key uuid, p_step text)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.itneun_reserve%rowtype;
begin
  if p_step = 'claim' then
    update public.itneun_reserve set mail_claim_at = now()
     where mail_key = p_key and mail_claim_at is null and status = 'booked'
       and created_at > now() - interval '1 day'
    returning * into r;
    if not found then
      return json_build_object('ok', false);
    end if;
    return json_build_object('ok', true, 'name', r.name, 'people', 1 + r.companions, 'email', r.email);
  elsif p_step = 'sent' then
    update public.itneun_reserve set mail_sent_at = now()
     where mail_key = p_key and mail_claim_at is not null and mail_sent_at is null;
  elsif p_step = 'fail' then
    update public.itneun_reserve set mail_claim_at = null
     where mail_key = p_key and mail_sent_at is null;
  end if;
  return json_build_object('ok', true);
end $$;

revoke all on function public.itneun_supper_mail(uuid, text) from public;
grant execute on function public.itneun_supper_mail(uuid, text) to anon, authenticated;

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
                'companions', r.companions, 'phone', r.phone, 'status', r.status, 'src', r.src, 'note', r.note,
                'email', r.email, 'mail_sent_at', r.mail_sent_at)
              order by r.created_at) from public.itneun_reserve r), '[]'::jsonb));
end $$;

revoke all on function public.itneun_reserve_admin(text, text, text) from public;
grant execute on function public.itneun_reserve_admin(text, text, text) to anon, authenticated;

commit;
