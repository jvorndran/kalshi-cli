import assert from "node:assert/strict";
import test from "node:test";
import {runCli} from "../src/main.js";
import {COMMANDS, describeCommand} from "../src/commands.js";
import {renderYamlDocument} from "../src/yaml.js";

async function invoke(flags, command = "commands") {
  let stdout = "", stderr = "";
  const exitCode = await runCli([command, ...flags], {
    fetchImpl: async () => assert.fail("catalog sorting must stay offline"),
    stdout: {write(v) { stdout += v; }}, stderr: {write(v) { stderr += v; }}
  });
  return {exitCode, stdout, stderr};
}

test("catalog sort orders filtered rows and full details without changing definitions", async () => {
  const before = JSON.stringify(COMMANDS);
  for (const sort of ["installed", "name", "endpoint", "fewest-options", "most-options"]) {
    const selected = COMMANDS.filter(c => c.path[0] === "historical");
    const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
    if (sort === "name") selected.sort((a, b) => compare(a.name, b.name));
    if (sort === "endpoint") selected.sort((a, b) => compare(a.endpoint, b.endpoint));
    if (sort === "fewest-options") selected.sort((a, b) => a.options.length - b.options.length);
    if (sort === "most-options") selected.sort((a, b) => b.options.length - a.options.length);
    for (const details of [false, true]) {
      const r = await invoke(["--group=historical", `--sort=${sort}`, ...(details ? ["--details"] : [])]);
      assert.equal(r.exitCode, 0, r.stderr); assert.equal(r.stderr, "");
      assert.equal(r.stdout, renderYamlDocument({schema_version: 1, command: "commands",
        ...(details ? {details: true} : {}), filters: {group: "historical", sort},
        count: selected.length, commands: details ? selected.map(describeCommand) :
          selected.map(({name, summary, endpoint}) => ({command: name, summary, endpoint}))}));
    }
  }
  assert.equal(JSON.stringify(COMMANDS), before);
  const normal = await invoke([]), explicit = await invoke(["--sort=installed"]);
  assert.equal(explicit.stdout.replace("filters:\n  sort: installed\n", ""), normal.stdout);
  assert.match((await invoke(["--search=nonexistent", "--sort=name"])).stdout, /commands: \[\]/);
});

test("sort rejects invalid, duplicate and request flags offline and appears in help", async () => {
  for (const flags of [["--sort="], ["--sort=NAME"], ["--sort=random"], ["--sort=name", "--sort=endpoint"]]) {
    const r = await invoke(flags); assert.equal(r.exitCode, 2); assert.equal(r.stdout, "");
    assert.match(r.stderr, /error:/);
  }
  assert.equal((await invoke(["--sort=name"], "markets")).exitCode, 2);
  assert.match((await invoke(["--help"])).stdout, /--sort/);
});
