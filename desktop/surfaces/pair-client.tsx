import { hydrateRoot } from "react-dom/client";
import { PairDiagnostic } from "./pair-diagnostic.js";

const host = document.getElementById("pair-diagnostic");
if (host) hydrateRoot(host, <PairDiagnostic />);
