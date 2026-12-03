import type { ReactElement } from "react";

export const MeTopBar = (): ReactElement => (
  <header className="shrink-0 bg-white px-5 pt-[max(env(safe-area-inset-top),0.5rem)] pb-3">
    <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Me</h1>
  </header>
);
