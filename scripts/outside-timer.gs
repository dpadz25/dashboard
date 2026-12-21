/* Outside timer for the dashboard (Google Apps Script).

   GitHub starts scheduled jobs hours late. This runs in your own Google
   account and asks GitHub to start them on time:
   - reminders: every 15 minutes
   - calendar sync: about every 30 minutes, 7 AM to 11 PM Eastern

   Setup (once):
   1. script.google.com > New project, paste this whole file in, Save.
   2. Project Settings (gear) > Script properties > add
      GITHUB_TOKEN = a fine-grained GitHub token for dpadz25/dashboard only,
      with Actions: Read and write. Never paste the token into this code.
   3. Pick "setup" in the function menu, press Run, and allow access.

   To stop it, run "stop". When the token expires, runs fail and Google
   emails you; put a new token in the same script property. */

const REPO = 'dpadz25/dashboard';
const ZONE = 'America/New_York';

function setup() {
  stop();
  startWorkflow('notify.yml'); // fails right here if the token is wrong
  ScriptApp.newTrigger('tick').timeBased().everyMinutes(15).create();
}

function stop() {
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
}

function tick() {
  const now = new Date();
  const hour = +Utilities.formatDate(now, ZONE, 'H');
  const minute = +Utilities.formatDate(now, ZONE, 'm');
  // Two of the four ticks each hour.
  const calendarDue = hour >= 7 && hour < 23 && minute % 30 < 15;
  startWorkflow('notify.yml');
  if (calendarDue) startWorkflow('sync-calendar.yml');
}

function startWorkflow(file) {
  const token = PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN');
  if (!token) throw new Error('Add GITHUB_TOKEN in Project Settings > Script properties.');
  const res = UrlFetchApp.fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${file}/dispatches`, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
    payload: JSON.stringify({ ref: 'main' }),
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() >= 300) throw new Error(`GitHub said ${res.getResponseCode()} for ${file}: ${res.getContentText()}`);
}
