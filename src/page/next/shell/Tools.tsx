import { lazy, Suspense, useState } from "react";
import type { BoardSnapshot } from "../../controller.ts";
import { PageBoundary } from "../ui/Boundary.tsx";
import { Dialog } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { here } from "./keys.ts";

const Commands = lazy(() => import("./Commands.tsx"));

export function Tools({ name, state }: { name: string; state: BoardSnapshot }) {
  const [place, show] = useState<ReturnType<typeof here>>();
  const [palette, setPalette] = useState(false);
  function open(search: boolean) {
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
        aria-label="Commands"
        title="Commands (Ctrl or Cmd K)"
        onClick={() => open(true)}
      >
        <Icon name="search" />
        <span>Commands</span>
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
        <Dialog title={palette ? "Commands" : `${name} shortcuts`} close={close}>
          <PageBoundary address="commands">
            <Suspense fallback={<p role="status">Opening…</p>}>
              <Commands place={place} state={state} palette={palette} close={close} />
            </Suspense>
          </PageBoundary>
        </Dialog>
      )}
    </>
  );
}
