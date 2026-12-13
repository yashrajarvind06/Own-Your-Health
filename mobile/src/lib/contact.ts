/** Emergency contact, edited as three fields but stored in the one `emergency_contact` text column as
 *  "Name (Relation) · 9876543210", so the printed card, scan page and doctor view keep working unchanged.
 *  shortcut: one text column, not three; split it into columns if anything needs to query by number. */
export type Contact = { name: string; relation: string; phone: string };

export const RELATIONS = ["Father", "Mother", "Spouse", "Son", "Daughter", "Brother", "Sister", "Friend"];

export const joinContact = ({ name, relation, phone }: Contact) =>
  [[name.trim(), relation.trim() && `(${relation.trim()})`].filter(Boolean).join(" "), phone.trim()].filter(Boolean).join(" · ");

/** Also reads older free-text values like "Ramesh - 9876543210 - father" as well as it can. */
export function splitContact(text?: string | null): Contact {
  const s = text ?? "";
  const digits = s.replace(/\D/g, "");
  const relation = s.match(/\(([^)]*)\)/)?.[1]?.trim() ?? "";
  const name = s.replace(/\([^)]*\)/, "").replace(/\+?\d[\d\s-]{8,}\d/g, "").replace(/[·,|-]+/g, " ").replace(/\s+/g, " ").trim();
  return { name, relation, phone: digits.length >= 10 ? digits.slice(-10) : "" };
}

/** Same rule as the backend's normalize_phone: 10 digits, starting 6-9. */
export const validMobile = (phone: string) => /^[6-9]\d{9}$/.test(phone);
