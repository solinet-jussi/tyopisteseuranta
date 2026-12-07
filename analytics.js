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
  const breaks = [];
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
      if (breakStart !== null) breaks.push(sample.time);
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
    breaks: breaks.filter(time => time >= today.start).length,
    sessions: sessions.filter(session => session.end >= today.start).reverse(),
    present: fresh ? previous.present : null,
    current: fresh && active ? sessions.at(-1) : null,
  };
}

function demoReadings(startTime, now) {
  const readings = [];
  for (let day = 1 - MAX_HISTORY_DAYS; day <= 0; day += 1) {
    const start = day === 0 ? startTime - 170 * MINUTE : localMidnight(startTime, day) + 9 * 60 * MINUTE;
    const length = day === 0 ? 170 + Math.floor((now - startTime) / MINUTE) : 150 + ((day + MAX_HISTORY_DAYS - 1) % 7) * 17;
    const finalSession = day === 0 ? 144 : length + 1;
    for (let minute = 0; minute <= length; minute += 1) {
      const time = start + minute * MINUTE;
      const present = minute >= finalSession || (minute < 135 && minute % (55 + Math.abs(day)) < 46);
      readings.push({
        time,
        present,
        temperature: +(21.5 + Math.sin(minute / 26) * 0.9).toFixed(1),
        humidity: +(41 + Math.cos(minute / 24) * 2.8).toFixed(1),
      });
    }
  }
  return readings;
}

if (typeof module !== "undefined") module.exports = { summarize, demoReadings, localMidnight };
