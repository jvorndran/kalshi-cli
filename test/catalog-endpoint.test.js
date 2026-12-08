import assert from "node:assert/strict";
import test from "node:test";
import {COMMANDS, describeCommand} from "../src/commands.js";
import {runCli} from "../src/main.js";
import {renderYamlDocument} from "../src/yaml.js";

async function invoke(argv) {
  let stdout = "", stderr = "";
  const code = await runCli(argv, {
    fetchImpl: async () => assert.fail("endpoint discovery must stay offline"),
    stdout: {write(v) { stdout += v; }}, stderr: {write(v) { stderr += v; }}
  });
  return {code, stdout, stderr};
}

test("exact endpoint discovery separates live lists, details and historical routes", async () => {
  for (const endpoint of ["/markets", "/markets/{ticker}", "/historical/markets", "/exchange/status"]) {
    const selected = COMMANDS.filter(c => c.endpoint === endpoint);
    assert.ok(selected.length > 0);
    const r = await invoke(["commands", "--endpoint", endpoint]);
    assert.equal(r.code, 0, r.stderr); assert.equal(r.stderr, "");
    assert.equal(r.stdout, renderYamlDocument({schema_version: 1, command: "commands", filters: {endpoint},
      count: selected.length, commands: selected.map(({name, summary, endpoint}) => ({command: name, summary, endpoint}))}));
  }
  const endpoint = "/markets/{ticker}";
  const selected = COMMANDS.filter(c => c.endpoint === endpoint && c.path[0] === "markets");
  const r = await invoke(["commands", `--endpoint=${endpoint}`, "--group=markets", "--required-option=ticker", "--details"]);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, renderYamlDocument({schema_version: 1, command: "commands", details: true,
    filters: {endpoint, group: "markets", required_option: "ticker"}, count: selected.length, commands: selected.map(describeCommand)}));
  const empty = await invoke(["commands", "--endpoint=/markets", "--group=historical"]);
  assert.equal(empty.code, 0); assert.match(empty.stdout, /count: 0\ncommands: \[\]/);
});

test("endpoint discovery validates installed templates and never accepts request overrides", async () => {
  for (const endpoint of ["", "/Markets", "/markets/ACTUAL", "/markets/", "https://example.com/markets", "/unknown", "/markets?limit=1"]) {
    const r = await invoke(["commands", `--endpoint=${endpoint}`]);
    assert.equal(r.code, 2, endpoint); assert.equal(r.stdout, ""); assert.match(r.stderr, /invalid_argument/);
  }
  const duplicate = await invoke(["commands", "--endpoint=/markets", "--endpoint=/events"]);
  assert.equal(duplicate.code, 2); assert.match(duplicate.stderr, /duplicate_option/);
  const provider = await invoke(["markets", "--endpoint=/events"]);
  assert.equal(provider.code, 2); assert.equal(provider.stdout, ""); assert.match(provider.stderr, /unknown_option/);
  assert.match((await invoke(["commands", "--help"])).stdout, /--endpoint/);
});
