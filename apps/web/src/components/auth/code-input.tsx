import type { ChangeEvent } from 'react';
import { useCallback } from 'react';

const SLOT_IDS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth'];
const CODE_LENGTH = SLOT_IDS.length;
const slotEdge = (index: number) => {
  const left = index % 3 === 0 ? 'rounded-l-md border' : 'border-y border-r';
  return index % 3 === 2 ? `${left} rounded-r-md` : left;
};

interface CodeInputProps {
  value: string;
  onChange: (value: string) => void;
  invalid?: boolean;
  autoFocus?: boolean;
}

/** Six digit slots (3 + 3) over one real input, so typing, paste and autofill work as in a normal field. */
export const CodeInput = ({
  value,
  onChange,
  invalid = false,
  autoFocus = false,
}: CodeInputProps) => {
  const change = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      onChange(event.target.value.replaceAll(/\D/gu, '').slice(0, CODE_LENGTH));
    },
    [onChange],
  );
  const border = invalid ? 'border-destructive' : 'border-border';
  const slots = SLOT_IDS.map((id, index) => (
    <div
      className={`flex size-9 items-center justify-center bg-background font-mono text-base text-foreground shadow-xs ${border} ${slotEdge(index)}`}
      key={id}
    >
      {value[index]}
    </div>
  ));
  return (
    <div className="relative flex w-64 items-center gap-2">
      <div className="flex">{slots.slice(0, 3)}</div>
      <div className="w-6 flex-none border-t border-foreground" />
      <div className="flex">{slots.slice(3)}</div>
      {/* eslint-disable-next-line eslint-js/no-restricted-syntax -- design system 0.4.0 has no one-time-code input; remove with 0.5.0. */}
      <input
        aria-invalid={invalid}
        aria-label="Code"
        autoComplete="one-time-code"
        autoFocus={autoFocus}
        className="absolute inset-0 size-full cursor-text opacity-0"
        inputMode="numeric"
        maxLength={CODE_LENGTH}
        name="code"
        onChange={change}
        pattern="[0-9]{6}"
        required
        value={value}
      />
    </div>
  );
};
