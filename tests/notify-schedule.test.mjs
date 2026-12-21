import { dueSlots } from '../scripts/notify-schedule.mjs';

const S = { time1: '08:00', time2: '20:00' };
const D = '2026-12-21';
const at = (h, m = 0) => h * 60 + m;
let failed = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` got ${JSON.stringify(got)}`}`);
};

check('nothing before the first time', dueSlots(S, at(7, 59), D).send, null);
check('sends right on time', dueSlots(S, at(8), D).send, 'time1');
check('still sends when GitHub is 2 hours late', dueSlots(S, at(10), D).send, 'time1');
check('gives up after 3 hours', dueSlots(S, at(11), D).send, null);
check('never sends the same one twice', dueSlots(S, at(8, 15), D, { time1: D }).send, null);
check('yesterday does not block today', dueSlots(S, at(20, 5), D, { time2: '2026-12-20' }).send, 'time2');
check('two waiting: only the latest goes out, both are marked',
  dueSlots({ time1: '08:00', time2: '09:00' }, at(9, 30), D), { send: 'time2', done: ['time1', 'time2'] });
check('blank or bad time is ignored', dueSlots({ time1: '', time2: 'soon' }, at(9), D).send, null);
process.exitCode = failed ? 1 : 0;
