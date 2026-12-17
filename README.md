# Math KBC — Real-Time Multiplayer Math Quiz

A production-ready, Kaun Banega Crorepati–inspired live multiplayer math quiz built with **Next.js (App Router)**, **TypeScript**, **Tailwind CSS**, **KaTeX**, and **Supabase** (PostgreSQL, Realtime WebSockets, and Storage), ready for one-click deployment on **Vercel**.

## Features
- **3 Synchronized Screens:** Participant Mobile (`/play/[roomCode]`), Host Control Dashboard (`/host/[roomCode]`), and 1080p Stage Projector (`/stage/[roomCode]`).
- **PIN-Protected Question & Wave CMS (`/admin/questions`):** Multi-wave question sets, live KaTeX preview (`$...$` and `$$...$$`), drag-and-drop image upload to Supabase Storage, and instant Wave Room launcher.
- **Cumulative Carry-Over Scoring:** Add pre-registered teams with previous-game points individually or via bulk paste (`Team Alpha, 250`). Live score = `starting_score + kbc_score`.
- **Server-Timestamped 30s Countdown & Elimination:** Wrong answer = `+0 pts` (stays in game); timeout without locking = auto-eliminated (accumulated points preserved).
- **3 Lifelines (1 use each, max 2 per question):** Private per-device **50-50**, Two-Step **Phone a Friend** (freezes personal timer + Volunteer PIN / Host trigger for 60s call), and **Ask AI** (live Host monitor badge).
- **Anti-Cheat:** Live tab-switch / window-blur detection with participant warning banner and Host Dashboard alert counter.

---

## 1. Configure Supabase (2 Minutes)
1. Create a free project at [supabase.com](https://supabase.com).
2. Open **SQL Editor** → paste and run the entire `supabase/schema.sql` file.
   - Creates all 5 tables (`question_sets`, `questions`, `game_rooms`, `teams`, `team_answers`), atomic RPCs (`increment_team_score`, `increment_tab_warnings`), Realtime publication, and the public `question-images` Storage bucket with open policies.
3. Open **SQL Editor** → paste and run `supabase/seed.sql` to load the sample 8-question real-life math set.
4. Go to **Project Settings → API** and copy:
   - Project URL (`NEXT_PUBLIC_SUPABASE_URL` — base URL without `/rest/v1/`)
   - `anon` public key (`NEXT_PUBLIC_SUPABASE_ANON_KEY`)
   - `service_role` secret key (`SUPABASE_SERVICE_ROLE_KEY`)

---

## 2. Run Locally
```bash
npm install
cp .env.local.example .env.local
# Fill in your 3 Supabase keys and NEXT_PUBLIC_HOST_PIN in .env.local
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) (or `/admin/questions` to launch your first Wave Room).

---

## 3. Deploy to Vercel (End-to-End)
1. Push this folder to a GitHub repository.
2. Import the repository at [vercel.com/new](https://vercel.com/new).
3. Add these **4 Environment Variables** in Vercel Project Settings:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `NEXT_PUBLIC_HOST_PIN` (e.g., `2026`)
4. Click **Deploy**. Vercel automatically builds both the frontend pages and the `/api/game/action` serverless backend route.

## Live Event Workflow
1. Open `/admin/questions` on the Host laptop → log in with `NEXT_PUBLIC_HOST_PIN` → click **🚀 Launch Live Wave Room**.
2. On `/host/[roomCode]`, add or bulk-paste teams with their carry-over points.
3. Click **Open Stage Projector** to put `/stage/[roomCode]` on the big screen.
4. Participants scan the QR code (or enter the Room Code at `/`) to claim their team on their phones.
5. Click **Start Game (Push Q1)**, monitor lifelines/warnings in real time, and click **Reveal & Tally** after each question!
