# Private assistant

A private chat assistant with a calendar, hosted on GitHub Pages. You sign in with a login, so your chats and events are visible only to you. Claude replies come through a small function that holds your Anthropic key, so the key never reaches the browser.

You need three free or cheap accounts: GitHub (hosting), Supabase (login and storage) and the Anthropic Console (the API key). The API key is billed per message, separately from a Claude plan.

## Setup

1. **Supabase project.** Create one at supabase.com.
2. **Database.** Open SQL Editor, paste everything from `supabase/schema.sql`, and run it.
3. **Login settings.** Authentication > Sign In / Providers > Email: turn off "Confirm email" (easier for one person).
4. **Function.** Edge Functions > Deploy a new function > name it `assistant`, paste `supabase/functions/assistant/index.ts`, deploy.
5. **Secrets.** Edge Functions > Secrets, add:
   - `ANTHROPIC_API_KEY`: a key from console.anthropic.com
   - `ALLOWED_EMAIL`: the email you will sign in with (only this account can use the assistant)
6. **Config.** Project Settings > API: copy the Project URL and the anon key into `config.js`. The anon key is meant to be public.
7. **Publish.** Push these files to a GitHub repo, then Settings > Pages > Deploy from branch > `main` / root.
8. **First login.** Open your site, click Create account with the same email as `ALLOWED_EMAIL`. Then in Supabase, Authentication > Sign In / Providers, turn off "Allow new users to sign up".

The code is public on GitHub, but your chats and calendar are not: they sit in Supabase behind your login.
