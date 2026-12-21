// data/tasks.json is public: no practicum or unclassed title may reach it,
// from either the scheduled export or the dashboard's GitHub button.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { buildTasks } from '../scripts/export-tasks.mjs';

const classes = [{ id: 'p', name: 'Practicum' }, { id: 'c', name: 'clinical practicum 1' }, { id: 'b', name: 'Biology' }];
const tasks = [
  { id: '1', text: 'SECRET one', classId: 'p', dueDate: '2030-01-01' },
  { id: '2', text: 'SECRET two', classId: 'c', dueDate: '2030-01-02' },
  { id: '3', text: 'SECRET three', classId: null, dueDate: '2030-01-03' },
  { id: '4', text: 'SECRET four', classId: 'deleted-class', dueDate: '2030-01-04' },
  { id: '5', text: 'Read Ch. 1', classId: 'b', dueDate: '2030-01-05' },
];
const store = { plannerTasks: JSON.stringify(tasks), schoolClasses: JSON.stringify(classes) };
const window = {};
vm.runInNewContext(readFileSync(new URL('../github-sync.js', import.meta.url), 'utf8'), { window, localStorage: { getItem: (k) => store[k] ?? null } });

const exported = buildTasks(tasks, classes);
let failed = 0;
const check = (name, ok) => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
check('no private title in the export', !JSON.stringify(exported).includes('SECRET'));
check('practicum and unclassed titles are generic', exported.slice(0, 4).map((t) => t.title).join() === 'Practicum task,Practicum task,Personal task,Personal task');
check('dates are kept', exported[0].dueDate === '2030-01-01');
check('regular class titles are kept', exported[4].title === 'Read Ch. 1');
check('the GitHub button writes exactly the same', JSON.stringify(window.githubSync.buildTasks()) === JSON.stringify(exported));
process.exitCode = failed ? 1 : 0;
