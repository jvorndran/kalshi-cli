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

test("option requirement discovery distinguishes optional flags and scopes to one input", async () => {
  for (const value of [true, false]) {
    for (const option of [undefined, "ticker"]) {
      const selected = COMMANDS.filter(({options}) => options.some(field =>
        (option === undefined || field.flag === option) && (field.required === true) === value));
      assert.ok(selected.length > 0);
      const result = await invoke([`--option-required=${value}`, ...(option ? [`--option=${option}`] : [])]);
      assert.equal(result.exitCode, 0); assert.equal(result.stderr, "");
      assert.equal(result.stdout, renderYamlDocument({schema_version: 1, command: "commands",
        filters: {...(option ? {option} : {}), option_required: value}, count: selected.length,
        commands: selected.map(({name, summary, endpoint}) => ({command: name, summary, endpoint}))}));
      assert.ok(!selected.some(c => c.options.length === 0));
    }
  }
  assert.deepEqual(await invoke(["--option=ticker", "--no-option-required"]),
    await invoke(["--option=ticker", "--option-required=false"]));
  assert.deepEqual(commandCatalog({option: "ticker", option_required: true}).commands,
    commandCatalog({required_option: "ticker"}).commands);
  const result = await invoke(["--option=ticker", "--option-required", "--group=markets", "--details"]);
  const selected = COMMANDS.filter(({path, options}) => path[0] === "markets" &&
    options.some(f => f.flag === "ticker" && f.required === true));
  assert.ok(selected.length > 0);
  assert.equal(result.stdout, renderYamlDocument({schema_version: 1, command: "commands", details: true,
    filters: {group: "markets", option: "ticker", option_required: true}, count: selected.length,
    commands: selected.map(describeCommand)}));
  assert.equal(commandCatalog({option: "ticker", required_option: "ticker", option_required: false}).count, 0);
  assert.ok(commandCatalog({option_required: false}).commands.some(c => c.command === "series"));
});

test("option requirement filters validate offline and remain catalog-only", async () => {
  for (const [flags, code] of [[["--option-required=maybe"], "invalid_argument"],
    [["--option-required", "--no-option-required"], "duplicate_option"]]) {
    const result = await invoke(flags);
    assert.equal(result.exitCode, 2); assert.equal(result.stdout, "");
    assert.ok(result.stderr.includes(`code: ${code}`));
  }
  assert.match((await invoke(["--help"])).stdout, /--option-required/);
  let stdout = "", stderr = "";
  const code = await runCli(["markets", "--option-required"], {
    fetchImpl: async () => assert.fail("catalog flags must not fetch"),
    stdout: {write(v) { stdout += v; }}, stderr: {write(v) { stderr += v; }}
  });
  assert.equal(code, 2); assert.equal(stdout, ""); assert.match(stderr, /unknown_option/);
});

test("required-option counts distinguish input-free schemas from optional inputs offline", async () => {
  for (const [flags, minimum, maximum, filters] of [
    [["--max-required-options=0"], 0, 0, {max_required_options: 0}],
    [["--min-required-options=2"], 2, Infinity, {min_required_options: 2}],
    [["--min-required-options=1", "--max-required-options=1"], 1, 1, {min_required_options: 1, max_required_options: 1}],
    [["--min-required-options=1000"], 1000, Infinity, {min_required_options: 1000}]
  ]) {
    const selected = COMMANDS.filter(c => {
      const count = c.options.filter(field => field.required === true).length;
      return count >= minimum && count <= maximum;
    });
    const r = await invoke(flags);
    assert.equal(r.exitCode, 0); assert.equal(r.stderr, "");
    assert.equal(r.stdout, renderYamlDocument({schema_version: 1, command: "commands", filters,
      count: selected.length, commands: selected.map(({name, summary, endpoint}) => ({command: name, summary, endpoint}))}));
  }
  const zero = commandCatalog({max_required_options: 0}).commands.map(c => c.command);
  assert.ok(zero.includes("exchange status"));
  assert.ok(zero.includes("markets"));
  // Series has a conditional filter requirement, not an individually required flag.
  assert.ok(zero.includes("series"));
  assert.ok(!zero.includes("markets get"));
});

test("required-option counts compose with all-option bounds and validate before any request", async () => {
  const selected = COMMANDS.filter(c => c.path[0] === "historical" && c.options.length <= 4 &&
    c.options.filter(field => field.required === true).length === 1 && c.options.some(f => f.flag === "ticker"));
  assert.ok(selected.length > 0);
  const r = await invoke(["--group=historical", "--option=ticker", "--max-options=4",
    "--min-required-options=1", "--max-required-options=1", "--details"]);
  assert.equal(r.exitCode, 0); assert.equal(r.stderr, "");
  assert.equal(r.stdout, renderYamlDocument({schema_version: 1, command: "commands", details: true,
    filters: {group: "historical", option: "ticker", max_options: 4, min_required_options: 1, max_required_options: 1},
    count: selected.length, commands: selected.map(describeCommand)}));
  for (const flags of [["--min-required-options=2", "--max-required-options=1"],
    ["--min-required-options=-1"], ["--max-required-options=0.5"], ["--min-required-options=NaN"],
    ["--max-required-options=9007199254740992"], ["--min-required-options="],
    ["--max-required-options=0", "--max-required-options=1"]]) {
    const invalid = await invoke(flags);
    assert.equal(invalid.exitCode, 2); assert.equal(invalid.stdout, ""); assert.match(invalid.stderr, /error:/);
  }
  assert.match((await invoke(["--help"])).stdout, /--min-required-options/);
  assert.match((await invoke(["--help"])).stdout, /--max-required-options/);
  let stdout = "", stderr = "";
  const code = await runCli(["markets", "--max-required-options=0"], {
    fetchImpl: async () => assert.fail("catalog flags must not reach a provider request"),
    stdout: {write(v) { stdout += v; }}, stderr: {write(v) { stderr += v; }}
  });
  assert.equal(code, 2); assert.equal(stdout, ""); assert.match(stderr, /unknown_option/);
});

test("option-count bounds discover simple and complex commands offline", async () => {
  for (const [flags, minimum, maximum] of [
    [["--max-options=0"], 0, 0], [["--min-options=5"], 5, Infinity],
    [["--min-options=2", "--max-options=4"], 2, 4], [["--min-options=1000"], 1000, Infinity]
  ]) {
    const selected = COMMANDS.filter(c => c.options.length >= minimum && c.options.length <= maximum);
    const r = await invoke(flags);
    assert.equal(r.exitCode, 0); assert.equal(r.stderr, "");
    const filters = {...(minimum === 0 ? {} : {min_options: minimum}),
      ...(maximum === Infinity ? {} : {max_options: maximum})};
    assert.equal(r.stdout, renderYamlDocument({schema_version: 1, command: "commands", filters,
      count: selected.length, commands: selected.map(({name, summary, endpoint}) => ({command: name, summary, endpoint}))}));
  }
  const selected = COMMANDS.filter(c => c.path[0] === "historical" && c.options.length >= 1 && c.options.length <= 4 &&
    c.options.some(f => f.flag === "ticker"));
  assert.ok(selected.length > 0);
  const r = await invoke(["--group=historical", "--option=ticker", "--min-options=1", "--max-options=4", "--details"]);
  assert.equal(r.exitCode, 0); assert.equal(r.stderr, "");
  assert.equal(r.stdout, renderYamlDocument({schema_version: 1, command: "commands", details: true,
    filters: {group: "historical", option: "ticker", min_options: 1, max_options: 4},
    count: selected.length, commands: selected.map(describeCommand)}));
});

test("option counts validate before fetching and stay catalog-only", async () => {
  for (const flags of [["--min-options=3", "--max-options=2"], ["--min-options=-1"], ["--max-options=1.5"],
    ["--min-options=NaN"], ["--max-options=9007199254740992"], ["--min-options="], ["--max-options=0", "--max-options=1"]]) {
    const r = await invoke(flags); assert.equal(r.exitCode, 2); assert.equal(r.stdout, ""); assert.match(r.stderr, /error:/);
  }
  assert.match((await invoke(["--help"])).stdout, /--min-options/);
  assert.match((await invoke(["--help"])).stdout, /--max-options/);
  const r = await invoke(["--min-options=0", "--max-options=0"]);
  assert.equal(r.exitCode, 0); assert.match(r.stdout, /min_options: 0\n  max_options: 0/);
  let stdout = "", stderr = "";
  const code = await runCli(["markets", "--max-options=0"], {
    fetchImpl: async () => assert.fail("invalid provider flags must not fetch"),
    stdout: {write(v) { stdout += v; }}, stderr: {write(v) { stderr += v; }}
  });
  assert.equal(code, 2); assert.equal(stdout, ""); assert.match(stderr, /unknown_option/);
});

test("default discovery distinguishes explicit defaults from optional inputs", async () => {
  const result = await invoke(["--option=limit", "--option-default"]);
  const expected = COMMANDS.filter(({options}) => options.some(field => field.flag === "limit" && field.defaultValue !== undefined));
  assert.ok(expected.length > 0);
  assert.equal(result.exitCode, 0); assert.equal(result.stderr, "");
  assert.equal(result.stdout, renderYamlDocument({schema_version: 1, command: "commands",
    filters: {option: "limit", option_default: true}, count: expected.length,
    commands: expected.map(({name, summary, endpoint}) => ({command: name, summary, endpoint}))}));
  assert.deepEqual(await invoke(["--option=limit", "--no-option-default"]),
    await invoke(["--option=limit", "--option-default=false"]));
  assert.equal(commandCatalog({option: "ticker", option_default: true}).count, 0);
  assert.ok(commandCatalog({option: "ticker", option_default: false}).count > 0);
  for (const value of [true, false]) {
    const catalog = commandCatalog({option_default: value});
    assert.ok(catalog.count > 0);
    assert.ok(!catalog.commands.some(row => row.command === "exchange status"));
    assert.deepEqual(catalog.commands.map(row => row.command), COMMANDS.filter(({options}) =>
      options.some(field => (field.defaultValue !== undefined) === value)).map(row => row.name));
  }
});

test("default discovery composes with detailed catalog and validates without requests", async () => {
  const selected = COMMANDS.filter(({path, options}) => path[0] === "historical" &&
    options.some(field => field.flag === "limit" && field.defaultValue !== undefined));
  assert.ok(selected.length > 0);
  const result = await invoke(["--group=historical", "--option=limit", "--option-default", "--details"]);
  assert.equal(result.exitCode, 0); assert.equal(result.stderr, "");
  assert.equal(result.stdout, renderYamlDocument({schema_version: 1, command: "commands", details: true,
    filters: {group: "historical", option: "limit", option_default: true}, count: selected.length,
    commands: selected.map(describeCommand)}));
  for (const [flags, code] of [[["--option-default=maybe"], "invalid_argument"],
    [["--option-default", "--no-option-default"], "duplicate_option"]]) {
    const invalid = await invoke(flags);
    assert.equal(invalid.exitCode, 2); assert.equal(invalid.stdout, ""); assert.ok(invalid.stderr.includes(`code: ${code}`));
  }
});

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

test("any-option discovery returns a stable union and composes with all-option filters", async () => {
  const selected = COMMANDS.filter(({options}) => options.some(field => ["ticker", "event-ticker"].includes(field.flag)));
  assert.ok(selected.length > commandCatalog({option: "ticker"}).count);
  const result = await invoke(["--any-options= ticker, event-ticker ,ticker"]);
  assert.equal(result.exitCode, 0); assert.equal(result.stderr, "");
  assert.equal(result.stdout, renderYamlDocument({schema_version: 1, command: "commands",
    filters: {any_options: "ticker,event-ticker"}, count: selected.length,
    commands: selected.map(({name, summary, endpoint}) => ({command: name, summary, endpoint}))}));
  const scoped = selected.filter(({path, options}) => path[0] === "historical" &&
    options.some(f => f.flag === "cursor") && !options.some(f => f.flag === "start-ts"));
  assert.ok(scoped.length > 0);
  const detailed = await invoke(["--any-options=ticker,event-ticker", "--options=cursor", "--group=historical", "--exclude-option=start-ts", "--details"]);
  assert.equal(detailed.exitCode, 0); assert.equal(detailed.stderr, "");
  assert.equal(detailed.stdout, renderYamlDocument({schema_version: 1, command: "commands", details: true,
    filters: {group: "historical", options: "cursor", any_options: "ticker,event-ticker", exclude_option: "start-ts"},
    count: scoped.length, commands: scoped.map(describeCommand)}));
  assert.equal(commandCatalog({any_options: "ticker,depth", option: "depth", option_type: "integer"}).count, 1);
});

test("any-option sets validate offline and never reach provider commands", async () => {
  for (const value of ["", " ", ",ticker", "ticker,", "ticker,,depth", "unknown", "Ticker", "--ticker", "ticker,unknown", Array(101).fill("ticker").join(",")]) {
    const result = await invoke([`--any-options=${value}`]);
    assert.equal(result.exitCode, 2, value); assert.equal(result.stdout, ""); assert.match(result.stderr, /error:/);
  }
  const duplicate = await invoke(["--any-options=ticker", "--any-options=depth"]);
  assert.equal(duplicate.exitCode, 2); assert.match(duplicate.stderr, /duplicate_option/);
  assert.match((await invoke(["--help"])).stdout, /--any-options/);
  let stdout = "", stderr = "";
  const code = await runCli(["markets", "--any-options=ticker"], {
    fetchImpl: async () => assert.fail("invalid options must not fetch"),
    stdout: {write(v) { stdout += v; }}, stderr: {write(v) { stderr += v; }}
  });
  assert.equal(code, 2); assert.equal(stdout, ""); assert.match(stderr, /unknown_option/);
});

test("excluded option sets omit every listed flag and compose with positive sets offline", async () => {
  const selected = COMMANDS.filter(({options}) => !options.some(f => ["ticker", "event-ticker"].includes(f.flag)));
  assert.ok(selected.some(c => c.options.length === 0));
  assert.ok(selected.length < COMMANDS.length);
  const result = await invoke(["--exclude-options= ticker, event-ticker ,ticker"]);
  assert.equal(result.exitCode, 0); assert.equal(result.stderr, "");
  assert.equal(result.stdout, renderYamlDocument({schema_version: 1, command: "commands",
    filters: {exclude_options: "ticker,event-ticker"}, count: selected.length,
    commands: selected.map(({name, summary, endpoint}) => ({command: name, summary, endpoint}))}));
  const scoped = selected.filter(({path, options}) => path[0] === "collections" && options.some(f => f.flag === "limit"));
  assert.ok(scoped.length > 0);
  const detailed = await invoke(["--exclude-options=ticker,event-ticker", "--any-options=limit,depth", "--options=limit", "--group=collections", "--details"]);
  assert.equal(detailed.exitCode, 0, detailed.stderr);
  assert.equal(detailed.stdout, renderYamlDocument({schema_version: 1, command: "commands", details: true,
    filters: {group: "collections", options: "limit", any_options: "limit,depth", exclude_options: "ticker,event-ticker"},
    count: scoped.length, commands: scoped.map(describeCommand)}));
  assert.equal(commandCatalog({exclude_options: "ticker", option: "ticker"}).count, 0);
  assert.deepEqual(commandCatalog({exclude_options: "ticker"}).commands, commandCatalog({exclude_option: "ticker"}).commands);
  assert.deepEqual(commandCatalog({exclude_options: "ticker", exclude_option: "event-ticker"}).commands, selected.map(({name, summary, endpoint}) => ({command: name, summary, endpoint})));
});

test("excluded option sets reject invalid values and provider usage before fetching", async () => {
  for (const value of ["", " ", ",ticker", "ticker,", "ticker,,depth", "unknown", "Ticker", "--ticker", "ticker,unknown", Array(101).fill("ticker").join(",")]) {
    const r = await invoke([`--exclude-options=${value}`]);
    assert.equal(r.exitCode, 2, value); assert.equal(r.stdout, ""); assert.match(r.stderr, /error:/);
  }
  const duplicate = await invoke(["--exclude-options=ticker", "--exclude-options=depth"]);
  assert.equal(duplicate.exitCode, 2); assert.match(duplicate.stderr, /duplicate_option/);
  assert.match((await invoke(["--help"])).stdout, /--exclude-options/);
  let stdout = "", stderr = "";
  const code = await runCli(["markets", "--exclude-options=ticker"], {
    fetchImpl: async () => assert.fail("must not fetch"),
    stdout: {write(v) { stdout += v; }}, stderr: {write(v) { stderr += v; }}
  });
  assert.equal(code, 2); assert.equal(stdout, ""); assert.match(stderr, /unknown_option/);
});
