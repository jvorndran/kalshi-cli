import assert from "node:assert/strict";
import test from "node:test";
import {runCli} from "../src/main.js";
import {COMMANDS, describeCommand} from "../src/commands.js";
import {renderYamlDocument} from "../src/yaml.js";

async function invoke(flags, path = ["commands"]) {
  let stdout = "", stderr = "";
  const exitCode = await runCli([...path, ...flags], {
    fetchImpl: async () => assert.fail("notes discovery must stay offline"),
    stdout: {write(v) { stdout += v; }}, stderr: {write(v) { stderr += v; }}
  });
  return {exitCode, stdout, stderr};
}

test("notes search finds installed guidance literally and ignores case", async () => {
  const before = JSON.stringify(COMMANDS);
  const r = await invoke(["--notes-search", "  SUPPLY ONE OF  ", "--format=json"]);
  assert.equal(r.exitCode, 0, r.stderr); assert.equal(r.stderr, "");
  const d = JSON.parse(r.stdout);
  assert.deepEqual(d.filters, {notes_search: "SUPPLY ONE OF"});
  assert.deepEqual(d.commands.map(c => c.command), ["series"]);
  assert.deepEqual(d.commands, COMMANDS.filter(c => c.name === "series")
    .map(({name, summary, endpoint}) => ({command: name, summary, endpoint})));
  assert.equal(d.count, 1);
  for (const needle of [".*", "weather", "written. Supply", "no matching installed note"]) {
    const empty = await invoke([`--notes-search=${needle}`, "--format=json"]);
    assert.equal(empty.exitCode, 0, empty.stderr);
    assert.deepEqual(JSON.parse(empty.stdout).commands, []);
    assert.equal(JSON.parse(empty.stdout).count, 0);
  }
  assert.equal(JSON.stringify(COMMANDS), before);
});

test("notes filter intersects text and schema filters before sort, reverse, paging and details", async () => {
  const r = await invoke(["--notes-search=cached or delayed", "--groups=events,milestones",
    "--search=live", "--search-field=name", "--option=event-ticker", "--details", "--sort=name",
    "--reverse", "--offset=0", "--limit=1", "--format=json"]);
  assert.equal(r.exitCode, 0, r.stderr);
  const d = JSON.parse(r.stdout);
  assert.deepEqual(d.commands, [describeCommand(COMMANDS.find(c => c.name === "events live"))]);
  assert.equal(d.total_count, 1); assert.equal(d.count, 1);
  assert.equal(d.filters.notes_search, "cached or delayed");
  const page = await invoke(["--notes-search=cached or delayed", "--sort=name", "--reverse",
    "--offset=1", "--limit=1", "--format=json"]);
  assert.equal(page.exitCode, 0, page.stderr);
  const pd = JSON.parse(page.stdout);
  assert.equal(pd.total_count, 4); assert.equal(pd.count, 1);
  assert.equal(pd.commands[0].command, "milestones live");
  const contradiction = await invoke(["--notes-search=Supply one of", "--group=markets", "--format=json"]);
  assert.equal(contradiction.exitCode, 0, contradiction.stderr);
  assert.equal(JSON.parse(contradiction.stdout).count, 0);
  const pastEnd = await invoke(["--notes-search=Supply one of", "--offset=1", "--format=json"]);
  assert.equal(pastEnd.exitCode, 0, pastEnd.stderr);
  assert.equal(JSON.parse(pastEnd.stdout).total_count, 1);
  assert.deepEqual(JSON.parse(pastEnd.stdout).commands, []);
});

test("notes search preserves YAML schema and rejects invalid or request-only uses offline", async () => {
  const yaml = await invoke(["--notes-search=Supply one of"]);
  assert.equal(yaml.exitCode, 0, yaml.stderr);
  assert.equal(yaml.stdout, renderYamlDocument({schema_version: 1, command: "commands",
    filters: {notes_search: "Supply one of"}, count: 1, commands: COMMANDS.filter(c => c.name === "series")
      .map(({name, summary, endpoint}) => ({command: name, summary, endpoint}))}));
  for (const flags of [["--notes-search="], ["--notes-search", "   "], ["--notes-search"],
    ["--notes-search=a", "--notes-search=b"], [`--notes-search=${"a".repeat(201)}`],
    ["--notes-search=embedded\ncontrol"]]) {
    const r = await invoke([...flags, "--format=json"]);
    assert.equal(r.exitCode, 2); assert.equal(r.stdout, "");
    assert.ok(JSON.parse(r.stderr).error.code);
  }
  assert.equal((await invoke(["--notes-search=history"], ["markets"])).exitCode, 2);
  assert.match((await invoke(["--help"])).stdout, /--notes-search/);
});
