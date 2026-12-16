import assert from 'node:assert/strict';
import test from 'node:test';
import {runCli} from '../src/main.js';
import {COMMANDS, describeCommand} from '../src/commands.js';
import {renderYamlDocument} from '../src/yaml.js';

async function invoke(flags, path = ['commands']) {
  let stdout = '', stderr = '';
  const exitCode = await runCli([...path, ...flags], {
    fetchImpl: async () => assert.fail('catalog must stay offline'),
    stdout: {write(v) { stdout += v; }}, stderr: {write(v) { stderr += v; }}
  });
  return {exitCode, stdout, stderr};
}

test('multi-group discovery is a stable union and intersects other filters', async () => {
  const selected = COMMANDS.filter(c => ['markets', 'events'].includes(c.path[0]));
  const result = await invoke(['--groups=events, markets,events']);
  assert.equal(result.exitCode, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.equal(result.stdout, renderYamlDocument({schema_version: 1, command: 'commands',
    filters: {groups: 'events,markets'}, count: selected.length,
    commands: selected.map(({name, summary, endpoint}) => ({command: name, summary, endpoint}))}));
  const detailed = COMMANDS.filter(c => c.path[0] === 'events' && c.options.some(f => f.flag === 'cursor'));
  const intersect = await invoke(['--groups=events,markets', '--group=events', '--option=cursor', '--details']);
  assert.equal(intersect.exitCode, 0, intersect.stderr);
  assert.equal(intersect.stdout, renderYamlDocument({schema_version: 1, command: 'commands', details: true,
    filters: {group: 'events', groups: 'events,markets', option: 'cursor'},
    count: detailed.length, commands: detailed.map(describeCommand)}));
  assert.match((await invoke(['--groups=markets', '--group=events'])).stdout, /count: 0/);
});

test('multi-group discovery rejects invalid names and stays offline and catalog-only', async () => {
  for (const value of ['', ' ', 'events,', ',events', 'events,,markets', 'Events', 'unknown',
    Array(101).fill('markets').join(',')]) {
    const r = await invoke([`--groups=${value}`]);
    assert.equal(r.exitCode, 2, value); assert.equal(r.stdout, ''); assert.match(r.stderr, /error:/);
  }
  assert.match((await invoke(['--help'])).stdout, /--groups/);
  assert.equal((await invoke(['--groups=markets'], ['markets'])).exitCode, 2);
});
