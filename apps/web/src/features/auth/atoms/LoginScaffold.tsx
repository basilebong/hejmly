import type { ReactNode } from "react";

import { Wordmark } from "./Wordmark";

type LoginScaffoldProps = {
  children: ReactNode;
  footnote?: boolean;
};

export const LoginScaffold = ({
  children,
  footnote = true,
}: LoginScaffoldProps): React.ReactElement => (
  <div className="flex flex-1 flex-col px-6 pt-24 pb-10">
    <div className="flex max-w-[17rem] flex-col items-start">
      <Wordmark />
      <h1 className="mt-10 text-[30px] leading-[1.12] font-semibold tracking-[-0.02em] text-balance text-slate-900">
        The family home screen.
      </h1>
      <p className="mt-3.5 text-[15px] leading-relaxed text-pretty text-slate-500">
        One quiet place for the small things you share.
      </p>
    </div>

    <div className="flex-1" />

    {children}

    {footnote ? (
      <p className="mx-auto mt-5 max-w-[260px] text-center text-[12px] leading-snug text-slate-400">
        Invite-only · By signing in you accept our{" "}
        <span className="text-slate-500 underline decoration-slate-300 underline-offset-2">
          house rules
        </span>
        .
      </p>
    ) : null}
  </div>
);
