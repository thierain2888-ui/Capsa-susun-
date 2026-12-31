import { parseCard } from '../lib/capsa.ts';

function getCardImageSrc(cardId: string): string {
  return `/cards/${cardId}.jpg`;
}

interface PickerCardButtonProps {
  cardId: string;
  isMine: boolean;
  takenBySeat: number | null;
  disabledMax: boolean;
  onToggle: (cardId: string) => void;
}

export function PickerCardButton({
  cardId,
  isMine,
  takenBySeat,
  disabledMax,
  onToggle,
}: PickerCardButtonProps) {
  const card = parseCard(cardId);
  const isTakenByOther = takenBySeat !== null;
  const isDisabled = isTakenByOther || (!isMine && disabledMax);

  return (
    <button
      type="button"
      disabled={isDisabled}
      onClick={() => onToggle(cardId)}
      aria-label={`Kartu ${card.rankLabel} ${card.suitSymbol}${isTakenByOther ? `, dipakai P${takenBySeat}` : isMine ? ', terpilih' : ''}`}
      className={`relative w-full aspect-[84/109] rounded-[6px] overflow-hidden bg-white select-none transition-transform duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
        isMine
          ? 'ring-[2.5px] ring-emerald-400 -translate-y-0.5 shadow-md shadow-emerald-500/35'
          : isTakenByOther
            ? 'opacity-35 cursor-not-allowed'
            : disabledMax
              ? 'opacity-50 cursor-not-allowed'
              : 'shadow-[0_1px_2px_rgba(0,0,0,0.45)] active:scale-95 hover:-translate-y-0.5'
      }`}
    >
      <img
        src={getCardImageSrc(card.id)}
        alt={`${card.rankLabel}${card.suitSymbol}`}
        draggable={false}
        loading="eager"
        className="w-full h-full object-cover object-center block pointer-events-none"
      />

      {isMine && (
        <span className="absolute top-0.5 right-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-emerald-500 text-[9px] font-black text-[#041C12] shadow">
          ✓
        </span>
      )}

      {isTakenByOther && (
        <span className="absolute inset-0 flex items-center justify-center bg-black/55">
          <span className="rounded bg-black/85 px-1.5 py-0.5 text-[10px] font-bold text-amber-300 font-mono">
            P{takenBySeat}
          </span>
        </span>
      )}
    </button>
  );
}

interface PokerCardFaceProps {
  cardId: string;
  selected?: boolean;
  onClick?: () => void;
  compact?: boolean;
  fill?: boolean;
}

export function PokerCardFace({
  cardId,
  selected = false,
  onClick,
  compact = false,
  fill = false,
}: PokerCardFaceProps) {
  const card = parseCard(cardId);
  const Tag = onClick ? 'button' : 'div';

  const sizeClass = fill
    ? 'w-full aspect-[84/109]'
    : compact
      ? 'w-[42px] h-[55px]'
      : 'w-12 h-[62px] sm:w-[54px] sm:h-[70px]';

  return (
    <Tag
      {...(onClick ? { type: 'button' as const, onClick } : {})}
      aria-label={`Kartu ${card.rankLabel} ${card.suitSymbol}`}
      className={`relative rounded-[5px] bg-white select-none overflow-hidden transition-transform duration-150 ${sizeClass} ${
        selected
          ? 'ring-2 ring-amber-400 -translate-y-0.5 shadow-md shadow-amber-500/30'
          : 'shadow-[0_1px_2px_rgba(0,0,0,0.45)] hover:-translate-y-0.5'
      } ${onClick ? 'cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400' : ''}`}
    >
      <img
        src={getCardImageSrc(card.id)}
        alt={`${card.rankLabel}${card.suitSymbol}`}
        draggable={false}
        loading="eager"
        className="w-full h-full object-cover object-center block pointer-events-none"
      />
    </Tag>
  );
}
