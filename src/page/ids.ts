/** The one shape of all IDs in the factory's contracts. Whatever comes from an address or an answer has to have it. */
const ID = /^[A-Za-z0-9][A-Za-z0-9._:~-]{0,127}$/;
export const isId = (text: string): boolean => ID.test(text);
