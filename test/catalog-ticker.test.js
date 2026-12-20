import assert from "node:assert/strict";
import test from "node:test";
import {runCli} from "../src/main.js";
import {renderYamlDocument} from "../src/yaml.js";
import {COMMANDS, commandCatalog, describeCommand} from "../src/commands.js";

async function invoke(flags, path = ["commands"]) {
  let stdout = "", stderr = "";
  const exitCode = await runCli([...path, ...flags], {
    fetchImpl: async () => assert.fail("discovery must stay offline"),
    stdout: {write(v) { stdout += v; }}, stderr: {write(v) { stderr += v; }}
  });
  return {exitCode, stdout, stderr};
}

test("ticker-validation discovery matches explicit encodings and composes in catalog order", async () => {
  for (const repeated of [true, false]) {
    const selected = COMMANDS.filter(c => c.options.some(f => Boolean(f.ticker || f.csvTickers) === repeated));
    assert.ok(selected.length > 0);
    const result = await invoke([`--option-ticker=${repeated}`]);
    assert.equal(result.exitCode, 0, result.stderr);
    assert.equal(result.stderr, "");
    assert.equal(result.stdout, renderYamlDocument({schema_version: 1, command: "commands",
      filters: {option_ticker: repeated}, count: selected.length,
      commands: selected.map(({name, summary, endpoint}) => ({command: name, summary, endpoint}))}));
  }
  const selected = COMMANDS.filter(c => c.path[0] === "markets" &&
    c.options.some(f => f.flag === "tickers" && (f.ticker || f.csvTickers)));
  assert.ok(selected.length > 0);
  const result = await invoke(["--group=markets", "--option=tickers", "--option-ticker", "--details"]);
  assert.equal(result.exitCode, 0, result.stderr);
  assert.equal(result.stdout, renderYamlDocument({schema_version: 1, command: "commands", details: true,
    filters: {group: "markets", option: "tickers", option_ticker: true},
    count: selected.length, commands: selected.map(describeCommand)}));
  assert.equal(commandCatalog({option: "limit", option_ticker: true}).count, 0);
  assert.ok(commandCatalog({option_ticker: false}).commands.every(c =>
    COMMANDS.find(d => d.name === c.command).options.length > 0));
});

test("ticker-validation filter validates and stays catalog-only", async () => {
  for (const value of ["", "yes", "TRUE", "0"]) {
    const result = await invoke([`--option-ticker=${value}`]);
    assert.equal(result.exitCode, 2, value); assert.equal(result.stdout, "");
    assert.match(result.stderr, /error:/);
  }
  assert.equal((await invoke(["--option-ticker", "--no-option-ticker"])).exitCode, 2);
  assert.match((await invoke(["--help"])).stdout, /--option-ticker/);
  const negative = await invoke(["--no-option-ticker", "--option=limit"]);
  assert.equal(negative.exitCode, 0, negative.stderr);
  assert.match(negative.stdout, /option_ticker: false/);
  assert.equal((await invoke(["--option-ticker"], ["markets"])).exitCode, 2);
});
