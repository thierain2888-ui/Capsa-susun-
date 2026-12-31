import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  Crown,
  Equal,
  Eye,
  EyeOff,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Swords,
} from 'lucide-react';
import {
  evaluateArrangementAgainstOpponents,
  isSameArrangement,
  solveAntiBustAgainstOpponents,
  type AntiBustMode,
  type OpponentHandInput,
  type RowComparison,
} from '../lib/capsa.ts';
import type { CapsaArrangement, RoomState, SeatNumber } from '../types/room.ts';
import { PokerCardFace } from './PlayingCardTile.tsx';

interface AntiBustPanelProps {
  room: RoomState;
  seatNumber: SeatNumber;
  myCards: string[];
  activeArrangement: CapsaArrangement | null;
  onApplyArrangement: (arr: CapsaArrangement) => void;
}

function RowOutcomeBadge({ win }: { win: -1 | 0 | 1 }) {
  if (win === 1) {
    return (
      <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
        Menang
      </span>
    );
  }
  if (win === -1) {
    return (
      <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-bold text-rose-300">
        Kalah
      </span>
    );
  }
  return (
    <span className="rounded bg-slate-500/20 px-1.5 py-0.5 text-[10px] font-bold text-slate-300">
      Seri
    </span>
  );
}

function formatPts(pts: number): string {
  return pts > 0 ? `+${pts}` : `${pts}`;
}

function RowSummaryStrip({
  labels,
  res,
}: {
  labels: { front: string; middle: string; back: string };
  res: RowComparison;
}) {
  return (
    <div className="space-y-1 text-[11px]">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[#B5C4BD]">Atas: {labels.front}</span>
        <RowOutcomeBadge win={res.frontWin} />
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[#B5C4BD]">Tengah: {labels.middle}</span>
        <RowOutcomeBadge win={res.middleWin} />
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[#B5C4BD]">Bawah: {labels.back}</span>
        <RowOutcomeBadge win={res.backWin} />
      </div>
    </div>
  );
}

export function AntiBustPanel({
  room,
  seatNumber,
  myCards,
  activeArrangement,
  onApplyArrangement,
}: AntiBustPanelProps) {
  // Available opponent seats with full 13 cards
  const availableOpponents = useMemo(() => {
    return room.seats.filter((s) => s.seat !== seatNumber && s.cards.length === 13);
  }, [room.seats, seatNumber]);

  const defaultTarget = useMemo<'all' | SeatNumber>(() => {
    // Default to P4 (Musuh) when editing P1-P3 and P4 has 13 cards
    if (seatNumber !== 4 && availableOpponents.some((s) => s.seat === 4)) {
      return 4;
    }
    return availableOpponents.length > 1 ? 'all' : availableOpponents[0]?.seat ?? 'all';
  }, [availableOpponents, seatNumber]);

  const [target, setTarget] = useState<'all' | SeatNumber>(defaultTarget);
  const [showPivotCards, setShowPivotCards] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(true);

  // Keep target valid if room seats change
  const effectiveTarget: 'all' | SeatNumber =
    target === 'all' || availableOpponents.some((s) => s.seat === target)
      ? target
      : defaultTarget;

  const selectedOpponentInputs = useMemo<OpponentHandInput[]>(() => {
    const picked =
      effectiveTarget === 'all'
        ? availableOpponents
        : availableOpponents.filter((s) => s.seat === effectiveTarget);

    return picked.map((s) => ({
      seat: s.seat,
      name: s.seat === 4 ? `${s.name} (Musuh)` : s.name,
      cards: s.cards,
      apparentArrangement: s.arrangement,
    }));
  }, [availableOpponents, effectiveTarget]);

  const analysis = useMemo(() => {
    if (myCards.length !== 13 || selectedOpponentInputs.length === 0) return null;
    return solveAntiBustAgainstOpponents(myCards, selectedOpponentInputs);
  }, [myCards, selectedOpponentInputs]);

  const activeEvaluation = useMemo(() => {
    if (!activeArrangement || selectedOpponentInputs.length === 0) return null;
    return evaluateArrangementAgainstOpponents(activeArrangement, selectedOpponentInputs);
  }, [activeArrangement, selectedOpponentInputs]);

  if (myCards.length !== 13 || availableOpponents.length === 0 || !analysis) {
    return null;
  }

  const threat = activeEvaluation?.primaryThreat ?? analysis.antiBust.primaryThreat;
  const activeBusts = activeEvaluation?.bustCount ?? analysis.antiBust.bustCount;
  const activeTotal = activeEvaluation?.totalVariations ?? analysis.totalOpponentVariations;
  const activeIsSafe = activeBusts === 0;
  const activeWorstPts = activeEvaluation?.worstScore ?? analysis.antiBust.worstScore;
  const activeAvgPts = activeEvaluation?.avgScore ?? analysis.antiBust.avgScore;
  const activeApparentPts = activeEvaluation?.apparentScore ?? analysis.antiBust.apparentScore;
  const activeDrawCount = activeEvaluation?.drawCount ?? analysis.drawSafe.drawCount;
  const activeNonLossPct = activeEvaluation?.nonLossRatePct ?? analysis.drawSafe.nonLossRatePct;

  const getModeIcon = (mode: AntiBustMode) => {
    if (mode === 'raja_keliling') return Crown;
    if (mode === 'anti_bust') return ShieldCheck;
    if (mode === 'draw_safe') return Equal;
    if (mode === 'balanced') return Scale;
    return Swords;
  };

  return (
    <section
      aria-label="Analisis Susun Anti-Tembus Lawan Perubahan Musuh"
      className="rounded-2xl border border-[#22342C] bg-[#0F1714] p-3.5 sm:p-4 space-y-3"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            {activeIsSafe ? (
              <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0" />
            ) : (
              <ShieldAlert className="h-4 w-4 text-rose-400 shrink-0" />
            )}
            <h4 className="text-xs sm:text-sm font-extrabold text-white">
              Susun Anti-Tembus (Hitung Variasi Musuh)
            </h4>
          </div>
          <p className="mt-0.5 text-[11px] text-[#8FA29A]">
            Tidak percaya 1 susunan awal musuh — cek{' '}
            <span className="font-mono font-bold text-amber-300 tabular-nums">
              {analysis.totalOpponentVariations}
            </span>{' '}
            kemungkinan pindah kartu musuh sebelum kunci.
          </p>
        </div>

        <span
          className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 font-mono text-[11px] font-bold tabular-nums ${
            activeIsSafe
              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35'
              : 'bg-rose-500/15 text-rose-300 border border-rose-500/35'
          }`}
        >
          {activeIsSafe ? `Kebal Tembus 0/${activeTotal}` : `Rawan ${activeBusts}/${activeTotal}`}
        </span>
      </div>

      {/* Opponent Selector Pills */}
      {availableOpponents.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-medium text-[#8B9B94] mr-0.5">Lawan:</span>
          <button
            type="button"
            onClick={() => setTarget('all')}
            className={`min-h-[30px] rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors cursor-pointer ${
              effectiveTarget === 'all'
                ? 'bg-amber-500 text-[#090E0C]'
                : 'border border-[#24322C] bg-[#0B110F] text-[#A8B8B1] hover:text-white'
            }`}
          >
            Semua ({availableOpponents.length})
          </button>
          {availableOpponents.map((s) => (
            <button
              key={s.seat}
              type="button"
              onClick={() => setTarget(s.seat)}
              className={`min-h-[30px] rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors cursor-pointer ${
                effectiveTarget === s.seat
                  ? 'bg-amber-500 text-[#090E0C]'
                  : 'border border-[#24322C] bg-[#0B110F] text-[#A8B8B1] hover:text-white'
              }`}
            >
              {s.seat === 4 ? 'P4 (Musuh)' : `P${s.seat}`}
            </button>
          ))}
        </div>
      )}

      {/* Smart Trap Alert Banner */}
      <div
        className={`rounded-xl border px-3 py-2 text-[11px] leading-relaxed ${
          analysis.aggressiveIsTrap
            ? 'border-amber-500/45 bg-amber-500/10 text-amber-100'
            : activeIsSafe
              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-100'
              : 'border-rose-500/35 bg-rose-500/10 text-rose-100'
        }`}
      >
        <div className="flex items-start gap-2">
          <AlertTriangle
            className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
              analysis.aggressiveIsTrap
                ? 'text-amber-400'
                : activeIsSafe
                  ? 'text-emerald-400'
                  : 'text-rose-400'
            }`}
          />
          <span>{analysis.warningSummary}</span>
        </div>
      </div>

      {/* Raja Keliling Golden Promotion Card (shown whenever this hand can scoop all opponents) */}
      {analysis.rajaKeliling && (() => {
        const raja = analysis.rajaKeliling;
        const isActive = isSameArrangement(activeArrangement, raja.arrangement);
        return (
          <button
            type="button"
            onClick={() => onApplyArrangement(raja.arrangement)}
            className={`w-full rounded-xl border p-3 text-left transition-all cursor-pointer ${
              isActive
                ? 'border-amber-400 bg-amber-500/20'
                : 'border-amber-500/55 bg-amber-500/10 hover:bg-amber-500/15'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Crown className="h-4 w-4 text-amber-300 shrink-0" />
                <span className="truncate text-xs sm:text-sm font-extrabold text-amber-200">
                  {raja.title}
                </span>
              </div>
              <span className="shrink-0 rounded-md bg-amber-400 px-2 py-0.5 text-[10px] font-extrabold text-[#090E0C]">
                {isActive ? 'Aktif' : 'Jadikan Raja'}
              </span>
            </div>
            <p className="mt-1 text-[11px] text-amber-100/90 leading-snug">
              {raja.description}{' '}
              <span className="font-mono font-bold tabular-nums text-amber-300">
                (Sapu {raja.scoopWinCount}/{raja.totalVariations} · Rawan tembus {raja.bustCount})
              </span>
            </p>
          </button>
        );
      })()}

      {/* 4 Strategy Presets (Anti-Tembus | Susun Seri | Seimbang | Agresif) */}
      <div className="grid grid-cols-2 gap-2">
        {analysis.recommendations.map((rec) => {
          const Icon = getModeIcon(rec.mode);
          const isActive = isSameArrangement(activeArrangement, rec.arrangement);
          const isTrap = rec.mode === 'aggressive' && analysis.aggressiveIsTrap;
          const isRecommended = rec.mode === 'anti_bust';
          const isDrawMode = rec.mode === 'draw_safe';

          return (
            <button
              key={rec.mode}
              type="button"
              onClick={() => onApplyArrangement(rec.arrangement)}
              className={`rounded-xl border p-2.5 text-left transition-all cursor-pointer ${
                isActive
                  ? isTrap
                    ? 'border-rose-400 bg-rose-500/15'
                    : isDrawMode
                      ? 'border-sky-400 bg-sky-500/15'
                      : 'border-emerald-400 bg-emerald-500/15'
                  : isRecommended
                    ? 'border-emerald-500/40 bg-[#0B1410] hover:border-emerald-400'
                    : isDrawMode
                      ? 'border-sky-500/35 bg-[#0A1317] hover:border-sky-400'
                      : 'border-[#23322B] bg-[#0B110F] hover:border-[#395046]'
              }`}
            >
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Icon
                    className={`h-3.5 w-3.5 shrink-0 ${
                      rec.mode === 'anti_bust'
                        ? 'text-emerald-400'
                        : rec.mode === 'draw_safe'
                          ? 'text-sky-400'
                          : rec.mode === 'balanced'
                            ? 'text-amber-400'
                            : 'text-rose-400'
                    }`}
                  />
                  <span className="truncate text-xs font-extrabold text-white">
                    {rec.shortTitle}
                  </span>
                </div>
                {isActive && (
                  <span className="shrink-0 rounded bg-white/15 px-1.5 py-0.5 text-[9px] font-bold text-white">
                    Aktif
                  </span>
                )}
              </div>

              {isDrawMode ? (
                <div className="mt-2 grid grid-cols-3 gap-1 font-mono text-[10px] tabular-nums">
                  <div>
                    <div className="text-[#7D9189]">Tahan</div>
                    <div className="font-bold text-sky-300">{rec.nonLossRatePct}%</div>
                  </div>
                  <div>
                    <div className="text-[#7D9189]">Seri</div>
                    <div className="font-bold text-sky-200">{rec.drawCount}</div>
                  </div>
                  <div>
                    <div className="text-[#7D9189]">Tembus</div>
                    <div
                      className={`font-bold ${
                        rec.bustCount === 0 ? 'text-emerald-300' : 'text-rose-300'
                      }`}
                    >
                      {rec.bustCount}/{rec.totalVariations}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="mt-2 grid grid-cols-3 gap-1 font-mono text-[10px] tabular-nums">
                  <div>
                    <div className="text-[#7D9189]">Terburuk</div>
                    <div
                      className={`font-bold ${
                        rec.worstScore >= 0 ? 'text-emerald-300' : 'text-rose-300'
                      }`}
                    >
                      {formatPts(rec.worstScore)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#7D9189]">Rata²</div>
                    <div
                      className={`font-bold ${
                        rec.avgScore >= 0 ? 'text-emerald-300' : 'text-amber-300'
                      }`}
                    >
                      {formatPts(rec.avgScore)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#7D9189]">Tembus</div>
                    <div
                      className={`font-bold ${
                        rec.bustCount === 0 ? 'text-emerald-300' : 'text-rose-300'
                      }`}
                    >
                      {rec.bustCount}/{rec.totalVariations}
                    </div>
                  </div>
                </div>
              )}

              <div className="mt-1.5 truncate text-[10px] text-[#95A8A0]">
                {rec.frontEval.label} · {rec.middleEval.label}
              </div>
            </button>
          );
        })}
      </div>

      {/* Live Evaluation of Currently Active Arrangement (including manual edits) */}
      <div className="grid grid-cols-4 gap-1.5 rounded-xl border border-[#1E2B25] bg-[#0B110F] px-2.5 py-2 text-center font-mono tabular-nums">
        <div>
          <div className="text-[10px] text-[#7F9189]">vs Awal</div>
          <div
            className={`text-sm font-extrabold ${
              activeApparentPts > 0
                ? 'text-emerald-400'
                : activeApparentPts < 0
                  ? 'text-rose-400'
                  : 'text-slate-200'
            }`}
          >
            {formatPts(activeApparentPts)}
          </div>
        </div>
        <div>
          <div className="text-[10px] text-[#7F9189]">Rata²</div>
          <div
            className={`text-sm font-extrabold ${
              activeAvgPts > 0
                ? 'text-emerald-400'
                : activeAvgPts < 0
                  ? 'text-rose-400'
                  : 'text-slate-200'
            }`}
          >
            {formatPts(activeAvgPts)}
          </div>
        </div>
        <div>
          <div className="text-[10px] text-[#7F9189]">Terburuk</div>
          <div
            className={`text-sm font-extrabold ${
              activeWorstPts > 0
                ? 'text-emerald-400'
                : activeWorstPts < 0
                  ? 'text-rose-400'
                  : 'text-slate-200'
            }`}
          >
            {formatPts(activeWorstPts)}
          </div>
        </div>
        <div>
          <div className="text-[10px] text-[#7F9189]">Seri/Tahan</div>
          <div className="text-sm font-extrabold text-sky-300">
            {activeDrawCount}/{activeNonLossPct}%
          </div>
        </div>
      </div>

      {/* Apparent (A) vs Worst Pivot (B) Comparison */}
      {threat && (
        <div className="rounded-xl border border-[#1E2B25] bg-[#0B110F] overflow-hidden">
          <button
            type="button"
            onClick={() => setDetailsOpen((v) => !v)}
            className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-bold text-[#D7E3DD] hover:bg-[#131C18] cursor-pointer"
          >
            <span>
              Simulasi Perubahan Musuh ({threat.name})
              {threat.canSwitchAndBust && (
                <span className="ml-1.5 rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-bold text-rose-300">
                  Bisa Pindah & Sapu!
                </span>
              )}
            </span>
            <ChevronDown
              className={`h-4 w-4 text-[#83968E] transition-transform ${
                detailsOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {detailsOpen && (
            <div className="border-t border-[#1D2823] p-3 space-y-2.5">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {/* Apparent Layout A */}
                <div className="rounded-lg border border-[#22302A] bg-[#101815] p-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-[#C8D6D0]">
                      Kelihatan Awal (A)
                    </span>
                    <span
                      className={`font-mono text-xs font-extrabold tabular-nums ${
                        threat.apparentResult.pointsDelta > 0
                          ? 'text-emerald-400'
                          : threat.apparentResult.pointsDelta < 0
                            ? 'text-rose-400'
                            : 'text-slate-300'
                      }`}
                    >
                      {formatPts(threat.apparentResult.pointsDelta)}
                      {threat.apparentResult.isScoop ? ' (×2)' : ''}
                    </span>
                  </div>
                  <RowSummaryStrip
                    labels={threat.apparentLabels}
                    res={threat.apparentResult}
                  />
                </div>

                {/* Worst Counter-Pivot B */}
                <div
                  className={`rounded-lg border p-2.5 space-y-2 ${
                    threat.worstPivotResult.isScoop && threat.worstPivotResult.pointsDelta < 0
                      ? 'border-rose-500/45 bg-rose-500/10'
                      : 'border-amber-500/35 bg-amber-500/5'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-amber-200">
                      Perubahan Paling Bahaya (B)
                    </span>
                    <span
                      className={`font-mono text-xs font-extrabold tabular-nums ${
                        threat.worstPivotResult.pointsDelta > 0
                          ? 'text-emerald-400'
                          : threat.worstPivotResult.pointsDelta < 0
                            ? 'text-rose-400'
                            : 'text-slate-300'
                      }`}
                    >
                      {formatPts(threat.worstPivotResult.pointsDelta)}
                      {threat.worstPivotResult.isScoop ? ' (×2)' : ''}
                    </span>
                  </div>
                  <p className="text-[10px] font-semibold text-amber-300 leading-snug">
                    {threat.pivotReason}
                  </p>
                  <RowSummaryStrip
                    labels={threat.worstPivotLabels}
                    res={threat.worstPivotResult}
                  />
                </div>
              </div>

              {/* Optional Card Preview of Opponent's Worst Pivot */}
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <span className="text-[10px] text-[#83968E]">
                  Risiko kena tembus dari {threat.name}:{' '}
                  <strong className="font-mono text-white tabular-nums">
                    {threat.bustCount}/{threat.totalVariations} ({threat.bustRatePct}%)
                  </strong>
                </span>

                <button
                  type="button"
                  onClick={() => setShowPivotCards((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#1A2520] px-2.5 py-1 text-[10px] font-semibold text-[#CBD8D2] hover:bg-[#23322B] cursor-pointer"
                >
                  {showPivotCards ? (
                    <>
                      <EyeOff className="h-3 w-3" />
                      <span>Tutup Kartu B</span>
                    </>
                  ) : (
                    <>
                      <Eye className="h-3 w-3" />
                      <span>Lihat Kartu B</span>
                    </>
                  )}
                </button>
              </div>

              {showPivotCards && (
                <div className="rounded-lg border border-amber-500/30 bg-[#0D1311] p-2.5 space-y-2">
                  <div className="text-[10px] font-bold text-amber-300">
                    Bentuk Kartu Musuh ({threat.name}) jika berubah ke variasi B:
                  </div>
                  <div className="space-y-1.5">
                    <div>
                      <div className="mb-0.5 text-[10px] text-[#8FA19A]">
                        Atas (3) — {threat.worstPivotLabels.front}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {threat.worstPivotArrangement.front.map((cid) => (
                          <PokerCardFace key={cid} cardId={cid} compact />
                        ))}
                      </div>
                    </div>
                    <div>
                      <div className="mb-0.5 text-[10px] text-[#8FA19A]">
                        Tengah (5) — {threat.worstPivotLabels.middle}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {threat.worstPivotArrangement.middle.map((cid) => (
                          <PokerCardFace key={cid} cardId={cid} compact />
                        ))}
                      </div>
                    </div>
                    <div>
                      <div className="mb-0.5 text-[10px] text-[#8FA19A]">
                        Bawah (5) — {threat.worstPivotLabels.back}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {threat.worstPivotArrangement.back.map((cid) => (
                          <PokerCardFace key={cid} cardId={cid} compact />
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
