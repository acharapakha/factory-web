import { Component, type ReactNode, useEffect, useRef } from "react";
import { Notice } from "./controls.tsx";

export function Failed({ children }: { children?: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const id = requestAnimationFrame(() => heading.current?.focus());
    return () => cancelAnimationFrame(id);
  }, []);
  return (
    <Notice>
      <h2 tabIndex={-1} ref={heading}>
        This part of the board couldn’t be loaded.
      </h2>
      {children}
      <button type="button" onClick={() => location.reload()}>
        Reload
      </button>
    </Notice>
  );
}

// A failed import stays failed until reload. Keep the rail and the stores alive on this address.
export class PageBoundary extends Component<{ address: string; fallback?: ReactNode; children: ReactNode }> {
  state = { address: this.props.address, failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  static getDerivedStateFromProps({ address }: { address: string }, state: { address: string }) {
    return address === state.address ? null : { address, failed: false };
  }

  render() {
    return this.state.failed ? (this.props.fallback ?? <Failed />) : this.props.children;
  }
}
