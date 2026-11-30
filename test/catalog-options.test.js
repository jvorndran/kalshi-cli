import assert from "node:assert/strict";
import test from "node:test";
import {COMMANDS, commandCatalog, describeCommand} from "../src/commands.js";
import {runCli} from "../src/main.js";
import {renderYamlDocument} from "../src/yaml.js";

async function invoke(flags) {
  let stdout = "", stderr = "";
  const exitCode = await runCli(["commands", ...flags], {
    fetchImpl: async () => assert.fail("catalog must stay offline"),
    stdout: {write(value) { stdout += value; }},
    stderr: {write(value) { stderr += value; }}
  });
  return {exitCode, stdout, stderr};
}

test("option sets require every named option and preserve catalog order", async () => {
  const selected = COMMANDS.filter(({options}) => ["ticker", "start-ts", "end-ts"].every(
    flag => options.some(option => option.flag === flag)));
  assert.ok(selected.length > 0);
  const result = await invoke(["--options", " ticker, start-ts ,end-ts "]);
  assert.equal(result.exitCode, 0); assert.equal(result.stderr, "");
  assert.equal(result.stdout, renderYamlDocument({schema_version: 1, command: "commands",
    filters: {options: "ticker,start-ts,end-ts"}, count: selected.length,
    commands: selected.map(({name, summary, endpoint}) => ({command: name, summary, endpoint}))}));
  assert.deepEqual(await invoke(["--options=ticker,ticker"]), await invoke(["--options=ticker"]));
});

test("option sets compose with existing filters and detailed schemas", async () => {
  const definitions = COMMANDS.filter(({path, options}) => path[0] === "historical" &&
    ["ticker", "start-ts"].every(flag => options.some(field => field.flag === flag)));
  const result = await invoke(["--options=ticker,start-ts", "--group=historical", "--details"]);
  assert.equal(result.exitCode, 0);
  assert.equal(result.stdout, renderYamlDocument({schema_version: 1, command: "commands", details: true,
    filters: {group: "historical", options: "ticker,start-ts"}, count: definitions.length,
    commands: definitions.map(describeCommand)}));
  for (const extra of [["--exclude-option=ticker"], ["--group=exchange"], ["--option=cursor"]]) {
    const empty = await invoke(["--options=ticker,depth", ...extra]);
    assert.equal(empty.exitCode, 0); assert.match(empty.stdout, /count: 0\ncommands: \[\]/);
  }
  assert.equal(commandCatalog({options: "ticker,depth", option: "depth", option_type: "integer"}).count, 1);
});

test("option sets validate locally and remain catalog-only", async () => {
  for (const value of ["", " ", ",ticker", "ticker,", "ticker,,depth", "unknown", "Ticker", "--ticker",
    "ticker,unknown", Array(101).fill("ticker").join(",")]) {
    const result = await invoke([`--options=${value}`]);
    assert.equal(result.exitCode, 2, value); assert.equal(result.stdout, "");
    assert.match(result.stderr, /error:/);
  }
  assert.equal((await invoke(["--options=ticker", "--options=depth"])).exitCode, 2);
  assert.match((await invoke(["--help"])).stdout, /--options/);
  let stdout = "", stderr = "";
  const code = await runCli(["markets", "--options=ticker"], {
    fetchImpl: async () => assert.fail("invalid options must not fetch"),
    stdout: {write(value) { stdout += value; }}, stderr: {write(value) { stderr += value; }}
  });
  assert.equal(code, 2); assert.equal(stdout, ""); assert.match(stderr, /unknown_option/);
});
