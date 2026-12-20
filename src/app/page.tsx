"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Sparkles, Users, ArrowRight } from "lucide-react";

export default function HomePage() {
  const router = useRouter();
  const [roomCode, setRoomCode] = useState("");
  const [error, setError] = useState("");

  const handleJoin = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = roomCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (cleaned.length < 4) {
      setError("Please enter a valid 6-character room code.");
      return;
    }
    setError("");
    router.push(`/play/${cleaned}`);
  };

  return (
    <main className="min-h-screen flex flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-md space-y-6">
        {/* Hero Brand */}
        <div className="text-center space-y-2">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-400/15 border border-amber-400/40 text-amber-300 text-xs font-semibold tracking-widest uppercase">
            <Sparkles className="w-3.5 h-3.5" /> Live Multiplayer Math Quiz
          </div>
          <h1 className="text-4xl sm:text-5xl font-black tracking-tight bg-gradient-to-b from-amber-200 via-amber-400 to-amber-600 bg-clip-text text-transparent">
            MATH KBC
          </h1>
          <p className="text-sm text-slate-300">
            Enter your Wave Room Code to join and play live.
          </p>
        </div>

        {/* Participant Join Card */}
        <form
          onSubmit={handleJoin}
          className="rounded-2xl bg-kbc-card/90 kbc-gold-border p-6 space-y-4 backdrop-blur"
        >
          <div className="space-y-1.5">
            <label
              htmlFor="room-code"
              className="block text-xs font-semibold uppercase tracking-wider text-amber-300"
            >
              Wave Room Code
            </label>
            <input
              id="room-code"
              type="text"
              value={roomCode}
              onChange={(e) =>
                setRoomCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))
              }
              placeholder="e.g. KBC742"
              maxLength={8}
              suppressHydrationWarning
              className="w-full rounded-xl bg-kbc-navy/90 border border-indigo-500/40 px-4 py-3.5 text-center text-2xl font-mono font-bold tracking-[0.25em] text-amber-300 placeholder:text-slate-600 focus:outline-none focus:border-amber-400"
            />
          </div>

          {error && (
            <p className="text-xs text-rose-400 font-medium text-center">{error}</p>
          )}

          <button
            type="submit"
            suppressHydrationWarning
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-kbc-navy font-extrabold py-3.5 text-base shadow-lg shadow-amber-500/20 transition active:scale-[0.99]"
          >
            <Users className="w-5 h-5" />
            Join Wave Room
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>
      </div>
    </main>
  );
}