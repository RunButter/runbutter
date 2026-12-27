// What the time & leave functions' refusal codes mean, in words. Import-free: the
// screens and the server (the Copilot's request_time_off) both say it this way.
const MESSAGES: Record<string, string> = {
  NO_WORKING_DAYS: 'Those dates have no working days in them.',
  OVERLAPS: 'You already have time off on some of those days.',
  BAD_DATES: 'The end date is before the start.',
  TOO_LONG: 'One request can cover up to a year.',
  BAD_TYPE: 'Pick a type of leave.',
  ALREADY_DECIDED: 'Someone already decided this one.',
  ALREADY_STARTED: 'It has already started — ask an admin to change it.',
  INVOICED: 'This time is on an invoice. Delete the invoice to change it.',
  RATE_REQUIRED: 'Some entries have no rate — enter one.',
  ENTRIES_CHANGED: 'Some of that time changed or was billed meanwhile. Reload and try again.',
  NOTHING_TO_BILL: 'Nothing to bill.',
  BAD_COMPANY: 'That client is not in this workspace.',
  BAD_PROJECT: 'That project is not in this workspace.',
  NO_WORK_DAYS: 'Keep at least one working day.',
  FORBIDDEN: 'Only an owner or admin can do that.',
  NAME_REQUIRED: 'Give it a name.',
  DAY_REQUIRED: 'Pick a day.',
};
const NOT_SET_UP = /time_|leave_|does not exist|PGRST202/i;
export function explainTime(m: string): string {
  const over = /OVER_ALLOWANCE: ([\d.]+) day\(s\) left in (\d{4})/.exec(m);
  if (over) return `That is more than the ${over[1]} day(s) left in ${over[2]}.`;
  const code = Object.keys(MESSAGES).find((k) => m.includes(k));
  if (code) return MESSAGES[code];
  return NOT_SET_UP.test(m) ? 'Time & leave needs migration 0136 — run it in Supabase.' : m;
}
