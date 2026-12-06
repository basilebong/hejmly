import * as v from "valibot";
import type { DebitRow, StatementRow } from "./statement.ts";
import { cleanText } from "./text.ts";

export const FingerprintSchema = v.pipe(
  v.string(),
  v.regex(/^[0-9a-f]{64}$/, "Invalid fingerprint"),
  v.brand("Fingerprint"),
);
export type Fingerprint = v.InferOutput<typeof FingerprintSchema>;

const hex = (buffer: ArrayBuffer): string =>
  [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");

export type FingerprintedDebit = { row: DebitRow; fingerprint: Fingerprint };

export const fingerprintDebits = async (
  rows: readonly StatementRow[],
): Promise<FingerprintedDebit[]> => {
  const seen = new Map<string, number>();
  const out: FingerprintedDebit[] = [];
  for (const row of rows) {
    if (row.kind !== "debit") continue;
    const base = [row.date, String(row.amount), cleanText(row.description).toLowerCase()].join(
      "\u001f",
    );
    const occurrence = seen.get(base) ?? 0;
    seen.set(base, occurrence + 1);
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`v1\u001f${base}\u001f${occurrence}`),
    );
    out.push({ row, fingerprint: v.parse(FingerprintSchema, hex(digest)) });
  }
  return out;
};
