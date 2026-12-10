"use strict";

const MINUTE = 60_000;
const DATA_GAP = 90_000;
const MAX_HISTORY_DAYS = 30;

function localMidnight(time, offset = 0) {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset).getTime();
}

function summarize(readings, now, historyDays = 7) {
  const samples = readings.filter(({ time, present }) => time <= now && typeof present === "boolean");
  const sessions = [];
  const todayStart = localMidnight(now);
  let breaks = 0;
  let previous;
  let active;
  let breakStart = null;

  for (const sample of samples) {
    const continuous = previous && sample.time - previous.time <= DATA_GAP;
    if (!continuous) {
      if (active) sessions.push({ ...active, end: previous.time, interrupted: true });
      active = null;
      breakStart = null;
    }
    if (sample.present && !active) {
      active = { start: sample.time, partial: !continuous };
      if (breakStart !== null && breakStart >= todayStart) breaks++;
      breakStart = null;
    } else if (!sample.present && active) {
      sessions.push({ ...active, end: sample.time });
      active = null;
      breakStart = sample.time;
    }
    previous = sample;
  }

  const fresh = previous && now - previous.time <= DATA_GAP;
  if (active) {
    sessions.push(fresh
      ? { ...active, end: now, ongoing: true }
      : { ...active, end: previous.time, interrupted: true });
  }
  let sampleIndex = 0;
  let sessionIndex = 0;
  const days = Array.from({ length: historyDays }, (_, index) => {
    const offset = index - historyDays + 1;
    const start = localMidnight(now, offset);
    const end = localMidnight(now, offset + 1);
    while (sampleIndex < samples.length && samples[sampleIndex].time < start) {
      sampleIndex++;
    }
    const next = samples[sampleIndex]?.time;
    const previous = samples[sampleIndex - 1]?.time;
    const observed = next < end || (previous !== undefined && (next ?? now) - previous <= DATA_GAP);

    while (sessionIndex < sessions.length && sessions[sessionIndex].end <= start) {
      sessionIndex++;
    }
    let duration = 0;
    for (let i = sessionIndex; i < sessions.length && sessions[i].start < end; i++) {
      const session = sessions[i];
      duration += Math.min(end, session.end) - Math.max(start, session.start);
    }
    return { start, duration: observed ? duration : null };
  });

  const today = days.at(-1);
  return {
    days,
    today,
    breaks,
    sessions: sessions.filter(session => session.end >= today.start).reverse(),
    present: fresh ? previous.present : null,
    current: fresh && active ? sessions.at(-1) : null,
  };
}

// A calendar date always gets the same room profile and desk sessions on reload.
function dailyRandom(midnight) {
  let state = Math.floor(midnight / MINUTE);
  return (low, high) => {
    state = (state + 0x6d2b79f5) | 0;
    let bits = Math.imul(state ^ (state >>> 15), state | 1);
    bits ^= bits + Math.imul(bits ^ (bits >>> 7), bits | 61);
    return low + (high - low) * ((bits ^ (bits >>> 14)) >>> 0) / 4294967296;
  };
}

function demoSessions(random, weekend) {
  let start = weekend ? random(600, 800) : random(455, 565);
  const end = start + (weekend ? random(50, 230) : random(335, 525));
  const lunch = random(680, 765);
  let hadLunch = false;
  const sessions = [];
  while (start < end) {
    const stop = Math.min(end, start + random(24, 83));
    sessions.push([start, stop]);
    if (!weekend && !hadLunch && stop >= lunch) {
      start = stop + random(30, 65);
      hadLunch = true;
    } else {
      start = stop + random(5, 23);
    }
  }
  return sessions;
}

function demoReadings(now, changes = []) {
  const controlledFrom = changes[0]?.time ?? Infinity;
  let changeIndex = 0;
  const readings = [];
  for (let day = 1 - MAX_HISTORY_DAYS; day <= 0; day++) {
    const start = localMidnight(now, day);
    const end = localMidnight(now, day + 1);
    const random = dailyRandom(start);
    const nextRandom = dailyRandom(end);
    // Shared midnight values join consecutive days smoothly.
    const midnightTemp = random(20.25, 20.5);
    const midnightHumidity = random(31, 36);
    const nextTemp = nextRandom(20.25, 20.5);
    const nextHumidity = nextRandom(31, 36);
    const temperatures = [
      [0, midnightTemp],
      [random(100, 145), random(19.8, 20.0)],
      [random(295, 350), random(20.2, 20.45)],
      [random(520, 560), random(20.65, 20.95)],
      [random(700, 860), random(20.35, 20.85)],
      [random(1030, 1210), random(20.2, 20.7)],
      [1440, nextTemp],
    ];
    const showerStart = random(395, 535);
    const showerRise = random(12, 22);
    const showerGain = random(5, 10);
    const dryingTime = random(30, 65);
    const weekday = new Date(start).getDay();
    const sessions = demoSessions(random, weekday === 0 || weekday === 6);
    let temperatureDrift = 0;
    let humidityDrift = 0;
    for (let time = start; time < end && time <= now; time += MINUTE) {
      const wallClock = new Date(time);
      const minute = wallClock.getHours() * 60 + wallClock.getMinutes();
      const next = temperatures.findIndex(([at]) => at > minute);
      const [from, low] = temperatures[next - 1];
      const [to, high] = temperatures[next];
      temperatureDrift = 0.975 * temperatureDrift + random(-0.02, 0.02);
      humidityDrift = 0.98 * humidityDrift + random(-0.15, 0.15);
      const temperature = low + (high - low) * (minute - from) / (to - from) + temperatureDrift;
      const sinceShower = Math.max(0, minute - showerStart);
      const shower = sinceShower < showerRise ? sinceShower / showerRise
        : Math.exp(-(sinceShower - showerRise) / dryingTime);
      const humidity = midnightHumidity + (nextHumidity - midnightHumidity) * minute / 1440
        - 1.5 * (temperature - midnightTemp) + humidityDrift + showerGain * shower;
      let present;
      if (time >= controlledFrom) {
        // Button presses are readings in their own right, even between minute samples.
        while (changeIndex < changes.length && changes[changeIndex].time < time) {
          readings.push(changes[changeIndex++]);
        }
        while (changeIndex < changes.length && changes[changeIndex].time === time) changeIndex++;
        present = changes[changeIndex - 1]?.present ?? false;
      } else {
        present = sessions.some(([from, to]) => minute >= from && minute < to);
      }
      readings.push({
        time,
        present,
        temperature: Math.round(temperature * 10) / 10,
        humidity: Math.round(humidity * 10) / 10,
      });
    }
  }
  while (changeIndex < changes.length && changes[changeIndex].time <= now) {
    readings.push(changes[changeIndex++]);
  }
  return readings;
}

if (typeof module !== "undefined") module.exports = { summarize, demoReadings, localMidnight };
