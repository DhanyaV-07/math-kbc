import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import {
  canUseLifeline,
  computeGlobalRemainingMs,
  computeTeamRemainingMs,
  evaluateAnswer,
  generateRoomCode,
  generateVolunteerPin,
  NETWORK_GRACE_MS,
  QUESTION_DURATION_MS,
} from "@/lib/game-engine/rules";
import type { GameRoom, OptionLetter, Question, Team } from "@/lib/types";
export const dynamic = "force-dynamic";
export async function GET() {
  return NextResponse.json({ serverTime: new Date().toISOString() });
}

function verifyHostPin(pin?: string): boolean {
  const expected = process.env.NEXT_PUBLIC_HOST_PIN || "2026";
  return pin === expected;
}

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
      // HOST: Add / Bulk Import / Update / Delete Teams in Roster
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

        const payload = teams.map((t) => ({
          room_id: roomId,
          team_name: t.team_name.trim(),
          starting_score: Number.isFinite(t.starting_score) ? t.starting_score : 0,
        }));

        const { data, error } = await supabase
          .from("teams")
          .upsert(payload, { onConflict: "room_id,team_name" })
          .select();

        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
        return NextResponse.json({ teams: data, serverTime: nowIso });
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
      // PARTICIPANT: Claim Pre-Registered Team
      // -----------------------------------------------------------------------
      case "CLAIM_TEAM": {
        const { teamId, forceReconnect } = body as {
          teamId: string;
          forceReconnect?: boolean;
        };
        const { data: team, error: fetchErr } = await supabase
          .from("teams")
          .select("*")
          .eq("id", teamId)
          .single();

        if (fetchErr || !team) {
          return NextResponse.json({ error: "Team not found" }, { status: 404 });
        }
        if (team.is_claimed && !forceReconnect) {
          return NextResponse.json(
            { error: "This team is already claimed on another device." },
            { status: 409 }
          );
        }

        const { data: updated, error } = await supabase
          .from("teams")
          .update({ is_claimed: true })
          .eq("id", teamId)
          .select()
          .single();

        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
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
          const remaining = room.paused_remaining_ms ?? QUESTION_DURATION_MS;
          const adjustedStart = new Date(nowMs - (QUESTION_DURATION_MS - remaining)).toISOString();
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
      // PARTICIPANT: Lock Answer (Server-Timestamp Validated)
      // -----------------------------------------------------------------------
      case "LOCK_ANSWER": {
        const { roomId, teamId, questionId, selectedOption } = body as {
          roomId: string;
          teamId: string;
          questionId: string;
          selectedOption: OptionLetter;
        };

        const [{ data: room }, { data: team }] = await Promise.all([
          supabase.from("game_rooms").select("*").eq("id", roomId).single<GameRoom>(),
          supabase.from("teams").select("*").eq("id", teamId).single<Team>(),
        ]);

        if (!room || !team) {
          return NextResponse.json({ error: "Room or team not found" }, { status: 404 });
        }
        if (room.status !== "ACTIVE") {
          return NextResponse.json({ error: "Question is not currently active." }, { status: 400 });
        }
        if (team.is_eliminated) {
          return NextResponse.json({ error: "Your team has been eliminated." }, { status: 403 });
        }

        const remaining = computeTeamRemainingMs(room, team, nowMs);
        if (remaining + NETWORK_GRACE_MS <= 0) {
          // Expired — auto-eliminate
          await supabase
            .from("teams")
            .update({
              is_eliminated: true,
              eliminated_reason: "Timed out without locking an answer",
              active_lifeline: null,
            })
            .eq("id", teamId);
          return NextResponse.json(
            { error: "Time expired! Team eliminated.", eliminated: true },
            { status: 400 }
          );
        }

        const { data: existingAnswer } = await supabase
          .from("team_answers")
          .select("*")
          .eq("team_id", teamId)
          .eq("question_id", questionId)
          .maybeSingle();

        if (existingAnswer?.locked_at) {
          return NextResponse.json({ answer: existingAnswer, serverTime: nowIso });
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

        // Clear any active lifeline badge once locked
        if (team.active_lifeline) {
          await supabase
            .from("teams")
            .update({ active_lifeline: null, call_started_at: null })
            .eq("id", teamId);
        }

        return NextResponse.json({ answer: saved, serverTime: nowIso });
      }

      // -----------------------------------------------------------------------
      // PARTICIPANT: Auto-Lock Empty & Eliminate on 30s Timeout
      // -----------------------------------------------------------------------
      case "TIMEOUT_ELIMINATE": {
        const { roomId, teamId, questionId } = body as {
          roomId: string;
          teamId: string;
          questionId: string;
        };

        const [{ data: room }, { data: team }, { data: existingAnswer }] = await Promise.all([
          supabase.from("game_rooms").select("*").eq("id", roomId).single<GameRoom>(),
          supabase.from("teams").select("*").eq("id", teamId).single<Team>(),
          supabase
            .from("team_answers")
            .select("*")
            .eq("team_id", teamId)
            .eq("question_id", questionId)
            .maybeSingle(),
        ]);

        if (!room || !team || room.status !== "ACTIVE" || team.is_eliminated) {
          return NextResponse.json({ ok: true, serverTime: nowIso });
        }
        if (existingAnswer?.locked_at && existingAnswer.selected_option) {
          return NextResponse.json({ ok: true, alreadyLocked: true, serverTime: nowIso });
        }
        if (
          team.active_lifeline === "PHONE_WAITING" ||
          team.active_lifeline === "PHONE_CALLING"
        ) {
          return NextResponse.json({ ok: true, frozen: true, serverTime: nowIso });
        }

        const remaining = computeTeamRemainingMs(room, team, nowMs);
        if (remaining > 1000) {
          return NextResponse.json({ ok: false, remainingMs: remaining, serverTime: nowIso });
        }

        await supabase.from("team_answers").upsert(
          {
            room_id: roomId,
            team_id: teamId,
            question_id: questionId,
            selected_option: null,
            is_correct: false,
            points_awarded: 0,
            hidden_options: existingAnswer?.hidden_options ?? [],
            locked_at: nowIso,
          },
          { onConflict: "team_id,question_id" }
        );

        const { data: updatedTeam } = await supabase
          .from("teams")
          .update({
            is_eliminated: true,
            eliminated_reason: "Timed out without locking an answer",
            active_lifeline: null,
          })
          .eq("id", teamId)
          .select()
          .single();

        return NextResponse.json({ team: updatedTeam, eliminated: true, serverTime: nowIso });
      }

      // -----------------------------------------------------------------------
      // PARTICIPANT: Use Lifeline (50-50, Phone a Friend, Ask AI)
      // -----------------------------------------------------------------------
      case "USE_LIFELINE": {
        const { roomId, teamId, questionId, lifeline } = body as {
          roomId: string;
          teamId: string;
          questionId: string;
          lifeline: "5050" | "PHONE" | "AI";
        };

        const [{ data: room }, { data: team }, { data: question }] = await Promise.all([
          supabase.from("game_rooms").select("*").eq("id", roomId).single<GameRoom>(),
          supabase.from("teams").select("*").eq("id", teamId).single<Team>(),
          supabase.from("questions").select("*").eq("id", questionId).single<Question>(),
        ]);

        if (!room || !team || !question) {
          return NextResponse.json({ error: "Invalid room, team, or question" }, { status: 404 });
        }
        if (room.status !== "ACTIVE") {
          return NextResponse.json({ error: "Lifelines can only be used during an active question." }, { status: 400 });
        }

        const check = canUseLifeline(team, lifeline);
        if (!check.allowed) {
          return NextResponse.json({ error: check.reason }, { status: 400 });
        }

        if (lifeline === "5050") {
          const hiddenOptions = question.elimination_pair.filter(
            (opt) => opt !== question.correct_option
          ).slice(0, 2);

          await supabase.from("team_answers").upsert(
            {
              room_id: roomId,
              team_id: teamId,
              question_id: questionId,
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

        if (lifeline === "AI") {
          const { data: updatedTeam, error } = await supabase
            .from("teams")
            .update({
              used_ai: true,
              lifelines_used_this_q: team.lifelines_used_this_q + 1,
              active_lifeline: "ASK_AI",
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
        const isVolunteer = volunteerPin === room.volunteer_pin;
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
      // PARTICIPANT: Report Anti-Cheat Tab Switch
      // -----------------------------------------------------------------------
      case "TAB_WARNING": {
        const { teamId } = body as { teamId: string };
        const { data, error } = await supabase.rpc("increment_tab_warnings", {
          t_id: teamId,
        });
        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
        return NextResponse.json({ tab_warnings: data, serverTime: nowIso });
      }

      // -----------------------------------------------------------------------
      // HOST: Reveal Answer & Atomically Tally Scores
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
          if (team.is_eliminated) continue;
          const ans = answerMap.get(team.id);
          const selected = (ans?.selected_option ?? null) as OptionLetter | null;
          const result = evaluateAnswer(
            selected,
            currentQuestion.correct_option,
            currentQuestion.points
          );

          await supabase.from("team_answers").upsert(
            {
              room_id: roomId,
              team_id: team.id,
              question_id: currentQuestion.id,
              selected_option: selected,
              is_correct: result.isCorrect,
              points_awarded: result.pointsAwarded,
              hidden_options: ans?.hidden_options ?? [],
              locked_at: ans?.locked_at ?? nowIso,
            },
            { onConflict: "team_id,question_id" }
          );

          if (result.pointsAwarded > 0) {
            await supabase.rpc("increment_team_score", {
              t_id: team.id,
              pts: result.pointsAwarded,
            });
          }

          if (result.shouldEliminate) {
            await supabase
              .from("teams")
              .update({
                is_eliminated: true,
                eliminated_reason: "Timed out without locking an answer",
                active_lifeline: null,
                call_started_at: null,
              })
              .eq("id", team.id);
          } else if (team.active_lifeline) {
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
