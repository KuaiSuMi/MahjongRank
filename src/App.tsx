import {
  Check,
  CirclePlus,
  ClipboardEdit,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Swords,
  Trophy,
  Users,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { dataProvider, seatNames } from "./data";
import {
  DAN_POINT_MULTIPLIER,
  calculateResults,
  formatDan,
  formatPt,
  validateScores,
} from "./scoring";
import type { AppSnapshot, GameRecord, GameSeat, LoginInput, PlayerProfile, RegisterInput, ScoreInput } from "./types";

const emptySnapshot: AppSnapshot = {
  currentUser: null,
  users: [],
  games: [],
  mode: dataProvider.mode,
};

type AuthMode = "login" | "register";

interface PendingSubmit {
  game: GameRecord;
  scores: ScoreInput[];
  results: GameSeat[];
  note?: string;
  adminCorrection?: boolean;
}

function App() {
  const [snapshot, setSnapshot] = useState<AppSnapshot>(emptySnapshot);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [activeGameId, setActiveGameId] = useState<string | null>(null);
  const [pendingSubmit, setPendingSubmit] = useState<PendingSubmit | null>(null);

  useEffect(() => {
    void refresh();
  }, []);

  const refresh = async () => {
    try {
      setLoading(true);
      setSnapshot(await dataProvider.load());
    } catch (error) {
      setNotice(getErrorMessage(error));
    } finally {
      setLoading(false);
    }
  };

  const runAction = async (action: () => Promise<AppSnapshot>, success: string) => {
    try {
      setBusy(true);
      const next = await action();
      setSnapshot(next);
      setNotice(success);
      return next;
    } catch (error) {
      setNotice(getErrorMessage(error));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const createAndSelectGame = async () => {
    if (!currentUser) {
      return;
    }

    const next = await runAction(() => dataProvider.createGame(currentUser), "开桌成功。");
    const createdGame = next?.games.find(
      (game) => game.status === "open" && game.ownerId === currentUser.id && game.seats.some((seat) => seat.playerId === currentUser.id),
    );
    if (createdGame) {
      setActiveGameId(createdGame.id);
    }
  };

  const joinAndSelectGame = async (code: string) => {
    if (!currentUser) {
      return;
    }

    const next = await runAction(() => dataProvider.joinGame(currentUser, code), "加入成功。");
    const joinedGame = next?.games.find((game) => game.code === code.trim().toUpperCase());
    if (joinedGame) {
      setActiveGameId(joinedGame.id);
    }
  };

  const closeAndSelectNextGame = async (gameToClose: GameRecord) => {
    if (!currentUser) {
      return;
    }

    const next = await runAction(() => dataProvider.closeGame(currentUser, gameToClose.id), "已关桌。");
    const nextVisibleGame = next?.games.find((game) => game.status !== "closed" && game.id !== gameToClose.id) ?? null;
    setActiveGameId(nextVisibleGame?.id ?? null);
  };

  const currentUser = snapshot.currentUser;
  const visibleGames = snapshot.games.filter((game) => game.status !== "closed");
  const openGames = visibleGames.filter((game) => game.status === "open");
  const selectedGame = visibleGames.find((game) => game.id === activeGameId) ?? openGames[0] ?? visibleGames[0] ?? null;

  useEffect(() => {
    if (!activeGameId && selectedGame) {
      setActiveGameId(selectedGame.id);
    }
  }, [activeGameId, selectedGame]);

  if (loading) {
    return (
      <main className="shell center-shell">
        <div className="loader" />
      </main>
    );
  }

  if (!currentUser) {
    return (
      <main className="auth-shell">
        <AuthPanel
          mode={snapshot.mode}
          busy={busy}
          notice={notice}
          onLogin={(input) => runAction(() => dataProvider.login(input), "登录成功。")}
          onRegister={(input) => runAction(() => dataProvider.register(input), "注册成功。")}
        />
      </main>
    );
  }

  return (
    <main className="shell">
      <header className="topbar">
        <div>
          <div className="brandline">
            <Swords aria-hidden="true" size={22} />
            <span>日麻段位录分系统</span>
          </div>
          <p>{snapshot.mode === "supabase" ? "Supabase 联机模式" : "本地演示模式"}</p>
        </div>
        <div className="userbar">
          <span className="rank-pill">{currentUser.role === "admin" ? "管理员" : "玩家"}</span>
          <strong>{currentUser.displayName}</strong>
          <button type="button" className="icon-button" onClick={() => void refresh()} title="刷新">
            <RefreshCw size={18} />
          </button>
          <button
            type="button"
            className="icon-button"
            onClick={() => runAction(() => dataProvider.logout(), "已退出。")}
            title="退出登录"
          >
            <LogOut size={18} />
          </button>
        </div>
      </header>

      {notice && (
        <div className="notice" role="status">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice("")} title="关闭">
            <X size={16} />
          </button>
        </div>
      )}

      <section className="stat-grid">
        <Stat label="我的段位分" value={currentUser.danPoints.toLocaleString("zh-CN")} icon={<Trophy size={20} />} />
        <Stat label="当前排名" value={`第 ${getRank(snapshot.users, currentUser.id)} 位`} icon={<Users size={20} />} />
        <Stat label="已录对局" value={`${snapshot.games.filter((game) => game.status === "submitted").length} 局`} icon={<ClipboardEdit size={20} />} />
        <Stat label="换算" value={`1pt = ${DAN_POINT_MULTIPLIER}分`} icon={<ShieldCheck size={20} />} />
      </section>

      <section className="action-row">
        <button
          type="button"
          className="primary-action"
          disabled={busy}
          onClick={() => void createAndSelectGame()}
        >
          <CirclePlus size={20} />
          开桌
        </button>
        <JoinBox busy={busy} onJoin={(code) => void joinAndSelectGame(code)} />
      </section>

      <div className="workspace">
        <section className="panel table-panel">
          <PanelTitle
            title="对局"
            detail={selectedGame ? `${visibleGames.length} 桌 · 当前 ${selectedGame.code}` : "暂无对局"}
          />
          {selectedGame ? (
            <GameEditor
              game={selectedGame}
              currentUser={currentUser}
              busy={busy}
              onSelect={setActiveGameId}
              games={visibleGames}
              onJoin={(code) => void joinAndSelectGame(code)}
              onClose={(gameToClose) => {
                if (window.confirm(`确认关闭桌号 ${gameToClose.code}？关桌后不能加入或录分。`)) {
                  void closeAndSelectNextGame(gameToClose);
                }
              }}
              onPrepareSubmit={(payload) => setPendingSubmit(payload)}
            />
          ) : (
            <EmptyState text="创建一桌后开始录分。" />
          )}
        </section>

        <section className="panel">
          <PanelTitle title="排行榜" detail={`${snapshot.users.length} 人`} />
          <Leaderboard users={snapshot.users} />
        </section>
      </div>

      <div className="workspace secondary">
        <section className="panel">
          <PanelTitle title="录分记录" detail={`${snapshot.games.filter((game) => game.status === "submitted").length} 局`} />
          <HistoryList games={snapshot.games} isAdmin={currentUser.role === "admin"} onEdit={(game) => setActiveGameId(game.id)} />
        </section>
      </div>

      {currentUser.role === "admin" && selectedGame?.status === "submitted" && (
        <section className="panel admin-panel">
          <PanelTitle title="管理员修正" detail={`桌号 ${selectedGame.code}`} />
          <AdminCorrection game={selectedGame} busy={busy} onPrepareSubmit={(payload) => setPendingSubmit(payload)} />
        </section>
      )}

      {pendingSubmit && (
        <ConfirmDialog
          pending={pendingSubmit}
          busy={busy}
          onCancel={() => setPendingSubmit(null)}
          onConfirm={() => {
            const payload = pendingSubmit;
            setPendingSubmit(null);
            const action = payload.adminCorrection
              ? () => dataProvider.correctGame(currentUser, payload.game.id, payload.scores, payload.note ?? "")
              : () => dataProvider.submitGame(currentUser, payload.game.id, payload.scores);
            const message = payload.adminCorrection ? "修正已保存。" : "成绩已提交。";
            void runAction(action, message);
          }}
        />
      )}
    </main>
  );
}

function AuthPanel({
  mode,
  busy,
  notice,
  onLogin,
  onRegister,
}: {
  mode: AppSnapshot["mode"];
  busy: boolean;
  notice: string;
  onLogin: (input: LoginInput) => void;
  onRegister: (input: RegisterInput) => void;
}) {
  const [authMode, setAuthMode] = useState<AuthMode>("login");
  const [form, setForm] = useState({ nickname: "", password: "", confirmPassword: "" });
  const [formError, setFormError] = useState("");

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError("");
    if (authMode === "register") {
      if (form.password !== form.confirmPassword) {
        setFormError("两次输入的密码不一致。");
        return;
      }
      onRegister(form);
      return;
    }
    onLogin({ nickname: form.nickname, password: form.password });
  };

  return (
    <section className="auth-panel">
      <div className="brandline auth-brand">
        <Swords aria-hidden="true" size={24} />
        <span>日麻段位录分系统</span>
      </div>
      <div className="tabs" role="tablist">
        <button type="button" className={authMode === "login" ? "active" : ""} onClick={() => setAuthMode("login")}>
          登录
        </button>
        <button type="button" className={authMode === "register" ? "active" : ""} onClick={() => setAuthMode("register")}>
          注册
        </button>
      </div>
      <form onSubmit={submit} className="form-stack">
        <label>
          昵称
          <input
            autoComplete="username"
            value={form.nickname}
            minLength={2}
            maxLength={16}
            onChange={(event) => setForm((next) => ({ ...next, nickname: event.target.value }))}
            required
          />
        </label>
        <label>
          密码
          <input
            type="password"
            autoComplete={authMode === "register" ? "new-password" : "current-password"}
            minLength={6}
            value={form.password}
            onChange={(event) => setForm((next) => ({ ...next, password: event.target.value }))}
            required
          />
        </label>
        {authMode === "register" && (
          <label>
            确认密码
            <input
              type="password"
              autoComplete="new-password"
              minLength={6}
              value={form.confirmPassword}
              onChange={(event) => setForm((next) => ({ ...next, confirmPassword: event.target.value }))}
              required
            />
          </label>
        )}
        {formError && <p className="auth-notice">{formError}</p>}
        <button type="submit" className="primary-action" disabled={busy}>
          <LogIn size={19} />
          {authMode === "register" ? "注册账号" : "登录"}
        </button>
      </form>
      <p className="muted-line">{mode === "supabase" ? "联机数据" : "本地数据"} · 初始段位分 0</p>
      {notice && <p className="auth-notice">{notice}</p>}
    </section>
  );
}

function JoinBox({ busy, onJoin }: { busy: boolean; onJoin: (code: string) => void }) {
  const [code, setCode] = useState("");

  return (
    <form
      className="join-box"
      onSubmit={(event) => {
        event.preventDefault();
        onJoin(code);
        setCode("");
      }}
    >
      <input
        placeholder="输入桌号"
        value={code}
        onChange={(event) => setCode(event.target.value.toUpperCase())}
        minLength={4}
        maxLength={8}
        required
      />
      <button type="submit" className="secondary-action" disabled={busy}>
        <LogIn size={19} />
        加入对局
      </button>
    </form>
  );
}

function Stat({ label, value, icon }: { label: string; value: string; icon: React.ReactNode }) {
  return (
    <article className="stat">
      <div className="stat-icon">{icon}</div>
      <div>
        <p>{label}</p>
        <strong>{value}</strong>
      </div>
    </article>
  );
}

function PanelTitle({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="panel-title">
      <h2>{title}</h2>
      <span>{detail}</span>
    </div>
  );
}

function GameEditor({
  game,
  currentUser,
  busy,
  games,
  onJoin,
  onClose,
  onSelect,
  onPrepareSubmit,
}: {
  game: GameRecord;
  currentUser: PlayerProfile;
  busy: boolean;
  games: GameRecord[];
  onJoin: (code: string) => void;
  onClose: (game: GameRecord) => void;
  onSelect: (gameId: string) => void;
  onPrepareSubmit: (payload: PendingSubmit) => void;
}) {
  const isOwner = game.ownerId === currentUser.id;
  const isInGame = game.seats.some((seat) => seat.playerId === currentUser.id);
  const canJoin = game.status === "open" && !isInGame && game.seats.length < 4;
  const canClose = game.status === "open" && (isOwner || currentUser.role === "admin");
  const [scores, setScores] = useState<Record<string, string>>({});
  const completeSeats = game.seats.length === 4;
  const scoreInputs = game.seats.map((seat) => ({
    playerId: seat.playerId,
    seat: seat.seat,
    score: Number(scores[seat.playerId] ?? seat.finalScore ?? ""),
  }));
  const scoreErrors = completeSeats ? validateScores(scoreInputs) : ["需要四名玩家。"];
  const preview = scoreErrors.length === 0 ? calculateResults(game.seats, scoreInputs) : [];

  useEffect(() => {
    setScores(
      Object.fromEntries(
        game.seats.map((seat) => [seat.playerId, seat.finalScore === undefined ? "" : String(seat.finalScore)]),
      ),
    );
  }, [game.id, game.seats]);

  return (
    <>
      <div className="game-switcher" aria-label="选择对局">
        {games.slice(0, 8).map((item) => (
          <button key={item.id} type="button" className={item.id === game.id ? "active" : ""} onClick={() => onSelect(item.id)}>
            <span>{item.code}</span>
            <small>
              {item.status === "open" ? `${item.seats.length}/4` : getGameStatusLabel(item.status)}
            </small>
          </button>
        ))}
      </div>
      <div className="table-focus">
        <div>
          <span className="eyebrow">桌号</span>
          <strong>{game.code}</strong>
        </div>
        <div>
          <span className="eyebrow">桌主</span>
          <strong>{game.ownerName}</strong>
        </div>
        <div>
          <span className="eyebrow">人数</span>
          <strong>{game.seats.length}/4</strong>
        </div>
        <div>
          <span className="eyebrow">状态</span>
          <strong>{getGameStatusLabel(game.status)}</strong>
        </div>
        {(game.status === "open" && !isOwner) || canClose ? (
          <div className="table-actions">
            {game.status === "open" && !isOwner && (
              <button type="button" className="secondary-action table-join" disabled={!canJoin || busy} onClick={() => onJoin(game.code)}>
                <LogIn size={18} />
                {isInGame ? "已在桌内" : game.seats.length >= 4 ? "已满员" : "加入此桌"}
              </button>
            )}
            {canClose && (
              <button type="button" className="secondary-action close-action" disabled={busy} onClick={() => onClose(game)}>
                <X size={18} />
                关桌
              </button>
            )}
          </div>
        ) : null}
      </div>
      <div className="seat-grid">
        {[0, 1, 2, 3].map((seatIndex) => {
          const seat = game.seats.find((item) => item.seat === seatIndex);
          return (
            <div className="seat-box" key={seatIndex}>
              <span>{seatNames[seatIndex]}</span>
              <strong>{seat?.playerName ?? "空位"}</strong>
              {seat?.danDelta !== undefined && <small>{formatDan(seat.danDelta)} 分</small>}
            </div>
          );
        })}
      </div>

      {game.status === "open" && isOwner && (
        <form
          className="score-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (scoreErrors.length > 0) {
              return;
            }
            onPrepareSubmit({ game, scores: scoreInputs, results: preview });
          }}
        >
          <div className="score-grid">
            {game.seats.map((seat) => (
              <label key={seat.playerId}>
                {seatNames[seat.seat]} · {seat.playerName}
                <input
                  type="number"
                  step="100"
                  value={scores[seat.playerId] ?? ""}
                  onChange={(event) => setScores((next) => ({ ...next, [seat.playerId]: event.target.value }))}
                  required
                />
              </label>
            ))}
          </div>
          {scoreErrors.length > 0 ? (
            <p className="error-line">{scoreErrors[0]}</p>
          ) : (
            <ScorePreview seats={preview} />
          )}
          <button type="submit" className="primary-action" disabled={busy || scoreErrors.length > 0}>
            <Check size={19} />
            提交成绩
          </button>
        </form>
      )}

      {game.status === "open" && !isOwner && <EmptyState text="等待桌主录入成绩。" />}
      {game.status === "submitted" && <ScorePreview seats={game.seats} />}
    </>
  );
}

function ScorePreview({ seats }: { seats: GameSeat[] }) {
  return (
    <div className="result-table">
      <div className="result-head">
        <span>玩家</span>
        <span>点数</span>
        <span>顺位</span>
        <span>pt</span>
        <span>段位分</span>
      </div>
      {[...seats]
        .sort((a, b) => (a.placement ?? 9) - (b.placement ?? 9) || a.seat - b.seat)
        .map((seat) => (
          <div className="result-row" key={seat.playerId}>
            <span>{seat.playerName}</span>
            <span>{seat.finalScore?.toLocaleString("zh-CN") ?? "-"}</span>
            <span>{seat.placement ? `${seat.placement}位` : "-"}</span>
            <span>{formatPt(seat.pt)}</span>
            <span>{formatDan(seat.danDelta)}</span>
          </div>
        ))}
    </div>
  );
}

function Leaderboard({ users }: { users: PlayerProfile[] }) {
  if (users.length === 0) {
    return <EmptyState text="暂无玩家。" />;
  }

  return (
    <div className="leaderboard">
      {users.map((user, index) => (
        <div className="leader-row" key={user.id}>
          <span>{index + 1}</span>
          <strong>{user.displayName}</strong>
          <em>{user.danPoints.toLocaleString("zh-CN")}</em>
        </div>
      ))}
    </div>
  );
}

function HistoryList({ games, isAdmin, onEdit }: { games: GameRecord[]; isAdmin: boolean; onEdit: (game: GameRecord) => void }) {
  const submitted = games.filter((game) => game.status === "submitted");

  if (submitted.length === 0) {
    return <EmptyState text="暂无录分记录。" />;
  }

  return (
    <div className="compact-list">
      {submitted.slice(0, 10).map((game) => (
        <div className="compact-row history-row" key={game.id}>
          <button type="button" className="text-button" onClick={() => onEdit(game)}>
            {game.code}
          </button>
          <span>{new Date(game.submittedAt ?? game.createdAt).toLocaleDateString("zh-CN")}</span>
          {isAdmin && (
            <button type="button" className="icon-button small" onClick={() => onEdit(game)} title="修正">
              <ClipboardEdit size={16} />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

function AdminCorrection({
  game,
  busy,
  onPrepareSubmit,
}: {
  game: GameRecord;
  busy: boolean;
  onPrepareSubmit: (payload: PendingSubmit) => void;
}) {
  const [scores, setScores] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");

  useEffect(() => {
    setScores(Object.fromEntries(game.seats.map((seat) => [seat.playerId, String(seat.finalScore ?? "")])));
    setNote(game.correctionNote ?? "");
  }, [game.id, game.seats, game.correctionNote]);

  const scoreInputs = game.seats.map((seat) => ({
    playerId: seat.playerId,
    seat: seat.seat,
    score: Number(scores[seat.playerId] ?? ""),
  }));
  const errors = validateScores(scoreInputs);
  const preview = errors.length === 0 ? calculateResults(game.seats, scoreInputs) : [];

  return (
    <form
      className="score-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (errors.length === 0) {
          onPrepareSubmit({ game, scores: scoreInputs, results: preview, note, adminCorrection: true });
        }
      }}
    >
      <div className="score-grid">
        {game.seats.map((seat) => (
          <label key={seat.playerId}>
            {seatNames[seat.seat]} · {seat.playerName}
            <input
              type="number"
              step="100"
              value={scores[seat.playerId] ?? ""}
              onChange={(event) => setScores((next) => ({ ...next, [seat.playerId]: event.target.value }))}
              required
            />
          </label>
        ))}
      </div>
      <label className="wide-label">
        修正备注
        <textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={160} />
      </label>
      {errors.length > 0 ? <p className="error-line">{errors[0]}</p> : <ScorePreview seats={preview} />}
      <button type="submit" className="secondary-action" disabled={busy || errors.length > 0}>
        <ClipboardEdit size={19} />
        保存修正
      </button>
    </form>
  );
}

function ConfirmDialog({
  pending,
  busy,
  onCancel,
  onConfirm,
}: {
  pending: PendingSubmit;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="modal-backdrop" role="presentation">
      <section className="modal" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
        <div className="panel-title">
          <h2 id="confirm-title">{pending.adminCorrection ? "确认修正" : "确认提交"}</h2>
          <span>桌号 {pending.game.code}</span>
        </div>
        <ScorePreview seats={pending.results} />
        <div className="modal-actions">
          <button type="button" className="secondary-action" onClick={onCancel} disabled={busy}>
            <X size={19} />
            取消
          </button>
          <button type="button" className="primary-action" onClick={onConfirm} disabled={busy}>
            <Check size={19} />
            确认
          </button>
        </div>
      </section>
    </div>
  );
}

function EmptyState({ text }: { text: string }) {
  return <p className="empty-state">{text}</p>;
}

function getRank(users: PlayerProfile[], userId: string) {
  const index = users.findIndex((user) => user.id === userId);
  return index >= 0 ? index + 1 : users.length + 1;
}

function getGameStatusLabel(status: GameRecord["status"]) {
  if (status === "open") {
    return "进行中";
  }

  if (status === "submitted") {
    return "已提交";
  }

  return "";
}

function getErrorMessage(error: unknown) {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

export default App;
