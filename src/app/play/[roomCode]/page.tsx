"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  PhoneCall,
  Scissors,
  Search,
  ShieldAlert,
  Sparkles,
  Trophy,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { MathText } from "@/components/math/MathText";
import {
  canUseLifeline,
  computePhoneCallRemainingMs,
  getQuestionDurationMs,
  getTotalScore,
  MAX_LIFELINES_PER_QUESTION,
} from "@/lib/game-engine/rules";
import { useParticipantGuard } from "@/lib/game-engine/useParticipantGuard";
import type { GameRoom, OptionLetter, Question, Team, TeamAnswer } from "@/lib/types";

const OPTIONS: OptionLetter[] = ["A", "B", "C", "D"];

type MatchedTeamPreview = Pick<
  Team,
  "id" | "room_id" | "team_name" | "starting_score" | "kbc_score" | "score" | "is_claimed"
>;

export default function PlayRoomPage() {
  const params = useParams<{ roomCode: string }>();
  const roomCode = (params?.roomCode ?? "").toUpperCase();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [room, setRoom] = useState<GameRoom | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [myTeamId, setMyTeamId] = useState<string | null>(null);
  const [myTeam, setMyTeam] = useState<Team | null>(null);
  const [myAnswer, setMyAnswer] = useState<TeamAnswer | null>(null);
  const [selectedOption, setSelectedOption] = useState<OptionLetter | null>(null);
  const [savingOption, setSavingOption] = useState<OptionLetter | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);

  // Team Name Lookup State (prevents seeing or claiming other teams)
  const [teamNameInput, setTeamNameInput] = useState("");
  const [lookupError, setLookupError] = useState("");
  const [matchedTeam, setMatchedTeam] = useState<MatchedTeamPreview | null>(null);

  // Refs to prevent race conditions when switching answers quickly
  const saveSeqRef = useRef(0);
  const savingCountRef = useRef(0);
  const lastSavedOptionRef = useRef<OptionLetter | null>(null);

  // Phone-a-Friend state
  const [volunteerPinInput, setVolunteerPinInput] = useState("");
  const [phoneError, setPhoneError] = useState("");
  const [callRemainingSec, setCallRemainingSec] = useState(60);
  const autoEndedCallRef = useRef(false);

  // sessionStorage keeps login across refreshes in the SAME tab,
  // while opening the URL in a NEW tab starts logged out.
  const storageKey = `math_kbc_team_${roomCode}`;

  const isPhoneFrozen =
    myTeam?.active_lifeline === "PHONE_WAITING" ||
    myTeam?.active_lifeline === "PHONE_CALLING";

  const currentQuestion = useMemo(() => {
    if (!room || room.current_q_index < 1) return null;
    return questions[room.current_q_index - 1] ?? null;
  }, [room, questions]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  }, []);

  // Sync server clock offset once on mount
  useEffect(() => {
    fetch("/api/game/action")
      .then((r) => r.json())
      .then((data) => {
        if (data.serverTime) {
          setClockOffsetMs(new Date(data.serverTime).getTime() - Date.now());
        }
      })
      .catch(() => {});
  }, []);

  // Initial room + questions load (never downloads other teams)
  const loadRoomData = useCallback(async () => {
    if (!roomCode) return;
    setLoading(true);
    const { data: roomData, error: roomErr } = await supabase
      .from("game_rooms")
      .select("*")
      .eq("room_code", roomCode)
      .maybeSingle<GameRoom>();

    if (roomErr || !roomData) {
      setError(`Room "${roomCode}" not found. Check the code with your Host.`);
      setLoading(false);
      return;
    }

    const { data: qData } = await supabase
      .from("questions")
      .select("*")
      .eq("set_id", roomData.set_id)
      .order("order_index", { ascending: true });

    setRoom(roomData);
    setQuestions((qData ?? []) as Question[]);

    // Restore session ONLY if refreshing the same tab
    const savedTeamId =
      typeof window !== "undefined" ? sessionStorage.getItem(storageKey) : null;
    if (savedTeamId) {
      const { data: savedTeam } = await supabase
        .from("teams")
        .select("*")
        .eq("id", savedTeamId)
        .eq("room_id", roomData.id)
        .maybeSingle<Team>();

      if (savedTeam) {
        setMyTeam(savedTeam);
        setMyTeamId(savedTeam.id);
      } else {
        sessionStorage.removeItem(storageKey);
      }
    }
    setLoading(false);
  }, [roomCode, storageKey]);

  useEffect(() => {
    loadRoomData();
  }, [loadRoomData]);

  // Fetch myAnswer whenever currentQuestion or myTeamId changes
  const fetchMyAnswer = useCallback(async () => {
    saveSeqRef.current += 1;
    setSavingOption(null);

    if (!myTeamId || !currentQuestion) {
      setMyAnswer(null);
      setSelectedOption(null);
      lastSavedOptionRef.current = null;
      return;
    }
    const { data } = await supabase
      .from("team_answers")
      .select("*")
      .eq("team_id", myTeamId)
      .eq("question_id", currentQuestion.id)
      .maybeSingle<TeamAnswer>();

    setMyAnswer(data ?? null);
    setSelectedOption(data?.selected_option ?? null);
    lastSavedOptionRef.current = data?.selected_option ?? null;
  }, [myTeamId, currentQuestion]);

  useEffect(() => {
    fetchMyAnswer();
  }, [fetchMyAnswer]);

  // Supabase Realtime subscriptions (scoped to room + own team only)
  useEffect(() => {
    if (!room?.id) return;

    const channel = supabase.channel(`play-room-${room.id}-${myTeamId ?? "join"}`).on(
      "postgres_changes",
      {
        event: "UPDATE",
        schema: "public",
        table: "game_rooms",
        filter: `id=eq.${room.id}`,
      },
      (payload) => {
        setRoom(payload.new as GameRoom);
      }
    );

    if (myTeamId) {
      channel
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "teams",
            filter: `id=eq.${myTeamId}`,
          },
          (payload) => {
            if (payload.eventType === "UPDATE") {
              setMyTeam(payload.new as Team);
            } else if (payload.eventType === "DELETE") {
              sessionStorage.removeItem(storageKey);
              setMyTeamId(null);
              setMyTeam(null);
            }
          }
        )
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "team_answers",
            filter: `room_id=eq.${room.id}`,
          },
          (payload) => {
            const ans = payload.new as TeamAnswer;
            if (ans && ans.team_id === myTeamId && ans.question_id === currentQuestion?.id) {
              setMyAnswer(ans);
              if (savingCountRef.current === 0) {
                setSelectedOption(ans.selected_option ?? null);
                lastSavedOptionRef.current = ans.selected_option ?? null;
              }
            }
          }
        );
    }

    channel.subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [room?.id, myTeamId, currentQuestion?.id, storageKey]);

  // Helper to call /api/game/action
  const callAction = useCallback(async (payload: Record<string, unknown>) => {
    const res = await fetch("/api/game/action", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (data.serverTime) {
      setClockOffsetMs(new Date(data.serverTime).getTime() - Date.now());
    }
    if (!res.ok) {
      throw new Error(data.error || "Action failed");
    }
    return data;
  }, []);

  // No elimination on timeout
  const handleTimeoutNoOp = useCallback(async () => {}, []);

  const handleTabWarning = useCallback(async () => {
    if (!myTeamId) return;
    try {
      const data = await callAction({ action: "TAB_WARNING", teamId: myTeamId });
      if (data.penalty_applied && data.penalty_applied < 0) {
        showToast(`Tab switch penalty: ${data.penalty_applied} pts!`);
      }
    } catch {
      // ignore network blips
    }
  }, [myTeamId, callAction, showToast]);

  const { remainingMs, remainingSeconds, showTabWarningBanner, dismissTabWarning } =
    useParticipantGuard({
      room,
      team: myTeam,
      questionId: currentQuestion?.id ?? null,
      hasLocked: false,
      clockOffsetMs,
      onTimeoutEliminate: handleTimeoutNoOp,
      onTabWarning: handleTabWarning,
    });

  // 60-second Phone-a-Friend Call Timer
  useEffect(() => {
    if (myTeam?.active_lifeline !== "PHONE_CALLING") {
      autoEndedCallRef.current = false;
      return;
    }
    const tick = () => {
      const serverNow = Date.now() + clockOffsetMs;
      const ms = computePhoneCallRemainingMs(myTeam, serverNow);
      setCallRemainingSec(Math.ceil(ms / 1000));
      if (ms <= 0 && !autoEndedCallRef.current) {
        autoEndedCallRef.current = true;
        callAction({ action: "END_PHONE_CALL", teamId: myTeam.id }).catch(() => {});
      }
    };
    tick();
    const interval = setInterval(tick, 200);
    return () => clearInterval(interval);
  }, [myTeam, clockOffsetMs, callAction]);

  // Actions
  const handleLookupTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!room) return;
    const cleaned = teamNameInput.trim();
    if (!cleaned) {
      setLookupError("Please enter your team name.");
      return;
    }
    setLookupError("");
    setMatchedTeam(null);
    setBusy(true);
    try {
      const data = await callAction({
        action: "FIND_TEAM",
        roomId: room.id,
        teamName: cleaned,
      });
      setMatchedTeam(data.team as MatchedTeamPreview);
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : "Could not find your team.");
    } finally {
      setBusy(false);
    }
  };

  const handleClaimTeam = async (teamId: string) => {
    setBusy(true);
    setLookupError("");
    try {
      const data = await callAction({
        action: "CLAIM_TEAM",
        teamId,
      });
      const claimed = data.team as Team;
      sessionStorage.setItem(storageKey, claimed.id);
      setMyTeam(claimed);
      setMyTeamId(claimed.id);
      setMatchedTeam(null);
      setTeamNameInput("");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not claim team";
      setLookupError(msg);
      showToast(msg);
      setMatchedTeam((prev) => (prev ? { ...prev, is_claimed: true } : null));
    } finally {
      setBusy(false);
    }
  };

  const hiddenOptions = myAnswer?.hidden_options ?? [];

  const handleSelectOption = async (letter: OptionLetter) => {
    if (
      !room ||
      !myTeamId ||
      !currentQuestion ||
      room.status !== "ACTIVE" ||
      isPhoneFrozen ||
      remainingMs <= 0 ||
      hiddenOptions.includes(letter) ||
      selectedOption === letter
    ) {
      return;
    }

    const seq = ++saveSeqRef.current;
    savingCountRef.current += 1;
    setSelectedOption(letter);
    setSavingOption(letter);

    try {
      const data = await callAction({
        action: "LOCK_ANSWER",
        roomId: room.id,
        teamId: myTeamId,
        questionId: currentQuestion.id,
        selectedOption: letter,
      });
      if (seq === saveSeqRef.current && data.answer) {
        setMyAnswer(data.answer);
        lastSavedOptionRef.current = data.answer.selected_option ?? letter;
      }
    } catch (err) {
      if (seq === saveSeqRef.current) {
        setSelectedOption(lastSavedOptionRef.current);
        showToast(
          err instanceof Error ? err.message : "Could not save choice — tap again"
        );
      }
    } finally {
      savingCountRef.current = Math.max(0, savingCountRef.current - 1);
      if (seq === saveSeqRef.current) {
        setSavingOption(null);
      }
    }
  };

  const handleUseLifeline = async (lifeline: "5050" | "PHONE") => {
    if (!room || !myTeam || !currentQuestion || isPhoneFrozen || remainingMs <= 0) return;
    const check = canUseLifeline(myTeam, lifeline);
    if (!check.allowed) {
      showToast(check.reason || "Lifeline unavailable");
      return;
    }
    setBusy(true);
    try {
      const data = await callAction({
        action: "USE_LIFELINE",
        roomId: room.id,
        teamId: myTeam.id,
        questionId: currentQuestion.id,
        lifeline,
      });
      if (lifeline === "5050" && data.hiddenOptions) {
        saveSeqRef.current += 1;
        setSavingOption(null);
        setMyAnswer((prev) => ({
          id: prev?.id ?? "temp",
          room_id: room.id,
          team_id: myTeam.id,
          question_id: currentQuestion.id,
          selected_option: null,
          is_correct: false,
          points_awarded: 0,
          hidden_options: data.hiddenOptions,
          locked_at: null,
        }));
        setSelectedOption(null);
        lastSavedOptionRef.current = null;
        showToast("50-50 Applied! 2 wrong options removed — pick from the remaining 2.");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Lifeline failed");
    } finally {
      setBusy(false);
    }
  };

  const handleStartCallWithPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!room || !myTeam) return;
    setPhoneError("");
    setBusy(true);
    try {
      await callAction({
        action: "START_PHONE_CALL",
        roomId: room.id,
        teamId: myTeam.id,
        volunteerPin: volunteerPinInput.trim(),
      });
      setVolunteerPinInput("");
    } catch (err) {
      setPhoneError(err instanceof Error ? err.message : "Invalid Volunteer PIN");
    } finally {
      setBusy(false);
    }
  };

  const handleEndCallEarly = async () => {
    if (!myTeam) return;
    setBusy(true);
    try {
      await callAction({ action: "END_PHONE_CALL", teamId: myTeam.id });
    } catch {
      // ignore
    } finally {
      setBusy(false);
    }
  };

  // Loading & Error States
  if (loading) {
    return (
      <main className="min-h-screen flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <div className="w-8 h-8 border-2 border-amber-400 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm text-slate-300">Connecting to Room {roomCode}...</p>
        </div>
      </main>
    );
  }

  if (error || !room) {
    return (
      <main className="min-h-screen flex items-center justify-center p-6">
        <div className="w-full max-w-sm rounded-2xl bg-kbc-card border border-rose-500/40 p-6 text-center space-y-3">
          <AlertTriangle className="w-10 h-10 text-rose-400 mx-auto" />
          <h1 className="text-lg font-bold text-white">Room Unavailable</h1>
          <p className="text-sm text-slate-300">{error}</p>
        </div>
      </main>
    );
  }

  // ---------------------------------------------------------------------------
  // SCREEN 1: Team Name Lookup & Single-Team Claim Screen
  // ---------------------------------------------------------------------------
  if (!myTeam) {
    return (
      <main className="min-h-screen max-w-md mx-auto px-4 py-8 flex flex-col justify-center gap-4">
        <div className="text-center space-y-1.5">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-400/15 border border-amber-400/40 text-amber-300 text-xs font-mono font-bold">
            ROOM {room.room_code}
          </div>
          <h1 className="text-2xl font-black text-white">Claim Your Team</h1>
          <p className="text-xs text-slate-300">
            Enter your exact registered team name (upper or lower case both work).
          </p>
        </div>

        <form
          onSubmit={handleLookupTeam}
          className="rounded-2xl bg-kbc-card/90 kbc-gold-border p-5 space-y-3.5"
        >
          <div className="space-y-1.5">
            <label
              htmlFor="team-name-lookup"
              className="block text-xs font-semibold uppercase tracking-wider text-amber-300"
            >
              Your Team Name
            </label>
            <input
              id="team-name-lookup"
              type="text"
              value={teamNameInput}
              onChange={(e) => {
                setTeamNameInput(e.target.value);
                setLookupError("");
              }}
              placeholder="e.g. Team Alpha"
              autoComplete="off"
              suppressHydrationWarning
              className="w-full rounded-xl bg-kbc-navy/90 border border-indigo-500/40 px-4 py-3 text-base text-white placeholder:text-slate-600 focus:outline-none focus:border-amber-400"
            />
          </div>

          {lookupError && (
            <p className="text-xs text-rose-400 font-medium text-center">{lookupError}</p>
          )}

          <button
            type="submit"
            disabled={busy || !teamNameInput.trim()}
            suppressHydrationWarning
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 disabled:opacity-40 text-kbc-navy font-extrabold py-3 text-sm transition"
          >
            <Search className="w-4 h-4" />
            {busy ? "Checking..." : "Find My Team"}
          </button>
        </form>

        {matchedTeam && (
          <div className="rounded-2xl bg-kbc-card/95 border border-emerald-400/50 p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[10px] uppercase tracking-wider text-emerald-300 font-bold">
                  Team Found
                </p>
                <p className="text-lg font-black text-white truncate">
                  {matchedTeam.team_name}
                </p>
                <p className="text-xs text-amber-300 font-medium">
                  Carry-Over: {matchedTeam.starting_score} pts
                  {matchedTeam.kbc_score !== 0
                    ? ` • KBC: ${matchedTeam.kbc_score > 0 ? "+" : ""}${matchedTeam.kbc_score}`
                    : ""}
                </p>
              </div>
            </div>

            {!matchedTeam.is_claimed ? (
              <button
                type="button"
                disabled={busy}
                suppressHydrationWarning
                onClick={() => handleClaimTeam(matchedTeam.id)}
                className="w-full rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-40 text-kbc-navy font-black py-3 text-sm transition"
              >
                Claim {matchedTeam.team_name}
              </button>
            ) : (
              <div className="rounded-xl bg-rose-500/15 border border-rose-400/40 px-3.5 py-2.5 text-xs text-rose-200 text-center">
                This team is already claimed in another tab or device. If you lost access, ask
                the Host to click <strong>Unlock</strong> next to your team name.
              </div>
            )}

            <button
              type="button"
              suppressHydrationWarning
              onClick={() => {
                setMatchedTeam(null);
                setTeamNameInput("");
                setLookupError("");
              }}
              className="w-full text-[11px] text-slate-400 hover:text-slate-200 underline"
            >
              Not your team? Search again
            </button>
          </div>
        )}
      </main>
    );
  }

  // ---------------------------------------------------------------------------
  // SCREEN 2: Active Participant Game Screen (360px–430px Optimized)
  // ---------------------------------------------------------------------------
  const questionDurationMs = getQuestionDurationMs(
    currentQuestion?.order_index ?? room.current_q_index
  );
  const timerPct = Math.min(100, Math.max(0, (remainingMs / questionDurationMs) * 100));
  const lifelinesUsedWave = (myTeam.used_5050 ? 1 : 0) + (myTeam.used_phone ? 1 : 0);
  const optionText = (letter: OptionLetter) => {
    if (!currentQuestion) return "";
    if (letter === "A") return currentQuestion.option_a;
    if (letter === "B") return currentQuestion.option_b;
    if (letter === "C") return currentQuestion.option_c;
    return currentQuestion.option_d;
  };

  return (
    <main className="min-h-screen max-w-md mx-auto px-3 py-3 flex flex-col gap-3 pb-8">
      {/* Top Status Header */}
      <header className="rounded-xl bg-kbc-card/90 border border-indigo-500/30 px-3.5 py-2.5 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
            Room {room.room_code}
          </p>
          <p className="text-sm font-extrabold text-white truncate">{myTeam.team_name}</p>
        </div>
        <div className="text-right shrink-0">
          <p className="text-[10px] uppercase tracking-wider text-amber-300 font-semibold">
            Total Score
          </p>
          <p className="text-lg font-black text-amber-400 leading-tight">
            {getTotalScore(myTeam)}{" "}
            <span className="text-[11px] font-semibold text-slate-300">pts</span>
          </p>
        </div>
      </header>

      {/* Anti-Cheat Tab Warning / Penalty Banner */}
      {showTabWarningBanner && (
        <div className="rounded-xl bg-rose-600/95 border border-rose-300 px-3.5 py-2.5 flex items-start justify-between gap-2 animate-pulse">
          <div className="flex items-start gap-2">
            <ShieldAlert className="w-5 h-5 text-white shrink-0 mt-0.5" />
            <div className="text-xs text-white">
              {myTeam.tab_warnings >= 2 ? (
                <>
                  <p className="font-extrabold">PENALTY APPLIED: -50 PTS!</p>
                  <p>
                    Tab switch detected ({myTeam.tab_warnings} logged). -50 pts deducted — stay
                    on this tab!
                  </p>
                </>
              ) : (
                <>
                  <p className="font-extrabold">WARNING 1: STAY ON THIS TAB!</p>
                  <p>
                    Tab switch detected ({myTeam.tab_warnings || 1} logged). Another switch
                    will deduct -50 points.
                  </p>
                </>
              )}
            </div>
          </div>
          <button
            type="button"
            suppressHydrationWarning
            onClick={dismissTabWarning}
            className="text-xs font-bold text-rose-100 underline shrink-0"
          >
            OK
          </button>
        </div>
      )}

      {/* Toast Feedback */}
      {toast && (
        <div className="rounded-xl bg-amber-400/20 border border-amber-400/60 px-3.5 py-2 text-xs font-semibold text-amber-200 text-center">
          {toast}
        </div>
      )}

      {room.status === "LOBBY" ? (
        /* LOBBY WAITING STATE */
        <section className="flex-1 rounded-2xl bg-kbc-card/85 kbc-gold-border p-6 flex flex-col items-center justify-center text-center gap-3">
          <Sparkles className="w-12 h-12 text-amber-400 animate-pulse" />
          <h2 className="text-xl font-black text-white">You&apos;re In!</h2>
          <p className="text-xs text-slate-300">
            Carry-over score locked at{" "}
            <span className="font-bold text-amber-300">{myTeam.starting_score} pts</span>.
          </p>
          <div className="rounded-xl bg-kbc-navy/70 border border-indigo-500/30 p-3.5 text-left text-xs text-slate-300 space-y-1.5 w-full">
            <p className="font-bold text-amber-300">Quick Rules:</p>
            <p>• 8 questions — 30s / 35s / 40s / 45s (increases every 2 Qs). Last tap at 0s counts!</p>
            <p>• Wrong answer = -20% pts • No answer = -10 pts (no elimination).</p>
            <p>• 2 lifelines total for the wave: 50-50 and Phone a Friend.</p>
            <p>• Tab switch: 1st = warning, 2nd+ = -50 pts penalty.</p>
          </div>
          <p className="text-xs text-cyan-300 animate-pulse font-semibold mt-1">
            Waiting for Host to push Question 1...
          </p>
        </section>
      ) : room.status === "COMPLETED" ? (
        /* WAVE COMPLETED STATE */
        <section className="flex-1 rounded-2xl bg-kbc-card/90 kbc-gold-border p-6 flex flex-col items-center justify-center text-center gap-3">
          <Trophy className="w-14 h-14 text-amber-400" />
          <h2 className="text-2xl font-black text-amber-300">Wave Complete!</h2>
          <p className="text-sm text-slate-200">{myTeam.team_name}</p>
          <div className="rounded-xl bg-kbc-navy/80 border border-amber-400/50 px-6 py-4">
            <p className="text-xs text-slate-400 uppercase">Final Total</p>
            <p className="text-4xl font-black text-amber-400">{getTotalScore(myTeam)} pts</p>
            <p className="text-xs text-slate-400 mt-1">
              Starting: {myTeam.starting_score} • KBC:{" "}
              {myTeam.kbc_score >= 0 ? `+${myTeam.kbc_score}` : myTeam.kbc_score}
            </p>
          </div>
          <p className="text-xs text-slate-400">
            Check the Stage Projector for final rankings!
          </p>
        </section>
      ) : currentQuestion ? (
        /* ACTIVE / PAUSED / REVEALED QUESTION VIEW */
        <div className="flex flex-col gap-3">
          {/* Question Badge + Timer */}
          <div className="rounded-xl bg-kbc-card/90 border border-indigo-500/30 p-3 space-y-2">
            <div className="flex items-center justify-between text-xs font-bold">
              <span className="px-2.5 py-0.5 rounded-full bg-indigo-500/25 border border-indigo-400/40 text-indigo-200">
                Q{currentQuestion.order_index} / {questions.length}
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-amber-400/20 border border-amber-400/50 text-amber-300">
                +{currentQuestion.points} PTS
              </span>
              <span
                className={`flex items-center gap-1 font-mono text-sm ${
                  isPhoneFrozen || room.status === "PAUSED"
                    ? "text-cyan-300"
                    : remainingSeconds <= 8 && room.status === "ACTIVE"
                    ? "text-rose-400 animate-pulse"
                    : "text-amber-300"
                }`}
              >
                <Clock className="w-4 h-4" />
                {room.status === "REVEALED"
                  ? "REVEALED"
                  : isPhoneFrozen
                  ? `FROZEN (${remainingSeconds}s)`
                  : room.status === "PAUSED"
                  ? `PAUSED (${remainingSeconds}s)`
                  : `${remainingSeconds}s`}
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
              <div
                className={`h-full transition-all duration-100 ${
                  isPhoneFrozen
                    ? "bg-cyan-400"
                    : remainingSeconds <= 8
                    ? "bg-rose-500"
                    : "bg-gradient-to-r from-amber-400 to-cyan-400"
                }`}
                style={{ width: `${room.status === "REVEALED" ? 0 : timerPct}%` }}
              />
            </div>
          </div>

          {/* Inline Phone-a-Friend Panel (keeps Question & Options visible below) */}
          {isPhoneFrozen && (
            <div className="rounded-2xl bg-cyan-950/80 border-2 border-cyan-400/70 p-4 text-center space-y-3 shadow-lg shadow-cyan-500/10">
              {myTeam.active_lifeline === "PHONE_WAITING" ? (
                <>
                  <div className="flex items-center justify-center gap-2 text-cyan-300 font-black text-sm">
                    <PhoneCall className="w-5 h-5 animate-bounce" />
                    <span>PHONE A FRIEND — TIMER FROZEN ({remainingSeconds}s)</span>
                  </div>
                  <p className="text-xs text-slate-200">
                    Read the question and options below. Volunteer: enter PIN to start the
                    60s call.
                  </p>
                  <form onSubmit={handleStartCallWithPin} className="space-y-2.5">
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={4}
                      value={volunteerPinInput}
                      onChange={(e) => setVolunteerPinInput(e.target.value)}
                      placeholder="4-Digit Volunteer PIN"
                      suppressHydrationWarning
                      className="w-full rounded-xl bg-kbc-navy border border-cyan-400/50 px-4 py-2.5 text-center text-lg font-mono tracking-[0.4em] text-white"
                    />
                    {phoneError && (
                      <p className="text-xs text-rose-400 font-semibold">{phoneError}</p>
                    )}
                    <button
                      type="submit"
                      disabled={busy || volunteerPinInput.length < 4}
                      suppressHydrationWarning
                      className="w-full rounded-xl bg-cyan-400 hover:bg-cyan-300 disabled:opacity-40 text-kbc-navy font-black py-2.5 text-xs"
                    >
                      Volunteer: Start 60s Call Timer
                    </button>
                  </form>
                </>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2 px-1">
                    <div className="flex items-center gap-2 text-cyan-300 font-black text-sm">
                      <PhoneCall className="w-5 h-5 animate-pulse" />
                      <span>60s Call Running</span>
                    </div>
                    <span className="text-3xl font-mono font-black text-amber-400">
                      {callRemainingSec}s
                    </span>
                  </div>
                  <p className="text-xs text-slate-200">
                    Read the question &amp; options below aloud. Your {remainingSeconds}s
                    timer resumes automatically when the call ends.
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    suppressHydrationWarning
                    onClick={handleEndCallEarly}
                    className="w-full rounded-xl bg-amber-400 hover:bg-amber-300 text-kbc-navy font-extrabold py-2.5 text-xs"
                  >
                    End Call Early &amp; Resume {remainingSeconds}s Timer
                  </button>
                </>
              )}
            </div>
          )}

          {/* Question Card */}
          <div className="rounded-2xl bg-kbc-card/95 kbc-gold-border p-4 space-y-3">
            <div className="text-sm sm:text-base font-semibold text-white leading-relaxed">
              <MathText text={currentQuestion.question_text} />
            </div>
            {currentQuestion.image_url && (
              <img
                src={currentQuestion.image_url}
                alt="Question visual"
                className="w-full max-h-48 object-contain rounded-xl border border-indigo-500/30 bg-kbc-navy/70"
              />
            )}
          </div>

          {/* 4 Touch-Friendly Option Buttons (Tap to select & auto-save) */}
          <div className="grid grid-cols-1 gap-2.5">
            {OPTIONS.map((letter) => {
              const isHidden = hiddenOptions.includes(letter);
              const isSelected = selectedOption === letter;
              const isCorrect =
                room.status === "REVEALED" && currentQuestion.correct_option === letter;
              const isWrongSelected =
                room.status === "REVEALED" &&
                myAnswer?.selected_option === letter &&
                currentQuestion.correct_option !== letter;

              if (isHidden) {
                return (
                  <div
                    key={letter}
                    className="rounded-xl border border-slate-800 bg-slate-950/40 px-4 py-3 text-xs text-slate-600 line-through select-none flex items-center gap-2"
                  >
                    <span className="font-mono font-bold">{letter}.</span>
                    <span>Removed by 50-50</span>
                  </div>
                );
              }

              let btnStyle =
                "bg-kbc-deep/90 border-indigo-500/40 text-slate-100 hover:border-amber-400/70";
              if (isCorrect) {
                btnStyle =
                  "bg-emerald-600/30 border-emerald-400 text-emerald-100 shadow-lg shadow-emerald-500/20";
              } else if (isWrongSelected) {
                btnStyle = "bg-rose-600/30 border-rose-400 text-rose-100";
              } else if (isSelected) {
                btnStyle =
                  "bg-amber-400/20 border-amber-400 text-amber-100 ring-1 ring-amber-400";
              }

              const isDisabled =
                room.status !== "ACTIVE" || isPhoneFrozen || remainingMs <= 0;

              return (
                <button
                  key={letter}
                  type="button"
                  disabled={isDisabled}
                  suppressHydrationWarning
                  onClick={() => handleSelectOption(letter)}
                  className={`w-full text-left rounded-xl border px-3.5 py-3 flex items-start gap-3 transition ${
                    isDisabled ? "cursor-default" : "active:scale-[0.99]"
                  } ${btnStyle}`}
                >
                  <span className="shrink-0 w-7 h-7 rounded-lg bg-kbc-navy/90 border border-amber-400/40 flex items-center justify-center font-mono font-extrabold text-xs text-amber-300 mt-0.5">
                    {letter}
                  </span>
                  <span className="text-sm font-medium leading-snug flex-1">
                    <MathText text={optionText(letter)} />
                  </span>
                </button>
              );
            })}
          </div>

          {/* Selection Status / Time Up / Post-Reveal Banner */}
          {room.status === "ACTIVE" && isPhoneFrozen && (
            <div className="rounded-xl bg-cyan-500/10 border border-cyan-400/40 px-4 py-2.5 text-center">
              <p className="text-xs font-semibold text-cyan-200">
                Options unlock as soon as the call ends and your timer resumes.
              </p>
            </div>
          )}

          {room.status === "ACTIVE" && !isPhoneFrozen && remainingMs > 0 && (
            <div
              className={`rounded-xl border px-4 py-2.5 text-center ${
                selectedOption
                  ? "bg-emerald-500/15 border-emerald-400/50 text-emerald-200"
                  : "bg-kbc-deep/70 border-indigo-500/30 text-slate-300"
              }`}
            >
              {savingOption ? (
                <p className="text-xs font-semibold text-amber-300">
                  Saving Option {savingOption}...
                </p>
              ) : selectedOption ? (
                <p className="text-xs font-bold flex items-center justify-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>
                    Saved Option {selectedOption} — you can change until the timer ends!
                  </span>
                </p>
              ) : (
                <p className="text-xs">
                  Tap an option — your last selected choice when time ends is recorded.
                </p>
              )}
            </div>
          )}

          {room.status === "ACTIVE" && !isPhoneFrozen && remainingMs <= 0 && (
            <div className="rounded-xl bg-amber-500/15 border border-amber-400/50 px-4 py-3 text-center">
              <p className="text-sm font-extrabold text-amber-300">
                {selectedOption
                  ? `Time's Up! Recorded Option ${selectedOption}`
                  : "Time's Up! No option selected (-10 pts)"}
              </p>
              <p className="text-xs text-slate-300 mt-0.5">
                Waiting for Host to reveal the answer...
              </p>
            </div>
          )}

          {room.status === "REVEALED" && (
            <div
              className={`rounded-xl border px-4 py-3 text-center ${
                myAnswer?.is_correct
                  ? "bg-emerald-500/20 border-emerald-400 text-emerald-200"
                  : !myAnswer?.selected_option
                  ? "bg-amber-500/15 border-amber-400/60 text-amber-200"
                  : "bg-rose-500/20 border-rose-400/60 text-rose-200"
              }`}
            >
              {myAnswer?.is_correct ? (
                <p className="text-base font-black">
                  CORRECT! +{myAnswer.points_awarded} pts
                </p>
              ) : !myAnswer?.selected_option ? (
                <p className="text-sm font-extrabold">
                  NO ANSWER — {myAnswer?.points_awarded ?? -10} pts
                </p>
              ) : (
                <p className="text-sm font-extrabold">
                  WRONG ANSWER —{" "}
                  {myAnswer?.points_awarded ??
                    -Math.round(currentQuestion.points * 0.2)}{" "}
                  pts
                </p>
              )}
              <p className="text-xs text-slate-300 mt-0.5">
                Correct Option:{" "}
                <span className="font-bold text-white">
                  {currentQuestion.correct_option}
                </span>{" "}
                • Waiting for next question...
              </p>
            </div>
          )}

          {/* Lifeline Bar (2 Lifelines Total: 50-50 & Phone a Friend) */}
          <div className="rounded-xl bg-kbc-card/90 border border-indigo-500/30 p-3 space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-bold uppercase tracking-wider text-amber-300">
                Lifelines
              </span>
              <span className="text-slate-300 font-mono">
                {lifelinesUsedWave}/{MAX_LIFELINES_PER_QUESTION} used this wave
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                suppressHydrationWarning
                disabled={
                  busy ||
                  isPhoneFrozen ||
                  remainingMs <= 0 ||
                  room.status !== "ACTIVE" ||
                  !canUseLifeline(myTeam, "5050").allowed
                }
                onClick={() => handleUseLifeline("5050")}
                className="rounded-lg border border-indigo-400/40 bg-kbc-navy/80 disabled:opacity-35 px-2 py-2.5 flex flex-col items-center gap-1 text-[11px] font-bold text-slate-100 hover:border-amber-400 transition"
              >
                <Scissors className="w-4 h-4 text-amber-400" />
                50-50
              </button>

              <button
                type="button"
                suppressHydrationWarning
                disabled={
                  busy ||
                  isPhoneFrozen ||
                  remainingMs <= 0 ||
                  room.status !== "ACTIVE" ||
                  !canUseLifeline(myTeam, "PHONE").allowed
                }
                onClick={() => handleUseLifeline("PHONE")}
                className="rounded-lg border border-indigo-400/40 bg-kbc-navy/80 disabled:opacity-35 px-2 py-2.5 flex flex-col items-center gap-1 text-[11px] font-bold text-slate-100 hover:border-cyan-400 transition"
              >
                <PhoneCall className="w-4 h-4 text-cyan-400" />
                Phone Friend
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}