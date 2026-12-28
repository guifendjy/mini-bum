import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { chromium, firefox, webkit } from "playwright-core";

const engines = new Map([["chrome", chromium], ["firefox", firefox], ["webkit", webkit]]);
const selected = process.argv.slice(2);
const server = spawn("python3", ["tests/serve.py"], {
  env: { ...process.env, MINIBUM_TEST_PORT: "0" },
  stdio: ["ignore", "pipe", "inherit"],
});
try {
  const lines = createInterface({ input: server.stdout });
  const { value } = await lines[Symbol.asyncIterator]().next();
  const origin = value?.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.ok(origin, "Test server did not start");
  for (const name of selected.length ? selected : engines.keys()) {
    assert.ok(engines.has(name), "Expected chrome, firefox or webkit");
    const browser = await engines.get(name).launch(name === "chrome" ? { channel: "chrome" } : {});
    try {
      console.log(name, browser.version());
      for (const suite of ["controllers", "lifecycle"]) {
        for (const variant of ["", "?bundles", "?bundles&min"]) {
          const page = await browser.newPage();
          const errors = [];
          page.on("pageerror", error => errors.push(error.message));
          await page.goto(origin + "/tests/" + suite + ".html" + variant);
          await page.waitForFunction(() => /^(PASS|FAIL)/.test(document.title));
          const results = (await page.locator("#results").innerText()).split("\n");
          console.log(suite + variant, results.at(-1));
          if (!(await page.title()).startsWith("PASS") || errors.length) {
            console.error(...errors, results.filter(line => !line.startsWith("PASS")).join("\n"));
            process.exitCode = 1;
          }
          await page.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  server.kill();
}
