const paths = {
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6",
  board: "M3 4h18v16H3z M9 4v16 M15 4v16",
  list: "M3 6h2m4 0h12M3 12h2m4 0h12M3 18h2m4 0h12",
  graph: "M3 3h6v6H3z M15 15h6v6h-6z M9 6h4q5 0 5 5v4",
  expand: "M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6M4 4l6 6m4 4 6 6",
  back: "M20 12H4m6-6-6 6 6 6",
  overview: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  inbox: "M3 13l3-9h12l3 9v7H3z M3 13h5l2 3h4l2-3h5",
  analytics: "M4 20V12M10 20V4M16 20V9M22 20V6",
  agents: "M5 6h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2M12 6V3M8 12v2m8-2v2M1 11v4m22-4v4",
  settings:
    "M10 3h4l.8 2.3 2 .9 2.3-.9 2 3.5-1.8 1.8v2.8l1.8 1.8-2 3.5-2.3-.9-2 .9L14 21h-4l-.8-2.3-2-.9-2.3.9-2-3.5 1.8-1.8v-2.8L2.9 8.8l2-3.5 2.3.9 2-.9z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  down: "M6 9l6 6 6-6",
  right: "M9 6l6 6-6 6",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  logout: "M10 4H4v16h6 M9 12h12m-5-5 5 5-5 5",
  close: "M6 6l12 12M6 18 18 6",
  plus: "M5 12h14M12 5v14",
  check: "M4 12l5 5L20 6",
  shield: "M12 2l8 3v6q0 7-8 11-8-4-8-11V5z M12 8v4m0 4h.01",
  approve: "M12 2l8 3v6q0 7-8 11-8-4-8-11V5z M8 12l3 3 5-6",
  question: "M5 18l-2 3V6q0-2 2-2h14q2 0 2 2v10q0 2-2 2H5 M8 10h8m-8 4h5",
  cube: "M12 2l9 5v10l-9 5-9-5V7z M3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5",
  time: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 7v5l3 2",
  menu: "M3 5h18M3 12h18M3 19h18",
  panel: "M3 4h18v16H3zM9 4v16",
  pause: "M8 5v14m8-14v14",
};
export type Glyph = keyof typeof paths;
export function Icon({ name, size = 16 }: { name: Glyph; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.85"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
