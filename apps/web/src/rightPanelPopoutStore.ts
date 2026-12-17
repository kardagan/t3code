import { create } from "zustand";

import { isElectron } from "./env";
import { ensurePierreIconSprite } from "./pierre-icons";
import {
  createPopoutContainer,
  makeNodesWithThisDocument,
  mirrorDocumentStyles,
  registerAuxiliaryWindow,
  stylesLoaded,
  trackWindowButtons,
} from "./threadPopoutStore";

export interface RightPanelPopout {
  /** The window's name, which is how the desktop app finds it. */
  readonly name: string;
  readonly window: Window;
  /** Where React draws the panel. */
  readonly panel: HTMLElement;
  /** Where the panel's menus, popovers and tooltips mount. */
  readonly popups: HTMLElement;
  readonly stop: () => void;
}

/**
 * The main window's right panel, drawn in a window of its own so it can sit on another screen. The
 * window follows the thread the main window shows. Like thread pop-outs, it is an empty document
 * this page draws into, and desktop only.
 */
export const useRightPanelPopoutStore = create<{ readonly popout: RightPanelPopout | null }>(
  () => ({ popout: null }),
);

export const rightPanelPopoutSupported = isElectron;

// `window.open` reuses a window that has the same name, and a closing window keeps its name for a
// moment.
let openedPopouts = 0;
let opening = false;

/** Moves the right panel to its own window, or raises the one it already has. */
export async function openRightPanelPopout(): Promise<boolean> {
  const current = useRightPanelPopoutStore.getState().popout;
  if (current !== null) {
    void window.desktopBridge?.revealThreadPopout(current.name);
    return true;
  }
  if (opening) return true;
  opening = true;
  let pending: { readonly window: Window; readonly stop: () => void } | null = null;
  try {
    openedPopouts += 1;
    const name = `t3-right-panel-popout:${openedPopouts}`;
    await window.desktopBridge?.allowThreadPopout(name);
    const child = window.open("about:blank", name, "popup");
    if (child === null) return false;
    makeNodesWithThisDocument(child.document);
    const stopMirroring = mirrorDocumentStyles(child.document);
    const stopTrackingWindowButtons = trackWindowButtons(child.document, name);
    const unregister = registerAuxiliaryWindow(child);
    const stop = () => {
      stopMirroring();
      stopTrackingWindowButtons();
      unregister();
    };
    pending = { window: child, stop };
    // A window closed while it gets ready never reports its styles as loaded.
    const closed = new Promise<"closed">((resolve) => {
      child.addEventListener("pagehide", () => resolve("closed"), { once: true });
    });
    const ready = await Promise.race([stylesLoaded(child.document), closed]);
    if (ready === "closed" || child.closed) return true;
    ensurePierreIconSprite(child.document);
    const popout: RightPanelPopout = {
      name,
      window: child,
      panel: createPopoutContainer(child.document),
      popups: createPopoutContainer(child.document),
      stop,
    };
    // The user closing the window brings the panel back beside the chat.
    child.addEventListener("pagehide", closeRightPanelPopout);
    useRightPanelPopoutStore.setState({ popout });
    pending = null;
    return true;
  } finally {
    pending?.stop();
    pending?.window.close();
    opening = false;
  }
}

/** Closes the panel's window, which brings the panel back beside the chat. */
export function closeRightPanelPopout(): void {
  const { popout } = useRightPanelPopoutStore.getState();
  if (popout === null) return;
  useRightPanelPopoutStore.setState({ popout: null });
  popout.stop();
  popout.window.close();
}
