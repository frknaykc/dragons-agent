import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HashRouter } from "react-router";
import { DesktopEntry } from "./DesktopEntry.js";
import "./style.css";
import "./shell-surfaces.css";

const queryClient = new QueryClient({ defaultOptions: { queries: {
  retry: false, staleTime: 30000, gcTime: 60000, refetchOnWindowFocus: false,
} } });
const container = document.getElementById("root");
if (!container) throw new Error("Desktop root is missing.");
createRoot(container).render(
  <QueryClientProvider client={queryClient}><HashRouter><DesktopEntry /></HashRouter></QueryClientProvider>,
);
