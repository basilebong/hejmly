import { Bunqueue } from "bunqueue/client";
import type { Month } from "../shared/index.ts";
import type { ExpensesService, PurgeReport } from "./service.ts";

export const PURGE_CHECK_MS = 15 * 60 * 1000;

const QUEUE_NAME = "expenses-settlement-purge";
const SCHEDULE_ID = "expenses-settlement-purge";

export type PurgedMonths = { months: Month[]; salaryMonths: Month[]; cleanupPending: boolean };

export type CheckpointOutcome = { kind: "done" } | { kind: "busy" };

export type SettlementPurgerOptions = {
  service: Pick<ExpensesService, "purgeDue">;
  dataPath: string;
  pruneExpired: () => void;
  checkpoint: () => CheckpointOutcome | Promise<CheckpointOutcome>;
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
  // Starts pending: a previous process may have purged and stopped before its cleanup finished.
  let pending: Month[] | null = [];
  let busyLogged = false;

  const purge = async (at: Date): Promise<PurgeReport> => {
    const result = await opts.service.purgeDue(at);
    if (result.kind === "err") {
      console.error("expenses: purge refused", { error: result.error.kind });
      return { months: [], salaryMonths: [] };
    }
    const { months, salaryMonths } = result.value;
    if (months.length > 0) {
      console.info("expenses: deleted the details of settled months", { months });
    }
    if (salaryMonths.length > 0) {
      console.info("expenses: deleted salaries of months without expenses", {
        months: salaryMonths,
      });
    }
    return result.value;
  };

  const pruneExpired = (): boolean => {
    try {
      opts.pruneExpired();
      return true;
    } catch (error) {
      console.error("expenses: pruning expired idempotency rows failed", {
        error: errorName(error),
      });
      return false;
    }
  };

  const checkpoint = async (months: Month[]): Promise<boolean> => {
    try {
      const outcome = await opts.checkpoint();
      if (outcome.kind === "done") {
        if (busyLogged) console.info("expenses: WAL checkpoint after purge completed", { months });
        busyLogged = false;
        return true;
      }
      if (!busyLogged) {
        console.warn(
          "expenses: WAL checkpoint after purge is blocked by a reader; retrying on every check",
          { months },
        );
        busyLogged = true;
      }
    } catch (error) {
      console.error("expenses: WAL checkpoint after purge failed", {
        error: errorName(error),
        months,
      });
    }
    return false;
  };

  const cleanUp = async (months: Month[]): Promise<boolean> => {
    const pruned = pruneExpired();
    const checkpointed = await checkpoint(months);
    return pruned && checkpointed;
  };

  const runAt = async (at: Date): Promise<PurgedMonths> => {
    const { months, salaryMonths } = await purge(at);
    const deleted = [...months, ...salaryMonths];
    if (deleted.length > 0) {
      pending = [...new Set([...(pending ?? []), ...deleted])].sort();
      busyLogged = false;
    }
    if (pending !== null && (await cleanUp(pending))) pending = null;
    return { months, salaryMonths, cleanupPending: pending !== null };
  };

  const runNow = (): Promise<PurgedMonths> =>
    runAt(now()).catch((error: unknown) => {
      console.error("expenses: purge failed", { error: errorName(error) });
      return { months: [], salaryMonths: [], cleanupPending: pending !== null };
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
