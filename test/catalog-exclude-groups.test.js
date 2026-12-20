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

test('group exclusions retain catalog order and intersect positive filters', async () => {
  const selected = COMMANDS.filter(c => !['historical', 'markets'].includes(c.path[0]));
  const result = await invoke(['--exclude-groups=historical, markets,historical']);
  assert.equal(result.exitCode, 0, result.stderr); assert.equal(result.stderr, '');
  assert.equal(result.stdout, renderYamlDocument({schema_version: 1, command: 'commands',
    filters: {exclude_groups: 'historical,markets'}, count: selected.length,
    commands: selected.map(({name, summary, endpoint}) => ({command: name, summary, endpoint}))}));
  const detailed = COMMANDS.filter(c => c.path[0] === 'events' && c.options.some(f => f.flag === 'cursor'));
  const r = await invoke(['--groups=events,markets', '--exclude-groups=markets', '--option=cursor', '--details']);
  assert.equal(r.exitCode, 0, r.stderr);
  assert.equal(r.stdout, renderYamlDocument({schema_version: 1, command: 'commands', details: true,
    filters: {groups: 'events,markets', exclude_groups: 'markets', option: 'cursor'},
    count: detailed.length, commands: detailed.map(describeCommand)}));
  assert.match((await invoke(['--group=markets', '--exclude-groups=markets'])).stdout, /count: 0/);
  const all = [...new Set(COMMANDS.map(c => c.path[0]))].join(',');
  assert.match((await invoke([`--exclude-groups=${all}`])).stdout, /commands: \[\]/);
});

test('group exclusions reject invalid inputs and stay catalog-only', async () => {
  for (const value of ['', ' ', 'events,', ',events', 'events,,markets', 'Events', 'unknown',
    Array(101).fill('markets').join(',')]) {
    const r = await invoke([`--exclude-groups=${value}`]);
    assert.equal(r.exitCode, 2, value); assert.equal(r.stdout, ''); assert.match(r.stderr, /error:/);
  }
  assert.match((await invoke(['--help'])).stdout, /--exclude-groups/);
  assert.equal((await invoke(['--exclude-groups=markets', '--exclude-groups=events'])).exitCode, 2);
  assert.equal((await invoke(['--exclude-groups=markets'], ['markets'])).exitCode, 2);
});
