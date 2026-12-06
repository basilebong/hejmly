import type { UserId } from "@hejmly/core/shared";
import { queryOptions } from "@tanstack/react-query";

import { fetchKnownFingerprints } from "@/lib/expenses-api";

export const fingerprintsKey = (paidBy: UserId) => ["expenses", "fingerprints", paidBy] as const;

export const knownFingerprintsQuery = (paidBy: UserId) =>
  queryOptions({
    queryKey: fingerprintsKey(paidBy),
    queryFn: () => fetchKnownFingerprints(paidBy),
    meta: { persist: false },
    staleTime: 0,
  });
