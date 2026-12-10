"use strict";

let lastSnapshot;
let lastSimulation;

async function getJson(url, options = {}) {
  const response = await fetch(url, { signal: AbortSignal.timeout(8000), ...options });
  if (!response.ok) throw new Error("Yhteys paikalliseen palvelimeen epäonnistui.");
  return response.json();
}

function startSimulation(now) {
  const midnight = localMidnight(now);
  const minute = Math.floor(now / MINUTE) * MINUTE;
  const thirdOfDaySoFar = Math.floor((minute - midnight) / (3 * MINUTE));
  const currentStart = minute - Math.min(20, thirdOfDaySoFar) * MINUTE;
  const previousEnd = currentStart - Math.min(10, thirdOfDaySoFar) * MINUTE;
  const previousStart = Math.max(midnight, previousEnd - 25 * MINUTE);
  const changes = [{ time: midnight, present: false }];
  if (previousStart < previousEnd && previousEnd < currentStart) {
    changes.push({ time: previousStart, present: true }, { time: previousEnd, present: false });
  }
  changes.push({ time: currentStart, present: true });
  return { startedAt: now, changes };
}

async function fetchSimulation(command) {
  const day = localMidnight(Date.now());
  const snapshot = await getJson(`/api/simulation?day=${day}`, command && {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(command),
  });
  const key = JSON.stringify(snapshot);
  if (key !== lastSnapshot) {
    const initial = startSimulation(snapshot.startedAt);
    lastSimulation = { ...initial, changes: [...initial.changes, ...snapshot.changes] };
    lastSnapshot = key;
  }
  return lastSimulation;
}
