import assert from "node:assert/strict";
import test from "node:test";
import {runCli} from "../src/main.js";
import {COMMANDS} from "../src/commands.js";

async function invoke(flags, command = "commands") {
  let stdout = "", stderr = "";
  const exitCode = await runCli([command, ...flags], {
    fetchImpl: async () => assert.fail("catalog reversal must stay offline"),
    stdout: {write(value) { stdout += value; }},
    stderr: {write(value) { stderr += value; }}
  });
  return {exitCode, stdout, stderr};
}

test("reverse orders all catalog sorts before paging, including details and ties", async () => {
  const before = JSON.stringify(COMMANDS);
  for (const sort of ["installed", "name", "endpoint", "fewest-options", "most-options"]) {
    for (const details of [false, true]) {
      const flags = ["--format=json", "--group=historical", `--sort=${sort}`,
        ...(details ? ["--details"] : [])];
      const normal = await invoke(flags);
      assert.equal(normal.exitCode, 0, normal.stderr);
      const original = JSON.parse(normal.stdout);
      assert.ok(original.count > 2);
      const result = await invoke([...flags, "--reverse", "--offset=1", "--limit=2"]);
      assert.equal(result.exitCode, 0, result.stderr);
      assert.equal(result.stderr, "");
      const output = JSON.parse(result.stdout);
      assert.deepEqual(output.commands, original.commands.toReversed().slice(1, 3));
      assert.equal(output.total_count, original.count);
      assert.equal(output.count, 2);
      assert.deepEqual(output.filters, {group: "historical", sort, reverse: true, offset: 1, limit: 2});
    }
  }
  assert.equal(JSON.stringify(COMMANDS), before);
});

test("reverse supports YAML, false, empty matches and offsets past the end", async () => {
  const normal = await invoke(["--group=historical"]);
  const disabled = await invoke(["--group=historical", "--no-reverse"]);
  assert.equal(disabled.exitCode, 0, disabled.stderr);
  assert.equal(disabled.stdout.replace("  reverse: false\n", ""), normal.stdout);
  const first = await invoke(["--format=json", "--reverse", "--limit=1"]);
  assert.equal(first.exitCode, 0, first.stderr);
  assert.equal(JSON.parse(first.stdout).commands[0].command, COMMANDS.at(-1).name);
  const yaml = await invoke(["--search=nonexistent", "--reverse"]);
  assert.equal(yaml.exitCode, 0, yaml.stderr);
  assert.match(yaml.stdout, /reverse: true/);
  assert.match(yaml.stdout, /commands: \[\]/);
  const past = await invoke(["--format=json", "--reverse", "--offset=1000"]);
  assert.equal(past.exitCode, 0, past.stderr);
  assert.deepEqual(JSON.parse(past.stdout).commands, []);
  assert.equal(JSON.parse(past.stdout).total_count, COMMANDS.length);
});

test("reverse validates offline and is catalog-only", async () => {
  for (const flags of [["--reverse=maybe"], ["--reverse", "--no-reverse"]]) {
    const result = await invoke(flags);
    assert.equal(result.exitCode, 2); assert.equal(result.stdout, "");
    assert.match(result.stderr, /error:/);
  }
  assert.equal((await invoke(["--reverse"], "markets")).exitCode, 2);
  assert.match((await invoke(["--help"])).stdout, /--reverse/);
});
