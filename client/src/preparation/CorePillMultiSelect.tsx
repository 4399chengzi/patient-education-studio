import { useState } from "react";
import { Icon } from "@/icons";

interface CorePillMultiSelectProps {
  options: readonly string[];
  value: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
  allowCustom?: boolean;
  customPlaceholder?: string;
  ariaLabel: string;
}

export function CorePillMultiSelect({
  options,
  value,
  onChange,
  disabled = false,
  allowCustom = false,
  customPlaceholder = "添加自定义项",
  ariaLabel,
}: CorePillMultiSelectProps) {
  const [customText, setCustomText] = useState("");
  const selected = new Set(value);
  const customValues = value.filter((item: string) => !options.includes(item));
  const toggle = (option: string): void => {
    if (disabled) return;
    if (selected.has(option)) {
      onChange(value.filter((item: string) => item !== option));
    } else {
      onChange([...value, option]);
    }
  };
  const addCustom = (): void => {
    const text = customText.trim().slice(0, 60);
    if (!text || disabled) return;
    if (!selected.has(text)) onChange([...value, text]);
    setCustomText("");
  };
  return (
    <div className="wb-pill-select" role="group" aria-label={ariaLabel}>
      <div className="wb-pills">
        {options.map((option: string) => {
          const active = selected.has(option);
          return (
            <button
              key={option}
              type="button"
              role="checkbox"
              aria-checked={active}
              className={`wb-pill ${active ? "is-selected" : ""}`}
              onClick={() => toggle(option)}
              disabled={disabled}
            >
              {active ? <Icon name="checkMark" size={12} /> : null}
              <span>{option}</span>
            </button>
          );
        })}
        {customValues.map((item: string) => (
          <button
            key={`custom-${item}`}
            type="button"
            role="checkbox"
            aria-checked
            className="wb-pill is-selected"
            onClick={() => toggle(item)}
            disabled={disabled}
            aria-label={`移除自定义项：${item}`}
          >
            <Icon name="checkMark" size={12} />
            <span>{item}</span>
          </button>
        ))}
      </div>
      {allowCustom ? (
        <div className="wb-pill-custom">
          <input
            value={customText}
            onChange={(event) => setCustomText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                addCustom();
              }
            }}
            placeholder={customPlaceholder}
            maxLength={60}
            disabled={disabled}
            aria-label={`${ariaLabel}自定义输入`}
          />
          <button
            type="button"
            className="wb-btn wb-btn-ghost wb-pill-add-btn"
            onClick={addCustom}
            disabled={disabled || !customText.trim()}
          >
            <Icon name="plus" size={13} />
            添加
          </button>
        </div>
      ) : null}
    </div>
  );
}
