import { isEmail } from 'class-validator';
import addressparser from 'nodemailer/lib/addressparser';

export function isSingleMailbox(value: string): boolean {
  if (/\p{Cc}/u.test(value)) return false;
  const mailbox = value.trim();
  // Nodemailer can fold a second address into the display name. Require an
  // unambiguous mailbox in the original input, including bare <addr> and addr (name).
  const base = mailbox.replace(/\([^()<>@]*\)$/, '').trimEnd();
  const named = /^(?:"(?:[^"\\]|\\.)*"\s*|[^"<>@,;:]*)<([^<>]+)>$/.exec(base);
  const expected = named?.[1].trim() ?? base;
  if (!isEmail(expected, { require_tld: false })) return false;

  // Check the actual transport parser too. An unmatched comment can swallow the address.
  const entries = addressparser(mailbox);
  return entries.length === 1 && !entries[0].group && entries[0].address === expected;
}
