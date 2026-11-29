import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { api } from "./api";
import "./styles.css";

const container = document.getElementById("root");

async function iniciar(): Promise<void> {
  try {
    const prefs = await api.preferenciasObter();
    document.documentElement.setAttribute("data-tema", prefs.tema);
  } catch {
    document.documentElement.setAttribute("data-tema", "escuro");
  }

  if (container) {
    createRoot(container).render(
      <React.StrictMode>
        <App />
      </React.StrictMode>
    );
  }
}

void iniciar();
