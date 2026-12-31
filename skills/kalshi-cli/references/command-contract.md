# Kalshi CLI Command Contract

The CLI uses the fixed base URL `https://external-api.kalshi.com/trade-api/v2`, public `GET` requests, deterministic YAML or JSON output, a 30-second timeout, a 20 MiB raw-response limit, and a 64 KiB formatted-output limit. It does not read Kalshi environment variables or accept arbitrary hosts, methods, headers, bodies, or paths. Successful and failed invocations each emit at most one newline-terminated document on their designated stream.

YAML is the default. The global `--format yaml|json` flag accepts a separate value or `--format=json`, before or after the command. It selects structured output for requests, offline `commands`, `describe`, and `plan`; help and version stay plain text. The flag is consumed locally and does not appear in request schemas, queries, or URLs. Invalid, missing, or duplicate format values fail locally. Errors use the most recently selected valid format, or YAML if none has been selected. Only one format flag is allowed.

JSON uses the same envelope fields and embeds the original provider JSON as `data`, preserving numeric tokens, fixed-point strings, nulls, unknown fields, and order. Downstream readers must support the precision they need; ordinary JavaScript `JSON.parse` can round large integers or long decimals. Both formats end with one newline, enforce the formatted-output byte limit before writing stdout, and retain existing request and raw-response limits.

## Commands

| Command | Endpoint | Required flags | Primary result |
| --- | --- | --- | --- |
| `kalshi exchange status` | `/exchange/status` | none | top-level availability fields |
| `kalshi weather` | `/live_data/weather/{city}` | `--city` and either `--last-sec` or paired `--from`/`--to` | `timeseries[]`; unchanged Fahrenheit values, gaps, status, and optional station audits |
| `kalshi weather calibrations` | `/live_data/weather/{city}/calibrations` | `--city` | `calibrations[]`; complete provider timeline, Celsius offsets/reference, unchanged station order and precision |
| `kalshi concerts availability` | `/concert_cancellation_markets/availability` | none | `metros[]`; optional validated venue-local date bounds, unchanged covers and availability |
| `kalshi exchange schedule` | `/exchange/schedule` | none | `schedule` |
| `kalshi flights availability` | `/flight_disruption_markets/availability` | none | `enabled` boolean; count one, unchanged covers, delay bases and bounds, scheduling bounds and departure countries |
| `kalshi structured-targets` | `/structured_targets` | none | `structured_targets[]`; optional repeated IDs, type, competition, page-size10 (1–2000), explicit cursor |
| `kalshi structured-targets get` | `/structured_targets/{structured_target_id}` | `--structured-target-id` | `structured_target`; unchanged metadata, count one |
| `kalshi incentives` | `/incentive_programs` | none | `incentive_programs[]`; optional status/type/exact description, limit 10 (1–10000), explicit `data.next_cursor` continuation |
| `kalshi incentives schedules` | `/incentive_schedules` | none | `schedules[]`; recurring terms, unchanged rewards and promise flags, no pagination |
| `kalshi milestones` | `/milestones` | none | `milestones[]` |
| `kalshi milestones get` | `/milestones/{milestone_id}` | `--milestone-id` | `milestone` |
| `kalshi milestones game-stats` | `/live_data/milestone/{milestone_id}/game_stats` | `--milestone-id` | `pbp` object or null; count one or zero, unchanged periods/events, no polling |
| `kalshi milestones live` | `/live_data/milestone/{milestone_id}` | `--milestone-id` | `live_data`; optional boolean `--include-player-stats`, one public GET, count one, unchanged status/delay/details; cached data may be stale even without a delay flag |
| `kalshi milestones live batch` | `/live_data/batch` | `--milestone-ids` (1–100 safe comma-separated IDs) | `live_datas[]`; repeated query parameters, optional explicit `--include-player-stats`, no pagination or polling |
| `kalshi series` | `/series` | one of `--category`, `--tags`, `--min-updated-ts` | `series[]` |
| `kalshi series tags` | `/search/tags_by_categories` | none | `tags_by_categories` |
| `kalshi series sports` | `/search/filters_by_sport` | none | `filters_by_sports` plus `sport_ordering` |
| `kalshi series fee-changes` | `/series/fee_changes` | `--series-ticker` (CLI scope requirement) | `series_fee_change_arr[]`; optional explicit boolean `--show-historical`, unpaginated, 64 KiB response cap |
| `kalshi series get` | `/series/{series_ticker}` | `--series-ticker` | `series` |
| `kalshi events` | `/events` | none | `events[]` |
| `kalshi events multivariate` | `/events/multivariate` | none | `events[]`; mutually exclusive `--series-ticker`/`--collection-ticker`, optional `--tickers` (up to100), explicit `--with-nested-markets`, limit10 (1–200), explicit cursor |
| `kalshi collections` | `/multivariate_event_collections` | none | `multivariate_contracts[]`; optional `--status` (unopened/open/closed), `--associated-event-ticker`, `--series-ticker`, limit 10 (1–200), explicit cursor |
| `kalshi collections get` | `/multivariate_event_collections/{collection_ticker}` | `--collection-ticker` | `multivariate_contract`; unchanged associated-event constraints, nulls, ordering, price ranges |
| `kalshi events get` | `/events/{event_ticker}` | `--event-ticker` | `event` |
| `kalshi events live` | `/live_data/events/{event_ticker}` | `--event-ticker` | `live_data`; optional `--range` chart-window hint, count one, unchanged flexible details and historical flags |
| `kalshi events metadata` | `/events/{event_ticker}/metadata` | `--event-ticker` | top-level metadata fields |
| `kalshi events fee-changes` | `/events/fee_changes` | none | `event_fee_changes[]`; optional `--event-ticker`, limit 10 (1–1000), explicit `--cursor`; null override resets preserved |
| `kalshi events candlesticks` | `/series/{series_ticker}/events/{ticker}/candlesticks` | series ticker, event ticker, start, end, interval | `market_tickers[]` plus parallel candle arrays |
| `kalshi markets` | `/markets` | none | `markets[]` |
| `kalshi markets get` | `/markets/{ticker}` | `--ticker` | `market` |
| `kalshi markets orderbook` | `/markets/{ticker}/orderbook` | `--ticker` | `orderbook_fp` |
| `kalshi markets orderbooks` | `/markets/orderbooks` | `--tickers` | `orderbooks[]`; 1-100 safe comma-separated tickers, encoded as repeated query parameters; `query.tickers` is an array; no depth or pagination |
| `kalshi markets trades` | `/markets/trades` | none | `trades[]` |
| `kalshi markets candlesticks` | `/series/{series_ticker}/markets/{ticker}/candlesticks` | series ticker, market ticker, start, end, interval | `candlesticks[]` |
| `kalshi markets candlesticks batch` | `/markets/candlesticks` | market tickers, start, end, interval | `markets[]` |
| `kalshi historical cutoff` | `/historical/cutoff` | none | cutoff timestamp fields |
| `kalshi historical markets` | `/historical/markets` | none | `markets[]` |
| `kalshi historical markets get` | `/historical/markets/{ticker}` | `--ticker` | `market` |
| `kalshi historical markets candlesticks` | `/historical/markets/{ticker}/candlesticks` | ticker, start, end, interval | `candlesticks[]` |
| `kalshi historical trades` | `/historical/trades` | none | `trades[]` |

Run `kalshi <command> --help` for the exact optional flags. The shell uses kebab-case flags and emits the API's documented snake_case query names in the output envelope.

`flights availability` accepts no request flags and makes one unauthenticated GET. All provider fields, including empty lists, nulls and unknown fields, remain unchanged in `data`; `count` is one even when `enabled` is false. Delay thresholds and minimum lead time are in minutes; `max_days_ahead` is in days. An empty `departure_countries` list means every country is offered. Existing markets are unaffected. The command does not look up flights, create markets or establish resolution rules. It has no pagination or narrowing options; responses above the output limit fail atomically. See the [official schema](https://docs.kalshi.com/openapi.yaml).

## Discover a CFB contract

Use currently observed metadata; series names can change.

```powershell
kalshi series tags
kalshi series --category Sports --tags Football
kalshi events --series-ticker <VERIFIED_SERIES> --status open
kalshi markets --event-ticker <VERIFIED_EVENT> --status open
kalshi markets get --ticker <VERIFIED_MARKET>
```

Candidate series may describe game winners, spread thresholds, or total thresholds, but the ticker is only a discovery hint. Verify the title, game participants, selected side, strike or threshold, close time, and resolution rules from the returned market.

## Capture current quote and liquidity evidence

```powershell
kalshi markets get --ticker <VERIFIED_MARKET>
kalshi markets orderbook --ticker <VERIFIED_MARKET> --depth 10
kalshi markets trades --ticker <VERIFIED_MARKET> --limit 10
```

Keep these as separately observed snapshots. Orderbook depth accepts `0` through `100`; `0` requests all available levels. The orderbook returns YES and NO bids, not guaranteed executable asks. Trades are prints and may be stale. Current market fields can also be stale or thin, so preserve timestamps, liquidity, and spread evidence.

## Capture price history

For a live or recent market:

```powershell
kalshi markets candlesticks --series-ticker <VERIFIED_SERIES> --ticker <VERIFIED_MARKET> --start-ts <UNIX_SECONDS> --end-ts <UNIX_SECONDS> --period-interval 60 --include-latest-before-start
```

For several markets, use a comma-separated list of at most 100 tickers:

```powershell
kalshi markets candlesticks batch --market-tickers <TICKER_1,TICKER_2> --start-ts <UNIX_SECONDS> --end-ts <UNIX_SECONDS> --period-interval 5
```

Single-market, event, and historical candles accept intervals of `1`, `60`, or `1440` minutes. Batch candles accept a positive integer minute interval and are limited by Kalshi to 100 tickers and 10,000 returned candles. Preserve `adjusted_end_ts` when Kalshi truncates or adjusts the request.

If the live route no longer covers the market:

```powershell
kalshi historical cutoff
kalshi historical markets --series-ticker <VERIFIED_SERIES>
kalshi historical markets candlesticks --ticker <VERIFIED_MARKET> --start-ts <UNIX_SECONDS> --end-ts <UNIX_SECONDS> --period-interval 60
kalshi historical trades --ticker <VERIFIED_MARKET> --limit 10
```

Live and historical candle schemas differ. Preserve the raw response rather than coercing one into the other during retrieval.

## Pagination and query limits

- Paginated event, market, and trade list commands apply a caller-visible default `--limit 10`.
- `events` accepts explicit page limits of 1–200 records; market and trade list commands accept 0–1000.
- `series tags` returns Kalshi's compact official category/tag index for discovery.
- `series` is unpaginated, requires `--category`, `--tags`, or `--min-updated-ts`, and has a 64 KiB raw-response cap. Oversized results fail without writing partial or locally truncated data to stdout.
- Pass the returned `cursor` into the next explicit request. There is no automatic pagination.
- Nested markets, milestones, product metadata, and volume are opt-in response expansions.
- Any successful formatted response over 64 KiB fails with `output_too_large`; lower `--limit`, narrow filters, or shorten candle ranges.
- `--start-ts` must be at most `--end-ts`; `--min-ts` must be at most `--max-ts`.
- Live market timestamp-filter families cannot be mixed. Historical market primary filters are mutually exclusive.
- A structured error and nonzero exit leave stdout empty. Local invocation errors use exit code 2; provider, network, timeout, and response-contract errors use exit code 1.

## Milestone discovery

`milestones` accepts `--limit` (default 10, CLI bounds 1–200), `--cursor`, `--minimum-start-date` (RFC3339 scheduled-start bound, passed unchanged for provider validation), `--category`, `--competition`, `--type`, `--source-id`, `--related-event-ticker`, and `--min-updated-ts` (non-negative Unix seconds, filtering metadata update time independently of scheduled start). Flags map directly to the corresponding snake_case query names. `milestones get` requires a discovered `--milestone-id` (1–200 letters, numbers, periods, underscores, or hyphens, starting with a letter or number) and sends no query. Both make exactly one public unauthenticated GET and preserve timing, related/primary event tickers, nested details, source IDs, nulls, and unknown fields inside `data`. Lists never follow cursors automatically.

## Event metadata

`events metadata` requires a discovered `--event-ticker` using the same safe ticker validation as `events get`. It sends no query parameters and makes exactly one public, credential-free GET. The required string `image_url` identifies the response shape; the complete response, including `featured_image_url`, `market_details`, `settlement_sources`, competition/scope, empty arrays, nulls, and unknown fields, stays unchanged inside `data`. Successful lookup reports `count: 1`, including an empty image string or metadata arrays. It does not fetch returned URLs or follow related markets. Inspect market rules separately.

## Exchange availability

`kalshi exchange status` and `kalshi exchange schedule` each make one public, unauthenticated GET with no query parameters. Both return `count: 1`, including when `exchange_active` is false. Availability flags, optional resume estimates, per-index status, standard hours, maintenance windows, and unknown provider fields remain unchanged in `data`. A successful status response reports availability; inactive trading is not a CLI error. Neither command automatically retries, polls, or gates other commands.

Use `kalshi events live --event-ticker EVENT_FROM_DISCOVERY` to retrieve event-keyed live data such as crypto charts, commodity timeseries, or weather observations. Optional `--range 15min` passes a chart-window hint where the data type supports it; omit it for the provider default. The single public GET `/live_data/events/{event_ticker}` returns `count: 1` and preserves `data.live_data.type`, flexible `details`, historical flags, available ranges, nulls, and precision. Data may be cached or delayed. No polling or follow-up requests are implicit.

Use `kalshi structured-targets --type football_player --competition NCAAF --page-size 10` to discover public target identities and source IDs. Optional `--ids ID_A,ID_B` becomes repeated `ids` query parameters (up to 2000). Pages default to 10 (1–2000); pass `data.cursor` explicitly as `--cursor` to continue. Inspect a returned ID with `structured-targets get --structured-target-id ID`. Each command makes one unauthenticated GET and preserves names, details, source IDs, nulls, and unknown fields in `data`. Target identity does not establish market rules or live-data freshness.

Use `kalshi milestones game-stats --milestone-id ID_FROM_DISCOVERY` to retrieve play-by-play statistics in one public GET `/live_data/milestone/{milestone_id}/game_stats`. The unchanged `data.pbp` object contains provider periods and events. A null `pbp` is preserved with count zero for unsupported milestones or missing provider mappings; it does not prove that no game occurred. Objects have count one. No polling, retries, credentials, or follow-up calls are added; cached or delayed play-by-play does not establish freshness. The existing output cap applies; this endpoint has no pagination or narrowing flags. Oversized responses fail before stdout is written; `milestones live` offers a compact snapshot.

`markets` accepts `--min-updated-ts` (exclusive) and `--max-updated-ts` (inclusive) in non-negative safe-integer Unix seconds for non-trading metadata updates. Either may stand alone; minimum must not exceed maximum. Either bound excludes event/ticker/status and other timestamp filters. A series scope requires `--mve-filter exclude`; `mve_filter=only` is incompatible. Limit and explicit cursor remain available, with one public GET and unchanged provider data.

Run `kalshi commands` to list the installed public GET commands as YAML. The catalog gives each command's path, summary, and endpoint template without making a request. Pass a listed command path to `kalshi describe` for its options.

Catalog filters are local: `--group` selects one exact, case-sensitive top-level command group and `--search` selects a case-insensitive literal substring in any command name, summary, or endpoint template. Search is trimmed, must contain 1–200 characters, and rejects embedded control characters. Group and search filters accept `--flag=value` or separate values and combine with AND semantics. Duplicate filters, unknown groups, request flags, and positional arguments fail before any request with empty stdout and a structured error. Filtered output adds `filters` in group/search/option/pagination/result_type order, includes only supplied normalized values, and keeps the original command order and row fields. `count` is the match count; an empty match succeeds with `commands: []`. An unfiltered invocation retains its existing output. Use `kalshi commands --group historical --search candlesticks` to find the archived candle route offline.

`kalshi plan <command> [options]` applies the same local parsing, defaults, required flags, bounds and cross-option validation as execution, then emits `schema_version: 1`, `command: plan` and a `request` object with `command`, `method: GET`, resolved `endpoint`, normalized `query` and exact `source_url`. Repeated query values remain arrays and appear as repeated URL parameters; explicit false remains false. All installed public routes are supported. Planning never fetches, reads credentials or writes files and does not verify provider availability or freshness. The 64 KiB formatted-output cap and atomic structured error streams apply. `kalshi plan` and `kalshi plan --help` show offline usage; `kalshi plan <command> --help` shows command options without requiring request values. Remove the leading `plan` to execute.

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
