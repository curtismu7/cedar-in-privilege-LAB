// Studio diagram (rule 17): the diagram is diagram-studio/1 data, looked up BY NAME (its id), never hand-built in a component.
// The data is the studio's own flow, CEDAR_IN_PRIVILEGE_FLOW in the diagram-studio repo (core/src/apps.js), vendored byte for byte into
// studio-data/ with a sha256 pin (studio-data.sha256; re-vendor, never edit). The ReactFlow canvas renders the data's nodes and edges;
// Simulate walks the picked scenario over them.
import cedarInPrivilegeFlow from "./studio-data/cedar-in-privilege-flow.json";

const DIAGRAMS = { [cedarInPrivilegeFlow.id]: cedarInPrivilegeFlow };

export function getDiagram(id) {
  if (!Object.hasOwn(DIAGRAMS, id)) throw new Error(`unknown diagram "${id}"; known: ${Object.keys(DIAGRAMS).join(", ")}`);
  return DIAGRAMS[id];
}

// The vendored lede ends "...; only the act.sub case has a result measured on a real tenant." (the studio's own words, never edited here). The page
// replaces that one sentence with the lab's one honest statement of what was measured; if the studio changes its lede the match simply fails and the
// studio's words stand.
export const HONEST_MEASURED = "Measured: act.sub on a real tenant (2026-11-16, one agent, one run); scope once on the previous tenant (2026-10-27, one run, not re-run on the current tenant); a real hold's HTTP 403 pending_approval reply on another door (2026-11-25 to 27, approve-and-retry seen once); act.sub again and a blocked tool in this lab's Real mode (2026-12-05, one agent). Everything else is simulated or console text.";
export const ledeOf = (diagram) => String(diagram.lede).replace(/;\s*only the act\.sub case has a result measured on a real tenant\.\s*$/i, `. ${HONEST_MEASURED}`);

// The edge between two nodes, by their ids, so reordering the data's edges never colours the wrong arrow.
export function edgeIndex(diagram, source, target) {
  const i = diagram.edges.findIndex((e) => e.source === source && e.target === target);
  if (i < 0) throw new Error(`no edge from ${source} to ${target} in diagram "${diagram.id}"`);
  return i;
}
