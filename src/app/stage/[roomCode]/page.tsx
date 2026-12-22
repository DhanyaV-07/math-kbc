"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import {
  Clock,
  Crown,
  Monitor,
  PhoneCall,
  Scissors,
  Sparkles,
  Trophy,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { MathText } from "@/components/math/MathText";
import {
  computeGlobalRemainingMs,
  getQuestionDurationMs,
  getTotalScore,
  sortLeaderboard,
} from "@/lib/game-engine/rules";
import type { GameRoom, OptionLetter, Question, Team, TeamAnswer } from "@/lib/types";

const OPTIONS: OptionLetter[] = ["A", "B", "C", "D"];

export default function StageProjectorPage() {
  const params = useParams<{ roomCode: string }>();
  const roomCode = (params?.roomCode ?? "").toUpperCase();

  const [room, setRoom] = useState<GameRoom | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [answers, setAnswers] = useState<TeamAnswer[]>([]);
  const [showQuestionView, setShowQuestionView] = useState(true);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [remainingMs, setRemainingMs] = useState(getQuestionDurationMs(1));

  const currentQuestion = useMemo(() => {
    if (!room || room.current_q_index < 1) return null;
    return questions[room.current_q_index - 1] ?? null;
  }, [room, questions]);

  useEffect(() => {
    fetch("/api/game/action")
      .then((r) => r.json())
      .then((d) => {
        if (d.serverTime) {
          setClockOffsetMs(new Date(d.serverTime).getTime() - Date.now());
        }
      })
      .catch(() => {});
  }, []);

  const loadAll = useCallback(async () => {
    if (!roomCode) return;
    const { data: roomData } = await supabase
      .from("game_rooms")
      .select("*")
      .eq("room_code", roomCode)
      .maybeSingle<GameRoom>();
    if (!roomData) return;

    const [{ data: qData }, { data: tData }, { data: aData }] = await Promise.all([
      supabase
        .from("questions")
        .select("*")
        .eq("set_id", roomData.set_id)
        .order("order_index", { ascending: true }),
      supabase.from("teams").select("*").eq("room_id", roomData.id),
      supabase.from("team_answers").select("*").eq("room_id", roomData.id),
    ]);

    setRoom(roomData);
    setQuestions((qData ?? []) as Question[]);
    setTeams((tData ?? []) as Team[]);
    setAnswers((aData ?? []) as TeamAnswer[]);
  }, [roomCode]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!room?.id) return;
    const channel = supabase
      .channel(`stage-room-${room.id}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "game_rooms", filter: `id=eq.${room.id}` },
        (payload) => setRoom(payload.new as GameRoom)
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "teams", filter: `room_id=eq.${room.id}` },
        (payload) => {
          if (payload.eventType === "INSERT") {
            const created = payload.new as Team;
            setTeams((prev) =>
              prev.some((t) => t.id === created.id) ? prev : [...prev, created]
            );
          } else if (payload.eventType === "UPDATE") {
            const u = payload.new as Team;
            setTeams((prev) => prev.map((t) => (t.id === u.id ? u : t)));
          } else if (payload.eventType === "DELETE") {
            const id = (payload.old as { id: string }).id;
            setTeams((prev) => prev.filter((t) => t.id !== id));
          }
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "team_answers", filter: `room_id=eq.${room.id}` },
        (payload) => {
          const a = payload.new as TeamAnswer;
          if (!a) return;
          setAnswers((prev) => {
            const exists = prev.some(
              (x) => x.id === a.id || (x.team_id === a.team_id && x.question_id === a.question_id)
            );
            return exists
              ? prev.map((x) =>
                  x.id === a.id || (x.team_id === a.team_id && x.question_id === a.question_id)
                    ? a
                    : x
                )
              : [...prev, a];
          });
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [room?.id]);

  // Global escalating timer ticker (30s -> 35s -> 40s -> 45s via rules.ts)
  useEffect(() => {
    if (!room) return;
    const tick = () => {
      setRemainingMs(computeGlobalRemainingMs(room, Date.now() + clockOffsetMs));
    };
    tick();
    const id = setInterval(tick, 100);
    return () => clearInterval(id);
  }, [room, clockOffsetMs]);

  const currentAnswersByTeam = useMemo(() => {
    const map = new Map<string, TeamAnswer>();
    if (!currentQuestion) return map;
    for (const a of answers) {
      if (a.question_id === currentQuestion.id) map.set(a.team_id, a);
    }
    return map;
  }, [answers, currentQuestion]);

  const rankedTeams = useMemo(
    () => sortLeaderboard(teams, currentAnswersByTeam),
    [teams, currentAnswersByTeam]
  );

  const optionText = (letter: OptionLetter) => {
    if (!currentQuestion) return "";
    if (letter === "A") return currentQuestion.option_a;
    if (letter === "B") return currentQuestion.option_b;
    if (letter === "C") return currentQuestion.option_c;
    return currentQuestion.option_d;
  };

  if (!room) {
    return (
      <main className="min-h-screen flex items-center justify-center p-8">
        <p className="text-xl text-slate-300">Loading Stage Projector for Room {roomCode}...</p>
      </main>
    );
  }

  const remainingSec = Math.ceil(remainingMs / 1000);
  const questionDurationMs = getQuestionDurationMs(
    currentQuestion?.order_index ?? room.current_q_index
  );
  const pct = Math.min(100, Math.max(0, (remainingMs / questionDurationMs) * 100));
  const inLiveRound = room.status !== "LOBBY" && room.status !== "COMPLETED";

  return (
    <main className="min-h-screen px-8 py-6 flex flex-col gap-6 max-w-[1680px] mx-auto">
      {/* Top Stage Header */}
      <header className="flex items-center justify-between border-b border-amber-400/25 pb-4">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-amber-300 to-amber-600 flex items-center justify-center text-kbc-navy font-black text-xl shadow-lg shadow-amber-500/25">
            ∑
          </div>
          <div>
            <h1 className="text-3xl font-black tracking-tight bg-gradient-to-r from-amber-200 via-amber-400 to-amber-500 bg-clip-text text-transparent">
              MATH KBC — LIVE STAGE
            </h1>
            <p className="text-sm text-slate-300">
              Room Code:{" "}
              <span className="font-mono font-bold text-amber-300 tracking-widest">
                {room.room_code}
              </span>{" "}
              • Status:{" "}
              <span className="font-bold text-cyan-300">{room.status}</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            suppressHydrationWarning
            onClick={() => setShowQuestionView((v) => !v)}
            className="flex items-center gap-2 rounded-xl bg-kbc-card border border-amber-400/40 hover:border-amber-300 px-4 py-2.5 text-sm font-bold text-amber-200 transition"
          >
            <Monitor className="w-4 h-4" />
            {showQuestionView ? "Full Leaderboard Mode" : "Split Question + Leaderboard"}
          </button>
        </div>
      </header>

      {/* Main Split / Full Grid */}
      <div
        className={`flex-1 grid gap-6 ${
          showQuestionView && currentQuestion && inLiveRound
            ? "grid-cols-1 lg:grid-cols-12"
            : "grid-cols-1"
        }`}
      >
        {/* LEFT: Big-Screen Question Display (NEVER shows private 50-50 hidden options) */}
        {showQuestionView && currentQuestion && inLiveRound && (
          <section className="lg:col-span-7 flex flex-col gap-5">
            {/* Question Header & Countdown */}
            <div className="rounded-2xl bg-kbc-card/90 kbc-gold-border p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <span className="px-4 py-1.5 rounded-full bg-indigo-500/30 border border-indigo-400/50 text-indigo-100 font-extrabold text-base">
                    Question {currentQuestion.order_index} of {questions.length}
                  </span>
                  <span className="px-4 py-1.5 rounded-full bg-amber-400/20 border border-amber-400 text-amber-300 font-black text-base">
                    +{currentQuestion.points} POINTS
                  </span>
                </div>
                <div
                  className={`flex items-center gap-2 font-mono text-3xl font-black ${
                    room.status === "PAUSED"
                      ? "text-cyan-300"
                      : remainingSec <= 8 && room.status === "ACTIVE"
                      ? "text-rose-400 animate-pulse"
                      : "text-amber-300"
                  }`}
                >
                  <Clock className="w-7 h-7" />
                  {room.status === "REVEALED"
                    ? "REVEALED"
                    : room.status === "PAUSED"
                    ? `PAUSED ${remainingSec}s`
                    : `${remainingSec}s`}
                </div>
              </div>
              <div className="h-3 w-full rounded-full bg-slate-800 overflow-hidden">
                <div
                  className={`h-full transition-all duration-100 ${
                    remainingSec <= 8
                      ? "bg-rose-500"
                      : "bg-gradient-to-r from-amber-400 via-amber-300 to-cyan-400"
                  }`}
                  style={{ width: `${room.status === "REVEALED" ? 0 : pct}%` }}
                />
              </div>
            </div>

            {/* Question Text + Optional Image */}
            <div className="rounded-3xl bg-kbc-card/95 kbc-gold-border p-7 space-y-5 flex-1 flex flex-col justify-center">
              <div className="text-2xl xl:text-3xl font-bold text-white leading-relaxed">
                <MathText text={currentQuestion.question_text} />
              </div>
              {currentQuestion.image_url && (
                <img
                  src={currentQuestion.image_url}
                  alt="Stage question graphic"
                  className="max-h-64 mx-auto object-contain rounded-2xl border border-indigo-400/30 bg-kbc-navy/80 p-2"
                />
              )}
            </div>

            {/* 4 Big-Screen Options (All 4 always visible on Stage!) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {OPTIONS.map((letter) => {
                const isCorrectReveal =
                  room.status === "REVEALED" && currentQuestion.correct_option === letter;

                return (
                  <div
                    key={letter}
                    className={`rounded-2xl border-2 px-5 py-4 flex items-start gap-4 transition-all duration-500 ${
                      isCorrectReveal
                        ? "bg-emerald-500/30 border-emerald-400 scale-[1.02] shadow-xl shadow-emerald-500/30"
                        : "bg-kbc-deep/90 border-amber-400/35"
                    }`}
                  >
                    <span
                      className={`shrink-0 w-10 h-10 rounded-xl flex items-center justify-center font-mono font-black text-lg ${
                        isCorrectReveal
                          ? "bg-emerald-400 text-kbc-navy"
                          : "bg-kbc-navy border border-amber-400/50 text-amber-300"
                      }`}
                    >
                      {letter}
                    </span>
                    <span className="text-lg xl:text-xl font-semibold text-white leading-snug pt-0.5">
                      <MathText text={optionText(letter)} />
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* RIGHT (or FULL): Live Dynamic Leaderboard */}
        <section
          className={`${
            showQuestionView && currentQuestion && inLiveRound
              ? "lg:col-span-5"
              : "max-w-5xl mx-auto w-full"
          } rounded-3xl bg-kbc-card/90 kbc-gold-border p-6 flex flex-col gap-4`}
        >
          <div className="flex items-center justify-between">
            <h2 className="text-2xl font-black text-amber-300 flex items-center gap-2.5">
              <Trophy className="w-6 h-6" />
              Live Leaderboard
            </h2>
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              {teams.length} Teams
            </span>
          </div>

          {rankedTeams.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-slate-400 py-16 gap-2">
              <Sparkles className="w-10 h-10 text-amber-400/70" />
              <p className="text-lg">Waiting for teams to join Room {room.room_code}...</p>
            </div>
          ) : (
            <div className="space-y-2.5 overflow-y-auto pr-1">
              {rankedTeams.map((team, idx) => {
                const rank = idx + 1;
                const isTop = rank === 1;
                const totalScore = getTotalScore(team);
                const curAns = currentAnswersByTeam.get(team.id);

                // Highlight lifelines used THIS round; disable/strike only from NEXT round on
                const used5050ThisQ =
                  inLiveRound &&
                  Boolean(curAns?.hidden_options && curAns.hidden_options.length > 0);
                const isPhoneNow =
                  inLiveRound &&
                  (team.active_lifeline === "PHONE_WAITING" ||
                    team.active_lifeline === "PHONE_CALLING");
                const usedPhoneThisQ =
                  inLiveRound && (isPhoneNow || team.personal_remaining_ms != null);

                return (
                  <div
                    key={team.id}
                    className={`rounded-2xl border px-4 py-3.5 flex items-center justify-between gap-4 transition-all ${
                      used5050ThisQ || usedPhoneThisQ
                        ? "bg-gradient-to-r from-cyan-500/20 via-kbc-deep to-amber-400/10 border-cyan-300 shadow-md shadow-cyan-500/20"
                        : isTop
                        ? "bg-gradient-to-r from-amber-400/20 to-kbc-deep border-amber-400 shadow-md shadow-amber-500/15"
                        : "bg-kbc-deep/85 border-indigo-500/30"
                    }`}
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div
                        className={`w-9 h-9 rounded-xl flex items-center justify-center font-black text-base shrink-0 ${
                          rank === 1
                            ? "bg-amber-400 text-kbc-navy"
                            : rank === 2
                            ? "bg-slate-300 text-kbc-navy"
                            : rank === 3
                            ? "bg-amber-700 text-white"
                            : "bg-kbc-navy text-slate-300 border border-slate-700"
                        }`}
                      >
                        {rank === 1 ? <Crown className="w-5 h-5" /> : rank}
                      </div>

                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="text-lg font-extrabold text-white truncate">
                            {team.team_name}
                          </p>
                        </div>

                        {/* Lifeline Badges: Highlighted for current round, disabled next round */}
                        <div className="flex items-center gap-2 mt-1">
                          <span
                            title="50-50"
                            className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded font-semibold ${
                              used5050ThisQ
                                ? "bg-amber-400 text-kbc-navy font-black ring-2 ring-amber-200 shadow-sm shadow-amber-400/50"
                                : team.used_5050
                                ? "text-slate-600 line-through"
                                : "bg-amber-400/10 text-amber-300"
                            }`}
                          >
                            <Scissors className="w-3 h-3" />
                            {used5050ThisQ ? "50:50 (Active)" : "50:50"}
                          </span>

                          <span
                            title="Phone a Friend"
                            className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded font-semibold ${
                              isPhoneNow
                                ? "bg-cyan-400 text-kbc-navy font-black ring-2 ring-cyan-200 animate-pulse"
                                : usedPhoneThisQ
                                ? "bg-cyan-400 text-kbc-navy font-black ring-2 ring-cyan-200 shadow-sm shadow-cyan-400/50"
                                : team.used_phone
                                ? "text-slate-600 line-through"
                                : "bg-cyan-400/10 text-cyan-300"
                            }`}
                          >
                            <PhoneCall className="w-3 h-3" />
                            {isPhoneNow
                              ? "Phone (Live)"
                              : usedPhoneThisQ
                              ? "Phone (Used)"
                              : "Phone"}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <p
                        className={`text-2xl font-black leading-none ${
                          totalScore < 0 ? "text-rose-300" : "text-amber-300"
                        }`}
                      >
                        {totalScore}
                      </p>
                      <p className="text-[11px] text-white font-semibold mt-1">
                        {team.starting_score}{" "}
                        <span
                          className={`font-bold ${
                            team.kbc_score < 0 ? "text-rose-300" : "text-emerald-300"
                          }`}
                        >
                          {team.kbc_score >= 0 ? `+${team.kbc_score}` : team.kbc_score} KBC
                        </span>
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}