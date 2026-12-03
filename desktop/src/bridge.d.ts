import type { DesktopBridgeReply, DesktopCommand } from "../../dist/desktop/bridge.js";
import type { presentation } from "./presentation.js";
declare global {
  interface Window {
    dragonsWorkspace: typeof import("./workspace-view.js").workspaceView;
    dragons: Readonly<{
      request(message: DesktopCommand | { type: "desktop_startup" | "desktop_open_workspace" }): Promise<DesktopBridgeReply>;
      events(): Promise<readonly unknown[]>;
    }>;
    dragonsPresentation?: Pick<typeof presentation, "message" | "messageBinding" | "prefixResult" | "reset" | "status" | "event" | "sessionList" | "attachSession" | "showPane" | "profileList" | "model"> & { hasSettingsDraft(): boolean; notify(text: string): void };
  }
}
export {};
