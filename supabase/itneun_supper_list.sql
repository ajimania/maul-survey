-- 잇는저녁 신청이 들어오거나 상태가 바뀌면 구글 스크립트(apps-script/itneun-supper-mail.gs)에 알립니다.
-- 스크립트가 안내 메일을 보내고 신청 명단 시트를 고칩니다. itneun_supper_page.sql 다음에 실행합니다.
--
--   table itneun_supper_hook   스크립트의 웹 앱 주소 한 줄. 줄이 없으면 알리지 않습니다.
--   func  itneun_supper_rows   신청별 열쇠로 명단을 읽습니다. 열쇠를 모르면 아무것도 읽지 못합니다.
--   func  itneun_supper_push   웹 앱으로 신청별 열쇠를 보냅니다. 이름이나 연락처는 보내지 않습니다.

create extension if not exists pg_net;

create table if not exists public.itneun_supper_hook (
  id  int primary key default 1 check (id = 1),
  url text not null check (url ~ '^https://script\.google\.com/macros/s/[A-Za-z0-9_-]+/exec$')
);
alter table public.itneun_supper_hook enable row level security;
revoke all on public.itneun_supper_hook from anon, authenticated;

create or replace function public.itneun_supper_rows(p_keys uuid[])
returns json
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(json_agg(json_build_object(
           'id', r.id, 'key', r.mail_key,
           'at', to_char(r.created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI'),
           'name', r.name, 'people', 1 + r.companions, 'phone', r.phone, 'email', r.email, 'note', r.note,
           'from', case when r.src = 'member' then '설문(회원 문자)' when r.slot_id = '2027-01-30-1830' then '설문' else '신청 페이지' end,
           'status', case r.status when 'booked' then '신청' else '취소' end,
           'mail', to_char(r.mail_sent_at at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI'),
           'waiting', r.status = 'booked' and r.mail_claim_at is null and r.created_at > now() - interval '1 day'
         ) order by r.id), '[]'::json)
    from public.itneun_reserve r
   where r.mail_key = any (p_keys[1:100])
$$;
revoke all on function public.itneun_supper_rows(uuid[]) from public;
grant execute on function public.itneun_supper_rows(uuid[]) to anon, authenticated;

create or replace function public.itneun_supper_push()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_url  text;
  v_keys jsonb;
begin
  select url into v_url from public.itneun_supper_hook where id = 1;
  if v_url is not null then
    -- 앞에서 알림이 빠졌더라도 다음 알림 때 채워지도록 열쇠를 모두 보낸다
    select jsonb_agg(mail_key order by id) into v_keys from public.itneun_reserve
     where slot_id in ('2027-01-30-1830', '2027-01-30-1830-page') and mail_key is not null;
    perform net.http_post(url := v_url, body := jsonb_build_object('keys', v_keys), timeout_milliseconds := 60000);
  end if;
  return null;
exception when others then
  return null;   -- 알림이 실패해도 신청은 받는다
end $$;
revoke all on function public.itneun_supper_push() from public, anon, authenticated;

drop trigger if exists itneun_supper_push on public.itneun_reserve;
create trigger itneun_supper_push after insert or update of status, mail_key on public.itneun_reserve
  for each row when (new.mail_key is not null and new.slot_id in ('2027-01-30-1830', '2027-01-30-1830-page'))
  execute function public.itneun_supper_push();

notify pgrst, 'reload schema';
