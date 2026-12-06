import type { ReactElement } from "react";
import type { Partner } from "../shared/index.ts";
import { paletteFor } from "./colors.ts";

type AvatarProps = {
  person: Pick<Partner, "id" | "initial" | "name">;
  label?: string;
  size?: number;
  decorative?: boolean;
};

export const Avatar = ({
  person,
  label,
  size = 32,
  decorative = false,
}: AvatarProps): ReactElement => {
  const palette = paletteFor(person.id);
  const a11y = decorative
    ? { "aria-hidden": true }
    : { role: "img", "aria-label": label ?? person.name, title: person.name };
  return (
    <div
      {...a11y}
      className="grid shrink-0 place-items-center rounded-full font-semibold"
      style={{
        width: size,
        height: size,
        fontSize: Math.max(10, Math.round(size * 0.38)),
        background: palette.bg,
        color: palette.fg,
      }}
    >
      <span aria-hidden="true">{person.initial}</span>
    </div>
  );
};
