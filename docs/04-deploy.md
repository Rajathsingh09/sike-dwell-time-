# SIKE — Deployment guide (Phase 5)

Document ID PFT/PAIR/GUIDE/2026-001 (draft) · 02 Sep 2026 · owner AI & Robotics Lab

Three services, all on free tiers, all set up once. Steps marked **(you)** need Foundation accounts and cannot be done from the build session.

| Step | Where | Who |
|---|---|---|
| 1 Database + Auth | Supabase | you |
| 2 Google sign-in | Google Cloud Console | you |
| 3 Push (VAPID keys, Edge Function, webhook) | Supabase | you, commands below |
| 4 App hosting | Cloudflare Pages + GitHub | you |
| 5 First-run checks | the app | you + one facilitator |

---

## 1 · Supabase project **(you)**

1. supabase.com → New project. Region **Mumbai (ap-south-1)**. Keep the database password in the Foundation password store.
2. In the `sike` folder (the CLI runs through `npx`, nothing to install):
   ```bash
   npx supabase login
   npx supabase link --project-ref <project-ref>
   npx supabase db push                   # lists 0001…0005, asks Y/n, applies them
   ```
   Migration files are `0001_schema.sql` … `0005_cron.sql`; the remote keeps this history in `supabase_migrations.schema_migrations`, so never rename them after the first push.
   A second `db push` prints "Remote database is up to date" — that is the success state, not an error.
3. In the SQL editor, set the admins (the only setting without a safe default):
   ```sql
   update app_settings set value = '["<admin-1>@paramfoundation.org","<admin-2>@paramfoundation.org"]' where key = 'admin_emails';
   ```
   Everyone else who signs in with a Foundation account is a facilitator.
4. Check **Database → Extensions**: `pg_cron` enabled (migration 5 does this). **Database → Cron jobs** should list `sike-eod-close`, `sike-minute-tick`, `sike-demos-today`.
5. Check **Database → Replication**: the `supabase_realtime` publication includes `batches, legs, slots, demos, demo_departures` (migration 1 adds them). If not, add them there.

## 2 · Google sign-in **(you)**

1. Google Cloud Console → a project owned by the Foundation Workspace → **APIs & Services → Credentials → Create OAuth client ID → Web application**.
   * Authorised JavaScript origins: `https://<your-pages-domain>` (from step 4; add `http://localhost:5173` for development)
   * Authorised redirect URI: `https://<project-ref>.supabase.co/auth/v1/callback`
2. Supabase → **Authentication → Providers → Google**: paste client ID and secret, enable.
3. Supabase → **Authentication → URL configuration**: Site URL = your Pages URL; add it (and `http://localhost:5173`) to Redirect URLs.

The domain rule (`@paramfoundation.org`, `@paraminnovation.org`) is enforced in the database trigger, not in Google — a personal Gmail account gets "Use your Foundation Google account" and no profile is created.

## 3 · Push notifications

```bash
# one-time: generate the VAPID key pair (keep the private key secret)
npx web-push generate-vapid-keys

npx supabase secrets set VAPID_PUBLIC_KEY=<public> VAPID_PRIVATE_KEY=<private> VAPID_SUBJECT=mailto:<admin>@paramfoundation.org
npx supabase functions deploy notify
```

Then create the webhook: Supabase → **Database → Webhooks → Create**:

| Field | Value |
|---|---|
| Name | `sike-notify` |
| Table | `public.notify_queue` |
| Events | Insert |
| Type | Supabase Edge Function → `notify` |
| HTTP header | `Authorization: Bearer <service_role key>` (Project Settings → API) |

Safety net: if pushes ever stall, `curl -X POST "https://<project-ref>.supabase.co/functions/v1/notify?drain=1" -H "Authorization: Bearer <service_role key>"` sends everything still unsent.

## 4 · App hosting on Cloudflare Pages **(you)**

1. Create an empty **private** repository named `sike` on the Foundation GitHub account (no README, no .gitignore — the folder already has them). Then, in the `sike` folder:
   ```bash
   git init
   git branch -M main
   git add .
   git status                      # check: app/.env.local and node_modules must NOT appear
   git commit -m "SIKE v0.1 - Phase 3 build"
   git remote add origin https://github.com/<account>/sike.git
   git push -u origin main
   ```
   `app/.env.local` is git-ignored; never commit keys.
2. Cloudflare dashboard → **Workers & Pages → Create → Pages → Connect to Git** → pick the repo.

   | Setting | Value |
   |---|---|
   | Production branch | `main` |
   | Root directory | `app` |
   | Build command | `npm run build` |
   | Build output directory | `dist` |
   | Environment variables | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (Project Settings → API), `VITE_VAPID_PUBLIC_KEY` — the same three values as `app/.env.local` — plus `NODE_VERSION` = `22` (Vite 7 needs Node 20.19+) |

3. First deploy gives `https://<name>.pages.dev`. Put that URL into Supabase Auth (step 2.3) and the Google OAuth client (step 2.1). A custom domain such as `sike.paramfoundation.org` is optional (Pages → Custom domains, then a CNAME in the Foundation DNS).
4. Every later push to `main` redeploys; `app/public/_redirects` makes the PWA routes work on refresh.

## 5 · First-run checks

| # | Check | Expect |
|---|---|---|
| 1 | Sign in as an admin on a laptop | Dashboard shows Admin link; Settings shows your admin emails |
| 2 | Settings → Demos → enter the real weekday/weekend times → Save → "Create today's demos now" | Dashboard → Demos lists them |
| 3 | On an Android phone: open the URL in Chrome → menu → **Add to Home screen** → open from the icon → sign in | App is full-screen; My zone says "You hold no zone" |
| 4 | Roster → tap a cell → Book; on the laptop Admin → Day view → approve | Phone gets a "your booking was approved" push |
| 5 | Two phones, Intro and Zone 1: Intro creates a batch → Zone 1 gets "engaging at Intro"; Intro taps Done → Zone 1 gets "heading to you" | both alerts, count correct |
| 6 | iPhone: Safari → Share → **Add to Home Screen** → open from the icon → sign in → allow notifications | same as 5 (needs iOS 16.4+) |
| 7 | Turn the phone's Wi-Fi off, tap Done, turn it on | toast "Saved on this phone", then it syncs and the Undo bar appears |
| 8 | After 20:00 IST | any open batch shows as Incomplete in Admin → Batches |

## Training mode (no data, no accounts)

`npm run build:mock` produces `app/dist-mock`, a copy of the app running against an in-memory floor with facilitators A–E (`?as=a` … `?as=admin`). Deploy it as a second Pages project (e.g. `sike-training`) for onboarding sessions.

## Running the app locally

```bash
cd app
cp .env.example .env.local    # fill in the Supabase URL, anon key and VAPID public key
npm install
npm run dev                   # real backend
npm run dev:mock              # in-memory mock, no backend
npm test                      # unit tests
```
