-- Email hello@ about each new /advertise inquiry through a Google Apps Script web app
-- that sends from the owner's Gmail. Vault secrets:
--   inquiry_webhook_url    the Apps Script web app URL (until it exists, this does nothing)
--   inquiry_webhook_secret shared secret the script checks, so nobody else can use the URL
create or replace function public.notify_advertise_inquiry()
returns trigger
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  hook_url text;
  hook_secret text;
begin
  select decrypted_secret into hook_url from vault.decrypted_secrets where name = 'inquiry_webhook_url' limit 1;
  select decrypted_secret into hook_secret from vault.decrypted_secrets where name = 'inquiry_webhook_secret' limit 1;
  if coalesce(hook_url, '') = '' or coalesce(hook_secret, '') = '' then
    return new;
  end if;

  perform net.http_post(
    url := hook_url,
    headers := jsonb_build_object('Content-Type', 'application/json'),
    body := jsonb_build_object(
      'secret', hook_secret,
      'id', new.id,
      'business_name', new.business_name,
      'contact_name', new.contact_name,
      'email', new.email,
      'phone', new.phone,
      'message', new.message,
      'created_at', to_char(new.created_at at time zone 'America/New_York', 'Mon DD, YYYY HH12:MI AM') || ' Eastern'),
    timeout_milliseconds := 10000
  );
  return new;
exception when others then
  -- Never lose an inquiry because the email failed.
  raise warning 'notify_advertise_inquiry failed: %', sqlerrm;
  return new;
end;
$$;

revoke all on function public.notify_advertise_inquiry() from public, anon, authenticated;