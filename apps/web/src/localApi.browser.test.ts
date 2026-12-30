import { expect, it } from "vite-plus/test";

import { dismissContextMenu, isContextMenuOpen } from "./contextMenuFallback";
import { createLocalApi } from "./localApi";

// The desktop app no longer draws native menus on Windows or Linux and its bridge has no
// showContextMenu, so asking it for one failed and right-click showed nothing.
it("opens the in-app menu on Windows desktop", async () => {
  const bridged = window as { desktopBridge?: unknown };
  const before = bridged.desktopBridge;
  bridged.desktopBridge = { getClientPlatform: () => "win32" };
  try {
    const chosen = createLocalApi().contextMenu.show(
      [{ id: "rename", label: "Rename" }],
      { x: 4, y: 8 },
      "mouse",
    );
    await expect.poll(isContextMenuOpen).toBe(true);
    dismissContextMenu();
    await expect(chosen).resolves.toBeNull();
  } finally {
    bridged.desktopBridge = before;
  }
});
