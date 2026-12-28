/** The time zone the user chose in Settings; undefined follows the browser. */
let timeZone: string | undefined;

/** Set from the account's preferences before a signed-in page shows a time. */
export function setTimeZone(next: string | null): void {
  timeZone = next ?? undefined;
}

/** The browser's own time zone, as Settings names it. */
export const browserTimeZone = (): string => new Intl.DateTimeFormat().resolvedOptions().timeZone;

/** A formatter in the reader's language and the user's time zone, whatever that is by then. */
export function dateFormat(options: Intl.DateTimeFormatOptions): {
  format: (date: Date | number) => string;
} {
  const made = new Map<string | undefined, Intl.DateTimeFormat>();
  return {
    format(date) {
      let formatter = made.get(timeZone);
      if (!formatter) {
        formatter = new Intl.DateTimeFormat(undefined, { ...options, timeZone });
        made.set(timeZone, formatter);
      }
      return formatter.format(date);
    },
  };
}
