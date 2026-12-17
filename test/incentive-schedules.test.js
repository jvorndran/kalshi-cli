import assert from "node:assert/strict";
import test from "node:test";
import {runCli, MAX_OUTPUT_BYTES} from "../src/main.js";
import {renderYamlDocument} from "../src/yaml.js";

async function invoke(argv, fetchImpl = async () => assert.fail("must stay offline")) {
  let stdout = "", stderr = "";
  const exitCode = await runCli(argv, {
    fetchImpl,
    stdout: {write(value) { stdout += value; }},
    stderr: {write(value) { stderr += value; }}
  });
  return {exitCode, stdout, stderr};
}

const response = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: {"content-type": "application/json"}
});

test("incentive schedules preserve recurring terms in one unauthenticated query-free GET", async () => {
  const body = {schedules: [
    {series_ticker: "SERIES", event_ticker: "", incentive_type: "liquidity",
      reward: 123456, window_days: 0, discount_factor_bps: null,
      target_size_fp: "10.00000000000000000001", ends: null,
      all_markets: false, posted_ts: "2026-12-17T00:00:00Z", future: {zero: 0}},
    {series_ticker: "OTHER", event_ticker: "EVENT", incentive_type: "volume",
      reward: 0, window_days: 7, all_markets: true, description: "Terms"}
  ], future: [null, false, ""]};
  let calls = 0;
  const result = await invoke(["incentives", "schedules"], async (url, init) => {
    calls += 1;
    assert.equal(url, "https://external-api.kalshi.com/trade-api/v2/incentive_schedules");
    assert.equal(init.method, "GET");
    assert.equal(init.credentials, "omit");
    assert.equal(init.redirect, "error");
    assert.deepEqual(Object.keys(init.headers).sort(), ["accept", "user-agent"]);
    assert.equal(init.body, undefined);
    return response(body);
  });
  assert.equal(calls, 1);
  assert.equal(result.exitCode, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.match(result.stdout, /command: incentives schedules\nendpoint: \/incentive_schedules\nquery: \{\}/);
  assert.match(result.stdout, /count: 2\n/);
  assert.ok(result.stdout.endsWith(renderYamlDocument({data: body})));
});

test("incentive schedule discovery, description, help and planning work offline", async () => {
  const plan = await invoke(["plan", "incentives", "schedules"]);
  assert.equal(plan.exitCode, 0, plan.stderr);
  assert.match(plan.stdout, /method: GET\n  endpoint: \/incentive_schedules\n  query: \{\}/);
  const description = await invoke(["describe", "incentives", "schedules"]);
  assert.equal(description.exitCode, 0, description.stderr);
  assert.match(description.stdout, /result_key: schedules\nresult_type: array\n/);
  assert.match(description.stdout, /options: \[\]/);
  const catalog = await invoke(["commands", "--endpoint=/incentive_schedules", "--details"]);
  assert.equal(catalog.exitCode, 0, catalog.stderr);
  assert.match(catalog.stdout, /count: 1\ncommands:\n  - schema_version: 1\n    command: incentives schedules\n/);
  for (const argv of [["--help"], ["incentives", "schedules", "--help"]]) {
    const help = await invoke(argv);
    assert.equal(help.exitCode, 0, help.stderr);
    assert.match(help.stdout, /incentives schedules/);
  }
  const help = await invoke(["incentives", "schedules", "--help"]);
  assert.match(help.stdout, /anticipated.*all_markets.*true/);
  assert.match(help.stdout, /centi-cents/);
});

test("incentive schedules reject parent program flags and unsafe request controls before fetching", async () => {
  for (const flag of ["--limit=1", "--cursor=next", "--status=active", "--type=volume",
    "--incentive-description=terms", "--all", "--api-key=unused", "--url=https://example.com", "--method=POST"]) {
    const result = await invoke(["incentives", "schedules", flag]);
    assert.equal(result.exitCode, 2, flag);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /code: unknown_option/);
  }
});

test("incentive schedules accept empty results and fail atomically on malformed or failed responses", async () => {
  const empty = await invoke(["incentives", "schedules"], async () => response({schedules: []}));
  assert.equal(empty.exitCode, 0, empty.stderr);
  assert.match(empty.stdout, /count: 0\ndata:\n  schedules: \[\]\n$/);
  for (const body of [{}, {schedules: null}, {schedules: {}}, {schedules: "wrong"}]) {
    const result = await invoke(["incentives", "schedules"], async () => response(body));
    assert.equal(result.exitCode, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /code: upstream_shape_error/);
  }
  let calls = 0;
  const failed = await invoke(["incentives", "schedules"], async () => {
    calls += 1;
    return response({error: {message: "Unavailable"}}, 500);
  });
  assert.equal(calls, 1);
  assert.equal(failed.exitCode, 1);
  assert.equal(failed.stdout, "");
  assert.match(failed.stderr, /code: kalshi_http_error\n/);
  assert.match(failed.stderr, /  status: 500\n/);
});

test("incentive schedules preserve lossless reward integers and reject oversized output atomically", async () => {
  const largeInteger = await invoke(["incentives", "schedules"], async () => new Response(
    '{"schedules":[{"reward":9007199254740993,"target_size_fp":"0.00000000000000001"}]}',
    {headers: {"content-type": "application/json"}}
  ));
  assert.equal(largeInteger.exitCode, 0, largeInteger.stderr);
  assert.match(largeInteger.stdout, /reward: 9007199254740993\n/);
  const large = await invoke(["incentives", "schedules"], async () => response({
    schedules: [{description: "x".repeat(MAX_OUTPUT_BYTES)}]
  }));
  assert.equal(large.exitCode, 1);
  assert.equal(large.stdout, "");
  assert.match(large.stderr, /code: output_too_large/);
  assert.match(large.stderr, /unpaginated/);
  assert.doesNotMatch(large.stderr, /smaller --limit/);
});
