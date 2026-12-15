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

test("repeated-query discovery matches explicit encodings and composes in catalog order", async () => {
  for (const repeated of [true, false]) {
    const selected = COMMANDS.filter(c => c.options.some(f => Boolean(f.repeatedQuery) === repeated));
    assert.ok(selected.length > 0);
    const result = await invoke([`--option-repeated-query=${repeated}`]);
    assert.equal(result.exitCode, 0, result.stderr);
    assert.equal(result.stderr, "");
    assert.equal(result.stdout, renderYamlDocument({schema_version: 1, command: "commands",
      filters: {option_repeated_query: repeated}, count: selected.length,
      commands: selected.map(({name, summary, endpoint}) => ({command: name, summary, endpoint}))}));
  }
  const selected = COMMANDS.filter(c => c.path[0] === "milestones" &&
    c.options.some(f => f.flag === "milestone-ids" && f.repeatedQuery));
  assert.ok(selected.length > 0);
  const result = await invoke(["--group=milestones", "--option=milestone-ids", "--option-repeated-query", "--details"]);
  assert.equal(result.exitCode, 0, result.stderr);
  assert.equal(result.stdout, renderYamlDocument({schema_version: 1, command: "commands", details: true,
    filters: {group: "milestones", option: "milestone-ids", option_repeated_query: true},
    count: selected.length, commands: selected.map(describeCommand)}));
  assert.equal(commandCatalog({option: "limit", option_repeated_query: true}).count, 0);
  assert.ok(commandCatalog({option_repeated_query: false}).commands.every(c =>
    COMMANDS.find(d => d.name === c.command).options.length > 0));
});

test("repeated-query filter validates and stays catalog-only", async () => {
  for (const value of ["", "yes", "TRUE", "0"]) {
    const result = await invoke([`--option-repeated-query=${value}`]);
    assert.equal(result.exitCode, 2, value); assert.equal(result.stdout, "");
    assert.match(result.stderr, /error:/);
  }
  assert.equal((await invoke(["--option-repeated-query", "--no-option-repeated-query"])).exitCode, 2);
  assert.match((await invoke(["--help"])).stdout, /--option-repeated-query/);
  const negative = await invoke(["--no-option-repeated-query", "--option=limit"]);
  assert.equal(negative.exitCode, 0, negative.stderr);
  assert.match(negative.stdout, /option_repeated_query: false/);
  assert.equal((await invoke(["--option-repeated-query"], ["markets"])).exitCode, 2);
});
