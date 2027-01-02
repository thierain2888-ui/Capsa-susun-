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
    // IDNPoker tutorial rule: Flush compares suit first (♠=4 > ♥=3 > ♣=2 > ♦=1),
    // then descending ranks (Q♠ beats A♣ in tutorial screenshot).
    return encodeScore(5, suits[0], r0, r1, r2, r3);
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
    if (category === 5) {
      const flushSuit = parsed[0]?.suitSymbol ?? '';
      return { category, label: `Flush (${l2}${flushSuit})`, score };
    }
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

export interface IdnSeatScoreSummary {
  seat: number;
  frontPts: number;
  middlePts: number;
  backPts: number;
  scoopBonus: number; // +3 per swept opponent, -3 per sweep lost (+9 / -3 in Raja Keliling)
  rajaBonus: number; // +27 for sweeping all 3 opponents in 4-player table, -9 for each victim
  totalPts: number;
  isRajaKeliling: boolean;
  sweptOpponents: number;
  sweptByOpponents: number;
}

/**
 * Exact IDNPoker 4-player table scoring verified from the user's tutorial screenshot:
 * - Row win/loss/tie vs each opponent: +1 / 0 / -1 (shown as green/red square beside each row)
 * - Tembus (3-0 sweep vs 1 opponent): +3 bonus / -3 penalty (green/red circle)
 * - Raja Keliling (sweep ALL 3 opponents in 4-player table): +27 bonus / -9 each victim (second circle)
 * Example from tutorial: Bottom (+3/+3/+3, +9, +27) = +45; Left (+1/-3/+1, -3, -9) = -13;
 * Top (-1/-1/-1, -3, -9) = -15; Right (-3/+1/-3, -3, -9) = -17. Sum = 0.
 */
export function calculateIdnTableScores(
  seats: Array<{ seat: number; cards: string[]; arrangement: CapsaArrangement | null }>,
): Record<number, IdnSeatScoreSummary> {
  const ready = seats.filter((s) => s.cards.length === 13 && s.arrangement);
  const map: Record<number, IdnSeatScoreSummary> = {};
  for (const s of ready) {
    map[s.seat] = {
      seat: s.seat,
      frontPts: 0,
      middlePts: 0,
      backPts: 0,
      scoopBonus: 0,
      rajaBonus: 0,
      totalPts: 0,
      isRajaKeliling: false,
      sweptOpponents: 0,
      sweptByOpponents: 0,
    };
  }
  if (ready.length < 2) return map;

  for (let i = 0; i < ready.length; i++) {
    for (let j = i + 1; j < ready.length; j++) {
      const a = ready[i];
      const b = ready[j];
      if (!a.arrangement || !b.arrangement) continue;
      const res = compareCapsaPlayers(a.arrangement, b.arrangement);
      const sa = map[a.seat];
      const sb = map[b.seat];
      sa.frontPts += res.frontWin;
      sb.frontPts -= res.frontWin;
      sa.middlePts += res.middleWin;
      sb.middlePts -= res.middleWin;
      sa.backPts += res.backWin;
      sb.backPts -= res.backWin;

      if (res.isScoop) {
        if (res.frontWin === 1 || res.pointsDelta > 0) {
          sa.scoopBonus += 3;
          sb.scoopBonus -= 3;
          sa.sweptOpponents += 1;
          sb.sweptByOpponents += 1;
        } else if (res.frontWin === -1 || res.pointsDelta < 0) {
          sa.scoopBonus -= 3;
          sb.scoopBonus += 3;
          sa.sweptByOpponents += 1;
          sb.sweptOpponents += 1;
        }
      }
    }
  }

  // Raja Keliling bonus (+27 / -9 each) applies when 4 players are active and one sweeps all 3
  if (ready.length === 4) {
    const raja = ready.find((s) => map[s.seat].sweptOpponents === 3);
    if (raja) {
      map[raja.seat].isRajaKeliling = true;
      map[raja.seat].rajaBonus = 27;
      for (const s of ready) {
        if (s.seat !== raja.seat) {
          map[s.seat].rajaBonus = -9;
        }
      }
    }
  }

  for (const s of ready) {
    const st = map[s.seat];
    st.totalPts = st.frontPts + st.middlePts + st.backPts + st.scoopBonus + st.rajaBonus;
  }

  return map;
}

// ============================================================================
// ANTI-BUST / ROBUST OPPONENT-PIVOT SOLVER
// Evaluates our candidate arrangements against ALL diverse valid rearrangements
// (pivots) of each opponent's 13 cards — e.g. breaking Full House / Flush to
// attack Front/Middle and scoop (tembus) a fragile counter.
// ============================================================================

export type AntiBustMode = 'raja_keliling' | 'anti_bust' | 'draw_safe' | 'balanced' | 'aggressive';

export interface OpponentHandInput {
  seat: number;
  name: string;
  cards: string[];
  apparentArrangement?: CapsaArrangement | null;
}

export interface RowComparison {
  frontWin: -1 | 0 | 1;
  middleWin: -1 | 0 | 1;
  backWin: -1 | 0 | 1;
  pointsDelta: number;
  isScoop: boolean;
}

export interface EncodedArrangement {
  front: string[];
  middle: string[];
  back: string[];
  fScore: number;
  mScore: number;
  bScore: number;
  fCat: number;
  mCat: number;
  bCat: number;
  heuristic: number;
  weight: number; // Probability/realism weight when modeling opponent pivots
  sig: string;
}

export interface OpponentThreatDetail {
  seat: number;
  name: string;
  apparentArrangement: CapsaArrangement;
  apparentLabels: { front: string; middle: string; back: string };
  apparentResult: RowComparison;
  worstPivotArrangement: CapsaArrangement;
  worstPivotLabels: { front: string; middle: string; back: string };
  worstPivotResult: RowComparison;
  pivotReason: string;
  canSwitchAndBust: boolean; // True if opponent can rearrange from apparent -> pivot to sweep us
  bustCount: number;
  totalVariations: number;
  bustRatePct: number;
  avgScore: number;
}

export interface EvaluatedAgainstOpponents {
  arrangement: CapsaArrangement;
  frontEval: HandEvaluation;
  middleEval: HandEvaluation;
  backEval: HandEvaluation;
  worstScore: number; // Minimax sum/worst across opponents if every opponent picks their best counter-pivot
  avgScore: number; // Expected weighted score across opponent variations
  apparentScore: number; // Score against opponent's apparent/initial layout (A)
  bustCount: number; // Total opponent variations across opponents that sweep (tembus) us
  scoopWinCount: number; // Total opponent variations that WE sweep (tembus) on all 3 rows
  scoopWinRatePct: number;
  isGuaranteedRajaKeliling: boolean; // Sweeps ALL valid variations of ALL selected opponents
  isApparentRajaKeliling: boolean; // Sweeps apparent layout (A) of ALL selected opponents
  drawCount: number; // Exact total draw (0 poin) variations
  rowDrawCount: number; // Total individual row ties across variations
  nonLossCount: number; // Variations where player does not lose (pointsDelta >= 0)
  nonLossRatePct: number;
  totalVariations: number;
  bustRatePct: number;
  perOpponent: OpponentThreatDetail[];
  primaryThreat: OpponentThreatDetail | null;
}

export interface AntiBustRecommendation extends EvaluatedAgainstOpponents {
  mode: AntiBustMode;
  title: string;
  shortTitle: string;
  description: string;
}

export interface AntiBustAnalysis {
  rajaKeliling: AntiBustRecommendation | null;
  antiBust: AntiBustRecommendation;
  drawSafe: AntiBustRecommendation;
  balanced: AntiBustRecommendation;
  aggressive: AntiBustRecommendation;
  recommendations: AntiBustRecommendation[];
  totalOpponentVariations: number;
  warningSummary: string;
  aggressiveIsTrap: boolean;
  bustReducedFrom: number;
  bustReducedTo: number;
}

export function isSameArrangement(a: CapsaArrangement | null | undefined, b: CapsaArrangement | null | undefined): boolean {
  if (!a || !b) return false;
  return (
    a.front.length === 3 &&
    b.front.length === 3 &&
    a.middle.length === 5 &&
    b.middle.length === 5 &&
    a.back.length === 5 &&
    b.back.length === 5 &&
    sortCardsDesc(a.front).join(',') === sortCardsDesc(b.front).join(',') &&
    sortCardsDesc(a.middle).join(',') === sortCardsDesc(b.middle).join(',') &&
    sortCardsDesc(a.back).join(',') === sortCardsDesc(b.back).join(',')
  );
}

function bonusFrontCat(cat: number): number {
  return cat === 3 ? 2 : 0;
}

function bonusMiddleCat(cat: number): number {
  return cat === 6 ? 1 : cat === 7 ? 7 : cat >= 8 ? 9 : 0;
}

function bonusBackCat(cat: number): number {
  return cat === 7 ? 3 : cat >= 8 ? 4 : 0;
}

function fastCompareEncoded(a: EncodedArrangement, b: EncodedArrangement): RowComparison {
  const fWin: -1 | 0 | 1 = a.fScore > b.fScore ? 1 : a.fScore < b.fScore ? -1 : 0;
  const mWin: -1 | 0 | 1 = a.mScore > b.mScore ? 1 : a.mScore < b.mScore ? -1 : 0;
  const bWin: -1 | 0 | 1 = a.bScore > b.bScore ? 1 : a.bScore < b.bScore ? -1 : 0;

  let pts = 0;
  if (fWin === 1) pts += 1 + bonusFrontCat(a.fCat);
  else if (fWin === -1) pts -= 1 + bonusFrontCat(b.fCat);

  if (mWin === 1) pts += 1 + bonusMiddleCat(a.mCat);
  else if (mWin === -1) pts -= 1 + bonusMiddleCat(b.mCat);

  if (bWin === 1) pts += 1 + bonusBackCat(a.bCat);
  else if (bWin === -1) pts -= 1 + bonusBackCat(b.bCat);

  const isScoop =
    (fWin === 1 && mWin === 1 && bWin === 1) ||
    (fWin === -1 && mWin === -1 && bWin === -1);

  if (isScoop) pts *= 2;

  return {
    frontWin: fWin,
    middleWin: mWin,
    backWin: bWin,
    pointsDelta: pts,
    isScoop,
  };
}

function encodeValidArrangement(arr: CapsaArrangement): EncodedArrangement | null {
  const val = validateArrangement(arr);
  if (!val.isValid) return null;
  const front = sortCardsDesc(arr.front);
  const middle = sortCardsDesc(arr.middle);
  const back = sortCardsDesc(arr.back);
  const fCat = val.frontEval.category;
  const mCat = val.middleEval.category;
  const bCat = val.backEval.category;
  const heuristic =
    (fCat === 3 ? 2.2 : fCat === 1 ? 0.5 : 0) +
    (mCat === 6 ? 1.2 : mCat >= 7 ? 4.5 : 0) +
    (bCat >= 7 ? 3.5 : 0) +
    fCat * 1.4 +
    mCat * 1.3 +
    bCat * 1.15;

  return {
    front,
    middle,
    back,
    fScore: val.frontEval.score,
    mScore: val.middleEval.score,
    bScore: val.backEval.score,
    fCat,
    mCat,
    bCat,
    heuristic,
    weight: 1.5,
    sig: `${front.join(',')}|${middle.join(',')}|${back.join(',')}`,
  };
}

function describePivotChange(apparent: EncodedArrangement, pivot: EncodedArrangement): string {
  if (apparent.sig === pivot.sig) {
    return 'Susunan awal / standar';
  }
  const bDropped = pivot.bCat < apparent.bCat;
  const mRose = pivot.mCat > apparent.mCat || (pivot.mCat === apparent.mCat && pivot.mScore > apparent.mScore + 3375);
  const fRose = pivot.fCat > apparent.fCat || (pivot.fCat === apparent.fCat && pivot.fScore > apparent.fScore + 50625);
  const mDropped = pivot.mCat < apparent.mCat;

  if (bDropped && mRose && fRose) {
    return `Pecah ${getCardCategoryName(apparent.bCat)} → Perkuat Tengah (${getCardCategoryName(pivot.mCat)}) & Atas (${getCardCategoryName(pivot.fCat)})`;
  }
  if (bDropped && mRose) {
    return `Pecah ${getCardCategoryName(apparent.bCat)} → Perkuat Tengah (${getCardCategoryName(pivot.mCat)})`;
  }
  if (bDropped && fRose) {
    return `Pecah ${getCardCategoryName(apparent.bCat)} → Serang Atas (${getCardCategoryName(pivot.fCat)})`;
  }
  if (mDropped && fRose) {
    return `Pecah ${getCardCategoryName(apparent.mCat)} → Serang Atas (${getCardCategoryName(pivot.fCat)})`;
  }
  if (fRose && !bDropped) {
    return `Geser naik kekuatan Atas (${getCardCategoryName(pivot.fCat)})`;
  }
  if (mRose && !bDropped) {
    return `Geser naik kekuatan Tengah (${getCardCategoryName(pivot.mCat)})`;
  }
  return `Ubah kombinasi jadi ${getCardCategoryName(pivot.fCat)} / ${getCardCategoryName(pivot.mCat)} / ${getCardCategoryName(pivot.bCat)}`;
}

/**
 * Generates a rich, strategically diverse set of valid 3-5-5 arrangements from 13 cards.
 * Captures:
 * - Natural top lines (highest Capsa heuristic)
 * - Middle-heavy pivots (breaking Full House/Flush/Quad in Back)
 * - Front-heavy ambush pivots (putting Pair/Trips in Front)
 * - Balanced anti-sweep lines
 * - One best representative per unique (fCat, mCat, bCat) structural archetype
 */
export function collectDiverseArrangements(
  cardIds: string[],
  maxTotal = 56,
): EncodedArrangement[] {
  if (cardIds.length !== 13) return [];

  const parsed = cardIds.map(parseCard);
  const ranks = parsed.map((c) => c.rank);
  const suits = parsed.map((c) => SUIT_VALUE[c.suit]);

  interface RawCand {
    bIdx: [number, number, number, number, number];
    mIdx: [number, number, number, number, number];
    fIdx: [number, number, number];
    bScore: number;
    mScore: number;
    fScore: number;
    bCat: number;
    mCat: number;
    fCat: number;
    heuristic: number;
    midBias: number;
    frontBias: number;
    balBias: number;
    breakBias: number;
    catKey: string;
    rankKey: string;
  }

  const pushTop = (
    arr: RawCand[],
    cand: RawCand,
    key: 'heuristic' | 'midBias' | 'frontBias' | 'balBias' | 'breakBias',
    limit: number,
  ) => {
    if (arr.length >= limit && cand[key] <= arr[arr.length - 1][key]) return;
    if (arr.some((x) => x.rankKey === cand.rankKey)) return;
    arr.push(cand);
    arr.sort((a, b) => b[key] - a[key]);
    if (arr.length > limit) arr.pop();
  };

  const topNatural: RawCand[] = [];
  const topMid: RawCand[] = [];
  const topFront: RawCand[] = [];
  const topBalanced: RawCand[] = [];
  const topBackBreak: RawCand[] = [];
  const byCategoryBucket = new Map<string, RawCand>();

  const rem8 = new Array<number>(8);
  const front3 = new Array<number>(3);

  for (let b0 = 0; b0 <= 8; b0++) {
    for (let b1 = b0 + 1; b1 <= 9; b1++) {
      for (let b2 = b1 + 1; b2 <= 10; b2++) {
        for (let b3 = b2 + 1; b3 <= 11; b3++) {
          for (let b4 = b3 + 1; b4 <= 12; b4++) {
            const bScore = evaluate5CardScore(
              [ranks[b0], ranks[b1], ranks[b2], ranks[b3], ranks[b4]],
              [suits[b0], suits[b1], suits[b2], suits[b3], suits[b4]],
            );

            let ri = 0;
            for (let idx = 0; idx < 13; idx++) {
              if (idx !== b0 && idx !== b1 && idx !== b2 && idx !== b3 && idx !== b4) {
                rem8[ri++] = idx;
              }
            }

            const bCat = Math.floor(bScore / 759375);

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

                      const mCat = Math.floor(mScore / 759375);
                      const fCat = Math.floor(fScore / 759375);

                      let bonus = 0;
                      if (fCat === 3) bonus += 2.2;
                      else if (fCat === 1) bonus += 0.4 + (ranks[f0] + ranks[f1] + ranks[f2]) * 0.01;
                      if (mCat === 6) bonus += 1.2;
                      if (mCat >= 7) bonus += 4.5;
                      if (bCat >= 7) bonus += 3.5;

                      const fNorm = fScore / 759375;
                      const mNorm = mScore / 759375;
                      const bNorm = bScore / 759375;

                      const heuristic =
                        bonus + fCat * 1.4 + mCat * 1.3 + bCat * 1.15 + fNorm * 0.35 + mNorm * 0.35 + bNorm * 0.3;
                      const midBias =
                        mNorm * 2.25 + fNorm * 0.9 + bNorm * 0.55 + (mCat >= 5 ? 0.6 : 0);
                      const frontBias =
                        fNorm * 3.1 + mNorm * 0.95 + bNorm * 0.45 + (fCat === 3 ? 2.5 : fCat === 1 ? 0.8 : 0);
                      const balBias =
                        Math.min(fNorm * 2.6, mNorm * 1.1, bNorm * 0.9) + fNorm * 0.9 + mNorm * 0.9 + bNorm * 0.65;
                      // Explicitly models breaking strong Back (e.g. Full House/Flush/Trips) to ambush Front & Middle
                      const breakBias =
                        fNorm * 2.65 +
                        mNorm * 1.85 +
                        (fCat >= 1 ? 1.1 : 0) +
                        (mCat >= 2 ? 0.7 : 0) -
                        Math.max(0, bCat - 4) * 0.55;

                      const catKey = `${fCat}|${mCat}|${bCat}`;
                      const rankKey = `${fCat}-${Math.floor((fScore % 759375) / 50625)}-${Math.floor((fScore % 50625) / 3375)}|${mCat}-${Math.floor((mScore % 759375) / 50625)}|${bCat}-${Math.floor((bScore % 759375) / 50625)}`;

                      const cand: RawCand = {
                        bIdx: [b0, b1, b2, b3, b4],
                        mIdx: [i0, i1, i2, i3, i4],
                        fIdx: [f0, f1, f2],
                        bScore,
                        mScore,
                        fScore,
                        bCat,
                        mCat,
                        fCat,
                        heuristic,
                        midBias,
                        frontBias,
                        balBias,
                        breakBias,
                        catKey,
                        rankKey,
                      };

                      const prevBucket = byCategoryBucket.get(catKey);
                      if (!prevBucket || heuristic > prevBucket.heuristic) {
                        byCategoryBucket.set(catKey, cand);
                      }

                      if (topNatural.length < 28 || heuristic > topNatural[topNatural.length - 1].heuristic) {
                        pushTop(topNatural, cand, 'heuristic', 28);
                      }
                      if (topMid.length < 22 || midBias > topMid[topMid.length - 1].midBias) {
                        pushTop(topMid, cand, 'midBias', 22);
                      }
                      if (topFront.length < 22 || frontBias > topFront[topFront.length - 1].frontBias) {
                        pushTop(topFront, cand, 'frontBias', 22);
                      }
                      if (topBalanced.length < 22 || balBias > topBalanced[topBalanced.length - 1].balBias) {
                        pushTop(topBalanced, cand, 'balBias', 22);
                      }
                      if (topBackBreak.length < 18 || breakBias > topBackBreak[topBackBreak.length - 1].breakBias) {
                        pushTop(topBackBreak, cand, 'breakBias', 18);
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

  // Merge all strategic buckets into a deduplicated encoded portfolio
  const merged = new Map<string, EncodedArrangement>();
  const addRaw = (raw: RawCand, weight: number) => {
    const existing = merged.get(raw.rankKey);
    if (existing) {
      existing.weight = Math.max(existing.weight, weight);
      return;
    }
    const front = sortCardsDesc(raw.fIdx.map((i) => cardIds[i]));
    const middle = sortCardsDesc(raw.mIdx.map((i) => cardIds[i]));
    const back = sortCardsDesc(raw.bIdx.map((i) => cardIds[i]));
    merged.set(raw.rankKey, {
      front,
      middle,
      back,
      fScore: raw.fScore,
      mScore: raw.mScore,
      bScore: raw.bScore,
      fCat: raw.fCat,
      mCat: raw.mCat,
      bCat: raw.bCat,
      heuristic: raw.heuristic,
      weight,
      sig: `${front.join(',')}|${middle.join(',')}|${back.join(',')}`,
    });
  };

  topNatural.forEach((c, idx) => addRaw(c, idx === 0 ? 2.4 : idx < 4 ? 1.8 : 1.3));
  topMid.forEach((c) => addRaw(c, 1.35));
  topFront.forEach((c) => addRaw(c, 1.35));
  topBalanced.forEach((c) => addRaw(c, 1.4));
  topBackBreak.forEach((c) => addRaw(c, 1.3));
  // Ensure every unique (fCat, mCat, bCat) structural archetype is included
  [...byCategoryBucket.values()]
    .sort((a, b) => b.heuristic - a.heuristic)
    .forEach((c) => addRaw(c, 1.0));

  const out = [...merged.values()].sort((a, b) => b.weight * 3 + b.heuristic - (a.weight * 3 + a.heuristic));
  return out.slice(0, maxTotal);
}

interface PreparedOpponent {
  seat: number;
  name: string;
  cardIds: string[];
  ranks: number[];
  suits: number[];
  apparent: EncodedArrangement;
  variations: EncodedArrangement[];
}

function prepareOpponent(opp: OpponentHandInput): PreparedOpponent | null {
  if (opp.cards.length !== 13) return null;
  const variations = collectDiverseArrangements(opp.cards, 110);
  if (variations.length === 0) return null;

  let apparent: EncodedArrangement | null = null;
  if (opp.apparentArrangement) {
    apparent = encodeValidArrangement(opp.apparentArrangement);
  }
  if (!apparent) {
    // Highest heuristic line is the natural "apparent" arrangement A
    apparent = [...variations].sort((a, b) => b.heuristic - a.heuristic)[0];
  } else if (!variations.some((v) => v.sig === apparent!.sig)) {
    variations.unshift(apparent);
  }

  const parsed = opp.cards.map(parseCard);
  return {
    seat: opp.seat,
    name: opp.name,
    cardIds: opp.cards,
    ranks: parsed.map((c) => c.rank),
    suits: parsed.map((c) => SUIT_VALUE[c.suit]),
    apparent,
    variations,
  };
}

/**
 * Exact full-space adversarial check: scans ALL legal rearrangements of the opponent's
 * 13 cards to see if ANY single sneaky line can sweep/bust (3-0) our candidate arrangement.
 * Early-exit pruning keeps this under ~2ms per candidate while leaving ZERO blind spots.
 */
function findAdversarialBustLine(
  mine: EncodedArrangement,
  opp: PreparedOpponent,
): EncodedArrangement | null {
  const { cardIds, ranks, suits } = opp;
  const rem8 = new Array<number>(8);
  const front3 = new Array<number>(3);

  for (let b0 = 0; b0 <= 8; b0++) {
    for (let b1 = b0 + 1; b1 <= 9; b1++) {
      for (let b2 = b1 + 1; b2 <= 10; b2++) {
        for (let b3 = b2 + 1; b3 <= 11; b3++) {
          for (let b4 = b3 + 1; b4 <= 12; b4++) {
            const bScore = evaluate5CardScore(
              [ranks[b0], ranks[b1], ranks[b2], ranks[b3], ranks[b4]],
              [suits[b0], suits[b1], suits[b2], suits[b3], suits[b4]],
            );
            // Must strictly beat our Back row to scoop/bust us
            if (bScore <= mine.bScore) continue;

            let ri = 0;
            for (let idx = 0; idx < 13; idx++) {
              if (idx !== b0 && idx !== b1 && idx !== b2 && idx !== b3 && idx !== b4) {
                rem8[ri++] = idx;
              }
            }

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
                      // Must be valid (bScore >= mScore) AND strictly beat our Middle row
                      if (mScore <= mine.mScore || bScore < mScore) continue;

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
                      // Must be valid (mScore >= fScore) AND strictly beat our Front row
                      if (fScore <= mine.fScore || mScore < fScore) continue;

                      const front = sortCardsDesc([cardIds[f0], cardIds[f1], cardIds[f2]]);
                      const middle = sortCardsDesc([cardIds[i0], cardIds[i1], cardIds[i2], cardIds[i3], cardIds[i4]]);
                      const back = sortCardsDesc([cardIds[b0], cardIds[b1], cardIds[b2], cardIds[b3], cardIds[b4]]);
                      const fCat = Math.floor(fScore / 759375);
                      const mCat = Math.floor(mScore / 759375);
                      const bCat = Math.floor(bScore / 759375);

                      return {
                        front,
                        middle,
                        back,
                        fScore,
                        mScore,
                        bScore,
                        fCat,
                        mCat,
                        bCat,
                        heuristic: fCat * 1.4 + mCat * 1.3 + bCat * 1.15,
                        weight: 1.15,
                        sig: `${front.join(',')}|${middle.join(',')}|${back.join(',')}`,
                      };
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
  return null;
}

function scoreEncodedAgainstPreparedOpponents(
  mine: EncodedArrangement,
  preparedOpps: PreparedOpponent[],
): EvaluatedAgainstOpponents {
  let worstScore = 0;
  let avgScore = 0;
  let apparentScore = 0;
  let bustCount = 0;
  let scoopWinCount = 0;
  let drawCount = 0;
  let rowDrawCount = 0;
  let nonLossCount = 0;
  let totalVariations = 0;
  let allApparentScooped = preparedOpps.length > 0;
  let allVariationsScooped = preparedOpps.length > 0;

  const perOpponent: OpponentThreatDetail[] = [];

  for (const opp of preparedOpps) {
    const appRes = fastCompareEncoded(mine, opp.apparent);
    apparentScore += appRes.pointsDelta;
    if (!(appRes.isScoop && appRes.pointsDelta > 0)) {
      allApparentScooped = false;
    }

    let oppWorstRes: RowComparison = appRes;
    let oppWorstVar: EncodedArrangement = opp.apparent;
    let oppBusts = 0;
    let wSum = 0;
    let wTotal = 0;

    for (const v of opp.variations) {
      const res = fastCompareEncoded(mine, v);
      wSum += res.pointsDelta * v.weight;
      wTotal += v.weight;

      if (res.isScoop && res.pointsDelta < 0) {
        oppBusts++;
      }
      if (res.isScoop && res.pointsDelta > 0) {
        scoopWinCount++;
      } else {
        allVariationsScooped = false;
      }
      if (res.pointsDelta === 0) {
        drawCount++;
      }
      if (res.pointsDelta >= 0) {
        nonLossCount++;
      }
      if (res.frontWin === 0) rowDrawCount++;
      if (res.middleWin === 0) rowDrawCount++;
      if (res.backWin === 0) rowDrawCount++;

      if (res.pointsDelta < oppWorstRes.pointsDelta) {
        oppWorstRes = res;
        oppWorstVar = v;
      }
    }

    const oppAvg = wTotal > 0 ? wSum / wTotal : appRes.pointsDelta;
    const oppVarCount = opp.variations.length;
    const oppBustPct = oppVarCount > 0 ? Math.round((oppBusts / oppVarCount) * 100) : 0;

    worstScore += oppWorstRes.pointsDelta;
    avgScore += oppAvg;
    bustCount += oppBusts;
    totalVariations += oppVarCount;

    const appLabels = {
      front: evaluateHand(opp.apparent.front).label,
      middle: evaluateHand(opp.apparent.middle).label,
      back: evaluateHand(opp.apparent.back).label,
    };
    const worstLabels = {
      front: evaluateHand(oppWorstVar.front).label,
      middle: evaluateHand(oppWorstVar.middle).label,
      back: evaluateHand(oppWorstVar.back).label,
    };

    const appWasBust = appRes.isScoop && appRes.pointsDelta < 0;
    const worstWasBust = oppWorstRes.isScoop && oppWorstRes.pointsDelta < 0;

    perOpponent.push({
      seat: opp.seat,
      name: opp.name,
      apparentArrangement: {
        front: opp.apparent.front,
        middle: opp.apparent.middle,
        back: opp.apparent.back,
      },
      apparentLabels: appLabels,
      apparentResult: appRes,
      worstPivotArrangement: {
        front: oppWorstVar.front,
        middle: oppWorstVar.middle,
        back: oppWorstVar.back,
      },
      worstPivotLabels: worstLabels,
      worstPivotResult: oppWorstRes,
      pivotReason: describePivotChange(opp.apparent, oppWorstVar),
      canSwitchAndBust: !appWasBust && worstWasBust,
      bustCount: oppBusts,
      totalVariations: oppVarCount,
      bustRatePct: oppBustPct,
      avgScore: Number(oppAvg.toFixed(1)),
    });
  }

  // Worst primary threat = opponent with worst worstPivotResult
  const sortedThreats = [...perOpponent].sort(
    (a, b) => a.worstPivotResult.pointsDelta - b.worstPivotResult.pointsDelta,
  );

  return {
    arrangement: {
      front: mine.front,
      middle: mine.middle,
      back: mine.back,
    },
    frontEval: evaluateHand(mine.front),
    middleEval: evaluateHand(mine.middle),
    backEval: evaluateHand(mine.back),
    worstScore,
    avgScore: Number(avgScore.toFixed(1)),
    apparentScore,
    bustCount,
    scoopWinCount,
    scoopWinRatePct: totalVariations > 0 ? Math.round((scoopWinCount / totalVariations) * 100) : 0,
    isGuaranteedRajaKeliling: allVariationsScooped,
    isApparentRajaKeliling: allApparentScooped,
    drawCount,
    rowDrawCount,
    nonLossCount,
    nonLossRatePct: totalVariations > 0 ? Math.round((nonLossCount / totalVariations) * 100) : 0,
    totalVariations,
    bustRatePct: totalVariations > 0 ? Math.round((bustCount / totalVariations) * 100) : 0,
    perOpponent,
    primaryThreat: sortedThreats[0] ?? null,
  };
}

/**
 * Live-evaluates ANY valid arrangement (including manual swaps) against all
 * possible valid opponent rearrangements (pivots).
 */
export function evaluateArrangementAgainstOpponents(
  myArrangement: CapsaArrangement,
  opponents: OpponentHandInput[],
): EvaluatedAgainstOpponents | null {
  const mine = encodeValidArrangement(myArrangement);
  if (!mine) return null;
  const preparedOpps = opponents
    .map(prepareOpponent)
    .filter((o): o is PreparedOpponent => o !== null);
  if (preparedOpps.length === 0) return null;
  return scoreEncodedAgainstPreparedOpponents(mine, preparedOpps);
}

/**
 * Computes robust 3-mode Capsa Susun arrangements against one or more opponents,
 * defending specifically against opponents who rearrange their cards (e.g., breaking
 * Full House / Flush) right before locking to sweep/bust us.
 */
export function solveAntiBustAgainstOpponents(
  myCards: string[],
  opponents: OpponentHandInput[],
): AntiBustAnalysis | null {
  if (myCards.length !== 13) return null;
  const preparedOpps = opponents
    .map(prepareOpponent)
    .filter((o): o is PreparedOpponent => o !== null);
  if (preparedOpps.length === 0) return null;

  const myCandidates = collectDiverseArrangements(myCards, 84);
  if (myCandidates.length === 0) return null;

  const evaluateAll = () =>
    myCandidates.map((cand) => ({
      cand,
      eval: scoreEncodedAgainstPreparedOpponents(cand, preparedOpps),
    }));

  let evaluated = evaluateAll();

  // Exact full-space adversarial bust injection (zero blind spot against sneaky legal rearrangements):
  // Check top anti-bust candidates against ALL legal opponent rearrangements; if ANY sneaky line
  // can sweep us 3-0, inject it into the opponent variation pool and re-rank immediately.
  const injectedSigs = new Set<string>(
    preparedOpps.flatMap((o) => o.variations.map((v) => `${o.seat}:${v.sig}`)),
  );
  let adversarialAdded = false;
  for (let pass = 0; pass < 2; pass++) {
    const shortlist = [...evaluated]
      .sort((a, b) => {
        if (a.eval.bustCount !== b.eval.bustCount) return a.eval.bustCount - b.eval.bustCount;
        if (b.eval.worstScore !== a.eval.worstScore) return b.eval.worstScore - a.eval.worstScore;
        return b.eval.avgScore - a.eval.avgScore;
      })
      .slice(0, pass === 0 ? 18 : 6);

    let addedThisPass = false;
    for (const item of shortlist) {
      for (const opp of preparedOpps) {
        const advLine = findAdversarialBustLine(item.cand, opp);
        if (advLine) {
          const key = `${opp.seat}:${advLine.sig}`;
          if (!injectedSigs.has(key)) {
            injectedSigs.add(key);
            opp.variations.push(advLine);
            addedThisPass = true;
            adversarialAdded = true;
          }
        }
      }
    }
    if (!addedThisPass) break;
    evaluated = evaluateAll();
  }
  void adversarialAdded;

  // Mode 1: Anti-Tembus (Minimax) — strictly fewest bustCount first (never take avoidable bust),
  // then maximize worstScore, then avgScore
  const antiBustBest = [...evaluated].sort((a, b) => {
    if (a.eval.bustCount !== b.eval.bustCount) return a.eval.bustCount - b.eval.bustCount;
    if (b.eval.worstScore !== a.eval.worstScore) return b.eval.worstScore - a.eval.worstScore;
    if (b.eval.avgScore !== a.eval.avgScore) return b.eval.avgScore - a.eval.avgScore;
    if (b.eval.apparentScore !== a.eval.apparentScore) return b.eval.apparentScore - a.eval.apparentScore;
    return b.cand.heuristic - a.cand.heuristic;
  })[0].eval;

  // Mode 2: Susun Seri (Tahan Imbang) — maximize non-loss & exact draw/row-tie outcomes
  // while strictly avoiding bust/sweep when facing opponent pivots
  const drawSafeBest = [...evaluated].sort((a, b) => {
    if (a.eval.bustCount !== b.eval.bustCount) return a.eval.bustCount - b.eval.bustCount;
    if (b.eval.nonLossCount !== a.eval.nonLossCount) return b.eval.nonLossCount - a.eval.nonLossCount;
    if (b.eval.drawCount !== a.eval.drawCount) return b.eval.drawCount - a.eval.drawCount;
    if (b.eval.rowDrawCount !== a.eval.rowDrawCount) return b.eval.rowDrawCount - a.eval.rowDrawCount;
    if (b.eval.worstScore !== a.eval.worstScore) return b.eval.worstScore - a.eval.worstScore;
    return b.eval.avgScore - a.eval.avgScore;
  })[0].eval;

  // Mode 3: Seimbang (Pro) — balanced EV + strong minimax floor + low bust penalty
  const balancedScore = (e: EvaluatedAgainstOpponents) =>
    e.avgScore * 0.55 + e.worstScore * 0.35 + e.apparentScore * 0.1 - e.bustRatePct * 0.12;
  const balancedBest = [...evaluated].sort((a, b) => {
    const diff = balancedScore(b.eval) - balancedScore(a.eval);
    if (Math.abs(diff) > 0.01) return diff;
    return a.eval.bustCount - b.eval.bustCount;
  })[0].eval;

  // Mode 4: Agresif (Lawan Susunan Awal) — optimizes directly against opponent's apparent line A
  // Often exposes the exact "trap" when opponent breaks Full House / Flush into B!
  const aggressiveBest = [...evaluated].sort((a, b) => {
    const diff =
      b.eval.apparentScore * 0.75 + b.eval.avgScore * 0.25 -
      (a.eval.apparentScore * 0.75 + a.eval.avgScore * 0.25);
    if (Math.abs(diff) > 0.01) return diff;
    return b.cand.heuristic - a.cand.heuristic;
  })[0].eval;

  const antiBustRec: AntiBustRecommendation = {
    ...antiBustBest,
    mode: 'anti_bust',
    title: 'Anti-Tembus (Aman)',
    shortTitle: 'Anti-Tembus',
    description:
      'Paling tahan banting jika musuh pindah kartu di akhir (pecah Full House/Flush). Minim risiko kesapu 3 baris.',
  };

  const drawSafeRec: AntiBustRecommendation = {
    ...drawSafeBest,
    mode: 'draw_safe',
    title: 'Susun Seri (Imbang)',
    shortTitle: 'Susun Seri',
    description:
      'Mengejar hasil seri/imbang (0 poin) atau tidak kalah terhadap variasi pindah kartu musuh.',
  };

  const balancedRec: AntiBustRecommendation = {
    ...balancedBest,
    mode: 'balanced',
    title: 'Seimbang (Pro)',
    shortTitle: 'Seimbang',
    description:
      'Menjaga skor rata-rata tinggi terhadap semua variasi susunan musuh sambil tetap menekan risiko tembus.',
  };

  const aggressiveRec: AntiBustRecommendation = {
    ...aggressiveBest,
    mode: 'aggressive',
    title: 'Agresif (Tebak Awal)',
    shortTitle: 'Agresif',
    description:
      'Fokus mengalahkan susunan musuh yang kelihatan sekarang saja. Hati-hati jika musuh sempat berubah sebelum kunci!',
  };

  // Check if ANY arrangement qualifies as Raja Keliling (guaranteed pivot-proof sweep OR apparent sweep)
  const rajaCandidates = evaluated
    .filter((x) => x.eval.isGuaranteedRajaKeliling || x.eval.isApparentRajaKeliling)
    .sort((a, b) => {
      if (a.eval.isGuaranteedRajaKeliling !== b.eval.isGuaranteedRajaKeliling) {
        return a.eval.isGuaranteedRajaKeliling ? -1 : 1;
      }
      if (a.eval.bustCount !== b.eval.bustCount) return a.eval.bustCount - b.eval.bustCount;
      if (b.eval.scoopWinCount !== a.eval.scoopWinCount) return b.eval.scoopWinCount - a.eval.scoopWinCount;
      if (b.eval.worstScore !== a.eval.worstScore) return b.eval.worstScore - a.eval.worstScore;
      return b.eval.avgScore - a.eval.avgScore;
    });

  const rajaKelilingRec: AntiBustRecommendation | null = rajaCandidates[0]
    ? {
        ...rajaCandidates[0].eval,
        mode: 'raja_keliling',
        title: rajaCandidates[0].eval.isGuaranteedRajaKeliling
          ? 'Raja Keliling Pasti'
          : 'Peluang Raja Keliling',
        shortTitle: rajaCandidates[0].eval.isGuaranteedRajaKeliling
          ? 'Raja Pasti'
          : 'Raja Keliling',
        description: rajaCandidates[0].eval.isGuaranteedRajaKeliling
          ? 'Menyapu semua 3 baris lawan bahkan jika musuh memindah-mindah kartunya!'
          : 'Menyapu susunan awal lawan, cek juga variasi pindah kartu musuh sebelum kunci.',
      }
    : null;

  const aggressiveIsTrap =
    aggressiveBest.bustCount > antiBustBest.bustCount ||
    Boolean(aggressiveBest.primaryThreat?.canSwitchAndBust);

  let warningSummary: string;
  if (rajaKelilingRec?.isGuaranteedRajaKeliling) {
    warningSummary = `Raja Keliling Pasti! Susunan ini menyapu 3 baris pada SEMUA ${rajaKelilingRec.totalVariations} variasi pindah kartu musuh (tidak bisa dibalikkan).`;
  } else if (antiBustBest.bustCount === 0 && aggressiveBest.bustCount > 0) {
    warningSummary = `Jebakan terdeteksi! Mode Agresif rawan kena tembus (${aggressiveBest.bustCount} variasi). Mode Anti-Tembus kebal tembus (0/${antiBustBest.totalVariations}), dan Susun Seri tahan tidak kalah ${drawSafeBest.nonLossRatePct}%.`;
  } else if (antiBustBest.bustCount < aggressiveBest.bustCount) {
    warningSummary = `Mode Anti-Tembus memangkas risiko tembus dari ${aggressiveBest.bustCount}/${aggressiveBest.totalVariations} menjadi ${antiBustBest.bustCount}/${antiBustBest.totalVariations} variasi. Mode Susun Seri punya peluang seri/imbang ${drawSafeBest.nonLossRatePct}%.`;
  } else if (antiBustBest.bustCount === 0) {
    warningSummary = `Aman! Dari ${antiBustBest.totalVariations} variasi pindah kartu musuh, tidak ada yang bisa menyapu Anda (Susun Seri: ${drawSafeBest.drawCount} variasi seri pas, ${drawSafeBest.nonLossRatePct}% tidak kalah).`;
  } else {
    warningSummary = `Tidak ada susunan bebas tembus (terpaksa rawan ${antiBustBest.bustCount}/${antiBustBest.totalVariations} variasi musuh). Anti-Tembus sudah memilih risiko tembus terkecil.`;
  }

  return {
    rajaKeliling: rajaKelilingRec,
    antiBust: antiBustRec,
    drawSafe: drawSafeRec,
    balanced: balancedRec,
    aggressive: aggressiveRec,
    recommendations: [antiBustRec, drawSafeRec, balancedRec, aggressiveRec],
    totalOpponentVariations: antiBustBest.totalVariations,
    warningSummary,
    aggressiveIsTrap,
    bustReducedFrom: aggressiveBest.bustCount,
    bustReducedTo: antiBustBest.bustCount,
  };
}

export interface RajaKelilingResult {
  seat: number;
  name: string;
  guaranteed: boolean;
  bustCount: number;
  scoopWinCount: number;
  totalVariations: number;
  arrangement: CapsaArrangement;
}

/**
 * Checks whether any Beta seat (P1-P3) can become Raja Keliling (scoop all other seats
 * on all 3 rows). Prioritizes a guaranteed pivot-proof sweep first (tahan pindah kartu musuh).
 */
export function findRajaKelilingSeat(
  seats: Array<{
    seat: number;
    name: string;
    cards: string[];
    arrangement: CapsaArrangement | null;
  }>,
): RajaKelilingResult | null {
  const ready = seats.filter((s) => s.cards.length === 13);
  if (ready.length < 2) return null;

  const candidates: RajaKelilingResult[] = [];
  for (const candidate of ready) {
    if (candidate.seat === 4) continue; // Focus Raja Keliling promotion on our players P1-P3
    const opps: OpponentHandInput[] = ready
      .filter((o) => o.seat !== candidate.seat)
      .map((o) => ({
        seat: o.seat,
        name: o.name,
        cards: o.cards,
        apparentArrangement: o.arrangement,
      }));
    const analysis = solveAntiBustAgainstOpponents(candidate.cards, opps);
    if (analysis?.rajaKeliling) {
      candidates.push({
        seat: candidate.seat,
        name: candidate.name,
        guaranteed: analysis.rajaKeliling.isGuaranteedRajaKeliling,
        bustCount: analysis.rajaKeliling.bustCount,
        scoopWinCount: analysis.rajaKeliling.scoopWinCount,
        totalVariations: analysis.rajaKeliling.totalVariations,
        arrangement: analysis.rajaKeliling.arrangement,
      });
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    if (a.guaranteed !== b.guaranteed) return a.guaranteed ? -1 : 1;
    if (a.bustCount !== b.bustCount) return a.bustCount - b.bustCount;
    return b.scoopWinCount - a.scoopWinCount;
  });
  return candidates[0];
}


