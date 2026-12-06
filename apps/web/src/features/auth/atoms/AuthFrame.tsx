import type { ReactElement, ReactNode } from "react";

export const AuthFrame = ({ children }: { children: ReactNode }): ReactElement => (
  <main className="flex min-h-dvh flex-col bg-slate-50 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
    <div className="flex flex-1 flex-col sm:mx-auto sm:w-full sm:max-w-md">{children}</div>
  </main>
);
