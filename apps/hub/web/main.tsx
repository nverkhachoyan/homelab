import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { RefreshProvider } from "./hooks/usePolling";
import { ToastProvider } from "./hooks/useToast";
import "./styles/base.css";
import "./styles/layout.css";
import "./styles/controls.css";
import "./styles/cards.css";

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

createRoot(root).render(
  <StrictMode>
    <ToastProvider>
      <RefreshProvider>
        <App />
      </RefreshProvider>
    </ToastProvider>
  </StrictMode>,
);
