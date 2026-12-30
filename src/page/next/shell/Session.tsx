import { useState } from "react";
import mark from "/assets/mark-light.svg";
import type { BoardController } from "../../controller.ts";
import { PROBLEMS } from "../../parts.tsx";
import { Notice } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";

export function SignIn({ controller, ended }: { controller: BoardController; ended: boolean }) {
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState("");
  const [code, setCode] = useState("");
  return (
    <main className="alone">
      <div className="brand">
        <img src={mark} alt="" />
        Factory
      </div>
      <form
        className="surface stack pad"
        onSubmit={async (e) => {
          e.preventDefault();
          if (sending || !code.trim()) return;
          setSending(true);
          const result = await controller.signIn(code);
          if (result.ok) return;
          setSending(false);
          setProblem(
            result.problem === "wrong_code"
              ? "Check the code and try again."
              : result.problem === "no_code"
                ? "Make a new code. This one has expired or was used."
                : result.problem === "offline"
                  ? PROBLEMS.offline
                  : "Sign-in failed. Reload the page and try again.",
          );
        }}
      >
        <h1>Sign in</h1>
        {ended && <Notice>Your session ended. Sign in to continue.</Notice>}
        <p>Run this in the factory repository to get a one-time code.</p>
        <pre>pnpm factory:board</pre>
        <label>
          One-time code
          <input
            // biome-ignore lint/a11y/noAutofocus: the code is the only field on this page.
            autoFocus
            required
            autoComplete="one-time-code"
            spellCheck={false}
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </label>
        {problem && (
          <div role="alert" className="red">
            {problem}
          </div>
        )}
        <button type="submit" className="primary" disabled={sending || !code.trim()}>
          {sending ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </main>
  );
}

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
