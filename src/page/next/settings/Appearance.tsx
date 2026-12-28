import { useState } from "react";
import { Notice } from "../ui/controls.tsx";

export function Appearance() {
  const root = document.documentElement;
  const [choice, choose] = useState(root.dataset.choice);
  const [temporary, setTemporary] = useState(false);
  function setTheme(value: string) {
    choose(value);
    root.dataset.choice = value;
    document.dispatchEvent(new Event("appearance"));
    try {
      localStorage.setItem("next-theme", value);
      setTemporary(localStorage.getItem("next-theme") !== value);
    } catch {
      setTemporary(true);
    }
  }
  return (
    <div className="surface pad row wrap appearance">
      <span className="grow">Theme</span>
      <div className="switch">
        {["System", "Light", "Dark"].map((name) => (
          <button
            type="button"
            key={name}
            aria-pressed={choice === name.toLowerCase()}
            onClick={() => setTheme(name.toLowerCase())}
          >
            {name}
          </button>
        ))}
      </div>
      {temporary && <Notice>Theme applies until you reload. Browser storage is unavailable.</Notice>}
    </div>
  );
}
