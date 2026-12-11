import App from "@/App";
import "@/styles/theme.css";
import "@/lang";
import "@/scrollbar.css";
import "virtual:uno.css";

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
