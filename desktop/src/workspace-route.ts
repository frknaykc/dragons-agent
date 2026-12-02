import { createContext } from "react";

/** Identity for private readers inside the retained workspace. Null when hidden. */
export const WorkspaceReadRoute = createContext<string | null>("standalone");