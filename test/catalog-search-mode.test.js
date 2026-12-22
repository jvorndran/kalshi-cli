import assert from "node:assert/strict";
import test from "node:test";
import {runCli} from "../src/main.js";
import {COMMANDS, describeCommand} from "../src/commands.js";
import {renderYamlDocument} from "../src/yaml.js";

async function invoke(flags, path = ["commands"]) {
  let stdout = "", stderr = "";
  const exitCode = await runCli([...path, ...flags], {
    fetchImpl: async () => assert.fail("search must stay offline"),
    stdout: {write(v) { stdout += v; }}, stderr: {write(v) { stderr += v; }}
  });
  return {exitCode, stdout, stderr};
}

test("multi-term catalog search matches across fields and composes in stable order", async () => {
  for (const mode of ["all-terms", "any-term"]) {
    const terms = ["historical", "candlesticks"];
    const selected = COMMANDS.filter(c => {
      const text = [c.name, c.summary, c.endpoint].join(" ").toLowerCase();
      return mode === "all-terms" ? terms.every(t => text.includes(t)) : terms.some(t => text.includes(t));
    });
    assert.ok(selected.length > 0);
    const r = await invoke(["--search=historical  CANDLESTICKS", `--search-mode=${mode}`]);
    assert.equal(r.exitCode, 0, r.stderr); assert.equal(r.stderr, "");
    assert.equal(r.stdout, renderYamlDocument({schema_version: 1, command: "commands",
      filters: {search: "historical  CANDLESTICKS", search_mode: mode}, count: selected.length,
      commands: selected.map(({name, summary, endpoint}) => ({command: name, summary, endpoint}))}));
  }
  const selected = COMMANDS.filter(c => c.path[0] === "historical" &&
    [c.name, c.summary, c.endpoint].some(s => s.toLowerCase().includes("candlesticks")));
  const r = await invoke(["--search=candlesticks nonexistent", "--search-mode=any-term", "--group=historical", "--details"]);
  assert.equal(r.exitCode, 0, r.stderr);
  assert.equal(r.stdout, renderYamlDocument({schema_version: 1, command: "commands", details: true,
    filters: {group: "historical", search: "candlesticks nonexistent", search_mode: "any-term"},
    count: selected.length, commands: selected.map(describeCommand)}));
  assert.match((await invoke(["--search=.* nonexistent", "--search-mode=all-terms"])).stdout, /count: 0/);
  const crossField = await invoke(["--search=historical archived", "--search-mode=all-terms"]);
  assert.equal(crossField.exitCode, 0, crossField.stderr);
  assert.match(crossField.stdout, /command: historical markets candlesticks/);
  assert.doesNotMatch(crossField.stdout, /command: historical cutoff/);
  assert.match((await invoke(["--search=historical archived"])).stdout, /count: 0/);
  assert.match((await invoke(["--search-mode=any-term", "--max-options=0"])).stdout, /search_mode: any-term/);
  const normal = await invoke(["--search=historical candlesticks"]);
  const explicit = await invoke(["--search=historical candlesticks", "--search-mode=substring"]);
  assert.equal(explicit.stdout.replace("  search_mode: substring\n", ""), normal.stdout);
});

test("search modes validate locally and stay catalog-only", async () => {
  for (const mode of ["", "ALL", "all", "regex"]) {
    const r = await invoke([`--search-mode=${mode}`]);
    assert.equal(r.exitCode, 2, mode); assert.equal(r.stdout, ""); assert.match(r.stderr, /error:/);
  }
  assert.equal((await invoke(["--search-mode=any-term", "--search-mode=all-terms"])).exitCode, 2);
  assert.equal((await invoke(["--search-mode=any-term"], ["markets"])).exitCode, 2);
  assert.match((await invoke(["--help"])).stdout, /--search-mode/);
});
