import {
  type AmountMode,
  amountExample,
  assignColumn,
  type ColumnMapping,
  type ColumnRole,
  type CsvRecord,
  columnChoices,
  columnFor,
  DATE_FORMATS,
  type Day,
  dateOrderName,
  dateOrderQuestion,
  decimalExample,
  headerChoices,
  mappingProblemMessage,
  previewStatement,
  roleLabel,
  roleOf,
  setAmountMode,
  setHeaderRow,
  unreadReason,
  unreadSummary,
} from "@hejmly/app-expenses/shared";
import {
  ChipChoice,
  cardClass,
  ImportBar,
  MappingFieldRow,
  OptionList,
  ParsePreview,
  type PickerOption,
  Segmented,
  sectionLabelClass,
  UnreadLineList,
} from "@hejmly/app-expenses/ui";
import { type ReactElement, useId, useMemo, useRef, useState } from "react";
import { match } from "ts-pattern";

import { FormDrawer } from "@/components/FormDrawer";
import { cn } from "@/lib/cn";

type Picker =
  | { kind: "none" }
  | { kind: "header" }
  | { kind: "column"; role: ColumnRole }
  | { kind: "unread" };

const UNREAD_SHOWN = 3;
const UNREAD_LISTED = 50;

const AMOUNT_MODES = [
  { value: "signed", label: "One column" },
  { value: "split", label: "Debit and credit" },
] as const;

const DECIMALS = [
  { value: ".", label: "Point" },
  { value: ",", label: "Comma" },
] as const;

const fullDay = (day: Day): string =>
  new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${day}T12:00:00Z`));

const pickerCopy = (role: ColumnRole): { title: string; description: string } =>
  match(role)
    .with("date", () => ({
      title: "Date column",
      description: "Pick the column that holds the booking date.",
    }))
    .with("description", () => ({
      title: "Description column",
      description: "Pick the column that says what the payment was.",
    }))
    .with("amount", () => ({
      title: "Amount column",
      description: "Pick the column that holds the amount.",
    }))
    .with("debit", () => ({
      title: "Money out column",
      description: "Pick the column with the payments going out.",
    }))
    .with("credit", () => ({
      title: "Money in column",
      description: "Pick the column with the money coming in.",
    }))
    .exhaustive();

type ColumnsStepProps = {
  records: readonly CsvRecord[];
  mapping: ColumnMapping;
  currency: string;
  digits: number;
  onMapping: (mapping: ColumnMapping) => void;
  onDone: () => void;
};

export const ColumnsStep = ({
  records,
  mapping,
  currency,
  digits,
  onMapping,
  onDone,
}: ColumnsStepProps): ReactElement => {
  const ids = useId();
  const [picker, setPickerState] = useState<Picker>({ kind: "none" });
  const [open, setOpen] = useState(false);
  const setPicker = (next: Picker): void => {
    setPickerState(next);
    setOpen(true);
  };
  const problemRef = useRef<HTMLParagraphElement | null>(null);
  const preview = useMemo(
    () => previewStatement(records, mapping, digits),
    [records, mapping, digits],
  );
  const columns = useMemo(
    () => columnChoices(records, mapping.headerRow),
    [records, mapping.headerRow],
  );
  const headers = useMemo(() => headerChoices(records), [records]);
  const question = useMemo(() => dateOrderQuestion(records, mapping), [records, mapping]);
  const example = amountExample(records, mapping) ?? "12.40";
  const decimalSample = decimalExample(records, mapping);
  const close = (): void => setOpen(false);

  const columnRow = (role: ColumnRole, sample: (samples: readonly string[]) => string | null) => {
    const column = columnFor(mapping, role);
    const choice = columns.find((c) => c.column === column);
    return (
      <MappingFieldRow
        label={roleLabel(role)}
        value={choice?.name ?? "Choose a column"}
        sample={choice === undefined ? null : sample(choice.samples)}
        onPress={() => setPicker({ kind: "column", role })}
      />
    );
  };

  const joined = (samples: readonly string[]): string | null =>
    samples.length === 0 ? null : samples.join(" · ");

  const headerLine = mapping.headerRow === null ? undefined : records[mapping.headerRow];
  const headerText = headers.find((h) => h.index === mapping.headerRow)?.text ?? null;
  const NO_HEADER = "none";

  const columnOptions = (role: ColumnRole): PickerOption[] =>
    columns.map((c) => {
      const holder = roleOf(mapping, c.column);
      return {
        value: String(c.column),
        title: c.name,
        lines: c.samples,
        note: holder === null || holder === role ? null : `Used for ${roleLabel(holder)}`,
      };
    });

  const continueOrExplain = (): void => {
    if (preview.problem !== null) {
      problemRef.current?.focus();
      return;
    }
    onDone();
  };

  const unread = preview.unread;
  const drawer = match(picker)
    .with({ kind: "none" }, () => ({ open: false, title: "", description: "", body: null }))
    .with({ kind: "header" }, () => ({
      open: true,
      title: "Which line has the column names?",
      description: "Banks often put account details above it.",
      body: (
        <OptionList
          key={`header-${mapping.headerRow}`}
          label="Header row"
          mono
          value={mapping.headerRow === null ? NO_HEADER : String(mapping.headerRow)}
          options={[
            {
              value: NO_HEADER,
              title: "No header line",
              lines: ["The first line is already a transaction."],
              note: null,
            },
            ...headers.map((h) => ({
              value: String(h.index),
              title: `Line ${h.line}`,
              lines: [h.text],
              note: null,
            })),
          ]}
          onChange={(next) => {
            const index =
              next === NO_HEADER ? null : headers.find((h) => String(h.index) === next)?.index;
            if (index !== undefined) onMapping(setHeaderRow(records, mapping, index));
            close();
          }}
        />
      ),
    }))
    .with({ kind: "column" }, ({ role }) => ({
      open: true,
      ...pickerCopy(role),
      body: (
        <OptionList
          key={`${role}-${columnFor(mapping, role)}`}
          label={pickerCopy(role).title}
          value={String(columnFor(mapping, role) ?? "")}
          options={columnOptions(role)}
          onChange={(next) => {
            const column = columns.find((c) => String(c.column) === next)?.column;
            if (column !== undefined) onMapping(assignColumn(records, mapping, role, column));
            close();
          }}
        />
      ),
    }))
    .with({ kind: "unread" }, () => ({
      open: true,
      title: "Lines that couldn't be read",
      description:
        unread.length > UNREAD_LISTED
          ? `${unread.length} lines. Showing the first ${UNREAD_LISTED}.`
          : unreadSummary(unread.length),
      body: <UnreadLineList lines={unread.slice(0, UNREAD_LISTED)} />,
    }))
    .exhaustive();

  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto pb-6">
        <div className="sm:mx-auto sm:max-w-xl">
          <ParsePreview
            count={preview.read}
            sample={preview.sample}
            currency={currency}
            unreadTitle={unread.length === 0 ? null : unreadSummary(unread.length)}
            unreadReasons={unread.slice(0, UNREAD_SHOWN).map(unreadReason)}
            unreadTotal={unread.length}
            onShowAllUnread={
              unread.length > UNREAD_SHOWN ? () => setPicker({ kind: "unread" }) : null
            }
            problem={preview.problem === null ? null : mappingProblemMessage(preview.problem)}
            problemRef={problemRef}
          />

          <h2 className={cn(sectionLabelClass, "px-5 pt-5 pb-2")}>Columns</h2>
          <div className={cn(cardClass, "mt-0 divide-y divide-slate-100")}>
            <MappingFieldRow
              label="Header row"
              value={
                mapping.headerRow === null
                  ? "No header line"
                  : headerLine === undefined
                    ? "Choose a line"
                    : `Line ${headerLine.line}`
              }
              sample={headerText}
              onPress={() => setPicker({ kind: "header" })}
            />
            {columnRow("date", (s) =>
              s[0] === undefined ? null : `${s[0]} · ${dateOrderName(mapping.dateFormat)}`,
            )}
            {columnRow("description", (s) => s[0] ?? null)}
          </div>

          {question !== null && (
            <div className={cn(cardClass, "px-4 py-3")}>
              <p id={`${ids}-order`} className="text-[15px] text-slate-900">
                In this file, <span className="font-medium tabular-nums">{question.example}</span>{" "}
                means
              </p>
              <ChipChoice
                labelledBy={`${ids}-order`}
                value={mapping.dateFormat}
                options={question.options.map((o) => ({
                  value: o.format,
                  label: fullDay(o.day),
                }))}
                onChange={(next) => {
                  const format = DATE_FORMATS.find((f) => f === next);
                  if (format !== undefined) onMapping({ ...mapping, dateFormat: format });
                }}
              />
            </div>
          )}

          <h2 className={cn(sectionLabelClass, "px-5 pt-5 pb-2")}>Amount</h2>
          <div className={cn(cardClass, "mt-0")}>
            <div className="px-4 pt-3 pb-2">
              <Segmented<AmountMode>
                label="How amounts are stored"
                options={AMOUNT_MODES}
                value={mapping.amount.kind}
                onChange={(mode) => onMapping(setAmountMode(records, mapping, mode))}
              />
            </div>
            <div className="divide-y divide-slate-100">
              {mapping.amount.kind === "signed" ? (
                <>
                  {columnRow("amount", joined)}
                  <div className="px-4 py-3">
                    <p id={`${ids}-out`} className="text-[15px] text-slate-600">
                      Money out looks like
                    </p>
                    <ChipChoice
                      labelledBy={`${ids}-out`}
                      value={mapping.amount.outgoing}
                      options={[
                        { value: "negative", label: `−${example}` },
                        { value: "positive", label: example },
                      ]}
                      onChange={(next) => {
                        const amount = mapping.amount;
                        if (amount.kind !== "signed") return;
                        if (next === "negative" || next === "positive") {
                          onMapping({ ...mapping, amount: { ...amount, outgoing: next } });
                        }
                      }}
                    />
                  </div>
                </>
              ) : (
                <>
                  {columnRow("debit", joined)}
                  {columnRow("credit", joined)}
                </>
              )}
              <div className="px-4 py-3">
                <p id={`${ids}-decimal`} className="text-[15px] text-slate-600">
                  Decimals
                </p>
                <div className="mt-2">
                  <Segmented<"." | ",">
                    labelledBy={`${ids}-decimal`}
                    options={DECIMALS}
                    value={mapping.decimal}
                    onChange={(decimal) => onMapping({ ...mapping, decimal })}
                  />
                </div>
                {decimalSample !== null && (
                  <p className="mt-2 text-[13px] text-slate-500 tabular-nums">
                    In this file: {decimalSample}
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
      <ImportBar label="Continue" onPress={continueOrExplain} />
      <FormDrawer
        open={open && drawer.open}
        title={drawer.title}
        description={drawer.description}
        onClose={close}
      >
        <div className="min-h-0 flex-1 overflow-y-auto pb-[env(safe-area-inset-bottom)]">
          {drawer.body}
        </div>
      </FormDrawer>
    </>
  );
};
