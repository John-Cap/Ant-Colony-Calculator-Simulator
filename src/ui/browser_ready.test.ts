import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

test("the page can load the simulator: every module it needs exists and none needs Node", () => {
  const seen = new Set<string>();
  const visit = (url: URL) => {
    if (seen.has(url.href)) return;
    seen.add(url.href);
    assert.ok(existsSync(url), `missing ${url}`);
    for (const m of readFileSync(url, "utf8").matchAll(/^\s*(?:import\s+(?:[^"';]*?\sfrom\s+)?|export\s+[^"';=]*?\sfrom\s+)["']([^"']+)["']/gm)) {
      assert.match(m[1]!, /^\.{1,2}\/.*\.js$/, `${url} imports ${m[1]}`);
      visit(new URL(m[1]!, url));
    }
  };
  const page = readFileSync(new URL("../../src/ui/index.html", import.meta.url), "utf8");
  const wanted = [...page.matchAll(/from "\/lib\/([^"]+)"/g)].map(m => m[1]!);
  assert.ok(wanted.length >= 4);
  for (const w of wanted) visit(new URL(`../${w}`, import.meta.url));
  assert.ok(seen.size > 12);
});
