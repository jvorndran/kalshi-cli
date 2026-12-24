import assert from "node:assert/strict";
import test from "node:test";
import {runCli} from "../src/main.js";
import {COMMANDS, describeCommand} from "../src/commands.js";
import {renderYamlDocument} from "../src/yaml.js";

async function invoke(flags, command = "commands") {
  let stdout = "", stderr = "";
  const exitCode = await runCli([command, ...flags], {
    fetchImpl: async () => assert.fail("offline catalog paging cannot fetch"),
    stdout: {write(v) { stdout += v; }}, stderr: {write(v) { stderr += v; }}
  });
  return {exitCode, stdout, stderr};
}

test("catalog pages filtered and sorted details with explicit total and page counts", async () => {
  const definitions = COMMANDS.filter(c => c.path[0] === "historical").sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  for (const [offset, limit] of [[0, 1], [1, 2], [definitions.length, 3], [100000, 100]]) {
    const r = await invoke(["--group=historical", "--sort=name", `--offset=${offset}`, `--limit=${limit}`, "--details"]);
    const page = definitions.slice(offset, offset + limit);
    assert.equal(r.exitCode, 0, r.stderr); assert.equal(r.stderr, "");
    assert.equal(r.stdout, renderYamlDocument({schema_version: 1, command: "commands", details: true,
      filters: {group: "historical", sort: "name", offset, limit}, total_count: definitions.length,
      count: page.length, commands: page.map(describeCommand)}));
  }
  const combined = [];
  for (let offset = 0; offset < COMMANDS.length; offset += 3) {
    const r = await invoke([`--offset=${offset}`, "--limit=3"]);
    assert.equal(r.exitCode, 0, r.stderr);
    combined.push(...[...r.stdout.matchAll(/^  - command: (.+)$/gm)].map(m => m[1]));
  }
  assert.deepEqual(combined, COMMANDS.map(c => c.name));
  assert.match((await invoke(["--offset=1"])).stdout, new RegExp(`count: ${COMMANDS.length - 1}\\n`));
  assert.match((await invoke(["--limit=1"])).stdout, /\ncount: 1\n/);
  assert.match((await invoke(["--search=nonexistent", "--limit=1"])).stdout, /total_count: 0\ncount: 0\ncommands: \[\]/);
  assert.doesNotMatch((await invoke([])).stdout, /total_count:|filters:/);
});

test("catalog pagination is validated offline and isolated from request flags", async () => {
  for (const flags of [["--offset=-1"], ["--offset=1.5"], ["--offset=9007199254740992"],
    ["--limit=0"], ["--limit=101"], ["--limit=no"], ["--limit=1", "--limit=2"]]) {
    const r = await invoke(flags); assert.equal(r.exitCode, 2); assert.equal(r.stdout, "");
    assert.match(r.stderr, /error:/);
  }
  assert.equal((await invoke(["--offset=0"], "markets")).exitCode, 2);
  const help = (await invoke(["--help"])).stdout;
  assert.match(help, /--limit/); assert.match(help, /--offset/);
});
