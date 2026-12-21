/* Runs every tests/*-test.js (and *.test.mjs) against a local copy of the
   dashboard. Usage: node tests/run.mjs [name filter]
   A file fails if it prints FAIL, crashes, hits a page error, prints no
   PASS at all, or takes longer than 3 minutes. */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(HERE);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' };

const server = createServer(async (req, res) => {
  const file = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  try {
    if (!file.startsWith(ROOT + path.sep)) throw new Error('outside root');
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((ok, bad) => { server.on('error', bad); server.listen(8123, ok); });

const filter = process.argv[2] || '';
const files = (await readdir(HERE)).filter((f) => /(-test\.js|\.test\.mjs)$/.test(f) && f.includes(filter)).sort();

function runOne(f) {
  return new Promise((done) => {
    let out = '';
    const p = spawn(process.execPath, [path.join(HERE, f)], { cwd: ROOT });
    const timer = setTimeout(() => { out += '\nFAIL timed out'; p.kill('SIGKILL'); }, 180000);
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => {
      clearTimeout(timer);
      const ok = code === 0 && /\bPASS\b/.test(out) && !/\bFAIL(ED)?\b|pageerror/.test(out);
      console.log(`${ok ? 'ok    ' : 'FAILED'} ${f}`);
      if (!ok) console.log(out.replace(/^/gm, '    '));
      done(ok);
    });
  });
}

const queue = [...files];
const results = [];
await Promise.all([1, 2, 3].map(async () => { while (queue.length) results.push(await runOne(queue.shift())); }));
server.close();
const bad = results.filter((r) => !r).length;
console.log(`\n${results.length - bad} of ${results.length} test files passed`);
process.exit(bad || !results.length ? 1 : 0);
