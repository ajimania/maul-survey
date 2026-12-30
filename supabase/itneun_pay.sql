-- 잇는식당 알바 근무기록·월급 계산 (itneun-pay.html, itneun-pay-admin.html)
--
-- 구조
--   itneun_pay_config   : 설정 1행 (관리자 비밀번호 해시, 5인 이상 여부, 공휴일, 마감한 달)
--   itneun_pay_workers  : 사람 (이름, PIN 해시, 시급, 공제 방식)
--   itneun_pay_logs     : 하루 기록 (출근·퇴근·휴게) / 유급휴가 기록
--   itneun_pay_week_skip: 주휴수당을 빼는 주 (결근이 있던 주)
--
-- 네 테이블 모두 RLS 켜고 정책 0개 → 공개 키로는 직접 읽기·쓰기 불가.
-- 아래 security definer 함수로만 접근한다.
--   알바생: ip_roster / ip_me / ip_clock / ip_log_save / ip_log_delete
--   관리자: ip_admin(비밀번호, 동작, 자료)
--
-- 관리자 비밀번호는 이 파일에 적지 않는다(공개 저장소).
-- 처음 설치할 때 맨 아래 insert 문의 '<관리자 비밀번호 해시>' 자리에
--   sha256('itneun-pay:' || 비밀번호) 의 16진수 값을 넣어 실행한다.
-- 설치 뒤에는 관리자 화면 > 설정에서 비밀번호를 바꾼다.

-- 1) 테이블 ─────────────────────────────────────────────
create table if not exists public.itneun_pay_config (
  id            int primary key default 1 check (id = 1),
  admin_hash    text not null,
  five_plus     boolean not null default false,  -- 상시 근로자 5인 이상 사업장
  holidays      jsonb not null default '[]'::jsonb, -- [{"d":"2027-01-01","n":"신정"}, ...]
  closed_months text[] not null default '{}',     -- 마감한 달 'YYYY-MM'
  admin_fail    int not null default 0,
  admin_lock    timestamptz,
  updated_at    timestamptz not null default now()
);

create table if not exists public.itneun_pay_workers (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  pin_hash    text not null,
  wage        int not null default 10700,
  deduct      text not null default 'none' check (deduct in ('none','biz33','custom')),
  deduct_rate numeric(5,2) not null default 0,   -- custom 일 때 %
  start_date  date,
  birth       text,
  memo        text,
  active      boolean not null default true,
  fail_count  int not null default 0,
  lock_until  timestamptz,
  created_at  timestamptz not null default now()
);

create table if not exists public.itneun_pay_logs (
  id          bigint generated always as identity primary key,
  worker_id   uuid not null references public.itneun_pay_workers(id) on delete cascade,
  work_date   date not null,
  kind        text not null default 'work' check (kind in ('work','leave')),
  start_time  time,
  end_time    time,           -- 비어 있으면 아직 퇴근 전
  break_min   int not null default 0 check (break_min between 0 and 600),
  leave_min   int not null default 0 check (leave_min between 0 and 1440),
  memo        text,
  source      text not null default 'manual', -- button / manual / admin / plan(오늘 이후로 미리 적은 예정)
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (worker_id, work_date, kind)
);
create index if not exists itneun_pay_logs_date on public.itneun_pay_logs (work_date);

create table if not exists public.itneun_pay_week_skip (
  worker_id  uuid not null references public.itneun_pay_workers(id) on delete cascade,
  week_start date not null,  -- 그 주 월요일
  primary key (worker_id, week_start)
);

alter table public.itneun_pay_config    enable row level security;
alter table public.itneun_pay_workers   enable row level security;
alter table public.itneun_pay_logs      enable row level security;
alter table public.itneun_pay_week_skip enable row level security;
revoke all on public.itneun_pay_config, public.itneun_pay_workers,
              public.itneun_pay_logs, public.itneun_pay_week_skip from anon, authenticated;

-- 2) 공통 도우미 ─────────────────────────────────────────
create or replace function public.ip__hash(p text)
returns text language sql immutable as $$
  select encode(sha256(convert_to('itneun-pay:' || coalesce(p, ''), 'UTF8')), 'hex')
$$;

create or replace function public.ip__today()
returns date language sql stable as $$
  select (now() at time zone 'Asia/Seoul')::date
$$;

-- PIN 확인. 10번 틀리면 10분 잠금. 맞으면 worker id, 틀리면 null.
create or replace function public.ip__auth(p_id uuid, p_pin text)
returns uuid language plpgsql security definer set search_path = public as $$
declare w public.itneun_pay_workers%rowtype;
begin
  select * into w from public.itneun_pay_workers where id = p_id and active;
  if not found then return null; end if;
  if w.lock_until is not null and w.lock_until > now() then
    raise exception 'locked';
  end if;
  if w.pin_hash = public.ip__hash(w.id::text || ':' || p_pin) then
    if w.fail_count > 0 then
      update public.itneun_pay_workers set fail_count = 0, lock_until = null where id = w.id;
    end if;
    return w.id;
  end if;
  update public.itneun_pay_workers
     set fail_count = fail_count + 1,
         lock_until = case when fail_count + 1 >= 10 then now() + interval '10 minutes' else null end
   where id = w.id;
  return null;
end $$;

-- 마감한 달이면 true
create or replace function public.ip__closed(p_date date)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select to_char(p_date, 'YYYY-MM') = any(closed_months)
                     from public.itneun_pay_config where id = 1), false)
$$;

create or replace function public.ip__config_json()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('five_plus', five_plus, 'holidays', holidays,
                            'closed_months', to_jsonb(closed_months), 'today', public.ip__today())
    from public.itneun_pay_config where id = 1
$$;

create or replace function public.ip__log_json(l public.itneun_pay_logs)
returns jsonb language sql immutable as $$
  select jsonb_build_object('worker_id', l.worker_id, 'date', l.work_date, 'kind', l.kind,
    'start', to_char(l.start_time, 'HH24:MI'), 'end', to_char(l.end_time, 'HH24:MI'),
    'break', l.break_min, 'leave', l.leave_min, 'memo', l.memo, 'source', l.source,
    'updated_at', l.updated_at)
$$;

-- 3) 알바생 함수 ─────────────────────────────────────────
-- 이름 목록 (로그인 화면에서 고르기)
create or replace function public.ip_roster()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by name), '[]'::jsonb)
    from public.itneun_pay_workers where active
$$;

-- 내 정보 + 기간 기록
create or replace function public.ip_me(p_id uuid, p_pin text, p_from date, p_to date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v uuid; w public.itneun_pay_workers%rowtype;
begin
  begin v := public.ip__auth(p_id, p_pin);
  exception when others then return jsonb_build_object('ok', false, 'reason', 'locked'); end;
  if v is null then return jsonb_build_object('ok', false, 'reason', 'pin'); end if;
  select * into w from public.itneun_pay_workers where id = v;
  return jsonb_build_object('ok', true,
    'worker', jsonb_build_object('id', w.id, 'name', w.name, 'wage', w.wage,
                                 'deduct', w.deduct, 'deduct_rate', w.deduct_rate),
    'config', public.ip__config_json(),
    'logs', coalesce((select jsonb_agg(public.ip__log_json(l) order by l.work_date)
                        from public.itneun_pay_logs l
                       where l.worker_id = v and l.work_date between p_from and p_to), '[]'::jsonb),
    'skips', coalesce((select jsonb_agg(week_start) from public.itneun_pay_week_skip
                        where worker_id = v and week_start between p_from - 7 and p_to), '[]'::jsonb));
end $$;

-- 출근·퇴근 버튼 (서버 시각으로 기록)
create or replace function public.ip_clock(p_id uuid, p_pin text, p_action text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v uuid; t timestamp := (now() at time zone 'Asia/Seoul'); d date := t::date;
        tm time := date_trunc('minute', t)::time; l public.itneun_pay_logs%rowtype;
begin
  begin v := public.ip__auth(p_id, p_pin);
  exception when others then return jsonb_build_object('ok', false, 'reason', 'locked'); end;
  if v is null then return jsonb_build_object('ok', false, 'reason', 'pin'); end if;

  if p_action = 'in' then
    if public.ip__closed(d) then return jsonb_build_object('ok', false, 'reason', 'closed'); end if;
    select * into l from public.itneun_pay_logs where worker_id = v and work_date = d and kind = 'work';
    if found and l.source = 'plan' then
      -- 미리 적어 둔 예정 근무: 실제 출근 시각으로 바꾸고 퇴근은 비운다
      update public.itneun_pay_logs
         set start_time = tm, end_time = null, source = 'button', updated_at = now()
       where id = l.id returning * into l;
      return jsonb_build_object('ok', true, 'log', public.ip__log_json(l));
    end if;
    if found then return jsonb_build_object('ok', false, 'reason', 'exists'); end if;
    insert into public.itneun_pay_logs (worker_id, work_date, start_time, source)
    values (v, d, tm, 'button') returning * into l;
    return jsonb_build_object('ok', true, 'log', public.ip__log_json(l));
  elsif p_action = 'out' then
    -- 아직 퇴근 안 찍은 오늘 또는 어제 기록 (밤샘 근무)
    select * into l from public.itneun_pay_logs
     where worker_id = v and kind = 'work' and end_time is null and source <> 'plan' and work_date between d - 1 and d
     order by work_date desc limit 1;
    if not found then return jsonb_build_object('ok', false, 'reason', 'no_open'); end if;
    if public.ip__closed(l.work_date) then return jsonb_build_object('ok', false, 'reason', 'closed'); end if;
    update public.itneun_pay_logs
       set end_time = tm, updated_at = now()
     where id = l.id returning * into l;
    return jsonb_build_object('ok', true, 'log', public.ip__log_json(l));
  end if;
  return jsonb_build_object('ok', false, 'reason', 'action');
end $$;

-- 직접 입력·고치기 (오늘까지만, 마감 전 달만)
create or replace function public.ip_log_save(p_id uuid, p_pin text, p_date date,
  p_start text, p_end text, p_break int, p_memo text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v uuid; l public.itneun_pay_logs%rowtype;
begin
  begin v := public.ip__auth(p_id, p_pin);
  exception when others then return jsonb_build_object('ok', false, 'reason', 'locked'); end;
  if v is null then return jsonb_build_object('ok', false, 'reason', 'pin'); end if;
  -- 오늘 이후 날짜는 '예정'(source 'plan')으로 미리 적어 둘 수 있다. 92일 뒤까지.
  if p_date > public.ip__today() + 92 then return jsonb_build_object('ok', false, 'reason', 'far'); end if;
  if public.ip__closed(p_date) then return jsonb_build_object('ok', false, 'reason', 'closed'); end if;
  if p_start is null or p_start !~ '^\d{2}:\d{2}$' or (p_end is not null and p_end !~ '^\d{2}:\d{2}$') then
    return jsonb_build_object('ok', false, 'reason', 'input');
  end if;
  insert into public.itneun_pay_logs as x (worker_id, work_date, kind, start_time, end_time, break_min, memo, source)
  values (v, p_date, 'work', p_start::time, nullif(p_end, '')::time, coalesce(p_break, 0), nullif(p_memo, ''),
          case when p_date > public.ip__today() then 'plan' else 'manual' end)
  on conflict (worker_id, work_date, kind) do update
     set start_time = excluded.start_time, end_time = excluded.end_time,
         break_min = excluded.break_min, memo = excluded.memo,
         source = excluded.source, updated_at = now()
  returning * into l;
  return jsonb_build_object('ok', true, 'log', public.ip__log_json(l));
end $$;

create or replace function public.ip_log_delete(p_id uuid, p_pin text, p_date date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  begin v := public.ip__auth(p_id, p_pin);
  exception when others then return jsonb_build_object('ok', false, 'reason', 'locked'); end;
  if v is null then return jsonb_build_object('ok', false, 'reason', 'pin'); end if;
  if public.ip__closed(p_date) then return jsonb_build_object('ok', false, 'reason', 'closed'); end if;
  delete from public.itneun_pay_logs where worker_id = v and work_date = p_date and kind = 'work';
  return jsonb_build_object('ok', true);
end $$;

-- 4) 관리자 함수 ─────────────────────────────────────────
create or replace function public.ip_admin(p_pass text, p_action text, p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c public.itneun_pay_config%rowtype; w public.itneun_pay_workers%rowtype;
        l public.itneun_pay_logs%rowtype; v_from date; v_to date; v_id uuid; v_month text;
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
    return jsonb_build_object('ok', false, 'reason', 'pass');
  end if;
  if c.admin_fail > 0 then update public.itneun_pay_config set admin_fail = 0, admin_lock = null where id = 1; end if;

  if p_action = 'load' then
    v_from := (p_data->>'from')::date; v_to := (p_data->>'to')::date;
    return jsonb_build_object('ok', true, 'config', public.ip__config_json(),
      'workers', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'wage', wage,
          'deduct', deduct, 'deduct_rate', deduct_rate, 'start_date', start_date, 'birth', birth,
          'memo', memo, 'active', active, 'locked', lock_until is not null and lock_until > now())
          order by active desc, name) from public.itneun_pay_workers), '[]'::jsonb),
      'logs', coalesce((select jsonb_agg(public.ip__log_json(x) order by x.work_date)
          from public.itneun_pay_logs x where x.work_date between v_from and v_to), '[]'::jsonb),
      'skips', coalesce((select jsonb_agg(jsonb_build_object('worker_id', worker_id, 'week_start', week_start))
          from public.itneun_pay_week_skip where week_start between v_from - 7 and v_to), '[]'::jsonb));

  elsif p_action = 'worker_save' then
    if coalesce(trim(p_data->>'name'), '') = '' then return jsonb_build_object('ok', false, 'reason', 'name'); end if;
    if (p_data->>'wage')::int < 10320 then return jsonb_build_object('ok', false, 'reason', 'wage'); end if;
    if nullif(p_data->>'pin', '') is not null and (p_data->>'pin') !~ '^\d{4}$' then
      return jsonb_build_object('ok', false, 'reason', 'pin');
    end if;
    v_id := nullif(p_data->>'id', '')::uuid;
    if v_id is null then
      if nullif(p_data->>'pin', '') is null then return jsonb_build_object('ok', false, 'reason', 'pin'); end if;
      v_id := gen_random_uuid();
      insert into public.itneun_pay_workers (id, name, pin_hash, wage, deduct, deduct_rate, start_date, birth, memo)
      values (v_id, trim(p_data->>'name'), public.ip__hash(v_id::text || ':' || (p_data->>'pin')),
              (p_data->>'wage')::int, coalesce(p_data->>'deduct', 'none'),
              coalesce((p_data->>'deduct_rate')::numeric, 0), nullif(p_data->>'start_date', '')::date,
              nullif(p_data->>'birth', ''), nullif(p_data->>'memo', ''));
    else
      update public.itneun_pay_workers set
        name = trim(p_data->>'name'), wage = (p_data->>'wage')::int,
        deduct = coalesce(p_data->>'deduct', 'none'),
        deduct_rate = coalesce((p_data->>'deduct_rate')::numeric, 0),
        start_date = nullif(p_data->>'start_date', '')::date,
        birth = nullif(p_data->>'birth', ''), memo = nullif(p_data->>'memo', ''),
        active = coalesce((p_data->>'active')::boolean, true),
        pin_hash = case when nullif(p_data->>'pin', '') is null then pin_hash
                        else public.ip__hash(id::text || ':' || (p_data->>'pin')) end,
        fail_count = case when nullif(p_data->>'pin', '') is null then fail_count else 0 end,
        lock_until = case when nullif(p_data->>'pin', '') is null then lock_until else null end
      where id = v_id;
    end if;
    return jsonb_build_object('ok', true, 'id', v_id);

  elsif p_action = 'worker_delete' then
    delete from public.itneun_pay_workers where id = (p_data->>'id')::uuid;
    return jsonb_build_object('ok', true);

  elsif p_action = 'log_save' then
    insert into public.itneun_pay_logs as x (worker_id, work_date, kind, start_time, end_time, break_min, leave_min, memo, source)
    values ((p_data->>'worker_id')::uuid, (p_data->>'date')::date, coalesce(p_data->>'kind', 'work'),
            nullif(p_data->>'start', '')::time, nullif(p_data->>'end', '')::time,
            coalesce((p_data->>'break')::int, 0), coalesce((p_data->>'leave')::int, 0),
            nullif(p_data->>'memo', ''), 'admin')
    on conflict (worker_id, work_date, kind) do update
       set start_time = excluded.start_time, end_time = excluded.end_time,
           break_min = excluded.break_min, leave_min = excluded.leave_min,
           memo = excluded.memo, source = 'admin', updated_at = now()
    returning * into l;
    return jsonb_build_object('ok', true, 'log', public.ip__log_json(l));

  elsif p_action = 'log_delete' then
    delete from public.itneun_pay_logs
     where worker_id = (p_data->>'worker_id')::uuid and work_date = (p_data->>'date')::date
       and kind = coalesce(p_data->>'kind', 'work');
    return jsonb_build_object('ok', true);

  elsif p_action = 'skip_set' then
    if (p_data->>'on')::boolean then
      insert into public.itneun_pay_week_skip values ((p_data->>'worker_id')::uuid, (p_data->>'week_start')::date)
      on conflict do nothing;
    else
      delete from public.itneun_pay_week_skip
       where worker_id = (p_data->>'worker_id')::uuid and week_start = (p_data->>'week_start')::date;
    end if;
    return jsonb_build_object('ok', true);

  elsif p_action = 'config_save' then
    update public.itneun_pay_config set
      five_plus = coalesce((p_data->>'five_plus')::boolean, five_plus),
      holidays = coalesce(p_data->'holidays', holidays), updated_at = now()
    where id = 1;
    return jsonb_build_object('ok', true, 'config', public.ip__config_json());

  elsif p_action = 'month_close' then
    v_month := p_data->>'month';
    if v_month !~ '^\d{4}-\d{2}$' then return jsonb_build_object('ok', false, 'reason', 'input'); end if;
    update public.itneun_pay_config set
      closed_months = case when (p_data->>'on')::boolean
                           then array(select distinct unnest(closed_months || v_month))
                           else array_remove(closed_months, v_month) end,
      updated_at = now()
    where id = 1;
    return jsonb_build_object('ok', true, 'config', public.ip__config_json());

  elsif p_action = 'pass_change' then
    if length(coalesce(p_data->>'new', '')) < 6 then return jsonb_build_object('ok', false, 'reason', 'short'); end if;
    update public.itneun_pay_config set admin_hash = public.ip__hash(p_data->>'new'), updated_at = now() where id = 1;
    return jsonb_build_object('ok', true);
  end if;

  return jsonb_build_object('ok', false, 'reason', 'action');
end $$;

-- 5) 실행 권한: 공개 키는 아래 함수만 부를 수 있다 ─────────────
revoke execute on function public.ip__auth(uuid, text) from public, anon, authenticated;
revoke execute on function public.ip__closed(date) from public, anon, authenticated;
revoke execute on function public.ip__config_json() from public, anon, authenticated;
grant execute on function public.ip_roster() to anon;
grant execute on function public.ip_me(uuid, text, date, date) to anon;
grant execute on function public.ip_clock(uuid, text, text) to anon;
grant execute on function public.ip_log_save(uuid, text, date, text, text, int, text) to anon;
grant execute on function public.ip_log_delete(uuid, text, date) to anon;
grant execute on function public.ip_admin(text, text, jsonb) to anon;

-- 6) 처음 설정 (2027년 공휴일 포함) ──────────────────────────
insert into public.itneun_pay_config (id, admin_hash, holidays) values (1, '<관리자 비밀번호 해시>',
'[{"d":"2027-01-01","n":"신정"},{"d":"2027-02-06","n":"설날 연휴"},{"d":"2027-02-07","n":"설날"},
  {"d":"2027-02-08","n":"설날 연휴"},{"d":"2027-02-09","n":"대체공휴일(설날)"},{"d":"2027-03-01","n":"삼일절"},
  {"d":"2027-05-01","n":"노동절"},{"d":"2027-05-03","n":"대체공휴일(노동절)"},{"d":"2027-05-05","n":"어린이날"},
  {"d":"2027-05-13","n":"부처님오신날"},{"d":"2027-06-06","n":"현충일"},{"d":"2027-07-17","n":"제헌절"},
  {"d":"2027-07-19","n":"대체공휴일(제헌절)"},{"d":"2027-08-15","n":"광복절"},{"d":"2027-08-16","n":"대체공휴일(광복절)"},
  {"d":"2027-09-14","n":"추석 연휴"},{"d":"2027-09-15","n":"추석"},{"d":"2027-09-16","n":"추석 연휴"},
  {"d":"2027-10-03","n":"개천절"},{"d":"2027-10-04","n":"대체공휴일(개천절)"},{"d":"2027-10-09","n":"한글날"},
  {"d":"2027-10-11","n":"대체공휴일(한글날)"},{"d":"2027-12-25","n":"성탄절"},{"d":"2027-12-27","n":"대체공휴일(성탄절)"}]'::jsonb)
on conflict (id) do nothing;

-- 7) 근로계약서 전자서명 (2026-12-17 추가) ─────────────────────
-- 사업주가 관리 화면에서 계약서를 만들고 서명해 보내면(status 'sent'),
-- 알바생이 근무기록 앱에서 읽고 서명한다(status 'signed'). 서명한 계약서는 고칠 수 없다.
-- 바꿀 일이 생기면 새 계약서를 만든다. 보내기만 하고 아직 서명 전인 계약서는 취소(void)할 수 있다.
-- 사업주 정보(사업체명·대표자·주소·전화·저장한 서명)는 config.employer 에 둔다(이 파일에는 적지 않음).
alter table public.itneun_pay_config add column if not exists employer jsonb not null default '{}'::jsonb;

create table if not exists public.itneun_pay_contracts (
  id                 uuid primary key default gen_random_uuid(),
  worker_id          uuid not null references public.itneun_pay_workers(id) on delete cascade,
  status             text not null default 'sent' check (status in ('sent','signed','void')),
  terms              jsonb not null,        -- 계약 내용 전체
  terms_hash         text not null,         -- sha256(terms::text)
  employer_sign      text not null,         -- 서명 그림 (data:image/png)
  employer_signed_at timestamptz not null default now(),
  worker_sign        text,
  worker_info        jsonb,                 -- 서명할 때 적은 주소·연락처
  worker_signed_at   timestamptz,
  worker_ip          text,
  worker_ua          text,
  created_at         timestamptz not null default now()
);
create index if not exists itneun_pay_contracts_worker on public.itneun_pay_contracts (worker_id);
alter table public.itneun_pay_contracts enable row level security;
revoke all on public.itneun_pay_contracts from anon, authenticated;

-- 관리자 비밀번호 확인 ('ok' / 'pass' / 'locked')
create or replace function public.ip__admin_check(p_pass text)
returns text language plpgsql security definer set search_path = public as $$
declare c public.itneun_pay_config%rowtype;
begin
  select * into c from public.itneun_pay_config where id = 1;
  if c.admin_lock is not null and c.admin_lock > now() then return 'locked'; end if;
  if c.admin_hash <> public.ip__hash(p_pass) then
    update public.itneun_pay_config
       set admin_fail = admin_fail + 1,
           admin_lock = case when admin_fail + 1 >= 10 then now() + interval '10 minutes' else null end
     where id = 1;
    return 'pass';
  end if;
  if c.admin_fail > 0 then update public.itneun_pay_config set admin_fail = 0, admin_lock = null where id = 1; end if;
  return 'ok';
end $$;

create or replace function public.ip__contract_json(c public.itneun_pay_contracts, p_full boolean)
returns jsonb language sql immutable as $$
  select jsonb_build_object('id', c.id, 'worker_id', c.worker_id, 'status', c.status,
    'created_at', c.created_at, 'worker_signed_at', c.worker_signed_at, 'terms_hash', c.terms_hash,
    'start', c.terms->>'start', 'end', c.terms->>'end', 'wage', c.terms->'wage')
  || case when p_full then jsonb_build_object('terms', c.terms, 'employer_sign', c.employer_sign,
       'employer_signed_at', c.employer_signed_at, 'worker_sign', c.worker_sign, 'worker_info', c.worker_info,
       'worker_ip', c.worker_ip) else '{}'::jsonb end
$$;

-- 알바생: 내 계약서 (취소된 것 제외)
create or replace function public.ip_contracts(p_id uuid, p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  begin v := public.ip__auth(p_id, p_pin);
  exception when others then return jsonb_build_object('ok', false, 'reason', 'locked'); end;
  if v is null then return jsonb_build_object('ok', false, 'reason', 'pin'); end if;
  return jsonb_build_object('ok', true, 'contracts', coalesce((
    select jsonb_agg(public.ip__contract_json(c, true) order by c.created_at desc)
      from public.itneun_pay_contracts c where c.worker_id = v and c.status <> 'void'), '[]'::jsonb));
end $$;

-- 알바생: 서명
create or replace function public.ip_contract_sign(p_id uuid, p_pin text, p_contract uuid,
  p_hash text, p_sign text, p_info jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v uuid; c public.itneun_pay_contracts%rowtype; h json;
begin
  begin v := public.ip__auth(p_id, p_pin);
  exception when others then return jsonb_build_object('ok', false, 'reason', 'locked'); end;
  if v is null then return jsonb_build_object('ok', false, 'reason', 'pin'); end if;
  select * into c from public.itneun_pay_contracts where id = p_contract and worker_id = v for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'notfound'); end if;
  if c.status <> 'sent' then return jsonb_build_object('ok', false, 'reason', 'status'); end if;
  if c.terms_hash <> p_hash then return jsonb_build_object('ok', false, 'reason', 'changed'); end if;
  if p_sign is null or p_sign not like 'data:image/png;base64,%' or length(p_sign) < 500 or length(p_sign) > 400000 then
    return jsonb_build_object('ok', false, 'reason', 'sign');
  end if;
  if coalesce(trim(p_info->>'addr'), '') = '' or coalesce(trim(p_info->>'phone'), '') = '' then
    return jsonb_build_object('ok', false, 'reason', 'info');
  end if;
  begin h := nullif(current_setting('request.headers', true), '')::json; exception when others then h := null; end;
  update public.itneun_pay_contracts set
    status = 'signed', worker_sign = p_sign,
    worker_info = jsonb_build_object('addr', trim(p_info->>'addr'), 'phone', trim(p_info->>'phone')),
    worker_signed_at = now(),
    worker_ip = trim(split_part(coalesce(h->>'x-forwarded-for', h->>'x-real-ip', ''), ',', 1)),
    worker_ua = left(h->>'user-agent', 300)
  where id = c.id returning * into c;
  return jsonb_build_object('ok', true, 'contract', public.ip__contract_json(c, true));
end $$;

-- 관리자: 계약서
create or replace function public.ip_admin_contract(p_pass text, p_action text, p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r text; c public.itneun_pay_contracts%rowtype;
begin
  r := public.ip__admin_check(p_pass);
  if r <> 'ok' then return jsonb_build_object('ok', false, 'reason', r); end if;

  if p_action = 'list' then
    return jsonb_build_object('ok', true,
      'employer', (select employer from public.itneun_pay_config where id = 1),
      'contracts', coalesce((select jsonb_agg(public.ip__contract_json(x, false) order by x.created_at desc)
                               from public.itneun_pay_contracts x), '[]'::jsonb));
  elsif p_action = 'get' then
    select * into c from public.itneun_pay_contracts where id = (p_data->>'id')::uuid;
    if not found then return jsonb_build_object('ok', false, 'reason', 'notfound'); end if;
    return jsonb_build_object('ok', true, 'contract', public.ip__contract_json(c, true));
  elsif p_action = 'create' then
    if p_data->'terms' is null or coalesce(p_data->>'employer_sign', '') not like 'data:image/png;base64,%' then
      return jsonb_build_object('ok', false, 'reason', 'input');
    end if;
    update public.itneun_pay_contracts set status = 'void'
     where worker_id = (p_data->>'worker_id')::uuid and status = 'sent';
    insert into public.itneun_pay_contracts (worker_id, terms, terms_hash, employer_sign)
    values ((p_data->>'worker_id')::uuid, p_data->'terms',
            encode(sha256(convert_to((p_data->'terms')::text, 'UTF8')), 'hex'), p_data->>'employer_sign')
    returning * into c;
    return jsonb_build_object('ok', true, 'contract', public.ip__contract_json(c, true));
  elsif p_action = 'void' then
    update public.itneun_pay_contracts set status = 'void'
     where id = (p_data->>'id')::uuid and status = 'sent';
    return jsonb_build_object('ok', true);
  elsif p_action = 'employer_save' then
    update public.itneun_pay_config set employer = coalesce(p_data->'employer', '{}'::jsonb), updated_at = now() where id = 1;
    return jsonb_build_object('ok', true);
  end if;
  return jsonb_build_object('ok', false, 'reason', 'action');
end $$;

revoke execute on function public.ip__admin_check(text) from public, anon, authenticated;
grant execute on function public.ip_contracts(uuid, text) to anon;
grant execute on function public.ip_contract_sign(uuid, text, uuid, text, text, jsonb) to anon;
grant execute on function public.ip_admin_contract(text, text, jsonb) to anon;
