import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import test from "node:test";

import {parseArguments} from "../src/args.js";
import {COMMANDS, SERIES_MAX_RESPONSE_BYTES} from "../src/commands.js";
import {executeRequest} from "../src/execute.js";
import {MAX_OUTPUT_BYTES, runCli} from "../src/main.js";
import {buildRequest, BASE_URL} from "../src/request.js";
import {VERSION} from "../src/version.js";
import {parseLosslessJson, renderYamlDocument} from "../src/yaml.js";

test("flight availability preserves provider configuration with one public GET", async () => {
  const body = {enabled: true, covers: ["cancelled", "delayed", "either"],
    delay_bases: ["departure", "arrival"], delay_step_minutes: 30, max_delay_minutes: 360,
    max_days_ahead: 180, min_lead_minutes: 120, departure_countries: ["US", "CA"],
    future: {nullable: null, fixed_point: "0.12345678901234567890", zero: 0}};
  const parsed = parseArguments(["flights", "availability"]);
  let calls = 0;
  const result = await executeRequest(parsed.definition, buildRequest(parsed.definition, parsed.values), {
    fetchImpl: async (url, init) => {
      calls += 1;
      assert.equal(url, `${BASE_URL}/flight_disruption_markets/availability`);
      assert.equal(init.method, "GET");
      assert.equal(init.credentials, "omit");
      assert.equal(init.redirect, "error");
      assert.deepEqual(Object.keys(init.headers).sort(), ["accept", "user-agent"]);
      assert.equal(init.body, undefined);
      return jsonResponse(body);
    }
  });
  assert.equal(calls, 1);
  assert.equal(result.count, 1);
  assert.deepEqual(result.query, {});
  assert.deepEqual(result.data, body);
  const output = await invoke(["flights", "availability"], {fetchImpl: async () => jsonResponse(body)});
  assert.equal(output.exitCode, 0, output.stderr);
  assert.ok(output.stdout.endsWith(renderYamlDocument({data: body})));
});

test("flight availability plans offline, describes its contract and rejects request flags", async () => {
  const offline = {fetchImpl: async () => assert.fail("must stay offline")};
  const plan = await invoke(["plan", "flights", "availability"], offline);
  assert.equal(plan.exitCode, 0, plan.stderr);
  assert.match(plan.stdout, /endpoint: \/flight_disruption_markets\/availability\n/);
  assert.match(plan.stdout, /query: \{\}/);
  assert.match(plan.stdout, /source_url: https:\/\/external-api.kalshi.com\/trade-api\/v2\/flight_disruption_markets\/availability\n/);
  const description = await invoke(["describe", "flights", "availability"], offline);
  assert.equal(description.exitCode, 0, description.stderr);
  assert.match(description.stdout, /result_key: enabled\nresult_type: boolean\n/);
  assert.match(description.stdout, /options: \[\]/);
  const catalog = await invoke(["commands", "--group", "flights"], offline);
  assert.equal(catalog.exitCode, 0, catalog.stderr);
  assert.match(catalog.stdout, /count: 1\ncommands:\n  - command: flights availability\n/);
  const help = await invoke(["flights", "availability", "--help"], offline);
  assert.equal(help.exitCode, 0);
  assert.match(help.stdout, /Existing markets are unaffected/);
  for (const flag of ["--limit=10", "--cursor=next", "--country=US", "--carrier=AA", "--cover=delayed",
    "--all", "--api-key=unused", "--url=https://example.com", "--method=POST"]) {
    const invalid = await invoke(["flights", "availability", flag], offline);
    assert.equal(invalid.exitCode, 2, flag);
    assert.equal(invalid.stdout, "");
    assert.equal(yamlErrorCode(invalid.stderr), "unknown_option");
  }
});

test("flight availability keeps disabled and unrestricted-country configurations intact", async () => {
  const body = {enabled: false, covers: [], delay_bases: [], delay_step_minutes: 0,
    max_delay_minutes: 0, max_days_ahead: 0, min_lead_minutes: 0, departure_countries: []};
  const result = await invoke(["flights", "availability"], {fetchImpl: async () => jsonResponse(body)});
  assert.equal(result.exitCode, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.match(result.stdout, /count: 1\n/);
  assert.ok(result.stdout.endsWith(renderYamlDocument({data: body})));
});

test("flight availability fails atomically on invalid shapes, upstream errors and oversized output", async () => {
  for (const body of [{}, {enabled: null}, {enabled: "false"}, {enabled: []}]) {
    const invalid = await invoke(["flights", "availability"], {fetchImpl: async () => jsonResponse(body)});
    assert.equal(invalid.exitCode, 1);
    assert.equal(invalid.stdout, "");
    assert.equal(yamlErrorCode(invalid.stderr), "upstream_shape_error");
  }
  for (const status of [401, 429, 500]) {
    let calls = 0;
    const failed = await invoke(["flights", "availability"], {fetchImpl: async () => {
      calls += 1;
      return jsonResponse({message: "Unavailable"}, {status});
    }});
    assert.equal(calls, 1);
    assert.equal(failed.exitCode, 1);
    assert.equal(failed.stdout, "");
    assert.equal(yamlErrorCode(failed.stderr), "kalshi_http_error");
  }
  const large = await invoke(["flights", "availability"], {
    fetchImpl: async () => jsonResponse({enabled: true, future: "x".repeat(MAX_OUTPUT_BYTES)})
  });
  assert.equal(large.exitCode, 1);
  assert.equal(large.stdout, "");
  assert.equal(yamlErrorCode(large.stderr), "output_too_large");
  assert.match(large.stderr, /Flight availability has no narrowing options/);
  assert.doesNotMatch(large.stderr, /smaller --limit/);
});

test("catalog discovers public commands by an exact supported option offline", async () => {
  const options = {fetchImpl: async () => assert.fail("catalog must not fetch")};
  for (const flag of [...new Set(COMMANDS.flatMap(({options}) => options.map(({flag}) => flag)))]) {
    const result = await invoke(["commands", "--option", flag], options);
    assert.equal(result.exitCode, 0, flag);
    assert.equal(result.stderr, "");
    const expected = COMMANDS.filter(({options}) => options.some((option) => option.flag === flag));
    assert.deepEqual(Array.from(result.stdout.matchAll(/^  - command: (.+)$/gm), ([, name]) => name),
      expected.map(({name}) => name));
    assert.match(result.stdout, new RegExp(`count: ${expected.length}\\n`));
    assert.match(result.stdout, new RegExp(`  option: ${flag}\\n`));
  }
});

test("catalog option discovery composes with group and literal search", async () => {
  const options = {fetchImpl: async () => assert.fail("catalog must not fetch")};
  const result = await invoke(["commands", "--group", "historical", "--search", " CANDLESTICKS ", "--option= period-interval "], options);
  assert.equal(result.exitCode, 0);
  assert.equal(result.stderr, "");
  assert.match(result.stdout, /filters:\n  group: historical\n  search: CANDLESTICKS\n  option: period-interval\n/);
  assert.match(result.stdout, /count: 1\ncommands:\n  - command: historical markets candlesticks\n/);
  const empty = await invoke(["commands", "--group", "exchange", "--option", "cursor"], options);
  assert.equal(empty.exitCode, 0);
  assert.match(empty.stdout, /count: 0\ncommands: \[\]/);
  assert.match((await invoke(["commands", "--help"], options)).stdout, /--option <value>/);
});

test("catalog rejects malformed or unknown option names before fetching", async () => {
  for (const flags of [["--option"], ["--option", " "], ["--option", "Ticker"],
    ["--option", "api-key"], ["--option", "--ticker"], ["--option", "tick"],
    ["--option", "ticker", "--option", "cursor"]]) {
    const result = await invoke(["commands", ...flags], {fetchImpl: async () => assert.fail("must not fetch")});
    assert.equal(result.exitCode, 2, flags.join(" "));
    assert.equal(result.stdout, "");
    assert.notEqual(result.stderr, "");
  }
});

test("plan validates a public request offline and emits its exact defaulted URL", async () => {
  const argv = ["plan", "markets", "--event-ticker", "EVENT", "--status", "open"];
  const options = {fetchImpl: async () => assert.fail("planning must not fetch")};
  const result = await invoke(argv, options);
  assert.equal(result.exitCode, 0);
  assert.equal(result.stderr, "");
  assert.equal(result.stdout, [
    "schema_version: 1", "command: plan", "request:", "  command: markets", "  method: GET",
    "  endpoint: /markets", "  query:", "    limit: 10", "    event_ticker: EVENT", "    status: open",
    "  source_url: https://external-api.kalshi.com/trade-api/v2/markets?limit=10&event_ticker=EVENT&status=open", ""
  ].join("\n"));
  assert.equal((await invoke(argv, options)).stdout, result.stdout);
  assert.doesNotMatch(result.stdout, /observed_at|requested_at|response_sha256|provider:|data:/);
});

test("plan resolves paths and repeated query values while preserving explicit false", async () => {
  const options = {fetchImpl: async () => assert.fail("planning must not fetch")};
  const path = await invoke(["plan", "markets", "get", "--ticker", "MARKET-A"], options);
  assert.equal(path.exitCode, 0);
  assert.equal(yamlScalar(path.stdout, "endpoint", 2), "/markets/MARKET-A");
  assert.match(path.stdout, /  query: \{\}/);
  const batch = await invoke(["plan", "milestones", "live", "batch", "--milestone-ids", " A, B ",
    "--include-player-stats", "false"], options);
  assert.equal(batch.exitCode, 0);
  assert.equal(yamlScalar(batch.stdout, "source_url", 2),
    `${BASE_URL}/live_data/batch?milestone_ids=A&milestone_ids=B&include_player_stats=false`);
  assert.match(batch.stdout, /milestone_ids:\n      - A\n      - B/);
  assert.match(batch.stdout, /include_player_stats: false/);
});

test("plan applies the same local validation and atomic error streams as execution", async () => {
  const invalid = [
    ["markets", "get"], ["series"], ["weather", "--city", "miami"],
    ["markets", "--min-updated-ts", "20", "--max-updated-ts", "10"],
    ["markets", "--min-updated-ts", "1", "--status", "open"],
    ["markets", "--limit", "1001"], ["markets", "--limit", "1", "--limit", "2"],
    ["markets", "--url", "https://example.com"], ["markets", "--api-key", "unused"],
    ["markets", "get", "--ticker", "../bad"], ["orders"], ["commands"], ["plan", "markets"]
  ];
  const options = {fetchImpl: async () => assert.fail("invalid input must not fetch")};
  for (const argv of invalid) {
    const planned = await invoke(["plan", ...argv], options);
    assert.equal(planned.exitCode, 2, argv.join(" "));
    assert.equal(planned.stdout, "");
    if (!["commands", "plan"].includes(argv[0])) {
      assert.equal(planned.stderr, (await invoke(argv, options)).stderr);
    }
  }
});

test("plan provides offline usage and command help without requesting required values", async () => {
  const options = {fetchImpl: async () => assert.fail("help must not fetch")};
  for (const argv of [["plan"], ["plan", "--help"]]) {
    const result = await invoke(argv, options);
    assert.equal(result.exitCode, 0);
    assert.equal(result.stderr, "");
    assert.match(result.stdout, /Usage: kalshi plan <command> \[options\]/);
  }
  const help = await invoke(["plan", "markets", "get", "--help"], options);
  assert.equal(help.exitCode, 0);
  assert.match(help.stdout, /Usage: kalshi plan markets get \[options\]/);
  assert.match(help.stdout, /--ticker/);
  assert.match((await invoke(["--help"], options)).stdout, /plan <command>/);
  assert.equal((await invoke(["plan", "--help", "extra"], options)).exitCode, 2);
});

test("plan enforces the formatted output cap before writing stdout", async () => {
  const result = await invoke(["plan", "incentives", "--incentive-description", "x".repeat(MAX_OUTPUT_BYTES)], {
    fetchImpl: async () => assert.fail("planning must not fetch")
  });
  assert.equal(result.exitCode, 1);
  assert.equal(result.stdout, "");
  assert.equal(yamlErrorCode(result.stderr), "output_too_large");
});

test("commands lists the installed public routes as deterministic YAML without fetching", async () => {
  const fetchImpl = async () => assert.fail("command catalog must not fetch");
  const result = await invoke(["commands"], {fetchImpl});
  assert.equal(result.exitCode, 0);
  assert.equal(result.stderr, "");
  assert.match(result.stdout, /^schema_version: 1\ncommand: commands\n/);
  assert.match(result.stdout, new RegExp(`count: ${COMMANDS.length}\\n`));
  assert.deepEqual(Array.from(result.stdout.matchAll(/^  - command: (.+)$/gm), ([, name]) => name),
    COMMANDS.map(({name}) => name));
  assert.match(result.stdout, /endpoint: \/markets\/\{ticker\}\/orderbook\n/);
  assert.equal((await invoke(["commands"], {fetchImpl})).stdout, result.stdout);
});

test("commands has offline help and rejects request arguments", async () => {
  const fetchImpl = async () => assert.fail("command catalog must not fetch");
  const help = await invoke(["commands", "--help"], {fetchImpl});
  assert.equal(help.exitCode, 0);
  assert.match(help.stdout, /Usage: kalshi commands/);
  assert.match((await invoke(["--help"], {fetchImpl})).stdout, /^  commands +List/m);
  for (const args of [["commands", "markets"], ["commands", "--cursor", "next"], ["commands", "--help", "extra"]]) {
    const result = await invoke(args, {fetchImpl});
    assert.equal(result.exitCode, 2);
    assert.equal(result.stdout, "");
    assert.equal(yamlErrorCode(result.stderr), args[1] === "--cursor" ? "unknown_option" : "unexpected_argument");
  }
});

test("commands filters an exact root group and composes a case-insensitive search", async () => {
  const options = {fetchImpl: async () => assert.fail("catalog filtering must not fetch")};
  const group = await invoke(["commands", "--group", "historical"], options);
  assert.equal(group.exitCode, 0);
  assert.equal(group.stderr, "");
  assert.deepEqual(Array.from(group.stdout.matchAll(/^  - command: (.+)$/gm), ([, name]) => name),
    ["historical cutoff", "historical markets", "historical markets get", "historical markets candlesticks", "historical trades"]);
  assert.match(group.stdout, /filters:\n  group: historical\ncount: 5\n/);
  const combined = await invoke(["commands", "--search= CANDLESTICKS ", "--group=historical"], options);
  assert.equal(combined.exitCode, 0);
  assert.equal(combined.stderr, "");
  assert.match(combined.stdout, /filters:\n  group: historical\n  search: CANDLESTICKS\ncount: 1\n/);
  assert.deepEqual(Array.from(combined.stdout.matchAll(/^  - command: (.+)$/gm), ([, name]) => name),
    ["historical markets candlesticks"]);
  assert.equal((await invoke(["commands", "--group", "historical", "--search", "CANDLESTICKS"], options)).stdout, combined.stdout);
});

test("commands searches names, summaries and endpoint templates as literal text", async () => {
  const options = {fetchImpl: async () => assert.fail("catalog search must not fetch")};
  for (const [query, expected] of [
    ["ORDERBOOK", ["markets orderbook", "markets orderbooks"]],
    ["archived", ["historical markets", "historical markets get", "historical markets candlesticks", "historical trades"]],
    ["/live_data/weather", ["weather", "weather calibrations"]]
  ]) {
    const result = await invoke(["commands", "--search", query], options);
    assert.equal(result.exitCode, 0, result.stderr);
    assert.equal(result.stderr, "");
    assert.deepEqual(Array.from(result.stdout.matchAll(/^  - command: (.+)$/gm), ([, name]) => name), expected);
    assert.match(result.stdout, new RegExp(`count: ${expected.length}\\n`));
  }
  const empty = await invoke(["commands", "--group", "historical", "--search", ".*"], options);
  assert.equal(empty.exitCode, 0);
  assert.equal(empty.stderr, "");
  assert.equal(empty.stdout, "schema_version: 1\ncommand: commands\nfilters:\n  group: historical\n  search: .*\ncount: 0\ncommands: []\n");
});

test("commands rejects malformed local filters atomically without fetching", async () => {
  const options = {fetchImpl: async () => assert.fail("invalid catalog input must not fetch")};
  for (const [args, code] of [
    [["--group", "orders"], "invalid_argument"],
    [["--group", "markets get"], "invalid_argument"],
    [["--search", "   "], "invalid_argument"],
    [["--search", "a\nb"], "invalid_argument"],
    [["--search", "x".repeat(201)], "invalid_argument"],
    [["--search"], "missing_option_value"],
    [["--group"], "missing_option_value"],
    [["--search=a", "--search=b"], "duplicate_option"],
    [["--group", "markets", "--group", "historical"], "duplicate_option"],
    [["--cursor", "next"], "unknown_option"],
    [["--no-search"], "invalid_argument"],
    [["markets"], "unexpected_argument"]
  ]) {
    const result = await invoke(["commands", ...args], options);
    assert.equal(result.exitCode, 2, args.join(" "));
    assert.equal(result.stdout, "");
    assert.equal(yamlErrorCode(result.stderr), code);
  }
  const help = await invoke(["commands", "--help"], options);
  assert.match(help.stdout, /--group <value>/);
  assert.match(help.stdout, /--group <value>.*historical/);
  assert.match(help.stdout, /--search <value>/);
});

test("describe exposes command metadata offline without requiring request arguments", async () => {
  const result = await invoke(["describe", "markets", "candlesticks"], {
    fetchImpl: async () => assert.fail("description must not fetch")
  });
  assert.equal(result.exitCode, 0);
  assert.equal(result.stderr, "");
  assert.match(result.stdout, /schema_version: 1\n/);
  assert.match(result.stdout, /command: markets candlesticks\n/);
  assert.match(result.stdout, /method: GET\n/);
  assert.match(result.stdout, /endpoint: \/series\/\{series_ticker\}\/markets\/\{ticker\}\/candlesticks\n/);
  assert.match(result.stdout, /flag: "--period-interval"/);
  assert.match(result.stdout, /required: true/);
  assert.match(result.stdout, /choices:\n\s+- 1\n\s+- 60\n\s+- 1440/);
  assert.match(result.stdout, /location: path/);
  assert.equal(result.stdout.endsWith("\n\n"), false);
  assert.equal(result.stdout, (await invoke(["describe", "markets", "candlesticks"])).stdout);
});

test("describe supports every allowed route and reports list and CSV bounds", async () => {
  for (const definition of COMMANDS) {
    const result = await invoke(["describe", ...definition.path], {
      fetchImpl: async () => assert.fail("description must not fetch")
    });
    assert.equal(result.exitCode, 0, definition.name);
    assert.match(result.stdout, new RegExp(`command: ${definition.name}\\n`));
  }
  const list = await invoke(["describe", "markets"]);
  assert.match(list.stdout, /default: 10/);
  assert.match(list.stdout, /maximum: 1000/);
  assert.match(list.stdout, /minimum: 0/);
  const batch = await invoke(["describe", "milestones", "live", "batch"]);
  assert.match(batch.stdout, /comma_separated: true/);
  assert.match(batch.stdout, /maximum_items: 100/);
  assert.match(batch.stdout, /repeated_query: true/);
});

test("describe rejects unknown commands, extra path segments and request options", async () => {
  for (const argv of [["describe"], ["describe", "orders"], ["describe", "markets", "extra"],
    ["describe", "markets", "--limit", "1"], ["describe", "markets", "--api-key", "unused"]]) {
    const result = await invoke(argv, {fetchImpl: async () => assert.fail("must not fetch")});
    assert.equal(result.exitCode, 2);
    assert.equal(result.stdout, "");
  }
  assert.match((await invoke(["--help"])).stdout, /describe <command>/);
});

test("market metadata update windows map exactly and preserve provider data", async () => {
  const argv = ["markets", "--min-updated-ts", "0", "--max-updated-ts", "100",
    "--series-ticker", "SERIES", "--mve-filter", "exclude", "--cursor", "next+/="];
  const parsed = parseArguments(argv);
  const request = buildRequest(parsed.definition, parsed.values);
  assert.deepEqual(request.query, {limit: 10, cursor: "next+/=", series_ticker: "SERIES",
    min_updated_ts: 0, max_updated_ts: 100, mve_filter: "exclude"});
  const body = {markets: [{ticker: "Z", last_updated_ts: null, price: "0.1200", future: false},
    {ticker: "A", last_updated_ts: "unchanged"}], cursor: "more", unknown: null};
  let calls = 0;
  const result = await executeRequest(parsed.definition, request, {fetchImpl: async (url, init) => {
    calls += 1;
    assert.equal(new URL(url).searchParams.get("max_updated_ts"), "100");
    assert.equal(init.method, "GET");
    assert.equal(init.credentials, "omit");
    return jsonResponse(body);
  }});
  assert.equal(calls, 1);
  assert.equal(result.count, 2);
  assert.deepEqual(result.data, body);
});

test("market update upper bounds support standalone and equal windows", async () => {
  for (const flags of [["--max-updated-ts", "0"],
    ["--min-updated-ts", "100", "--max-updated-ts", "100"],
    ["--max-updated-ts", "100", "--mve-filter", "exclude"]]) {
    const parsed = parseArguments(["markets", ...flags]);
    assert.equal(buildRequest(parsed.definition, parsed.values).query.max_updated_ts, Number(flags[1]));
    const result = await invoke(["markets", ...flags], {fetchImpl: async () => jsonResponse({markets: [], cursor: ""})});
    assert.equal(result.exitCode, 0);
    assert.match(result.stdout, /count: 0/);
  }
  const help = await invoke(["markets", "--help"]);
  assert.match(help.stdout, /--max-updated-ts/);
  assert.match(help.stdout, /non-trading/);
});

test("either market update bound enforces the provider compatibility rules", async () => {
  for (const updateFlag of ["--min-updated-ts", "--max-updated-ts"]) {
    for (const flags of [["--status", "open"], ["--tickers", "MARKET"],
      ["--event-ticker", "EVENT"], ["--min-created-ts", "0"], ["--max-close-ts", "100"],
      ["--min-settled-ts", "0"], ["--mve-filter", "only"], ["--series-ticker", "SERIES"]]) {
      const result = await invoke(["markets", updateFlag, "100", ...flags], {
        fetchImpl: async () => assert.fail("invalid filters must not fetch")
      });
      assert.equal(result.exitCode, 2, [updateFlag, ...flags].join(" "));
      assert.equal(result.stdout, "");
      assert.equal(yamlErrorCode(result.stderr), "invalid_query");
    }
  }
});

test("invalid metadata update windows fail locally", async () => {
  for (const flags of [["--min-updated-ts", "101", "--max-updated-ts", "100"],
    ["--max-updated-ts", "-1"], ["--max-updated-ts", "1.5"],
    ["--max-updated-ts", "9007199254740992"], ["--max-updated-ts", "NaN"]]) {
    const result = await invoke(["markets", ...flags], {fetchImpl: async () => assert.fail("must not fetch")});
    assert.equal(result.exitCode, 2);
    assert.equal(result.stdout, "");
  }
});

test("weather calibrations preserve the complete configuration timeline and Celsius offsets", async () => {
  const argv = ["weather", "calibrations", "--city", "miami"];
  const parsed = parseArguments(argv);
  const request = buildRequest(parsed.definition, parsed.values);
  assert.deepEqual(request.query, {});
  const body = {city: "miami", units: "celsius", calibrations: [
    {config_version: "v1", effective_at_ms: 0, city_reference_c: -0.123456789,
      stations: [{station_id: "KMIA1M", weight: 0, offset_c: 0, update_note: null}]},
    {config_version: "v2", effective_at_ms: 60000, city_reference_c: 0,
      stations: [], unknown: false}
  ], future: null};
  let calls = 0;
  const result = await executeRequest(parsed.definition, request, {fetchImpl: async (url, init) => {
    calls += 1;
    assert.equal(new URL(url).pathname, "/trade-api/v2/live_data/weather/miami/calibrations");
    assert.equal(new URL(url).search, "");
    assert.equal(init.method, "GET");
    assert.equal(init.credentials, "omit");
    assert.deepEqual(Object.keys(init.headers).sort(), ["accept", "user-agent"]);
    return jsonResponse(body);
  }});
  assert.equal(calls, 1);
  assert.equal(result.count, 2);
  assert.deepEqual(result.data, body);
  const empty = await invoke(argv, {fetchImpl: async () => jsonResponse({city: "miami", units: "celsius", calibrations: []})});
  assert.equal(empty.exitCode, 0);
  assert.match(empty.stdout, /count: 0/);
});

test("weather calibration input, payload, and provider failures remain atomic", async () => {
  for (const flags of [[], ["--city", "../bad"], ["--city", " "],
    ["--city", "miami", "--last-sec", "60"], ["--city", "miami", "--detailed"],
    ["--city", "miami", "--cursor", "next"], ["--city", "miami", "--api-key", "unused"]]) {
    const result = await invoke(["weather", "calibrations", ...flags], {fetchImpl: async () => assert.fail("must not fetch")});
    assert.equal(result.exitCode, 2);
    assert.equal(result.stdout, "");
  }
  const argv = ["weather", "calibrations", "--city", "miami"];
  for (const body of [{}, {calibrations: null}, {calibrations: {}}, null]) {
    const result = await invoke(argv, {fetchImpl: async () => jsonResponse(body)});
    assert.equal(result.exitCode, 1);
    assert.equal(result.stdout, "");
    assert.equal(yamlErrorCode(result.stderr), "upstream_shape_error");
  }
  const invalidCity = await invoke(argv, {fetchImpl: async () => jsonResponse({message: "Unknown city"}, {status: 400})});
  assert.equal(invalidCity.exitCode, 1);
  assert.equal(invalidCity.stdout, "");
  assert.match(invalidCity.stderr, /Unknown city/);
  const large = await invoke(argv, {fetchImpl: async () => jsonResponse({calibrations: [{text: "x".repeat(MAX_OUTPUT_BYTES)}]})});
  assert.equal(large.exitCode, 1);
  assert.equal(large.stdout, "");
  assert.equal(yamlErrorCode(large.stderr), "output_too_large");
  assert.match(large.stderr, /no narrowing options/);
  assert.doesNotMatch(large.stderr, /smaller --limit/);
});

test("weather index uses an explicit window and preserves temperatures, gaps, and station audits", async () => {
  const argv = ["weather", "--city", "miami", "--from", "0", "--to", "60000", "--detailed", "false"];
  const parsed = parseArguments(argv);
  const request = buildRequest(parsed.definition, parsed.values);
  assert.deepEqual(request.query, {from: 0, to: 60000, detailed: false});
  const body = {city: "miami", units: "fahrenheit", config_version: "v1", timeseries: [
    {t: 0, v: 0, status: "degraded", stations: [{code: "ok", temp_f: 72.123456, unknown: null}]},
    {t: 60000, status: "incomplete", stations: [], unknown: false}
  ], future: null};
  let calls = 0;
  const result = await executeRequest(parsed.definition, request, {fetchImpl: async (url, init) => {
    calls += 1;
    assert.equal(new URL(url).pathname, "/trade-api/v2/live_data/weather/miami");
    assert.equal(init.method, "GET");
    assert.equal(init.credentials, "omit");
    assert.deepEqual(Object.keys(init.headers).sort(), ["accept", "user-agent"]);
    return jsonResponse(body);
  }});
  assert.equal(calls, 1);
  assert.equal(result.count, 2);
  assert.deepEqual(result.data, body);
  const trailingArgs = parseArguments(["weather", "--city", "miami", "--last-sec", "60", "--detailed"]);
  const trailing = buildRequest(trailingArgs.definition, trailingArgs.values);
  assert.deepEqual(trailing.query, {last_sec: 60, detailed: true});
  const empty = await invoke(["weather", "--city", "miami", "--last-sec", "60"], {
    fetchImpl: async () => jsonResponse({city: "miami", units: "fahrenheit", timeseries: []})
  });
  assert.equal(empty.exitCode, 0);
  assert.match(empty.stdout, /count: 0/);
});

test("weather flags reject invalid scopes and unsupported access before requests", async () => {
  for (const flags of [[], ["--city", "../bad", "--last-sec", "60"], ["--city", "miami"],
    ["--city", "miami", "--from", "0"], ["--city", "miami", "--to", "1"],
    ["--city", "miami", "--from", "2", "--to", "1"],
    ["--city", "miami", "--from", "0", "--to", "1", "--last-sec", "60"],
    ["--city", "miami", "--last-sec", "0"], ["--city", "miami", "--last-sec", "1.5"],
    ["--city", "miami", "--last-sec", "9007199254740992"],
    ["--city", "miami", "--last-sec", "60", "--api-key", "unused"],
    ["--city", "miami", "--last-sec", "60", "--limit", "1"]]) {
    const result = await invoke(["weather", ...flags], {fetchImpl: async () => assert.fail("must not fetch")});
    assert.equal(result.exitCode, 2);
    assert.equal(result.stdout, "");
  }
});

test("weather shape, provider errors, and output caps retain atomic streams", async () => {
  const argv = ["weather", "--city", "miami", "--last-sec", "60"];
  for (const body of [{}, {timeseries: null}, {timeseries: {}}, null]) {
    const result = await invoke(argv, {fetchImpl: async () => jsonResponse(body)});
    assert.equal(result.exitCode, 1);
    assert.equal(result.stdout, "");
    assert.equal(yamlErrorCode(result.stderr), "upstream_shape_error");
  }
  const missing = await invoke(argv, {fetchImpl: async () => jsonResponse({message: "Unknown city"}, {status: 400})});
  assert.equal(missing.exitCode, 1);
  assert.equal(missing.stdout, "");
  assert.match(missing.stderr, /Unknown city/);
  const large = await invoke(argv, {fetchImpl: async () => jsonResponse({timeseries: [{text: "x".repeat(MAX_OUTPUT_BYTES)}]})});
  assert.equal(large.exitCode, 1);
  assert.equal(large.stdout, "");
  assert.equal(yamlErrorCode(large.stderr), "output_too_large");
  assert.match(large.stderr, /--last-sec/);
});

test("milestone game stats use one public GET and preserve play-by-play and null availability", async () => {
  const parsed = parseArguments(["milestones", "game-stats", "--milestone-id", "MILESTONE"]);
  const request = buildRequest(parsed.definition, parsed.values);
  for (const pbp of [{periods: [{events: [{clock: "00:00", yards: 0, complete: false, unknown: null,
    fixed_point: "1.2500"}]}], future: null}, null]) {
    let calls = 0;
    const body = {pbp, future: null};
    const result = await executeRequest(parsed.definition, request, {fetchImpl: async (url, init) => {
      calls += 1;
      assert.equal(new URL(url).pathname, "/trade-api/v2/live_data/milestone/MILESTONE/game_stats");
      assert.equal(new URL(url).search, "");
      assert.equal(init.method, "GET");
      assert.equal(init.credentials, "omit");
      assert.deepEqual(Object.keys(init.headers).sort(), ["accept", "user-agent"]);
      return jsonResponse(body);
    }});
    assert.equal(calls, 1);
    assert.equal(result.count, pbp === null ? 0 : 1);
    assert.deepEqual(result.data, body);
    const output = await invoke(["milestones", "game-stats", "--milestone-id", "MILESTONE"], {
      fetchImpl: async () => jsonResponse(body)
    });
    assert.equal(output.exitCode, 0);
    assert.equal(output.stderr, "");
    if (pbp === null) assert.match(output.stdout, /pbp: null/);
    else assert.match(output.stdout, /fixed_point: "1.2500"/);
  }
});

test("game-stat flags and malformed payloads fail atomically", async () => {
  for (const flags of [[], ["--milestone-id", "../bad"], ["--milestone-id", "MILESTONE", "--limit", "1"],
    ["--milestone-id", "MILESTONE", "--include-player-stats"], ["--milestone-id", "MILESTONE", "--api-key", "unused"]]) {
    const result = await invoke(["milestones", "game-stats", ...flags], {fetchImpl: async () => assert.fail("must not fetch")});
    assert.equal(result.exitCode, 2);
    assert.equal(result.stdout, "");
  }
  for (const body of [{}, {pbp: []}, {pbp: "bad"}, null]) {
    const result = await invoke(["milestones", "game-stats", "--milestone-id", "MILESTONE"], {
      fetchImpl: async () => jsonResponse(body)
    });
    assert.equal(result.exitCode, 1);
    assert.equal(result.stdout, "");
    assert.equal(yamlErrorCode(result.stderr), "upstream_shape_error");
  }
  assert.match((await invoke(["milestones", "game-stats", "--help"])).stdout, /unsupported/);
});

test("game-stat not-found and oversized output preserve existing failure contracts", async () => {
  const argv = ["milestones", "game-stats", "--milestone-id", "MILESTONE"];
  let calls = 0;
  const missing = await invoke(argv, {fetchImpl: async () => {
    calls += 1;
    return jsonResponse({message: "No game stats"}, {status: 404});
  }});
  assert.equal(calls, 1);
  assert.equal(missing.exitCode, 1);
  assert.equal(missing.stdout, "");
  assert.match(missing.stderr, /No game stats/);
  const large = await invoke(argv, {fetchImpl: async () => jsonResponse({pbp: {text: "x".repeat(MAX_OUTPUT_BYTES)}})});
  assert.equal(large.exitCode, 1);
  assert.equal(large.stdout, "");
  assert.equal(yamlErrorCode(large.stderr), "output_too_large");
  assert.match(large.stderr, /Game stats have no narrowing options/);
  assert.doesNotMatch(large.stderr, /smaller --limit/);
});

test("structured target discovery maps repeated IDs and provider pagination without follow-ups", async () => {
  const parsed = parseArguments(["structured-targets", "--ids", "ID_A,ID_B", "--type", "football_player",
    "--competition", "NCAAF", "--page-size", "2", "--cursor", "next+page="]);
  const request = buildRequest(parsed.definition, parsed.values);
  const body = {structured_targets: [{id: "ID_B", name: "Player", details: {rating: "1.2500", unknown: null},
    source_ids: {future: false}}], cursor: "continue", future: null};
  let calls = 0;
  const result = await executeRequest(parsed.definition, request, {fetchImpl: async (url, init) => {
    calls += 1;
    const target = new URL(url);
    assert.equal(target.pathname, "/trade-api/v2/structured_targets");
    assert.deepEqual(target.searchParams.getAll("ids"), ["ID_A", "ID_B"]);
    assert.equal(target.searchParams.get("page_size"), "2");
    assert.equal(target.searchParams.get("competition"), "NCAAF");
    assert.equal(target.searchParams.get("type"), "football_player");
    assert.equal(target.searchParams.get("cursor"), "next+page=");
    assert.equal(init.method, "GET");
    assert.equal(init.credentials, "omit");
    assert.deepEqual(Object.keys(init.headers).sort(), ["accept", "user-agent"]);
    return jsonResponse(body);
  }});
  assert.equal(calls, 1);
  assert.equal(result.count, 1);
  assert.deepEqual(result.data, body);
  assert.deepEqual(result.query.ids, ["ID_A", "ID_B"]);
  const defaults = parseArguments(["structured-targets"]);
  assert.deepEqual(buildRequest(defaults.definition, defaults.values).query, {page_size: 10});
  assert.equal(parseArguments(["structured-targets", "--page-size", "2000"]).values.page_size, 2000);
});

test("structured target detail preserves raw data and rejects unsafe or unsupported flags", async () => {
  const parsed = parseArguments(["structured-targets", "get", "--structured-target-id", "ID_A"]);
  const body = {structured_target: {id: "ID_A", details: {missing: null, amount: "0.0000"}}, future: null};
  const result = await executeRequest(parsed.definition, buildRequest(parsed.definition, parsed.values), {
    fetchImpl: async (url) => {
      assert.equal(new URL(url).pathname, "/trade-api/v2/structured_targets/ID_A");
      assert.equal(new URL(url).search, "");
      return jsonResponse(body);
    }
  });
  assert.equal(result.count, 1);
  assert.deepEqual(result.data, body);
  for (const argv of [
    ["structured-targets", "--page-size", "0"], ["structured-targets", "--page-size", "2001"],
    ["structured-targets", "--ids", "ID_A,,ID_B"], ["structured-targets", "--ids", "../bad"],
    ["structured-targets", "--ids", Array(2001).fill("ID_A").join(",")],
    ["structured-targets", "--type", " "], ["structured-targets", "--limit", "1"],
    ["structured-targets", "get"], ["structured-targets", "get", "--structured-target-id", "../bad"],
    ["structured-targets", "get", "--structured-target-id", "ID_A", "--api-key", "unused"],
  ]) {
    const invalid = await invoke(argv, {fetchImpl: async () => assert.fail("must not fetch")});
    assert.equal(invalid.exitCode, 2);
    assert.equal(invalid.stdout, "");
  }
});

test("structured target empty pages, malformed data and provider failures are atomic", async () => {
  const empty = await invoke(["structured-targets"], {fetchImpl: async () => jsonResponse({structured_targets: [], cursor: ""})});
  assert.equal(empty.exitCode, 0);
  assert.match(empty.stdout, /count: 0/);
  for (const [argv, bodies] of [
    [["structured-targets"], [{}, {structured_targets: null}, {structured_targets: {}}]],
    [["structured-targets", "get", "--structured-target-id", "ID_A"], [{}, {structured_target: null}, {structured_target: []}]],
  ]) {
    for (const body of bodies) {
      const result = await invoke(argv, {fetchImpl: async () => jsonResponse(body)});
      assert.equal(result.exitCode, 1);
      assert.equal(result.stdout, "");
      assert.equal(yamlErrorCode(result.stderr), "upstream_shape_error");
    }
  }
  const failed = await invoke(["structured-targets", "get", "--structured-target-id", "ID_A"], {
    fetchImpl: async () => jsonResponse({message: "Target not found"}, {status: 404})
  });
  assert.equal(failed.exitCode, 1);
  assert.equal(failed.stdout, "");
  assert.match(failed.stderr, /Target not found/);
  assert.match((await invoke(["structured-targets", "--help"])).stdout, /--page-size/);
  const large = await invoke(["structured-targets"], {fetchImpl: async () => jsonResponse({structured_targets: [{text: "x".repeat(MAX_OUTPUT_BYTES)}]})});
  assert.equal(large.exitCode, 1);
  assert.equal(large.stdout, "");
  assert.match(large.stderr, /smaller --page-size/);
});

test("event live data uses one public GET and preserves flexible chart details", async () => {
  const parsed = parseArguments(["events", "live", "--event-ticker", "KXBTC15M-EXAMPLE", "--range", "15min"]);
  const request = buildRequest(parsed.definition, parsed.values);
  const body = {live_data: {type: "crypto_price", is_historical: false, default_range: "1h",
    range_options: ["15min", "1h"], details: {price: "123.4500", missing: null,
      observations: [{timestamp: 0, value: 1.23456789}], future: {enabled: false}}}, unknown: null};
  let calls = 0;
  const result = await executeRequest(parsed.definition, request, {fetchImpl: async (url, init) => {
    calls += 1;
    assert.equal(new URL(url).pathname, "/trade-api/v2/live_data/events/KXBTC15M-EXAMPLE");
    assert.equal(new URL(url).search, "?range=15min");
    assert.equal(init.method, "GET");
    assert.equal(init.credentials, "omit");
    assert.deepEqual(Object.keys(init.headers).sort(), ["accept", "user-agent"]);
    return jsonResponse(body);
  }});
  assert.equal(calls, 1);
  assert.equal(result.count, 1);
  assert.deepEqual(result.query, {range: "15min"});
  assert.deepEqual(result.data, body);
  assert.match(renderYamlDocument(result), /price: "123.4500"/);
  const defaultRange = parseArguments(["events", "live", "--event-ticker", "EVENT"]);
  assert.deepEqual(buildRequest(defaultRange.definition, defaultRange.values).query, {});
  assert.equal(parseArguments(["events", "live", "--event-ticker", "EVENT", "--range", "custom-window"]).values.range, "custom-window");
});

test("event live-data flags fail locally without requests or credentials", async () => {
  for (const flags of [[], ["--event-ticker", "../bad"], ["--event-ticker", "EVENT", "--range", " "],
    ["--event-ticker", "EVENT", "--include-player-stats"], ["--event-ticker", "EVENT", "--api-key", "unused"]]) {
    const result = await invoke(["events", "live", ...flags], {fetchImpl: async () => assert.fail("must not fetch")});
    assert.equal(result.exitCode, 2);
    assert.equal(result.stdout, "");
  }
  const help = await invoke(["events", "live", "--help"]);
  assert.equal(help.exitCode, 0);
  assert.match(help.stdout, /--range/);
});

test("event live-data malformed results and unavailable events fail atomically", async () => {
  const argv = ["events", "live", "--event-ticker", "EVENT"];
  for (const body of [{}, {live_data: null}, {live_data: []}]) {
    const result = await invoke(argv, {fetchImpl: async () => jsonResponse(body)});
    assert.equal(result.exitCode, 1);
    assert.equal(result.stdout, "");
    assert.equal(yamlErrorCode(result.stderr), "upstream_shape_error");
  }
  let calls = 0;
  const failed = await invoke(argv, {fetchImpl: async () => {
    calls += 1;
    return jsonResponse({message: "No live data for this event"}, {status: 404});
  }});
  assert.equal(calls, 1);
  assert.equal(failed.exitCode, 1);
  assert.equal(failed.stdout, "");
  assert.match(failed.stderr, /No live data for this event/);
});

test("incentive discovery makes one public GET and preserves rewards, nulls and continuation", async () => {
  const parsed = parseArguments(["incentives", "--status", "active", "--type", "liquidity",
    "--incentive-description", "Market maker reward", "--limit", "25", "--cursor", "next+/="]);
  const request = buildRequest(parsed.definition, parsed.values);
  const body = {incentive_programs: [
    {market_ticker: "MARKET-B", period_reward: 12345, target_size_fp: "2.50", paid_out: false},
    {market_ticker: "MARKET-A", period_reward: 0, unknown: null}
  ], next_cursor: "continue", future: {enabled: false}};
  let calls = 0;
  const result = await executeRequest(parsed.definition, request, {fetchImpl: async (url, init) => {
    calls += 1;
    assert.equal(new URL(url).pathname, "/trade-api/v2/incentive_programs");
    assert.deepEqual(Object.fromEntries(new URL(url).searchParams), {
      status: "active", type: "liquidity", incentive_description: "Market maker reward", limit: "25", cursor: "next+/="
    });
    assert.equal(init.method, "GET");
    assert.equal(init.credentials, "omit");
    assert.deepEqual(Object.keys(init.headers).sort(), ["accept", "user-agent"]);
    return jsonResponse(body);
  }});
  assert.equal(calls, 1);
  assert.equal(result.count, 2);
  assert.deepEqual(result.data, body);
  assert.deepEqual(result.query, {limit: 25, cursor: "next+/=", status: "active", type: "liquidity", incentive_description: "Market maker reward"});
  assert.match(renderYamlDocument(result), /target_size_fp: "2.50"/);
  assert.deepEqual(buildRequest(parseArguments(["incentives"]).definition, parseArguments(["incentives"]).values).query, {limit: 10});
});

test("incentive options validate provider enums and page limits before fetching", async () => {
  for (const status of ["all", "active", "upcoming", "closed", "paid_out"]) {
    assert.equal(parseArguments(["incentives", "--status", status]).values.status, status);
  }
  for (const type of ["all", "liquidity", "volume", "margin_maker_volume", "margin_taker_volume"]) {
    assert.equal(parseArguments(["incentives", "--type", type]).values.type, type);
  }
  for (const limit of ["1", "10000"]) {
    assert.equal(parseArguments(["incentives", "--limit", limit]).values.limit, Number(limit));
  }
  for (const flags of [["--status", "open"], ["--type", "orders"], ["--limit", "0"], ["--limit", "10001"],
    ["--limit", "1.5"], ["--incentive-description", " "], ["--all"], ["--ticker", "MARKET"]]) {
    const result = await invoke(["incentives", ...flags], {fetchImpl: async () => assert.fail("invalid inputs must not fetch")});
    assert.equal(result.exitCode, 2);
    assert.equal(result.stdout, "");
  }
});

test("incentive empty results, malformed data and provider errors remain atomic", async () => {
  const empty = await invoke(["incentives"], {fetchImpl: async () => jsonResponse({incentive_programs: [], next_cursor: ""})});
  assert.equal(empty.exitCode, 0);
  assert.equal(yamlScalar(empty.stdout, "count"), 0);
  for (const body of [{}, {incentive_programs: null}, {incentive_programs: {}}]) {
    const result = await invoke(["incentives"], {fetchImpl: async () => jsonResponse(body)});
    assert.equal(result.exitCode, 1);
    assert.equal(result.stdout, "");
    assert.equal(yamlErrorCode(result.stderr), "upstream_shape_error");
  }
  let calls = 0;
  const failed = await invoke(["incentives"], {fetchImpl: async () => {
    calls += 1;
    return jsonResponse({message: "Try later"}, {status: 429});
  }});
  assert.equal(failed.exitCode, 1);
  assert.equal(failed.stdout, "");
  assert.equal(calls, 1);
  const help = await invoke(["incentives", "--help"]);
  assert.equal(help.exitCode, 0);
  assert.match(help.stdout, /incentive-description/);
});

test("batch milestone live data sends repeated IDs once and preserves all provider fields", async () => {
  for (const value of [undefined, "true", "false"]) {
    const flags = value === undefined ? [] : ["--include-player-stats", value];
    const parsed = parseArguments(["milestones", "live", "batch", "--milestone-ids", " id-a, id-b ", ...flags]);
    const request = buildRequest(parsed.definition, parsed.values);
    const body = {live_datas: [
      {milestone_id: "id-b", type: "football_game", details: {status: "in_progress", live_data_delayed: true, score: 0, amount_fp: "1.2300"}},
      {milestone_id: "id-a", type: "football_game", details: {player_stats: null}}
    ], future_field: null};
    let calls = 0;
    const result = await executeRequest(parsed.definition, request, {fetchImpl: async (url, init) => {
      calls += 1;
      assert.equal(new URL(url).pathname, "/trade-api/v2/live_data/batch");
      assert.deepEqual(new URL(url).searchParams.getAll("milestone_ids"), ["id-a", "id-b"]);
      assert.equal(new URL(url).searchParams.get("include_player_stats"), value ?? null);
      assert.equal(init.method, "GET");
      assert.equal(init.credentials, "omit");
      assert.deepEqual(Object.keys(init.headers).sort(), ["accept", "user-agent"]);
      return jsonResponse(body);
    }});
    assert.equal(calls, 1);
    assert.deepEqual(result.query, {milestone_ids: ["id-a", "id-b"], ...(value === undefined ? {} : {include_player_stats: value === "true"})});
    assert.equal(result.count, 2);
    assert.deepEqual(result.data, body);
    assert.match(renderYamlDocument(result), /amount_fp: "1.2300"/);
  }
  const ids = Array.from({length: 100}, (_, i) => `id-${i}`);
  const parsed = parseArguments(["milestones", "live", "batch", "--milestone-ids", ids.join(",")]);
  assert.deepEqual(buildRequest(parsed.definition, parsed.values).query.milestone_ids, ids);
});

test("batch milestone live data rejects invalid inputs before fetching", async () => {
  for (const flags of [[], ["--milestone-ids", " "], ["--milestone-ids", "A,,B"],
    ["--milestone-ids", "../orders"], ["--milestone-ids", "https://example.com"],
    ["--milestone-ids", "x".repeat(201)], ["--milestone-ids", Array(101).fill("id").join(",")],
    ["--milestone-ids", "id", "--include-player-stats", "maybe"],
    ["--milestone-ids", "id", "--cursor", "next"], ["--milestone-ids", "id", "--all"]]) {
    let calls = 0;
    const result = await invoke(["milestones", "live", "batch", ...flags], {fetchImpl: async () => { calls += 1; }});
    assert.equal(result.exitCode, 2);
    assert.equal(result.stdout, "");
    assert.equal(calls, 0);
  }
});

test("batch milestone live data accepts empty data and preserves failures atomically", async () => {
  const argv = ["milestones", "live", "batch", "--milestone-ids", "id"];
  const empty = await invoke(argv, {fetchImpl: async () => jsonResponse({live_datas: []})});
  assert.equal(empty.exitCode, 0);
  assert.equal(yamlScalar(empty.stdout, "count"), 0);
  for (const body of [{}, {live_datas: null}, {live_datas: {}}]) {
    const result = await invoke(argv, {fetchImpl: async () => jsonResponse(body)});
    assert.equal(result.exitCode, 1);
    assert.equal(result.stdout, "");
    assert.equal(yamlErrorCode(result.stderr), "upstream_shape_error");
  }
  let calls = 0;
  const failed = await invoke(argv, {fetchImpl: async () => {
    calls += 1;
    return jsonResponse({error: {message: "Slow down"}}, {status: 429});
  }});
  assert.equal(failed.exitCode, 1);
  assert.equal(failed.stdout, "");
  assert.equal(yamlErrorCode(failed.stderr), "kalshi_http_error");
  assert.equal(calls, 1);
  const help = await invoke(["milestones", "live", "batch", "--help"]);
  assert.equal(help.exitCode, 0);
  assert.match(help.stdout, /100/);
});

test("milestone live data makes one credential-free GET with an explicit player-stats boolean", async () => {
  for (const value of [undefined, "true", "false"]) {
    const flags = value === undefined ? [] : ["--include-player-stats", value];
    const parsed = parseArguments(["milestones", "live", "--milestone-id", "abc-123", ...flags]);
    const request = buildRequest(parsed.definition, parsed.values);
    const body = {live_data: {
      milestone_id: "abc-123", type: "football_game",
      details: {status: "in_progress", live_data_delayed: true, score: 0,
        player_stats: null, future_field: {amount_fp: "1.2300"}}
    }, additional: null};
    let calls = 0;
    const result = await executeRequest(parsed.definition, request, {fetchImpl: async (url, init) => {
      calls += 1;
      assert.equal(url, `${BASE_URL}/live_data/milestone/abc-123${value === undefined ? "" : `?include_player_stats=${value}`}`);
      assert.equal(init.method, "GET");
      assert.equal(init.credentials, "omit");
      assert.deepEqual(Object.keys(init.headers).sort(), ["accept", "user-agent"]);
      return jsonResponse(body);
    }});
    assert.equal(calls, 1);
    assert.equal(result.count, 1);
    assert.deepEqual(result.query, value === undefined ? {} : {include_player_stats: value === "true"});
    assert.deepEqual(result.data, body);
    assert.match(renderYamlDocument(result), /player_stats: null/);
    assert.match(renderYamlDocument(result), /amount_fp: "1.2300"/);
  }
});

test("milestone live rejects unsafe or unsupported arguments before a request", async () => {
  for (const flags of [[], ["--milestone-id", "../portfolio"], ["--milestone-id", " "],
    ["--milestone-id", "ID", "--include-player-stats", "maybe"],
    ["--milestone-id", "ID", "--type", "football_game"],
    ["--milestone-id", "ID", "--cursor", "next"],
    ["--milestone-id", "ID", "--url", "https://example.com"]]) {
    let calls = 0;
    const result = await invoke(["milestones", "live", ...flags], {fetchImpl: async () => { calls += 1; }});
    assert.equal(result.exitCode, 2, flags.join(" "));
    assert.equal(result.stdout, "");
    assert.equal(calls, 0);
  }
});

test("milestone live preserves failures and rejects malformed responses atomically", async () => {
  const argv = ["milestones", "live", "--milestone-id", "ID"];
  for (const body of [{}, {live_data: null}, {live_data: []}, {live_data: "bad"}]) {
    const result = await invoke(argv, {fetchImpl: async () => jsonResponse(body)});
    assert.equal(result.exitCode, 1);
    assert.equal(result.stdout, "");
    assert.equal(yamlErrorCode(result.stderr), "upstream_shape_error");
  }
  let calls = 0;
  const result = await invoke(argv, {fetchImpl: async () => {
    calls += 1;
    return jsonResponse({error: {message: "Live data not found"}}, {status: 404});
  }});
  assert.equal(calls, 1);
  assert.equal(result.exitCode, 1);
  assert.equal(result.stdout, "");
  assert.equal(yamlErrorCode(result.stderr), "kalshi_http_error");
  assert.match(result.stderr, /Live data not found/);
});

test("milestone live help describes delayed data without requesting it", async () => {
  const result = await invoke(["milestones", "live", "--help"], {fetchImpl: async () => { assert.fail("help must be offline"); }});
  assert.equal(result.exitCode, 0);
  assert.match(result.stdout, /--milestone-id/);
  assert.match(result.stdout, /--include-player-stats/);
  assert.match(result.stdout, /cached|delayed/i);
});

function captureStream() {
  const chunks = [];
  return {
    write(chunk) {
      chunks.push(String(chunk));
      return true;
    },
    text() {
      return chunks.join("");
    }
  };
}

async function invoke(argv, options = {}) {
  const stdout = captureStream();
  const stderr = captureStream();
  const exitCode = await runCli(argv, {stdout, stderr, ...options});
  return {exitCode, stdout: stdout.text(), stderr: stderr.text()};
}

function jsonResponse(body, init = {}) {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: {"content-type": "application/json", ...init.headers}
  });
}

function yamlScalar(document, key, indent = 0) {
  const match = document.match(new RegExp(`^${" ".repeat(indent)}${key}: (.+)$`, "m"));
  assert.ok(match, `missing YAML scalar: ${key}`);
  const value = match[1];
  if (value.startsWith('"')) return JSON.parse(value);
  if (value === "null") return null;
  if (value === "true") return true;
  if (value === "false") return false;
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) return Number(value);
  return value;
}

function yamlErrorCode(document) {
  return yamlScalar(document, "code", 2);
}

test("root help is offline and lists the public command surface", async () => {
  let calls = 0;
  const result = await invoke(["--help"], {fetchImpl: async () => { calls += 1; }});
  assert.equal(result.exitCode, 0);
  assert.match(result.stdout, /markets candlesticks batch/);
  assert.match(result.stdout, /historical cutoff/);
  assert.equal(result.stderr, "");
  assert.equal(calls, 0);
});

test("all commands resolve to the fixed endpoint and response contract", async () => {
  const cases = [
    [["exchange", "status"], "/exchange/status", "boolean"],
    [["exchange", "schedule"], "/exchange/schedule", "object"],
    [["flights", "availability"], "/flight_disruption_markets/availability", "boolean"],
    [["concerts", "availability"], "/concert_cancellation_markets/availability", "array"],
    [["weather", "--city", "miami", "--last-sec", "60"], "/live_data/weather/miami", "array"],
    [["weather", "availability"], "/weather_point_markets/availability", "boolean"],
    [["weather", "calibrations", "--city", "miami"], "/live_data/weather/miami/calibrations", "array"],
    [["structured-targets"], "/structured_targets", "array"],
    [["structured-targets", "get", "--structured-target-id", "MILESTONE"], "/structured_targets/MILESTONE", "object"],
    [["incentives"], "/incentive_programs", "array"],
    [["incentives", "schedules"], "/incentive_schedules", "array"],
    [["milestones"], "/milestones", "array"],
    [["milestones", "get", "--milestone-id", "MILESTONE"], "/milestones/MILESTONE", "object"],
    [["milestones", "game-stats", "--milestone-id", "MILESTONE"], "/live_data/milestone/MILESTONE/game_stats", "object"],
    [["milestones", "live", "--milestone-id", "MILESTONE"], "/live_data/milestone/MILESTONE", "object"],
    [["milestones", "live", "batch", "--milestone-ids", "MILESTONE"], "/live_data/batch", "array"],
    [["series", "--category", "Sports"], "/series", "array"],
    [["series", "tags"], "/search/tags_by_categories", "object"],
    [["series", "sports"], "/search/filters_by_sport", "object"],
    [["series", "fee-changes", "--series-ticker", "SERIES"], "/series/fee_changes", "array"],
    [["series", "get", "--series-ticker", "SERIES"], "/series/SERIES", "object"],
    [["collections"], "/multivariate_event_collections", "array"],
    [["collections", "get", "--collection-ticker", "COLLECTION"], "/multivariate_event_collections/COLLECTION", "object"],
    [["events"], "/events", "array"],
    [["events", "multivariate"], "/events/multivariate", "array"],
    [["events", "get", "--event-ticker", "EVENT"], "/events/EVENT", "object"],
    [["events", "live", "--event-ticker", "EVENT"], "/live_data/events/EVENT", "object"],
    [["events", "metadata", "--event-ticker", "EVENT"], "/events/EVENT/metadata", "string"],
    [["events", "fee-changes"], "/events/fee_changes", "array"],
    [["events", "candlesticks", "--series-ticker", "SERIES", "--event-ticker", "EVENT", "--start-ts", "1", "--end-ts", "2", "--period-interval", "60"], "/series/SERIES/events/EVENT/candlesticks", "array"],
    [["markets"], "/markets", "array"],
    [["markets", "get", "--ticker", "MARKET"], "/markets/MARKET", "object"],
    [["markets", "orderbook", "--ticker", "MARKET"], "/markets/MARKET/orderbook", "object"],
    [["markets", "orderbooks", "--tickers", "MARKET"], "/markets/orderbooks", "array"],
    [["markets", "trades"], "/markets/trades", "array"],
    [["markets", "candlesticks", "--series-ticker", "SERIES", "--ticker", "MARKET", "--start-ts", "1", "--end-ts", "2", "--period-interval", "60"], "/series/SERIES/markets/MARKET/candlesticks", "array"],
    [["markets", "candlesticks", "batch", "--market-tickers", "MARKET", "--start-ts", "1", "--end-ts", "2", "--period-interval", "5"], "/markets/candlesticks", "array"],
    [["historical", "cutoff"], "/historical/cutoff", "string"],
    [["historical", "markets"], "/historical/markets", "array"],
    [["historical", "markets", "get", "--ticker", "MARKET"], "/historical/markets/MARKET", "object"],
    [["historical", "markets", "candlesticks", "--ticker", "MARKET", "--start-ts", "1", "--end-ts", "2", "--period-interval", "60"], "/historical/markets/MARKET/candlesticks", "array"],
    [["historical", "trades"], "/historical/trades", "array"]
  ];
  assert.equal(COMMANDS.length, cases.length);
  assert.deepEqual(COMMANDS.map((definition) => definition.name), cases.map(([argv]) => argv.filter((part) => !part.startsWith("--") && !/^\d+$/.test(part) && !["SERIES", "EVENT", "MARKET", "MILESTONE", "COLLECTION", "Sports", "miami"].includes(part)).join(" ")));
  for (const [argv, endpoint, resultType] of cases) {
    const parsed = parseArguments(argv);
    const request = buildRequest(parsed.definition, parsed.values);
    assert.equal(request.endpoint, endpoint, parsed.definition.name);
    assert.equal(parsed.definition.resultType, resultType, parsed.definition.name);
    assert.ok(request.url.startsWith(BASE_URL));
    const plan = await invoke(["plan", ...argv], {fetchImpl: async () => assert.fail("planning must not fetch")});
    assert.equal(plan.exitCode, 0, parsed.definition.name);
    assert.equal(yamlScalar(plan.stdout, "command", 2), parsed.definition.name);
    assert.equal(yamlScalar(plan.stdout, "endpoint", 2), endpoint);
    assert.equal(yamlScalar(plan.stdout, "source_url", 2), request.url);
  }
});

test("batch orderbooks use repeated ticker parameters and preserve complete provider books", async () => {
  const parsed = parseArguments(["markets", "orderbooks", "--tickers", " MARKET-A, MARKET-B "]);
  const request = buildRequest(parsed.definition, parsed.values);
  assert.deepEqual(request.query, {tickers: ["MARKET-A", "MARKET-B"]});
  const body = {orderbooks: [
    {ticker: "MARKET-B", orderbook_fp: {yes_dollars: [["0.4500", "12.3400"]], no_dollars: []}},
    {ticker: "MARKET-A", orderbook_fp: {yes_dollars: [], no_dollars: [["0.5500", "0.0000"]]}}
  ], future_field: null};
  let calls = 0;
  const result = await executeRequest(parsed.definition, request, {fetchImpl: async (url, init) => {
    calls += 1;
    assert.equal(url, `${BASE_URL}/markets/orderbooks?tickers=MARKET-A&tickers=MARKET-B`);
    assert.equal(init.method, "GET");
    assert.equal(init.credentials, "omit");
    assert.deepEqual(Object.keys(init.headers).sort(), ["accept", "user-agent"]);
    return jsonResponse(body);
  }});
  assert.equal(calls, 1);
  assert.equal(result.count, 2);
  assert.deepEqual(result.data, body);
  const rendered = renderYamlDocument(result);
  assert.match(rendered, /"12.3400"/);
  assert.match(rendered, /future_field: null/);
  const empty = await invoke(["markets", "orderbooks", "--tickers", "MARKET"], {
    fetchImpl: async () => jsonResponse({orderbooks: []})
  });
  assert.equal(empty.exitCode, 0);
  assert.equal(yamlScalar(empty.stdout, "count"), 0);
});

test("batch orderbooks accept exactly 100 safe tickers and keep single-book requests unchanged", () => {
  const tickers = Array.from({length: 100}, (_, i) => `MARKET-${i}`);
  const parsed = parseArguments(["markets", "orderbooks", "--tickers", tickers.join(",")]);
  const request = buildRequest(parsed.definition, parsed.values);
  assert.deepEqual(new URL(request.url).searchParams.getAll("tickers"), tickers);
  const single = parseArguments(["markets", "orderbook", "--ticker", "MARKET", "--depth", "10"]);
  assert.equal(buildRequest(single.definition, single.values).url, `${BASE_URL}/markets/MARKET/orderbook?depth=10`);
});

test("batch orderbook arguments fail before any request", async () => {
  for (const flags of [
    [], ["--tickers", ""], ["--tickers", "A,,B"], ["--tickers", "../secret"],
    ["--tickers", "https://example.com"], ["--tickers", "A".repeat(201)],
    ["--tickers", Array(101).fill("MARKET").join(",")],
    ["--tickers", "MARKET", "--depth", "1"],
    ["--tickers", "MARKET", "--all"], ["--tickers", "MARKET", "--cursor", "next"]
  ]) {
    let calls = 0;
    const result = await invoke(["markets", "orderbooks", ...flags], {fetchImpl: async () => { calls += 1; }});
    assert.equal(result.exitCode, 2, flags.join(" "));
    assert.equal(result.stdout, "");
    assert.equal(calls, 0);
  }
});

test("batch orderbooks reject malformed responses and preserve provider failures", async () => {
  const argv = ["markets", "orderbooks", "--tickers", "MARKET"];
  for (const body of [{}, {orderbooks: {}}, {orderbooks: null}]) {
    const result = await invoke(argv, {fetchImpl: async () => jsonResponse(body)});
    assert.equal(result.exitCode, 1);
    assert.equal(result.stdout, "");
    assert.equal(yamlErrorCode(result.stderr), "upstream_shape_error");
  }
  let calls = 0;
  const failed = await invoke(argv, {fetchImpl: async () => {
    calls += 1;
    return jsonResponse({error: {message: "Slow down"}}, {status: 429});
  }});
  assert.equal(failed.exitCode, 1);
  assert.equal(failed.stdout, "");
  assert.equal(yamlErrorCode(failed.stderr), "kalshi_http_error");
  assert.equal(calls, 1);
});

test("batch orderbook help is offline and states its explicit bound", async () => {
  let calls = 0;
  const result = await invoke(["markets", "orderbooks", "--help"], {fetchImpl: async () => { calls += 1; }});
  assert.equal(result.exitCode, 0);
  assert.match(result.stdout, /--tickers/);
  assert.match(result.stdout, /100/);
  assert.equal(calls, 0);
});

test("collections discovery forwards bounded filters and preserves provider collection rules", async () => {
  const parsed = parseArguments(["collections", "--limit", "2", "--cursor", "page+2/=", "--status", "open", "--associated-event-ticker", "EVENT", "--series-ticker", "SERIES"]);
  const request = buildRequest(parsed.definition, parsed.values);
  assert.deepEqual(request.query, {limit: 2, cursor: "page+2/=", status: "open", associated_event_ticker: "EVENT", series_ticker: "SERIES"});
  const body = {multivariate_contracts: [{collection_ticker: "COLLECTION", associated_events: [{ticker: "EVENT", is_yes_only: false, size_max: null}], size_min: 1, size_max: 4, is_ordered: false, price_ranges: [{start: "0.0000", end: "1.0000", step: "0.0100"}]}], cursor: "next", unknown: null};
  let calls = 0;
  const result = await executeRequest(parsed.definition, request, {fetchImpl: async (url, init) => {
    calls += 1;
    assert.equal(url, `${BASE_URL}/multivariate_event_collections?limit=2&cursor=page%2B2%2F%3D&status=open&associated_event_ticker=EVENT&series_ticker=SERIES`);
    assert.equal(init.method, "GET");
    assert.equal(init.credentials, "omit");
    assert.equal(init.headers.authorization, undefined);
    return jsonResponse(body);
  }});
  assert.equal(calls, 1);
  assert.equal(result.count, 1);
  assert.deepEqual(result.data, body);
  const defaults = parseArguments(["collections"]);
  assert.deepEqual(buildRequest(defaults.definition, defaults.values).query, {limit: 10});
  const empty = await invoke(["collections"], {fetchImpl: async () => jsonResponse({multivariate_contracts: [], cursor: ""})});
  assert.equal(empty.exitCode, 0);
  assert.equal(yamlScalar(empty.stdout, "count"), 0);
});

test("collection detail requires a safe identifier and performs exactly one public GET", async () => {
  const body = {multivariate_contract: {collection_ticker: "COLLECTION", is_ordered: true, description: "Provider rules", unknown: null}};
  let calls = 0;
  const result = await invoke(["collections", "get", "--collection-ticker", "COLLECTION"], {fetchImpl: async (url, init) => {
    calls += 1;
    assert.equal(url, `${BASE_URL}/multivariate_event_collections/COLLECTION`);
    assert.equal(init.method, "GET");
    assert.equal(init.headers.authorization, undefined);
    return jsonResponse(body);
  }});
  assert.equal(result.exitCode, 0);
  assert.equal(calls, 1);
  assert.equal(yamlScalar(result.stdout, "count"), 1);
  assert.match(result.stdout, /unknown: null/);
});

test("collection validation rejects unsafe scopes and malformed responses without partial stdout", async () => {
  for (const flags of [["--limit", "0"], ["--limit", "201"], ["--status", "settled"], ["--associated-event-ticker", "../bad"], ["get"], ["get", "--collection-ticker", "https://example.com"]]) {
    let calls = 0;
    const result = await invoke(["collections", ...flags], {fetchImpl: async () => { calls += 1; }});
    assert.equal(result.exitCode, 2);
    assert.equal(result.stdout, "");
    assert.equal(calls, 0);
  }
  for (const [args, body] of [
    [["collections"], {multivariate_contracts: {}}],
    [["collections", "get", "--collection-ticker", "COLLECTION"], {multivariate_contract: null}]
  ]) {
    const result = await invoke(args, {fetchImpl: async () => jsonResponse(body)});
    assert.equal(result.exitCode, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /upstream_shape_error/);
  }
});

test("multivariate events expose an existing collection's public events with explicit paging", async () => {
  const parsed = parseArguments(["events", "multivariate", "--limit", "2", "--cursor", "page+2/=", "--collection-ticker", "COLLECTION", "--tickers", "EVENT,EVENT2", "--with-nested-markets", "false"]);
  const request = buildRequest(parsed.definition, parsed.values);
  assert.deepEqual(request.query, {limit: 2, cursor: "page+2/=", collection_ticker: "COLLECTION", tickers: "EVENT,EVENT2", with_nested_markets: false});
  const body = {events: [{event_ticker: "EVENT", collateral_return_type: "", mutually_exclusive: false, markets: [{ticker: "MARKET", yes_bid_dollars: "0.123400", unknown: null}]}], cursor: "next"};
  let calls = 0;
  const result = await executeRequest(parsed.definition, request, {fetchImpl: async (url, init) => {
    calls += 1;
    assert.equal(url, `${BASE_URL}/events/multivariate?limit=2&cursor=page%2B2%2F%3D&collection_ticker=COLLECTION&tickers=EVENT%2CEVENT2&with_nested_markets=false`);
    assert.equal(init.method, "GET");
    assert.equal(init.credentials, "omit");
    assert.equal(init.headers.authorization, undefined);
    return jsonResponse(body);
  }});
  assert.equal(calls, 1);
  assert.equal(result.count, 1);
  assert.deepEqual(result.data, body);
  const scoped = parseArguments(["events", "multivariate", "--series-ticker", "SERIES", "--with-nested-markets", "true"]);
  assert.deepEqual(buildRequest(scoped.definition, scoped.values).query, {limit: 10, series_ticker: "SERIES", with_nested_markets: true});
  const empty = await invoke(["events", "multivariate"], {fetchImpl: async () => jsonResponse({events: [], cursor: ""})});
  assert.equal(empty.exitCode, 0);
  assert.equal(yamlScalar(empty.stdout, "count"), 0);
});

test("multivariate discovery rejects incompatible and unsafe filters before a request", async () => {
  for (const flags of [
    ["--series-ticker", "SERIES", "--collection-ticker", "COLLECTION"],
    ["--limit", "0"], ["--limit", "201"], ["--collection-ticker", "../bad"],
    ["--with-nested-markets", "maybe"], ["--tickers", "EVENT,,OTHER"],
    ["--tickers", Array.from({length: 101}, (_, i) => `EVENT${i}`).join(",")]
  ]) {
    let calls = 0;
    const result = await invoke(["events", "multivariate", ...flags], {fetchImpl: async () => { calls += 1; }});
    assert.equal(result.exitCode, 2);
    assert.equal(result.stdout, "");
    assert.equal(calls, 0);
  }
  const bad = await invoke(["events", "multivariate"], {fetchImpl: async () => jsonResponse({events: null})});
  assert.equal(bad.exitCode, 1);
  assert.equal(bad.stdout, "");
  assert.match(bad.stderr, /upstream_shape_error/);
  const help = await invoke(["events", "multivariate", "--help"]);
  assert.match(help.stdout, /Cannot combine/);
});

test("series fee changes preserve scheduled and historical fee evidence with one public GET", async () => {
  const argv = ["series", "fee-changes", "--series-ticker", "SERIES", "--show-historical", "false"];
  const parsed = parseArguments(argv);
  const body = {series_fee_change_arr: [{id: "change-1", series_ticker: "SERIES", fee_type: "quadratic", fee_multiplier: 0.5, scheduled_ts: "2026-10-20T00:00:00Z", unknown: null}], extra: "0.0100"};
  let calls = 0;
  const result = await executeRequest(parsed.definition, buildRequest(parsed.definition, parsed.values), {
    fetchImpl: async (url, init) => {
      calls += 1;
      assert.equal(url, `${BASE_URL}/series/fee_changes?series_ticker=SERIES&show_historical=false`);
      assert.equal(init.method, "GET");
      assert.equal(init.credentials, "omit");
      assert.equal(init.headers.authorization, undefined);
      return jsonResponse(body);
    }
  });
  assert.equal(calls, 1);
  assert.deepEqual(result.data, body);
  assert.equal(result.count, 1);
  const historical = parseArguments(["series", "fee-changes", "--series-ticker", "SERIES", "--show-historical", "true"]);
  assert.equal(buildRequest(historical.definition, historical.values).query.show_historical, true);
  const empty = await invoke(["series", "fee-changes", "--series-ticker", "SERIES"], {fetchImpl: async () => jsonResponse({series_fee_change_arr: []})});
  assert.equal(empty.exitCode, 0);
  assert.equal(yamlScalar(empty.stdout, "count"), 0);
});

test("series fee discovery requires a safe bounded scope and validates its response atomically", async () => {
  let calls = 0;
  for (const flags of [[], ["--series-ticker", "../orders"], ["--series-ticker", "SERIES", "--show-historical", "yes"], ["--series-ticker", "SERIES", "--limit", "10"]]) {
    const result = await invoke(["series", "fee-changes", ...flags], {fetchImpl: async () => { calls += 1; }});
    assert.equal(result.exitCode, 2);
    assert.equal(result.stdout, "");
  }
  assert.equal(calls, 0);
  const help = await invoke(["series", "fee-changes", "--help"]);
  assert.match(help.stdout, /--show-historical/);
  for (const body of [{}, {series_fee_change_arr: null}, {series_fee_change_arr: {}}]) {
    const result = await invoke(["series", "fee-changes", "--series-ticker", "SERIES"], {fetchImpl: async () => jsonResponse(body)});
    assert.equal(result.exitCode, 1);
    assert.equal(result.stdout, "");
    assert.equal(yamlErrorCode(result.stderr), "upstream_shape_error");
  }
  const oversized = await invoke(["series", "fee-changes", "--series-ticker", "SERIES"], {
    fetchImpl: async () => jsonResponse({series_fee_change_arr: [], padding: "x".repeat(SERIES_MAX_RESPONSE_BYTES)})
  });
  assert.equal(oversized.exitCode, 1);
  assert.equal(oversized.stdout, "");
  assert.equal(yamlErrorCode(oversized.stderr), "response_too_large");
});

test("event fee changes preserve override resets and caller-controlled pagination", async () => {
  const argv = ["events", "fee-changes", "--event-ticker", "EVENT", "--limit", "2", "--cursor", "page+2/="];
  const parsed = parseArguments(argv);
  const request = buildRequest(parsed.definition, parsed.values);
  assert.equal(request.endpoint, "/events/fee_changes");
  assert.deepEqual(request.query, {event_ticker: "EVENT", limit: 2, cursor: "page+2/="});
  const body = {event_fee_changes: [{id: "change", event_ticker: "EVENT", series_ticker: "SERIES", fee_type_override: null, fee_multiplier_override: null, scheduled_ts: "2026-10-20T00:00:00Z", unknown: "0.0100"}], cursor: "next", extra: false};
  let calls = 0;
  const result = await executeRequest(parsed.definition, request, {fetchImpl: async (url, init) => {
    calls += 1;
    assert.equal(new URL(url).searchParams.get("cursor"), "page+2/=");
    assert.equal(init.method, "GET");
    assert.equal(init.credentials, "omit");
    assert.equal(init.headers.authorization, undefined);
    return jsonResponse(body);
  }});
  assert.equal(calls, 1);
  assert.deepEqual(result.data, body);
  assert.equal(result.count, 1);
  const defaults = parseArguments(["events", "fee-changes"]);
  assert.deepEqual(buildRequest(defaults.definition, defaults.values).query, {limit: 10});
  const empty = await invoke(["events", "fee-changes"], {fetchImpl: async () => jsonResponse({event_fee_changes: [], cursor: ""})});
  assert.equal(empty.exitCode, 0);
  assert.equal(yamlScalar(empty.stdout, "count"), 0);
});

test("event fee changes reject invalid options before requests and invalid shapes atomically", async () => {
  let calls = 0;
  for (const flags of [["--limit", "0"], ["--limit", "1001"], ["--event-ticker", "../orders"], ["--all"], ["--show-historical", "true"]]) {
    const result = await invoke(["events", "fee-changes", ...flags], {fetchImpl: async () => { calls += 1; }});
    assert.equal(result.exitCode, 2);
    assert.equal(result.stdout, "");
  }
  assert.equal(calls, 0);
  for (const body of [{}, {event_fee_changes: null}, {event_fee_changes: {}}]) {
    const result = await invoke(["events", "fee-changes"], {fetchImpl: async () => jsonResponse(body)});
    assert.equal(result.exitCode, 1);
    assert.equal(result.stdout, "");
    assert.equal(yamlErrorCode(result.stderr), "upstream_shape_error");
  }
  const help = await invoke(["events", "fee-changes", "--help"]);
  assert.match(help.stdout, /--event-ticker/);
  assert.match(help.stdout, /--cursor/);
});

test("milestone discovery maps filters, preserves the response, and leaves pagination caller-controlled", async () => {
  const argv = ["milestones", "--category", "Sports", "--competition", "College Football", "--type", "football_game", "--source-id", "provider:123", "--related-event-ticker", "EVENT", "--min-updated-ts", "0", "--cursor", "page+2/="];
  const parsed = parseArguments(argv);
  const request = buildRequest(parsed.definition, parsed.values);
  assert.deepEqual(request.query, {limit: 10, cursor: "page+2/=", category: "Sports", competition: "College Football", type: "football_game", source_id: "provider:123", related_event_ticker: "EVENT", min_updated_ts: 0});
  const body = {milestones: [{id: "abc-123", start_date: "2026-10-17T19:00:00Z", related_event_tickers: ["EVENT"], details: {score: null, precise: "0.0100"}}], cursor: "next", unknown: false};
  let calls = 0;
  const fetchImpl = async (url, options) => {
    calls += 1;
    assert.equal(new URL(url).pathname, "/trade-api/v2/milestones");
    assert.equal(new URL(url).searchParams.get("competition"), "College Football");
    assert.equal(new URL(url).searchParams.get("cursor"), "page+2/=");
    assert.equal(options.method, "GET");
    assert.equal(options.credentials, "omit");
    assert.equal(Object.keys(options.headers).some((key) => /authorization|kalshi-access/i.test(key)), false);
    return jsonResponse(body);
  };
  const result = await executeRequest(parsed.definition, request, {fetchImpl});
  assert.deepEqual(result.data, body);
  assert.equal(result.count, 1);
  assert.equal(calls, 1);
  const cli = await invoke(argv, {fetchImpl});
  assert.equal(cli.exitCode, 0);
  assert.equal(cli.stderr, "");
  assert.match(cli.stdout, /score: null/);
  assert.match(cli.stdout, /precise: "0.0100"/);
  assert.match(cli.stdout, /cursor: next/);
  assert.equal(calls, 2);
});

test("milestones can be bounded by scheduled start independently of metadata updates", async () => {
  const timestamp = "2026-10-17T12:34:56.123-04:00";
  const parsed = parseArguments(["milestones", "--minimum-start-date", timestamp, "--min-updated-ts", "0"]);
  const request = buildRequest(parsed.definition, parsed.values);
  assert.deepEqual(request.query, {limit: 10, minimum_start_date: timestamp, min_updated_ts: 0});
  let calls = 0;
  const result = await invoke(["milestones", "--minimum-start-date", timestamp], {
    fetchImpl: async (url) => {
      calls += 1;
      assert.equal(new URL(url).searchParams.get("minimum_start_date"), timestamp);
      assert.equal(new URL(url).searchParams.has("min_updated_ts"), false);
      return jsonResponse({milestones: [], cursor: ""});
    }
  });
  assert.equal(result.exitCode, 0);
  assert.equal(result.stderr, "");
  assert.equal(calls, 1);
  const blank = await invoke(["milestones", "--minimum-start-date", " "], {fetchImpl: async () => { calls += 1; }});
  assert.equal(blank.exitCode, 2);
  assert.equal(blank.stdout, "");
  assert.equal(calls, 1);
});

test("milestone lookup uses a discovered ID and validates both response shapes", async () => {
  const parsed = parseArguments(["milestones", "get", "--milestone-id", "abc-123"]);
  const request = buildRequest(parsed.definition, parsed.values);
  assert.equal(request.url, `${BASE_URL}/milestones/abc-123`);
  assert.deepEqual(request.query, {});
  const body = {milestone: {id: "abc-123", details: {unknown: null}}};
  const result = await executeRequest(parsed.definition, request, {fetchImpl: async () => jsonResponse(body)});
  assert.deepEqual(result.data, body);
  assert.equal(result.count, 1);
  for (const [argv, bodies] of [
    [["milestones"], [{}, {milestones: {}}, {milestones: null}]],
    [["milestones", "get", "--milestone-id", "abc-123"], [{}, {milestone: []}, {milestone: null}]]
  ]) {
    for (const invalid of bodies) {
      const cli = await invoke(argv, {fetchImpl: async () => jsonResponse(invalid)});
      assert.equal(cli.exitCode, 1);
      assert.equal(cli.stdout, "");
      assert.equal(yamlErrorCode(cli.stderr), "upstream_shape_error");
    }
  }
  const empty = await invoke(["milestones"], {fetchImpl: async () => jsonResponse({milestones: [], cursor: ""})});
  assert.equal(empty.exitCode, 0);
  assert.equal(yamlScalar(empty.stdout, "count"), 0);
});

test("milestone help and invalid invocations never fetch", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; };
  for (const argv of [["milestones", "--help"], ["milestones", "get", "--help"]]) {
    const result = await invoke(argv, {fetchImpl});
    assert.equal(result.exitCode, 0);
    assert.match(result.stdout, /milestone/i);
  }
  for (const argv of [
    ["milestones", "get"], ["milestones", "get", "--milestone-id", "../orders"],
    ["milestones", "--limit", "0"], ["milestones", "--limit", "201"],
    ["milestones", "--min-updated-ts", "-1"], ["milestones", "--category", " "],
    ["milestones", "--all"], ["milestones", "--url", "https://example.com"]
  ]) {
    const result = await invoke(argv, {fetchImpl});
    assert.equal(result.exitCode, 2);
    assert.equal(result.stdout, "");
  }
  assert.equal(calls, 0);
});

test("sports discovery preserves filters, provider ordering, nulls, and unknown fields", async () => {
  const body = {
    filters_by_sports: {Football: {scopes: ["Game"], competitions: ["College"]}},
    sport_ordering: ["Football", "Basketball"],
    unknown: {precise: "0.0100", nullable: null}
  };
  const parsed = parseArguments(["series", "sports"]);
  const request = buildRequest(parsed.definition, parsed.values);
  assert.deepEqual(request.query, {});
  let calls = 0;
  const fetchImpl = async (url, options) => {
    calls += 1;
    assert.equal(url, `${BASE_URL}/search/filters_by_sport`);
    assert.equal(options.method, "GET");
    assert.equal(options.credentials, "omit");
    assert.equal(Object.keys(options.headers).some((key) => /authorization|kalshi-access/i.test(key)), false);
    return jsonResponse(body);
  };
  const result = await executeRequest(parsed.definition, request, {fetchImpl});
  assert.deepEqual(result.data, body);
  assert.equal(result.count, 1);
  const cli = await invoke(["series", "sports"], {fetchImpl});
  assert.equal(cli.exitCode, 0);
  assert.equal(cli.stderr, "");
  assert.match(cli.stdout, /filters_by_sports:/);
  assert.match(cli.stdout, /sport_ordering:/);
  assert.match(cli.stdout, /nullable: null/);
  assert.equal(calls, 2);
});

test("sports discovery validates the provider shape and remains offline for help and invalid flags", async () => {
  for (const body of [{}, {filters_by_sports: null}, {filters_by_sports: []}, {filters_by_sports: "Football"}]) {
    const result = await invoke(["series", "sports"], {fetchImpl: async () => jsonResponse(body)});
    assert.equal(result.exitCode, 1);
    assert.equal(result.stdout, "");
    assert.equal(yamlErrorCode(result.stderr), "upstream_shape_error");
  }
  let calls = 0;
  const fetchImpl = async () => { calls += 1; throw new Error("unexpected network"); };
  const help = await invoke(["series", "sports", "--help"], {fetchImpl});
  assert.equal(help.exitCode, 0);
  assert.match(help.stdout, /series sports/);
  const invalid = await invoke(["series", "sports", "--category", "Sports"], {fetchImpl});
  assert.equal(invalid.exitCode, 2);
  assert.equal(invalid.stdout, "");
  assert.equal(calls, 0);
});

test("exchange commands preserve status and schedule data with one unauthenticated GET", async () => {
  for (const [name, body] of [
    ["status", {exchange_active: false, trading_active: false, exchange_estimated_resume_time: null, unknown: "0.0100"}],
    ["schedule", {schedule: {standard_hours: [], maintenance_windows: [{start_datetime: "2026-10-15T00:00:00Z", end_datetime: "2026-10-15T01:00:00Z"}]}, unknown: null}]
  ]) {
    const parsed = parseArguments(["exchange", name]);
    const request = buildRequest(parsed.definition, parsed.values);
    let calls = 0;
    const result = await executeRequest(parsed.definition, request, {fetchImpl: async (url, options) => {
      calls += 1;
      assert.equal(url, `${BASE_URL}/exchange/${name}`);
      assert.equal(options.method, "GET");
      assert.equal(options.credentials, "omit");
      assert.equal(options.headers.authorization, undefined);
      return jsonResponse(body);
    }});
    assert.equal(calls, 1);
    assert.deepEqual(result.query, {});
    assert.deepEqual(result.data, body);
    assert.equal(result.count, 1);
    const cli = await invoke(["exchange", name], {fetchImpl: async () => jsonResponse(body)});
    assert.equal(cli.exitCode, 0);
    assert.equal(cli.stderr, "");
    assert.match(cli.stdout, /count: 1/);
    assert.match(cli.stdout, /unknown:/);
  }
});

test("exchange shape failures leave stdout empty", async () => {
  for (const [name, body] of [["status", {}], ["status", {exchange_active: "false"}], ["status", {exchange_active: null}], ["schedule", {schedule: []}]]) {
    const result = await invoke(["exchange", name], {fetchImpl: async () => jsonResponse(body)});
    assert.equal(result.exitCode, 1);
    assert.equal(result.stdout, "");
    assert.equal(yamlErrorCode(result.stderr), "upstream_shape_error");
  }
});

test("exchange help and invalid options never request data", async () => {
  for (const name of ["status", "schedule"]) {
    let calls = 0;
    const options = {fetchImpl: async () => { calls += 1; }};
    assert.equal((await invoke(["exchange", name, "--help"], options)).exitCode, 0);
    const invalid = await invoke(["exchange", name, "--limit", "10"], options);
    assert.equal(invalid.exitCode, 2);
    assert.equal(invalid.stdout, "");
    assert.equal(calls, 0);
  }
});

test("market get maps an encoded path and preserves the raw provider document", async () => {
  const raw = {
    market: {
      ticker: "KXNCAAFGAME-TEST",
      yes_bid_dollars: "0.4100",
      yes_ask_dollars: "0.4300",
      volume_fp: "1234.00",
      nullable_field: null,
      future_field: {kept: true}
    }
  };
  const rawText = JSON.stringify(raw);
  const calls = [];
  const dates = [new Date("2026-08-04T20:00:00.000Z"), new Date("2026-08-04T20:00:00.125Z")];
  const result = await invoke(["markets", "get", "--ticker", "KXNCAAFGAME-TEST"], {
    now: () => dates.shift(),
    fetchImpl: async (url, options) => {
      calls.push({url, options});
      return new Response(rawText, {status: 200, headers: {"content-type": "application/json"}});
    }
  });

  assert.equal(result.exitCode, 0);
  assert.equal(result.stderr, "");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${BASE_URL}/markets/KXNCAAFGAME-TEST`);
  assert.equal(calls[0].options.method, "GET");
  assert.equal(calls[0].options.redirect, "error");
  assert.equal(calls[0].options.credentials, "omit");
  assert.equal(calls[0].options.headers.authorization, undefined);
  assert.equal(calls[0].options.headers["user-agent"], `@jvorndran/kalshi-cli/${VERSION}`);

  assert.equal(yamlScalar(result.stdout, "count"), 1);
  assert.equal(yamlScalar(result.stdout, "requested_at"), "2026-08-04T20:00:00.000Z");
  assert.equal(yamlScalar(result.stdout, "observed_at"), "2026-08-04T20:00:00.125Z");
  assert.equal(yamlScalar(result.stdout, "response_sha256"), `sha256:${createHash("sha256").update(rawText).digest("hex")}`);
  assert.match(result.stdout, /data:\n  market:\n    ticker: KXNCAAFGAME-TEST/);
  assert.match(result.stdout, /yes_bid_dollars: "0\.4100"/);
  assert.match(result.stdout, /nullable_field: null/);
  assert.match(result.stdout, /future_field:\n      kept: true/);
  assert.ok(result.stdout.endsWith("\n"));
  assert.ok(!result.stdout.endsWith("\n\n"));
});

test("provider number lexemes remain lossless in CLI output", async () => {
  const rawText = '{"markets":[{"ticker":"TEST","unsafe_integer":9007199254740993,"large_exponent":1e400}]}';
  const result = await invoke(["markets"], {
    fetchImpl: async () => new Response(rawText, {status: 200, headers: {"content-type": "application/json"}})
  });

  assert.equal(result.exitCode, 0);
  assert.equal(result.stderr, "");
  assert.match(result.stdout, /unsafe_integer: 9007199254740993/);
  assert.match(result.stdout, /large_exponent: 1e400/);
  assert.equal(yamlScalar(result.stdout, "count"), 1);
});

test("series list and series get use different response-shape contracts", async () => {
  const list = await invoke(["series", "--category", "Sports", "--include-volume=false"], {
    fetchImpl: async (url) => {
      assert.equal(url, `${BASE_URL}/series?category=Sports&include_volume=false`);
      return jsonResponse({series: [{ticker: "KXNCAAFGAME"}]});
    }
  });
  assert.equal(list.exitCode, 0);
  assert.equal(yamlScalar(list.stdout, "count"), 1);

  const get = await invoke(["series", "get", "--series-ticker", "KXNCAAFGAME"], {
    fetchImpl: async () => jsonResponse({series: {ticker: "KXNCAAFGAME"}})
  });
  assert.equal(get.exitCode, 0);
  assert.match(get.stdout, /data:\n  series:\n    ticker: KXNCAAFGAME/);
});

test("oversized unpaginated series results fail without polluting stdout", async () => {
  const result = await invoke(["series", "--category", "Sports"], {
    fetchImpl: async () => jsonResponse({series: [{ticker: "TEST", padding: "x".repeat(SERIES_MAX_RESPONSE_BYTES)}]})
  });

  assert.equal(result.exitCode, 1);
  assert.equal(result.stdout, "");
  assert.equal(yamlErrorCode(result.stderr), "response_too_large");
  assert.match(yamlScalar(result.stderr, "hint", 2), /kalshi series tags/);
});

test("YAML rendering quotes ambiguous strings and preserves nulls and empty collections", () => {
  const provider = parseLosslessJson('{"true":".5","values":["true","2026-08-05T00:00:00Z","0.5600",null,{},[]]}');
  assert.equal(renderYamlDocument({data: provider}), [
    "data:",
    '  "true": ".5"',
    "  values:",
    '    - "true"',
    '    - "2026-08-05T00:00:00Z"',
    '    - "0.5600"',
    "    - null",
    "    - {}",
    "    - []",
    ""
  ].join("\n"));
});

test("options map exactly and pagination remains caller-controlled", () => {
  const parsed = parseArguments([
    "events", "--limit", "25", "--cursor", "next_page", "--series-ticker", "KXNCAAFGAME",
    "--status", "open", "--with-nested-markets", "false"
  ]);
  const request = buildRequest(parsed.definition, parsed.values);
  assert.deepEqual(request.query, {
    limit: 25,
    cursor: "next_page",
    with_nested_markets: false,
    status: "open",
    series_ticker: "KXNCAAFGAME"
  });
  assert.equal(
    request.url,
    `${BASE_URL}/events?limit=25&cursor=next_page&with_nested_markets=false&status=open&series_ticker=KXNCAAFGAME`
  );
});

test("paginated list commands default to a small caller-visible page", () => {
  for (const argv of [["events"], ["markets"], ["markets", "trades"], ["historical", "markets"], ["historical", "trades"]]) {
    const parsed = parseArguments(argv);
    const request = buildRequest(parsed.definition, parsed.values);
    assert.equal(request.query.limit, 10, parsed.definition.name);
    assert.match(request.url, /[?&]limit=10(?:&|$)/);
  }
});

test("series help explains its required filter and safety cap", async () => {
  const result = await invoke(["series", "--help"]);
  assert.equal(result.exitCode, 0);
  assert.match(result.stdout, /List filtered public market series \(requires a filter\)/);
  assert.match(result.stdout, /Supply one of --category, --tags, or --min-updated-ts/);
  assert.match(result.stdout, /over 64 KiB/);
});

test("formatted YAML output is capped without writing partial stdout", async () => {
  const result = await invoke(["markets", "--limit", "1"], {
    fetchImpl: async () => jsonResponse({markets: [{ticker: "TEST", padding: "x".repeat(MAX_OUTPUT_BYTES)}]})
  });

  assert.equal(result.exitCode, 1);
  assert.equal(result.stdout, "");
  assert.equal(yamlErrorCode(result.stderr), "output_too_large");
  assert.match(yamlScalar(result.stderr, "message", 2), /Formatted YAML output exceeds/);
  assert.match(yamlScalar(result.stderr, "hint", 2), /smaller --limit/);
});

test("batch candles accept arbitrary positive minute intervals and normalize ticker CSV", () => {
  const parsed = parseArguments([
    "markets", "candlesticks", "batch",
    "--market-tickers", "AAA, BBB",
    "--start-ts", "100",
    "--end-ts", "200",
    "--period-interval", "5"
  ]);
  const request = buildRequest(parsed.definition, parsed.values);
  assert.deepEqual(request.query, {
    market_tickers: "AAA,BBB",
    start_ts: 100,
    end_ts: 200,
    period_interval: 5
  });
});

for (const [name, argv, code, message] of [
  ["unknown options", ["markets", "--all"], "unknown_option", "--all"],
  ["duplicate options", ["markets", "--limit", "1", "--limit", "2"], "duplicate_option", "more than once"],
  ["unfiltered unpaginated series", ["series"], "invalid_query", "unpaginated endpoint"],
  ["missing required values", ["markets", "get"], "missing_required_option", "--ticker is required"],
  ["invalid tickers", ["markets", "get", "--ticker", "../orders"], "invalid_argument", "ticker"],
  ["invalid event ticker CSV values", ["events", "--tickers", "GOOD,../orders"], "invalid_argument", "invalid ticker"],
  ["invalid live-market ticker CSV values", ["markets", "--tickers", "GOOD,../orders"], "invalid_argument", "invalid ticker"],
  ["invalid historical-market ticker CSV values", ["historical", "markets", "--tickers", "GOOD,../orders"], "invalid_argument", "invalid ticker"],
  ["invalid candle ranges", ["markets", "candlesticks", "--series-ticker", "SERIES", "--ticker", "MARKET", "--start-ts", "2", "--end-ts", "1", "--period-interval", "60"], "invalid_query", "less than or equal"],
  ["invalid candle intervals", ["markets", "candlesticks", "--series-ticker", "SERIES", "--ticker", "MARKET", "--start-ts", "1", "--end-ts", "2", "--period-interval", "5"], "invalid_argument", "one of"],
  ["reversed market timestamp ranges", ["markets", "--min-created-ts", "2", "--max-created-ts", "1"], "invalid_query", "minimum created timestamp"],
  ["incompatible live market filters", ["markets", "--min-updated-ts", "1", "--status", "open"], "invalid_query", "cannot be combined"],
  ["multiple historical primary filters", ["historical", "markets", "--series-ticker", "SERIES", "--event-ticker", "EVENT"], "invalid_query", "only one"]
]) {
  test(`${name} fail locally without a network request`, async () => {
    let calls = 0;
    const result = await invoke(argv, {fetchImpl: async () => { calls += 1; }});
    assert.equal(result.exitCode, 2);
    assert.equal(result.stdout, "");
    assert.equal(yamlErrorCode(result.stderr), code);
    assert.match(yamlScalar(result.stderr, "message", 2), new RegExp(message.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"));
    assert.equal(calls, 0);
  });
}

test("historical cutoff validates and counts the string cutoff", async () => {
  const result = await invoke(["historical", "cutoff"], {
    fetchImpl: async () => jsonResponse({
      market_settled_ts: "2026-06-05T00:00:00Z",
      trades_created_ts: "2026-06-05T00:00:00Z"
    })
  });
  assert.equal(result.exitCode, 0);
  assert.equal(yamlScalar(result.stdout, "count"), 1);
});

test("provider errors are normalized without leaking arbitrary request headers", async () => {
  const result = await invoke(["markets", "--limit", "1"], {
    fetchImpl: async () => jsonResponse({error: {code: "rate_limited", message: "Slow down", details: "public quota"}}, {status: 429})
  });
  assert.equal(result.exitCode, 1);
  assert.equal(result.stdout, "");
  assert.equal(yamlErrorCode(result.stderr), "kalshi_http_error");
  assert.equal(yamlScalar(result.stderr, "status", 2), 429);
  assert.equal(yamlScalar(result.stderr, "message", 2), "Slow down");
  assert.match(yamlScalar(result.stderr, "hint", 2), /caller-controlled/);
  assert.equal(yamlScalar(result.stderr, "endpoint", 2), "/markets");
  assert.match(result.stderr, /query:\n    limit: 1/);
});

test("deep provider error details are bounded and remain structured", async () => {
  const nesting = 12_000;
  const rawText = `{"error":{"message":"Nested failure","details":${"[".repeat(nesting)}null${"]".repeat(nesting)}}}`;
  const result = await invoke(["markets"], {
    fetchImpl: async () => new Response(rawText, {status: 500, headers: {"content-type": "application/json"}})
  });

  assert.equal(result.exitCode, 1);
  assert.equal(result.stdout, "");
  assert.equal(yamlErrorCode(result.stderr), "kalshi_http_error");
  assert.equal(yamlScalar(result.stderr, "message", 2), "Nested failure");
  assert.match(result.stderr, /truncated/);
});

test("unexpected provider shapes fail closed", async () => {
  const result = await invoke(["markets"], {fetchImpl: async () => jsonResponse({markets: {not: "an array"}})});
  assert.equal(result.exitCode, 1);
  assert.equal(yamlErrorCode(result.stderr), "upstream_shape_error");
});

test("response-size limits are enforced before reading the body", async () => {
  const parsed = parseArguments(["markets"]);
  const request = buildRequest(parsed.definition, parsed.values);
  await assert.rejects(
    executeRequest(parsed.definition, request, {
      maxResponseBytes: 10,
      fetchImpl: async () => new Response("{}", {headers: {"content-length": "11"}})
    }),
    (error) => error.code === "response_too_large" && error.endpoint === "/markets"
  );
});

test("response-size limits are enforced while reading chunked bodies", async () => {
  const parsed = parseArguments(["markets"]);
  const request = buildRequest(parsed.definition, parsed.values);
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("123456"));
      controller.enqueue(new TextEncoder().encode("789012"));
      controller.close();
    }
  });
  await assert.rejects(
    executeRequest(parsed.definition, request, {
      maxResponseBytes: 10,
      fetchImpl: async () => new Response(body, {headers: {"content-type": "application/json"}})
    }),
    (error) => error.code === "response_too_large" && error.endpoint === "/markets"
  );
});

for (const [name, response, code] of [
  ["empty", new Response("", {status: 200}), "upstream_empty_response"],
  ["non-JSON", new Response("not json", {status: 200}), "upstream_invalid_json"]
]) {
  test(`${name} upstream responses return stable errors`, async () => {
    const result = await invoke(["markets"], {fetchImpl: async () => response});
    assert.equal(result.exitCode, 1);
    assert.equal(yamlErrorCode(result.stderr), code);
  });
}

test("timeouts abort the public request and return a stable error", async () => {
  const result = await invoke(["markets"], {
    timeoutMs: 5,
    fetchImpl: async (_url, {signal}) => new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), {once: true});
    })
  });
  assert.equal(result.exitCode, 1);
  assert.equal(yamlErrorCode(result.stderr), "network_timeout");
});

test("timeouts also interrupt a stalled response body", async () => {
  const result = await invoke(["markets"], {
    timeoutMs: 5,
    fetchImpl: async (_url, {signal}) => new Response(new ReadableStream({
      start(controller) {
        signal.addEventListener("abort", () => controller.error(signal.reason), {once: true});
      }
    }))
  });
  assert.equal(result.exitCode, 1);
  assert.equal(yamlErrorCode(result.stderr), "network_timeout");
});

test("event metadata makes one credential-free GET and preserves the complete provider response", async () => {
  const body = {
    image_url: "https://example.com/event.png",
    featured_image_url: null,
    market_details: [{market_ticker: "EVENT-A", image_url: "", color_code: "#123456"}],
    settlement_sources: [{name: "Official source", url: "https://example.com/results"}],
    competition: "College Football",
    competition_scope: "Game",
    future_field: {amount_fp: "1.2300", available: false}
  };
  let calls = 0;
  const parsed = parseArguments(["events", "metadata", "--event-ticker", "EVENT"]);
  const request = buildRequest(parsed.definition, parsed.values);
  const result = await executeRequest(parsed.definition, request, {
    fetchImpl: async (url, init) => {
      calls += 1;
      assert.equal(url, `${BASE_URL}/events/EVENT/metadata`);
      assert.equal(init.method, "GET");
      assert.equal(init.credentials, "omit");
      assert.deepEqual(Object.keys(init.headers).sort(), ["accept", "user-agent"]);
      return jsonResponse(body);
    }
  });
  assert.equal(calls, 1);
  assert.equal(result.count, 1);
  assert.deepEqual(result.query, {});
  assert.deepEqual(result.data, body);
  const rendered = renderYamlDocument(result);
  assert.match(rendered, /featured_image_url: null/);
  assert.match(rendered, /amount_fp: "1.2300"/);
});

test("event metadata requires a safe event ticker before any request and documents the lookup", async () => {
  for (const flags of [[], ["--event-ticker", " "], ["--event-ticker", "../account"], ["--event-ticker", "EVENT", "--url", "https://example.com"]]) {
    let calls = 0;
    const result = await invoke(["events", "metadata", ...flags], {fetchImpl: async () => { calls += 1; }});
    assert.equal(result.exitCode, 2);
    assert.equal(result.stdout, "");
    assert.equal(calls, 0);
  }
  const help = await invoke(["events", "metadata", "--help"]);
  assert.equal(help.exitCode, 0);
  assert.match(help.stdout, /--event-ticker/);
  assert.match(help.stdout, /settlement sources/i);
});

test("event metadata accepts empty image strings and rejects a missing or invalid primary field atomically", async () => {
  const valid = await invoke(["events", "metadata", "--event-ticker", "EVENT"], {
    fetchImpl: async () => jsonResponse({image_url: "", market_details: [], settlement_sources: []})
  });
  assert.equal(valid.exitCode, 0);
  assert.equal(yamlScalar(valid.stdout, "count"), 1);
  for (const body of [{}, {image_url: null}, {image_url: []}]) {
    const result = await invoke(["events", "metadata", "--event-ticker", "EVENT"], {fetchImpl: async () => jsonResponse(body)});
    assert.equal(result.exitCode, 1);
    assert.equal(result.stdout, "");
    assert.equal(yamlErrorCode(result.stderr), "upstream_shape_error");
  }
});

test("catalog pagination discovery partitions installed commands offline", async () => {
  const options = {fetchImpl: async () => assert.fail("must not fetch")};
  for (const pagination of ["cursor", "none"]) {
    const result = await invoke(["commands", "--pagination", pagination], options);
    assert.equal(result.exitCode, 0, result.stderr);
    const expected = COMMANDS.filter(({options}) =>
      options.some(({flag}) => flag === "cursor") === (pagination === "cursor"));
    assert.deepEqual(Array.from(result.stdout.matchAll(/^  - command: (.+)$/gm), ([, name]) => name),
      expected.map(({name}) => name));
    assert.match(result.stdout, new RegExp(`count: ${expected.length}\\n`));
    assert.match(result.stdout, new RegExp(`  pagination: ${pagination}\\n`));
    assert.equal(result.stderr, "");
  }
});

test("catalog pagination composes with group search and option filters", async () => {
  const options = {fetchImpl: async () => assert.fail("must not fetch")};
  const result = await invoke(["commands", "--group", "historical", "--search", "trades",
    "--option", "ticker", "--pagination= cursor "], options);
  assert.equal(result.exitCode, 0);
  assert.match(result.stdout, /count: 1\ncommands:\n  - command: historical trades\n/);
  assert.match(result.stdout, /  pagination: cursor\n/);
  const empty = await invoke(["commands", "--option", "cursor", "--pagination", "none"], options);
  assert.equal(empty.exitCode, 0);
  assert.match(empty.stdout, /count: 0\ncommands: \[\]/);
  const help = await invoke(["commands", "--help"], options);
  assert.match(help.stdout, /--pagination <value>.*cursor.*none/);
});

test("catalog pagination rejects malformed filters locally", async () => {
  for (const flags of [["--pagination"], ["--pagination", " "], ["--pagination", "offset"],
    ["--pagination", "Cursor"], ["--pagination", "cursor", "--pagination", "none"]]) {
    const result = await invoke(["commands", ...flags], {fetchImpl: async () => assert.fail("must not fetch")});
    assert.equal(result.exitCode, 2);
    assert.equal(result.stdout, "");
    assert.notEqual(result.stderr, "");
  }
});


test("catalog result types partition installed public routes offline", async () => {
  for (const type of [...new Set(COMMANDS.map(({resultType}) => resultType))]) {
    const result = await invoke(["commands", "--result-type", type], {fetchImpl: async () => assert.fail("must not fetch")});
    assert.equal(result.exitCode, 0, result.stderr);
    const expected = COMMANDS.filter(({resultType}) => resultType === type);
    assert.deepEqual(Array.from(result.stdout.matchAll(/^  - command: (.+)$/gm), ([, name]) => name), expected.map(({name}) => name));
    assert.match(result.stdout, new RegExp(`count: ${expected.length}\\n`));
    assert.match(result.stdout, new RegExp(`  result_type: ${type}\\n`));
    assert.equal(result.stderr, "");
  }
});

test("catalog result type composes with every existing discovery filter", async () => {
  const noFetch = {fetchImpl: async () => assert.fail("must not fetch")};
  const result = await invoke(["commands", "--group", "markets", "--search", "orderbook",
    "--option", "ticker", "--pagination", "none", "--result-type= object "], noFetch);
  assert.equal(result.exitCode, 0, result.stderr);
  assert.match(result.stdout, /count: 1\ncommands:\n  - command: markets orderbook\n/);
  assert.match(result.stdout, /  result_type: object\n/);
  const empty = await invoke(["commands", "--pagination", "cursor", "--result-type", "object"], noFetch);
  assert.equal(empty.exitCode, 0);
  assert.match(empty.stdout, /count: 0\ncommands: \[\]/);
  const help = await invoke(["commands", "--help"], noFetch);
  assert.match(help.stdout, /--result-type <value>.*array.*object.*string.*boolean/);
});

test("catalog result type rejects malformed values without fetching", async () => {
  for (const flags of [["--result-type"], ["--result-type", " "], ["--result-type", "Object"],
    ["--result-type", "unknown"], ["--result-type", "array", "--result-type", "object"]]) {
    const result = await invoke(["commands", ...flags], {fetchImpl: async () => assert.fail("must not fetch")});
    assert.equal(result.exitCode, 2);
    assert.equal(result.stdout, "");
    assert.notEqual(result.stderr, "");
  }
});


test("catalog boolean results discover exchange, flight and weather availability and document the type", async () => {
  const options = {fetchImpl: async () => assert.fail("must not fetch")};
  const result = await invoke(["commands", "--result-type", "boolean"], options);
  assert.equal(result.exitCode, 0, result.stderr);
  assert.match(result.stdout, /count: 3\ncommands:\n  - command: exchange status\n/);
  assert.match(result.stdout, /  - command: flights availability\n/);
  assert.match(result.stdout, /  - command: weather availability\n/);
  assert.match(result.stdout, /  result_type: boolean\n/);
  const help = await invoke(["commands", "--help"], options);
  assert.match(help.stdout, /--result-type <value>.*boolean/);
});


test("catalog discovers explicitly required options without fetching", async () => {
  const noFetch = {fetchImpl: async () => assert.fail("must not fetch")};
  for (const flag of [...new Set(COMMANDS.flatMap(({options}) => options.filter(({required}) => required).map(({flag}) => flag)))]) {
    const result = await invoke(["commands", "--required-option", flag], noFetch);
    assert.equal(result.exitCode, 0, flag);
    assert.equal(result.stderr, "");
    const expected = COMMANDS.filter(({options}) => options.some((opt) => opt.flag === flag && opt.required));
    assert.deepEqual(Array.from(result.stdout.matchAll(/^  - command: (.+)$/gm), ([, name]) => name), expected.map(({name}) => name));
    assert.match(result.stdout, new RegExp(`count: ${expected.length}\\n`));
    assert.match(result.stdout, new RegExp(`  required_option: ${flag}\\n`));
  }
  const help = await invoke(["commands", "--help"], noFetch);
  assert.match(help.stdout, /--required-option <value>.*explicitly required/);
});

test("required option discovery composes with all catalog filters", async () => {
  const noFetch = {fetchImpl: async () => assert.fail("must not fetch")};
  const result = await invoke(["commands", "--group", "historical", "--search", "candlesticks",
    "--option", "period-interval", "--pagination", "none", "--result-type", "array",
    "--required-option= ticker "], noFetch);
  assert.equal(result.exitCode, 0);
  assert.match(result.stdout, /count: 1\ncommands:\n  - command: historical markets candlesticks\n/);
  assert.match(result.stdout, /  required_option: ticker\n/);
  const empty = await invoke(["commands", "--group", "exchange", "--required-option", "ticker"], noFetch);
  assert.equal(empty.exitCode, 0);
  assert.match(empty.stdout, /count: 0\ncommands: \[\]/);
});

test("required option discovery rejects unsupported and malformed names locally", async () => {
  for (const flags of [["--required-option"], ["--required-option", " "], ["--required-option", "Ticker"],
    ["--required-option", "cursor"], ["--required-option", "--ticker"],
    ["--required-option", "ticker", "--required-option", "ticker"]]) {
    const result = await invoke(["commands", ...flags], {fetchImpl: async () => assert.fail("must not fetch")});
    assert.equal(result.exitCode, 2, flags.join(" "));
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /^error:/);
  }
});


test("weather availability uses one public GET and preserves provider domains and variables", async () => {
  const body = {enabled: false, domains: [{name: "CONUS", bounds: [0, 1.23456789]}],
    variables: [{variable: "precip", domains: []}], future: null};
  let calls = 0;
  const parsed = parseArguments(["weather", "availability"]);
  const result = await executeRequest(parsed.definition, buildRequest(parsed.definition, parsed.values), {
    fetchImpl: async (url, init) => {
      calls += 1;
      assert.equal(url, `${BASE_URL}/weather_point_markets/availability`);
      assert.equal(init.method, "GET");
      assert.equal(init.credentials, "omit");
      assert.deepEqual(Object.keys(init.headers).sort(), ["accept", "user-agent"]);
      return jsonResponse(body);
    }
  });
  assert.equal(calls, 1);
  assert.equal(result.count, 1);
  assert.deepEqual(result.query, {});
  assert.deepEqual(result.data, body);
  const help = await invoke(["weather", "availability", "--help"]);
  assert.match(help.stdout, /Existing markets are unaffected/);
  assert.match(help.stdout, /open water/);
});

test("weather availability works in offline plans and rejects unsupported filters", async () => {
  const options = {fetchImpl: async () => assert.fail("must not fetch")};
  for (const flags of [["--limit", "1"], ["--cursor", "next"], ["--city", "miami"],
    ["--latitude", "25"], ["--variable", "precip"], ["--all"], ["--api-key", "unused"]]) {
    const result = await invoke(["weather", "availability", ...flags], options);
    assert.equal(result.exitCode, 2);
    assert.equal(result.stdout, "");
  }
  const plan = await invoke(["plan", "weather", "availability"], options);
  assert.equal(plan.exitCode, 0);
  assert.match(plan.stdout, /endpoint: \/weather_point_markets\/availability/);
  const description = await invoke(["describe", "weather", "availability"], options);
  assert.equal(description.exitCode, 0);
  assert.match(description.stdout, /result_key: enabled/);
  assert.match(description.stdout, /result_type: boolean/);
});

test("weather availability preserves false and empty lists and fails atomically", async () => {
  const valid = await invoke(["weather", "availability"], {
    fetchImpl: async () => jsonResponse({enabled: false, domains: [], variables: []})
  });
  assert.equal(valid.exitCode, 0);
  assert.match(valid.stdout, /count: 1/);
  assert.match(valid.stdout, /data:\n  enabled: false/);
  for (const body of [{}, {enabled: null}, {enabled: "true"}]) {
    const result = await invoke(["weather", "availability"], {fetchImpl: async () => jsonResponse(body)});
    assert.equal(result.exitCode, 1);
    assert.equal(result.stdout, "");
    assert.equal(yamlErrorCode(result.stderr), "upstream_shape_error");
  }
  let calls = 0;
  const failed = await invoke(["weather", "availability"], {fetchImpl: async () => {
    calls += 1;
    return jsonResponse({message: "Service unavailable"}, {status: 500});
  }});
  assert.equal(calls, 1);
  assert.equal(failed.exitCode, 1);
  assert.equal(failed.stdout, "");
  const large = await invoke(["weather", "availability"], {
    fetchImpl: async () => jsonResponse({enabled: true, future: "x".repeat(MAX_OUTPUT_BYTES)})
  });
  assert.equal(large.exitCode, 1);
  assert.equal(large.stdout, "");
  assert.equal(yamlErrorCode(large.stderr), "output_too_large");
  assert.match(large.stderr, /Weather availability has no narrowing options/);
  assert.doesNotMatch(large.stderr, /smaller --limit/);
});


test("concert availability preserves metros and cover metadata with one public GET", async () => {
  const body = {enabled: false, covers: ["either"], max_days_ahead: 180,
    metros: [{id: "jambase:1", latitude: 40.123456789, upcoming_shows: 0}], future: null};
  let calls = 0;
  const parsed = parseArguments(["concerts", "availability", "--date-from", "2028-02-29", "--date-to", "2028-03-01"]);
  const result = await executeRequest(parsed.definition, buildRequest(parsed.definition, parsed.values), {
    fetchImpl: async (url, init) => {
      calls += 1;
      assert.equal(url, `${BASE_URL}/concert_cancellation_markets/availability?date_from=2028-02-29&date_to=2028-03-01`);
      assert.equal(init.method, "GET");
      assert.equal(init.credentials, "omit");
      assert.deepEqual(Object.keys(init.headers).sort(), ["accept", "user-agent"]);
      return jsonResponse(body);
    }
  });
  assert.equal(calls, 1);
  assert.equal(result.count, 1);
  assert.deepEqual(result.query, {date_from: "2028-02-29", date_to: "2028-03-01"});
  assert.deepEqual(result.data, body);
});

test("concert availability plans dates offline and validates calendar ranges before fetching", async () => {
  const noFetch = {fetchImpl: async () => assert.fail("must not fetch")};
  for (const flags of [[], ["--date-from", "2028-02-29"], ["--date-to", "2028-02-29"],
    ["--date-from", "2028-02-29", "--date-to", "2028-02-29"]]) {
    const plan = await invoke(["plan", "concerts", "availability", ...flags], noFetch);
    assert.equal(plan.exitCode, 0, plan.stderr);
    assert.match(plan.stdout, /endpoint: \/concert_cancellation_markets\/availability/);
  }
  for (const flags of [["--date-from", "2026-02-29"], ["--date-to", "2026-04-31"],
    ["--date-from", "2026-13-01"], ["--date-from", "2026-1-01"], ["--date-from", "tomorrow"],
    ["--date-from", "2026-11-20", "--date-to", "2026-11-19"],
    ["--date-from", "2026-11-20", "--date-from", "2026-11-20"], ["--date-to"],
    ["--limit", "10"], ["--cursor", "next"], ["--api-key", "unused"], ["--all"]]) {
    const result = await invoke(["concerts", "availability", ...flags], noFetch);
    assert.equal(result.exitCode, 2, flags.join(" "));
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /^error:/);
  }
  const description = await invoke(["describe", "concerts", "availability"], noFetch);
  assert.match(description.stdout, /result_key: metros/);
  assert.match(description.stdout, /result_type: array/);
  const catalog = await invoke(["commands", "--group", "concerts"], noFetch);
  assert.equal(catalog.exitCode, 0);
  assert.match(catalog.stdout, /count: 1/);
});

test("concert availability preserves empty lists and fails atomically", async () => {
  const empty = await invoke(["concerts", "availability"], {
    fetchImpl: async () => jsonResponse({enabled: false, covers: [], max_days_ahead: 0, metros: []})
  });
  assert.equal(empty.exitCode, 0, empty.stderr);
  assert.match(empty.stdout, /count: 0/);
  assert.match(empty.stdout, /enabled: false/);
  for (const body of [{}, {metros: null}, {metros: {}}]) {
    const bad = await invoke(["concerts", "availability"], {fetchImpl: async () => jsonResponse(body)});
    assert.equal(bad.exitCode, 1);
    assert.equal(bad.stdout, "");
    assert.equal(yamlErrorCode(bad.stderr), "upstream_shape_error");
  }
  let calls = 0;
  const failed = await invoke(["concerts", "availability"], {fetchImpl: async () => {
    calls += 1;
    return jsonResponse({message: "Unavailable"}, {status: 500});
  }});
  assert.equal(calls, 1);
  assert.equal(failed.exitCode, 1);
  assert.equal(failed.stdout, "");
  const large = await invoke(["concerts", "availability"], {
    fetchImpl: async () => jsonResponse({metros: [], future: "x".repeat(MAX_OUTPUT_BYTES)})
  });
  assert.equal(large.exitCode, 1);
  assert.equal(large.stdout, "");
  assert.equal(yamlErrorCode(large.stderr), "output_too_large");
  assert.match(large.stderr, /Concert availability/);
});
