-- 함양 양파잼 사용 후기 (hamyang-jam-review.html)
-- 2026-11-05 팝업 구매자 대상. 여러 번 실행해도 안전합니다.
-- 기존 hamyang_* 테이블은 건드리지 않습니다.
-- SQL Editor에 붙여넣을 때는 [1]~[6] 덩어리를 하나씩 실행하세요.

-- [1] 테이블
create table if not exists public.hamyang_jam_review (
  id              bigint generated always as identity primary key,
  created_at      timestamptz not null default now(),
  sid             text,          -- 익명 세션 ID (웹페이지가 만든 UUID)
  src             text,          -- 유입 경로 (sms 등)
  eaten           text,          -- all | most | some | unopened | gift
  unopened_reason text,          -- 아직 열지 않은 이유
  gift_reaction   text,          -- 선물 받은 분의 반응 (주관식)
  uses            jsonb,         -- 함께 먹은 것 (복수)
  uses_other      text,          -- 기타 직접 입력
  best_combo      text,          -- 가장 맛있었던 조합 (주관식)
  photos          jsonb,         -- 사진 경로 목록 (저장소 hamyang-jam-review)
  score           int,           -- 맛 별점 1~5
  sweet           text,          -- less | good | more
  amount          text,          -- small | good | big
  price           text,          -- high | good | low
  one_line        text,          -- 한마디 소개 (주관식)
  rebuy           text,          -- sure | maybe | unsure | no
  rebuy_qty       text,          -- 1 | 2 | 3+
  rebuy_for       text,          -- self | gift | both
  wtp             int,           -- 140g 한 병 지불의사 (원)
  no_reason       text,          -- 안 사는 이유 (주관식)
  improve         jsonb,         -- 바뀌면 좋을 점 (복수)
  improve_free    text,          -- 더 하고 싶은 말
  consent         boolean,       -- 후기·사진 소개 동의
  display_name    text,          -- 후기에 적을 이름
  notify          boolean,       -- 온라인 판매 알림 희망
  phone           text,          -- 알림 받을 휴대폰 번호
  finished        boolean default false,
  steps           jsonb          -- 화면별 도달 시각
);

create unique index if not exists hamyang_jam_review_sid_key on public.hamyang_jam_review (sid);
create index if not exists hamyang_jam_review_created_idx on public.hamyang_jam_review (created_at desc);

-- [2] 권한 — 익명은 저장만 한다. 읽기는 sid 한 컬럼만 열어 연락처를 막는다.
--     (웹페이지는 insert 한 번 → 이후 sid로 update. insert().select()와 upsert는 쓰지 않는다)
alter table public.hamyang_jam_review enable row level security;

drop policy if exists "anon can insert" on public.hamyang_jam_review;
create policy "anon can insert" on public.hamyang_jam_review
  for insert to anon with check (true);

drop policy if exists "anon can update recent" on public.hamyang_jam_review;
create policy "anon can update recent" on public.hamyang_jam_review
  for update to anon
  using (created_at > now() - interval '6 hours')
  with check (created_at > now() - interval '6 hours');

-- [3] sid 한 컬럼만 읽기 허용 (update 의 WHERE 가 sid 를 읽어야 한다)
--     ⚠️ select (sid) 보다 넓히면 휴대폰 번호가 익명에게 노출됩니다.
revoke select on public.hamyang_jam_review from anon;
grant  select (sid) on public.hamyang_jam_review to anon;
grant  insert, update on public.hamyang_jam_review to anon;

drop policy if exists "anon can match own row" on public.hamyang_jam_review;
create policy "anon can match own row" on public.hamyang_jam_review
  for select to anon using (true);

-- [4] 결과 화면용 공개 뷰 — 휴대폰 번호는 빼고 남겼는지만 보여준다.
--     사진과 이름은 소개에 동의한 사람 것만 내보낸다.
drop view if exists public.hamyang_jam_review_public;
create view public.hamyang_jam_review_public
with (security_invoker = off) as
  select
    id, created_at, src,
    eaten, unopened_reason, gift_reaction,
    uses, uses_other, best_combo,
    case when consent then photos else null end as photos,
    coalesce(jsonb_array_length(photos), 0) as photo_count,
    score, sweet, amount, price, one_line,
    rebuy, rebuy_qty, rebuy_for, wtp, no_reason,
    improve, improve_free,
    consent,
    case when consent then display_name else null end as display_name,
    notify,
    (phone is not null and btrim(phone) <> '') as has_phone,
    finished, steps
  from public.hamyang_jam_review;

grant select on public.hamyang_jam_review_public to anon;

-- [5] 사진 저장소 — 주소를 아는 사람만 볼 수 있고 목록 조회는 막혀 있다.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('hamyang-jam-review', 'hamyang-jam-review', true, 10485760,
        array['image/jpeg','image/png','image/webp','image/heic','image/heif'])
on conflict (id) do nothing;

-- [6] 익명은 이 저장소에 올리기만 할 수 있다 (덮어쓰기·삭제·목록 조회 불가)
drop policy if exists "hamyang jam review anon upload" on storage.objects;
create policy "hamyang jam review anon upload" on storage.objects
  for insert to anon with check (bucket_id = 'hamyang-jam-review');
