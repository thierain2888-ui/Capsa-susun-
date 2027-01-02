import type { Express, Request, Response } from 'express';
import {
  collectDiverseArrangements,
  compareCapsaPlayers,
  detectSpecialHand,
  evaluateHand,
  findRajaKelilingSeat,
  solveAntiBustAgainstOpponents,
  solveBestCapsa,
  validateArrangement,
  type OpponentHandInput,
} from '../src/lib/capsa.ts';
import type { CapsaArrangement, RoomState, SeatNumber } from '../src/types/room.ts';

type ApkSlot = 'p1' | 'p2' | 'p3' | 'induk';
type BetaSlot = 'p1' | 'p2' | 'p3';

interface ApkRoomMeta {
  scanSeq: number;
  resetSeq: number;
  indukSeq: number;
  modeSeq: number;
  tableMode: 'lawan' | 'seri';
  strategyMode: 'normal' | 'keliling';
  lastDeckSignature: string;
  strategyRev: string;
  seriDuplicateCards: string[];
  seriUpdatedAt: number;
  cachedStrategyKey: string;
  cachedStrategyResult: {
    effectiveMode: 'normal' | 'keliling';
    strategy: Record<string, unknown>;
  } | null;
}

const ALL_DECK_CARDS: string[] = ['S', 'H', 'C', 'D'].flatMap((suit) =>
  ['A', 'K', 'Q', 'J', '10', '9', '8', '7', '6', '5', '4', '3', '2'].map(
    (rank) => `${rank}${suit}`,
  ),
);

const VALID_SUITS = new Set(['S', 'H', 'C', 'D']);
const VALID_RANKS = new Set(['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A']);

function isValidCardId(card: unknown): card is string {
  if (typeof card !== 'string') return false;
  const trimmed = card.trim().toUpperCase();
  if (trimmed.length < 2 || trimmed.length > 3) return false;
  const suit = trimmed.slice(-1);
  const rank = trimmed.slice(0, -1);
  return VALID_SUITS.has(suit) && VALID_RANKS.has(rank);
}

function normalizeCard(card: string): string {
  return card.trim().toUpperCase();
}

function slotToSeat(slot: unknown): SeatNumber | null {
  if (slot === 'p1' || slot === 1) return 1;
  if (slot === 'p2' || slot === 2) return 2;
  if (slot === 'p3' || slot === 3) return 3;
  if (slot === 'induk' || slot === 'p4' || slot === 4) return 4;
  return null;
}

function seatToSlot(seat: SeatNumber): ApkSlot {
  if (seat === 1) return 'p1';
  if (seat === 2) return 'p2';
  if (seat === 3) return 'p3';
  return 'induk';
}

function deckSignature(room: RoomState): string {
  return room.seats
    .map((s) => `${s.seat}:${[...s.cards].sort().join(',')}`)
    .join('|');
}

function outcomeTag(score: number): string {
  if (score > 0) return 'W';
  if (score < 0) return 'L';
  return 'D';
}

function formatPlanObj(arr: CapsaArrangement) {
  const eb = evaluateHand(arr.back);
  const em = evaluateHand(arr.middle);
  const et = evaluateHand(arr.front);
  return {
    bottom: arr.back,
    middle: arr.middle,
    top: arr.front,
    eb: { name: eb.label, category: eb.category },
    em: { name: em.label, category: em.category },
    et: { name: et.label, category: et.category },
  };
}

function pickBestArrangementForSeat(cards: string[], preferred?: CapsaArrangement | null): CapsaArrangement | null {
  if (cards.length !== 13) return null;
  if (preferred && validateArrangement(preferred).isValid) return preferred;
  const solved = solveBestCapsa(cards);
  return solved[0]?.arrangement ?? null;
}

interface SeriPlanEntry {
  bottom: string[];
  middle: string[];
  top: string[];
  eb: { name: string; category: number };
  em: { name: string; category: number };
  et: { name: string; category: number };
}

function computeSeriPlans(room: RoomState): {
  exactZero: boolean;
  summary: string;
  plans: Partial<Record<BetaSlot, SeriPlanEntry>>;
  singlePlans: Partial<Record<BetaSlot, SeriPlanEntry>>;
} {
  const betaSeats = room.seats.slice(0, 3);
  const ready = betaSeats.filter((s) => s.cards.length === 13);

  const singlePlans: Partial<Record<BetaSlot, SeriPlanEntry>> = {};
  for (const s of ready) {
    const arr = pickBestArrangementForSeat(s.cards, s.arrangement);
    if (arr) {
      singlePlans[seatToSlot(s.seat) as BetaSlot] = formatPlanObj(arr);
    }
  }

  if (ready.length < 2) {
    return {
      exactZero: false,
      summary: ready.length === 1 ? 'Menunggu teman (1/3 siap)...' : 'Menunggu 13 kartu...',
      plans: { ...singlePlans },
      singlePlans,
    };
  }

  // Generate balanced candidate arrangements per seat to find exact 0-0-0 (or minimum net variance)
  const candLimit = ready.length === 3 ? 12 : 24;
  const candLists = ready.map((s) => {
    const diverse: CapsaArrangement[] = collectDiverseArrangements(s.cards, candLimit).map(
      (c) => ({ front: c.front, middle: c.middle, back: c.back }),
    );
    if (diverse.length === 0) {
      const fb = pickBestArrangementForSeat(s.cards, s.arrangement);
      return fb ? [fb] : [];
    }
    return diverse;
  });

  if (candLists.some((l) => l.length === 0)) {
    return {
      exactZero: false,
      summary: 'Kartu belum valid untuk susun seri',
      plans: { ...singlePlans },
      singlePlans,
    };
  }

  const evalTupleScore = (arrs: CapsaArrangement[]) => {
    const net = new Array(arrs.length).fill(0);
    let maxRowDiff = 0;
    for (let i = 0; i < arrs.length; i++) {
      for (let j = i + 1; j < arrs.length; j++) {
        const cmp = compareCapsaPlayers(arrs[i], arrs[j]);
        // Only raw row scores (exclude scoop bonuses first to check exact row balance)
        const pairPts = cmp.frontWin + cmp.middleWin + cmp.backWin;
        net[i] += pairPts;
        net[j] -= pairPts;
        maxRowDiff = Math.max(maxRowDiff, Math.abs(pairPts));
      }
    }
    const maxAbs = Math.max(...net.map((v) => Math.abs(v)));
    const sumAbs = net.reduce((a, b) => a + Math.abs(b), 0);
    return { net, maxAbs, sumAbs, maxRowDiff };
  };

  let bestArrs: CapsaArrangement[] = candLists.map((l) => l[0]);
  let bestMetric = evalTupleScore(bestArrs);

  if (ready.length === 2) {
    outer2: for (let a = 0; a < candLists[0].length; a++) {
      for (let b = 0; b < candLists[1].length; b++) {
        const cur = [candLists[0][a], candLists[1][b]];
        const m = evalTupleScore(cur);
        if (
          m.maxAbs < bestMetric.maxAbs ||
          (m.maxAbs === bestMetric.maxAbs && m.sumAbs < bestMetric.sumAbs) ||
          (m.maxAbs === bestMetric.maxAbs && m.sumAbs === bestMetric.sumAbs && m.maxRowDiff < bestMetric.maxRowDiff)
        ) {
          bestArrs = cur;
          bestMetric = m;
          if (m.maxAbs === 0 && m.maxRowDiff === 0) break outer2;
        }
      }
    }
  } else {
    outer3: for (let a = 0; a < candLists[0].length; a++) {
      for (let b = 0; b < candLists[1].length; b++) {
        for (let c = 0; c < candLists[2].length; c++) {
          const cur = [candLists[0][a], candLists[1][b], candLists[2][c]];
          const m = evalTupleScore(cur);
          if (
            m.maxAbs < bestMetric.maxAbs ||
            (m.maxAbs === bestMetric.maxAbs && m.sumAbs < bestMetric.sumAbs) ||
            (m.maxAbs === bestMetric.maxAbs && m.sumAbs === bestMetric.sumAbs && m.maxRowDiff < bestMetric.maxRowDiff)
          ) {
            bestArrs = cur;
            bestMetric = m;
            if (m.maxAbs === 0 && m.maxRowDiff === 0) break outer3;
          }
        }
      }
    }
  }

  const plans: Partial<Record<BetaSlot, SeriPlanEntry>> = {};
  ready.forEach((s, idx) => {
    plans[seatToSlot(s.seat) as BetaSlot] = formatPlanObj(bestArrs[idx]);
  });

  const exactZero = bestMetric.maxAbs === 0;
  const scoreLine = ready
    .map((s, idx) => {
      const v = bestMetric.net[idx];
      return `${seatToSlot(s.seat).toUpperCase()}:${v > 0 ? `+${v}` : v}`;
    })
    .join(' ');

  return {
    exactZero,
    summary: exactZero ? `SERI 0-0-0 PAS (${scoreLine})` : `Mendekati seri (${scoreLine})`,
    plans,
    singlePlans,
  };
}

export interface RegisterApkV310Deps {
  getOrCreateRoom: (code: string) => RoomState;
  broadcastRoom: (roomCode: string) => void;
  normalizeRoomCode: (raw: unknown) => string;
  resetRoomState: (room: RoomState) => void;
}

export function registerApkV310Routes(app: Express, deps: RegisterApkV310Deps) {
  const metaMap = new Map<string, ApkRoomMeta>();

  function getMeta(roomCode: string): ApkRoomMeta {
    const code = deps.normalizeRoomCode(roomCode);
    let meta = metaMap.get(code);
    if (!meta) {
      meta = {
        scanSeq: 0,
        resetSeq: 0,
        indukSeq: 0,
        modeSeq: 0,
        tableMode: 'lawan',
        strategyMode: 'normal',
        lastDeckSignature: '',
        strategyRev: '0',
        seriDuplicateCards: [],
        seriUpdatedAt: Date.now(),
        cachedStrategyKey: '',
        cachedStrategyResult: null,
      };
      metaMap.set(code, meta);
    }
    return meta;
  }

  function autoFillIndukIfBetaComplete(room: RoomState): boolean {
    const beta = room.seats.slice(0, 3);
    const betaFull = beta.every((s) => s.cards.length === 13);
    if (!betaFull) return false;
    const p4 = room.seats[3];
    const used = new Set(beta.flatMap((s) => s.cards));
    const remaining = ALL_DECK_CARDS.filter((c) => !used.has(c));
    if (remaining.length !== 13) return false;

    const currentSig = [...p4.cards].sort().join(',');
    const nextSig = [...remaining].sort().join(',');
    if (currentSig === nextSig && p4.arrangement) return false;

    p4.cards = remaining;
    const solved = solveBestCapsa(remaining);
    p4.arrangement = solved[0]?.arrangement ?? null;
    p4.isReady = Boolean(p4.arrangement);
    p4.updatedAt = Date.now();
    return true;
  }

  function syncMetaFromRoom(room: RoomState): ApkRoomMeta {
    const meta = getMeta(room.roomCode);
    const sig = deckSignature(room);
    const p4Ready = room.seats[3].cards.length === 13;
    const allEmpty = room.seats.every((s) => s.cards.length === 0);

    if (allEmpty && meta.indukSeq > 0) {
      meta.indukSeq = 0;
      meta.resetSeq += 1;
      meta.strategyRev = `${Date.now()}-${meta.resetSeq}`;
      meta.lastDeckSignature = sig;
      return meta;
    }

    if (sig !== meta.lastDeckSignature) {
      meta.lastDeckSignature = sig;
      if (p4Ready) {
        meta.indukSeq += 1;
      } else {
        meta.indukSeq = 0;
      }
      meta.strategyRev = `${Date.now()}-${meta.indukSeq}`;
    } else if (p4Ready && meta.indukSeq === 0) {
      meta.indukSeq = 1;
      meta.strategyRev = `${Date.now()}-1`;
    }

    return meta;
  }

  // 1) GET /api/room/:code/poll
  app.get('/api/room/:code/poll', (req: Request, res: Response) => {
    const room = deps.getOrCreateRoom(req.params.code);
    if (autoFillIndukIfBetaComplete(room)) {
      room.updatedAt = Date.now();
      deps.broadcastRoom(room.roomCode);
    }
    const meta = syncMetaFromRoom(room);

    res.json({
      ok: true,
      roomCode: room.roomCode,
      scanSeq: meta.scanSeq,
      resetSeq: meta.resetSeq,
      indukSeq: meta.indukSeq,
      strategyRev: meta.strategyRev,
      slotCounts: {
        p1: room.seats[0].cards.length,
        p2: room.seats[1].cards.length,
        p3: room.seats[2].cards.length,
        induk: room.seats[3].cards.length,
      },
    });
  });

  // 2) POST /api/room/:code/action
  app.post('/api/room/:code/action', (req: Request, res: Response) => {
    const room = deps.getOrCreateRoom(req.params.code);
    const meta = getMeta(room.roomCode);
    const body = (req.body ?? {}) as {
      type?: string;
      slot?: string | number;
      cards?: unknown[];
      keepFull?: boolean;
      mode?: string;
    };

    const actionType = String(body.type ?? '').trim();

    if (actionType === 'reset' || actionType === 'room:reset') {
      deps.resetRoomState(room);
      meta.resetSeq += 1;
      meta.indukSeq = 0;
      meta.lastDeckSignature = deckSignature(room);
      meta.strategyRev = `${Date.now()}-${meta.resetSeq}`;
      meta.seriDuplicateCards = [];
      deps.broadcastRoom(room.roomCode);
      res.json({ ok: true, accepted: true, resetSeq: meta.resetSeq });
      return;
    }

    if (actionType === 'scan:trigger') {
      meta.scanSeq += 1;
      res.json({ ok: true, accepted: true, scanSeq: meta.scanSeq });
      return;
    }

    if (actionType === 'strategy:mode') {
      meta.strategyMode = body.mode === 'keliling' ? 'keliling' : 'normal';
      meta.strategyRev = `${Date.now()}-m-${meta.strategyMode}`;
      res.json({ ok: true, accepted: true, strategyMode: meta.strategyMode });
      return;
    }

    if (actionType === 'slot:set') {
      const seatNum = slotToSeat(body.slot);
      if (!seatNum) {
        res.status(400).json({ ok: false, error: 'Slot tidak valid.' });
        return;
      }

      const rawCards = Array.isArray(body.cards) ? body.cards : [];
      const seen = new Set<string>();
      const validUnique: string[] = [];
      for (const c of rawCards) {
        if (isValidCardId(c)) {
          const norm = normalizeCard(c);
          if (!seen.has(norm) && validUnique.length < 13) {
            seen.add(norm);
            validUnique.push(norm);
          }
        }
      }

      const seatState = room.seats[seatNum - 1];
      const keepFull = body.keepFull !== false;

      // Guard against accidental partial overwrite when seat already holds 13 cards
      if (keepFull && seatState.cards.length === 13 && validUnique.length > 0 && validUnique.length < 13) {
        res.json({
          ok: true,
          accepted: false,
          blockedReason: 'partial_drop',
          cardCount: seatState.cards.length,
        });
        return;
      }

      // Duplicate check against other Beta seats (P1-P3) — never block because of stale Induk (P4)
      const takenByOther = new Set<string>();
      for (const s of room.seats) {
        if (s.seat !== seatNum && (seatNum === 4 || s.seat !== 4)) {
          for (const c of s.cards) takenByOther.add(c);
        }
      }
      const dupes = validUnique.filter((c) => takenByOther.has(c));
      if (dupes.length > 0) {
        res.json({
          ok: true,
          accepted: false,
          blockedReason: 'dup_guard',
          duplicateCards: dupes,
          cardCount: seatState.cards.length,
        });
        return;
      }

      seatState.cards = validUnique;
      if (validUnique.length === 13) {
        const solved = solveBestCapsa(validUnique);
        seatState.arrangement = solved[0]?.arrangement ?? null;
        seatState.isReady = Boolean(seatState.arrangement);
      } else {
        seatState.arrangement = null;
        seatState.isReady = false;
      }
      seatState.updatedAt = Date.now();
      room.updatedAt = Date.now();

      autoFillIndukIfBetaComplete(room);
      const updatedMeta = syncMetaFromRoom(room);
      deps.broadcastRoom(room.roomCode);

      res.json({
        ok: true,
        accepted: true,
        cardCount: seatState.cards.length,
        indukSeq: updatedMeta.indukSeq,
        strategyRev: updatedMeta.strategyRev,
      });
      return;
    }

    res.status(400).json({ ok: false, error: 'Aksi tidak dikenal.' });
  });

  // 3) GET /api/room/:code/strategy?slot=p1|p2|p3
  // Uses our pivot-proof anti-bust solver + Raja Keliling detection + IDN Flush suit-first
  app.get('/api/room/:code/strategy', (req: Request, res: Response) => {
    const room = deps.getOrCreateRoom(req.params.code);
    if (autoFillIndukIfBetaComplete(room)) {
      room.updatedAt = Date.now();
      deps.broadcastRoom(room.roomCode);
    }
    const meta = syncMetaFromRoom(room);
    const reqSeat = slotToSeat(req.query.slot) ?? 1;
    const reqSeatState = room.seats[reqSeat - 1];

    const p4 = room.seats[3];
    const hasInduk = p4.cards.length === 13;
    const indukArr = hasInduk ? pickBestArrangementForSeat(p4.cards, p4.arrangement) : null;

    // Auto-susun fallback while waiting for Induk (P4)
    const singleAutoArr =
      reqSeatState.cards.length === 13
        ? pickBestArrangementForSeat(reqSeatState.cards, reqSeatState.arrangement)
        : null;
    const autoSusun = singleAutoArr ? formatPlanObj(singleAutoArr) : null;

    if (!hasInduk || !indukArr) {
      res.json({
        ok: true,
        hasInduk: false,
        indukSeq: meta.indukSeq,
        strategyMode: meta.strategyMode,
        strategyRev: meta.strategyRev,
        autoSusun,
        strategy: null,
      });
      return;
    }

    const indukSig = `${indukArr.front.join(',')}|${indukArr.middle.join(',')}|${indukArr.back.join(',')}`;
    const cacheKey = `${deckSignature(room)}|${meta.strategyMode}|${room.shareOpponent ? 1 : 0}|${indukSig}`;

    let cached = meta.cachedStrategyKey === cacheKey ? meta.cachedStrategyResult : null;
    if (!cached) {
      // Check if any Beta seat (P1-P3) can become Raja Keliling (sweep all 3 opponents)
      const rajaResult = findRajaKelilingSeat(
        room.seats.map((s) => ({
          seat: s.seat,
          name: s.name,
          cards: s.cards,
          arrangement: s.seat === 4 ? indukArr : s.arrangement,
        })),
      );
      const effectiveMode: 'normal' | 'keliling' = rajaResult ? 'keliling' : meta.strategyMode;
      const kingSlot = rajaResult ? seatToSlot(rajaResult.seat as SeatNumber) : '';

      // Solve each Beta seat against Induk's full pivot universe + exact adversarial bust verification
      const playersObj: Record<string, unknown> = {};
      const rankingEntries: Array<{ slot: string; netPoints: number; wins: number }> = [];

      const oppInput: OpponentHandInput = {
        seat: 4,
        name: 'INDUK',
        cards: p4.cards,
        apparentArrangement: indukArr,
      };

      for (const s of room.seats.slice(0, 3)) {
        const slotKey = seatToSlot(s.seat);
        if (s.cards.length !== 13) continue;

        const isKing = rajaResult !== null && rajaResult.seat === s.seat;
        const analysis = isKing ? null : solveAntiBustAgainstOpponents(s.cards, [oppInput]);

        // Strictly choose antiBust (fewest bustCount FIRST across ALL opponent pivots & adversarial check),
        // unless this player is promoted to Raja Keliling
        let chosenArr: CapsaArrangement | null = null;
        let summary = '';
        let kelilingRole = 'normal';
        let setorOk = false;

        if (isKing && rajaResult) {
          chosenArr = rajaResult.arrangement;
          kelilingRole = 'king';
          summary = rajaResult.guaranteed
            ? `RAJA KELILING PASTI (sapu semua ${rajaResult.totalVariations} skenario pindah kartu musuh!)`
            : `Peluang RAJA KELILING (${rajaResult.scoopWinCount}/${rajaResult.totalVariations} skenario, bust: ${rajaResult.bustCount})`;
        } else if (analysis) {
          const bestRec = analysis.antiBust;
          chosenArr = bestRec.arrangement;
          const trapNote =
            analysis.bustReducedTo < analysis.bustReducedFrom
              ? ` · jebakan awal dihindari (${analysis.bustReducedFrom}→${analysis.bustReducedTo})`
              : analysis.aggressiveIsTrap
                ? ' · waspada perubahan musuh'
                : '';
          if (bestRec.bustCount === 0) {
            summary = `Kebal Anti-Bust (0/${bestRec.totalVariations} tembus · cek penuh lawan)${trapNote}`;
          } else {
            summary = `Peringatan: bust tak terhindarkan (${bestRec.bustCount}/${bestRec.totalVariations} risiko, dipilih paling aman)${trapNote}`;
          }
          if (effectiveMode === 'keliling' && rajaResult) {
            kelilingRole = 'companion';
            setorOk = true;
          }
        } else {
          chosenArr = pickBestArrangementForSeat(s.cards, s.arrangement);
        }

        if (!chosenArr) continue;

        const cmpVsInduk = compareCapsaPlayers(chosenArr, indukArr);
        const wins =
          (cmpVsInduk.frontWin > 0 ? 1 : 0) +
          (cmpVsInduk.middleWin > 0 ? 1 : 0) +
          (cmpVsInduk.backWin > 0 ? 1 : 0);
        const netPoints = cmpVsInduk.pointsDelta;
        const special = detectSpecialHand(s.cards);

        playersObj[slotKey] = {
          ...formatPlanObj(chosenArr),
          bottomOutcome: outcomeTag(cmpVsInduk.backWin),
          middleOutcome: outcomeTag(cmpVsInduk.middleWin),
          topOutcome: outcomeTag(cmpVsInduk.frontWin),
          wins,
          netPoints,
          special: special ? special.title : '',
          summary,
          kelilingRole,
          setorOk,
        };

        rankingEntries.push({ slot: slotKey, netPoints, wins });
      }

      rankingEntries.sort((a, b) => {
        if (b.netPoints !== a.netPoints) return b.netPoints - a.netPoints;
        return b.wins - a.wins;
      });

      const indukPayload = room.shareOpponent
        ? {
            ...formatPlanObj(indukArr),
            valid: validateArrangement(indukArr).isValid,
            foulReason: validateArrangement(indukArr).reason ?? '',
          }
        : null;

      cached = {
        effectiveMode,
        strategy: {
          kingSlot,
          mode: effectiveMode,
          ranking: rankingEntries.map((r) => r.slot),
          induk: indukPayload,
          players: playersObj,
        },
      };
      meta.cachedStrategyKey = cacheKey;
      meta.cachedStrategyResult = cached;
    }

    res.json({
      ok: true,
      hasInduk: true,
      indukSeq: meta.indukSeq,
      strategyMode: cached.effectiveMode,
      strategyRev: meta.strategyRev,
      autoSusun,
      strategy: cached.strategy,
    });
  });

  // 4) GET /api/idn/seri/:code
  app.get('/api/idn/seri/:code', (req: Request, res: Response) => {
    const room = deps.getOrCreateRoom(req.params.code);
    const meta = getMeta(room.roomCode);

    const slotCounts = {
      p1: room.seats[0].cards.length,
      p2: room.seats[1].cards.length,
      p3: room.seats[2].cards.length,
    };
    const fullCount = room.seats.slice(0, 3).filter((s) => s.cards.length === 13).length;
    const seri = computeSeriPlans(room);

    res.json({
      ok: true,
      roomCode: room.roomCode,
      mode: meta.tableMode,
      modeSeq: meta.modeSeq,
      fullCount,
      slotCounts,
      duplicateCards: meta.seriDuplicateCards,
      konfirmasiSecBySlot: { p1: 9, p2: 7, p3: 5 },
      result: {
        exactZero: seri.exactZero,
        summary: seri.summary,
        plans: seri.plans,
      },
      singlePlans: seri.singlePlans,
    });
  });

  // 5) POST /api/idn/seri/:code/action
  app.post('/api/idn/seri/:code/action', (req: Request, res: Response) => {
    const room = deps.getOrCreateRoom(req.params.code);
    const meta = getMeta(room.roomCode);
    const body = (req.body ?? {}) as {
      type?: string;
      mode?: string;
      slot?: string | number;
      cards?: unknown[];
    };

    const actionType = String(body.type ?? '').trim();

    if (actionType === 'mode:set') {
      const nextMode: 'lawan' | 'seri' = body.mode === 'seri' ? 'seri' : 'lawan';
      meta.tableMode = nextMode;
      meta.modeSeq += 1;
      meta.seriUpdatedAt = Date.now();
      res.json({
        ok: true,
        mode: meta.tableMode,
        modeSeq: meta.modeSeq,
      });
      return;
    }

    if (actionType === 'slot:set') {
      const seatNum = slotToSeat(body.slot);
      if (!seatNum || seatNum === 4) {
        res.status(400).json({ ok: false, error: 'Slot seri tidak valid.' });
        return;
      }
      const rawCards = Array.isArray(body.cards) ? body.cards : [];
      const seen = new Set<string>();
      const validUnique: string[] = [];
      for (const c of rawCards) {
        if (isValidCardId(c)) {
          const norm = normalizeCard(c);
          if (!seen.has(norm) && validUnique.length < 13) {
            seen.add(norm);
            validUnique.push(norm);
          }
        }
      }

      const takenByOther = new Set<string>();
      for (const s of room.seats.slice(0, 3)) {
        if (s.seat !== seatNum) {
          for (const c of s.cards) takenByOther.add(c);
        }
      }
      const dupes = validUnique.filter((c) => takenByOther.has(c));
      if (dupes.length > 0) {
        meta.seriDuplicateCards = dupes;
        res.json({
          ok: true,
          accepted: false,
          duplicateCards: dupes,
          modeSeq: meta.modeSeq,
        });
        return;
      }

      meta.seriDuplicateCards = [];
      const seatState = room.seats[seatNum - 1];
      seatState.cards = validUnique;
      if (validUnique.length === 13) {
        const solved = solveBestCapsa(validUnique);
        seatState.arrangement = solved[0]?.arrangement ?? null;
        seatState.isReady = Boolean(seatState.arrangement);
      } else {
        seatState.arrangement = null;
        seatState.isReady = false;
      }
      seatState.updatedAt = Date.now();
      room.updatedAt = Date.now();

      autoFillIndukIfBetaComplete(room);
      syncMetaFromRoom(room);
      deps.broadcastRoom(room.roomCode);

      res.json({
        ok: true,
        accepted: true,
        cardCount: seatState.cards.length,
        modeSeq: meta.modeSeq,
      });
      return;
    }

    res.status(400).json({ ok: false, error: 'Aksi seri tidak dikenal.' });
  });
}
