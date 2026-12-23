-- Email hello@ about each new /advertise inquiry, through Resend's API via pg_net.
-- Needs a Vault secret named 'resend_api_key'; until it exists this does nothing.
-- Optional Vault secret 'resend_from' sets the sender (default: Resend's test sender,
-- which only delivers to the Resend account's own address until the domain is verified).
create or replace function public.notify_advertise_inquiry()
returns trigger
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  api_key text;
  sender text;
  body_text text;
begin
  select decrypted_secret into api_key from vault.decrypted_secrets where name = 'resend_api_key' limit 1;
  if api_key is null or api_key = '' then
    return new;
  end if;
  select decrypted_secret into sender from vault.decrypted_secrets where name = 'resend_from' limit 1;

  body_text := concat_ws(E'\n',
    'New Featured listing inquiry from hudsonvalleyalmanac.com/advertise',
    '',
    'Business: ' || new.business_name,
    'Name: '     || new.contact_name,
    'Email: '    || new.email,
    'Phone: '    || coalesce(new.phone, '(none)'),
    '',
    'Message:',
    coalesce(new.message, '(none)'),
    '',
    'Inquiry #' || new.id || ', ' || to_char(new.created_at at time zone 'America/New_York', 'Mon DD, YYYY HH12:MI AM') || ' Eastern.',
    'Reply to this email to answer them directly.');

  perform net.http_post(
    url := 'https://api.resend.com/emails',
    headers := jsonb_build_object('Authorization', 'Bearer ' || api_key, 'Content-Type', 'application/json'),
    body := jsonb_build_object(
      'from', coalesce(nullif(sender, ''), 'Hudson Valley Almanac <onboarding@resend.dev>'),
      'to', jsonb_build_array('hello@hudsonvalleyalmanac.com'),
      'reply_to', new.email,
      'subject', left('Featured listing inquiry: ' || regexp_replace(new.business_name, '[\r\n]+', ' ', 'g'), 200),
      'text', body_text)
  );
  return new;
exception when others then
  -- Never lose an inquiry because the email failed.
  raise warning 'notify_advertise_inquiry failed: %', sqlerrm;
  return new;
end;
$$;

revoke all on function public.notify_advertise_inquiry() from public, anon, authenticated;

create trigger advertise_inquiries_notify
  after insert on public.advertise_inquiries
  for each row execute function public.notify_advertise_inquiry();