import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import "../standalone-ui.css";
import "./agent-run/agent-run.css";
import "./agent-run/ping-spinner.css";
import "./evidence/evidence.css";
import "./diagram-kit/diagram-kit.css";
import "./components/JsonPane.css";
import "./components/VerifyMark.css";
import "./gateway-trace/gateway-trace.css";
import "../app.css";
import "./story/story.css";

createRoot(document.getElementById("root")).render(<App />);
