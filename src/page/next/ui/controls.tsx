import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { type Glyph, Icon } from "./Icon.tsx";

export function IconButton({
  label,
  icon,
  click,
  extra = "",
}: {
  label: string;
  icon: Glyph;
  click: () => void;
  extra?: string;
}) {
  return (
    <button type="button" className={`plain square ${extra}`} aria-label={label} title={label} onClick={click}>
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
  children,
}: {
  title: string;
  close: () => void;
  mobile?: boolean;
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
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      aria-labelledby={id}
      ref={ref}
      className={mobile ? "mobile" : "modal"}
      onCancel={close}
      closedby="any"
      onClose={close}
    >
      <div className="modalhead">
        <h2 className="grow" id={id}>
          {title}
        </h2>
        <IconButton icon="close" label="Close" click={close} />
      </div>
      {children}
    </dialog>
  );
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
            onClick={() => setActive(i)}
            onKeyDown={(e) => {
              const target = new Map([
                ["ArrowRight", i + 1],
                ["ArrowLeft", i - 1],
                ["Home", 0],
                ["End", names.length - 1],
              ]).get(e.key);
              if (target === undefined) return;
              e.preventDefault();
              const index = (target + names.length) % names.length;
              setActive(index);
              document.getElementById(id + index)?.focus();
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

// A popover keeps the path readable outside the clipped edge of the card.
export function Tooltip({ id, text }: { id: string; text: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const tip = ref.current;
    const target = tip?.parentElement;
    if (!tip || !target) return;
    function hide() {
      tip?.hidePopover();
    }
    const show = () => {
      const rect = target.getBoundingClientRect();
      tip.showPopover();
      tip.style.left = `${Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, rect.left))}px`;
      tip.style.top = `${
        rect.bottom + tip.offsetHeight + 12 < innerHeight
          ? rect.bottom + 6
          : Math.max(6, rect.top - tip.offsetHeight - 6)
      }px`;
    };
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === "Escape") hide();
    };
    target.addEventListener("focus", show);
    target.addEventListener("blur", hide);
    target.addEventListener("mouseenter", show);
    target.addEventListener("mouseleave", hide);
    window.addEventListener("keydown", dismiss);
    window.addEventListener("scroll", hide, true);
    return () => {
      target.removeEventListener("focus", show);
      target.removeEventListener("blur", hide);
      target.removeEventListener("mouseenter", show);
      target.removeEventListener("mouseleave", hide);
      window.removeEventListener("keydown", dismiss);
      window.removeEventListener("scroll", hide, true);
    };
  }, []);
  return (
    <span ref={ref} className="tip" popover="manual" role="tooltip" id={id}>
      {text}
    </span>
  );
}
