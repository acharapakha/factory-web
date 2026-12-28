import { type RefObject, useLayoutEffect, useRef } from "react";

/**
 * A new answer can move or remove the card that somebody is on, or only the button in it. The browser then forgets the
 * place, so this goes to the same card, or to the heading when there is none any more. A card needs an ID.
 */
export function useKeptPlace(card: string, heading: RefObject<HTMLElement | null>) {
  const place = useRef<string>(undefined);
  useLayoutEffect(() => {
    if (place.current === undefined || document.activeElement !== document.body) return;
    document.getElementById(place.current)?.focus();
    if (document.activeElement === document.body) heading.current?.focus();
  });
  return {
    onFocus: ({ target }: { readonly target: Element }) => {
      place.current = target.closest(card)?.id;
    },
    // An element that is taken off the page is not left by anyone.
    onBlur: ({ target }: { readonly target: Element }) =>
      queueMicrotask(() => {
        if (target.isConnected && document.activeElement === document.body) place.current = undefined;
      }),
  };
}
