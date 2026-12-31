import { useEffect, useState } from 'react';
import { Play, RotateCcw, Square } from 'lucide-react';

const ROUND_SECONDS = 45;

interface RoundTimerBadgeProps {
  endsAt: number | null;
  interactive?: boolean;
  compact?: boolean;
  onStart?: () => void;
  onStop?: () => void;
}

export function RoundTimerBadge({
  endsAt,
  interactive = false,
  compact = false,
  onStart,
  onStop,
}: RoundTimerBadgeProps) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!endsAt) return;
    setNow(Date.now());
    const id = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= endsAt + 500) {
        window.clearInterval(id);
      }
    }, 200);
    return () => window.clearInterval(id);
  }, [endsAt]);

  const isActive = endsAt !== null;
  const remainingMs = endsAt ? Math.max(0, endsAt - now) : ROUND_SECONDS * 1000;
  const remainingSec = Math.ceil(remainingMs / 1000);
  const isExpired = isActive && remainingMs <= 0;
  const progress = Math.max(0, Math.min(1, remainingMs / (ROUND_SECONDS * 1000)));

  const radius = compact ? 15 : 18;
  const size = compact ? 36 : 42;
  const stroke = compact ? 2.5 : 3;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - progress);

  const ringColor = isExpired
    ? '#F43F5E'
    : !isActive
      ? '#475569'
      : remainingSec <= 8
        ? '#F43F5E'
        : remainingSec <= 15
          ? '#F97316'
          : '#F5B014';

  const textColor = isExpired
    ? 'text-rose-400 animate-pulse'
    : !isActive
      ? 'text-[#D6E0E8]'
      : remainingSec <= 8
        ? 'text-rose-400 animate-pulse'
        : remainingSec <= 15
          ? 'text-orange-300'
          : 'text-[#F5B014]';

  const handleRingClick = () => {
    if (!interactive) return;
    if (isActive && !isExpired) {
      onStart?.();
    } else {
      onStart?.();
    }
  };

  return (
    <div className="inline-flex items-center gap-1.5 shrink-0">
      <button
        type="button"
        disabled={!interactive}
        onClick={handleRingClick}
        title={
          interactive
            ? isActive && !isExpired
              ? 'Klik untuk ulang 45 detik'
              : 'Klik untuk mulai timer 45 detik'
            : `Sisa waktu ronde: ${remainingSec} detik`
        }
        aria-label={`Timer permainan ${remainingSec} detik`}
        className={`relative inline-flex items-center justify-center rounded-full bg-[#0C1217] border border-[#2D3944] shadow-inner ${
          interactive ? 'hover:border-[#F5B014]/70 cursor-pointer active:scale-95 transition' : 'cursor-default'
        }`}
        style={{ width: size, height: size }}
      >
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          className="-rotate-90"
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="#1F2933"
            strokeWidth={stroke}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={ringColor}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            className="transition-[stroke-dashoffset] duration-150 ease-linear"
          />
        </svg>
        <span
          className={`absolute font-mono font-extrabold tabular-nums leading-none ${
            compact ? 'text-[11px]' : 'text-xs'
          } ${textColor}`}
        >
          {isExpired ? '0' : remainingSec}
        </span>
      </button>

      {interactive && (
        <div className="inline-flex items-center gap-1">
          {!isActive || isExpired ? (
            <button
              type="button"
              onClick={() => onStart?.()}
              className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-[#F5B014] px-2 py-1 text-[11px] font-extrabold text-[#090E0C] hover:bg-[#FBBF24] cursor-pointer whitespace-nowrap"
            >
              <Play className="h-3 w-3 fill-current" />
              <span>{isExpired ? 'Ulang 45d' : '45d'}</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onStart?.()}
                title="Ulang 45 detik"
                aria-label="Ulang 45 detik"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#2B3844] bg-[#162029] text-amber-300 hover:bg-[#1E2B37] cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onStop?.()}
                title="Hentikan timer"
                aria-label="Hentikan timer"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#2B3844] bg-[#162029] text-rose-300 hover:bg-[#1E2B37] cursor-pointer"
              >
                <Square className="h-3 w-3 fill-current" />
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
