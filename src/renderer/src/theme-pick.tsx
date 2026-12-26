import React from "react";
import { api } from "../../preload/api.ts";
import type { ThemeChoice } from "../../shared/types.ts";
import { ThemeIcon } from "./icons.tsx";
import { Pick, Popover } from "./popover.tsx";

const THEMES: readonly { readonly value: ThemeChoice; readonly label: string }[] = [
  { value: "system", label: "As the system" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export const ThemePick: React.FC = () => {
  const [theme, setTheme] = React.useState<ThemeChoice>("system");
  React.useEffect(() => void api().invoke("theme:get").then(setTheme), []);
  return (
    <Popover className="chip" title="Light or dark" align="right" face={<ThemeIcon />}>
      {close => (
        <>
          <h6>Appearance</h6>
          {THEMES.map(t => (
            <Pick
              key={t.value}
              on={t.value === theme}
              label={t.label}
              onPick={() => {
                close();
                setTheme(t.value);
                void api().invoke("theme:set", t.value);
              }}
            />
          ))}
        </>
      )}
    </Popover>
  );
};
