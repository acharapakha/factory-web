import type { ReactNode } from "react";
import { Count } from "../ui/Count.tsx";

export function Section({ title, count, children }: { title: string; count?: string; children?: ReactNode }) {
  return (
    <div className="section">
      <h2>{title}</h2>
      {count && <Count value={count} />}
      <span className="grow" />
      {children}
    </div>
  );
}
