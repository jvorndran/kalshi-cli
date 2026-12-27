import assert from "node:assert/strict";
import test from "node:test";
import {runCli} from "../src/main.js";
import {COMMANDS, describeCommand} from "../src/commands.js";

async function invoke(flags, path = ["commands"]) {
  let stdout = "", stderr = "";
  const exitCode = await runCli([...path, ...flags, "--format=json"], {
    fetchImpl: async () => assert.fail("field-scoped discovery must stay offline"),
    stdout: {write(v) { stdout += v; }}, stderr: {write(v) { stderr += v; }}
  });
  return {exitCode, stdout, stderr};
}

test("catalog search can target names, summaries or exact endpoint text", async () => {
  const name = await invoke(["--search=archived", "--search-field=name"]);
  assert.equal(name.exitCode, 0, name.stderr); assert.equal(JSON.parse(name.stdout).count, 0);
  const summary = await invoke(["--search=archived", "--search-field=summary"]);
  assert.equal(summary.exitCode, 0, summary.stderr);
  assert.ok(JSON.parse(summary.stdout).commands.some(c => c.command === "historical markets candlesticks"));
  for (const field of ["name", "summary", "endpoint", "all"]) {
    const r = await invoke(["--search=HISTORICAL", `--search-field=${field}`]);
    assert.equal(r.exitCode, 0, r.stderr); assert.equal(r.stderr, "");
    const selected = COMMANDS.filter(c => (field === "all" ? [c.name,c.summary,c.endpoint] : [c[field]])
      .some(value => value.toLowerCase().includes("historical")));
    const d = JSON.parse(r.stdout);
    assert.deepEqual(d.filters, {search: "HISTORICAL", search_field: field});
    assert.deepEqual(d.commands, selected.map(c => ({command: c.name, summary: c.summary, endpoint: c.endpoint})));
  }
  const endpoint = await invoke(["--search=/historical/", "--search-field=endpoint"]);
  assert.ok(JSON.parse(endpoint.stdout).count > 0);
  assert.equal(JSON.parse((await invoke(["--search=/historical/", "--search-field=name"])).stdout).count, 0);
  const defaultResult = JSON.parse((await invoke(["--search=historical"])).stdout);
  const explicitAll = JSON.parse((await invoke(["--search=historical", "--search-field=all"])).stdout);
  delete explicitAll.filters.search_field;
  assert.deepEqual(explicitAll, defaultResult);
});

test("field scope applies to literal exclusion and term modes before paging", async () => {
  const r = await invoke(["--search=historical markets", "--search-mode=all-terms", "--search-field=endpoint",
    "--exclude-search=candlesticks", "--sort=name", "--limit=1", "--details"]);
  assert.equal(r.exitCode, 0, r.stderr);
  const selected = COMMANDS.filter(c => c.endpoint.includes("historical") && c.endpoint.includes("markets") &&
    !c.endpoint.includes("candlesticks")).sort((a,b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  const d = JSON.parse(r.stdout);
  assert.ok(selected.length > 0); assert.equal(d.total_count, selected.length);
  assert.deepEqual(d.commands, selected.slice(0,1).map(describeCommand));
  const any = await invoke(["--search=archived nonexistent", "--search-mode=any-term", "--search-field=summary"]);
  assert.ok(JSON.parse(any.stdout).count > 0);
  const excluded = await invoke(["--exclude-search=archived", "--search-field=name"]);
  assert.equal(JSON.parse(excluded.stdout).count, COMMANDS.length);
  const scopeOnly = await invoke(["--search-field=endpoint"]);
  assert.equal(JSON.parse(scopeOnly.stdout).count, COMMANDS.length);
  assert.deepEqual(JSON.parse(scopeOnly.stdout).filters, {search_field: "endpoint"});
});

test("field scope rejects invalid inputs offline and remains catalog-only", async () => {
  for (const flags of [["--search-field="], ["--search-field=Name"], ["--search-field=options"],
    ["--search-field=name", "--search-field=summary"], ["--search-field"]]) {
    const r = await invoke(flags); assert.equal(r.exitCode, 2); assert.equal(r.stdout, "");
    assert.ok(JSON.parse(r.stderr).error.code);
  }
  assert.equal((await invoke(["--search-field=name"], ["markets"])).exitCode, 2);
  assert.match((await invoke(["--help"])).stdout, /--search-field/);
});
