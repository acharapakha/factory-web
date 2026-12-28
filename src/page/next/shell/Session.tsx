import { useState } from "react";
import type { BoardController } from "../../controller.ts";
import { Notice } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";

export function SignOut({ controller }: { controller: BoardController }) {
  const [state, setState] = useState("ready");
  return (
    <>
      {state === "error" && <Notice>Sign-out failed. Try again.</Notice>}
      <button
        type="button"
        className="nav"
        disabled={state === "waiting"}
        onClick={async () => {
          setState("waiting");
          if (!(await controller.signOut())) setState("error");
        }}
      >
        <Icon name="logout" size={17} />
        Sign out
      </button>
    </>
  );
}
