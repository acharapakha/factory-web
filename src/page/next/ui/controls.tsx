import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { type Glyph, Icon } from "./Icon.tsx";
import { LoadingStatus } from "./Skeleton.tsx";

export function IconButton({
  label,
  icon,
  click,
  extra = "",
  command,
}: {
  label: string;
  icon: Glyph;
  click: () => void;
  extra?: string;
  command?: "back";
}) {
  return (
    <button
      type="button"
      data-command={command}
      className={`plain square ${extra}`}
      aria-label={label}
      title={label}
      onClick={click}
    >
      <Icon name={icon} size={17} />
    </button>
  );
}

export function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="warning row wrap" role="status">
      {children}
    </div>
  );
}

export function Dialog({
  title,
  close,
  mobile,
  busy = false,
  children,
}: {
  title: string;
  close: () => void;
  mobile?: boolean;
  busy?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const node = ref.current;
    const opener = document.activeElement;
    node?.showModal();
    return () => {
      node?.close();
      if (
        opener instanceof HTMLElement &&
        opener !== document.body &&
        opener.isConnected &&
        !opener.matches(":disabled")
      )
        opener.focus({ preventScroll: true });
      // A list may take the focus back to its row first.
      else
        requestAnimationFrame(() => {
          if (document.activeElement === document.body)
            (
              document.querySelector<HTMLElement>(".ticket h1") ?? document.querySelector<HTMLElement>("header h1")
            )?.focus();
        });
    };
  }, []);
  return (
    <dialog
      aria-labelledby={id}
      ref={ref}
      className={mobile ? "mobile" : "modal"}
      closedby={busy ? "none" : "any"}
      onClose={(event) => {
        // A cleanup can queue a close event before StrictMode reopens this dialog.
        const node = event.currentTarget;
        if (node.isConnected && !node.open) close();
      }}
    >
      <LoadingStatus />
      <div className="modalhead">
        <h2 className="grow" id={id}>
          {title}
        </h2>
        {!busy && <IconButton icon="close" label="Close" click={close} />}
      </div>
      {children}
    </dialog>
  );
}

export function moveTab(e: React.KeyboardEvent<HTMLButtonElement>, i: number, length: number) {
  const target = new Map([
    ["ArrowRight", i + 1],
    ["ArrowLeft", i - 1],
    ["Home", 0],
    ["End", length - 1],
  ]).get(e.key);
  if (target === undefined) return;
  e.preventDefault();
  const index = (target + length) % length;
  e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[index]?.click();
}

export function Tabs({ label, panels }: { label: string; panels: Record<string, ReactNode> }) {
  const names = Object.keys(panels);
  const [active, setActive] = useState(0);
  const id = useId();
  return (
    <>
      <div className="tabs" role="tablist" aria-label={label}>
        {names.map((name, i) => (
          <button
            type="button"
            key={name}
            id={id + i}
            role="tab"
            aria-selected={active === i}
            aria-controls={`${id}panel${i}`}
            tabIndex={active === i ? 0 : -1}
            className="plain"
            onClick={(e) => {
              e.currentTarget.focus();
              setActive(i);
            }}
            onKeyDown={(e) => {
              moveTab(e, i, names.length);
            }}
          >
            {name}
          </button>
        ))}
      </div>
      {names.map((name, i) => (
        <div key={name} role="tabpanel" id={`${id}panel${i}`} aria-labelledby={id + i} hidden={i !== active}>
          {panels[name]}
        </div>
      ))}
    </>
  );
}

let hideCurrent: (() => void) | undefined;
let showFocused: (() => void) | undefined;

// A popover keeps the path readable outside the clipped edge of the card.
export function Tooltip({ id, text }: { id: string; text: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const tip = ref.current;
    const target = tip?.parentElement;
    if (!tip || !target) return;
    const bar = target.querySelector<HTMLElement>(".progress");
    const position = () => {
      const rect = (target.closest(".card") ?? target).getBoundingClientRect();
      tip.style.setProperty("--card-width", `${rect.width}px`);
      tip.style.left = `${Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, rect.left))}px`;
      // Use the card's own space above the bar first.
      const bottom = bar?.getBoundingClientRect().top ?? rect.bottom;
      tip.style.top = `${Math.max(8, Math.min(innerHeight, bottom) - tip.offsetHeight - 4)}px`;
    };
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Dismissed is dismissed: leaving another card must not bring it back.
      if (showFocused === show) showFocused = undefined;
      hide();
    };
    const hide = () => {
      if (hideCurrent !== hide) return;
      hideCurrent = undefined;
      window.removeEventListener("keydown", dismiss);
      window.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
      tip.hidePopover();
    };
    const show = () => {
      if (hideCurrent === hide) return;
      hideCurrent?.();
      hideCurrent = hide;
      tip.showPopover();
      position();
      window.addEventListener("keydown", dismiss);
      window.addEventListener("scroll", position, true);
      window.addEventListener("resize", position);
    };
    let hovering = false;
    const leave = () => {
      if (hideCurrent !== hide || showFocused === show || hovering) return;
      hide();
      showFocused?.();
    };
    const hover = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      hovering = event.type === "pointerenter";
      if (hovering) show();
      else leave();
    };
    const tap = (event: PointerEvent) => {
      if (event.pointerType !== "touch") return;
      event.preventDefault();
      target.focus({ preventScroll: true });
      if (hideCurrent === hide) hide();
      else show();
    };
    const focus = () => {
      if (!target.matches(":focus-visible")) return;
      showFocused = show;
      show();
    };
    const blur = () => {
      if (showFocused === show) showFocused = undefined;
      leave();
    };
    target.addEventListener("focus", focus);
    target.addEventListener("blur", blur);
    bar?.addEventListener("pointerenter", hover);
    bar?.addEventListener("pointerleave", hover);
    bar?.addEventListener("click", tap);
    return () => {
      hide();
      if (showFocused === show) showFocused = undefined;
      target.removeEventListener("focus", focus);
      target.removeEventListener("blur", blur);
      bar?.removeEventListener("pointerenter", hover);
      bar?.removeEventListener("pointerleave", hover);
      bar?.removeEventListener("click", tap);
    };
  }, []);
  return (
    <span ref={ref} className="tip" popover="manual" role="tooltip" id={id}>
      {text}
    </span>
  );
}
