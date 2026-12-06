import {
  fileProblemMessage,
  fileSizeLabel,
  type Household,
  meOf,
  partnerOf,
} from "@hejmly/app-expenses/shared";
import {
  fieldLabelClass,
  ImportBar,
  PrivacyNote,
  SplitPicker,
  StatementFileField,
  type StatementFileView,
  StatementOwnerPicker,
} from "@hejmly/app-expenses/ui";
import { type Dispatch, type ReactElement, useId, useRef } from "react";

import type { ChosenFile, ImportAction, ImportState } from "./state.ts";

const viewOf = (file: ChosenFile | null): StatementFileView => {
  if (file === null) return { kind: "empty" };
  if (file.kind === "reading") return { kind: "reading", name: file.name };
  const size = fileSizeLabel(file.size);
  return {
    kind: "chosen",
    name: file.name,
    detail:
      file.kind === "ready"
        ? `${size} · ${file.records.length} ${file.records.length === 1 ? "line" : "lines"}`
        : size,
  };
};

const fileError = (file: ChosenFile | null, tried: boolean): string | null => {
  if (file?.kind === "problem") return fileProblemMessage(file.problem);
  if (file === null && tried) return "Choose a file first.";
  return null;
};

type ChooseStepProps = {
  household: Household;
  state: ImportState;
  dispatch: Dispatch<ImportAction>;
  onFile: (file: File) => void;
  onContinue: () => void;
};

export const ChooseStep = ({
  household,
  state,
  dispatch,
  onFile,
  onContinue,
}: ChooseStepProps): ReactElement => {
  const ids = useId();
  const fileInput = useRef<HTMLInputElement | null>(null);
  const ownerGroup = useRef<HTMLDivElement | null>(null);
  const me = meOf(household);
  const partner = partnerOf(household);
  const fileMessage = fileError(state.file, state.tried);
  const ownerMessage =
    state.tried && state.owner === null ? "Choose whose statement this is." : null;

  const submit = (): void => {
    dispatch({ kind: "tried" });
    if (state.file?.kind !== "ready") {
      if (state.file?.kind !== "reading") fileInput.current?.focus();
      return;
    }
    if (state.owner === null) {
      ownerGroup.current?.querySelector<HTMLElement>("button")?.focus();
      return;
    }
    onContinue();
  };

  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="space-y-5 px-5 pt-4 pb-6 sm:mx-auto sm:max-w-xl">
          <PrivacyNote />
          <StatementFileField
            inputId={`${ids}-file`}
            view={viewOf(state.file)}
            error={fileMessage}
            onFile={onFile}
            inputRef={fileInput}
          />
          <div>
            <p id={`${ids}-owner`} className={fieldLabelClass}>
              Whose statement is this?
            </p>
            <StatementOwnerPicker
              labelledBy={`${ids}-owner`}
              me={me}
              partner={partner}
              value={state.owner}
              onChange={(owner) => dispatch({ kind: "owner", owner })}
              error={ownerMessage}
              errorId={`${ids}-owner-error`}
              groupRef={ownerGroup}
            />
          </div>
          <div>
            <p id={`${ids}-split`} className={fieldLabelClass}>
              Usual split
            </p>
            <div className="mt-1.5">
              <SplitPicker
                labelledBy={`${ids}-split`}
                value={state.split}
                onChange={(split) => dispatch({ kind: "split", split })}
              />
            </div>
            <p className="mt-2 text-[13px] text-slate-600">
              Applied to rows you pick. You can change single rows next.
            </p>
          </div>
        </div>
      </div>
      <ImportBar label="Continue" onPress={submit} />
    </>
  );
};
