import assert from "node:assert/strict";
import test from "node:test";
import {runCli} from "../src/main.js";
import {renderYamlDocument} from "../src/yaml.js";
import {COMMANDS, commandCatalog, describeCommand} from "../src/commands.js";

async function invoke(flags, path = ["commands"]) {
  let stdout = "", stderr = "";
  const exitCode = await runCli([...path, ...flags], {
    fetchImpl: async () => assert.fail("parameter discovery must stay offline"),
    stdout: {write(v) { stdout += v; }}, stderr: {write(v) { stderr += v; }}
  });
  return {exitCode, stdout, stderr};
}

test("provider parameter discovery finds exact query and path names in catalog order", async () => {
  for (const parameter of ["event_ticker", "ticker", "limit"]) {
    const selected = COMMANDS.filter(c => c.options.some(f => (f.pathName ?? f.query) === parameter));
    assert.ok(selected.length > 0);
    const result = await invoke([`--option-parameter=${parameter}`]);
    assert.equal(result.exitCode, 0, result.stderr);
    assert.equal(result.stderr, "");
    assert.equal(result.stdout, renderYamlDocument({schema_version: 1, command: "commands",
      filters: {option_parameter: parameter}, count: selected.length,
      commands: selected.map(({name, summary, endpoint}) => ({command: name, summary, endpoint}))}));
  }
  const scoped = COMMANDS.filter(c => c.path[0] === "events" &&
    c.options.some(f => f.flag === "event-ticker" && (f.pathName ?? f.query) === "ticker"));
  assert.ok(scoped.length > 0);
  const result = await invoke(["--group=events", "--option=event-ticker", "--option-parameter=ticker", "--details"]);
  assert.equal(result.exitCode, 0, result.stderr);
  assert.equal(result.stdout, renderYamlDocument({schema_version: 1, command: "commands", details: true,
    filters: {group: "events", option: "event-ticker", option_parameter: "ticker"},
    count: scoped.length, commands: scoped.map(describeCommand)}));
  assert.equal(commandCatalog({option: "depth", option_parameter: "ticker"}).count, 0);
});

test("parameter names validate exactly and remain catalog-only", async () => {
  for (const value of ["", "unknown", "EVENT_TICKER", "event-ticker", "tick"]) {
    const result = await invoke([`--option-parameter=${value}`]);
    assert.equal(result.exitCode, 2, value); assert.equal(result.stdout, "");
    assert.match(result.stderr, /error:/);
  }
  assert.equal((await invoke(["--option-parameter=ticker", "--option-parameter=limit"])).exitCode, 2);
  assert.match((await invoke(["--help"])).stdout, /--option-parameter/);
  const result = await invoke(["--option-parameter=ticker"], ["markets"]);
  assert.equal(result.exitCode, 2); assert.equal(result.stdout, "");
  assert.match(result.stderr, /unknown_option/);
});
