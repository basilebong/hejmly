import {
  type ColumnMapping,
  ColumnMappingSchema,
  type CsvRecord,
  detectHeaderRow,
  HEADER_CHOICES,
  headerSignature,
  isLabelRow,
} from "@hejmly/app-expenses/shared";
import * as v from "valibot";

export const LAYOUTS_KEY = "hejmly.expenses.csvLayouts.v1";
export const MAX_SAVED_LAYOUTS = 20;

export type LayoutStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const StoredSchema = v.record(v.string(), v.unknown());

const parseJson = (raw: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

const readRaw = (storage: LayoutStorage): string | null => {
  try {
    return storage.getItem(LAYOUTS_KEY);
  } catch {
    return null;
  }
};

export const readSavedLayouts = (storage: LayoutStorage): Map<string, ColumnMapping> => {
  const layouts = new Map<string, ColumnMapping>();
  const raw = readRaw(storage);
  if (raw === null) return layouts;
  const stored = v.safeParse(StoredSchema, parseJson(raw));
  if (!stored.success) return layouts;
  for (const [signature, value] of Object.entries(stored.output)) {
    const mapping = v.safeParse(ColumnMappingSchema, value);
    if (mapping.success) layouts.set(signature, mapping.output);
  }
  return layouts;
};

const signatureAt = (records: readonly CsvRecord[], index: number | null): string | null => {
  const cells = index === null ? undefined : records[index]?.cells;
  return cells === undefined || !isLabelRow(cells) ? null : headerSignature(cells);
};

export const findSavedLayout = (
  storage: LayoutStorage,
  records: readonly CsvRecord[],
): ColumnMapping | null => {
  const layouts = readSavedLayouts(storage);
  if (layouts.size === 0) return null;
  const detected = detectHeaderRow(records);
  const order = [
    ...(detected === null ? [] : [detected]),
    ...records
      .slice(0, HEADER_CHOICES)
      .map((_, i) => i)
      .filter((i) => i !== detected),
  ];
  for (const headerRow of order) {
    const signature = signatureAt(records, headerRow);
    const mapping = signature === null ? undefined : layouts.get(signature);
    if (mapping !== undefined) return { ...mapping, headerRow };
  }
  return null;
};

export const saveLayout = (
  storage: LayoutStorage,
  records: readonly CsvRecord[],
  mapping: ColumnMapping,
): void => {
  const signature = signatureAt(records, mapping.headerRow);
  if (signature === null) return;
  const layouts = readSavedLayouts(storage);
  layouts.delete(signature);
  layouts.set(signature, { ...mapping, headerRow: 0 });
  const kept = [...layouts].slice(-MAX_SAVED_LAYOUTS);
  try {
    storage.setItem(LAYOUTS_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    return;
  }
};

export const clearSavedLayouts = (storage: LayoutStorage): void => {
  try {
    storage.removeItem(LAYOUTS_KEY);
  } catch {
    return;
  }
};
