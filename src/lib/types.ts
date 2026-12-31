export type RoundStatus = 'open' | 'closed' | 'revealed';

export interface Round {
  id: number;
  title: string;
  prize: string;
  photo_url: string | null;
  closes_at: string; // ISO timestamp
  status: RoundStatus;
  revealed_count: number | null;
  winner_guess_id: number | null;
  created_at: string;
}

export interface BoardEntry {
  number: number;
  first_name: string;
  is_winner: boolean;
}

export interface PastRound {
  round_id: number;
  title: string;
  prize: string;
  photo_url: string | null;
  revealed_count: number;
  closes_at: string;
  winner_first_name: string | null;
  winner_number: number | null;
  entries: number;
}

export interface AdminGuess {
  id: number;
  number: number;
  first_name: string;
  email: string;
  created_at: string;
}

export type ReserveCode =
  | 'number_taken'
  | 'email_used'
  | 'round_closed'
  | 'round_not_found'
  | 'invalid_input'
  | 'captcha_failed'
  | 'rate_limited'
  | 'server_error';

export type ReserveResult =
  | { ok: true; number: number }
  | { ok: false; code: ReserveCode };