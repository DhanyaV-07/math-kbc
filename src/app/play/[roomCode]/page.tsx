"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "next/navigation";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  Lock,
  PhoneCall,
  Scissors,
  ShieldAlert,
  Sparkles,
  Trophy,
  XCircle,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { MathText } from "@/components/math/MathText";
import {
  canUseLifeline,
  computePhoneCallRemainingMs,
  MAX_LIFELINES_PER_QUESTION,
  QUESTION_DURATION_MS,
} from "@/lib/game-engine/rules";
import { useParticipantGuard } from "@/lib/game-engine/useParticipantGuard";
import type { GameRoom, OptionLetter, Question, Team, TeamAnswer } from "@/lib/types";

const OPTIONS: OptionLetter[] = ["A", "B", "C", "D"];

export default function PlayRoomPage() {
  const params = useParams<{ roomCode: string }>();
  const roomCode = (params?.roomCode ?? "").toUpperCase();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [room, setRoom] = useState<GameRoom | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [myTeamId, setMyTeamId] = useState<string | null>(null);
  const [myAnswer, setMyAnswer] = useState<TeamAnswer | null>(null);
  const [selectedOption, setSelectedOption] = useState<OptionLetter | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);

  // Phone-a-Friend modal state
  const [volunteerPinInput, setVolunteerPinInput] = useState("");
  const [phoneError, setPhoneError] = useState("");
  const [callRemainingSec, setCallRemainingSec] = useState(60);
  const autoEndedCallRef = useRef(false);

  const storageKey = `math_kbc_team_${roomCode}`;

  const myTeam = useMemo(
    () => teams.find((t) => t.id === myTeamId) ?? null,
    [teams, myTeamId]
  );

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

  // Initial room + teams + questions load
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

    const [{ data: qData }, { data: tData }] = await Promise.all([
      supabase
        .from("questions")
        .select("*")
        .eq("set_id", roomData.set_id)
        .order("order_index", { ascending: true }),
      supabase
        .from("teams")
        .select("*")
        .eq("room_id", roomData.id)
        .order("team_name", { ascending: true }),
    ]);

    setRoom(roomData);
    setQuestions((qData ?? []) as Question[]);
    setTeams((tData ?? []) as Team[]);

    // Auto-reconnect saved team from localStorage
    const savedTeamId = typeof window !== "undefined" ? localStorage.getItem(storageKey) : null;
    if (savedTeamId && (tData ?? []).some((t) => t.id === savedTeamId)) {
      setMyTeamId(savedTeamId);
    }
    setLoading(false);
  }, [roomCode, storageKey]);

  useEffect(() => {
    loadRoomData();
  }, [loadRoomData]);

  // Fetch myAnswer whenever currentQuestion or myTeamId changes
  const fetchMyAnswer = useCallback(async () => {
    if (!myTeamId || !currentQuestion) {
      setMyAnswer(null);
      setSelectedOption(null);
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
  }, [myTeamId, currentQuestion]);

  useEffect(() => {
    fetchMyAnswer();
  }, [fetchMyAnswer]);

  // Supabase Realtime subscriptions for room, teams, and my team_answers
  useEffect(() => {
    if (!room?.id) return;

    const channel = supabase
      .channel(`play-room-${room.id}`)
      .on(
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
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "teams",
          filter: `room_id=eq.${room.id}`,
        },
        (payload) => {
          if (payload.eventType === "INSERT") {
            setTeams((prev) =>
              [...prev, payload.new as Team].sort((a, b) =>
                a.team_name.localeCompare(b.team_name)
              )
            );
          } else if (payload.eventType === "UPDATE") {
            const updated = payload.new as Team;
            setTeams((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
          } else if (payload.eventType === "DELETE") {
            const deletedId = (payload.old as { id: string }).id;
            setTeams((prev) => prev.filter((t) => t.id !== deletedId));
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
            if (ans.selected_option) setSelectedOption(ans.selected_option);
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [room?.id, myTeamId, currentQuestion?.id]);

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

  // Auto-timeout & anti-cheat hook
  const handleTimeoutEliminate = useCallback(async () => {
    if (!room || !myTeamId || !currentQuestion) return;
    try {
      await callAction({
        action: "TIMEOUT_ELIMINATE",
        roomId: room.id,
        teamId: myTeamId,
        questionId: currentQuestion.id,
      });
    } catch {
      // handled via realtime state
    }
  }, [room, myTeamId, currentQuestion, callAction]);

  const handleTabWarning = useCallback(async () => {
    if (!myTeamId) return;
    try {
      await callAction({ action: "TAB_WARNING", teamId: myTeamId });
    } catch {
      // ignore network blips
    }
  }, [myTeamId, callAction]);

  const hasLocked = Boolean(myAnswer?.locked_at && myAnswer?.selected_option);

  const { remainingMs, remainingSeconds, showTabWarningBanner, dismissTabWarning } =
    useParticipantGuard({
      room,
      team: myTeam,
      questionId: currentQuestion?.id ?? null,
      hasLocked,
      clockOffsetMs,
      onTimeoutEliminate: handleTimeoutEliminate,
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
  const handleClaimTeam = async (team: Team, forceReconnect = false) => {
    setBusy(true);
    try {
      await callAction({
        action: "CLAIM_TEAM",
        teamId: team.id,
        forceReconnect,
      });
      localStorage.setItem(storageKey, team.id);
      setMyTeamId(team.id);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not claim team");
    } finally {
      setBusy(false);
    }
  };

  const handleLockAnswer = async () => {
    if (!room || !myTeamId || !currentQuestion || !selectedOption || hasLocked) return;
    setBusy(true);
    try {
      const data = await callAction({
        action: "LOCK_ANSWER",
        roomId: room.id,
        teamId: myTeamId,
        questionId: currentQuestion.id,
        selectedOption,
      });
      if (data.answer) setMyAnswer(data.answer);
      showToast(`Locked Option ${selectedOption}!`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to lock answer");
    } finally {
      setBusy(false);
    }
  };

  const handleUseLifeline = async (lifeline: "5050" | "PHONE" | "AI") => {
    if (!room || !myTeam || !currentQuestion || hasLocked) return;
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
        setMyAnswer((prev) => ({
          id: prev?.id ?? "temp",
          room_id: room.id,
          team_id: myTeam.id,
          question_id: currentQuestion.id,
          selected_option: prev?.selected_option ?? null,
          is_correct: false,
          points_awarded: 0,
          hidden_options: data.hiddenOptions,
          locked_at: prev?.locked_at ?? null,
        }));
        if (selectedOption && data.hiddenOptions.includes(selectedOption)) {
          setSelectedOption(null);
        }
        showToast("50-50 Applied! 2 wrong options removed.");
      } else if (lifeline === "AI") {
        showToast("Ask AI activated! Volunteer notified to supervise.");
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
  // SCREEN 1: Team Selection / Claim Screen
  // ---------------------------------------------------------------------------
  if (!myTeam) {
    return (
      <main className="min-h-screen max-w-md mx-auto px-4 py-6 flex flex-col gap-4">
        <div className="text-center space-y-1">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-400/15 border border-amber-400/40 text-amber-300 text-xs font-mono font-bold">
            ROOM {room.room_code}
          </div>
          <h1 className="text-2xl font-black text-white">Select Your Team</h1>
          <p className="text-xs text-slate-300">
            Tap your pre-registered team name below to claim this device.
          </p>
        </div>

        {toast && (
          <div className="rounded-xl bg-rose-500/20 border border-rose-400/50 px-4 py-2.5 text-xs text-rose-200 text-center">
            {toast}
          </div>
        )}

        {teams.length === 0 ? (
          <div className="rounded-2xl bg-kbc-card/80 kbc-gold-border p-6 text-center space-y-2">
            <Clock className="w-8 h-8 text-amber-400 mx-auto animate-pulse" />
            <p className="text-sm font-semibold text-white">Waiting for Host Roster...</p>
            <p className="text-xs text-slate-400">
              Your Host is adding teams. They will appear here automatically.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {teams.map((t) => (
              <div
                key={t.id}
                className={`rounded-xl border p-3.5 flex items-center justify-between gap-3 transition ${
                  t.is_claimed
                    ? "bg-slate-900/60 border-slate-700/60 opacity-75"
                    : "bg-kbc-card/90 border-indigo-500/40 hover:border-amber-400"
                }`}
              >
                <div className="min-w-0">
                  <p className="font-bold text-white truncate">{t.team_name}</p>
                  <p className="text-xs text-amber-300 font-medium">
                    Carry-Over: {t.starting_score} pts
                    {t.kbc_score > 0 ? ` • KBC: +${t.kbc_score}` : ""}
                  </p>
                </div>

                {!t.is_claimed ? (
                  <button
                    type="button"
                    disabled={busy}
                    suppressHydrationWarning
                    onClick={() => handleClaimTeam(t, false)}
                    className="shrink-0 rounded-lg bg-amber-400 hover:bg-amber-300 text-kbc-navy font-extrabold text-xs px-3.5 py-2 transition"
                  >
                    Claim
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    suppressHydrationWarning
                    onClick={() => handleClaimTeam(t, true)}
                    className="shrink-0 rounded-lg bg-slate-800 border border-slate-600 text-slate-300 text-[11px] font-semibold px-2.5 py-1.5"
                  >
                    Reconnect
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </main>
    );
  }

  // ---------------------------------------------------------------------------
  // SCREEN 2: Active Participant Game Screen (360px–430px Optimized)
  // ---------------------------------------------------------------------------
  const hiddenOptions = myAnswer?.hidden_options ?? [];
  const timerPct = Math.min(100, Math.max(0, (remainingMs / QUESTION_DURATION_MS) * 100));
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
            {myTeam.score} <span className="text-[11px] font-semibold text-slate-300">pts</span>
          </p>
        </div>
      </header>

      {/* Anti-Cheat Tab Warning Banner */}
      {showTabWarningBanner && (
        <div className="rounded-xl bg-rose-600/95 border border-rose-300 px-3.5 py-2.5 flex items-start justify-between gap-2 animate-pulse">
          <div className="flex items-start gap-2">
            <ShieldAlert className="w-5 h-5 text-white shrink-0 mt-0.5" />
            <div className="text-xs text-white">
              <p className="font-extrabold">ANTI-CHEAT WARNING!</p>
              <p>
                Tab switch / minimize detected ({myTeam.tab_warnings} logged). Stay on this
                screen — the Host has been alerted.
              </p>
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

      {/* ELIMINATED LOCKOUT STATE */}
      {myTeam.is_eliminated ? (
        <section className="flex-1 rounded-2xl bg-rose-950/50 border border-rose-500/50 p-6 flex flex-col items-center justify-center text-center gap-3">
          <XCircle className="w-14 h-14 text-rose-400" />
          <h2 className="text-2xl font-black text-rose-200">OUT OF GAME</h2>
          <p className="text-xs text-rose-200/80">
            {myTeam.eliminated_reason || "Timed out without locking an answer."}
          </p>
          <div className="mt-2 rounded-xl bg-kbc-navy/80 border border-amber-400/40 px-5 py-3">
            <p className="text-[11px] uppercase tracking-wider text-slate-400">
              Final Preserved Event Total
            </p>
            <p className="text-3xl font-black text-amber-400">{myTeam.score} pts</p>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Starting: {myTeam.starting_score} + KBC: {myTeam.kbc_score}
            </p>
          </div>
          <p className="text-xs text-slate-400 mt-2">
            Watch the Stage Projector to see who wins this wave!
          </p>
        </section>
      ) : room.status === "LOBBY" ? (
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
            <p>• 8 questions, 30 seconds each. Lock in before time runs out!</p>
            <p>• Wrong answer = +0 pts (you STAY in the game).</p>
            <p>• No answer before 0s = ELIMINATED (points kept).</p>
            <p>• Lifelines: 50-50, Phone a Friend, Ask AI (max 2 per question).</p>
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
            <p className="text-4xl font-black text-amber-400">{myTeam.score} pts</p>
            <p className="text-xs text-slate-400 mt-1">
              Starting: {myTeam.starting_score} + KBC Earned: +{myTeam.kbc_score}
            </p>
          </div>
          <p className="text-xs text-slate-400">Check the Stage Projector for final rankings!</p>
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
                  room.status === "PAUSED"
                    ? "text-cyan-300"
                    : remainingSeconds <= 8 && room.status === "ACTIVE"
                    ? "text-rose-400 animate-pulse"
                    : "text-amber-300"
                }`}
              >
                <Clock className="w-4 h-4" />
                {room.status === "REVEALED"
                  ? "REVEALED"
                  : room.status === "PAUSED"
                  ? `PAUSED (${remainingSeconds}s)`
                  : `${remainingSeconds}s`}
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
              <div
                className={`h-full transition-all duration-100 ${
                  remainingSeconds <= 8 ? "bg-rose-500" : "bg-gradient-to-r from-amber-400 to-cyan-400"
                }`}
                style={{ width: `${room.status === "REVEALED" ? 0 : timerPct}%` }}
              />
            </div>
          </div>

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

          {/* 4 Touch-Friendly Option Buttons */}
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

              return (
                <button
                  key={letter}
                  type="button"
                  disabled={hasLocked || room.status !== "ACTIVE" || busy}
                  suppressHydrationWarning
                  onClick={() => setSelectedOption(letter)}
                  className={`w-full text-left rounded-xl border px-3.5 py-3 flex items-start gap-3 transition active:scale-[0.99] ${btnStyle}`}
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

          {/* Lock Answer / Locked Status / Post-Reveal Banner */}
          {room.status === "ACTIVE" && !hasLocked && (
            <button
              type="button"
              disabled={!selectedOption || busy}
              suppressHydrationWarning
              onClick={handleLockAnswer}
              className="w-full rounded-xl bg-gradient-to-r from-amber-400 to-amber-500 disabled:from-slate-700 disabled:to-slate-700 disabled:text-slate-400 text-kbc-navy font-black py-3.5 text-base flex items-center justify-center gap-2 shadow-lg transition active:scale-[0.99]"
            >
              <Lock className="w-5 h-5" />
              {selectedOption ? `Lock Answer (${selectedOption})` : "Select an Option to Lock"}
            </button>
          )}

          {room.status === "ACTIVE" && hasLocked && (
            <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/50 px-4 py-3 text-center">
              <p className="text-sm font-extrabold text-emerald-300 flex items-center justify-center gap-2">
                <CheckCircle2 className="w-4 h-4" />
                Locked Option {myAnswer?.selected_option}!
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
                  : "bg-amber-500/15 border-amber-400/60 text-amber-200"
              }`}
            >
              {myAnswer?.is_correct ? (
                <p className="text-base font-black">
                  CORRECT! +{myAnswer.points_awarded} pts
                </p>
              ) : (
                <p className="text-sm font-extrabold">
                  +0 pts — Wrong answer, but you STAY in the game!
                </p>
              )}
              <p className="text-xs text-slate-300 mt-0.5">
                Correct Option: <span className="font-bold text-white">{currentQuestion.correct_option}</span> • Waiting for next question...
              </p>
            </div>
          )}

          {/* Lifeline Bar */}
          <div className="rounded-xl bg-kbc-card/90 border border-indigo-500/30 p-3 space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-bold uppercase tracking-wider text-amber-300">
                Lifelines
              </span>
              <span className="text-slate-300 font-mono">
                {myTeam.lifelines_used_this_q}/{MAX_LIFELINES_PER_QUESTION} used this question
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                suppressHydrationWarning
                disabled={
                  busy ||
                  hasLocked ||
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
                  hasLocked ||
                  room.status !== "ACTIVE" ||
                  !canUseLifeline(myTeam, "PHONE").allowed
                }
                onClick={() => handleUseLifeline("PHONE")}
                className="rounded-lg border border-indigo-400/40 bg-kbc-navy/80 disabled:opacity-35 px-2 py-2.5 flex flex-col items-center gap-1 text-[11px] font-bold text-slate-100 hover:border-cyan-400 transition"
              >
                <PhoneCall className="w-4 h-4 text-cyan-400" />
                Phone Friend
              </button>

              <button
                type="button"
                suppressHydrationWarning
                disabled={
                  busy ||
                  hasLocked ||
                  room.status !== "ACTIVE" ||
                  !canUseLifeline(myTeam, "AI").allowed
                }
                onClick={() => handleUseLifeline("AI")}
                className="rounded-lg border border-indigo-400/40 bg-kbc-navy/80 disabled:opacity-35 px-2 py-2.5 flex flex-col items-center gap-1 text-[11px] font-bold text-slate-100 hover:border-purple-400 transition"
              >
                <Bot className="w-4 h-4 text-purple-400" />
                Ask AI
              </button>
            </div>
            {myTeam.active_lifeline === "ASK_AI" && (
              <p className="text-[11px] text-purple-300 text-center font-semibold">
                🤖 Ask AI active — Volunteer notified to monitor separate AI phone.
              </p>
            )}
          </div>
        </div>
      ) : null}

      {/* PHONE-A-FRIEND TWO-STEP HANDSHAKE OVERLAY */}
      {(myTeam.active_lifeline === "PHONE_WAITING" ||
        myTeam.active_lifeline === "PHONE_CALLING") && (
        <div className="fixed inset-0 z-50 bg-kbc-navy/95 backdrop-blur-md flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl bg-kbc-card kbc-gold-border p-6 text-center space-y-4">
            <PhoneCall className="w-12 h-12 text-cyan-400 mx-auto animate-bounce" />
            {myTeam.active_lifeline === "PHONE_WAITING" ? (
              <>
                <h2 className="text-xl font-black text-white">Timer Frozen!</h2>
                <p className="text-xs text-amber-300 font-semibold">
                  Your question timer is paused at {remainingSeconds}s.
                </p>
                <p className="text-xs text-slate-300">
                  Waiting for Volunteer to verify phone &amp; start 60s call...
                </p>
                <form onSubmit={handleStartCallWithPin} className="space-y-3 pt-2">
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    value={volunteerPinInput}
                    onChange={(e) => setVolunteerPinInput(e.target.value)}
                    placeholder="4-Digit Volunteer PIN"
                    suppressHydrationWarning
                    className="w-full rounded-xl bg-kbc-navy border border-cyan-400/50 px-4 py-3 text-center text-xl font-mono tracking-[0.4em] text-white"
                  />
                  {phoneError && (
                    <p className="text-xs text-rose-400 font-semibold">{phoneError}</p>
                  )}
                  <button
                    type="submit"
                    disabled={busy || volunteerPinInput.length < 4}
                    suppressHydrationWarning
                    className="w-full rounded-xl bg-cyan-400 hover:bg-cyan-300 disabled:opacity-40 text-kbc-navy font-black py-3 text-sm"
                  >
                    Volunteer: Start 60s Call Timer
                  </button>
                </form>
              </>
            ) : (
              <>
                <h2 className="text-xl font-black text-cyan-300">60s Call In Progress</h2>
                <div className="text-6xl font-mono font-black text-amber-400">
                  {callRemainingSec}s
                </div>
                <p className="text-xs text-slate-300">
                  Your question timer ({remainingSeconds}s left) will resume automatically when
                  this call ends.
                </p>
                <button
                  type="button"
                  disabled={busy}
                  suppressHydrationWarning
                  onClick={handleEndCallEarly}
                  className="w-full rounded-xl bg-amber-400 hover:bg-amber-300 text-kbc-navy font-extrabold py-3 text-sm"
                >
                  End Call Early &amp; Resume Timer
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </main>
  );
}
