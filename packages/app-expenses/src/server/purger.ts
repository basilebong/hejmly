import { Bunqueue } from "bunqueue/client";
import type { Month } from "../shared/index.ts";
import type { ExpensesService } from "./service.ts";

export const PURGE_CHECK_MS = 15 * 60 * 1000;

const QUEUE_NAME = "expenses-settlement-purge";
const SCHEDULE_ID = "expenses-settlement-purge";

export type PurgedMonths = { months: Month[] };

export type SettlementPurgerOptions = {
  service: Pick<ExpensesService, "purgeDue">;
  dataPath: string;
  afterPurge: (months: readonly Month[]) => void | Promise<void>;
  checkEveryMs?: number;
  now?: () => Date;
};

export type SettlementPurger = {
  runAt(now: Date): Promise<PurgedMonths>;
  close(): Promise<void>;
};

const errorName = (error: unknown): string => (error instanceof Error ? error.name : typeof error);

export const createSettlementPurger = (opts: SettlementPurgerOptions): SettlementPurger => {
  const now = opts.now ?? (() => new Date());

  const runAt = async (at: Date): Promise<PurgedMonths> => {
    const result = await opts.service.purgeDue(at);
    if (result.kind === "err") {
      console.error("expenses: purge refused", { error: result.error.kind });
      return { months: [] };
    }
    const months = result.value;
    if (months.length === 0) return { months };
    console.info("expenses: deleted the details of settled months", { months });
    try {
      await opts.afterPurge(months);
    } catch (error) {
      console.error("expenses: cleanup after purge failed", { error: errorName(error) });
    }
    return { months };
  };

  const runNow = (): Promise<PurgedMonths> =>
    runAt(now()).catch((error: unknown) => {
      console.error("expenses: purge failed", { error: errorName(error) });
      return { months: [] };
    });

  const bq = new Bunqueue<Record<string, never>>(QUEUE_NAME, {
    embedded: true,
    dataPath: opts.dataPath,
    concurrency: 1,
    processor: async () => {
      await runNow();
    },
  });
  bq.on("error", (error) => {
    console.error("expenses purge worker error", { error: error.name });
  });
  void bq
    .every(
      SCHEDULE_ID,
      opts.checkEveryMs ?? PURGE_CHECK_MS,
      {},
      {
        jobOpts: { removeOnComplete: true },
      },
    )
    .catch((error: unknown) => {
      console.error("expenses purge: could not schedule", { error: errorName(error) });
    });
  void runNow();

  return {
    runAt,
    async close() {
      await bq.close();
    },
  };
};
