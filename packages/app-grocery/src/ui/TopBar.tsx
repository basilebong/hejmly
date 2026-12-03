import type { ReactElement } from "react";

type TopBarProps = {
  count: number;
  doneCount?: number;
  queuedCount: number;
};

export const TopBar = ({ count, doneCount, queuedCount }: TopBarProps): ReactElement => (
  <header className="shrink-0 bg-white px-5 pt-[max(env(safe-area-inset-top),0.5rem)] pb-3">
    <div className="flex items-center justify-between">
      <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Grocery</h1>
      {queuedCount > 0 && (
        <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700 tabular-nums">
          {queuedCount} queued
        </span>
      )}
    </div>
    <p className="mt-0.5 text-sm text-slate-500 tabular-nums">
      {count} {count === 1 ? "item" : "items"}
      {doneCount !== undefined && doneCount > 0 && ` · ${doneCount} done`}
    </p>
  </header>
);
