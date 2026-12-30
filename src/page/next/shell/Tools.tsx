import { lazy, Suspense, useState } from "react";
import type { BoardSnapshot } from "../../controller.ts";
import { PageBoundary } from "../ui/Boundary.tsx";
import { Dialog } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Skeleton } from "../ui/Skeleton.tsx";
import { here } from "./keys.ts";
import type { Wish } from "./ticket-commands.ts";

const Commands = lazy(() => import("./Commands.tsx"));

const hint = navigator.platform.startsWith("Mac") ? "⌘K" : "Ctrl K";

export function Tools({
  name,
  state,
  ticket,
  onBoard,
  setWish,
}: {
  name: string;
  state: BoardSnapshot;
  ticket?: string;
  onBoard: boolean;
  setWish: (wish?: Wish) => void;
}) {
  const [place, show] = useState<ReturnType<typeof here>>();
  const [palette, setPalette] = useState(false);
  function open(search: boolean) {
    setWish();
    setPalette(search);
    show(here());
  }
  const close = () => show(undefined);
  return (
    <>
      <button
        type="button"
        className="commandButton"
        data-command="commands"
        aria-label={`Find or do… ${hint}`}
        title={`Find or do… (${hint})`}
        onClick={() => open(true)}
      >
        <Icon name="search" />
        <span>Find or do…</span>
        <kbd>{hint}</kbd>
      </button>
      <button
        className="plain square"
        type="button"
        aria-label="Keyboard shortcuts"
        title="Keyboard shortcuts"
        data-command="help"
        onClick={() => open(false)}
      >
        ?
      </button>
      {place && (
        <Dialog title={palette ? (ticket ?? "Find or do") : `${name} shortcuts`} close={close}>
          <PageBoundary address="commands">
            <Suspense fallback={<Skeleton shape="rows" count={4} />}>
              <Commands
                ticket={ticket}
                onBoard={onBoard}
                setWish={setWish}
                place={place}
                state={state}
                palette={palette}
                close={close}
              />
            </Suspense>
          </PageBoundary>
        </Dialog>
      )}
    </>
  );
}
