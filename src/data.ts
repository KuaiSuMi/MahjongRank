import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { calculateResults } from "./scoring";
import type {
  AppSnapshot,
  GameRecord,
  GameSeat,
  LoginInput,
  PlayerProfile,
  RegisterInput,
  ScoreInput,
} from "./types";

interface DataProvider {
  mode: AppSnapshot["mode"];
  load(): Promise<AppSnapshot>;
  register(input: RegisterInput): Promise<AppSnapshot>;
  login(input: LoginInput): Promise<AppSnapshot>;
  logout(): Promise<AppSnapshot>;
  createGame(currentUser: PlayerProfile): Promise<AppSnapshot>;
  joinGame(currentUser: PlayerProfile, code: string): Promise<AppSnapshot>;
  closeGame(currentUser: PlayerProfile, gameId: string): Promise<AppSnapshot>;
  submitGame(currentUser: PlayerProfile, gameId: string, scores: ScoreInput[]): Promise<AppSnapshot>;
  correctGame(currentUser: PlayerProfile, gameId: string, scores: ScoreInput[], note: string): Promise<AppSnapshot>;
}

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

const seatNames = ["東", "南", "西", "北"];

const nowIso = () => new Date().toISOString();

const normalizeCode = (code: string) => code.trim().toUpperCase();

const normalizeNickname = (nickname: string) => nickname.trim().replace(/\s+/g, " ");

const usernameKey = (nickname: string) => normalizeNickname(nickname).toLocaleLowerCase();

function assertNickname(nickname: string) {
  const displayName = normalizeNickname(nickname);
  if (displayName.length < 2 || displayName.length > 16) {
    throw new Error("昵称长度需要为 2-16 个字符。");
  }

  return displayName;
}

function assertRegisterInput(input: RegisterInput) {
  const displayName = assertNickname(input.nickname);
  if (input.password.length < 6) {
    throw new Error("密码至少需要 6 位。");
  }

  if (input.password !== input.confirmPassword) {
    throw new Error("两次输入的密码不一致。");
  }

  return {
    displayName,
    username: usernameKey(displayName),
  };
}

const createCode = () => {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from({ length: 6 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("");
};

const createId = () => {
  if (crypto.randomUUID) {
    return crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
};

async function digestPassword(password: string) {
  const data = new TextEncoder().encode(password);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash))
    .map((item) => item.toString(16).padStart(2, "0"))
    .join("");
}

async function authEmailForUsername(username: string) {
  const hash = await digestPassword(`riichi-rank:${username}`);
  return `u-${hash.slice(0, 32)}@riichi-rank.local`;
}

class LocalProvider implements DataProvider {
  mode: AppSnapshot["mode"] = "local";
  private key = "riichi-rank-system:v1";

  async load(): Promise<AppSnapshot> {
    return this.snapshot();
  }

  async register(input: RegisterInput): Promise<AppSnapshot> {
    const state = this.readState();
    const { displayName, username } = assertRegisterInput(input);

    if (state.users.some((user) => user.username === username)) {
      throw new Error("这个昵称已经注册。");
    }

    const user: LocalUser = {
      id: createId(),
      username,
      displayName,
      role: state.users.length === 0 ? "admin" : "player",
      danPoints: 0,
      createdAt: nowIso(),
      passwordHash: await digestPassword(input.password),
    };

    state.users.push(user);
    state.currentUserId = user.id;
    this.writeState(state);
    return this.snapshot();
  }

  async login(input: LoginInput): Promise<AppSnapshot> {
    const state = this.readState();
    const username = usernameKey(input.nickname);
    const passwordHash = await digestPassword(input.password);
    const user = state.users.find((item) => item.username === username && item.passwordHash === passwordHash);

    if (!user) {
      throw new Error("昵称或密码不正确。");
    }

    state.currentUserId = user.id;
    this.writeState(state);
    return this.snapshot();
  }

  async logout(): Promise<AppSnapshot> {
    const state = this.readState();
    state.currentUserId = null;
    this.writeState(state);
    return this.snapshot();
  }

  async createGame(currentUser: PlayerProfile): Promise<AppSnapshot> {
    const state = this.readState();
    if (hasOpenSeat(state.games, currentUser.id)) {
      throw new Error("你已经在一桌进行中的对局里，结束或关桌后才能开新桌。");
    }

    let code = createCode();
    while (state.games.some((game) => game.code === code)) {
      code = createCode();
    }

    const game: GameRecord = {
      id: createId(),
      code,
      ownerId: currentUser.id,
      ownerName: currentUser.displayName,
      status: "open",
      seats: [
        {
          seat: 0,
          playerId: currentUser.id,
          playerName: currentUser.displayName,
        },
      ],
      createdAt: nowIso(),
    };

    state.games.unshift(game);
    this.writeState(state);
    return this.snapshot();
  }

  async joinGame(currentUser: PlayerProfile, code: string): Promise<AppSnapshot> {
    const state = this.readState();
    const game = state.games.find((item) => item.code === normalizeCode(code) && item.status === "open");

    if (!game) {
      throw new Error("没有找到可加入的对局。");
    }

    if (game.seats.some((seat) => seat.playerId === currentUser.id)) {
      throw new Error("你已经在这桌了。");
    }

    if (hasOpenSeat(state.games, currentUser.id)) {
      throw new Error("你已经在一桌进行中的对局里，不能同时加入另一桌。");
    }

    if (game.seats.length >= 4) {
      throw new Error("这桌已经满员。");
    }

    const takenSeats = new Set(game.seats.map((seat) => seat.seat));
    const seat = [0, 1, 2, 3].find((item) => !takenSeats.has(item)) ?? game.seats.length;
    game.seats.push({
      seat,
      playerId: currentUser.id,
      playerName: currentUser.displayName,
    });
    game.seats.sort((a, b) => a.seat - b.seat);
    this.writeState(state);
    return this.snapshot();
  }

  async closeGame(currentUser: PlayerProfile, gameId: string): Promise<AppSnapshot> {
    const state = this.readState();
    const game = state.games.find((item) => item.id === gameId);

    if (!game || game.status !== "open") {
      throw new Error("只能关闭进行中的桌。");
    }

    if (game.ownerId !== currentUser.id && currentUser.role !== "admin") {
      throw new Error("只有桌主或管理员可以关桌。");
    }

    game.status = "closed";
    this.writeState(state);
    return this.snapshot();
  }

  async submitGame(currentUser: PlayerProfile, gameId: string, scores: ScoreInput[]): Promise<AppSnapshot> {
    const state = this.readState();
    const game = state.games.find((item) => item.id === gameId);

    if (!game || game.status !== "open") {
      throw new Error("这桌已经不可提交。");
    }

    if (game.ownerId !== currentUser.id) {
      throw new Error("只有桌主可以提交成绩。");
    }

    const results = calculateResults(game.seats, scores);
    game.seats = results;
    game.status = "submitted";
    game.submittedAt = nowIso();
    applyDeltas(state.users, results, 1);
    this.writeState(state);
    return this.snapshot();
  }

  async correctGame(currentUser: PlayerProfile, gameId: string, scores: ScoreInput[], note: string): Promise<AppSnapshot> {
    if (currentUser.role !== "admin") {
      throw new Error("只有管理员可以修正录分。");
    }

    const state = this.readState();
    const game = state.games.find((item) => item.id === gameId);

    if (!game || game.status !== "submitted") {
      throw new Error("只能修正已提交的对局。");
    }

    applyDeltas(state.users, game.seats, -1);
    const results = calculateResults(game.seats, scores);
    applyDeltas(state.users, results, 1);
    game.seats = results;
    game.correctionNote = note.trim();
    game.submittedAt = nowIso();
    this.writeState(state);
    return this.snapshot();
  }

  private snapshot(): AppSnapshot {
    const state = this.readState();
    const currentUser = state.users.find((user) => user.id === state.currentUserId) ?? null;
    const users = state.users
      .map(stripPassword)
      .sort((a, b) => b.danPoints - a.danPoints || a.createdAt.localeCompare(b.createdAt));
    const games = state.games.map((game) => ({ ...game, seats: [...game.seats].sort((a, b) => a.seat - b.seat) }));

    return {
      currentUser: currentUser ? stripPassword(currentUser) : null,
      users,
      games,
      mode: this.mode,
    };
  }

  private readState(): LocalState {
    const raw = localStorage.getItem(this.key);
    if (!raw) {
      return {
        currentUserId: null,
        users: [],
        games: [],
      };
    }

    const state = JSON.parse(raw) as LocalState;
    state.users = state.users.map((user) => ({
      ...user,
      displayName: normalizeNickname(user.displayName),
      username: user.username ?? usernameKey(user.displayName),
    }));
    return state;
  }

  private writeState(state: LocalState) {
    localStorage.setItem(this.key, JSON.stringify(state));
  }
}

class SupabaseProvider implements DataProvider {
  mode: AppSnapshot["mode"] = "supabase";
  private client: SupabaseClient;

  constructor(url: string, anonKey: string) {
    this.client = createClient(url, anonKey);
  }

  async load(): Promise<AppSnapshot> {
    const {
      data: { user },
    } = await this.client.auth.getUser();
    const currentUser = user
      ? await this.ensureProfile(
          user.id,
          user.email ?? "",
          user.user_metadata?.display_name,
          user.user_metadata?.username,
        )
      : null;
    return this.snapshot(currentUser);
  }

  async register(input: RegisterInput): Promise<AppSnapshot> {
    const { displayName, username } = assertRegisterInput(input);
    const email = await authEmailForUsername(username);
    const { data, error } = await this.client.auth.signUp({
      email,
      password: input.password,
      options: {
        data: {
          display_name: displayName,
          username,
        },
      },
    });

    if (error) {
      throw new Error(error.message.includes("registered") ? "这个昵称已经注册。" : error.message);
    }

    if (!data.user) {
      throw new Error("注册失败。");
    }

    const currentUser = await this.ensureProfile(data.user.id, data.user.email ?? email, displayName, username);
    return this.snapshot(currentUser);
  }

  async login(input: LoginInput): Promise<AppSnapshot> {
    const username = usernameKey(input.nickname);
    const email = await authEmailForUsername(username);
    const { data, error } = await this.client.auth.signInWithPassword({
      email,
      password: input.password,
    });

    if (error || !data.user) {
      throw new Error(error ? "昵称或密码不正确。" : "登录失败。");
    }

    const currentUser = await this.ensureProfile(
      data.user.id,
      data.user.email ?? email,
      data.user.user_metadata?.display_name ?? input.nickname,
      data.user.user_metadata?.username ?? username,
    );
    return this.snapshot(currentUser);
  }

  async logout(): Promise<AppSnapshot> {
    await this.client.auth.signOut();
    return this.snapshot(null);
  }

  async createGame(currentUser: PlayerProfile): Promise<AppSnapshot> {
    let code = createCode();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const { data: existing } = await this.client.from("games").select("id").eq("code", code).maybeSingle();
      if (!existing) {
        break;
      }
      code = createCode();
    }

    const { error } = await this.client.rpc("create_game", {
      p_code: code,
    });

    if (error) {
      throw new Error(error.message.includes("active game") ? "你已经在一桌进行中的对局里，结束或关桌后才能开新桌。" : error.message);
    }

    return this.load();
  }

  async joinGame(currentUser: PlayerProfile, code: string): Promise<AppSnapshot> {
    const { data: game, error: gameError } = await this.client
      .from("games")
      .select("id, code")
      .eq("code", normalizeCode(code))
      .eq("status", "open")
      .maybeSingle();

    if (gameError || !game) {
      throw new Error("没有找到可加入的对局。");
    }

    const { error } = await this.client.rpc("join_game", {
      p_game_id: game.id,
    });

    if (error) {
      const message = error.message.includes("already in this game")
        ? "你已经在这桌了。"
        : error.message.includes("active game")
          ? "你已经在一桌进行中的对局里，不能同时加入另一桌。"
          : error.message.includes("full")
            ? "这桌已经满员。"
            : error.message;
      throw new Error(message);
    }

    return this.load();
  }

  async closeGame(currentUser: PlayerProfile, gameId: string): Promise<AppSnapshot> {
    const { error } = await this.client.rpc("close_game", {
      p_game_id: gameId,
    });

    if (error) {
      const message = error.message.includes("only owner")
        ? "只有桌主或管理员可以关桌。"
        : error.message.includes("only open")
          ? "只能关闭进行中的桌。"
          : error.message;
      throw new Error(message);
    }

    return this.load();
  }

  async submitGame(currentUser: PlayerProfile, gameId: string, scores: ScoreInput[]): Promise<AppSnapshot> {
    const game = await this.loadGame(gameId);
    if (game.ownerId !== currentUser.id) {
      throw new Error("只有桌主可以提交成绩。");
    }

    const results = calculateResults(game.seats, scores);
    const { error } = await this.client.rpc("submit_game", {
      p_game_id: gameId,
      p_results: results.map(toRpcResult),
    });

    if (error) {
      throw new Error(error.message);
    }

    return this.load();
  }

  async correctGame(currentUser: PlayerProfile, gameId: string, scores: ScoreInput[], note: string): Promise<AppSnapshot> {
    if (currentUser.role !== "admin") {
      throw new Error("只有管理员可以修正录分。");
    }

    const game = await this.loadGame(gameId);
    const results = calculateResults(game.seats, scores);
    const { error } = await this.client.rpc("correct_game", {
      p_game_id: gameId,
      p_results: results.map(toRpcResult),
      p_note: note.trim(),
    });

    if (error) {
      throw new Error(error.message);
    }

    return this.load();
  }

  private async snapshot(currentUser: PlayerProfile | null): Promise<AppSnapshot> {
    const [{ data: profiles, error: profileError }, { data: games, error: gameError }, { data: seats, error: seatError }] =
      await Promise.all([
        this.client.from("profiles").select("*").order("dan_points", { ascending: false }),
        this.client.from("games").select("*, owner:profiles!games_owner_id_fkey(display_name)").order("created_at", { ascending: false }),
        this.client.from("game_players").select("*").order("seat", { ascending: true }),
      ]);

    if (profileError || gameError || seatError) {
      throw new Error(profileError?.message ?? gameError?.message ?? seatError?.message ?? "读取数据失败。");
    }

    const users = (profiles ?? []).map(mapProfile);
    const gameSeats = new Map<string, GameSeat[]>();
    (seats ?? []).forEach((seat) => {
      const nextSeat: GameSeat = {
        seat: seat.seat,
        playerId: seat.profile_id,
        playerName: seat.display_name,
        finalScore: seat.final_score ?? undefined,
        placement: seat.placement ?? undefined,
        pt: seat.pt ?? undefined,
        danDelta: seat.dan_delta ?? undefined,
      };
      gameSeats.set(seat.game_id, [...(gameSeats.get(seat.game_id) ?? []), nextSeat]);
    });

    return {
      currentUser,
      users,
      games: (games ?? []).map((game) => ({
        id: game.id,
        code: game.code,
        ownerId: game.owner_id,
        ownerName: game.owner?.display_name ?? "桌主",
        status: game.status,
        seats: (gameSeats.get(game.id) ?? []).sort((a, b) => a.seat - b.seat),
        createdAt: game.created_at,
        submittedAt: game.submitted_at ?? undefined,
        correctionNote: game.correction_note ?? undefined,
      })),
      mode: this.mode,
    };
  }

  private async ensureProfile(id: string, email: string, displayName?: string, username?: string): Promise<PlayerProfile> {
    const { data: existing, error: lookupError } = await this.client.from("profiles").select("*").eq("id", id).maybeSingle();
    if (lookupError) {
      throw new Error(lookupError.message);
    }

    if (existing) {
      return mapProfile(existing);
    }

    const { data, error } = await this.client
      .from("profiles")
      .insert({
        id,
        email: email.trim().toLowerCase(),
        username: username ? usernameKey(username) : usernameKey(displayName ?? email.split("@")[0]),
        display_name: displayName ? normalizeNickname(displayName) : email.split("@")[0],
      })
      .select("*")
      .single();

    if (error || !data) {
      throw new Error(error?.message ?? "创建玩家资料失败。");
    }

    return mapProfile(data);
  }

  private async loadGame(gameId: string): Promise<GameRecord> {
    const [{ data: game, error: gameError }, { data: seats, error: seatsError }] = await Promise.all([
      this.client.from("games").select("*, owner:profiles!games_owner_id_fkey(display_name)").eq("id", gameId).single(),
      this.client.from("game_players").select("*").eq("game_id", gameId).order("seat", { ascending: true }),
    ]);

    if (gameError || seatsError || !game) {
      throw new Error(gameError?.message ?? seatsError?.message ?? "读取对局失败。");
    }

    return {
      id: game.id,
      code: game.code,
      ownerId: game.owner_id,
      ownerName: game.owner?.display_name ?? "桌主",
      status: game.status,
      createdAt: game.created_at,
      submittedAt: game.submitted_at ?? undefined,
      correctionNote: game.correction_note ?? undefined,
      seats: (seats ?? []).map((seat) => ({
        seat: seat.seat,
        playerId: seat.profile_id,
        playerName: seat.display_name,
        finalScore: seat.final_score ?? undefined,
        placement: seat.placement ?? undefined,
        pt: seat.pt ?? undefined,
        danDelta: seat.dan_delta ?? undefined,
      })),
    };
  }
}

type LocalUser = PlayerProfile & {
  passwordHash: string;
};

interface LocalState {
  currentUserId: string | null;
  users: LocalUser[];
  games: GameRecord[];
}

function stripPassword(user: PlayerProfile & { passwordHash?: string }): PlayerProfile {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    danPoints: user.danPoints,
    createdAt: user.createdAt,
  };
}

function applyDeltas(users: Array<PlayerProfile | (PlayerProfile & { passwordHash: string })>, seats: GameSeat[], direction: 1 | -1) {
  seats.forEach((seat) => {
    const user = users.find((item) => item.id === seat.playerId);
    if (user) {
      user.danPoints += (seat.danDelta ?? 0) * direction;
    }
  });
}

function hasOpenSeat(games: GameRecord[], playerId: string) {
  return games.some((game) => game.status === "open" && game.seats.some((seat) => seat.playerId === playerId));
}

function mapProfile(row: Record<string, any>): PlayerProfile {
  return {
    id: row.id,
    username: row.username ?? usernameKey(row.display_name ?? row.email ?? row.id),
    displayName: row.display_name,
    role: row.role,
    danPoints: row.dan_points,
    createdAt: row.created_at,
  };
}

function toRpcResult(seat: GameSeat) {
  return {
    profile_id: seat.playerId,
    final_score: seat.finalScore,
    placement: seat.placement,
    pt: seat.pt,
    dan_delta: seat.danDelta,
  };
}

export const dataProvider: DataProvider =
  SUPABASE_URL && SUPABASE_ANON_KEY ? new SupabaseProvider(SUPABASE_URL, SUPABASE_ANON_KEY) : new LocalProvider();

export { seatNames };
