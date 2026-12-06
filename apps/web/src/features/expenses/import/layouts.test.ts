import { describe, expect, test } from "bun:test";
import {
  type ColumnMapping,
  type CsvRecord,
  headerSignature,
  parseCsv,
} from "@hejmly/app-expenses/shared";

import {
  clearSavedLayouts,
  findSavedLayout,
  LAYOUTS_KEY,
  MAX_SAVED_LAYOUTS,
  readSavedLayouts,
  saveLayout,
} from "./layouts.ts";

class MemoryStorage implements Storage {
  readonly items = new Map<string, string>();
  failWrites = false;

  get length(): number {
    return this.items.size;
  }

  clear(): void {
    this.items.clear();
  }

  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }

  key(index: number): string | null {
    return [...this.items.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    this.items.delete(key);
  }

  setItem(key: string, value: string): void {
    if (this.failWrites) throw new Error("QuotaExceededError");
    this.items.set(key, value);
  }
}

const records = (text: string): CsvRecord[] => {
  const r = parseCsv(text, ";");
  if (r.kind === "err") throw new Error(r.error.kind);
  return r.value;
};

const WITH_METADATA = records(
  "IBAN;CH93 0076 2011 6238 5295 7\nDate;Text;Amount\n05.12.2026;Coop;-12.40\n",
);

const MAPPING: ColumnMapping = {
  headerRow: 1,
  date: 0,
  dateFormat: "DD.MM.YYYY",
  description: [1],
  amount: { kind: "signed", column: 2, outgoing: "negative" },
  decimal: ".",
};

describe("saved column layouts", () => {
  test("remembers a mapping under the header's signature, without row data", () => {
    const storage = new MemoryStorage();
    saveLayout(storage, WITH_METADATA, MAPPING);
    const raw = storage.getItem(LAYOUTS_KEY) ?? "";
    expect(raw).not.toContain("Coop");
    expect(raw).not.toContain("CH93");
    expect(raw).not.toContain("12.40");
    expect(readSavedLayouts(storage).get(headerSignature(["Date", "Text", "Amount"]))).toEqual({
      ...MAPPING,
      headerRow: 0,
    });
  });

  test("finds it again with the header row of the new file", () => {
    const storage = new MemoryStorage();
    saveLayout(storage, WITH_METADATA, MAPPING);
    const longer = records(
      "IBAN;CH00\nHolder;Someone\nDate;Text;Amount\n06.12.2026;Migros;-5.00\n",
    );
    expect(findSavedLayout(storage, longer)).toEqual({ ...MAPPING, headerRow: 2 });
  });

  test("finds a header the user picked by hand, not the detected one", () => {
    const storage = new MemoryStorage();
    const odd = records("Export;from;bank\nDate;Text;Amount\n05.12.2026;Coop;-12.40\n");
    saveLayout(storage, odd, { ...MAPPING, headerRow: 1 });
    expect(findSavedLayout(storage, odd)).toEqual({ ...MAPPING, headerRow: 1 });
  });

  test("never stores a transaction or account line as a layout key", () => {
    const storage = new MemoryStorage();
    const headless = records("05.12.2026;Rent Acme;-1800.00\n06.12.2026;Coop;-12.40\n");
    saveLayout(storage, headless, { ...MAPPING, headerRow: null });
    saveLayout(storage, headless, { ...MAPPING, headerRow: 0 });
    saveLayout(storage, WITH_METADATA, { ...MAPPING, headerRow: 0 });
    expect(storage.getItem(LAYOUTS_KEY)).toBeNull();
  });

  test("no match for an unknown layout", () => {
    const storage = new MemoryStorage();
    saveLayout(storage, WITH_METADATA, MAPPING);
    expect(findSavedLayout(storage, records("When;What;How much\n1;2;3\n"))).toBeNull();
  });

  test("drops entries that don't validate; ignores garbage", () => {
    const storage = new MemoryStorage();
    storage.setItem(
      LAYOUTS_KEY,
      JSON.stringify({
        good: { ...MAPPING, headerRow: 0 },
        bad: { ...MAPPING, date: -1 },
        worse: "x",
      }),
    );
    expect([...readSavedLayouts(storage).keys()]).toEqual(["good"]);
    storage.setItem(LAYOUTS_KEY, "{not json");
    expect(readSavedLayouts(storage).size).toBe(0);
    storage.setItem(LAYOUTS_KEY, "[1,2]");
    expect(readSavedLayouts(storage).size).toBe(0);
  });

  test("keeps only the most recent layouts", () => {
    const storage = new MemoryStorage();
    for (let i = 0; i <= MAX_SAVED_LAYOUTS; i += 1) {
      saveLayout(storage, records(`Date;Text${i};Amount\n05.12.2026;x;-1\n`), {
        ...MAPPING,
        headerRow: 0,
      });
    }
    const keys = [...readSavedLayouts(storage).keys()];
    expect(keys).toHaveLength(MAX_SAVED_LAYOUTS);
    expect(keys).not.toContain(headerSignature(["Date", "Text0", "Amount"]));
    expect(keys.at(-1)).toBe(headerSignature(["Date", `Text${MAX_SAVED_LAYOUTS}`, "Amount"]));
  });

  test("a storage that refuses writes doesn't break the import", () => {
    const storage = new MemoryStorage();
    storage.failWrites = true;
    expect(() => saveLayout(storage, WITH_METADATA, MAPPING)).not.toThrow();
    expect(findSavedLayout(storage, WITH_METADATA)).toBeNull();
  });

  test("clearSavedLayouts forgets them all", () => {
    const storage = new MemoryStorage();
    storage.setItem("other", "kept");
    saveLayout(storage, WITH_METADATA, MAPPING);
    clearSavedLayouts(storage);
    expect(storage.getItem(LAYOUTS_KEY)).toBeNull();
    expect(storage.getItem("other")).toBe("kept");
  });
});
