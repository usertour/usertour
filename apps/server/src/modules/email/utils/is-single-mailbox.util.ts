import { isEmail } from 'class-validator';

// Validate the address separately. Display-name parsing alone can interpret the
// first recipient of an address list as the second recipient's display name.
export function isSingleMailbox(value: string): boolean {
  if (/[\r\n]/.test(value)) return false;
  const mailbox = value.trim();
  const named = /^(?:"[^"]+"|[^"<>@,;:]+)\s*<([^<>]+)>$/.exec(mailbox);
  return isEmail(named?.[1] ?? mailbox, { require_tld: false });
}
