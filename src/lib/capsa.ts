import type { CapsaArrangement } from '../types/room.ts';

export type Suit = 'S' | 'H' | 'C' | 'D';

export interface ParsedCard {
  id: string;
  rank: number; // 2..14 (11=J, 12=Q, 13=K, 14=A)
  rankLabel: string;
  suit: Suit;
  suitSymbol: string;
  isRed: boolean;
}

export const SUITS: { code: Suit; symbol: string; name: string; isRed: boolean }[] = [
  { code: 'S', symbol: '♠', name: 'Sekop', isRed: false },
  { code: 'H', symbol: '♥', name: 'Hati', isRed: true },
  { code: 'C', symbol: '♣', name: 'Keriting', isRed: false },
  { code: 'D', symbol: '♦', name: 'Wajik', isRed: true },
];

export const RANKS_DESC: { rank: number; label: string }[] = [
  { rank: 14, label: 'A' },
  { rank: 13, label: 'K' },
  { rank: 12, label: 'Q' },
  { rank: 11, label: 'J' },
  { rank: 10, label: '10' },
  { rank: 9, label: '9' },
  { rank: 8, label: '8' },
  { rank: 7, label: '7' },
  { rank: 6, label: '6' },
  { rank: 5, label: '5' },
  { rank: 4, label: '4' },
  { rank: 3, label: '3' },
  { rank: 2, label: '2' },
];

export const ALL_CARD_IDS: string[] = SUITS.flatMap((s) =>
  RANKS_DESC.map((r) => `${r.label}${s.code}`),
);

const SUIT_VALUE: Record<Suit, number> = {
  S: 4,
  H: 3,
  C: 2,
  D: 1,
};

const RANK_MAP: Record<string, number> = {
  '2': 2,
  '3': 3,
  '4': 4,
  '5': 5,
  '6': 6,
  '7': 7,
  '8': 8,
  '9': 9,
  '10': 10,
  J: 11,
  Q: 12,
  K: 13,
  A: 14,
};

const RANK_LABEL_MAP: Record<number, string> = {
  2: '2',
  3: '3',
  4: '4',
  5: '5',
  6: '6',
  7: '7',
  8: '8',
  9: '9',
  10: '10',
  11: 'J',
  12: 'Q',
  13: 'K',
  14: 'A',
};

const SUIT_SYMBOL_MAP: Record<Suit, string> = {
  S: '♠',
  H: '♥',
  C: '♣',
  D: '♦',
};

export function parseCard(id: string): ParsedCard {
  const suit = id.slice(-1) as Suit;
  const rankLabel = id.slice(0, -1);
  const rank = RANK_MAP[rankLabel] ?? 2;
  return {
    id,
    rank,
    rankLabel,
    suit,
    suitSymbol: SUIT_SYMBOL_MAP[suit] ?? '♠',
    isRed: suit === 'H' || suit === 'D',
  };
}

export function sortCardsDesc(cards: string[]): string[] {
  return [...cards].sort((a, b) => {
    const pa = parseCard(a);
    const pb = parseCard(b);
    if (pb.rank !== pa.rank) return pb.rank - pa.rank;
    return SUIT_VALUE[pb.suit] - SUIT_VALUE[pa.suit];
  });
}

// Hand Categories (0..9)
// 0: High Card
// 1: One Pair
// 2: Two Pair
// 3: Three of a Kind
// 4: Straight
// 5: Flush
// 6: Full House
// 7: Four of a Kind
// 8: Straight Flush
// 9: Royal Flush
export interface HandEvaluation {
  category: number;
  label: string;
  score: number; // Base-15 encoded integer for ultra-fast strict ordering
}

const CATEGORY_NAMES = [
  'High Card',
  'One Pair',
  'Two Pair',
  'Three of a Kind',
  'Straight',
  'Flush',
  'Full House',
  'Four of a Kind',
  'Straight Flush',
  'Royal Flush',
];

function encodeScore(category: number, tb1: number, tb2 = 0, tb3 = 0, tb4 = 0, tb5 = 0): number {
  // Base-15 fits cleanly inside IEEE-754 safe integer (max ~10 * 15^5 = 7,593,750)
  return (
    category * 759375 +
    tb1 * 50625 +
    tb2 * 3375 +
    tb3 * 225 +
    tb4 * 15 +
    tb5
  );
}

export function evaluate3CardScore(r0: number, r1: number, r2: number): number {
  // Sort descending
  let a = r0;
  let b = r1;
  let c = r2;
  if (a < b) [a, b] = [b, a];
  if (b < c) [b, c] = [c, b];
  if (a < b) [a, b] = [b, a];

  if (a === b && b === c) {
    return encodeScore(3, a);
  }
  if (a === b) {
    return encodeScore(1, a, c);
  }
  if (b === c) {
    return encodeScore(1, b, a);
  }
  return encodeScore(0, a, b, c);
}

export function evaluate5CardScore(
  ranks: number[],
  suits: number[],
): number {
  // Copy & sort ranks descending alongside suits check
  const sRanks = [ranks[0], ranks[1], ranks[2], ranks[3], ranks[4]].sort((x, y) => y - x);
  const isFlush =
    suits[0] === suits[1] &&
    suits[1] === suits[2] &&
    suits[2] === suits[3] &&
    suits[3] === suits[4];

  const r0 = sRanks[0];
  const r1 = sRanks[1];
  const r2 = sRanks[2];
  const r3 = sRanks[3];
  const r4 = sRanks[4];

  // Check straight (all 5 distinct)
  let straightHigh = 0;
  if (r0 !== r1 && r1 !== r2 && r2 !== r3 && r3 !== r4) {
    if (r0 - r4 === 4) {
      straightHigh = r0;
    } else if (r0 === 14 && r1 === 5 && r2 === 4 && r3 === 3 && r4 === 2) {
      // Wheel: A-2-3-4-5
      straightHigh = 5;
    }
  }

  if (isFlush && straightHigh > 0) {
    if (straightHigh === 14) {
      return encodeScore(9, 14); // Royal Flush
    }
    return encodeScore(8, straightHigh); // Straight Flush
  }

  // Frequency count using sorted ranks
  // Four of a kind
  if (r0 === r3) {
    return encodeScore(7, r0, r4);
  }
  if (r1 === r4) {
    return encodeScore(7, r1, r0);
  }

  // Full House
  if (r0 === r2 && r3 === r4) {
    return encodeScore(6, r0, r3);
  }
  if (r0 === r1 && r2 === r4) {
    return encodeScore(6, r2, r0);
  }

  if (isFlush) {
    return encodeScore(5, r0, r1, r2, r3, r4);
  }

  if (straightHigh > 0) {
    return encodeScore(4, straightHigh);
  }

  // Three of a kind
  if (r0 === r2) {
    return encodeScore(3, r0, r3, r4);
  }
  if (r1 === r3) {
    return encodeScore(3, r1, r0, r4);
  }
  if (r2 === r4) {
    return encodeScore(3, r2, r0, r1);
  }

  // Two pair
  if (r0 === r1 && r2 === r3) {
    return encodeScore(2, r0, r2, r4);
  }
  if (r0 === r1 && r3 === r4) {
    return encodeScore(2, r0, r3, r2);
  }
  if (r1 === r2 && r3 === r4) {
    return encodeScore(2, r1, r3, r0);
  }

  // One pair
  if (r0 === r1) return encodeScore(1, r0, r2, r3, r4);
  if (r1 === r2) return encodeScore(1, r1, r0, r3, r4);
  if (r2 === r3) return encodeScore(1, r2, r0, r1, r4);
  if (r3 === r4) return encodeScore(1, r3, r0, r1, r2);

  return encodeScore(0, r0, r1, r2, r3, r4);
}

export function evaluateHand(cards: string[]): HandEvaluation {
  if (cards.length === 0) {
    return { category: 0, label: 'Belum ada kartu', score: 0 };
  }
  const parsed = cards.map(parseCard);

  if (parsed.length === 3) {
    const score = evaluate3CardScore(parsed[0].rank, parsed[1].rank, parsed[2].rank);
    const category = Math.floor(score / 759375);
    const topRank = Math.floor((score % 759375) / 50625);
    const topLabel = RANK_LABEL_MAP[topRank] ?? '';
    if (category === 3) return { category, label: `Three of a Kind ${topLabel}`, score };
    if (category === 1) return { category, label: `Pair ${topLabel}`, score };
    return { category, label: `High Card ${topLabel}`, score };
  }

  if (parsed.length === 5) {
    const score = evaluate5CardScore(
      parsed.map((c) => c.rank),
      parsed.map((c) => SUIT_VALUE[c.suit]),
    );
    const category = Math.floor(score / 759375);
    const tb1 = Math.floor((score % 759375) / 50625);
    const tb2 = Math.floor((score % 50625) / 3375);
    const l1 = RANK_LABEL_MAP[tb1] ?? '';
    const l2 = RANK_LABEL_MAP[tb2] ?? '';

    if (category === 9) return { category, label: 'Royal Flush', score };
    if (category === 8) return { category, label: `Straight Flush (${l1})`, score };
    if (category === 7) return { category, label: `Four of a Kind ${l1}`, score };
    if (category === 6) return { category, label: `Full House ${l1}-${l2}`, score };
    if (category === 5) return { category, label: `Flush (${l1})`, score };
    if (category === 4) return { category, label: `Straight (${l1})`, score };
    if (category === 3) return { category, label: `Three of a Kind ${l1}`, score };
    if (category === 2) return { category, label: `Two Pair ${l1}-${l2}`, score };
    if (category === 1) return { category, label: `Pair ${l1}`, score };
    return { category, label: `High Card ${l1}`, score };
  }

  // Partial hand preview (<3 or 4 cards)
  const sorted = [...parsed].sort((a, b) => b.rank - a.rank);
  const counts = new Map<number, number>();
  for (const c of sorted) counts.set(c.rank, (counts.get(c.rank) ?? 0) + 1);
  const freq = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  if (freq[0][1] === 4) return { category: 7, label: `Four of a Kind ${RANK_LABEL_MAP[freq[0][0]]}`, score: 0 };
  if (freq[0][1] === 3) return { category: 3, label: `Three of a Kind ${RANK_LABEL_MAP[freq[0][0]]}`, score: 0 };
  if (freq[0][1] === 2 && freq[1]?.[1] === 2) {
    return {
      category: 2,
      label: `Two Pair ${RANK_LABEL_MAP[freq[0][0]]}-${RANK_LABEL_MAP[freq[1][0]]}`,
      score: 0,
    };
  }
  if (freq[0][1] === 2) return { category: 1, label: `Pair ${RANK_LABEL_MAP[freq[0][0]]}`, score: 0 };
  return { category: 0, label: `High Card ${sorted[0].rankLabel}`, score: 0 };
}

export function validateArrangement(arrangement: CapsaArrangement): {
  isComplete: boolean;
  isValid: boolean;
  reason: string;
  frontEval: HandEvaluation;
  middleEval: HandEvaluation;
  backEval: HandEvaluation;
} {
  const isComplete =
    arrangement.front.length === 3 &&
    arrangement.middle.length === 5 &&
    arrangement.back.length === 5;

  const frontEval = evaluateHand(arrangement.front);
  const middleEval = evaluateHand(arrangement.middle);
  const backEval = evaluateHand(arrangement.back);

  if (!isComplete) {
    return {
      isComplete: false,
      isValid: false,
      reason: 'Susunan belum lengkap (3-5-5)',
      frontEval,
      middleEval,
      backEval,
    };
  }

  if (backEval.score < middleEval.score) {
    return {
      isComplete: true,
      isValid: false,
      reason: 'Salah Susun: Bawah harus lebih kuat atau sama dengan Tengah',
      frontEval,
      middleEval,
      backEval,
    };
  }

  if (middleEval.score < frontEval.score) {
    return {
      isComplete: true,
      isValid: false,
      reason: 'Salah Susun: Tengah harus lebih kuat atau sama dengan Atas',
      frontEval,
      middleEval,
      backEval,
    };
  }

  return {
    isComplete: true,
    isValid: true,
    reason: 'Susunan Sah (Bawah ≥ Tengah ≥ Atas)',
    frontEval,
    middleEval,
    backEval,
  };
}

export interface SpecialHandInfo {
  id: string;
  title: string;
  description: string;
}

export function detectSpecialHand(cards: string[]): SpecialHandInfo | null {
  if (cards.length !== 13) return null;
  const parsed = cards.map(parseCard);
  const rankCounts = new Map<number, number>();
  const suitCounts = new Map<Suit, number>();

  for (const c of parsed) {
    rankCounts.set(c.rank, (rankCounts.get(c.rank) ?? 0) + 1);
    suitCounts.set(c.suit, (suitCounts.get(c.suit) ?? 0) + 1);
  }

  // 1. Royal Dragon / Dragon (13 distinct ranks 2..A)
  if (rankCounts.size === 13) {
    if (suitCounts.size === 1) {
      return {
        id: 'royal_dragon',
        title: 'Royal Dragon (Naga Satu Warna)',
        description: 'Semua 13 kartu berurutan A–2 dengan kembang yang sama.',
      };
    }
    return {
      id: 'dragon',
      title: 'Dragon (Naga A–2)',
      description: 'Memiliki 13 kartu berurutan lengkap dari 2 sampai As.',
    };
  }

  // 2. Six Pairs (6 pasang + 1 ganjil)
  let pairCount = 0;
  let threeCount = 0;
  let fourCount = 0;
  for (const cnt of rankCounts.values()) {
    if (cnt === 2) pairCount++;
    else if (cnt === 3) threeCount++;
    else if (cnt === 4) fourCount++;
  }
  if (pairCount === 6 || (pairCount === 4 && fourCount === 1)) {
    return {
      id: 'six_pairs',
      title: 'Six Pairs (6 Pasang)',
      description: 'Kombinasi spesial berisi 6 pasang kartu di tangan.',
    };
  }

  // 3. Three Flushes (3 kartu 1 kembang + 5 kartu 1 kembang + 5 kartu 1 kembang)
  const suitSizes = [...suitCounts.values()].sort((a, b) => a - b);
  if (
    (suitSizes.length === 3 && suitSizes[0] === 3 && suitSizes[1] === 5 && suitSizes[2] === 5) ||
    (suitSizes.length === 2 && ((suitSizes[0] === 3 && suitSizes[1] === 10) || (suitSizes[0] === 5 && suitSizes[1] === 8))) ||
    suitSizes.length === 1
  ) {
    return {
      id: 'three_flushes',
      title: 'Three Flushes (3 Warna)',
      description: 'Atas (3), Tengah (5), dan Bawah (5) masing-masing bisa satu kembang.',
    };
  }

  // 4. All Red or All Black
  const allRed = parsed.every((c) => c.isRed);
  const allBlack = parsed.every((c) => !c.isRed);
  if (allRed) {
    return {
      id: 'all_red',
      title: 'Semua Merah (♥/♦)',
      description: 'Seluruh 13 kartu berwarna merah (Hati / Wajik).',
    };
  }
  if (allBlack) {
    return {
      id: 'all_black',
      title: 'Semua Hitam (♠/♣)',
      description: 'Seluruh 13 kartu berwarna hitam (Sekop / Keriting).',
    };
  }

  if (threeCount >= 4) {
    return {
      id: 'four_threes',
      title: 'Four Triples (4 Tris)',
      description: 'Memiliki 4 set Three of a Kind di tangan.',
    };
  }

  return null;
}

export interface SolvedSuggestion {
  label: string;
  arrangement: CapsaArrangement;
  frontEval: HandEvaluation;
  middleEval: HandEvaluation;
  backEval: HandEvaluation;
  heuristicScore: number;
}

/**
 * Finds the top 3 distinct valid 3-5-5 Capsa Susun arrangements for 13 cards.
 * Evaluates all 72,072 splits (13C5 * 8C5) in ~5ms using integer arithmetic.
 */
export function solveBestCapsa(cardIds: string[]): SolvedSuggestion[] {
  if (cardIds.length !== 13) return [];

  const parsed = cardIds.map(parseCard);
  const ranks = parsed.map((c) => c.rank);
  const suits = parsed.map((c) => SUIT_VALUE[c.suit]);

  interface Candidate {
    backIdx: [number, number, number, number, number];
    midIdx: [number, number, number, number, number];
    frontIdx: [number, number, number];
    bScore: number;
    mScore: number;
    fScore: number;
    heuristic: number;
    sig: string;
  }

  const topCandidates: Candidate[] = [];
  const seenSigs = new Set<string>();

  const rem8 = new Array<number>(8);
  const front3 = new Array<number>(3);

  // Iterate 13C5 for Back (Bawah)
  for (let b0 = 0; b0 <= 8; b0++) {
    for (let b1 = b0 + 1; b1 <= 9; b1++) {
      for (let b2 = b1 + 1; b2 <= 10; b2++) {
        for (let b3 = b2 + 1; b3 <= 11; b3++) {
          for (let b4 = b3 + 1; b4 <= 12; b4++) {
            const bScore = evaluate5CardScore(
              [ranks[b0], ranks[b1], ranks[b2], ranks[b3], ranks[b4]],
              [suits[b0], suits[b1], suits[b2], suits[b3], suits[b4]],
            );

            // Collect remaining 8 indices
            let ri = 0;
            for (let idx = 0; idx < 13; idx++) {
              if (idx !== b0 && idx !== b1 && idx !== b2 && idx !== b3 && idx !== b4) {
                rem8[ri++] = idx;
              }
            }

            // Iterate 8C5 for Middle (Tengah)
            for (let m0 = 0; m0 <= 3; m0++) {
              for (let m1 = m0 + 1; m1 <= 4; m1++) {
                for (let m2 = m1 + 1; m2 <= 5; m2++) {
                  for (let m3 = m2 + 1; m3 <= 6; m3++) {
                    for (let m4 = m3 + 1; m4 <= 7; m4++) {
                      const i0 = rem8[m0];
                      const i1 = rem8[m1];
                      const i2 = rem8[m2];
                      const i3 = rem8[m3];
                      const i4 = rem8[m4];

                      const mScore = evaluate5CardScore(
                        [ranks[i0], ranks[i1], ranks[i2], ranks[i3], ranks[i4]],
                        [suits[i0], suits[i1], suits[i2], suits[i3], suits[i4]],
                      );

                      if (bScore < mScore) continue;

                      // Collect remaining 3 indices for Front (Atas)
                      let fi = 0;
                      for (let j = 0; j < 8; j++) {
                        if (j !== m0 && j !== m1 && j !== m2 && j !== m3 && j !== m4) {
                          front3[fi++] = rem8[j];
                        }
                      }

                      const f0 = front3[0];
                      const f1 = front3[1];
                      const f2 = front3[2];
                      const fScore = evaluate3CardScore(ranks[f0], ranks[f1], ranks[f2]);

                      if (mScore < fScore) continue;

                      const bCat = Math.floor(bScore / 759375);
                      const mCat = Math.floor(mScore / 759375);
                      const fCat = Math.floor(fScore / 759375);

                      // Capsa Susun expected point heuristic (values bonuses in Front/Middle/Back)
                      let bonus = 0;
                      if (fCat === 3) bonus += 2.2; // Three of a kind in Front (+2 bonus)
                      else if (fCat === 1) bonus += 0.4 + (ranks[f0] + ranks[f1] + ranks[f2]) * 0.01;
                      if (mCat === 6) bonus += 1.2; // Full House in Middle (+1 bonus)
                      if (mCat >= 7) bonus += 4.5; // Four of a kind / SF in Middle
                      if (bCat >= 7) bonus += 3.5; // Four of a kind / SF in Back

                      const heuristic =
                        bonus +
                        fCat * 1.4 +
                        mCat * 1.3 +
                        bCat * 1.15 +
                        (fScore / 759375) * 0.35 +
                        (mScore / 759375) * 0.35 +
                        (bScore / 759375) * 0.3;

                      const sig = `${fCat}-${Math.floor((fScore % 759375) / 50625)}|${mCat}-${Math.floor((mScore % 759375) / 50625)}|${bCat}-${Math.floor((bScore % 759375) / 50625)}`;

                      if (topCandidates.length < 24 || heuristic > topCandidates[topCandidates.length - 1].heuristic) {
                        if (!seenSigs.has(sig)) {
                          seenSigs.add(sig);
                          topCandidates.push({
                            backIdx: [b0, b1, b2, b3, b4],
                            midIdx: [i0, i1, i2, i3, i4],
                            frontIdx: [f0, f1, f2],
                            bScore,
                            mScore,
                            fScore,
                            heuristic,
                            sig,
                          });
                          topCandidates.sort((x, y) => y.heuristic - x.heuristic);
                          if (topCandidates.length > 24) {
                            topCandidates.pop();
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }

  const labels = ['Rekomendasi Terbaik', 'Opsi Seimbang', 'Variasi Alternatif'];
  return topCandidates.slice(0, 3).map((cand, index) => {
    const front = sortCardsDesc(cand.frontIdx.map((i) => cardIds[i]));
    const middle = sortCardsDesc(cand.midIdx.map((i) => cardIds[i]));
    const back = sortCardsDesc(cand.backIdx.map((i) => cardIds[i]));
    return {
      label: labels[index] ?? `Opsi ${index + 1}`,
      arrangement: { front, middle, back },
      frontEval: evaluateHand(front),
      middleEval: evaluateHand(middle),
      backEval: evaluateHand(back),
      heuristicScore: cand.heuristic,
    };
  });
}

export interface HeadToHeadResult {
  pointsDelta: number; // positive means A wins points from B
  frontWin: -1 | 0 | 1;
  middleWin: -1 | 0 | 1;
  backWin: -1 | 0 | 1;
  isScoop: boolean;
  note: string;
}

export function compareCapsaPlayers(
  arrA: CapsaArrangement,
  arrB: CapsaArrangement,
): HeadToHeadResult {
  const valA = validateArrangement(arrA);
  const valB = validateArrangement(arrB);

  if (!valA.isValid && !valB.isValid) {
    return {
      pointsDelta: 0,
      frontWin: 0,
      middleWin: 0,
      backWin: 0,
      isScoop: false,
      note: 'Keduanya salah susun',
    };
  }
  if (!valA.isValid && valB.isValid) {
    return {
      pointsDelta: -6,
      frontWin: -1,
      middleWin: -1,
      backWin: -1,
      isScoop: true,
      note: 'Salah susun (kalah tembus)',
    };
  }
  if (valA.isValid && !valB.isValid) {
    return {
      pointsDelta: 6,
      frontWin: 1,
      middleWin: 1,
      backWin: 1,
      isScoop: true,
      note: 'Lawan salah susun (tembus)',
    };
  }

  const cmpRow = (aScore: number, bScore: number): -1 | 0 | 1 =>
    aScore > bScore ? 1 : aScore < bScore ? -1 : 0;

  const frontWin = cmpRow(valA.frontEval.score, valB.frontEval.score);
  const middleWin = cmpRow(valA.middleEval.score, valB.middleEval.score);
  const backWin = cmpRow(valA.backEval.score, valB.backEval.score);

  const bonusFront = (ev: HandEvaluation) => (ev.category === 3 ? 2 : 0);
  const bonusMiddle = (ev: HandEvaluation) =>
    ev.category === 6 ? 1 : ev.category === 7 ? 7 : ev.category >= 8 ? 9 : 0;
  const bonusBack = (ev: HandEvaluation) =>
    ev.category === 7 ? 3 : ev.category >= 8 ? 4 : 0;

  let pts = 0;
  if (frontWin === 1) pts += 1 + bonusFront(valA.frontEval);
  else if (frontWin === -1) pts -= 1 + bonusFront(valB.frontEval);

  if (middleWin === 1) pts += 1 + bonusMiddle(valA.middleEval);
  else if (middleWin === -1) pts -= 1 + bonusMiddle(valB.middleEval);

  if (backWin === 1) pts += 1 + bonusBack(valA.backEval);
  else if (backWin === -1) pts -= 1 + bonusBack(valB.backEval);

  const isScoop =
    (frontWin === 1 && middleWin === 1 && backWin === 1) ||
    (frontWin === -1 && middleWin === -1 && backWin === -1);

  if (isScoop) {
    pts *= 2;
  }

  return {
    pointsDelta: pts,
    frontWin,
    middleWin,
    backWin,
    isScoop,
    note: isScoop ? (pts > 0 ? 'Tembus (×2)' : 'Kena Tembus (×2)') : `${frontWin + middleWin + backWin > 0 ? 'Unggul' : frontWin + middleWin + backWin < 0 ? 'Kalah' : 'Imbang'}`,
  };
}

export function getCardCategoryName(cat: number): string {
  return CATEGORY_NAMES[cat] ?? 'High Card';
}
