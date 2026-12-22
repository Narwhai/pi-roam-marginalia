import { createRoot } from "react-dom/client";
import { Desk } from "./desk.tsx";
const key = "marginalia.preview.1";
createRoot(document.getElementById("app")!).render(
  <Desk
    storage={{
      read: () => localStorage.getItem(key) ?? "",
      set: (data) => {
        localStorage.setItem(key, data);
        return true;
      },
    }}
  />,
);
