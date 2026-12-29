import assert from "node:assert/strict";
import test from "node:test";
import {runCli} from "../src/main.js";
import {commandCatalog, describeCommand, COMMANDS} from "../src/commands.js";

async function invoke(flags, path = ["commands"]) {
  let stdout = "", stderr = "";
  const exitCode = await runCli([...path, ...flags, "--format=json"], {
    fetchImpl: async () => assert.fail("catalog discovery must stay offline"),
    stdout: {write(v) { stdout += v; }}, stderr: {write(v) { stderr += v; }}
  });
  return {exitCode, stdout, stderr};
}

test("catalog excludes a literal phrase across names, summaries and endpoints", async () => {
  const r = await invoke(["--exclude-search=  ARCHIVED  "]);
  assert.equal(r.exitCode, 0, r.stderr); assert.equal(r.stderr, "");
  const d = JSON.parse(r.stdout);
  assert.deepEqual(d.filters, {exclude_search: "ARCHIVED"});
  assert.ok(d.count > 0 && d.count < COMMANDS.length);
  assert.ok(!d.commands.some(c => c.command === "historical markets candlesticks"));
  assert.ok(d.commands.some(c => c.command === "markets"));
  assert.deepEqual(d.commands, COMMANDS.filter(c => ![c.name, c.summary, c.endpoint]
    .some(s => s.toLowerCase().includes("archived")))
    .map(c => ({command: c.name, summary: c.summary, endpoint: c.endpoint})));
  for (const value of [".*", "does-not-exist"]) {
    const literal = await invoke([`--exclude-search=${value}`]);
    assert.equal(literal.exitCode, 0);
    assert.equal(JSON.parse(literal.stdout).count, COMMANDS.length);
  }
});

test("exclusion intersects positive modes and filters before sorting, paging and details", async () => {
  const r = await invoke(["--search=markets nonexistent", "--search-mode=any-term", "--exclude-search=historical",
    "--group=markets", "--sort=name", "--offset=1", "--limit=2", "--details"]);
  assert.equal(r.exitCode, 0, r.stderr);
  const d = JSON.parse(r.stdout);
  const selected = COMMANDS.filter(c => c.path[0] === "markets" &&
    ![c.name,c.summary,c.endpoint].some(s => s.toLowerCase().includes("historical")))
    .sort((a,b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  assert.equal(d.total_count, selected.length); assert.equal(d.count, 2);
  assert.deepEqual(d.commands, selected.slice(1,3).map(describeCommand));
  const empty = await invoke(["--search=markets", "--exclude-search=markets"]);
  assert.equal(JSON.parse(empty.stdout).count, 0);
  assert.equal(commandCatalog().filters, undefined);
});

test("exclusion validates locally, appears in help and stays catalog-only", async () => {
  for (const flags of [["--exclude-search="], ["--exclude-search=  "], ["--exclude-search=" + "x".repeat(201)],
    ["--exclude-search=a", "--exclude-search=b"], ["--exclude-search"]]) {
    const r = await invoke(flags); assert.equal(r.exitCode, 2); assert.equal(r.stdout, "");
    assert.ok(JSON.parse(r.stderr).error.code);
  }
  assert.equal((await invoke(["--exclude-search=archived"], ["markets"])).exitCode, 2);
  assert.match((await invoke(["--help"])).stdout, /--exclude-search/);
});
