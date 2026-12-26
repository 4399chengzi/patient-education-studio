import type { ReactNode } from "react";
import { Moon, Sun } from "lucide-react";
import type { AppearanceMode } from "./appearance";

interface AppearanceSwitchProps {
  mode: AppearanceMode;
  onChange: (mode: AppearanceMode) => void;
}

interface AppearanceOption {
  value: AppearanceMode;
  label: string;
  icon: ReactNode;
}

const OPTIONS: AppearanceOption[] = [
  {
    value: "light",
    label: "白天模式",
    icon: <Sun size={19} strokeWidth={1.8} aria-hidden="true" />,
  },
  {
    value: "dark",
    label: "夜间模式",
    icon: <Moon size={19} strokeWidth={1.8} aria-hidden="true" />,
  },
];

export function AppearanceSwitch({ mode, onChange }: AppearanceSwitchProps) {
  const index = mode === "dark" ? 1 : 0;
  const step = (delta: number): void => {
    const next = OPTIONS[(index + delta + OPTIONS.length) % OPTIONS.length];
    if (next.value !== mode) onChange(next.value);
  };
  return (
    <div
      className={`appearance-switch${mode === "dark" ? " is-dark" : ""}`}
      role="radiogroup"
      aria-label="外观模式"
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
          event.preventDefault();
          step(-1);
          return;
        }
        if (event.key === "ArrowRight" || event.key === "ArrowDown") {
          event.preventDefault();
          step(1);
        }
      }}
    >
      <span className="appearance-switch-slider" aria-hidden="true" />
      {OPTIONS.map((option) => {
        const selected = option.value === mode;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={option.label}
            title={option.label}
            tabIndex={selected ? 0 : -1}
            className={`appearance-switch-option${selected ? " is-selected" : ""}`}
            onClick={() => onChange(option.value)}
          >
            {option.icon}
          </button>
        );
      })}
    </div>
  );
}
