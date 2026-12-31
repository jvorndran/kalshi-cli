# Kalshi CLI

[![npm](https://img.shields.io/npm/v/%40jvorndran%2Fkalshi-cli)](https://www.npmjs.com/package/@jvorndran/kalshi-cli)
[![CI](https://github.com/jvorndran/kalshi-cli/actions/workflows/ci.yml/badge.svg)](https://github.com/jvorndran/kalshi-cli/actions/workflows/ci.yml)
[![CodeQL](https://github.com/jvorndran/kalshi-cli/actions/workflows/codeql.yml/badge.svg)](https://github.com/jvorndran/kalshi-cli/actions/workflows/codeql.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

An agent-first, zero-dependency CLI for public Kalshi market data. It exposes a fixed, read-only set of discovery, market, orderbook, trade, candlestick, and historical endpoints as deterministic, newline-terminated YAML or JSON.

This is an independent community project. It is not affiliated with or endorsed by Kalshi.

## Install

Requires Node.js 22.12.0 or newer.

```sh
npm install --global @jvorndran/kalshi-cli
kalshi --version
```

For one-off use:

```sh
npx --yes @jvorndran/kalshi-cli --help
```

The CLI never asks for Kalshi credentials because every supported operation uses a public endpoint.

## Quick start

Discover rather than guess identifiers:

```sh
kalshi series tags
kalshi series sports
kalshi series --category Sports --tags Football
kalshi events --series-ticker KXNCAAFGAME --status open
kalshi markets --series-ticker KXNCAAFGAME --status open
```

After choosing and verifying a ticker from those results:

```sh
kalshi markets get --ticker "MARKET_TICKER_FROM_DISCOVERY"
kalshi markets orderbook --ticker "MARKET_TICKER_FROM_DISCOVERY" --depth 10
kalshi markets trades --ticker "MARKET_TICKER_FROM_DISCOVERY" --limit 10
```

Do not construct a market ticker from a team name. Verify the returned title, participants, selected side, threshold, close time, status, and resolution rules against the exact question you are researching.

## Commands

| Family | Commands | Purpose |
| --- | --- | --- |
| Exchange | `exchange status`, `exchange schedule` | Inspect exchange availability, trading hours, and maintenance windows. |
| Flights | `flights availability` | Inspect flight disruption market availability, covers, delay thresholds and scheduling bounds. |
| Concerts | `concerts availability` | Inspect covers, metro show counts and availability with optional venue-local dates. |
| Structured targets | `structured-targets`, `structured-targets get` | Discover target identities, details, and provider source IDs. |
| Incentives | `incentives`, `incentives schedules` | Discover public reward programs and recurring incentive terms. |
| Milestones | `milestones`, `milestones get`, `milestones game-stats`, `milestones live`, `milestones live batch` | Discover scheduled milestones, inspect related event tickers, and retrieve provider live data. |
| Collections | `collections`, `collections get` | Discover multivariate event collections and inspect their associated events and combination rules. |
| Series | `series`, `series tags`, `series sports`, `series get` | Discover category tags, sport scopes and competitions, and market families, then inspect one series. |
| Events | `events`, `events multivariate`, `events get`, `events live`, `events metadata`, `events candlesticks` | Discover standard or multivariate events, inspect settlement sources and metadata, or retrieve candles for an event's markets. |
| Markets | `markets`, `markets get`, `markets orderbook`, `markets orderbooks`, `markets trades`, `markets candlesticks`, `markets candlesticks batch` | Retrieve market metadata, rules, bid depth, prints, and price history. |
| Historical | `historical cutoff`, `historical markets`, `historical markets get`, `historical markets candlesticks`, `historical trades` | Find the live/archive boundary and retrieve archived public data. |

Run `kalshi <command> --help` for exact options. The complete endpoint and flag contract is in the [command reference](skills/kalshi-cli/references/command-contract.md).

Use `kalshi flights availability` to inspect public flight disruption market availability in one unauthenticated GET `/flight_disruption_markets/availability`. It accepts no request flags and preserves offered covers, delay bases, delay thresholds in minutes, scheduling bounds, departure countries and any additional provider fields. An empty `departure_countries` list means every country is offered. `count` is one even when `data.enabled` is false. This metadata concerns new market availability; existing markets are unaffected. The command does not look up flights, create markets or determine contract resolution rules. The [official API schema](https://docs.kalshi.com/openapi.yaml) defines these fields.

Use `kalshi incentives --status active --type liquidity --limit 10` to inspect public market reward programs. Optional `--incentive-description` matches the provider's exact description. Each invocation makes one public GET `/incentive_programs`; the default page limit is 10 (1–10000). Read `data.next_cursor` and supply it as `--cursor` to continue. `count` describes `data.incentive_programs`; reward units, fixed-point strings, nulls, and unknown fields remain unchanged. This command only retrieves program metadata.

`kalshi series sports` retrieves the official sport scope and competition index from `/search/filters_by_sport` in one public request without flags. The response preserves `filters_by_sports`, provider `sport_ordering`, and any additional fields inside `data`. Use this metadata to discover sports terminology; it does not identify a contract or add sport filters to other commands.

Use `kalshi milestones --category Sports --type football_game --minimum-start-date 2026-10-17T00:00:00Z` to discover upcoming milestone IDs and related event tickers, then `kalshi milestones get --milestone-id ID` for details. `--minimum-start-date` is an RFC3339 scheduled-start bound passed unchanged for Kalshi to validate; `--min-updated-ts` separately filters metadata updates. Other optional discovery filters include `--competition`, `--source-id`, and `--related-event-ticker`. Each invocation makes one public GET; lists default to 10 records, accept a CLI page bound of 1–200, and continue only with an explicit `--cursor`. Competition and source names must come from provider data. An empty result does not establish the absence of a game or contract.

Use `kalshi events metadata --event-ticker EVENT_FROM_DISCOVERY` to inspect an event's settlement sources, competition and scope, image URLs, and per-market metadata. This makes one public GET to `/events/{event_ticker}/metadata` with no query parameters and returns `count: 1`, even when the provider's metadata arrays are empty. All provider fields remain unchanged inside `data`; source URLs and image URLs are returned as data and are never fetched automatically. Verify market resolution rules separately with `markets get`.

Use `kalshi series fee-changes --series-ticker SERIES_FROM_DISCOVERY` to inspect scheduled fee types, multipliers, and effective timestamps. `--show-historical true` includes past changes; explicit `false` is passed unchanged. The CLI requires a series ticker to scope this unpaginated public GET `/series/fee_changes` and caps its response at 64 KiB. `count` describes `data.series_fee_change_arr`; all provider fields remain unchanged. This command reports fee evidence without calculating trading costs.

Use `kalshi events fee-changes --event-ticker EVENT_FROM_DISCOVERY --limit 10` for public event fee overrides and scheduled resets. This makes one GET `/events/fee_changes`; the event ticker is optional, the default limit is 10 (1–1000), and continuation requires an explicit `--cursor`. `count` describes `data.event_fee_changes`. Null override fields indicate a cleared override falling back to the parent series; nulls and every other provider value are preserved without calculating costs or fetching series data.

Use `kalshi milestones live --milestone-id ID_FROM_DISCOVERY` for provider live data in one public GET `/live_data/milestone/{milestone_id}`. Optional `--include-player-stats true` requests player statistics only where the provider supports them (Pro Football, Pro Basketball, and College Men's Basketball with player mappings); omission leaves the provider default and explicit `false` is preserved. The complete `data.live_data` object, including status, delay indicators, nulls, and unknown details, is unchanged; `count` is one. The live-data status updates more often than milestone metadata, but cached data can still be stale. A missing `live_data_delayed` flag does not establish freshness. No polling, retries, or follow-up calls are added; this data does not replace market rules or independent freshness checks.

Use `kalshi milestones live batch --milestone-ids ID_A,ID_B` for up to 100 discovered milestones in one public GET `/live_data/batch`. IDs become repeated `milestone_ids` parameters, recorded as an ordered array in `query`. Optional `--include-player-stats true/false` has the same meaning as the single-milestone command. `count` describes `data.live_datas`; provider order, missing entries, nulls and precision are preserved. No polling or follow-up is implicit, and missing delay flags do not prove freshness.

Use `kalshi collections --status open --associated-event-ticker EVENT_FROM_DISCOVERY` to discover multivariate event collections, then `kalshi collections get --collection-ticker COLLECTION_FROM_DISCOVERY` to inspect one collection's associated events, size limits, ordering rules, and price ranges. Optional list filters include `--series-ticker`; lists default to 10 (1–200) with explicit `--cursor` continuation. Each command makes one public GET and preserves every provider field inside `data`, including null limits and fixed-point price strings. These commands inspect existing collections only.

Use `kalshi markets orderbooks --tickers MARKET_A_FROM_DISCOVERY,MARKET_B_FROM_DISCOVERY` to read up to 100 public market orderbooks in one GET `/markets/orderbooks`. The CLI validates each ticker and sends repeated `tickers` query parameters as required by the API; `query.tickers` records the ordered array. `count` describes `data.orderbooks`. Provider book order, YES/NO bids, fixed-point prices and quantities, nulls, and unknown fields remain unchanged. No asks, aggregation, retries, or follow-up requests are added. This batch route has no depth or cursor option; use `markets orderbook --ticker TICKER --depth N` when you need a depth limit. Existing response/output size caps apply.

## Output contract

Use `kalshi events multivariate --collection-ticker COLLECTION_FROM_DISCOVERY` to retrieve existing multivariate events for a collection, or use `--series-ticker` instead; the two scopes cannot be combined. Optional `--tickers` accepts up to 100 comma-separated event tickers and explicit `--with-nested-markets true` includes provider markets. Default limit 10 (1–200), explicit cursor continuation, and one public GET `/events/multivariate` per invocation. Provider event/market values, nulls, and fixed-point strings remain unchanged. No combination is created and no market rules are inferred from collection metadata.

Success writes exactly one YAML document to stdout:

```yaml
provider: kalshi
command: events
endpoint: /events
query:
  limit: 20
  status: open
  series_ticker: KXNCAAFGAME
source_url: https://external-api.kalshi.com/trade-api/v2/events?limit=20&status=open&series_ticker=KXNCAAFGAME
requested_at: "2026-08-04T20:00:00.000Z"
observed_at: "2026-08-04T20:00:00.120Z"
response_sha256: sha256:<hex>
count: 1
data:
  events:
    - event_ticker: EXAMPLE_EVENT_FROM_PROVIDER
  cursor: ""
```

The outer envelope belongs to this CLI. `data` is Kalshi's response, embedded without transforming provider values; precision-sensitive strings, nulls, unknown fields, and numeric lexemes are preserved. Strings that YAML could mistake for booleans, numbers, dates, or nulls are quoted. `count` describes the command's primary result, and `response_sha256` hashes the raw response bytes.

YAML is the default. Pass `--format json` or `--format=json` before or after the command to select JSON for public requests, `commands`, `describe`, and `plan`. For example, `kalshi markets --status open --format json` returns the same envelope as JSON. `--format yaml` explicitly selects YAML. The flag changes output only and is never sent to Kalshi or included in request-option schemas. Help and version output stay plain text.

JSON embeds the original provider JSON in `data`, preserving numeric tokens, fixed-point strings, nulls, and unknown fields. Use a precision-aware JSON reader downstream when numbers exceed your parser's native precision. Both formats retain the 64 KiB output cap and end with one newline.

Failures write one structured document in the selected format to stderr, leave stdout empty, and exit nonzero. Format errors use YAML until a valid format has been selected:

- Exit code `2`: invalid local invocation.
- Exit code `1`: HTTP, network, timeout, response-size, or provider-response failure.

## Bounded discovery, pagination, and historical data

Kalshi's series-list route has no limit or cursor. Inspect the compact official filter index first, then narrow the series query:

```sh
kalshi series tags
kalshi series --category Sports --tags Football
```

To prevent context flooding without altering Kalshi's response, `kalshi series` requires at least one of `--category`, `--tags`, or `--min-updated-ts` and caps the raw response at 64 KiB. A broader result fails with a structured error on stderr and leaves stdout empty; refine the filter rather than receiving locally truncated provider data.

Paginated event, market, and trade lists default to 10 records. The applied default appears in `query` and `source_url`; use `--limit` when a different page size is intentional. Every successful command also refuses to write more than 64 KiB of formatted output; split large market lists or candle ranges into separate requests.

Pagination is always explicit. Read the provider cursor from `data` and pass it to the next request:

```sh
kalshi events --series-ticker KXNCAAFGAME --limit 10
kalshi events --series-ticker KXNCAAFGAME --limit 10 --cursor "CURSOR_FROM_PREVIOUS_RESPONSE"
```

There is no `--all`, automatic pagination, hidden retry, or implicit backoff. Nested markets, milestones, product metadata, and volume remain opt-in because they can materially enlarge a response. On a `429`, the caller decides whether and when to retry.

Older records move from live routes to historical routes. Check the current boundary before switching:

```sh
kalshi historical cutoff
kalshi historical markets --series-ticker KXNCAAFGAME
kalshi historical trades --ticker "ARCHIVED_MARKET_TICKER" --limit 10
kalshi historical markets candlesticks --ticker "ARCHIVED_MARKET_TICKER" --start-ts 1785542400 --end-ts 1786147200 --period-interval 60
```

Live and historical candle schemas can differ, so the CLI preserves each provider response instead of coercing them into one shape.

## College-football example

Currently observed college-football series have included `KXNCAAFGAME` for game winners, `KXNCAAFSPREAD` for full-game spreads, and `KXNCAAFTOTAL` for full-game totals. Treat these as discovery hints, not permanent identifiers.

```sh
kalshi series --category Sports --tags Football
kalshi events --series-ticker KXNCAAFSPREAD --status open
kalshi markets get --ticker "VERIFIED_SPREAD_MARKET"
kalshi markets orderbook --ticker "VERIFIED_SPREAD_MARKET" --depth 10
kalshi markets candlesticks --series-ticker KXNCAAFSPREAD --ticker "VERIFIED_SPREAD_MARKET" --start-ts 1785542400 --end-ts 1786147200 --period-interval 60 --include-latest-before-start
```

A candle close or recent trade is historical evidence, not necessarily an executable quote. An orderbook contains YES and NO bids; the CLI does not invent asks or midpoints.

## Safety and scope

The implementation fixes the host to `https://external-api.kalshi.com/trade-api/v2`, allows only documented public `GET` routes, rejects redirects, omits credentials, times out after 30 seconds, limits raw responses to 20 MiB, and limits successful formatted output to 64 KiB.

It does not provide:

- Authentication, API keys, account access, portfolios, orders, RFQs, or trading
- Arbitrary URLs, methods, headers, bodies, paths, or WebSocket access
- Automatic retries, unbounded pagination, file writes, or data caches
- Derived asks, midpoints, probabilities, recommendations, position sizing, or promises of an edge

## Agent skill

The repository includes an agent skill that teaches compatible agents how to discover contracts, preserve provenance, and interpret market evidence conservatively:

```sh
npx --yes skills add jvorndran/kalshi-cli --skill kalshi-cli
```

Installing the skill does not install the `kalshi` executable. Install the npm package separately before the skill tries to call it. See the bundled [skill instructions](skills/kalshi-cli/SKILL.md).

## Development

```sh
git clone https://github.com/jvorndran/kalshi-cli.git
cd kalshi-cli
npm ci
npm run check
```

`npm run check` performs syntax checks, offline behavior tests, an installed-tarball smoke test, and package-content verification. The default suite never calls Kalshi.

The public live smoke test is deliberately opt-in:

```powershell
$env:KALSHI_LIVE_TESTS = "1"
npm run test:live
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for project boundaries and [RELEASING.md](RELEASING.md) for the release process.

## Support and security

Use [GitHub Issues](https://github.com/jvorndran/kalshi-cli/issues) for reproducible bugs and narrowly scoped feature requests. Report vulnerabilities privately through [GitHub Security Advisories](https://github.com/jvorndran/kalshi-cli/security/advisories/new); do not post exploit details or credentials in an issue.

Released under the [MIT License](LICENSE).

## Exchange availability

```sh
kalshi exchange status
kalshi exchange schedule
```

These commands each make one public GET with no parameters or credentials. Status reports exchange and trading availability; schedule reports standard trading hours and maintenance windows. Both preserve the complete provider response in `data` and emit `count: 1`, even when the exchange is inactive. A false availability flag is a successful observation, not a CLI error. See the official [status](https://docs.kalshi.com/api-reference/exchange/get-exchange-status) and [schedule](https://docs.kalshi.com/api-reference/exchange/get-exchange-schedule) contracts.

Use `kalshi events live --event-ticker EVENT_FROM_DISCOVERY` to retrieve event-keyed live data such as crypto charts, commodity timeseries, or weather observations. Optional `--range 15min` passes a chart-window hint where the data type supports it; omit it for the provider default. The single public GET `/live_data/events/{event_ticker}` returns `count: 1` and preserves `data.live_data.type`, flexible `details`, historical flags, available ranges, nulls, and precision. Data may be cached or delayed. No polling or follow-up requests are implicit.

Use `kalshi structured-targets --type football_player --competition NCAAF --page-size 10` to discover public target identities and source IDs. Optional `--ids ID_A,ID_B` becomes repeated `ids` query parameters (up to 2000). Pages default to 10 (1–2000); pass `data.cursor` explicitly as `--cursor` to continue. Inspect a returned ID with `structured-targets get --structured-target-id ID`. Each command makes one unauthenticated GET and preserves names, details, source IDs, nulls, and unknown fields in `data`. Target identity does not establish market rules or live-data freshness.

Use `kalshi milestones game-stats --milestone-id ID_FROM_DISCOVERY` to retrieve play-by-play statistics in one public GET `/live_data/milestone/{milestone_id}/game_stats`. The unchanged `data.pbp` object contains provider periods and events. A null `pbp` is preserved with count zero for unsupported milestones or missing provider mappings; it does not prove that no game occurred. Objects have count one. No polling, retries, credentials, or follow-up calls are added; cached or delayed play-by-play does not establish freshness. The existing output cap applies; this endpoint has no pagination or narrowing flags. Oversized responses fail before stdout is written; `milestones live` offers a compact snapshot.

Use `kalshi weather --city miami --last-sec 300` for a bounded public city temperature index. Alternatively, pair `--from` and `--to` with inclusive Unix millisecond boundaries; do not combine them with `--last-sec` (seconds). Add `--detailed true` for per-station readings and quality-control dispositions, or pass `false` explicitly. One unauthenticated GET preserves the full `timeseries`, units, configuration, unknown fields, nulls, precision, and missing-minute gaps. Published values are Fahrenheit. Incomplete points and labelled historical backfills are not canonical settlement values; verify market rules separately. No polling, retries, or follow-up calls occur. Narrow the window or omit station detail if the existing output cap is reached.

Use `kalshi weather calibrations --city miami` to inspect the complete published configuration timeline in one public GET. Each record retains its effective and publication times, configuration version, station weights and offsets, city reference, and provider notes. Offsets and the city reference are Celsius; the published temperature index is Fahrenheit. Provider order, precision, nulls, and unknown fields remain unchanged. This route has no time-window or pagination flags and does not fetch index observations automatically. If the complete timeline exceeds the output cap, the command fails with empty stdout; it never truncates the evidence.

Use `kalshi markets --min-updated-ts 0 --max-updated-ts 100` for a bounded metadata-update window. The lower bound is exclusive and the upper bound inclusive, in non-negative safe-integer Unix seconds; equal bounds are accepted and reversed bounds fail locally. These timestamps track non-trading metadata changes, not quote updates. Either bound excludes event/ticker/status and other timestamp filters; optional `--series-ticker` requires `--mve-filter exclude`. Pagination remains caller-controlled with one public GET per invocation; provider data and order are unchanged.

Run `kalshi commands` to list the installed public GET commands as YAML. The catalog gives each command's path, summary, and endpoint template without making a request. Pass a listed command path to `kalshi describe` for its options.

Add `--group historical` to keep an exact top-level command group, or `--search candlesticks` to find a literal substring in command names, summaries, or endpoint templates. Search ignores case, trims surrounding whitespace, and accepts 1–200 characters. Combine the filters with `kalshi commands --group historical --search candlesticks`. Results keep catalog order; `filters` records supplied values and `count` reflects the matches. No matches returns `count: 0` and `commands: []`. Run `kalshi commands --help` for valid groups. Filtering works offline and leaves public requests unchanged.

Run `kalshi plan markets --status open` to validate and preview a request without fetching it. Any installed public command path and its normal options are supported, including required flags, defaults, bounds and cross-option rules. The versioned YAML has `command: plan` and a `request` containing the public command, GET method, resolved endpoint, normalized query and exact `source_url`. Repeated query values and explicit booleans are preserved. Plans describe local requests; they do not verify provider availability, data or freshness. They need no credentials, write no files and retain the 64 KiB output cap and structured error contract. Use `kalshi plan <command> --help` for options, then omit `plan` to execute the request.

Use `kalshi describe markets candlesticks` (or any supported command path) to inspect versioned YAML command metadata without making a request. The document lists the GET route template, result key/type, flag types, required flags, defaults, numeric bounds, choices, CSV limits, parameter locations and available command notes. Supply only the command path, without request flags. This is local CLI metadata, not provider data or a complete cross-option validation schema; consult `kalshi <command> --help` and the command contract for combinations and time-range rules. Normal invocations still validate all inputs before fetching. Descriptions need no credentials, never write files and are deterministic for the installed version.

Use `kalshi commands --option cursor` to find commands with that exact supported option. Supply the bare, case-sensitive name, such as `ticker` or `period-interval`, without leading hyphens. Unknown option names fail locally. This filter combines with `--group` and `--search`, preserves catalog order and row fields, and records the normalized name in `filters.option`. It works offline; it does not set an option on a public request.

Use `kalshi commands --pagination cursor` to discover commands that accept a caller-supplied cursor, or `--pagination none` for commands without a cursor option. This describes the installed CLI's options, not whether a provider response is complete. The filter works offline, combines with group, search, and option filters, and records its value in `filters.pagination`. It preserves catalog order and row fields; it does not fetch or follow pages. Other values fail locally.

Use `kalshi commands --result-key markets` to find commands whose primary response field is exactly `markets`, including routes in different groups. Names are case-sensitive and must exist in the installed catalog. This filter combines with all other catalog filters and `--details`, records `filters.result_key`, and preserves row order. It works offline; use `describe` to inspect the full result shape.

Use `kalshi commands --result-type object` to find single-object results, `array` for list results, `string` for text results, or `boolean` for true/false results. The type describes the primary field named by `kalshi describe`, not the full provider response inside `data`. The filter works offline, combines with group, search, option, and pagination filters, and records its normalized value in `filters.result_type`. Catalog rows and their order stay unchanged. Unknown types fail locally before any request.

Use `kalshi commands --required-option ticker` to find commands that explicitly require that option on every invocation. Supply an exact bare name. The filter covers unconditional required flags in the installed catalog; use `describe` for conditional requirements. It combines with all other catalog filters, preserves row order, and records `filters.required_option`. Names that are never explicitly required fail locally. This command works offline.

Use `kalshi weather availability` to retrieve public weather point market availability, NOAA MRMS domains and offered variables in one unauthenticated `GET /weather_point_markets/availability`. It accepts no filters or pagination flags. `count` is 1 even when `data.enabled` is false; empty domain/variable lists and unknown fields remain unchanged. This metadata concerns new market availability; existing markets are unaffected, and a location inside an offered domain may still be refused over open water. The command never creates markets or determines contract resolution rules.

Use `kalshi concerts availability --date-from 2026-12-01 --date-to 2026-12-31` to inspect public concert market availability, offered covers, the maximum scheduling horizon and metro show counts. Both dates are optional, venue-local `YYYY-MM-DD` bounds; `date-to` is inclusive. Omit the start for counts from today or the end for no end date. Invalid calendar dates and reversed ranges fail before a request. One unauthenticated GET `/concert_cancellation_markets/availability` returns the complete provider response; `count` describes `data.metros`, including zero for an empty list. This command has no pagination. It reads metadata without listing concerts, creating markets or establishing a contract's rules.

Use `kalshi commands --details --group markets` to retrieve full schemas for matching commands in one offline call. Each row uses the same versioned schema as `describe`, including option types, required flags, defaults, bounds, choices, result shape and notes. All catalog filters combine as usual. `--details false` or `--no-details` keeps the compact output. Detailed output includes `details: true`; a result above 64 KiB fails before stdout is written. Narrow it with `--group`, `--search`, `--option` or another catalog filter.

Use `kalshi commands --exclude-option ticker` to find commands without that option. Supply an exact bare option name from the installed catalog. The filter combines with all other catalog filters and `--details`, preserves row order, and records `filters.exclude_option`. Including and excluding the same option succeeds with zero matches. Unknown names fail locally. This discovery command makes no request.

Use `kalshi commands --option-search "Unix timestamp"` to find commands by a literal substring in option names, provider parameter names or descriptions. Matching ignores case; input is trimmed and limited to 200 characters. It combines with all catalog filters and `--details`, preserves catalog order and records `filters.option_search`. No matches returns an empty catalog. This command stays offline.

Use `kalshi commands --notes-search "Supply one of"` to find commands by their installed usage notes, including conditional requirements, units and freshness limits. Matching ignores case, trims surrounding whitespace and treats the input as one literal substring within an individual note. Inputs must contain 1–200 characters. Commands without notes do not match. This offline filter intersects with the other catalog filters before sorting, reversal, paging and `--details`; `filters.notes_search` records the normalized input. It searches only command notes, independently of `--search`, `--search-mode` and `--search-field`.

Use `kalshi commands --option-choice settled` to find commands whose installed option schemas accept that exact enumerated value. Add `--option status` to require the value on that specific option. Matching is case-sensitive; numeric choices use their string spelling, such as `60`. Free-text options do not match. Input is trimmed and limited to 200 characters; unknown values return an empty catalog. This offline filter combines with other catalog filters and `--details`, preserves catalog order and records `filters.option_choice`.

Use `kalshi commands --option-type integer` to find commands with numeric integer options, or choose `string` or `boolean`. Add `--option period-interval` to match the type of that specific option. This offline filter uses the installed schema, combines with other catalog filters and `--details`, and preserves catalog order. Input is trimmed; unknown types fail validation. Applied values appear in `filters.option_type`.

Use `kalshi commands --option ticker --option-location path` to find commands that place a ticker in the URL path, or select `query` for query parameters. Without `--option`, a command matches when any option has that location; commands without options do not match. Location comes from the installed schema, where an omitted location means query. This offline filter combines with other catalog filters and `--details`, preserves catalog order and records `filters.option_location`. Input is trimmed; unsupported locations fail locally. It does not change public requests.

Use `kalshi commands --option-csv` to find commands with comma-separated inputs. Add `--option tickers` to require that specific option to accept a list. Use `--option-csv false` or `--no-option-csv` for scalar inputs. Without `--option`, a command needs at least one option of the requested kind; commands without options match neither value. This offline filter uses the installed schema, combines with existing catalog filters and `--details`, preserves catalog order and records `filters.option_csv`. It describes CLI input syntax, including lists serialized as repeated query parameters; it does not change requests or imply automatic batching or pagination.

Use `kalshi commands --options ticker,start-ts,end-ts` to find commands supporting every named option in one offline call. Supply 1–100 comma-separated exact bare option names from the installed catalog; spaces around names are trimmed and duplicate names retain their first occurrence. Unknown names and empty items fail locally. This combines with all catalog filters and `--details`, preserves catalog order and records the normalized list in `filters.options`. A valid combination with no matching command returns an empty catalog. `--option` still scopes type, choice, location and CSV predicates to one flag; `--options` requires only that all named flags exist. It does not validate a request's conditional requirements or set request options.

Use `kalshi commands --option-default` to find commands with explicit CLI option defaults, such as a default page limit. Add `--option limit` to check that exact option. Use `--option-default false` or `--no-option-default` for options without a CLI default. Without `--option`, any matching option qualifies; commands without options match neither value. This offline filter composes with existing catalog filters and `--details`, preserves catalog order and records `filters.option_default`. It describes the installed CLI schema, not provider defaults or conditional requirements.

Use `kalshi commands --any-options ticker,event-ticker` to find commands accepting either option. The comma-separated list accepts up to 100 exact bare option names; whitespace is trimmed and duplicates keep their first occurrence. Matching commands appear once in catalog order. Combine it with `--options` to require every name in another set, or with other catalog filters and `--details`. All filters intersect, and `filters.any_options` records the normalized list. This command stays offline.

Use `kalshi commands --exclude-options ticker,event-ticker` to find commands accepting neither option. The list accepts up to 100 exact bare option names, trims whitespace, and keeps the first occurrence of each name. Commands without options qualify. Combine it with `--options`, `--any-options`, `--exclude-option`, other catalog filters, or `--details`; all filters intersect. Results retain catalog order, and `filters.exclude_options` records the normalized list. Discovery stays offline.

Use `kalshi commands --min-options 1 --max-options 4` to find commands by the number of request options in the installed schema. Both bounds are inclusive non-negative safe integers; either can stand alone, and minimum must not exceed maximum. `--max-options 0` finds commands with no request options. Counts include required and optional flags, but exclude `--help`. The bounds intersect with all catalog filters and `--details`, preserve catalog order, and appear in `filters.min_options` and `filters.max_options`, including zero. They describe the full installed option list, not how many values an invocation must supply. Discovery stays offline.

Use `kalshi commands --endpoint /markets` to look up the command for one exact installed API endpoint template. For a detail route, keep the placeholder, for example `--endpoint "/markets/{ticker}"`. Templates are case-sensitive; concrete ticker paths, trailing slashes, query strings and full URLs are rejected. This offline filter intersects with all catalog filters and `--details`, preserves catalog order and records `filters.endpoint`. It does not override a request endpoint. Conflicting filters return an empty catalog.

Use `kalshi commands --max-required-options 0` to find command schemas with no individually required inputs. `--min-required-options` and `--max-required-options` accept inclusive non-negative safe-integer bounds and count only options explicitly marked required. Conditional rules still apply: for example, `series` has zero individually required flags but requires a discovery filter. Both bounds combine with all existing catalog filters and `--details`, preserve catalog order, and appear in `filters.min_required_options` and `filters.max_required_options`. `--option` narrows commands without changing which required options are counted. Invalid or reversed bounds fail offline before any request.

Use `kalshi commands --option ticker --option-required false` to discover commands where ticker is optional. Use `--option-required` for explicitly required flags, or `--no-option-required` for optional flags. Without `--option`, any option of the requested kind qualifies; commands with no options match neither value. This offline filter intersects with all catalog filters and `--details`, preserves catalog order and records `filters.option_required`, including false. It describes explicit schema requirements only; conditional rules still apply, so `series` can match optional inputs while requiring a discovery filter.

Use `kalshi commands --option-parameter event_ticker` to find commands by an exact provider query or path parameter name. Names are case-sensitive and come from the installed schema, including underscores. Add `--option event-ticker` to require that specific flag to map to the parameter; for example, `events candlesticks` maps that flag to the path parameter `ticker`. The offline filter composes with all catalog filters and `--details`, preserves catalog order and records `filters.option_parameter`.

Use `kalshi commands --option-repeated-query` to find commands whose inputs serialize as repeated query parameters. `--option milestone-ids` scopes the match to that flag. Pass `--option-repeated-query false` or `--no-option-repeated-query` for inputs without repeated-key encoding, including path inputs; commands with no options match neither value. This offline filter composes with all catalog filters and `--details`, preserves catalog order and records `filters.option_repeated_query`, including `false`.

Use `kalshi commands --groups events,markets` to discover commands from several top-level groups in one offline result. Names are exact and case-sensitive; spaces around comma-separated names are trimmed and duplicates removed, with at most 100 inputs. Results keep catalog order and intersect `--group` and all other filters, including `--details`. The normalized list appears in `filters.groups`. Unknown or empty names fail before any request.

Use `kalshi incentives schedules` to read recurring incentive terms for a series or event in one unauthenticated `GET /incentive_schedules`. It accepts no request flags and has no pagination. YAML counts the returned `schedules` and preserves the complete provider response in `data`, including unknown fields, nulls, fixed-point strings and reward integers. Rewards use centi-cents; `window_days: 0` means a one-time reward through market close. An empty `event_ticker` covers the whole series, and `ends: null` means no end. Terms are anticipated unless `all_markets` is true. Oversized output fails atomically at the usual 64 KiB limit. See the [provider contract](https://docs.kalshi.com/api-reference/incentive-programs/get-incentive-schedules).

Use `kalshi commands --option-ticker` to find inputs with installed ticker validation, including scalar identifiers and comma-separated lists whose items use that validation. This matches the `ticker` and `ticker_items` markers in `describe`, including structured milestone and target IDs. Add `--option tickers` to scope the match to one flag. Use `--option-ticker false` or `--no-option-ticker` for inputs without either marker; commands without options match neither value. The offline filter composes with other catalog filters and `--details`, keeps catalog order and records `filters.option_ticker`, including `false`.

Use `kalshi commands --exclude-groups historical,markets` to omit entire top-level groups from offline discovery. Names are exact and case-sensitive; comma-separated inputs are trimmed and deduplicated, with at most 100 inputs before deduplication. The filter intersects with `--group`, `--groups`, other catalog filters and `--details`, preserving catalog order. Excluding every selected group returns an empty catalog. Invalid or empty names fail locally; YAML records the normalized list in `filters.exclude_groups`.

Use `kalshi commands --search "historical candlesticks" --search-mode all-terms` to require every whitespace-delimited term across command names, summaries and endpoint templates. `--search-mode any-term` accepts any term; the default `substring` mode keeps the complete search as one literal substring within a field. Matching ignores case and treats punctuation literally. Terms may match different fields. The mode composes with other catalog filters and `--details`, preserves catalog order, and appears as `filters.search_mode` when supplied. Without `--search`, every mode leaves text matching unrestricted. Discovery stays offline.

Use `kalshi commands --sort most-options` to inspect commands with the richest input surface first. Other orders are `installed` (the default), `name`, `endpoint` and `fewest-options`. Text orders use case-sensitive character order; ties retain installed order. Sorting applies after all catalog filters and before details are rendered, stays offline, and is recorded in `filters.sort` when supplied.

Use `kalshi commands --sort name --reverse` to browse in descending name order. `--reverse` reverses the complete filtered and sorted catalog, including ties, before paging; it also works with the default installed order. Omit it or use `--no-reverse` to keep the selected order. An explicit value is recorded in `filters.reverse`.

Use `kalshi commands --details --limit 3 --offset 3` to read a small page of offline command schemas. Filtering and sorting happen before slicing. `--offset` is a non-negative safe integer (default zero); `--limit` is an integer from 1 to 100. Either option adds `total_count` for all matches before slicing, while `count` reports returned rows. Supplied bounds appear in `filters`. An offset past the end succeeds with an empty page. Omit both options for the full catalog. These options never request or follow provider pages; the output-size cap still applies.

Use `kalshi commands --search markets --exclude-search historical` to omit commands whose name, summary or endpoint contains the excluded literal phrase. Matching ignores case, trims the input and accepts at most 200 characters. Exclusion intersects with other filters before sorting and paging, works with `--details`, and appears in `filters.exclude_search`. It always excludes the complete phrase, regardless of the positive `--search-mode`. Discovery remains offline.

Use `kalshi commands --search archived --search-field summary` to search only command summaries. Other scopes are `name`, `endpoint` and `all` (the default). The scope applies to both `--search` and `--exclude-search`; positive substring, all-term and any-term modes keep their existing literal matching rules within that scope. Scope alone leaves the catalog unrestricted. It combines with other filters, sorting, paging and details, stays offline, and appears in `filters.search_field` when supplied.

Use `kalshi commands --min-path-depth 2 --max-path-depth 2` to find commands with exactly two command words, such as `markets get`. Either inclusive bound can be used alone. Depth counts the installed command path, not endpoint URL segments. Bounds must be positive safe integers; reversed bounds fail offline. Depth combines with other catalog filters before sorting and paging, and appears in `filters.min_path_depth` and `filters.max_path_depth`.
