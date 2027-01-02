// Another project of the board opens inside the page: the address changes and the page follows it without loading again.

let listener: () => void = () => {};
/** The search part of the address that the page shows. */
let shown = location.search;

function follow() {
  if (location.search === shown) return;
  shown = location.search;
  listener();
}

/** Whether the address opens another project in this page. Anything else the browser opens as before. */
function inPage(url: URL) {
  return url.origin === location.origin && url.pathname === location.pathname && url.search !== location.search;
}

export let mayLeaveSettings = () => true;

export function guardSettingsNavigation(confirmLeave: () => boolean) {
  mayLeaveSettings = confirmLeave;
  return () => {
    mayLeaveSettings = () => true;
  };
}

/** Goes to an address of the board. */
export function go(href: string) {
  const url = new URL(href, location.href);
  if (!inPage(url)) return location.assign(url);
  if (!mayLeaveSettings()) return;
  history.pushState(null, "", url);
  follow();
}

/** Hears every change of the project that the address names, also by the browser's Back and Forward. */
export function onOpened(next: () => void) {
  listener = next;
  addEventListener("popstate", follow);
  addEventListener("click", (e) => {
    const link = e.target instanceof Element ? e.target.closest("a") : null;
    if (!link?.href || e.defaultPrevented || e.button || e.ctrlKey || e.shiftKey || e.altKey || e.metaKey) return;
    if (link.target || !inPage(new URL(link.href))) return;
    e.preventDefault();
    go(link.href);
  });
}
