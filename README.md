# Slate & Brass — Pool & Snooker Club Manager

A mobile-friendly pool and snooker club management web app built with HTML, CSS, and JavaScript. Supports both **Local Prototype Mode** (`localStorage`, zero setup) and **Supabase Production Mode** (shared Postgres database, Row Level Security, protected manager Auth, and live Realtime dashboard updates).

## Connecting to Supabase

1. **Create a Supabase project** at [supabase.com](https://supabase.com).
2. **Run the database schema**:
   - Open **SQL Editor → New query** in your Supabase Dashboard.
   - Paste the entire contents of `supabase/schema.sql` and click **Run**.
   - This creates `clubs`, `club_staff`, `tables`, `sessions`, and `payments` (schema ready for future payments), enables **Row Level Security (RLS)** on all tables, sets up `SECURITY DEFINER` RPCs for customer QR check-ins and staff actions, enables **Supabase Realtime** on `sessions` and `tables`, and seeds `Slate & Brass` with 6 tables.
3. **Create your manager account**:
   - Go to **Authentication → Users → Add user** (check **Auto Confirm User**).
   - Run the Step B snippet at the bottom of `supabase/schema.sql` (replacing `'manager@yourclub.com'` with your email) to grant `'owner'` access in `public.club_staff`.
4. **Configure the frontend**:
   - Open `js/supabase-config.js` and paste your **Project URL** and **anon public key** from **Project Settings → API**.
   - (Optional) In **Authentication → URL Configuration**, set **Site URL** to your deployed domain (or `http://localhost:8000` for local testing).

## Running Locally

```bash
cd "/Users/kavish/Desktop/pool project"
python3 server.py
```
Then open:
- Manager & Staff Dashboard: `http://localhost:8000` (protected by sign-in when Supabase is configured)
- Customer Table 1 QR URL: `http://localhost:8000/table/1` (public for QR check-ins)
- Session History: `http://localhost:8000/history`
- Table QR Codes: `http://localhost:8000/qr`

If `js/supabase-config.js` has empty `url` and `anonKey`, the app automatically runs in **Local Prototype Mode** using `localStorage`.

## Pricing Rule
- **₹100** covers the first hour (`00:00:00` – `01:00:00`).
- After the first hour, **₹10** is charged for each started 5-minute block.
- All timers and bills are derived from saved `started_at` / `ended_at` timestamps so page refreshes stay accurate.
