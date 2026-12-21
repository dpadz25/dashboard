/* Decides which reminder is due. Kept apart from send-notifications.mjs so
   it can be tested without Firebase (tests/notify-schedule.test.mjs). */

// The job is asked for every few minutes, but GitHub often starts it hours
// late. A reminder that was missed is still sent up to this long after its
// time; later than that it would be more confusing than useful.
export const CATCH_UP_MIN = 180;

export const toMin = (t) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || ''));
  return m ? +m[1] * 60 + +m[2] : null;
};

/* settings: {time1, time2} as 'HH:MM'; minutes: local minutes since midnight;
   date: local 'YYYY-MM-DD'; log: {time1: date last handled, time2: ...}.
   Returns { send, done }: `send` is the slot to send now (or null) and `done`
   lists every slot to mark as handled, so when both are waiting only the
   latest one goes out. */
export function dueSlots(settings, minutes, date, log = {}) {
  const due = ['time1', 'time2']
    .map((key) => ({ key, t: toMin(settings[key]) }))
    .filter(({ key, t }) => t != null && minutes >= t && minutes < t + CATCH_UP_MIN && log[key] !== date)
    .sort((a, b) => a.t - b.t)
    .map(({ key }) => key);
  return { send: due.length ? due[due.length - 1] : null, done: due };
}
