import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { startTelegram } from "./telegram";
import { UpdateBar } from "./UpdateBar";
import "./styles.css";

startTelegram();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <UpdateBar />
    <App />
  </StrictMode>,
);
