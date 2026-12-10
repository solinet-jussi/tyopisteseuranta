"use strict";

const presentButton = document.getElementById("present");
const absentButton = document.getElementById("absent");
const clock = document.getElementById("clock");
const sensorState = document.getElementById("sensorState");
const clockFormat = new Intl.DateTimeFormat("fi-FI", { timeStyle: "medium" });

const restartButton = document.getElementById("restart");
const message = document.getElementById("message");
let simulation;
let pendingRefresh;
let changing = false;

function renderController() {
  const present = simulation?.changes.at(-1).present;
  clock.textContent = clockFormat.format(Date.now());
  sensorState.textContent = present === undefined ? "Odotetaan simulaatiota…" : present ? "Paikalla" : "Poissa";
  restartButton.disabled = changing || !simulation;
  for (const [button, selected] of [[presentButton, present === true], [absentButton, present === false]]) {
    button.disabled = changing || !simulation;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-pressed", String(selected));
  }
}

async function updateSimulation(command) {
  try {
    simulation = await fetchSimulation(command);
    message.hidden = true;
  } catch (problem) {
    message.textContent = problem.message;
    message.hidden = false;
  }
  renderController();
}

function refreshController() {
  renderController();
  if (changing || pendingRefresh) return;
  pendingRefresh = updateSimulation().finally(() => { pendingRefresh = null; });
}

async function sendCommand(command) {
  if (changing) return;
  changing = true;
  renderController();
  await pendingRefresh;
  await updateSimulation(command);
  changing = false;
  renderController();
}

presentButton.addEventListener("click", () => void sendCommand({ present: true }));
absentButton.addEventListener("click", () => void sendCommand({ present: false }));
restartButton.addEventListener("click", () => void sendCommand({ reset: true }));
window.addEventListener("focus", refreshController);
refreshController();
setInterval(refreshController, 1000);
