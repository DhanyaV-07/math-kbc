"use client";

import { useEffect, useRef, useState } from "react";
import type { GameRoom, Team } from "@/lib/types";
import { computeTeamRemainingMs } from "@/lib/game-engine/rules";

interface UseParticipantGuardParams {
  room: GameRoom | null;
  team: Team | null;
  questionId: string | null;
  hasLocked: boolean;
  clockOffsetMs: number;
  onTimeoutEliminate: () => void;
  onTabWarning: () => void;
}

export function useParticipantGuard({
  room,
  team,
  questionId,
  hasLocked,
  clockOffsetMs,
  onTimeoutEliminate,
  onTabWarning,
}: UseParticipantGuardParams) {
  const [remainingMs, setRemainingMs] = useState<number>(30_000);
  const [showTabWarningBanner, setShowTabWarningBanner] = useState(false);
  const timeoutFiredForQ = useRef<string | null>(null);
  const lastWarningAt = useRef<number>(0);

  // Reset timeout trigger when question changes
  useEffect(() => {
    timeoutFiredForQ.current = null;
  }, [questionId]);

  // Synchronized countdown ticker using server clock offset
  useEffect(() => {
    if (!room) return;

    const tick = () => {
      const serverNow = Date.now() + clockOffsetMs;
      const ms = computeTeamRemainingMs(room, team, serverNow);
      setRemainingMs(ms);

      const isFrozenForPhone =
        team?.active_lifeline === "PHONE_WAITING" ||
        team?.active_lifeline === "PHONE_CALLING";

      if (
        room.status === "ACTIVE" &&
        team &&
        !team.is_eliminated &&
        !hasLocked &&
        !isFrozenForPhone &&
        questionId &&
        ms <= 0 &&
        timeoutFiredForQ.current !== questionId
      ) {
        timeoutFiredForQ.current = questionId;
        onTimeoutEliminate();
      }
    };

    tick();
    const interval = setInterval(tick, 100);
    return () => clearInterval(interval);
  }, [room, team, questionId, hasLocked, clockOffsetMs, onTimeoutEliminate]);

  // Anti-cheat: tab switch / minimize / window blur detection while question is ACTIVE
  useEffect(() => {
    if (!room || !team || room.status !== "ACTIVE" || team.is_eliminated || hasLocked) {
      return;
    }

    const reportSwitch = () => {
      const now = Date.now();
      // Debounce rapid blur + visibilitychange pairs (1.5s)
      if (now - lastWarningAt.current < 1500) return;
      lastWarningAt.current = now;
      setShowTabWarningBanner(true);
      onTabWarning();
    };

    const handleVisibility = () => {
      if (document.visibilityState === "hidden") {
        reportSwitch();
      }
    };

    const handleBlur = () => {
      reportSwitch();
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("blur", handleBlur);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("blur", handleBlur);
    };
  }, [room, team, hasLocked, onTabWarning]);

  return {
    remainingMs,
    remainingSeconds: Math.ceil(remainingMs / 1000),
    showTabWarningBanner,
    dismissTabWarning: () => setShowTabWarningBanner(false),
  };
}
