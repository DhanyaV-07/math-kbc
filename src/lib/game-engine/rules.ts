import type { GameRoom, OptionLetter, Team, TeamAnswer } from "@/lib/types";

export const DEFAULT_POINT_LADDER = [50, 50, 100, 100, 150, 150, 200, 200] as const;
export const QUESTION_DURATION_LADDER_MS = [
  30_000, 30_000,
  35_000, 35_000,
  40_000, 40_000,
  45_000, 45_000,
] as const;
export const QUESTION_DURATION_MS = 30_000;
export const PHONE_CALL_DURATION_MS = 60_000;
export const MAX_LIFELINES_PER_QUESTION = 2;
export const NETWORK_GRACE_MS = 2_000;
export const VOLUNTEER_PIN = "1729";

export function getDefaultPointsForOrder(orderIndex: number): number {
  return DEFAULT_POINT_LADDER[orderIndex - 1] ?? 100;
}

export function getQuestionDurationMs(orderIndex?: number | null): number {
  if (!orderIndex || orderIndex < 1) return QUESTION_DURATION_MS;
  return QUESTION_DURATION_LADDER_MS[orderIndex - 1] ?? 45_000;
}

export function generateRoomCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function generateVolunteerPin(): string {
  return VOLUNTEER_PIN;
}

export function canUseLifeline(
  team: Team,
  type: "5050" | "PHONE"
): { allowed: boolean; reason?: string } {
  if (team.lifelines_used_this_q >= MAX_LIFELINES_PER_QUESTION) {
    return {
      allowed: false,
      reason: `Max ${MAX_LIFELINES_PER_QUESTION} lifelines allowed on the same question.`,
    };
  }
  if (type === "5050" && team.used_5050) {
    return { allowed: false, reason: "50-50 already used in this wave." };
  }
  if (type === "PHONE" && team.used_phone) {
    return { allowed: false, reason: "Phone a Friend already used in this wave." };
  }
  return { allowed: true };
}

/**
 * Computes the remaining milliseconds on the global question clock
 * (30s -> 35s -> 40s -> 45s based on current_q_index).
 */
export function computeGlobalRemainingMs(
  room: Pick<GameRoom, "status" | "current_q_index" | "q_started_at" | "paused_remaining_ms">,
  nowMs: number,
  durationMs: number = getQuestionDurationMs(room.current_q_index)
): number {
  if (room.status === "PAUSED") {
    return Math.max(0, room.paused_remaining_ms ?? durationMs);
  }
  if (room.status !== "ACTIVE" || !room.q_started_at) {
    return 0;
  }
  const elapsed = nowMs - new Date(room.q_started_at).getTime();
  return Math.max(0, durationMs - elapsed);
}

/**
 * Computes the remaining milliseconds on a specific team's question clock,
 * accounting for personal freezes during Phone-a-Friend.
 */
export function computeTeamRemainingMs(
  room: Pick<GameRoom, "status" | "current_q_index" | "q_started_at" | "paused_remaining_ms">,
  team: Pick<
    Team,
    "active_lifeline" | "personal_remaining_ms" | "personal_timer_resumed_at"
  > | null,
  nowMs: number,
  durationMs: number = getQuestionDurationMs(room.current_q_index)
): number {
  if (room.status === "PAUSED") {
    if (team?.personal_remaining_ms != null && !team.personal_timer_resumed_at) {
      return Math.max(0, team.personal_remaining_ms);
    }
    return Math.max(0, room.paused_remaining_ms ?? durationMs);
  }
  if (room.status !== "ACTIVE" || !room.q_started_at) {
    return 0;
  }
  if (team) {
    if (
      team.active_lifeline === "PHONE_WAITING" ||
      team.active_lifeline === "PHONE_CALLING"
    ) {
      return Math.max(0, team.personal_remaining_ms ?? 0);
    }
    if (team.personal_remaining_ms != null && team.personal_timer_resumed_at) {
      const elapsedAfterResume =
        nowMs - new Date(team.personal_timer_resumed_at).getTime();
      return Math.max(0, team.personal_remaining_ms - elapsedAfterResume);
    }
  }
  return computeGlobalRemainingMs(room, nowMs, durationMs);
}

/**
 * Computes remaining milliseconds on the 60s Phone-a-Friend call timer.
 */
export function computePhoneCallRemainingMs(team: Team | null, nowMs: number): number {
  if (!team || team.active_lifeline !== "PHONE_CALLING" || !team.call_started_at) {
    return PHONE_CALL_DURATION_MS;
  }
  const elapsed = nowMs - new Date(team.call_started_at).getTime();
  return Math.max(0, PHONE_CALL_DURATION_MS - elapsed);
}

export function evaluateAnswer(
  selectedOption: OptionLetter | null,
  correctOption: OptionLetter,
  points: number
): { isCorrect: boolean; pointsAwarded: number; shouldEliminate: boolean } {
  if (!selectedOption) {
    return { isCorrect: false, pointsAwarded: -10, shouldEliminate: false };
  }
  const isCorrect = selectedOption === correctOption;
  return {
    isCorrect,
    pointsAwarded: isCorrect ? points : -Math.round(points * 0.2),
    shouldEliminate: false,
  };
}

export function getTotalScore(
  team: Pick<Team, "starting_score" | "kbc_score">
): number {
  return (Number(team.starting_score) || 0) + (Number(team.kbc_score) || 0);
}

/**
 * Sorts teams for the live leaderboard:
 * 1. Highest cumulative total (starting_score + kbc_score)
 * 2. Earlier lock time or alphabetical tie-breaker
 */
export function sortLeaderboard(
  teams: Team[],
  answersByTeam?: Map<string, TeamAnswer>
): Team[] {
  return [...teams].sort((a, b) => {
    const scoreDiff = getTotalScore(b) - getTotalScore(a);
    if (scoreDiff !== 0) return scoreDiff;
    if (answersByTeam) {
      const lockA = answersByTeam.get(a.id)?.locked_at;
      const lockB = answersByTeam.get(b.id)?.locked_at;
      if (lockA && lockB) {
        return new Date(lockA).getTime() - new Date(lockB).getTime();
      }
      if (lockA && !lockB) return -1;
      if (!lockA && lockB) return 1;
    }
    return a.team_name.localeCompare(b.team_name);
  });
}

/**
 * Parses bulk roster paste lines like "Team Alpha, 250" or "Team Beta"
 */
export function parseBulkRoster(
  input: string
): Array<{ team_name: string; starting_score: number }> {
  const results: Array<{ team_name: string; starting_score: number }> = [];
  const seen = new Set<string>();
  const lines = input
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines) {
    const parts = line.split(/[,\t|]/).map((p) => p.trim());
    const name = parts[0];
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const parsedScore = parts[1] ? parseInt(parts[1], 10) : 0;
    results.push({
      team_name: name,
      starting_score: Number.isFinite(parsedScore) ? parsedScore : 0,
    });
  }
  return results;
}