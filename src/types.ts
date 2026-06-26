export type UserRole = "player" | "admin";

export interface PlayerProfile {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  danPoints: number;
  createdAt: string;
}

export type GameStatus = "open" | "submitted" | "closed";

export interface GameSeat {
  seat: number;
  playerId: string;
  playerName: string;
  finalScore?: number;
  placement?: number;
  pt?: number;
  danDelta?: number;
}

export interface GameRecord {
  id: string;
  code: string;
  ownerId: string;
  ownerName: string;
  status: GameStatus;
  seats: GameSeat[];
  createdAt: string;
  submittedAt?: string;
  correctionNote?: string;
}

export interface AppSnapshot {
  currentUser: PlayerProfile | null;
  users: PlayerProfile[];
  games: GameRecord[];
  mode: "local" | "supabase";
}

export interface RegisterInput {
  nickname: string;
  password: string;
  confirmPassword: string;
}

export interface LoginInput {
  nickname: string;
  password: string;
}

export interface ScoreInput {
  playerId: string;
  seat: number;
  score: number;
}
