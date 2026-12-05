// How the page names a case's real counterpart. The words come from GET /api/info (`cases[]`): the server decides which cases have one and why
// the others do not; the page only labels them. Three kinds, never blended:
//   real             a call goes to the live door and its reply is shown
//   owner-completes  one call goes to the live door; a human step (the approval) is the owner's, never this page's
//   simulated        no real counterpart yet: the case runs on this lab's mock door in Mock; in Real nothing is sent for it
export const KIND_TITLE = { real: "Real", "owner-completes": "Real (owner completes)", simulated: "Simulated" };

export const kindTitle = (c) => (c && KIND_TITLE[c.real]) || "Simulated";

// One sentence on what the label means for THIS case right now, given the page's mode.
export function kindNote(c, source) {
  if (!c) return "";
  if (c.real === "simulated") return `Runs on the mock engine only: while Mode is Real nothing is sent for it. ${c.reason || ""}`.trim();
  if (!c.available) return `Has a real counterpart, but it cannot run now: ${c.reason || "its settings are missing from the local .env"}`;
  const first = c.real === "owner-completes" ? "One call mints the hold on a live door; you approve it on your phone or in the console, never on this page." : "Runs read-only calls on a live door.";
  const how = c.real === "owner-completes" ? "Use the button in the Real run panel; the use cases and the chat never mint one." : "A use case below, a prompt or a typed message runs them; the frames show beside the chat.";
  return source === "real"
    ? `${first} ${how}`
    : `${first} Switch Mode to Real to run it. Until then every run of this case is the mock.`;
}

// The words for a verdict chip. Never a pass banner: "matches" means the reply is what the case expects, nothing more.
export const VERDICT_LABEL = {
  matches: "MATCHES",
  does_not_match: "DOES NOT MATCH",
  fail_open: "FAIL-OPEN",
  held: "HELD",
  token_error: "TOKEN ERROR",
  unreadable: "UNREADABLE",
  info: "INFO",
  not_run: "NOT RUN"
};
