import { BellRingingIcon, CheckIcon, TimerIcon, XIcon } from "@phosphor-icons/react";
import type { ReactElement } from "react";
import { match } from "ts-pattern";
import { formatClock, viewTimer } from "../shared/index.ts";
import { cn } from "./cn.ts";
import { useTimers } from "./useTimers.ts";

const ACCENT = "#ff6b35";

export const TimerBar = (): ReactElement | null => {
  const { timers, now, cancel } = useTimers();
  const entries = Object.entries(timers);
  if (entries.length === 0) return null;

  return (
    <div className="shrink-0 divide-y divide-white/10">
      {entries.map(([id, timer]) => {
        const display = match(viewTimer(timer, now))
          .with({ kind: "idle" }, () => ({ done: false, fraction: 0, clock: formatClock(0) }))
          .with({ kind: "running" }, ({ remainingMs, fraction }) => ({
            done: false,
            fraction,
            clock: formatClock(remainingMs),
          }))
          .with({ kind: "done" }, () => ({ done: true, fraction: 1, clock: "0:00" }))
          .exhaustive();

        return (
          <div
            key={id}
            className={cn(
              "relative flex items-center gap-3 overflow-hidden bg-slate-900 px-5 py-3 text-white",
              display.done && "animate-oh-ring",
            )}
          >
            <span
              className="absolute inset-y-0 left-0 opacity-30"
              style={{ width: `${display.fraction * 100}%`, background: ACCENT }}
            />
            {display.done ? (
              <BellRingingIcon
                size={18}
                weight="fill"
                className="relative"
                style={{ color: ACCENT }}
              />
            ) : (
              <TimerIcon
                size={18}
                weight="fill"
                className="relative animate-pulse"
                style={{ color: ACCENT }}
              />
            )}
            <div className="relative min-w-0 flex-1">
              <div className="truncate text-[13px] font-medium">{timer.label}</div>
              <div className="text-[11px] text-white/60 tabular-nums">
                {display.done ? "Time’s up" : "counting down"}
              </div>
            </div>
            <span className="relative text-[17px] font-semibold tabular-nums">{display.clock}</span>
            <button
              type="button"
              onClick={() => cancel(id)}
              aria-label={`Stop ${timer.label} timer`}
              className="relative grid size-11 place-items-center rounded-full bg-white/10 transition active:bg-white/20"
            >
              {display.done ? (
                <CheckIcon size={14} weight="bold" />
              ) : (
                <XIcon size={14} weight="bold" />
              )}
            </button>
          </div>
        );
      })}
    </div>
  );
};
