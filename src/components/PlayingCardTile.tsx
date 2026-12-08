import { parseCard } from '../lib/capsa.ts';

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
      className={`relative min-h-[46px] rounded-lg border text-center transition-transform duration-150 active:scale-95 flex flex-col items-center justify-center select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
        isMine
          ? 'bg-amber-500 border-amber-300 text-[#090E0C] font-bold shadow-sm shadow-amber-500/25'
          : isTakenByOther
            ? 'bg-[#0D1311] border-[#1A2420] text-[#4C5C55] cursor-not-allowed opacity-55'
            : disabledMax
              ? 'bg-[#131C18] border-[#1E2B26] text-[#63746D] cursor-not-allowed opacity-60'
              : 'bg-[#192420] border-[#293832] hover:border-amber-400/60 hover:bg-[#21302A]'
      }`}
    >
      <span
        className={`text-sm font-bold leading-none font-mono tabular-nums ${
          isMine
            ? 'text-[#090E0C]'
            : isTakenByOther
              ? 'text-[#4C5C55]'
              : card.isRed
                ? 'text-rose-400'
                : 'text-slate-100'
        }`}
      >
        {card.rankLabel}
      </span>
      <span
        className={`text-xs leading-none mt-1 ${
          isMine
            ? 'text-[#090E0C]/85'
            : isTakenByOther
              ? 'text-[#4C5C55]'
              : card.isRed
                ? 'text-rose-400'
                : 'text-slate-300'
        }`}
      >
        {isTakenByOther ? `P${takenBySeat}` : card.suitSymbol}
      </span>
    </button>
  );
}

interface PokerCardFaceProps {
  cardId: string;
  selected?: boolean;
  onClick?: () => void;
  compact?: boolean;
}

export function PokerCardFace({ cardId, selected = false, onClick, compact = false }: PokerCardFaceProps) {
  const card = parseCard(cardId);
  const Tag = onClick ? 'button' : 'div';

  return (
    <Tag
      {...(onClick ? { type: 'button' as const, onClick } : {})}
      aria-label={`Kartu ${card.rankLabel} ${card.suitSymbol}`}
      className={`rounded-lg border select-none flex flex-col items-center justify-between transition-transform duration-150 ${
        compact ? 'w-10 h-14 py-1.5 px-1' : 'w-12 h-[68px] sm:w-13 sm:h-[74px] py-1.5 px-1.5'
      } ${
        selected
          ? 'bg-amber-100 border-amber-500 ring-2 ring-amber-400 -translate-y-1 shadow-md'
          : 'bg-[#F8FAFC] border-slate-300 shadow-sm hover:-translate-y-0.5'
      } ${onClick ? 'cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400' : ''}`}
    >
      <span
        className={`font-bold font-mono tabular-nums leading-none self-start ${
          compact ? 'text-xs' : 'text-sm'
        } ${card.isRed ? 'text-red-600' : 'text-slate-900'}`}
      >
        {card.rankLabel}
      </span>
      <span
        className={`leading-none ${compact ? 'text-base' : 'text-xl'} ${
          card.isRed ? 'text-red-600' : 'text-slate-900'
        }`}
      >
        {card.suitSymbol}
      </span>
      <span
        className={`font-bold font-mono tabular-nums leading-none self-end rotate-180 ${
          compact ? 'text-[10px]' : 'text-xs'
        } ${card.isRed ? 'text-red-600' : 'text-slate-900'}`}
      >
        {card.rankLabel}
      </span>
    </Tag>
  );
}
