import assert from "node:assert/strict";
import test from "node:test";
import {createHash} from "node:crypto";
import {runCli, MAX_OUTPUT_BYTES} from "../src/main.js";
import {COMMANDS, describeCommand, commandCatalog} from "../src/commands.js";

const offline = async () => assert.fail("offline commands must not fetch");
const now = () => new Date("2026-12-26T12:00:00Z");

async function invoke(argv, options = {}) {
  let stdout = "", stderr = "";
  const exitCode = await runCli(argv, {fetchImpl: offline, now, ...options,
    stdout: {write(value) { stdout += value; }}, stderr: {write(value) { stderr += value; }}});
  return {exitCode, stdout, stderr};
}

test("JSON output preserves raw provider number tokens and the complete response envelope", async () => {
  const raw = '{"markets":[{"id":9007199254740993,"price":0.12345678901234567890,"negative_zero":-0,"exponent":1e+400,"fixed":"1.2300","empty":[],"active":false}],"cursor":null,"unknown":{"text":"quote: \\\" and 雪","zero":0}}';
  let calls = 0;
  const result = await invoke(["markets", "--status=open", "--format=json"], {fetchImpl: async (url, init) => {
    calls += 1;
    assert.equal(url, "https://external-api.kalshi.com/trade-api/v2/markets?limit=10&status=open");
    assert.equal(init.method, "GET");
    assert.deepEqual(Object.keys(init.headers).sort(), ["accept", "user-agent"]);
    return new Response(raw);
  }});
  assert.equal(result.exitCode, 0, result.stderr);
  assert.equal(result.stderr, ""); assert.equal(calls, 1);
  assert.ok(result.stdout.endsWith(`"data":${raw}}\n`));
  const parsed = JSON.parse(result.stdout);
  assert.deepEqual({...parsed, data: undefined}, {
    provider: "kalshi", command: "markets", endpoint: "/markets", query: {limit: 10, status: "open"},
    source_url: "https://external-api.kalshi.com/trade-api/v2/markets?limit=10&status=open",
    requested_at: now().toISOString(), observed_at: now().toISOString(),
    response_sha256: `sha256:${createHash("sha256").update(raw).digest("hex")}`, count: 1, data: undefined
  });
});

test("JSON output supports offline discovery, detailed schemas and exact request plans", async () => {
  for (const [argv, expected] of [
    [["--format", "json", "commands", "--group=markets", "--limit=2"], commandCatalog({group: "markets", limit: 2})],
    [["commands", "--format=json", "--group=exchange", "--details"], commandCatalog({group: "exchange", details: true})],
    [["describe", "markets", "get", "--format=json"], describeCommand(COMMANDS.find(c => c.name === "markets get"))],
    [["plan", "milestones", "live", "batch", "--milestone-ids=A,B", "--include-player-stats=false", "--format=json"], {
      schema_version: 1, command: "plan", request: {command: "milestones live batch", method: "GET",
        endpoint: "/live_data/batch", query: {milestone_ids: ["A", "B"], include_player_stats: false},
        source_url: "https://external-api.kalshi.com/trade-api/v2/live_data/batch?milestone_ids=A&milestone_ids=B&include_player_stats=false"}
    }]
  ]) {
    const result = await invoke(argv);
    assert.equal(result.exitCode, 0, result.stderr); assert.equal(result.stderr, "");
    assert.equal(result.stdout, JSON.stringify(expected) + "\n");
  }
});

test("selected JSON format covers local and provider errors with empty stdout", async () => {
  for (const [argv, code] of [
    [["markets", "get"], "missing_required_option"],
    [["markets", "--url=https://example.com"], "unknown_option"],
    [["commands", "--limit=0"], "invalid_argument"],
    [["plan", "markets", "get", "--ticker=bad/ticker"], "invalid_argument"],
    [["does-not-exist"], "unknown_command"]
  ]) {
    const result = await invoke(["--format=json", ...argv]);
    assert.equal(result.exitCode, 2); assert.equal(result.stdout, "");
    assert.equal(JSON.parse(result.stderr).error.code, code);
    assert.equal(result.stderr.endsWith("\n"), true);
  }
  for (const [body, status, code] of [
    ['{"message":"Rate limited"}', 429, "kalshi_http_error"],
    ["not JSON", 200, "upstream_invalid_json"],
    ['{"markets":null}', 200, "upstream_shape_error"]
  ]) {
    const result = await invoke(["markets", "--format=json"], {fetchImpl: async () => new Response(body, {status})});
    assert.equal(result.exitCode, 1); assert.equal(result.stdout, "");
    assert.equal(JSON.parse(result.stderr).error.code, code);
  }
});

test("JSON output keeps successful output bounded and atomic", async () => {
  const result = await invoke(["markets", "--format=json"], {fetchImpl: async () =>
    new Response(JSON.stringify({markets: [], extra: "雪".repeat(MAX_OUTPUT_BYTES / 2)}))});
  assert.equal(result.exitCode, 1); assert.equal(result.stdout, "");
  assert.equal(JSON.parse(result.stderr).error.code, "output_too_large");
  assert.match(JSON.parse(result.stderr).error.message, /Formatted JSON output exceeds/);
  const catalog = await invoke(["commands", "--details", "--format=json"]);
  assert.equal(catalog.exitCode, 0, catalog.stderr);
  assert.deepEqual(JSON.parse(catalog.stdout), commandCatalog({details: true}));
  const plan = await invoke(["plan", "structured-targets", `--ids=${Array(400).fill("A".repeat(200)).join(",")}`, "--format=json"]);
  assert.equal(plan.exitCode, 1); assert.equal(plan.stdout, "");
  assert.equal(JSON.parse(plan.stderr).error.code, "output_too_large");
});

test("output format validation is local and preserves the selected error format", async () => {
  for (const argv of [["--format"], ["--format="], ["--format=JSON"], ["--format=toml"], ["--format", "--help"]]) {
    const result = await invoke(argv);
    assert.equal(result.exitCode, 2); assert.equal(result.stdout, "");
    assert.match(result.stderr, /code: (?:invalid_argument|missing_option_value)/);
  }
  const duplicate = await invoke(["--format=json", "commands", "--format=yaml"]);
  assert.equal(duplicate.exitCode, 2); assert.equal(duplicate.stdout, "");
  assert.equal(JSON.parse(duplicate.stderr).error.code, "duplicate_option");
  const unknown = await invoke(["markets", "--format=json", "--no-format"]);
  assert.equal(unknown.exitCode, 2); assert.equal(JSON.parse(unknown.stderr).error.code, "unknown_option");
});

test("YAML remains the default and help and version stay plain text", async () => {
  for (const argv of [["commands", "--limit=1"], ["describe", "markets", "get"], ["plan", "exchange", "status"]]) {
    const original = await invoke(argv);
    assert.equal(original.exitCode, 0, original.stderr);
    assert.deepEqual(await invoke([...argv, "--format=yaml"]), original);
  }
  for (const argv of [["--help"], ["markets", "--help"], ["commands", "--help"], ["plan", "--help"]]) {
    const result = await invoke([...argv, "--format=json"]);
    assert.equal(result.exitCode, 0, result.stderr);
    assert.match(result.stdout, /--format/);
    assert.throws(() => JSON.parse(result.stdout));
  }
  assert.deepEqual(await invoke(["--version", "--format=json"]), await invoke(["--version"]));
});
