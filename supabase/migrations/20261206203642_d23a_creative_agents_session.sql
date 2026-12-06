alter table public.account_dialogues
  drop constraint account_dialogues_creative_background_check,
  add constraint account_dialogues_creative_background_check check (
    (creative_background_configuration is null and creative_response_id is null
      and creative_background_terminal is null)
    or (origin = 'landing_page_creative' and creative_generation_id is not null
      and creative_environment is not null and creative_approved_by is not null
      and jsonb_typeof(creative_background_configuration) is not distinct from 'object'
      and (creative_background_terminal is null or jsonb_typeof(creative_background_terminal) = 'object')
      and (
        (creative_background_configuration ->> 'transport' is distinct from 'agents'
          and (creative_response_id is null or creative_response_id ~ '^resp_[A-Za-z0-9_-]+$'))
        or (creative_background_configuration ->> 'transport' is not distinct from 'agents'
          and creative_environment = 'production'
          and (creative_response_id is null or
            (creative_response_id ~ '^sess_[A-Za-z0-9_-]+$' and length(creative_response_id) <= 128)))
      ))
  );
