import type { ReactElement } from "react";

export const MonthScreen = ({ month }: { month: string }): ReactElement => (
  <main className="min-h-dvh">{month}</main>
);
