export type OptionLetter = "A" | "B" | "C" | "D";

export type RoomStatus = "LOBBY" | "ACTIVE" | "PAUSED" | "REVEALED" | "COMPLETED";

export type ActiveLifeline = "PHONE_WAITING" | "PHONE_CALLING" | "ASK_AI" | null;

export interface QuestionSet {
  id: string;
  title: string;
  description: string;
  created_at: string;
}

export interface Question {
  id: string;
  set_id: string;
  order_index: number;
  question_text: string;
  image_url: string | null;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  correct_option: OptionLetter;
  elimination_pair: OptionLetter[];
  points: number;
}

export interface GameRoom {
  id: string;
  room_code: string;
  set_id: string;
  volunteer_pin: string;
  status: RoomStatus;
  current_q_index: number;
  q_started_at: string | null;
  paused_remaining_ms: number | null;
  created_at: string;
}

export interface Team {
  id: string;
  room_id: string;
  team_name: string;
  starting_score: number;
  kbc_score: number;
  score: number;
  is_claimed: boolean;
  is_eliminated: boolean;
  eliminated_reason: string | null;
  used_5050: boolean;
  used_phone: boolean;
  used_ai: boolean;
  lifelines_used_this_q: number;
  active_lifeline: ActiveLifeline;
  call_started_at: string | null;
  personal_remaining_ms: number | null;
  personal_timer_resumed_at: string | null;
  tab_warnings: number;
  created_at: string;
}

export interface TeamAnswer {
  id: string;
  room_id: string;
  team_id: string;
  question_id: string;
  selected_option: OptionLetter | null;
  is_correct: boolean;
  points_awarded: number;
  hidden_options: OptionLetter[];
  locked_at: string | null;
}
