import type { GameSeat, ScoreInput } from "./types";

export const SCORE_RETURN = 30000;
export const TOTAL_TABLE_SCORE = 100000;
export const RANK_BONUSES = [50, 10, -10, -30] as const;
export const DAN_POINT_MULTIPLIER = 10;

export interface ScoredSeat extends GameSeat {
  finalScore: number;
  placement: number;
  pt: number;
  danDelta: number;
}

const roundOne = (value: number) => Math.round(value * 10) / 10;

export function validateScores(scores: ScoreInput[]) {
  const errors: string[] = [];

  if (scores.length !== 4) {
    errors.push("需要四名玩家。");
  }

  const missing = scores.some((item) => !Number.isFinite(item.score));
  if (missing) {
    errors.push("四家的最终点数都要填写。");
  }

  const invalidUnit = scores.some((item) => !Number.isInteger(item.score));
  if (invalidUnit) {
    errors.push("最终点数必须是整数。");
  }

  const total = scores.reduce((sum, item) => sum + (Number.isFinite(item.score) ? item.score : 0), 0);
  if (scores.length === 4 && total !== TOTAL_TABLE_SCORE) {
    errors.push(`四家点数合计应为 ${TOTAL_TABLE_SCORE.toLocaleString("zh-CN")}，当前为 ${total.toLocaleString("zh-CN")}。`);
  }

  return errors;
}

export function calculateResults(seats: GameSeat[], scoreInputs: ScoreInput[]): ScoredSeat[] {
  const scoreByPlayer = new Map(scoreInputs.map((item) => [item.playerId, item.score]));
  const scored = seats.map((seat) => ({
    ...seat,
    finalScore: scoreByPlayer.get(seat.playerId) ?? 0,
    placement: 0,
    pt: 0,
    danDelta: 0,
  }));

  const ordered = [...scored].sort((a, b) => {
    if (b.finalScore !== a.finalScore) {
      return b.finalScore - a.finalScore;
    }

    return a.seat - b.seat;
  });

  let rankIndex = 0;
  while (rankIndex < ordered.length) {
    const sameScore = ordered.filter((item) => item.finalScore === ordered[rankIndex].finalScore);
    const groupStart = rankIndex;
    const groupEnd = rankIndex + sameScore.length - 1;
    const bonusTotal = RANK_BONUSES.slice(groupStart, groupEnd + 1).reduce((sum, bonus) => sum + bonus, 0);
    const bonusTenthsTotal = Math.round(bonusTotal * 10);
    const baseTenths = Math.floor(bonusTenthsTotal / sameScore.length);
    let remainder = bonusTenthsTotal - baseTenths * sameScore.length;
    const sameScoreBySeat = sameScore.sort((a, b) => a.seat - b.seat);

    sameScoreBySeat.forEach((item) => {
      const extraTenth = remainder > 0 ? 1 : 0;
      remainder -= extraTenth;
      const rankBonus = (baseTenths + extraTenth) / 10;
      const rawPt = roundOne((item.finalScore - SCORE_RETURN) / 1000);
      item.placement = groupStart + 1;
      item.pt = roundOne(rawPt + rankBonus);
      item.danDelta = Math.round(item.pt * DAN_POINT_MULTIPLIER);
    });

    rankIndex += sameScore.length;
  }

  return scored.sort((a, b) => a.seat - b.seat);
}

export function formatPt(value = 0) {
  return `${value > 0 ? "+" : ""}${value.toFixed(1)}pt`;
}

export function formatDan(value = 0) {
  return `${value > 0 ? "+" : ""}${value}`;
}
