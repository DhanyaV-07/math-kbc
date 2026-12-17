-- ============================================================================
-- MATH KBC — Complete Supabase PostgreSQL Schema, RPCs, Realtime & Storage
-- Run this entire script in the Supabase SQL Editor.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Question Sets (for Multi-Wave / Multi-Room isolation: Set A, Set B, etc.)
CREATE TABLE IF NOT EXISTS public.question_sets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Questions (1–8 per set, KaTeX math + optional image + 50-50 elimination pair)
CREATE TABLE IF NOT EXISTS public.questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  set_id UUID NOT NULL REFERENCES public.question_sets(id) ON DELETE CASCADE,
  order_index INT NOT NULL CHECK (order_index >= 1 AND order_index <= 20),
  question_text TEXT NOT NULL,
  image_url TEXT,
  option_a TEXT NOT NULL,
  option_b TEXT NOT NULL,
  option_c TEXT NOT NULL,
  option_d TEXT NOT NULL,
  correct_option TEXT NOT NULL CHECK (correct_option IN ('A', 'B', 'C', 'D')),
  elimination_pair TEXT[] NOT NULL DEFAULT ARRAY['C', 'D'],
  points INT NOT NULL DEFAULT 50,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_questions_set_order ON public.questions (set_id, order_index);

-- 3. Game Rooms (Each wave gets a unique 6-char room_code + 4-digit volunteer_pin)
CREATE TABLE IF NOT EXISTS public.game_rooms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_code TEXT NOT NULL UNIQUE,
  set_id UUID NOT NULL REFERENCES public.question_sets(id) ON DELETE RESTRICT,
  volunteer_pin TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'LOBBY' CHECK (status IN ('LOBBY', 'ACTIVE', 'PAUSED', 'REVEALED', 'COMPLETED')),
  current_q_index INT NOT NULL DEFAULT 0,
  q_started_at TIMESTAMPTZ,
  paused_remaining_ms INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_game_rooms_code ON public.game_rooms (room_code);

-- 4. Teams (Cumulative scoring: score = starting_score + kbc_score)
CREATE TABLE IF NOT EXISTS public.teams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES public.game_rooms(id) ON DELETE CASCADE,
  team_name TEXT NOT NULL,
  starting_score INT NOT NULL DEFAULT 0,
  kbc_score INT NOT NULL DEFAULT 0,
  score INT GENERATED ALWAYS AS (starting_score + kbc_score) STORED,
  is_claimed BOOLEAN NOT NULL DEFAULT false,
  is_eliminated BOOLEAN NOT NULL DEFAULT false,
  eliminated_reason TEXT,
  used_5050 BOOLEAN NOT NULL DEFAULT false,
  used_phone BOOLEAN NOT NULL DEFAULT false,
  used_ai BOOLEAN NOT NULL DEFAULT false,
  lifelines_used_this_q INT NOT NULL DEFAULT 0,
  active_lifeline TEXT CHECK (active_lifeline IN ('PHONE_WAITING', 'PHONE_CALLING', 'ASK_AI')),
  call_started_at TIMESTAMPTZ,
  personal_remaining_ms INT,
  personal_timer_resumed_at TIMESTAMPTZ,
  tab_warnings INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (room_id, team_name)
);

CREATE INDEX IF NOT EXISTS idx_teams_room ON public.teams (room_id);

-- 5. Team Answers (Stores locked option + private per-team 50-50 hidden_options)
CREATE TABLE IF NOT EXISTS public.team_answers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES public.game_rooms(id) ON DELETE CASCADE,
  team_id UUID NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  question_id UUID NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
  selected_option TEXT CHECK (selected_option IN ('A', 'B', 'C', 'D')),
  is_correct BOOLEAN NOT NULL DEFAULT false,
  points_awarded INT NOT NULL DEFAULT 0,
  hidden_options TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  locked_at TIMESTAMPTZ,
  UNIQUE (team_id, question_id)
);

CREATE INDEX IF NOT EXISTS idx_team_answers_room_q ON public.team_answers (room_id, question_id);

-- ============================================================================
-- Atomic RPC Functions
-- ============================================================================

-- Atomically increment a team's kbc_score (generated column `score` updates automatically)
CREATE OR REPLACE FUNCTION public.increment_team_score(t_id UUID, pts INT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  UPDATE public.teams
  SET kbc_score = kbc_score + pts
  WHERE id = t_id;
END;
$$;

-- Atomically increment anti-cheat tab_warnings
CREATE OR REPLACE FUNCTION public.increment_tab_warnings(t_id UUID)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  new_count INT;
BEGIN
  UPDATE public.teams
  SET tab_warnings = tab_warnings + 1
  WHERE id = t_id
  RETURNING tab_warnings INTO new_count;
  RETURN new_count;
END;
$$;

-- ============================================================================
-- Row Level Security (Disabled for rapid live-event setup; API validates mutations)
-- ============================================================================
ALTER TABLE public.question_sets DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.questions DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.game_rooms DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.teams DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_answers DISABLE ROW LEVEL SECURITY;

-- ============================================================================
-- Enable Supabase Realtime on live tables
-- ============================================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'game_rooms'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.game_rooms;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'teams'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.teams;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'team_answers'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.team_answers;
  END IF;
END $$;

-- ============================================================================
-- Storage Bucket: question-images (Public Read + Open Upload for Host CMS)
-- ============================================================================
INSERT INTO storage.buckets (id, name, public)
VALUES ('question-images', 'question-images', true)
ON CONFLICT (id) DO UPDATE SET public = true;

DROP POLICY IF EXISTS "Public read question-images" ON storage.objects;
CREATE POLICY "Public read question-images"
ON storage.objects FOR SELECT
USING (bucket_id = 'question-images');

DROP POLICY IF EXISTS "Allow upload question-images" ON storage.objects;
CREATE POLICY "Allow upload question-images"
ON storage.objects FOR INSERT
WITH CHECK (bucket_id = 'question-images');

DROP POLICY IF EXISTS "Allow update question-images" ON storage.objects;
CREATE POLICY "Allow update question-images"
ON storage.objects FOR UPDATE
USING (bucket_id = 'question-images');

DROP POLICY IF EXISTS "Allow delete question-images" ON storage.objects;
CREATE POLICY "Allow delete question-images"
ON storage.objects FOR DELETE
USING (bucket_id = 'question-images');
