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

// Grace window to absorb transient OS flickers and reload/Desktop-site teardowns
const MIN_HIDDEN_MS = 400;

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
  const isUnloadingRef = useRef<boolean>(false);
  const hiddenAtRef = useRef<number | null>(null);
  const pendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onTabWarningRef = useRef(onTabWarning);

  useEffect(() => {
    onTabWarningRef.current = onTabWarning;
  }, [onTabWarning]);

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

  // Anti-cheat: detect real tab/app hides only (ignores blur, menus, reloads & Desktop mode)
  const isGuardActive =
    room?.status === "ACTIVE" && Boolean(team?.id) && !team?.is_eliminated && !hasLocked;

  useEffect(() => {
    if (!isGuardActive) {
      if (pendingTimerRef.current !== null) {
        clearTimeout(pendingTimerRef.current);
        pendingTimerRef.current = null;
      }
      hiddenAtRef.current = null;
      return;
    }

    isUnloadingRef.current = false;

    const clearPending = () => {
      if (pendingTimerRef.current !== null) {
        clearTimeout(pendingTimerRef.current);
        pendingTimerRef.current = null;
      }
    };

    const reportSwitch = () => {
      if (isUnloadingRef.current) return;
      const now = Date.now();
      // Debounce rapid duplicate triggers (1.5s)
      if (now - lastWarningAt.current < 1500) return;
      lastWarningAt.current = now;
      setShowTabWarningBanner(true);
      onTabWarningRef.current();
    };

    const handleUnload = () => {
      isUnloadingRef.current = true;
      hiddenAtRef.current = null;
      clearPending();
    };

    const handlePageShow = () => {
      isUnloadingRef.current = false;
    };

    const handleVisibility = () => {
      if (document.visibilityState === "hidden") {
        if (isUnloadingRef.current) return;
        if (hiddenAtRef.current === null) {
          hiddenAtRef.current = Date.now();
        }
        clearPending();
        pendingTimerRef.current = setTimeout(() => {
          pendingTimerRef.current = null;
          if (!isUnloadingRef.current && hiddenAtRef.current !== null) {
            hiddenAtRef.current = null;
            reportSwitch();
          }
        }, MIN_HIDDEN_MS);
        return;
      }

      // Page returned to foreground
      clearPending();
      if (hiddenAtRef.current !== null) {
        const hiddenForMs = Date.now() - hiddenAtRef.current;
        hiddenAtRef.current = null;
        // Fallback if mobile browser throttled setTimeout while backgrounded
        if (!isUnloadingRef.current && hiddenForMs >= MIN_HIDDEN_MS) {
          reportSwitch();
        }
      }
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("beforeunload", handleUnload);
    window.addEventListener("pagehide", handleUnload);
    window.addEventListener("pageshow", handlePageShow);

    return () => {
      clearPending();
      hiddenAtRef.current = null;
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("beforeunload", handleUnload);
      window.removeEventListener("pagehide", handleUnload);
      window.removeEventListener("pageshow", handlePageShow);
    };
  }, [isGuardActive]);

  return {
    remainingMs,
    remainingSeconds: Math.ceil(remainingMs / 1000),
    showTabWarningBanner,
    dismissTabWarning: () => setShowTabWarningBanner(false),
  };
}