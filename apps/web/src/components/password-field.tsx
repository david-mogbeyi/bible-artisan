'use client';

import { PASSWORD_MIN_LENGTH } from '@bible-artisan/contracts';
import { Eye, EyeOff } from 'lucide-react';
import { type Ref, useId, useState } from 'react';

/** A password that can be read back before it is sent, with the one rule for a new one. */
export function PasswordField({
  isNew,
  label,
  value,
  onChange,
  inputRef,
}: {
  isNew: boolean;
  label: string;
  value: string;
  onChange: (next: string) => void;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const Icon = shown ? EyeOff : Eye;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      <div className="relative">
        <input
          ref={inputRef}
          id={id}
          type={shown ? 'text' : 'password'}
          name="password"
          autoComplete={isNew ? 'new-password' : 'current-password'}
          autoCapitalize="none"
          spellCheck={false}
          aria-describedby={isNew ? `${id}-rule` : undefined}
          required
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="w-full !pr-12"
        />
        <button
          type="button"
          aria-label={`${shown ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
          onClick={() => setShown((was) => !was)}
          className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded text-muted hover:text-ink"
        >
          <Icon aria-hidden="true" className="size-4.5" />
        </button>
      </div>
      {isNew ? (
        <p id={`${id}-rule`} className="text-sm text-muted">
          At least {PASSWORD_MIN_LENGTH} characters.
        </p>
      ) : null}
    </div>
  );
}
