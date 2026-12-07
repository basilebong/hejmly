import type { PushService } from "@hejmly/core/server";
import { type PushMessage, type PushTopic, type UserId, UserIdSchema } from "@hejmly/core/shared";
import { Bunqueue } from "bunqueue/client";
import * as v from "valibot";
import {
  dayInZone,
  type ExpenseId,
  type Month,
  type MonthSummary,
  meOf,
  monthOf,
} from "../shared/index.ts";
import {
  additionTag,
  deletionDay,
  describeAdded,
  describeReopened,
  describeSettled,
  monthsUrl,
  settlementTag,
  windowOf,
} from "./announce.ts";
import type { ExpensesService } from "./service.ts";

export const ANNOUNCE_WINDOW_MS = 60_000;
export const ANNOUNCE_GRACE_MS = 5_000;

const QUEUE_NAME = "expenses-announce";
const JOB_NAME = "announce-additions";
const REMEMBERED_WINDOWS = 30;
const TITLE = "Expenses";

const AnnounceJobDataSchema = v.object({
  by: UserIdSchema,
  window: v.pipe(v.number(), v.integer(), v.minValue(0)),
});
export type AnnounceJobData = v.InferOutput<typeof AnnounceJobDataSchema>;

export type ExpensesAnnouncer = {
  expensesAdded(by: UserId, at: number): Promise<void>;
  monthsSettled(by: UserId, settled: readonly MonthSummary[]): Promise<void>;
  monthReopened(by: UserId, month: Month): Promise<void>;
  close(): Promise<void>;
};

export type ExpensesAnnouncerOptions = {
  service: Pick<ExpensesService, "addedBetween" | "household">;
  push: Pick<PushService, "notify">;
  dataPath: string;
  timeZone: string;
  now?: () => Date;
  windowMs?: number;
  graceMs?: number;
};

const windowKey = (by: UserId, window: number): string => `${by}:${window}`;

const distinctMonths = (months: readonly Month[]): Month[] => [...new Set(months)].sort();

export const createExpensesAnnouncer = (opts: ExpensesAnnouncerOptions): ExpensesAnnouncer => {
  const size = opts.windowMs ?? ANNOUNCE_WINDOW_MS;
  const grace = opts.graceMs ?? ANNOUNCE_GRACE_MS;
  const scheduling = new Map<string, Promise<void>>();
  const started = new Map<string, number>();
  const announced = new Map<ExpenseId, number>();
  const sends = new Map<string, { window: number; count: number }>();
  const now = opts.now ?? (() => new Date());
  const currentMonth = (): Month => monthOf(dayInZone(now(), opts.timeZone));

  const forgetOldWindows = (current: number): void => {
    const oldest = current - REMEMBERED_WINDOWS;
    for (const [key, window] of started) if (window < oldest) started.delete(key);
    for (const [id, window] of announced) if (window < oldest) announced.delete(id);
    for (const [key, sent] of sends) if (sent.window < oldest) sends.delete(key);
  };

  const nameOf = async (by: UserId): Promise<string | null> => {
    const household = await opts.service.household(by);
    if (household.kind === "err") {
      console.error("expenses announce: no household", { error: household.error.kind });
      return null;
    }
    return meOf(household.value).name;
  };

  const send = async (
    topic: PushTopic,
    by: UserId,
    message: Omit<PushMessage, "title">,
  ): Promise<void> => {
    const result = await opts.push.notify(topic, { except: by }, { title: TITLE, ...message });
    if (result.kind === "err") {
      console.error("expenses announce refused", { error: result.error.kind });
    }
  };

  const announce = async ({ by, window }: AnnounceJobData): Promise<void> => {
    // Set before listing: an expensesAdded that still sees this window as
    // unstarted reports rows already inserted, so the listing below includes them.
    started.set(windowKey(by, window), window);
    forgetOldWindows(window);
    const name = await nameOf(by);
    if (name === null) return;
    const { start, end } = windowOf(window * size, size);
    const listed = await opts.service.addedBetween(by, start, end);
    if (listed.kind === "err") {
      console.error("expenses announce: could not list", { error: listed.error.kind });
      return;
    }
    const added = listed.value.filter((expense) => !announced.has(expense.id));
    if (added.length === 0) return;
    for (const expense of added) announced.set(expense.id, window);
    const key = windowKey(by, window);
    const sequence = sends.get(key)?.count ?? 0;
    sends.set(key, { window, count: sequence + 1 });
    const months = distinctMonths(added.map((expense) => expense.month));
    await send("expenses_added", by, {
      body: describeAdded(name, added.length, months, currentMonth()),
      tag: await additionTag(by, window, sequence),
      url: monthsUrl(months),
    });
  };

  const bq = new Bunqueue<AnnounceJobData>(QUEUE_NAME, {
    embedded: true,
    dataPath: opts.dataPath,
    concurrency: 1,
    processor: async (job) => {
      const data = v.safeParse(AnnounceJobDataSchema, job.data);
      if (!data.success) {
        console.error("expenses announce: malformed job ignored", { jobId: job.id });
        return;
      }
      await announce(data.output);
    },
  });
  bq.on("error", (error) => {
    console.error("expenses announce worker error", { error: error.name });
  });

  const announceLate = async (by: UserId, window: number): Promise<void> => {
    await bq.add(JOB_NAME, { by, window }, { removeOnComplete: true });
  };

  const scheduleWindow = async (by: UserId, window: number): Promise<void> => {
    const jobId = `announce:${by}:${window}`;
    if ((await bq.getJob(jobId)) !== null) return;
    const { end } = windowOf(window * size, size);
    await bq.add(
      JOB_NAME,
      { by, window },
      { delay: Math.max(0, end + grace - Date.now()), jobId, removeOnComplete: true },
    );
  };

  const expensesAdded = async (by: UserId, at: number): Promise<void> => {
    const { index } = windowOf(at, size);
    const key = windowKey(by, index);
    if (started.has(key)) return announceLate(by, index);
    const pending = scheduling.get(key);
    if (pending !== undefined) return pending;
    const next = scheduleWindow(by, index).finally(() => scheduling.delete(key));
    scheduling.set(key, next);
    return next;
  };

  const monthsSettled = async (by: UserId, settled: readonly MonthSummary[]): Promise<void> => {
    const purgeAts = settled.flatMap((s) =>
      s.status.kind === "settled" ? [s.status.purgeAt] : [],
    );
    const months = distinctMonths(settled.map((s) => s.month));
    if (months.length === 0 || purgeAts.length === 0) return;
    const name = await nameOf(by);
    if (name === null) return;
    const deletedOn = deletionDay(Math.min(...purgeAts), opts.timeZone);
    await send("expenses_settled", by, {
      body: describeSettled(name, months, currentMonth(), deletedOn),
      tag: settlementTag(months),
      url: monthsUrl(months),
    });
  };

  const monthReopened = async (by: UserId, month: Month): Promise<void> => {
    const name = await nameOf(by);
    if (name === null) return;
    await send("expenses_settled", by, {
      body: describeReopened(name, month, currentMonth()),
      tag: settlementTag([month]),
      url: monthsUrl([month]),
    });
  };

  return {
    expensesAdded,
    monthsSettled,
    monthReopened,
    async close() {
      await bq.close();
    },
  };
};
