import { NavigationMenu, NavigationMenuItem, NavigationMenuLink, NavigationMenuList } from "./components/ui/navigation-menu.js";
import { useStore } from "@nanostores/react";
import { Paperclip, BotMessageSquare, AlarmClockCheck, ChartNoAxesColumn, Home, LayoutDashboard, Network, Settings, Terminal } from "lucide-react";
import { Button } from "./components/ui/button.js";
import { presentation, sidebarExpanded, toolsKnowledgeDraft } from "./presentation.js";
import { navigatePane } from "./ConversationChrome.js";
import { ProfileMenu } from "./Shell.js";
import railIcon from "../rail-icon.png?inline";
import "./navigation-rail.css";

const destinations = [
  [null, "Home", Home], ["extensions", "Tools", Network], ["library", "Library", Paperclip],
  ["bots", "Bots", BotMessageSquare], ["automation", "Schedules", AlarmClockCheck], ["statistics", "Statistics", ChartNoAxesColumn], ["terminal", "Terminal", Terminal],
  ["layout", "Layout editor", LayoutDashboard],
] as const;

export function NavigationRail({ preferences = false, onWorkspace = () => {} }: { preferences?: boolean; onWorkspace?: () => void }) {
  const pane = useStore(presentation.pane);
  const editing = useStore(toolsKnowledgeDraft);
  const active = preferences ? "settings" : ["extensions", "plugins", "skills", "mcp"].includes(pane ?? "") ? "extensions"
    : destinations.some(([id]) => id === pane) ? pane : null;
  return <NavigationMenu className="navigation-rail" viewport={false} orientation="vertical" aria-label="Desktop navigation">
    <div className="rail-brand" aria-hidden="true"><img src={railIcon} alt="" width={22} height={22} /></div>
    <NavigationMenuList className="rail-destinations">
      {destinations.map(([id, label, Icon]) => <NavigationMenuItem key={label}><NavigationMenuLink asChild active={active === id}><Button variant="ghost" size="icon-lg" type="button" className="rail-button" aria-label={label} title={label}
        disabled={id === "extensions" && editing} onClick={() => {
          onWorkspace();
          sidebarExpanded.set(false);
          if (id === "automation") navigatePane(id);
          else presentation.showPane(id);
        }}><Icon className="size-[var(--icon-navigation)]" size="var(--icon-navigation)" aria-hidden="true" /></Button></NavigationMenuLink></NavigationMenuItem>)}
      <NavigationMenuItem><NavigationMenuLink asChild active={preferences}><Button asChild variant="ghost" size="icon-lg"><a className="rail-button" href="#/preferences" aria-label="Settings" title="Settings"><Settings className="size-[var(--icon-navigation)]" size="var(--icon-navigation)" aria-hidden="true" /></a></Button></NavigationMenuLink></NavigationMenuItem>
    </NavigationMenuList>
    <ProfileMenu onWorkspace={onWorkspace} />
  </NavigationMenu>;
}
