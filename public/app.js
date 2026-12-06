import { judgeWithWallet } from "./wallet.js?v=9";

const nextButton = document.querySelector("#next");
const closeButton = document.querySelector("#close-now");
const selfButton = document.querySelector("#self-deal");
const resetButton = document.querySelector("#reset");
const statusNode = document.querySelector("#status");
const barsNode = document.querySelector("#bars");
const verdictNode = document.querySelector("#verdict");
const refusalNode = document.querySelector("#refusal");
const logNode = document.querySelector("#log");
const agreementNode = document.querySelector("#agreement");
const memoNode = document.querySelector("#memo");
const noteNode = document.querySelector("#note");
const disputeNode = document.querySelector("#dispute");

let current = null;

const phases = {
  empty: "Room not open",
  open: "Open · nothing deposited",
  funded: "Funded · waiting on the memo",
  delivered: "Memo filed",
  checked: "Editor has checked the memo",
  disputed: "Disputed · funds cannot move",
  judged: "Verdict in · ledger not updated",
  settled: "Ledger matches the verdict",
  closed: "Closed · split released",
};

function money(value) {
  return value.toLocaleString("en-US");
}

function renderRefusal(state) {
  const result = state.lastResult;
  if (!result || result.ok) {
    refusalNode.hidden = true;
    refusalNode.textContent = "";
    return;
  }
  const lines = [];
  if (result.protocol) lines.push(result.protocol);
  const grouped = new Map();
  for (const refusal of result.refusals) {
    const reason = refusal.reason.replace(/^[a-z]+ /, "");
    const roles = grouped.get(reason) || [];
    roles.push(refusal.role);
    grouped.set(reason, roles);
  }
  for (const [reason, roles] of grouped) {
    const who =
      roles.length === 1
        ? roles[0]
        : roles.length === 2
          ? `${roles[0]} and ${roles[1]}`
          : `${roles.slice(0, -1).join(", ")}, and ${roles[roles.length - 1]}`;
    lines.push(`${who.charAt(0).toUpperCase()}${who.slice(1)} ${reason}`);
  }
  lines.push(`Signed weight ${result.signatures.length} of 3. The room did not move.`);
  refusalNode.hidden = false;
  refusalNode.textContent = lines.join(" ");
}

function render(state) {
  current = state;
  statusNode.textContent = phases[state.phase] || state.phase;
  nextButton.textContent = state.nextLabel;
  nextButton.disabled = state.phase === "closed";
  agreementNode.textContent = state.agreement;
  memoNode.textContent = state.delivery || "Not filed.";
  noteNode.textContent = state.editorNote || "Not filed.";
  disputeNode.textContent = state.dispute || "Not filed.";

  const rows = ["client", "researcher", "editor"];
  barsNode.replaceChildren();
  for (const role of rows) {
    const amount = state.allocation[role];
    const row = document.createElement("div");
    row.className = "bar-row";
    const name = document.createElement("span");
    name.textContent = role;
    const track = document.createElement("div");
    track.className = "track";
    const fill = document.createElement("div");
    fill.className = `fill ${role}`;
    fill.style.width = `${(amount / state.pool) * 100}%`;
    track.append(fill);
    const figure = document.createElement("span");
    figure.className = "amount";
    figure.textContent = money(amount);
    row.append(name, track, figure);
    barsNode.append(row);
  }

  if (!state.verdict) {
    verdictNode.hidden = true;
    verdictNode.textContent = "";
  } else {
    const split = state.verdict.allocation;
    const source =
      state.verdict.source === "genlayer"
        ? "GenLayer consensus"
        : "Local rubric stand-in, not a GenLayer consensus result";
    verdictNode.hidden = false;
    verdictNode.className = state.verdict.source === "genlayer" ? "verdict" : "verdict local";
    verdictNode.replaceChildren();
    const title = document.createElement("strong");
    title.textContent = `${source} · ${state.verdict.verdictId}`;
    const body = document.createElement("span");
    body.textContent = `${state.verdict.reasoning} Split: client ${money(split.client)}, researcher ${money(split.researcher)}, editor ${money(split.editor)}.`;
    verdictNode.append(title, body);
  }

  logNode.replaceChildren();
  if (state.log.length === 0) {
    const item = document.createElement("li");
    item.textContent = "Nothing filed yet.";
    logNode.append(item);
  }
  for (const entry of state.log) {
    const item = document.createElement("li");
    item.textContent = entry.text;
    logNode.append(item);
  }
  renderRefusal(state);
}

async function post(path, payload) {
  const response = await fetch(path, {
    method: "POST",
    headers: payload ? { "content-type": "application/json" } : undefined,
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "Request failed.");
  render(body);
}

async function askJury() {
  const configResponse = await fetch("/api/config");
  const config = await configResponse.json();
  nextButton.disabled = true;
  const verdict = await judgeWithWallet(config, (text) => {
    statusNode.textContent = text;
  });
  await post("/api/verdict", verdict);
}

nextButton.addEventListener("click", () => {
  const action = current?.phase === "disputed" ? askJury() : post("/api/next");
  action.catch((error) => {
    statusNode.textContent = error.message;
    nextButton.disabled = current?.phase === "closed";
  });
});
function run(action) {
  action.catch((error) => {
    statusNode.textContent = error.message;
  });
}

closeButton.addEventListener("click", () => run(post("/api/close")));
selfButton.addEventListener("click", () => run(post("/api/self-deal")));
resetButton.addEventListener("click", () => run(post("/api/reset")));

fetch("/api/state")
  .then((response) => response.json())
  .then(render)
  .catch((error) => {
    statusNode.textContent = error.message;
  });
