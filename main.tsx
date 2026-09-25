import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import Home from "./app/page";
import { lockPinchZoom } from "./lib/lock-zoom";
import "./app/globals.css";

lockPinchZoom();
createRoot(document.getElementById("root")!).render(<StrictMode><Home /></StrictMode>);
