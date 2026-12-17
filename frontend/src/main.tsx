import { RouterProvider } from "@tanstack/react-router";
import { createRoot } from "react-dom/client";
import { getRouter } from "./router";
import "./styles.css";

const container = document.getElementById("root");
if (!container) throw new Error("Missing dashboard mount point.");
createRoot(container).render(<RouterProvider router={getRouter()} />);
