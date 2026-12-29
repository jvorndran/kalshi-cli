import assert from "node:assert/strict";
import test from "node:test";
import {runCli} from "../src/main.js";
import {COMMANDS, describeCommand} from "../src/commands.js";
import {renderYamlDocument} from "../src/yaml.js";

async function invoke(flags, command = "commands") {
  let stdout = "", stderr = "";
  const exitCode = await runCli([command, ...flags], {
    fetchImpl: async () => assert.fail("offline depth filters cannot fetch"),
    stdout: {write(v) { stdout += v; }}, stderr: {write(v) { stderr += v; }}
  });
  return {exitCode, stdout, stderr};
}

test("catalog depth bounds use command path words, preserve order and compose before paging", async () => {
  for (const [minimum, maximum] of [[1, 1], [2, 2], [3, 3], [1, 2], [99, 100]]) {
    const definitions = COMMANDS.filter(c => c.path.length >= minimum && c.path.length <= maximum);
    const r = await invoke([`--min-path-depth=${minimum}`, `--max-path-depth=${maximum}`, "--format=json"]);
    assert.equal(r.exitCode, 0, r.stderr);
    const output = JSON.parse(r.stdout);
    assert.deepEqual(output.filters, {min_path_depth: minimum, max_path_depth: maximum});
    assert.deepEqual(output.commands.map(c => c.command), definitions.map(c => c.name));
    assert.equal(output.count, definitions.length);
    assert.equal(r.stderr, "");
  }
  const definitions = COMMANDS.filter(c => c.path[0] === "markets" && c.path.length >= 2)
    .sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  const r = await invoke(["--group=markets", "--min-path-depth=2", "--sort=name", "--offset=1", "--limit=2", "--details"]);
  assert.equal(r.exitCode, 0, r.stderr);
  assert.equal(r.stdout, renderYamlDocument({schema_version: 1, command: "commands", details: true,
    filters: {group: "markets", min_path_depth: 2, sort: "name", offset: 1, limit: 2},
    total_count: definitions.length, count: definitions.slice(1, 3).length,
    commands: definitions.slice(1, 3).map(describeCommand)}));
  const upper = await invoke(["--max-path-depth=1", "--format=json"]);
  assert.deepEqual(JSON.parse(upper.stdout).commands.map(c => c.command), COMMANDS.filter(c => c.path.length === 1).map(c => c.name));
  const plain = await invoke(["--format=json"]);
  assert.equal(JSON.parse(plain.stdout).filters, undefined);
});

test("depth rejects invalid or reversed bounds offline and stays catalog-only", async () => {
  for (const flags of [["--min-path-depth=0"], ["--max-path-depth=-1"], ["--min-path-depth=1.5"],
    ["--max-path-depth=9007199254740992"], ["--min-path-depth=2", "--max-path-depth=1"],
    ["--min-path-depth=1", "--min-path-depth=2"]]) {
    const r = await invoke(flags);
    assert.equal(r.exitCode, 2); assert.equal(r.stdout, ""); assert.match(r.stderr, /error:/);
  }
  assert.match((await invoke(["--min-path-depth=2", "--max-path-depth=1"])).stderr, /less than or equal/);
  assert.equal((await invoke(["--min-path-depth=1"], "markets")).exitCode, 2);
  const help = (await invoke(["--help"])).stdout;
  assert.match(help, /--min-path-depth/); assert.match(help, /--max-path-depth/);
});

test("depth composes with scoped exclusion and reversed paging", async () => {
  const expected = COMMANDS.filter(c => c.path[0] === "markets" && c.path.length === 2 && !c.name.includes("orderbook"))
    .sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0).reverse();
  const r = await invoke(["--group=markets", "--min-path-depth=2", "--max-path-depth=2",
    "--search-field=name", "--exclude-search=orderbook", "--sort=name", "--reverse", "--offset=1", "--limit=2", "--format=json"]);
  assert.equal(r.exitCode, 0, r.stderr);
  const output = JSON.parse(r.stdout);
  assert.equal(output.total_count, expected.length);
  assert.deepEqual(output.commands.map(c => c.command), expected.slice(1, 3).map(c => c.name));
  assert.equal(output.filters.reverse, true);
  assert.equal(output.filters.min_path_depth, 2);
  assert.equal(output.filters.max_path_depth, 2);
});
