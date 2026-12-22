import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import {
  canUseLifeline,
  computeGlobalRemainingMs,
  computeTeamRemainingMs,
  generateRoomCode,
  generateVolunteerPin,
  getQuestionDurationMs,
  NETWORK_GRACE_MS,
  VOLUNTEER_PIN,
} from "@/lib/game-engine/rules";
import type { GameRoom, OptionLetter, Question, Team } from "@/lib/types";

export const dynamic = "force-dynamic";
// Adjust or remove if your Supabase project is not in Mumbai (ap-south-1)
export const preferredRegion = "bom1";

export async function GET() {
  return NextResponse.json({ serverTime: new Date().toISOString() });
}

function verifyHostPin(pin?: string): boolean {
  const expected = process.env.NEXT_PUBLIC_HOST_PIN || "2026";
  return pin === expected;
}

function normalizeTeamName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

const VALID_OPTIONS: OptionLetter[] = ["A", "B", "C", "D"];

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { action } = body as { action: string };
    const supabase = getSupabaseAdmin();
    const now = new Date();
    const nowIso = now.toISOString();
    const nowMs = now.getTime();

    switch (action) {
      // -----------------------------------------------------------------------
      // HOST: Create Wave Room from a Question Set
      // -----------------------------------------------------------------------
      case "CREATE_ROOM": {
        if (!verifyHostPin(body.hostPin)) {
          return NextResponse.json({ error: "Invalid Host PIN" }, { status: 401 });
        }
        const { setId } = body as { setId: string };
        if (!setId) {
          return NextResponse.json({ error: "setId is required" }, { status: 400 });
        }

        let roomCode = generateRoomCode();
        for (let attempt = 0; attempt < 5; attempt++) {
          const { data: existing } = await supabase
            .from("game_rooms")
            .select("id")
            .eq("room_code", roomCode)
            .maybeSingle();
          if (!existing) break;
          roomCode = generateRoomCode();
        }

        const volunteerPin = generateVolunteerPin();
        const { data: room, error } = await supabase
          .from("game_rooms")
          .insert({
            room_code: roomCode,
            set_id: setId,
            volunteer_pin: volunteerPin,
            status: "LOBBY",
            current_q_index: 0,
          })
          .select()
          .single();

        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
        return NextResponse.json({ room, serverTime: nowIso });
      }

      // -----------------------------------------------------------------------
      // HOST: Add / Bulk Import Teams (Duplicate-Safe, Case-Insensitive)
      // -----------------------------------------------------------------------
      case "ADD_TEAMS": {
        if (!verifyHostPin(body.hostPin)) {
          return NextResponse.json({ error: "Invalid Host PIN" }, { status: 401 });
        }
        const { roomId, teams } = body as {
          roomId: string;
          teams: Array<{ team_name: string; starting_score: number }>;
        };
        if (!roomId || !Array.isArray(teams) || teams.length === 0) {
          return NextResponse.json({ error: "roomId and teams are required" }, { status: 400 });
        }

        const { data: existingRows, error: exErr } = await supabase
          .from("teams")
          .select("team_name")
          .eq("room_id", roomId);

        if (exErr) return NextResponse.json({ error: exErr.message }, { status: 500 });

        const existingKeys = new Set(
          (existingRows ?? []).map((r) => normalizeTeamName(r.team_name))
        );
        const batchKeys = new Set<string>();
        const toInsert: Array<{
          room_id: string;
          team_name: string;
          starting_score: number;
        }> = [];
        const duplicates: string[] = [];

        for (const t of teams) {
          const cleanName = (t.team_name ?? "").trim().replace(/\s+/g, " ");
          if (!cleanName) continue;
          const key = normalizeTeamName(cleanName);
          if (existingKeys.has(key) || batchKeys.has(key)) {
            duplicates.push(cleanName);
            continue;
          }
          batchKeys.add(key);
          toInsert.push({
            room_id: roomId,
            team_name: cleanName,
            starting_score: Number.isFinite(t.starting_score) ? t.starting_score : 0,
          });
        }

        let inserted: Team[] = [];
        if (toInsert.length > 0) {
          const { data, error } = await supabase
            .from("teams")
            .insert(toInsert)
            .select();
          if (error) return NextResponse.json({ error: error.message }, { status: 500 });
          inserted = (data ?? []) as Team[];
        }

        return NextResponse.json({
          teams: inserted,
          addedCount: inserted.length,
          duplicates,
          serverTime: nowIso,
        });
      }

      // -----------------------------------------------------------------------
      // HOST: Atomic Dynamic Score Override (+ / -)
      // -----------------------------------------------------------------------
      case "ADJUST_SCORE": {
        if (!verifyHostPin(body.hostPin)) {
          return NextResponse.json({ error: "Invalid Host PIN" }, { status: 401 });
        }
        const { teamId, delta } = body as { teamId: string; delta: number };
        const parsedDelta = Math.trunc(Number(delta));
        if (!teamId || !Number.isFinite(parsedDelta) || parsedDelta === 0) {
          return NextResponse.json(
            { error: "Enter a valid non-zero integer adjustment." },
            { status: 400 }
          );
        }

        const { error: rpcErr } = await supabase.rpc("increment_team_score", {
          t_id: teamId,
          pts: parsedDelta,
        });
        if (rpcErr) return NextResponse.json({ error: rpcErr.message }, { status: 500 });

        const { data: team, error: fetchErr } = await supabase
          .from("teams")
          .select("*")
          .eq("id", teamId)
          .single();
        if (fetchErr) return NextResponse.json({ error: fetchErr.message }, { status: 500 });

        return NextResponse.json({ team, serverTime: nowIso });
      }

      case "UPDATE_TEAM": {
        if (!verifyHostPin(body.hostPin)) {
          return NextResponse.json({ error: "Invalid Host PIN" }, { status: 401 });
        }
        const { teamId, updates } = body as {
          teamId: string;
          updates: Partial<{
            team_name: string;
            starting_score: number;
            kbc_score: number;
            is_eliminated: boolean;
            eliminated_reason: string | null;
            is_claimed: boolean;
            tab_warnings: number;
          }>;
        };
        const { data, error } = await supabase
          .from("teams")
          .update(updates)
          .eq("id", teamId)
          .select()
          .single();

        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
        return NextResponse.json({ team: data, serverTime: nowIso });
      }

      case "DELETE_TEAM": {
        if (!verifyHostPin(body.hostPin)) {
          return NextResponse.json({ error: "Invalid Host PIN" }, { status: 401 });
        }
        const { teamId } = body as { teamId: string };
        const { error } = await supabase.from("teams").delete().eq("id", teamId);
        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
        return NextResponse.json({ ok: true, serverTime: nowIso });
      }

      // -----------------------------------------------------------------------
      // PARTICIPANT: Case-Insensitive Lookup for Own Team Only
      // -----------------------------------------------------------------------
      case "FIND_TEAM": {
        const { roomId, teamName } = body as { roomId: string; teamName: string };
        const cleaned = (teamName ?? "").trim().replace(/\s+/g, " ");
        if (!roomId || !cleaned) {
          return NextResponse.json(
            { error: "Please enter your team name." },
            { status: 400 }
          );
        }

        const { data: roomTeams, error } = await supabase
          .from("teams")
          .select("id, room_id, team_name, starting_score, kbc_score, score, is_claimed")
          .eq("room_id", roomId);

        if (error) return NextResponse.json({ error: error.message }, { status: 500 });

        const targetKey = normalizeTeamName(cleaned);
        const match = (roomTeams ?? []).find(
          (t) => normalizeTeamName(t.team_name) === targetKey
        );

        if (!match) {
          return NextResponse.json(
            {
              error: `No team named "${cleaned}" found in this room. Check spelling with your Host.`,
            },
            { status: 404 }
          );
        }

        return NextResponse.json({ team: match, serverTime: nowIso });
      }

      // -----------------------------------------------------------------------
      // PARTICIPANT: Atomically Claim Pre-Registered Team
      // -----------------------------------------------------------------------
      case "CLAIM_TEAM": {
        const { teamId } = body as { teamId: string };
        if (!teamId) {
          return NextResponse.json({ error: "teamId is required" }, { status: 400 });
        }

        const { data: team, error: fetchErr } = await supabase
          .from("teams")
          .select("id, is_claimed")
          .eq("id", teamId)
          .single();

        if (fetchErr || !team) {
          return NextResponse.json({ error: "Team not found" }, { status: 404 });
        }

        const { data: updated, error } = await supabase
          .from("teams")
          .update({ is_claimed: true })
          .eq("id", teamId)
          .eq("is_claimed", false)
          .select()
          .maybeSingle();

        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
        if (!updated) {
          return NextResponse.json(
            {
              error:
                "This team is already claimed on another device. Ask the Host to click Unlock if you need to re-join.",
            },
            { status: 409 }
          );
        }

        return NextResponse.json({ team: updated, serverTime: nowIso });
      }

      // -----------------------------------------------------------------------
      // HOST: Start Game / Push Next Question
      // -----------------------------------------------------------------------
      case "NEXT_QUESTION": {
        if (!verifyHostPin(body.hostPin)) {
          return NextResponse.json({ error: "Invalid Host PIN" }, { status: 401 });
        }
        const { roomId } = body as { roomId: string };
        const { data: room, error: roomErr } = await supabase
          .from("game_rooms")
          .select("*")
          .eq("id", roomId)
          .single();

        if (roomErr || !room) {
          return NextResponse.json({ error: "Room not found" }, { status: 404 });
        }

        const { data: questions } = await supabase
          .from("questions")
          .select("id, order_index")
          .eq("set_id", room.set_id)
          .order("order_index", { ascending: true });

        const totalQuestions = questions?.length ?? 0;
        const nextIndex = room.current_q_index + 1;

        if (nextIndex > totalQuestions) {
          const { data: completedRoom, error: compErr } = await supabase
            .from("game_rooms")
            .update({
              status: "COMPLETED",
              q_started_at: null,
              paused_remaining_ms: null,
            })
            .eq("id", roomId)
            .select()
            .single();
          if (compErr) return NextResponse.json({ error: compErr.message }, { status: 500 });
          return NextResponse.json({ room: completedRoom, serverTime: nowIso });
        }

        // Reset per-question lifeline state for all teams in this room
        await supabase
          .from("teams")
          .update({
            lifelines_used_this_q: 0,
            active_lifeline: null,
            call_started_at: null,
            personal_remaining_ms: null,
            personal_timer_resumed_at: null,
          })
          .eq("room_id", roomId);

        const { data: updatedRoom, error: updErr } = await supabase
          .from("game_rooms")
          .update({
            status: "ACTIVE",
            current_q_index: nextIndex,
            q_started_at: nowIso,
            paused_remaining_ms: null,
          })
          .eq("id", roomId)
          .select()
          .single();

        if (updErr) return NextResponse.json({ error: updErr.message }, { status: 500 });
        return NextResponse.json({ room: updatedRoom, serverTime: nowIso });
      }

      // -----------------------------------------------------------------------
      // HOST: Pause / Resume Global Timer
      // -----------------------------------------------------------------------
      case "TOGGLE_PAUSE": {
        if (!verifyHostPin(body.hostPin)) {
          return NextResponse.json({ error: "Invalid Host PIN" }, { status: 401 });
        }
        const { roomId } = body as { roomId: string };
        const { data: room } = await supabase
          .from("game_rooms")
          .select("*")
          .eq("id", roomId)
          .single<GameRoom>();

        if (!room) return NextResponse.json({ error: "Room not found" }, { status: 404 });

        if (room.status === "ACTIVE") {
          const remaining = computeGlobalRemainingMs(room, nowMs);
          const { data: updated, error } = await supabase
            .from("game_rooms")
            .update({
              status: "PAUSED",
              paused_remaining_ms: remaining,
            })
            .eq("id", roomId)
            .select()
            .single();
          if (error) return NextResponse.json({ error: error.message }, { status: 500 });
          return NextResponse.json({ room: updated, serverTime: nowIso });
        }

        if (room.status === "PAUSED") {
          const durationMs = getQuestionDurationMs(room.current_q_index);
          const remaining = room.paused_remaining_ms ?? durationMs;
          const adjustedStart = new Date(nowMs - (durationMs - remaining)).toISOString();
          const { data: updated, error } = await supabase
            .from("game_rooms")
            .update({
              status: "ACTIVE",
              q_started_at: adjustedStart,
              paused_remaining_ms: null,
            })
            .eq("id", roomId)
            .select()
            .single();
          if (error) return NextResponse.json({ error: error.message }, { status: 500 });
          return NextResponse.json({ room: updated, serverTime: nowIso });
        }

        return NextResponse.json({ room, serverTime: nowIso });
      }

      // -----------------------------------------------------------------------
      // PARTICIPANT: Save / Update Selected Option (Last Selection Wins)
      // -----------------------------------------------------------------------
      case "LOCK_ANSWER": {
        const { roomId, teamId, questionId, selectedOption } = body as {
          roomId: string;
          teamId: string;
          questionId: string;
          selectedOption: OptionLetter;
        };

        if (!VALID_OPTIONS.includes(selectedOption)) {
          return NextResponse.json({ error: "Invalid option selected." }, { status: 400 });
        }

        const [{ data: room }, { data: team }, { data: existingAnswer }] = await Promise.all([
          supabase
            .from("game_rooms")
            .select("status, current_q_index, q_started_at, paused_remaining_ms")
            .eq("id", roomId)
            .single(),
          supabase
            .from("teams")
            .select("active_lifeline, personal_remaining_ms, personal_timer_resumed_at")
            .eq("id", teamId)
            .single(),
          supabase
            .from("team_answers")
            .select("hidden_options")
            .eq("team_id", teamId)
            .eq("question_id", questionId)
            .maybeSingle(),
        ]);

        if (!room || !team) {
          return NextResponse.json({ error: "Room or team not found" }, { status: 404 });
        }
        if (room.status !== "ACTIVE") {
          return NextResponse.json({ error: "Question is not currently active." }, { status: 400 });
        }

        const remaining = computeTeamRemainingMs(room, team, nowMs);
        if (remaining + NETWORK_GRACE_MS <= 0) {
          return NextResponse.json(
            { error: "Time expired! Your last selected option is final.", timeExpired: true },
            { status: 400 }
          );
        }

        const { data: saved, error } = await supabase
          .from("team_answers")
          .upsert(
            {
              room_id: roomId,
              team_id: teamId,
              question_id: questionId,
              selected_option: selectedOption,
              hidden_options: existingAnswer?.hidden_options ?? [],
              locked_at: nowIso,
            },
            { onConflict: "team_id,question_id" }
          )
          .select()
          .single();

        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
        return NextResponse.json({ answer: saved, serverTime: nowIso });
      }

      // -----------------------------------------------------------------------
      // PARTICIPANT: Timeout (No Elimination — Keep Last Selected Option)
      // -----------------------------------------------------------------------
      case "TIMEOUT_ELIMINATE": {
        return NextResponse.json({ ok: true, eliminated: false, serverTime: nowIso });
      }

      // -----------------------------------------------------------------------
      // PARTICIPANT: Use Lifeline (50-50 and Phone a Friend only)
      // -----------------------------------------------------------------------
      case "USE_LIFELINE": {
        const { roomId, teamId, questionId, lifeline } = body as {
          roomId: string;
          teamId: string;
          questionId: string;
          lifeline: string;
        };

        if (lifeline !== "5050" && lifeline !== "PHONE") {
          return NextResponse.json(
            { error: "Only 50:50 and Phone a Friend lifelines are available." },
            { status: 400 }
          );
        }

        const [{ data: room }, { data: team }, { data: question }] = await Promise.all([
          supabase.from("game_rooms").select("*").eq("id", roomId).single<GameRoom>(),
          supabase.from("teams").select("*").eq("id", teamId).single<Team>(),
          supabase.from("questions").select("*").eq("id", questionId).single<Question>(),
        ]);

        if (!room || !team || !question) {
          return NextResponse.json({ error: "Invalid room, team, or question" }, { status: 404 });
        }
        if (room.status !== "ACTIVE") {
          return NextResponse.json(
            { error: "Lifelines can only be used during an active question." },
            { status: 400 }
          );
        }

        const check = canUseLifeline(team, lifeline);
        if (!check.allowed) {
          return NextResponse.json({ error: check.reason }, { status: 400 });
        }

        if (lifeline === "5050") {
          const hiddenOptions = question.elimination_pair
            .filter((opt) => opt !== question.correct_option)
            .slice(0, 2);

          await supabase.from("team_answers").upsert(
            {
              room_id: roomId,
              team_id: teamId,
              question_id: questionId,
              selected_option: null,
              locked_at: null,
              hidden_options: hiddenOptions,
            },
            { onConflict: "team_id,question_id" }
          );

          const { data: updatedTeam, error } = await supabase
            .from("teams")
            .update({
              used_5050: true,
              lifelines_used_this_q: team.lifelines_used_this_q + 1,
            })
            .eq("id", teamId)
            .select()
            .single();

          if (error) return NextResponse.json({ error: error.message }, { status: 500 });
          return NextResponse.json({
            team: updatedTeam,
            hiddenOptions,
            serverTime: nowIso,
          });
        }

        if (lifeline === "PHONE") {
          const remaining = computeTeamRemainingMs(room, team, nowMs);
          const { data: updatedTeam, error } = await supabase
            .from("teams")
            .update({
              used_phone: true,
              lifelines_used_this_q: team.lifelines_used_this_q + 1,
              active_lifeline: "PHONE_WAITING",
              personal_remaining_ms: Math.max(1000, remaining),
              personal_timer_resumed_at: null,
              call_started_at: null,
            })
            .eq("id", teamId)
            .select()
            .single();

          if (error) return NextResponse.json({ error: error.message }, { status: 500 });
          return NextResponse.json({ team: updatedTeam, serverTime: nowIso });
        }

        return NextResponse.json({ error: "Unknown lifeline" }, { status: 400 });
      }

      // -----------------------------------------------------------------------
      // VOLUNTEER / HOST: Start 60s Phone Call Timer
      // -----------------------------------------------------------------------
      case "START_PHONE_CALL": {
        const { roomId, teamId, volunteerPin, hostPin } = body as {
          roomId: string;
          teamId: string;
          volunteerPin?: string;
          hostPin?: string;
        };

        const { data: room } = await supabase
          .from("game_rooms")
          .select("*")
          .eq("id", roomId)
          .single<GameRoom>();

        if (!room) return NextResponse.json({ error: "Room not found" }, { status: 404 });

        const isHost = hostPin ? verifyHostPin(hostPin) : false;
        const isVolunteer = volunteerPin === VOLUNTEER_PIN;
        if (!isHost && !isVolunteer) {
          return NextResponse.json({ error: "Invalid Volunteer PIN" }, { status: 401 });
        }

        const { data: updatedTeam, error } = await supabase
          .from("teams")
          .update({
            active_lifeline: "PHONE_CALLING",
            call_started_at: nowIso,
          })
          .eq("id", teamId)
          .select()
          .single();

        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
        return NextResponse.json({ team: updatedTeam, serverTime: nowIso });
      }

      // -----------------------------------------------------------------------
      // VOLUNTEER / HOST / AUTO: End 60s Phone Call & Resume Personal Timer
      // -----------------------------------------------------------------------
      case "END_PHONE_CALL": {
        const { teamId } = body as { teamId: string };
        const { data: team } = await supabase
          .from("teams")
          .select("*")
          .eq("id", teamId)
          .single<Team>();

        if (!team) return NextResponse.json({ error: "Team not found" }, { status: 404 });

        if (
          team.active_lifeline !== "PHONE_WAITING" &&
          team.active_lifeline !== "PHONE_CALLING"
        ) {
          return NextResponse.json({ team, alreadyEnded: true, serverTime: nowIso });
        }

        const { data: updatedTeam, error } = await supabase
          .from("teams")
          .update({
            active_lifeline: null,
            call_started_at: null,
            personal_timer_resumed_at: nowIso,
          })
          .eq("id", teamId)
          .select()
          .single();

        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
        return NextResponse.json({ team: updatedTeam, serverTime: nowIso });
      }

      // -----------------------------------------------------------------------
      // PARTICIPANT: Anti-Cheat Tab Switch (1st = warning, 2nd+ = -50 penalty)
      // -----------------------------------------------------------------------
      case "TAB_WARNING": {
        const { teamId } = body as { teamId: string };
        const { data, error } = await supabase.rpc("increment_tab_warnings", {
          t_id: teamId,
        });
        if (error) return NextResponse.json({ error: error.message }, { status: 500 });

        const warnings = Number(data ?? 0);
        let penaltyApplied = 0;

        if (warnings >= 2) {
          penaltyApplied = -50;
          const { error: scoreErr } = await supabase.rpc("increment_team_score", {
            t_id: teamId,
            pts: penaltyApplied,
          });
          if (scoreErr) {
            return NextResponse.json({ error: scoreErr.message }, { status: 500 });
          }
        }

        return NextResponse.json({
          tab_warnings: warnings,
          penalty_applied: penaltyApplied,
          serverTime: nowIso,
        });
      }

      // -----------------------------------------------------------------------
      // HOST: Reveal Answer & Atomically Tally Scores (Negative Marking, No Elimination)
      // -----------------------------------------------------------------------
      case "REVEAL_ANSWER": {
        if (!verifyHostPin(body.hostPin)) {
          return NextResponse.json({ error: "Invalid Host PIN" }, { status: 401 });
        }
        const { roomId } = body as { roomId: string };

        const { data: room } = await supabase
          .from("game_rooms")
          .select("*")
          .eq("id", roomId)
          .single<GameRoom>();

        if (!room) return NextResponse.json({ error: "Room not found" }, { status: 404 });
        if (room.status === "REVEALED") {
          return NextResponse.json({ room, alreadyRevealed: true, serverTime: nowIso });
        }

        const { data: questions } = await supabase
          .from("questions")
          .select("*")
          .eq("set_id", room.set_id)
          .order("order_index", { ascending: true });

        const currentQuestion = questions?.[room.current_q_index - 1] as Question | undefined;
        if (!currentQuestion) {
          return NextResponse.json({ error: "Active question not found" }, { status: 404 });
        }

        const [{ data: teams }, { data: answers }] = await Promise.all([
          supabase.from("teams").select("*").eq("room_id", roomId),
          supabase
            .from("team_answers")
            .select("*")
            .eq("room_id", roomId)
            .eq("question_id", currentQuestion.id),
        ]);

        const answerMap = new Map((answers ?? []).map((a) => [a.team_id, a]));

        for (const team of (teams ?? []) as Team[]) {
          const ans = answerMap.get(team.id);
          const selected = (ans?.selected_option ?? null) as OptionLetter | null;

          let isCorrect = false;
          let pointsAwarded = 0;

          if (selected === null) {
            isCorrect = false;
            pointsAwarded = -10;
          } else if (selected === currentQuestion.correct_option) {
            isCorrect = true;
            pointsAwarded = currentQuestion.points;
          } else {
            isCorrect = false;
            pointsAwarded = -Math.round(currentQuestion.points * 0.2);
          }

          await supabase.from("team_answers").upsert(
            {
              room_id: roomId,
              team_id: team.id,
              question_id: currentQuestion.id,
              selected_option: selected,
              is_correct: isCorrect,
              points_awarded: pointsAwarded,
              hidden_options: ans?.hidden_options ?? [],
              locked_at: ans?.locked_at ?? nowIso,
            },
            { onConflict: "team_id,question_id" }
          );

          if (pointsAwarded !== 0) {
            await supabase.rpc("increment_team_score", {
              t_id: team.id,
              pts: pointsAwarded,
            });
          }

          if (team.active_lifeline) {
            await supabase
              .from("teams")
              .update({ active_lifeline: null, call_started_at: null })
              .eq("id", team.id);
          }
        }

        const { data: updatedRoom, error: revErr } = await supabase
          .from("game_rooms")
          .update({
            status: "REVEALED",
            paused_remaining_ms: null,
          })
          .eq("id", roomId)
          .select()
          .single();

        if (revErr) return NextResponse.json({ error: revErr.message }, { status: 500 });
        return NextResponse.json({ room: updatedRoom, serverTime: nowIso });
      }

      default:
        return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Internal server error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}