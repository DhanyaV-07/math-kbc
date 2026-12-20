"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import QRCode from "qrcode";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Pause,
  PhoneCall,
  Play,
  Plus,
  QrCode,
  RefreshCw,
  Scissors,
  ShieldCheck,
  SkipForward,
  Trash2,
  Unlock,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { MathText } from "@/components/math/MathText";
import {
  computeGlobalRemainingMs,
  QUESTION_DURATION_MS,
  sortLeaderboard,
} from "@/lib/game-engine/rules";
import type { GameRoom, Question, Team, TeamAnswer } from "@/lib/types";

export default function HostDashboardPage() {
  const params = useParams<{ roomCode: string }>();
  const roomCode = (params?.roomCode ?? "").toUpperCase();

  // Host PIN auth
  const [hostPin, setHostPin] = useState("");
  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState("");

  // Room & Live State
  const [room, setRoom] = useState<GameRoom | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [answers, setAnswers] = useState<TeamAnswer[]>([]);
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [remainingMs, setRemainingMs] = useState(QUESTION_DURATION_MS);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [dupWarning, setDupWarning] = useState<string | null>(null);

  // Roster Manager State
  const [showRosterDrawer, setShowRosterDrawer] = useState(false);
  const [singleTeamName, setSingleTeamName] = useState("");
  const [singleStartScore, setSingleStartScore] = useState("0");
  const [bulkText, setBulkText] = useState("");

  // Dynamic Score Override Modal State
  const [scoreModal, setScoreModal] = useState<{ team: Team; sign: 1 | -1 } | null>(null);
  const [scoreAmount, setScoreAmount] = useState("");

  // Check sessionStorage for previously entered Host PIN
  useEffect(() => {
    const saved = sessionStorage.getItem("math_kbc_host_pin");
    if (saved) setHostPin(saved);
  }, []);

  const flashMsg = useCallback((msg: string) => {
    setStatusMsg(msg);
    setTimeout(() => setStatusMsg(null), 3500);
  }, []);

  const callAction = useCallback(
    async (payload: Record<string, unknown>) => {
      const res = await fetch("/api/game/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, hostPin }),
      });
      const data = await res.json();
      if (data.serverTime) {
        setClockOffsetMs(new Date(data.serverTime).getTime() - Date.now());
      }
      if (!res.ok) throw new Error(data.error || "Host action failed");
      return data;
    },
    [hostPin]
  );

  // Generate QR code pointing to /play/[roomCode]
  useEffect(() => {
    if (!roomCode || typeof window === "undefined") return;
    const playUrl = `${window.location.origin}/play/${roomCode}`;
    QRCode.toDataURL(playUrl, {
      width: 220,
      margin: 1,
      color: { dark: "#070B24", light: "#FFFFFF" },
    })
      .then(setQrDataUrl)
      .catch(() => {});
  }, [roomCode]);

  // Sync server clock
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
    if (hostPin) loadAll();
  }, [hostPin, loadAll]);

  // Realtime subscriptions
  useEffect(() => {
    if (!room?.id) return;
    const channel = supabase
      .channel(`host-room-${room.id}`)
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

  // Timer ticker
  useEffect(() => {
    if (!room) return;
    const tick = () => {
      setRemainingMs(computeGlobalRemainingMs(room, Date.now() + clockOffsetMs));
    };
    tick();
    const id = setInterval(tick, 150);
    return () => clearInterval(id);
  }, [room, clockOffsetMs]);

  const currentQuestion = useMemo(() => {
    if (!room || room.current_q_index < 1) return null;
    return questions[room.current_q_index - 1] ?? null;
  }, [room, questions]);

  const currentAnswerMap = useMemo(() => {
    const map = new Map<string, TeamAnswer>();
    if (!currentQuestion) return map;
    for (const a of answers) {
      if (a.question_id === currentQuestion.id) map.set(a.team_id, a);
    }
    return map;
  }, [answers, currentQuestion]);

  const sortedTeams = useMemo(
    () => sortLeaderboard(teams, currentAnswerMap),
    [teams, currentAnswerMap]
  );

  const phoneActiveTeams = useMemo(
    () =>
      teams.filter(
        (t) =>
          t.active_lifeline === "PHONE_WAITING" || t.active_lifeline === "PHONE_CALLING"
      ),
    [teams]
  );

  // Host PIN Gate
  const handlePinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const expected = process.env.NEXT_PUBLIC_HOST_PIN || "2026";
    if (pinInput.trim() === expected) {
      sessionStorage.setItem("math_kbc_host_pin", pinInput.trim());
      setHostPin(pinInput.trim());
      setPinError("");
    } else {
      setPinError("Incorrect Host PIN.");
    }
  };

  if (!hostPin) {
    return (
      <main className="min-h-screen flex items-center justify-center p-6">
        <form
          onSubmit={handlePinSubmit}
          className="w-full max-w-sm rounded-2xl bg-kbc-card kbc-gold-border p-6 space-y-4"
        >
          <div className="text-center space-y-1">
            <ShieldCheck className="w-10 h-10 text-amber-400 mx-auto" />
            <h1 className="text-xl font-black text-white">Host Dashboard Login</h1>
            <p className="text-xs text-slate-400">Room {roomCode}</p>
          </div>
          <input
            type="password"
            value={pinInput}
            onChange={(e) => setPinInput(e.target.value)}
            placeholder="Enter Host PIN"
            suppressHydrationWarning
            className="w-full rounded-xl bg-kbc-navy border border-indigo-500/40 px-4 py-3 text-center text-lg font-mono text-white"
          />
          {pinError && <p className="text-xs text-rose-400 text-center">{pinError}</p>}
          <button
            type="submit"
            suppressHydrationWarning
            className="w-full rounded-xl bg-amber-400 hover:bg-amber-300 text-kbc-navy font-black py-3"
          >
            Unlock Host Controls
          </button>
        </form>
      </main>
    );
  }

  if (!room) {
    return (
      <main className="min-h-screen flex items-center justify-center p-8">
        <p className="text-slate-300">Loading Host Dashboard for Room {roomCode}...</p>
      </main>
    );
  }

  // Roster Handlers (with Duplicate Detection & Warning)
  const handleAddSingleTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = singleTeamName.trim().replace(/\s+/g, " ");
    if (!cleanName) return;
    setBusy(true);
    setDupWarning(null);
    try {
      const data = await callAction({
        action: "ADD_TEAMS",
        roomId: room.id,
        teams: [
          {
            team_name: cleanName,
            starting_score: parseInt(singleStartScore, 10) || 0,
          },
        ],
      });
      const dups: string[] = data.duplicates ?? [];
      if (dups.length > 0) {
        setDupWarning(
          `Duplicate team not added: ${dups.join(", ")} already exists in this room.`
        );
      } else {
        setSingleTeamName("");
        setSingleStartScore("0");
        flashMsg(`Added "${cleanName}" to roster.`);
      }
    } catch (err) {
      flashMsg(err instanceof Error ? err.message : "Failed to add team");
    } finally {
      setBusy(false);
    }
  };

  const handleBulkImport = async () => {
    const rawLines = bulkText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const parsed = rawLines
      .map((line) => {
        const parts = line.split(/[,\t|]/).map((p) => p.trim());
        const name = parts[0];
        if (!name) return null;
        const parsedScore = parts[1] ? parseInt(parts[1], 10) : 0;
        return {
          team_name: name,
          starting_score: Number.isFinite(parsedScore) ? parsedScore : 0,
        };
      })
      .filter((x): x is { team_name: string; starting_score: number } => x !== null);

    if (parsed.length === 0) {
      flashMsg("Paste lines like: Team Alpha, 250");
      return;
    }
    setBusy(true);
    setDupWarning(null);
    try {
      const data = await callAction({
        action: "ADD_TEAMS",
        roomId: room.id,
        teams: parsed,
      });
      const addedCount = Number(data.addedCount ?? 0);
      const dups: string[] = data.duplicates ?? [];

      if (dups.length > 0) {
        setDupWarning(
          `Skipped ${dups.length} duplicate team(s): ${dups.join(", ")}. Added ${addedCount} unique team(s).`
        );
      }
      if (addedCount > 0) {
        setBulkText("");
        flashMsg(`Imported ${addedCount} unique team(s)!`);
      }
    } catch (err) {
      flashMsg(err instanceof Error ? err.message : "Bulk import failed");
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateTeam = async (
    teamId: string,
    updates: Record<string, unknown>,
    message?: string
  ) => {
    setBusy(true);
    try {
      await callAction({ action: "UPDATE_TEAM", teamId, updates });
      if (message) flashMsg(message);
    } catch (err) {
      flashMsg(err instanceof Error ? err.message : "Update failed");
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteTeam = async (teamId: string) => {
    setBusy(true);
    try {
      await callAction({ action: "DELETE_TEAM", teamId });
    } catch (err) {
      flashMsg(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setBusy(false);
    }
  };

  // Dynamic Score Override Submit
  const handleApplyScoreAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scoreModal) return;
    const mag = Math.abs(Math.trunc(Number(scoreAmount)));
    if (!Number.isFinite(mag) || mag <= 0) {
      flashMsg("Enter a positive whole number.");
      return;
    }
    const delta = scoreModal.sign * mag;
    setBusy(true);
    try {
      await callAction({
        action: "ADJUST_SCORE",
        teamId: scoreModal.team.id,
        delta,
      });
      flashMsg(
        `${scoreModal.team.team_name}: ${delta > 0 ? `+${delta}` : delta} pts applied.`
      );
      setScoreModal(null);
      setScoreAmount("");
    } catch (err) {
      flashMsg(err instanceof Error ? err.message : "Score override failed");
    } finally {
      setBusy(false);
    }
  };

  // Game Pacing Handlers
  const handleNextQuestion = async () => {
    setBusy(true);
    try {
      await callAction({ action: "NEXT_QUESTION", roomId: room.id });
      flashMsg(
        room.current_q_index === 0
          ? "Game Started! Question 1 pushed to all phones."
          : questions.length > 0 && room.current_q_index >= questions.length
          ? "Wave completed! Final standings are live."
          : "Next Question pushed!"
      );
    } catch (err) {
      flashMsg(err instanceof Error ? err.message : "Failed to advance");
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePause = async () => {
    setBusy(true);
    try {
      await callAction({ action: "TOGGLE_PAUSE", roomId: room.id });
    } catch (err) {
      flashMsg(err instanceof Error ? err.message : "Pause failed");
    } finally {
      setBusy(false);
    }
  };

  const handleRevealAnswer = async () => {
    setBusy(true);
    try {
      await callAction({ action: "REVEAL_ANSWER", roomId: room.id });
      flashMsg("Answer revealed & scores tallied atomically!");
    } catch (err) {
      flashMsg(err instanceof Error ? err.message : "Reveal failed");
    } finally {
      setBusy(false);
    }
  };

  const handleStartCallForTeam = async (teamId: string) => {
    setBusy(true);
    try {
      await callAction({ action: "START_PHONE_CALL", roomId: room.id, teamId });
      flashMsg("60s Phone Call Timer started!");
    } catch (err) {
      flashMsg(err instanceof Error ? err.message : "Failed to start call");
    } finally {
      setBusy(false);
    }
  };

  const handleEndCallForTeam = async (teamId: string) => {
    setBusy(true);
    try {
      await callAction({ action: "END_PHONE_CALL", teamId });
      flashMsg("Call ended — team timer resumed.");
    } catch (err) {
      flashMsg(err instanceof Error ? err.message : "Failed to end call");
    } finally {
      setBusy(false);
    }
  };

  const remainingSec = Math.ceil(remainingMs / 1000);
  const canReveal = room.status === "ACTIVE" && remainingMs <= 0 && !busy;
  const rosterVisible = room.status === "LOBBY" || showRosterDrawer;
  const parsedModalMag = Math.abs(Math.trunc(Number(scoreAmount))) || 0;

  return (
    <main className="min-h-screen px-4 sm:px-6 py-5 max-w-7xl mx-auto space-y-5">
      {/* Top Bar */}
      <header className="rounded-2xl bg-kbc-card/90 kbc-gold-border p-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl sm:text-2xl font-black text-amber-300">
              HOST CONTROL DASHBOARD
            </h1>
            <span className="px-2.5 py-0.5 rounded-full bg-cyan-500/20 border border-cyan-400/50 text-cyan-200 text-xs font-bold">
              {room.status}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300 mt-1">
            <span>
              Room Code:{" "}
              <strong className="font-mono text-amber-300 text-sm tracking-widest">
                {room.room_code}
              </strong>
            </span>
            <span>
              Volunteer Call PIN:{" "}
              <strong className="font-mono text-cyan-300 text-sm tracking-widest">
                {room.volunteer_pin}
              </strong>
            </span>
            <span>
              Progress: <strong>Q{room.current_q_index} / {questions.length}</strong>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            suppressHydrationWarning
            onClick={() => setShowRosterDrawer((v) => !v)}
            className="rounded-xl bg-kbc-deep border border-indigo-400/40 hover:border-amber-400 px-3.5 py-2 text-xs font-bold text-slate-100 flex items-center gap-1.5"
          >
            <Users className="w-4 h-4 text-amber-400" />
            {rosterVisible ? "Hide Roster Setup" : "Edit Roster"}
          </button>
          <Link
            href={`/stage/${room.room_code}`}
            target="_blank"
            className="rounded-xl bg-cyan-500/20 border border-cyan-400/50 hover:bg-cyan-500/30 px-3.5 py-2 text-xs font-bold text-cyan-200 flex items-center gap-1.5"
          >
            Open Stage Projector <ExternalLink className="w-3.5 h-3.5" />
          </Link>
          <Link
            href="/admin/questions"
            className="rounded-xl bg-slate-800 border border-slate-600 px-3.5 py-2 text-xs font-bold text-slate-200"
          >
            Question CMS
          </Link>
        </div>
      </header>

      {statusMsg && (
        <div className="rounded-xl bg-amber-400/20 border border-amber-400/60 px-4 py-2.5 text-xs font-bold text-amber-200">
          {statusMsg}
        </div>
      )}

      {dupWarning && (
        <div className="rounded-xl bg-rose-600/25 border border-rose-400 px-4 py-3 text-xs font-bold text-rose-100 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
            <span>{dupWarning}</span>
          </div>
          <button
            type="button"
            onClick={() => setDupWarning(null)}
            className="text-rose-200 hover:text-white shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* PRE-GAME ROSTER SETUP & QR CODE */}
      {rosterVisible && (
        <section className="rounded-2xl bg-kbc-card/90 border border-indigo-500/40 p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* QR & Join Info */}
          <div className="lg:col-span-3 rounded-xl bg-kbc-navy/80 border border-amber-400/30 p-4 flex flex-col items-center justify-center text-center gap-2.5">
            <div className="flex items-center gap-1.5 text-xs font-bold text-amber-300 uppercase">
              <QrCode className="w-4 h-4" /> Scan to Join Wave
            </div>
            {qrDataUrl && (
              <img
                src={qrDataUrl}
                alt="Join QR Code"
                className="w-44 h-44 rounded-xl border-4 border-white"
              />
            )}
            <p className="font-mono text-2xl font-black tracking-[0.2em] text-amber-300">
              {room.room_code}
            </p>
            <p className="text-[11px] text-slate-400">
              Volunteer PIN:{" "}
              <span className="font-mono font-bold text-cyan-300">{room.volunteer_pin}</span>
            </p>
          </div>

          {/* Single Team Add */}
          <div className="lg:col-span-4 space-y-3">
            <h2 className="text-sm font-black uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
              <UserPlus className="w-4 h-4" /> Add Single Team + Carry-Over Pts
            </h2>
            <form onSubmit={handleAddSingleTeam} className="space-y-2.5">
              <input
                type="text"
                value={singleTeamName}
                onChange={(e) => setSingleTeamName(e.target.value)}
                placeholder="Team Name (e.g. Euler's Angels)"
                suppressHydrationWarning
                className="w-full rounded-xl bg-kbc-navy border border-indigo-500/40 px-3.5 py-2.5 text-sm text-white"
              />
              <div className="flex gap-2">
                <input
                  type="number"
                  value={singleStartScore}
                  onChange={(e) => setSingleStartScore(e.target.value)}
                  placeholder="Carry-over pts"
                  suppressHydrationWarning
                  className="w-36 rounded-xl bg-kbc-navy border border-indigo-500/40 px-3.5 py-2.5 text-sm text-white"
                />
                <button
                  type="submit"
                  disabled={busy}
                  suppressHydrationWarning
                  className="flex-1 rounded-xl bg-amber-400 hover:bg-amber-300 text-kbc-navy font-extrabold text-sm flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-4 h-4" /> Add Team
                </button>
              </div>
            </form>
            <p className="text-[11px] text-slate-400">
              Duplicates (any case) are automatically blocked and warned. Teams enter their
              team name on their phone to claim only their own team.
            </p>
          </div>

          {/* Bulk Paste Import */}
          <div className="lg:col-span-5 space-y-2.5">
            <h2 className="text-sm font-black uppercase tracking-wider text-cyan-300">
              Bulk Import Roster (Team Name, Points)
            </h2>
            <textarea
              rows={4}
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
              placeholder={"Team Alpha, 250\nTeam Beta, 180\nTeam Gamma, 310"}
              className="w-full rounded-xl bg-kbc-navy border border-indigo-500/40 p-3 text-xs font-mono text-slate-100"
            />
            <button
              type="button"
              disabled={busy || !bulkText.trim()}
              suppressHydrationWarning
              onClick={handleBulkImport}
              className="rounded-xl bg-cyan-400 hover:bg-cyan-300 disabled:opacity-40 text-kbc-navy font-extrabold text-xs px-4 py-2.5"
            >
              Bulk Import Teams
            </button>
          </div>
        </section>
      )}

      {/* GLOBAL PACING CONTROLS + ACTIVE QUESTION PREVIEW */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 rounded-2xl bg-kbc-card/90 kbc-gold-border p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-black uppercase tracking-wider text-amber-300">
              Global Pacing Controls
            </h2>
            <span className="font-mono text-2xl font-black text-amber-300 flex items-center gap-1.5">
              <Clock className="w-5 h-5" />
              {room.status === "ACTIVE" || room.status === "PAUSED" ? `${remainingSec}s` : "--"}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2.5">
            {room.status !== "COMPLETED" ? (
              <button
                type="button"
                disabled={
                  busy ||
                  room.status === "ACTIVE" ||
                  room.status === "PAUSED" ||
                  questions.length === 0
                }
                suppressHydrationWarning
                onClick={handleNextQuestion}
                className="w-full rounded-xl bg-gradient-to-r from-amber-400 to-amber-500 disabled:opacity-35 text-kbc-navy font-black py-3.5 text-sm flex items-center justify-center gap-2 shadow-lg"
              >
                <SkipForward className="w-5 h-5" />
                {room.current_q_index === 0
                  ? "Start Game (Push Q1)"
                  : questions.length > 0 && room.current_q_index >= questions.length
                  ? "Finish Wave & Show Final Standings"
                  : `Push Question ${room.current_q_index + 1}`}
              </button>
            ) : (
              <div className="w-full rounded-xl bg-emerald-500/15 border border-emerald-400/50 py-3 px-4 text-center text-xs font-black text-emerald-200 uppercase tracking-wider">
                Wave Completed — Final Standings Live
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={busy || (room.status !== "ACTIVE" && room.status !== "PAUSED")}
                suppressHydrationWarning
                onClick={handleTogglePause}
                className="rounded-xl bg-kbc-deep border border-cyan-400/50 hover:bg-cyan-500/20 disabled:opacity-35 py-3 text-xs font-extrabold text-cyan-200 flex items-center justify-center gap-1.5"
              >
                {room.status === "PAUSED" ? (
                  <>
                    <Play className="w-4 h-4" /> Resume Timer
                  </>
                ) : (
                  <>
                    <Pause className="w-4 h-4" /> Pause Timer
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={!canReveal}
                suppressHydrationWarning
                onClick={handleRevealAnswer}
                className="rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-35 text-kbc-navy py-3 text-xs font-black flex items-center justify-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" />
                {room.status === "ACTIVE" && remainingMs > 0
                  ? `Reveal & Tally (${remainingSec}s)`
                  : "Reveal & Tally"}
              </button>
            </div>

            {room.status === "ACTIVE" && remainingMs <= 0 && phoneActiveTeams.length > 0 && (
              <div className="rounded-lg bg-amber-500/20 border border-amber-400/60 px-3 py-2 text-[11px] text-amber-100 font-semibold">
                Wait before revealing: {phoneActiveTeams.map((t) => t.team_name).join(", ")}{" "}
                still on Phone a Friend!
              </div>
            )}
          </div>
        </div>

        {/* Active Question Host Preview (shows Correct Answer) */}
        <div className="lg:col-span-7 rounded-2xl bg-kbc-card/90 border border-indigo-500/40 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-black uppercase tracking-wider text-indigo-300">
              {currentQuestion
                ? `Active Question #${currentQuestion.order_index} (+${currentQuestion.points} pts)`
                : "No Active Question Yet"}
            </h2>
            {currentQuestion && (
              <span className="px-2.5 py-1 rounded-lg bg-emerald-500/20 border border-emerald-400/50 text-emerald-300 text-xs font-black">
                Correct Answer: {currentQuestion.correct_option}
              </span>
            )}
          </div>
          {currentQuestion ? (
            <div className="space-y-2">
              <div className="text-sm font-semibold text-white">
                <MathText text={currentQuestion.question_text} />
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                {(["A", "B", "C", "D"] as const).map((opt) => {
                  const val =
                    opt === "A"
                      ? currentQuestion.option_a
                      : opt === "B"
                      ? currentQuestion.option_b
                      : opt === "C"
                      ? currentQuestion.option_c
                      : currentQuestion.option_d;
                  const isCorrect = opt === currentQuestion.correct_option;
                  return (
                    <div
                      key={opt}
                      className={`rounded-lg border px-2.5 py-1.5 ${
                        isCorrect
                          ? "bg-emerald-500/15 border-emerald-400/60 text-emerald-200"
                          : "bg-kbc-navy/70 border-slate-700 text-slate-300"
                      }`}
                    >
                      <strong className="mr-1.5">{opt}.</strong>
                      <MathText text={val} />
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-400">
              Add your teams above, open the Stage Projector, and click &quot;Start Game (Push
              Q1)&quot; when ready.
            </p>
          )}
        </div>
      </section>

      {/* LIVE TEAM MONITOR & VOLUNTEER DISPATCH TABLE */}
      <section className="rounded-2xl bg-kbc-card/90 border border-indigo-500/40 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-indigo-500/30 flex items-center justify-between">
          <h2 className="text-sm font-black uppercase tracking-wider text-amber-300">
            Live Team Monitor &amp; Volunteer Dispatch ({teams.length} Teams)
          </h2>
          <button
            type="button"
            suppressHydrationWarning
            onClick={loadAll}
            className="text-xs text-slate-300 hover:text-white flex items-center gap-1"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Sync
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-kbc-navy/80 text-slate-400 uppercase text-[11px]">
              <tr>
                <th className="px-4 py-3">Team</th>
                <th className="px-3 py-3">Carry-Over</th>
                <th className="px-3 py-3">KBC Pts</th>
                <th className="px-3 py-3">Total</th>
                <th className="px-3 py-3">Status</th>
                <th className="px-3 py-3">Volunteer / Lifeline Alerts</th>
                <th className="px-3 py-3">Lifelines</th>
                <th className="px-3 py-3">Tab Alerts</th>
                <th className="px-3 py-3 text-right">Host Overrides</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-indigo-500/20">
              {sortedTeams.map((team) => {
                const ans = currentAnswerMap.get(team.id);
                return (
                  <tr
                    key={team.id}
                    className={`${
                      team.active_lifeline === "PHONE_WAITING"
                        ? "bg-cyan-500/15"
                        : "hover:bg-kbc-deep/50"
                    }`}
                  >
                    <td className="px-4 py-3 font-bold text-white">
                      <div>{team.team_name}</div>
                      <span
                        className={`text-[10px] font-semibold ${
                          team.is_claimed ? "text-emerald-400" : "text-slate-500"
                        }`}
                      >
                        {team.is_claimed ? "● Connected" : "○ Waiting"}
                      </span>
                    </td>
                    <td className="px-3 py-3 font-mono text-slate-300">{team.starting_score}</td>
                    <td
                      className={`px-3 py-3 font-mono ${
                        team.kbc_score < 0 ? "text-rose-300" : "text-emerald-300"
                      }`}
                    >
                      {team.kbc_score >= 0 ? `+${team.kbc_score}` : team.kbc_score}
                    </td>
                    <td
                      className={`px-3 py-3 font-mono font-black text-sm ${
                        team.score < 0 ? "text-rose-300" : "text-amber-300"
                      }`}
                    >
                      {team.score}
                    </td>
                    <td className="px-3 py-3">
                      {ans?.selected_option ? (
                        <span className="px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/50 text-emerald-200 font-bold">
                          Picked ({ans.selected_option})
                        </span>
                      ) : room.status === "REVEALED" ? (
                        <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/40 text-amber-200 font-bold">
                          No Answer
                        </span>
                      ) : room.status === "ACTIVE" ? (
                        <span className="text-amber-200 animate-pulse">Thinking...</span>
                      ) : (
                        <span className="text-slate-400">Ready</span>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      {team.active_lifeline === "PHONE_WAITING" && (
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-1 rounded bg-rose-600 text-white font-black animate-pulse">
                            📞 SEND VOLUNTEER
                          </span>
                          <button
                            type="button"
                            disabled={busy}
                            suppressHydrationWarning
                            onClick={() => handleStartCallForTeam(team.id)}
                            className="px-2.5 py-1 rounded bg-cyan-400 text-kbc-navy font-extrabold hover:bg-cyan-300"
                          >
                            Start 60s Timer
                          </button>
                        </div>
                      )}
                      {team.active_lifeline === "PHONE_CALLING" && (
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-1 rounded bg-cyan-500/25 border border-cyan-400 text-cyan-200 font-bold">
                            📞 On Call (60s)
                          </span>
                          <button
                            type="button"
                            disabled={busy}
                            suppressHydrationWarning
                            onClick={() => handleEndCallForTeam(team.id)}
                            className="px-2 py-1 rounded bg-slate-700 text-slate-100 font-bold"
                          >
                            End
                          </button>
                        </div>
                      )}
                      {!team.active_lifeline && <span className="text-slate-600">—</span>}
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-2">
                        <span
                          title="50-50"
                          className={
                            team.used_5050 ? "text-slate-600 line-through" : "text-amber-300"
                          }
                        >
                          <Scissors className="w-3.5 h-3.5 inline" />
                        </span>
                        <span
                          title="Phone a Friend"
                          className={
                            team.used_phone ? "text-slate-600 line-through" : "text-cyan-300"
                          }
                        >
                          <PhoneCall className="w-3.5 h-3.5 inline" />
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      {team.tab_warnings >= 2 ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/25 border border-rose-400 text-rose-200 font-black">
                          <AlertTriangle className="w-3 h-3" /> {team.tab_warnings} (-
                          {(team.tab_warnings - 1) * 50})
                        </span>
                      ) : team.tab_warnings === 1 ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/25 border border-amber-400 text-amber-200 font-black">
                          <AlertTriangle className="w-3 h-3" /> 1 (Warn)
                        </span>
                      ) : (
                        <span className="text-slate-600">0</span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busy}
                          suppressHydrationWarning
                          title="Add custom points"
                          onClick={() => {
                            setScoreModal({ team, sign: 1 });
                            setScoreAmount("");
                          }}
                          className="w-7 h-7 rounded bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/35 font-black text-sm"
                        >
                          +
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          suppressHydrationWarning
                          title="Subtract custom points"
                          onClick={() => {
                            setScoreModal({ team, sign: -1 });
                            setScoreAmount("");
                          }}
                          className="w-7 h-7 rounded bg-amber-500/20 text-amber-300 hover:bg-amber-500/35 font-black text-sm"
                        >
                          −
                        </button>
                        {team.is_claimed && (
                          <button
                            type="button"
                            disabled={busy}
                            suppressHydrationWarning
                            title="Release claim so this team can re-login"
                            onClick={() =>
                              handleUpdateTeam(
                                team.id,
                                { is_claimed: false },
                                `Unlocked "${team.team_name}" — they can claim again.`
                              )
                            }
                            className="px-2 py-1 rounded bg-slate-700 hover:bg-slate-600 text-slate-200 font-bold inline-flex items-center gap-1"
                          >
                            <Unlock className="w-3 h-3" /> Unlock
                          </button>
                        )}
                        {room.status === "LOBBY" && (
                          <button
                            type="button"
                            disabled={busy}
                            suppressHydrationWarning
                            title="Delete team"
                            onClick={() => handleDeleteTeam(team.id)}
                            className="p-1 rounded text-rose-400 hover:bg-rose-500/20"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {sortedTeams.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-slate-400">
                    No teams yet. Add teams in the Pre-Game Roster section above.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* DYNAMIC SCORE OVERRIDE MODAL */}
      {scoreModal && (
        <div
          className="fixed inset-0 z-50 bg-kbc-navy/85 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setScoreModal(null)}
        >
          <form
            onSubmit={handleApplyScoreAdjustment}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs rounded-2xl bg-kbc-card kbc-gold-border p-5 space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[10px] uppercase tracking-wider text-slate-400 font-bold">
                  Score Override
                </p>
                <h3 className="text-lg font-black text-white">{scoreModal.team.team_name}</h3>
                <p className="text-xs text-amber-300">
                  Current Total: {scoreModal.team.score} pts
                </p>
              </div>
              <button
                type="button"
                onClick={() => setScoreModal(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setScoreModal((m) => (m ? { ...m, sign: 1 } : null))}
                className={`rounded-xl py-2 text-xs font-black border ${
                  scoreModal.sign === 1
                    ? "bg-emerald-500/25 border-emerald-400 text-emerald-200"
                    : "bg-kbc-navy border-slate-700 text-slate-400"
                }`}
              >
                + Add
              </button>
              <button
                type="button"
                onClick={() => setScoreModal((m) => (m ? { ...m, sign: -1 } : null))}
                className={`rounded-xl py-2 text-xs font-black border ${
                  scoreModal.sign === -1
                    ? "bg-rose-500/25 border-rose-400 text-rose-200"
                    : "bg-kbc-navy border-slate-700 text-slate-400"
                }`}
              >
                − Subtract
              </button>
            </div>

            <input
              type="number"
              min="1"
              step="1"
              inputMode="numeric"
              autoFocus
              value={scoreAmount}
              onChange={(e) => setScoreAmount(e.target.value)}
              placeholder="Enter points (e.g. 25)"
              className="w-full rounded-xl bg-kbc-navy border border-indigo-500/50 px-3.5 py-2.5 text-center text-lg font-mono font-bold text-white focus:outline-none focus:border-amber-400"
            />

            {parsedModalMag > 0 && (
              <p className="text-center text-xs text-slate-300">
                New Total:{" "}
                <strong className="text-amber-300 font-mono">
                  {scoreModal.team.score + scoreModal.sign * parsedModalMag} pts
                </strong>{" "}
                ({scoreModal.sign > 0 ? `+${parsedModalMag}` : `-${parsedModalMag}`})
              </p>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setScoreModal(null)}
                className="flex-1 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 py-2.5 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy || parsedModalMag <= 0}
                className="flex-1 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-40 text-kbc-navy py-2.5 text-xs font-black"
              >
                Apply
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}