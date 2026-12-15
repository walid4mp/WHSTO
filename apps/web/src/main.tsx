import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "@fontsource/ibm-plex-sans-arabic/400.css";
import "@fontsource/ibm-plex-sans-arabic/500.css";
import "@fontsource/ibm-plex-sans-arabic/600.css";
import "@fontsource/ibm-plex-sans-arabic/700.css";
import "./styles/tokens.css";
import "./styles/app.css";
import "./styles/motion.css";
import { applyAppearance } from "./lib/theme";
import { applyMotion } from "./lib/motion";
import { redirectIfNoApi } from "./lib/siteGuard";

applyAppearance();
applyMotion();
redirectIfNoApi();

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
