alter table public.profiles
  add column theme_preference text not null default 'light'
  check (theme_preference in ('light', 'dark'));

grant insert (theme_preference) on public.profiles to authenticated;
grant update (theme_preference) on public.profiles to authenticated;
