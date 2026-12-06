import React, { lazy, Suspense, useEffect, useRef, useState } from "react";
import TopMenu from "./top-menu/TopMenu.jsx";
import { applyFontSize } from "./top-menu/TopMenu.jsx";
import StoryToggle, { storyKey } from "./story/StoryToggle.jsx";
import VerifyMark from "./components/VerifyMark.jsx";
import ShelfLink from "./components/ShelfLink.jsx";
import HelpDialog from "./help-dialog/HelpDialog.jsx";
import TalkTrackDialog from "./talk-track/TalkTrackDialog.jsx";
import { HELP_SECTIONS } from "./helpContent.js";
import { TALK_TRACK } from "./talkTrack.js";
import "./top-menu/top-menu.css";
import ModeModal from "./mode-modal/ModeModal.jsx";
import FlowSim from "./FlowSim.jsx";
import AgentRunTab, { tabKeys } from "./AgentRunTab.jsx";
import RealRunPanel from "./RealRunPanel.jsx";
import ScenarioPicker from "./ScenarioPicker.jsx";
import Evidence from "./Evidence.jsx";
import { SetupGuide, IsIsNot } from "./Guide.jsx";
import { useApi, postJson, failureText, workspaceHeaders } from "./api.js";

const TABS = [
  ["agent", "Agent run"],
  ["flow", "Tour"],
  ["setup", "Set up"],
  ["is", "Is / Is not"],
  ["evidence", "Measured"]
];

// A tab picked in the Menu sheet closes the sheet. The shared menu keeps that state to itself, so its own button is pressed;
// focus goes to that button, or it would fall to the page with the closed sheet. It is moved after the link's own navigation:
// a tab whose name is also an element id (setup, is, evidence) otherwise takes the focus away again.
function closeMenuOnTab(e) {
  if (!e.target.closest('[data-testid="menu-sheet"] .sheet__nav a')) return;
  const button = e.currentTarget.querySelector('[data-testid="menu-button"]');
  button?.click();
  setTimeout(() => button?.focus(), 0);
}

// The version the header shows: package.json's, fixed at build time (vite.config.js).
const LAB_VERSION = typeof __LAB_VERSION__ === "string" ? __LAB_VERSION__ : null;

// Story mode (shared/story/README.md): the toggle is in the lab-controls row under the header; the walk-through itself is lazy-loaded, so Demo mode never pays for it.
const STORY_PREFIX = "cip";
const MODE_LINES = {
  mock: "Everything on this page is simulated: a mock token and a mock door that is not a Cedar engine and decides nothing real. Nothing leaves this machine.",
  real: "A use case, a prompt or a typed message calls your live door for the scope, act.sub and block cases (read-only calls; your words are not sent). The hold case needs its own button (one click mints a real hold and a real PingID push to the approver; this page never approves). Step-up, claims, user, group and layered send nothing in Real. The Tour diagram stays a mock door that is not a Cedar engine and decides nothing real.",
};
// Cedar's own public pages (links only: this lab never calls them).
const CEDAR_SITE = "https://www.cedarpolicy.com/";
const CEDAR_REFERENCE = "https://docs.cedarpolicy.com/policies/syntax-policy.html";
const StoryRoot = lazy(() => import("./StoryRoot.jsx"));

// If the Story chunk cannot load (the lab was rebuilt, a stale file name, the network) the page must survive: Demo mode is never taken down by Story.
class StoryBoundary extends React.Component {
  constructor(props) { super(props); this.state = { failed: false }; }
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="story-bar" role="alert" data-testid="story-error">
        <span className="story-msg">Story could not load. Reload the page and try again.</span>
        <button type="button" onClick={this.props.onExit}>Exit</button>
      </div>
    );
  }
}

// Presenter mode (rule 3): shows the talk-track line for the current scenario while presenting.
function presenterSay(active) {
  return active ? active.say : "Pick a scenario and press Simulate. Start with case 1: a call that is held for a human.";
}

export default function App() {
  const [reloadKey, setReloadKey] = useState(0);
  // The story setting (rule 10): null asks for the customer.config default, then the page follows what the server answered.
  const [pack, setPack] = useState(null);
  const catalog = useApi(pack ? `/api/catalog?pack=${encodeURIComponent(pack)}` : "/api/catalog", [reloadKey, pack]);
  const info = useApi("/api/info", [reloadKey]);
  const [source, setSource] = useState(null);   // null until /api/info answers (or a switch succeeds), so the modal never shows a label the server has not given
  const [activeScenario, setActiveScenario] = useState(null);
  const [pressKey, setPressKey] = useState(0);   // every press of a scenario button, so pressing the active one again runs it again
  const [resetKey, setResetKey] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [theme, setTheme] = useState(() => {
    try { return localStorage.getItem("theme") || "auto"; } catch { return "auto"; }
  });
  const [presenter, setPresenter] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [talkOpen, setTalkOpen] = useState(false);
  // Story mode: on = Demo|Story toggle; toggleKey remounts the toggle so its state matches the view after an Exit.
  const [storyOn, setStoryOn] = useState(() => { try { return localStorage.getItem(storyKey(STORY_PREFIX)) === "story" || new URLSearchParams(window.location.search).has("story"); } catch { return false; } });
  const [toggleKey, setToggleKey] = useState(0);
  // The section the nav marks as current: follows the link the viewer picked, and the address when it changes.
  // Agent run is the first and default tab (the fleet's standard agent interface); the tabs that were there stay after it, unchanged.
  const SECTIONS = ["agent", "flow", "setup", "is", "evidence"];
  const fromHash = () => (typeof location !== "undefined" && SECTIONS.includes(location.hash.slice(1)) ? location.hash.slice(1) : null);
  const [section, setSection] = useState(() => fromHash() || "agent");
  const modeBox = useRef(null);
  const [shownCase, setShownCase] = useState(null);   // the case the Case list shows: the Real run panel follows it
  const [modeError, setModeError] = useState(null);
  const [realIncoming, setRealIncoming] = useState(null);   // the result of a chat-started real run, for the panel
  const [realBusyCase, setRealBusyCase] = useState(null);
  const [panelCalling, setPanelCalling] = useState(false);

  const [fontStep, setFontStep] = useState(() => {
    try { const f = localStorage.getItem("cip.font"); return ["S", "M", "L"].includes(f) ? f : "M"; } catch { return "M"; }
  });
  useEffect(() => { applyFontSize(fontStep); try { localStorage.setItem("cip.font", fontStep); } catch { /* not remembered */ } }, [fontStep]);

  useEffect(() => {
    if (theme === "auto") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
    try { localStorage.setItem("theme", theme); } catch { /* none */ }
  }, [theme]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") {
        // An open Menu sheet takes the key: close it, and leave Present as it is.
        const menu = document.querySelector('[data-testid="menu-sheet"]') && document.querySelector('[data-testid="menu-button"]');
        if (menu) { menu.click(); menu.focus(); } else if (presenter) setPresenter(false);
      }
      if (e.key.toLowerCase() === "p" && e.altKey) setPresenter((v) => !v);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [presenter]);

  useEffect(() => {
    const onHash = () => setSection((s) => fromHash() || s);
    window.addEventListener("hashchange", onHash);
    // Story mode opens a section from the host (storyWiring switchTab): the script's `tab` lands here as a cip:goto event.
    const onGoto = (e) => { if (e.detail && SECTIONS.includes(e.detail)) setSection(e.detail); };
    window.addEventListener("cip:goto", onGoto);
    return () => { window.removeEventListener("hashchange", onHash); window.removeEventListener("cip:goto", onGoto); };
  }, []);

  useEffect(() => {
    if (info.data) setSource(info.data.source);
  }, [info.data]);

  const realOff = info.data ? info.data.realAvailable === false : false;
  const realCases = (info.data && info.data.cases) || null;
  const shownInfo = (realCases && shownCase && realCases.find((c) => c.id === shownCase)) || null;
  // The shared TopMenu (byte-pinned) draws the Mode segmented control; the visible reason is linked to the Mock button here.
  useEffect(() => {
    const mock = modeBox.current && modeBox.current.querySelector('[data-testid="mode-mock"]');
    if (!mock) return undefined;
    if (realOff) mock.setAttribute("aria-describedby", "real-reason");
    else mock.removeAttribute("aria-describedby");
    return () => mock.removeAttribute("aria-describedby");
  }, [realOff]);

  // Rule 19: the toggle posts the mode, then reloads all data. Real answers 409 when it is unavailable (see the reason in the toggle) and both
  // directions answer 409 run_in_progress during a real run: the page says so and nothing changes. The mode is this workspace's, not the process's.
  const switchMode = async (target) => {
    setModeError(null);
    const r = await postJson("/api/mode", { source: target });
    if (r.status === 200) {
      setSource(r.body.source);
      setReloadKey((k) => k + 1);
      return true;
    }
    setModeError(`Mode stays ${source === "real" ? "Real" : "Mock"}: ${failureText(r.status, r.body)}`);
    return false;
  };

  const reset = async () => {
    setModeError(null);
    const r = await postJson("/api/reset", {});
    if (r.status !== 200) { setModeError(`Reset did not happen: ${failureText(r.status, r.body)}`); return; }
    setActiveScenario(null);
    setRealIncoming(null);
    setResetKey((k) => k + 1);
  };

  const onView = (on) => {
    setStoryOn(on);
    try { localStorage.setItem(storyKey(STORY_PREFIX), on ? "story" : "demo"); } catch { /* storage blocked: the choice just does not persist */ }
  };
  // Exit in the Story bar: back to Demo, remembered, and ?story=1 dropped from the address so a reload stays in Demo.
  const leaveStory = () => {
    try { const u = new URL(window.location.href); if (u.searchParams.has("story")) { u.searchParams.delete("story"); window.history.replaceState(null, "", u); } } catch { /* no address to tidy */ }
    setToggleKey((k) => k + 1);
    onView(false);
  };

  // Story is a Mock walk-through that presses the use case buttons: in Real those call the live door. So Story switches the page to Mock, is only
  // mounted once the page knows it is not Real, and turns itself off when the switch is refused (a real run is in flight).
  useEffect(() => {
    if (!storyOn || source !== "real") return;
    switchMode("mock").then((ok) => {
      if (ok) return;
      leaveStory();
      setModeError((m) => `${m}. Story needs Mock, so it did not start.`);
    });
  }, [storyOn, source]); // eslint-disable-line react-hooks/exhaustive-deps
  const storyMayRun = storyOn && Boolean(info.data) && (source || info.data.source) !== "real";

  const data = catalog.data;
  return (
    <div className="app">
      <header className="shell-bar" onClick={closeMenuOnTab}>
        <div className="shell-brand">
          <span className="brand-mark" aria-hidden="true">◆</span>
          Cedar in Privilege
        </div>
        <nav className="shell-nav shell-bar__nav" role="tablist" aria-label="Sections" onKeyDown={tabKeys(SECTIONS, section, (id) => { try { window.history.replaceState(null, "", `#${id}`); } catch { /* no address to update */ } setSection(id); }, (id) => `tab-${id}`)}>
          {TABS.map(([id, label]) => (
            <a key={id} href={`#${id}`} role="tab" id={`tab-${id}`} tabIndex={section === id ? 0 : -1} aria-controls={`pane-${id}`} aria-selected={section === id} aria-current={section === id ? "page" : undefined} onClick={() => setSection(id)}>{label}</a>
          ))}
        </nav>
        <div className="shell-right" ref={modeBox}>
          <TopMenu
            mode={{ value: source === "real" ? "real" : "mock", onChange: (m) => switchMode(m === "real" ? "real" : "mock"), realAvailable: info.data ? info.data.realAvailable !== false : null, realHint: info.data?.realReason || undefined }}
            theme={{ value: theme, onChange: setTheme }}
            fontSize={{ value: fontStep, onChange: setFontStep }}
            present={{ active: presenter, onToggle: () => setPresenter((v) => !v), label: "Presenter (Alt+P)" }}
            talkTrack={{ active: talkOpen, onToggle: () => setTalkOpen((v) => !v) }}
            help={{ onClick: () => setHelpOpen(true), title: "What this lab is, and what is simulated" }}
            version={LAB_VERSION}
            onReset={reset}
          >
            {/* The shared menu draws its children twice: in the header row (where this nav is hidden) and in the phone sheet. */}
            <nav className="sheet__nav" aria-label="Sections">
              {TABS.map(([id, label]) => (
                <a key={id} href={`#${id}`} aria-current={section === id ? "page" : undefined} onClick={() => setSection(id)}>{label}</a>
              ))}
            </nav>
            <ShelfLink headers={workspaceHeaders()} />
            <VerifyMark id="cedar-in-privilege-lab" headers={workspaceHeaders} />
          </TopMenu>
        </div>
      </header>
      <div className="accent-rule" aria-hidden="true" />
      <main>
        {/* This lab's own controls. They stay out of the header, which holds one row of the family's tools. */}
        <div className="lab-controls" data-testid="lab-controls">
          <label className="speed-control" htmlFor="speed">Speed
            <select id="speed" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
              <option value={0.5}>0.5×</option>
              <option value={1}>1×</option>
              <option value={2}>2×</option>
              <option value={4}>4×</option>
            </select>
          </label>
          <StoryToggle key={toggleKey} prefix={STORY_PREFIX} onChange={onView} />
          {realOff ? (
            <span id="real-reason" className="real-reason" data-testid="real-reason">
              Real needs the owner's local .env: with one, Real runs read-only calls on a live door from this page (act.sub, scope, block and the first step of the hold); without one, nothing live is called and the Measured card shows the 2026-11-16 act.sub record.
            </span>
          ) : source === "real" ? (
            <span id="real-reason" className="real-reason real-on" data-testid="real-on-hint">
              Real: use cases and the chat call your live door for the scope, act.sub and block cases (read-only). The hold case needs its own button (a real PingID push; this page never approves). Step-up, claims, user, group and layered send nothing. The Tour diagram stays a mock.
            </span>
          ) : null}
        </div>
        {modeError && (
          <div className="error-pane" role="alert" data-testid="mode-error">
            <span>{modeError}</span>
            <button type="button" onClick={() => setModeError(null)}>Dismiss</button>
          </div>
        )}
        {(catalog.error || info.error) && (
          <div className="error-pane" role="alert" data-testid="load-error">
            <span>The page could not load its data: {catalog.error || info.error}.</span>
            <button type="button" onClick={() => setReloadKey((k) => k + 1)}>Retry</button>
          </div>
        )}
        {/* Tabs, not a scroll-down page: every section is one pane; only the picked one is on the page (the others are display:none).
            Agent run keeps its state while another tab is open. The Tour pane is mounted only while it is open: its diagram runs the active
            scenario on its own, so a hidden copy would run it a second time. The hash always names the section itself. */}
        <div className="tab-panes">
          <div className="tab-pane" id="pane-agent" data-testid={`pane-agent`} role="tabpanel" aria-labelledby="tab-agent" hidden={section !== "agent"}>
            <section className="card intro intro-compact" data-testid="intro">
              <h1>How Cedar AI policies work in PingOne Privilege.</h1>{" "}
              <p>Cedar is an open-source policy language and specification (<a href={CEDAR_SITE} target="_blank" rel="noopener noreferrer" data-testid="cedar-link-site">cedarpolicy.com</a>, <a href={CEDAR_REFERENCE} target="_blank" rel="noopener noreferrer" data-testid="cedar-link-reference">policy language reference</a>), and the language Privilege uses for its AI policies. Pick a use case, then watch what an agent sends to the door and what comes back. Runs are simulated in a mock door unless Mode is Real, which runs four of the cases on a live door. Measured: act.sub on a real tenant (2026-11-16, one agent, one run); scope once on the previous tenant (2026-10-27, one run, not re-run on the current tenant); a real hold's HTTP 403 pending_approval reply on another door (2026-11-25 to 27, approve-and-retry seen once); act.sub again and a blocked tool in this lab's Real mode (2026-12-05, one agent). Everything else is simulated or console text. Each case says which kind it is. More on the Tour tab.</p>
            </section>
            {presenter && (
              <aside className="presenter-say" data-testid="presenter-say" aria-label="Talk track">
                {presenterSay(activeScenario)}
              </aside>
            )}
            <section className="card use-case-bar" data-testid="tour-cases" aria-label="Use cases">
              <ScenarioPicker cases={(data && data.cases) || []} scenarios={(data && data.scenarios) || []} active={activeScenario} onSelect={(s) => { setActiveScenario(s); setPressKey((k) => k + 1); }} stories={data && data.stories} packs={data && data.packs} pack={data && data.pack} onPack={setPack} plain compact realCases={realCases} source={source} onShown={setShownCase} />
            </section>
            <AgentRunTab scenario={activeScenario ? ((data && data.scenarios) || []).find((s) => s.id === activeScenario.id) || activeScenario : null} resetKey={resetKey} speed={speed} org={data && data.org} pressKey={pressKey} scenarios={(data && data.scenarios) || []} cases={(data && data.cases) || []} onPick={setActiveScenario} real={source === "real"} realCases={realCases} onRealResult={setRealIncoming} onRealBusy={setRealBusyCase} realPanel={shownInfo ? <RealRunPanel caseInfo={shownInfo} resetKey={resetKey} incoming={realIncoming} busyCase={realBusyCase} onTaken={() => setRealIncoming(null)} onCalling={setPanelCalling} /> : null} panelCalling={panelCalling} />
          </div>
          <div className="tab-pane" id="pane-flow" data-testid={`pane-flow`} role="tabpanel" aria-labelledby="tab-flow" hidden={section !== "flow"}>
            {section === "flow" && (
              <>
                <section className="card intro" data-testid="intro-full">
                  <h1><span className="step-num" data-n="1" aria-hidden="true" />How Cedar AI policies work in PingOne Privilege</h1>
                  <p>Cedar is an open-source policy language and specification (<a href={CEDAR_SITE} target="_blank" rel="noopener noreferrer">cedarpolicy.com</a>, <a href={CEDAR_REFERENCE} target="_blank" rel="noopener noreferrer">policy language reference</a>), and the language Privilege uses for its AI policies. A guided tour of nine cases: a call held for a human, a token-scope gate, an agent act.sub gate, the approver's step-up, the claims we protect, the user, a group, a blocked tool and layered policies. Each case runs here in a mock door, labelled Real, Real (owner completes) or Simulated for what its real counterpart is. Measured: act.sub on a real tenant (2026-11-16, one agent, one run); scope once on the previous tenant (2026-10-27, one run, not re-run on the current tenant); a real hold's HTTP 403 pending_approval reply on another door (2026-11-25 to 27, approve-and-retry seen once); act.sub again and a blocked tool in this lab's Real mode (2026-12-05, one agent). Everything else is simulated or console text. The other tabs: how to set Cedar up in the console, and what Cedar is and is not.</p>
                  {data && <p className="hint">{data.mockNote}</p>}
                </section>
                <section className="card tour-section" data-testid="tour-flow">
                  <h2><span className="step-num" data-n="2" aria-hidden="true" />One call, one door, three kinds of Cedar answer</h2>
                  <p className="hint">Pick a use case on the Agent run tab, then press Simulate here to walk it on the diagram.</p>
                  <FlowSim activeScenario={activeScenario} speed={speed} resetKey={resetKey} headless diagramOnly real={source === "real"} />
                </section>
              </>
            )}
          </div>
          <div className="tab-pane" id="pane-setup" data-testid={`pane-setup`} role="tabpanel" aria-labelledby="tab-setup" hidden={section !== "setup"}>
            <SetupGuide guide={data && data.guide} />
          </div>
          <div className="tab-pane" id="pane-is" data-testid={`pane-is`} role="tabpanel" aria-labelledby="tab-is" hidden={section !== "is"}>
            <IsIsNot panel={data && data.isIsNot} />
          </div>
          <div className="tab-pane" id="pane-evidence" data-testid={`pane-evidence`} role="tabpanel" aria-labelledby="tab-evidence" hidden={section !== "evidence"}>
            <Evidence evidence={data && data.evidence} />
          </div>
        </div>
      </main>
      <ModeModal mode={source} lines={MODE_LINES} suppress={storyOn} storageKey="cip-mode" />
      <HelpDialog isOpen={helpOpen} onClose={() => setHelpOpen(false)} sections={HELP_SECTIONS} />
      <TalkTrackDialog isOpen={talkOpen} onClose={() => setTalkOpen(false)} talk={TALK_TRACK} />

      {storyMayRun ? (
        <StoryBoundary onExit={leaveStory}>
          <Suspense fallback={null}>
            <StoryRoot mode="mock" ready={Boolean(info.data)} onExit={leaveStory} prefix={STORY_PREFIX} />
          </Suspense>
        </StoryBoundary>
      ) : null}
      <footer className="app-footer">
        Demo tier · {source === "real" ? "mock runs are simulated; a Real run is labelled Real" : "runs are simulated"} · mock tokens labelled · the measured card (act.sub only) is static evidence from 2026-11-16; the scope (previous tenant, 2026-10-27) and hold (another door, 2026-11-25 to 27) observations are noted on their cases
      </footer>
    </div>
  );
}
