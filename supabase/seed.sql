-- ============================================================================
-- MATH KBC — Sample Question Set (8 Real-Life Math Scenario Questions)
-- Ladder: 50, 50, 100, 100, 150, 150, 200, 200 (Total = 1,000 pts)
-- ============================================================================

DO $$
DECLARE
  v_set_id UUID;
BEGIN
  INSERT INTO public.question_sets (title, description)
  VALUES (
    'Wave 1 — Everyday Chaos Math',
    '8 hilarious real-life math scenarios with KaTeX formulas. Max 1,000 points.'
  )
  RETURNING id INTO v_set_id;

  INSERT INTO public.questions (
    set_id, order_index, question_text, option_a, option_b, option_c, option_d,
    correct_option, elimination_pair, points
  ) VALUES
  (
    v_set_id, 1,
    'Your friend swears a giant $16\text{-inch}$ pizza has the same amount of pizza as two $8\text{-inch}$ pizzas. Using area $A = \pi r^2$, how many times larger is the $16\text{-inch}$ pizza compared to ONE $8\text{-inch}$ pizza?',
    '$2\times$ larger (your friend passed vibes, not geometry)',
    '$4\times$ larger (radius doubled, so area quadrupled!)',
    '$8\times$ larger (if you count the cardboard box)',
    'Same size if you fold it like a taco',
    'B', ARRAY['C', 'D'], 50
  ),
  (
    v_set_id, 2,
    'A café advertises a "$50\%$ off" pastry, then adds a "$50\%$ convenience fee" at checkout. If the pastry originally cost $\$10$, what do you actually pay? $$\text{Final} = 10 \times (1 - 0.5) \times (1 + 0.5)$$',
    '$\$10.00$ (they obviously cancel out, right?)',
    '$\$7.50$ (math quietly saved you $\$2.50$)',
    '$\$5.00$ (free convenience, rare in 2026)',
    '$\$0.00$ if you run fast enough',
    'B', ARRAY['C', 'D'], 50
  ),
  (
    v_set_id, 3,
    'You hit snooze every $9$ minutes starting at $7{:}00\text{ AM}$. Your phone alarm only stops after the $k$-th snooze when $7{:}00 + 9k$ passes $7{:}40\text{ AM}$. On which snooze do you finally panic?',
    '$4\text{th}$ snooze ($7{:}36\text{ AM}$)',
    '$5\text{th}$ snooze ($7{:}45\text{ AM}$ — officially late!)',
    '$6\text{th}$ snooze ($7{:}54\text{ AM}$)',
    'Never — you became a morning person overnight',
    'B', ARRAY['C', 'D'], 100
  ),
  (
    v_set_id, 4,
    'A group of $6$ friends splits a dinner bill equally. One friend "forgets their wallet" right when the bill arrives, raising everyone else''s share by $\$4$. If the bill is $B$, solve: $$\frac{B}{5} - \frac{B}{6} = 4$$ What was the total bill $B$?',
    '$\$100$',
    '$\$120$ (and one ex-friend)',
    '$\$150$',
    '$\$24$ (they only ordered tap water)',
    'B', ARRAY['A', 'D'], 100
  ),
  (
    v_set_id, 5,
    'Your phone battery drops from $100\%$ to $20\%$ in $4$ hours of doomscrolling. Assuming linear drain, how many minutes until it hits $0\%$?',
    '$30\text{ minutes}$',
    '$45\text{ minutes}$',
    '$60\text{ minutes}$ (exact time to find a charger)',
    '$2\text{ hours}$ if you squint at the screen',
    'C', ARRAY['A', 'D'], 150
  ),
  (
    v_set_id, 6,
    'You drive to a concert at $60\text{ km/h}$ and crawl back in traffic at $30\text{ km/h}$ over the exact same distance. Using the harmonic mean $$v_{\text{avg}} = \frac{2 v_1 v_2}{v_1 + v_2}$$ what is your true average speed for the round trip?',
    '$45\text{ km/h}$ (classic trap!)',
    '$40\text{ km/h}$',
    '$35\text{ km/h}$',
    '$90\text{ km/h}$ (only in Fast & Furious)',
    'B', ARRAY['C', 'D'], 150
  ),
  (
    v_set_id, 7,
    'A sneaky streaming app raises its price by $25\%$. By what percentage would they need to cut the new price to return to the original price? $$\text{Cut} = \frac{0.25}{1.25} \times 100\%$$',
    '$25\%$ (symmetric pricing myth)',
    '$20\%$',
    '$15\%$',
    '$100\%$ (just cancel the subscription)',
    'B', ARRAY['C', 'D'], 200
  ),
  (
    v_set_id, 8,
    'You have a $3\text{-digit}$ bike lock where every digit is $0$–$9$, and you only remember that all three digits are identical (like $777$) OR strictly consecutive ascending (like $123$, $234$, ..., $789$). How many total combinations must you test in the worst case?',
    '$10$ combinations',
    '$17$ combinations ($10$ triples $+$ $7$ ascending runs)',
    '$18$ combinations ($10$ triples $+$ $8$ ascending runs: $012$ to $789$)',
    '$1{,}000$ combinations (just buy bolt cutters)',
    'C', ARRAY['A', 'D'], 200
  );
END $$;


jdkqxkvqyedxqbhumqyk

eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Impka3F4a3ZxeWVkeHFiaHVtcXlrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTczMDYwMTQsImV4cCI6MjExMjg4MjAxNH0.D4_9LySnKIbpDWnTlIZS2pdh26yp4_j8HZqetgry9Lw

eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Impka3F4a3ZxeWVkeHFiaHVtcXlrIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc5NzMwNjAxNCwiZXhwIjoyMTEyODgyMDE0fQ.Wq2U1bZu9rj5-V2Qb7s8pNVx5tOip2JTiQVDZgjDkTE
