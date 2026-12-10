const storageKey = "statcounter.v1";
const initialState = { active: null, games: [], lastPlayer: "", misses: true };
const actions = [
  { id: "ft", name: "Freiwurf", short: "+1", points: 1, type: "hit" },
  { id: "two", name: "Zweier", short: "+2", points: 2, type: "hit", fieldGoalValue: 2 },
  { id: "three", name: "Dreier", short: "+3", points: 3, type: "hit", fieldGoalValue: 3 },
  { id: "ft-miss", name: "Freiwurf", short: "Daneben", type: "miss" },
  { id: "two-miss", name: "Zweier", short: "Daneben", type: "miss", fieldGoalValue: 2 },
  { id: "three-miss", name: "Dreier", short: "Daneben", type: "miss", fieldGoalValue: 3 },
  { id: "oreb", name: "Off. Rebound", type: "extra" },
  { id: "dreb", name: "Def. Rebound", type: "extra" },
  { id: "assist", name: "Assist", type: "extra" },
  { id: "steal", name: "Steal", type: "extra" },
  { id: "block", name: "Block", type: "extra" },
  { id: "foul", name: "Foul", type: "extra" },
];
const byId = Object.fromEntries(actions.map(action => [action.id, action]));
const get = id => document.getElementById(id);
const form = get("start-game");
const playerInput = get("player");
const notice = get("notice");
const feedback = get("feedback");
const undoBanner = get("undo-banner");
const undoButton = get("undo");
const shotDialog = get("shot-dialog");
const shotPicker = get("shot-picker");
const shotHelp = get("shot-help");
const cancelShot = get("cancel-shot");
const skipLocation = get("skip-location");
const finishDialog = get("finish-dialog");
const dateFormat = new Intl.DateTimeFormat("de-DE", { dateStyle: "medium" });
const timeFormat = new Intl.DateTimeFormat("de-DE", { timeStyle: "short" });
const percentFormat = new Intl.NumberFormat("de-DE", { style: "percent", maximumFractionDigits: 1 });
const threePointLine = { centerX: 250, centerY: 52, radius: 225, cornerOffset: 220, width: 2 };
const threePointCornerAngle = Math.acos(threePointLine.cornerOffset / threePointLine.radius);
const threePointCornerY = threePointLine.centerY + threePointLine.radius * Math.sin(threePointCornerAngle);
let state = initialState;
let view;
let reviewIndex;
let pendingShot;
let keyboardPosition;
let shotCloseTimer;
let undoEvents;
let undoTimer;

try {
  const saved = localStorage.getItem(storageKey);
  if (saved) state = JSON.parse(saved);
} catch {
  notice.textContent = "Gespeicherte Daten konnten nicht geladen werden.";
}

function save(next) {
  state = next;
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
    notice.textContent = "";
  } catch {
    notice.textContent = "Der Browser konnte nicht speichern. Teile das Ergebnis, bevor du diese Seite schließt.";
  }
}

function eventId(event) {
  return typeof event === "string" ? event : event.id;
}

function actionLabel(id) {
  // Ältere Spiele unterscheiden bei Rebounds noch nicht zwischen Angriff und Abwehr.
  if (id === "rebound") return "Rebound (ohne Zuordnung)";
  const { name, type } = byId[id];
  if (type === "extra") return name;
  return `${name} ${type === "hit" ? "getroffen" : "verfehlt"}`;
}

function summarize(game) {
  const counts = Object.fromEntries([...actions.map(({ id }) => id), "rebound"].map(id => [id, 0]));
  for (const event of game.events) counts[eventId(event)] += 1;
  const points = counts.ft + 2 * counts.two + 3 * counts.three;
  const shots = [
    ["Freiwürfe", counts.ft, counts["ft-miss"]],
    ["Zweier", counts.two, counts["two-miss"]],
    ["Dreier", counts.three, counts["three-miss"]],
    ["Feldwürfe", counts.two + counts.three, counts["two-miss"] + counts["three-miss"]],
  ].map(([label, hits, misses]) => {
    const attempts = hits + misses;
    const result = game.misses ? `${hits}/${attempts}` : hits;
    const rate = game.misses && attempts > 0 ? percentFormat.format(hits / attempts) : "";
    return [label, result, rate];
  });
  const stats = [
    ...shots,
    ["Off. Rebounds", counts.oreb], ["Def. Rebounds", counts.dreb], ["Assists", counts.assist],
    ["Steals", counts.steal], ["Blocks", counts.block], ["Fouls", counts.foul],
  ];
  if (counts.rebound) stats.push(["Rebounds ohne Zuordnung", counts.rebound]);
  const line = stats.map(([label, count, rate]) => `${label}: ${count}${rate ? ` (${rate})` : ""}`).join(" · ");
  return { points, stats, line };
}

function show(nextView) {
  clearUndo();
  closeShot();
  if (finishDialog.open) finishDialog.close();
  view = nextView;
  const reviewing = view === "review";
  const gameView = view === "live" || reviewing;
  get("setup").hidden = view !== "setup";
  get("live").hidden = !gameView;
  get("history").hidden = view !== "history";
  get("show-history").hidden = view === "history" || reviewing;
  feedback.textContent = "";
  if (gameView) {
    const game = reviewing ? state.games[reviewIndex] : state.active;
    const gameDate = get("game-date");
    gameDate.hidden = !reviewing;
    gameDate.textContent = reviewing ? dateFormat.format(new Date(game.startedAt)) : "";
    const playerName = get("live-player");
    playerName.textContent = game.player;
    playerName.title = game.player;
    get("capture").hidden = reviewing;
    get("finish").hidden = reviewing;
    get("game-tools").hidden = !reviewing;
    if (!reviewing) renderActions(game);
    renderGame(game);
  } else if (view === "history") {
    renderHistory();
  } else {
    playerInput.value = state.lastPlayer;
    form.elements.misses.checked = state.misses;
  }
}

function renderActions(game) {
  get("actions").replaceChildren(...actions
    .filter(action => action.type !== "miss" || game.misses)
    .map(action => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `action ${action.type}`;
      button.dataset.action = action.id;
      button.setAttribute("aria-label", actionLabel(action.id));
      if (action.short) {
        const value = document.createElement("strong");
        value.textContent = action.short;
        const label = document.createElement("span");
        label.textContent = action.name;
        button.append(value, label);
      } else {
        button.textContent = `+ ${action.name}`;
      }
      return button;
    }));
}

function drawCourt(canvas, events, cursor) {
  const ctx = canvas.getContext("2d");
  const { width, height } = canvas;
  ctx.clearRect(0, 0, width, height);
  ctx.strokeStyle = "#98734d";
  const { centerX, centerY, radius, cornerOffset, width: lineWidth } = threePointLine;
  ctx.lineWidth = lineWidth;
  ctx.strokeRect(1, 1, width - 2, height - 2);
  ctx.strokeRect(168, 1, 164, 187);
  ctx.beginPath();
  ctx.moveTo(centerX + cornerOffset, 1);
  ctx.lineTo(centerX + cornerOffset, threePointCornerY);
  ctx.arc(centerX, centerY, radius, threePointCornerAngle, Math.PI - threePointCornerAngle);
  ctx.lineTo(centerX - cornerOffset, 1);
  ctx.moveTo(220, 37);
  ctx.lineTo(280, 37);
  ctx.stroke();
  for (const [x, y, radius, start] of [
    [250, 51, 8, 0], [250, 188, 58, 0], [250, height - 1, 58, Math.PI],
  ]) {
    ctx.beginPath();
    ctx.arc(x, y, radius, start, 2 * Math.PI);
    ctx.stroke();
  }
  for (const event of events) {
    if (!event.position) continue;
    const x = event.position.x * width;
    const y = event.position.y * height;
    ctx.beginPath();
    if (byId[event.id].type === "hit") {
      ctx.arc(x, y, 7, 0, 2 * Math.PI);
      ctx.fillStyle = "#206d52";
      ctx.fill();
    } else {
      ctx.moveTo(x - 6, y - 6);
      ctx.lineTo(x + 6, y + 6);
      ctx.moveTo(x + 6, y - 6);
      ctx.lineTo(x - 6, y + 6);
      ctx.strokeStyle = "#a22c29";
      ctx.lineWidth = 4;
      ctx.stroke();
    }
  }
  if (cursor) {
    ctx.beginPath();
    ctx.arc(cursor.x * width, cursor.y * height, 9, 0, 2 * Math.PI);
    ctx.strokeStyle = "#5368bc";
    ctx.lineWidth = 3;
    ctx.stroke();
  }
}

function renderGame(game) {
  const { points, stats } = summarize(game);
  get("points").textContent = points;
  get("point-label").textContent = points === 1 ? "Punkt" : "Punkte";
  get("stats").replaceChildren(...stats.map(([label, count, rate]) => {
    const group = document.createElement("div");
    const term = document.createElement("dt");
    const value = document.createElement("dd");
    term.textContent = label;
    value.textContent = count;
    if (rate) {
      const percent = document.createElement("span");
      percent.className = "stat-rate";
      percent.textContent = rate;
      value.append(" ", percent);
    }
    group.append(term, value);
    return group;
  }));
  get("shot-rates-note").hidden = game.misses;

  const shots = game.events.filter(event => byId[eventId(event)]?.fieldGoalValue);
  const mapped = shots.filter(event => event.position);
  get("log-coordinates").hidden = mapped.length === 0;
  const hits = mapped.filter(event => byId[event.id].type === "hit").length;
  const summary = shots.length
    ? `${mapped.length} von ${shots.length} Feldwürfen mit Position`
    : "Hier erscheinen die Positionen deiner Zweier und Dreier.";
  get("chart-summary").textContent = summary;
  get("chart").setAttribute("aria-label", `Wurfkarte. ${summary} (${hits} Treffer, ${mapped.length - hits} Fehlwürfe).`);
  drawCourt(get("chart"), mapped);

  get("empty-log").hidden = game.events.length > 0;
  renderEventLog(get("log"), game.events);
  if (view === "live") {
    get("recent-actions").hidden = game.events.length === 0;
    renderEventLog(get("recent-log"), game.events, Math.max(0, game.events.length - 3));
  }
}

function renderEventLog(list, events, start = 0) {
  list.replaceChildren(...events.slice(start).map((event, offset) => {
    const index = start + offset;
    const row = document.createElement("li");
    const detail = document.createElement("div");
    const label = document.createElement("strong");
    const id = eventId(event);
    label.textContent = actionLabel(id);
    detail.append(label);
    if (list.id === "log" && byId[id]?.fieldGoalValue) {
      const position = document.createElement("span");
      position.className = "print-only log-position";
      position.textContent = event.position
        ? `x ${percentFormat.format(event.position.x)}, y ${percentFormat.format(event.position.y)}`
        : "Ohne Position";
      detail.append(position);
    }
    if (typeof event !== "string" && event.at) {
      const time = document.createElement("time");
      time.dateTime = new Date(event.at).toISOString();
      time.textContent = timeFormat.format(event.at);
      detail.append(time);
    }
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "secondary";
    remove.textContent = "Löschen";
    remove.setAttribute("aria-label", `Eintrag ${index + 1} löschen: ${label.textContent}`);
    remove.addEventListener("click", () => {
      updateEvents(events.filter((_, position) => position !== index));
      offerUndo(events, `${label.textContent} gelöscht.`);
      const buttons = list.querySelectorAll("button");
      const nearest = buttons[Math.min(events.length - 1 - index, buttons.length - 1)];
      const fallback = view === "review" ? get("review-back") : get("actions").querySelector("button");
      (nearest ?? fallback).focus({ preventScroll: true });
    });
    row.append(detail, remove);
    return row;
  }).reverse());
}

function updateEvents(events) {
  if (view === "review") {
    const games = state.games.map((game, index) => index === reviewIndex ? { ...game, events } : game);
    save({ ...state, games });
    renderGame(games[reviewIndex]);
  } else {
    const active = { ...state.active, events };
    save({ ...state, active });
    renderGame(active);
  }
}

function record(id, position = null) {
  if (view !== "live" || !state.active) return;
  const events = state.active.events;
  updateEvents([...events, { id, position, at: Date.now() }]);
  const message = `${actionLabel(id)} · erfasst`;
  if (position) {
    clearUndo();
    cancelShot.disabled = skipLocation.disabled = true;
    drawCourt(shotPicker, state.active.events);
    shotCloseTimer = setTimeout(() => {
      closeShot();
      offerUndo(events, message);
    }, 1000);
  } else {
    offerUndo(events, message);
  }
  navigator.vibrate?.(25);
}

function offerUndo(events, message) {
  clearTimeout(undoTimer);
  undoEvents = events;
  get("undo-message").textContent = message;
  undoBanner.hidden = false;
  feedback.textContent = message;
  undoTimer = setTimeout(clearUndo, 3000);
}

function clearUndo() {
  clearTimeout(undoTimer);
  undoEvents = null;
  if (document.activeElement === undoButton) {
    const fallback = view === "review" ? get("review-back") : get("actions").querySelector("button");
    fallback?.focus({ preventScroll: true });
  }
  undoBanner.hidden = true;
}

function renderHistory() {
  const games = get("games");
  games.replaceChildren();
  get("back").textContent = state.active ? "Zum laufenden Spiel" : "Neues Spiel";
  if (!state.games.length) {
    const empty = document.createElement("p");
    empty.textContent = "Hier erscheinen deine abgeschlossenen Spiele.";
    games.append(empty);
  }
  for (const [index, game] of state.games.entries()) {
    const card = get("game-card").content.cloneNode(true);
    const { points, line } = summarize(game);
    card.querySelector("h2").textContent = game.player;
    card.querySelector(".date").textContent = dateFormat.format(new Date(game.startedAt));
    card.querySelector(".card-score").textContent = `${points} Pkt.`;
    card.querySelector(".game-line").textContent = line;
    card.querySelector(".review").addEventListener("click", () => {
      reviewIndex = index;
      show("review");
    });
    card.querySelector(".share").addEventListener("click", () => share(game));
    games.append(card);
  }
}

async function share(game) {
  const { points, line } = summarize(game);
  const text = [`${game.player} · ${dateFormat.format(new Date(game.startedAt))}`, `${points} Punkte`, line].join("\n");
  try {
    if (navigator.share) {
      await navigator.share({ text });
    } else {
      await navigator.clipboard.writeText(text);
      notice.textContent = "Spielübersicht kopiert.";
    }
  } catch (error) {
    if (error.name !== "AbortError") notice.textContent = text;
  }
}

form.addEventListener("submit", event => {
  event.preventDefault();
  const player = playerInput.value.trim();
  if (!player) {
    playerInput.value = "";
    playerInput.reportValidity();
    return;
  }
  const misses = form.elements.misses.checked;
  const active = { player, startedAt: Date.now(), misses, events: [] };
  save({ ...state, active, lastPlayer: player, misses });
  show("live");
});

get("actions").addEventListener("click", event => {
  const id = event.target.closest("button")?.dataset.action;
  if (!id || !state.active) return;
  const { fieldGoalValue } = byId[id];
  if (fieldGoalValue) {
    pendingShot = id;
    keyboardPosition = { x: .5, y: fieldGoalValue === 3 ? .75 : .5 };
    get("shot-title").textContent = actionLabel(id);
    shotHelp.textContent = fieldGoalValue === 3
      ? "Tippe außerhalb der Dreierlinie."
      : "Tippe in die Zweierzone oder auf die Linie.";
    shotHelp.classList.remove("invalid-zone");
    drawCourt(shotPicker, state.active.events);
    shotDialog.showModal();
  } else {
    record(id);
  }
});

function fieldGoalValueAt(position) {
  const { centerX, centerY, radius, cornerOffset, width } = threePointLine;
  const x = position.x * shotPicker.width;
  const y = position.y * shotPicker.height;
  const distanceFromCenter = Math.abs(x - centerX);
  const distanceFromLine = y <= threePointCornerY
    ? distanceFromCenter - cornerOffset
    : Math.hypot(distanceFromCenter, y - centerY) - radius;
  return distanceFromLine > width / 2 ? 3 : 2;
}

function finishShot(position) {
  if (!shotDialog.open || !pendingShot) return;
  const id = pendingShot;
  const { fieldGoalValue } = byId[id];
  if (position && fieldGoalValueAt(position) !== fieldGoalValue) {
    shotHelp.textContent = fieldGoalValue === 3
      ? "Das ist die Zweierzone. Tippe hinter die Linie."
      : "Das ist die Dreierzone. Tippe näher zum Korb oder auf die Linie.";
    shotHelp.classList.add("invalid-zone");
    return;
  }
  pendingShot = null;
  if (!position) closeShot();
  record(id, position);
}

function closeShot() {
  clearTimeout(shotCloseTimer);
  pendingShot = null;
  cancelShot.disabled = skipLocation.disabled = false;
  if (shotDialog.open) shotDialog.close();
}

shotPicker.addEventListener("click", event => {
  const rect = shotPicker.getBoundingClientRect();
  finishShot({ x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height });
});

shotPicker.addEventListener("keydown", event => {
  if (!pendingShot) return;
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    finishShot(keyboardPosition);
    return;
  }
  const steps = { ArrowLeft: ["x", -.04], ArrowRight: ["x", .04], ArrowUp: ["y", -.04], ArrowDown: ["y", .04] };
  if (!steps[event.key]) return;
  event.preventDefault();
  const [axis, step] = steps[event.key];
  keyboardPosition[axis] = Math.max(.02, Math.min(.98, keyboardPosition[axis] + step));
  drawCourt(shotPicker, state.active.events, keyboardPosition);
});

shotDialog.addEventListener("cancel", event => {
  event.preventDefault();
  if (pendingShot) closeShot();
});
cancelShot.addEventListener("click", closeShot);
skipLocation.addEventListener("click", () => finishShot(null));

undoButton.addEventListener("click", () => {
  if (!undoEvents) return;
  updateEvents(undoEvents);
  clearUndo();
  feedback.textContent = "Letzte Aktion rückgängig gemacht.";
});

get("finish").addEventListener("click", () => {
  finishDialog.showModal();
});

get("resume-game").addEventListener("click", () => finishDialog.close());

get("confirm-finish").addEventListener("click", () => {
  if (!finishDialog.open || view !== "live" || !state.active) return;
  save({ ...state, games: [state.active, ...state.games], active: null });
  reviewIndex = 0;
  show("review");
  get("review-back").focus();
});

get("show-history").addEventListener("click", () => show("history"));
get("review-back").addEventListener("click", () => show("history"));
get("back").addEventListener("click", () => show(state.active ? "live" : "setup"));

get("export-game").addEventListener("click", () => {
  if (view === "review") window.print();
});

window.addEventListener("storage", event => {
  if (event.key !== storageKey) return;
  state = event.newValue ? JSON.parse(event.newValue) : initialState;
  show(view === "history" || view === "review" ? "history" : state.active ? "live" : "setup");
});

show(state.active ? "live" : "setup");
