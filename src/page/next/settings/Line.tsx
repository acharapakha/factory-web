import type { ComponentProps, ReactNode } from "react";
import { useSyncExternalStore } from "react";
import { Icon } from "../ui/Icon.tsx";

/** One title and its field. The title stands on the line of the first control. */
export function Line({
  label,
  htmlFor,
  children,
  ...props
}: { label?: ReactNode; htmlFor?: string } & Omit<ComponentProps<"div">, "className">) {
  return (
    <div className="settingLine" {...props}>
      {label && (htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <div className="settingLabel">{label}</div>)}
      <div className="settingField">{children}</div>
    </div>
  );
}

export function Choice(props: ComponentProps<"select">) {
  return (
    <span className="choice">
      <select {...props} />
      <Icon name="down" />
    </span>
  );
}

/** A card's title as the button that folds it, with the values that the fold hides. */
export function FoldTitle({
  title,
  summary,
  open,
  controls,
  toggle,
}: {
  title: string;
  summary: ReactNode;
  open: boolean;
  controls: string;
  toggle: () => void;
}) {
  return (
    <h2 className="settingsFold">
      <button type="button" aria-expanded={open} aria-controls={controls} onClick={toggle}>
        <span>{title}</span>
        {!open && <span className="small">{summary}</span>}
        <Icon name={open ? "down" : "right"} />
      </button>
    </h2>
  );
}

const phone = matchMedia("(max-width: 620px)");
const watch = (changed: () => void) => {
  phone.addEventListener("change", changed);
  return () => phone.removeEventListener("change", changed);
};
/** On a phone, the cards that change less often start folded. */
export const usePhone = () => useSyncExternalStore(watch, () => phone.matches);

/** Shows a card or a part of one, unfolded, and moves the keyboard there. */
export function jump(id: string) {
  const place = document.getElementById(id);
  place?.querySelector<HTMLElement>('h2 > [aria-expanded="false"]')?.click();
  requestAnimationFrame(() => {
    place?.scrollIntoView();
    (place?.querySelector<HTMLElement>("h2 > button") ?? place?.querySelector<HTMLElement>("h2") ?? place)?.focus({
      preventScroll: true,
    });
  });
}
