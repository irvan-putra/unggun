#!/usr/bin/env node
// Measures what the release checker's script executes in a real browser.
//
//     node tools/coverage.mjs
//
// Serves site/ over http, loads the page in headless Chrome, and drives it: add
// a project, add the same one again, add something that is not a project, look
// up a project that has only prereleases, a project that does not exist, one the
// lookup limit refuses, tick the prerelease box, type the version you have, and
// remove a row. GitHub's API is answered from a stub injected before the page's
// own script runs, so the run measures this page instead of spending the
// network's 60 lookups an hour and failing when they are gone.
//
// Prints the ranges V8 executed in site/app.js. Exits non-zero when a check
// fails, so a run that breaks the page is red.
//
// Needs Node 22 or newer (the CDP client is the global WebSocket) and a
// Chrome/Chromium binary (CHROME_PATH overrides the search).

import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { collect } = require('./v8-coverage.cjs');

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = join(ROOT, 'site');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

const server = createServer(async (request, response) => {
  const path = normalize(decodeURIComponent(new URL(request.url, 'http://x').pathname));
  const file = join(SITE, path === '/' ? 'index.html' : path);
  try {
    const body = await readFile(file);
    response.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
    response.end(body);
  } catch {
    response.writeHead(404);
    response.end('not found');
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}/`;

// Answers for the releases endpoint. One project with a stable release, one with
// only a prerelease, one that does not exist, and one the rate limit refuses.
const STUB = `(() => {
  const real = window.fetch;
  const reply = (status, body, remaining) => ({
    ok: status < 400,
    status,
    headers: new Headers(remaining ? {'x-ratelimit-remaining': remaining} : {}),
    json: async () => body,
  });
  const release = (tag, pre, apk) => ({
    tag_name: tag,
    published_at: '2026-02-03T04:05:06Z',
    prerelease: pre,
    html_url: 'https://github.com/example/release',
    assets: [{name: apk, browser_download_url: 'https://example.invalid/' + apk, size: 1572864, digest: 'sha256:00'}],
  });
  window.fetch = async (url, options) => {
    const u = String(url);
    if (u.includes('/repos/ok/one/releases')) return reply(200, [release('v1.2.3', false, 'one.apk')], '57');
    if (u.includes('/repos/pre/only/releases')) return reply(200, [release('v0.1.0-beta', true, 'beta.apk')], '56');
    if (u.includes('/repos/gone/away/releases')) return reply(404, {}, '55');
    if (u.includes('/repos/rate/limited/releases')) return reply(403, {}, '0');
    if (u.includes('/repos/boom/five/releases')) return reply(500, {}, '54');
    if (u.includes('/repos/no/apk/releases')) return reply(200, [{tag_name: 'v9', published_at: '2026-02-03T04:05:06Z', prerelease: false, html_url: 'https://github.com/example/release', assets: []}], '53');
    if (u.includes('/repos/irvan-putra/unggun/releases')) return reply(200, [release('v0.9.0', false, 'unggun.apk')], '52');
    return real(url, options);
  };
})();`;

const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok, detail });
}

async function evaluate(cdp, sessionId, expression) {
  const result = await cdp.send(
    'Runtime.evaluate',
    { expression, returnByValue: true, awaitPromise: true },
    sessionId
  );
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  }
  return result.result.value;
}

// Typing into the input and pressing the page's own Add button, the way a
// visitor adds a project.
const addThrough = (value) =>
  `(async function () {
    document.getElementById("u").value = ${JSON.stringify(value)};
    document.getElementById("add").click();
    await new Promise((r) => setTimeout(r, 250));
    return JSON.stringify({
      cards: document.querySelectorAll("#list .card").length,
      msg: document.getElementById("msg").textContent,
      text: document.getElementById("list").textContent,
      left: document.getElementById("rl").textContent,
    });
  })()`;

let result;
try {
  result = await collect({
    url: base,
    settleMs: 200,
    beforeNavigate: async ({ cdp, sessionId }) => {
      await cdp.send(
        'Page.addScriptToEvaluateOnNewDocument',
        { source: STUB, runImmediately: true },
        sessionId
      );
    },
    setup: async ({ cdp, sessionId }) => {
      check(
        'the page starts with an empty list',
        (await evaluate(cdp, sessionId, 'document.querySelectorAll("#list .card").length')) === 0,
        'the list is not empty on load'
      );

      const added = JSON.parse(await evaluate(cdp, sessionId, addThrough('https://github.com/ok/one')));
      check(
        'a github.com link is added and its latest release shown',
        added.cards === 1 && /v1\.2\.3/.test(added.text) && /one\.apk/.test(added.text),
        JSON.stringify(added)
      );
      check(
        'the lookup count is reported from the response headers',
        /57/.test(added.left),
        added.left
      );

      const twice = JSON.parse(await evaluate(cdp, sessionId, addThrough('ok/one')));
      check(
        'the same project is refused the second time',
        twice.cards === 1 && /already listed/.test(twice.msg),
        JSON.stringify(twice)
      );

      const junk = JSON.parse(await evaluate(cdp, sessionId, addThrough('not a project at all')));
      check(
        'something that is not a project is refused with a reason',
        junk.cards === 1 && /Not a GitHub project/.test(junk.msg),
        JSON.stringify(junk)
      );

      const missing = JSON.parse(await evaluate(cdp, sessionId, addThrough('gone/away')));
      check(
        'a project that does not exist says so',
        /No such public project/.test(missing.text),
        JSON.stringify(missing)
      );

      const limited = JSON.parse(await evaluate(cdp, sessionId, addThrough('rate/limited')));
      check(
        'a refused lookup explains the limit',
        /lookup limit was reached/.test(limited.text),
        JSON.stringify(limited)
      );

      const pre = JSON.parse(await evaluate(cdp, sessionId, addThrough('pre/only')));
      check(
        'a project with only prereleases is refused until the box is ticked',
        /No stable releases/.test(pre.text),
        JSON.stringify(pre)
      );

      const ticked = await evaluate(
        cdp,
        sessionId,
        `(async function () {
          const box = document.querySelector("#list .card:last-child input[type=checkbox]");
          box.click();
          await new Promise((r) => setTimeout(r, 250));
          return JSON.stringify({checked: box.checked, text: document.getElementById("list").textContent});
        })()`
      );
      const tickedState = JSON.parse(ticked);
      check(
        'ticking the prerelease box looks the project up again and shows the prerelease',
        tickedState.checked === true && /v0\.1\.0-beta/.test(tickedState.text),
        ticked
      );

      const version = await evaluate(
        cdp,
        sessionId,
        `(async function () {
          const card = document.querySelectorAll("#list .card")[0];
          const input = card.querySelector("input[type=text]");
          input.value = "v1.2.3";
          input.dispatchEvent(new Event("change"));
          await new Promise((r) => setTimeout(r, 100));
          const same = document.querySelectorAll("#list .card")[0].textContent;
          const input2 = document.querySelectorAll("#list .card")[0].querySelector("input[type=text]");
          input2.value = "v1.0.0";
          input2.dispatchEvent(new Event("change"));
          await new Promise((r) => setTimeout(r, 100));
          return JSON.stringify({same, different: document.querySelectorAll("#list .card")[0].textContent});
        })()`
      );
      const versions = JSON.parse(version);
      check(
        'typing the version you have says whether it is the latest',
        /You have the latest/.test(versions.same) && /update available/.test(versions.different),
        version
      );

      const obtainium = JSON.parse(
        await evaluate(
          cdp,
          sessionId,
          addThrough('obtainium://app/' + encodeURIComponent(JSON.stringify({url: 'https://github.com/ok/one'})))
        )
      );
      check(
        'an obtainium link is understood as the project inside it',
        /already listed/.test(obtainium.msg),
        JSON.stringify(obtainium)
      );

      const entered = JSON.parse(
        await evaluate(
          cdp,
          sessionId,
          `(async function () {
            document.getElementById("u").value = "no/apk";
            document.getElementById("u").dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true}));
            await new Promise((r) => setTimeout(r, 250));
            return JSON.stringify({cards: document.querySelectorAll("#list .card").length, text: document.getElementById("list").textContent});
          })()`
        )
      );
      check(
        'pressing Enter adds a project, and a release with no APK says so',
        /none has an APK file/.test(entered.text),
        JSON.stringify(entered)
      );

      const failing = JSON.parse(await evaluate(cdp, sessionId, addThrough('boom/five')));
      check(
        'a failing lookup reports the status it got',
        /GitHub returned 500/.test(failing.text),
        JSON.stringify(failing)
      );

      const itself = await evaluate(
        cdp,
        sessionId,
        `(async function () {
          const before = document.querySelectorAll("#list .card").length;
          document.getElementById("ex").click();
          await new Promise((r) => setTimeout(r, 300));
          const text = document.getElementById("list").textContent;
          return JSON.stringify({before, after: document.querySelectorAll("#list .card").length, text});
        })()`
      );
      const self = JSON.parse(itself);
      check(
        'the button that adds Unggun itself adds it once and looks it up',
        self.after === self.before + 1 && /unggun\.apk/.test(self.text),
        itself
      );

      const all = await evaluate(
        cdp,
        sessionId,
        `(async function () {
          document.getElementById("all").click();
          await new Promise((r) => setTimeout(r, 900));
          return JSON.stringify({cards: document.querySelectorAll("#list .card").length, left: document.getElementById("rl").textContent});
        })()`
      );
      const allState = JSON.parse(all);
      check(
        'check all walks every row',
        allState.cards > 1 && /Lookups left/.test(allState.left),
        all
      );

      const removed = await evaluate(
        cdp,
        sessionId,
        `(async function () {
          const before = document.querySelectorAll("#list .card").length;
          const button = [...document.querySelectorAll("#list .card:first-child button")].find((b) => b.textContent === "Remove");
          button.click();
          await new Promise((r) => setTimeout(r, 100));
          return JSON.stringify({before, after: document.querySelectorAll("#list .card").length});
        })()`
      );
      const removal = JSON.parse(removed);
      check(
        'removing a row takes it out of the list',
        removal.after === removal.before - 1,
        removed
      );
    },
  });
} finally {
  server.close();
}

for (const { name, ok, detail } of checks) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ' :: got ' + detail}`);
}

const totals = new Map();
for (const entry of result.scripts) {
  if (!entry.url) continue;
  let covered = 0;
  let total = 0;
  for (const fn of entry.functions) {
    for (const range of fn.ranges) {
      total += 1;
      if (range.count > 0) covered += 1;
    }
  }
  const previous = totals.get(entry.url) || { covered: 0, total: 0 };
  totals.set(entry.url, { covered: previous.covered + covered, total: previous.total + total });
}
const files = [...totals.entries()]
  .map(([url, counts]) => ({ url, ...counts }))
  .sort((a, b) => a.url.localeCompare(b.url));
const covered = files.reduce((n, f) => n + f.covered, 0);
const total = files.reduce((n, f) => n + f.total, 0);
console.log(`browser coverage (unggun): ${files.length} scripts, ranges ${covered}/${total}`);
for (const f of files) console.log(`  ${new URL(f.url).pathname} ${f.covered}/${f.total}`);
for (const error of result.consoleErrors) console.error(`page error: ${error}`);

process.exit(checks.every((c) => c.ok) ? 0 : 1);
