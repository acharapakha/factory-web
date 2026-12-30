/** The one shape of all IDs in the factory's contracts. Whatever comes from an address or an answer has to have it. */
const ID = /^[A-Za-z0-9][A-Za-z0-9._:~-]{0,127}$/;
export const isId = (text: string): boolean => ID.test(text);

/** The factory wants a UUID. This works in every browser that shows the page, also at an address it calls not secure. */
export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const variant = "89ab"[Number.parseInt(hex.charAt(16), 16) % 4];
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20)}`;
}
