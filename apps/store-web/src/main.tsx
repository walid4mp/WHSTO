import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "@fontsource/lalezar/index.css";
import "@fontsource/ibm-plex-sans-arabic/400.css";
import "@fontsource/ibm-plex-sans-arabic/500.css";
import "@fontsource/ibm-plex-sans-arabic/700.css";
import "./styles.css";
import App from "./App";
import { AuthProvider } from "./lib/auth";
import { CartProvider } from "./lib/cart";
import { FavoritesProvider } from "./lib/favorites";
import { PlaceProvider } from "./lib/place";
import { I18nProvider } from "./lib/i18n";
import { ToastProvider } from "./ui";

createRoot(document.getElementById("root")!).render(<StrictMode><BrowserRouter><I18nProvider><AuthProvider><PlaceProvider><ToastProvider><CartProvider><FavoritesProvider><App /></FavoritesProvider></CartProvider></ToastProvider></PlaceProvider></AuthProvider></I18nProvider></BrowserRouter></StrictMode>);
