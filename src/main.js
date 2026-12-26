import {Buffer} from "node:buffer";
import {parseArguments} from "./args.js";
import {CATALOG_DEFINITION, commandCatalog, commandHelp, describeCommand, rootHelp} from "./commands.js";
import {CliError, errorDocument} from "./errors.js";
import {executeRequest, RAW_DATA} from "./execute.js";
import {buildRequest} from "./request.js";
import {VERSION} from "./version.js";
import {parseLosslessJson, renderYamlDocument} from "./yaml.js";

export {VERSION};

export const MAX_OUTPUT_BYTES = 64 * 1024;

function write(stream, value) {
  try {
    stream.write(value);
  } catch (error) {
    if (error?.code !== "EPIPE") throw error;
  }
}

function writeDocument(stream, value, format) {
  write(stream, format === "json" ? `${JSON.stringify(value)}\n` : renderYamlDocument(value));
}

function renderResult(result, definition, format) {
  const rawData = result[RAW_DATA];
  const rendered = format === "json"
    ? `{${Object.entries(result).map(([key, value]) =>
      `${JSON.stringify(key)}:${key === "data" && typeof rawData === "string" ? rawData.trim() : JSON.stringify(value)}`
    ).join(",")}}\n`
    : renderYamlDocument(typeof rawData === "string" ? {...result, data: parseLosslessJson(rawData)} : result);
  if (Buffer.byteLength(rendered, "utf8") > MAX_OUTPUT_BYTES) {
    throw new CliError("output_too_large", `Formatted ${format.toUpperCase()} output exceeds the ${MAX_OUTPUT_BYTES}-byte safety limit.`, {
      exitCode: 1,
      command: result.command,
      endpoint: result.endpoint,
      query: result.query,
      hint: definition.outputTooLargeHint ?? "Use a smaller --limit, narrower filter, or shorter candle range."
    });
  }
  return rendered;
}

function writeResult(stream, result, definition, format) {
  write(stream, renderResult(result, definition, format));
}

export async function runCli(argv, options = {}) {
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  let format = "yaml";
  try {
    const commandArgs = [];
    let seenFormat = false;
    for (let index = 0; index < argv.length; index += 1) {
      const token = argv[index];
      if (token !== "--format" && !token.startsWith("--format=")) {
        commandArgs.push(token);
        continue;
      }
      if (seenFormat) throw new CliError("duplicate_option", "--format was supplied more than once.");
      seenFormat = true;
      const value = token === "--format" ? argv[++index] : token.slice("--format=".length);
      if (value === undefined || value.startsWith("--")) {
        throw new CliError("missing_option_value", "--format requires yaml or json.");
      }
      if (value !== "yaml" && value !== "json") {
        throw new CliError("invalid_argument", "--format must be yaml or json.");
      }
      format = value;
    }
    const parsed = parseArguments(commandArgs);
    if (parsed.kind === "root_help") {
      write(stdout, `${rootHelp(VERSION)}\n`);
      return 0;
    }
    if (parsed.kind === "version") {
      write(stdout, `${VERSION}\n`);
      return 0;
    }
    if (parsed.kind === "command_help") {
      write(stdout, `${commandHelp(parsed.definition, parsed.planning)}\n`);
      return 0;
    }
    if (parsed.kind === "plan_help") {
      write(stdout, "Usage: kalshi plan <command> [options]\n\nValidate and preview a public GET request without fetching it.\nUse the same command path and options as execution; all local validation applies.\nPass --format yaml|json to select structured output (default yaml).\nRun kalshi plan <command> --help for options.\n");
      return 0;
    }
    if (parsed.kind === "command_description") {
      writeDocument(stdout, describeCommand(parsed.definition), format);
      return 0;
    }
    if (parsed.kind === "catalog_help") {
      write(stdout, `${commandHelp(CATALOG_DEFINITION)}\n`);
      return 0;
    }
    if (parsed.kind === "command_catalog") {
      writeResult(stdout, commandCatalog(parsed.values), CATALOG_DEFINITION, format);
      return 0;
    }

    const request = buildRequest(parsed.definition, parsed.values);
    if (parsed.kind === "request_plan") {
      writeResult(stdout, {
        schema_version: 1,
        command: "plan",
        request: {
          command: parsed.definition.name,
          method: "GET",
          endpoint: request.endpoint,
          query: request.query,
          source_url: request.url
        }
      }, parsed.definition, format);
      return 0;
    }
    const result = await executeRequest(parsed.definition, request, options);
    try {
      writeResult(stdout, result, parsed.definition, format);
    } catch (error) {
      if (error instanceof CliError) throw error;
      throw new CliError("serialization_error", "Unable to serialize the CLI result safely.", {exitCode: 1});
    }
    return 0;
  } catch (caught) {
    const error = caught instanceof CliError
      ? caught
      : new CliError("unexpected_error", "An unexpected error occurred.", {exitCode: 1});
    try {
      writeDocument(stderr, errorDocument(error), format);
    } catch {
      write(stderr, format === "json"
        ? '{"error":{"code":"serialization_error","message":"Unable to serialize the CLI error safely."}}\n'
        : "error:\n  code: serialization_error\n  message: Unable to serialize the CLI error safely.\n");
    }
    return error.exitCode ?? 1;
  }
}
