import { type ComponentType, lazy } from "react";

/** Load the initial view before rendering, and split views opened later. */
export function lazyView<Props>(load: () => Promise<{ default: ComponentType<Props> }>) {
  const view = {
    Component: lazy(load) as ComponentType<Props>,
    async prepare() {
      view.Component = (await load()).default;
    },
  };
  return view;
}
