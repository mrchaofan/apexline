import { createTrackLimits, outsideWhiteLines } from './track-limits.js';

const RECORDS_KEY = 'apexline.spa.v1.laps';
export function formatTime(seconds) {
  if (!Number.isFinite(seconds)) return '--:--.---';
  const ms = Math.max(0, Math.floor(seconds * 1000 + 0.0001));
  return (
    String(Math.floor(ms / 60000)).padStart(2, '0') +
    ':' +
    String(Math.floor(ms / 1000) % 60).padStart(2, '0') +
    '.' +
    String(ms % 1000).padStart(3, '0')
  );
}

export function createLapSession(track, onFinish) {
  const length = track.length;
  let records = [];
  try {
    const stored = JSON.parse(localStorage.getItem(RECORDS_KEY));
    if (Array.isArray(stored)) records = stored
      .filter(r => r && Number.isFinite(r.time) && r.time > 0 && r.date)
      .map(r => ({ ...r,
        rawTime: Number.isFinite(r.rawTime) && r.rawTime >= 0 ? r.rawTime : r.time,
        penalty: Number.isFinite(r.penalty) && r.penalty >= 0 ? r.penalty : 0,
      }));
  } catch {
    /* Record storage can be unavailable in private mode. */
  }
  const session = { records, valid: true };
  const limits = createTrackLimits(track);
  const divisions = 24;
  let previous, checkpoint;
  session.reset = () => {
    Object.assign(session, { lap: 1, elapsed: 0, penalty: 0, started: false });
    previous = null;
    checkpoint = 1;
    limits.reset();
  };
  session.reset();
  session.recover = distance => {
    // Settle only the distance actually driven before placing the car back on track.
    const seconds = limits.settle();
    addPenalty(seconds);
    previous = { distance, outside: false, speed: 0 };
    limits.reset();
    return seconds;
  };
  session.best = () => records.length ? Math.min(...records.map(r => r.time)) : NaN;

  function addPenalty(seconds) {
    session.penalty = Math.round((session.penalty + seconds) * 10) / 10;
  }

  function finish() {
    const best = session.best();
    const time = session.elapsed + session.penalty;
    const record = { time, rawTime: session.elapsed, penalty: session.penalty,
      date: new Date().toISOString(), lap: session.lap };
    records.unshift(record);
    if (records.length > 100) {
      const oldest = records.length - 1;
      const preserveBest = records[oldest].time === session.best();
      records.splice(preserveBest ? oldest - 1 : oldest, 1);
    }
    try {
      localStorage.setItem(RECORDS_KEY, JSON.stringify(records));
    } catch {
      /* Keep this session in memory. */
    }
    onFinish?.(time, !Number.isFinite(best) || time < best, record);
  }

  session.step = (state, dt) => {
    const current = { distance: state.distance, speed: state.speedKph / 3.6,
      outside: outsideWhiteLines(track, state) };
    if (!session.started && state.speedKph < 0.9) {
      previous = current;
      return 0;
    }
    session.started = true;
    const from = previous ?? current;
    previous = current;
    let delta = current.distance - from.distance;
    const acrossFinish = delta < -length / 2;
    if (acrossFinish) delta += length;
    else if (delta > length / 2) delta -= length;

    // Advance every timing gate physically passed, including multiple gates
    // crossed by one projection on a cut through a switchback.
    while (checkpoint < divisions && from.distance < checkpoint * length / divisions &&
           from.distance + delta >= checkpoint * length / divisions) checkpoint++;
    if (acrossFinish && checkpoint === divisions) {
      const fraction = (length - from.distance) / delta;
      const firstDt = fraction * dt;
      const line = { distance: length, speed: from.speed + (current.speed - from.speed) * fraction,
        outside: fraction < 0.5 ? from.outside : current.outside };
      session.elapsed += firstDt;
      addPenalty(limits.advance(from, line, length - from.distance, firstDt));
      // The timing line closes this score even if a tyre has yet to return.
      // Carry only the metres and time after the line into the new lap.
      addPenalty(limits.settle());
      finish();
      limits.reset();
      session.lap++;
      session.elapsed = dt - firstDt;
      session.penalty = 0;
      checkpoint = 1;
      const seconds = limits.advance({ ...line, distance: 0 }, current, current.distance, session.elapsed);
      addPenalty(seconds);
      return seconds;
    }
    session.elapsed += dt;
    const seconds = limits.advance(from, current, delta, dt);
    addPenalty(seconds);
    return seconds;
  };
  return session;
}
